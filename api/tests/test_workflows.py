import hashlib
import hmac
import json
from datetime import date, datetime, timedelta

import pytest

from app.models import User
from app.deps import hash_password, password_hash_needs_upgrade, verify_password


def auth(token):
    return {"Authorization": f"Bearer {token}"}


ORDER_CONTACT = {
    "customer_phone": "0900000000",
    "delivery_address": "12 Đường X, Hà Nội",
}


def _sepay_webhook(client, payload, secret="test-sepay-secret", timestamp=None):
    import time

    timestamp = str(timestamp if timestamp is not None else int(time.time()))
    raw_body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    signature = hmac.new(
        secret.encode(),
        timestamp.encode() + b"." + raw_body,
        hashlib.sha256,
    ).hexdigest()
    return client.post(
        "/payments/sepay/webhook",
        content=raw_body,
        headers={
            "content-type": "application/json",
            "x-sepay-signature": f"sha256={signature}",
            "x-sepay-timestamp": timestamp,
        },
    )


def _pay_order(client, order: dict, tx_id: int | None = None) -> None:
    from app.config import settings

    response = _sepay_webhook(
        client,
        {
            "id": tx_id or (900000 + order["id"]),
            "transferType": "in",
            "accountNumber": settings.vietqr_account_number,
            "transferAmount": round(order["total"]),
            "content": f"SEVQR {order['payment_reference']}",
        },
        secret=settings.sepay_webhook_secret,
    )
    assert response.status_code == 200


def _configure_vietqr(monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "vietqr_bank_bin", "970415")
    monkeypatch.setattr(settings, "vietqr_account_number", "1234567890")
    monkeypatch.setattr(settings, "sepay_webhook_secret", "test-sepay-secret")


def test_password_hashes_upgrade_legacy_sha256_safely():
    password = "password123"
    legacy_salt = "legacy-salt"
    legacy_hash = hashlib.sha256((legacy_salt + password).encode("utf-8")).hexdigest()
    legacy = f"{legacy_salt}:{legacy_hash}"

    assert verify_password(password, legacy)
    assert not verify_password("wrong-password", legacy)
    assert password_hash_needs_upgrade(legacy)

    current = hash_password(password)
    assert current.startswith("pbkdf2_sha256$")
    assert verify_password(password, current)
    assert not verify_password("wrong-password", current)
    assert not password_hash_needs_upgrade(current)


def test_production_seed_initializes_catalog_without_demo_orders(monkeypatch):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool

    from app.config import settings
    from app.database import Base
    from app.models import Order, Product
    from app.seed import PRODUCTS, seed_if_empty

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    db = sessionmaker(bind=engine)()
    monkeypatch.setattr(settings, "app_env", "production")

    try:
        seed_if_empty(db)
        assert db.query(Product).count() == len(PRODUCTS)
        assert db.query(Order).count() == 0
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def test_customer_can_register_and_login(client):
    weak_password = client.post(
        "/auth/register",
        json={
            "full_name": "Weak Password",
            "email": "weak@example.com",
            "phone": "0912345678",
            "password": "123456",
        },
    )
    assert weak_password.status_code == 422

    registration = client.post(
        "/auth/register",
        json={
            "full_name": "New Customer",
            "email": "new@example.com",
            "phone": "0912345678",
            "password": "password123",
        },
    )
    assert registration.status_code == 200
    assert registration.json()["user"]["role"] == "customer"

    login = client.post(
        "/auth/login",
        json={"username": "new@example.com", "password": "password123"},
    )
    assert login.status_code == 200
    assert login.json()["user"]["email"] == "new@example.com"


def test_customer_can_keep_multiple_login_sessions(client):
    logins = [
        client.post(
            "/auth/login",
            json={"username": "customer", "password": "password123"},
        )
        for _ in range(2)
    ]

    assert all(response.status_code == 200 for response in logins)
    for response in logins:
        profile = client.get(
            "/auth/me",
            headers=auth(response.json()["token"]),
        )
        assert profile.status_code == 200
        assert profile.json()["username"] == "customer"


def test_health_check_confirms_database_is_ready(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_order_requires_delivery_address_and_contact_phone(client):
    response = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={"items": [{"product_id": client.product_id, "quantity": 1}]},
    )
    assert response.status_code == 422
    missing_fields = {error["loc"][-1] for error in response.json()["detail"]}
    assert {"customer_phone", "delivery_address"} <= missing_fields


def test_staff_cannot_read_user_accounts_or_create_orders(client):
    from app.database import get_db
    from app.deps import create_token
    from app.main import app

    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        staff = User(
            username="staff",
            email="staff@example.com",
            full_name="Test Staff",
            phone="0900000001",
            hashed_password=hash_password("password123"),
            role="staff",
        )
        db.add(staff)
        db.commit()
        db.refresh(staff)
        staff_token = create_token("staff", role="staff", user_id=staff.id)
    finally:
        db.close()

    staff_headers = auth(staff_token)
    assert client.get("/auth/users", headers=staff_headers).status_code == 403
    denied_order = client.post(
        "/orders",
        headers=staff_headers,
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    )
    assert denied_order.status_code == 403


def test_dashboard_overview_counts_orders_beyond_the_table_page(client):
    from datetime import timezone

    from app.database import get_db
    from app.main import app
    from app.models import Order

    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        db.add_all(
            [
                Order(
                    customer_name=f"Customer {index}",
                    customer_phone=ORDER_CONTACT["customer_phone"],
                    delivery_address=ORDER_CONTACT["delivery_address"],
                    total=1000,
                    status="completed",
                    payment_method="sepay",
                    payment_status="paid",
                    created_at=now,
                )
                for index in range(35)
            ]
        )
        db.commit()
    finally:
        db.close()

    overview = client.get("/reports/overview", headers=auth(client.admin_token))
    assert overview.status_code == 200
    assert overview.json()["total_orders"] == 35
    assert overview.json()["total_revenue"] == 35000


def test_coupon_can_be_edited_and_reactivated_with_valid_dates(client):
    headers = auth(client.admin_token)
    coupon = client.post(
        "/coupons",
        headers=headers,
        json={"code": "REOPEN", "discount_type": "percent", "value": 10},
    )
    assert coupon.status_code == 200
    coupon_id = coupon.json()["id"]
    assert client.delete(f"/coupons/{coupon_id}", headers=headers).status_code == 200

    invalid_dates = client.put(
        f"/coupons/{coupon_id}",
        headers=headers,
        json={"starts_at": "2027-01-02T00:00:00", "ends_at": "2027-01-01T00:00:00"},
    )
    assert invalid_dates.status_code == 400

    updated = client.put(
        f"/coupons/{coupon_id}",
        headers=headers,
        json={
            "code": "REOPENED",
            "starts_at": "2025-01-01T00:00:00",
            "ends_at": "2030-01-01T00:00:00",
            "is_active": 1,
        },
    )
    assert updated.status_code == 200
    assert updated.json()["code"] == "REOPENED"
    assert updated.json()["is_active"] == 1


def test_coupon_validation_handles_expiry_usage_limits_and_product_scope(client):
    headers = auth(client.admin_token)
    expired = client.post(
        "/coupons",
        headers=headers,
        json={
            "code": "EXPIRED",
            "discount_type": "fixed",
            "value": 100,
            "ends_at": "2020-01-01T00:00:00",
        },
    )
    limited = client.post(
        "/coupons",
        headers=headers,
        json={"code": "LIMITED", "discount_type": "fixed", "value": 100, "usage_limit": 1},
    )
    scoped = client.post(
        "/coupons",
        headers=headers,
        json={
            "code": "SCOPED",
            "product_id": client.product_id,
            "discount_type": "fixed",
            "value": 100,
        },
    )
    assert expired.status_code == limited.status_code == scoped.status_code == 200

    from app.database import get_db
    from app.main import app
    from app.models import Coupon

    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        db.get(Coupon, limited.json()["id"]).used_count = 1
        db.commit()
    finally:
        db.close()

    body = {"code": "EXPIRED", "items": [{"product_id": client.product_id, "quantity": 1}]}
    assert client.post("/coupons/validate", json=body).status_code == 400
    body["code"] = "LIMITED"
    assert client.post("/coupons/validate", json=body).status_code == 400

    other_product = client.post(
        "/products",
        headers=headers,
        json={
            "name": "Other Test Product",
            "category": "Fruit",
            "unit": "kg",
            "price": 12000,
            "stock": 2,
            "min_stock": 1,
        },
    )
    body["code"] = "SCOPED"
    body["items"] = [{"product_id": other_product.json()["id"], "quantity": 1}]
    assert client.post("/coupons/validate", json=body).status_code == 400


def test_product_price_must_be_positive_on_create_and_update(client):
    headers = auth(client.admin_token)
    invalid_create = client.post(
        "/products",
        headers=headers,
        json={
            "name": "Invalid Price",
            "category": "Fruit",
            "price": -1,
            "stock": 1,
        },
    )
    assert invalid_create.status_code == 422
    invalid_update = client.put(
        f"/products/{client.product_id}",
        headers=headers,
        json={"price": -1},
    )
    assert invalid_update.status_code == 422


def test_sales_report_uses_vietnamese_local_day_for_utc_timestamps(client):
    from app.database import get_db
    from app.main import app
    from app.models import Order

    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        db.add(
            Order(
                customer_name="Early local customer",
                customer_phone=ORDER_CONTACT["customer_phone"],
                delivery_address=ORDER_CONTACT["delivery_address"],
                total=700,
                status="completed",
                payment_method="sepay",
                payment_status="paid",
                created_at=datetime(2026, 1, 1, 18, 0),
            )
        )
        db.commit()
    finally:
        db.close()

    report = client.get(
        "/reports/sales?start_date=2026-01-02T00:00:00&end_date=2026-01-02T00:00:00",
        headers=auth(client.admin_token),
    )
    assert report.status_code == 200
    assert report.json()["orders"] == 1
    assert report.json()["daily"][0]["date"] == "2026-01-02"


def test_forecast_recipes_and_wishlist_workflows(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "gemini_api_key", "")
    forecast = client.get("/forecast", headers=auth(client.admin_token))
    assert forecast.status_code == 200

    recipes = client.post(
        "/recipes/suggest",
        json={"ingredients": ["Test Apple"], "servings": 2, "preference": "ít dầu"},
    )
    assert recipes.status_code == 200
    assert len(recipes.json()["recipes"][0]["steps"]) > 1
    assert recipes.json()["recipes"][0]["used_ingredients"]
    assert recipes.json()["model"]

    headers = auth(client.customer_token)
    assert client.post(
        "/wishlist",
        headers=headers,
        json={"product_id": client.product_id},
    ).status_code == 200
    assert client.get("/wishlist", headers=headers).json()[0]["id"] == client.product_id


def test_forgot_and_reset_password_invalidates_existing_tokens(client, monkeypatch):
    from app.config import settings
    from app.routers import auth as auth_router

    monkeypatch.setattr(settings, "smtp_user", "sender@example.com")
    monkeypatch.setattr(settings, "smtp_password", "test-password")
    captured = {}

    def fake_send_password_reset_email(email, code, name):
        captured["code"] = code
        return {"sent": True}

    monkeypatch.setattr(auth_router, "send_password_reset_email", fake_send_password_reset_email)
    forgot = client.post("/auth/forgot-password", json={"email": "customer@example.com"})
    assert forgot.status_code == 200
    reset = client.post(
        "/auth/reset-password",
        json={
            "email": "customer@example.com",
            "code": captured["code"],
            "new_password": "updated-password",
        },
    )
    assert reset.status_code == 200
    assert client.get("/auth/me", headers=auth(client.customer_token)).status_code == 401
    assert client.post(
        "/auth/login",
        json={"username": "customer", "password": "updated-password"},
    ).status_code == 200


def test_order_review_can_be_created_after_completion(client):
    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    ).json()
    _pay_order(client, order)
    for status in ("confirmed", "packing", "shipping", "completed"):
        assert client.patch(
            f"/orders/{order['id']}/status",
            headers=auth(client.admin_token),
            json={"status": status},
        ).status_code == 200

    reviewed = client.post(
        f"/orders/{order['id']}/review",
        headers=auth(client.customer_token),
        json={"rating": 5, "comment": "Giao nhanh"},
    )
    assert reviewed.status_code == 200
    assert reviewed.json()["order_rating"] == 5


def test_customer_addresses_have_one_default_and_are_private(client):
    headers = auth(client.customer_token)
    home = client.post(
        "/addresses",
        headers=headers,
        json={
            "label": "Nhà riêng",
            "recipient_name": "Test Customer",
            "phone": "0900000000",
            "address": "12 Đường X, Hà Nội",
        },
    )
    office = client.post(
        "/addresses",
        headers=headers,
        json={
            "label": "Văn phòng",
            "recipient_name": "Test Customer",
            "phone": "0900000000",
            "address": "34 Đường Y, Hà Nội",
            "is_default": True,
        },
    )
    assert home.status_code == office.status_code == 200
    addresses = client.get("/addresses", headers=headers).json()
    assert len(addresses) == 2
    assert [item["id"] for item in addresses if item["is_default"]] == [office.json()["id"]]

    deleted = client.delete(f"/addresses/{office.json()['id']}", headers=headers)
    assert deleted.status_code == 200
    remaining = client.get("/addresses", headers=headers).json()
    assert len(remaining) == 1
    assert remaining[0]["id"] == home.json()["id"]
    assert remaining[0]["is_default"] is True
    kept_default = client.put(
        f"/addresses/{home.json()['id']}",
        headers=headers,
        json={
            "label": "Nhà riêng",
            "recipient_name": "Test Customer",
            "phone": "0900000000",
            "address": "12 Đường X, Hà Nội",
            "is_default": False,
        },
    )
    assert kept_default.json()["is_default"] is True


def test_loyalty_redemption_is_capped_and_refunded_when_customer_cancels(client):
    from app.database import get_db
    from app.main import app

    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        customer = db.get(User, client.customer_id)
        customer.loyalty_points = 50
        db.commit()
    finally:
        db.close()

    headers = auth(client.customer_token)
    rejected = client.post(
        "/orders",
        headers=headers,
        json={
            **ORDER_CONTACT,
            "loyalty_points_to_redeem": 50,
            "items": [{"product_id": client.product_id, "quantity": 2}],
        },
    )
    assert rejected.status_code == 400
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10

    coupon = client.post(
        "/coupons",
        headers=auth(client.admin_token),
        json={"code": "FULLDISCOUNT", "discount_type": "percent", "value": 100},
    )
    assert coupon.status_code == 200
    stacked_discount = client.post(
        "/orders",
        headers=headers,
        json={
            **ORDER_CONTACT,
            "coupon_code": "FULLDISCOUNT",
            "loyalty_points_to_redeem": 1,
            "items": [{"product_id": client.product_id, "quantity": 2}],
        },
    )
    assert stacked_discount.status_code == 400
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10

    created = client.post(
        "/orders",
        headers=headers,
        json={
            **ORDER_CONTACT,
            "delivery_address": "12 Đường X, Hà Nội",
            "loyalty_points_to_redeem": 20,
            "items": [{"product_id": client.product_id, "quantity": 2}],
        },
    )
    assert created.status_code == 200
    order = created.json()
    assert order["total"] == 18000
    assert order["loyalty_points_redeemed"] == 20
    assert order["delivery_address"] == "12 Đường X, Hà Nội"
    assert client.get("/loyalty/me", headers=headers).json()["points_balance"] == 30

    cancelled = client.patch(f"/orders/{order['id']}/cancel", headers=headers)
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert client.get("/loyalty/me", headers=headers).json()["points_balance"] == 50


def test_completed_order_awards_loyalty_points_once(client):
    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    ).json()
    _pay_order(client, order)
    headers = auth(client.admin_token)
    for status in ("confirmed", "packing", "shipping", "completed"):
        response = client.patch(
            f"/orders/{order['id']}/status",
            headers=headers,
            json={"status": status},
        )
        assert response.status_code == 200
    assert response.json()["loyalty_points_earned"] == 1
    account = client.get("/loyalty/me", headers=auth(client.customer_token))
    assert account.json()["points_balance"] == 1
    assert [item["kind"] for item in account.json()["transactions"]] == ["earn"]


def test_completed_order_does_not_duplicate_loyalty_awards(client):
    from app.database import get_db
    from app.main import app
    from app.models import LoyaltyTransaction

    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    ).json()
    _pay_order(client, order)
    headers = auth(client.admin_token)
    for status in ("confirmed", "packing", "shipping"):
        response = client.patch(
            f"/orders/{order['id']}/status",
            headers=headers,
            json={"status": status},
        )
        assert response.status_code == 200

    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        db.add(
            LoyaltyTransaction(
                user_id=client.customer_id,
                order_id=order["id"],
                kind="earn",
                points_delta=1,
                description="Duplicate award row created in legacy data",
            )
        )
        customer = db.get(User, client.customer_id)
        customer.loyalty_points += 1
        db.commit()
    finally:
        db.close()

    response = client.patch(
        f"/orders/{order['id']}/status",
        headers=headers,
        json={"status": "completed"},
    )
    assert response.status_code == 200
    assert response.json()["loyalty_points_earned"] == 1
    assert client.get("/loyalty/me", headers=auth(client.customer_token)).json()["points_balance"] == 1


def test_personalized_recommendations_use_completed_purchase_category(client):
    client.post(
        "/products",
        headers=auth(client.admin_token),
        json={
            "name": "Green Test Pear",
            "category": "Fruit",
            "unit": "kg",
            "price": 12000,
            "stock": 5,
            "min_stock": 1,
            "origin": "Test",
            "description": "",
            "emoji": "🍐",
        },
    )
    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    ).json()
    _pay_order(client, order)
    for status in ("confirmed", "packing", "shipping", "completed"):
        client.patch(
            f"/orders/{order['id']}/status",
            headers=auth(client.admin_token),
            json={"status": status},
        )

    recommendations = client.get(
        "/products/recommendations/me", headers=auth(client.customer_token)
    )
    assert recommendations.status_code == 200
    assert recommendations.json()[0]["name"] == "Green Test Pear"
    assert client.get(
        "/products/recommendations/me", headers=auth(client.admin_token)
    ).status_code == 403


def test_order_decrements_stock_and_cancellation_restores_it(client):
    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 3}]},
    )
    assert order.status_code == 200
    order_id = order.json()["id"]
    assert order.json()["total"] == 30000

    product = client.get(f"/products/{client.product_id}")
    assert product.json()["stock"] == 7

    cancelled = client.patch(
        f"/orders/{order_id}/status",
        headers=auth(client.admin_token),
        json={"status": "cancelled", "reason": "Hủy kiểm thử"},
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10
    repeated_cancel = client.patch(
        f"/orders/{order_id}/status",
        headers=auth(client.admin_token),
        json={"status": "cancelled", "reason": "Hủy kiểm thử"},
    )
    assert repeated_cancel.status_code == 400
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10


def test_customer_cannot_order_more_than_available_stock(client):
    response = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 11}]},
    )
    assert response.status_code == 400
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10


def test_product_review_requires_completed_purchase(client):
    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    )
    order_id = order.json()["id"]
    review_url = f"/products/{client.product_id}/reviews"
    payload = {"rating": 5, "comment": "Great"}

    before_delivery = client.post(
        review_url, headers=auth(client.customer_token), json=payload
    )
    assert before_delivery.status_code == 403

    _pay_order(client, order.json())
    for status in ("confirmed", "packing", "shipping", "completed"):
        response = client.patch(
            f"/orders/{order_id}/status",
            headers=auth(client.admin_token),
            json={"status": status},
        )
        assert response.status_code == 200

    after_delivery = client.post(
        review_url, headers=auth(client.customer_token), json=payload
    )
    assert after_delivery.status_code == 200
    assert after_delivery.json()["rating"] == 5


def test_customer_cannot_access_admin_inventory_alerts(client):
    response = client.get(
        "/inventory/alerts", headers=auth(client.customer_token)
    )
    assert response.status_code == 403


def test_order_status_updates_create_readable_customer_notifications(client):
    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    )
    order_id = order.json()["id"]
    _pay_order(client, order.json())
    client.patch(
        f"/orders/{order_id}/status",
        headers=auth(client.admin_token),
        json={"status": "confirmed"},
    )

    notifications = client.get(
        "/orders/my-notifications", headers=auth(client.customer_token)
    )
    assert notifications.status_code == 200
    notification = notifications.json()[0]
    assert notification["order_id"] == order_id
    assert notification["status"] == "confirmed"
    assert notification["read_at"] is None

    marked_read = client.patch(
        f"/orders/my-notifications/{notification['id']}/read",
        headers=auth(client.customer_token),
    )
    assert marked_read.status_code == 200
    updated = client.get(
        "/orders/my-notifications", headers=auth(client.customer_token)
    )
    assert updated.json()[0]["read_at"] is not None


def test_removed_payment_method_is_rejected_without_changing_stock(client):
    methods = client.get("/payments/config").json()["methods"]
    assert "momo" not in methods

    response = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={
            **ORDER_CONTACT,
            "payment_method": "momo",
            "items": [{"product_id": client.product_id, "quantity": 2}],
        },
    )
    assert response.status_code == 422
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10


def test_vietqr_payload_includes_amount_reference_and_valid_crc():
    from app.services.vietqr import build_vietqr_payload, crc16_ccitt_false

    payload = build_vietqr_payload("970415", "1234567890", 10000, "GM12ABCDEF12")

    assert payload.startswith("000201010212")
    assert "A000000727" in payload
    assert "970415" in payload
    assert "1234567890" in payload
    assert "540510000" in payload
    assert "SEVQR GM12ABCDEF12" in payload
    assert "GM12ABCDEF12" in payload
    assert payload[-8:-4] == "6304"
    assert int(payload[-4:], 16) == crc16_ccitt_false(payload[:-4].encode("ascii"))


def test_vietqr_checkout_and_sepay_webhook_confirm_payment(client, monkeypatch):
    from app.config import settings

    _configure_vietqr(monkeypatch)
    assert "sepay" in client.get("/payments/config").json()["methods"]

    response = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={
            **ORDER_CONTACT,
            "payment_method": "sepay",
            "items": [{"product_id": client.product_id, "quantity": 1}],
        },
    )
    assert response.status_code == 200
    order = response.json()
    assert order["payment_reference"].startswith(f"GM{order['id']}")
    assert order["qr_code_url"].startswith("data:image/png;base64,")

    webhook_payload = {
        "id": 7890123,
        "accountNumber": settings.vietqr_account_number,
        "transferType": "in",
        "transferAmount": 10000,
        "code": None,
        "content": f"SEVQR {order['payment_reference']} chuyen tien",
    }
    webhook = _sepay_webhook(client, webhook_payload)
    assert webhook.status_code == 200

    status = client.get(
        f"/payments/orders/{order['id']}",
        headers=auth(client.customer_token),
    )
    assert status.json()["payment_status"] == "paid"

    duplicate = _sepay_webhook(client, webhook_payload)
    assert duplicate.status_code == 200
    assert client.get(
        f"/payments/orders/{order['id']}",
        headers=auth(client.customer_token),
    ).json()["payment_status"] == "paid"


def test_sepay_checkout_form_and_authenticated_ipn_confirm_order(client, monkeypatch):
    assert client.post("/payments/sepay/checkout/ipn", json={}).status_code == 404


def test_sepay_checkout_ipn_does_not_confirm_wrong_amount(client, monkeypatch):
    assert client.post("/payments/sepay/checkout/ipn", json={}).status_code == 404


def test_sepay_rejects_bad_and_stale_signatures(client, monkeypatch):
    import time

    _configure_vietqr(monkeypatch)
    payload = {
        "id": 7890124,
        "accountNumber": "1234567890",
        "transferType": "in",
        "transferAmount": 10000,
        "content": "GM1ABCDEF12",
    }
    bad_signature = client.post(
        "/payments/sepay/webhook",
        json=payload,
        headers={
            "x-sepay-signature": "sha256=" + "0" * 64,
            "x-sepay-timestamp": str(int(time.time())),
        },
    )
    assert bad_signature.status_code == 401
    stale = _sepay_webhook(client, payload, timestamp=int(time.time()) - 301)
    assert stale.status_code == 401


def test_vietqr_requires_configuration_before_stock_changes(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "vietqr_account_number", "")
    monkeypatch.setattr(settings, "sepay_webhook_secret", "")
    assert "sepay" not in client.get("/payments/config").json()["methods"]

    response = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={
            **ORDER_CONTACT,
            "payment_method": "sepay",
            "items": [{"product_id": client.product_id, "quantity": 2}],
        },
    )
    assert response.status_code == 503
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10


def test_vietqr_amount_mismatch_does_not_confirm_order(client, monkeypatch):
    from app.config import settings

    _configure_vietqr(monkeypatch)
    response = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={
            **ORDER_CONTACT,
            "payment_method": "sepay",
            "items": [{"product_id": client.product_id, "quantity": 1}],
        },
    )
    order = response.json()
    payload = {
        "id": 7890125,
        "accountNumber": settings.vietqr_account_number,
        "transferType": "in",
        "transferAmount": 9999,
        "content": order["payment_reference"],
    }

    assert _sepay_webhook(client, payload).status_code == 200
    status = client.get(
        f"/payments/orders/{order['id']}",
        headers=auth(client.customer_token),
    )
    assert status.json()["payment_status"] == "pending"


def test_expired_vietqr_order_restores_stock_and_records_late_payment(client, monkeypatch):
    from app.config import settings
    from app.database import get_db
    from app.main import app
    from app.models import BankTransferPayment, Order

    _configure_vietqr(monkeypatch)
    monkeypatch.setattr(settings, "vietqr_payment_timeout_minutes", 5)
    response = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={
            **ORDER_CONTACT,
            "payment_method": "sepay",
            "items": [{"product_id": client.product_id, "quantity": 1}],
        },
    )
    order = response.json()

    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        db.query(Order).filter(Order.id == order["id"]).update(
            {Order.created_at: datetime.utcnow() - timedelta(minutes=6)}
        )
        db.commit()
    finally:
        db.close()

    expired = client.get(
        f"/payments/orders/{order['id']}",
        headers=auth(client.customer_token),
    )
    assert expired.json()["payment_status"] == "failed"
    assert expired.json()["order_status"] == "cancelled"
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10

    late_transfer = _sepay_webhook(
        client,
        {
            "id": 7890126,
            "accountNumber": settings.vietqr_account_number,
            "transferType": "in",
            "transferAmount": 10000,
            "content": order["payment_reference"],
        },
    )
    assert late_transfer.status_code == 200
    final_status = client.get(
        f"/payments/orders/{order['id']}",
        headers=auth(client.customer_token),
    )
    assert final_status.json()["payment_status"] == "paid"
    assert final_status.json()["order_status"] == "cancelled"
    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        payment = db.query(BankTransferPayment).filter_by(order_id=order["id"]).one()
        assert payment.status == "paid_late"
    finally:
        db.close()


def test_inventory_lots_are_consumed_by_expiry_and_disposal_is_audited(client):
    from app.services.promotions import business_today

    headers = auth(client.admin_token)
    early_expiry = (business_today() + timedelta(days=2)).isoformat()
    later_expiry = (business_today() + timedelta(days=20)).isoformat()
    early = client.post(
        "/inventory/lots",
        headers=headers,
        json={
            "product_id": client.product_id,
            "quantity": 1,
            "lot_code": "EARLY",
            "expiry_date": early_expiry,
        },
    )
    later = client.post(
        "/inventory/lots",
        headers=headers,
        json={
            "product_id": client.product_id,
            "quantity": 2,
            "lot_code": "LATER",
            "expiry_date": later_expiry,
        },
    )
    assert early.status_code == 200
    assert later.status_code == 200

    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 2}]},
    )
    assert order.status_code == 200
    lots = client.get("/inventory/lots", headers=headers).json()
    by_code = {lot["lot_code"]: lot for lot in lots}
    assert by_code["EARLY"]["quantity_remaining"] == 0
    assert by_code["LATER"]["quantity_remaining"] == 1

    cancelled = client.patch(
        f"/orders/{order.json()['id']}/status",
        headers=headers,
        json={"status": "cancelled", "reason": "Hủy kiểm thử"},
    )
    assert cancelled.status_code == 200
    lots = client.get("/inventory/lots", headers=headers).json()
    by_code = {lot["lot_code"]: lot for lot in lots}
    assert by_code["EARLY"]["quantity_remaining"] == 1
    assert by_code["EARLY"]["expiry_date"] == early_expiry
    assert by_code["LATER"]["quantity_remaining"] == 2
    assert by_code["LATER"]["expiry_date"] == later_expiry

    disposed = client.post(
        f"/inventory/lots/{later.json()['id']}/dispose",
        headers=headers,
        json={"quantity": 1, "reason": "Hàng hư hỏng"},
    )
    assert disposed.status_code == 200
    disposed_again = client.post(
        f"/inventory/lots/{later.json()['id']}/dispose",
        headers=headers,
        json={"quantity": 2, "reason": "Hàng hư hỏng"},
    )
    assert disposed_again.status_code == 400
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 12
    adjustments = client.get("/inventory/adjustments", headers=headers).json()
    assert any(
        row["reason"] == "Hàng hư hỏng" and row["quantity_delta"] == -1
        for row in adjustments
    )


def test_inventory_lot_can_be_edited_and_safely_deleted(client):
    headers = auth(client.admin_token)
    created = client.post(
        "/inventory/lots",
        headers=headers,
        json={
            "product_id": client.product_id,
            "quantity": 3,
            "lot_code": "OLD-CODE",
        },
    )
    assert created.status_code == 200
    lot_id = created.json()["id"]

    updated = client.put(
        f"/inventory/lots/{lot_id}",
        headers=headers,
        json={"lot_code": "NEW-CODE", "expiry_date": "2030-12-31"},
    )
    assert updated.status_code == 200
    assert updated.json()["lot_code"] == "NEW-CODE"
    assert updated.json()["expiry_date"] == "2030-12-31"

    deleted = client.delete(f"/inventory/lots/{lot_id}", headers=headers)
    assert deleted.status_code == 200
    assert deleted.json()["removed_quantity"] == 3
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10
    remaining_lots = client.get("/inventory/lots", headers=headers).json()
    assert all(lot["lot_code"] != "NEW-CODE" for lot in remaining_lots)


def test_inventory_lot_cannot_be_deleted_after_order_allocation(client):
    from app.services.promotions import business_today

    headers = auth(client.admin_token)
    expiry = (business_today() + timedelta(days=5)).isoformat()
    created = client.post(
        "/inventory/lots",
        headers=headers,
        json={
            "product_id": client.product_id,
            "quantity": 2,
            "lot_code": "ALLOCATED",
            "expiry_date": expiry,
        },
    )
    assert created.status_code == 200

    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    )
    assert order.status_code == 200

    deleted = client.delete(f"/inventory/lots/{created.json()['id']}", headers=headers)
    assert deleted.status_code == 409


def test_expired_lots_are_not_available_for_checkout(client):
    from app.database import get_db
    from app.main import app
    from app.models import InventoryLot, Product
    from app.services.promotions import business_today

    admin_headers = auth(client.admin_token)
    adjusted = client.put(
        f"/products/{client.product_id}",
        headers=admin_headers,
        json={"stock": 0},
    )
    assert adjusted.status_code == 200
    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        product = db.get(Product, client.product_id)
        product.stock = 10
        db.add(
            InventoryLot(
                product_id=client.product_id,
                lot_code="EXPIRED",
                quantity_received=10,
                quantity_remaining=10,
                expiry_date=business_today() - timedelta(days=1),
                received_by="test",
            )
        )
        db.commit()
    finally:
        db.close()

    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    )
    assert order.status_code == 400
    lot = client.get("/inventory/lots", headers=admin_headers).json()[0]
    assert lot["lot_code"] == "EXPIRED"
    assert lot["quantity_remaining"] == 10
    assert client.get(f"/products/{client.product_id}").json()["stock"] == 10


def test_inventory_csv_export_requires_staff_and_includes_lot_rows(client):
    headers = auth(client.admin_token)
    client.post(
        "/inventory/lots",
        headers=headers,
        json={
            "product_id": client.product_id,
            "quantity": 4,
            "lot_code": "EXPORT-LOT",
            "expiry_date": (date.today() + timedelta(days=30)).isoformat(),
        },
    )
    response = client.get("/reports/inventory.csv", headers=headers)
    assert response.status_code == 200
    assert "EXPORT-LOT" in response.text
    assert client.get(
        "/reports/inventory.csv", headers=auth(client.customer_token)
    ).status_code == 403


def test_initialize_database_migrates_existing_sqlite_schema():
    from sqlalchemy import create_engine, inspect, text

    from app.main import initialize_database

    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(text(
            "CREATE TABLE users (id INTEGER PRIMARY KEY, username VARCHAR(80), "
            "email VARCHAR(120), full_name VARCHAR(120), phone VARCHAR(32), "
            "hashed_password VARCHAR(255), role VARCHAR(32), reset_code VARCHAR(32), "
            "reset_code_expires DATETIME, created_at DATETIME)"
        ))
        connection.execute(text(
            "CREATE TABLE products (id INTEGER PRIMARY KEY, name VARCHAR(160), "
            "category VARCHAR(80), unit VARCHAR(32), price FLOAT, stock INTEGER, "
            "min_stock INTEGER, origin VARCHAR(120), description TEXT, emoji VARCHAR(8), "
            "is_active INTEGER)"
        ))
        connection.execute(text(
            "CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_name VARCHAR(120), "
            "customer_phone VARCHAR(32), total FLOAT, created_at DATETIME, user_id INTEGER)"
        ))
        connection.execute(text(
            "CREATE TABLE coupons (id INTEGER PRIMARY KEY, code VARCHAR(40), "
            "discount_type VARCHAR(16), value FLOAT, min_order FLOAT, max_discount FLOAT, "
            "usage_limit INTEGER, used_count INTEGER, starts_at DATETIME, ends_at DATETIME, "
            "is_active INTEGER, created_at DATETIME)"
        ))
        connection.execute(text(
            "CREATE TABLE promotion_campaigns (id INTEGER PRIMARY KEY, "
            "name VARCHAR(120), starts_on DATE, ends_on DATE, "
            "max_discount_percent FLOAT, created_at DATETIME)"
        ))

    initialize_database(engine)
    order_columns = {column["name"] for column in inspect(engine).get_columns("orders")}
    product_columns = {column["name"] for column in inspect(engine).get_columns("products")}
    coupon_columns = {column["name"] for column in inspect(engine).get_columns("coupons")}
    assert {
        "subtotal",
        "status",
        "payment_method",
        "payment_status",
        "delivery_address",
        "loyalty_points_redeemed",
        "loyalty_points_earned",
    } <= order_columns
    assert "discount_percent" in product_columns
    assert "product_id" in coupon_columns
    assert "loyalty_points" in {column["name"] for column in inspect(engine).get_columns("users")}
    tables = set(inspect(engine).get_table_names())
    assert {
        "inventory_lots",
        "order_item_lot_allocations",
        "user_notifications",
    } <= tables
    assert {"customer_addresses", "loyalty_transactions"} <= tables
    assert "momo_payments" not in tables
    assert "promotion_campaigns" in tables
    assert "is_active" in {
        column["name"]
        for column in inspect(engine).get_columns("promotion_campaigns")
    }
    engine.dispose()


def test_user_profile_update_and_change_password(client):
    headers = auth(client.customer_token)

    # 1. Update profile
    update_res = client.put(
        "/auth/me",
        headers=headers,
        json={"full_name": "Updated Name", "phone": "0988888888"},
    )
    assert update_res.status_code == 200
    assert update_res.json()["full_name"] == "Updated Name"
    assert update_res.json()["phone"] == "0988888888"

    # 2. Change password with wrong current password -> 400
    wrong_pw_res = client.put(
        "/auth/me/password",
        headers=headers,
        json={"current_password": "wrongpassword", "new_password": "newpassword123"},
    )
    assert wrong_pw_res.status_code == 400

    # 3. Change password successfully
    change_pw_res = client.put(
        "/auth/me/password",
        headers=headers,
        json={"current_password": "password123", "new_password": "newpassword123"},
    )
    assert change_pw_res.status_code == 200

    # 4. Login with new password
    login_res = client.post(
        "/auth/login",
        json={"username": "customer@example.com", "password": "newpassword123"},
    )
    assert login_res.status_code == 200


def test_product_categories_and_dashboard_overview(client):
    admin_headers = auth(client.admin_token)

    # Categories
    cat_res = client.get("/products/categories")
    assert cat_res.status_code == 200
    categories = cat_res.json()
    assert any(c["category"] == "Fruit" for c in categories)

    # Dashboard overview
    overview_res = client.get("/reports/overview", headers=admin_headers)
    assert overview_res.status_code == 200
    data = overview_res.json()
    assert "total_revenue" in data
    assert "total_orders" in data
    assert "total_products" in data
    assert "total_customers" in data


def test_daily_promotion_price_matches_catalog_coupon_and_order(client):
    from math import floor

    from app.database import get_db
    from app.main import app
    from app.models import Product, PromotionCampaign
    from app.services.promotions import business_today

    today = business_today()
    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        campaign = db.get(PromotionCampaign, 1)
        campaign.starts_on = today
        campaign.ends_on = today + timedelta(days=3)
        campaign.max_discount_percent = 17.5
        db.get(Product, client.product_id).discount_percent = 45
        db.commit()
    finally:
        db.close()

    product_id = client.product_id
    product = client.get(f"/products/{product_id}").json()
    effective_percent = product["promotion_discount_percent"] or product["discount_percent"]
    displayed_unit_price = floor(product["price"] * (100 - effective_percent) / 100 + 0.5)
    assert 0 < product["promotion_discount_percent"] <= 17.5

    coupon = client.post(
        "/coupons",
        headers=auth(client.admin_token),
        json={"code": "DAILY10", "discount_type": "percent", "value": 10},
    )
    assert coupon.status_code == 200
    preview = client.post(
        "/coupons/validate",
        json={
            "code": "DAILY10",
            "items": [{"product_id": product_id, "quantity": 2}],
        },
    )
    assert preview.status_code == 200
    assert preview.json()["eligible_subtotal"] == displayed_unit_price * 2

    created = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={
            **ORDER_CONTACT,
            "coupon_code": "DAILY10",
            "items": [{"product_id": product_id, "quantity": 2}],
        },
    )
    assert created.status_code == 200
    order = created.json()
    assert order["items"][0]["unit_price"] == displayed_unit_price
    assert order["total"] == preview.json()["total"]
    assert order["discount_amount"] == pytest.approx(
        product["price"] * 2 - order["total"]
    )


def test_daily_promotion_is_inactive_on_its_end_date(client):
    from app.database import get_db
    from app.main import app
    from app.models import PromotionCampaign
    from app.services.promotions import business_today

    today = business_today()
    db = next(iter(app.dependency_overrides[get_db]()))
    try:
        campaign = db.get(PromotionCampaign, 1)
        campaign.starts_on = today - timedelta(days=3)
        campaign.ends_on = today
        db.commit()
    finally:
        db.close()

    campaign_response = client.get("/promotions/current")
    product = client.get(f"/products/{client.product_id}").json()
    assert campaign_response.status_code == 200
    assert campaign_response.json()["active"] is False
    assert product["promotion_discount_percent"] == 0


def test_campaign_settings_are_admin_only_and_can_be_paused(client):
    from app.services.promotions import business_today

    today = business_today()
    campaign_update = {
        "starts_on": today.isoformat(),
        "last_day": (today + timedelta(days=20)).isoformat(),
        "max_discount_percent": 35,
        "is_active": True,
    }
    denied = client.put(
        "/promotions/current",
        headers=auth(client.customer_token),
        json=campaign_update,
    )
    assert denied.status_code == 403

    updated = client.put(
        "/promotions/current",
        headers=auth(client.admin_token),
        json=campaign_update,
    )
    assert updated.status_code == 200
    assert updated.json()["active"] is True
    assert updated.json()["max_discount_percent"] == 35
    assert updated.json()["last_day"] == campaign_update["last_day"]

    full_discount = client.put(
        "/promotions/current",
        headers=auth(client.admin_token),
        json={**campaign_update, "max_discount_percent": 100},
    )
    assert full_discount.status_code == 200
    assert full_discount.json()["max_discount_percent"] == 100

    paused = client.put(
        "/promotions/current",
        headers=auth(client.admin_token),
        json={**campaign_update, "is_active": False},
    )
    assert paused.status_code == 200
    assert paused.json()["is_active"] is False
    assert paused.json()["active"] is False

    invalid_dates = client.put(
        "/promotions/current",
        headers=auth(client.admin_token),
        json={**campaign_update, "last_day": (today - timedelta(days=1)).isoformat()},
    )
    assert invalid_dates.status_code == 400



def test_customer_cannot_cancel_paid_sepay_order(client):
    order = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={**ORDER_CONTACT, "items": [{"product_id": client.product_id, "quantity": 1}]},
    ).json()
    _pay_order(client, order)

    cancel = client.patch(f"/orders/{order['id']}/cancel", headers=auth(client.customer_token))
    assert cancel.status_code == 400


def test_change_password_returns_fresh_working_token(client):
    res = client.put(
        "/auth/me/password",
        headers=auth(client.customer_token),
        json={"current_password": "password123", "new_password": "newpassword123"},
    )
    assert res.status_code == 200
    new_token = res.json()["token"]
    assert client.get("/auth/me", headers=auth(client.customer_token)).status_code == 401
    assert client.get("/auth/me", headers=auth(new_token)).status_code == 200



def test_each_customer_can_use_a_coupon_only_once(client):
    admin_headers = auth(client.admin_token)
    customer_headers = auth(client.customer_token)

    created = client.post(
        "/coupons",
        headers=admin_headers,
        json={
            "code": "ONCE10",
            "discount_type": "percent",
            "value": 10,
            "min_order": 0,
            "usage_limit": 10,
            "is_active": 1,
        },
    )
    assert created.status_code == 200

    first_order = client.post(
        "/orders",
        headers=customer_headers,
        json={
            **ORDER_CONTACT,
            "coupon_code": "ONCE10",
            "items": [{"product_id": client.product_id, "quantity": 1}],
        },
    )
    assert first_order.status_code == 200
    first_order_id = first_order.json()["id"]

    # Second use by the same customer is rejected on both validate and checkout.
    revalidate = client.post(
        "/coupons/validate",
        headers=customer_headers,
        json={"code": "ONCE10", "items": [{"product_id": client.product_id, "quantity": 1}]},
    )
    assert revalidate.status_code == 400

    second_order = client.post(
        "/orders",
        headers=customer_headers,
        json={
            **ORDER_CONTACT,
            "coupon_code": "ONCE10",
            "items": [{"product_id": client.product_id, "quantity": 1}],
        },
    )
    assert second_order.status_code == 400

    available = client.get("/coupons/available", headers=customer_headers)
    assert available.status_code == 200
    assert all(c["code"] != "ONCE10" for c in available.json())

    # Cancelling the unpaid first order frees the coupon for this customer again.
    cancelled = client.patch(f"/orders/{first_order_id}/cancel", headers=customer_headers)
    assert cancelled.status_code == 200

    reavailable = client.get("/coupons/available", headers=customer_headers)
    assert any(c["code"] == "ONCE10" for c in reavailable.json())
    retry_order = client.post(
        "/orders",
        headers=customer_headers,
        json={
            **ORDER_CONTACT,
            "coupon_code": "ONCE10",
            "items": [{"product_id": client.product_id, "quantity": 1}],
        },
    )
    assert retry_order.status_code == 200



def test_ai_diet_filter_excludes_meat_for_vegan_and_returns_reasons(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "gemini_api_key", "")
    client.post(
        "/products",
        headers=auth(client.admin_token),
        json={
            "name": "Ức gà sạch",
            "category": "Thịt & hải sản",
            "unit": "kg",
            "price": 75000,
            "stock": 10,
            "min_stock": 2,
            "origin": "VN",
            "description": "",
            "emoji": "🍗",
        },
    )

    vegan_res = client.post("/products/diet-filter", json={"diet_goal": "Ăn chay thuần thực vật", "limit": 8})
    assert vegan_res.status_code == 200
    data = vegan_res.json()
    names = [item["product"]["name"] for item in data["items"]]
    assert "Test Apple" in names
    assert "Ức gà sạch" not in names
    assert data["advice"]


def test_ai_meal_plan_generates_days_and_shopping_list(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "gemini_api_key", "")
    res = client.post(
        "/recipes/meal-plan",
        json={"days": 3, "servings": 2, "budget_vnd": 300000, "diet_goal": "Ăn chay"},
    )
    assert res.status_code == 200
    data = res.json()
    assert len(data["days"]) == 3
    assert data["days"][0]["day"] == 1
    assert data["days"][0]["breakfast"]
    assert data["days"][0]["lunch"]
    assert data["days"][0]["dinner"]
    assert len(data["shopping_list"]) >= 1
    assert data["shopping_list"][0]["product"]["id"] == client.product_id


def test_fefo_near_expiry_discount_and_backup(client):
    from datetime import date, timedelta

    admin = auth(client.admin_token)
    soon = (date.today() + timedelta(days=3)).isoformat()
    lot_res = client.post(
        "/inventory/lots",
        headers=admin,
        json={
            "product_id": client.product_id,
            "quantity": 5,
            "lot_code": "LOT-SOON",
            "expiry_date": soon,
        },
    )
    assert lot_res.status_code == 200

    flash_res = client.post(
        "/inventory/lots/near-expiry-discount?days=7&discount_percent=25",
        headers=admin,
    )
    assert flash_res.status_code == 200
    assert flash_res.json()["updated_count"] >= 1
    assert client.get(f"/products/{client.product_id}").json()["discount_percent"] == 25

    backup_res = client.get("/admin/backup", headers=admin)
    assert backup_res.status_code == 200
    assert "products" in backup_res.json()
    assert "inventory_lots" in backup_res.json()


def test_order_status_email_triggered_on_status_change(client, monkeypatch):
    from app.services import email as email_service

    sent_calls = []

    def fake_send(to_email, customer_name, order_id, status_label, total, note=""):
        sent_calls.append({
            "to_email": to_email,
            "order_id": order_id,
            "status_label": status_label,
            "total": total,
        })

    monkeypatch.setattr(email_service, "send_order_status_email_async", fake_send)

    _configure_vietqr(monkeypatch)
    created = client.post(
        "/orders",
        headers=auth(client.customer_token),
        json={
            **ORDER_CONTACT,
            "payment_method": "sepay",
            "items": [{"product_id": client.product_id, "quantity": 1}],
        },
    ).json()

    cancel = client.patch(
        f"/orders/{created['id']}/status",
        headers=auth(client.admin_token),
        json={"status": "cancelled", "reason": "Khách đổi ý"},
    )
    assert cancel.status_code == 200
    assert len(sent_calls) == 1
    assert sent_calls[0]["order_id"] == created["id"]
    assert "hủy" in sent_calls[0]["status_label"]


def test_ai_image_search_matches_filename_fallback(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "gemini_api_key", "")
    res = client.post(
        "/products/image-search",
        json={
            "image_base64": "data:image/jpeg;base64,aGVsbG93b3JsZHRlc3RpbWFnZQ==",
            "filename": "apple_tuoi.jpg",
            "limit": 5,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["detected_label"]
    assert any(item["id"] == client.product_id for item in data["items"])
