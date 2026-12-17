import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  FileText,
  Flag,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Store,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  AdminRecord,
  AuditLogEntry,
  BuyerTrustProfile,
  BuyerTrustTier,
  DisputeReport,
  FraudSignal,
  KycStatus,
  MerchantProfile,
  Order,
  ProductReport,
  UserProfileRecord,
} from '../types';
import { formatTimeShort, formatUgx } from '../utils/format';

interface AdminTrustCenterProps {
  authToken: string | null;
  merchants: MerchantProfile[];
  orders: Order[];
  buyerProfiles: BuyerTrustProfile[];
  fraudSignals: FraudSignal[];
  auditLog: AuditLogEntry[];
  onKycDecision: (merchantId: string, decision: KycStatus) => Promise<void>;
  onBuyerTrustChange: (phone: string, trustTier: BuyerTrustTier) => Promise<void>;
  onResolveDispute: (orderId: string, resolution: 'unlock' | 'refund') => Promise<void>;
  onResolveFraudSignal: (signalId: string) => Promise<void>;
  onRefreshState: () => Promise<void>;
  onResetDemo: () => Promise<void>;
}

interface AdminOverviewPayload {
  merchants: MerchantProfile[];
  users: UserProfileRecord[];
  admins: AdminRecord[];
  orders: Order[];
  reports: ProductReport[];
  disputes: DisputeReport[];
  fraudSignals: FraudSignal[];
  auditLog: AuditLogEntry[];
}

export function AdminTrustCenter({
  authToken,
  merchants: propMerchants,
  orders: propOrders,
  buyerProfiles,
  fraudSignals: propSignals,
  auditLog: propAudit,
  onKycDecision,
  onBuyerTrustChange,
  onResolveDispute,
  onResolveFraudSignal,
  onRefreshState,
  onResetDemo,
}: AdminTrustCenterProps) {
  const [activeTab, setActiveTab] = useState<
    'overview' | 'shops' | 'users' | 'orders' | 'disputes' | 'audit'
  >('overview');
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [kycError, setKycError] = useState<string | null>(null);
  const [adminEmailInput, setAdminEmailInput] = useState('');
  const [adminNameInput, setAdminNameInput] = useState('');
  const [adminActionMsg, setAdminActionMsg] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    if (!authToken) return;
    setLoadingOverview(true);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (res.ok) {
        setOverview((await res.json()) as AdminOverviewPayload);
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [authToken]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const merchants = overview?.merchants ?? propMerchants;
  const orders = overview?.orders ?? propOrders;
  const users = overview?.users ?? [];
  const admins = overview?.admins ?? [];
  const reports = overview?.reports ?? [];
  const disputes = overview?.disputes ?? [];
  const fraudSignals = overview?.fraudSignals ?? propSignals;
  const auditLog = overview?.auditLog ?? propAudit;

  const stats = useMemo(() => {
    let codTotalUgx = 0;
    let cashCollectedUgx = 0;
    let deliveredCount = 0;
    let paidCount = 0;
    let unpaidCount = 0;
    let cancelledCount = 0;

    for (const o of orders) {
      if (o.deliveryStatus === 'Cancelled' || o.deliveryStatus === 'Rejected') {
        cancelledCount += 1;
        continue;
      }
      codTotalUgx += o.totalUgx;
      if (o.deliveryStatus === 'Delivered') deliveredCount += 1;
      if (o.paymentStatus === 'Paid') {
        paidCount += 1;
        cashCollectedUgx += o.totalUgx;
      } else {
        unpaidCount += 1;
      }
    }

    return {
      totalShops: merchants.length,
      suspendedShops: merchants.filter((m) => m.suspended).length,
      pendingKyc: merchants.filter((m) => m.kycStatus === 'pending').length,
      totalOrders: orders.length,
      deliveredCount,
      paidCount,
      unpaidCount,
      cancelledCount,
      codTotalUgx,
      cashCollectedUgx,
      openReports: reports.filter((r) => r.status === 'open').length,
      openDisputes: disputes.filter((d) => d.status !== 'resolved').length,
      openFraud: fraudSignals.filter((s) => !s.resolved).length,
      lockedOrders: orders.filter((o) => Boolean(o.otpLockedUntil) && o.deliveryStatus !== 'Delivered'),
    };
  }, [merchants, orders, reports, disputes, fraudSignals]);

  const callAdminPatch = async (url: string, body?: unknown, method = 'PATCH') => {
    if (!authToken) return;
    setAdminActionMsg(null);
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok) {
      setAdminActionMsg(data.error || 'Admin action failed.');
      return;
    }
    await Promise.all([fetchOverview(), onRefreshState()]);
  };

  const handleGrantAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminEmailInput.trim()) return;
    await callAdminPatch(
      '/api/admin/admins',
      { email: adminEmailInput.trim(), displayName: adminNameInput.trim() || undefined },
      'POST'
    );
    setAdminEmailInput('');
    setAdminNameInput('');
    setAdminActionMsg('Admin access granted.');
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pb-16">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Platform Admin &amp; Trust Center
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage Shops, Sellers, Riders, Buyers, COD Orders, Disputes &amp; Security Audit Logs
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchOverview()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => void onResetDemo()}
            className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Sync Seed Shops
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total COD Volume</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {formatUgx(stats.codTotalUgx)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            {stats.totalOrders} orders · {stats.deliveredCount} delivered
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5">
          <p className="text-xs font-medium text-emerald-900">COD Cash Recorded</p>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-900 tabular-nums">
            {formatUgx(stats.cashCollectedUgx)}
          </p>
          <p className="mt-1.5 text-xs text-emerald-800">
            {stats.paidCount} paid · {stats.unpaidCount} awaiting delivery
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Shops &amp; Accounts</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {stats.totalShops} Shops · {users.length} Users
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            {stats.pendingKyc} KYC pending · {stats.suspendedShops} suspended
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5">
          <p className="text-xs font-medium text-amber-900">Trust &amp; Safety Queue</p>
          <p className="mt-2 font-mono text-2xl font-bold text-amber-950 tabular-nums">
            {stats.openDisputes} Disputes · {stats.openReports} Reports
          </p>
          <p className="mt-1.5 text-xs text-amber-800">
            {stats.openFraud} fraud signals · {stats.lockedOrders.length} OTP locks
          </p>
        </div>
      </section>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 pb-2">
        {(
          [
            ['overview', 'Overview', ShieldCheck],
            ['shops', `Shops & KYC (${merchants.length})`, Store],
            ['users', `Accounts & Admins (${users.length})`, Users],
            ['orders', `Orders & COD (${orders.length})`, Banknote],
            [
              'disputes',
              `Disputes & Reports (${stats.openDisputes + stats.openReports + stats.openFraud})`,
              Flag,
            ],
            ['audit', 'Audit Log', FileText],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
              activeTab === id
                ? 'bg-emerald-800 text-white'
                : 'bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {adminActionMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">
          {adminActionMsg}
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-bold text-slate-900">Platform Health Summary</h2>
            <dl className="mt-4 space-y-2.5 text-xs">
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-600">Verified Seller Shops</dt>
                <dd className="font-mono font-bold text-slate-900">
                  {merchants.filter((m) => m.verifiedBadge).length} / {merchants.length}
                </dd>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-600">Registered Customers</dt>
                <dd className="font-mono font-bold text-slate-900">
                  {users.filter((u) => u.role === 'customer').length}
                </dd>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-600">Registered Shop Owners</dt>
                <dd className="font-mono font-bold text-slate-900">
                  {users.filter((u) => u.role === 'merchant').length}
                </dd>
              </div>
              <div className="flex justify-between border-b border-slate-100 pb-2">
                <dt className="text-slate-600">Registered Boda Riders</dt>
                <dd className="font-mono font-bold text-slate-900">
                  {users.filter((u) => u.role === 'rider').length}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Cancelled / Rejected Orders</dt>
                <dd className="font-mono font-bold text-red-700">{stats.cancelledCount}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-bold text-slate-900">OTP Locked Orders Queue</h2>
            {stats.lockedOrders.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No orders are currently locked due to failed 6-digit delivery verification codes.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {stats.lockedOrders.map((order) => (
                  <div
                    key={order.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50/50 p-3 text-xs"
                  >
                    <div>
                      <p className="font-mono font-bold text-slate-900">
                        {order.orderNumber || order.id} · {formatUgx(order.totalUgx)}
                      </p>
                      <p className="text-slate-600">
                        {order.buyerName} ({order.buyerPhone})
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void onResolveDispute(order.id, 'unlock')}
                        className="rounded-lg bg-emerald-800 px-3 py-1.5 font-semibold text-white"
                      >
                        Unlock OTP
                      </button>
                      <button
                        type="button"
                        onClick={() => void onResolveDispute(order.id, 'refund')}
                        className="rounded-lg border border-red-300 px-3 py-1.5 font-semibold text-red-700"
                      >
                        Cancel Order
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: SHOPS & KYC */}
      {activeTab === 'shops' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <h2 className="text-lg font-bold text-slate-900">Shops, KYC Verification &amp; Suspensions</h2>
          {kycError && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{kycError}</span>
            </div>
          )}

          <div className="mt-4 divide-y divide-slate-100">
            {merchants.map((m) => {
              const namesMatch =
                m.ownerFullName.trim().toUpperCase() === m.momoRegisteredName.trim().toUpperCase();

              return (
                <div
                  key={m.id}
                  className="flex flex-col gap-4 py-4 first:pt-2 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{m.shopName}</span>
                      <span className="font-mono text-xs text-slate-500">/shop/{m.handle}</span>
                      {m.suspended && (
                        <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">
                          SUSPENDED
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>
                        NIN: <strong className="font-mono text-slate-900">{m.nin}</strong> ({m.ownerFullName})
                      </span>
                      <span>
                        Phone: <strong className="font-mono">{m.whatsappNumber}</strong>
                      </span>
                      {namesMatch ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          NIN Name Match ✓
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Name Mismatch ⚠️
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {m.kycStatus !== 'verified' && (
                      <button
                        type="button"
                        onClick={async () => {
                          setKycError(null);
                          try {
                            await onKycDecision(m.id, 'verified');
                            await fetchOverview();
                          } catch (err) {
                            setKycError(err instanceof Error ? err.message : 'KYC error');
                          }
                        }}
                        className="min-h-[36px] rounded-xl bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900"
                      >
                        Approve Verified
                      </button>
                    )}
                    {m.kycStatus !== 'rejected' && (
                      <button
                        type="button"
                        onClick={() => void onKycDecision(m.id, 'rejected').then(fetchOverview)}
                        className="min-h-[36px] rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Reject KYC
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void callAdminPatch(`/api/admin/shops/${encodeURIComponent(m.id)}/suspend`, {
                          suspended: !m.suspended,
                        })
                      }
                      className={`min-h-[36px] rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                        m.suspended
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-red-200 bg-red-50 text-red-700'
                      }`}
                    >
                      {m.suspended ? 'Unsuspend Shop' : 'Suspend Shop'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* TAB 3: ACCOUNTS & ADMIN ASSIGNMENT */}
      {activeTab === 'users' && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-emerald-800" />
              <h2 className="text-base font-bold text-slate-900">
                Assign Platform Admin Role ({admins.length} Admins)
              </h2>
            </div>
            <form onSubmit={handleGrantAdmin} className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="email"
                required
                placeholder="Google email address"
                value={adminEmailInput}
                onChange={(e) => setAdminEmailInput(e.target.value)}
                className="min-h-[40px] flex-1 rounded-xl border border-slate-200 px-3 text-xs"
              />
              <input
                type="text"
                placeholder="Display Name (optional)"
                value={adminNameInput}
                onChange={(e) => setAdminNameInput(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 px-3 text-xs"
              />
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-emerald-800 px-4 text-xs font-semibold text-white hover:bg-emerald-900"
              >
                Grant Admin Role
              </button>
            </form>
            <div className="mt-3 flex flex-wrap gap-2">
              {admins.map((a) => (
                <span
                  key={a.email}
                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-900"
                >
                  {a.email}
                </span>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <h2 className="text-base font-bold text-slate-900">
              Platform Accounts (Customers, Sellers &amp; Riders)
            </h2>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2 pr-3 font-semibold">Name &amp; Email</th>
                    <th className="pb-2 pr-3 font-semibold">Role</th>
                    <th className="pb-2 pr-3 font-semibold">Phone</th>
                    <th className="pb-2 pr-3 font-semibold">Status</th>
                    <th className="pb-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.uid}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-slate-900">{u.displayName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{u.email}</p>
                      </td>
                      <td className="py-2.5 pr-3 uppercase font-mono text-[11px] font-semibold">
                        {u.role}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-600">{u.phone || '—'}</td>
                      <td className="py-2.5 pr-3">
                        {u.suspended ? (
                          <span className="font-semibold text-red-700">Suspended</span>
                        ) : (
                          <span className="font-semibold text-emerald-700">Active</span>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        {u.role !== 'admin' && (
                          <button
                            type="button"
                            onClick={() =>
                              void callAdminPatch(
                                `/api/admin/users/${encodeURIComponent(u.uid)}/suspend`,
                                { suspended: !u.suspended }
                              )
                            }
                            className="font-semibold text-red-700 hover:underline"
                          >
                            {u.suspended ? 'Unsuspend' : 'Suspend'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <h2 className="text-base font-bold text-slate-900">Buyer Phone Trust Monitor</h2>
            <div className="mt-3 divide-y divide-slate-100">
              {buyerProfiles.map((buyer) => (
                <div
                  key={buyer.phone}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      {buyer.name} ({buyer.phone})
                    </p>
                    <p className="text-slate-500">
                      {buyer.completedOrders} delivered · {buyer.failedPodCount} failed attempts
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold">
                      {buyer.trustTier}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void onBuyerTrustChange(
                          buyer.phone,
                          buyer.trustTier === 'flagged' ? 'trusted' : 'flagged'
                        )
                      }
                      className="font-semibold text-emerald-800 hover:underline"
                    >
                      {buyer.trustTier === 'flagged' ? 'Restore' : 'Flag'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: ORDERS & COD PAYMENTS */}
      {activeTab === 'orders' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <h2 className="text-lg font-bold text-slate-900">All Platform COD Orders</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="pb-2 pr-3 font-semibold">Order #</th>
                  <th className="pb-2 pr-3 font-semibold">Buyer</th>
                  <th className="pb-2 pr-3 font-semibold">Delivery</th>
                  <th className="pb-2 pr-3 font-semibold">Payment</th>
                  <th className="pb-2 text-right font-semibold">Total COD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900">
                      {o.orderNumber || o.id}
                    </td>
                    <td className="py-2.5 pr-3">
                      {o.buyerName} <span className="font-mono text-slate-500">({o.buyerPhone})</span>
                    </td>
                    <td className="py-2.5 pr-3">{o.deliveryStatus}</td>
                    <td className="py-2.5 pr-3">{o.paymentStatus}</td>
                    <td className="py-2.5 text-right font-mono font-bold text-slate-900">
                      {formatUgx(o.totalUgx)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 5: DISPUTES, REPORTED PRODUCTS & FRAUD SIGNALS */}
      {activeTab === 'disputes' && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-bold text-slate-900">Order Disputes ({disputes.length})</h2>
            {disputes.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No disputes filed.</p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100">
                {disputes.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        Order {d.orderId} · Opened by {d.openedByName} ({d.openedByRole})
                      </p>
                      <p className="text-slate-600">{d.reason}</p>
                    </div>
                    {d.status === 'resolved' ? (
                      <span className="font-semibold text-emerald-700">Resolved ✓</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void callAdminPatch(`/api/disputes/${encodeURIComponent(d.id)}/resolve`, {
                            status: 'resolved',
                            note: 'Resolved by Admin Trust Center',
                          })
                        }
                        className="rounded-lg bg-emerald-800 px-3 py-1.5 font-semibold text-white"
                      >
                        Mark Resolved
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-bold text-slate-900">
              Reported Product Listings ({reports.length})
            </h2>
            {reports.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No product reports filed.</p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100">
                {reports.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        Product {r.productId} · Reported by {r.reporterName}
                      </p>
                      <p className="text-slate-600">{r.reason}</p>
                    </div>
                    {r.status !== 'open' ? (
                      <span className="font-semibold text-slate-500">{r.status}</span>
                    ) : (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void callAdminPatch(
                              `/api/admin/reports/${encodeURIComponent(r.id)}`,
                              { status: 'reviewed' }
                            )
                          }
                          className="rounded-lg bg-emerald-800 px-3 py-1.5 font-semibold text-white"
                        >
                          Mark Reviewed
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void callAdminPatch(
                              `/api/admin/reports/${encodeURIComponent(r.id)}`,
                              { status: 'dismissed' }
                            )
                          }
                          className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-bold text-slate-900">Automated Fraud Signals</h2>
            <div className="mt-3 divide-y divide-slate-100">
              {fraudSignals.map((sig) => (
                <div
                  key={sig.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                >
                  <div>
                    <span className="font-mono font-semibold text-amber-900">{sig.signalType}</span>
                    <p className="mt-0.5 text-slate-700">{sig.summary}</p>
                  </div>
                  {sig.resolved ? (
                    <span className="font-semibold text-emerald-700">Resolved ✓</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        void onResolveFraudSignal(sig.id).then(fetchOverview)
                      }
                      className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Mark Reviewed
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 6: AUDIT LOG */}
      {activeTab === 'audit' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <h2 className="text-lg font-bold text-slate-900">Immutable Security &amp; Delivery Audit Log</h2>
          <div className="mt-4 max-h-96 overflow-x-auto overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="pb-2 pr-3 font-semibold">Timestamp</th>
                  <th className="pb-2 pr-3 font-semibold">Actor</th>
                  <th className="pb-2 pr-3 font-semibold">Action</th>
                  <th className="pb-2 pr-3 font-semibold">Order</th>
                  <th className="pb-2 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLog.slice(0, 50).map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {formatTimeShort(entry.timestamp)}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] font-semibold text-slate-700">
                      {entry.actorRole}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] font-semibold text-slate-900">
                      {entry.action}
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">
                      {entry.orderId || '—'}
                    </td>
                    <td className="py-2 font-mono text-[11px] text-slate-500">
                      {entry.meta ? JSON.stringify(entry.meta) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
