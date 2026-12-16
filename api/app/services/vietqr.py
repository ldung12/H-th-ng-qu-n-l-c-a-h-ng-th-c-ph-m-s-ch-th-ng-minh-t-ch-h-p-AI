"""[Thanh toán VietQR] Sinh chuỗi VietQR chuẩn EMVCo/CRC16 và render ảnh QR base64 cục bộ."""

import base64
from io import BytesIO
import re

import qrcode
from qrcode.constants import ERROR_CORRECT_M


def _tlv(tag: str, value: str) -> str:
    if len(value) > 99:
        raise ValueError(f"VietQR field {tag} exceeds the EMV length limit")
    return f"{tag}{len(value):02d}{value}"


def crc16_ccitt_false(value: bytes) -> int:
    crc = 0xFFFF
    for byte in value:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def build_vietqr_payload(
    bank_bin: str,
    account_number: str,
    amount: int,
    payment_reference: str,
) -> str:
    if not re.fullmatch(r"\d{6}", bank_bin):
        raise ValueError("VietQR bank BIN must contain exactly six digits")
    if not re.fullmatch(r"[A-Za-z0-9]{1,34}", account_number):
        raise ValueError("VietQR account number must contain only letters and digits")
    if amount <= 0:
        raise ValueError("VietQR amount must be positive")
    if not re.fullmatch(r"[A-Z0-9]{1,25}", payment_reference):
        raise ValueError("VietQR payment reference must be uppercase alphanumeric")

    beneficiary = _tlv("00", bank_bin) + _tlv("01", account_number)
    merchant_account = (
        _tlv("00", "A000000727")
        + _tlv("01", beneficiary)
        + _tlv("02", "QRIBFTTA")
    )
    additional_data = _tlv("08", f"SEVQR {payment_reference}")
    payload = "".join(
        (
            _tlv("00", "01"),
            _tlv("01", "12"),
            _tlv("38", merchant_account),
            _tlv("52", "0000"),
            _tlv("53", "704"),
            _tlv("54", str(amount)),
            _tlv("58", "VN"),
            _tlv("62", additional_data),
            "6304",
        )
    )
    checksum = crc16_ccitt_false(payload.encode("ascii"))
    return f"{payload}{checksum:04X}"


def create_vietqr_data_url(payload: str) -> str:
    qr_code = qrcode.QRCode(
        version=None,
        error_correction=ERROR_CORRECT_M,
        box_size=8,
        border=4,
    )
    qr_code.add_data(payload)
    qr_code.make(fit=True)
    image = qr_code.make_image(fill_color="black", back_color="white")
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"
