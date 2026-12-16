"use client";

/** [Chi tiết sản phẩm] Hiển thị ảnh thật, xuất xứ, tồn kho, thêm vào giỏ hàng và đánh giá sản phẩm. */

import { use, useEffect, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { responseError, smartFetch } from "../../api-client";
import { readAuthSession, subscribeToAuthChanges } from "../../auth-session";
import { getProductImage } from "../../product-images";

interface Product {
  id: number;
  name: string;
  category: string;
  unit: string;
  price: number;
  discount_percent: number;
  promotion_discount_percent?: number;
  stock: number;
  origin: string;
  description: string;
  emoji: string;
}

interface Review {
  id: number;
  user_name: string;
  rating: number;
  comment: string;
  created_at: string;
  is_owner?: boolean;
}

const formatPrice = (price: number) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(price);

export default function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const [product, setProduct] = useState<Product | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [cartNotice, setCartNotice] = useState("");
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [reviewMsg, setReviewMsg] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);

  useEffect(() => {
    const syncSession = () => {
      const session = readAuthSession();
      setToken(session?.token ?? null);
      setRole(session?.user.role ?? null);
    };
    const timer = window.setTimeout(syncSession, 0);
    const unsub = subscribeToAuthChanges((session) => {
      setToken(session?.token ?? null);
      setRole(session?.user.role ?? null);
    });
    return () => {
      window.clearTimeout(timer);
      unsub();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    void Promise.all([
      smartFetch(`/products/${id}`, { headers }),
      smartFetch(`/products/${id}/reviews`, { headers }),
    ])
      .then(async ([prodRes, revRes]) => {
        if (!prodRes.ok) throw new Error(await responseError(prodRes));
        const prod = (await prodRes.json()) as Product;
        const revs = revRes.ok ? ((await revRes.json()) as Review[]) : [];
        if (!active) return;
        setProduct(prod);
        setReviews(revs);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Không tải được sản phẩm.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, token]);

  const addToCart = () => {
    if (!product || product.stock <= 0) return;
    try {
      const saved = JSON.parse(localStorage.getItem("gm_cart") || "{}") as Record<number, number>;
      const nextQty = Math.min(product.stock, (saved[product.id] || 0) + quantity);
      saved[product.id] = nextQty;
      localStorage.setItem("gm_cart", JSON.stringify(saved));
      setCartNotice(`Đã thêm ${quantity} ${product.unit} ${product.name} vào giỏ hàng.`);
    } catch {
      setCartNotice("Không thể lưu giỏ hàng vào trình duyệt.");
    }
  };

  const submitReview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !product) return;
    setReviewMsg("");
    try {
      const res = await smartFetch(`/products/${product.id}/reviews`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ rating, comment }),
      });
      if (!res.ok) throw new Error(await responseError(res));
      const created = (await res.json()) as Review;
      setReviews((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      setComment("");
      setReviewMsg("Đã gửi đánh giá của bạn.");
    } catch (err: unknown) {
      setReviewMsg(err instanceof Error ? err.message : "Không gửi được đánh giá.");
    }
  };

  const dailyDiscount = product?.promotion_discount_percent ?? 0;
  const effectiveDiscount = product
    ? dailyDiscount > 0
      ? dailyDiscount
      : product.discount_percent
    : 0;
  const finalPrice = product
    ? Math.round((product.price * (100 - effectiveDiscount)) / 100)
    : 0;
  const imageSrc = product ? getProductImage(product.name, product.category) : null;

  return (
    <main className="cart-page">
      <header className="site-header cart-page-header">
        <Link className="brand" href="/">
          <span className="brand-mark">G</span>
          <span><strong>greenmart</strong><small>Ăn xanh, sống lành</small></span>
        </Link>
        <nav className="header-links">
          <Link href="/">← Cửa hàng</Link>
          <Link href="/cart">🛒 Giỏ hàng</Link>
        </nav>
      </header>

      <div className="cart-page-content" style={{ maxWidth: 960, margin: "0 auto", padding: "24px 16px" }}>
        {loading && <div className="message-panel">Đang tải thông tin sản phẩm...</div>}
        {error && <div className="message-panel error-panel" role="alert">{error}</div>}

        {product && (
          <>
            <section
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                gap: 28,
                background: "#fff",
                border: "1px solid #dfe8dc",
                borderRadius: 18,
                padding: 24,
                marginBottom: 24,
              }}
            >
              <div
                style={{
                  background: "#f4f8f1",
                  borderRadius: 14,
                  minHeight: 280,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  position: "relative",
                  overflow: "hidden",
                }}
              >
                {imageSrc ? (
                  <Image
                    src={imageSrc}
                    alt={product.name}
                    fill
                    style={{ objectFit: "cover" }}
                    sizes="(max-width: 768px) 100vw, 420px"
                  />
                ) : (
                  <span style={{ fontSize: 96 }} aria-hidden="true">{product.emoji}</span>
                )}
              </div>

              <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: "#187342" }}>
                  {product.category} · Xuất xứ: {product.origin}
                </span>
                <h1 style={{ margin: 0, fontSize: 28, color: "#173322" }}>{product.name}</h1>
                <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
                  <strong style={{ fontSize: 24, color: "#187342" }}>
                    {formatPrice(finalPrice)} / {product.unit}
                  </strong>
                  {effectiveDiscount > 0 && (
                    <span style={{ textDecoration: "line-through", color: "#7c8b80", fontSize: 14 }}>
                      {formatPrice(product.price)}
                    </span>
                  )}
                </div>
                <p style={{ margin: 0, color: "#4b5b4e", lineHeight: 1.6 }}>
                  {product.description || "Thực phẩm tươi sạch chọn lọc mỗi ngày tại GreenMart."}
                </p>
                <div style={{ fontSize: 13, color: product.stock > 0 ? "#187342" : "#b91c1c", fontWeight: 600 }}>
                  {product.stock > 0 ? `Còn ${product.stock} ${product.unit} trong kho` : "Tạm hết hàng"}
                </div>
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, product.stock)}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, Math.min(product.stock || 1, Number(e.target.value) || 1)))}
                    style={{ width: 76, padding: "8px 10px", borderRadius: 8, border: "1px solid #cfdcd0" }}
                    aria-label="Số lượng"
                  />
                  <button
                    type="button"
                    className="primary-button"
                    disabled={product.stock <= 0}
                    onClick={addToCart}
                  >
                    {product.stock > 0 ? "🛒 Thêm vào giỏ hàng" : "Hết hàng"}
                  </button>
                  <Link className="btn-sm btn-secondary" href="/cart">Xem giỏ hàng</Link>
                </div>
                {cartNotice && <div role="status" style={{ fontSize: 13, color: "#187342", fontWeight: 600 }}>{cartNotice}</div>}
              </div>
            </section>

            <section
              style={{
                background: "#fff",
                border: "1px solid #dfe8dc",
                borderRadius: 18,
                padding: 24,
              }}
            >
              <h2 style={{ marginTop: 0, fontSize: 18, color: "#173322" }}>
                Đánh giá sản phẩm ({reviews.length})
              </h2>
              {token && role === "customer" && (
                <form onSubmit={(e) => void submitReview(e)} style={{ display: "grid", gap: 10, marginBottom: 20 }}>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <label style={{ fontSize: 13, fontWeight: 600 }}>
                      Số sao:
                      <select
                        value={rating}
                        onChange={(e) => setRating(Number(e.target.value))}
                        style={{ marginLeft: 8, padding: 6, borderRadius: 6, border: "1px solid #cfdcd0" }}
                      >
                        {[5, 4, 3, 2, 1].map((s) => (
                          <option key={s} value={s}>{"★".repeat(s)} ({s})</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Chia sẻ cảm nhận sau khi nhận hàng..."
                    style={{ padding: 10, borderRadius: 8, border: "1px solid #cfdcd0" }}
                  />
                  <div>
                    <button type="submit" className="btn-sm btn-primary">Gửi đánh giá</button>
                  </div>
                  {reviewMsg && <div style={{ fontSize: 13, color: "#187342" }}>{reviewMsg}</div>}
                </form>
              )}
              {reviews.length === 0 ? (
                <p style={{ color: "#68786b", fontSize: 13 }}>Chưa có đánh giá nào cho sản phẩm này.</p>
              ) : (
                <div style={{ display: "grid", gap: 12 }}>
                  {reviews.map((rev) => (
                    <article key={rev.id} style={{ padding: 12, borderRadius: 10, background: "#f8fbf6", border: "1px solid #e6eee2" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                        <strong>{rev.user_name}</strong>
                        <span style={{ color: "#d97706" }}>{"★".repeat(rev.rating)}</span>
                      </div>
                      {rev.comment && <p style={{ margin: "6px 0 0", fontSize: 13, color: "#2d3d31" }}>{rev.comment}</p>}
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
