"""[Phân hệ Voucher] API quản lý mã giảm giá, lấy danh sách mã khả dụng và giới hạn 1 lần/tài khoản."""

from datetime import datetime
from math import floor

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_optional_current_user, require_permission
from ..models import Coupon, Order, Product, User
from ..schemas import CouponCreate, CouponOut, CouponUpdate, CouponValidateIn
from ..services.promotions import (
    BUSINESS_TIMEZONE,
    business_today,
    effective_discount_percent,
    ensure_promotion_campaign,
)

router = APIRouter(prefix="/coupons", tags=["coupons"])


def calculate_coupon_discount(coupon: Coupon, subtotal: float) -> float:
    amount = subtotal * coupon.value / 100 if coupon.discount_type == "percent" else coupon.value
    if coupon.max_discount is not None:
        amount = min(amount, coupon.max_discount)
    return min(subtotal, amount)


def _as_business_time(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value
    return value.astimezone(BUSINESS_TIMEZONE).replace(tzinfo=None)


def _validate(coupon: Coupon | None, subtotal: float) -> Coupon:
    now = datetime.now(BUSINESS_TIMEZONE).replace(tzinfo=None)
    if not coupon or not coupon.is_active:
        raise HTTPException(status_code=404, detail="Mã giảm giá không tồn tại hoặc đã tắt")
    if coupon.starts_at and _as_business_time(coupon.starts_at) > now:
        raise HTTPException(status_code=400, detail="Mã giảm giá chưa đến thời gian áp dụng")
    if coupon.ends_at and _as_business_time(coupon.ends_at) < now:
        raise HTTPException(status_code=400, detail="Mã giảm giá đã hết hạn")
    if coupon.usage_limit is not None and coupon.used_count >= coupon.usage_limit:
        raise HTTPException(status_code=400, detail="Mã giảm giá đã hết lượt sử dụng")
    if subtotal < coupon.min_order:
        raise HTTPException(status_code=400, detail=f"Đơn hàng tối thiểu để dùng mã là {coupon.min_order:,.0f}đ")
    return coupon


@router.get("", response_model=list[CouponOut])
def list_coupons(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("coupons:read")),
):
    return db.query(Coupon).order_by(Coupon.created_at.desc()).all()


@router.post("", response_model=CouponOut)
def create_coupon(
    body: CouponCreate,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("coupons:write")),
):
    code = body.code.strip().upper()
    if len(code) < 2:
        raise HTTPException(status_code=400, detail="Mã giảm giá cần có ít nhất 2 ký tự")
    if body.discount_type not in ("percent", "fixed"):
        raise HTTPException(status_code=400, detail="Loại giảm giá chỉ nhận percent hoặc fixed")
    if body.discount_type == "percent" and body.value > 100:
        raise HTTPException(status_code=400, detail="Mức giảm theo phần trăm không được vượt quá 100")
    if body.ends_at and body.starts_at and _as_business_time(body.ends_at) <= _as_business_time(body.starts_at):
        raise HTTPException(status_code=400, detail="Thời gian kết thúc phải sau thời gian bắt đầu")
    if db.query(Coupon).filter(Coupon.code == code).first():
        raise HTTPException(status_code=409, detail="Mã giảm giá đã tồn tại")
    if body.product_id is not None:
        product = db.get(Product, body.product_id)
        if not product or not product.is_active:
            raise HTTPException(status_code=400, detail="Sản phẩm áp dụng không tồn tại hoặc đã ngừng bán")
    coupon = Coupon(**body.model_dump(exclude={"code"}), code=code)
    db.add(coupon)
    db.commit()
    db.refresh(coupon)
    return coupon


def _customer_used_coupon(db: Session, user_id: int, code: str) -> bool:
    return (
        db.query(Order.id)
        .filter(
            Order.user_id == user_id,
            Order.coupon_code == code,
            Order.status != "cancelled",
        )
        .first()
        is not None
    )


@router.get("/available", response_model=list[CouponOut])
def list_available_coupons(
    db: Session = Depends(get_db),
    user: User | dict | None = Depends(get_optional_current_user),
):
    now = datetime.now(BUSINESS_TIMEZONE).replace(tzinfo=None)
    coupons = (
        db.query(Coupon)
        .filter(Coupon.is_active == 1)
        .order_by(Coupon.created_at.desc())
        .all()
    )
    used_codes: set[str] = set()
    if isinstance(user, User):
        used_codes = {
            code
            for (code,) in db.query(Order.coupon_code)
            .filter(
                Order.user_id == user.id,
                Order.coupon_code.isnot(None),
                Order.status != "cancelled",
            )
            .all()
            if code
        }
    available: list[Coupon] = []
    for coupon in coupons:
        if coupon.code in used_codes:
            continue
        if coupon.starts_at and _as_business_time(coupon.starts_at) > now:
            continue
        if coupon.ends_at and _as_business_time(coupon.ends_at) < now:
            continue
        if coupon.usage_limit is not None and coupon.used_count >= coupon.usage_limit:
            continue
        available.append(coupon)
    return available


@router.get("/{coupon_id}", response_model=CouponOut)
def get_coupon(
    coupon_id: int,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("coupons:read")),
):
    coupon = db.get(Coupon, coupon_id)
    if not coupon:
        raise HTTPException(status_code=404, detail="Không tìm thấy mã giảm giá")
    return coupon


@router.put("/{coupon_id}", response_model=CouponOut)
def update_coupon(
    coupon_id: int,
    body: CouponUpdate,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("coupons:write")),
):
    coupon = db.get(Coupon, coupon_id)
    if not coupon:
        raise HTTPException(status_code=404, detail="Không tìm thấy mã giảm giá")
    updates = body.model_dump(exclude_unset=True)
    if "code" in updates:
        if updates["code"] is None:
            raise HTTPException(status_code=400, detail="Mã giảm giá không được để trống")
        clean_code = updates["code"].strip().upper()
        if len(clean_code) < 2:
            raise HTTPException(status_code=400, detail="Mã giảm giá cần có ít nhất 2 ký tự")
        if db.query(Coupon.id).filter(Coupon.code == clean_code, Coupon.id != coupon.id).first():
            raise HTTPException(status_code=409, detail="Mã giảm giá đã tồn tại")
        updates["code"] = clean_code
    if "discount_type" in updates and updates["discount_type"] not in ("percent", "fixed"):
        raise HTTPException(status_code=400, detail="Loại giảm giá chỉ nhận percent hoặc fixed")
    if updates.get("discount_type", coupon.discount_type) == "percent" and updates.get("value", coupon.value) > 100:
        raise HTTPException(status_code=400, detail="Mức giảm theo phần trăm không được vượt quá 100")
    effective_starts = updates.get("starts_at", coupon.starts_at)
    effective_ends = updates.get("ends_at", coupon.ends_at)
    if (
        effective_starts
        and effective_ends
        and _as_business_time(effective_ends) <= _as_business_time(effective_starts)
    ):
        raise HTTPException(status_code=400, detail="Thời gian kết thúc phải sau thời gian bắt đầu")
    if "product_id" in updates and updates["product_id"] is not None:
        product = db.get(Product, updates["product_id"])
        if not product or not product.is_active:
            raise HTTPException(status_code=400, detail="Sản phẩm áp dụng không tồn tại hoặc đã ngừng bán")
    for key, val in updates.items():
        setattr(coupon, key, val)
    db.commit()
    db.refresh(coupon)
    return coupon


@router.delete("/{coupon_id}")
def deactivate_coupon(
    coupon_id: int,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("coupons:write")),
):
    coupon = db.get(Coupon, coupon_id)
    if not coupon:
        raise HTTPException(status_code=404, detail="Không tìm thấy mã giảm giá")
    coupon.is_active = 0
    db.commit()
    return {"ok": True}


@router.post("/validate")
def validate_coupon(
    body: CouponValidateIn,
    db: Session = Depends(get_db),
    user: User | dict | None = Depends(get_optional_current_user),
):
    code = body.code.strip().upper()
    coupon = db.query(Coupon).filter(Coupon.code == code).first()
    if not coupon or not coupon.is_active:
        raise HTTPException(status_code=404, detail="Mã giảm giá không tồn tại hoặc đã tắt")
    if isinstance(user, User) and _customer_used_coupon(db, user.id, coupon.code):
        raise HTTPException(
            status_code=400,
            detail=f"Bạn đã sử dụng mã {coupon.code} rồi; mỗi tài khoản chỉ dùng mỗi mã 1 lần",
        )

    if body.items:
        eligible_subtotal = 0.0
        campaign = ensure_promotion_campaign(db)
        today = business_today()
        for item in body.items:
            product = db.get(Product, item.product_id)
            if not product or not product.is_active:
                raise HTTPException(status_code=400, detail="Mặt hàng không còn bán")
            if coupon.product_id is None or product.id == coupon.product_id:
                discount_percent = effective_discount_percent(product, campaign, today)
                unit_price = floor(product.price * (100 - discount_percent) / 100 + 0.5)
                eligible_subtotal += unit_price * item.quantity
    elif coupon.product_id is not None:
        raise HTTPException(status_code=400, detail="Voucher này chỉ áp dụng cho sản phẩm được chọn trong giỏ hàng")
    elif body.subtotal is not None:
        eligible_subtotal = body.subtotal
    else:
        raise HTTPException(status_code=400, detail="Cần cung cấp sản phẩm trong giỏ hàng để kiểm tra mã")

    if coupon.product_id is not None and eligible_subtotal <= 0:
        raise HTTPException(status_code=400, detail="Voucher chỉ áp dụng cho sản phẩm được chọn")
    _validate(coupon, eligible_subtotal)
    discount_amount = calculate_coupon_discount(coupon, eligible_subtotal)
    return {
        "code": coupon.code,
        "product_id": coupon.product_id,
        "eligible_subtotal": eligible_subtotal,
        "discount_amount": discount_amount,
        "total": eligible_subtotal - discount_amount,
    }
