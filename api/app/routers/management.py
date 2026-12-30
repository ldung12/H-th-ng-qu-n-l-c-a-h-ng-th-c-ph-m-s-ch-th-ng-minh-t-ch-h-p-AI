"""[Phân hệ Quản trị] API thống kê Dashboard, báo cáo doanh thu/lợi nhuận, xuất CSV, đối soát SePay và Audit Log."""

import csv
import io
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import ROLE_PERMISSIONS, get_current_user, require_admin, require_permission
from ..models import AdminAuditLog, BankTransferPayment, InventoryLot, Order, OrderItem, Product, User
from ..schemas import DashboardOverviewOut

router = APIRouter(tags=["management"])
BUSINESS_TIMEZONE = ZoneInfo("Asia/Ho_Chi_Minh")


def _business_datetime(value: datetime) -> datetime:
    localized = value.replace(tzinfo=BUSINESS_TIMEZONE) if value.tzinfo is None else value.astimezone(BUSINESS_TIMEZONE)
    return localized


def _to_utc_naive(value: datetime) -> datetime:
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _csv_safe(value: object) -> object:
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")):
        return f"'{value}"
    return value


def _csv_response(filename: str, rows: list[list[object]]) -> StreamingResponse:
    output = io.StringIO()
    writer = csv.writer(output)
    for row in rows:
        writer.writerow([_csv_safe(value) for value in row])
    return StreamingResponse(
        iter(["\ufeff", output.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/inventory/alerts")
def inventory_alerts(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("inventory:read")),
):
    products = (
        db.query(Product)
        .filter(Product.is_active == 1, Product.stock <= Product.min_stock)
        .order_by(Product.stock.asc(), Product.name)
        .all()
    )
    return [
        {
            "product_id": product.id,
            "product_name": product.name,
            "stock": product.stock,
            "min_stock": product.min_stock,
            "level": "out_of_stock" if product.stock == 0 else "low_stock",
        }
        for product in products
    ]


@router.get("/reports/overview", response_model=DashboardOverviewOut)
def dashboard_overview(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("reports:read")),
):
    business_now = datetime.now(BUSINESS_TIMEZONE)
    today_start = _to_utc_naive(datetime.combine(business_now.date(), time.min, tzinfo=BUSINESS_TIMEZONE))
    month_start = _to_utc_naive(
        datetime.combine(business_now.date().replace(day=1), time.min, tzinfo=BUSINESS_TIMEZONE)
    )

    valid_order_cond = and_(Order.payment_method == "sepay", Order.payment_status == "paid")

    total_rev = (
        db.query(func.coalesce(func.sum(Order.total), 0))
        .filter(Order.status != "cancelled", valid_order_cond)
        .scalar()
        or 0.0
    )
    today_rev = (
        db.query(func.coalesce(func.sum(Order.total), 0))
        .filter(Order.created_at >= today_start, Order.status != "cancelled", valid_order_cond)
        .scalar()
        or 0.0
    )
    month_rev = (
        db.query(func.coalesce(func.sum(Order.total), 0))
        .filter(Order.created_at >= month_start, Order.status != "cancelled", valid_order_cond)
        .scalar()
        or 0.0
    )

    total_orders = db.query(func.count(Order.id)).scalar() or 0

    status_counts = (
        db.query(Order.status, func.count(Order.id))
        .group_by(Order.status)
        .all()
    )
    orders_by_status = {st: cnt for st, cnt in status_counts}

    total_products = db.query(func.count(Product.id)).filter(Product.is_active == 1).scalar() or 0
    low_stock = (
        db.query(func.count(Product.id))
        .filter(Product.is_active == 1, Product.stock <= Product.min_stock, Product.stock > 0)
        .scalar()
        or 0
    )
    out_of_stock = (
        db.query(func.count(Product.id))
        .filter(Product.is_active == 1, Product.stock == 0)
        .scalar()
        or 0
    )

    total_customers = (
        db.query(func.count(User.id))
        .filter(User.role == "customer")
        .scalar()
        or 0
    )

    return DashboardOverviewOut(
        total_revenue=float(total_rev),
        today_revenue=float(today_rev),
        month_revenue=float(month_rev),
        total_orders=total_orders,
        orders_by_status=orders_by_status,
        total_products=total_products,
        low_stock_products=low_stock,
        out_of_stock_products=out_of_stock,
        total_customers=total_customers,
    )


@router.get("/reports/sales")
def sales_report(
    start_date: datetime = Query(),
    end_date: datetime = Query(),
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("reports:read")),
):
    local_start = _business_datetime(start_date)
    local_end = _business_datetime(end_date)
    if local_end < local_start:
        raise HTTPException(status_code=400, detail="Ngày kết thúc phải sau ngày bắt đầu")
    if local_end - local_start > timedelta(days=366):
        raise HTTPException(status_code=400, detail="Khoảng thời gian báo cáo tối đa là 366 ngày")
    end_local_exclusive = (
        datetime.combine(local_end.date() + timedelta(days=1), time.min, tzinfo=BUSINESS_TIMEZONE)
        if local_end.time() == time.min
        else local_end
    )
    start_utc = _to_utc_naive(local_start)
    end_utc_exclusive = _to_utc_naive(end_local_exclusive)
    local_day = func.date(Order.created_at, "+7 hours")
    results = (
        db.query(
            local_day.label("day"),
            func.count(Order.id).label("orders"),
            func.coalesce(func.sum(Order.total), 0).label("revenue"),
            func.coalesce(func.sum(Order.discount_amount), 0).label("discounts"),
        )
        .filter(
            Order.created_at >= start_utc,
            Order.created_at < end_utc_exclusive,
            Order.status != "cancelled",
            and_(Order.payment_method == "sepay", Order.payment_status == "paid"),
        )
        .group_by(local_day)
        .order_by(local_day)
        .all()
    )
    return {
        "start_date": local_start.date().isoformat(),
        "end_date": local_end.date().isoformat(),
        "orders": sum(row.orders for row in results),
        "revenue": sum(float(row.revenue) for row in results),
        "discounts": sum(float(row.discounts) for row in results),
        "daily": [
            {"date": row.day, "orders": row.orders, "revenue": float(row.revenue), "discounts": float(row.discounts)}
            for row in results
        ],
    }


@router.get("/reports/sales.csv")
def export_sales_report(
    start_date: datetime = Query(),
    end_date: datetime = Query(),
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("reports:read")),
):
    report = sales_report(start_date, end_date, db, _)
    rows: list[list[object]] = [
        ["Ngày", "Số đơn", "Doanh thu (VND)", "Giảm giá (VND)"]
    ]
    rows.extend(
        [day["date"], day["orders"], day["revenue"], day["discounts"]]
        for day in report["daily"]
    )
    rows.append(["Tổng cộng", report["orders"], report["revenue"], report["discounts"]])
    return _csv_response(
        f"greenmart-sales-{report['start_date']}-{report['end_date']}.csv",
        rows,
    )


@router.get("/reports/inventory.csv")
def export_inventory_report(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("reports:read")),
):
    rows: list[list[object]] = [[
        "Mặt hàng",
        "Danh mục",
        "Tồn kho",
        "Tồn tối thiểu",
        "Mã lô",
        "Ngày hết hạn",
        "Số lượng nhập",
        "Số lượng còn",
        "Người nhập",
    ]]
    lots = (
        db.query(Product, InventoryLot)
        .outerjoin(InventoryLot, InventoryLot.product_id == Product.id)
        .order_by(Product.name, InventoryLot.expiry_date, InventoryLot.received_at)
        .all()
    )
    for product, lot in lots:
        rows.append([
            product.name,
            product.category,
            product.stock,
            product.min_stock,
            lot.lot_code if lot else "",
            lot.expiry_date.isoformat() if lot and lot.expiry_date else "",
            lot.quantity_received if lot else 0,
            lot.quantity_remaining if lot else 0,
            lot.received_by if lot else "",
        ])
    return _csv_response("greenmart-inventory.csv", rows)


@router.get("/reports/orders.csv")
def export_orders_report(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("reports:read")),
):
    rows: list[list[object]] = [[
        "Mã đơn", "Khách hàng", "SĐT", "Trạng thái", "Thanh toán", "Trạng thái thanh toán",
        "Mã giao dịch SePay", "Tổng tiền", "Giảm giá", "Lý do hủy", "Ngày tạo",
    ]]
    orders = db.query(Order).order_by(Order.created_at.desc()).all()
    for order in orders:
        payment = db.query(BankTransferPayment).filter(BankTransferPayment.order_id == order.id).one_or_none()
        rows.append([
            order.id,
            order.customer_name,
            order.customer_phone,
            order.status,
            order.payment_method,
            order.payment_status,
            payment.transaction_id if payment else "",
            order.total,
            order.discount_amount,
            order.cancellation_reason or "",
            order.created_at.isoformat(),
        ])
    return _csv_response("greenmart-orders.csv", rows)


@router.get("/reports/profit")
def profit_report(
    start_date: datetime | None = Query(default=None),
    end_date: datetime | None = Query(default=None),
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("reports:read")),
):
    query = db.query(Order).filter(
        Order.status != "cancelled",
        and_(Order.payment_method == "sepay", Order.payment_status == "paid"),
    )
    if start_date is not None:
        query = query.filter(Order.created_at >= _to_utc_naive(_business_datetime(start_date)))
    if end_date is not None:
        local_end = _business_datetime(end_date)
        end_exclusive = (
            datetime.combine(local_end.date() + timedelta(days=1), time.min, tzinfo=BUSINESS_TIMEZONE)
            if local_end.time() == time.min
            else local_end
        )
        query = query.filter(Order.created_at < _to_utc_naive(end_exclusive))
    paid_orders = query.all()
    revenue = sum(order.total for order in paid_orders)
    cost = 0.0
    by_product: dict[str, dict[str, float | int]] = {}
    for order in paid_orders:
        for item in db.query(OrderItem).filter(OrderItem.order_id == order.id).all():
            product = db.get(Product, item.product_id)
            item_cost = float(product.cost_price if product else 0) * item.quantity
            cost += item_cost
            name = product.name if product else f"Sản phẩm #{item.product_id}"
            row = by_product.setdefault(name, {"revenue": 0.0, "cost": 0.0, "quantity": 0})
            row["revenue"] = float(row["revenue"]) + item.unit_price * item.quantity
            row["cost"] = float(row["cost"]) + item_cost
            row["quantity"] = int(row["quantity"]) + item.quantity
    result = [
        {
            "product_name": name,
            "quantity": values["quantity"],
            "revenue": round(float(values["revenue"]), 2),
            "cost": round(float(values["cost"]), 2),
            "profit": round(float(values["revenue"]) - float(values["cost"]), 2),
        }
        for name, values in sorted(by_product.items(), key=lambda entry: entry[1]["revenue"], reverse=True)
    ]
    return {"revenue": round(revenue, 2), "cost": round(cost, 2), "profit": round(revenue - cost, 2), "products": result}


@router.get("/payments/reconciliation")
def sepay_reconciliation(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("orders:read")),
):
    orders = (
        db.query(Order)
        .outerjoin(BankTransferPayment, BankTransferPayment.order_id == Order.id)
        .filter(Order.payment_method == "sepay")
        .order_by(Order.created_at.desc())
        .limit(500)
        .all()
    )
    return [
        {
            "order_id": order.id,
            "total": order.total,
            "status": order.status,
            "payment_status": order.payment_status,
            "payment_reference": order.bank_transfer_payment.payment_reference if order.bank_transfer_payment else None,
            "transaction_id": order.bank_transfer_payment.transaction_id if order.bank_transfer_payment else None,
            "payment_status_detail": order.bank_transfer_payment.status if order.bank_transfer_payment else "missing",
            "created_at": order.created_at,
        }
        for order in orders
    ]


@router.get("/admin/audit")
def admin_audit(
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("users:read")),
):
    rows = db.query(AdminAuditLog).order_by(AdminAuditLog.created_at.desc()).limit(limit).all()
    return [
        {
            "id": row.id,
            "actor": row.actor,
            "action": row.action,
            "target_type": row.target_type,
            "target_id": row.target_id,
            "detail": row.detail,
            "created_at": row.created_at,
        }
        for row in rows
    ]


@router.get("/auth/permissions")
def current_role_permissions(
    user: User | dict = Depends(get_current_user),
):
    role = user.get("role") if isinstance(user, dict) else user.role
    return {
        "role": role,
        "permissions": ROLE_PERMISSIONS.get(role, []),
        "primary_admin_username": settings.admin_username,
    }


@router.get("/admin/backup")
def export_system_backup(
    db: Session = Depends(get_db),
    admin: User | dict = Depends(require_admin),
):
    """Xuất bản sao lưu JSON toàn bộ dữ liệu chính (trừ mật khẩu) cho Admin."""
    import json
    from fastapi.responses import Response
    from ..models import Coupon, InventoryLot

    products = db.query(Product).all()
    lots = db.query(InventoryLot).all()
    coupons = db.query(Coupon).all()
    orders = db.query(Order).order_by(Order.id.desc()).limit(500).all()

    payload = {
        "exported_at": datetime.utcnow().isoformat(),
        "exported_by": admin if isinstance(admin, str) else (admin["username"] if isinstance(admin, dict) else admin.username),
        "products": [
            {
                "id": p.id,
                "name": p.name,
                "category": p.category,
                "unit": p.unit,
                "price": p.price,
                "cost_price": p.cost_price,
                "discount_percent": p.discount_percent,
                "stock": p.stock,
                "origin": p.origin,
                "is_active": p.is_active,
            }
            for p in products
        ],
        "inventory_lots": [
            {
                "id": l.id,
                "product_id": l.product_id,
                "lot_code": l.lot_code,
                "quantity_received": l.quantity_received,
                "quantity_remaining": l.quantity_remaining,
                "expiry_date": str(l.expiry_date) if l.expiry_date else None,
            }
            for l in lots
        ],
        "coupons": [
            {
                "id": c.id,
                "code": c.code,
                "discount_type": c.discount_type,
                "value": c.value,
                "min_order": c.min_order,
                "used_count": c.used_count,
                "is_active": c.is_active,
            }
            for c in coupons
        ],
        "orders": [
            {
                "id": o.id,
                "customer_name": o.customer_name,
                "total": o.total,
                "status": o.status,
                "payment_status": o.payment_status,
                "created_at": o.created_at.isoformat() if o.created_at else None,
            }
            for o in orders
        ],
    }
    filename = f"greenmart_backup_{datetime.now(BUSINESS_TIMEZONE).strftime('%Y%m%d')}.json"
    return Response(
        content=json.dumps(payload, ensure_ascii=False, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
