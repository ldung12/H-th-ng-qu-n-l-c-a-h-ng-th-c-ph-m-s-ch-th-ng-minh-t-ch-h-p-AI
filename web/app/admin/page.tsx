"use client";

/** [Cổng Quản trị] Giao diện Admin/Staff gồm 6 tab: Dự báo AI, Sản phẩm, Đơn hàng, Kho/Báo cáo/Voucher, Hỗ trợ, Tài khoản. */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { smartFetch, responseError, getApiBaseUrl } from "../api-client";
import RecentAccountInput from "../recent-account-input";
import { getRecentAccounts, rememberAccount } from "../recent-accounts";
import { normalizeSearchText } from "../search-utils";
import { subscribeToAuthChanges } from "../auth-session";
import SupportInbox from "./support-inbox";

interface Product {
  id: number;
  name: string;
  category: string;
  unit: string;
  price: number;
  discount_percent: number;
  promotion_discount_percent?: number;
  stock: number;
  min_stock: number;
  origin: string;
  description: string;
  emoji: string;
  is_active: number;
  cost_price?: number;
  supplier?: string;
}

interface PromotionCampaign {
  name: string;
  starts_on: string;
  ends_on: string;
  last_day: string;
  max_discount_percent: number;
  is_active?: boolean;
  excluded_product_ids?: number[];
  active: boolean;
}

interface ForecastRow {
  product_id: number;
  product_name: string;
  emoji: string;
  category: string;
  unit: string;
  current_stock: number;
  min_stock: number;
  last_7_days_sold: number;
  predicted_next_7_days: number;
  suggested_restock: number;
  urgency: "cao" | "trung bình" | "thấp" | string;
  model: string;
}

interface ForecastEvaluation {
  test_days: number;
  evaluated_products: number;
  mae: number;
  rmse: number;
  wape: number;
  daily_comparison: { date: string; actual: number; predicted: number }[];
  top_products: {
    product_id: number;
    product_name: string;
    emoji: string;
    actual_total: number;
    predicted_total: number;
    mae: number;
    rmse: number;
    wape: number;
  }[];
}

interface OrderItemOut {
  product_id: number;
  product_name: string;
  emoji: string;
  quantity: number;
  unit_price: number;
  unit: string;
}

interface OrderOut {
  id: number;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  total: number;
  subtotal: number;
  discount_amount: number;
  coupon_code: string | null;
  status: string;
  payment_method: string;
  payment_status: string;
  order_rating: number | null;
  order_review_comment: string | null;
  payment_reference?: string | null;
  payment_transaction_id?: string | null;
  cancellation_reason?: string | null;
  created_at: string;
  status_history: { status: string; changed_by: string; created_at: string }[];
  items: OrderItemOut[];
}

interface InventoryAlert {
  product_id: number;
  product_name: string;
  stock: number;
  min_stock: number;
  level: "out_of_stock" | "low_stock";
}

interface InventoryLot {
  id: number;
  product_id: number;
  product_name: string;
  lot_code: string;
  quantity_received: number;
  quantity_remaining: number;
  expiry_date: string | null;
  received_at: string;
  received_by: string;
}

interface InventoryAdjustment {
  id: number;
  product_id: number;
  product_name: string;
  lot_code: string;
  quantity_delta: number;
  reason: string;
  changed_by: string;
  created_at: string;
}

interface Coupon {
  id: number;
  code: string;
  product_id: number | null;
  discount_type: "percent" | "fixed";
  value: number;
  min_order: number;
  max_discount: number | null;
  usage_limit: number | null;
  used_count: number;
  is_active: number;
  starts_at: string | null;
  ends_at: string | null;
}

interface DashboardOverview {
  total_revenue: number;
  today_revenue: number;
  month_revenue: number;
  total_orders: number;
  orders_by_status: Record<string, number>;
  total_products: number;
  low_stock_products: number;
  out_of_stock_products: number;
  total_customers: number;
}

interface SalesReport {
  orders: number;
  revenue: number;
  discounts: number;
  daily: { date: string; orders: number; revenue: number; discounts: number }[];
}

interface ReconciliationRow {
  order_id: number;
  total: number;
  status: string;
  payment_status: string;
  payment_reference: string | null;
  transaction_id: string | null;
  payment_status_detail: string;
  created_at: string;
}

interface AuditRow {
  id: number;
  actor: string;
  action: string;
  target_type: string;
  target_id: string | null;
  detail: string;
  created_at: string;
}

interface ProfitReport {
  revenue: number;
  cost: number;
  profit: number;
  products: { product_name: string; quantity: number; revenue: number; cost: number; profit: number }[];
}

interface UserAccount {
  id: number;
  username: string;
  email: string;
  full_name: string;
  phone: string;
  role: "admin" | "staff" | "customer" | string;
  is_active?: boolean;
  created_at: string | null;
}

const apiUrl = getApiBaseUrl();

const formatPrice = (price: number) =>
  new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(price);

const effectiveProductDiscount = (product: Product) => {
  const dailyDiscount = product.promotion_discount_percent ?? 0;
  return dailyDiscount > 0 ? dailyDiscount : product.discount_percent;
};

const formatDate = (dateStr: string) => {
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

const localDateInputValue = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const dateTimeInputValue = (value: string | null) =>
  value ? value.replace(" ", "T").slice(0, 16) : "";

const CATEGORIES = [
  "Rau củ",
  "Trái cây",
  "Thịt & hải sản",
  "Ngũ cốc",
  "Gia vị",
  "Sữa & trứng",
];

const EMOJI_OPTIONS = [
  "🥬", "🥦", "🍅", "🥕", "🥔", "🧅", "🧄", "🍄", "🥗",
  "🍎", "🍌", "🍊", "🥑", "🍓", "🍇", "🍉",
  "🍗", "🥩", "🐟", "🍤", "🥚", "🥛", "🧈", "🌾", "🫒", "🫗"
];

export default function AdminPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [username, setUsername] = useState<string>("");
  const [displayName, setDisplayName] = useState<string>("");
  const [userRole, setUserRole] = useState<string>("customer");
  const [loginUsername, setLoginUsername] = useState("");
  const [recentAccounts, setRecentAccounts] = useState<string[]>(getRecentAccounts);
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  // Active Tab: "forecast" | "products" | "orders" | "users" | "operations" | "support"
  const [activeTab, setActiveTab] = useState<"forecast" | "products" | "orders" | "users" | "operations" | "support">("forecast");
  const [opsSubTab, setOpsSubTab] = useState<"inventory" | "reports" | "reconcile" | "coupons">("inventory");
  const [supportUnread, setSupportUnread] = useState(0);

  // Data states
  const [products, setProducts] = useState<Product[]>([]);
  const [forecasts, setForecasts] = useState<ForecastRow[]>([]);
  const [forecastEval, setForecastEval] = useState<ForecastEvaluation | null>(null);
  const [orders, setOrders] = useState<OrderOut[]>([]);
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [orderPage, setOrderPage] = useState(0);
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [inventoryAlerts, setInventoryAlerts] = useState<InventoryAlert[]>([]);
  const [expiringLots, setExpiringLots] = useState<InventoryLot[]>([]);
  const [inventoryLots, setInventoryLots] = useState<InventoryLot[]>([]);
  const [inventoryAdjustments, setInventoryAdjustments] = useState<InventoryAdjustment[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [salesReport, setSalesReport] = useState<SalesReport | null>(null);
  const [reconciliationRows, setReconciliationRows] = useState<ReconciliationRow[]>([]);
  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [profitReport, setProfitReport] = useState<ProfitReport | null>(null);
  const [rolePermissions, setRolePermissions] = useState<string[]>([]);
  const [primaryAdminUsername, setPrimaryAdminUsername] = useState("");
  const [promotionCampaign, setPromotionCampaign] = useState<PromotionCampaign | null>(null);
  const [promotionForm, setPromotionForm] = useState({
    starts_on: "",
    last_day: "",
    max_discount_percent: 100,
    is_active: true,
    excluded_product_ids: [] as number[],
  });
  const [savingPromotion, setSavingPromotion] = useState(false);
  const [reportStartDate, setReportStartDate] = useState(() => localDateInputValue(new Date(Date.now() - 29 * 86400000)));
  const [reportEndDate, setReportEndDate] = useState(() => localDateInputValue());
  const [couponForm, setCouponForm] = useState({
    code: "",
    product_id: "",
    discount_type: "percent",
    value: 10,
    min_order: 0,
    max_discount: "",
    usage_limit: "",
    starts_at: "",
    ends_at: "",
    is_active: 1,
  });
  const [editingCouponId, setEditingCouponId] = useState<number | null>(null);
  const [inventoryLotForm, setInventoryLotForm] = useState({
    product_id: "",
    quantity: 1,
    lot_code: "",
    expiry_date: "",
  });
  const [savingInventoryLot, setSavingInventoryLot] = useState(false);

  // Loading & error states
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [loadingForecast, setLoadingForecast] = useState(false);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const ordersRequestRef = useRef<AbortController | null>(null);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [actionMessage, setActionMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Filter states
  const [forecastSearch, setForecastSearch] = useState("");
  const [forecastUrgency, setForecastUrgency] = useState("all");
  const [suppliers, setSuppliers] = useState<{ id: number; name: string; phone: string; category: string }[]>(() => {
    try {
      const raw = typeof window !== "undefined" ? localStorage.getItem("gm_suppliers") : null;
      if (raw) return JSON.parse(raw) as { id: number; name: string; phone: string; category: string }[];
    } catch {
      // ignore
    }
    return [
      { id: 1, name: "HTX Rau Sạch Đà Lạt", phone: "0263 382 1199", category: "Rau củ hữu cơ" },
      { id: 2, name: "Trang Trại Trái Cây Miền Tây", phone: "0273 391 4455", category: "Trái cây tươi" },
      { id: 3, name: "Thực Phẩm Sạch Đồng Nai", phone: "0251 388 7766", category: "Thịt & Hải sản" },
    ];
  });
  const [supplierForm, setSupplierForm] = useState({ name: "", phone: "", category: "" });

  const saveSuppliers = (next: { id: number; name: string; phone: string; category: string }[]) => {
    setSuppliers(next);
    try {
      localStorage.setItem("gm_suppliers", JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const printRestockPO = () => {
    const needed = forecasts
      .map((row) => ({
        ...row,
        qty: Math.max(0, Math.max(row.min_stock * 2 - row.current_stock, Math.ceil(row.predicted_next_7_days) - row.current_stock)),
      }))
      .filter((row) => row.qty > 0);
    if (!needed.length) {
      notify("success", "Tồn kho hiện tại đang đủ cho dự báo 7 ngày tới.");
      return;
    }
    const win = window.open("", "_blank", "width=620,height=720");
    if (!win) return;
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rowsHtml = needed
      .map(
        (r) =>
          `<tr><td>${esc(r.product_name)}</td><td>${esc(r.category)}</td><td style="text-align:center">${r.current_stock} ${esc(r.unit)}</td><td style="text-align:center">${Math.ceil(r.predicted_next_7_days)}</td><td style="text-align:center;font-weight:700;color:#187342">+${r.qty} ${esc(r.unit)}</td></tr>`,
      )
      .join("");
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Phiếu đề xuất nhập kho AI</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#173322;font-size:13px}table{width:100%;border-collapse:collapse;margin:14px 0}th,td{border-bottom:1px solid #ddd;padding:8px 6px;text-align:left}th{background:#f3f7f1}@media print{button{display:none}}</style></head><body><h2>📋 GreenMart · Phiếu đề xuất nhập kho (Dự báo AI 7 ngày)</h2><div>Ngày lập: ${new Date().toLocaleDateString("vi-VN")} · Tổng mặt hàng cần nhập: <strong>${needed.length}</strong></div><table><thead><tr><th>Mặt hàng</th><th>Danh mục</th><th style="text-align:center">Tồn hiện tại</th><th style="text-align:center">Dự báo 7 ngày</th><th style="text-align:center">Đề xuất nhập</th></tr></thead><tbody>${rowsHtml}</tbody></table><button onclick="window.print()" style="padding:8px 14px;cursor:pointer">🖨️ In / Lưu PDF</button></body></html>`);
    win.document.close();
  };
  const [productSearch, setProductSearch] = useState("");
  const [productCategory, setProductCategory] = useState("all");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState("all");
  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState("all");

  // User management action states
  const [updatingUserId, setUpdatingUserId] = useState<number | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<number | null>(null);
  const [passwordResetUser, setPasswordResetUser] = useState<UserAccount | null>(null);
  const [newUserPassword, setNewUserPassword] = useState("");
  const [confirmUserPassword, setConfirmUserPassword] = useState("");
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [showConfirmUserPassword, setShowConfirmUserPassword] = useState(false);
  const [passwordResetError, setPasswordResetError] = useState("");
  const [showCreateUserModal, setShowCreateUserModal] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [createUserError, setCreateUserError] = useState("");
  const [createUserForm, setCreateUserForm] = useState({
    full_name: "",
    email: "",
    phone: "",
    password: "",
    role: "customer",
  });
  const [savingUserPassword, setSavingUserPassword] = useState(false);

  // Admin Forgot Password via Gmail states
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotStep, setForgotStep] = useState<1 | 2>(1);
  const [adminForgotEmail, setAdminForgotEmail] = useState("");
  const [adminResetCode, setAdminResetCode] = useState("");
  const [adminNewPassword, setAdminNewPassword] = useState("");
  const [adminForgotError, setAdminForgotError] = useState("");
  const [adminForgotSuccess, setAdminForgotSuccess] = useState("");
  const [adminForgotLoading, setAdminForgotLoading] = useState(false);

  // Modals state
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [restockingProduct, setRestockingProduct] = useState<{ id: number; name: string; quantity: number } | null>(null);
  const [cancelOrderTarget, setCancelOrderTarget] = useState<OrderOut | null>(null);
  const [cancelOrderReason, setCancelOrderReason] = useState("");
  const [disposeLotTarget, setDisposeLotTarget] = useState<InventoryLot | null>(null);
  const [disposeLotQty, setDisposeLotQty] = useState(1);
  const [disposeLotReason, setDisposeLotReason] = useState("Hàng hư hỏng");
  const [editLotTarget, setEditLotTarget] = useState<InventoryLot | null>(null);
  const [editLotCode, setEditLotCode] = useState("");
  const [editLotExpiry, setEditLotExpiry] = useState("");
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // Form states for Create/Edit
  const [formData, setFormData] = useState({
    name: "",
    category: "Rau củ",
    unit: "kg",
    price: 30000,
    discount_percent: 0,
    stock: 20,
    min_stock: 10,
    origin: "Đà Lạt",
    description: "",
    emoji: "🥬",
    is_active: 1,
    cost_price: 0,
    supplier: "",
  });

  // Restore a saved session only after confirming its current database role.
  useEffect(() => {
    const savedToken = localStorage.getItem("gm_admin_token") || localStorage.getItem("gm_token");
    if (!savedToken) return;

    let active = true;
    const restoreSession = async () => {
      try {
        const res = await smartFetch("/auth/me", {
          headers: { Authorization: `Bearer ${savedToken}` },
        });
        if (!res.ok) {
          localStorage.removeItem("gm_admin_token");
          localStorage.removeItem("gm_admin_user");
          localStorage.removeItem("gm_admin_role");
          localStorage.removeItem("gm_admin_display_name");
          localStorage.removeItem("gm_token");
          localStorage.removeItem("gm_user");
          if (active) setLoginError("Phiên đăng nhập không còn quyền quản trị. Vui lòng đăng nhập lại.");
          return;
        }

        const user: UserAccount = await res.json();
        if (!["admin", "staff"].includes(user.role)) {
          localStorage.removeItem("gm_admin_token");
          localStorage.removeItem("gm_admin_user");
          localStorage.removeItem("gm_admin_role");
          localStorage.removeItem("gm_admin_display_name");
          if (active && user.role === "customer") {
            localStorage.setItem("gm_token", savedToken);
            localStorage.setItem("gm_user", JSON.stringify(user));
            router.replace("/");
          } else if (active) {
            setLoginError("Không thể xác định quyền truy cập cho tài khoản này.");
          }
          return;
        }

        if (!active) return;
        const name = user.full_name || user.username;
        setToken(savedToken);
        setUsername(user.username);
        setDisplayName(name);
        setUserRole(user.role);
        localStorage.setItem("gm_admin_user", user.username);
        localStorage.setItem("gm_admin_role", user.role);
        localStorage.setItem("gm_admin_display_name", name);
        localStorage.setItem("gm_token", savedToken);
        localStorage.setItem("gm_user", JSON.stringify(user));
      } catch (err: unknown) {
        if (active) {
          setLoginError(err instanceof Error ? err.message : "Không thể xác thực phiên đăng nhập.");
        }
      }
    };

    void restoreSession();
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => subscribeToAuthChanges((session) => {
    if (!session) {
      setToken(null);
      setUsername("");
      setDisplayName("");
      setUserRole("customer");
      setOrders([]);
      setUsers([]);
      setProducts([]);
      setLoginError("");
      return;
    }

    if (!["admin", "staff"].includes(session.user.role)) {
      setToken(null);
      setUsername("");
      setDisplayName("");
      setUserRole("customer");
      router.replace("/");
      return;
    }

    setToken(session.token);
    setUsername(session.user.username);
    setDisplayName(session.user.full_name || session.user.username);
    setUserRole(session.user.role);
    setLoginError("");
  }), [router]);

  const notify = (type: "success" | "error", text: string) => {
    setActionMessage({ type, text });
    setTimeout(() => setActionMessage(null), 4500);
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError("");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);

    try {
      const res = await smartFetch("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          username: loginUsername.trim(),
          password: loginPassword,
        }),
      });
      clearTimeout(timer);

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || "Đăng nhập thất bại");
      }

      const data = await res.json();
      if (!data.user) {
        throw new Error("Không thể xác định tài khoản đăng nhập.");
      }
      if (data.user.role === "customer") {
        localStorage.removeItem("gm_admin_token");
        localStorage.removeItem("gm_admin_user");
        localStorage.removeItem("gm_admin_role");
        localStorage.removeItem("gm_admin_display_name");
        localStorage.setItem("gm_token", data.token);
        localStorage.setItem("gm_user", JSON.stringify(data.user));
        router.push("/");
        return;
      }
      if (!["admin", "staff"].includes(data.user.role)) {
        throw new Error("Không thể xác định quyền truy cập cho tài khoản này.");
      }
      const currentUsername = data.user.username;
      const adminName = data.user.full_name || currentUsername;
      const currentRole = data.user.role;
      setRecentAccounts(rememberAccount(loginUsername));
      localStorage.setItem("gm_admin_token", data.token);
      localStorage.setItem("gm_admin_user", currentUsername);
      localStorage.setItem("gm_admin_role", currentRole);
      localStorage.setItem("gm_admin_display_name", adminName);
      localStorage.setItem("gm_token", data.token);
      localStorage.setItem("gm_user", JSON.stringify(data.user));
      setToken(data.token);
      setUsername(currentUsername);
      setDisplayName(adminName);
      setUserRole(currentRole);
      notify(
        "success",
        `Xin chào ${currentRole === "admin" ? "Quản trị viên" : "Nhân viên"} ${adminName}!`
      );
    } catch (err: unknown) {
      clearTimeout(timer);
      const msg = err instanceof Error ? err.message : "Đăng nhập thất bại";
      setLoginError(
        msg.includes("abort") || msg.includes("Failed to fetch")
          ? `Chưa kết nối được với API tại ${apiUrl}. Hãy đảm bảo server backend đang chạy (uvicorn app.main:app).`
          : msg
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const handleAdminSendCode = async (e: FormEvent) => {
    e.preventDefault();
    setAdminForgotLoading(true);
    setAdminForgotError("");
    setAdminForgotSuccess("");

    try {
      const res = await smartFetch("/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: adminForgotEmail.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || "Không thể gửi yêu cầu");
      }
      const data = await res.json();
      if (data.sent !== true) {
        throw new Error("Hệ thống chưa xác nhận gửi email. Vui lòng thử lại sau.");
      }
      setAdminForgotSuccess(data.message);
      setForgotStep(2);
    } catch (err: unknown) {
      setAdminForgotError(err instanceof Error ? err.message : "Lỗi gửi mã xác nhận");
    } finally {
      setAdminForgotLoading(false);
    }
  };

  const handleAdminResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setAdminForgotLoading(true);
    setAdminForgotError("");
    setAdminForgotSuccess("");

    try {
      const res = await smartFetch("/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: adminForgotEmail.trim(),
          code: adminResetCode.trim(),
          new_password: adminNewPassword,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || "Đặt lại mật khẩu thất bại");
      }
      const data = await res.json();
      notify("success", data.message || "Đặt lại mật khẩu thành công! Bạn có thể đăng nhập ngay.");
      setLoginPassword("");
      setLoginUsername("");
      setAdminResetCode("");
      setAdminNewPassword("");
      setShowForgotModal(false);
    } catch (err: unknown) {
      setAdminForgotError(err instanceof Error ? err.message : "Đặt lại mật khẩu thất bại");
    } finally {
      setAdminForgotLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem("gm_admin_token");
    localStorage.removeItem("gm_admin_user");
    localStorage.removeItem("gm_admin_role");
    localStorage.removeItem("gm_admin_display_name");
    localStorage.removeItem("gm_token");
    localStorage.removeItem("gm_user");
    setToken(null);
    setUsername("");
    setDisplayName("");
    setUserRole("customer");
  };

  const fetchProducts = async () => {
    setLoadingProducts(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await smartFetch("/products", {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        setProducts(data);
      }
    } catch {
      clearTimeout(timer);
      notify("error", "Không thể kết nối API Backend. Kiểm tra backend đang chạy.");
    } finally {
      setLoadingProducts(false);
    }
  };

  const fetchForecast = async () => {
    if (!token) return;
    setLoadingForecast(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const [res, evalRes] = await Promise.all([
        smartFetch("/forecast", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        }),
        smartFetch("/forecast/evaluation", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        }),
      ]);
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        setForecasts(data);
      } else if (res.status === 401 || (res.status === 403 && userRole === "admin")) {
        handleLogout();
      }
      if (evalRes.ok) {
        setForecastEval(await evalRes.json() as ForecastEvaluation);
      }
    } catch {
      clearTimeout(timer);
      notify("error", "Dự báo AI phản hồi chậm hoặc chưa sẵn sàng. Thử lại sau ít giây.");
    } finally {
      setLoadingForecast(false);
    }
  };

  const fetchOrders = async (
    page = orderPage,
    searchValue = orderSearch,
    statusValue = orderStatusFilter,
  ) => {
    if (!token) return;
    ordersRequestRef.current?.abort();
    const controller = new AbortController();
    ordersRequestRef.current = controller;
    setLoadingOrders(true);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 4000);
    try {
      const params = new URLSearchParams({ limit: "30", offset: String(page * 30) });
      if (searchValue.trim()) params.set("q", searchValue.trim());
      if (statusValue !== "all") params.set("status", statusValue);
      const res = await smartFetch(`/orders?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        setOrders(data);
        setOrderPage(page);
        setHasMoreOrders(res.headers.get("X-Has-More") === "true");
      }
    } catch (error: unknown) {
      clearTimeout(timer);
      const aborted = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
      if (ordersRequestRef.current === controller && (!aborted || timedOut)) {
        notify("error", "Không thể tải lịch sử đơn hàng.");
      }
    } finally {
      if (ordersRequestRef.current === controller) {
        ordersRequestRef.current = null;
        setLoadingOrders(false);
      }
    }
  };

  const fetchUsers = async () => {
    if (!token || userRole !== "admin") return;
    setLoadingUsers(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await smartFetch("/auth/users", {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        setUsers(data);
      } else if (res.status === 401 || res.status === 403) {
        handleLogout();
      }
    } catch {
      clearTimeout(timer);
    } finally {
      setLoadingUsers(false);
    }
  };

  const fetchPromotion = async () => {
    try {
      const response = await smartFetch("/promotions/current");
      if (!response.ok) throw new Error(await responseError(response));
      const campaign = await response.json() as PromotionCampaign;
      setPromotionCampaign(campaign);
      setPromotionForm({
        starts_on: campaign.starts_on,
        last_day: campaign.last_day,
        max_discount_percent: campaign.max_discount_percent,
        is_active: campaign.is_active ?? campaign.active ?? true,
        excluded_product_ids: campaign.excluded_product_ids ?? [],
      });
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không tải được lịch khuyến mãi.");
    }
  };

  const fetchOperations = async () => {
    if (!token) return;
    void fetchPromotion();
    try {
      const [alertsResponse, couponsResponse, permissionsResponse, lotsResponse, reconciliationResponse, profitResponse, auditResponse] = await Promise.all([
        smartFetch("/inventory/alerts", { headers: { Authorization: `Bearer ${token}` } }),
        ["admin", "staff"].includes(userRole)
          ? smartFetch("/coupons", { headers: { Authorization: `Bearer ${token}` } })
          : Promise.resolve(null),
        smartFetch("/auth/permissions", { headers: { Authorization: `Bearer ${token}` } }),
          smartFetch("/inventory/lots", { headers: { Authorization: `Bearer ${token}` } }),
        smartFetch("/payments/reconciliation", { headers: { Authorization: `Bearer ${token}` } }),
        smartFetch(
          reportStartDate && reportEndDate
            ? `/reports/profit?${new URLSearchParams({
                start_date: `${reportStartDate}T00:00:00`,
                end_date: `${reportEndDate}T00:00:00`,
              })}`
            : "/reports/profit",
          { headers: { Authorization: `Bearer ${token}` } },
        ),
        userRole === "admin"
          ? smartFetch("/admin/audit?limit=100", { headers: { Authorization: `Bearer ${token}` } })
          : Promise.resolve(null),
      ]);
      if (!alertsResponse.ok) throw new Error("Không tải được cảnh báo tồn kho.");
      setInventoryAlerts(await alertsResponse.json());
      const [expiringResponse, adjustmentsResponse] = await Promise.all([
        smartFetch("/inventory/lots/expiring?days=30", {
          headers: { Authorization: `Bearer ${token}` },
        }),
        smartFetch("/inventory/adjustments?limit=30", {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      if (expiringResponse.ok) setExpiringLots(await expiringResponse.json());
      if (lotsResponse.ok) setInventoryLots(await lotsResponse.json());
      if (reconciliationResponse.ok) setReconciliationRows(await reconciliationResponse.json());
      if (profitResponse.ok) setProfitReport(await profitResponse.json());
      if (auditResponse?.ok) setAuditRows(await auditResponse.json());
      if (adjustmentsResponse.ok) {
        setInventoryAdjustments(await adjustmentsResponse.json());
      }
      if (couponsResponse?.ok) setCoupons(await couponsResponse.json());
      if (permissionsResponse.ok) {
        const result = await permissionsResponse.json();
        setRolePermissions(result.permissions);
        setPrimaryAdminUsername(result.primary_admin_username);
      }
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không tải được dữ liệu vận hành.");
    }
  };

  const savePromotion = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || userRole !== "admin") return;
    setSavingPromotion(true);
    try {
      const response = await smartFetch("/promotions/current", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(promotionForm),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const campaign = await response.json() as PromotionCampaign;
      setPromotionCampaign(campaign);
      setPromotionForm({
        starts_on: campaign.starts_on,
        last_day: campaign.last_day,
        max_discount_percent: campaign.max_discount_percent,
        is_active: campaign.is_active ?? campaign.active ?? true,
        excluded_product_ids: campaign.excluded_product_ids ?? [],
      });
      notify("success", "Đã cập nhật lịch ưu đãi theo ngày.");
      await fetchProducts();
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không cập nhật được chương trình ưu đãi.");
    } finally {
      setSavingPromotion(false);
    }
  };

  const fetchSalesReport = async () => {
    if (!token || !reportStartDate || !reportEndDate) return;
    const params = new URLSearchParams({
      start_date: `${reportStartDate}T00:00:00`,
      end_date: `${reportEndDate}T00:00:00`,
    });
    try {
      const [salesRes, profitRes] = await Promise.all([
        smartFetch(`/reports/sales?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        userRole === "admin"
          ? smartFetch(`/reports/profit?${params}`, {
              headers: { Authorization: `Bearer ${token}` },
            })
          : Promise.resolve(null),
      ]);
      if (!salesRes.ok) throw new Error(await responseError(salesRes));
      setSalesReport(await salesRes.json());
      if (profitRes?.ok) setProfitReport(await profitRes.json());
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không tải được báo cáo doanh thu.");
    }
  };

  const fetchOverview = async () => {
    if (!token) return;
    try {
      const response = await smartFetch("/reports/overview", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      setOverview(await response.json() as DashboardOverview);
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không tải được số liệu tổng quan.");
    }
  };

  const exportReport = async (type: "sales" | "inventory" | "orders") => {
    if (!token) return;
    const query = type === "sales"
      ? `?${new URLSearchParams({
          start_date: `${reportStartDate}T00:00:00`,
          end_date: `${reportEndDate}T00:00:00`,
        })}`
      : "";
    try {
      const response = await smartFetch(`/reports/${type}.csv${query}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = type === "sales" ? "greenmart-sales.csv" : type === "inventory" ? "greenmart-inventory.csv" : "greenmart-orders.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không xuất được báo cáo.");
    }
  };

  const applyNearExpiryFlashSale = () => {
    if (!token || userRole !== "admin") return;
    setConfirmDialog({
      title: "⚡ Xả hàng cận date (FEFO Flash-Sale)",
      message: "Tự động bật giảm giá 25% cho các sản phẩm đang có lô hàng sắp hết hạn trong 7 ngày tới?",
      confirmLabel: "Áp dụng giảm 25%",
      onConfirm: async () => {
        try {
          const response = await smartFetch("/inventory/lots/near-expiry-discount?days=7&discount_percent=25", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) throw new Error(await responseError(response));
          const result = await response.json() as { updated_count: number };
          notify(
            "success",
            result.updated_count > 0
              ? `Đã bật giảm giá 25% cho ${result.updated_count} sản phẩm cận date.`
              : "Không có sản phẩm cận date nào cần cập nhật thêm giảm giá.",
          );
          await Promise.all([fetchOperations(), loadAllData()]);
        } catch (error: unknown) {
          notify("error", error instanceof Error ? error.message : "Không áp dụng được giảm giá cận date.");
        }
      },
    });
  };

  const downloadBackup = async () => {
    if (!token || userRole !== "admin") return;
    try {
      const response = await smartFetch("/admin/backup", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `greenmart-backup-${localDateInputValue()}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify("success", "Đã tải file sao lưu hệ thống.");
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không thể sao lưu dữ liệu.");
    }
  };

  const receiveInventoryLot = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !inventoryLotForm.product_id) return;
    setSavingInventoryLot(true);
    try {
      const response = await smartFetch("/inventory/lots", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...inventoryLotForm,
          product_id: Number(inventoryLotForm.product_id),
          expiry_date: inventoryLotForm.expiry_date || null,
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      notify("success", "Đã nhập lô hàng và cập nhật tồn kho.");
      setInventoryLotForm({
        product_id: "",
        quantity: 1,
        lot_code: "",
        expiry_date: "",
      });
      await Promise.all([fetchOperations(), loadAllData()]);
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không nhập được lô hàng.");
    } finally {
      setSavingInventoryLot(false);
    }
  };

  const disposeInventoryLot = (lot: InventoryLot) => {
    if (!token || lot.quantity_remaining <= 0) return;
    setDisposeLotTarget(lot);
    setDisposeLotQty(lot.quantity_remaining);
    setDisposeLotReason("Hàng hư hỏng");
  };

  const submitDisposeLot = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !disposeLotTarget) return;
    if (!Number.isInteger(disposeLotQty) || disposeLotQty <= 0 || disposeLotQty > disposeLotTarget.quantity_remaining) {
      notify("error", `Số lượng phải từ 1 đến ${disposeLotTarget.quantity_remaining}.`);
      return;
    }
    if (disposeLotReason.trim().length < 2) {
      notify("error", "Lý do loại bỏ cần có ít nhất 2 ký tự.");
      return;
    }
    try {
      const response = await smartFetch(`/inventory/lots/${disposeLotTarget.id}/dispose`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          quantity: disposeLotQty,
          reason: disposeLotReason.trim(),
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      notify("success", `Đã loại bỏ lô hàng ${disposeLotTarget.lot_code || `#${disposeLotTarget.id}`}.`);
      setDisposeLotTarget(null);
      await Promise.all([fetchOperations(), loadAllData()]);
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không thể loại bỏ lô hàng.");
    }
  };

  const editInventoryLot = (lot: InventoryLot) => {
    if (!token) return;
    setEditLotTarget(lot);
    setEditLotCode(lot.lot_code || "");
    setEditLotExpiry(lot.expiry_date || "");
  };

  const submitEditLot = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !editLotTarget) return;
    try {
      const response = await smartFetch(`/inventory/lots/${editLotTarget.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          lot_code: editLotCode.trim(),
          expiry_date: editLotExpiry.trim() || null,
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      notify("success", "Đã cập nhật thông tin lô hàng.");
      setEditLotTarget(null);
      await Promise.all([fetchOperations(), loadAllData()]);
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không thể cập nhật lô hàng.");
    }
  };

  const markPaymentRefunded = (orderId: number) => {
    if (!token) return;
    setConfirmDialog({
      title: `💸 Xác nhận hoàn tiền đơn #${orderId}`,
      message: `Xác nhận đã hoàn tiền cho đơn hàng #${orderId}?`,
      confirmLabel: "Xác nhận hoàn tiền",
      onConfirm: async () => {
        try {
          const response = await smartFetch(`/payments/orders/${orderId}/refund`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) throw new Error(await responseError(response));
          notify("success", `Đã đánh dấu hoàn tiền đơn #${orderId}.`);
          await Promise.all([fetchOperations(), fetchOrders()]);
        } catch (error: unknown) {
          notify("error", error instanceof Error ? error.message : "Không thể cập nhật hoàn tiền.");
        }
      },
    });
  };

  const printOrderReceipt = (order: OrderOut) => {
    const win = window.open("", "_blank", "width=460,height=640");
    if (!win) return;
    const esc = (v: string) =>
      v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rowsHtml = order.items
      .map(
        (it) =>
          `<tr><td>${esc(it.product_name)}</td><td style="text-align:center">${it.quantity} ${esc(it.unit)}</td><td style="text-align:right">${formatPrice(it.unit_price * it.quantity)}</td></tr>`,
      )
      .join("");
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Phiếu giao hàng #${order.id}</title><style>body{font-family:Arial,sans-serif;padding:20px;color:#173322;font-size:13px}h2{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left}.tot{font-size:15px;font-weight:700;text-align:right;margin-top:8px}@media print{button{display:none}}</style></head><body><h2>🌱 GreenMart · Phiếu giao hàng #${order.id}</h2><div>Ngày đặt: ${esc(formatDate(order.created_at))}</div><hr/><div><strong>Khách hàng:</strong> ${esc(order.customer_name)}</div><div><strong>SĐT:</strong> ${esc(order.customer_phone)}</div><div><strong>Địa chỉ:</strong> ${esc(order.delivery_address || "Tại quầy")}</div><div><strong>Thanh toán:</strong> ${order.payment_status === "paid" ? "Đã thanh toán QR SePay" : "Chưa thanh toán"}</div><table><thead><tr><th>Mặt hàng</th><th style="text-align:center">SL</th><th style="text-align:right">Thành tiền</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="tot">Tổng cộng: ${formatPrice(order.total)}</div><p style="margin-top:18px;font-size:11px;color:#666">Cảm ơn quý khách đã mua sắm tại GreenMart!</p><button onclick="window.print()" style="padding:8px 14px;cursor:pointer">🖨️ In phiếu</button></body></html>`);
    win.document.close();
  };

  const deleteInventoryLot = (lot: InventoryLot) => {
    if (!token) return;
    const remaining = lot.quantity_remaining;
    const message = remaining > 0
      ? `Xóa lô ${lot.lot_code || `#${lot.id}`} (${lot.product_name}) và trừ ${remaining} sản phẩm khỏi tồn kho?`
      : `Xóa lô ${lot.lot_code || `#${lot.id}`} (${lot.product_name}) khỏi danh sách?`;
    setConfirmDialog({
      title: "🗑️ Xóa lô hàng",
      message,
      confirmLabel: "Xác nhận xóa",
      danger: true,
      onConfirm: async () => {
        try {
          const response = await smartFetch(`/inventory/lots/${lot.id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) throw new Error(await responseError(response));
          notify("success", "Đã xóa lô hàng.");
          await Promise.all([fetchOperations(), loadAllData()]);
        } catch (error: unknown) {
          notify("error", error instanceof Error ? error.message : "Không thể xóa lô hàng.");
        }
      },
    });
  };

  const updateOrderStatus = async (order: OrderOut, status: string, explicitReason?: string) => {
    if (!token) return;
    const reason = (explicitReason ?? "").trim();
    if (status === "cancelled" && !reason) {
      setCancelOrderTarget(order);
      setCancelOrderReason("");
      return;
    }
    try {
      const response = await smartFetch(`/orders/${order.id}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status, reason }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      notify("success", `Đã cập nhật trạng thái đơn #${order.id}.`);
      await Promise.all([fetchOrders(), fetchOverview()]);
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không cập nhật được trạng thái đơn.");
    }
  };

  const createCoupon = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !["admin", "staff"].includes(userRole)) return;
    try {
      const response = await smartFetch(editingCouponId ? `/coupons/${editingCouponId}` : "/coupons", {
        method: editingCouponId ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...couponForm,
          product_id: couponForm.product_id ? Number(couponForm.product_id) : null,
          max_discount: couponForm.max_discount ? Number(couponForm.max_discount) : null,
          usage_limit: couponForm.usage_limit ? Number(couponForm.usage_limit) : null,
          starts_at: couponForm.starts_at || null,
          ends_at: couponForm.ends_at || null,
          is_active: couponForm.is_active,
        }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setCouponForm({
        code: "",
        product_id: "",
        discount_type: "percent",
        value: 10,
        min_order: 0,
        max_discount: "",
        usage_limit: "",
        starts_at: "",
        ends_at: "",
        is_active: 1,
      });
      setEditingCouponId(null);
      notify("success", editingCouponId ? "Đã cập nhật mã giảm giá." : "Đã tạo mã giảm giá.");
      fetchOperations();
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không tạo được mã giảm giá.");
    }
  };

  const toggleCouponStatus = async (coupon: Coupon) => {
    if (!token) return;
    try {
      const response = await smartFetch(`/coupons/${coupon.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ is_active: coupon.is_active ? 0 : 1 }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      notify("success", coupon.is_active ? `Đã tắt mã ${coupon.code}.` : `Đã bật lại mã ${coupon.code}.`);
      fetchOperations();
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không đổi được trạng thái mã.");
    }
  };

  const editCoupon = (coupon: Coupon) => {
    setEditingCouponId(coupon.id);
    setCouponForm({
      code: coupon.code,
      product_id: coupon.product_id ? String(coupon.product_id) : "",
      discount_type: coupon.discount_type,
      value: coupon.value,
      min_order: coupon.min_order,
      max_discount: coupon.max_discount == null ? "" : String(coupon.max_discount),
      usage_limit: coupon.usage_limit == null ? "" : String(coupon.usage_limit),
      starts_at: dateTimeInputValue(coupon.starts_at),
      ends_at: dateTimeInputValue(coupon.ends_at),
      is_active: coupon.is_active,
    });
  };

  const cancelCouponEdit = () => {
    setEditingCouponId(null);
    setCouponForm({
      code: "",
      product_id: "",
      discount_type: "percent",
      value: 10,
      min_order: 0,
      max_discount: "",
      usage_limit: "",
      starts_at: "",
      ends_at: "",
      is_active: 1,
    });
  };

  const loadAllData = () => {
    fetchProducts();
    fetchForecast();
    fetchOrders();
    fetchOverview();
    fetchOperations();
    fetchSalesReport();
    if (userRole === "admin") fetchUsers();
  };

  // Keep the dashboard data in sync with the authenticated role.
  useEffect(() => {
    if (!token) return;
    const timer = window.setTimeout(loadAllData, 0);
    return () => window.clearTimeout(timer);
    // These handlers are intentionally invoked only when the token or role changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, userRole]);

  const refreshSupportUnread = () => {
    if (!token || !["admin", "staff"].includes(userRole)) return;
    void smartFetch("/support/unread-count", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json() as { messages?: number };
        setSupportUnread(data.messages ?? 0);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!token || !["admin", "staff"].includes(userRole)) return;
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      refreshSupportUnread();
    };
    const initial = window.setTimeout(tick, 0);
    const interval = window.setInterval(tick, 10000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, userRole]);

  const handleUpdateRole = async (userId: number, newRole: string, targetName: string) => {
    if (!token) return;
    setUpdatingUserId(userId);
    try {
      const res = await smartFetch(`/auth/users/${userId}/role`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ role: newRole }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Cập nhật phân quyền thất bại");
      }
      const updatedUser = await res.json();
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, role: updatedUser.role } : u))
      );
      const roleMap: Record<string, string> = {
        admin: "Quản trị viên (Admin)",
        staff: "Nhân viên (Staff)",
        customer: "Khách hàng (Customer)",
      };
      notify(
        "success",
        `Đã phân quyền cho "${targetName}" thành "${roleMap[newRole] || newRole}"!`
      );
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Cập nhật quyền thất bại");
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleCreateUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) return;
    setCreatingUser(true);
    setCreateUserError("");
    try {
      const res = await smartFetch("/auth/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(createUserForm),
      });
      if (!res.ok) {
        throw new Error(await responseError(res));
      }
      const created = await res.json() as UserAccount;
      setUsers((prev) => [created, ...prev]);
      setShowCreateUserModal(false);
      setCreateUserForm({ full_name: "", email: "", phone: "", password: "", role: "customer" });
      notify("success", `Đã tạo tài khoản "${created.full_name || created.username}" thành công.`);
    } catch (error: unknown) {
      setCreateUserError(error instanceof Error ? error.message : "Không thể tạo tài khoản.");
    } finally {
      setCreatingUser(false);
    }
  };

  const handleUpdateUserStatus = async (u: UserAccount) => {
    if (!token) return;
    const isActive = u.is_active !== false;
    let reason = "";
    if (isActive) {
      reason = window.prompt("Lý do khóa tài khoản:")?.trim() || "";
      if (!reason) {
        notify("error", "Cần nhập lý do khóa tài khoản.");
        return;
      }
    }
    try {
      const response = await smartFetch(`/auth/users/${u.id}/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ is_active: !isActive, reason }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updated = await response.json() as UserAccount;
      setUsers((prev) => prev.map((item) => item.id === u.id ? { ...item, is_active: updated.is_active } : item));
      notify("success", isActive ? "Đã khóa tài khoản." : "Đã mở khóa tài khoản.");
    } catch (error: unknown) {
      notify("error", error instanceof Error ? error.message : "Không thể cập nhật trạng thái tài khoản.");
    }
  };

  const handleResetUserPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token || !passwordResetUser) return;
    if (newUserPassword !== confirmUserPassword) {
      setPasswordResetError("Mật khẩu xác nhận không khớp.");
      return;
    }

    setSavingUserPassword(true);
    setPasswordResetError("");
    try {
      const res = await smartFetch(`/auth/users/${passwordResetUser.id}/password`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ password: newUserPassword }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Không thể đặt lại mật khẩu");
      }

      const data = await res.json();
      notify("success", data.message || "Đã đặt lại mật khẩu tài khoản.");
      setPasswordResetUser(null);
      setNewUserPassword("");
      setConfirmUserPassword("");
      setShowNewUserPassword(false);
      setShowConfirmUserPassword(false);
    } catch (err: unknown) {
      setPasswordResetError(err instanceof Error ? err.message : "Không thể đặt lại mật khẩu.");
    } finally {
      setSavingUserPassword(false);
    }
  };

  const handleDeleteUser = async (u: UserAccount) => {
    if (!token) return;
    if (u.username === username || (u.role === "admin" && u.username === primaryAdminUsername)) {
      notify("error", "Không thể xóa tài khoản của chính bạn hoặc Quản trị viên hệ thống!");
      return;
    }
    const displayName = u.full_name || u.username;
    const confirmed = window.confirm(
      `Bạn có chắc chắn muốn xóa tài khoản "${displayName}" (${u.email}) không?\n\nLưu ý: Các đơn hàng trước đó của tài khoản này vẫn được lưu trữ an toàn.`
    );
    if (!confirmed) return;

    setDeletingUserId(u.id);
    try {
      const res = await smartFetch(`/auth/users/${u.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Xóa tài khoản thất bại");
      }
      setUsers((prev) => prev.filter((item) => item.id !== u.id));
      notify("success", `Đã xóa tài khoản "${displayName}" thành công!`);
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Xóa tài khoản thất bại");
    } finally {
      setDeletingUserId(null);
    }
  };

  // Create Product
  const handleCreateProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;

    try {
      const res = await smartFetch("/products", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(formData),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Không thể tạo mặt hàng");
      }

      notify("success", `Đã thêm mặt hàng "${formData.name}" thành công!`);
      setShowAddModal(false);
      resetFormData();
      loadAllData();
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Lỗi khi tạo mặt hàng");
    }
  };

  // Update Product
  const handleUpdateProduct = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !editingProduct) return;

    try {
      const res = await smartFetch(`/products/${editingProduct.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(formData),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Không thể cập nhật mặt hàng");
      }

      notify("success", `Đã cập nhật mặt hàng "${formData.name}"!`);
      setEditingProduct(null);
      resetFormData();
      loadAllData();
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Lỗi khi cập nhật");
    }
  };

  // Quick Restock Single Product
  const handleQuickRestock = async () => {
    if (!token || !restockingProduct || restockingProduct.quantity <= 0) return;

    try {
      const res = await smartFetch(`/products/${restockingProduct.id}/restock`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ quantity: restockingProduct.quantity }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Lỗi nhập kho");
      }

      notify("success", `Đã nhập thêm ${restockingProduct.quantity} cho "${restockingProduct.name}"!`);
      setRestockingProduct(null);
      loadAllData();
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Không thể nhập kho");
    }
  };

  // Batch Restock based on AI recommendations
  const handleBatchRestockUrgent = async () => {
    if (!token) return;
    const urgentItems = forecasts
      .filter((f) => f.urgency === "cao" && f.suggested_restock > 0)
      .map((f) => ({ product_id: f.product_id, quantity: f.suggested_restock }));

    if (urgentItems.length === 0) {
      notify("success", "Hiện không có mặt hàng nào thuộc diện khẩn cấp cần nhập!");
      return;
    }

    if (!confirm(`Xác nhận nhập bổ sung cho ${urgentItems.length} mặt hàng khẩn cấp theo đề xuất của AI XGBoost?`)) {
      return;
    }

    try {
      const res = await smartFetch("/products/batch-restock", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ items: urgentItems }),
      });

      if (!res.ok) {
        throw new Error("Lỗi khi nhập kho đồng loạt");
      }

      const data = await res.json();
      notify("success", `Đã nhập hàng thành công cho ${data.updated} mặt hàng theo khuyến nghị AI!`);
      loadAllData();
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Lỗi batch restock");
    }
  };

  // Delete or Deactivate Product
  const handleDeleteProduct = async (product: Product) => {
    if (!token) return;
    const confirmed = confirm(
      `Bạn có chắc chắn muốn xóa hoặc ngừng bán mặt hàng "${product.name}"?`
    );
    if (!confirmed) return;

    try {
      const res = await smartFetch(`/products/${product.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Không thể xóa mặt hàng");
      }

      const data = await res.json();
      notify("success", data.message || `Đã xử lý mặt hàng "${product.name}"`);
      loadAllData();
    } catch (err: unknown) {
      notify("error", err instanceof Error ? err.message : "Lỗi thao tác");
    }
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setFormData({
      name: p.name,
      category: p.category,
      unit: p.unit,
      price: p.price,
      discount_percent: p.discount_percent ?? 0,
      stock: p.stock,
      min_stock: p.min_stock,
      origin: p.origin,
      description: p.description,
      emoji: p.emoji,
      is_active: p.is_active,
      cost_price: p.cost_price ?? 0,
      supplier: p.supplier ?? "",
    });
  };

  const resetFormData = () => {
    setFormData({
      name: "",
      category: "Rau củ",
      unit: "kg",
      price: 30000,
      discount_percent: 0,
      stock: 20,
      min_stock: 10,
      origin: "Đà Lạt",
      description: "",
      emoji: "🥬",
      is_active: 1,
      cost_price: 0,
      supplier: "",
    });
  };

  // KPI Calculations
  const stats = useMemo(() => {
    const totalActiveProducts = products.filter((p) => p.is_active).length;
    const urgentCount = forecasts.filter((f) => f.urgency === "cao").length;
    const totalSuggestedRestock = forecasts.reduce((acc, f) => acc + f.suggested_restock, 0);
    return {
      activeProducts: totalActiveProducts,
      totalProducts: products.length,
      urgentCount,
      totalSuggestedRestock,
      totalRevenue: overview?.total_revenue ?? 0,
      totalOrders: overview?.total_orders ?? 0,
    };
  }, [products, forecasts, overview]);

  // Filtered Forecasts
  const filteredForecasts = useMemo(() => {
    const query = normalizeSearchText(forecastSearch);
    return forecasts.filter((f) => {
      const matchesSearch =
        !query ||
        normalizeSearchText(`${f.product_name} ${f.category}`).includes(query);
      const matchesUrgency =
        forecastUrgency === "all" || f.urgency === forecastUrgency;
      return matchesSearch && matchesUrgency;
    });
  }, [forecasts, forecastSearch, forecastUrgency]);

  // Filtered Products
  const filteredProducts = useMemo(() => {
    const query = normalizeSearchText(productSearch);
    return products.filter((p) => {
      const matchesSearch =
        !query ||
        normalizeSearchText(`${p.name} ${p.category} ${p.origin}`).includes(query);
      const matchesCategory =
        productCategory === "all" || p.category === productCategory;
      return matchesSearch && matchesCategory;
    });
  }, [products, productSearch, productCategory]);

  // Filtered Orders
  const filteredOrders = useMemo(() => {
    const query = orderSearch.trim().toLowerCase();
    return orders.filter((o) => {
      const matchesSearch =
        !query ||
        o.id.toString().includes(query) ||
        o.customer_name.toLowerCase().includes(query) ||
        o.customer_phone.includes(query);
      const matchesStatus =
        orderStatusFilter === "all" || o.status === orderStatusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [orders, orderSearch, orderStatusFilter]);

  // Filtered Users
  const filteredUsers = useMemo(() => {
    const query = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const matchesSearch =
        !query ||
        `${u.full_name} ${u.username} ${u.email} ${u.phone}`.toLowerCase().includes(query);
      const matchesRole =
        userRoleFilter === "all" || u.role === userRoleFilter;
      return matchesSearch && matchesRole;
    });
  }, [users, userSearch, userRoleFilter]);

  // User Stats Breakdown
  const userStats = useMemo(() => {
    return {
      total: users.length,
      admin: users.filter((u) => u.role === "admin").length,
      staff: users.filter((u) => u.role === "staff").length,
      customer: users.filter((u) => u.role === "customer").length,
    };
  }, [users]);

  // If not logged in, show Login Screen
  if (!token) {
    return (
      <div className="admin-shell">
        <header className="admin-topbar">
          <Link href="/" className="brand">
            <span className="brand-mark">G</span>
            <span>
              <strong>greenmart</strong>
              <small>Hệ thống quản lý thực phẩm sạch</small>
            </span>
          </Link>
          <Link href="/" className="btn-sm btn-secondary">
            ← Về gian hàng khách
          </Link>
        </header>

        <div className="admin-login-wrap">
          <div className="admin-login-card">
            <div style={{ textAlign: "center", marginBottom: 24 }}>
              <span style={{ fontSize: 36 }}>🔐</span>
              <h1 style={{ fontSize: 20, margin: "10px 0 6px" }}>Đăng nhập tài khoản</h1>
              <p style={{ color: "#667268", fontSize: 13, margin: 0 }}>
                Bạn sẽ được chuyển đến giao diện phù hợp với tài khoản.
              </p>
            </div>

            {loginError && (
              <div
                style={{
                  background: "#fde8e4",
                  color: "#b72b1a",
                  padding: "10px 14px",
                  borderRadius: 6,
                  fontSize: 12,
                  marginBottom: 16,
                }}
              >
                {loginError}
              </div>
            )}

            <form onSubmit={handleLogin} autoComplete="off">
              <div className="admin-form-group">
                <label>Tài khoản</label>
                <RecentAccountInput
                  value={loginUsername}
                  recentAccounts={recentAccounts}
                  onChange={setLoginUsername}
                />
              </div>

              <div className="admin-form-group">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <label style={{ margin: 0 }}>Mật khẩu</label>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminForgotEmail(loginUsername.includes("@") ? loginUsername : "admin@gmail.com");
                      setAdminForgotError("");
                      setAdminForgotSuccess("");
                      setForgotStep(1);
                      setShowForgotModal(true);
                    }}
                    style={{
                      background: "transparent",
                      border: 0,
                      color: "#2f6848",
                      fontSize: 11,
                      cursor: "pointer",
                      fontWeight: 700,
                      padding: 0,
                    }}
                  >
                    Quên mật khẩu?
                  </button>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type={showLoginPassword ? "text" : "password"}
                    required
                    autoComplete="off"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((visible) => !visible)}
                    aria-label={showLoginPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    style={{ background: "#eef5e7", border: "1px solid #c8dfbf", borderRadius: 6, padding: "0 10px", cursor: "pointer", whiteSpace: "nowrap" }}
                  >
                    {showLoginPassword ? "🙈 Ẩn" : "👁 Hiện"}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loggingIn}
                className="primary-button"
                style={{ width: "100%", padding: 12, fontSize: 13, marginTop: 8 }}
              >
                {loggingIn ? "Đang xác thực..." : "Đăng nhập"}
              </button>
            </form>
          </div>
        </div>

        {/* Modal Forgot Password via Gmail for Admin */}
        {showForgotModal && (
          <div className="admin-modal-backdrop" onClick={() => setShowForgotModal(false)}>
            <div className="admin-modal-box" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                  {forgotStep === 1 ? "📧 Khôi phục mật khẩu Admin qua Gmail" : "🔒 Đặt lại mật khẩu Admin mới"}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowForgotModal(false)}
                  style={{ background: "transparent", border: 0, fontSize: 18, cursor: "pointer", color: "#667268" }}
                >
                  ✕
                </button>
              </div>

              {adminForgotError && (
                <div style={{ background: "#fde8e4", color: "#b72b1a", padding: "10px 14px", borderRadius: 6, fontSize: 12, marginBottom: 14 }}>
                  ⚠️ {adminForgotError}
                </div>
              )}
              {adminForgotSuccess && (
                <div style={{ background: "#eaf5e7", color: "#1f6b33", padding: "10px 14px", borderRadius: 6, fontSize: 12, marginBottom: 14, border: "1px solid #c0e0bc" }}>
                  ✓ {adminForgotSuccess}
                </div>
              )}
              {forgotStep === 1 ? (
                <form onSubmit={handleAdminSendCode}>
                  <p style={{ fontSize: 12, color: "#505f53", margin: "0 0 16px" }}>
                    Nhập địa chỉ Gmail tài khoản quản trị. Hệ thống sẽ gửi mã xác thực (OTP) 6 số tới hộp thư Gmail của bạn.
                  </p>
                  <div className="admin-form-group">
                    <label>Địa chỉ Gmail Admin *</label>
                    <input
                      type="email"
                      required
                      placeholder="admin@gmail.com"
                      value={adminForgotEmail}
                      onChange={(e) => setAdminForgotEmail(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={adminForgotLoading}
                    className="primary-button"
                    style={{ width: "100%", padding: 11, fontSize: 13, marginTop: 4 }}
                  >
                    {adminForgotLoading ? "Đang gửi qua Gmail..." : "📩 Gửi mã OTP về Gmail"}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleAdminResetPassword}>
                  <p style={{ fontSize: 12, color: "#505f53", margin: "0 0 16px" }}>
                    Nhập mã 6 chữ số đã gửi về Gmail <strong>{adminForgotEmail}</strong> và mật khẩu mới:
                  </p>
                  <div className="admin-form-group">
                    <label>Mã xác thực 6 số (OTP từ Gmail) *</label>
                    <input
                      type="text"
                      required
                      maxLength={10}
                      placeholder="123456"
                      value={adminResetCode}
                      onChange={(e) => setAdminResetCode(e.target.value)}
                      style={{ letterSpacing: 4, fontWeight: 800, fontSize: 15 }}
                      autoFocus
                    />
                  </div>
                  <div className="admin-form-group">
                    <label>Mật khẩu quản trị mới * (Tối thiểu 6 ký tự)</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      placeholder="••••••••"
                      value={adminNewPassword}
                      onChange={(e) => setAdminNewPassword(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={adminForgotLoading}
                    className="primary-button"
                    style={{ width: "100%", padding: 11, fontSize: 13, marginTop: 4 }}
                  >
                    {adminForgotLoading ? "Đang cập nhật..." : "Xác nhận & Cập nhật mật khẩu mới"}
                  </button>
                  <div style={{ textAlign: "center", marginTop: 14 }}>
                    <button
                      type="button"
                      onClick={() => setForgotStep(1)}
                      style={{ background: "transparent", border: 0, color: "#2f6848", fontSize: 11, cursor: "pointer" }}
                    >
                      ← Nhập lại email
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Admin Dashboard View
  return (
    <div className="admin-shell">
      {/* Topbar */}
      <header className="admin-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <Link href="/" className="brand">
            <span className="brand-mark">G</span>
            <span>
              <strong>greenmart</strong>
              <small>Ăn xanh, sống lành</small>
            </span>
          </Link>
          <span className="admin-badge-label">
            {userRole === "admin" ? "⚡ Admin Portal" : "👔 Staff Portal"}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Link href="/" className="btn-sm btn-secondary">
            🛒 Xem gian hàng
          </Link>
          <span style={{ fontSize: 12, color: "#4f5e52" }}>
            Xin chào, <strong>{displayName || username}</strong>{" "}
            <span
              style={{
                padding: "2px 7px",
                borderRadius: 4,
                background: userRole === "admin" ? "#fde8e4" : "#e0f2fe",
                color: userRole === "admin" ? "#b72b1a" : "#0369a1",
                fontWeight: 600,
                fontSize: 11,
              }}
            >
              {userRole === "admin" ? "👑 Admin" : "👔 Nhân viên"}
            </span>
          </span>
          <button onClick={handleLogout} className="btn-sm btn-danger" type="button">
            Đăng xuất
          </button>
        </div>
      </header>

      {/* Notifications */}
      {actionMessage && (
        <div
          style={{
            maxWidth: 1280,
            margin: "16px auto 0",
            padding: "0 24px",
          }}
        >
          <div
            style={{
              padding: "12px 18px",
              borderRadius: 8,
              fontSize: 13,
              fontWeight: 600,
              background: actionMessage.type === "success" ? "#eaf5e7" : "#fde8e4",
              color: actionMessage.type === "success" ? "#1f6b33" : "#b72b1a",
              border: `1px solid ${actionMessage.type === "success" ? "#b9e2b4" : "#f8c1b7"}`,
            }}
          >
            {actionMessage.type === "success" ? "✓ " : "⚠ "}
            {actionMessage.text}
          </div>
        </div>
      )}

      {/* Main Container */}
      <main className="admin-content">
        {/* KPI Cards */}
        <section className="admin-stats-row" aria-label="Chỉ số quan trọng">
          <div className="admin-stat-card">
            <span className="admin-stat-icon" aria-hidden="true">📦</span>
            <div>
              <p className="admin-stat-number">{stats.activeProducts}</p>
              <span className="admin-stat-label">Sản phẩm đang kinh doanh / {stats.totalProducts}</span>
            </div>
          </div>

          <div className="admin-stat-card">
            <span className="admin-stat-icon" style={{ background: "#fde8e4" }} aria-hidden="true">⚠️</span>
            <div>
              <p className="admin-stat-number" style={{ color: "#b72b1a" }}>{stats.urgentCount}</p>
              <span className="admin-stat-label">Mặt hàng cần nhập gấp (AI)</span>
            </div>
          </div>

          <div className="admin-stat-card">
            <span className="admin-stat-icon" style={{ background: "#eef5e7" }} aria-hidden="true">📈</span>
            <div>
              <p className="admin-stat-number">{stats.totalSuggestedRestock}</p>
              <span className="admin-stat-label">Tổng lượng gợi ý nhập 7 ngày tới</span>
            </div>
          </div>

          <div className="admin-stat-card">
            <span className="admin-stat-icon" style={{ background: "#fef4e5" }} aria-hidden="true">💰</span>
            <div>
              <p className="admin-stat-number" style={{ fontSize: 19 }}>{formatPrice(stats.totalRevenue)}</p>
              <span className="admin-stat-label">
                Tổng {stats.totalOrders} đơn · Hôm nay {formatPrice(overview?.today_revenue ?? 0)} · Tháng này {formatPrice(overview?.month_revenue ?? 0)}
              </span>
            </div>
          </div>
        </section>

        {/* Navigation Tabs */}
        <nav className="admin-nav-tabs" aria-label="Phân hệ quản trị">
          <button
            className={`admin-tab ${activeTab === "forecast" ? "active" : ""}`}
            onClick={() => setActiveTab("forecast")}
            type="button"
          >
            🔮 Dự báo nhập hàng AI (XGBoost)
          </button>
          <button
            className={`admin-tab ${activeTab === "products" ? "active" : ""}`}
            onClick={() => setActiveTab("products")}
            type="button"
          >
            🏷️ Quản lý mặt hàng ({products.length})
          </button>
          <button
            className={`admin-tab ${activeTab === "orders" ? "active" : ""}`}
            onClick={() => setActiveTab("orders")}
            type="button"
          >
            📋 Lịch sử đơn hàng
          </button>
          <button
            className={`admin-tab ${activeTab === "operations" ? "active" : ""}`}
            onClick={() => {
              setActiveTab("operations");
              fetchOperations();
              fetchSalesReport();
            }}
            type="button"
          >
            📊 Kho, báo cáo & voucher
          </button>
          <button
            className={`admin-tab ${activeTab === "support" ? "active" : ""}`}
            onClick={() => setActiveTab("support")}
            type="button"
          >
            💬 Hỗ trợ khách hàng
            {supportUnread > 0 && (
              <span className="support-chat-badge inline" style={{ marginLeft: 6 }}>
                {supportUnread > 99 ? "99+" : supportUnread}
              </span>
            )}
          </button>
          {userRole === "admin" && (
            <button
              className={`admin-tab ${activeTab === "users" ? "active" : ""}`}
              onClick={() => {
                setActiveTab("users");
                fetchUsers();
              }}
              type="button"
            >
              👥 Quản lý tài khoản ({users.length})
            </button>
          )}
        </nav>

        {/* =====================================================================
            TAB 1: AI FORECAST
           ===================================================================== */}
        {activeTab === "forecast" && (
          <div className="admin-panel-card">
            <div className="admin-panel-header">
              <div>
                <h2>🔮 Dự báo nhu cầu bán lẻ & Gợi ý nhập hàng tuần tới</h2>
                <p>
                  Mô hình học máy <strong>XGBoost Regressor</strong> phân tích chuỗi thời gian 90 ngày (lag 1, lag 7, rolling mean 7/14 ngày, chu kỳ trong tuần) để dự báo nhu cầu chính xác.
                </p>
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button
                  onClick={handleBatchRestockUrgent}
                  className="btn-sm btn-primary"
                  type="button"
                  style={{ background: "#b72b1a" }}
                  disabled={stats.urgentCount === 0}
                >
                  ⚡ Nhập toàn bộ hàng khẩn cấp ({stats.urgentCount})
                </button>
                <button
                  onClick={fetchForecast}
                  className="btn-sm btn-secondary"
                  type="button"
                  disabled={loadingForecast}
                >
                  {loadingForecast ? "Đang tính toán..." : "🔄 Chạy lại dự báo"}
                </button>
              </div>
            </div>

            {forecastEval && forecastEval.evaluated_products > 0 && (() => {
              const maxBar = Math.max(
                1,
                ...forecastEval.daily_comparison.flatMap((d) => [d.actual, d.predicted]),
              );
              return (
                <section
                  style={{
                    marginBottom: 20,
                    padding: 16,
                    borderRadius: 12,
                    border: "1px solid #dfe8dc",
                    background: "#f8fbf6",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 15, color: "#173322" }}>
                        📊 Đánh giá độ chính xác mô hình XGBoost (Backtest {forecastEval.test_days} ngày gần nhất)
                      </h3>
                      <small style={{ color: "#5e6d61" }}>
                        Đánh giá trên {forecastEval.evaluated_products} mặt hàng đủ dữ liệu chuỗi thời gian
                      </small>
                    </div>
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                      <div style={{ padding: "6px 12px", background: "#fff", borderRadius: 8, border: "1px solid #dfe8dc", fontSize: 12 }}>
                        <span style={{ color: "#68786b" }}>MAE: </span>
                        <strong style={{ color: "#173322" }}>{forecastEval.mae}</strong>
                      </div>
                      <div style={{ padding: "6px 12px", background: "#fff", borderRadius: 8, border: "1px solid #dfe8dc", fontSize: 12 }}>
                        <span style={{ color: "#68786b" }}>RMSE: </span>
                        <strong style={{ color: "#173322" }}>{forecastEval.rmse}</strong>
                      </div>
                      <div style={{ padding: "6px 12px", background: "#eef5e7", borderRadius: 8, border: "1px solid #c9dfbf", fontSize: 12 }}>
                        <span style={{ color: "#255c3c" }}>Sai số WAPE: </span>
                        <strong style={{ color: "#187342" }}>{forecastEval.wape}%</strong>
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 16, fontSize: 11, color: "#556458", marginBottom: 8 }}>
                    <span><i style={{ display: "inline-block", width: 10, height: 10, background: "#187342", borderRadius: 2, marginRight: 5 }} />Bán thực tế</span>
                    <span><i style={{ display: "inline-block", width: 10, height: 10, background: "#e8ae4e", borderRadius: 2, marginRight: 5 }} />AI XGBoost dự báo</span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: `repeat(${forecastEval.daily_comparison.length}, minmax(0, 1fr))`, gap: 6, alignItems: "end", height: 130, paddingTop: 10 }}>
                    {forecastEval.daily_comparison.map((day) => (
                      <div key={day.date} style={{ display: "flex", flexDirection: "column", alignItems: "center", height: "100%", justifyContent: "flex-end", gap: 4 }} title={`${day.date}: Thực tế ${day.actual} | Dự báo ${day.predicted}`}>
                        <div style={{ display: "flex", alignItems: "flex-end", gap: 2, height: 96, width: "100%", justifyContent: "center" }}>
                          <div style={{ width: "38%", maxWidth: 14, height: `${Math.max(4, Math.round((day.actual / maxBar) * 96))}px`, background: "#187342", borderRadius: "3px 3px 0 0" }} />
                          <div style={{ width: "38%", maxWidth: 14, height: `${Math.max(4, Math.round((day.predicted / maxBar) * 96))}px`, background: "#e8ae4e", borderRadius: "3px 3px 0 0" }} />
                        </div>
                        <span style={{ fontSize: 10, color: "#68786b" }}>{day.date.slice(5)}</span>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })()}

            {/* Filter toolbar */}
            <div
              style={{
                display: "flex",
                gap: 12,
                marginBottom: 16,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <input
                type="text"
                placeholder="Tìm mặt hàng hoặc danh mục..."
                value={forecastSearch}
                onChange={(e) => setForecastSearch(e.target.value)}
                style={{
                  padding: "8px 12px",
                  border: "1px solid #d5dbd1",
                  borderRadius: 6,
                  fontSize: 12,
                  width: 260,
                }}
              />

              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 12, color: "#667268" }}>Mức khẩn cấp:</span>
                <select
                  value={forecastUrgency}
                  onChange={(e) => setForecastUrgency(e.target.value)}
                  style={{
                    padding: "8px 10px",
                    border: "1px solid #d5dbd1",
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                >
                  <option value="all">Tất cả ({forecasts.length})</option>
                  <option value="cao">Khẩn cấp 🔴 ({forecasts.filter((f) => f.urgency === "cao").length})</option>
                  <option value="trung bình">Cần nhập 🟡 ({forecasts.filter((f) => f.urgency === "trung bình").length})</option>
                  <option value="thấp">Đủ tồn kho 🟢 ({forecasts.filter((f) => f.urgency === "thấp").length})</option>
                </select>
              </div>
              <button type="button" className="btn-sm btn-primary" onClick={printRestockPO}>
                📋 Xuất phiếu đề xuất nhập kho AI
              </button>
            </div>

            {/* Forecast Table */}
            {loadingForecast ? (
              <div style={{ textAlign: "center", padding: "40px 0", color: "#667268" }}>
                ⏳ XGBoost đang huấn luyện và dự báo dữ liệu...
              </div>
            ) : filteredForecasts.length > 0 ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Sản phẩm</th>
                      <th>Danh mục</th>
                      <th style={{ textAlign: "center" }}>Tồn kho hiện tại</th>
                      <th style={{ textAlign: "center" }}>Ngưỡng an toàn</th>
                      <th style={{ textAlign: "center" }}>Đã bán 7 ngày qua</th>
                      <th style={{ textAlign: "center" }}>AI Dự báo 7 ngày tới</th>
                      <th style={{ textAlign: "center" }}>Đề xuất nhập</th>
                      <th>Mức độ</th>
                      <th>Mô hình</th>
                      <th style={{ textAlign: "right" }}>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredForecasts.map((row) => {
                      const isLowStock = row.current_stock <= row.min_stock;
                      return (
                        <tr key={row.product_id}>
                          <td>
                            <strong style={{ fontSize: 13 }}>
                              <span style={{ marginRight: 6 }}>{row.emoji}</span>
                              {row.product_name}
                            </strong>
                          </td>
                          <td>
                            <span style={{ color: "#5d6a60", fontSize: 11 }}>{row.category}</span>
                          </td>
                          <td style={{ textAlign: "center" }}>
                            <strong style={{ color: isLowStock ? "#b72b1a" : "#203328" }}>
                              {row.current_stock}
                            </strong>{" "}
                            <small style={{ color: "#778379" }}>{row.unit}</small>
                          </td>
                          <td style={{ textAlign: "center" }}>
                            {row.min_stock} <small style={{ color: "#778379" }}>{row.unit}</small>
                          </td>
                          <td style={{ textAlign: "center" }}>
                            {row.last_7_days_sold} <small style={{ color: "#778379" }}>{row.unit}</small>
                          </td>
                          <td style={{ textAlign: "center", fontWeight: 700, color: "#1f6b33" }}>
                            ~{row.predicted_next_7_days} <small style={{ color: "#778379" }}>{row.unit}</small>
                          </td>
                          <td style={{ textAlign: "center" }}>
                            {row.suggested_restock > 0 ? (
                              <span
                                style={{
                                  background: row.urgency === "cao" ? "#fde8e4" : "#fef4e5",
                                  color: row.urgency === "cao" ? "#b72b1a" : "#b06500",
                                  padding: "3px 8px",
                                  borderRadius: 4,
                                  fontWeight: 800,
                                }}
                              >
                                +{row.suggested_restock} {row.unit}
                              </span>
                            ) : (
                              <span style={{ color: "#667268" }}>Đủ hàng</span>
                            )}
                          </td>
                          <td>
                            {row.urgency === "cao" && (
                              <span className="badge-urgency-cao">Khẩn cấp</span>
                            )}
                            {row.urgency === "trung bình" && (
                              <span className="badge-urgency-trung-binh">Cần nhập</span>
                            )}
                            {row.urgency === "thấp" && (
                              <span className="badge-urgency-thap">An toàn</span>
                            )}
                          </td>
                          <td>
                            <code style={{ fontSize: 10, background: "#f1f3ec", padding: "2px 5px", borderRadius: 4 }}>
                              {row.model}
                            </code>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              onClick={() =>
                                setRestockingProduct({
                                  id: row.product_id,
                                  name: row.product_name,
                                  quantity: row.suggested_restock > 0 ? row.suggested_restock : row.min_stock,
                                })
                              }
                              className="btn-sm btn-primary"
                              type="button"
                              title="Nhập thêm lượng hàng đề xuất"
                            >
                              ⚡ Nhập kho
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ textAlign: "center", padding: "30px 0", color: "#667268" }}>
                Không tìm thấy dữ liệu dự báo phù hợp.
              </div>
            )}
          </div>
        )}

        {/* =====================================================================
            TAB 2: PRODUCTS MANAGEMENT
           ===================================================================== */}
        {activeTab === "products" && (
          <div className="admin-panel-card">
            <div className="admin-panel-header">
              <div>
                <h2>🏷️ Quản lý danh mục & Tồn kho mặt hàng</h2>
                <p>Thêm, sửa thông tin, nhập kho và kiểm soát trạng thái bán hàng thực phẩm sạch.</p>
              </div>

              <button
                onClick={() => {
                  resetFormData();
                  setShowAddModal(true);
                }}
                className="btn-sm btn-primary"
                type="button"
              >
                ➕ Thêm sản phẩm mới
              </button>
            </div>

            {/* Filter toolbar */}
            <div
              style={{
                display: "flex",
                gap: 12,
                marginBottom: 16,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <input
                type="text"
                placeholder="Tìm theo tên, xuất xứ..."
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                style={{
                  padding: "8px 12px",
                  border: "1px solid #d5dbd1",
                  borderRadius: 6,
                  fontSize: 12,
                  width: 260,
                }}
              />

              <select
                value={productCategory}
                onChange={(e) => setProductCategory(e.target.value)}
                style={{
                  padding: "8px 10px",
                  border: "1px solid #d5dbd1",
                  borderRadius: 6,
                  fontSize: 12,
                }}
              >
                <option value="all">Tất cả danh mục ({products.length})</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c} ({products.filter((p) => p.category === c).length})
                  </option>
                ))}
              </select>
            </div>

            {/* Product Table */}
            {loadingProducts ? (
              <div style={{ textAlign: "center", padding: "40px 0", color: "#667268" }}>
                ⏳ Đang tải dữ liệu sản phẩm...
              </div>
            ) : filteredProducts.length > 0 ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Sản phẩm</th>
                      <th>Danh mục</th>
                      <th>Đơn vị</th>
                      <th>Giá bán</th>
                      <th style={{ textAlign: "center" }}>Tồn kho</th>
                      <th style={{ textAlign: "center" }}>Ngưỡng cảnh báo</th>
                      <th>Xuất xứ</th>
                      <th>Trạng thái</th>
                      <th style={{ textAlign: "right" }}>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredProducts.map((p) => {
                      const isLowStock = p.stock <= p.min_stock;
                      return (
                        <tr key={p.id}>
                          <td>
                            <strong style={{ fontSize: 13 }}>
                              <span style={{ marginRight: 6 }}>{p.emoji}</span>
                              {p.name}
                            </strong>
                            {p.description && (
                              <p style={{ margin: "2px 0 0", color: "#667268", fontSize: 11 }}>
                                {p.description.slice(0, 50)}
                                {p.description.length > 50 ? "..." : ""}
                              </p>
                            )}
                          </td>
                          <td>
                            <span style={{ color: "#5d6a60", fontSize: 11 }}>{p.category}</span>
                          </td>
                          <td>{p.unit}</td>
                          <td>
                            <strong>{formatPrice(p.price)}</strong>
                            {effectiveProductDiscount(p) > 0 && (
                              <small style={{ display: "block", color: "#b72b1a", fontWeight: 700 }}>
                                {p.promotion_discount_percent && p.promotion_discount_percent > 0
                                  ? `Ưu đãi hôm nay ${effectiveProductDiscount(p)}%`
                                  : `Giảm ${effectiveProductDiscount(p)}%`}
                                {" · "}{formatPrice(Math.round(p.price * (100 - effectiveProductDiscount(p)) / 100))}
                              </small>
                            )}
                          </td>
                          <td style={{ textAlign: "center" }}>
                            <span
                              style={{
                                color: isLowStock ? "#b72b1a" : "#203328",
                                fontWeight: isLowStock ? 800 : 600,
                              }}
                            >
                              {p.stock}
                            </span>
                            {isLowStock && (
                              <span style={{ marginLeft: 4, color: "#b72b1a", fontSize: 10 }}>⚠️</span>
                            )}
                          </td>
                          <td style={{ textAlign: "center", color: "#667268" }}>{p.min_stock}</td>
                          <td>
                            <span style={{ fontSize: 11, color: "#37453b" }}>🌿 {p.origin}</span>
                          </td>
                          <td>
                            {p.is_active ? (
                              <span className="badge-status-active">Đang bán</span>
                            ) : (
                              <span className="badge-status-inactive">Ngừng bán</span>
                            )}
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <div style={{ display: "inline-flex", gap: 6 }}>
                              <button
                                onClick={() =>
                                  setRestockingProduct({
                                    id: p.id,
                                    name: p.name,
                                    quantity: p.min_stock,
                                  })
                                }
                                className="btn-sm btn-secondary"
                                type="button"
                                title="Nhập thêm hàng"
                              >
                                📦 Nhập kho
                              </button>
                              <button
                                onClick={() => openEditModal(p)}
                                className="btn-sm btn-secondary"
                                type="button"
                                title="Chỉnh sửa thông tin"
                              >
                                ✏️ Sửa
                              </button>
                              <button
                                onClick={() => handleDeleteProduct(p)}
                                className="btn-sm btn-danger"
                                type="button"
                                title="Ngừng bán hoặc xóa mặt hàng"
                              >
                                🗑️
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ textAlign: "center", padding: "30px 0", color: "#667268" }}>
                Không tìm thấy sản phẩm nào.
              </div>
            )}
          </div>
        )}

        {/* =====================================================================
            TAB 3: ORDERS MANAGEMENT
           ===================================================================== */}
        {activeTab === "orders" && (
          <div className="admin-panel-card">
            <div className="admin-panel-header">
              <div>
                <h2>📋 Lịch sử đơn hàng khách mua</h2>
                <p>Theo dõi các đơn hàng thực tế vừa phát sinh trên gian hàng trực tuyến GreenMart.</p>
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  type="text"
                  placeholder="Tìm theo mã đơn, tên, SĐT..."
                  value={orderSearch}
                  onChange={(e) => {
                    setOrderSearch(e.target.value);
                    setOrderPage(0);
                    void fetchOrders(0, e.target.value, orderStatusFilter);
                  }}
                  style={{
                    padding: "8px 12px",
                    border: "1px solid #d5dbd1",
                    borderRadius: 6,
                    fontSize: 12,
                    width: 220,
                  }}
                />
                <select
                  value={orderStatusFilter}
                  onChange={(e) => {
                    setOrderStatusFilter(e.target.value);
                    setOrderPage(0);
                    void fetchOrders(0, orderSearch, e.target.value);
                  }}
                  style={{
                    padding: "8px 12px",
                    border: "1px solid #d5dbd1",
                    borderRadius: 6,
                    fontSize: 12,
                    background: "#fff",
                  }}
                >
                  <option value="all">Tất cả trạng thái</option>
                  <option value="pending">⏳ Chờ xác nhận</option>
                  <option value="confirmed">✅ Đã xác nhận</option>
                  <option value="packing">📦 Đang đóng gói</option>
                  <option value="shipping">🚚 Đang giao</option>
                  <option value="completed">🎉 Hoàn thành</option>
                  <option value="cancelled">❌ Đã hủy</option>
                </select>
                <button
                  onClick={() => void fetchOrders()}
                  className="btn-sm btn-secondary"
                  type="button"
                  disabled={loadingOrders}
                >
                  {loadingOrders ? "Đang tải..." : "🔄 Cập nhật"}
                </button>
              </div>
            </div>

            {loadingOrders ? (
              <div style={{ textAlign: "center", padding: "40px 0", color: "#667268" }}>
                ⏳ Đang tải danh sách đơn hàng...
              </div>
            ) : filteredOrders.length > 0 ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Mã đơn</th>
                      <th>Thời gian</th>
                      <th>Khách hàng</th>
                      <th>Liên hệ & địa chỉ</th>
                      <th>Chi tiết sản phẩm đã mua</th>
                      <th>Trạng thái</th>
                      <th style={{ textAlign: "right" }}>Tổng tiền</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOrders.map((order) => (
                      <tr key={order.id}>
                        <td>
                          <strong>#{order.id}</strong>
                        </td>
                        <td>
                          <span style={{ color: "#5d6a60", fontSize: 11 }}>
                            {formatDate(order.created_at)}
                          </span>
                        </td>
                        <td>
                          <strong>{order.customer_name || "Khách vãng lai"}</strong>
                        </td>
                        <td>
                          <span style={{ color: "#5d6a60" }}>{order.customer_phone || "—"}</span>
                          <small style={{ display: "block", maxWidth: 260, marginTop: 4, color: "#667268", whiteSpace: "normal" }}>
                            📍 {order.delivery_address || "Chưa có địa chỉ giao hàng"}
                          </small>
                        </td>
                        <td>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, maxWidth: 450 }}>
                            {order.items.map((item, idx) => (
                              <span
                                key={idx}
                                style={{
                                  background: "#f0f4ea",
                                  border: "1px solid #d5e0cf",
                                  padding: "2px 7px",
                                  borderRadius: 4,
                                  fontSize: 11,
                                }}
                              >
                                {item.emoji} {item.product_name} <strong>x{item.quantity}</strong>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                            <select
                              aria-label={`Trạng thái đơn hàng ${order.id}`}
                              value={order.status || "pending"}
                              disabled={["completed", "cancelled"].includes(order.status)}
                              onChange={(event) => void updateOrderStatus(order, event.target.value)}
                              className={`badge-status-${order.status || "pending"}`}
                              style={{
                                cursor: ["completed", "cancelled"].includes(order.status) ? "default" : "pointer",
                                outline: "none",
                                fontWeight: 700,
                              }}
                            >
                              {({
                                pending: [["pending", "⏳ Chờ xác nhận"], ["confirmed", "✅ Đã xác nhận"], ["cancelled", "❌ Đã hủy"]],
                                confirmed: [["confirmed", "✅ Đã xác nhận"], ["packing", "📦 Đang đóng gói"], ["cancelled", "❌ Đã hủy"]],
                                packing: [["packing", "📦 Đang đóng gói"], ["shipping", "🚚 Đang giao"], ["cancelled", "❌ Đã hủy"]],
                                shipping: [["shipping", "🚚 Đang giao"], ["completed", "🎉 Hoàn thành"]],
                                completed: [["completed", "🎉 Hoàn thành"]],
                                cancelled: [["cancelled", "❌ Đã hủy"]],
                              } as Record<string, [string, string][]>) [order.status || "pending"].map(([value, label]) => (
                                <option key={value} value={value} style={{ background: "#fff", color: "#0f172a" }}>{label}</option>
                              ))}
                            </select>
                            {(() => {
                              const nextStep =
                                order.status === "pending" && order.payment_status === "paid"
                                  ? { status: "confirmed", label: "→ Xác nhận nhanh" }
                                  : order.status === "confirmed"
                                  ? { status: "packing", label: "→ Đóng gói" }
                                  : order.status === "packing"
                                  ? { status: "shipping", label: "→ Giao hàng" }
                                  : order.status === "shipping"
                                  ? { status: "completed", label: "→ Hoàn thành" }
                                  : null;
                              if (!nextStep) return null;
                              return (
                                <button
                                  type="button"
                                  className="btn-sm btn-secondary"
                                  style={{ padding: "3px 8px", fontSize: 11 }}
                                  onClick={() => void updateOrderStatus(order, nextStep.status)}
                                >
                                  {nextStep.label}
                                </button>
                              );
                            })()}
                            <small style={{ color: "#64748b", fontSize: 10 }}>
                              {order.status_history?.length || 0} lần cập nhật
                            </small>
                            <button
                              type="button"
                              className="btn-sm btn-secondary"
                              style={{ padding: "3px 8px", fontSize: 11 }}
                              onClick={() => printOrderReceipt(order)}
                            >
                              🖨️ In phiếu
                            </button>
                            <small style={{ color: order.payment_status === "failed" ? "#b72b1a" : "#64748b", fontSize: 10 }}>
                              QR SePay · {
                                order.payment_status === "paid" && order.status === "cancelled"
                                  ? "Đã thanh toán — đơn đã hủy, cần đối soát"
                                  : order.payment_status === "paid"
                                  ? "Đã thanh toán"
                                  : order.payment_status === "failed"
                                  ? "Thanh toán thất bại"
                                  : "Chưa thanh toán"
                              }
                              {order.payment_transaction_id && <span style={{ display: "block" }}>GD: {order.payment_transaction_id}</span>}
                              {order.cancellation_reason && <span style={{ display: "block" }}>Lý do hủy: {order.cancellation_reason}</span>}
                            </small>
                          </div>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <strong style={{ color: "#1f6b33", fontSize: 13 }}>
                            {formatPrice(order.total)}
                          </strong>
                          {order.discount_amount > 0 && (
                            <small style={{ display: "block", marginTop: 3, color: "#667268", fontSize: 10 }}>
                              Giảm {formatPrice(order.discount_amount)}
                              {order.coupon_code ? ` · ${order.coupon_code}` : ""}
                            </small>
                          )}
                          {order.order_rating ? (
                            <span style={{ display: "block", marginTop: 4, fontSize: 11, color: "#8a6500" }}>
                              {"★".repeat(order.order_rating)}{"☆".repeat(5 - order.order_rating)}
                              {order.order_review_comment ? <small style={{ display: "block", color: "#667268" }}>{order.order_review_comment}</small> : null}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ textAlign: "center", padding: "30px 0", color: "#667268" }}>
                Chưa có đơn hàng nào hoặc không tìm thấy kết quả.
              </div>
            )}
            {(orderPage > 0 || hasMoreOrders) && (
              <nav className="admin-orders-pagination" aria-label="Trang đơn hàng">
                <button type="button" disabled={orderPage === 0 || loadingOrders} onClick={() => void fetchOrders(orderPage - 1)}>
                  Trang trước
                </button>
                <span>Trang {orderPage + 1}</span>
                <button type="button" disabled={!hasMoreOrders || loadingOrders} onClick={() => void fetchOrders(orderPage + 1)}>
                  Trang sau
                </button>
              </nav>
            )}
          </div>
        )}

        {activeTab === "operations" && (
          <div className="admin-panel-card">
            <div className="admin-panel-header">
              <div>
                <h2>📊 Vận hành, doanh thu & mã giảm giá</h2>
                <p>Quyền hiện tại ({userRole}): {rolePermissions.join(" · ") || "đang tải quyền..."}</p>
              </div>
              <button className="btn-sm btn-secondary" type="button" onClick={() => { fetchOperations(); fetchSalesReport(); }}>
                🔄 Làm mới dữ liệu
              </button>
            </div>

            <div className="admin-subtabs" role="tablist" aria-label="Phân mục vận hành">
              <button
                type="button"
                role="tab"
                aria-selected={opsSubTab === "inventory"}
                className={`admin-subtab ${opsSubTab === "inventory" ? "active" : ""}`}
                onClick={() => setOpsSubTab("inventory")}
              >
                📦 Tồn kho & Lô FEFO {inventoryAlerts.length > 0 ? `(${inventoryAlerts.length})` : ""}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={opsSubTab === "reports"}
                className={`admin-subtab ${opsSubTab === "reports" ? "active" : ""}`}
                onClick={() => setOpsSubTab("reports")}
              >
                💰 Doanh thu, Lợi nhuận & Ưu đãi
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={opsSubTab === "reconcile"}
                className={`admin-subtab ${opsSubTab === "reconcile" ? "active" : ""}`}
                onClick={() => setOpsSubTab("reconcile")}
              >
                🏦 Đối soát SePay & Nhật ký
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={opsSubTab === "coupons"}
                className={`admin-subtab ${opsSubTab === "coupons" ? "active" : ""}`}
                onClick={() => setOpsSubTab("coupons")}
              >
                🎟️ Mã giảm giá ({coupons.length})
              </button>
            </div>

            {opsSubTab === "reports" && (
            <section className="promotion-admin-panel" aria-labelledby="promotion-admin-heading">
              <div className="promotion-admin-heading">
                <div>
                  <span className="eyebrow">ƯU ĐÃI TỰ ĐỘNG</span>
                  <h3 id="promotion-admin-heading">Chương trình giảm giá mỗi ngày</h3>
                  <p>Mỗi mặt hàng nhận một mức giảm ngẫu nhiên theo ngày, không vượt quá giới hạn bạn cài đặt.</p>
                </div>
                <span className={promotionCampaign?.active ? "promotion-status active" : "promotion-status"}>
                  {promotionCampaign ? (promotionCampaign.active ? "Đang diễn ra" : "Đang tạm dừng") : "Đang tải..."}
                </span>
              </div>
              {userRole === "admin" ? (
                <form className="promotion-admin-form" onSubmit={savePromotion}>
                  <label>Ngày bắt đầu<input type="date" required value={promotionForm.starts_on} onChange={(event) => setPromotionForm({ ...promotionForm, starts_on: event.target.value })} /></label>
                  <label>Ngày cuối cùng được giảm<input type="date" required min={promotionForm.starts_on} value={promotionForm.last_day} onChange={(event) => setPromotionForm({ ...promotionForm, last_day: event.target.value })} /></label>
                  <label>Mức giảm tối đa (%)<input type="number" min="0" max="100" step="0.1" required value={promotionForm.max_discount_percent} onChange={(event) => setPromotionForm({ ...promotionForm, max_discount_percent: Number(event.target.value) })} /></label>
                  <label className="promotion-exclusions">Không áp dụng ưu đãi cho
                    <select
                      multiple
                      value={(promotionForm.excluded_product_ids ?? []).map(String)}
                      onChange={(event) => setPromotionForm({
                        ...promotionForm,
                        excluded_product_ids: Array.from(event.target.selectedOptions, (option) => Number(option.value)),
                      })}
                    >
                      {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
                    </select>
                    <small>Giữ Ctrl (Windows) hoặc Command (Mac) để chọn nhiều mặt hàng.</small>
                  </label>
                  <label className="promotion-toggle"><input type="checkbox" checked={promotionForm.is_active ?? true} onChange={(event) => setPromotionForm({ ...promotionForm, is_active: event.target.checked })} /><span>Bật chương trình</span></label>
                  <button className="btn-sm btn-primary" type="submit" disabled={savingPromotion || !promotionForm.starts_on || !promotionForm.last_day}>
                    {savingPromotion ? "Đang lưu..." : "Lưu lịch ưu đãi"}
                  </button>
                  <small>Ngày kết thúc được tính cả ngày đã chọn. Đặt mức giảm 0% để tắt ưu đãi nhưng vẫn giữ lịch.</small>
                </form>
              ) : (
                <p className="promotion-readonly-note">Admin quản lý lịch và trạng thái của chương trình này.</p>
              )}
            </section>
            )}

            {opsSubTab === "inventory" && (
            <section style={{ marginBottom: 26 }}>
              <h3>📦 Lô hàng & hạn sử dụng</h3>
              <form
                onSubmit={receiveInventoryLot}
                style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 14 }}
              >
                <label style={{ fontSize: 12 }}>
                  Mặt hàng
                  <select
                    required
                    value={inventoryLotForm.product_id}
                    onChange={(event) => setInventoryLotForm({ ...inventoryLotForm, product_id: event.target.value })}
                  >
                    <option value="">Chọn mặt hàng</option>
                    {products.filter((product) => product.is_active).map((product) => (
                      <option key={product.id} value={product.id}>{product.emoji} {product.name}</option>
                    ))}
                  </select>
                </label>
                <label style={{ fontSize: 12 }}>
                  Số lượng
                  <input type="number" min="1" required value={inventoryLotForm.quantity} onChange={(event) => setInventoryLotForm({ ...inventoryLotForm, quantity: Number(event.target.value) })} />
                </label>
                <label style={{ fontSize: 12 }}>
                  Mã lô
                  <input maxLength={80} value={inventoryLotForm.lot_code} onChange={(event) => setInventoryLotForm({ ...inventoryLotForm, lot_code: event.target.value })} placeholder="Tùy chọn" />
                </label>
                <label style={{ fontSize: 12 }}>
                  Hạn sử dụng
                  <input type="date" min={localDateInputValue()} value={inventoryLotForm.expiry_date} onChange={(event) => setInventoryLotForm({ ...inventoryLotForm, expiry_date: event.target.value })} />
                </label>
                <button className="btn-sm btn-primary" type="submit" disabled={savingInventoryLot}>
                  {savingInventoryLot ? "Đang nhập..." : "Nhập lô hàng"}
                </button>
              </form>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
                <h4 style={{ margin: 0 }}>Sắp hết hạn (30 ngày): {expiringLots.length} lô</h4>
                {userRole === "admin" && expiringLots.length > 0 && (
                  <button type="button" className="btn-sm btn-primary" onClick={applyNearExpiryFlashSale}>
                    ⚡ Xả hàng cận date (-25%)
                  </button>
                )}
              </div>
              {expiringLots.length ? (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead><tr><th>Mặt hàng / mã lô</th><th>Hạn sử dụng</th><th>Còn lại</th><th></th></tr></thead>
                    <tbody>{expiringLots.map((lot) => {
                      const expired = !!lot.expiry_date && lot.expiry_date < localDateInputValue();
                      return (
                        <tr key={lot.id}>
                          <td>{lot.product_name}<small style={{ display: "block" }}>{lot.lot_code || `#${lot.id}`}</small></td>
                          <td style={{ color: expired ? "#b72b1a" : undefined }}>{lot.expiry_date} {expired ? "· Quá hạn" : ""}</td>
                          <td>{lot.quantity_remaining}</td>
                          <td style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                            {userRole === "admin" && <button className="btn-sm btn-secondary" type="button" onClick={() => void editInventoryLot(lot)}>Sửa</button>}
                            {expired && <button className="btn-sm btn-secondary" type="button" onClick={() => void disposeInventoryLot(lot)}>Loại bỏ</button>}
                            {userRole === "admin" && <button className="btn-sm btn-danger" type="button" onClick={() => void deleteInventoryLot(lot)}>Xóa</button>}
                          </td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </div>
              ) : <p style={{ color: "#667268", fontSize: 12 }}>Không có lô nào sắp hoặc đã quá hạn.</p>}

              <h4 style={{ margin: "18px 0 8px" }}>Tất cả lô hàng ({inventoryLots.length})</h4>
              {inventoryLots.length ? (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead><tr><th>Mặt hàng / mã lô</th><th>Ngày nhập</th><th>Hạn sử dụng</th><th>Còn lại</th><th></th></tr></thead>
                    <tbody>{inventoryLots.map((lot) => (
                      <tr key={lot.id}>
                        <td>{lot.product_name}<small style={{ display: "block" }}>{lot.lot_code || `#${lot.id}`}</small></td>
                        <td>{formatDate(lot.received_at)}</td>
                        <td>{lot.expiry_date || "Không có"}</td>
                        <td>{lot.quantity_remaining}</td>
                        <td style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                          {userRole === "admin" && <button className="btn-sm btn-secondary" type="button" onClick={() => void editInventoryLot(lot)}>Sửa</button>}
                          {lot.quantity_remaining > 0 && <button className="btn-sm btn-secondary" type="button" onClick={() => void disposeInventoryLot(lot)}>Loại bỏ hàng hỏng</button>}
                          {userRole === "admin" && <button className="btn-sm btn-danger" type="button" onClick={() => void deleteInventoryLot(lot)}>Xóa</button>}
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <p style={{ color: "#667268", fontSize: 12 }}>Chưa có lô hàng nào.</p>}

              <details style={{ marginTop: 12 }}>
                <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 13 }}>Lịch sử điều chỉnh kho gần đây</summary>
                <div className="admin-table-wrap" style={{ marginTop: 8 }}>
                  <table className="admin-table">
                    <thead><tr><th>Thời gian</th><th>Mặt hàng / lô</th><th>Thay đổi</th><th>Lý do</th><th>Người thực hiện</th></tr></thead>
                    <tbody>{inventoryAdjustments.map((entry) => (
                      <tr key={entry.id}>
                        <td>{formatDate(entry.created_at)}</td>
                        <td>{entry.product_name}<small style={{ display: "block" }}>{entry.lot_code}</small></td>
                        <td style={{ color: entry.quantity_delta < 0 ? "#b72b1a" : "#1f6b33" }}>{entry.quantity_delta > 0 ? "+" : ""}{entry.quantity_delta}</td>
                        <td>{entry.reason}</td>
                        <td>{entry.changed_by}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </details>
            </section>
            )}

            {opsSubTab === "inventory" && (
            <section style={{ marginBottom: 26 }}>
              <h3>⚠️ Cảnh báo tồn kho ({inventoryAlerts.length})</h3>
              {inventoryAlerts.length ? (
                <div style={{ display: "grid", gap: 7 }}>
                  {inventoryAlerts.map((alert) => (
                    <div key={alert.product_id} style={{ display: "flex", justifyContent: "space-between", padding: "9px 12px", borderRadius: 6, background: alert.level === "out_of_stock" ? "#fde8e4" : "#fff8e6", fontSize: 12 }}>
                      <strong>{alert.level === "out_of_stock" ? "Hết hàng" : "Sắp hết"} · {alert.product_name}</strong>
                      <span>Còn {alert.stock} / ngưỡng {alert.min_stock}</span>
                    </div>
                  ))}
                </div>
              ) : <p style={{ color: "#667268", fontSize: 12 }}>Không có mặt hàng nào dưới ngưỡng an toàn.</p>}

              <h3 style={{ marginTop: 24 }}>🚚 Nhà cung cấp &amp; Nhà vườn ({suppliers.length})</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!supplierForm.name.trim()) return;
                  saveSuppliers([
                    ...suppliers,
                    {
                      id: Date.now(),
                      name: supplierForm.name.trim(),
                      phone: supplierForm.phone.trim() || "Đang cập nhật",
                      category: supplierForm.category.trim() || "Nông sản sạch",
                    },
                  ]);
                  setSupplierForm({ name: "", phone: "", category: "" });
                  notify("success", "Đã thêm nhà cung cấp mới.");
                }}
                style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8, marginBottom: 12 }}
              >
                <input
                  required
                  placeholder="Tên nhà vườn / NCC"
                  value={supplierForm.name}
                  onChange={(e) => setSupplierForm({ ...supplierForm, name: e.target.value })}
                />
                <input
                  placeholder="Số điện thoại"
                  value={supplierForm.phone}
                  onChange={(e) => setSupplierForm({ ...supplierForm, phone: e.target.value })}
                />
                <input
                  placeholder="Nhóm hàng cung cấp"
                  value={supplierForm.category}
                  onChange={(e) => setSupplierForm({ ...supplierForm, category: e.target.value })}
                />
                <button type="submit" className="btn-sm btn-primary">＋ Thêm NCC</button>
              </form>
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead><tr><th>Nhà cung cấp</th><th>Liên hệ</th><th>Nhóm hàng</th><th></th></tr></thead>
                  <tbody>
                    {suppliers.map((sup) => (
                      <tr key={sup.id}>
                        <td><strong>{sup.name}</strong></td>
                        <td>{sup.phone}</td>
                        <td>{sup.category}</td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            onClick={() => saveSuppliers(suppliers.filter((s) => s.id !== sup.id))}
                          >
                            Xóa
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            )}

            {opsSubTab === "reports" && (
            <section style={{ marginBottom: 26 }}>
              <h3>💰 Báo cáo doanh thu</h3>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 12 }}>
                <label style={{ fontSize: 12 }}>Từ ngày<input type="date" value={reportStartDate} onChange={(event) => setReportStartDate(event.target.value)} /></label>
                <label style={{ fontSize: 12 }}>Đến ngày<input type="date" value={reportEndDate} onChange={(event) => setReportEndDate(event.target.value)} /></label>
                <button className="btn-sm btn-primary" type="button" onClick={() => void fetchSalesReport()}>Xem báo cáo</button>
                <button className="btn-sm btn-secondary" type="button" onClick={() => void exportReport("sales")}>Xuất doanh thu CSV</button>
                <button className="btn-sm btn-secondary" type="button" onClick={() => void exportReport("inventory")}>Xuất tồn kho CSV</button>
                <button className="btn-sm btn-secondary" type="button" onClick={() => void exportReport("orders")}>Xuất đơn hàng CSV</button>
                {userRole === "admin" && (
                  <button className="btn-sm btn-secondary" type="button" onClick={() => void downloadBackup()}>💾 Sao lưu dữ liệu (JSON)</button>
                )}
              </div>
              {salesReport && (
                <>
                  <p style={{ fontSize: 13 }}>
                    <strong>{salesReport.orders}</strong> đơn · Doanh thu <strong>{formatPrice(salesReport.revenue)}</strong> · Giảm giá {formatPrice(salesReport.discounts)}
                  </p>
                  {salesReport.daily.length > 0 && (() => {
                    const maxRev = Math.max(1, ...salesReport.daily.map((d) => d.revenue));
                    return (
                      <div style={{ margin: "10px 0 16px", padding: 14, borderRadius: 10, border: "1px solid #dfe8dc", background: "#f9fbf8" }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: "#173322", marginBottom: 10 }}>Biểu đồ doanh thu theo ngày</div>
                        <div style={{ display: "grid", gridTemplateColumns: `repeat(${salesReport.daily.length}, minmax(0, 1fr))`, gap: 4, alignItems: "end", height: 110 }}>
                          {salesReport.daily.map((day) => (
                            <div key={day.date} title={`${day.date}: ${formatPrice(day.revenue)} (${day.orders} đơn)`} style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "flex-end", height: "100%", gap: 4 }}>
                              <div style={{ width: "70%", maxWidth: 22, height: `${Math.max(4, Math.round((day.revenue / maxRev) * 84))}px`, background: "#187342", borderRadius: "3px 3px 0 0" }} />
                              <span style={{ fontSize: 9, color: "#68786b", writingMode: salesReport.daily.length > 14 ? "vertical-rl" : undefined }}>{day.date.slice(5)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead><tr><th>Ngày</th><th>Số đơn</th><th>Giảm giá</th><th style={{ textAlign: "right" }}>Doanh thu</th></tr></thead>
                      <tbody>{salesReport.daily.map((day) => (
                        <tr key={day.date}><td>{day.date}</td><td>{day.orders}</td><td>{formatPrice(day.discounts)}</td><td style={{ textAlign: "right" }}>{formatPrice(day.revenue)}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
            )}

            {opsSubTab === "reports" && userRole === "admin" && profitReport && (
              <section style={{ marginBottom: 26 }}>
                <h3>
                  📈 Lợi nhuận theo sản phẩm
                  {reportStartDate && reportEndDate ? ` (${reportStartDate} → ${reportEndDate})` : ""}
                </h3>
                <p style={{ fontSize: 13 }}>Doanh thu: <strong>{formatPrice(profitReport.revenue)}</strong> · Giá vốn: <strong>{formatPrice(profitReport.cost)}</strong> · Lợi nhuận: <strong style={{ color: "#1f6b33" }}>{formatPrice(profitReport.profit)}</strong></p>
                {profitReport.products.length > 0 && (
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead><tr><th>Mặt hàng</th><th>SL</th><th>Doanh thu</th><th>Giá vốn</th><th>Lợi nhuận</th></tr></thead>
                      <tbody>{profitReport.products.map((row) => (
                        <tr key={row.product_name}><td>{row.product_name}</td><td>{row.quantity}</td><td>{formatPrice(row.revenue)}</td><td>{formatPrice(row.cost)}</td><td style={{ color: row.profit >= 0 ? "#1f6b33" : "#b72b1a" }}>{formatPrice(row.profit)}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {opsSubTab === "reconcile" && reconciliationRows.length > 0 && (
              <section style={{ marginBottom: 26 }}>
                <h3>🏦 Đối soát thanh toán SePay</h3>
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead><tr><th>Đơn</th><th>Tổng tiền</th><th>Trạng thái đơn</th><th>Thanh toán</th><th>Mã tham chiếu</th><th>Mã giao dịch</th><th>Thao tác</th></tr></thead>
                    <tbody>{reconciliationRows.map((row) => (
                      <tr key={row.order_id}>
                        <td>#{row.order_id}</td><td>{formatPrice(row.total)}</td><td>{row.status}</td>
                        <td>{row.payment_status_detail} · {row.payment_status}</td>
                        <td><code>{row.payment_reference || "-"}</code></td><td><code>{row.transaction_id || "-"}</code></td>
                        <td>
                          {(row.payment_status_detail === "paid_late" || (row.status === "cancelled" && row.payment_status === "paid")) && (
                            <button type="button" className="btn-sm btn-secondary" onClick={() => void markPaymentRefunded(row.order_id)}>
                              💸 Đã hoàn tiền
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </section>
            )}

            {opsSubTab === "reconcile" && userRole === "admin" && auditRows.length > 0 && (
              <details style={{ marginBottom: 26 }} open>
                <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 13 }}>🧾 Nhật ký thao tác quản trị ({auditRows.length})</summary>
                <div className="admin-table-wrap" style={{ marginTop: 8 }}>
                  <table className="admin-table">
                    <thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Thao tác</th><th>Đối tượng</th><th>Chi tiết</th></tr></thead>
                    <tbody>{auditRows.map((row) => (
                      <tr key={row.id}><td>{formatDate(row.created_at)}</td><td>{row.actor}</td><td>{row.action}</td><td>{row.target_type}{row.target_id ? ` #${row.target_id}` : ""}</td><td>{row.detail}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              </details>
            )}

            {opsSubTab === "coupons" && ["admin", "staff"].includes(userRole) && (
              <section>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
                  <div>
                    <h3 style={{ margin: 0 }}>🏷️ Quản lý mã giảm giá (Voucher)</h3>
                    <small style={{ color: "#5e6d61" }}>Các mã đang bật và còn hạn sẽ tự động hiển thị cho khách chọn ở Giỏ hàng.</small>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      onClick={() => setCouponForm({
                        ...couponForm,
                        code: couponForm.code || `GM10_${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
                        product_id: "",
                        discount_type: "percent",
                        value: 10,
                        min_order: 100000,
                        max_discount: "30000",
                        usage_limit: "50",
                        is_active: 1,
                      })}
                    >
                      ⚡ Mẫu: Giảm 10% (tối đa 30k)
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      onClick={() => setCouponForm({
                        ...couponForm,
                        code: couponForm.code || `GIAM20K_${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
                        product_id: "",
                        discount_type: "fixed",
                        value: 20000,
                        min_order: 150000,
                        max_discount: "",
                        usage_limit: "50",
                        is_active: 1,
                      })}
                    >
                      ⚡ Mẫu: Giảm 20k đơn từ 150k
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      onClick={() => setCouponForm({
                        ...couponForm,
                        code: couponForm.code || `VIP50K_${Math.random().toString(36).slice(2, 4).toUpperCase()}`,
                        product_id: "",
                        discount_type: "fixed",
                        value: 50000,
                        min_order: 300000,
                        max_discount: "",
                        usage_limit: "30",
                        is_active: 1,
                      })}
                    >
                      ⚡ Mẫu: Giảm 50k đơn từ 300k
                    </button>
                  </div>
                </div>

                <form
                  onSubmit={createCoupon}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                    gap: 12,
                    padding: 16,
                    borderRadius: 12,
                    border: "1px solid #dfe8dc",
                    background: "#f8fbf6",
                    marginBottom: 16,
                  }}
                >
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Mã voucher *
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        required
                        minLength={2}
                        maxLength={40}
                        placeholder="VD: GREEN10"
                        value={couponForm.code}
                        onChange={(event) => setCouponForm({ ...couponForm, code: event.target.value.toUpperCase() })}
                        style={{ width: "100%", padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff", fontWeight: 700 }}
                      />
                      <button
                        type="button"
                        className="btn-sm btn-secondary"
                        title="Tạo mã ngẫu nhiên"
                        onClick={() => setCouponForm({ ...couponForm, code: `GM${Math.random().toString(36).slice(2, 7).toUpperCase()}` })}
                      >
                        🎲
                      </button>
                    </div>
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Áp dụng cho
                    <select
                      value={couponForm.product_id}
                      onChange={(event) => setCouponForm({ ...couponForm, product_id: event.target.value })}
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    >
                      <option value="">Toàn đơn hàng</option>
                      {products.filter((product) => product.is_active).map((product) => (
                        <option key={product.id} value={product.id}>{product.emoji} {product.name}</option>
                      ))}
                    </select>
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Loại giảm giá
                    <select
                      value={couponForm.discount_type}
                      onChange={(event) => setCouponForm({ ...couponForm, discount_type: event.target.value })}
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    >
                      <option value="percent">Theo phần trăm (%)</option>
                      <option value="fixed">Số tiền cố định (đ)</option>
                    </select>
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Mức giảm ({couponForm.discount_type === "percent" ? "%" : "VNĐ"}) *
                    <input
                      type="number"
                      min="1"
                      max={couponForm.discount_type === "percent" ? "100" : undefined}
                      required
                      value={couponForm.value}
                      onChange={(event) => setCouponForm({ ...couponForm, value: Number(event.target.value) })}
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Đơn tối thiểu (VNĐ)
                    <input
                      type="number"
                      min="0"
                      value={couponForm.min_order}
                      onChange={(event) => setCouponForm({ ...couponForm, min_order: Number(event.target.value) })}
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Giảm tối đa (VNĐ)
                    <input
                      type="number"
                      min="1"
                      value={couponForm.max_discount}
                      onChange={(event) => setCouponForm({ ...couponForm, max_discount: event.target.value })}
                      placeholder="Không giới hạn"
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Giới hạn lượt dùng
                    <input
                      type="number"
                      min="1"
                      value={couponForm.usage_limit}
                      onChange={(event) => setCouponForm({ ...couponForm, usage_limit: event.target.value })}
                      placeholder="Không giới hạn"
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Trạng thái
                    <select
                      value={couponForm.is_active}
                      onChange={(event) => setCouponForm({ ...couponForm, is_active: Number(event.target.value) })}
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    >
                      <option value={1}>Đang hoạt động</option>
                      <option value={0}>Đã tắt</option>
                    </select>
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Bắt đầu (tùy chọn)
                    <input
                      type="datetime-local"
                      value={couponForm.starts_at}
                      onChange={(event) => setCouponForm({ ...couponForm, starts_at: event.target.value })}
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    />
                  </label>
                  <label style={{ display: "grid", gap: 5, fontSize: 12, fontWeight: 600, color: "#2d3d31" }}>
                    Kết thúc (tùy chọn)
                    <input
                      type="datetime-local"
                      value={couponForm.ends_at}
                      onChange={(event) => setCouponForm({ ...couponForm, ends_at: event.target.value })}
                      style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid #cfdcd0", background: "#fff" }}
                    />
                  </label>
                  <div style={{ display: "flex", alignItems: "end", gap: 8 }}>
                    <button className="btn-sm btn-primary" type="submit" style={{ padding: "8px 14px" }}>
                      {editingCouponId ? "💾 Lưu thay đổi" : "＋ Tạo voucher"}
                    </button>
                    {editingCouponId && (
                      <button className="btn-sm btn-secondary" type="button" onClick={cancelCouponEdit} style={{ padding: "8px 12px" }}>
                        Hủy
                      </button>
                    )}
                  </div>
                </form>

                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Mã</th>
                        <th>Áp dụng cho</th>
                        <th>Mức giảm</th>
                        <th>Đơn tối thiểu</th>
                        <th>Lượt dùng</th>
                        <th>Trạng thái</th>
                        <th>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>{coupons.map((coupon) => (
                      <tr key={coupon.id}>
                        <td><strong>{coupon.code}</strong></td>
                        <td>{coupon.product_id ? products.find((product) => product.id === coupon.product_id)?.name || `Sản phẩm #${coupon.product_id}` : "Toàn đơn hàng"}</td>
                        <td>
                          {coupon.discount_type === "percent" ? `${coupon.value}%` : formatPrice(coupon.value)}
                          {coupon.max_discount ? <small style={{ display: "block", color: "#68786b" }}>Tối đa {formatPrice(coupon.max_discount)}</small> : null}
                        </td>
                        <td>{formatPrice(coupon.min_order)}</td>
                        <td>{coupon.used_count}{coupon.usage_limit ? ` / ${coupon.usage_limit}` : " / ∞"}</td>
                        <td>
                          <span style={{
                            padding: "3px 8px",
                            borderRadius: 99,
                            fontSize: 11,
                            fontWeight: 700,
                            background: coupon.is_active ? "#dcfce7" : "#f1f5f9",
                            color: coupon.is_active ? "#166534" : "#64748b",
                          }}>
                            {coupon.is_active ? "Đang hoạt động" : "Đã tắt"}
                          </span>
                        </td>
                        <td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button
                            className="btn-sm btn-secondary"
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(coupon.code);
                              notify("success", `Đã sao chép mã ${coupon.code}`);
                            }}
                          >
                            📋 Copy
                          </button>
                          <button className="btn-sm btn-secondary" type="button" onClick={() => editCoupon(coupon)}>Sửa</button>
                          <button
                            className={`btn-sm ${coupon.is_active ? "btn-danger" : "btn-primary"}`}
                            type="button"
                            onClick={() => void toggleCouponStatus(coupon)}
                          >
                            {coupon.is_active ? "Tắt" : "Bật lại"}
                          </button>
                        </td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        )}

        {/* =====================================================================
            TAB 4: USER ACCOUNTS & PERMISSION MANAGEMENT (QUẢN LÝ TÀI KHOẢN & PHÂN QUYỀN)
           ===================================================================== */}
        {activeTab === "users" && userRole === "admin" && (
          <div className="admin-panel-card">
            <div className="admin-panel-header">
              <div>
                <h2>👥 Quản lý tài khoản & Cấp phân quyền người dùng</h2>
                <p>
                  {userRole === "admin"
                    ? "Quản trị viên có thể xóa tài khoản hoặc cấp/thay đổi phân quyền giữa Khách hàng, Nhân viên và Quản trị viên."
                    : "Nhân viên có quyền tra cứu thông tin tài khoản khách hàng và nhân viên trong hệ thống (Chế độ xem)."}
                </p>
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button
                  onClick={() => {
                    setCreateUserError("");
                    setShowCreateUserModal(true);
                  }}
                  className="btn-sm"
                  type="button"
                  style={{ background: "#1f6b33", color: "#fff" }}
                >
                  ➕ Tạo tài khoản
                </button>
                <button
                  onClick={fetchUsers}
                  className="btn-sm btn-secondary"
                  type="button"
                  disabled={loadingUsers}
                >
                  {loadingUsers ? "Đang tải..." : "🔄 Làm mới danh sách"}
                </button>
              </div>
            </div>

            {/* Role explanation alert */}
            <div
              style={{
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                borderRadius: 8,
                padding: "14px 18px",
                marginBottom: 20,
                fontSize: 12,
                color: "#334155",
                lineHeight: 1.6,
              }}
            >
              <strong style={{ fontSize: 13, color: "#0f172a", display: "block", marginBottom: 6 }}>
                💡 Hướng dẫn phân quyền hệ thống GreenMart:
              </strong>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10 }}>
                <div style={{ background: "#fff", padding: "10px 14px", borderRadius: 6, border: "1px solid #fed7aa" }}>
                  <strong style={{ color: "#c2410c" }}>👑 Quản trị viên (Admin):</strong>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                    Toàn quyền hệ thống: quản lý & phân quyền tài khoản, cấu hình mặt hàng, nhập kho & xem dự báo AI.
                  </div>
                </div>
                <div style={{ background: "#fff", padding: "10px 14px", borderRadius: 6, border: "1px solid #bae6fd" }}>
                  <strong style={{ color: "#0369a1" }}>👔 Nhân viên (Staff):</strong>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                    Quản lý danh mục mặt hàng, nhập hàng, xem lịch sử đơn hàng và theo dõi dự báo AI (không được quản lý tài khoản).
                  </div>
                </div>
                <div style={{ background: "#fff", padding: "10px 14px", borderRadius: 6, border: "1px solid #bbf7d0" }}>
                  <strong style={{ color: "#15803d" }}>🛒 Khách hàng (Customer):</strong>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                    Tự đăng ký trên website, đăng nhập mua sắm, nhận gợi ý món ăn AI Gemini, xem lịch sử mua hàng cá nhân.
                  </div>
                </div>
              </div>
            </div>

            {/* Quick Stats Badges */}
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
              <div style={{ padding: "8px 14px", background: "#f1f5f9", borderRadius: 8, fontSize: 12 }}>
                Tổng tài khoản: <strong style={{ color: "#0f172a" }}>{userStats.total}</strong>
              </div>
              <div style={{ padding: "8px 14px", background: "#fef2f2", borderRadius: 8, fontSize: 12 }}>
                👑 Quản trị viên: <strong style={{ color: "#b91c1c" }}>{userStats.admin}</strong>
              </div>
              <div style={{ padding: "8px 14px", background: "#f0f9ff", borderRadius: 8, fontSize: 12 }}>
                👔 Nhân viên: <strong style={{ color: "#0284c7" }}>{userStats.staff}</strong>
              </div>
              <div style={{ padding: "8px 14px", background: "#f0fdf4", borderRadius: 8, fontSize: 12 }}>
                🛒 Khách hàng: <strong style={{ color: "#16a34a" }}>{userStats.customer}</strong>
              </div>
            </div>

            {/* Filters */}
            <div
              style={{
                display: "flex",
                gap: 12,
                marginBottom: 16,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <input
                type="text"
                placeholder="🔍 Tìm theo họ tên, email Gmail, username, SĐT..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                style={{
                  padding: "8px 14px",
                  border: "1px solid #d5dbd1",
                  borderRadius: 6,
                  fontSize: 13,
                  width: 340,
                  maxWidth: "100%",
                }}
              />

              <select
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value)}
                style={{
                  padding: "8px 14px",
                  border: "1px solid #d5dbd1",
                  borderRadius: 6,
                  fontSize: 13,
                  background: "#fff",
                  cursor: "pointer",
                }}
              >
                <option value="all">Tất cả vai trò ({users.length})</option>
                <option value="customer">🛒 Khách hàng ({userStats.customer})</option>
                <option value="staff">👔 Nhân viên ({userStats.staff})</option>
                <option value="admin">👑 Quản trị viên ({userStats.admin})</option>
              </select>
            </div>

            {/* Users Table */}
            {loadingUsers && users.length === 0 ? (
              <div style={{ textAlign: "center", padding: "40px 0", color: "#667268" }}>
                ⏳ Đang tải danh sách tài khoản người dùng...
              </div>
            ) : filteredUsers.length > 0 ? (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th style={{ width: 60 }}>#ID</th>
                      <th>Người dùng</th>
                      <th>Liên hệ (Gmail / SĐT)</th>
                      <th>Vai trò hiện tại</th>
                      <th>Cấp & Thay đổi quyền</th>
                      <th>Ngày tham gia</th>
                      <th style={{ textAlign: "center", width: 210 }}>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsers.map((u) => {
                      const isSelf = u.username === username;
                      const isSystemAdmin = u.username === primaryAdminUsername;
                      const isProtected = isSelf || isSystemAdmin;

                      return (
                        <tr key={u.id}>
                          <td>
                            <span style={{ fontFamily: "monospace", color: "#7a877e", fontSize: 12 }}>
                              #{u.id}
                            </span>
                          </td>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  width: 34,
                                  height: 34,
                                  borderRadius: "50%",
                                  background: u.role === "admin" ? "#fde8e4" : u.role === "staff" ? "#e0f2fe" : "#eef5e7",
                                  fontSize: 16,
                                }}
                              >
                                {u.role === "admin" ? "👑" : u.role === "staff" ? "👔" : "👤"}
                              </span>
                              <div>
                                <strong style={{ display: "block", color: "#1b2d20", fontSize: 13 }}>
                                  {u.full_name || u.username}
                                </strong>
                                <span style={{ fontSize: 11, color: "#667268", fontFamily: "monospace" }}>
                                  @{u.username} {isSelf && <span style={{ color: "#1f6b33", fontWeight: 700 }}>(Bạn)</span>}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div style={{ fontSize: 12 }}>
                              <div style={{ color: "#1f6b33", fontWeight: 500 }}>
                                ✉️ {u.email}
                              </div>
                              <div style={{ color: "#667268", fontSize: 11 }}>
                                📞 {u.phone || "Chưa cập nhật"}
                              </div>
                            </div>
                          </td>
                          <td>
                            {u.role === "admin" && (
                              <span
                                style={{
                                  display: "inline-block",
                                  padding: "3px 9px",
                                  borderRadius: 99,
                                  fontSize: 11,
                                  fontWeight: 700,
                                  background: "#fde8e4",
                                  color: "#b72b1a",
                                  border: "1px solid #f8c1b7",
                                }}
                              >
                                👑 Quản trị viên
                              </span>
                            )}
                            {u.role === "staff" && (
                              <span
                                style={{
                                  display: "inline-block",
                                  padding: "3px 9px",
                                  borderRadius: 99,
                                  fontSize: 11,
                                  fontWeight: 700,
                                  background: "#e0f2fe",
                                  color: "#0369a1",
                                  border: "1px solid #bae6fd",
                                }}
                              >
                                👔 Nhân viên
                              </span>
                            )}
                            {u.role === "customer" && (
                              <span
                                style={{
                                  display: "inline-block",
                                  padding: "3px 9px",
                                  borderRadius: 99,
                                  fontSize: 11,
                                  fontWeight: 700,
                                  background: "#eef5e7",
                                  color: "#1f6b33",
                                  border: "1px solid #c9dfbf",
                                }}
                              >
                                🛒 Khách hàng
                              </span>
                            )}
                          </td>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <select
                                value={u.role}
                                onChange={(e) => handleUpdateRole(u.id, e.target.value, u.full_name || u.username)}
                                disabled={updatingUserId === u.id || isSystemAdmin || userRole !== "admin"}
                                style={{
                                  padding: "5px 10px",
                                  fontSize: 12,
                                  borderRadius: 6,
                                  border: "1px solid #cbd5e1",
                                  background: isSystemAdmin || userRole !== "admin" ? "#f1f5f9" : "#fff",
                                  cursor: isSystemAdmin || userRole !== "admin" ? "not-allowed" : "pointer",
                                  fontWeight: 500,
                                }}
                              >
                                <option value="customer">🛒 Khách hàng (Customer)</option>
                                <option value="staff">👔 Nhân viên (Staff)</option>
                                <option value="admin">👑 Quản trị viên (Admin)</option>
                              </select>
                              {updatingUserId === u.id && (
                                <span style={{ fontSize: 11, color: "#1f6b33" }}>Đang lưu...</span>
                              )}
                            </div>
                          </td>
                          <td>
                            <span style={{ fontSize: 11, color: "#5d6a60" }}>
                              {u.created_at ? formatDate(u.created_at) : "Ban đầu"}
                            </span>
                          </td>
                          <td>
                            <div style={{ display: "flex", justifyContent: "center", gap: 6, flexWrap: "wrap" }}>
                              {!isProtected && (
                                <button
                                  type="button"
                                  onClick={() => void handleUpdateUserStatus(u)}
                                  disabled={userRole !== "admin"}
                                  className={`btn-sm ${u.is_active === false ? "btn-primary" : "btn-secondary"}`}
                                  style={{ padding: "4px 8px", fontSize: 11 }}
                                >
                                  {u.is_active === false ? "🔓 Mở khóa" : "🔒 Khóa"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setPasswordResetUser(u);
                                  setNewUserPassword("");
                                  setConfirmUserPassword("");
                                  setShowNewUserPassword(false);
                                  setShowConfirmUserPassword(false);
                                  setPasswordResetError("");
                                }}
                                disabled={userRole !== "admin"}
                                title="Đặt mật khẩu mới cho tài khoản"
                                className="btn-sm btn-secondary"
                                style={{ padding: "4px 8px", fontSize: 11 }}
                              >
                                🔑 Đặt lại MK
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteUser(u)}
                                disabled={deletingUserId === u.id || isProtected || userRole !== "admin"}
                                title={
                                  isSelf
                                    ? "Không thể xóa tài khoản của chính bạn"
                                    : isSystemAdmin
                                    ? "Không thể xóa tài khoản Admin hệ thống"
                                    : userRole !== "admin"
                                    ? "Chỉ Admin mới có quyền xóa tài khoản"
                                    : "Xóa tài khoản người dùng"
                                }
                                className="btn-sm btn-danger"
                                style={{
                                  padding: "4px 9px",
                                  fontSize: 11,
                                  opacity: isProtected || userRole !== "admin" ? 0.35 : 1,
                                  cursor: isProtected || userRole !== "admin" ? "not-allowed" : "pointer",
                                }}
                              >
                                {deletingUserId === u.id ? "Đang xóa..." : "🗑️ Xóa"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ textAlign: "center", padding: "30px 0", color: "#667268" }}>
                Không tìm thấy tài khoản nào phù hợp với bộ lọc tìm kiếm.
              </div>
            )}
          </div>
        )}

        {/* =====================================================================
            TAB 5: SUPPORT CHAT INBOX
           ===================================================================== */}
        {activeTab === "support" && token && (
          <SupportInbox token={token} onUnreadChanged={refreshSupportUnread} />
        )}
      </main>

      {showCreateUserModal && (
        <div
          className="admin-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowCreateUserModal(false);
          }}
        >
          <form className="admin-modal" onSubmit={handleCreateUser}>
            <h3 className="admin-modal-title">➕ Tạo tài khoản mới</h3>
            {createUserError && (
              <div className="admin-modal-error">{createUserError}</div>
            )}
            <label className="admin-modal-label">
              Họ và tên
              <input
                required
                value={createUserForm.full_name}
                onChange={(event) => setCreateUserForm((form) => ({ ...form, full_name: event.target.value }))}
              />
            </label>
            <label className="admin-modal-label">
              Email
              <input
                required
                type="email"
                value={createUserForm.email}
                onChange={(event) => setCreateUserForm((form) => ({ ...form, email: event.target.value }))}
              />
            </label>
            <label className="admin-modal-label">
              Số điện thoại
              <input
                value={createUserForm.phone}
                onChange={(event) => setCreateUserForm((form) => ({ ...form, phone: event.target.value }))}
              />
            </label>
            <label className="admin-modal-label">
              Mật khẩu
              <input
                required
                type="password"
                minLength={8}
                maxLength={128}
                value={createUserForm.password}
                onChange={(event) => setCreateUserForm((form) => ({ ...form, password: event.target.value }))}
              />
            </label>
            <label className="admin-modal-label">
              Vai trò
              <select
                value={createUserForm.role}
                onChange={(event) => setCreateUserForm((form) => ({ ...form, role: event.target.value }))}
              >
                <option value="customer">🛒 Khách hàng</option>
                <option value="staff">👔 Nhân viên</option>
                <option value="admin">👑 Quản trị viên</option>
              </select>
            </label>
            <div className="admin-modal-actions">
              <button type="button" className="btn-sm btn-secondary" onClick={() => setShowCreateUserModal(false)}>
                Hủy
              </button>
              <button type="submit" className="btn-sm" disabled={creatingUser} style={{ background: "#1f6b33", color: "#fff" }}>
                {creatingUser ? "Đang tạo..." : "Tạo tài khoản"}
              </button>
            </div>
          </form>
        </div>
      )}

      {passwordResetUser && (
        <div
          className="admin-modal-backdrop"
          onClick={() => {
            if (!savingUserPassword) setPasswordResetUser(null);
          }}
        >
          <div className="admin-modal-box" style={{ maxWidth: 440 }} onClick={(event) => event.stopPropagation()}>
            <h3 className="admin-modal-title">🔑 Đặt lại mật khẩu</h3>
            <p style={{ color: "#667268", fontSize: 13, marginTop: -8 }}>
              Tài khoản: <strong>{passwordResetUser.full_name || passwordResetUser.username}</strong>
              <br />
              @{passwordResetUser.username}
            </p>
            {passwordResetError && (
              <div className="message-panel error-panel" role="alert">{passwordResetError}</div>
            )}
            <form onSubmit={handleResetUserPassword}>
              <div className="admin-form-group">
                <label>Mật khẩu mới (ít nhất 6 ký tự)</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type={showNewUserPassword ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={newUserPassword}
                    onChange={(event) => setNewUserPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewUserPassword((visible) => !visible)}
                    aria-label={showNewUserPassword ? "Ẩn mật khẩu mới" : "Hiện mật khẩu mới"}
                    style={{ background: "#eef5e7", border: "1px solid #c8dfbf", borderRadius: 6, padding: "0 10px", cursor: "pointer", whiteSpace: "nowrap" }}
                  >
                    {showNewUserPassword ? "🙈 Ẩn" : "👁 Hiện"}
                  </button>
                </div>
              </div>
              <div className="admin-form-group">
                <label>Xác nhận mật khẩu mới</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type={showConfirmUserPassword ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete="new-password"
                    value={confirmUserPassword}
                    onChange={(event) => setConfirmUserPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmUserPassword((visible) => !visible)}
                    aria-label={showConfirmUserPassword ? "Ẩn mật khẩu xác nhận" : "Hiện mật khẩu xác nhận"}
                    style={{ background: "#eef5e7", border: "1px solid #c8dfbf", borderRadius: 6, padding: "0 10px", cursor: "pointer", whiteSpace: "nowrap" }}
                  >
                    {showConfirmUserPassword ? "🙈 Ẩn" : "👁 Hiện"}
                  </button>
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20 }}>
                <button
                  type="button"
                  onClick={() => setPasswordResetUser(null)}
                  className="btn-sm btn-secondary"
                  disabled={savingUserPassword}
                >
                  Hủy
                </button>
                <button type="submit" className="btn-sm btn-primary" disabled={savingUserPassword}>
                  {savingUserPassword ? "Đang cập nhật..." : "Xác nhận đặt lại"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =======================================================================
          MODAL: CREATE / EDIT PRODUCT
         ======================================================================= */}
      {(showAddModal || editingProduct) && (
        <div className="admin-modal-backdrop" onClick={() => { setShowAddModal(false); setEditingProduct(null); }}>
          <div className="admin-modal-box" onClick={(e) => e.stopPropagation()}>
            <h3 className="admin-modal-title">
              {editingProduct ? `✏️ Chỉnh sửa: ${editingProduct.name}` : "➕ Thêm sản phẩm thực phẩm mới"}
            </h3>

            <form onSubmit={editingProduct ? handleUpdateProduct : handleCreateProduct}>
              <div className="admin-form-group">
                <label>Tên sản phẩm *</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Ví dụ: Rau cải ngọt hữu cơ"
                />
              </div>

              <div className="admin-form-row-2">
                <div className="admin-form-group">
                  <label>Danh mục</label>
                  <select
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="admin-form-group">
                  <label>Đơn vị tính</label>
                  <input
                    type="text"
                    required
                    value={formData.unit}
                    onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                    placeholder="kg, bó, nải, hộp..."
                  />
                </div>
              </div>

              <div className="admin-form-row-2">
                <div className="admin-form-group">
                  <label>Giá bán (VNĐ) *</label>
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    required
                    value={formData.price}
                    onChange={(e) => setFormData({ ...formData, price: Number(e.target.value) })}
                  />
                </div>

                <div className="admin-form-group">
                  <label>Giá vốn (VNĐ)</label>
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    value={formData.cost_price}
                    onChange={(e) => setFormData({ ...formData, cost_price: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="admin-form-row-2">
                <div className="admin-form-group">
                  <label>Xuất xứ</label>
                  <input
                    type="text"
                    required
                    value={formData.origin}
                    onChange={(e) => setFormData({ ...formData, origin: e.target.value })}
                    placeholder="Đà Lạt, Lâm Đồng, Ba Vì..."
                  />
                </div>

                <div className="admin-form-group">
                  <label>Nhà cung cấp</label>
                  <input
                    type="text"
                    maxLength={160}
                    value={formData.supplier}
                    onChange={(e) => setFormData({ ...formData, supplier: e.target.value })}
                    placeholder="Tên nhà cung cấp"
                  />
                </div>
              </div>

              <div className="admin-form-group">
                <label>Giảm giá riêng cho mặt hàng (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={formData.discount_percent}
                  onChange={(e) => setFormData({ ...formData, discount_percent: Number(e.target.value) })}
                />
                <small style={{ color: "#667268" }}>
                  Có thể kết hợp với ưu đãi theo ngày; mức giảm hiển thị là mức cao hơn.
                </small>
              </div>

              <div className="admin-form-row-2">
                <div className="admin-form-group">
                  <label>Tồn kho ban đầu</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={formData.stock}
                    onChange={(e) => setFormData({ ...formData, stock: Number(e.target.value) })}
                  />
                </div>

                <div className="admin-form-group">
                  <label>Ngưỡng tồn tối thiểu (min_stock)</label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={formData.min_stock}
                    onChange={(e) => setFormData({ ...formData, min_stock: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="admin-form-group">
                <label>Biểu tượng Emoji</label>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  {EMOJI_OPTIONS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => setFormData({ ...formData, emoji: em })}
                      style={{
                        background: formData.emoji === em ? "#2f6848" : "#f1f3ec",
                        color: formData.emoji === em ? "#fff" : "inherit",
                        border: 0,
                        borderRadius: 4,
                        padding: "4px 8px",
                        cursor: "pointer",
                        fontSize: 16,
                      }}
                    >
                      {em}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  maxLength={4}
                  value={formData.emoji}
                  onChange={(e) => setFormData({ ...formData, emoji: e.target.value })}
                  style={{ width: 80 }}
                />
              </div>

              <div className="admin-form-group">
                <label>Mô tả sản phẩm</label>
                <textarea
                  rows={2}
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="Mô tả chất lượng, cách bảo quản, hương vị..."
                />
              </div>

              {editingProduct && (
                <div className="admin-form-group">
                  <label>Trạng thái kinh doanh</label>
                  <select
                    value={formData.is_active}
                    onChange={(e) => setFormData({ ...formData, is_active: Number(e.target.value) })}
                  >
                    <option value={1}>Đang kinh doanh (Hiển thị khách hàng)</option>
                    <option value={0}>Ngừng bán (Ẩn khỏi gian hàng)</option>
                  </select>
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20 }}>
                <button
                  type="button"
                  onClick={() => { setShowAddModal(false); setEditingProduct(null); }}
                  className="btn-sm btn-secondary"
                >
                  Hủy
                </button>
                <button type="submit" className="btn-sm btn-primary">
                  {editingProduct ? "Lưu thay đổi" : "Tạo sản phẩm"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =======================================================================
          MODAL: QUICK RESTOCK
         ======================================================================= */}
      {restockingProduct && (
        <div className="admin-modal-backdrop" onClick={() => setRestockingProduct(null)}>
          <div className="admin-modal-box" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <h3 className="admin-modal-title">📦 Nhập thêm kho hàng</h3>
            <p style={{ fontSize: 13, color: "#4f5e52", marginTop: -10, marginBottom: 16 }}>
              Mặt hàng: <strong>{restockingProduct.name}</strong>
            </p>

            <div className="admin-form-group">
              <label>Số lượng nhập thêm</label>
              <input
                type="number"
                min="1"
                autoFocus
                value={restockingProduct.quantity}
                onChange={(e) =>
                  setRestockingProduct({
                    ...restockingProduct,
                    quantity: Math.max(1, Number(e.target.value)),
                  })
                }
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20 }}>
              <button
                type="button"
                onClick={() => setRestockingProduct(null)}
                className="btn-sm btn-secondary"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleQuickRestock}
                className="btn-sm btn-primary"
              >
                Xác nhận nhập kho
              </button>
            </div>
          </div>
        </div>
      )}

      {cancelOrderTarget && (
        <div
          className="admin-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setCancelOrderTarget(null);
          }}
        >
          <form
            className="admin-modal"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!cancelOrderReason.trim()) {
                notify("error", "Vui lòng nhập hoặc chọn lý do hủy đơn.");
                return;
              }
              const target = cancelOrderTarget;
              const reason = cancelOrderReason.trim();
              setCancelOrderTarget(null);
              await updateOrderStatus(target, "cancelled", reason);
            }}
          >
            <h3>❌ Hủy đơn hàng #{cancelOrderTarget.id}</h3>
            <p style={{ fontSize: 13, color: "#5e6d61", marginTop: 4 }}>
              Chọn nhanh lý do mẫu hoặc nhập lý do cụ thể:
            </p>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "10px 0" }}>
              {["Khách yêu cầu hủy", "Hết hàng trong kho", "Quá hạn thanh toán", "Sai thông tin giao hàng"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="btn-sm btn-secondary"
                  style={{ fontSize: 11, padding: "4px 9px" }}
                  onClick={() => setCancelOrderReason(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              required
              rows={2}
              maxLength={255}
              value={cancelOrderReason}
              onChange={(e) => setCancelOrderReason(e.target.value)}
              placeholder="Nhập lý do hủy đơn..."
              style={{ width: "100%", padding: 10, borderRadius: 8, border: "1px solid #cfdcd0" }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 16 }}>
              <button type="button" className="btn-sm btn-secondary" onClick={() => setCancelOrderTarget(null)}>
                Đóng
              </button>
              <button type="submit" className="btn-sm btn-danger">
                Xác nhận hủy đơn
              </button>
            </div>
          </form>
        </div>
      )}

      {disposeLotTarget && (
        <div
          className="admin-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDisposeLotTarget(null);
          }}
        >
          <form className="admin-modal" onSubmit={(e) => void submitDisposeLot(e)}>
            <h3>🗑️ Loại bỏ lô {disposeLotTarget.lot_code || `#${disposeLotTarget.id}`}</h3>
            <p style={{ fontSize: 13, color: "#5e6d61", marginTop: 4 }}>
              Sản phẩm: <strong>{disposeLotTarget.product_name}</strong> · Còn lại: {disposeLotTarget.quantity_remaining}
            </p>
            <label style={{ display: "grid", gap: 4, fontSize: 13, marginTop: 10 }}>
              Số lượng loại bỏ
              <input
                type="number"
                required
                min={1}
                max={disposeLotTarget.quantity_remaining}
                value={disposeLotQty}
                onChange={(e) => setDisposeLotQty(Number(e.target.value))}
                style={{ padding: 8, borderRadius: 8, border: "1px solid #cfdcd0" }}
              />
            </label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "10px 0" }}>
              {["Hàng hư hỏng", "Hết hạn sử dụng", "Kiểm kê thiếu"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="btn-sm btn-secondary"
                  style={{ fontSize: 11, padding: "4px 9px" }}
                  onClick={() => setDisposeLotReason(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
              Lý do loại bỏ
              <input
                required
                minLength={2}
                maxLength={160}
                value={disposeLotReason}
                onChange={(e) => setDisposeLotReason(e.target.value)}
                style={{ padding: 8, borderRadius: 8, border: "1px solid #cfdcd0" }}
              />
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 16 }}>
              <button type="button" className="btn-sm btn-secondary" onClick={() => setDisposeLotTarget(null)}>Đóng</button>
              <button type="submit" className="btn-sm btn-danger">Xác nhận loại bỏ</button>
            </div>
          </form>
        </div>
      )}

      {editLotTarget && (
        <div
          className="admin-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setEditLotTarget(null);
          }}
        >
          <form className="admin-modal" onSubmit={(e) => void submitEditLot(e)}>
            <h3>✏️ Sửa thông tin lô #{editLotTarget.id}</h3>
            <p style={{ fontSize: 13, color: "#5e6d61", marginTop: 4 }}>
              Sản phẩm: <strong>{editLotTarget.product_name}</strong>
            </p>
            <label style={{ display: "grid", gap: 4, fontSize: 13, marginTop: 10 }}>
              Mã lô hàng
              <input
                maxLength={80}
                value={editLotCode}
                onChange={(e) => setEditLotCode(e.target.value)}
                style={{ padding: 8, borderRadius: 8, border: "1px solid #cfdcd0" }}
              />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: 13, marginTop: 10 }}>
              Hạn sử dụng (để trống nếu không có)
              <input
                type="date"
                value={editLotExpiry}
                onChange={(e) => setEditLotExpiry(e.target.value)}
                style={{ padding: 8, borderRadius: 8, border: "1px solid #cfdcd0" }}
              />
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 16 }}>
              <button type="button" className="btn-sm btn-secondary" onClick={() => setEditLotTarget(null)}>Đóng</button>
              <button type="submit" className="btn-sm btn-primary">Lưu thay đổi</button>
            </div>
          </form>
        </div>
      )}

      {confirmDialog && (
        <div
          className="admin-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirmDialog(null);
          }}
        >
          <div className="admin-modal" role="dialog" aria-modal="true">
            <h3>{confirmDialog.title}</h3>
            <p style={{ fontSize: 14, color: "#445448", margin: "10px 0 18px" }}>
              {confirmDialog.message}
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="btn-sm btn-secondary" onClick={() => setConfirmDialog(null)}>
                Hủy
              </button>
              <button
                type="button"
                className={confirmDialog.danger ? "btn-sm btn-danger" : "btn-sm btn-primary"}
                onClick={() => {
                  const action = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  void action();
                }}
              >
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
