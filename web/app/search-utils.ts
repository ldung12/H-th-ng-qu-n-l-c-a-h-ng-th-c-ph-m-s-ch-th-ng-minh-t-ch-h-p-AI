/** [Tìm kiếm] Chuẩn hóa chuỗi tiếng Việt (bỏ dấu, chữ thường) để tìm kiếm sản phẩm chính xác. */

export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLocaleLowerCase("vi")
    .trim();
}
