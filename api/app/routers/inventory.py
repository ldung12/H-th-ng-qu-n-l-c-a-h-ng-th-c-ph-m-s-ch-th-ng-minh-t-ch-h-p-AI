"""[Phân hệ Kho FEFO] API quản lý lô hàng, cảnh báo hết hạn, loại bỏ hàng hỏng và lịch sử điều chỉnh kho."""

from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import update
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import require_admin, require_permission
from ..models import (
    AdminAuditLog,
    InventoryAdjustment,
    InventoryLot,
    OrderItemLotAllocation,
    Product,
    User,
)
from ..schemas import InventoryDisposeIn, InventoryLotCreate, InventoryLotUpdate
from ..services.inventory import receive_stock
from ..services.promotions import business_today

router = APIRouter(prefix="/inventory", tags=["inventory"])


def _lot_out(lot: InventoryLot, product: Product) -> dict:
    return {
        "id": lot.id,
        "product_id": product.id,
        "product_name": product.name,
        "lot_code": lot.lot_code,
        "quantity_received": lot.quantity_received,
        "quantity_remaining": lot.quantity_remaining,
        "expiry_date": lot.expiry_date,
        "received_at": lot.received_at,
        "received_by": lot.received_by,
    }


@router.get("/lots")
def list_inventory_lots(
    product_id: int | None = None,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("inventory:read")),
):
    query = db.query(InventoryLot, Product).join(Product, Product.id == InventoryLot.product_id)
    if product_id is not None:
        query = query.filter(InventoryLot.product_id == product_id)
    rows = query.order_by(InventoryLot.received_at.desc(), InventoryLot.id.desc()).all()
    return [_lot_out(lot, product) for lot, product in rows]


@router.get("/lots/expiring")
def list_expiring_lots(
    days: int = Query(default=30, ge=0, le=365),
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("inventory:read")),
):
    cutoff = business_today() + timedelta(days=days)
    rows = (
        db.query(InventoryLot, Product)
        .join(Product, Product.id == InventoryLot.product_id)
        .filter(
            InventoryLot.quantity_remaining > 0,
            InventoryLot.expiry_date.is_not(None),
            InventoryLot.expiry_date <= cutoff,
        )
        .order_by(InventoryLot.expiry_date.asc())
        .all()
    )
    return [_lot_out(lot, product) for lot, product in rows]


@router.post("/lots")
def create_inventory_lot(
    body: InventoryLotCreate,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("inventory:write")),
):
    product = db.get(Product, body.product_id)
    if not product or not product.is_active:
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng đang bán")
    if body.expiry_date and body.expiry_date < business_today():
        raise HTTPException(status_code=400, detail="Không thể nhập lô đã quá hạn")
    changed_by = user["username"] if isinstance(user, dict) else user.username
    lot = receive_stock(
        db,
        product,
        body.quantity,
        body.lot_code,
        body.expiry_date,
        changed_by,
    )
    db.commit()
    db.refresh(lot)
    return _lot_out(lot, product)


@router.post("/lots/{lot_id}/dispose")
def dispose_inventory_lot(
    lot_id: int,
    body: InventoryDisposeIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("inventory:write")),
):
    lot_info = db.query(InventoryLot.id, InventoryLot.product_id).filter(
        InventoryLot.id == lot_id
    ).one_or_none()
    if lot_info is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy lô hàng")
    product = (
        db.query(Product)
        .filter(Product.id == lot_info.product_id)
        .with_for_update()
        .one_or_none()
    )
    lot = (
        db.query(InventoryLot)
        .filter(InventoryLot.id == lot_id)
        .with_for_update()
        .one_or_none()
    )
    if lot is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy lô hàng")
    if body.quantity > lot.quantity_remaining:
        raise HTTPException(
            status_code=400,
            detail=f"Lô này chỉ còn {lot.quantity_remaining} mặt hàng",
        )
    if product is None or body.quantity > product.stock:
        raise HTTPException(status_code=409, detail="Tồn kho sản phẩm không khớp với lô hàng")
    reason = body.reason.strip()
    if len(reason) < 2:
        raise HTTPException(status_code=400, detail="Vui lòng nhập lý do loại bỏ hợp lệ")
    changed_by = user["username"] if isinstance(user, dict) else user.username
    lot_updated = db.execute(
        update(InventoryLot)
        .where(
            InventoryLot.id == lot.id,
            InventoryLot.quantity_remaining >= body.quantity,
        )
        .values(quantity_remaining=InventoryLot.quantity_remaining - body.quantity)
        .execution_options(synchronize_session=False)
    )
    product_updated = db.execute(
        update(Product)
        .where(Product.id == product.id, Product.stock >= body.quantity)
        .values(stock=Product.stock - body.quantity)
        .execution_options(synchronize_session=False)
    )
    if lot_updated.rowcount != 1 or product_updated.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="Tồn kho vừa thay đổi; hãy tải lại danh sách lô")
    db.add(
        InventoryAdjustment(
            product_id=product.id,
            lot_id=lot.id,
            quantity_delta=-body.quantity,
            reason=reason,
            changed_by=changed_by,
        )
    )
    db.commit()
    db.refresh(lot)
    db.refresh(product)
    return {
        "ok": True,
        "product_id": product.id,
        "lot_id": lot.id,
        "quantity_remaining": lot.quantity_remaining,
        "stock": product.stock,
    }


@router.put("/lots/{lot_id}")
def update_inventory_lot(
    lot_id: int,
    body: InventoryLotUpdate,
    db: Session = Depends(get_db),
    admin_name: str = Depends(require_admin),
):
    lot = db.query(InventoryLot).filter(InventoryLot.id == lot_id).with_for_update().one_or_none()
    if lot is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy lô hàng")

    updates = body.model_dump(exclude_unset=True)
    if "lot_code" in updates:
        lot.lot_code = (updates["lot_code"] or "").strip()
    if "expiry_date" in updates:
        lot.expiry_date = updates["expiry_date"]
    db.add(AdminAuditLog(actor=admin_name, action="update_inventory_lot", target_type="inventory_lot", target_id=str(lot.id), detail=f"Sửa mã lô/hạn sử dụng"))
    db.commit()
    db.refresh(lot)
    product = db.get(Product, lot.product_id)
    if product is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    return _lot_out(lot, product)


@router.delete("/lots/{lot_id}")
def delete_inventory_lot(
    lot_id: int,
    db: Session = Depends(get_db),
    user: str = Depends(require_admin),
):
    lot = db.query(InventoryLot).filter(InventoryLot.id == lot_id).with_for_update().one_or_none()
    if lot is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy lô hàng")
    if db.query(OrderItemLotAllocation.id).filter(
        OrderItemLotAllocation.inventory_lot_id == lot_id
    ).first():
        raise HTTPException(
            status_code=409,
            detail="Không thể xóa lô đã có lịch sử phân bổ cho đơn hàng",
        )

    product = db.query(Product).filter(Product.id == lot.product_id).with_for_update().one_or_none()
    if product is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    if lot.quantity_remaining > product.stock:
        db.rollback()
        raise HTTPException(status_code=409, detail="Tồn kho sản phẩm không khớp với lô hàng")

    remaining = lot.quantity_remaining
    if remaining:
        product.stock -= remaining
    changed_by = user
    db.query(InventoryAdjustment).filter(
        InventoryAdjustment.lot_id == lot.id
    ).update({InventoryAdjustment.lot_id: None}, synchronize_session=False)
    if remaining:
        db.add(
            InventoryAdjustment(
                product_id=product.id,
                lot_id=None,
                quantity_delta=-remaining,
                reason=f"Xóa lô hàng {lot.lot_code or f'#{lot.id}'}",
                changed_by=changed_by,
            )
        )
    db.add(AdminAuditLog(actor=user, action="delete_inventory_lot", target_type="inventory_lot", target_id=str(lot.id), detail=f"Xóa lô {lot.lot_code or f'#{lot.id}'} và trừ {remaining} sản phẩm"))
    db.delete(lot)
    db.commit()
    return {"ok": True, "removed_quantity": remaining}


@router.get("/adjustments")
def list_inventory_adjustments(
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("inventory:read")),
):
    rows = (
        db.query(InventoryAdjustment, Product, InventoryLot.lot_code)
        .join(Product, Product.id == InventoryAdjustment.product_id)
        .outerjoin(InventoryLot, InventoryLot.id == InventoryAdjustment.lot_id)
        .order_by(InventoryAdjustment.created_at.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": adjustment.id,
            "product_id": product.id,
            "product_name": product.name,
            "lot_code": lot_code or "",
            "quantity_delta": adjustment.quantity_delta,
            "reason": adjustment.reason,
            "changed_by": adjustment.changed_by,
            "created_at": adjustment.created_at,
        }
        for adjustment, product, lot_code in rows
    ]


@router.post("/lots/near-expiry-discount")
def apply_near_expiry_discount(
    days: int = Query(default=7, ge=1, le=30),
    discount_percent: int = Query(default=25, ge=5, le=80),
    db: Session = Depends(get_db),
    admin: User | dict = Depends(require_admin),
):
    """Tự động bật giảm giá xả hàng cho các sản phẩm có lô còn hạn <= days ngày."""
    today = business_today()
    cutoff = today + timedelta(days=days)
    rows = (
        db.query(InventoryLot, Product)
        .join(Product, Product.id == InventoryLot.product_id)
        .filter(
            Product.is_active.is_(True),
            InventoryLot.quantity_remaining > 0,
            InventoryLot.expiry_date.is_not(None),
            InventoryLot.expiry_date >= today,
            InventoryLot.expiry_date <= cutoff,
        )
        .all()
    )
    updated_products = []
    seen_ids: set[int] = set()
    for _, product in rows:
        if product.id in seen_ids:
            continue
        seen_ids.add(product.id)
        if product.discount_percent < discount_percent:
            product.discount_percent = discount_percent
            updated_products.append({"id": product.id, "name": product.name, "discount_percent": discount_percent})

    actor = admin if isinstance(admin, str) else (admin["username"] if isinstance(admin, dict) else admin.username)
    db.add(
        AdminAuditLog(
            actor=actor,
            action="fefo_flash_sale",
            target_type="product",
            target_id=",".join(str(p["id"]) for p in updated_products[:20]),
            detail=f"Giảm {discount_percent}% cho {len(updated_products)} sản phẩm cận date (<= {days} ngày)",
        )
    )
    db.commit()
    return {"updated_count": len(updated_products), "discount_percent": discount_percent, "products": updated_products}
