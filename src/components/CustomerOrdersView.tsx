import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  LogIn,
  MapPin,
  MessageSquare,
  PackageCheck,
  Search,
  ShieldCheck,
  Star,
  Truck,
  XCircle,
} from 'lucide-react';
import type { AuthSessionUser, MerchantProfile, Order, OrderMessage } from '../types';
import { formatTimeShort, formatUgx } from '../utils/format';
import { OrderChatPanel } from './OrderChatPanel';

const GUEST_TOKENS_KEY = 'dukalink_guest_order_tokens_v1';

export function saveGuestOrderToken(orderId: string, token: string): void {
  try {
    const raw = localStorage.getItem(GUEST_TOKENS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[orderId] = token;
    localStorage.setItem(GUEST_TOKENS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function loadGuestOrderTokens(): Record<string, string> {
  try {
    const raw = localStorage.getItem(GUEST_TOKENS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

interface CustomerOrdersViewProps {
  authUser: AuthSessionUser | null;
  authToken: string | null;
  merchants: MerchantProfile[];
  orders: Order[];
  incomingChatMessages: OrderMessage[];
  onSignInGoogle: () => Promise<void>;
  onRefreshOrders: () => Promise<void>;
}

const STEPS = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready for Delivery',
  'Out for Delivery',
  'Delivered',
] as const;

export function CustomerOrdersView({
  authUser,
  authToken,
  merchants,
  orders: serverOrders,
  incomingChatMessages,
  onSignInGoogle,
  onRefreshOrders,
}: CustomerOrdersViewProps) {
  const [guestOrders, setGuestOrders] = useState<Order[]>([]);
  const [lookupOrderNum, setLookupOrderNum] = useState('');
  const [lookupPhone, setLookupPhone] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [chatOpenOrderId, setChatOpenOrderId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);

  // Review & Dispute state
  const [reviewOrderId, setReviewOrderId] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewDoneIds, setReviewDoneIds] = useState<Set<string>>(new Set());

  const [disputeOrderId, setDisputeOrderId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeSentId, setDisputeSentId] = useState<string | null>(null);

  const guestTokens = loadGuestOrderTokens();

  // Auto-load any guest orders stored in this browser's guestAccessToken vault
  useEffect(() => {
    const entries = Object.entries(guestTokens);
    if (entries.length === 0) return;
    let active = true;
    Promise.all(
      entries.slice(0, 6).map(([orderId, token]) =>
        fetch(`/api/orders/${encodeURIComponent(orderId)}?token=${encodeURIComponent(token)}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((d: { order?: Order } | null) =>
            d?.order ? { ...d.order, guestAccessToken: token } : null
          )
          .catch(() => null)
      )
    ).then((results) => {
      if (!active) return;
      const valid = results.filter((o): o is Order & { guestAccessToken: string } => Boolean(o));
      if (valid.length > 0) setGuestOrders(valid);
    });
    return () => {
      active = false;
    };
  }, [serverOrders.length]);

  const combinedOrders = (() => {
    const byId = new Map<string, Order>();
    for (const o of guestOrders) byId.set(o.id, o);
    for (const o of serverOrders) {
      if (!authUser || o.buyerUid === authUser.uid) {
        byId.set(o.id, o);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  })();

  const handleGuestLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    setLookupBusy(true);
    try {
      const res = await fetch(
        `/api/orders?orderNumber=${encodeURIComponent(
          lookupOrderNum.trim()
        )}&phone=${encodeURIComponent(lookupPhone.trim())}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not find order.');
      const found = (data.orders || []) as Order[];
      setGuestOrders((prev) => {
        const ids = new Set(found.map((f) => f.id));
        return [...found, ...prev.filter((p) => !ids.has(p.id))];
      });
      if (found[0]) setSelectedOrderId(found[0].id);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Order lookup failed.');
    } finally {
      setLookupBusy(false);
    }
  };

  const getOrderTokens = (order: Order): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const gt = order.guestAccessToken || guestTokens[order.id];
    if (gt) headers['x-guest-order-token'] = gt;
    return headers;
  };

  const handleCancelOrder = async (order: Order) => {
    setActionError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getOrderTokens(order) },
        body: JSON.stringify({ action: 'cancel', reason: 'Cancelled by buyer' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not cancel order.');
      setGuestOrders((prev) => prev.map((o) => (o.id === order.id ? data.order : o)));
      await onRefreshOrders();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Cancellation failed.');
    }
  };

  const handleConfirmReceipt = async (order: Order) => {
    setActionError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/confirm-receipt`, {
        method: 'POST',
        headers: getOrderTokens(order),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not confirm receipt.');
      setGuestOrders((prev) => prev.map((o) => (o.id === order.id ? data.order : o)));
      await onRefreshOrders();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed.');
    }
  };

  const handleSubmitReview = async (order: Order) => {
    if (reviewComment.trim().length < 3) return;
    setActionError(null);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getOrderTokens(order) },
        body: JSON.stringify({
          rating: reviewRating,
          comment: reviewComment.trim(),
          productId: order.items[0]?.productId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Review failed.');
      setReviewDoneIds((prev) => new Set([...prev, order.id]));
      setReviewOrderId(null);
      setReviewComment('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not post review.');
    }
  };

  const handleSubmitDispute = async (order: Order) => {
    if (disputeReason.trim().length < 5) return;
    setActionError(null);
    try {
      const res = await fetch('/api/disputes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getOrderTokens(order) },
        body: JSON.stringify({ orderId: order.id, reason: disputeReason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Dispute submission failed.');
      setDisputeSentId(order.id);
      setDisputeOrderId(null);
      setDisputeReason('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Dispute failed.');
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 pb-24 pt-6 sm:px-6 lg:px-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            My Orders &amp; Delivery Tracking
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Track live Cash on Delivery status, chat privately with sellers, and view your secret 6-digit delivery code when dispatched.
          </p>
        </div>
        {!authUser && (
          <button
            type="button"
            onClick={() => void onSignInGoogle()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900 shrink-0"
          >
            <LogIn className="h-4 w-4" />
            <span>Sign in with Google to Sync Orders</span>
          </button>
        )}
      </div>

      {/* Guest Order Lookup */}
      <form
        onSubmit={handleGuestLookup}
        className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
      >
        <h2 className="text-sm font-bold text-slate-900">Find a Guest Order</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Ordered without signing in? Enter your Order Number and Ugandan Phone Number.
        </p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="text"
            required
            value={lookupOrderNum}
            onChange={(e) => setLookupOrderNum(e.target.value)}
            placeholder="Order # (e.g. DL-8405)"
            className="min-h-[42px] rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm focus:border-emerald-700 focus:outline-none"
          />
          <input
            type="tel"
            required
            value={lookupPhone}
            onChange={(e) => setLookupPhone(e.target.value)}
            placeholder="Phone (+256 7XX...)"
            className="min-h-[42px] rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm focus:border-emerald-700 focus:outline-none"
          />
          <button
            type="submit"
            disabled={lookupBusy}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Search className="h-4 w-4" />
            <span>{lookupBusy ? 'Searching...' : 'Track Order'}</span>
          </button>
        </div>
        {lookupError && <p className="mt-2 text-xs font-medium text-red-700">{lookupError}</p>}
      </form>

      {actionError && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {combinedOrders.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <Truck className="mx-auto h-10 w-10 text-slate-300" />
          <h3 className="mt-3 text-base font-bold text-slate-900">No orders displayed yet</h3>
          <p className="mt-1 text-xs text-slate-500">
            Place a Cash on Delivery order or look up your Order Number above.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {combinedOrders.map((order) => {
            const shop = merchants.find((m) => m.id === order.merchantId);
            const showOtp =
              Boolean(order.otpVisibleCode) &&
              (order.deliveryStatus === 'Out for Delivery' ||
                order.deliveryStatus === 'Delivery Verification Pending');
            const canCancel = ['Pending', 'Accepted', 'Preparing'].includes(order.deliveryStatus);
            const isDelivered = order.deliveryStatus === 'Delivered';
            const stepIdx = STEPS.indexOf(order.deliveryStatus as (typeof STEPS)[number]);
            const isChatOpen = chatOpenOrderId === order.id || selectedOrderId === order.id;

            return (
              <article
                key={order.id}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold text-slate-900">
                        {order.orderNumber}
                      </span>
                      <span className="text-xs text-slate-400">·</span>
                      <span className="text-xs font-semibold text-emerald-900">
                        {shop?.shopName || order.merchantId}
                      </span>
                      <span className="text-xs text-slate-400">·</span>
                      <span className="text-xs text-slate-500">
                        {formatTimeShort(order.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">
                      {order.items.map((i) => `${i.quantity}× ${i.title} (${i.variant})`).join(', ')}
                    </p>
                  </div>

                  {/* Separate Delivery Status and Payment Status Badges */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                        order.deliveryStatus === 'Delivered'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : order.deliveryStatus === 'Cancelled' ||
                            order.deliveryStatus === 'Rejected'
                          ? 'border-red-200 bg-red-50 text-red-900'
                          : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      {order.deliveryStatus === 'Delivered' ? (
                        <PackageCheck className="h-3.5 w-3.5" />
                      ) : order.deliveryStatus === 'Cancelled' ||
                        order.deliveryStatus === 'Rejected' ? (
                        <XCircle className="h-3.5 w-3.5" />
                      ) : (
                        <Truck className="h-3.5 w-3.5" />
                      )}
                      <span>Delivery: {order.deliveryStatus}</span>
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                        order.paymentStatus === 'Paid'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      <span>{order.paymentStatus}</span>
                    </span>
                  </div>
                </div>

                {/* Progress Bar */}
                {stepIdx >= 0 && (
                  <div className="mt-4 grid grid-cols-6 gap-1.5">
                    {STEPS.map((st, idx) => (
                      <div key={st} className="min-w-0">
                        <div
                          className={`h-1.5 rounded-full ${
                            idx <= stepIdx ? 'bg-emerald-700' : 'bg-slate-200'
                          }`}
                        />
                        <p className="mt-1 truncate text-[10px] font-medium text-slate-500">
                          {st}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {/* Secret 6-Digit Delivery OTP Card — strictly shown ONLY when Out for Delivery */}
                {showOtp && (
                  <div className="mt-4 rounded-2xl border-2 border-amber-300 bg-amber-50/80 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <KeyRound className="h-5 w-5 text-amber-800 shrink-0" />
                        <div>
                          <p className="text-xs font-bold uppercase tracking-wide text-amber-950">
                            Secret 6-Digit Delivery Verification Code
                          </p>
                          <p className="mt-0.5 text-xs font-medium text-amber-900">
                            Keep your delivery code private. Only share it with the rider after your product has physically arrived and you have received it.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-xl border border-amber-300 bg-white px-4 py-2 font-mono text-2xl font-bold tracking-[0.25em] text-slate-900 tabular-nums">
                          {order.otpVisibleCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(order.otpVisibleCode || '').catch(() => {});
                            setCopiedCodeId(order.id);
                            window.setTimeout(() => setCopiedCodeId(null), 1500);
                          }}
                          className="min-h-[40px] rounded-xl border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-950 hover:bg-amber-100"
                        >
                          <Copy className="h-4 w-4" />
                          {copiedCodeId === order.id ? ' Copied' : ''}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Totals + Delivery Info */}
                <div className="mt-4 grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-3.5 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-slate-500">Delivery Location</span>
                    <p className="mt-0.5 flex items-center gap-1 font-semibold text-slate-900">
                      <MapPin className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                      <span>
                        {order.townArea || order.deliveryZoneLabel}, {order.district || 'Kampala'}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500">{order.deliveryAddress || order.deliveryLandmark}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Assigned Rider / Courier</span>
                    <p className="mt-0.5 font-semibold text-slate-900">
                      {order.riderName || 'Seller preparing dispatch'}
                    </p>
                    {order.riderPhone && (
                      <p className="font-mono text-[11px] text-slate-500">{order.riderPhone}</p>
                    )}
                  </div>
                  <div className="sm:text-right">
                    <span className="text-slate-500">Cash Due on Delivery</span>
                    <p className="mt-0.5 font-mono text-base font-bold text-emerald-900 tabular-nums">
                      {formatUgx(order.totalUgx)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Subtotal {formatUgx(order.subtotalUgx)} + Delivery {formatUgx(order.deliveryFeeUgx)}
                    </p>
                  </div>
                </div>

                {/* Action Row */}
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      setChatOpenOrderId((prev) => (prev === order.id ? null : order.id))
                    }
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-900"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>{isChatOpen ? 'Hide Order Chat' : 'Chat with Seller'}</span>
                  </button>

                  {canCancel && (
                    <button
                      type="button"
                      onClick={() => handleCancelOrder(order)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>Cancel Order</span>
                    </button>
                  )}

                  {isDelivered && !order.buyerConfirmedReceiptAt && (
                    <button
                      type="button"
                      onClick={() => handleConfirmReceipt(order)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Confirm Product Condition</span>
                    </button>
                  )}

                  {isDelivered && !reviewDoneIds.has(order.id) && (
                    <button
                      type="button"
                      onClick={() =>
                        setReviewOrderId((prev) => (prev === order.id ? null : order.id))
                      }
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Star className="h-3.5 w-3.5 text-amber-500" />
                      <span>Leave Review</span>
                    </button>
                  )}

                  {order.deliveryStatus !== 'Cancelled' && disputeSentId !== order.id && (
                    <button
                      type="button"
                      onClick={() =>
                        setDisputeOrderId((prev) => (prev === order.id ? null : order.id))
                      }
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-red-700"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>Report Issue</span>
                    </button>
                  )}
                </div>

                {disputeSentId === order.id && (
                  <p className="mt-2 text-xs font-semibold text-amber-800">
                    Issue reported to Platform Admin Trust Center.
                  </p>
                )}

                {reviewOrderId === order.id && (
                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <p className="text-xs font-bold text-slate-900">
                      Rate {order.items[0]?.title}
                    </p>
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setReviewRating(n)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                            reviewRating >= n
                              ? 'border-amber-400 bg-amber-50 text-amber-800'
                              : 'border-slate-200 bg-white text-slate-400'
                          }`}
                        >
                          {n}★
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={2}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="How was the product quality and boda delivery?"
                      className="w-full rounded-xl border border-slate-200 bg-white p-2.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleSubmitReview(order)}
                      className="min-h-[38px] rounded-xl bg-emerald-800 px-4 py-1.5 text-xs font-semibold text-white"
                    >
                      Submit Review
                    </button>
                  </div>
                )}

                {disputeOrderId === order.id && (
                  <div className="mt-4 rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-2.5">
                    <p className="text-xs font-bold text-red-950">Open Trust Center Dispute</p>
                    <textarea
                      rows={2}
                      value={disputeReason}
                      onChange={(e) => setDisputeReason(e.target.value)}
                      placeholder="Describe the delivery or product issue..."
                      className="w-full rounded-xl border border-red-200 bg-white p-2.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleSubmitDispute(order)}
                      className="min-h-[38px] rounded-xl bg-red-700 px-4 py-1.5 text-xs font-semibold text-white"
                    >
                      Submit Dispute
                    </button>
                  </div>
                )}

                {isChatOpen && (
                  <div className="mt-4">
                    <OrderChatPanel
                      order={order}
                      currentRole="buyer"
                      authToken={authToken}
                      guestToken={order.guestAccessToken || guestTokens[order.id]}
                      incomingMessages={incomingChatMessages}
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
