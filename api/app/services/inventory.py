"""[Nghiệp vụ Kho] Thuật toán xuất kho ưu tiên lô hết hạn trước (FEFO) và hoàn đúng lô khi hủy đơn."""

from datetime import date

from sqlalchemy import case, func, update
from sqlalchemy.orm import Session

from ..models import (
    InventoryAdjustment,
    InventoryLot,
    OrderItemLotAllocation,
    Product,
)
from .promotions import business_today


class InsufficientStockError(Exception):
    pass


def receive_stock(
    db: Session,
    product: Product,
    quantity: int,
    lot_code: str,
    expiry_date: date | None,
    changed_by: str,
    reason: str = "Nhập kho",
) -> InventoryLot:
    lot = InventoryLot(
        product_id=product.id,
        lot_code=lot_code.strip(),
        quantity_received=quantity,
        quantity_remaining=quantity,
        expiry_date=expiry_date,
        received_by=changed_by,
    )
    db.add(lot)
    db.flush()
    db.execute(
        update(Product)
        .where(Product.id == product.id)
        .values(stock=Product.stock + quantity)
        .execution_options(synchronize_session=False)
    )
    db.expire(product, ["stock"])
    db.add(
        InventoryAdjustment(
            product_id=product.id,
            lot_id=lot.id,
            quantity_delta=quantity,
            reason=reason,
            changed_by=changed_by,
        )
    )
    return lot


def consume_stock(
    db: Session,
    product: Product,
    quantity: int,
    reason: str,
    changed_by: str,
    order_item_id: int | None = None,
    allow_expired: bool = False,
) -> None:
    lots = (
        db.query(InventoryLot)
        .filter(
            InventoryLot.product_id == product.id,
            InventoryLot.quantity_remaining > 0,
        )
        .order_by(
            case((InventoryLot.expiry_date.is_(None), 1), else_=0),
            InventoryLot.expiry_date.asc(),
            InventoryLot.received_at.asc(),
        )
        .with_for_update()
        .all()
    )
    today = business_today()
    usable_lots = [
        lot for lot in lots
        if allow_expired or lot.expiry_date is None or lot.expiry_date >= today
    ]
    tracked_quantity = sum(lot.quantity_remaining for lot in lots)
    usable_quantity = sum(lot.quantity_remaining for lot in usable_lots)
    untracked_quantity = max(0, product.stock - tracked_quantity)
    if usable_quantity + untracked_quantity < quantity:
        raise InsufficientStockError(usable_quantity + untracked_quantity)

    reserved = db.execute(
        update(Product)
        .where(Product.id == product.id, Product.stock >= quantity)
        .values(stock=Product.stock - quantity)
        .execution_options(synchronize_session=False)
    )
    if reserved.rowcount != 1:
        db.refresh(product, attribute_names=["stock"])
        raise InsufficientStockError(product.stock)
    db.expire(product, ["stock"])

    missing = max(0, quantity - usable_quantity)
    if missing:
        legacy_lot = InventoryLot(
            product_id=product.id,
            lot_code="UNTRACKED",
            quantity_received=missing,
            quantity_remaining=missing,
            received_by="system",
        )
        db.add(legacy_lot)
        db.flush()
        db.add(
            InventoryAdjustment(
                product_id=product.id,
                lot_id=legacy_lot.id,
                quantity_delta=missing,
                reason="Theo dõi phần tồn kho cũ chưa có lô",
                changed_by="system",
            )
        )
        usable_lots.append(legacy_lot)

    left = quantity
    for lot in usable_lots:
        taken = min(left, lot.quantity_remaining)
        if taken <= 0:
            continue
        lot.quantity_remaining -= taken
        db.add(
            InventoryAdjustment(
                product_id=product.id,
                lot_id=lot.id,
                quantity_delta=-taken,
                reason=reason,
                changed_by=changed_by,
            )
        )
        if order_item_id is not None:
            db.add(
                OrderItemLotAllocation(
                    order_item_id=order_item_id,
                    inventory_lot_id=lot.id,
                    quantity=taken,
                )
            )
        left -= taken
        if left == 0:
            break


def restore_cancelled_stock(
    db: Session,
    product: Product,
    quantity: int,
    order_id: int,
    changed_by: str,
    order_item_id: int | None = None,
) -> None:
    db.query(Product.id).filter(Product.id == product.id).with_for_update().one()
    reason = f"Hoàn kho do hủy đơn #{order_id}"
    allocations = []
    if order_item_id is not None:
        allocations = (
            db.query(OrderItemLotAllocation)
            .filter(OrderItemLotAllocation.order_item_id == order_item_id)
            .all()
        )

    restored = 0
    if allocations:
        for allocation in allocations:
            lot = (
                db.query(InventoryLot)
                .filter(
                    InventoryLot.id == allocation.inventory_lot_id,
                    InventoryLot.product_id == product.id,
                )
                .with_for_update()
                .one_or_none()
            )
            if lot is None:
                continue
            lot.quantity_remaining += allocation.quantity
            restored += allocation.quantity
            db.add(
                InventoryAdjustment(
                    product_id=product.id,
                    lot_id=lot.id,
                    quantity_delta=allocation.quantity,
                    reason=reason,
                    changed_by=changed_by,
                )
            )
    else:
        historical_reason = f"Bán theo đơn #{order_id}"
        consumed = (
            db.query(
                InventoryAdjustment.lot_id,
                func.sum(-InventoryAdjustment.quantity_delta),
            )
            .filter(
                InventoryAdjustment.product_id == product.id,
                InventoryAdjustment.reason == historical_reason,
                InventoryAdjustment.quantity_delta < 0,
                InventoryAdjustment.lot_id.is_not(None),
            )
            .group_by(InventoryAdjustment.lot_id)
            .all()
        )
        for lot_id, lot_quantity in consumed:
            amount = min(quantity - restored, int(lot_quantity or 0))
            if amount <= 0:
                break
            lot = (
                db.query(InventoryLot)
                .filter(
                    InventoryLot.id == lot_id,
                    InventoryLot.product_id == product.id,
                )
                .with_for_update()
                .one_or_none()
            )
            if lot is None:
                continue
            lot.quantity_remaining += amount
            restored += amount
            db.add(
                InventoryAdjustment(
                    product_id=product.id,
                    lot_id=lot.id,
                    quantity_delta=amount,
                    reason=reason,
                    changed_by=changed_by,
                )
            )

    missing = quantity - restored
    if missing:
        lot = InventoryLot(
            product_id=product.id,
            lot_code=f"RET-{order_id}",
            quantity_received=missing,
            quantity_remaining=missing,
            expiry_date=business_today(),
            received_by=changed_by,
        )
        db.add(lot)
        db.flush()
        db.add(
            InventoryAdjustment(
                product_id=product.id,
                lot_id=lot.id,
                quantity_delta=missing,
                reason=reason,
                changed_by=changed_by,
            )
        )

    db.execute(
        update(Product)
        .where(Product.id == product.id)
        .values(stock=Product.stock + quantity)
        .execution_options(synchronize_session=False)
    )
    db.expire(product, ["stock"])
