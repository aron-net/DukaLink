import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  Bike,
  CheckCircle2,
  KeyRound,
  LogIn,
  MapPin,
  MessageSquare,
  Phone,
  Truck,
} from 'lucide-react';
import type { AuthSessionUser, Order, OrderMessage } from '../types';
import { formatTimeShort, formatUgx } from '../utils/format';
import { OrderChatPanel } from './OrderChatPanel';

interface RiderDashboardProps {
  authUser: AuthSessionUser | null;
  authToken: string | null;
  orders: Order[];
  incomingChatMessages: OrderMessage[];
  onSignInGoogle: () => Promise<void>;
  onActivateRiderRole: (phone: string) => Promise<void>;
  onOrderUpdated: (order: Order) => void;
}

export function RiderDashboard({
  authUser,
  authToken,
  orders,
  incomingChatMessages,
  onSignInGoogle,
  onActivateRiderRole,
  onOrderUpdated,
}: RiderDashboardProps) {
  const [riderPhoneInput, setRiderPhoneInput] = useState(authUser?.phone || '+256 7');
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [openChatOrderId, setOpenChatOrderId] = useState<string | null>(null);

  const assignedOrders = useMemo(() => {
    if (!authUser) return [];
    if (authUser.role === 'admin') {
      return orders.filter(
        (o) =>
          o.deliveryStatus !== 'Cancelled' &&
          o.deliveryStatus !== 'Rejected'
      );
    }
    return orders.filter((o) => o.assignedRiderUid === authUser.uid);
  }, [orders, authUser]);

  if (!authUser) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xs sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800">
            <Bike className="h-6 w-6" />
          </div>
          <h1 className="mt-3 text-xl font-bold text-slate-900">Boda Rider Delivery Portal</h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            Sign in with Google to access your assigned DukaLink UG deliveries, view customer
            gate instructions, verify 6-digit buyer codes, and record Cash on Delivery payments.
          </p>
          <button
            type="button"
            onClick={() => void onSignInGoogle()}
            className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white hover:bg-emerald-900"
          >
            <LogIn className="h-4 w-4" />
            <span>Sign in with Google (Rider)</span>
          </button>
        </div>
      </div>
    );
  }

  if (authUser.role === 'customer') {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
          <h1 className="text-lg font-bold text-slate-900">Register as a Boda Rider</h1>
          <p className="mt-1 text-xs text-slate-600">
            Add your active Ugandan phone number so DukaLink sellers can assign deliveries directly to your account ({authUser.email}).
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await onActivateRiderRole(riderPhoneInput);
            }}
            className="mt-4 space-y-3"
          >
            <input
              type="tel"
              required
              value={riderPhoneInput}
              onChange={(e) => setRiderPhoneInput(e.target.value)}
              placeholder="+256 776 000 000"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm"
            />
            <button
              type="submit"
              className="min-h-[46px] w-full rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900"
            >
              Activate Rider Account
            </button>
          </form>
        </div>
      </div>
    );
  }

  const handleMarkOutForDelivery = async (order: Order) => {
    if (!authToken) return;
    setBusyOrderId(order.id);
    setErrors((p) => ({ ...p, [order.id]: '' }));
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ action: 'out_for_delivery' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed.');
      onOrderUpdated(data.order);
    } catch (err) {
      setErrors((p) => ({
        ...p,
        [order.id]: err instanceof Error ? err.message : 'Status update failed.',
      }));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleVerifyOtp = async (order: Order) => {
    if (!authToken) return;
    const code = (otpInputs[order.id] || '').trim();
    if (!/^\d{6}$/.test(code)) {
      setErrors((p) => ({ ...p, [order.id]: 'Enter the exact 6-digit code from the buyer.' }));
      return;
    }
    setBusyOrderId(order.id);
    setErrors((p) => ({ ...p, [order.id]: '' }));
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/verify-delivery-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ otp: code }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Code verification failed.');
      setOtpInputs((p) => ({ ...p, [order.id]: '' }));
      onOrderUpdated(data.order);
    } catch (err) {
      setErrors((p) => ({
        ...p,
        [order.id]: err instanceof Error ? err.message : 'Verification failed.',
      }));
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleRecordCashCollected = async (order: Order) => {
    if (!authToken) return;
    setBusyOrderId(order.id);
    setErrors((p) => ({ ...p, [order.id]: '' }));
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(order.id)}/record-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ amountCollectedUgx: order.totalUgx, method: 'Cash' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not record cash.');
      onOrderUpdated(data.order);
    } catch (err) {
      setErrors((p) => ({
        ...p,
        [order.id]: err instanceof Error ? err.message : 'Payment confirmation failed.',
      }));
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 pb-24 pt-6 sm:px-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Rider Dispatch Console</h1>
            <p className="text-xs text-slate-500">
              Signed in as {authUser.displayName} · Only deliveries assigned to you appear here.
            </p>
          </div>
          <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1 font-mono text-xs font-semibold text-emerald-900 tabular-nums">
            {assignedOrders.length} Assigned
          </span>
        </div>
      </div>

      {assignedOrders.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <Bike className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 text-base font-bold text-slate-900">No deliveries assigned yet</h2>
          <p className="mt-1 text-xs text-slate-500">
            Ask a shop owner to assign your rider account ({authUser.email}) to an active order.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {assignedOrders.map((order) => {
            const isOut =
              order.deliveryStatus === 'Out for Delivery' ||
              order.deliveryStatus === 'Delivery Verification Pending';
            const isDelivered = order.deliveryStatus === 'Delivered';
            const isPaid = order.paymentStatus === 'Paid';

            return (
              <article
                key={order.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-base font-bold text-slate-900">
                        {order.orderNumber}
                      </span>
                      <span className="text-xs text-slate-400">·</span>
                      <span className="text-xs text-slate-500">{formatTimeShort(order.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-slate-900">{order.buyerName}</p>
                    <a
                      href={`tel:${order.buyerPhone.replace(/\s+/g, '')}`}
                      className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs font-semibold text-emerald-800 hover:underline"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      <span>{order.buyerPhone}</span>
                    </a>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                      {order.deliveryStatus}
                    </span>
                    <span
                      className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                        isPaid
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {order.paymentStatus}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 p-3.5 text-xs space-y-1.5">
                  <p className="flex items-start gap-1.5 font-semibold text-slate-900">
                    <MapPin className="mt-0.5 h-4 w-4 text-emerald-700 shrink-0" />
                    <span>
                      {order.townArea || order.deliveryZoneLabel}, {order.district || 'Kampala'} —{' '}
                      {order.deliveryAddress || order.deliveryLandmark}
                    </span>
                  </p>
                  {order.deliveryInstructions && (
                    <p className="pl-5 text-slate-600">Note: {order.deliveryInstructions}</p>
                  )}
                  <p className="pl-5 font-mono font-bold text-emerald-900 tabular-nums">
                    Collect Cash: {formatUgx(order.totalUgx)}
                  </p>
                </div>

                {!isOut && !isDelivered && (
                  <button
                    type="button"
                    disabled={busyOrderId === order.id}
                    onClick={() => handleMarkOutForDelivery(order)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Truck className="h-4 w-4" />
                    <span>Start Ride (Mark Out for Delivery)</span>
                  </button>
                )}

                {!isDelivered && (
                  <div className="rounded-xl border border-slate-200 p-3.5">
                    <label className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                      <KeyRound className="h-4 w-4 text-emerald-700" />
                      <span>Ask Buyer for Their 6-Digit Delivery Code</span>
                    </label>
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="6-digit code"
                        value={otpInputs[order.id] || ''}
                        onChange={(e) =>
                          setOtpInputs((p) => ({
                            ...p,
                            [order.id]: e.target.value.replace(/\D/g, ''),
                          }))
                        }
                        className="min-h-[44px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-center font-mono text-lg font-bold tracking-[0.25em]"
                      />
                      <button
                        type="button"
                        disabled={busyOrderId === order.id}
                        onClick={() => handleVerifyOtp(order)}
                        className="min-h-[44px] rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900"
                      >
                        Verify Delivery
                      </button>
                    </div>
                  </div>
                )}

                {isDelivered && !isPaid && (
                  <button
                    type="button"
                    disabled={busyOrderId === order.id}
                    onClick={() => handleRecordCashCollected(order)}
                    className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900"
                  >
                    <Banknote className="h-4 w-4" />
                    <span>Confirm Cash Payment Collected ({formatUgx(order.totalUgx)})</span>
                  </button>
                )}

                {isDelivered && isPaid && (
                  <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Delivery Verified &amp; Cash Payment Recorded (Order Completed)</span>
                  </div>
                )}

                {errors[order.id] && (
                  <p className="flex items-center gap-1.5 text-xs font-medium text-red-700">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{errors[order.id]}</span>
                  </p>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setOpenChatOrderId((p) => (p === order.id ? null : order.id))
                  }
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>{openChatOrderId === order.id ? 'Hide Order Chat' : 'Message Buyer / Seller'}</span>
                </button>

                {openChatOrderId === order.id && (
                  <OrderChatPanel
                    order={order}
                    currentRole="rider"
                    authToken={authToken}
                    incomingMessages={incomingChatMessages}
                  />
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
