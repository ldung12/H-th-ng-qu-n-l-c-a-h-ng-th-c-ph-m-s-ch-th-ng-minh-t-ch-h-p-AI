"""[Phân hệ Tài khoản] API đăng ký, đăng nhập, đổi mật khẩu, quên mật khẩu OTP Gmail và quản lý user."""

from __future__ import annotations

import hashlib
import hmac
import logging
import re
import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import (
    create_token,
    get_current_user,
    hash_password,
    password_hash_needs_upgrade,
    require_admin,
    require_permission,
    verify_password,
)
from ..models import AdminAuditLog, OrderReview, ProductReview, User, WishlistItem
from ..schemas import (
    AuthResponse,
    AdminPasswordResetIn,
    AdminUserCreateIn,
    ChangePasswordIn,
    ForgotPasswordIn,
    LoginIn,
    ResetPasswordIn,
    UserOut,
    UserProfileUpdateIn,
    UserRegisterIn,
    UserRoleUpdateIn,
    UserStatusUpdateIn,
)
from ..services.email import send_password_reset_email

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)

RESET_CODE_COOLDOWN = timedelta(minutes=1)
RESET_CODE_WINDOW = timedelta(hours=1)
RESET_CODE_MAX_REQUESTS = 5
RESET_CODE_MAX_ATTEMPTS = 5
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _reset_code_digest(email: str, code: str) -> str:
    message = f"{email}:{code}".encode("utf-8")
    return hmac.new(settings.secret_key.encode("utf-8"), message, hashlib.sha256).hexdigest()


def _clear_reset_challenge(user: User) -> None:
    user.reset_code = None
    user.reset_code_hash = None
    user.reset_code_expires = None
    user.reset_code_attempts = 0


@router.post("/register", response_model=AuthResponse)
def register(body: UserRegisterIn, db: Session = Depends(get_db)):
    clean_email = body.email.strip().lower()
    if not clean_email or not EMAIL_PATTERN.match(clean_email):
        raise HTTPException(status_code=400, detail="Vui lòng cung cấp địa chỉ email hợp lệ")

    if len(body.password.strip()) < 8:
        raise HTTPException(status_code=400, detail="Mật khẩu phải có ít nhất 8 ký tự")

    # Check if email is already taken
    existing = db.query(User).filter(User.email == clean_email).first()
    if existing:
        raise HTTPException(status_code=400, detail="Địa chỉ email này đã được đăng ký tài khoản")

    username = clean_email.split("@")[0]
    base_username = username
    counter = 1
    while db.query(User).filter(User.username == username).first():
        username = f"{base_username}{counter}"
        counter += 1

    user = User(
        username=username,
        email=clean_email,
        full_name=body.full_name.strip() or username,
        phone=body.phone.strip(),
        hashed_password=hash_password(body.password.strip()),
        role="customer",  # Đăng ký tài khoản công khai luôn là Khách hàng (customer)
        created_at=datetime.utcnow(),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_token(
        username=user.username,
        role=user.role,
        user_id=user.id,
        token_version=user.token_version or 0,
    )
    return AuthResponse(token=token, user=UserOut.model_validate(user))


@router.post("/login", response_model=AuthResponse)
def login(body: LoginIn, db: Session = Depends(get_db)):
    identity = body.username.strip()
    password = body.password.strip()

    user = (
        db.query(User)
        .filter((User.username == identity) | (User.email == identity.lower()))
        .first()
    )

    if user:
        if not verify_password(password, user.hashed_password):
            raise HTTPException(status_code=401, detail="Sai tài khoản, email hoặc mật khẩu")
        if not user.is_active:
            raise HTTPException(status_code=403, detail="Tài khoản đã bị khóa")

        if password_hash_needs_upgrade(user.hashed_password):
            user.hashed_password = hash_password(password)
            db.commit()

        token = create_token(
            username=user.username,
            role=user.role,
            user_id=user.id,
            token_version=user.token_version or 0,
        )
        return AuthResponse(token=token, user=UserOut.model_validate(user))

    if identity == settings.admin_username and password == settings.admin_password:
        token = create_token(username=settings.admin_username, role="admin", user_id=0)
        return AuthResponse(
            token=token,
            user=UserOut(
                id=0,
                username=settings.admin_username,
                email="admin@greenmart.local",
                full_name="Quản trị viên Hệ thống",
                phone="0999999999",
                role="admin",
                created_at=datetime.utcnow(),
            ),
        )

    raise HTTPException(status_code=401, detail="Sai tài khoản, email hoặc mật khẩu")


@router.post("/forgot-password")
def forgot_password(body: ForgotPasswordIn, db: Session = Depends(get_db)):
    if not (settings.smtp_user or "").strip() or not (settings.smtp_password or "").strip():
        raise HTTPException(
            status_code=503,
            detail="Hệ thống chưa cấu hình Gmail SMTP (SMTP_USER/SMTP_PASSWORD) để gửi mã OTP.",
        )
    clean_email = body.email.strip().lower()
    user = db.query(User).filter(User.email == clean_email).first()
    if not user:
        return {"sent": True, "ok": True, "message": "Nếu email này đã đăng ký, mã xác thực sẽ được gửi."}

    now = datetime.utcnow()
    window_started = user.reset_code_window_started_at
    requests_in_window = user.reset_code_requests_in_window or 0
    if window_started is None or now - window_started >= RESET_CODE_WINDOW:
        window_started = now
        requests_in_window = 0
    cooldown_active = (
        user.reset_code_sent_at is not None
        and now - user.reset_code_sent_at < RESET_CODE_COOLDOWN
    )
    if cooldown_active or requests_in_window >= RESET_CODE_MAX_REQUESTS:
        return {"sent": True, "ok": True, "message": "Nếu email này đã đăng ký, mã xác thực sẽ được gửi."}

    user.reset_code_window_started_at = window_started
    user.reset_code_requests_in_window = requests_in_window + 1
    user.reset_code_sent_at = now
    db.commit()

    # Generate 6-digit verification code
    code = f"{secrets.randbelow(900000) + 100000}"

    # Send email via Gmail SMTP
    email_result = send_password_reset_email(user.email, code, user.full_name)
    if not email_result.get("sent"):
        logger.warning("Password recovery email delivery failed for user_id=%s", user.id)
        return {"sent": True, "ok": True, "message": "Nếu email này đã đăng ký, mã xác thực sẽ được gửi."}

    user.reset_code = None
    user.reset_code_hash = _reset_code_digest(clean_email, code)
    user.reset_code_attempts = 0
    user.reset_code_expires = now + timedelta(minutes=15)
    db.commit()

    return {
        "sent": True,
        "ok": True,
        "message": "Nếu email này đã đăng ký, mã xác thực sẽ được gửi.",
    }


@router.post("/reset-password")
def reset_password(body: ResetPasswordIn, db: Session = Depends(get_db)):
    clean_email = body.email.strip().lower()
    clean_code = body.code.strip()
    new_pw = body.new_password.strip()

    if len(new_pw) < 8:
        raise HTTPException(status_code=400, detail="Mật khẩu mới phải có ít nhất 8 ký tự")

    user = db.query(User).filter(User.email == clean_email).first()
    if not user:
        raise HTTPException(status_code=400, detail="Mã xác thực không hợp lệ hoặc đã hết hạn")

    if not user.reset_code_hash or not user.reset_code_expires:
        raise HTTPException(status_code=400, detail="Mã xác thực không hợp lệ hoặc đã hết hạn")

    if user.reset_code_expires < datetime.utcnow():
        _clear_reset_challenge(user)
        db.commit()
        raise HTTPException(status_code=400, detail="Mã xác thực không hợp lệ hoặc đã hết hạn")

    if user.reset_code_attempts >= RESET_CODE_MAX_ATTEMPTS:
        _clear_reset_challenge(user)
        db.commit()
        raise HTTPException(status_code=400, detail="Mã xác thực không hợp lệ hoặc đã hết hạn")

    expected = _reset_code_digest(clean_email, clean_code)
    if not hmac.compare_digest(user.reset_code_hash, expected):
        user.reset_code_attempts += 1
        if user.reset_code_attempts >= RESET_CODE_MAX_ATTEMPTS:
            _clear_reset_challenge(user)
        db.commit()
        raise HTTPException(status_code=400, detail="Mã xác thực không hợp lệ hoặc đã hết hạn")

    user.hashed_password = hash_password(new_pw)
    user.token_version = (user.token_version or 0) + 1
    _clear_reset_challenge(user)
    db.commit()

    return {"ok": True, "message": "Đặt lại mật khẩu thành công! Bạn có thể đăng nhập với mật khẩu mới."}


@router.get("/me")
def get_me(user: User | dict = Depends(get_current_user)):
    if isinstance(user, dict):
        return user
    return UserOut.model_validate(user)


@router.put("/me", response_model=UserOut)
def update_me(
    body: UserProfileUpdateIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("profile:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=400, detail="Không thể cập nhật hồ sơ của tài khoản hệ thống")
    if body.full_name is not None:
        user.full_name = body.full_name.strip()
    if body.phone is not None:
        user.phone = body.phone.strip()
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.put("/me/password")
def change_my_password(
    body: ChangePasswordIn,
    db: Session = Depends(get_db),
    user: User | dict = Depends(require_permission("profile:write")),
):
    if isinstance(user, dict):
        raise HTTPException(status_code=400, detail="Không thể đổi mật khẩu của tài khoản hệ thống")
    if not verify_password(body.current_password, user.hashed_password):
        raise HTTPException(status_code=400, detail="Mật khẩu hiện tại không chính xác")
    new_pw = body.new_password.strip()
    if len(new_pw) < 8:
        raise HTTPException(status_code=400, detail="Mật khẩu mới phải có ít nhất 8 ký tự")
    user.hashed_password = hash_password(new_pw)
    user.token_version = (user.token_version or 0) + 1
    db.commit()
    new_token = create_token(
        username=user.username,
        role=user.role,
        user_id=user.id,
        token_version=user.token_version,
    )
    return {"ok": True, "message": "Đổi mật khẩu thành công!", "token": new_token}


@router.get("/users", response_model=list[UserOut])
def list_users(
    db: Session = Depends(get_db),
    _: User | dict = Depends(require_permission("users:read")),
):
    users = db.query(User).order_by(User.id.desc()).all()
    return [UserOut.model_validate(u) for u in users]


@router.post("/users", response_model=UserOut)
def create_user(
    body: AdminUserCreateIn,
    db: Session = Depends(get_db),
    admin_name: str = Depends(require_admin),
):
    clean_email = body.email.strip().lower()
    if not clean_email or not EMAIL_PATTERN.match(clean_email):
        raise HTTPException(status_code=400, detail="Vui lòng cung cấp địa chỉ email hợp lệ")

    new_role = body.role.strip().lower()
    if new_role not in {"customer", "staff", "admin"}:
        raise HTTPException(status_code=400, detail="Vai trò không hợp lệ")

    if db.query(User).filter(User.email == clean_email).first():
        raise HTTPException(status_code=400, detail="Địa chỉ email này đã được sử dụng")

    username = clean_email.split("@")[0]
    base_username = username
    counter = 1
    while db.query(User).filter(User.username == username).first():
        username = f"{base_username}{counter}"
        counter += 1

    clean_password = body.password.strip()
    if len(clean_password) < 8:
        raise HTTPException(status_code=400, detail="Mật khẩu phải có ít nhất 8 ký tự")

    user = User(
        username=username,
        email=clean_email,
        full_name=body.full_name.strip() or username,
        phone=body.phone.strip(),
        hashed_password=hash_password(clean_password),
        role=new_role,
        created_at=datetime.utcnow(),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    db.add(AdminAuditLog(actor=admin_name, action="create_user", target_type="user", target_id=str(user.id), detail=f"Tạo tài khoản {user.username} vai trò {new_role}"))
    db.commit()
    return UserOut.model_validate(user)


@router.put("/users/{user_id}/role", response_model=UserOut)
def update_user_role(
    user_id: int,
    body: UserRoleUpdateIn,
    db: Session = Depends(get_db),
    _: str = Depends(require_admin),
):
    valid_roles = ["customer", "staff", "admin"]
    new_role = body.role.strip().lower()
    if new_role not in valid_roles:
        raise HTTPException(
            status_code=400,
            detail=f"Vai trò không hợp lệ. Chỉ chấp nhận: {', '.join(valid_roles)}",
        )

    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài khoản người dùng")

    if user.username == settings.admin_username and new_role != "admin":
        raise HTTPException(
            status_code=400,
            detail="Không thể hạ cấp quyền của tài khoản Quản trị viên hệ thống gốc",
        )

    user.role = new_role
    user.token_version = (user.token_version or 0) + 1
    db.add(AdminAuditLog(actor=_, action="change_role", target_type="user", target_id=str(user.id), detail=f"Đổi vai trò thành {new_role}"))
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.put("/users/{user_id}/status", response_model=UserOut)
def update_user_status(
    user_id: int,
    body: UserStatusUpdateIn,
    db: Session = Depends(get_db),
    admin_name: str = Depends(require_admin),
):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài khoản")
    if user.username == settings.admin_username:
        raise HTTPException(status_code=400, detail="Không thể khóa tài khoản Quản trị viên hệ thống gốc")
    if user.username == admin_name:
        raise HTTPException(status_code=400, detail="Không thể khóa tài khoản của chính bạn")
    user.is_active = body.is_active
    if not body.is_active:
        user.token_version = (user.token_version or 0) + 1
    db.add(AdminAuditLog(
        actor=admin_name,
        action="lock_user" if not body.is_active else "unlock_user",
        target_type="user",
        target_id=str(user.id),
        detail=f"{body.reason.strip()}".strip() or ("Khóa tài khoản" if not body.is_active else "Mở khóa tài khoản"),
    ))
    db.commit()
    db.refresh(user)
    return UserOut.model_validate(user)


@router.put("/users/{user_id}/password")
def admin_reset_user_password(
    user_id: int,
    body: AdminPasswordResetIn,
    db: Session = Depends(get_db),
    admin_name: str = Depends(require_admin),
):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài khoản người dùng")

    new_password = body.password.strip()
    if len(new_password) < 8:
        raise HTTPException(status_code=400, detail="Mật khẩu mới phải có ít nhất 8 ký tự")

    user.hashed_password = hash_password(new_password)
    user.token_version = (user.token_version or 0) + 1
    _clear_reset_challenge(user)
    db.add(AdminAuditLog(actor=admin_name, action="reset_password", target_type="user", target_id=str(user.id), detail="Đặt lại mật khẩu"))
    db.commit()
    return {"ok": True, "message": f"Đã đặt lại mật khẩu cho tài khoản {user.username}."}


@router.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    admin_name: str = Depends(require_admin),
):
    user = db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài khoản người dùng")

    if user.username == admin_name or user.username == settings.admin_username:
        raise HTTPException(status_code=400, detail="Không thể xóa tài khoản của chính bạn")

    db.query(WishlistItem).filter(WishlistItem.user_id == user_id).delete()
    db.query(ProductReview).filter(ProductReview.user_id == user_id).delete()
    db.query(OrderReview).filter(OrderReview.user_id == user_id).delete()

    # Giữ nguyên lịch sử đơn hàng bằng cách bỏ liên kết user_id
    for order in user.orders:
        order.user_id = None

    name = user.full_name or user.username
    db.add(AdminAuditLog(actor=admin_name, action="delete_user", target_type="user", target_id=str(user.id), detail=f"Xóa tài khoản {name}"))
    db.delete(user)
    db.commit()
    return {"ok": True, "message": f"Đã xóa tài khoản {name} thành công."}
