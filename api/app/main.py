"""[Lõi hệ thống] Điểm khởi chạy FastAPI: cấu hình CORS, migration CSDL, worker hết hạn đơn QR và gắn các router."""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from .config import settings
from .database import Base, SessionLocal, engine, get_db
from .models import InventoryAdjustment, InventoryLot, Product
from .routers import (
    auth,
    coupons,
    addresses,
    forecast,
    inventory,
    management,
    orders,
    payments,
    products,
    promotions,
    recipes,
    support,
    wishlist,
    loyalty,
)
from .seed import seed_if_empty
from .services.promotions import ensure_promotion_campaign

logger = logging.getLogger(__name__)


def initialize_database(target_engine: Engine = engine) -> None:
    Base.metadata.create_all(bind=target_engine)

    def add_column(connection, table: str, name: str, definition: str) -> None:
        columns = {column["name"] for column in inspect(connection).get_columns(table)}
        if name not in columns:
            connection.exec_driver_sql(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")

    def migrate_orders(connection) -> None:
        for name, definition in (
            ("subtotal", "FLOAT DEFAULT 0"),
            ("discount_amount", "FLOAT DEFAULT 0"),
            ("coupon_code", "VARCHAR(40) DEFAULT NULL"),
            ("status", "VARCHAR(32) DEFAULT 'pending'"),
            ("payment_method", "VARCHAR(16) DEFAULT 'sepay'"),
            ("payment_status", "VARCHAR(16) DEFAULT 'pending'"),
            ("delivery_address", "VARCHAR(500) DEFAULT ''"),
            ("loyalty_points_redeemed", "INTEGER DEFAULT 0"),
            ("loyalty_points_earned", "INTEGER DEFAULT 0"),
        ):
            add_column(connection, "orders", name, definition)

    def migrate_loyalty_and_product_discount(connection) -> None:
        add_column(connection, "users", "loyalty_points", "INTEGER NOT NULL DEFAULT 0")
        add_column(connection, "products", "discount_percent", "FLOAT NOT NULL DEFAULT 0")

    def migrate_product_coupons(connection) -> None:
        add_column(connection, "coupons", "product_id", "INTEGER REFERENCES products(id)")

    def migrate_promotions(connection) -> None:
        add_column(connection, "promotion_campaigns", "is_active", "BOOLEAN NOT NULL DEFAULT TRUE")
        add_column(
            connection,
            "promotion_campaigns",
            "excluded_product_ids",
            "JSON NOT NULL DEFAULT '[]'",
        )

    def migrate_password_recovery(connection) -> None:
        for name, definition in (
            ("reset_code_hash", "VARCHAR(64) DEFAULT NULL"),
            ("reset_code_attempts", "INTEGER NOT NULL DEFAULT 0"),
            ("reset_code_sent_at", "DATETIME DEFAULT NULL"),
            ("reset_code_window_started_at", "DATETIME DEFAULT NULL"),
            ("reset_code_requests_in_window", "INTEGER NOT NULL DEFAULT 0"),
        ):
            add_column(connection, "users", name, definition)

    def migrate_clear_legacy_reset_codes(connection) -> None:
        connection.execute(
            text("UPDATE users SET reset_code = NULL, reset_code_expires = NULL WHERE reset_code IS NOT NULL")
        )

    def migrate_token_version(connection) -> None:
        add_column(connection, "users", "token_version", "INTEGER NOT NULL DEFAULT 0")

    def migrate_admin_controls(connection) -> None:
        add_column(connection, "users", "is_active", "BOOLEAN NOT NULL DEFAULT TRUE")
        add_column(connection, "orders", "cancellation_reason", "VARCHAR(255) DEFAULT NULL")
        add_column(connection, "products", "cost_price", "FLOAT NOT NULL DEFAULT 0")
        add_column(connection, "products", "supplier", "VARCHAR(160) NOT NULL DEFAULT ''")

    migrations = (
        (1, "order totals and delivery fields", migrate_orders),
        (2, "loyalty points and product discounts", migrate_loyalty_and_product_discount),
        (3, "product-specific coupons", migrate_product_coupons),
        (4, "promotion controls and product exclusions", migrate_promotions),
        (5, "secure password recovery", migrate_password_recovery),
        (6, "remove legacy plaintext reset codes", migrate_clear_legacy_reset_codes),
        (7, "token version for session invalidation", migrate_token_version),
        (8, "admin account lock audit and cost controls", migrate_admin_controls),
    )
    with target_engine.begin() as connection:
        connection.exec_driver_sql(
            "CREATE TABLE IF NOT EXISTS schema_migrations ("
            "version INTEGER PRIMARY KEY, name VARCHAR(160) NOT NULL, "
            "applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)"
        )
        applied = {
            int(row[0])
            for row in connection.execute(text("SELECT version FROM schema_migrations")).all()
        }
        # Đảm bảo cột mới luôn tồn tại ngay cả khi schema_migrations đã ghi đè phiên bản trước đó.
        add_column(connection, "users", "is_active", "BOOLEAN NOT NULL DEFAULT TRUE")
        add_column(connection, "orders", "cancellation_reason", "VARCHAR(255) DEFAULT NULL")
        add_column(connection, "products", "cost_price", "FLOAT NOT NULL DEFAULT 0")
        add_column(connection, "products", "supplier", "VARCHAR(160) NOT NULL DEFAULT ''")
        for version, name, migration in migrations:
            if version in applied:
                continue
            migration(connection)
            connection.execute(
                text("INSERT INTO schema_migrations (version, name) VALUES (:version, :name)"),
                {"version": version, "name": name},
            )


def backfill_inventory_lots(db: Session) -> None:
    for product in db.query(Product).all():
        tracked = (
            db.query(func.coalesce(func.sum(InventoryLot.quantity_remaining), 0))
            .filter(InventoryLot.product_id == product.id)
            .scalar()
        )
        untracked = product.stock - int(tracked or 0)
        if untracked <= 0:
            continue
        lot = InventoryLot(
            product_id=product.id,
            lot_code="OPENING",
            quantity_received=untracked,
            quantity_remaining=untracked,
            received_by="system",
        )
        db.add(lot)
        db.flush()
        db.add(
            InventoryAdjustment(
                product_id=product.id,
                lot_id=lot.id,
                quantity_delta=untracked,
                reason="Tạo sổ lô cho tồn kho hiện có",
                changed_by="system",
            )
        )
    db.commit()


def _expire_pending_payments_once() -> int:
    with SessionLocal() as db:
        return payments.expire_overdue_vietqr_orders(db)


async def _pending_payment_expiry_worker() -> None:
    while True:
        try:
            expired_count = await asyncio.to_thread(_expire_pending_payments_once)
            if expired_count:
                logger.info("Automatically expired %s overdue online payment orders", expired_count)
        except Exception:
            logger.exception("Could not process overdue online payment orders")
        await asyncio.sleep(15)


@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize_database()
    with SessionLocal() as db:
        seed_if_empty(db)
        backfill_inventory_lots(db)
        ensure_promotion_campaign(db)
    expiry_worker = asyncio.create_task(_pending_payment_expiry_worker())
    try:
        yield
    finally:
        expiry_worker.cancel()
        try:
            await expiry_worker
        except asyncio.CancelledError:
            pass


app = FastAPI(title="GreenMart AI", version="1.0.0", lifespan=lifespan)
extra_origins = [
    origin.strip()
    for origin in settings.cors_origins.split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        *extra_origins,
    ],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Has-More"],
)

app.include_router(auth.router)
app.include_router(products.router)
app.include_router(promotions.router)
app.include_router(orders.router)
app.include_router(payments.router)
app.include_router(inventory.router)
app.include_router(forecast.router)
app.include_router(recipes.router)
app.include_router(coupons.router)
app.include_router(addresses.router)
app.include_router(wishlist.router)
app.include_router(loyalty.router)
app.include_router(management.router)
app.include_router(support.router)


@app.get("/health", tags=["operations"])
def health_check(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc
    return {"status": "ok", "database": "ok"}


@app.get("/")
def root():
    return {"ok": True, "message": "GreenMart AI backend is running"}
