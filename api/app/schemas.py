"""[Schemas] Các Pydantic model kiểm tra dữ liệu đầu vào/đầu ra (request/response) của API."""

from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, Field, field_validator


class ProductBase(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    category: str = Field(min_length=1, max_length=80)
    unit: str = Field(default="kg", min_length=1, max_length=32)
    price: float = Field(gt=0)
    discount_percent: float = Field(default=0, ge=0, le=100)
    stock: int = Field(default=0, ge=0)
    min_stock: int = Field(default=10, ge=0)
    origin: str = Field(default="Việt Nam", max_length=120)
    description: str = ""
    emoji: str = Field(default="🥬", max_length=8)
    is_active: int = Field(default=1, ge=0, le=1)
    cost_price: float = Field(default=0, ge=0)
    supplier: str = Field(default="", max_length=160)


class ProductCreate(ProductBase):
    pass


class ProductUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = Field(default=None, min_length=1, max_length=80)
    unit: str | None = Field(default=None, min_length=1, max_length=32)
    price: float | None = Field(default=None, gt=0)
    discount_percent: float | None = Field(default=None, ge=0, le=100)
    stock: int | None = Field(default=None, ge=0)
    min_stock: int | None = Field(default=None, ge=0)
    origin: str | None = Field(default=None, max_length=120)
    description: str | None = None
    emoji: str | None = Field(default=None, max_length=8)
    is_active: int | None = Field(default=None, ge=0, le=1)
    cost_price: float | None = Field(default=None, ge=0)
    supplier: str | None = Field(default=None, max_length=160)


class RestockIn(BaseModel):
    quantity: int = Field(gt=0, description="Số lượng nhập thêm vào kho")
    lot_code: str = Field(default="", max_length=80)
    expiry_date: date | None = None


class BatchRestockItem(BaseModel):
    product_id: int
    quantity: int = Field(gt=0)
    lot_code: str = Field(default="", max_length=80)
    expiry_date: date | None = None


class BatchRestockIn(BaseModel):
    items: list[BatchRestockItem]


class InventoryLotCreate(BaseModel):
    product_id: int
    quantity: int = Field(gt=0)
    lot_code: str = Field(default="", max_length=80)
    expiry_date: date | None = None


class InventoryDisposeIn(BaseModel):
    quantity: int = Field(gt=0)
    reason: str = Field(min_length=2, max_length=160)


class InventoryLotUpdate(BaseModel):
    lot_code: str | None = Field(default=None, max_length=80)
    expiry_date: date | None = None


class ProductOut(ProductBase):
    id: int
    promotion_discount_percent: float = 0
    avg_rating: float = 0
    review_count: int = 0

    model_config = {"from_attributes": True}


class PromotionCampaignUpdate(BaseModel):
    starts_on: date
    last_day: date
    max_discount_percent: float = Field(ge=0, le=100)
    is_active: bool
    excluded_product_ids: list[int] = Field(default_factory=list)


class CartItemIn(BaseModel):
    product_id: int
    quantity: int = Field(gt=0)


class OrderCreate(BaseModel):
    customer_name: str = "Khách lẻ"
    customer_phone: str = Field(min_length=7, max_length=32)
    delivery_address: str = Field(min_length=5, max_length=500)
    coupon_code: str | None = None
    payment_method: str = Field(default="sepay", pattern="^sepay$")
    loyalty_points_to_redeem: int = Field(default=0, ge=0)
    items: list[CartItemIn]

    @field_validator("customer_name", "customer_phone", "delivery_address", mode="before")
    @classmethod
    def strip_contact_fields(cls, value: str) -> str:
        return value.strip() if isinstance(value, str) else value

    @field_validator("customer_phone")
    @classmethod
    def require_phone_digits(cls, value: str) -> str:
        if sum(character.isdigit() for character in value) < 7:
            raise ValueError("Số điện thoại cần có ít nhất 7 chữ số")
        return value


class OrderItemOut(BaseModel):
    product_id: int
    product_name: str
    emoji: str
    quantity: int
    unit_price: float
    unit: str


class OrderOut(BaseModel):
    id: int
    customer_name: str
    customer_phone: str
    total: float
    subtotal: float = 0
    discount_amount: float = 0
    coupon_code: str | None = None
    status: str = "pending"
    payment_method: str = "sepay"
    payment_status: str = "pending"
    payment_url: str | None = None
    payment_fields: dict[str, str] | None = None
    qr_code_url: str | None = None
    payment_reference: str | None = None
    payment_transaction_id: str | None = None
    delivery_address: str = ""
    loyalty_points_redeemed: int = 0
    loyalty_points_earned: int = 0
    order_rating: int | None = None
    order_review_comment: str | None = None
    created_at: datetime
    cancellation_reason: str | None = None
    status_history: list["OrderStatusHistoryOut"] = Field(default_factory=list)
    items: list[OrderItemOut]


class OrderStatusHistoryOut(BaseModel):
    status: str
    changed_by: str
    created_at: datetime


class UserNotificationOut(BaseModel):
    id: int
    order_id: int
    status: str
    message: str
    created_at: datetime
    read_at: datetime | None = None


class OrderStatusUpdateIn(BaseModel):
    status: str
    reason: str = Field(default="", max_length=255)


class OrderReviewCreate(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(default="", max_length=2000)


class CouponCreate(BaseModel):
    code: str = Field(min_length=2, max_length=40)
    product_id: int | None = Field(default=None, gt=0)
    discount_type: str = "percent"
    value: float = Field(gt=0)
    min_order: float = Field(default=0, ge=0)
    max_discount: float | None = Field(default=None, gt=0)
    usage_limit: int | None = Field(default=None, gt=0)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    is_active: int = Field(default=1, ge=0, le=1)


class CouponOut(CouponCreate):
    id: int
    used_count: int

    model_config = {"from_attributes": True}


class CouponValidateIn(BaseModel):
    code: str
    subtotal: float | None = Field(default=None, ge=0)
    items: list[CartItemIn] = Field(default_factory=list)


class WishlistIn(BaseModel):
    product_id: int


class ReviewCreate(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(default="", max_length=2000)


class ReviewOut(BaseModel):
    id: int
    product_id: int
    user_name: str
    rating: int
    comment: str
    created_at: datetime
    is_owner: bool = False


class PermissionOut(BaseModel):
    role: str
    permissions: list[str]


class LoginIn(BaseModel):
    username: str
    password: str


class UserRegisterIn(BaseModel):
    full_name: str
    email: str
    phone: str = ""
    password: str = Field(min_length=8, max_length=128)


class UserRoleUpdateIn(BaseModel):
    role: str


class AdminUserCreateIn(BaseModel):
    full_name: str
    email: str
    phone: str = ""
    password: str = Field(min_length=8, max_length=128)
    role: str


class AdminPasswordResetIn(BaseModel):
    password: str = Field(min_length=8, max_length=128)


class UserStatusUpdateIn(BaseModel):
    is_active: bool
    reason: str = Field(default="", max_length=255)


class UserOut(BaseModel):
    id: int
    username: str
    email: str
    full_name: str
    phone: str
    role: str
    is_active: bool = True
    loyalty_points: int = 0
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    token: str
    user: UserOut


class CustomerAddressIn(BaseModel):
    label: str = Field(default="Nhà riêng", min_length=1, max_length=40)
    recipient_name: str = Field(min_length=1, max_length=120)
    phone: str = Field(min_length=1, max_length=32)
    address: str = Field(min_length=5, max_length=500)
    is_default: bool = False


class CustomerAddressOut(CustomerAddressIn):
    id: int

    model_config = {"from_attributes": True}


class LoyaltyTransactionOut(BaseModel):
    id: int
    order_id: int | None
    kind: str
    points_delta: int
    description: str
    created_at: datetime

    model_config = {"from_attributes": True}


class LoyaltyAccountOut(BaseModel):
    points_balance: int
    transactions: list[LoyaltyTransactionOut]


class ForgotPasswordIn(BaseModel):
    email: str


class ResetPasswordIn(BaseModel):
    email: str
    code: str
    new_password: str = Field(min_length=8, max_length=128)


class RecipeRequest(BaseModel):
    ingredients: list[Annotated[str, Field(min_length=1, max_length=120)]] = Field(min_length=1, max_length=30)
    servings: int = Field(default=2, ge=1, le=50)
    preference: str = Field(default="", max_length=200)
    max_time_minutes: int | None = Field(default=None, ge=5, le=240)
    variation: int = Field(default=0, ge=0, le=100)


class DietFilterRequest(BaseModel):
    diet_goal: str = Field(min_length=2, max_length=200)
    limit: int = Field(default=8, ge=1, le=20)


class MealPlanRequest(BaseModel):
    days: int = Field(default=3, ge=1, le=7)
    servings: int = Field(default=2, ge=1, le=20)
    budget_vnd: int | None = Field(default=None, ge=50000, le=20000000)
    diet_goal: str = Field(default="", max_length=200)


class ImageSearchRequest(BaseModel):
    image_base64: str = Field(min_length=20, max_length=6_000_000)
    filename: str = Field(default="", max_length=160)
    limit: int = Field(default=8, ge=1, le=20)


class ForecastRow(BaseModel):
    product_id: int
    product_name: str
    emoji: str
    category: str
    unit: str
    current_stock: int
    min_stock: int
    last_7_days_sold: float
    predicted_next_7_days: float
    suggested_restock: int
    urgency: str
    model: str


class UserProfileUpdateIn(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=32)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


class CouponUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=2, max_length=40)
    product_id: int | None = Field(default=None, gt=0)
    discount_type: str | None = None
    value: float | None = Field(default=None, gt=0)
    min_order: float | None = Field(default=None, ge=0)
    max_discount: float | None = Field(default=None, gt=0)
    usage_limit: int | None = Field(default=None, gt=0)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    is_active: int | None = Field(default=None, ge=0, le=1)


class SupportMessageIn(BaseModel):
    body: str = Field(min_length=1, max_length=2000)

    @field_validator("body", mode="before")
    @classmethod
    def strip_body(cls, value: str) -> str:
        return value.strip() if isinstance(value, str) else value


class SupportMessageOut(BaseModel):
    id: int
    conversation_id: int
    sender_role: str
    sender_name: str
    body: str
    created_at: datetime

    model_config = {"from_attributes": True}


class SupportConversationOut(BaseModel):
    id: int
    customer_id: int
    customer_name: str
    customer_email: str = ""
    customer_phone: str = ""
    status: str
    assigned_to: str | None = None
    created_at: datetime
    last_message_at: datetime
    last_message_preview: str = ""
    last_message_role: str | None = None
    unread_count: int = 0


class SupportThreadOut(BaseModel):
    conversation: SupportConversationOut | None
    messages: list[SupportMessageOut]


class SupportStatusIn(BaseModel):
    status: str = Field(pattern="^(open|closed)$")


class CategoryOut(BaseModel):
    category: str
    product_count: int


class DashboardOverviewOut(BaseModel):
    total_revenue: float
    today_revenue: float
    month_revenue: float
    total_orders: int
    orders_by_status: dict[str, int]
    total_products: int
    low_stock_products: int
    out_of_stock_products: int
    total_customers: int
