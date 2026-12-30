"use client";

/** [Giỏ hàng & Thanh toán] Chọn voucher 1-click, đổi điểm, Đầu bếp AI Gemini & tạo QR SePay đếm ngược 15 phút. */

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { responseError, smartFetch } from "../api-client";
import { subscribeToAuthChanges } from "../auth-session";
import SupportChat from "../support-chat";

interface Product {
  id: number;
  name: string;
  category: string;
  unit: string;
  price: number;
  discount_percent?: number;
  promotion_discount_percent?: number;
  stock: number;
  origin: string;
  emoji: string;
}

interface User {
  id: number;
  username: string;
  full_name: string;
  phone: string;
  role: string;
}

interface Address {
  id: number;
  label: string;
  recipient_name: string;
  phone: string;
  address: string;
  is_default: boolean;
}

interface Order {
  id: number;
  total: number;
  status: string;
  payment_method: string;
  payment_status: string;
  payment_url?: string | null;
  payment_fields?: Record<string, string> | null;
  qr_code_url?: string | null;
  payment_reference?: string | null;
  delivery_address?: string;
  created_at?: string;
  items: { product_name: string; emoji: string; quantity: number; unit_price: number }[];
}

interface CouponPreview {
  code: string;
  discount_amount: number;
  subtotal: number;
}

interface AvailableCoupon {
  id: number;
  code: string;
  discount_type: string;
  value: number;
  min_order: number;
  max_discount?: number | null;
}

interface Recipe {
  name: string;
  time_minutes: number;
  difficulty: string;
  calories_per_serving?: number;
  macros?: string;
  used_ingredients: string[];
  extra_ingredients: string[];
  steps: string[];
  nutrition_note: string;
}

const formatPrice = (price: number) => new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
  maximumFractionDigits: 0,
}).format(price);

const unitPrice = (product: Product) => {
  const dailyDiscount = product.promotion_discount_percent ?? 0;
  const discount = dailyDiscount > 0 ? dailyDiscount : (product.discount_percent ?? 0);
  return Math.round(product.price * (100 - discount) / 100);
};

export default function CartPage() {
  const router = useRouter();
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState("");
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [points, setPoints] = useState(0);
  const [pointsToRedeem, setPointsToRedeem] = useState(0);
  const [couponCode, setCouponCode] = useState("");
  const [availableCoupons, setAvailableCoupons] = useState<AvailableCoupon[]>([]);
  const [couponPreview, setCouponPreview] = useState<CouponPreview | null>(null);
  const [couponMessage, setCouponMessage] = useState("");
  const [paymentMethods, setPaymentMethods] = useState<string[]>(["sepay"]);
  const paymentMethod = "sepay";
  const [savingAddress, setSavingAddress] = useState(false);
  const [addressMessage, setAddressMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [recipeError, setRecipeError] = useState("");
  const [order, setOrder] = useState<Order | null>(null);
  const [servings, setServings] = useState(2);
  const [preference, setPreference] = useState("");
  const [maxTimeMinutes, setMaxTimeMinutes] = useState<number | "">("");
  const [recipeVariation, setRecipeVariation] = useState(0);
  const [copiedRecipeName, setCopiedRecipeName] = useState("");
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [recipeModel, setRecipeModel] = useState("");
  const [suggestingRecipes, setSuggestingRecipes] = useState(false);
  const [paymentStatusMessage, setPaymentStatusMessage] = useState("");
  const [copiedField, setCopiedField] = useState("");
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number | null>(null);
  const [lastOrderCart, setLastOrderCart] = useState<Record<number, number>>({});
  const [deliverySlot, setDeliverySlot] = useState("Giao nhanh 2h (trong ngày)");
  const [shipperNote, setShipperNote] = useState("");
  const [saveWeeklyBox, setSaveWeeklyBox] = useState(false);
  const [weeklyDay, setWeeklyDay] = useState("Thứ 2 hàng tuần");

  function restoreLastOrderCart() {
    if (!Object.keys(lastOrderCart).length) return;
    setCart(lastOrderCart);
    setOrder(null);
    setPaymentStatusMessage("");
    setQrSecondsLeft(null);
    try {
      localStorage.setItem("gm_cart", JSON.stringify(lastOrderCart));
    } catch {
      // ignore
    }
  }

  function copyPaymentInfo(label: string, value: string) {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedField(label);
      window.setTimeout(() => setCopiedField(""), 1800);
    }).catch(() => undefined);
  }

  useEffect(() => {
    const readSavedCart = (): Record<number, number> => {
      try {
        const savedCart = JSON.parse(localStorage.getItem("gm_cart") || "{}");
        if (savedCart && typeof savedCart === "object") {
          const cleaned: Record<number, number> = {};
          for (const [id, quantity] of Object.entries(savedCart)) {
            const productId = Number(id);
            const count = Number(quantity);
            if (Number.isInteger(productId) && productId > 0 && Number.isInteger(count) && count > 0) {
              cleaned[productId] = count;
            }
          }
          return cleaned;
        }
      } catch {
        localStorage.removeItem("gm_cart");
      }
      return {};
    };

      try {
        const preselected = localStorage.getItem("gm_selected_coupon");
        if (preselected) {
          window.setTimeout(() => setCouponCode(preselected), 0);
          localStorage.removeItem("gm_selected_coupon");
        }
      } catch {
        // ignore
      }

    const savedToken = localStorage.getItem("gm_token") || "";
    window.setTimeout(() => setToken(savedToken), 0);
    if (savedToken) {
      void smartFetch("/auth/me", { headers: { Authorization: `Bearer ${savedToken}` } })
        .then(async (response) => {
          if (!response.ok) return;
          const account = await response.json() as User;
          if (account.role === "admin" || account.role === "staff") {
            router.replace("/admin");
            return;
          }
          setUser(account);
          setName(account.full_name || "");
          setPhone(account.phone || "");
        })
        .catch(() => undefined);
    }

    void smartFetch("/products")
      .then(async (response) => {
        if (!response.ok) throw new Error(await responseError(response));
        const availableProducts = await response.json() as Product[];
        setProducts(availableProducts);
        const initialCart = readSavedCart();
        const adjusted: Record<number, number> = {};
        for (const [id, quantity] of Object.entries(initialCart)) {
          const product = availableProducts.find((item) => item.id === Number(id));
          if (product && product.stock > 0) adjusted[product.id] = Math.min(quantity, product.stock);
        }
        setCart(adjusted);
        setReady(true);
      })
      .catch((reason: unknown) => {
        setCart(readSavedCart());
        setReady(true);
        setLoadError(reason instanceof Error ? reason.message : "Không tải được sản phẩm.");
      })
      .finally(() => setLoading(false));

    void smartFetch("/payments/config")
      .then(async (response) => {
        if (!response.ok) return;
        const config = await response.json() as { methods?: string[] };
        if (config.methods?.length) setPaymentMethods(config.methods);
      })
      .catch(() => undefined);

    void smartFetch("/coupons/available")
      .then(async (response) => {
        if (!response.ok) return;
        setAvailableCoupons(await response.json() as AvailableCoupon[]);
      })
      .catch(() => undefined);
  }, [router]);

  useEffect(() => subscribeToAuthChanges((session) => {
    if (!session) {
      setUser(null);
      setToken("");
      setAddresses([]);
      setPoints(0);
      setPointsToRedeem(0);
      return;
    }

    const user: User = {
      id: session.user.id,
      username: session.user.username,
      full_name: session.user.full_name ?? "",
      phone: session.user.phone ?? "",
      role: session.user.role,
    };
    if (user.role === "admin" || user.role === "staff") {
      router.replace("/admin");
      return;
    }
    setAddresses([]);
    setSelectedAddressId("");
    setAddress("");
    setPoints(0);
    setPointsToRedeem(0);
    setUser(user);
    setToken(session.token);
    setName(user.full_name);
    setPhone(user.phone);
  }), [router]);

  useEffect(() => {
    if (!ready) return;
    try {
      if (Object.keys(cart).length) localStorage.setItem("gm_cart", JSON.stringify(cart));
      else localStorage.removeItem("gm_cart");
    } catch {
      // Keep the current cart usable even when browser storage is unavailable.
    }
  }, [cart, ready]);

  useEffect(() => {
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    void smartFetch("/coupons/available", { headers })
      .then(async (response) => {
        if (!response.ok) return;
        setAvailableCoupons(await response.json() as AvailableCoupon[]);
      })
      .catch(() => undefined);
  }, [token]);

  useEffect(() => {
    if (!token || !user || user.role !== "customer") return;
    void Promise.all([
      smartFetch("/addresses", { headers: { Authorization: `Bearer ${token}` } }),
      smartFetch("/loyalty/me", { headers: { Authorization: `Bearer ${token}` } }),
    ]).then(async ([addressResponse, loyaltyResponse]) => {
      if (addressResponse.ok) {
        const savedAddresses = await addressResponse.json() as Address[];
        setAddresses(savedAddresses);
        const defaultAddress = savedAddresses.find((item) => item.is_default) ?? savedAddresses[0];
        if (defaultAddress) {
          setSelectedAddressId(String(defaultAddress.id));
          setName(defaultAddress.recipient_name);
          setPhone(defaultAddress.phone);
          setAddress(defaultAddress.address);
        }
      }
      if (loyaltyResponse.ok) {
        const loyalty = await loyaltyResponse.json() as { points_balance?: number };
        setPoints(loyalty.points_balance ?? 0);
      }
    }).catch(() => undefined);
  }, [token, user]);

  useEffect(() => {
    if (
      !order ||
      order.payment_method !== "sepay" ||
      order.payment_status !== "pending" ||
      !token
    ) return;

    let active = true;
    const checkPaymentStatus = async () => {
      try {
        const response = await smartFetch(`/payments/orders/${order.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error(await responseError(response));
        const result = await response.json() as { payment_status: string; order_status: string };
        if (!active) return;
        setPaymentStatusMessage("");
        if (result.payment_status !== "pending") {
          setOrder((current) =>
            current?.id === order.id
              ? { ...current, payment_status: result.payment_status, status: result.order_status }
              : current,
          );
        }
      } catch (reason: unknown) {
        if (active) {
          setPaymentStatusMessage(
            reason instanceof Error ? reason.message : "Không kiểm tra được trạng thái chuyển khoản.",
          );
        }
      }
    };

    void checkPaymentStatus();
    const interval = window.setInterval(() => void checkPaymentStatus(), 4000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [order, token]);

  useEffect(() => {
    if (!order || order.payment_method !== "sepay" || order.payment_status !== "pending") {
      return;
    }
    const createdMs = order.created_at
      ? new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(order.created_at) ? order.created_at : `${order.created_at}Z`).getTime()
      : Date.now();
    const deadlineMs = createdMs + 15 * 60 * 1000;
    const updateTimer = () => {
      setQrSecondsLeft(Math.max(0, Math.floor((deadlineMs - Date.now()) / 1000)));
    };
    const initial = window.setTimeout(updateTimer, 0);
    const interval = window.setInterval(updateTimer, 1000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
  }, [order]);

  const cartProducts = useMemo(
    () => products.filter((product) => (cart[product.id] ?? 0) > 0),
    [cart, products],
  );
  const itemCount = cartProducts.reduce((sum, product) => sum + cart[product.id], 0);
  const subtotal = cartProducts.reduce((sum, product) => sum + unitPrice(product) * cart[product.id], 0);
  const originalTotal = cartProducts.reduce((sum, product) => sum + product.price * cart[product.id], 0);
  const productSavings = originalTotal - subtotal;
  const activeCoupon = couponPreview?.subtotal === subtotal ? couponPreview : null;
  const couponSavings = activeCoupon?.discount_amount ?? 0;
  const beforePoints = Math.max(0, subtotal - couponSavings);
  const maxPoints = Math.min(points, Math.floor(subtotal * 0.2 / 100), Math.floor(beforePoints / 100));
  const usedPoints = Math.min(pointsToRedeem, maxPoints);
  const total = Math.max(0, beforePoints - usedPoints * 100);

  function changeQuantity(product: Product, change: number) {
    setOrder(null);
    setCouponPreview(null);
    setCouponMessage("");
    const quantity = (cart[product.id] ?? 0) + change;
    const next = { ...cart };
    if (quantity <= 0) {
      delete next[product.id];
    } else {
      next[product.id] = Math.min(quantity, product.stock);
    }
    setCart(next);
    try {
      if (Object.keys(next).length > 0) {
        localStorage.setItem("gm_cart", JSON.stringify(next));
      } else {
        localStorage.removeItem("gm_cart");
      }
    } catch {
      // Keep the cart usable in memory if browser storage is unavailable.
    }
  }

  function removeProduct(productId: number) {
    const next = { ...cart };
    delete next[productId];
    setCart(next);
    setCouponPreview(null);
    try {
      if (Object.keys(next).length > 0) {
        localStorage.setItem("gm_cart", JSON.stringify(next));
      } else {
        localStorage.removeItem("gm_cart");
      }
    } catch {
      // Keep the cart usable in memory if browser storage is unavailable.
    }
  }

  async function applyCoupon(overrideCode?: string) {
    const codeToApply = (overrideCode ?? couponCode).trim();
    if (!codeToApply) return;
    setCouponMessage("");
    setCouponPreview(null);
    try {
      const response = await smartFetch("/coupons/validate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          code: codeToApply,
          subtotal,
          items: cartProducts.map((product) => ({ product_id: product.id, quantity: cart[product.id] })),
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const result = await response.json() as { code: string; discount_amount: number };
      setCouponCode(result.code);
      setCouponPreview({ code: result.code, discount_amount: result.discount_amount, subtotal });
      setCouponMessage(`Đã áp dụng mã ${result.code}.`);
    } catch (reason: unknown) {
      setCouponMessage(reason instanceof Error ? reason.message : "Mã giảm giá không hợp lệ.");
    }
  }

  async function saveAddress() {
    if (!token || !address.trim()) return;
    setSavingAddress(true);
    setAddressMessage("");
    try {
      const response = await smartFetch("/addresses", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          label: "Địa chỉ giao hàng",
          recipient_name: name.trim(),
          phone: phone.trim(),
          address: address.trim(),
          is_default: addresses.length === 0,
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const saved = await response.json() as Address;
      setAddresses((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setSelectedAddressId(String(saved.id));
      setAddressMessage("Đã lưu địa chỉ giao hàng.");
    } catch (reason: unknown) {
      setAddressMessage(reason instanceof Error ? reason.message : "Không lưu được địa chỉ.");
    } finally {
      setSavingAddress(false);
    }
  }

  async function suggestRecipes(nextVariation = 0) {
    setSuggestingRecipes(true);
    setRecipeError("");
    try {
      const response = await smartFetch("/recipes/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ingredients: cartProducts.map((product) => `${product.name} (${cart[product.id]} ${product.unit})`),
          servings,
          preference: preference.trim(),
          max_time_minutes: maxTimeMinutes === "" ? null : maxTimeMinutes,
          variation: nextVariation,
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const result = await response.json() as { recipes: Recipe[]; model?: string };
      setRecipes(Array.isArray(result.recipes) ? result.recipes : []);
      setRecipeModel(result.model || "");
      setRecipeVariation(nextVariation);
    } catch (reason: unknown) {
      setRecipeError(reason instanceof Error ? reason.message : "Chưa tạo được gợi ý món ăn.");
    } finally {
      setSuggestingRecipes(false);
    }
  }

  function addAllSuggestedProducts(items: Product[]) {
    if (!items.length) return;
    const next = { ...cart };
    for (const p of items) {
      if (p.stock > 0) next[p.id] = Math.min(p.stock, (next[p.id] ?? 0) + 1);
    }
    setCart(next);
    setOrder(null);
    setCouponPreview(null);
    try {
      localStorage.setItem("gm_cart", JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  function copyRecipeText(recipe: Recipe) {
    if (!navigator.clipboard) return;
    const text = [
      `🍽️ ${recipe.name} (${recipe.time_minutes} phút · ${recipe.difficulty})`,
      recipe.calories_per_serving ? `🔥 ~${recipe.calories_per_serving} kcal/người${recipe.macros ? ` (${recipe.macros})` : ""}` : "",
      `Nguyên liệu: ${[...(recipe.used_ingredients || []), ...(recipe.extra_ingredients || [])].join(", ")}`,
      "Các bước:",
      ...(recipe.steps || []).map((s, i) => `${i + 1}. ${s}`),
      recipe.nutrition_note ? `💚 ${recipe.nutrition_note}` : "",
    ].filter(Boolean).join("\n");
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedRecipeName(recipe.name);
      window.setTimeout(() => setCopiedRecipeName(""), 1800);
    }).catch(() => undefined);
  }

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !user || user.role !== "customer") {
      setError("Vui lòng đăng nhập tài khoản khách hàng để tiếp tục.");
      return;
    }
    if (address.trim().length < 5) {
      setError("Vui lòng nhập địa chỉ giao hàng đầy đủ.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const fullAddress = `${address.trim()} · [${deliverySlot}]${shipperNote.trim() ? ` (Ghi chú: ${shipperNote.trim()})` : ""}`;
      if (saveWeeklyBox) {
        try {
          const boxSnapshot: Record<number, number> = {};
          for (const product of cartProducts) {
            if ((cart[product.id] ?? 0) > 0) boxSnapshot[product.id] = cart[product.id];
          }
          localStorage.setItem("gm_weekly_box", JSON.stringify({ dayLabel: weeklyDay, items: boxSnapshot }));
        } catch {
          // ignore
        }
      }
      const response = await smartFetch("/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          customer_name: name.trim(),
          customer_phone: phone.trim(),
          delivery_address: fullAddress.slice(0, 500),
          coupon_code: activeCoupon?.code,
          payment_method: paymentMethod,
          loyalty_points_to_redeem: usedPoints,
          items: cartProducts.map((product) => ({ product_id: product.id, quantity: cart[product.id] })),
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const created = await response.json() as Order;
      const snapshot: Record<number, number> = {};
      for (const product of cartProducts) {
        if ((cart[product.id] ?? 0) > 0) snapshot[product.id] = cart[product.id];
      }
      setLastOrderCart(snapshot);
      setOrder(created);
      setCart({});
      try {
        localStorage.removeItem("gm_cart");
      } catch {
        // Keep the cart state cleared if browser storage is unavailable.
      }
      setPointsToRedeem(0);
      setCouponCode("");
      setCouponPreview(null);
      setRecipes([]);
      setRecipeModel("");
      setRecipeError("");
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Không thể đặt hàng. Vui lòng thử lại.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="cart-page">
      <header className="site-header cart-page-header">
        <Link className="brand" href="/" aria-label="GreenMart trang chủ">
          <span className="brand-mark">G</span>
          <span><strong>greenmart</strong><small>Ăn xanh, sống lành</small></span>
        </Link>
        <nav className="header-links" aria-label="Điều hướng">
          <Link href="/">Tiếp tục mua sắm</Link>
          {user && <span className="cart-user-name">Xin chào, {user.full_name || user.username}</span>}
        </nav>
        <Link className="cart-back-link" href="/">← Cửa hàng</Link>
      </header>

      <div className="cart-page-content">
        <div className="cart-page-heading">
          <div>
            <span className="eyebrow">ĐƠN HÀNG CỦA BẠN</span>
            <h1>Giỏ hàng</h1>
            <p>Kiểm tra sản phẩm và hoàn tất đơn hàng trong vài bước.</p>
          </div>
          <div className="cart-step-indicator"><span className="active">1</span><i /><span className={user ? "active" : ""}>2</span><i /><span>3</span></div>
        </div>

        {loadError && <div className="message-panel error-panel" role="alert">Không tải được sản phẩm: {loadError}</div>}
        {loading ? <div className="message-panel">Đang tải giỏ hàng...</div> : null}

        {!loading && cartProducts.length === 0 && !order && (
          <section className="cart-empty-state">
            <span aria-hidden="true">🧺</span>
            <h2>{Object.keys(cart).length ? "Một số món không còn kinh doanh" : "Giỏ hàng đang trống"}</h2>
            <p>{Object.keys(cart).length ? "Hãy dọn giỏ và chọn lại các sản phẩm hiện có." : "Chọn vài món tươi ngon để bắt đầu chuẩn bị bữa ăn của bạn."}</p>
            {Object.keys(cart).length ? (
              <button className="primary-button" type="button" onClick={() => {
                setCart({});
                try {
                  localStorage.removeItem("gm_cart");
                } catch {
                  // Keep the cart state cleared if browser storage is unavailable.
                }
              }}>Dọn giỏ hàng</button>
            ) : (
              <Link className="primary-button" href="/">Khám phá sản phẩm</Link>
            )}
          </section>
        )}

        {order && (
          <>
            <section className="cart-order-success" role="status">
              <span aria-hidden="true">✓</span>
              <div>
                <h2>{order.payment_method === "sepay" && order.payment_status === "paid" ? "Đã nhận thanh toán" : "Đặt hàng thành công"}</h2>
                <p>Mã đơn hàng <strong>#{order.id}</strong> · Tổng thanh toán <strong>{formatPrice(order.total)}</strong></p>
                {order.payment_method === "sepay" && order.payment_status === "paid" && (
                  <p>{order.status === "cancelled" ? "Khoản thanh toán đến sau khi đơn đã hủy. Vui lòng liên hệ cửa hàng để được hỗ trợ." : "SePay đã xác nhận thanh toán của bạn."}</p>
                )}
                {order.payment_method === "sepay" && order.payment_status === "failed" && (
                  <p>Đơn đã hết hạn hoặc bị hủy trước khi thanh toán được xác nhận.</p>
                )}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {(order.payment_status === "failed" || qrSecondsLeft === 0) && Object.keys(lastOrderCart).length > 0 && (
                  <button type="button" className="btn-sm btn-primary" onClick={restoreLastOrderCart}>
                    🔄 Đặt lại đơn &amp; tạo QR mới
                  </button>
                )}
                <button type="button" className="btn-sm btn-secondary" onClick={() => window.print()}>
                  🖨️ In hóa đơn
                </button>
                <Link className="btn-sm btn-secondary" href="/">Tiếp tục mua sắm</Link>
              </div>
            </section>
            {order.payment_method === "sepay" && order.payment_status === "pending" && (
              <section className="cart-qr-payment" aria-label="Thanh toán bằng mã QR">
                <div>
                  <h2>Thanh toán QR SePay</h2>
                  <p>Mở ứng dụng ngân hàng và quét mã để chuyển <strong>{formatPrice(order.total)}</strong>.</p>
                  {order.qr_code_url ? (
                    <Image className="cart-payment-qr" src={order.qr_code_url} alt={`Mã QR thanh toán cho đơn hàng ${order.id}`} width={240} height={240} unoptimized />
                  ) : (
                    <p className="cart-qr-unavailable">Chưa tạo được mã QR cho giao dịch này.</p>
                  )}
                  {order.payment_reference && (
                    <p style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
                      <span>Nội dung chuyển khoản: <strong>SEVQR {order.payment_reference}</strong></span>
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        onClick={() => copyPaymentInfo("ref", `SEVQR ${order.payment_reference}`)}
                      >
                        {copiedField === "ref" ? "Đã sao chép ✓" : "📋 Sao chép mã"}
                      </button>
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        onClick={() => copyPaymentInfo("amount", String(Math.round(order.total)))}
                      >
                        {copiedField === "amount" ? "Đã sao chép ✓" : "📋 Sao chép tiền"}
                      </button>
                    </p>
                  )}
                  {paymentStatusMessage && <p className="cart-qr-unavailable" role="alert">{paymentStatusMessage}</p>}
                  {qrSecondsLeft !== null && (
                    <p style={{ fontSize: 13, fontWeight: 700, color: qrSecondsLeft <= 120 ? "#b91c1c" : "#187342", margin: "4px 0" }}>
                      ⏱️ Thời gian còn lại: {String(Math.floor(qrSecondsLeft / 60)).padStart(2, "0")}:{String(qrSecondsLeft % 60).padStart(2, "0")}
                    </p>
                  )}
                  {qrSecondsLeft === 0 && Object.keys(lastOrderCart).length > 0 && (
                    <div style={{ margin: "10px 0" }}>
                      <button type="button" className="btn-sm btn-primary" onClick={restoreLastOrderCart}>
                        🔄 Tạo lại đơn &amp; mã QR mới
                      </button>
                    </div>
                  )}
                  <small>Trang này tự kiểm tra trạng thái; đơn sẽ tự hủy nếu chưa thanh toán sau 15 phút.</small>
                </div>
              </section>
            )}
          </>
        )}

        {!loading && cartProducts.length > 0 && (
          <div className="cart-page-layout">
            <section className="cart-page-items" aria-label="Sản phẩm trong giỏ hàng">
              <div className="cart-section-title">
                <div><h2>Sản phẩm đã chọn</h2><p>{itemCount} sản phẩm trong giỏ</p></div>
                <button className="clear-cart-button" type="button" onClick={() => {
                  setCart({}); setCouponPreview(null); setCouponCode(""); setOrder(null);
                  try {
                    localStorage.removeItem("gm_cart");
                  } catch {
                    // Keep the cart state cleared if browser storage is unavailable.
                  }
                }}>Xóa giỏ hàng</button>
              </div>
              {cartProducts.map((product) => (
                <article className="cart-page-item" key={product.id}>
                  <div className="cart-page-item-art" aria-hidden="true">{product.emoji}</div>
                  <div className="cart-page-item-info">
                    <span>{product.category} · {product.origin}</span>
                    <h3>{product.name}</h3>
                    <p>{formatPrice(unitPrice(product))} / {product.unit}</p>
                  </div>
                  <div className="cart-page-quantity" aria-label={`Số lượng ${product.name}`}>
                    <button type="button" aria-label={`Giảm ${product.name}`} onClick={() => changeQuantity(product, -1)}>−</button>
                    <span>{cart[product.id]}</span>
                    <button type="button" aria-label={`Tăng ${product.name}`} disabled={cart[product.id] >= product.stock} onClick={() => changeQuantity(product, 1)}>+</button>
                  </div>
                  <strong className="cart-page-line-total">{formatPrice(unitPrice(product) * cart[product.id])}</strong>
                  <button className="cart-page-remove" type="button" aria-label={`Xóa ${product.name} khỏi giỏ`} onClick={() => removeProduct(product.id)}>×</button>
                </article>
              ))}
              <Link className="cart-continue-link" href="/">← Tiếp tục mua sắm</Link>

              <details className="cart-recipe-details">
                <summary>✨ Đầu bếp AI gợi ý món ăn từ giỏ hàng</summary>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "10px 0 8px" }}>
                  {[
                    { label: "🥗 Eat Clean", value: "Eat Clean ít dầu mỡ" },
                    { label: "💪 Giàu đạm", value: "Tăng cơ giàu đạm" },
                    { label: "🍲 Cơm gia đình", value: "Bữa cơm gia đình Việt" },
                    { label: "🥬 Ăn chay", value: "Ăn chay thanh đạm" },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className={`btn-sm ${preference === preset.value ? "btn-primary" : "btn-secondary"}`}
                      style={{ fontSize: 11, padding: "4px 9px" }}
                      onClick={() => setPreference(preference === preset.value ? "" : preset.value)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="cart-recipe-controls">
                  <label>Khẩu phần<input type="number" min={1} max={20} value={servings} onChange={(event) => setServings(Number(event.target.value))} /></label>
                  <label>Thời gian tối đa
                    <select value={maxTimeMinutes} onChange={(e) => setMaxTimeMinutes(e.target.value ? Number(e.target.value) : "")}>
                      <option value="">Không giới hạn</option>
                      <option value={15}>≤ 15 phút</option>
                      <option value={30}>≤ 30 phút</option>
                      <option value={45}>≤ 45 phút</option>
                    </select>
                  </label>
                  <label>Sở thích<input value={preference} maxLength={200} onChange={(event) => setPreference(event.target.value)} placeholder="Ví dụ: ít cay, cho trẻ em..." /></label>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn-sm btn-primary" type="button" disabled={suggestingRecipes} onClick={() => void suggestRecipes(0)}>
                    {suggestingRecipes ? "Đang tạo gợi ý..." : "✨ Gợi ý món ăn"}
                  </button>
                  {recipes.length > 0 && (
                    <button className="btn-sm btn-secondary" type="button" disabled={suggestingRecipes} onClick={() => void suggestRecipes(recipeVariation + 1)}>
                      🔄 Đổi 3 món khác
                    </button>
                  )}
                </div>
                {recipeError && <div className="message-panel error-panel" role="alert" style={{ marginTop: 10 }}>{recipeError}</div>}
                {recipeModel && recipes.length > 0 && <p style={{ fontSize: 11, color: "#667268", margin: "10px 0 4px" }}>Nguồn gợi ý: <strong>{recipeModel}</strong></p>}
                {recipes.map((recipe) => (
                  <article className="cart-recipe-result" key={recipe.name}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                      <div>
                        <strong>{recipe.name}</strong>
                        <small style={{ display: "block" }}>
                          ⏱️ {recipe.time_minutes} phút · Độ khó: {recipe.difficulty}
                          {recipe.calories_per_serving ? ` · 🔥 ~${recipe.calories_per_serving} kcal/người` : ""}
                        </small>
                        {recipe.macros && (
                          <small style={{ display: "block", color: "#187342", marginTop: 2 }}>{recipe.macros}</small>
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        style={{ fontSize: 11, padding: "3px 8px", flexShrink: 0 }}
                        onClick={() => copyRecipeText(recipe)}
                      >
                        {copiedRecipeName === recipe.name ? "Đã copy ✓" : "📋 Copy"}
                      </button>
                    </div>
                    {recipe.used_ingredients?.length > 0 && (
                      <p style={{ margin: "6px 0 2px", fontSize: 12 }}>
                        <strong>Nguyên liệu có sẵn:</strong> {recipe.used_ingredients.join(", ")}
                      </p>
                    )}
                    {recipe.extra_ingredients?.length > 0 && (() => {
                      const suggestedProducts = products.filter((p) => {
                        if (p.stock <= 0 || (cart[p.id] ?? 0) > 0) return false;
                        const pName = p.name.toLocaleLowerCase("vi");
                        return recipe.extra_ingredients.some((ing) => {
                          const clean = ing.toLocaleLowerCase("vi").trim();
                          return clean.length >= 2 && (pName.includes(clean) || clean.includes(pName));
                        });
                      }).slice(0, 4);
                      return (
                        <div style={{ margin: "2px 0 6px" }}>
                          <p style={{ margin: 0, fontSize: 12, color: "#556458" }}>
                            <strong>Cần thêm:</strong> {recipe.extra_ingredients.join(", ")}
                          </p>
                          {suggestedProducts.length > 0 && (
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6, alignItems: "center" }}>
                              {suggestedProducts.map((p) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  className="btn-sm btn-secondary"
                                  style={{ fontSize: 11, padding: "3px 8px" }}
                                  onClick={() => changeQuantity(p, 1)}
                                >
                                  ＋ {p.emoji} {p.name} ({formatPrice(unitPrice(p))})
                                </button>
                              ))}
                              {suggestedProducts.length > 1 && (
                                <button
                                  type="button"
                                  className="btn-sm btn-primary"
                                  style={{ fontSize: 11, padding: "3px 9px" }}
                                  onClick={() => addAllSuggestedProducts(suggestedProducts)}
                                >
                                  ＋ Thêm tất cả ({suggestedProducts.length})
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    {recipe.steps?.length > 0 && (
                      <ol style={{ margin: "6px 0", paddingLeft: 18, fontSize: 12, display: "grid", gap: 3 }}>
                        {recipe.steps.map((step, index) => <li key={index}>{step}</li>)}
                      </ol>
                    )}
                    {recipe.nutrition_note && (
                      <p style={{ margin: "6px 0 0", fontSize: 12, color: "#255c3c", fontStyle: "italic" }}>
                        💚 {recipe.nutrition_note}
                      </p>
                    )}
                  </article>
                ))}
              </details>
            </section>

            <aside className="cart-checkout-card">
              <div className="cart-section-title"><div><h2>Thanh toán</h2><p>Thông tin giao hàng và ưu đãi</p></div></div>
              {error && <div className="message-panel error-panel" role="alert">{error}</div>}
              {!user ? (
                <div className="cart-login-prompt">
                  <span>🔐</span><strong>Đăng nhập để đặt hàng</strong>
                  <p>Tài khoản giúp bạn theo dõi đơn hàng, lưu địa chỉ và tích điểm thành viên.</p>
                  <Link className="primary-button" href="/?login=1&next=%2Fcart">Đăng nhập / Đăng ký</Link>
                </div>
              ) : (
                <form className="cart-checkout-form" onSubmit={submitOrder}>
                  <label>Tên người nhận<input autoComplete="name" required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label>
                  <label>Số điện thoại<input autoComplete="tel" required minLength={7} maxLength={32} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Số điện thoại liên hệ" /></label>
                  <label>Địa chỉ giao hàng
                    {addresses.length > 0 && <select value={selectedAddressId} onChange={(event) => {
                      const saved = addresses.find((item) => item.id === Number(event.target.value));
                      setSelectedAddressId(saved ? String(saved.id) : "");
                      if (saved) { setName(saved.recipient_name); setPhone(saved.phone); setAddress(saved.address); }
                    }}><option value="">Nhập địa chỉ khác</option>{addresses.map((saved) => <option key={saved.id} value={saved.id}>{saved.label} · {saved.address}</option>)}</select>}
                    <textarea required minLength={5} maxLength={500} rows={3} autoComplete="street-address" value={address} onChange={(event) => { setAddress(event.target.value); setSelectedAddressId(""); }} placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành" />
                  </label>
                  {address.trim() && phone.trim() && !addresses.some((saved) => saved.address === address.trim()) && <button className="cart-save-address" type="button" onClick={() => void saveAddress()} disabled={savingAddress}>{savingAddress ? "Đang lưu..." : "＋ Lưu địa chỉ này cho lần sau"}</button>}
                  {addressMessage && <small className="cart-address-message" role="status">{addressMessage}</small>}
                  <label>Khung giờ nhận hàng
                    <select value={deliverySlot} onChange={(event) => setDeliverySlot(event.target.value)}>
                      <option value="Giao nhanh 2h (trong ngày)">⚡ Giao nhanh 2h (trong ngày)</option>
                      <option value="Sáng (08:00 - 11:00)">🌅 Buổi sáng (08:00 - 11:00)</option>
                      <option value="Chiều (14:00 - 17:00)">☀️ Buổi chiều (14:00 - 17:00)</option>
                      <option value="Tối (18:00 - 20:00)">🌙 Buổi tối (18:00 - 20:00)</option>
                    </select>
                  </label>
                  <label>Ghi chú cho shipper (tùy chọn)
                    <input maxLength={160} value={shipperNote} onChange={(event) => setShipperNote(event.target.value)} placeholder="VD: Gọi trước khi giao, gửi bảo vệ..." />
                  </label>
                  <div style={{ padding: "8px 10px", background: "#f7fbf5", border: "1px solid #dce8d9", borderRadius: 10, display: "grid", gap: 6 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 600, cursor: "pointer", margin: 0 }}>
                      <input type="checkbox" checked={saveWeeklyBox} onChange={(e) => setSaveWeeklyBox(e.target.checked)} style={{ width: "auto" }} />
                      <span>🔄 Lưu thành Giỏ hàng định kỳ hàng tuần</span>
                    </label>
                    {saveWeeklyBox && (
                      <select value={weeklyDay} onChange={(e) => setWeeklyDay(e.target.value)} style={{ fontSize: 12 }}>
                        <option value="Thứ 2 hàng tuần">Mỗi Thứ 2 hàng tuần</option>
                        <option value="Thứ 4 hàng tuần">Mỗi Thứ 4 hàng tuần</option>
                        <option value="Thứ 6 hàng tuần">Mỗi Thứ 6 hàng tuần</option>
                        <option value="Chủ nhật hàng tuần">Mỗi Chủ nhật hàng tuần</option>
                      </select>
                    )}
                  </div>
                  <label className="cart-coupon-label" htmlFor="cart-coupon">Mã giảm giá</label>
                  <div className="cart-coupon-entry">
                    <input id="cart-coupon" value={couponCode} maxLength={40} onChange={(event) => { setCouponCode(event.target.value); setCouponPreview(null); setCouponMessage(""); }} placeholder="Nhập hoặc chọn mã ưu đãi bên dưới" />
                    <button type="button" className="btn-sm btn-secondary" disabled={!couponCode.trim()} onClick={() => void applyCoupon()}>Áp dụng</button>
                    {(couponCode || activeCoupon) && (
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        onClick={() => { setCouponCode(""); setCouponPreview(null); setCouponMessage(""); }}
                        title="Bỏ chọn mã"
                      >
                        ×
                      </button>
                    )}
                  </div>
                  {availableCoupons.length > 0 && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                      {availableCoupons.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => void applyCoupon(c.code)}
                          style={{
                            border: "1px dashed #187342",
                            background: activeCoupon?.code === c.code ? "#dcfce7" : "#f4f9f2",
                            color: "#173322",
                            borderRadius: 8,
                            padding: "4px 8px",
                            fontSize: 11,
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                          title={`Đơn tối thiểu ${formatPrice(c.min_order)}`}
                        >
                          🎟️ <strong>{c.code}</strong> · Giảm {c.discount_type === "percent" ? `${c.value}%` : formatPrice(c.value)}
                          {c.min_order > 0 ? ` (từ ${formatPrice(c.min_order)})` : ""}
                        </button>
                      ))}
                    </div>
                  )}
                  {couponMessage && <small className={activeCoupon ? "cart-coupon-message success" : "cart-coupon-message"} role="status">{couponMessage}</small>}
                  {user.role === "customer" && <label>Điểm thành viên ({points} điểm · 100đ/điểm)<input type="number" min={0} max={maxPoints} value={usedPoints} disabled={maxPoints === 0} onChange={(event) => setPointsToRedeem(Math.min(maxPoints, Math.max(0, Math.floor(Number(event.target.value) || 0))))} /><small>Có thể đổi tối đa {maxPoints} điểm cho đơn này.</small></label>}
                  <label>Phương thức thanh toán
                    <select value="sepay" disabled>
                      <option value="sepay">QR chuyển khoản SePay</option>
                    </select>
                  </label>
                  {!paymentMethods.includes("sepay") && (
                    <small className="cart-payment-config-note" role="status">
                      QR SePay chưa được cấu hình. Cấu hình tài khoản nhận tiền và webhook trong api/.env.
                    </small>
                  )}
                  {(() => {
                    const milestone = 200000;
                    const progress = Math.min(100, Math.round((total / milestone) * 100));
                    const remaining = Math.max(0, milestone - total);
                    return (
                      <div style={{ margin: "10px 0 4px", padding: "8px 10px", background: "#f4f9f2", border: "1px solid #d5e6d2", borderRadius: 10 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#173322", marginBottom: 6 }}>
                          <span>{remaining === 0 ? "✓ Đã đạt mốc đơn ưu đãi 200.000đ" : `Mua thêm ${formatPrice(remaining)} để đạt mốc 200.000đ`}</span>
                          <strong>{progress}%</strong>
                        </div>
                        <div style={{ height: 6, background: "#dcead9", borderRadius: 999, overflow: "hidden" }}>
                          <div style={{ width: `${progress}%`, height: "100%", background: "#187342", borderRadius: 999, transition: "width 0.25s ease" }} />
                        </div>
                      </div>
                    );
                  })()}
                  <div className="cart-price-summary">
                    {productSavings > 0 && <div><span>Giá niêm yết</span><span>{formatPrice(originalTotal)}</span></div>}
                    {productSavings > 0 && <div className="saving"><span>Ưu đãi sản phẩm</span><strong>−{formatPrice(productSavings)}</strong></div>}
                    <div><span>Tạm tính</span><strong>{formatPrice(subtotal)}</strong></div>
                    {couponSavings > 0 && <div className="saving"><span>Mã giảm giá</span><strong>−{formatPrice(couponSavings)}</strong></div>}
                    {usedPoints > 0 && <div className="saving"><span>Đổi {usedPoints} điểm</span><strong>−{formatPrice(usedPoints * 100)}</strong></div>}
                    <div className="grand"><span>Thành tiền</span><strong>{formatPrice(total)}</strong></div>
                  </div>
                  <button className="primary-button cart-submit-button" type="submit" disabled={submitting || itemCount === 0}>{submitting ? "Đang tạo đơn hàng..." : "Tạo đơn và hiện mã QR SePay"}</button>
                  <small className="cart-checkout-note">🔒 Thông tin của bạn được dùng để xử lý và giao đơn hàng.</small>
                </form>
              )}
            </aside>
          </div>
        )}
      </div>
      <footer className="site-footer cart-page-footer"><span>GreenMart · Thực phẩm tươi sạch cho mọi bữa cơm.</span><Link href="/">Quay lại cửa hàng</Link></footer>
      <SupportChat
        token={token || null}
        role={user?.role}
        onRequireLogin={() => router.push("/?login=1&next=%2Fcart")}
      />
    </main>
  );
}
