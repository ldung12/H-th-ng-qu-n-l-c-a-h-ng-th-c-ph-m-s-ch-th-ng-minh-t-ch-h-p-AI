"""[Cấu hình] Đọc biến môi trường (.env) và kiểm tra ràng buộc bảo mật khi chạy production."""

from pathlib import Path

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / ".env",
        extra="ignore",
    )

    admin_username: str = "admin"
    admin_password: str = "admin123"
    secret_key: str = "greenmart-demo-secret"
    app_env: str = "production"
    cors_origins: str = ""
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.0-flash"
    database_url: str = "sqlite:///./data/greenmart.db"

    # Gmail SMTP config for password recovery
    smtp_server: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""

    vietqr_bank_bin: str = "970415"
    vietqr_account_number: str = ""
    sepay_webhook_secret: str = ""
    vietqr_payment_timeout_minutes: int = Field(default=15, gt=0, le=1440)
    @model_validator(mode="after")
    def require_production_secrets(self):
        if self.app_env.strip().lower() in {"production", "prod"}:
            if len(self.admin_password) < 12 or self.admin_password.lower() in {
                "admin123",
                "password123",
                "change-me-in-production",
            }:
                raise ValueError("Production requires a unique admin password of at least 12 characters")
            if len(self.secret_key) < 32 or self.secret_key.lower() in {
                "greenmart-demo-secret",
                "change-me-in-production",
            }:
                raise ValueError("Production requires a unique SECRET_KEY of at least 32 characters")
        return self

    @property
    def vietqr_enabled(self) -> bool:
        return bool(
            self.vietqr_bank_bin.isascii()
            and self.vietqr_bank_bin.isdigit()
            and len(self.vietqr_bank_bin) == 6
            and self.vietqr_account_number.isascii()
            and self.vietqr_account_number.isalnum()
            and self.sepay_webhook_secret.strip()
        )



settings = Settings()
