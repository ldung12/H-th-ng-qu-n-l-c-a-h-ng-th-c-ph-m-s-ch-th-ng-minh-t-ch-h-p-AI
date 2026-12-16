import os

os.environ.setdefault("APP_ENV", "development")

import pytest
from datetime import timedelta
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Product, PromotionCampaign, User
from app.deps import create_token, hash_password
from app.services.promotions import business_today


@pytest.fixture
def client():
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    TestingSessionLocal = sessionmaker(
        autocommit=False, autoflush=False, bind=test_engine
    )
    Base.metadata.create_all(bind=test_engine)
    today = business_today()

    with TestingSessionLocal() as db:
        customer = User(
            username="customer",
            email="customer@example.com",
            full_name="Test Customer",
            phone="0900000000",
            hashed_password=hash_password("password123"),
            role="customer",
        )
        product = Product(
            name="Test Apple",
            category="Fruit",
            unit="kg",
            price=10000,
            stock=10,
            min_stock=2,
            origin="Test",
        )
        inactive_campaign = PromotionCampaign(
            id=1,
            name="Test campaign (inactive)",
            starts_on=today - timedelta(days=3),
            ends_on=today,
            max_discount_percent=40,
        )
        db.add_all([customer, product, inactive_campaign])
        db.commit()
        db.refresh(customer)
        db.refresh(product)
        customer_id = customer.id
        product_id = product.id

    def override_get_db():
        with TestingSessionLocal() as db:
            yield db

    app.dependency_overrides[get_db] = override_get_db
    test_client = TestClient(app)
    test_client.customer_token = create_token(
        username="customer", role="customer", user_id=customer_id
    )
    test_client.admin_token = create_token(
        username="admin", role="admin", user_id=0
    )
    test_client.product_id = product_id
    test_client.customer_id = customer_id
    try:
        yield test_client
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=test_engine)
        test_engine.dispose()
