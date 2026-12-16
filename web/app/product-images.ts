/** [Hình ảnh] Ánh xạ tên và danh mục sản phẩm sang ảnh .webp trong /public/products/. */

const KEYWORD_IMAGE_MAP: [string, string][] = [
  ["cải ngọt", "/products/greens.webp"],
  ["bắp cải", "/products/greens.webp"],
  ["bina", "/products/spinach.webp"],
  ["cà chua", "/products/tomatoes.webp"],
  ["cà rốt", "/products/carrots.webp"],
  ["bông cải", "/products/broccoli.webp"],
  ["khoai tây", "/products/potatoes.webp"],
  ["khoai lang", "/products/potatoes.webp"],
  ["hành tây", "/products/onions.webp"],
  ["tỏi", "/products/garlic.webp"],
  ["nấm", "/products/mushrooms.webp"],
  ["bí đỏ", "/products/pumpkin.webp"],
  ["chuối", "/products/bananas.webp"],
  ["táo", "/products/apples.webp"],
  ["cam", "/products/oranges.webp"],
  ["bơ", "/products/avocado.webp"],
  ["dâu tây", "/products/strawberries.webp"],
  ["gà", "/products/chicken.webp"],
  ["vịt", "/products/chicken.webp"],
  ["bò", "/products/beef.webp"],
  ["cá hồi", "/products/salmon.webp"],
  ["cá ", "/products/salmon.webp"],
  ["đậu hũ", "/products/tofu.webp"],
  ["gạo", "/products/rice.webp"],
  ["yến mạch", "/products/rice.webp"],
  ["trứng", "/products/eggs.webp"],
  ["sữa", "/products/milk.webp"],
  ["dầu oliu", "/products/oil.webp"],
];

const CATEGORY_FALLBACK: Record<string, string> = {
  "Trái cây": "/products/fruits.webp",
  "Rau củ": "/products/greens.webp",
};

export function getProductImage(name: string, category?: string): string | null {
  const lower = name.toLocaleLowerCase("vi");
  for (const [keyword, path] of KEYWORD_IMAGE_MAP) {
    if (lower.includes(keyword)) return path;
  }
  if (category && CATEGORY_FALLBACK[category]) {
    return CATEGORY_FALLBACK[category];
  }
  return null;
}
