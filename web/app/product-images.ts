/** [Hình ảnh] Ánh xạ tên và danh mục sản phẩm sang ảnh .webp trong /public/products/. */

const KEYWORD_IMAGE_MAP: [string, string][] = [
  ["cải ngọt", "/products/greens.webp"],
  ["cải thìa", "/products/greens.webp"],
  ["rau muống", "/products/greens.webp"],
  ["bắp cải", "/products/greens.webp"],
  ["dưa leo", "/products/greens.webp"],
  ["bina", "/products/spinach.webp"],
  ["đậu que", "/products/spinach.webp"],
  ["trà xanh", "/products/spinach.webp"],
  ["cà chua", "/products/tomatoes.webp"],
  ["cà rốt", "/products/carrots.webp"],
  ["bông cải", "/products/broccoli.webp"],
  ["măng tây", "/products/broccoli.webp"],
  ["khoai tây", "/products/potatoes.webp"],
  ["khoai lang", "/products/potatoes.webp"],
  ["hành tây", "/products/onions.webp"],
  ["tỏi", "/products/garlic.webp"],
  ["nấm", "/products/mushrooms.webp"],
  ["bí đỏ", "/products/pumpkin.webp"],
  ["chuối", "/products/bananas.webp"],
  ["táo", "/products/apples.webp"],
  ["ổi", "/products/apples.webp"],
  ["lê", "/products/apples.webp"],
  ["cam", "/products/oranges.webp"],
  ["bưởi", "/products/oranges.webp"],
  ["chanh dây", "/products/oranges.webp"],
  ["bơ", "/products/avocado.webp"],
  ["dâu tây", "/products/strawberries.webp"],
  ["gà", "/products/chicken.webp"],
  ["vịt", "/products/chicken.webp"],
  ["bò", "/products/beef.webp"],
  ["heo", "/products/beef.webp"],
  ["sườn", "/products/beef.webp"],
  ["cá ", "/products/salmon.webp"],
  ["tôm", "/products/salmon.webp"],
  ["mực", "/products/salmon.webp"],
  ["đậu hũ", "/products/tofu.webp"],
  ["gạo", "/products/rice.webp"],
  ["yến mạch", "/products/rice.webp"],
  ["quinoa", "/products/rice.webp"],
  ["granola", "/products/rice.webp"],
  ["hạt chia", "/products/rice.webp"],
  ["trứng", "/products/eggs.webp"],
  ["sữa", "/products/milk.webp"],
  ["dầu oliu", "/products/oil.webp"],
  ["nước mắm", "/products/oil.webp"],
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
