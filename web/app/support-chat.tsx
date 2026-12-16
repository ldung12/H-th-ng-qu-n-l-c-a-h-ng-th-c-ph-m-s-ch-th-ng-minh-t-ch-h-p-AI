"use client";

/** [Chat Hỗ trợ] Widget chat nổi góc phải giúp khách hàng nhắn tin trực tiếp với nhân viên/admin. */

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { responseError, smartFetch } from "./api-client";

export interface SupportMessage {
  id: number;
  conversation_id: number;
  sender_role: "customer" | "staff" | "admin" | "system" | string;
  sender_name: string;
  body: string;
  created_at: string;
}

export interface SupportConversation {
  id: number;
  customer_id: number;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  status: "open" | "closed" | string;
  assigned_to: string | null;
  created_at: string;
  last_message_at: string;
  last_message_preview: string;
  last_message_role: string | null;
  unread_count: number;
}

export interface SupportThread {
  conversation: SupportConversation | null;
  messages: SupportMessage[];
}

/** The API stores naive UTC timestamps; treat strings without an offset as UTC. */
export function parseServerDate(value: string): Date {
  return new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`);
}

export function formatChatTime(value: string): string {
  const date = parseServerDate(value);
  if (Number.isNaN(date.getTime())) return "";
  const sameDay = date.toDateString() === new Date().toDateString();
  return new Intl.DateTimeFormat("vi-VN", sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" },
  ).format(date);
}

export function mergeMessages(current: SupportMessage[], incoming: SupportMessage[]): SupportMessage[] {
  if (!incoming.length) return current;
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

const ROLE_LABELS: Record<string, string> = {
  staff: "Nhân viên",
  admin: "Quản trị viên",
};

interface SupportChatProps {
  token: string | null;
  role?: string | null;
  onRequireLogin?: () => void;
}

const OPEN_POLL_MS = 4000;
const CLOSED_POLL_MS = 20000;

export default function SupportChat(props: SupportChatProps) {
  // Remount on account change so no messages leak between sessions.
  return <SupportChatWidget key={props.token ?? "guest"} {...props} />;
}

function SupportChatWidget({ token, role, onRequireLogin }: SupportChatProps) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const lastIdRef = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isCustomer = Boolean(token) && role === "customer";

  const refresh = useCallback(async () => {
    if (!token || !isCustomer) return;
    const query = lastIdRef.current ? `?after_id=${lastIdRef.current}` : "";
    const response = await smartFetch(`/support/me${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(await responseError(response));
    const thread = await response.json() as SupportThread;
    setConversation(thread.conversation);
    if (thread.messages.length) {
      lastIdRef.current = Math.max(lastIdRef.current, ...thread.messages.map((message) => message.id));
      setMessages((current) => mergeMessages(current, thread.messages));
    }
  }, [token, isCustomer]);

  useEffect(() => {
    if (!isCustomer) return;
    let active = true;
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      refresh().catch((reason: unknown) => {
        if (active && open) setError(reason instanceof Error ? reason.message : "Không tải được tin nhắn.");
      });
    };
    tick();
    const interval = window.setInterval(tick, open ? OPEN_POLL_MS : CLOSED_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [isCustomer, open, refresh]);

  const unread = conversation?.unread_count ?? 0;

  // Mark as read while the panel is open.
  useEffect(() => {
    if (!open || !token || !isCustomer || unread === 0) return;
    void smartFetch("/support/me/read", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }).then((response) => {
      if (response.ok) setConversation((current) => current ? { ...current, unread_count: 0 } : current);
    }).catch(() => undefined);
  }, [open, token, isCustomer, unread]);

  useEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [open, messages.length]);

  if (role === "admin" || role === "staff") return null;

  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const body = draft.trim();
    if (!token || !body || sending) return;
    setSending(true);
    setError("");
    try {
      const response = await smartFetch("/support/me/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ body }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      setDraft("");
      // Fetch the new message plus any system message (e.g. thread reopened).
      await refresh();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "Không gửi được tin nhắn.");
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <div className="support-chat">
      {open && (
        <section className="support-chat-panel" role="dialog" aria-label="Chat hỗ trợ khách hàng">
          <header className="support-chat-header">
            <div>
              <strong>Hỗ trợ GreenMart</strong>
              <small>
                {conversation?.status === "closed"
                  ? "Cuộc trò chuyện đã đóng · nhắn tin để mở lại"
                  : "Nhân viên thường phản hồi trong vài phút"}
              </small>
            </div>
            <button type="button" className="support-chat-close" aria-label="Đóng khung chat" onClick={() => setOpen(false)}>×</button>
          </header>

          {!isCustomer ? (
            <div className="support-chat-empty">
              <span aria-hidden="true">💬</span>
              <p>Đăng nhập tài khoản khách hàng để trò chuyện với nhân viên cửa hàng.</p>
              {onRequireLogin && (
                <button type="button" className="btn-sm btn-primary" onClick={() => { setOpen(false); onRequireLogin(); }}>
                  Đăng nhập / Đăng ký
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="support-chat-messages" ref={listRef} aria-live="polite">
                {messages.length === 0 && (
                  <div className="support-chat-empty">
                    <span aria-hidden="true">👋</span>
                    <p>Xin chào! Bạn cần hỗ trợ về đơn hàng, sản phẩm hay thanh toán? Hãy để lại tin nhắn, nhân viên sẽ trả lời bạn sớm nhất.</p>
                  </div>
                )}
                {messages.map((message) => message.sender_role === "system" ? (
                  <p key={message.id} className="support-msg-system">{message.body}</p>
                ) : (
                  <div key={message.id} className={`support-msg ${message.sender_role === "customer" ? "mine" : "theirs"}`}>
                    {message.sender_role !== "customer" && (
                      <span className="support-msg-sender">
                        {message.sender_name} · {ROLE_LABELS[message.sender_role] ?? "Hỗ trợ"}
                      </span>
                    )}
                    <div className="support-msg-bubble">{message.body}</div>
                    <time className="support-msg-time">{formatChatTime(message.created_at)}</time>
                  </div>
                ))}
              </div>
              {error && <p className="support-chat-error" role="alert">{error}</p>}
              <form className="support-chat-form" onSubmit={(event) => void send(event)}>
                <textarea
                  value={draft}
                  maxLength={2000}
                  rows={2}
                  placeholder="Nhập tin nhắn... (Enter để gửi)"
                  aria-label="Nội dung tin nhắn"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleKeyDown}
                />
                <button type="submit" className="btn-sm btn-primary" disabled={sending || !draft.trim()}>
                  {sending ? "..." : "Gửi"}
                </button>
              </form>
            </>
          )}
        </section>
      )}

      <button
        type="button"
        className="support-chat-toggle"
        aria-label={open ? "Đóng chat hỗ trợ" : "Mở chat hỗ trợ"}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">{open ? "×" : "💬"}</span>
        {!open && unread > 0 && <span className="support-chat-badge">{unread > 9 ? "9+" : unread}</span>}
      </button>
    </div>
  );
}
