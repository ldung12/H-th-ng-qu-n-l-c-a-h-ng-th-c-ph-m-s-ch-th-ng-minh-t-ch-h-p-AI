"""[Phân hệ Yêu thích] API thêm/xóa/xem danh sách sản phẩm yêu thích của khách hàng."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload

from ..database import get_db
from ..deps import require_permission
from ..models import Product, User, WishlistItem
from ..schemas import ProductOut, WishlistIn
from ..services.promotions import ensure_promotion_campaign, serialize_products

router = APIRouter(prefix="/wishlist", tags=["wishlist"])


@router.get("", response_model=list[ProductOut])
def list_wishlist(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("wishlist:read")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có danh sách yêu thích")
    items = (
        db.query(WishlistItem)
        .options(joinedload(WishlistItem.product))
        .join(Product, Product.id == WishlistItem.product_id)
        .filter(WishlistItem.user_id == user.id, Product.is_active == 1)
        .order_by(WishlistItem.created_at.desc())
        .all()
    )
    campaign = ensure_promotion_campaign(db)
    return serialize_products([item.product for item in items], campaign)


@router.post("")
def add_to_wishlist(
    body: WishlistIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("wishlist:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có danh sách yêu thích")
    product = db.get(Product, body.product_id)
    if not product or not product.is_active:
        raise HTTPException(status_code=404, detail="Không tìm thấy mặt hàng")
    item = db.query(WishlistItem).filter_by(user_id=user.id, product_id=body.product_id).first()
    if not item:
        db.add(WishlistItem(user_id=user.id, product_id=body.product_id))
        db.commit()
    return {"ok": True}


@router.delete("/{product_id}")
def remove_from_wishlist(
    product_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("wishlist:write")),
):
    user_id = user["id"] if isinstance(user, dict) else user.id
    db.query(WishlistItem).filter_by(user_id=user_id, product_id=product_id).delete()
    db.commit()
    return {"ok": True}
