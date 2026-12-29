"""Customer support chat between customers and staff/admins.

Each customer has a single support thread. Customers read and write their own
thread; staff and admins see an inbox of all threads, reply, and open/close
them. Clients poll with ``after_id`` to fetch only new messages.
"""

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case, func, or_
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import require_permission
from ..models import Coupon, Order, Product, SupportConversation, SupportMessage, User
from ..schemas import (
    SupportConversationOut,
    SupportMessageIn,
    SupportMessageOut,
    SupportStatusIn,
    SupportThreadOut,
)
from ..services.gemini import generate_support_reply

router = APIRouter(prefix="/support", tags=["support chat"])

CUSTOMER_RATE_LIMIT = 15  # messages per minute per customer
STAFF_ROLES = ("staff", "admin", "system")


def _require_customer(user: User | dict) -> User:
    if isinstance(user, dict) or user.role != "customer":
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể dùng khung chat hỗ trợ")
    return user


def _actor(user: User | dict) -> tuple[int | None, str, str]:
    if isinstance(user, dict):
        return user["id"], user["role"], user.get("full_name") or user["username"]
    return user.id, user.role, user.full_name or user.username


def _actor_username(user: User | dict) -> str:
    return user["username"] if isinstance(user, dict) else user.username


def _unread_for_customer(db: Session, conversation: SupportConversation) -> int:
    return (
        db.query(func.count(SupportMessage.id))
        .filter(
            SupportMessage.conversation_id == conversation.id,
            SupportMessage.sender_role != "customer",
            SupportMessage.id > (conversation.customer_last_read_message_id or 0),
        )
        .scalar()
        or 0
    )


def _conversation_out(
    conversation: SupportConversation,
    customer: User,
    unread_count: int,
    last_message: SupportMessage | None,
) -> SupportConversationOut:
    return SupportConversationOut(
        id=conversation.id,
        customer_id=conversation.customer_id,
        customer_name=customer.full_name or customer.username,
        customer_email=customer.email or "",
        customer_phone=customer.phone or "",
        status=conversation.status,
        assigned_to=conversation.assigned_to,
        created_at=conversation.created_at,
        last_message_at=conversation.last_message_at,
        last_message_preview=(last_message.body[:120] if last_message else ""),
        last_message_role=(last_message.sender_role if last_message else None),
        unread_count=unread_count,
    )


def _last_message(db: Session, conversation_id: int) -> SupportMessage | None:
    return (
        db.query(SupportMessage)
        .filter(SupportMessage.conversation_id == conversation_id)
        .order_by(SupportMessage.id.desc())
        .first()
    )


def _messages(db: Session, conversation_id: int, after_id: int | None, limit: int) -> list[SupportMessage]:
    query = db.query(SupportMessage).filter(SupportMessage.conversation_id == conversation_id)
    if after_id:
        return query.filter(SupportMessage.id > after_id).order_by(SupportMessage.id.asc()).limit(limit).all()
    # Initial load: newest ``limit`` messages, returned oldest first.
    newest = query.order_by(SupportMessage.id.desc()).limit(limit).all()
    return list(reversed(newest))


def _add_message(
    db: Session,
    conversation: SupportConversation,
    sender_user_id: int | None,
    sender_role: str,
    sender_name: str,
    body: str,
) -> SupportMessage:
    message = SupportMessage(
        conversation_id=conversation.id,
        sender_user_id=sender_user_id,
        sender_role=sender_role,
        sender_name=sender_name[:120],
        body=body,
    )
    db.add(message)
    conversation.last_message_at = datetime.utcnow()
    db.flush()
    return message


# ---------------------------------------------------------------------------
# Customer endpoints
# ---------------------------------------------------------------------------


@router.get("/me", response_model=SupportThreadOut)
def get_my_thread(
    after_id: int | None = Query(default=None, ge=0),
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("support:chat")),
):
    customer = _require_customer(user)
    conversation = (
        db.query(SupportConversation)
        .filter(SupportConversation.customer_id == customer.id)
        .one_or_none()
    )
    if conversation is None:
        return SupportThreadOut(conversation=None, messages=[])
    return SupportThreadOut(
        conversation=_conversation_out(
            conversation,
            customer,
            _unread_for_customer(db, conversation),
            _last_message(db, conversation.id),
        ),
        messages=[
            SupportMessageOut.model_validate(message)
            for message in _messages(db, conversation.id, after_id, limit)
        ],
    )


@router.post("/me/messages", response_model=SupportMessageOut)
def send_my_message(
    body: SupportMessageIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("support:chat")),
):
    customer = _require_customer(user)
    conversation = (
        db.query(SupportConversation)
        .filter(SupportConversation.customer_id == customer.id)
        .one_or_none()
    )
    if conversation is None:
        conversation = SupportConversation(customer_id=customer.id, status="open")
        db.add(conversation)
        db.flush()
    else:
        recent = (
            db.query(func.count(SupportMessage.id))
            .filter(
                SupportMessage.conversation_id == conversation.id,
                SupportMessage.sender_role == "customer",
                SupportMessage.created_at >= datetime.utcnow() - timedelta(minutes=1),
            )
            .scalar()
            or 0
        )
        if recent >= CUSTOMER_RATE_LIMIT:
            raise HTTPException(status_code=429, detail="Bạn gửi tin quá nhanh, vui lòng đợi một chút")
        if conversation.status == "closed":
            conversation.status = "open"
            _add_message(db, conversation, None, "system", "Hệ thống", "Khách hàng đã mở lại cuộc trò chuyện.")

    message = _add_message(
        db, conversation, customer.id, "customer", customer.full_name or customer.username, body.body
    )
    conversation.customer_last_read_message_id = message.id
    db.commit()
    db.refresh(message)
    return SupportMessageOut.model_validate(message)


@router.post("/me/ai-reply", response_model=SupportMessageOut)
async def ai_reply_my_thread(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("support:chat")),
):
    """Tự động tạo phản hồi từ Trợ lý AI GreenMart cho tin nhắn mới nhất của khách."""
    customer = _require_customer(user)
    conversation = (
        db.query(SupportConversation)
        .filter(SupportConversation.customer_id == customer.id)
        .one_or_none()
    )
    if conversation is None:
        raise HTTPException(status_code=404, detail="Chưa có cuộc trò chuyện hỗ trợ")

    recent_messages = _messages(db, conversation.id, None, 10)
    last_customer_msg = next((m for m in reversed(recent_messages) if m.sender_role == "customer"), None)
    if last_customer_msg is None:
        raise HTTPException(status_code=400, detail="Chưa có tin nhắn khách hàng để AI phản hồi")

    # Nếu đã có phản hồi AI/nhân viên sau tin nhắn khách mới nhất thì trả về luôn, tránh trùng lặp.
    already_replied = next(
        (m for m in reversed(recent_messages) if m.id > last_customer_msg.id and m.sender_role in ("ai", "staff", "admin")),
        None,
    )
    if already_replied is not None:
        return SupportMessageOut.model_validate(already_replied)

    now = datetime.utcnow()
    products = [
        {
            "id": p.id,
            "name": p.name,
            "category": p.category,
            "price": p.price,
            "discount_percent": p.discount_percent,
            "unit": p.unit,
            "stock": p.stock,
            "origin": p.origin,
        }
        for p in db.query(Product).filter(Product.is_active.is_(True)).order_by(Product.id.desc()).limit(60).all()
    ]
    orders = [
        {
            "id": o.id,
            "total": o.total,
            "status": o.status,
            "payment_status": o.payment_status,
        }
        for o in db.query(Order).filter(Order.user_id == customer.id).order_by(Order.id.desc()).limit(3).all()
    ]
    coupons = [
        {
            "code": c.code,
            "discount_type": c.discount_type,
            "value": c.value,
            "min_order": c.min_order,
        }
        for c in db.query(Coupon)
        .filter(
            Coupon.is_active == 1,
            or_(Coupon.starts_at.is_(None), Coupon.starts_at <= now),
            or_(Coupon.ends_at.is_(None), Coupon.ends_at >= now),
        )
        .limit(8)
        .all()
    ]
    history = [{"sender_role": m.sender_role, "body": m.body} for m in recent_messages[-6:]]
    ai_result = await generate_support_reply(
        question=last_customer_msg.body,
        customer_name=customer.full_name or customer.username,
        products=products,
        orders=orders,
        coupons=coupons,
        history=history,
    )
    ai_message = _add_message(
        db,
        conversation,
        None,
        "ai",
        "Trợ lý AI GreenMart",
        ai_result["reply"],
    )
    db.commit()
    db.refresh(ai_message)
    return SupportMessageOut.model_validate(ai_message)


@router.post("/me/read")
def mark_my_thread_read(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("support:chat")),
):
    customer = _require_customer(user)
    conversation = (
        db.query(SupportConversation)
        .filter(SupportConversation.customer_id == customer.id)
        .one_or_none()
    )
    if conversation is not None:
        last = _last_message(db, conversation.id)
        conversation.customer_last_read_message_id = last.id if last else 0
        db.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Staff / admin endpoints
# ---------------------------------------------------------------------------


def _staff_unread_subquery(db: Session):
    return (
        db.query(
            SupportMessage.conversation_id.label("conversation_id"),
            func.count(SupportMessage.id).label("unread"),
        )
        .join(SupportConversation, SupportConversation.id == SupportMessage.conversation_id)
        .filter(
            SupportMessage.sender_role == "customer",
            SupportMessage.id > SupportConversation.staff_last_read_message_id,
        )
        .group_by(SupportMessage.conversation_id)
        .subquery()
    )


@router.get("/unread-count")
def staff_unread_count(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("support:manage")),
):
    unread = _staff_unread_subquery(db)
    conversations, messages = db.query(
        func.count(unread.c.conversation_id), func.coalesce(func.sum(unread.c.unread), 0)
    ).one()
    return {"conversations": int(conversations or 0), "messages": int(messages or 0)}


@router.get("/conversations", response_model=list[SupportConversationOut])
def list_conversations(
    status: str | None = Query(default=None, pattern="^(open|closed)$"),
    q: str | None = Query(default=None, max_length=120),
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("support:manage")),
):
    unread = _staff_unread_subquery(db)
    query = (
        db.query(SupportConversation, User, func.coalesce(unread.c.unread, 0))
        .join(User, User.id == SupportConversation.customer_id)
        .outerjoin(unread, unread.c.conversation_id == SupportConversation.id)
    )
    if status:
        query = query.filter(SupportConversation.status == status)
    if q and q.strip():
        term = f"%{q.strip()}%"
        query = query.filter(
            or_(User.full_name.ilike(term), User.email.ilike(term), User.phone.ilike(term), User.username.ilike(term))
        )
    rows = (
        query.order_by(
            case((func.coalesce(unread.c.unread, 0) > 0, 0), else_=1),
            SupportConversation.last_message_at.desc(),
        )
        .limit(limit)
        .all()
    )
    return [
        _conversation_out(conversation, customer, int(unread_count or 0), _last_message(db, conversation.id))
        for conversation, customer, unread_count in rows
    ]


def _get_conversation(db: Session, conversation_id: int) -> tuple[SupportConversation, User]:
    row = (
        db.query(SupportConversation, User)
        .join(User, User.id == SupportConversation.customer_id)
        .filter(SupportConversation.id == conversation_id)
        .one_or_none()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy cuộc trò chuyện")
    return row


def _staff_unread(db: Session, conversation: SupportConversation) -> int:
    return (
        db.query(func.count(SupportMessage.id))
        .filter(
            SupportMessage.conversation_id == conversation.id,
            SupportMessage.sender_role == "customer",
            SupportMessage.id > (conversation.staff_last_read_message_id or 0),
        )
        .scalar()
        or 0
    )


@router.get("/conversations/{conversation_id}", response_model=SupportThreadOut)
def get_conversation(
    conversation_id: int,
    after_id: int | None = Query(default=None, ge=0),
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("support:manage")),
):
    conversation, customer = _get_conversation(db, conversation_id)
    return SupportThreadOut(
        conversation=_conversation_out(
            conversation, customer, _staff_unread(db, conversation), _last_message(db, conversation.id)
        ),
        messages=[
            SupportMessageOut.model_validate(message)
            for message in _messages(db, conversation.id, after_id, limit)
        ],
    )


@router.post("/conversations/{conversation_id}/messages", response_model=SupportMessageOut)
def reply_to_conversation(
    conversation_id: int,
    body: SupportMessageIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("support:manage")),
):
    conversation, _customer = _get_conversation(db, conversation_id)
    sender_id, role, name = _actor(user)
    if conversation.status == "closed":
        conversation.status = "open"
    if not conversation.assigned_to:
        conversation.assigned_to = _actor_username(user)
    message = _add_message(db, conversation, sender_id, role if role in STAFF_ROLES else "staff", name, body.body)
    # Replying implies the staff member has read everything up to now.
    conversation.staff_last_read_message_id = message.id
    db.commit()
    db.refresh(message)
    return SupportMessageOut.model_validate(message)


@router.post("/conversations/{conversation_id}/read")
def mark_conversation_read(
    conversation_id: int,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("support:manage")),
):
    conversation, _customer = _get_conversation(db, conversation_id)
    last = _last_message(db, conversation.id)
    conversation.staff_last_read_message_id = last.id if last else 0
    db.commit()
    return {"ok": True}


@router.patch("/conversations/{conversation_id}", response_model=SupportConversationOut)
def update_conversation_status(
    conversation_id: int,
    body: SupportStatusIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("support:manage")),
):
    conversation, customer = _get_conversation(db, conversation_id)
    if conversation.status != body.status:
        conversation.status = body.status
        _, _, name = _actor(user)
        text = (
            f"{name} đã đóng cuộc trò chuyện. Bạn có thể nhắn tin bất cứ lúc nào để mở lại."
            if body.status == "closed"
            else f"{name} đã mở lại cuộc trò chuyện."
        )
        _add_message(db, conversation, None, "system", "Hệ thống", text)
        db.commit()
    return _conversation_out(
        conversation, customer, _staff_unread(db, conversation), _last_message(db, conversation.id)
    )
