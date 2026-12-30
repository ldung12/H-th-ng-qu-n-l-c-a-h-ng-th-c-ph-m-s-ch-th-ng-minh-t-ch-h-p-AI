"use client";

/** [Storefront] Trang chủ cửa hàng: banner, voucher khả dụng, tìm kiếm/lọc sản phẩm, giỏ hàng nhanh & tài khoản. */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { smartFetch, responseError, getApiBaseUrl } from "./api-client";
import RecentAccountInput from "./recent-account-input";
import { getRecentAccounts, rememberAccount } from "./recent-accounts";
import { normalizeSearchText } from "./search-utils";
import { subscribeToAuthChanges } from "./auth-session";
import SupportChat from "./support-chat";

interface User {
  id: number;
  username: string;
  email: string;
  full_name: string;
  phone: string;
  role: string;
}

interface Product {
  id: number;
  name: string;
  category: string;
  unit: string;
  price: number;
  discount_percent?: number;
  promotion_discount_percent?: number;
  stock: number;
  min_stock: number;
  origin: string;
  description: string;
  emoji: string;
  is_active: number;
  avg_rating?: number;
  review_count?: number;
}

interface OrderItemOut {
  product_id: number;
  product_name: string;
  emoji: string;
  quantity: number;
  unit_price: number;
  unit: string;
}

interface Order {
  id: number;
  customer_name?: string;
  customer_phone?: string;
  total: number;
  subtotal?: number;
  discount_amount?: number;
  coupon_code?: string | null;
  status?: string;
  payment_method?: string;
  payment_status?: string;
  delivery_address?: string;
  loyalty_points_redeemed?: number;
  loyalty_points_earned?: number;
  payment_url?: string | null;
  qr_code_url?: string | null;
  payment_reference?: string | null;
  order_rating?: number | null;
  order_review_comment?: string | null;
  created_at?: string;
  status_history?: { status: string; changed_by: string; created_at: string }[];
  items?: OrderItemOut[];
}

interface AvailableCoupon {
  id: number;
  code: string;
  product_id?: number | null;
  discount_type: string;
  value: number;
  min_order: number;
  max_discount?: number | null;
}

interface CustomerAddress {
  id: number;
  label: string;
  recipient_name: string;
  phone: string;
  address: string;
  is_default: boolean;
}

interface LoyaltyTransaction {
  id: number;
  order_id: number | null;
  kind: string;
  points_delta: number;
  description: string;
  created_at: string;
}

interface AddressDraft {
  id?: number;
  label: string;
  recipient_name: string;
  phone: string;
  address: string;
  is_default: boolean;
}

interface UserNotification {
  id: number;
  order_id: number;
  status: string;
  message: string;
  created_at: string;
  read_at: string | null;
}

interface ProductReview {
  id: number;
  product_id: number;
  user_name: string;
  rating: number;
  comment: string;
  created_at: string;
  is_owner?: boolean;
}

interface PromotionInfo {
  active: boolean;
  last_day: string;
  max_discount_percent: number;
}

const apiUrl = getApiBaseUrl();
const formatPrice = (price: number) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(price);
const getDiscountPercent = (product: Product) => {
  const dailyDiscount = product.promotion_discount_percent ?? 0;
  return dailyDiscount > 0 ? dailyDiscount : (product.discount_percent ?? 0);
};
const getProductPrice = (product: Product) =>
  Math.round(product.price * (100 - getDiscountPercent(product)) / 100);

const formatDate = (dateStr?: string) => {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    return new Intl.DateTimeFormat("vi-VN", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(d);
  } catch {
    return dateStr;
  }
};

const formatCampaignDate = (dateStr: string) =>
  new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "long", year: "numeric" })
    .format(new Date(`${dateStr}T00:00:00`));

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  packing: "Đang đóng gói",
  shipping: "Đang giao",
  completed: "Hoàn thành",
  cancelled: "Đã hủy",
};

const FALLBACK_PRODUCTS: Product[] = [
  { id: 1, name: "Rau cải ngọt hữu cơ", category: "Rau củ", unit: "bó", price: 12000, stock: 42, min_stock: 20, origin: "Đà Lạt", description: "Rau cải ngọt trồng theo hướng hữu cơ, ít thuốc trừ sâu.", emoji: "🥬", is_active: 1 },
  { id: 2, name: "Cà chua bi", category: "Rau củ", unit: "kg", price: 25000, stock: 28, min_stock: 15, origin: "Lâm Đồng", description: "Cà chua bi ngọt, thích hợp salad và sốt.", emoji: "🍅", is_active: 1 },
  { id: 3, name: "Cà rốt baby", category: "Rau củ", unit: "kg", price: 22000, stock: 36, min_stock: 12, origin: "Đà Lạt", description: "Cà rốt nhỏ, giòn, giàu beta-carotene.", emoji: "🥕", is_active: 1 },
  { id: 4, name: "Bông cải xanh", category: "Rau củ", unit: "kg", price: 32000, stock: 18, min_stock: 10, origin: "Đà Lạt", description: "Súp lơ xanh tươi, giàu chất xơ.", emoji: "🥦", is_active: 1 },
  { id: 5, name: "Rau bina", category: "Rau củ", unit: "bó", price: 15000, stock: 24, min_stock: 12, origin: "Hà Nội", description: "Rau bina hữu cơ, phù hợp xào hoặc sinh tố.", emoji: "🥗", is_active: 1 },
  { id: 6, name: "Khoai tây vàng", category: "Rau củ", unit: "kg", price: 20000, stock: 55, min_stock: 20, origin: "Đức Trọng", description: "Khoai tây vàng, dễ nấu canh và chiên.", emoji: "🥔", is_active: 1 },
  { id: 7, name: "Hành tây", category: "Rau củ", unit: "kg", price: 18000, stock: 40, min_stock: 15, origin: "Phan Rang", description: "Hành tây tím ngọt nhẹ.", emoji: "🧅", is_active: 1 },
  { id: 8, name: "Tỏi Lý Sơn", category: "Gia vị", unit: "kg", price: 75000, stock: 16, min_stock: 8, origin: "Lý Sơn", description: "Tỏi Lý Sơn thơm, dùng nấu ăn hàng ngày.", emoji: "🧄", is_active: 1 },
  { id: 9, name: "Nấm hương tươi", category: "Rau củ", unit: "kg", price: 60000, stock: 12, min_stock: 8, origin: "Lâm Đồng", description: "Nấm hương tươi, umami đậm.", emoji: "🍄", is_active: 1 },
  { id: 10, name: "Chuối sứ", category: "Trái cây", unit: "nải", price: 20000, stock: 30, min_stock: 12, origin: "Đồng Nai", description: "Chuối sứ chín cây, ngọt tự nhiên.", emoji: "🍌", is_active: 1 },
  { id: 11, name: "Táo Envy", category: "Trái cây", unit: "kg", price: 79000, stock: 22, min_stock: 10, origin: "New Zealand", description: "Táo giòn, ngọt, ăn liền.", emoji: "🍎", is_active: 1 },
  { id: 12, name: "Cam sành", category: "Trái cây", unit: "kg", price: 25000, stock: 34, min_stock: 15, origin: "Vĩnh Long", description: "Cam sành mọng nước, giàu vitamin C.", emoji: "🍊", is_active: 1 },
  { id: 13, name: "Bơ booth", category: "Trái cây", unit: "kg", price: 45000, stock: 20, min_stock: 10, origin: "Đắk Lắk", description: "Bơ booth béo, làm salad hoặc sinh tố.", emoji: "🥑", is_active: 1 },
  { id: 14, name: "Dâu tây Đà Lạt", category: "Trái cây", unit: "hộp", price: 65000, stock: 8, min_stock: 6, origin: "Đà Lạt", description: "Dâu tây trái vụ, ngọt chua hài hòa.", emoji: "🍓", is_active: 1 },
  { id: 15, name: "Ức gà ta", category: "Thịt & hải sản", unit: "kg", price: 75000, stock: 14, min_stock: 10, origin: "Ba Vì", description: "Ức gà ta nuôi thả, ít mỡ.", emoji: "🍗", is_active: 1 },
  { id: 16, name: "Cá hồi fillet", category: "Thịt & hải sản", unit: "kg", price: 235000, stock: 9, min_stock: 6, origin: "Na Uy", description: "Fillet cá hồi tươi, omega-3 cao.", emoji: "🐟", is_active: 1 },
  { id: 17, name: "Đậu hũ organic", category: "Ngũ cốc", unit: "hộp", price: 12000, stock: 26, min_stock: 12, origin: "Hà Nội", description: "Đậu hũ làm từ đậu nành hữu cơ.", emoji: "🧈", is_active: 1 },
  { id: 18, name: "Gạo lứt huyết rồng", category: "Ngũ cốc", unit: "kg", price: 32000, stock: 48, min_stock: 20, origin: "An Giang", description: "Gạo lứt huyết rồng, ăn kiêng tốt.", emoji: "🌾", is_active: 1 },
  { id: 19, name: "Trứng gà đồi", category: "Sữa & trứng", unit: "vỉ 10", price: 34000, stock: 20, min_stock: 10, origin: "Ba Vì", description: "Trứng gà đồi, lòng đỏ đậm.", emoji: "🥚", is_active: 1 },
  { id: 20, name: "Sữa hạnh nhân", category: "Sữa & trứng", unit: "hộp", price: 39000, stock: 18, min_stock: 8, origin: "Việt Nam", description: "Sữa hạnh nhân không đường.", emoji: "🥛", is_active: 1 },
  { id: 21, name: "Dầu oliu extra virgin", category: "Gia vị", unit: "chai", price: 125000, stock: 11, min_stock: 5, origin: "Tây Ban Nha", description: "Dầu oliu ép lạnh, trộn salad.", emoji: "🫒", is_active: 1 },
  { id: 22, name: "Nước mắm nhĩ", category: "Gia vị", unit: "chai", price: 52000, stock: 15, min_stock: 6, origin: "Phú Quốc", description: "Nước mắm nhĩ truyền thống.", emoji: "🫗", is_active: 1 },
];

const PRODUCT_IMAGES_BY_NAME: Record<string, string> = {
  "Rau cải ngọt hữu cơ": "/products/greens.webp",
  "Rau muống sạch": "/products/greens.webp",
  "Cải thìa hữu cơ": "/products/greens.webp",
  "Cà chua bi": "/products/tomatoes.webp",
  "Cà rốt baby": "/products/carrots.webp",
  "Bông cải xanh": "/products/broccoli.webp",
  "Măng tây xanh": "/products/broccoli.webp",
  "Rau bina": "/products/spinach.webp",
  "Khoai tây vàng": "/products/potatoes.webp",
  "Hành tây": "/products/onions.webp",
  "Tỏi Lý Sơn": "/products/garlic.webp",
  "Nấm hương tươi": "/products/mushrooms.webp",
  "Nấm đùi gà": "/products/mushrooms.webp",
  "Chuối sứ": "/products/bananas.webp",
  "Táo Envy": "/products/apples.webp",
  "Ổi nữ hoàng": "/products/apples.webp",
  "Lê Hàn Quốc": "/products/apples.webp",
  "Cam sành": "/products/oranges.webp",
  "Chanh dây Đà Lạt": "/products/oranges.webp",
  "Bơ booth": "/products/avocado.webp",
  "Bơ sáp 034": "/products/avocado.webp",
  "Dâu tây Đà Lạt": "/products/strawberries.webp",
  "Ức gà ta": "/products/chicken.webp",
  "Cá hồi fillet": "/products/salmon.webp",
  "Cá thu cắt khúc": "/products/salmon.webp",
  "Mực ống tươi": "/products/salmon.webp",
  "Đậu hũ organic": "/products/tofu.webp",
  "Gạo lứt huyết rồng": "/products/rice.webp",
  "Trứng gà đồi": "/products/eggs.webp",
  "Trứng vịt đồng": "/products/eggs.webp",
  "Sữa hạnh nhân": "/products/milk.webp",
  "Sữa chua Hy Lạp ít đường": "/products/milk.webp",
  "Sữa đậu nành không đường": "/products/milk.webp",
  "Dầu oliu extra virgin": "/products/oil.webp",
  "Nước mắm nhĩ": "/products/oil.webp",
  "Bí đỏ hồ lô": "/products/pumpkin.webp",
  "Khoai lang mật": "/products/potatoes.webp",
  "Bưởi da xanh": "/products/oranges.webp",
  "Tôm sú tươi": "/products/salmon.webp",
  "Cá basa phi lê": "/products/salmon.webp",
  "Thịt bò thăn": "/products/beef.webp",
  "Thịt nạc thăn heo sạch": "/products/beef.webp",
  "Sườn non heo": "/products/beef.webp",
  "Ức vịt phi lê": "/products/chicken.webp",
  "Dưa leo hữu cơ": "/products/greens.webp",
  "Đậu que tươi": "/products/spinach.webp",
  "Trà xanh Thái Nguyên": "/products/spinach.webp",
};

const PRODUCT_IMAGES_BY_CATEGORY: Record<string, string> = {
  "Rau củ": "/products/greens.webp",
  "Trái cây": "/products/fruits.webp",
  "Thịt & hải sản": "/products/chicken.webp",
  "Ngũ cốc": "/products/rice.webp",
  "Sữa & trứng": "/products/milk.webp",
  "Gia vị": "/products/oil.webp",
};

function ProductPhoto({ product }: { product: Product }) {
  const [imageFailed, setImageFailed] = useState(false);
  const image = PRODUCT_IMAGES_BY_NAME[product.name] ?? PRODUCT_IMAGES_BY_CATEGORY[product.category];

  if (!image || imageFailed) {
    return <span className="product-emoji" aria-hidden="true">{product.emoji}</span>;
  }

  return (
    <Image
      alt={product.name}
      className="product-photo"
      decoding="async"
      height={420}
      loading="lazy"
      onError={() => setImageFailed(true)}
      sizes="(max-width: 720px) 50vw, (max-width: 1200px) 33vw, 25vw"
      src={image}
      width={640}
    />
  );
}

export default function Home() {
  const router = useRouter();
  const productsPerPage = 12;
  const [products, setProducts] = useState<Product[]>(FALLBACK_PRODUCTS);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [category, setCategory] = useState("Tất cả");
  const [search, setSearch] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sortProducts, setSortProducts] = useState("name");
  const [productPage, setProductPage] = useState(1);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [showProductSuggestions, setShowProductSuggestions] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [cartReady, setCartReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [apiConnected, setApiConnected] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  // User Authentication & Session
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register" | "forgot" | "reset">("login");
  const [showMyOrdersModal, setShowMyOrdersModal] = useState(false);
  const [myOrders, setMyOrders] = useState<Order[]>([]);
  const [myNotifications, setMyNotifications] = useState<UserNotification[]>([]);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [showAddressModal, setShowAddressModal] = useState(false);
  const [addressDraft, setAddressDraft] = useState<AddressDraft>({
    label: "Nhà riêng",
    recipient_name: "",
    phone: "",
    address: "",
    is_default: true,
  });
  const [addressMessage, setAddressMessage] = useState("");
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileFullName, setProfileFullName] = useState("");
  const [profilePhone, setProfilePhone] = useState("");
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [pwCurrent, setPwCurrent] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [savingPw, setSavingPw] = useState(false);
  const [loyaltyPoints, setLoyaltyPoints] = useState(0);
  const [loyaltyTransactions, setLoyaltyTransactions] = useState<LoyaltyTransaction[]>([]);
  const [recommendations, setRecommendations] = useState<Product[]>([]);
  const [loadingMyOrders, setLoadingMyOrders] = useState(false);
  const [orderReviewMessage, setOrderReviewMessage] = useState("");
  const [qrModalOrder, setQrModalOrder] = useState<Order | null>(null);
  const [copiedQrRef, setCopiedQrRef] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [availableCoupons, setAvailableCoupons] = useState<AvailableCoupon[]>([]);
  const [copiedCouponCode, setCopiedCouponCode] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [favoriteIds, setFavoriteIds] = useState<number[]>([]);
  const [reviewProductId, setReviewProductId] = useState<number | null>(null);
  const [productReviews, setProductReviews] = useState<ProductReview[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [editingReviewId, setEditingReviewId] = useState<number | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const reviewCommentRef = useRef<HTMLTextAreaElement>(null);
  const [reviewMessage, setReviewMessage] = useState("");
  const [promotionInfo, setPromotionInfo] = useState<PromotionInfo | null>(null);
  const [dietGoal, setDietGoal] = useState("");
  const [dietLoading, setDietLoading] = useState(false);
  const [dietError, setDietError] = useState("");
  const [storeToast, setStoreToast] = useState("");
  const toastTimerRef = useRef<number | null>(null);
  const [dietResult, setDietResult] = useState<{
    advice: string;
    model: string;
    items: { product: Product; reason: string }[];
  } | null>(null);
  const [aiBoxMode, setAiBoxMode] = useState<"diet" | "meal-plan">("diet");
  const [planDays, setPlanDays] = useState(3);
  const [planServings, setPlanServings] = useState(2);
  const [planBudget, setPlanBudget] = useState("");
  const [planGoal, setPlanGoal] = useState("Eat Clean cân bằng");
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState("");
  const [mealPlanResult, setMealPlanResult] = useState<{
    summary: string;
    estimated_cost: number;
    days: { day: number; breakfast: string; lunch: string; dinner: string; calories_total?: number }[];
    shopping_list: { product: Product; quantity: number }[];
    model: string;
  } | null>(null);
  const imageSearchInputRef = useRef<HTMLInputElement>(null);
  const [imageSearchLoading, setImageSearchLoading] = useState(false);
  const [imageSearchResult, setImageSearchResult] = useState<{
    detected_label: string;
    preview: string;
    items: Product[];
  } | null>(null);
  const [allergies, setAllergies] = useState<string[]>(() => {
    try {
      const raw = typeof window !== "undefined" ? localStorage.getItem("gm_diet_allergies") : null;
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [allergyInput, setAllergyInput] = useState("");
  const [darkMode, setDarkMode] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [weeklyBox, setWeeklyBox] = useState<{ dayLabel: string; items: Record<number, number> } | null>(null);

  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("gm_theme");
      if (savedTheme === "dark") {
        document.documentElement.setAttribute("data-theme", "dark");
        window.setTimeout(() => setDarkMode(true), 0);
      }
      const rawBox = localStorage.getItem("gm_weekly_box");
      if (rawBox) {
        const parsed = JSON.parse(rawBox) as { dayLabel: string; items: Record<number, number> };
        if (parsed?.items && Object.keys(parsed.items).length > 0) {
          window.setTimeout(() => setWeeklyBox(parsed), 0);
        }
      }
    } catch {
      // ignore
    }
  }, []);

  function toggleDarkMode() {
    const next = !darkMode;
    setDarkMode(next);
    document.documentElement.setAttribute("data-theme", next ? "dark" : "light");
    try {
      localStorage.setItem("gm_theme", next ? "dark" : "light");
    } catch {
      // ignore
    }
  }

  function startVoiceSearch() {
    const win = window as unknown as {
      SpeechRecognition?: new () => { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; onend: () => void; start: () => void };
      webkitSpeechRecognition?: new () => { lang: string; interimResults: boolean; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onerror: () => void; onend: () => void; start: () => void };
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      showStoreToast("Trình duyệt hiện tại chưa hỗ trợ tìm kiếm giọng nói.");
      return;
    }
    const recognition = new SpeechRec();
    recognition.lang = "vi-VN";
    recognition.interimResults = false;
    setVoiceListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() || "";
      if (transcript) {
        setProductPage(1);
        setSearch(transcript);
        showStoreToast(`🎤 Đang tìm: "${transcript}"`);
      }
    };
    recognition.onerror = () => {
      setVoiceListening(false);
      showStoreToast("Không nghe rõ giọng nói, bạn thử lại nhé.");
    };
    recognition.onend = () => setVoiceListening(false);
    recognition.start();
  }

  function updateAllergies(next: string[]) {
    setAllergies(next);
    try {
      localStorage.setItem("gm_diet_allergies", JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  function hasAllergyWarning(product: Product): string | null {
    if (!allergies.length) return null;
    const text = `${product.name} ${product.category} ${product.description}`.toLowerCase();
    for (const item of allergies) {
      const k = item.trim().toLowerCase();
      if (!k) continue;
      if (k === "hải sản" && /(tôm|cá|mực|cua|hải sản)/.test(text)) return item;
      if (k === "sữa bò" && /(sữa|phô mai|bơ sữa|yogurt|sữa chua)/.test(text)) return item;
      if (k === "thịt đỏ" && /(bò|heo|lợn|sườn|ba chỉ)/.test(text)) return item;
      if (text.includes(k)) return item;
    }
    return null;
  }

  function handleImageSearchFile(file: File | undefined) {
    if (!file) return;
    setImageSearchLoading(true);
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) {
        setImageSearchLoading(false);
        return;
      }
      try {
        const res = await smartFetch("/products/image-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ image_base64: dataUrl, filename: file.name, limit: 8 }),
        });
        if (!res.ok) throw new Error(await responseError(res));
        const data = await res.json() as { detected_label: string; items: Product[] };
        setImageSearchResult({
          detected_label: data.detected_label,
          preview: dataUrl,
          items: data.items ?? [],
        });
      } catch (err: unknown) {
        showStoreToast(err instanceof Error ? err.message : "Không thể nhận diện ảnh lúc này.");
      } finally {
        setImageSearchLoading(false);
        if (imageSearchInputRef.current) imageSearchInputRef.current.value = "";
      }
    };
    reader.readAsDataURL(file);
  }

  async function runMealPlan() {
    setPlanLoading(true);
    setPlanError("");
    try {
      const budgetNum = Number(planBudget);
      const allergyNote = allergies.length ? ` (Tuyệt đối tránh: ${allergies.join(", ")})` : "";
      const res = await smartFetch("/recipes/meal-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          days: planDays,
          servings: planServings,
          budget_vnd: budgetNum >= 50000 ? budgetNum : null,
          diet_goal: `${planGoal.trim()}${allergyNote}`.trim(),
        }),
      });
      if (!res.ok) throw new Error(await responseError(res));
      setMealPlanResult(await res.json());
    } catch (err: unknown) {
      setPlanError(err instanceof Error ? err.message : "Không thể lập thực đơn lúc này.");
    } finally {
      setPlanLoading(false);
    }
  }

  function addMealPlanToCart() {
    if (!canShop || !mealPlanResult?.shopping_list.length) return;
    const next = { ...cart };
    let added = 0;
    for (const item of mealPlanResult.shopping_list) {
      if (item.product.stock > 0) {
        next[item.product.id] = Math.min(item.product.stock, (next[item.product.id] ?? 0) + item.quantity);
        added += 1;
      }
    }
    setCart(next);
    if (added > 0) showStoreToast(`✓ Đã thêm ${added} nguyên liệu của thực đơn vào giỏ!`);
  }

  // Auth Form Fields
  const [authIdentity, setAuthIdentity] = useState("");
  const [recentAccounts, setRecentAccounts] = useState<string[]>(getRecentAccounts);
  const [authPassword, setAuthPassword] = useState("");
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [regFullName, setRegFullName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [forgotEmail, setForgotEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authSuccess, setAuthSuccess] = useState("");
  const [authLoading, setAuthLoading] = useState(false);

  useEffect(() => {
    void smartFetch("/promotions/current")
      .then(async (response) => {
        if (response.ok) setPromotionInfo(await response.json() as PromotionInfo);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const headers: Record<string, string> = authToken ? { Authorization: `Bearer ${authToken}` } : {};
    void smartFetch("/coupons/available", { headers })
      .then(async (response) => {
        if (response.ok) setAvailableCoupons(await response.json() as AvailableCoupon[]);
      })
      .catch(() => undefined);
  }, [authToken, reload]);

  useEffect(() => {
    const textarea = reviewCommentRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    const maxHeight = 240;
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
  }, [reviewComment, reviewProductId]);

  function showStoreToast(message: string) {
    setStoreToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setStoreToast(""), 2000);
  }

  async function runDietFilter(goalOverride?: string) {
    const goal = (goalOverride ?? dietGoal).trim();
    if (goal.length < 2) return;
    setDietGoal(goal);
    setDietLoading(true);
    setDietError("");
    try {
      const allergyNote = allergies.length ? ` (Tuyệt đối tránh: ${allergies.join(", ")})` : "";
      const response = await smartFetch("/products/diet-filter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diet_goal: `${goal}${allergyNote}`, limit: 8 }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setDietResult(await response.json());
    } catch (reason: unknown) {
      setDietError(reason instanceof Error ? reason.message : "Không sàng lọc được theo chế độ ăn.");
    } finally {
      setDietLoading(false);
    }
  }

  // Handle URL query flags (?login=1, ?addresses=1)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("login") === "1") {
      window.setTimeout(() => {
        setAuthMode("login");
        setShowAuthModal(true);
      }, 0);
    }
    if (params.get("addresses") === "1") {
      window.setTimeout(() => {
        setShowAddressModal(true);
      }, 0);
    }
  }, []);

  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 400);
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inInput = target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if ((event.key === "/" && !inInput) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  // Persist cart to localStorage only after initial restore completes
  useEffect(() => {
    if (!cartReady) return;
    try {
      if (Object.keys(cart).length > 0) {
        localStorage.setItem("gm_cart", JSON.stringify(cart));
      } else {
        localStorage.removeItem("gm_cart");
      }
    } catch {
      // ignore
    }
  }, [cart, cartReady]);

  // Restore session from localStorage
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const savedAdminToken = localStorage.getItem("gm_admin_token");
      const savedToken = savedAdminToken || localStorage.getItem("gm_token");
      const savedUser = localStorage.getItem("gm_user");

      if (savedAdminToken) {
        const savedRole = localStorage.getItem("gm_admin_role");
        const savedUsername = localStorage.getItem("gm_admin_user") || "admin";
        const savedName = localStorage.getItem("gm_admin_display_name") || savedUsername;
        if (savedRole === "admin") {
          setCurrentUser({
            id: 0,
            username: savedUsername,
            email: "",
            full_name: savedName,
            phone: "",
            role: "admin",
          });
          setAuthToken(savedAdminToken);
          setCart({});
        }

        void smartFetch("/auth/me", {
          headers: { Authorization: `Bearer ${savedAdminToken}` },
        })
          .then(async (response) => {
            if (!response.ok) {
              localStorage.removeItem("gm_admin_token");
              localStorage.removeItem("gm_admin_user");
              localStorage.removeItem("gm_admin_role");
              localStorage.removeItem("gm_admin_display_name");
              localStorage.removeItem("gm_token");
              localStorage.removeItem("gm_user");
              setCurrentUser(null);
              setAuthToken(null);
              return;
            }
            const user = (await response.json()) as User;
            setCurrentUser(user);
            setAuthToken(savedAdminToken);
            localStorage.setItem("gm_token", savedAdminToken);
            localStorage.setItem("gm_user", JSON.stringify(user));
            if (["admin", "staff"].includes(user.role)) {
              localStorage.setItem("gm_admin_role", user.role);
            } else {
              localStorage.removeItem("gm_admin_token");
              localStorage.removeItem("gm_admin_user");
              localStorage.removeItem("gm_admin_role");
              localStorage.removeItem("gm_admin_display_name");
            }
            if (user.role !== "customer") {
              setCart({});
            }
          })
          .catch((error: unknown) => {
            console.error("Không thể xác thực phiên quản trị đã lưu.", error);
          });
        return;
      }

      if (savedToken && savedUser) {
        try {
          const u = JSON.parse(savedUser) as User;
          setCurrentUser(u);
          setAuthToken(savedToken);
          if (u.full_name) setCustomerName(u.full_name);
          if (u.phone) setCustomerPhone(u.phone);
        } catch {
          // Ignore invalid cached profile data and require a fresh sign-in.
          localStorage.removeItem("gm_token");
          localStorage.removeItem("gm_user");
        }
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => subscribeToAuthChanges((session) => {
    if (!session) {
      setCurrentUser(null);
      setAuthToken(null);
      setFavoriteIds([]);
      setAddresses([]);
      setLoyaltyPoints(0);
      setLoyaltyTransactions([]);
      setRecommendations([]);
      return;
    }

    const user: User = {
      id: session.user.id,
      username: session.user.username,
      email: session.user.email ?? "",
      full_name: session.user.full_name ?? "",
      phone: session.user.phone ?? "",
      role: session.user.role,
    };
    setCurrentUser(user);
    setAuthToken(session.token);
    setCustomerName(user.full_name);
    setCustomerPhone(user.phone);
    setFavoriteIds([]);
    setAddresses([]);
    setLoyaltyPoints(0);
    setLoyaltyTransactions([]);
    setRecommendations([]);
    setShowAuthModal(false);
    if (user.role !== "customer") setCart({});
  }), []);

  async function handleCustomerLogin(e: FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    setAuthSuccess("");

    try {
      const res = await smartFetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: authIdentity.trim(),
          password: authPassword,
        }),
      });
      if (!res.ok) {
        throw new Error(await responseError(res));
      }
      const data = await res.json();
      setRecentAccounts(rememberAccount(authIdentity));
      localStorage.setItem("gm_token", data.token);
      localStorage.setItem("gm_user", JSON.stringify(data.user));
      if (["admin", "staff"].includes(data.user.role)) {
        localStorage.setItem("gm_admin_token", data.token);
        localStorage.setItem("gm_admin_user", data.user.username);
        localStorage.setItem("gm_admin_role", data.user.role);
        localStorage.setItem("gm_admin_display_name", data.user.full_name || data.user.username);
      } else {
        localStorage.removeItem("gm_admin_token");
        localStorage.removeItem("gm_admin_user");
        localStorage.removeItem("gm_admin_role");
        localStorage.removeItem("gm_admin_display_name");
      }
      if (data.user.role !== "customer") {
        setCart({});
        setAddresses([]);
        setLoyaltyPoints(0);
        setLoyaltyTransactions([]);
        setRecommendations([]);
      }
      setAuthToken(data.token);
      setCurrentUser(data.user);
      if (data.user.role !== "customer") setFavoriteIds([]);
      if (data.user.full_name) setCustomerName(data.user.full_name);
      if (data.user.phone) setCustomerPhone(data.user.phone);
      setShowAuthModal(false);
      setAuthIdentity("");
      setAuthPassword("");
      if (["admin", "staff"].includes(data.user.role)) {
        router.push("/admin");
      } else if (new URLSearchParams(window.location.search).get("next") === "/cart") {
        router.push("/cart");
      }
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : "Đăng nhập thất bại");
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleCustomerRegister(e: FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    setAuthSuccess("");

    try {
      const res = await smartFetch("/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: regFullName.trim(),
          email: regEmail.trim(),
          phone: regPhone.trim(),
          password: regPassword,
        }),
      });
      if (!res.ok) {
        throw new Error(await responseError(res));
      }
      const data = await res.json();
      localStorage.setItem("gm_token", data.token);
      localStorage.setItem("gm_user", JSON.stringify(data.user));
      localStorage.removeItem("gm_admin_token");
      localStorage.removeItem("gm_admin_user");
      localStorage.removeItem("gm_admin_role");
      localStorage.removeItem("gm_admin_display_name");
      setAuthToken(data.token);
      setCurrentUser(data.user);
      if (data.user.full_name) setCustomerName(data.user.full_name);
      if (data.user.phone) setCustomerPhone(data.user.phone);
      setShowAuthModal(false);
      setRegFullName("");
      setRegEmail("");
      setRegPhone("");
      setRegPassword("");
      if (new URLSearchParams(window.location.search).get("next") === "/cart") {
        router.push("/cart");
      }
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : "Đăng ký thất bại");
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleForgotPassword(e: FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    setAuthSuccess("");

    try {
      const res = await smartFetch("/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });
      if (!res.ok) {
        throw new Error(await responseError(res));
      }
      const data = await res.json();
      if (data.sent !== true) {
        throw new Error("Hệ thống chưa xác nhận gửi email. Vui lòng thử lại sau.");
      }
      setAuthSuccess(data.message);
      setAuthMode("reset");
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : "Không thể gửi mã xác nhận");
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError("");
    setAuthSuccess("");

    try {
      const res = await smartFetch("/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: forgotEmail.trim(),
          code: resetCode.trim(),
          new_password: newPassword,
        }),
      });
      if (!res.ok) {
        throw new Error(await responseError(res));
      }
      const data = await res.json();
      setAuthSuccess(data.message || "Đổi mật khẩu thành công! Bạn có thể đăng nhập ngay.");
      setAuthIdentity("");
      setAuthPassword("");
      setResetCode("");
      setNewPassword("");
      setAuthMode("login");
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : "Đặt lại mật khẩu thất bại");
    } finally {
      setAuthLoading(false);
    }
  }

  function handleLogout() {
    localStorage.removeItem("gm_token");
    localStorage.removeItem("gm_user");
    localStorage.removeItem("gm_admin_token");
    localStorage.removeItem("gm_admin_user");
    localStorage.removeItem("gm_admin_role");
    localStorage.removeItem("gm_admin_display_name");
    setCurrentUser(null);
    setAuthToken(null);
    setFavoriteIds([]);
    setAddresses([]);
    setLoyaltyPoints(0);
    setLoyaltyTransactions([]);
    setRecommendations([]);
    setCart({});
    setShowAddressModal(false);
    setShowProfileModal(false);
    setShowMyOrdersModal(false);
  }

  useEffect(() => {
    if (!authToken || currentUser?.role !== "customer") return;
    let active = true;
    void smartFetch("/wishlist", { headers: { Authorization: `Bearer ${authToken}` } })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return (await response.json()) as Product[];
      })
      .then((items) => {
        if (active) setFavoriteIds(items.map((item) => item.id));
      })
      .catch((error: unknown) => {
        if (active) setReviewMessage(error instanceof Error ? error.message : "Không thể tải danh sách yêu thích.");
      });
    return () => { active = false; };
  }, [authToken, currentUser?.role]);

  useEffect(() => {
    if (!authToken || currentUser?.role !== "customer") return;
    let active = true;
    const headers = { Authorization: `Bearer ${authToken}` };

    void smartFetch("/addresses", { headers })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return (await response.json()) as CustomerAddress[];
      })
      .then((items) => {
        if (!active) return;
        setAddresses(items);
        const preferred = items.find((item) => item.is_default) ?? items[0];
        if (preferred) {
          setCustomerName(preferred.recipient_name);
          setCustomerPhone(preferred.phone);
        }
      })
      .catch((error: unknown) => {
        if (active) setAddressMessage(error instanceof Error ? error.message : "Không tải được địa chỉ.");
      });

    void smartFetch("/loyalty/me", { headers })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return (await response.json()) as {
          points_balance: number;
          transactions: LoyaltyTransaction[];
        };
      })
      .then((account) => {
        if (!active) return;
        setLoyaltyPoints(account.points_balance);
        setLoyaltyTransactions(account.transactions);
      })
      .catch((error: unknown) => {
        if (active) setOrderReviewMessage(error instanceof Error ? error.message : "Không tải được điểm thành viên.");
      });

    void smartFetch("/products/recommendations/me", { headers })
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        return (await response.json()) as Product[];
      })
      .then((items) => {
        if (active) setRecommendations(items);
      })
      .catch((error: unknown) => {
        if (active) setReviewMessage(error instanceof Error ? error.message : "Không tải được gợi ý sản phẩm.");
      });

    return () => { active = false; };
  }, [authToken, currentUser?.role]);

  async function saveCustomerAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authToken) return;
    setAddressMessage("");
    try {
      const { id, ...payload } = addressDraft;
      const response = await smartFetch(id ? `/addresses/${id}` : "/addresses", {
        method: id ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const saved = (await response.json()) as CustomerAddress;
      const refreshedResponse = await smartFetch("/addresses", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!refreshedResponse.ok) throw new Error(await responseError(refreshedResponse));
      setAddresses((await refreshedResponse.json()) as CustomerAddress[]);
      setCustomerName(saved.recipient_name);
      setCustomerPhone(saved.phone);
      setShowAddressModal(false);
    } catch (error: unknown) {
      setAddressMessage(error instanceof Error ? error.message : "Không thể lưu địa chỉ.");
    }
  }

  async function deleteCustomerAddress(addressId: number) {
    if (!authToken || !window.confirm("Bạn có chắc muốn xóa địa chỉ này?")) return;
    setAddressMessage("");
    try {
      const response = await smartFetch(`/addresses/${addressId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      const refreshedResponse = await smartFetch("/addresses", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!refreshedResponse.ok) throw new Error(await responseError(refreshedResponse));
      const refreshed = (await refreshedResponse.json()) as CustomerAddress[];
      setAddresses(refreshed);
      const next = refreshed.find((item) => item.is_default) ?? refreshed[0];
      if (next) {
        setCustomerName(next.recipient_name);
        setCustomerPhone(next.phone);
      }
    } catch (error: unknown) {
      setAddressMessage(error instanceof Error ? error.message : "Không thể xóa địa chỉ.");
    }
  }

  async function markAddressDefault(address: CustomerAddress) {
    if (!authToken) return;
    try {
      const response = await smartFetch(`/addresses/${address.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ ...address, is_default: true }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const refreshedResponse = await smartFetch("/addresses", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!refreshedResponse.ok) throw new Error(await responseError(refreshedResponse));
      setAddresses((await refreshedResponse.json()) as CustomerAddress[]);
      setCustomerName(address.recipient_name);
      setCustomerPhone(address.phone);
    } catch (error: unknown) {
      setAddressMessage(error instanceof Error ? error.message : "Không thể cập nhật địa chỉ mặc định.");
    }
  }

  function repeatOrder(previousOrder: Order) {
    const nextCart: Record<number, number> = {};
    const unavailable: string[] = [];
    for (const item of previousOrder.items ?? []) {
      const product = products.find((candidate) => candidate.id === item.product_id && candidate.is_active);
      if (!product || product.stock <= 0) {
        unavailable.push(item.product_name);
        continue;
      }
      nextCart[item.product_id] = Math.min(item.quantity, product.stock);
      if (item.quantity > product.stock) unavailable.push(`${item.product_name} (đã giảm số lượng còn ${product.stock})`);
    }
    if (!Object.keys(nextCart).length) {
      setOrderReviewMessage("Các sản phẩm trong đơn cũ hiện không còn hàng.");
      return;
    }
    setCart(nextCart);
    try {
      localStorage.setItem("gm_cart", JSON.stringify(nextCart));
    } catch {
      // The in-memory cart still works if browser storage is unavailable.
    }
    setShowMyOrdersModal(false);
    window.setTimeout(() => router.push("/cart"), 0);
  }

  function printCustomerOrderReceipt(ord: Order) {
    const win = window.open("", "_blank", "width=480,height=660");
    if (!win) return;
    const esc = (v: string) =>
      v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rowsHtml = (ord.items ?? [])
      .map(
        (it) =>
          `<tr><td>${esc(it.product_name)}</td><td style="text-align:center">${it.quantity}</td><td style="text-align:right">${formatPrice(it.unit_price * it.quantity)}</td></tr>`,
      )
      .join("");
    win.document.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>Hóa đơn #${ord.id}</title><style>body{font-family:Arial,sans-serif;padding:22px;color:#173322;font-size:13px}h2{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:14px 0}th,td{border-bottom:1px solid #ddd;padding:7px 4px;text-align:left}.tot{font-size:16px;font-weight:700;text-align:right;margin-top:8px}@media print{button{display:none}}</style></head><body><h2>🌱 GreenMart · Hóa đơn điện tử #${ord.id}</h2><div>Ngày đặt: ${esc(formatDate(ord.created_at))}</div><hr/><div><strong>Địa chỉ giao:</strong> ${esc(ord.delivery_address || "Tại cửa hàng")}</div><div><strong>Trạng thái:</strong> ${esc(ORDER_STATUS_LABELS[ord.status || "pending"] || ord.status || "")}</div><div><strong>Thanh toán:</strong> ${ord.payment_status === "paid" ? "Đã thanh toán QR SePay" : "Chưa thanh toán"}</div><table><thead><tr><th>Sản phẩm</th><th style="text-align:center">SL</th><th style="text-align:right">Thành tiền</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="tot">Tổng thanh toán: ${formatPrice(ord.total)}</div><p style="margin-top:18px;font-size:11px;color:#666">Cảm ơn quý khách đã tin tưởng GreenMart!</p><button onclick="window.print()" style="padding:8px 14px;cursor:pointer">🖨️ In / Lưu PDF</button></body></html>`,
    );
    win.document.close();
  }

  async function cancelPendingOnlineOrder(orderId: number, paymentMethod?: string) {
    const paymentLabel = paymentMethod === "sepay" ? "QR SePay" : "thanh toán trực tuyến";
    if (!authToken || !window.confirm(`Hủy đơn ${paymentLabel} #${orderId} chưa thanh toán để hoàn lại kho và điểm?`)) return;
    try {
      const response = await smartFetch(`/payments/orders/${orderId}/cancel-pending`, {
        method: "POST",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      setMyOrders((orders) =>
        orders.map((item) =>
          item.id === orderId ? { ...item, status: "cancelled", payment_status: "failed" } : item,
        ),
      );
      setReload((value) => value + 1);
      setOrderReviewMessage(`Đã hủy đơn ${paymentLabel} #${orderId} và hoàn lại tồn kho/điểm (nếu có).`);
      const loyaltyResponse = await smartFetch("/loyalty/me", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (loyaltyResponse.ok) {
        const account = await loyaltyResponse.json() as { points_balance: number; transactions: LoyaltyTransaction[] };
        setLoyaltyPoints(account.points_balance);
        setLoyaltyTransactions(account.transactions);
      }
    } catch (error: unknown) {
      setOrderReviewMessage(error instanceof Error ? error.message : `Không thể hủy đơn ${paymentLabel}.`);
    }
  }

  async function toggleWishlist(productId: number) {
    if (!authToken || currentUser?.role !== "customer") {
      setAuthMode("login");
      setAuthError("Đăng nhập tài khoản khách hàng để lưu sản phẩm yêu thích.");
      setAuthSuccess("");
      setShowAuthModal(true);
      return;
    }
    const removing = favoriteIds.includes(productId);
    try {
      const response = await smartFetch(removing ? `/wishlist/${productId}` : "/wishlist", {
        method: removing ? "DELETE" : "POST",
        headers: {
          ...(removing ? {} : { "Content-Type": "application/json" }),
          Authorization: `Bearer ${authToken}`,
        },
        ...(removing ? {} : { body: JSON.stringify({ product_id: productId }) }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setFavoriteIds((ids) => removing ? ids.filter((id) => id !== productId) : [...ids, productId]);
    } catch (error: unknown) {
      setReviewMessage(error instanceof Error ? error.message : "Không thể cập nhật sản phẩm yêu thích.");
    }
  }

  async function openProductReviews(productId: number) {
    setReviewMessage("");
    setEditingReviewId(null);
    setReviewComment("");
    setReviewRating(5);
    if (reviewProductId === productId) {
      setReviewProductId(null);
      return;
    }
    setReviewProductId(productId);
    setProductReviews([]);
    setLoadingReviews(true);
    try {
      const response = await smartFetch(`/products/${productId}/reviews`, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
      });
      if (!response.ok) throw new Error(await responseError(response));
      setProductReviews((await response.json()) as ProductReview[]);
    } catch (error: unknown) {
      setReviewMessage(error instanceof Error ? error.message : "Không tải được đánh giá.");
    } finally {
      setLoadingReviews(false);
    }
  }

  async function submitProductReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authToken || reviewProductId === null) return;
    try {
      const isEditing = editingReviewId !== null;
      const url = isEditing
        ? `/products/${reviewProductId}/reviews/${editingReviewId}`
        : `/products/${reviewProductId}/reviews`;
      const response = await smartFetch(url, {
        method: isEditing ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ rating: reviewRating, comment: reviewComment }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const review = (await response.json()) as ProductReview;
      setProductReviews((items) => [review, ...items.filter((item) => item.id !== review.id)]);
      setEditingReviewId(null);
      setReviewComment("");
      setReviewRating(5);
      setReviewMessage(isEditing ? "Đã cập nhật đánh giá của bạn." : "Đánh giá của bạn đã được lưu.");
    } catch (error: unknown) {
      setReviewMessage(error instanceof Error ? error.message : "Không gửi được đánh giá.");
    }
  }

  async function deleteProductReview(productId: number, reviewId: number, asModerator = false) {
    if (!authToken || !window.confirm("Bạn có chắc muốn xóa đánh giá này?")) return;
    try {
      const url = asModerator
        ? `/products/${productId}/reviews/${reviewId}`
        : `/products/${productId}/reviews/my/${reviewId}`;
      const response = await smartFetch(url, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      setProductReviews((items) => items.filter((item) => item.id !== reviewId));
      if (editingReviewId === reviewId) {
        setEditingReviewId(null);
        setReviewComment("");
      }
      setReviewMessage("Đã xóa đánh giá.");
    } catch (error: unknown) {
      setReviewMessage(error instanceof Error ? error.message : "Không thể xóa đánh giá.");
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authToken) return;
    setSavingProfile(true);
    setProfileErr("");
    setProfileMsg("");
    try {
      const response = await smartFetch("/auth/me", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          full_name: profileFullName.trim(),
          phone: profilePhone.trim(),
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updatedUser = (await response.json()) as User;
      setCurrentUser(updatedUser);
      localStorage.setItem("gm_user", JSON.stringify(updatedUser));
      setCustomerName(updatedUser.full_name || "");
      setCustomerPhone(updatedUser.phone || "");
      setProfileMsg("Đã cập nhật thông tin tài khoản.");
    } catch (error: unknown) {
      setProfileErr(error instanceof Error ? error.message : "Không thể cập nhật hồ sơ.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function changeMyPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authToken) return;
    if (pwNew !== pwConfirm) {
      setPwErr("Mật khẩu mới xác nhận không khớp.");
      return;
    }
    setSavingPw(true);
    setPwErr("");
    setPwMsg("");
    try {
      const response = await smartFetch("/auth/me/password", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          current_password: pwCurrent,
          new_password: pwNew,
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const res = (await response.json()) as { message?: string; token?: string };
      if (res.token) {
        setAuthToken(res.token);
        try {
          localStorage.setItem("gm_token", res.token);
        } catch {
          // ignore
        }
      }
      setPwCurrent("");
      setPwNew("");
      setPwConfirm("");
      setPwMsg(res.message || "Đổi mật khẩu thành công!");
    } catch (error: unknown) {
      setPwErr(error instanceof Error ? error.message : "Không thể đổi mật khẩu.");
    } finally {
      setSavingPw(false);
    }
  }

  async function submitOrderReview(
    event: FormEvent<HTMLFormElement>,
    orderId: number,
  ) {
    event.preventDefault();
    if (!authToken) return;
    const formData = new FormData(event.currentTarget);
    const rating = Number(formData.get("rating"));
    const comment = String(formData.get("comment") || "");
    try {
      const response = await smartFetch(`/orders/${orderId}/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ rating, comment }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updatedOrder = (await response.json()) as Order;
      setMyOrders((orders) => orders.map((order) => order.id === orderId ? updatedOrder : order));
      setOrderReviewMessage(`Đã lưu đánh giá cho đơn hàng #${orderId}.`);
    } catch (error: unknown) {
      setOrderReviewMessage(error instanceof Error ? error.message : "Không gửi được đánh giá đơn hàng.");
    }
  }

  async function fetchMyOrders() {
    if (!authToken) {
      setAuthMode("login");
      setShowAuthModal(true);
      return;
    }
    setLoadingMyOrders(true);
    setShowMyOrdersModal(true);
    try {
      const res = await smartFetch("/orders/my-orders", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) throw new Error(await responseError(res));
      setMyOrders((await res.json()) as Order[]);
      const notificationsResponse = await smartFetch("/orders/my-notifications", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!notificationsResponse.ok) {
        throw new Error(await responseError(notificationsResponse));
      }
      setMyNotifications(
        (await notificationsResponse.json()) as UserNotification[],
      );
      const loyaltyResponse = await smartFetch("/loyalty/me", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!loyaltyResponse.ok) throw new Error(await responseError(loyaltyResponse));
      const loyaltyAccount = await loyaltyResponse.json() as {
        points_balance: number;
        transactions: LoyaltyTransaction[];
      };
      setLoyaltyPoints(loyaltyAccount.points_balance);
      setLoyaltyTransactions(loyaltyAccount.transactions);
      const recommendationResponse = await smartFetch("/products/recommendations/me", {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!recommendationResponse.ok) throw new Error(await responseError(recommendationResponse));
      setRecommendations((await recommendationResponse.json()) as Product[]);
    } catch (error: unknown) {
      setOrderReviewMessage(error instanceof Error ? error.message : "Không tải được dữ liệu tài khoản.");
    } finally {
      setLoadingMyOrders(false);
    }
  }

  async function markNotificationRead(notificationId: number) {
    try {
      const response = await smartFetch(
        `/orders/my-notifications/${notificationId}/read`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${authToken}` },
        },
      );
      if (!response.ok) throw new Error(await responseError(response));
      setMyNotifications((notifications) =>
        notifications.map((notification) =>
          notification.id === notificationId
            ? { ...notification, read_at: new Date().toISOString() }
            : notification,
        ),
      );
    } catch (error: unknown) {
      setOrderReviewMessage(
        error instanceof Error ? error.message : "Không thể cập nhật thông báo.",
      );
    }
  }

  async function markAllNotificationsRead() {
    try {
      const response = await smartFetch(
        "/orders/my-notifications/read-all",
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${authToken}` },
        },
      );
      if (!response.ok) throw new Error(await responseError(response));
      const now = new Date().toISOString();
      setMyNotifications((notifications) =>
        notifications.map((n) => ({ ...n, read_at: n.read_at || now })),
      );
    } catch (error: unknown) {
      setOrderReviewMessage(
        error instanceof Error ? error.message : "Không thể cập nhật thông báo.",
      );
    }
  }

  async function deleteNotification(notificationId: number) {
    try {
      const response = await smartFetch(`/orders/my-notifications/${notificationId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      setMyNotifications((notifications) => notifications.filter((item) => item.id !== notificationId));
    } catch (error: unknown) {
      setOrderReviewMessage(
        error instanceof Error ? error.message : "Không thể xóa thông báo.",
      );
    }
  }

  async function clearReadNotifications() {
    try {
      const response = await smartFetch("/orders/my-notifications", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      setMyNotifications((notifications) => notifications.filter((item) => !item.read_at));
    } catch (error: unknown) {
      setOrderReviewMessage(
        error instanceof Error ? error.message : "Không thể dọn thông báo đã đọc.",
      );
    }
  }

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    const readSavedCart = (): Record<number, number> => {
      try {
        const savedCart = JSON.parse(localStorage.getItem("gm_cart") || "{}");
        if (savedCart && typeof savedCart === "object") {
          const cleaned: Record<number, number> = {};
          for (const [idStr, qty] of Object.entries(savedCart)) {
            const pId = Number(idStr);
            const count = Number(qty);
            if (Number.isInteger(pId) && pId > 0 && Number.isInteger(count) && count > 0) {
              cleaned[pId] = count;
            }
          }
          return cleaned;
        }
      } catch {
        localStorage.removeItem("gm_cart");
      }
      return {};
    };

    smartFetch("/products", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(await responseError(response));
        }
        return (await response.json()) as Product[];
      })
      .then((items) => {
        if (active) {
          const liveActive = items.filter((product) => product.is_active);
          setProducts(liveActive);
          const initialCart = readSavedCart();
          const next: Record<number, number> = {};
          for (const [idStr, qty] of Object.entries(initialCart)) {
            const pId = Number(idStr);
            const p = liveActive.find((item) => item.id === pId);
            if (p && p.stock > 0) {
              next[pId] = Math.min(qty, p.stock);
            }
          }
          setCart(next);
          setCartReady(true);
          setApiConnected(true);
          setLoadError("");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setCart(readSavedCart());
          setCartReady(true);
          setApiConnected(false);
          setLoadError(
            error instanceof Error ? error.message : "Không thể kết nối đến máy chủ cửa hàng.",
          );
        }
      })
      .finally(() => {
        clearTimeout(timer);
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [reload]);

  const categories = useMemo(
    () => ["Tất cả", ...new Set(products.map((product) => product.category))],
    [products],
  );
  const filteredProducts = useMemo(() => {
    const query = normalizeSearchText(search);
    return products.filter((product) => {
      const matchesCategory =
        category === "Tất cả" || product.category === category;
      const matchesSearch =
        !query ||
        normalizeSearchText(`${product.name} ${product.origin} ${product.description}`).includes(query);
      const salePrice = getProductPrice(product);
      const matchesPrice = (!minPrice || salePrice >= Number(minPrice))
        && (!maxPrice || salePrice <= Number(maxPrice));
      return matchesCategory && matchesSearch && matchesPrice
        && (!inStockOnly || product.stock > 0)
        && (!favoritesOnly || favoriteIds.includes(product.id));
    });
  }, [category, favoritesOnly, favoriteIds, inStockOnly, maxPrice, minPrice, products, search]);
  const sortedProducts = useMemo(() => [...filteredProducts].sort((a, b) => {
    if (sortProducts === "price_asc") return getProductPrice(a) - getProductPrice(b);
    if (sortProducts === "price_desc") return getProductPrice(b) - getProductPrice(a);
    if (sortProducts === "stock_desc") return b.stock - a.stock;
    return a.name.localeCompare(b.name, "vi");
  }), [filteredProducts, sortProducts]);
  const pageCount = Math.max(1, Math.ceil(sortedProducts.length / productsPerPage));
  const activeProductPage = Math.min(productPage, pageCount);
  const visibleProducts = sortedProducts.slice(
    (activeProductPage - 1) * productsPerPage,
    activeProductPage * productsPerPage,
  );
  const productSuggestions = useMemo(() => {
    const query = normalizeSearchText(search);
    if (!query) return [];
    return products
      .filter((product) =>
        normalizeSearchText(`${product.name} ${product.category} ${product.origin}`).includes(query),
      )
      .slice(0, 6);
  }, [products, search]);
  const cartItems = products.filter((product) => cart[product.id]);
  const isAdmin = currentUser?.role === "admin";
  const isStaff = currentUser?.role === "staff";
  const canShop = !isAdmin && !isStaff;
  const itemCount = Object.values(cart).reduce(
    (total, quantity) => total + quantity,
    0,
  );
  function changeQuantity(product: Product, change: number) {
    if (!canShop) return;
    const quantity = (cart[product.id] ?? 0) + change;
    if (quantity > product.stock) return;

    const next = { ...cart };
    if (quantity <= 0) {
      delete next[product.id];
    } else {
      next[product.id] = quantity;
    }
    setCart(next);
    if (change > 0) {
      showStoreToast(`✓ Đã thêm ${product.name} vào giỏ (${next[product.id]})`);
    }
    try {
      if (Object.keys(next).length > 0) {
        localStorage.setItem("gm_cart", JSON.stringify(next));
      } else {
        localStorage.removeItem("gm_cart");
      }
    } catch {
      // The cart remains usable in memory if browser storage is unavailable.
    }
  }

  return (
    <main>
      <div className="top-announcement">
        🌿 Nông sản tuyển chọn mỗi sáng · Tích điểm đổi quà · Thanh toán VietQR tự động
      </div>
      {storeToast && (
        <div className="store-toast" role="status" aria-live="polite">
          {storeToast}
        </div>
      )}
      <header className="site-header">
        <a className="brand" href="#" aria-label="GreenMart trang chủ">
          <span className="brand-mark">G</span>
          <span>
            <strong>greenmart</strong>
            <small>Ăn xanh, sống lành</small>
          </span>
        </a>
        <nav className="header-links" aria-label="Điều hướng chính">
          <a href="#san-pham">Sản phẩm</a>
          {canShop && <Link href="/cart">Giỏ hàng</Link>}
        </nav>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {currentUser ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {currentUser.role === "customer" && (
                <>
                  <span title="Điểm thành viên" style={{ fontSize: 12, color: "#7a5a00", fontWeight: 700 }}>
                    ⭐ {loyaltyPoints} điểm
                  </span>
                  <button
                    type="button"
                    onClick={fetchMyOrders}
                    className="admin-link-pill"
                    style={{ background: "#eef5e7", color: "#255c3c", border: "1px solid #c8dfbf" }}
                    title="Xem các đơn hàng đã đặt"
                  >
                    📦 Đơn của tôi
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddressMessage("");
                      setAddressDraft({
                        label: "Nhà riêng",
                        recipient_name: currentUser.full_name || customerName,
                        phone: currentUser.phone || customerPhone,
                        address: "",
                        is_default: addresses.length === 0,
                      });
                      setShowAddressModal(true);
                    }}
                    className="admin-link-pill"
                    style={{ background: "#eef5e7", color: "#255c3c", border: "1px solid #c8dfbf" }}
                    title="Quản lý sổ địa chỉ giao hàng"
                  >
                    📍 Địa chỉ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileFullName(currentUser.full_name || "");
                      setProfilePhone(currentUser.phone || "");
                      setProfileMsg("");
                      setProfileErr("");
                      setPwCurrent("");
                      setPwNew("");
                      setPwConfirm("");
                      setPwMsg("");
                      setPwErr("");
                      setShowProfileModal(true);
                    }}
                    className="admin-link-pill"
                    style={{ background: "#eef5e7", color: "#255c3c", border: "1px solid #c8dfbf" }}
                    title="Cập nhật hồ sơ & đổi mật khẩu"
                  >
                    👤 Hồ sơ
                  </button>
                </>
              )}
              <span style={{ fontSize: 12, color: "#37453b" }}>
                Chào, <strong>{currentUser.full_name || currentUser.username}</strong>
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="btn-sm btn-danger"
                style={{ padding: "5px 9px", fontSize: 11 }}
              >
                Đăng xuất
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setAuthMode("login");
                setAuthError("");
                setAuthSuccess("");
                setShowAuthModal(true);
              }}
              className="admin-link-pill"
              style={{ background: "#2f6848", color: "#fff", border: "1px solid #2f6848" }}
            >
              <span className="auth-button-full">🔑 Đăng nhập / Đăng ký</span>
              <span className="auth-button-compact">🔑 Đăng nhập</span>
            </button>
          )}

          {(isAdmin || isStaff) && (
            <Link href="/admin" className="admin-link-pill" title="Mở trang quản trị GreenMart">
              {isAdmin ? "⚡ Quản trị viên" : "👔 Nhân viên"}
            </Link>
          )}

          {canShop && (
            <Link className="cart-link" href="/cart">
              <span aria-hidden="true">🛒</span> Giỏ hàng
              <span className="cart-count">{itemCount}</span>
            </Link>
          )}
          <button
            type="button"
            onClick={toggleDarkMode}
            title={darkMode ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"}
            aria-label="Đổi giao diện sáng/tối"
            style={{
              border: "1px solid #d5e2d3",
              background: darkMode ? "#1b3325" : "#fff",
              color: darkMode ? "#fde68a" : "#173322",
              borderRadius: 999,
              width: 36,
              height: 36,
              cursor: "pointer",
              fontSize: 15,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {darkMode ? "☀️" : "🌙"}
          </button>
        </div>
      </header>

      <>
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">TƯƠI MỖI NGÀY · LÀNH MẠNH MỖI BỮA</span>
          {promotionInfo?.active && (
            <div className="daily-promotion-pill">
              <span aria-hidden="true">✦</span>
              <strong>Ưu đãi mỗi ngày · giảm đến {promotionInfo.max_discount_percent}%</strong>
              <small>Đến hết {formatCampaignDate(promotionInfo.last_day)}</small>
            </div>
          )}
          <h1>Thực phẩm tươi,<br /><span className="hero-highlight">cho ngày thêm xanh.</span></h1>
          <p>
            Chọn thực phẩm sạch từ những nhà vườn uy tín, giao tận tay để bữa
            cơm nhà luôn tròn vị.
          </p>
          <div className="hero-actions">
            <a className="primary-button hero-button" href="#san-pham">
              Khám phá sản phẩm <span aria-hidden="true">→</span>
            </a>
            <a className="hero-secondary-btn" href="#ai-dinh-duong">
              🥗 AI Chọn thực đơn
            </a>
          </div>
          <div className="hero-stats">
            <div><strong>{products.length || 68}+</strong><span>Nông sản sạch</span></div>
            <div><strong>100%</strong><span>VietQR tự động</span></div>
            <div><strong>AI 24/7</strong><span>Tư vấn dinh dưỡng</span></div>
          </div>
        </div>
        <div className="hero-bento" aria-hidden="true">
          <div className="hero-bento-main">
            <Image src="/products/greens.webp" alt="" fill sizes="320px" style={{ objectFit: "cover" }} />
            <div className="hero-bento-overlay">
              <span className="hero-bento-tag">🌿 Thu hoạch sáng nay</span>
              <strong>Rau củ hữu cơ Đà Lạt</strong>
              <small>Chuẩn VietGAP · Không dư lượng</small>
            </div>
          </div>
          <div className="hero-bento-side">
            <div className="hero-bento-mini">
              <Image src="/products/avocado.webp" alt="" fill sizes="180px" style={{ objectFit: "cover" }} />
              <div className="hero-bento-mini-label">🥑 Trái cây tuyển chọn</div>
            </div>
            <div className="hero-bento-mini">
              <Image src="/products/tomatoes.webp" alt="" fill sizes="180px" style={{ objectFit: "cover" }} />
              <div className="hero-bento-mini-label">🍅 Tươi ngon mỗi bữa</div>
            </div>
          </div>
          <div className="hero-trust-float">
            <span>★ 4.9/5</span>
            <small>Khách hàng hài lòng</small>
          </div>
        </div>
      </section>

      <section className="benefits" aria-label="Cam kết GreenMart">
        <div><span>🌱</span><p><strong>Chọn lọc kỹ càng</strong><small>Ưu tiên nông sản chất lượng</small></p></div>
        <div><span>📍</span><p><strong>Rõ ràng nguồn gốc</strong><small>Thông tin minh bạch từng món</small></p></div>
        <div><span>🚚</span><p><strong>Giao hàng tận nơi</strong><small>Đặt hàng nhanh, tiện lợi</small></p></div>
        <div><span>🤖</span><p><strong>Trợ lý AI thông minh</strong><small>Lọc dinh dưỡng &amp; gợi ý món</small></p></div>
      </section>

      {availableCoupons.length > 0 && (
        <section
          aria-label="Mã giảm giá đang có"
          style={{
            maxWidth: 1320,
            width: "calc(100% - 32px)",
            margin: "18px auto 0",
            padding: "16px 20px",
            borderRadius: 20,
            background: "rgba(255, 253, 247, 0.92)",
            border: "1px solid #d5e3ce",
            boxShadow: "0 10px 28px rgba(32, 63, 39, 0.06)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
            <strong style={{ fontSize: 15, color: "#173322" }}>
              🎟️ Mã ưu đãi đang áp dụng ({availableCoupons.length})
            </strong>
            <small style={{ color: "#5e6d61" }}>Bấm chọn để lưu mã hoặc dùng ngay khi thanh toán</small>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 10 }}>
            {availableCoupons.map((coupon) => {
              const targetName = coupon.product_id
                ? products.find((p) => p.id === coupon.product_id)?.name || `SP #${coupon.product_id}`
                : "Toàn đơn hàng";
              return (
                <div
                  key={coupon.id}
                  className="coupon-ticket"
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 14, color: "#187342" }}>{coupon.code}</div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: "#173322" }}>
                      Giảm {coupon.discount_type === "percent" ? `${coupon.value}%` : formatPrice(coupon.value)}
                      {coupon.max_discount ? ` (tối đa ${formatPrice(coupon.max_discount)})` : ""}
                    </div>
                    <small style={{ fontSize: 11, color: "#5e6d61", display: "block" }}>
                      {targetName}{coupon.min_order > 0 ? ` · Đơn từ ${formatPrice(coupon.min_order)}` : ""}
                    </small>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      style={{ padding: "4px 8px", fontSize: 11 }}
                      onClick={() => {
                        try {
                          localStorage.setItem("gm_selected_coupon", coupon.code);
                        } catch {
                          // ignore
                        }
                        void navigator.clipboard?.writeText(coupon.code);
                        setCopiedCouponCode(coupon.code);
                        window.setTimeout(() => setCopiedCouponCode(""), 1800);
                      }}
                    >
                      {copiedCouponCode === coupon.code ? "Đã lưu ✓" : "📋 Lưu mã"}
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-primary"
                      style={{ padding: "4px 8px", fontSize: 11 }}
                      onClick={() => {
                        try {
                          localStorage.setItem("gm_selected_coupon", coupon.code);
                        } catch {
                          // ignore
                        }
                        router.push("/cart");
                      }}
                    >
                      Dùng ngay →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {(() => {
        const activePool = products.filter((p) => p.is_active && p.stock > 0);
        const veggies = activePool.filter((p) => p.category.toLowerCase().includes("rau")).slice(0, 3);
        const fruits = activePool.filter((p) => p.category.toLowerCase().includes("trái")).slice(0, 3);
        const proteins = activePool.filter((p) => /(thịt|hải|trứng|sữa|hạt|ngũ)/i.test(p.category)).slice(0, 3);
        const combos = [
          { title: "🥬 Combo Rau Sạch 3 Ngày", subtitle: "Rau lá & củ quả tươi mỗi sáng", items: veggies },
          { title: "🍎 Combo Trái Cây Tươi Mát", subtitle: "Giàu vitamin cho cả gia đình", items: fruits },
          { title: "🥗 Combo Bữa Cơm Đủ Đạm", subtitle: "Cân bằng đạm & năng lượng lành mạnh", items: proteins },
        ].filter((c) => c.items.length >= 2);
        if (!canShop || combos.length === 0) return null;
        return (
          <section
            aria-label="Combo đi chợ nhanh"
            style={{
              maxWidth: 1320,
              width: "calc(100% - 32px)",
              margin: "18px auto 0",
              padding: "16px 20px",
              borderRadius: 20,
              background: "rgba(255, 255, 255, 0.92)",
              border: "1px solid #d5e3ce",
              boxShadow: "0 10px 28px rgba(32, 63, 39, 0.05)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
              <strong style={{ fontSize: 15, color: "#133120" }}>🎁 Combo đi chợ nhanh (1 chạm thêm cả gói)</strong>
              <small style={{ color: "#5e6d61", fontSize: 12 }}>Tiết kiệm thời gian chọn món cho gia đình</small>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
              {combos.map((combo) => {
                const comboTotal = combo.items.reduce((sum, item) => sum + getProductPrice(item), 0);
                return (
                  <article key={combo.title} style={{ background: "#f7fbf5", border: "1px solid #dce8d9", borderRadius: 14, padding: 14, display: "grid", gap: 8 }}>
                    <div>
                      <strong style={{ fontSize: 14, color: "#136137" }}>{combo.title}</strong>
                      <small style={{ display: "block", fontSize: 11.5, color: "#5e6d61" }}>{combo.subtitle}</small>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {combo.items.map((it) => (
                        <span key={it.id} style={{ fontSize: 11.5, background: "#fff", border: "1px solid #e1e8dd", padding: "3px 8px", borderRadius: 999 }}>
                          {it.emoji} {it.name}
                        </span>
                      ))}
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                      <strong style={{ color: "#187342", fontSize: 14 }}>{formatPrice(comboTotal)}</strong>
                      <button
                        type="button"
                        className="btn-sm btn-primary"
                        onClick={() => {
                          const next = { ...cart };
                          for (const it of combo.items) {
                            next[it.id] = Math.min(it.stock, (next[it.id] ?? 0) + 1);
                          }
                          setCart(next);
                          showStoreToast(`✓ Đã thêm ${combo.items.length} món từ ${combo.title}`);
                        }}
                      >
                        🛒 Thêm cả Combo
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })()}

      <section className="shop-section" id="san-pham">
        <div className="shop-heading">
          <div>
            <span className="eyebrow">GIAN HÀNG HÔM NAY</span>
            <h2>{isAdmin || isStaff ? "Danh sách mặt hàng" : "Chọn món tươi ngon"}</h2>
            <p>{isAdmin || isStaff ? "Thông tin mặt hàng đang kinh doanh." : "Thực phẩm được tuyển chọn cho căn bếp của bạn."}</p>
          </div>
          {currentUser?.role === "customer" && (
            <button type="button" className="btn-sm btn-secondary" onClick={() => { setProductPage(1); setFavoritesOnly((value) => !value); }}>
              {favoritesOnly ? "Xem tất cả sản phẩm" : `♡ Yêu thích (${favoriteIds.length})`}
            </button>
          )}
          {canShop && weeklyBox && (
            <button
              type="button"
              className="btn-sm btn-secondary"
              title={`Nạp nhanh giỏ định kỳ (${weeklyBox.dayLabel})`}
              onClick={() => {
                const next = { ...cart };
                let count = 0;
                for (const [pidStr, qty] of Object.entries(weeklyBox.items)) {
                  const prod = products.find((p) => p.id === Number(pidStr) && p.is_active && p.stock > 0);
                  if (prod) {
                    next[prod.id] = Math.min(prod.stock, (next[prod.id] ?? 0) + qty);
                    count += 1;
                  }
                }
                setCart(next);
                showStoreToast(`🔄 Đã nạp ${count} món từ Giỏ định kỳ (${weeklyBox.dayLabel})`);
              }}
            >
              🔄 Giỏ định kỳ ({weeklyBox.dayLabel})
            </button>
          )}
          <div className="product-search">
            <label className="search-box">
              <span aria-hidden="true">⌕</span>
              <input
                ref={searchInputRef}
                aria-label="Tìm sản phẩm"
                autoComplete="off"
                onChange={(event) => { setProductPage(1); setSearch(event.target.value); }}
                onFocus={() => setShowProductSuggestions(true)}
                onBlur={() => setShowProductSuggestions(false)}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showProductSuggestions && productSuggestions.length > 0}
                aria-haspopup="listbox"
                aria-controls="product-search-suggestions"
                placeholder="Tìm rau củ, trái cây... (phím /)"
                value={search}
              />
              {search && (
                <button
                  type="button"
                  aria-label="Xóa từ khóa tìm kiếm"
                  onClick={() => { setProductPage(1); setSearch(""); searchInputRef.current?.focus(); }}
                  style={{
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                    fontSize: 16,
                    color: "#68786b",
                    padding: "0 4px",
                  }}
                >
                  ×
                </button>
              )}
              <input
                ref={imageSearchInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(event) => handleImageSearchFile(event.target.files?.[0])}
              />
              <button
                type="button"
                title="Tìm kiếm sản phẩm bằng hình ảnh (AI Vision)"
                aria-label="Tìm kiếm bằng hình ảnh"
                disabled={imageSearchLoading}
                onClick={() => imageSearchInputRef.current?.click()}
                style={{
                  border: "none",
                  background: "#eef7ef",
                  color: "#187342",
                  borderRadius: 8,
                  padding: "4px 8px",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                {imageSearchLoading ? "⏳" : "📷"}
              </button>
              <button
                type="button"
                title="Tìm kiếm bằng giọng nói (Tiếng Việt)"
                aria-label="Tìm kiếm bằng giọng nói"
                onClick={startVoiceSearch}
                style={{
                  border: "none",
                  background: voiceListening ? "#fee2e2" : "#eef7ef",
                  color: voiceListening ? "#b91c1c" : "#187342",
                  borderRadius: 8,
                  padding: "4px 8px",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                {voiceListening ? "🔴" : "🎤"}
              </button>
            </label>
            {showProductSuggestions && search.trim() && productSuggestions.length > 0 && (
              <div
                id="product-search-suggestions"
                className="product-search-suggestions"
                role="listbox"
                aria-label="Gợi ý sản phẩm"
              >
                {productSuggestions.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setSearch(product.name);
                      setCategory("Tất cả");
                      setProductPage(1);
                      setShowProductSuggestions(false);
                    }}
                  >
                    <span aria-hidden="true">{product.emoji}</span>
                    <span>
                      <strong>{product.name}</strong>
                      <small>{product.category} · {product.origin}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="category-list" aria-label="Lọc theo danh mục">
          {categories.map((item) => {
            const catIcon =
              item === "Tất cả" ? "🌿"
                : item.includes("Rau") ? "🥬"
                  : item.includes("Trái") ? "🍎"
                    : item.includes("Thịt") || item.includes("Hải") ? "🥩"
                      : item.includes("Hạt") || item.includes("Ngũ") ? "🌾"
                        : item.includes("Gia") ? "🧂"
                          : item.includes("Sữa") || item.includes("Trứng") ? "🥛"
                            : "🛒";
            return (
              <button
                aria-pressed={category === item}
                className={category === item ? "category-chip active" : "category-chip"}
                key={item}
                onClick={() => { setProductPage(1); setCategory(item); }}
                type="button"
              >
                <span aria-hidden="true" style={{ marginRight: 6 }}>{catIcon}</span>
                {item}
              </button>
            );
          })}
        </div>
        <div className="shop-toolbar">
          <div className="price-range" aria-label="Lọc khoảng giá">
          <label className="filter-field">
            Giá từ
            <input aria-label="Giá thấp nhất" type="number" min="0" value={minPrice} onChange={(event) => { setProductPage(1); setMinPrice(event.target.value); }} placeholder="0 ₫" />
          </label>
          <label className="filter-field">
            đến
            <input aria-label="Giá cao nhất" type="number" min="0" value={maxPrice} onChange={(event) => { setProductPage(1); setMaxPrice(event.target.value); }} placeholder="Không giới hạn" />
          </label>
          </div>
          <label className="filter-field sort-field">
            Sắp xếp
            <select aria-label="Sắp xếp sản phẩm" value={sortProducts} onChange={(event) => setSortProducts(event.target.value)}>
              <option value="name">Tên sản phẩm</option>
              <option value="price_asc">Giá thấp đến cao</option>
              <option value="price_desc">Giá cao đến thấp</option>
              <option value="stock_desc">Tồn kho nhiều nhất</option>
            </select>
          </label>
          <label className="stock-filter">
            <input type="checkbox" checked={inStockOnly} onChange={(event) => { setProductPage(1); setInStockOnly(event.target.checked); }} />
            <span>Chỉ còn hàng</span>
          </label>
        </div>
        <div className="results-summary" aria-live="polite">
          <span><strong>{filteredProducts.length}</strong> sản phẩm phù hợp</span>
          {(search || category !== "Tất cả" || minPrice || maxPrice || inStockOnly || favoritesOnly) && (
            <button type="button" className="text-button" onClick={() => {
              setProductPage(1); setSearch(""); setCategory("Tất cả"); setMinPrice(""); setMaxPrice(""); setInStockOnly(false); setFavoritesOnly(false);
            }}>Xóa bộ lọc</button>
          )}
        </div>

        <section
          id="ai-dinh-duong"
          aria-label="Trợ lý AI Dinh dưỡng & Thực đơn"
          className="diet-ai-box"
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={`btn-sm ${aiBoxMode === "diet" ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setAiBoxMode("diet")}
              >
                🥗 AI Sàng lọc dinh dưỡng
              </button>
              <button
                type="button"
                className={`btn-sm ${aiBoxMode === "meal-plan" ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setAiBoxMode("meal-plan")}
              >
                📅 AI Lập thực đơn tuần
              </button>
            </div>
            {aiBoxMode === "diet" && dietResult && (
              <button
                type="button"
                className="btn-sm btn-secondary"
                onClick={() => { setDietResult(null); setDietGoal(""); setDietError(""); }}
              >
                × Đóng gợi ý AI
              </button>
            )}
            {aiBoxMode === "meal-plan" && mealPlanResult && (
              <button
                type="button"
                className="btn-sm btn-secondary"
                onClick={() => { setMealPlanResult(null); setPlanError(""); }}
              >
                × Đóng thực đơn
              </button>
            )}
          </div>

          {aiBoxMode === "diet" ? (
          <>
          <div style={{ marginBottom: 10 }}>
            <strong style={{ fontSize: 14, color: "#173322" }}>🥗 AI Sàng lọc thực phẩm theo chế độ dinh dưỡng</strong>
            <small style={{ display: "block", color: "#5e6d61", fontSize: 12 }}>
              Chọn chế độ ăn hoặc nhập mục tiêu của bạn để AI chọn sẵn thực phẩm phù hợp trong cửa hàng.
            </small>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {[
              { label: "🥗 Eat Clean / Giảm cân", goal: "Eat Clean giảm cân ít calo" },
              { label: "💪 Tăng cơ (Giàu đạm)", goal: "Tăng cơ giàu đạm protein" },
              { label: "🥬 Ăn chay", goal: "Ăn chay thuần thực vật" },
              { label: "🩺 Ít đường / Tim mạch", goal: "Ít đường tốt cho tim mạch tiểu đường" },
              { label: "👨‍👩‍👧 Gia đình & Trẻ nhỏ", goal: "Bữa cơm gia đình dinh dưỡng cân bằng" },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                className={`btn-sm ${dietGoal === item.goal ? "btn-primary" : "btn-secondary"}`}
                style={{ fontSize: 12, padding: "5px 10px" }}
                disabled={dietLoading}
                onClick={() => void runDietFilter(item.goal)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => { e.preventDefault(); void runDietFilter(); }}
            style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
          >
            <input
              value={dietGoal}
              maxLength={200}
              onChange={(e) => setDietGoal(e.target.value)}
              placeholder="Hoặc tự nhập: VD. kiêng đồ ngọt, ít tinh bột, nhiều rau xanh..."
              style={{ flex: "1 1 240px", padding: "7px 11px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff", fontSize: 13 }}
            />
            <button type="submit" className="btn-sm btn-primary" disabled={dietLoading || dietGoal.trim().length < 2}>
              {dietLoading ? "AI đang lọc..." : "✨ AI Sàng lọc"}
            </button>
          </form>
          {dietError && <p style={{ color: "#b91c1c", fontSize: 12, margin: "8px 0 0" }}>{dietError}</p>}
          {dietResult && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px dashed #cfe0cc" }}>
              {dietResult.advice && (
                <p style={{ margin: "0 0 10px", fontSize: 13, color: "#187342", fontWeight: 600 }}>
                  💡 {dietResult.advice}
                </p>
              )}
              {dietResult.items.length === 0 ? (
                <p style={{ margin: 0, fontSize: 13, color: "#68786b" }}>Chưa tìm thấy sản phẩm phù hợp với chế độ ăn này.</p>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
                  {dietResult.items.map(({ product, reason }) => (
                    <article key={product.id} style={{ background: "#fff", border: "1px solid #dfe8dc", borderRadius: 10, padding: 12, display: "grid", gap: 6 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 24 }} aria-hidden="true">{product.emoji}</span>
                        <strong style={{ fontSize: 13, color: "#187342" }}>{formatPrice(getProductPrice(product))} / {product.unit}</strong>
                      </div>
                      <Link href={`/products/${product.id}`} style={{ fontWeight: 700, fontSize: 14, color: "#173322", textDecoration: "none" }}>
                        {product.name}
                      </Link>
                      <small style={{ fontSize: 11, color: "#4b5b4e", lineHeight: 1.4 }}>✓ {reason}</small>
                      {canShop && (
                        <button
                          type="button"
                          className="btn-sm btn-primary"
                          style={{ marginTop: 4 }}
                          onClick={() => changeQuantity(product, 1)}
                        >
                          {(cart[product.id] ?? 0) > 0 ? `＋ Thêm nữa (${cart[product.id]} trong giỏ)` : "＋ Thêm vào giỏ"}
                        </button>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
          </>
          ) : (
            <div>
              <div style={{ marginBottom: 10 }}>
                <strong style={{ fontSize: 14, color: "#173322" }}>📅 AI Lập thực đơn nhiều ngày &amp; Đi chợ tự động</strong>
                <small style={{ display: "block", color: "#5e6d61", fontSize: 12 }}>
                  Chọn số ngày, số người và ngân sách — AI sẽ lên lịch bữa ăn Sáng/Trưa/Tối và gom sẵn nguyên liệu vào giỏ hàng.
                </small>
              </div>
              <form
                onSubmit={(e) => { e.preventDefault(); void runMealPlan(); }}
                style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, alignItems: "end" }}
              >
                <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
                  Số ngày
                  <select value={planDays} onChange={(e) => setPlanDays(Number(e.target.value))} style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}>
                    <option value={3}>3 ngày</option>
                    <option value={5}>5 ngày</option>
                    <option value={7}>7 ngày (cả tuần)</option>
                  </select>
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
                  Số người ăn
                  <input type="number" min={1} max={15} value={planServings} onChange={(e) => setPlanServings(Math.max(1, Number(e.target.value) || 1))} style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }} />
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
                  Ngân sách tối đa (đ)
                  <input type="number" min={50000} step={50000} placeholder="VD: 500000" value={planBudget} onChange={(e) => setPlanBudget(e.target.value)} style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }} />
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 600 }}>
                  Chế độ ăn
                  <input value={planGoal} maxLength={200} onChange={(e) => setPlanGoal(e.target.value)} placeholder="Eat Clean, Ăn chay..." style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }} />
                </label>
                <button type="submit" className="btn-sm btn-primary" style={{ height: 36 }} disabled={planLoading}>
                  {planLoading ? "Đang lập lịch..." : "✨ Lập thực đơn AI"}
                </button>
              </form>
              {planError && <p style={{ color: "#b91c1c", fontSize: 12, margin: "8px 0 0" }}>{planError}</p>}
              {mealPlanResult && (
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px dashed #cfe0cc" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
                    <div>
                      <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: "#187342" }}>💡 {mealPlanResult.summary}</p>
                      <small style={{ color: "#556458", fontSize: 12 }}>
                        Dự kiến nguyên liệu: <strong>{formatPrice(mealPlanResult.estimated_cost)}</strong> · {mealPlanResult.shopping_list.length} mặt hàng
                      </small>
                    </div>
                    {canShop && mealPlanResult.shopping_list.length > 0 && (
                      <button type="button" className="btn-sm btn-primary" onClick={addMealPlanToCart}>
                        🛒 Thêm tất cả ({mealPlanResult.shopping_list.length} món) vào giỏ
                      </button>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                    {mealPlanResult.days.map((d) => (
                      <article key={d.day} style={{ background: "#fff", border: "1px solid #dfe8dc", borderRadius: 12, padding: 12, display: "grid", gap: 5 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <strong style={{ color: "#136137", fontSize: 13 }}>Ngày {d.day}</strong>
                          {d.calories_total && <small style={{ color: "#68786b", fontSize: 11 }}>🔥 ~{d.calories_total} kcal</small>}
                        </div>
                        <div style={{ fontSize: 12, color: "#2d3d31" }}><strong>Sáng:</strong> {d.breakfast}</div>
                        <div style={{ fontSize: 12, color: "#2d3d31" }}><strong>Trưa:</strong> {d.lunch}</div>
                        <div style={{ fontSize: 12, color: "#2d3d31" }}><strong>Tối:</strong> {d.dinner}</div>
                      </article>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
        {currentUser?.role === "customer" && recommendations.length > 0 && (
          <section aria-label="Gợi ý dành riêng cho bạn" style={{ margin: "22px 0 28px" }}>
            <div style={{ marginBottom: 12 }}>
              <span className="eyebrow">DÀNH RIÊNG CHO BẠN</span>
              <h3 style={{ margin: "5px 0", fontSize: 20 }}>Có thể bạn sẽ thích</h3>
              <p style={{ margin: 0, color: "#68756c", fontSize: 12 }}>
                Gợi ý dựa trên sản phẩm bạn đã mua và yêu thích.
              </p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
              {recommendations.map((product) => (
                <article key={product.id} style={{ border: "1px solid #e1e8dd", borderRadius: 9, background: "#fff", padding: 13 }}>
                  <span style={{ fontSize: 27 }} aria-hidden="true">{product.emoji}</span>
                  <p style={{ margin: "7px 0 2px", color: "#78827a", fontSize: 10 }}>{product.category}</p>
                  <strong style={{ display: "block", fontSize: 13 }}>{product.name}</strong>
                  <small style={{ color: "#1f6b33" }}>{formatPrice(getProductPrice(product))} / {product.unit}</small>
                  {canShop && (
                    product.stock <= 0 ? (
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        style={{ display: "block", marginTop: 9 }}
                        disabled
                      >
                        Hết hàng
                      </button>
                    ) : (cart[product.id] ?? 0) > 0 ? (
                      <div className="card-qty-control" style={{ marginTop: 9 }}>
                        <button type="button" onClick={() => changeQuantity(product, -1)} aria-label="Giảm">−</button>
                        <span>{cart[product.id]}</span>
                        <button
                          type="button"
                          disabled={(cart[product.id] ?? 0) >= product.stock}
                          onClick={() => changeQuantity(product, 1)}
                          aria-label="Tăng"
                          title={(cart[product.id] ?? 0) >= product.stock ? "Đã đạt tối đa tồn kho" : "Tăng"}
                        >
                          +
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        style={{ display: "block", marginTop: 9 }}
                        onClick={() => changeQuantity(product, 1)}
                      >
                        ＋ Thêm vào giỏ
                      </button>
                    )
                  )}
                </article>
              ))}
            </div>
          </section>
        )}
        {imageSearchResult && (
          <section
            aria-label="Kết quả tìm kiếm bằng hình ảnh AI"
            style={{
              margin: "0 0 22px",
              padding: 16,
              borderRadius: 18,
              border: "1px solid #bfe0c1",
              background: "linear-gradient(135deg, #f3faf2, #ffffff)",
              boxShadow: "0 10px 24px rgba(20, 70, 38, 0.06)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageSearchResult.preview}
                  alt="Ảnh tìm kiếm"
                  style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 10, border: "1px solid #cde2cc" }}
                />
                <div>
                  <strong style={{ fontSize: 14, color: "#136137" }}>📷 AI Nhận diện: {imageSearchResult.detected_label}</strong>
                  <small style={{ display: "block", color: "#5e6d61", fontSize: 12 }}>
                    Tìm thấy {imageSearchResult.items.length} sản phẩm tương đồng trong cửa hàng
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="btn-sm btn-secondary"
                onClick={() => setImageSearchResult(null)}
              >
                × Đóng kết quả ảnh
              </button>
            </div>
            {imageSearchResult.items.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
                {imageSearchResult.items.map((item) => (
                  <article key={item.id} style={{ background: "#fff", border: "1px solid #e1e8dd", borderRadius: 12, padding: 12, display: "grid", gap: 5 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 22 }} aria-hidden="true">{item.emoji}</span>
                      <strong style={{ fontSize: 12, color: "#187342" }}>{formatPrice(getProductPrice(item))}/{item.unit}</strong>
                    </div>
                    <Link href={`/products/${item.id}`} style={{ fontWeight: 700, fontSize: 13, color: "#173322" }}>
                      {item.name}
                    </Link>
                    {canShop && (
                      <button type="button" className="btn-sm btn-primary" onClick={() => changeQuantity(item, 1)}>
                        {(cart[item.id] ?? 0) > 0 ? `＋ Thêm nữa (${cart[item.id]})` : "＋ Thêm vào giỏ"}
                      </button>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {reviewMessage && (
          <div role="status" style={{ marginBottom: 10, padding: 8, background: "#eef5e7", borderRadius: 6, fontSize: 12 }}>
            {reviewMessage}
          </div>
        )}

        {loadError && (
          <div className="message-panel error-panel" role="alert" style={{ marginBottom: 14 }}>
            <span>Chưa kết nối được với máy chủ cửa hàng (đang hiển thị danh mục mẫu)</span>
            <p>{loadError}. Hãy kiểm tra API đang chạy tại {apiUrl}.</p>
            <button
              className="text-button"
              onClick={() => {
                setLoading(true);
                setLoadError("");
                setReload((value) => value + 1);
              }}
              type="button"
            >
              Thử lại
            </button>
          </div>
        )}
        {loading ? (
          <div className="product-grid" aria-label="Đang tải sản phẩm">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="skeleton-card">
                <div className="skeleton-box" style={{ height: 150 }} />
                <div className="skeleton-box" style={{ height: 14, width: "45%" }} />
                <div className="skeleton-box" style={{ height: 18, width: "80%" }} />
                <div className="skeleton-box" style={{ height: 32, marginTop: 6 }} />
              </div>
            ))}
          </div>
        ) : filteredProducts.length ? (
          <>
          <div className="product-grid">
            {visibleProducts.map((product, index) => (
              <article className="product-card" key={product.id}>
                <div className={`product-art product-art-${index % 5}`}>
                  <ProductPhoto product={product} />
                  {(product.stock <= product.min_stock || getDiscountPercent(product) > 0) && (
                    <span className="stock-tag">
                      {getDiscountPercent(product) > 0 ? `-${getDiscountPercent(product)}%` : "Sắp hết"}
                    </span>
                  )}
                  {canShop && (
                    <button
                      type="button"
                      className={`product-fav-fab ${favoriteIds.includes(product.id) ? "active" : ""}`}
                      aria-label={favoriteIds.includes(product.id) ? "Bỏ yêu thích" : "Thêm yêu thích"}
                      title={favoriteIds.includes(product.id) ? "Đã yêu thích" : "Yêu thích"}
                      onClick={() => void toggleWishlist(product.id)}
                    >
                      {favoriteIds.includes(product.id) ? "♥" : "♡"}
                    </button>
                  )}
                </div>
                <div className="product-info">
                  <span className="product-category">{product.category}</span>
                  <h3>
                    <Link href={`/products/${product.id}`} style={{ color: "inherit", textDecoration: "none" }}>
                      {product.name}
                    </Link>
                  </h3>
                  <p className="product-origin">
                    🌿 {product.origin}
                    {product.review_count ? (
                      <span style={{ marginLeft: 8, color: "#b45309", fontWeight: 700 }}>
                        ★ {product.avg_rating?.toFixed(1)} ({product.review_count})
                      </span>
                    ) : null}
                  </p>
                  <p className="product-description">{product.description}</p>
                  {(() => {
                    const allergyHit = hasAllergyWarning(product);
                    return allergyHit ? (
                      <div style={{ fontSize: 11, fontWeight: 700, color: "#b45309", background: "#fef3c7", border: "1px solid #fde68a", borderRadius: 8, padding: "4px 8px", marginBottom: 8 }}>
                        ⚠️ Lưu ý kiêng/dị ứng: {allergyHit}
                      </div>
                    ) : null;
                  })()}
                  <div className="product-buy-row">
                    <p className="product-price">
                      {getProductPrice(product) < product.price && (
                        <span style={{ display: "block", color: "#8c9a8e", fontSize: 12, fontWeight: 500, textDecoration: "line-through" }}>
                          {formatPrice(product.price)}
                        </span>
                      )}
                      {formatPrice(getProductPrice(product))} <span>/ {product.unit}</span>
                    </p>
                    {canShop && (
                      product.stock <= 0 ? (
                        <button className="add-pill-button" disabled type="button">Hết hàng</button>
                      ) : (cart[product.id] ?? 0) > 0 ? (
                        <div className="card-qty-control">
                          <button type="button" onClick={() => changeQuantity(product, -1)} aria-label="Giảm">−</button>
                          <span>{cart[product.id]}</span>
                          <button
                            type="button"
                            disabled={(cart[product.id] ?? 0) >= product.stock}
                            onClick={() => changeQuantity(product, 1)}
                            aria-label="Tăng"
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <button
                          aria-label={`Thêm ${product.name} vào giỏ`}
                          className="add-pill-button"
                          onClick={() => changeQuantity(product, 1)}
                          type="button"
                        >
                          ＋ Thêm
                        </button>
                      )
                    )}
                  </div>
                  {canShop && (
                    <div className="product-card-meta-actions">
                      <button type="button" className="text-button" style={{ fontSize: 12 }} onClick={() => void openProductReviews(product.id)}>
                        ★ Đánh giá
                      </button>
                      <Link href={`/products/${product.id}`} className="text-button" style={{ fontSize: 12 }}>
                        Chi tiết →
                      </Link>
                    </div>
                  )}
                  {reviewProductId === product.id && (
                    <div style={{ marginTop: 12, borderTop: "1px solid #e1e8dd", paddingTop: 10 }}>
                      <strong style={{ fontSize: 12 }}>Đánh giá sản phẩm</strong>
                      {loadingReviews ? (
                        <p style={{ fontSize: 11, margin: "5px 0", color: "#667268" }}>Đang tải đánh giá...</p>
                      ) : productReviews.length ? productReviews.map((review) => (
                        <div key={review.id} style={{ marginTop: 7, fontSize: 11, borderBottom: "1px dashed #eef2eb", paddingBottom: 6 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                            <span>
                              <strong>{review.user_name}</strong> · {"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}
                            </span>
                            {(review.is_owner || isAdmin || isStaff) && (
                              <span style={{ display: "inline-flex", gap: 4 }}>
                                {review.is_owner && (
                                  <button
                                    type="button"
                                    className="text-button"
                                    style={{ fontSize: 10 }}
                                    onClick={() => {
                                      setEditingReviewId(review.id);
                                      setReviewRating(review.rating);
                                      setReviewComment(review.comment);
                                    }}
                                  >
                                    Sửa
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="text-button"
                                  style={{ fontSize: 10, color: "#b72b1a" }}
                                  onClick={() => void deleteProductReview(product.id, review.id, !review.is_owner && (isAdmin || isStaff))}
                                >
                                  Xóa
                                </button>
                              </span>
                            )}
                          </div>
                          {review.comment && <p style={{ margin: "2px 0" }}>{review.comment}</p>}
                        </div>
                      )) : <p style={{ fontSize: 11, margin: "5px 0" }}>Chưa có đánh giá.</p>}
                      {currentUser?.role === "customer" && (
                        <form onSubmit={submitProductReview} style={{ display: "grid", gap: 6, marginTop: 8 }}>
                          <select aria-label="Số sao đánh giá" value={reviewRating} onChange={(event) => setReviewRating(Number(event.target.value))}>
                            {[5, 4, 3, 2, 1].map((rating) => <option key={rating} value={rating}>{rating} sao</option>)}
                          </select>
                          <textarea
                            ref={reviewCommentRef}
                            aria-label="Nội dung đánh giá"
                            rows={2}
                            maxLength={2000}
                            value={reviewComment}
                            onChange={(event) => setReviewComment(event.target.value)}
                            placeholder="Chia sẻ trải nghiệm (cần mua sản phẩm trước)"
                            style={{ minHeight: 56, maxHeight: 240, resize: "none", overflowY: "hidden" }}
                          />
                          <div style={{ display: "flex", gap: 6 }}>
                            <button className="btn-sm btn-primary" type="submit">
                              {editingReviewId !== null ? "Cập nhật đánh giá" : "Gửi đánh giá"}
                            </button>
                            {editingReviewId !== null && (
                              <button
                                className="btn-sm btn-secondary"
                                type="button"
                                onClick={() => {
                                  setEditingReviewId(null);
                                  setReviewComment("");
                                  setReviewRating(5);
                                }}
                              >
                                Hủy sửa
                              </button>
                            )}
                          </div>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
          {sortedProducts.length > productsPerPage && (
            <nav className="product-pagination" aria-label="Trang sản phẩm">
              <button type="button" disabled={activeProductPage === 1} onClick={() => setProductPage(activeProductPage - 1)}>
                Trước
              </button>
              <span aria-live="polite">Trang {activeProductPage} / {pageCount}</span>
              <button type="button" disabled={activeProductPage === pageCount} onClick={() => setProductPage(activeProductPage + 1)}>
                Tiếp
              </button>
            </nav>
          )}
          </>
        ) : (
          <div className="message-panel">Không tìm thấy sản phẩm phù hợp.</div>
        )}
      </section>

      </>

      {canShop && itemCount > 0 && (
        <Link className="mobile-cart-shortcut" href="/cart">
          <span className="mobile-cart-icon" aria-hidden="true">🛒</span>
          <span>Giỏ hàng <small>{itemCount} sản phẩm</small></span>
          <strong>{formatPrice(cartItems.reduce((sum, product) => sum + getProductPrice(product) * (cart[product.id] ?? 0), 0))}</strong>
        </Link>
      )}
      <footer className="site-footer-rich">
        <div className="site-footer-inner">
          <div>
            <a className="brand footer-brand" href="#">
              <span className="brand-mark">G</span>
              <span><strong style={{ color: "#fff" }}>greenmart</strong><small style={{ color: "#a7f3d0" }}>Ăn xanh, sống lành</small></span>
            </a>
            <p style={{ marginTop: 12, fontSize: 13, color: "rgba(236, 253, 245, 0.78)", maxWidth: 320, lineHeight: 1.6 }}>
              Nông sản sạch tuyển chọn mỗi sáng từ các nhà vườn uy tín, tích hợp AI gợi ý thực đơn và thanh toán VietQR tự động.
            </p>
          </div>
          <div className="footer-col">
            <strong>Khám phá</strong>
            <a href="#san-pham">Gian hàng hôm nay</a>
            <a href="#ai-dinh-duong">AI Chọn thực đơn</a>
            {canShop && <Link href="/cart">Giỏ hàng &amp; Thanh toán</Link>}
          </div>
          <div className="footer-col">
            <strong>Hỗ trợ &amp; Quản trị</strong>
            <span>Thanh toán VietQR SePay 24/7</span>
            <span>Trợ lý AI chăm sóc khách hàng</span>
            {(isAdmin || isStaff) && (
              <Link href="/admin" style={{ color: "#fde047", fontWeight: 700 }}>
                {isAdmin ? "⚙️ Cổng Quản trị viên" : "👔 Cổng nhân viên"}
              </Link>
            )}
          </div>
        </div>
        <div className="site-footer-bottom">
          <span>© 2026 GreenMart Smart Food Store</span>
          <span>Tươi sạch mỗi ngày · Minh bạch nguồn gốc</span>
        </div>
      </footer>

      {/* =======================================================================
          MODAL: AUTHENTICATION (LOGIN / REGISTER / FORGOT PASSWORD GMAIL)
         ======================================================================= */}
      {showAuthModal && (
        <div className="admin-modal-backdrop" onClick={() => setShowAuthModal(false)}>
          <div className="admin-modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                {authMode === "login" && "🔑 Đăng nhập tài khoản"}
                {authMode === "register" && "✨ Đăng ký thành viên"}
                {authMode === "forgot" && "📧 Quên mật khẩu qua Gmail"}
                {authMode === "reset" && "🔒 Đặt lại mật khẩu mới"}
              </h3>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                style={{ background: "transparent", border: 0, fontSize: 18, cursor: "pointer", color: "#667268" }}
              >
                ✕
              </button>
            </div>

            {/* Tabs for Login / Register */}
            {(authMode === "login" || authMode === "register") && (
              <div style={{ display: "flex", gap: 8, marginBottom: 20, borderBottom: "1px solid #edf0e8", paddingBottom: 10 }}>
                <button
                  type="button"
                  onClick={() => { setAuthMode("login"); setAuthError(""); setAuthSuccess(""); }}
                  style={{
                    background: authMode === "login" ? "#2f6848" : "transparent",
                    color: authMode === "login" ? "#fff" : "#4c594f",
                    border: 0,
                    borderRadius: 6,
                    padding: "7px 14px",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Đăng nhập
                </button>
                <button
                  type="button"
                  onClick={() => { setAuthMode("register"); setAuthError(""); setAuthSuccess(""); }}
                  style={{
                    background: authMode === "register" ? "#2f6848" : "transparent",
                    color: authMode === "register" ? "#fff" : "#4c594f",
                    border: 0,
                    borderRadius: 6,
                    padding: "7px 14px",
                    fontWeight: 700,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  Đăng ký tài khoản
                </button>
              </div>
            )}

            {/* Backend offline warning */}
            {!apiConnected && (
              <div
                style={{
                  background: "#fffbeb",
                  border: "1px solid #fde68a",
                  borderRadius: 6,
                  padding: "9px 12px",
                  fontSize: 11,
                  color: "#92400e",
                  marginBottom: 14,
                  lineHeight: 1.4,
                }}
              >
                ⚠️ <strong>Chưa kết nối Backend API (Port 8000)</strong>
                <div style={{ marginTop: 2, color: "#78350f" }}>
                  Vui lòng bật backend bằng cách chạy file <code>start-api.bat</code> (hoặc bấm F5 chọn <em>Run Fullstack</em> trong VS Code).
                </div>
              </div>
            )}

            {/* Error & Success Messages */}
            {authError && (
              <div style={{ background: "#fde8e4", color: "#b72b1a", padding: "10px 14px", borderRadius: 6, fontSize: 12, marginBottom: 16 }}>
                ⚠️ {authError}
              </div>
            )}
            {authSuccess && (
              <div style={{ background: "#eaf5e7", color: "#1f6b33", padding: "10px 14px", borderRadius: 6, fontSize: 12, marginBottom: 16, border: "1px solid #c0e0bc" }}>
                ✓ {authSuccess}
              </div>
            )}
            {/* 1. LOGIN FORM */}
            {authMode === "login" && (
              <form onSubmit={handleCustomerLogin} autoComplete="off">
                <div className="admin-form-group">
                  <label>Tài khoản / Gmail *</label>
                  <RecentAccountInput
                    value={authIdentity}
                    recentAccounts={recentAccounts}
                    onChange={setAuthIdentity}
                  />
                </div>

                <div className="admin-form-group">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <label style={{ margin: 0 }}>Mật khẩu *</label>
                    <button
                      type="button"
                      onClick={() => {
                        setForgotEmail(authIdentity.includes("@") ? authIdentity : "");
                        setAuthMode("forgot");
                        setAuthError("");
                        setAuthSuccess("");
                      }}
                      style={{ background: "transparent", border: 0, color: "#2f6848", fontSize: 11, cursor: "pointer", fontWeight: 700, padding: 0 }}
                    >
                      Quên mật khẩu?
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      type={showAuthPassword ? "text" : "password"}
                      required
                      autoComplete="off"
                      value={authPassword}
                      onChange={(e) => setAuthPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowAuthPassword((visible) => !visible)}
                      aria-label={showAuthPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                      style={{ background: "#eef5e7", border: "1px solid #c8dfbf", borderRadius: 6, padding: "0 10px", cursor: "pointer", whiteSpace: "nowrap" }}
                    >
                      {showAuthPassword ? "🙈 Ẩn" : "👁 Hiện"}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={authLoading}
                  className="primary-button"
                  style={{ width: "100%", padding: "11px", fontSize: 13, marginTop: 8 }}
                >
                  {authLoading ? "Đang xác thực..." : "Đăng nhập ngay"}
                </button>
              </form>
            )}

            {/* 2. REGISTER FORM */}
            {authMode === "register" && (
              <form onSubmit={handleCustomerRegister}>
                <div className="admin-form-group">
                  <label>Họ và tên *</label>
                  <input
                    type="text"
                    required
                    placeholder="Ví dụ: Nguyễn Văn An"
                    value={regFullName}
                    onChange={(e) => setRegFullName(e.target.value)}
                  />
                </div>

                <div className="admin-form-group">
                  <label>Địa chỉ Gmail * (Dùng đăng nhập & nhận mã khôi phục)</label>
                  <input
                    type="email"
                    required
                    placeholder="nguyenvanan@gmail.com"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                  />
                </div>

                <div className="admin-form-group">
                  <label>Số điện thoại</label>
                  <input
                    type="tel"
                    placeholder="0912345678"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                  />
                </div>

                <div className="admin-form-group">
                  <label>Mật khẩu * (Tối thiểu 6 ký tự)</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="••••••••"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                  />
                </div>

                <button
                  type="submit"
                  disabled={authLoading}
                  className="primary-button"
                  style={{ width: "100%", padding: "11px", fontSize: 13, marginTop: 6 }}
                >
                  {authLoading ? "Đang tạo tài khoản..." : "Hoàn tất đăng ký"}
                </button>
              </form>
            )}

            {/* 3. FORGOT PASSWORD FORM (GMAIL) */}
            {authMode === "forgot" && (
              <form onSubmit={handleForgotPassword}>
                <p style={{ fontSize: 12, color: "#505f53", margin: "0 0 16px" }}>
                  Nhập địa chỉ Gmail của tài khoản. Hệ thống GreenMart sẽ gửi mã xác thực (OTP) 6 chữ số đến hộp thư Gmail của bạn để đặt lại mật khẩu.
                </p>

                <div className="admin-form-group">
                  <label>Địa chỉ Gmail nhận mã *</label>
                  <input
                    type="email"
                    required
                    placeholder="your_email@gmail.com"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    autoFocus
                  />
                </div>

                <button
                  type="submit"
                  disabled={authLoading}
                  className="primary-button"
                  style={{ width: "100%", padding: "11px", fontSize: 13, marginTop: 4 }}
                >
                  {authLoading ? "Đang gửi qua Gmail..." : "📩 Gửi mã xác thực về Gmail"}
                </button>

                <div style={{ textAlign: "center", marginTop: 16 }}>
                  <button
                    type="button"
                    onClick={() => { setAuthMode("login"); setAuthError(""); setAuthSuccess(""); }}
                    style={{ background: "transparent", border: 0, color: "#667268", fontSize: 11, cursor: "pointer", textDecoration: "underline" }}
                  >
                    ← Quay lại đăng nhập
                  </button>
                </div>
              </form>
            )}

            {/* 4. RESET PASSWORD FORM (VERIFY CODE & SET NEW PASSWORD) */}
            {authMode === "reset" && (
              <form onSubmit={handleResetPassword}>
                <p style={{ fontSize: 12, color: "#505f53", margin: "0 0 16px" }}>
                  Mã xác thực đã được gửi về Gmail <strong>{forgotEmail}</strong>. Nhập mã 6 chữ số và mật khẩu mới của bạn:
                </p>

                <div className="admin-form-group">
                  <label>Mã xác thực 6 số (OTP từ Gmail) *</label>
                  <input
                    type="text"
                    required
                    maxLength={10}
                    placeholder="Ví dụ: 123456"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    style={{ letterSpacing: 4, fontWeight: 800, fontSize: 15 }}
                    autoFocus
                  />
                </div>

                <div className="admin-form-group">
                  <label>Mật khẩu mới * (Tối thiểu 6 ký tự)</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="••••••••"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>

                <button
                  type="submit"
                  disabled={authLoading}
                  className="primary-button"
                  style={{ width: "100%", padding: "11px", fontSize: 13, marginTop: 4 }}
                >
                  {authLoading ? "Đang cập nhật..." : "Xác nhận & Cập nhật mật khẩu mới"}
                </button>

                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16, fontSize: 11 }}>
                  <button
                    type="button"
                    onClick={() => { setAuthMode("forgot"); setAuthError(""); }}
                    style={{ background: "transparent", border: 0, color: "#2f6848", cursor: "pointer" }}
                  >
                    Gửi lại mã OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => { setAuthMode("login"); setAuthError(""); setAuthSuccess(""); }}
                    style={{ background: "transparent", border: 0, color: "#667268", cursor: "pointer" }}
                  >
                    ← Về đăng nhập
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {showAddressModal && (
        <div className="admin-modal-backdrop" onClick={() => setShowAddressModal(false)}>
          <div className="admin-modal-box" style={{ maxWidth: 560 }} onClick={(event) => event.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 18 }}>📍 Địa chỉ giao hàng</h3>
              <button type="button" className="btn-sm btn-secondary" onClick={() => setShowAddressModal(false)}>Đóng</button>
            </div>
            {addressMessage && <div role="alert" className="message-panel error-panel" style={{ marginBottom: 10 }}>{addressMessage}</div>}
            <div style={{ display: "grid", gap: 8, maxHeight: 220, overflowY: "auto", marginBottom: 16 }}>
              {addresses.map((address) => (
                <article key={address.id} style={{ border: "1px solid #e1e8dd", borderRadius: 7, padding: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: 12 }}>
                      {address.label} {address.is_default ? "· Mặc định" : ""}
                    </strong>
                    <span style={{ fontSize: 11 }}>{address.recipient_name} · {address.phone}</span>
                  </div>
                  <p style={{ margin: "5px 0", fontSize: 12, color: "#667268" }}>{address.address}</p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                    {!address.is_default && (
                      <button type="button" className="btn-sm btn-secondary" onClick={() => void markAddressDefault(address)}>
                        Đặt mặc định
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      onClick={() => {
                        setAddressDraft({ ...address });
                        setAddressMessage("");
                      }}
                    >
                      Sửa
                    </button>
                    <button type="button" className="btn-sm btn-danger" onClick={() => void deleteCustomerAddress(address.id)}>
                      Xóa
                    </button>
                  </div>
                </article>
              ))}
              {addresses.length === 0 && <p style={{ color: "#667268", fontSize: 12 }}>Bạn chưa lưu địa chỉ nào.</p>}
            </div>
            <form onSubmit={(event) => void saveCustomerAddress(event)} style={{ display: "grid", gap: 9, borderTop: "1px solid #edf0e8", paddingTop: 13 }}>
              <strong style={{ fontSize: 13 }}>{addressDraft.id ? "Cập nhật địa chỉ" : "Thêm địa chỉ mới"}</strong>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Tên gợi nhớ
                <input required maxLength={40} value={addressDraft.label} onChange={(event) => setAddressDraft((draft) => ({ ...draft, label: event.target.value }))} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Người nhận
                <input required maxLength={120} value={addressDraft.recipient_name} onChange={(event) => setAddressDraft((draft) => ({ ...draft, recipient_name: event.target.value }))} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Số điện thoại
                <input required maxLength={32} value={addressDraft.phone} onChange={(event) => setAddressDraft((draft) => ({ ...draft, phone: event.target.value }))} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Địa chỉ đầy đủ
                <input required minLength={5} maxLength={500} value={addressDraft.address} onChange={(event) => setAddressDraft((draft) => ({ ...draft, address: event.target.value }))} />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12 }}>
                <input type="checkbox" checked={addressDraft.is_default} onChange={(event) => setAddressDraft((draft) => ({ ...draft, is_default: event.target.checked }))} />
                Đặt làm địa chỉ mặc định
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="primary-button" type="submit">Lưu địa chỉ</button>
                {addressDraft.id && (
                  <button
                    className="btn-sm btn-secondary"
                    type="button"
                    onClick={() => setAddressDraft({
                      label: "Nhà riêng",
                      recipient_name: customerName,
                      phone: customerPhone,
                      address: "",
                      is_default: addresses.length === 0,
                    })}
                  >
                    Thêm mới
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =======================================================================
          MODAL: MY ORDERS (LỊCH SỬ ĐƠN HÀNG CỦA KHÁCH HÀNG)
         ======================================================================= */}
      {showMyOrdersModal && (
        <div className="admin-modal-backdrop" onClick={() => setShowMyOrdersModal(false)}>
          <div className="admin-modal-box" style={{ maxWidth: 580 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, borderBottom: "1px solid #edf0e8", paddingBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>📦 Đơn hàng của tôi</h3>
                <p style={{ margin: "3px 0 0", fontSize: 12, color: "#667268" }}>
                  Khách hàng: <strong>{currentUser?.full_name}</strong> ({currentUser?.email || currentUser?.username})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMyOrdersModal(false)}
                style={{ background: "transparent", border: 0, fontSize: 18, cursor: "pointer", color: "#667268" }}
              >
                ✕
              </button>
            </div>

            {orderReviewMessage && (
              <div role="status" style={{ marginBottom: 12, padding: 9, background: "#eef5e7", borderRadius: 6, fontSize: 12 }}>
                {orderReviewMessage}
              </div>
            )}

            {myNotifications.length > 0 && (
              <section
                aria-label="Thông báo trạng thái đơn hàng"
                style={{ marginBottom: 14, display: "grid", gap: 7 }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 13, color: "#255c3c" }}>
                    🔔 Thông báo đơn hàng ({myNotifications.filter((n) => !n.read_at).length} chưa đọc)
                  </strong>
                  <div style={{ display: "flex", gap: 6 }}>
                    {myNotifications.some((n) => !n.read_at) && (
                      <button
                        type="button"
                        className="btn-sm"
                        style={{ fontSize: 11, padding: "2px 8px" }}
                        onClick={() => void markAllNotificationsRead()}
                      >
                        ✓ Đọc tất cả
                      </button>
                    )}
                    {myNotifications.some((n) => n.read_at) && (
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        style={{ fontSize: 11, padding: "2px 8px" }}
                        onClick={() => void clearReadNotifications()}
                      >
                        Dọn đã đọc
                      </button>
                    )}
                  </div>
                </div>
                {myNotifications.map((notification) => (
                  <div
                    key={notification.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      padding: 9,
                      borderRadius: 6,
                      background: notification.read_at ? "#f5f7f3" : "#eef5e7",
                      fontSize: 12,
                    }}
                  >
                    <span>
                      {notification.message}
                      <span style={{ display: "block", color: "#667268", marginTop: 3 }}>
                        {formatDate(notification.created_at)}
                      </span>
                    </span>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      {!notification.read_at && (
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => void markNotificationRead(notification.id)}
                        >
                          Đã đọc
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        aria-label="Xóa thông báo"
                        onClick={() => void deleteNotification(notification.id)}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            )}
            <section aria-label="Điểm thành viên" style={{ marginBottom: 14, padding: 11, background: "#f7f7ec", borderRadius: 7 }}>
              <strong style={{ fontSize: 13, color: "#7a5a00" }}>⭐ Điểm thành viên: {loyaltyPoints}</strong>
              <small style={{ display: "block", marginTop: 3, color: "#667268" }}>
                Tích 1 điểm mỗi 10.000đ sau khi đơn hoàn thành; 1 điểm đổi 100đ.
              </small>
              {loyaltyTransactions.length > 0 && (
                <details style={{ marginTop: 8, fontSize: 11 }}>
                  <summary style={{ cursor: "pointer", fontWeight: 700 }}>Lịch sử điểm gần đây</summary>
                  <div style={{ display: "grid", gap: 5, marginTop: 7 }}>
                    {loyaltyTransactions.slice(0, 5).map((transaction) => (
                      <div key={transaction.id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <span>{transaction.description}</span>
                        <strong style={{ color: transaction.points_delta > 0 ? "#1f6b33" : "#b72b1a" }}>
                          {transaction.points_delta > 0 ? "+" : ""}{transaction.points_delta}
                        </strong>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>

            {loadingMyOrders ? (
              <div style={{ textAlign: "center", padding: "30px 0", color: "#667268" }}>
                ⏳ Đang tải lịch sử đơn hàng...
              </div>
            ) : myOrders.length > 0 ? (
              <div style={{ display: "grid", gap: 14, maxHeight: "65vh", overflowY: "auto", paddingRight: 4 }}>
                {myOrders.map((ord) => (
                  <div
                    key={ord.id}
                    style={{
                      background: "#f9fbf8",
                      border: "1px solid #e1e8dd",
                      borderRadius: 8,
                      padding: 16,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid #eef2eb", paddingBottom: 8, marginBottom: 10 }}>
                      <span style={{ fontWeight: 800, fontSize: 13, color: "#255c3c" }}>
                        Mã đơn #{ord.id}
                      </span>
                      <span style={{ fontSize: 11, color: "#6d786f" }}>
                        {formatDate(ord.created_at)}
                      </span>
                    </div>

                    <div style={{ display: "grid", gap: 6, marginBottom: 10 }}>
                      {ord.items?.map((it, idx) => (
                        <div key={idx} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#3d4b40" }}>
                          <span>{it.emoji} {it.product_name} x<strong>{it.quantity}</strong></span>
                          <span>{formatPrice(it.unit_price * it.quantity)}</span>
                        </div>
                      ))}
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: "1px dashed #d5ded1", paddingTop: 8 }}>
                      <span style={{ fontSize: 11, color: "#667268", flex: 1 }}>
                        Trạng thái: <strong>{ORDER_STATUS_LABELS[ord.status || "pending"] || ord.status}</strong>
                        <span style={{ display: "block", marginTop: 4 }}>
                          Thanh toán: {ord.payment_method === "sepay" ? "QR SePay" : "Phương thức cũ (ngừng hỗ trợ)"} · {
                            ord.status === "cancelled" && ord.payment_status === "paid"
                              ? "Đã thanh toán, đơn đã hủy — cần liên hệ cửa hàng"
                              : ord.payment_status === "paid"
                              ? "Đã thanh toán"
                              : ord.payment_status === "failed"
                                ? "Thất bại"
                                : "Chờ thanh toán"
                          }
                        </span>
                        {(() => {
                          const steps = [
                            { key: "pending", label: "Đặt hàng" },
                            { key: "confirmed", label: "Xác nhận" },
                            { key: "shipping", label: "Đang giao" },
                            { key: "completed", label: "Hoàn thành" },
                          ];
                          const currentSt = ord.status || "pending";
                          const isCancelled = currentSt === "cancelled";
                          const stepIdx = currentSt === "completed" ? 3
                            : (currentSt === "shipping" || currentSt === "delivering") ? 2
                              : (currentSt === "confirmed" || currentSt === "preparing") ? 1
                                : 0;
                          return (
                            <div style={{ marginTop: 10, padding: "10px 12px", background: "#fff", borderRadius: 10, border: "1px solid #e1e8dd" }}>
                              {isCancelled ? (
                                <div style={{ color: "#b91c1c", fontWeight: 700, fontSize: 12 }}>
                                  ❌ Đơn hàng đã hủy
                                </div>
                              ) : (
                                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, textAlign: "center" }}>
                                  {steps.map((s, idx) => {
                                    const done = idx <= stepIdx;
                                    return (
                                      <div key={s.key} style={{ display: "grid", justifyItems: "center", gap: 4 }}>
                                        <span
                                          style={{
                                            width: 22,
                                            height: 22,
                                            borderRadius: 999,
                                            display: "inline-flex",
                                            alignItems: "center",
                                            justifyContent: "center",
                                            fontSize: 11,
                                            fontWeight: 800,
                                            background: done ? "#187342" : "#e5ece3",
                                            color: done ? "#fff" : "#6c7a6f",
                                          }}
                                        >
                                          {done ? "✓" : idx + 1}
                                        </span>
                                        <span style={{ fontSize: 10.5, fontWeight: done ? 700 : 500, color: done ? "#136137" : "#7c8b80" }}>
                                          {s.label}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                              {ord.status_history?.length ? (
                                <div style={{ display: "grid", gap: 2, marginTop: 8, paddingTop: 6, borderTop: "1px dashed #e5ece3", fontSize: 10.5, color: "#68786b" }}>
                                  {ord.status_history.map((entry, index) => (
                                    <span key={`${ord.id}-${index}`}>
                                      • {ORDER_STATUS_LABELS[entry.status] || entry.status} ({formatDate(entry.created_at)})
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          );
                        })()}
                        {ord.delivery_address && (
                          <span style={{ display: "block", marginTop: 5 }}>
                            📍 Giao đến: {ord.delivery_address}
                          </span>
                        )}
                        {!!ord.loyalty_points_redeemed && (
                          <span style={{ display: "block", marginTop: 4 }}>
                            Đã đổi {ord.loyalty_points_redeemed} điểm
                          </span>
                        )}
                        {!!ord.loyalty_points_earned && (
                          <span style={{ display: "block", marginTop: 4, color: "#1f6b33" }}>
                            Đã tích {ord.loyalty_points_earned} điểm
                          </span>
                        )}
                      </span>
                      <strong style={{ fontSize: 14, color: "#1f6b33" }}>{formatPrice(ord.total)}</strong>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 11 }}>
                      <button type="button" className="btn-sm btn-secondary" onClick={() => repeatOrder(ord)}>
                        🛒 Mua lại
                      </button>
                      <button type="button" className="btn-sm btn-secondary" onClick={() => printCustomerOrderReceipt(ord)}>
                        🖨️ In hóa đơn
                      </button>
                      {ord.status === "pending" && ord.payment_method === "sepay" && ord.payment_status === "pending" && (
                        <>
                          {ord.qr_code_url && (
                            <button type="button" className="btn-sm btn-primary" onClick={() => setQrModalOrder(ord)}>
                              📱 Xem mã QR
                            </button>
                          )}
                          <button type="button" className="btn-sm btn-danger" onClick={() => void cancelPendingOnlineOrder(ord.id, ord.payment_method)}>
                            Hủy đơn chưa thanh toán
                          </button>
                        </>
                      )}
                    </div>
                    {ord.status === "completed" ? (
                      <form
                        onSubmit={(event) => void submitOrderReview(event, ord.id)}
                        style={{ display: "grid", gap: 8, marginTop: 12, paddingTop: 10, borderTop: "1px solid #eef2eb" }}
                      >
                        <label style={{ fontSize: 12, fontWeight: 700 }}>
                          {ord.order_rating ? "Đánh giá của bạn" : "Đánh giá trải nghiệm đơn hàng"}
                          <select
                            name="rating"
                            aria-label={`Số sao cho đơn hàng ${ord.id}`}
                            defaultValue={ord.order_rating || 5}
                            style={{ marginLeft: 8, padding: 5 }}
                          >
                            {[5, 4, 3, 2, 1].map((rating) => (
                              <option key={rating} value={rating}>{"★".repeat(rating)} ({rating} sao)</option>
                            ))}
                          </select>
                        </label>
                        <textarea
                          name="comment"
                          aria-label={`Nhận xét đơn hàng ${ord.id}`}
                          maxLength={2000}
                          defaultValue={ord.order_review_comment || ""}
                          placeholder="Chia sẻ nhận xét về đơn hàng (không bắt buộc)"
                          style={{ width: "100%", minHeight: 60, padding: 8, border: "1px solid #d5ded1", borderRadius: 6 }}
                        />
                        <button className="btn-sm btn-primary" type="submit" style={{ justifySelf: "start" }}>
                          {ord.order_rating ? "Cập nhật đánh giá" : "Gửi đánh giá"}
                        </button>
                      </form>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ textAlign: "center", padding: "40px 0", color: "#667268" }}>
                <span style={{ fontSize: 32, display: "block", marginBottom: 8 }}>🛍️</span>
                Bạn chưa có đơn hàng nào trong tài khoản.<br />
                Hãy chọn vài món tươi ngon và đặt hàng nhé!
              </div>
            )}

            <div style={{ marginTop: 20, display: "flex", justifyContent: "space-between", gap: 8 }}>
              <button
                type="button"
                className="btn-sm btn-secondary"
                onClick={() => {
                  setShowMyOrdersModal(false);
                  setShowAddressModal(true);
                }}
              >
                📍 Quản lý địa chỉ
              </button>
              <button
                type="button"
                onClick={() => setShowMyOrdersModal(false)}
                className="btn-sm btn-secondary"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {showProfileModal && currentUser && (
        <div className="admin-modal-backdrop" onClick={() => setShowProfileModal(false)}>
          <div className="admin-modal-box" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 18 }}>👤 Hồ sơ & Bảo mật</h3>
              <button type="button" className="btn-sm btn-secondary" onClick={() => setShowProfileModal(false)}>Đóng</button>
            </div>

            <form onSubmit={(event) => void saveProfile(event)} style={{ display: "grid", gap: 10, paddingBottom: 16, borderBottom: "1px solid #edf0e8" }}>
              <strong style={{ fontSize: 13 }}>Thông tin cá nhân</strong>
              <span style={{ fontSize: 12, color: "#667268" }}>Email: <strong>{currentUser.email}</strong> (@{currentUser.username})</span>
              {profileErr && <div className="message-panel error-panel" role="alert">{profileErr}</div>}
              {profileMsg && <div role="status" style={{ padding: 8, background: "#eef5e7", borderRadius: 6, fontSize: 12, color: "#1f6b33" }}>{profileMsg}</div>}
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Họ và tên
                <input required maxLength={120} value={profileFullName} onChange={(e) => setProfileFullName(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Số điện thoại
                <input maxLength={32} value={profilePhone} onChange={(e) => setProfilePhone(e.target.value)} />
              </label>
              <button className="primary-button" type="submit" disabled={savingProfile}>
                {savingProfile ? "Đang lưu..." : "Lưu thông tin"}
              </button>
            </form>

            <form onSubmit={(event) => void changeMyPassword(event)} style={{ display: "grid", gap: 10, paddingTop: 16 }}>
              <strong style={{ fontSize: 13 }}>Đổi mật khẩu</strong>
              {pwErr && <div className="message-panel error-panel" role="alert">{pwErr}</div>}
              {pwMsg && <div role="status" style={{ padding: 8, background: "#eef5e7", borderRadius: 6, fontSize: 12, color: "#1f6b33" }}>{pwMsg}</div>}
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Mật khẩu hiện tại
                <input type="password" required value={pwCurrent} onChange={(e) => setPwCurrent(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Mật khẩu mới (ít nhất 6 ký tự)
                <input type="password" required minLength={6} maxLength={128} value={pwNew} onChange={(e) => setPwNew(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                Xác nhận mật khẩu mới
                <input type="password" required minLength={6} maxLength={128} value={pwConfirm} onChange={(e) => setPwConfirm(e.target.value)} />
              </label>
              <button className="btn-sm btn-primary" type="submit" disabled={savingPw}>
                {savingPw ? "Đang cập nhật..." : "Đổi mật khẩu"}
              </button>
            </form>

            <div style={{ display: "grid", gap: 10, paddingTop: 16, marginTop: 16, borderTop: "1px solid #edf0e8" }}>
              <strong style={{ fontSize: 13 }}>⚠️ Thành phần kiêng kỵ / Dị ứng cá nhân</strong>
              <small style={{ fontSize: 11.5, color: "#5e6d61" }}>
                Hệ thống sẽ cảnh báo trên thẻ sản phẩm và tự động báo AI tránh các món này khi gợi ý thực đơn.
              </small>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {["Hải sản", "Đậu phộng", "Sữa bò", "Trứng", "Đường", "Thịt đỏ"].map((preset) => {
                  const active = allergies.includes(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={`btn-sm ${active ? "btn-primary" : "btn-secondary"}`}
                      style={{ fontSize: 11, padding: "4px 9px" }}
                      onClick={() => updateAllergies(active ? allergies.filter((a) => a !== preset) : [...allergies, preset])}
                    >
                      {active ? `✓ ${preset}` : `+ ${preset}`}
                    </button>
                  );
                })}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  value={allergyInput}
                  maxLength={40}
                  onChange={(e) => setAllergyInput(e.target.value)}
                  placeholder="Thêm thành phần khác (VD: mật ong, tiêu...)"
                  style={{ flex: 1, padding: "6px 10px", borderRadius: 8, border: "1px solid #cfdcd0", fontSize: 12 }}
                />
                <button
                  type="button"
                  className="btn-sm btn-secondary"
                  disabled={!allergyInput.trim()}
                  onClick={() => {
                    const val = allergyInput.trim();
                    if (val && !allergies.includes(val)) updateAllergies([...allergies, val]);
                    setAllergyInput("");
                  }}
                >
                  Thêm
                </button>
              </div>
              {allergies.length > 0 && (
                <div style={{ fontSize: 11.5, color: "#b45309" }}>
                  Đang kiêng: <strong>{allergies.join(", ")}</strong>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      <SupportChat
        token={authToken}
        role={currentUser?.role}
        onRequireLogin={() => {
          setAuthMode("login");
          setAuthError("");
          setAuthSuccess("");
          setShowAuthModal(true);
        }}
      />
      {qrModalOrder && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => setQrModalOrder(null)}
        >
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Mã QR thanh toán đơn hàng #${qrModalOrder.id}`}
            style={{ maxWidth: 380, textAlign: "center" }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <strong>Thanh toán QR SePay · Đơn #{qrModalOrder.id}</strong>
              <button type="button" onClick={() => setQrModalOrder(null)} aria-label="Đóng">×</button>
            </div>
            <div style={{ padding: 18, display: "grid", gap: 10, justifyItems: "center" }}>
              <p style={{ margin: 0, fontSize: 13 }}>
                Số tiền cần chuyển: <strong>{formatPrice(qrModalOrder.total)}</strong>
              </p>
              {qrModalOrder.qr_code_url && (
                <Image
                  src={qrModalOrder.qr_code_url}
                  alt={`Mã QR đơn hàng #${qrModalOrder.id}`}
                  width={230}
                  height={230}
                  unoptimized
                />
              )}
              {qrModalOrder.payment_reference && (
                <div style={{ display: "grid", gap: 6, justifyItems: "center" }}>
                  <p style={{ margin: 0, fontSize: 13 }}>
                    Nội dung: <strong>SEVQR {qrModalOrder.payment_reference}</strong>
                  </p>
                  <button
                    type="button"
                    className="btn-sm btn-secondary"
                    onClick={() => {
                      if (!navigator.clipboard || !qrModalOrder.payment_reference) return;
                      void navigator.clipboard.writeText(`SEVQR ${qrModalOrder.payment_reference}`).then(() => {
                        setCopiedQrRef(true);
                        window.setTimeout(() => setCopiedQrRef(false), 1800);
                      }).catch(() => undefined);
                    }}
                  >
                    {copiedQrRef ? "Đã sao chép ✓" : "📋 Sao chép nội dung CK"}
                  </button>
                </div>
              )}
              <small style={{ color: "#667268" }}>
                Đơn sẽ tự động xác nhận ngay sau khi chuyển khoản thành công.
              </small>
            </div>
          </div>
        </div>
      )}
      {showScrollTop && (
        <button
          type="button"
          aria-label="Cuộn lên đầu trang"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          style={{
            position: "fixed",
            right: 24,
            bottom: 88,
            zIndex: 55,
            width: 44,
            height: 44,
            borderRadius: "50%",
            border: "1px solid #cfe0cc",
            background: "#fff",
            color: "#187342",
            fontSize: 18,
            fontWeight: 800,
            cursor: "pointer",
            boxShadow: "0 8px 20px rgba(23, 51, 34, 0.16)",
          }}
        >
          ↑
        </button>
      )}
    </main>
  );
}
