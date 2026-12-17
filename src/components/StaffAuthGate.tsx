import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Building2,
  KeyRound,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Store,
  UserCheck,
} from 'lucide-react';
import { AuthSessionUser, MerchantProfile } from '../types';
import { DukaDocTab, DukaInfoModal } from './DukaInfoModal';

export interface RegisterShopPayload {
  shopName: string;
  location: string;
  category: string;
  description?: string;
  tiktokHandle: string;
  ownerFullName: string;
  nin: string;
  momoRegisteredName: string;
  momoNumber: string;
  whatsappNumber?: string;
  deliveryFeeUgx?: number;
  deliveryAreas?: string;
}

interface StaffAuthGateProps {
  targetRole: 'merchant' | 'admin';
  authUser: AuthSessionUser | null;
  authLoading: boolean;
  authError: string | null;
  merchants: MerchantProfile[];
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onClaimShop: (merchantId: string) => Promise<void>;
  onRegisterShop: (payload: RegisterShopPayload) => Promise<void>;
  onBackToBuyer: () => void;
  onSwitchToMerchant?: () => void;
}

export function StaffAuthGate({
  targetRole,
  authUser,
  authLoading,
  authError,
  merchants,
  onSignIn,
  onSignOut,
  onClaimShop,
  onRegisterShop,
  onBackToBuyer,
  onSwitchToMerchant,
}: StaffAuthGateProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // New Shop Registration fields
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [shopName, setShopName] = useState('');
  const [location, setLocation] = useState('Kampala Central, Uganda');
  const [category, setCategory] = useState('Fashion & Streetwear');
  const [description, setDescription] = useState('');
  const [tiktokHandle, setTiktokHandle] = useState('@');
  const [ownerFullName, setOwnerFullName] = useState('');
  const [nin, setNin] = useState('');
  const [momoRegisteredName, setMomoRegisteredName] = useState('');
  const [momoNumber, setMomoNumber] = useState('+256 7');
  const [deliveryFeeUgx, setDeliveryFeeUgx] = useState('5000');
  const [deliveryAreas, setDeliveryAreas] = useState('Kampala, Wakiso, Entebbe & Mukono');
  const [acceptedOwnerTerms, setAcceptedOwnerTerms] = useState(false);
  const [infoModalTab, setInfoModalTab] = useState<DukaDocTab | null>(null);

  const unclaimedMerchants = merchants.filter((m) => !m.ownerUid);

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setBusyAction('signin');
    try {
      await onSignIn();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Google sign-in could not be completed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClaim = async (merchantId: string) => {
    setLocalError(null);
    setBusyAction(`claim-${merchantId}`);
    try {
      await onClaimShop(merchantId);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not claim this shop.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setBusyAction('register');
    try {
      await onRegisterShop({
        shopName,
        location,
        category,
        description,
        tiktokHandle,
        ownerFullName,
        nin,
        momoRegisteredName,
        momoNumber,
        whatsappNumber: momoNumber,
        deliveryFeeUgx: Number(deliveryFeeUgx) || 5000,
        deliveryAreas,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not register shop.');
    } finally {
      setBusyAction(null);
    }
  };

  const displayError = localError || authError;

  // 1. Not signed in yet
  if (!authUser) {
    const isMerchantTarget = targetRole === 'merchant';
    return (
      <div className="mx-auto max-w-xl px-4 pb-24 pt-8 sm:px-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800">
              {isMerchantTarget ? (
                <Store className="h-6 w-6" />
              ) : (
                <ShieldCheck className="h-6 w-6" />
              )}
            </div>
            <div>
              <span className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                {isMerchantTarget ? 'Shop Owner Portal' : 'Platform Trust Center'}
              </span>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                {isMerchantTarget
                  ? 'Sign in to Manage Your Shop'
                  : 'Admin Authentication Required'}
              </h1>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            {isMerchantTarget
              ? 'Sign in with Google to customize your DukaLink shop, publish products, create AI marketing videos & voiceovers, manage Cash on Delivery orders, and verify 6-digit buyer codes.'
              : 'Shop suspensions, KYC verification, dispute resolution, reported listings, and fraud monitoring are restricted to verified platform Admins.'}
          </p>

          {displayError && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{displayError}</span>
            </div>
          )}

          <div className="mt-6 space-y-3">
            <button
              type="button"
              disabled={authLoading || busyAction === 'signin'}
              onClick={handleGoogleSignIn}
              className="flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <KeyRound className="h-4 w-4" />
              <span>
                {authLoading || busyAction === 'signin'
                  ? 'Connecting Google Account...'
                  : isMerchantTarget
                  ? 'Sign in with Google (Shop Owner)'
                  : 'Sign in with Google (Admin)'}
              </span>
            </button>

            <button
              type="button"
              onClick={onBackToBuyer}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Storefront</span>
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-4 border-t border-slate-100 pt-4 text-xs text-slate-500">
            <button
              type="button"
              onClick={() => setInfoModalTab('owner_terms')}
              className="font-semibold text-emerald-800 underline-offset-2 hover:underline"
            >
              Shop Owner Terms &amp; Conditions
            </button>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <button
              type="button"
              onClick={() => setInfoModalTab('about')}
              className="font-semibold text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline"
            >
              About DukaLink UG
            </button>
          </div>
        </div>

        <DukaInfoModal
          isOpen={infoModalTab !== null}
          initialTab={infoModalTab ?? 'owner_terms'}
          scope="owner"
          onClose={() => setInfoModalTab(null)}
          onSelectTab={(tab) => setInfoModalTab(tab)}
        />
      </div>
    );
  }

  // 2. Signed in as non-Admin trying to view Admin Trust Center
  if (targetRole === 'admin' && authUser.role !== 'admin') {
    return (
      <div className="mx-auto max-w-xl px-4 pb-24 pt-8 sm:px-6">
        <div className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-800">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <div>
              <span className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                Admin Access Restricted
              </span>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                Not Authorized for Trust Center
              </h1>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            You are currently signed in as{' '}
            <strong className="font-semibold text-slate-900">{authUser.email}</strong> (
            {authUser.role}). Only verified platform Admins can manage platform accounts, review
            KYC documents, resolve disputes, or manage security logs.
          </p>

          {displayError && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{displayError}</span>
            </div>
          )}

          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {onSwitchToMerchant && (
              <button
                type="button"
                onClick={onSwitchToMerchant}
                className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-900"
              >
                <Store className="h-4 w-4" />
                <span>Open Owner Portal</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleGoogleSignIn}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50"
            >
              <KeyRound className="h-4 w-4" />
              <span>Switch Google Account</span>
            </button>
          </div>

          <div className="mt-3 flex items-center justify-between pt-2 text-xs text-slate-500">
            <button
              type="button"
              onClick={onBackToBuyer}
              className="font-medium text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline"
            >
              Return to Storefront
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1 font-medium text-red-700 hover:text-red-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 3. Signed in to Merchant Hub with no owned shop yet (and not Admin)
  return (
    <div className="mx-auto max-w-2xl px-4 pb-24 pt-6 sm:px-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-emerald-800">
                Signed in as {authUser.displayName}
              </p>
              <h1 className="text-lg font-bold text-slate-900">
                Link or Register Your DukaLink Shop
              </h1>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        {displayError && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{displayError}</span>
          </div>
        )}

        {!showRegisterForm && unclaimedMerchants.length > 0 && (
          <div className="mt-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Claim an Existing Ugandan Shop
              </h2>
              <span className="text-xs text-slate-500">{authUser.email}</span>
            </div>
            <p className="text-xs text-slate-600">
              Bind ownership to an existing storefront to manage its products, AI video studio,
              6-digit delivery codes, and Cash on Delivery orders immediately.
            </p>
            <div className="space-y-2.5">
              {unclaimedMerchants.map((shop) => (
                <div
                  key={shop.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-bold text-slate-900">{shop.shopName}</p>
                      {shop.verifiedBadge && (
                        <BadgeCheck className="h-4 w-4 text-emerald-700" />
                      )}
                    </div>
                    <p className="text-xs text-slate-600">
                      {shop.location} · {shop.tiktokHandle}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleClaim(shop.id)}
                    className="min-h-[44px] shrink-0 rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 disabled:opacity-60"
                  >
                    {busyAction === `claim-${shop.id}`
                      ? 'Linking Shop...'
                      : 'Claim & Manage Shop'}
                  </button>
                </div>
              ))}
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowRegisterForm(true)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Building2 className="h-4 w-4 text-emerald-800" />
                <span>Or Register a Brand-New TikTok / WhatsApp Shop</span>
              </button>
            </div>
          </div>
        )}

        {(showRegisterForm || unclaimedMerchants.length === 0) && (
          <form onSubmit={handleRegisterSubmit} className="mt-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Register New Shop (Cash on Delivery Ready)
              </h2>
              {unclaimedMerchants.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowRegisterForm(false)}
                  className="text-xs font-semibold text-emerald-800 hover:underline"
                >
                  Back to Claim List
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Shop Name</label>
                <input
                  type="text"
                  required
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g., Nakasero Glow Boutique"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Kampala / Uganda Location
                </label>
                <input
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Acacia Mall, Kololo"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Category</label>
                <input
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">TikTok Handle</label>
                <input
                  type="text"
                  value={tiktokHandle}
                  onChange={(e) => setTiktokHandle(e.target.value)}
                  placeholder="@nakaseroglow"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Shop Description
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Tell customers what you sell and how fast your boda delivery arrives."
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Full Name on National ID
                </label>
                <input
                  type="text"
                  required
                  value={ownerFullName}
                  onChange={(e) => setOwnerFullName(e.target.value)}
                  placeholder="NAMUKASA SARAH"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Ugandan NIN (14 chars)
                </label>
                <input
                  type="text"
                  required
                  value={nin}
                  onChange={(e) => setNin(e.target.value)}
                  placeholder="CF94018204119X"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm uppercase focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Registered Phone / Account Name
                </label>
                <input
                  type="text"
                  required
                  value={momoRegisteredName}
                  onChange={(e) => setMomoRegisteredName(e.target.value)}
                  placeholder="Must match NIN name"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  WhatsApp &amp; Shop Phone Number
                </label>
                <input
                  type="tel"
                  required
                  value={momoNumber}
                  onChange={(e) => setMomoNumber(e.target.value)}
                  placeholder="+256 772 123 456"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Standard Delivery Fee (UGX)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={deliveryFeeUgx}
                  onChange={(e) => setDeliveryFeeUgx(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Delivery Coverage Areas
                </label>
                <input
                  type="text"
                  value={deliveryAreas}
                  onChange={(e) => setDeliveryAreas(e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-emerald-700 focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  required
                  checked={acceptedOwnerTerms}
                  onChange={(e) => setAcceptedOwnerTerms(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                />
                <span className="leading-relaxed">
                  I confirm my NIN and business details are genuine and agree to the{' '}
                  <button
                    type="button"
                    onClick={() => setInfoModalTab('owner_terms')}
                    className="font-semibold text-emerald-800 underline-offset-2 hover:underline"
                  >
                    DukaLink UG Shop Owner Terms &amp; Conditions
                  </button>{' '}
                  (Cash on Delivery rules, 6-digit delivery code verification, and genuine item policy).
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={busyAction === 'register' || !acceptedOwnerTerms}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-900 disabled:opacity-60"
            >
              <Store className="h-4 w-4" />
              <span>
                {busyAction === 'register'
                  ? 'Creating Shop...'
                  : 'Create Shop & Open Seller Portal'}
              </span>
            </button>
          </form>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
          <span>DukaLink UG Merchant Onboarding</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setInfoModalTab('owner_terms')}
              className="font-semibold text-emerald-800 underline-offset-2 hover:underline"
            >
              Owner Terms &amp; Conditions
            </button>
            <button
              type="button"
              onClick={() => setInfoModalTab('about')}
              className="font-semibold text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline"
            >
              About DukaLink UG
            </button>
          </div>
        </div>
      </div>

      <DukaInfoModal
        isOpen={infoModalTab !== null}
        initialTab={infoModalTab ?? 'owner_terms'}
        scope="owner"
        onClose={() => setInfoModalTab(null)}
        onSelectTab={(tab) => setInfoModalTab(tab)}
      />
    </div>
  );
}

interface StaffSessionBarProps {
  portalScope: 'merchant' | 'admin' | 'rider';
  authUser: AuthSessionUser;
  manageableMerchants?: MerchantProfile[];
  activeMerchantId?: string;
  activeShopHandle?: string;
  onSelectMerchant?: (merchantId: string) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function StaffSessionBar({
  portalScope,
  authUser,
  manageableMerchants = [],
  activeMerchantId,
  activeShopHandle,
  onSelectMerchant,
  onSignOut,
}: StaffSessionBarProps) {
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const shopPath = activeShopHandle ? `/shop/${activeShopHandle}` : '/';

  const copyUrl = (path: string) => {
    navigator.clipboard?.writeText(`${origin}${path}`).catch(() => {});
    setCopiedPath(path);
    window.setTimeout(() => setCopiedPath(null), 1800);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
              portalScope === 'admin'
                ? 'bg-emerald-900 text-white'
                : 'bg-emerald-50 text-emerald-900'
            }`}
          >
            {portalScope === 'admin' ? (
              <ShieldCheck className="h-3.5 w-3.5" />
            ) : (
              <Store className="h-3.5 w-3.5" />
            )}
            {portalScope === 'admin'
              ? 'Platform Admin'
              : portalScope === 'rider'
              ? 'Boda Rider'
              : 'Shop Owner'}
          </span>
          <span className="font-semibold text-slate-900">{authUser.displayName}</span>
          <span className="text-slate-500">{authUser.email}</span>
          <div className="hidden lg:flex items-center gap-1.5 border-l border-slate-200 pl-2.5 text-[11px] text-slate-500">
            {portalScope === 'merchant' && (
              <button
                type="button"
                onClick={() => copyUrl(shopPath)}
                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-slate-700 hover:bg-slate-100"
              >
                {copiedPath === shopPath ? 'Copied!' : `Shop Link: ${shopPath}`}
              </button>
            )}
            {portalScope === 'admin' && (
              <button
                type="button"
                onClick={() => copyUrl('/admin')}
                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-slate-700 hover:bg-slate-100"
              >
                {copiedPath === '/admin' ? 'Copied!' : 'Admin Portal: /admin'}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {manageableMerchants.length > 1 && onSelectMerchant && (
            <select
              aria-label="Switch active shop"
              value={activeMerchantId}
              onChange={(e) => void onSelectMerchant(e.target.value)}
              className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-emerald-700 focus:outline-none"
            >
              {manageableMerchants.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.shopName}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1 font-semibold text-slate-700 transition-colors hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
