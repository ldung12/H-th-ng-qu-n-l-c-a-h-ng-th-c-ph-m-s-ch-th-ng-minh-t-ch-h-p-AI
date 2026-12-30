"""[Phân hệ Sản phẩm] API xem/lọc mặt hàng, gợi ý cá nhân hóa, đánh giá sản phẩm và nhập kho."""

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import (
    get_current_user,
    get_optional_current_user,
    has_permission,
    require_permission,
)
from ..models import (
    AdminAuditLog,
    Coupon,
    InventoryAdjustment,
    Order,
    OrderItem,
    Product,
    ProductReview,
    User,
    WishlistItem,
)
from ..schemas import BatchRestockIn, CategoryOut, DietFilterRequest, ImageSearchRequest, ProductCreate, ProductOut, ProductUpdate, RestockIn, ReviewCreate, ReviewOut
from ..services.gemini import filter_products_by_diet, search_products_by_image
from ..services.inventory import InsufficientStockError, consume_stock, receive_stock
from ..services.promotions import business_today, ensure_promotion_campaign, serialize_product, serialize_products

router = APIRouter(prefix="/products", tags=["products"])


@router.get("", response_model=list[ProductOut])
def list_products(
    db: Session = Depends(get_db),
    user: User | dict | None = Depends(get_optional_current_user),
    category: str | None = None,
    q: str | None = Query(default=None, max_length=120),
    min_price: float | None = Query(default=None, ge=0),
    max_price: float | None = Query(default=None, ge=0),
    in_stock: bool = False,
    sort: str = Query(default="name", pattern="^(name|price_asc|price_desc|stock_desc)$"),
):
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(status_code=400, detail="Giá thấp nhất không được lớn hơn giá cao nhất")
    query = db.query(Product)
    if user is None or not has_permission(user, "products:write"):
        query = query.filter(Product.is_active == 1)
    if category:
        query = query.filter(Product.category == category)
    if q and q.strip():
        term = f"%{q.strip()}%"
        query = query.filter(
            (Product.name.ilike(term)) | (Product.origin.ilike(term)) |
            (Product.description.ilike(term)) | (Product.category.ilike(term))
        )
    if min_price is not None:
        query = query.filter(Product.price >= min_price)
    if max_price is not None:
        query = query.filter(Product.price <= max_price)
    if in_stock:
        query = query.filter(Product.stock > 0)
    ordering = {
        "name": (Product.category, Product.name),
        "price_asc": (Product.price.asc(), Product.name),
        "price_desc": (Product.price.desc(), Product.name),
        "stock_desc": (Product.stock.desc(), Product.name),
    }[sort]
    products = query.order_by(*ordering).all()
    ratings_by_product = {
        pid: (float(avg_r or 0), int(cnt or 0))
        for pid, avg_r, cnt in db.query(
            ProductReview.product_id,
            func.avg(ProductReview.rating),
            func.count(ProductReview.id),
        )
        .group_by(ProductReview.product_id)
        .all()
    }
    campaign = ensure_promotion_campaign(db)
    return serialize_products(products, campaign, ratings_by_product)


@router.get("/categories", response_model=list[CategoryOut])
def list_categories(
    db: Session = Depends(get_db),
):
    rows = (
        db.query(Product.category, func.count(Product.id).label("count"))
        .filter(Product.is_active == 1)
        .group_by(Product.category)
        .order_by(Product.category)
        .all()
    )
    return [CategoryOut(category=cat, product_count=cnt) for cat, cnt in rows]


@router.post("/diet-filter")
async def diet_filter_products(
    body: DietFilterRequest,
    db: Session = Depends(get_db),
):
    products = (
        db.query(Product)
        .filter(Product.is_active == 1, Product.stock > 0)
        .order_by(Product.category, Product.name)
        .all()
    )
    campaign = ensure_promotion_campaign(db)
    serialized = serialize_products(products, campaign)
    by_id = {item["id"]: item for item in serialized}
    result = await filter_products_by_diet(serialized, body.diet_goal, body.limit)
    items = [
        {"product": by_id[m["product_id"]], "reason": m["reason"]}
        for m in result.get("matches", [])
        if m["product_id"] in by_id
    ]
    return {
        "advice": result.get("advice", ""),
        "model": result.get("model", ""),
        "items": items,
    }


@router.post("/image-search")
async def image_search_products(
    body: ImageSearchRequest,
    db: Session = Depends(get_db),
):
    """Tìm kiếm sản phẩm tương đồng từ hình ảnh tải lên (Gemini Vision + fallback)."""
    products = (
        db.query(Product)
        .filter(Product.is_active == 1, Product.stock > 0)
        .order_by(Product.category, Product.name)
        .all()
    )
    campaign = ensure_promotion_campaign(db)
    serialized = serialize_products(products, campaign)
    by_id = {item["id"]: item for item in serialized}
    result = await search_products_by_image(
        serialized,
        image_base64=body.image_base64,
        filename=body.filename,
        limit=body.limit,
    )
    items = [by_id[pid] for pid in result.get("matched_ids", []) if pid in by_id]
    return {
        "detected_label": result.get("detected_label", ""),
        "model": result.get("model", ""),
        "items": items,
    }


@router.get("/recommendations/me", response_model=list[ProductOut])
def recommend_products(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if isinstance(user, dict) or not has_permission(user, "recommendations:read"):
        raise HTTPException(status_code=403, detail="Gợi ý cá nhân hóa chỉ dành cho khách hàng")

    purchased = (
        db.query(Product.category, func.sum(OrderItem.quantity))
        .join(OrderItem, OrderItem.product_id == Product.id)
        .join(Order, Order.id == OrderItem.order_id)
        .filter(Order.user_id == user.id, Order.status == "completed")
        .group_by(Product.category)
        .all()
    )
    category_purchases = {category: int(quantity) for category, quantity in purchased}
    purchased_product_ids = {
        product_id
        for (product_id,) in (
            db.query(OrderItem.product_id)
            .join(Order, Order.id == OrderItem.order_id)
            .filter(Order.user_id == user.id, Order.status == "completed")
            .distinct()
            .all()
        )
    }
    favorite_categories = {
        category
        for (category,) in (
            db.query(Product.category)
            .join(WishlistItem, WishlistItem.product_id == Product.id)
            .filter(WishlistItem.user_id == user.id)
            .distinct()
            .all()
        )
    }
    popularity = dict(
        db.query(OrderItem.product_id, func.sum(OrderItem.quantity))
        .join(Order, Order.id == OrderItem.order_id)
        .filter(Order.status == "completed")
        .group_by(OrderItem.product_id)
        .all()
    )
    ratings = {
        product_id: (float(average), int(count))
        for product_id, average, count in db.query(
            ProductReview.product_id,
            func.avg(ProductReview.rating),
            func.count(ProductReview.id),
        )
        .group_by(ProductReview.product_id)
        .all()
    }
    all_candidates = (
        db.query(Product)
        .filter(Product.is_active == 1, Product.stock > 0)
        .all()
    )
    candidates = [product for product in all_candidates if product.id not in purchased_product_ids]
    if not candidates:
        candidates = all_candidates
    candidates.sort(
        key=lambda product: (
            category_purchases.get(product.category, 0) * 4
            + int(product.category in favorite_categories) * 2
            + ratings.get(product.id, (0, 0))[0] * min(ratings.get(product.id, (0, 0))[1], 5) * 0.1
            + min(int(popularity.get(product.id, 0)), 20) * 0.1,
            product.stock,
        ),
        reverse=True,
    )
    campaign = ensure_promotion_campaign(db)
    return serialize_products(candidates[:8], campaign)


@router.get("/{product_id}/reviews", response_model=list[ReviewOut])
def list_product_reviews(
    product_id: int,
    db: Session = Depends(get_db),
    user: User | dict | None = Depends(get_optional_current_user),
):
    if not db.query(Product).filter(Product.id == product_id, Product.is_active == 1).first():
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    current_user_id = None if user is None else (user["id"] if isinstance(user, dict) else user.id)
    reviews = (
        db.query(ProductReview, User.full_name, User.username)
        .join(User, ProductReview.user_id == User.id)
        .filter(ProductReview.product_id == product_id)
        .order_by(ProductReview.created_at.desc())
        .all()
    )
    return [
        ReviewOut(
            id=review.id,
            product_id=review.product_id,
            user_name=full_name or username,
            rating=review.rating,
            comment=review.comment,
            created_at=review.created_at,
            is_owner=(current_user_id is not None and review.user_id == current_user_id),
        )
        for review, full_name, username in reviews
    ]


@router.post("/{product_id}/reviews", response_model=ReviewOut)
def create_product_review(
    product_id: int,
    body: ReviewCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if isinstance(user, dict) or not has_permission(user, "reviews:write"):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể đánh giá sản phẩm")
    product = db.get(Product, product_id)
    if not product or not product.is_active:
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    purchased = (
        db.query(OrderItem)
        .filter(
            OrderItem.product_id == product_id,
            OrderItem.order.has(
                and_(Order.user_id == user.id, Order.status == "completed")
            ),
        )
        .first()
    )
    if not purchased:
        raise HTTPException(
            status_code=403,
            detail="Bạn chỉ có thể đánh giá sản phẩm trong đơn hàng đã hoàn thành",
        )
    review = db.query(ProductReview).filter_by(user_id=user.id, product_id=product_id).first()
    if review:
        review.rating = body.rating
        review.comment = body.comment.strip()
    else:
        review = ProductReview(
            user_id=user.id, product_id=product_id,
            rating=body.rating, comment=body.comment.strip(),
        )
        db.add(review)
    db.commit()
    db.refresh(review)
    return ReviewOut(
        id=review.id, product_id=product_id,
        user_name=user.full_name or user.username, rating=review.rating,
        comment=review.comment, created_at=review.created_at,
        is_owner=True,
    )


@router.delete("/{product_id}/reviews/{review_id}")
def delete_product_review(
    product_id: int,
    review_id: int,
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("reviews:moderate")),
):
    review = (
        db.query(ProductReview)
        .filter(ProductReview.id == review_id, ProductReview.product_id == product_id)
        .first()
    )
    if not review:
        raise HTTPException(status_code=404, detail="Không tìm thấy đánh giá")
    db.delete(review)
    db.commit()
    return {"ok": True}


@router.get("/reviews/me", response_model=list[ReviewOut])
def get_my_reviews(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("reviews:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có đánh giá cá nhân")
    reviews = (
        db.query(ProductReview)
        .filter(ProductReview.user_id == user.id)
        .order_by(ProductReview.created_at.desc())
        .all()
    )
    user_display = user.full_name or user.username
    return [
        ReviewOut(
            id=r.id,
            product_id=r.product_id,
            user_name=user_display,
            rating=r.rating,
            comment=r.comment,
            created_at=r.created_at,
        )
        for r in reviews
    ]


@router.put("/{product_id}/reviews/{review_id}", response_model=ReviewOut)
def update_product_review(
    product_id: int,
    review_id: int,
    body: ReviewCreate,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("reviews:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể chỉnh sửa đánh giá")
    review = (
        db.query(ProductReview)
        .filter(ProductReview.id == review_id, ProductReview.product_id == product_id)
        .first()
    )
    if not review:
        raise HTTPException(status_code=404, detail="Không tìm thấy đánh giá")
    if review.user_id != user.id:
        raise HTTPException(status_code=403, detail="Bạn chỉ có thể chỉnh sửa đánh giá của chính mình")
    review.rating = body.rating
    review.comment = body.comment.strip()
    db.commit()
    db.refresh(review)
    return ReviewOut(
        id=review.id,
        product_id=product_id,
        user_name=user.full_name or user.username,
        rating=review.rating,
        comment=review.comment,
        created_at=review.created_at,
        is_owner=True,
    )


@router.delete("/{product_id}/reviews/my/{review_id}")
def delete_my_product_review(
    product_id: int,
    review_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("reviews:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có thể xóa đánh giá")
    review = (
        db.query(ProductReview)
        .filter(ProductReview.id == review_id, ProductReview.product_id == product_id)
        .first()
    )
    if not review:
        raise HTTPException(status_code=404, detail="Không tìm thấy đánh giá")
    if review.user_id != user.id:
        raise HTTPException(status_code=403, detail="Bạn chỉ có thể xóa đánh giá của chính mình")
    db.delete(review)
    db.commit()
    return {"ok": True}


@router.get("/{product_id}", response_model=ProductOut)
def get_product(
    product_id: int,
    db: Session = Depends(get_db),
    user: User | dict | None = Depends(get_optional_current_user),
):
    product = db.get(Product, product_id)
    if not product or (not product.is_active and (user is None or not has_permission(user, "products:write"))):
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    campaign = ensure_promotion_campaign(db)
    avg_r, cnt = db.query(
        func.coalesce(func.avg(ProductReview.rating), 0),
        func.count(ProductReview.id),
    ).filter(ProductReview.product_id == product.id).one()
    return serialize_product(product, campaign, rating_info=(float(avg_r or 0), int(cnt or 0)))


@router.post("", response_model=ProductOut)
def create_product(
    body: ProductCreate,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("products:write")),
):
    clean_name = body.name.strip()
    if db.query(Product.id).filter(func.lower(Product.name) == clean_name.lower()).first():
        raise HTTPException(status_code=409, detail="Tên mặt hàng đã tồn tại")
    payload = body.model_dump()
    payload["name"] = clean_name
    product = Product(**payload)
    initial_stock = product.stock
    product.stock = 0
    try:
        db.add(product)
        db.flush()
        if initial_stock:
            changed_by = user["username"] if isinstance(user, dict) else user.username
            receive_stock(
                db, product, initial_stock, "OPENING", None, changed_by,
                reason="Tồn kho ban đầu",
            )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Tên mặt hàng đã tồn tại") from exc
    actor = user["username"] if isinstance(user, dict) else user.username
    db.add(AdminAuditLog(actor=actor, action="create_product", target_type="product", target_id=str(product.id), detail=f"Tạo mặt hàng {product.name}"))
    db.commit()
    db.refresh(product)
    campaign = ensure_promotion_campaign(db)
    avg_r, cnt = db.query(
        func.coalesce(func.avg(ProductReview.rating), 0),
        func.count(ProductReview.id),
    ).filter(ProductReview.product_id == product.id).one()
    return serialize_product(product, campaign, rating_info=(float(avg_r or 0), int(cnt or 0)))


@router.put("/{product_id}", response_model=ProductOut)
def update_product(
    product_id: int,
    body: ProductUpdate,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("products:write")),
):
    product = (
        db.query(Product)
        .filter(Product.id == product_id)
        .with_for_update()
        .one_or_none()
    )
    if not product:
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    updates = body.model_dump(exclude_unset=True)
    if (
        any(key in updates for key in ("stock", "min_stock"))
        and not has_permission(user, "inventory:write")
    ):
        raise HTTPException(status_code=403, detail="Bạn không có quyền cập nhật tồn kho")
    if "name" in updates and updates["name"] is not None:
        clean_name = updates["name"].strip()
        if (
            db.query(Product.id)
            .filter(func.lower(Product.name) == clean_name.lower(), Product.id != product.id)
            .first()
        ):
            raise HTTPException(status_code=409, detail="Tên mặt hàng đã tồn tại")
        updates["name"] = clean_name
    for key, value in updates.items():
        if key == "stock":
            continue
        setattr(product, key, value)
    if "stock" in updates and updates["stock"] != product.stock:
        changed_by = user["username"] if isinstance(user, dict) else user.username
        delta = updates["stock"] - product.stock
        if delta > 0:
            receive_stock(
                db, product, delta, "ADJUST", None, changed_by,
                reason="Điều chỉnh tồn kho qua sửa sản phẩm",
            )
        else:
            try:
                consume_stock(
                    db, product, -delta, "Điều chỉnh giảm tồn kho qua sửa sản phẩm",
                    changed_by, allow_expired=True,
                )
            except InsufficientStockError as exc:
                raise HTTPException(
                    status_code=409,
                    detail="Tồn kho đã thay đổi trong lúc điều chỉnh. Hãy tải lại dữ liệu.",
                ) from exc
    actor = user["username"] if isinstance(user, dict) else user.username
    db.add(AdminAuditLog(actor=actor, action="update_product", target_type="product", target_id=str(product.id), detail=f"Cập nhật mặt hàng {product.name}"))
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Tên mặt hàng đã tồn tại") from exc
    db.refresh(product)
    campaign = ensure_promotion_campaign(db)
    avg_r, cnt = db.query(
        func.coalesce(func.avg(ProductReview.rating), 0),
        func.count(ProductReview.id),
    ).filter(ProductReview.product_id == product.id).one()
    return serialize_product(product, campaign, rating_info=(float(avg_r or 0), int(cnt or 0)))


@router.post("/batch-restock")
def batch_restock(
    body: BatchRestockIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("inventory:write")),
):
    today = business_today()
    changed_by = user["username"] if isinstance(user, dict) else user.username
    updated = 0
    for item in body.items:
        prod = db.get(Product, item.product_id)
        if not prod:
            raise HTTPException(status_code=404, detail=f"Không tìm thấy mặt hàng #{item.product_id}")
        if item.expiry_date and item.expiry_date < today:
            raise HTTPException(status_code=400, detail="Không thể nhập lô đã quá hạn")
        receive_stock(
            db, prod, item.quantity, item.lot_code, item.expiry_date, changed_by
        )
        updated += 1
    db.commit()
    return {"ok": True, "updated": updated}


@router.post("/{product_id}/restock", response_model=ProductOut)
def restock_product(
    product_id: int,
    body: RestockIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("inventory:write")),
):
    product = db.get(Product, product_id)
    if not product:
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    if body.expiry_date and body.expiry_date < business_today():
        raise HTTPException(status_code=400, detail="Không thể nhập lô đã quá hạn")
    changed_by = user["username"] if isinstance(user, dict) else user.username
    receive_stock(
        db, product, body.quantity, body.lot_code, body.expiry_date, changed_by
    )
    db.commit()
    db.refresh(product)
    campaign = ensure_promotion_campaign(db)
    avg_r, cnt = db.query(
        func.coalesce(func.avg(ProductReview.rating), 0),
        func.count(ProductReview.id),
    ).filter(ProductReview.product_id == product.id).one()
    return serialize_product(product, campaign, rating_info=(float(avg_r or 0), int(cnt or 0)))


@router.delete("/{product_id}")
def delete_product(
    product_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("products:write")),
):
    product = db.get(Product, product_id)
    if not product:
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    has_product_coupon = db.query(Coupon.id).filter(Coupon.product_id == product_id).first() is not None
    has_inventory_history = (
        db.query(InventoryAdjustment.id)
        .filter(InventoryAdjustment.product_id == product_id)
        .first()
        is not None
    )
    if product.items or has_product_coupon or has_inventory_history:
        # Preserve product references used by order history and product-specific coupons.
        product.is_active = 0
        actor = user["username"] if isinstance(user, dict) else user.username
        db.add(AdminAuditLog(actor=actor, action="deactivate_product", target_type="product", target_id=str(product.id), detail=f"Ngừng bán mặt hàng {product.name}"))
        db.commit()
        return {"ok": True, "action": "deactivated", "message": "Mặt hàng đã có lịch sử đơn hàng nên được chuyển sang trạng thái Ngừng bán."}
    db.delete(product)
    actor = user["username"] if isinstance(user, dict) else user.username
    db.add(AdminAuditLog(actor=actor, action="delete_product", target_type="product", target_id=str(product.id), detail=f"Xóa mặt hàng {product.name}"))
    db.commit()
    return {"ok": True, "action": "deleted", "message": "Đã xóa mặt hàng thành công."}
