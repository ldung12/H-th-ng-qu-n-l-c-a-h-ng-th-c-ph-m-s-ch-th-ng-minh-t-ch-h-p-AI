"""[Phân hệ Đơn hàng] API đặt hàng, trừ kho, xem/hủy đơn, cập nhật trạng thái và thông báo khách hàng."""

from datetime import datetime
from math import floor
import secrets

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import update
from sqlalchemy.orm import Session, joinedload, selectinload

from ..config import settings
from ..database import get_db
from ..deps import get_current_user, has_permission, require_permission
from ..models import (
    AdminAuditLog,
    BankTransferPayment,
    Coupon,
    LoyaltyTransaction,
    Order,
    OrderItem,
    OrderReview,
    OrderStatusHistory,
    Product,
    User,
    UserNotification,
)
from ..schemas import (
    OrderCreate,
    OrderItemOut,
    OrderOut,
    OrderReviewCreate,
    OrderStatusHistoryOut,
    OrderStatusUpdateIn,
    UserNotificationOut,
)
from ..services.vietqr import build_vietqr_payload, create_vietqr_data_url
from ..services.inventory import InsufficientStockError, consume_stock, restore_cancelled_stock
from ..services.promotions import business_today, effective_discount_percent, ensure_promotion_campaign
from .coupons import _validate, calculate_coupon_discount

router = APIRouter(prefix="/orders", tags=["orders"])


def to_out(order: Order, include_payment_details: bool = False) -> OrderOut:
    return OrderOut(
        id=order.id,
        customer_name=order.customer_name,
        customer_phone=order.customer_phone,
        total=order.total,
        subtotal=order.subtotal,
        discount_amount=order.discount_amount,
        coupon_code=order.coupon_code,
        status=order.status,
        payment_method=order.payment_method,
        payment_status=order.payment_status,
        delivery_address=order.delivery_address,
        loyalty_points_redeemed=order.loyalty_points_redeemed,
        loyalty_points_earned=order.loyalty_points_earned,
        payment_url=None,
        payment_fields=None,
        qr_code_url=(
            order.bank_transfer_payment.qr_code_url
            if include_payment_details and order.bank_transfer_payment
            else None
        ),
        payment_reference=(
            order.bank_transfer_payment.payment_reference
            if include_payment_details and order.bank_transfer_payment
            else None
        ),
        payment_transaction_id=(
            order.bank_transfer_payment.transaction_id
            if include_payment_details and order.bank_transfer_payment
            else None
        ),
        cancellation_reason=order.cancellation_reason,
        order_rating=order.review.rating if order.review else None,
        order_review_comment=order.review.comment if order.review else None,
        created_at=order.created_at,
        status_history=[
            OrderStatusHistoryOut(
                status=entry.status,
                changed_by=entry.changed_by,
                created_at=entry.created_at,
            )
            for entry in sorted(order.status_history, key=lambda entry: entry.created_at)
        ],
        items=[
            OrderItemOut(
                product_id=item.product_id,
                product_name=item.product.name if item.product else "Đã xóa",
                emoji=item.product.emoji if item.product else "🧺",
                quantity=item.quantity,
                unit_price=item.unit_price,
                unit=item.product.unit if item.product else "",
            )
            for item in order.items
        ],
    )


def _refund_loyalty_points(db: Session, order: Order, changed_by: str) -> None:
    if not order.user_id or order.loyalty_points_redeemed <= 0:
        return
    already_refunded = (
        db.query(LoyaltyTransaction.id)
        .filter_by(order_id=order.id, kind="refund")
        .first()
    )
    if already_refunded:
        return
    updated = db.execute(
        update(User)
        .where(User.id == order.user_id)
        .values(loyalty_points=User.loyalty_points + order.loyalty_points_redeemed)
        .execution_options(synchronize_session=False)
    )
    if updated.rowcount != 1:
        return
    points = order.loyalty_points_redeemed
    db.add(
        LoyaltyTransaction(
            user_id=order.user_id,
            order_id=order.id,
            kind="refund",
            points_delta=points,
            description=f"Hoàn {points} điểm do hủy đơn hàng #{order.id} ({changed_by})",
        )
    )


def cancel_order_resources(db: Session, order: Order, changed_by: str) -> None:
    for item in order.items:
        if item.product:
            restore_cancelled_stock(
                db,
                item.product,
                item.quantity,
                order.id,
                changed_by,
                item.id,
            )
    if order.coupon_code:
        db.execute(
            update(Coupon)
            .where(Coupon.code == order.coupon_code, Coupon.used_count > 0)
            .values(used_count=Coupon.used_count - 1)
            .execution_options(synchronize_session=False)
        )
    _refund_loyalty_points(db, order, changed_by)


def _award_loyalty_points(db: Session, order: Order) -> None:
    if not order.user_id:
        return
    points = int(order.total // 10_000)
    if points <= 0:
        return
    existing_award = (
        db.query(LoyaltyTransaction.id)
        .filter_by(order_id=order.id, kind="earn")
        .first()
    )
    if existing_award:
        order.loyalty_points_earned = points
        return
    if order.loyalty_points_earned:
        return
    updated = db.execute(
        update(User)
        .where(User.id == order.user_id)
        .values(loyalty_points=User.loyalty_points + points)
        .execution_options(synchronize_session=False)
    )
    if updated.rowcount != 1:
        return
    order.loyalty_points_earned = points
    db.add(
        LoyaltyTransaction(
            user_id=order.user_id,
            order_id=order.id,
            kind="earn",
            points_delta=points,
            description=f"Tích {points} điểm từ đơn hàng #{order.id}",
        )
    )


@router.post("", response_model=OrderOut)
def create_order(
    body: OrderCreate,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("orders:create")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể đặt hàng")
    if not body.items:
        raise HTTPException(status_code=400, detail="Giỏ hàng trống")
    if not settings.vietqr_enabled:
        raise HTTPException(
            status_code=503,
            detail="Thanh toán QR SePay chưa được cấu hình. Hãy cấu hình tài khoản nhận tiền và SePay webhook.",
        )
    if body.loyalty_points_to_redeem > user.loyalty_points:
        raise HTTPException(status_code=400, detail="Số điểm hiện có không đủ")

    campaign = ensure_promotion_campaign(db)
    promotion_date = business_today()

    default_name = user.full_name
    default_phone = user.phone
    c_name = body.customer_name.strip() or default_name
    c_phone = body.customer_phone.strip() or default_phone

    order = Order(
        customer_name=c_name,
        customer_phone=c_phone,
        delivery_address=body.delivery_address.strip(),
        user_id=user.id,
        status="pending",
        payment_method=body.payment_method,
        payment_status="pending",
    )
    db.add(order)
    db.flush()
    subtotal = 0.0
    product_discount = 0.0
    discounted_line_totals: dict[int, float] = {}
    # Merge duplicate product_ids and lock rows in stable order so concurrent
    # checkouts cannot read and consume the same remaining stock.
    merged_quantities: dict[int, int] = {}
    for line in body.items:
        merged_quantities[line.product_id] = merged_quantities.get(line.product_id, 0) + line.quantity

    for product_id in sorted(merged_quantities):
        quantity = merged_quantities[product_id]
        product = (
            db.query(Product)
            .filter(Product.id == product_id)
            .with_for_update()
            .one_or_none()
        )
        if not product or not product.is_active:
            raise HTTPException(status_code=400, detail="Mặt hàng không còn bán")
        if product.stock < quantity:
            raise HTTPException(
                status_code=400,
                detail=f"{product.name} chỉ còn {product.stock} {product.unit}",
            )
        try:
            order_item = OrderItem(
                order_id=order.id,
                product_id=product.id,
                quantity=quantity,
                unit_price=floor(product.price * (100 - effective_discount_percent(product, campaign, promotion_date)) / 100 + 0.5),
            )
            db.add(order_item)
            db.flush()
            consume_stock(
                db,
                product,
                quantity,
                f"Bán theo đơn #{order.id}",
                user.username,
                order_item_id=order_item.id,
            )
        except InsufficientStockError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"{product.name} vừa hết số lượng khách yêu cầu. Vui lòng cập nhật giỏ hàng.",
            ) from exc
        unit_price = order_item.unit_price
        subtotal += product.price * quantity
        product_discount += (product.price - unit_price) * quantity
        discounted_line_totals[product.id] = discounted_line_totals.get(product.id, 0) + unit_price * quantity
    discounted_subtotal = subtotal - product_discount
    order.subtotal = subtotal
    coupon_discount = 0.0
    coupon = None
    if body.coupon_code and body.coupon_code.strip():
        coupon = db.query(Coupon).filter(Coupon.code == body.coupon_code.strip().upper()).first()
        if not coupon or not coupon.is_active:
            raise HTTPException(status_code=400, detail="Mã giảm giá không hợp lệ hoặc đã tắt")
        # Serialize concurrent checkouts from the same account using the user row lock.
        db.query(User.id).filter(User.id == user.id).with_for_update().one()
        already_used_coupon = (
            db.query(Order.id)
            .filter(
                Order.user_id == user.id,
                Order.id != order.id,
                Order.coupon_code == coupon.code,
                Order.status != "cancelled",
            )
            .first()
        )
        if already_used_coupon:
            raise HTTPException(
                status_code=400,
                detail=f"Bạn đã sử dụng mã {coupon.code} rồi; mỗi tài khoản chỉ dùng mỗi mã 1 lần",
            )
        eligible_subtotal = (
            discounted_line_totals.get(coupon.product_id, 0)
            if coupon.product_id is not None
            else discounted_subtotal
        )
        if coupon.product_id is not None and eligible_subtotal <= 0:
            raise HTTPException(status_code=400, detail="Voucher chỉ áp dụng cho sản phẩm được chọn")
        _validate(coupon, eligible_subtotal)
        coupon_discount = calculate_coupon_discount(coupon, eligible_subtotal)
        usage_update = db.query(Coupon).filter(Coupon.id == coupon.id, Coupon.is_active == 1)
        if coupon.usage_limit is not None:
            usage_update = usage_update.filter(Coupon.used_count < coupon.usage_limit)
        if usage_update.update(
            {Coupon.used_count: Coupon.used_count + 1},
            synchronize_session=False,
        ) != 1:
            raise HTTPException(status_code=400, detail="Mã giảm giá đã hết lượt sử dụng")
        order.coupon_code = coupon.code
    max_redeemable_points = min(
        int(discounted_subtotal * 0.2 // 100),
        int(max(0, discounted_subtotal - coupon_discount) // 100),
    )
    if body.loyalty_points_to_redeem > max_redeemable_points:
        raise HTTPException(
            status_code=400,
            detail=f"Đơn hàng chỉ được đổi tối đa {max_redeemable_points} điểm với voucher đã áp dụng",
        )
    loyalty_discount = body.loyalty_points_to_redeem * 100
    order.loyalty_points_redeemed = body.loyalty_points_to_redeem
    order.discount_amount = product_discount + coupon_discount + loyalty_discount
    order.total = discounted_subtotal - coupon_discount - loyalty_discount
    if round(order.total) <= 0:
        raise HTTPException(status_code=400, detail="Tổng đơn phải lớn hơn 0 để thanh toán chuyển khoản")
    if body.loyalty_points_to_redeem:
        balance_update = (
            db.query(User)
            .filter(
                User.id == user.id,
                User.loyalty_points >= body.loyalty_points_to_redeem,
            )
            .update(
                {
                    User.loyalty_points: (
                        User.loyalty_points - body.loyalty_points_to_redeem
                    )
                },
                synchronize_session=False,
            )
        )
        if balance_update != 1:
            raise HTTPException(status_code=400, detail="Số điểm hiện có không đủ")
        db.add(
            LoyaltyTransaction(
                user_id=user.id,
                order_id=order.id,
                kind="redeem",
                points_delta=-body.loyalty_points_to_redeem,
                description=f"Đổi {body.loyalty_points_to_redeem} điểm cho đơn hàng #{order.id}",
            )
        )
    payment_reference = f"GM{order.id}{secrets.token_hex(4).upper()}"
    payload = build_vietqr_payload(
        settings.vietqr_bank_bin,
        settings.vietqr_account_number,
        round(order.total),
        payment_reference,
    )
    db.add(
        BankTransferPayment(
            order_id=order.id,
            payment_reference=payment_reference,
            qr_code_url=create_vietqr_data_url(payload),
        )
    )
    db.add(OrderStatusHistory(order=order, status="pending", changed_by="system"))
    db.commit()
    order = (
        db.query(Order)
        .options(
            joinedload(Order.items).joinedload(OrderItem.product),
            joinedload(Order.status_history),
            joinedload(Order.review),
            joinedload(Order.bank_transfer_payment),
        )
        .filter(Order.id == order.id)
        .one()
    )
    return to_out(order, include_payment_details=True)


@router.get("/my-orders", response_model=list[OrderOut])
def get_my_orders(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("orders:read:self")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể xem đơn hàng của mình")
    orders = (
        db.query(Order)
        .options(
            joinedload(Order.items).joinedload(OrderItem.product),
            joinedload(Order.status_history),
            joinedload(Order.review),
            joinedload(Order.bank_transfer_payment),
        )
        .filter(Order.user_id == user.id)
        .order_by(Order.created_at.desc())
        .all()
    )
    return [to_out(order, include_payment_details=True) for order in orders]


@router.patch("/{order_id}/cancel", response_model=OrderOut)
def cancel_my_order(
    order_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("orders:cancel")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể tự hủy đơn")
    order = (
        db.query(Order)
        .options(
            selectinload(Order.items).selectinload(OrderItem.product),
            selectinload(Order.bank_transfer_payment),
        )
        .filter(Order.id == order_id, Order.user_id == user.id)
        .with_for_update()
        .one_or_none()
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn hàng")
    if order.payment_method != "sepay":
        raise HTTPException(
            status_code=400,
            detail="Phương thức thanh toán này không hỗ trợ hủy tự động",
        )
    if order.payment_status == "paid":
        raise HTTPException(
            status_code=400,
            detail="Đơn đã thanh toán chuyển khoản; vui lòng liên hệ cửa hàng để được hỗ trợ hoàn tiền.",
        )
    if order.status != "pending":
        raise HTTPException(status_code=400, detail="Chỉ có thể hủy đơn đang chờ xác nhận")
    claimed = (
        db.query(Order)
        .filter(
            Order.id == order.id,
            Order.status == "pending",
            Order.payment_status == order.payment_status,
        )
        .update(
            {Order.status: "cancelled", Order.payment_status: "failed"},
            synchronize_session=False,
        )
    )
    if claimed != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="Đơn hàng vừa được cập nhật; hãy tải lại")
    cancel_order_resources(db, order, user.username)
    order.status = "cancelled"
    order.payment_status = "failed"
    if order.bank_transfer_payment:
        order.bank_transfer_payment.status = "cancelled"
    db.add(
        OrderStatusHistory(order_id=order.id, status="cancelled", changed_by=user.username)
    )
    db.add(
        UserNotification(
            user_id=user.id,
            order_id=order.id,
            status="cancelled",
            message=f"Đơn hàng #{order.id} đã được bạn hủy.",
        )
    )
    db.commit()
    return to_out(order)


@router.get("/my-notifications", response_model=list[UserNotificationOut])
def get_my_notifications(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("notifications:read")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thông báo đơn hàng")
    return (
        db.query(UserNotification)
        .filter(UserNotification.user_id == user.id)
        .order_by(UserNotification.created_at.desc(), UserNotification.id.desc())
        .limit(50)
        .all()
    )


@router.patch("/my-notifications/read-all")
def mark_all_notifications_read(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("notifications:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể cập nhật thông báo")
    now = datetime.utcnow()
    updated = (
        db.query(UserNotification)
        .filter(UserNotification.user_id == user.id, UserNotification.read_at.is_(None))
        .update({UserNotification.read_at: now}, synchronize_session=False)
    )
    db.commit()
    return {"ok": True, "updated_count": updated}


@router.delete("/my-notifications/{notification_id}")
def delete_my_notification(
    notification_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("notifications:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể xóa thông báo")
    deleted = (
        db.query(UserNotification)
        .filter(UserNotification.id == notification_id, UserNotification.user_id == user.id)
        .delete()
    )
    if not deleted:
        raise HTTPException(status_code=404, detail="Không tìm thấy thông báo")
    db.commit()
    return {"ok": True}


@router.delete("/my-notifications")
def clear_read_notifications(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("notifications:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể xóa thông báo")
    deleted = (
        db.query(UserNotification)
        .filter(UserNotification.user_id == user.id, UserNotification.read_at.is_not(None))
        .delete(synchronize_session=False)
    )
    db.commit()
    return {"ok": True, "deleted_count": deleted}


@router.patch("/my-notifications/{notification_id}/read")
def mark_notification_read(
    notification_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("notifications:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể cập nhật thông báo")
    notification = (
        db.query(UserNotification)
        .filter(
            UserNotification.id == notification_id,
            UserNotification.user_id == user.id,
        )
        .one_or_none()
    )
    if notification is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy thông báo")
    if notification.read_at is None:
        notification.read_at = datetime.utcnow()
        db.commit()
    return {"ok": True}


@router.get("", response_model=list[OrderOut])
def list_orders(
    response: Response,
    status: str | None = None,
    q: str | None = None,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("orders:read")),
    limit: int = Query(default=100, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
):
    query = (
        db.query(Order)
        .options(
            joinedload(Order.items).joinedload(OrderItem.product),
            joinedload(Order.status_history),
            joinedload(Order.review),
        )
    )
    if status and status.strip():
        query = query.filter(Order.status == status.strip().lower())
    if q and q.strip():
        clean_q = q.strip()
        term = f"%{clean_q}%"
        if clean_q.isdigit():
            query = query.filter(
                (Order.id == int(clean_q)) |
                (Order.customer_name.ilike(term)) |
                (Order.customer_phone.ilike(term))
            )
        else:
            query = query.filter(
                (Order.customer_name.ilike(term)) |
                (Order.customer_phone.ilike(term))
            )
    page = query.order_by(Order.created_at.desc()).offset(offset).limit(limit + 1).all()
    has_more = len(page) > limit
    response.headers["X-Has-More"] = "true" if has_more else "false"
    return [to_out(order) for order in page[:limit]]


@router.get("/{order_id}", response_model=OrderOut)
def get_order(
    order_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(get_current_user),
):
    order = (
        db.query(Order)
        .options(
            joinedload(Order.items).joinedload(OrderItem.product),
            joinedload(Order.status_history),
            joinedload(Order.review),
            joinedload(Order.bank_transfer_payment),
        )
        .filter(Order.id == order_id)
        .one_or_none()
    )
    if not order:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn")
    can_read_all_orders = has_permission(user, "orders:read")
    user_id = user["id"] if isinstance(user, dict) else user.id
    can_read_own_order = has_permission(user, "orders:read:self") and order.user_id == user_id
    if not can_read_all_orders and not can_read_own_order:
        raise HTTPException(status_code=403, detail="Bạn không có quyền xem đơn hàng này")
    return to_out(order, include_payment_details=True)


@router.post("/{order_id}/review", response_model=OrderOut)
def review_order(
    order_id: int,
    body: OrderReviewCreate,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("reviews:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể đánh giá đơn hàng")
    order = (
        db.query(Order)
        .options(
            joinedload(Order.items).joinedload(OrderItem.product),
            joinedload(Order.review),
        )
        .filter(Order.id == order_id)
        .one_or_none()
    )
    if not order:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn hàng")
    if order.user_id != user.id:
        raise HTTPException(status_code=403, detail="Bạn không có quyền đánh giá đơn hàng này")
    if order.status != "completed":
        raise HTTPException(status_code=400, detail="Chỉ có thể đánh giá đơn hàng đã hoàn thành")

    review = order.review
    if review:
        review.rating = body.rating
        review.comment = body.comment.strip()
    else:
        order.review = OrderReview(
            user_id=user.id,
            rating=body.rating,
            comment=body.comment.strip(),
        )
    db.commit()
    db.refresh(order)
    return to_out(order)


@router.patch("/{order_id}/status", response_model=OrderOut)
def update_order_status(
    order_id: int,
    body: OrderStatusUpdateIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("orders:update")),
):
    allowed = {"pending", "confirmed", "packing", "shipping", "completed", "cancelled"}
    transitions = {
        "pending": {"confirmed", "cancelled"},
        "confirmed": {"packing", "cancelled"},
        "packing": {"shipping", "cancelled"},
        "shipping": {"completed"},
        "completed": set(),
        "cancelled": set(),
    }
    if isinstance(user, dict):
        changed_by = user["username"]
    else:
        changed_by = user.username
    status = body.status.strip().lower()
    if status not in allowed:
        raise HTTPException(status_code=400, detail="Trạng thái đơn hàng không hợp lệ")
    order = (
        db.query(Order)
        .options(
            joinedload(Order.items).joinedload(OrderItem.product),
            joinedload(Order.status_history),
            joinedload(Order.review),
        )
        .filter(Order.id == order_id)
        .one_or_none()
    )
    if not order:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn")
    if order.payment_method == "sepay":
        if status == "cancelled" and order.payment_status == "paid":
            raise HTTPException(
                status_code=400,
                detail="Đơn đã thanh toán chuyển khoản; cần xử lý hoàn tiền trước khi hủy.",
            )
        if status != "cancelled" and order.payment_status != "paid":
            raise HTTPException(
                status_code=400,
                detail="Chỉ có thể xử lý đơn trực tuyến sau khi thanh toán được xác nhận",
            )
    if status not in transitions.get(order.status, set()):
        raise HTTPException(status_code=400, detail=f"Không thể chuyển đơn từ '{order.status}' sang '{status}'")
    if status == "cancelled" and not body.reason.strip():
        raise HTTPException(status_code=400, detail="Vui lòng nhập lý do hủy đơn")
    if status == "cancelled":
        order.cancellation_reason = body.reason.strip()
    previous_status = order.status
    claimed = (
        db.query(Order)
        .filter(
            Order.id == order.id,
            Order.status == previous_status,
            Order.payment_status == order.payment_status,
        )
        .update({Order.status: status}, synchronize_session=False)
    )
    if claimed != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="Đơn hàng vừa được cập nhật; hãy tải lại")
    if status == "cancelled":
        cancel_order_resources(db, order, changed_by)
        if order.payment_method in {"vietqr", "sepay"} and order.payment_status == "pending":
            order.payment_status = "failed"
            if order.bank_transfer_payment:
                order.bank_transfer_payment.status = "cancelled"
    elif status == "completed":
        _award_loyalty_points(db, order)
    order.status = status
    db.add(OrderStatusHistory(order_id=order.id, status=status, changed_by=changed_by))
    db.add(AdminAuditLog(
        actor=changed_by,
        action="update_order_status",
        target_type="order",
        target_id=str(order.id),
        detail=f"Đổi trạng thái thành {status}" + (f": {body.reason.strip()}" if body.reason.strip() else ""),
    ))
    if order.user_id is not None:
        status_labels = {
            "confirmed": "đã được xác nhận",
            "packing": "đang được đóng gói",
            "shipping": "đang được giao",
            "completed": "đã giao thành công",
            "cancelled": "đã bị hủy",
        }
        db.add(
            UserNotification(
                user_id=order.user_id,
                order_id=order.id,
                status=status,
                message=f"Đơn hàng #{order.id} {status_labels[status]}.",
            )
        )
    db.commit()
    if order.user_id is not None:
        customer = db.get(User, order.user_id)
        if customer and customer.email:
            from ..services.email import send_order_status_email_async

            send_order_status_email_async(
                to_email=customer.email,
                customer_name=order.customer_name or customer.full_name or customer.username,
                order_id=order.id,
                status_label=status_labels[status],
                total=order.total,
                note=f"Lý do: {body.reason.strip()}" if status == "cancelled" and body.reason.strip() else "",
            )
    return to_out(order)
