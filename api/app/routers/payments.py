"""[Phân hệ Thanh toán] API nhận SePay Webhook (HMAC-SHA256), tự hủy đơn quá hạn 15 phút và hoàn tiền."""

from datetime import datetime, timedelta
import json
import logging
import re

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session, selectinload

from ..config import settings
from ..database import get_db
from ..deps import get_current_user, has_permission, require_permission
from ..models import (
    AdminAuditLog,
    BankTransferPayment,
    Order,
    OrderItem,
    OrderStatusHistory,
    User,
    UserNotification,
)
from ..services.sepay import verify_webhook_signature
from .orders import cancel_order_resources

router = APIRouter(prefix="/payments", tags=["payments"])
logger = logging.getLogger(__name__)


def expire_overdue_vietqr_orders(db: Session, order_id: int | None = None) -> int:
    cutoff = datetime.utcnow() - timedelta(minutes=settings.vietqr_payment_timeout_minutes)
    query = (
        db.query(Order)
        .join(BankTransferPayment, BankTransferPayment.order_id == Order.id)
        .options(
            selectinload(Order.items).selectinload(OrderItem.product),
            selectinload(Order.bank_transfer_payment),
        )
        .filter(
            Order.payment_method.in_({"vietqr", "sepay"}),
            Order.payment_status == "pending",
            Order.status == "pending",
            Order.created_at <= cutoff,
            BankTransferPayment.status == "pending",
        )
    )
    if order_id is not None:
        query = query.filter(Order.id == order_id)
    orders = query.with_for_update(skip_locked=True).all()
    expired_count = 0
    for order in orders:
        claimed = (
            db.query(Order)
            .filter(
                Order.id == order.id,
                Order.payment_status == "pending",
                Order.status == "pending",
            )
            .update(
                {Order.status: "cancelled", Order.payment_status: "failed"},
                synchronize_session=False,
            )
        )
        if claimed != 1:
            continue

        order.status = "cancelled"
        order.payment_status = "failed"
        order.bank_transfer_payment.status = "expired"
        cancel_order_resources(db, order, "vietqr-timeout")
        db.add(
            OrderStatusHistory(
                order_id=order.id,
                status="cancelled",
                changed_by=f"{order.payment_method}-timeout",
            )
        )
        if order.user_id is not None:
            db.add(
                UserNotification(
                    user_id=order.user_id,
                    order_id=order.id,
                    status="cancelled",
                    message=f"Đơn {order.payment_method.upper()} #{order.id} đã tự hủy sau khi quá hạn thanh toán.",
                )
            )
        expired_count += 1

    if expired_count:
        db.commit()
    return expired_count


@router.get("/config")
def payment_config():
    return {"methods": ["sepay"] if settings.vietqr_enabled else []}


@router.post("/sepay/webhook")
async def sepay_webhook(request: Request, db: Session = Depends(get_db)):
    if not settings.vietqr_enabled:
        raise HTTPException(status_code=503, detail="QR SePay chưa được cấu hình")

    raw_body = await request.body()
    if not verify_webhook_signature(
        raw_body,
        request.headers.get("x-sepay-signature", ""),
        request.headers.get("x-sepay-timestamp", ""),
        settings.sepay_webhook_secret,
    ):
        raise HTTPException(status_code=401, detail="Chữ ký webhook SePay không hợp lệ")

    try:
        payload = json.loads(raw_body)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Dữ liệu webhook SePay không hợp lệ") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Dữ liệu webhook SePay không hợp lệ")

    transaction_id = payload.get("id")
    transfer_amount = payload.get("transferAmount")
    if (
        isinstance(transaction_id, bool)
        or not isinstance(transaction_id, int)
        or isinstance(transfer_amount, bool)
        or not isinstance(transfer_amount, int)
    ):
        raise HTTPException(status_code=400, detail="Thiếu mã hoặc số tiền giao dịch SePay")
    if transaction_id <= 0 or transfer_amount <= 0:
        raise HTTPException(status_code=400, detail="Mã hoặc số tiền giao dịch SePay không hợp lệ")
    if payload.get("transferType") != "in":
        return {"success": True}
    if str(payload.get("accountNumber", "")).strip() != settings.vietqr_account_number.strip():
        logger.warning("Ignoring SePay transaction for an unconfigured account")
        return {"success": True}

    normalized_text = re.sub(
        r"[^A-Z0-9]",
        "",
        f"{payload.get('code') or ''}{payload.get('content') or ''}".upper(),
    )
    ref_candidates = {
        token[:length]
        for token in re.findall(r"GM[0-9A-F]{9,20}", normalized_text)
        for length in range(9, len(token) + 1)
    }
    payment = (
        db.query(BankTransferPayment)
        .filter(BankTransferPayment.payment_reference.in_(ref_candidates))
        .first()
        if ref_candidates
        else None
    )
    if payment is None:
        return {"success": True}

    order = (
        db.query(Order)
        .options(selectinload(Order.bank_transfer_payment))
        .filter(Order.id == payment.order_id)
        .with_for_update()
        .populate_existing()
        .one()
    )
    payment = (
        db.query(BankTransferPayment)
        .filter(BankTransferPayment.id == payment.id)
        .with_for_update()
        .populate_existing()
        .one()
    )
    existing_transaction = (
        db.query(BankTransferPayment.id)
        .filter(BankTransferPayment.transaction_id == str(transaction_id))
        .one_or_none()
    )
    if existing_transaction is not None and existing_transaction.id != payment.id:
        return {"success": True}
    if order.payment_method != "sepay":
        logger.error("SePay reference %s is linked to a non-SePay-QR order", payment.payment_reference)
        return {"success": True}
    if payment.transaction_id == str(transaction_id):
        return {"success": True}
    if transfer_amount != round(order.total):
        logger.warning(
            "SePay amount mismatch for order %s: expected %s, received %s",
            order.id,
            round(order.total),
            transfer_amount,
        )
        return {"success": True}

    if payment.status in {"paid", "paid_late"} or order.payment_status == "paid":
        logger.warning("Additional SePay transfer received for already-paid order %s", order.id)
        return {"success": True}

    payment.transaction_id = str(transaction_id)
    if order.status == "cancelled" or order.payment_status == "failed":
        payment.status = "paid_late"
        order.payment_status = "paid"
        message = (
            f"SePay xác nhận chuyển khoản muộn cho đơn #{order.id} đã hủy. "
            "Vui lòng liên hệ cửa hàng để được hỗ trợ."
        )
    else:
        payment.status = "paid"
        order.payment_status = "paid"
        message = f"SePay đã xác nhận thanh toán cho đơn hàng #{order.id}."
    if order.user_id is not None:
        db.add(
            UserNotification(
                user_id=order.user_id,
                order_id=order.id,
                status=order.status,
                message=message,
            )
        )
    db.commit()
    if order.user_id is not None and payment.status == "paid":
        customer = db.get(User, order.user_id)
        if customer and customer.email:
            from ..services.email import send_order_status_email_async

            send_order_status_email_async(
                to_email=customer.email,
                customer_name=order.customer_name or customer.full_name or customer.username,
                order_id=order.id,
                status_label="đã xác nhận thanh toán QR SePay",
                total=order.total,
                note="Cửa hàng đang tiến hành chuẩn bị và giao đơn hàng cho bạn.",
            )
    return {"success": True}


@router.post("/orders/{order_id}/cancel-pending")
def cancel_pending_online_order(
    order_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(get_current_user),
):
    order = (
        db.query(Order)
        .options(
            selectinload(Order.items).selectinload(OrderItem.product),
        )
        .filter(Order.id == order_id)
        .with_for_update()
        .one_or_none()
    )
    if order is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn hàng")
    user_id = user["id"] if isinstance(user, dict) else user.id
    is_manager = has_permission(user, "orders:update")
    if not is_manager and order.user_id != user_id:
        raise HTTPException(status_code=403, detail="Bạn không có quyền hủy đơn hàng này")
    if order.payment_status != "pending" or order.status != "pending":
        raise HTTPException(status_code=400, detail="Chỉ có thể hủy đơn trực tuyến đang chờ thanh toán")

    changed_by = user["username"] if isinstance(user, dict) else user.username
    claimed = (
        db.query(Order)
        .filter(
            Order.id == order.id,
            Order.payment_method == order.payment_method,
            Order.payment_status == "pending",
            Order.status == "pending",
        )
        .update(
            {Order.status: "cancelled", Order.payment_status: "failed"},
            synchronize_session=False,
        )
    )
    if claimed != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="Giao dịch vừa được cập nhật; hãy tải lại")
    payment = (
        db.query(BankTransferPayment)
        .filter(BankTransferPayment.order_id == order.id)
        .with_for_update()
        .one_or_none()
    )
    if payment is not None:
        payment.status = "cancelled"
    order.payment_status = "failed"
    order.status = "cancelled"
    cancel_order_resources(db, order, changed_by)
    db.add(
        OrderStatusHistory(
            order_id=order.id,
            status="cancelled",
            changed_by=changed_by,
        )
    )
    if order.user_id is not None:
        db.add(
            UserNotification(
                user_id=order.user_id,
                order_id=order.id,
                status="cancelled",
                message=f"Đơn hàng thanh toán QR #{order.id} chưa thanh toán đã được hủy.",
            )
        )
    db.commit()
    return {"ok": True, "order_id": order.id, "status": order.status, "payment_status": order.payment_status}


@router.get("/orders/{order_id}")
def get_payment_status(
    order_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("payments:read")),
):
    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn hàng")
    user_id = user["id"] if isinstance(user, dict) else user.id
    if not has_permission(user, "orders:read") and order.user_id != user_id:
        raise HTTPException(status_code=403, detail="Bạn không có quyền xem trạng thái thanh toán")
    expire_overdue_vietqr_orders(db, order_id=order_id)
    db.refresh(order)
    return {
        "order_id": order.id,
        "order_status": order.status,
        "payment_method": order.payment_method,
        "payment_status": order.payment_status,
    }


@router.post("/orders/{order_id}/refund")
def mark_payment_refunded(
    order_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("orders:update")),
):
    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy đơn hàng")
    payment = (
        db.query(BankTransferPayment)
        .filter(BankTransferPayment.order_id == order.id)
        .with_for_update()
        .one_or_none()
    )
    if payment is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy giao dịch SePay")
    if payment.status == "refunded":
        raise HTTPException(status_code=400, detail="Giao dịch này đã được đánh dấu hoàn tiền")
    if payment.status != "paid_late" and not (order.status == "cancelled" and order.payment_status == "paid"):
        raise HTTPException(status_code=400, detail="Chỉ có thể hoàn tiền cho đơn đã hủy nhưng đã nhận chuyển khoản")

    actor = user["username"] if isinstance(user, dict) else user.username
    payment.status = "refunded"
    order.payment_status = "refunded"
    db.add(
        AdminAuditLog(
            actor=actor,
            action="refund_payment",
            target_type="order",
            target_id=str(order.id),
            detail=f"Đánh dấu đã hoàn tiền giao dịch {payment.transaction_id or payment.payment_reference}",
        )
    )
    if order.user_id is not None:
        db.add(
            UserNotification(
                user_id=order.user_id,
                order_id=order.id,
                status=order.status,
                message=f"Cửa hàng đã xác nhận hoàn tiền cho đơn hàng #{order.id}.",
            )
        )
    db.commit()
    return {"ok": True, "order_id": order.id, "payment_status": order.payment_status, "detail_status": payment.status}
