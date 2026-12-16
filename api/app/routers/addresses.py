"""[Phân hệ Địa chỉ] API quản lý sổ địa chỉ giao hàng cá nhân và địa chỉ mặc định của khách."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import has_permission, require_permission
from ..models import CustomerAddress, User
from ..schemas import CustomerAddressIn, CustomerAddressOut

router = APIRouter(prefix="/addresses", tags=["customer addresses"])


def _owner(user: User | dict, address: CustomerAddress) -> bool:
    """Check if user owns the address (customer owns their own, staff/admin can't)."""
    user_id = user["id"] if isinstance(user, dict) else user.id
    return address.user_id == user_id


def _make_default(db: Session, user_id: int, selected_id: int | None = None) -> None:
    db.query(CustomerAddress).filter(CustomerAddress.user_id == user_id).update(
        {CustomerAddress.is_default: 0}, synchronize_session="fetch"
    )
    if selected_id is not None:
        selected = db.get(CustomerAddress, selected_id)
        if selected and selected.user_id == user_id:
            selected.is_default = 1


@router.get("", response_model=list[CustomerAddressOut])
def list_addresses(
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("addresses:read")),
):
    user_id = user["id"] if isinstance(user, dict) else user.id
    return (
        db.query(CustomerAddress)
        .filter(CustomerAddress.user_id == user_id)
        .order_by(CustomerAddress.is_default.desc(), CustomerAddress.created_at.desc())
        .all()
    )


@router.post("", response_model=CustomerAddressOut)
def create_address(
    body: CustomerAddressIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("addresses:write")),
):
    user_id = user["id"] if isinstance(user, dict) else user.id
    has_addresses = db.query(CustomerAddress.id).filter_by(user_id=user_id).first()
    address = CustomerAddress(
        user_id=user_id,
        label=body.label.strip(),
        recipient_name=body.recipient_name.strip(),
        phone=body.phone.strip(),
        address=body.address.strip(),
        is_default=int(body.is_default or not has_addresses),
    )
    db.add(address)
    db.flush()
    if address.is_default:
        _make_default(db, user_id, address.id)
    db.commit()
    db.refresh(address)
    return address


@router.put("/{address_id}", response_model=CustomerAddressOut)
def update_address(
    address_id: int,
    body: CustomerAddressIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("addresses:write")),
):
    user_id = user["id"] if isinstance(user, dict) else user.id
    address = db.get(CustomerAddress, address_id)
    if address is None or address.user_id != user_id:
        raise HTTPException(status_code=404, detail="Không tìm thấy địa chỉ")

    address.label = body.label.strip()
    address.recipient_name = body.recipient_name.strip()
    address.phone = body.phone.strip()
    address.address = body.address.strip()
    if body.is_default:
        _make_default(db, user_id, address.id)
    elif address.is_default:
        replacement = (
            db.query(CustomerAddress)
            .filter(CustomerAddress.user_id == user_id, CustomerAddress.id != address.id)
            .order_by(CustomerAddress.created_at.desc())
            .first()
        )
        if replacement:
            _make_default(db, user_id, replacement.id)
        else:
            address.is_default = 1
    else:
        address.is_default = 0
    db.commit()
    db.refresh(address)
    return address


@router.delete("/{address_id}")
def delete_address(
    address_id: int,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("addresses:write")),
):
    user_id = user["id"] if isinstance(user, dict) else user.id
    address = db.get(CustomerAddress, address_id)
    if address is None or address.user_id != user_id:
        raise HTTPException(status_code=404, detail="Không tìm thấy địa chỉ")
    was_default = bool(address.is_default)
    db.delete(address)
    db.flush()
    if was_default:
        replacement = (
            db.query(CustomerAddress)
            .filter(CustomerAddress.user_id == user_id)
            .order_by(CustomerAddress.created_at.desc())
            .first()
        )
        _make_default(db, user_id, replacement.id if replacement else None)
    db.commit()
    return {"ok": True}
