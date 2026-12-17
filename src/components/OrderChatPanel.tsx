import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import type { Order, OrderMessage } from '../types';
import { formatTimeShort } from '../utils/format';

interface OrderChatPanelProps {
  order: Order;
  currentRole: 'buyer' | 'merchant' | 'rider' | 'admin';
  authToken?: string | null;
  guestToken?: string | null;
  incomingMessages?: OrderMessage[];
  onMessageSent?: (msg: OrderMessage) => void;
}

export function OrderChatPanel({
  order,
  currentRole,
  authToken,
  guestToken,
  incomingMessages,
  onMessageSent,
}: OrderChatPanelProps) {
  const [messages, setMessages] = useState<OrderMessage[]>(incomingMessages || []);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  const buildHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    if (guestToken) headers['x-guest-order-token'] = guestToken;
    return headers;
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/orders/${encodeURIComponent(order.id)}/messages`, {
      headers: buildHeaders(),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Unable to load messages.'))))
      .then((data: { messages: OrderMessage[] }) => {
        if (active) {
          setMessages(data.messages || []);
          setError(null);
        }
        // Mark as read
        return fetch(`/api/orders/${encodeURIComponent(order.id)}/messages/read`, {
          method: 'POST',
          headers: buildHeaders(),
        }).catch(() => {});
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Chat unavailable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [order.id, authToken, guestToken]);

  useEffect(() => {
    if (!incomingMessages || incomingMessages.length === 0) return;
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const added = incomingMessages.filter((m) => m.orderId === order.id && !seen.has(m.id));
      if (added.length === 0) return prev;
      return [...prev, ...added];
    });
  }, [incomingMessages, order.id]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleFileAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const query = guestToken
        ? `?orderId=${encodeURIComponent(order.id)}&token=${encodeURIComponent(guestToken)}`
        : '';
      const res = await fetch(`/api/uploads${query}`, {
        method: 'POST',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Image upload failed.');
      setAttachmentUrl(data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!draft.trim() && !attachmentUrl) || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildHeaders(),
        },
        body: JSON.stringify({
          message: draft.trim(),
          imageUrl: attachmentUrl || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Message could not be sent.');
      const created = data.message as OrderMessage;
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
      setDraft('');
      setAttachmentUrl(null);
      onMessageSent?.(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="h-4 w-4 text-emerald-800 shrink-0" />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-slate-900">
              Private Order Chat · {order.orderNumber}
            </p>
            <p className="truncate text-[11px] text-slate-500">
              Status: {order.deliveryStatus} · {order.paymentStatus}
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-900 shrink-0">
          <ShieldCheck className="h-3 w-3" />
          Private Room
        </span>
      </div>

      <div className="max-h-72 min-h-[180px] space-y-2.5 overflow-y-auto bg-slate-50/40 p-4">
        {loading ? (
          <div className="flex items-center justify-center py-8 text-xs text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading order conversation...
          </div>
        ) : messages.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            No messages yet. Coordinate pickup time, color/size, or delivery landmarks privately here.
          </p>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderRole === currentRole;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs shadow-2xs ${
                    isMine
                      ? 'bg-emerald-800 text-white'
                      : 'border border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <div className="mb-1 flex items-center gap-2 text-[10px] opacity-80">
                    <span className="font-semibold">{msg.senderName}</span>
                    <span>({msg.senderRole})</span>
                    <span>·</span>
                    <span>{formatTimeShort(msg.createdAt)}</span>
                  </div>
                  <p className="leading-relaxed whitespace-pre-wrap">{msg.message}</p>
                  {msg.imageUrl && (
                    <a
                      href={msg.imageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 block overflow-hidden rounded-lg border border-black/10"
                    >
                      <img
                        src={msg.imageUrl}
                        alt="Chat attachment"
                        className="max-h-40 w-full object-cover"
                      />
                    </a>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {error && (
        <p className="border-t border-red-100 bg-red-50 px-4 py-2 text-[11px] font-medium text-red-700">
          {error}
        </p>
      )}

      {attachmentUrl && (
        <div className="flex items-center justify-between border-t border-slate-100 bg-emerald-50/60 px-4 py-2 text-xs">
          <span className="truncate font-medium text-emerald-900">Image attached to message</span>
          <button
            type="button"
            onClick={() => setAttachmentUrl(null)}
            className="font-semibold text-red-700 hover:underline"
          >
            Remove
          </button>
        </div>
      )}

      <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-slate-200 bg-white p-3">
        <label className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 shrink-0">
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileAttach}
            className="hidden"
          />
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
        </label>

        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message privately about this order..."
          className="min-h-[40px] flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
        />

        <button
          type="submit"
          disabled={sending || (!draft.trim() && !attachmentUrl)}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 shrink-0"
        >
          <Send className="h-3.5 w-3.5" />
          <span>Send</span>
        </button>
      </form>
    </div>
  );
}
