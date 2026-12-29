from app.deps import create_token, hash_password
from app.models import User


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def _create_user(client, username, role):
    from app.database import get_db
    from app.main import app

    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        user = User(
            username=username,
            email=f"{username}@example.com",
            full_name=username.title(),
            phone="0911111111",
            hashed_password=hash_password("password123"),
            role=role,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        return create_token(username=user.username, role=user.role, user_id=user.id)
    finally:
        db.close()


def test_customer_starts_thread_and_staff_replies(client):
    customer = auth(client.customer_token)
    staff = auth(_create_user(client, "staffer", "staff"))

    empty = client.get("/support/me", headers=customer)
    assert empty.status_code == 200
    assert empty.json() == {"conversation": None, "messages": []}

    sent = client.post("/support/me/messages", headers=customer, json={"body": "  Đơn #5 giao khi nào?  "})
    assert sent.status_code == 200
    assert sent.json()["body"] == "Đơn #5 giao khi nào?"
    assert sent.json()["sender_role"] == "customer"

    unread = client.get("/support/unread-count", headers=staff).json()
    assert unread == {"conversations": 1, "messages": 1}

    inbox = client.get("/support/conversations", headers=staff).json()
    assert len(inbox) == 1
    conversation_id = inbox[0]["id"]
    assert inbox[0]["unread_count"] == 1
    assert inbox[0]["customer_name"] == "Test Customer"

    reply = client.post(
        f"/support/conversations/{conversation_id}/messages",
        headers=staff,
        json={"body": "Chiều nay shipper sẽ giao ạ."},
    )
    assert reply.status_code == 200
    assert reply.json()["sender_role"] == "staff"
    assert client.get("/support/unread-count", headers=staff).json()["messages"] == 0

    thread = client.get("/support/me", headers=customer).json()
    assert thread["conversation"]["unread_count"] == 1
    assert thread["conversation"]["assigned_to"] == "staffer"
    assert [m["body"] for m in thread["messages"]] == ["Đơn #5 giao khi nào?", "Chiều nay shipper sẽ giao ạ."]

    newer = client.get(f"/support/me?after_id={sent.json()['id']}", headers=customer).json()
    assert [m["id"] for m in newer["messages"]] == [reply.json()["id"]]

    assert client.post("/support/me/read", headers=customer).status_code == 200
    assert client.get("/support/me", headers=customer).json()["conversation"]["unread_count"] == 0


def test_admin_can_close_and_customer_message_reopens(client):
    customer = auth(client.customer_token)
    admin = auth(client.admin_token)
    client.post("/support/me/messages", headers=customer, json={"body": "Xin chào"})
    conversation_id = client.get("/support/conversations", headers=admin).json()[0]["id"]

    closed = client.patch(f"/support/conversations/{conversation_id}", headers=admin, json={"status": "closed"})
    assert closed.status_code == 200
    assert closed.json()["status"] == "closed"
    assert client.get("/support/conversations?status=open", headers=admin).json() == []

    client.post("/support/me/messages", headers=customer, json={"body": "Tôi cần hỏi thêm"})
    thread = client.get(f"/support/conversations/{conversation_id}", headers=admin).json()
    assert thread["conversation"]["status"] == "open"
    roles = [m["sender_role"] for m in thread["messages"]]
    assert roles == ["customer", "system", "system", "customer"]

    assert client.post(f"/support/conversations/{conversation_id}/read", headers=admin).status_code == 200
    assert client.get("/support/unread-count", headers=admin).json()["conversations"] == 0


def test_support_permissions_are_enforced(client):
    customer = auth(client.customer_token)
    staff = auth(_create_user(client, "staff2", "staff"))
    other = auth(_create_user(client, "othercustomer", "customer"))

    assert client.get("/support/me").status_code == 401
    assert client.get("/support/conversations", headers=customer).status_code == 403
    assert client.get("/support/unread-count", headers=customer).status_code == 403
    assert client.post("/support/me/messages", headers=staff, json={"body": "hi"}).status_code == 403
    assert client.post("/support/me/messages", headers=auth(client.admin_token), json={"body": "hi"}).status_code == 403

    client.post("/support/me/messages", headers=customer, json={"body": "Riêng tư"})
    assert client.get("/support/me", headers=other).json() == {"conversation": None, "messages": []}

    assert client.post("/support/me/messages", headers=customer, json={"body": "   "}).status_code == 422
    assert client.post("/support/me/messages", headers=customer, json={"body": "x" * 2001}).status_code == 422
    assert client.get("/support/conversations/999", headers=staff).status_code == 404


def test_customer_message_rate_limit(client):
    customer = auth(client.customer_token)
    for index in range(15):
        assert client.post("/support/me/messages", headers=customer, json={"body": f"tin {index}"}).status_code == 200
    blocked = client.post("/support/me/messages", headers=customer, json={"body": "spam"})
    assert blocked.status_code == 429


def test_ai_support_auto_reply(client):
    customer = auth(client.customer_token)
    assert client.post("/support/me/ai-reply", headers=customer).status_code == 404

    sent = client.post("/support/me/messages", headers=customer, json={"body": "Hướng dẫn thanh toán QR SePay giúp tôi"})
    assert sent.status_code == 200

    ai_reply = client.post("/support/me/ai-reply", headers=customer)
    assert ai_reply.status_code == 200
    data = ai_reply.json()
    assert data["sender_role"] == "ai"
    assert "SePay" in data["body"] or "QR" in data["body"]

    # Calling ai-reply again before a new customer message should be idempotent.
    second_ai = client.post("/support/me/ai-reply", headers=customer)
    assert second_ai.status_code == 200
    assert second_ai.json()["id"] == data["id"]
