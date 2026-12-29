"use client";

/** [Hộp thư Hỗ trợ] Giao diện nhân viên/admin quản lý hội thoại, lọc tin chưa đọc và trả lời nhanh. */

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { responseError, smartFetch } from "../api-client";
import {
  formatChatTime,
  mergeMessages,
  type SupportConversation,
  type SupportMessage,
  type SupportThread,
} from "../support-chat";

interface SupportInboxProps {
  token: string;
  /** Called after the inbox changes unread state so the tab badge can refresh. */
  onUnreadChanged?: () => void;
}

const LIST_POLL_MS = 8000;
const THREAD_POLL_MS = 4000;

const QUICK_REPLIES = [
  "Chào bạn, GreenMart có thể hỗ trợ gì cho bạn ạ?",
  "Bạn vui lòng cho mình xin mã đơn hàng để kiểm tra nhé.",
  "Đơn hàng của bạn đang được xử lý, shipper sẽ liên hệ trước khi giao.",
  "Cảm ơn bạn đã liên hệ GreenMart!",
];

export default function SupportInbox({ token, onUnreadChanged }: SupportInboxProps) {
  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [statusFilter, setStatusFilter] = useState<"open" | "closed" | "all">("open");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selected, setSelected] = useState<SupportConversation | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const lastIdRef = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const headers = useCallback(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const loadConversations = useCallback(async () => {
    const params = new URLSearchParams();
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (search.trim()) params.set("q", search.trim());
    const response = await smartFetch(`/support/conversations?${params}`, { headers: headers() });
    if (!response.ok) throw new Error(await responseError(response));
    setConversations(await response.json() as SupportConversation[]);
  }, [headers, statusFilter, search]);

  const markRead = useCallback(async (conversationId: number) => {
    const response = await smartFetch(`/support/conversations/${conversationId}/read`, {
      method: "POST",
      headers: headers(),
    });
    if (response.ok) {
      setConversations((items) => items.map((item) => item.id === conversationId ? { ...item, unread_count: 0 } : item));
      onUnreadChanged?.();
    }
  }, [headers, onUnreadChanged]);

  const loadThread = useCallback(async (conversationId: number) => {
    const query = lastIdRef.current ? `?after_id=${lastIdRef.current}` : "";
    const response = await smartFetch(`/support/conversations/${conversationId}${query}`, { headers: headers() });
    if (!response.ok) throw new Error(await responseError(response));
    const thread = await response.json() as SupportThread;
    setSelected(thread.conversation);
    if (thread.messages.length) {
      lastIdRef.current = Math.max(lastIdRef.current, ...thread.messages.map((message) => message.id));
      setMessages((current) => mergeMessages(current, thread.messages));
    }
    if (thread.conversation && thread.conversation.unread_count > 0) await markRead(conversationId);
  }, [headers, markRead]);

  // Conversation list polling (debounced on filter/search change).
  useEffect(() => {
    let active = true;
    const tick = () => {
      if (document.hidden) return;
      loadConversations().catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Không tải được danh sách hội thoại.");
      });
    };
    const first = window.setTimeout(tick, 250);
    const interval = window.setInterval(tick, LIST_POLL_MS);
    return () => {
      active = false;
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [loadConversations]);

  // Selected thread polling.
  useEffect(() => {
    if (selectedId === null) return;
    let active = true;
    const tick = () => {
      if (document.hidden) return;
      loadThread(selectedId).catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Không tải được tin nhắn.");
      });
    };
    tick();
    const interval = window.setInterval(tick, THREAD_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [selectedId, loadThread]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages.length, selectedId]);

  function selectConversation(conversation: SupportConversation) {
    if (conversation.id === selectedId) return;
    lastIdRef.current = 0;
    setMessages([]);
    setSelected(conversation);
    setDraft("");
    setError("");
    setSelectedId(conversation.id);
  }

  async function sendReply(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const body = draft.trim();
    if (selectedId === null || !body || sending) return;
    setSending(true);
    setError("");
    try {
      const response = await smartFetch(`/support/conversations/${selectedId}/messages`, {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setDraft("");
      await Promise.all([loadThread(selectedId), loadConversations()]);
      onUnreadChanged?.();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Không gửi được tin nhắn.");
    } finally {
      setSending(false);
    }
  }

  async function toggleStatus() {
    if (!selected) return;
    const status = selected.status === "closed" ? "open" : "closed";
    try {
      const response = await smartFetch(`/support/conversations/${selected.id}`, {
        method: "PATCH",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      await Promise.all([loadThread(selected.id), loadConversations()]);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Không cập nhật được trạng thái.");
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendReply();
    }
  }

  return (
    <div className="admin-panel-card">
      <div className="admin-panel-header">
        <div>
          <h2>💬 Hỗ trợ khách hàng</h2>
          <p>Trả lời tin nhắn của khách hàng theo thời gian thực. Hội thoại có tin chưa đọc được ưu tiên lên đầu.</p>
        </div>
      </div>

      {error && <div className="message-panel error-panel" role="alert">{error}</div>}

      <div className="support-inbox">
        <aside className="support-inbox-list" aria-label="Danh sách hội thoại">
          <div className="support-inbox-filters">
            <input
              value={search}
              maxLength={120}
              placeholder="Tìm tên, email, SĐT..."
              aria-label="Tìm hội thoại"
              onChange={(event) => setSearch(event.target.value)}
            />
            <select
              value={statusFilter}
              aria-label="Lọc trạng thái hội thoại"
              onChange={(event) => setStatusFilter(event.target.value as "open" | "closed" | "all")}
            >
              <option value="open">Đang mở</option>
              <option value="closed">Đã đóng</option>
              <option value="all">Tất cả</option>
            </select>
          </div>
          {conversations.length === 0 && <p className="support-inbox-empty">Chưa có hội thoại nào.</p>}
          {conversations.map((conversation) => (
            <button
              key={conversation.id}
              type="button"
              className={`support-inbox-item ${conversation.id === selectedId ? "active" : ""} ${conversation.unread_count ? "unread" : ""}`}
              onClick={() => selectConversation(conversation)}
            >
              <span className="support-inbox-item-top">
                <strong>{conversation.customer_name}</strong>
                <time>{formatChatTime(conversation.last_message_at)}</time>
              </span>
              <span className="support-inbox-item-preview">
                {conversation.last_message_role && conversation.last_message_role !== "customer" ? "↩ " : ""}
                {conversation.last_message_preview || "(chưa có tin nhắn)"}
              </span>
              <span className="support-inbox-item-meta">
                {conversation.status === "closed" ? <em>Đã đóng</em> : <em className="open">Đang mở</em>}
                {conversation.assigned_to && <small>· {conversation.assigned_to}</small>}
                {conversation.unread_count > 0 && <b className="support-chat-badge inline">{conversation.unread_count}</b>}
              </span>
            </button>
          ))}
        </aside>

        <section className="support-inbox-thread" aria-label="Nội dung hội thoại">
          {!selected ? (
            <div className="support-chat-empty">
              <span aria-hidden="true">📨</span>
              <p>Chọn một hội thoại ở bên trái để xem và trả lời.</p>
            </div>
          ) : (
            <>
              <header className="support-inbox-thread-header">
                <div>
                  <strong>{selected.customer_name}</strong>
                  <small>
                    {[selected.customer_email, selected.customer_phone].filter(Boolean).join(" · ")}
                    {selected.assigned_to ? ` · Phụ trách: ${selected.assigned_to}` : ""}
                  </small>
                </div>
                <button type="button" className="btn-sm btn-secondary" onClick={() => void toggleStatus()}>
                  {selected.status === "closed" ? "Mở lại" : "Đóng hội thoại"}
                </button>
              </header>

              <div className="support-chat-messages" ref={listRef} aria-live="polite">
                {messages.map((message) => message.sender_role === "system" ? (
                  <p key={message.id} className="support-msg-system">{message.body}</p>
                ) : (
                  <div key={message.id} className={`support-msg ${message.sender_role === "customer" ? "theirs" : "mine"}`}>
                    <span className="support-msg-sender">
                      {message.sender_role === "customer"
                        ? message.sender_name
                        : message.sender_role === "ai"
                          ? "🤖 Trợ lý AI GreenMart"
                          : `${message.sender_name} (${message.sender_role === "admin" ? "Admin" : "Nhân viên"})`}
                    </span>
                    <div className="support-msg-bubble" style={{ whiteSpace: "pre-line" }}>{message.body}</div>
                    <time className="support-msg-time">{formatChatTime(message.created_at)}</time>
                  </div>
                ))}
              </div>

              <div className="support-quick-replies">
                {QUICK_REPLIES.map((reply) => (
                  <button key={reply} type="button" onClick={() => setDraft(reply)}>{reply}</button>
                ))}
              </div>

              <form className="support-chat-form" onSubmit={(event) => void sendReply(event)}>
                <textarea
                  value={draft}
                  maxLength={2000}
                  rows={2}
                  placeholder="Nhập câu trả lời... (Enter để gửi, Shift+Enter xuống dòng)"
                  aria-label="Nội dung trả lời"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleKeyDown}
                />
                <button type="submit" className="btn-sm btn-primary" disabled={sending || !draft.trim()}>
                  {sending ? "Đang gửi..." : "Gửi"}
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
