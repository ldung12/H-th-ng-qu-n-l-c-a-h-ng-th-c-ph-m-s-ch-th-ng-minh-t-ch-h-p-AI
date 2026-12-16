"""[Phân hệ Tích điểm] API xem số dư điểm thành viên và lịch sử tích/đổi/hoàn điểm."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import require_permission
from ..models import LoyaltyTransaction, User
from ..schemas import LoyaltyAccountOut, LoyaltyTransactionOut

router = APIRouter(prefix="/loyalty", tags=["loyalty"])


@router.get("/me", response_model=LoyaltyAccountOut)
def get_loyalty_account(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("loyalty:read")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=403, detail="Chỉ khách hàng mới có tài khoản tích điểm")
    transactions = (
        db.query(LoyaltyTransaction)
        .filter(LoyaltyTransaction.user_id == user.id)
        .order_by(LoyaltyTransaction.created_at.desc())
        .limit(50)
        .all()
    )
    return LoyaltyAccountOut(
        points_balance=user.loyalty_points,
        transactions=[LoyaltyTransactionOut.model_validate(item) for item in transactions],
    )
