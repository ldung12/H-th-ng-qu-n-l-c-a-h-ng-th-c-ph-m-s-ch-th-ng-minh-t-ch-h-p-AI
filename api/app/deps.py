"""[Bảo mật & RBAC] Băm/kiểm tra mật khẩu PBKDF2-SHA256, tạo/giải mã JWT và phân quyền theo vai trò."""

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from .config import settings
from .database import get_db
from .models import User

bearer = HTTPBearer(auto_error=False)

ROLE_PERMISSIONS = {
    "admin": ["*"],
    "staff": [
        "products:read",
        "products:write",
        "inventory:read",
        "inventory:write",
        "orders:read",
        "orders:update",
        "reports:read",
        "reviews:read",
        "reviews:moderate",
        "forecast:read",
        "coupons:read",
        "coupons:write",
        "payments:read",
        "profile:write",
        "support:manage",
    ],
    "customer": [
        "products:read",
        "recommendations:read",
        "orders:create",
        "orders:read:self",
        "orders:cancel",
        "wishlist:read",
        "wishlist:write",
        "reviews:read",
        "reviews:write",
        "addresses:read",
        "addresses:write",
        "loyalty:read",
        "notifications:read",
        "notifications:write",
        "payments:read",
        "recipes:read",
        "coupons:read",
        "profile:write",
        "support:chat",
    ],
}


def has_permission(user: User | dict, permission: str) -> bool:
    role = user.get("role") if isinstance(user, dict) else user.role
    permissions = ROLE_PERMISSIONS.get(role, [])
    return "*" in permissions or permission in permissions


def hash_password(password: str) -> str:
    """Mã hóa mật khẩu với Salt và SHA-256 an toàn."""
    salt = secrets.token_bytes(16)
    rounds = 600_000
    hashed = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, rounds)
    return f"pbkdf2_sha256${rounds}${salt.hex()}${hashed.hex()}"


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Xác thực mật khẩu plain text với mật khẩu đã băm."""
    if not hashed_password:
        return False
    if hashed_password.startswith("pbkdf2_sha256$"):
        try:
            scheme, rounds_text, salt_text, expected = hashed_password.split("$", 3)
            rounds = int(rounds_text)
            if scheme != "pbkdf2_sha256" or not 100_000 <= rounds <= 2_000_000:
                return False
            actual = hashlib.pbkdf2_hmac(
                "sha256", plain_password.encode("utf-8"), bytes.fromhex(salt_text), rounds
            ).hex()
            return hmac.compare_digest(actual, expected)
        except (ValueError, TypeError):
            return False

    # Legacy salt:sha256 hashes are upgraded after a successful login.
    if ":" not in hashed_password:
        return False
    salt, expected = hashed_password.split(":", 1)
    actual = hashlib.sha256((salt + plain_password).encode("utf-8")).hexdigest()
    return hmac.compare_digest(actual, expected)


def password_hash_needs_upgrade(hashed_password: str) -> bool:
    return not hashed_password.startswith("pbkdf2_sha256$")


def create_token(
    username: str,
    role: str = "customer",
    user_id: int | None = None,
    token_version: int = 0,
) -> str:
    """Tạo JWT Token có thời hạn 7 ngày."""
    payload = {
        "sub": username,
        "role": role,
        "user_id": user_id,
        "ver": token_version,
        "exp": datetime.utcnow() + timedelta(days=7),
    }
    return jwt.encode(payload, settings.secret_key, algorithm="HS256")


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, settings.secret_key, algorithms=["HS256"])
    except JWTError as exc:
        raise HTTPException(status_code=401, detail="Token không hợp lệ hoặc đã hết hạn") from exc


def _get_token_user(payload: dict, db: Session) -> User | dict:
    username = payload.get("sub")
    user_id = payload.get("user_id")

    if username == settings.admin_username and user_id == 0:
        return {
            "id": 0,
            "username": settings.admin_username,
            "email": "admin@greenmart.local",
            "full_name": "Quản trị viên Hệ thống",
            "phone": "0999999999",
            "role": "admin",
        }

    user = db.get(User, user_id) if user_id is not None else None
    if user is None and user_id is None and username:
        user = db.query(User).filter((User.username == username) | (User.email == username)).first()

    if not user:
        raise HTTPException(status_code=401, detail="Tài khoản không tồn tại")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Tài khoản đã bị khóa")
    token_ver = payload.get("ver", 0)
    if token_ver != (user.token_version or 0):
        raise HTTPException(status_code=401, detail="Phiên đăng nhập đã hết hiệu lực, vui lòng đăng nhập lại")
    return user


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User | dict:
    if credentials is None:
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để tiếp tục")

    payload = decode_token(credentials.credentials)
    return _get_token_user(payload, db)


def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User | dict | None:
    if credentials is None:
        return None
    return _get_token_user(decode_token(credentials.credentials), db)


def require_permission(permission: str):
    def permission_dependency(
        user: User | dict = Depends(get_current_user),
    ) -> User | dict:
        if not has_permission(user, permission):
            raise HTTPException(
                status_code=403,
                detail=f"Tài khoản của bạn không có quyền: {permission}",
            )
        return user

    return permission_dependency


def require_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> str:
    if credentials is None:
        raise HTTPException(status_code=401, detail="Cần đăng nhập tài khoản quản trị (Admin)")

    payload = decode_token(credentials.credentials)
    user = _get_token_user(payload, db)
    if isinstance(user, dict) or user.role == "admin":
        return user["username"] if isinstance(user, dict) else user.username

    raise HTTPException(status_code=403, detail="Chỉ có Quản trị viên (Admin) mới có quyền thực hiện thao tác này")


def require_staff_or_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> str:
    if credentials is None:
        raise HTTPException(status_code=401, detail="Cần đăng nhập tài khoản nhân viên hoặc quản trị")

    payload = decode_token(credentials.credentials)
    user = _get_token_user(payload, db)
    if isinstance(user, dict) or user.role in ("admin", "staff"):
        return user["username"] if isinstance(user, dict) else user.username

    raise HTTPException(status_code=403, detail="Tài khoản của bạn không có quyền truy cập hệ thống quản lý")
