import React, { useEffect } from 'react';
import {
  CheckCircle2,
  FileText,
  Info,
  KeyRound,
  MapPin,
  ShieldCheck,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { MerchantProfile } from '../types';

export type DukaDocTab = 'about' | 'buyer_terms' | 'owner_terms';

interface DukaInfoModalProps {
  isOpen: boolean;
  initialTab: DukaDocTab;
  merchant?: MerchantProfile;
  scope: 'buyer' | 'owner';
  onClose: () => void;
  onSelectTab: (tab: DukaDocTab) => void;
}

const BUYER_TERMS_SECTIONS = [
  {
    title: '01. Guest Shopping or Account Tracking',
    body: 'You can browse any Ugandan DukaLink shop and place Cash on Delivery orders either as a guest (using your Order Number and Phone Number) or with a Google customer account for saved delivery addresses, live order chat, and instant tracking.',
  },
  {
    title: '02. Cash on Delivery (COD)',
    body: 'DukaLink UG launches with Cash on Delivery so you only pay cash after your item physically arrives and you have inspected it. Review the item subtotal and seller delivery fee before submitting your order.',
  },
  {
    title: '03. Secret 6-Digit Delivery Verification Code',
    body: 'When your order goes Out for Delivery, a private 6-digit verification code appears in your My Orders view. Keep your delivery code private and only share it with the boda rider or seller after your product has physically arrived and you have received it.',
  },
  {
    title: '04. Order Cancellations & Private Chat',
    body: 'You can cancel an order while it is Pending, Accepted, or Preparing. Once a rider is Out for Delivery, coordinate directly with the seller inside your private Order Chat or contact DukaLink Trust Center if an issue occurs.',
  },
  {
    title: '05. Authentic Listings & Buyer Protection',
    body: 'If a product listing appears fraudulent, overpriced, or inaccurate, use the Report Product button on the product page or open a dispute on your order so the Platform Admin Trust Center can investigate.',
  },
];

const OWNER_TERMS_SECTIONS = [
  {
    title: '01. Shop Registration & Ugandan Verification (KYC)',
    body: 'Shop Owners sign in with Google and submit accurate business details, pickup location, WhatsApp/phone contact, delivery charges, and Ugandan National ID (NIN) information for Trust Center verification.',
  },
  {
    title: '02. Accurate Product Listings & Live Stock',
    body: 'Sellers must publish honest UGX prices, accurate descriptions, genuine product images or videos, and maintain accurate stock quantities. Stealing other merchants’ product imagery or posting misleading discount anomalies triggers Trust Center review.',
  },
  {
    title: '03. Cash on Delivery Fulfillment & Rider Verification',
    body: 'Update orders clearly through Accepted, Preparing, Ready for Delivery, and Out for Delivery. Assign a boda rider or select self-delivery. Ask the buyer for their 6-digit delivery code ONLY upon physical handover, then record cash payment collected to complete the order.',
  },
  {
    title: '04. Private Buyer-Seller Communication',
    body: 'Keep order coordination respectful and responsive inside the private per-order DukaLink chat. Do not harass buyers or attempt to guess delivery codes (5 incorrect attempts trigger automatic security lockout).',
  },
  {
    title: '05. Social Media Promotion & Future Payment Architecture',
    body: 'Use DukaLink AI Video & Caption tools to promote your unique product links on TikTok, WhatsApp Status, Instagram, and Facebook. Mobile Money and Escrow tools remain prepared for future platform phases.',
  },
];

export function AboutDukaSection({
  merchant,
  onOpenAbout,
  onOpenBuyerTerms,
}: {
  merchant: MerchantProfile;
  onOpenAbout: () => void;
  onOpenBuyerTerms: () => void;
}) {
  return (
    <section
      id="about-duka"
      className="mt-12 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8"
      aria-labelledby="about-duka-heading"
    >
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-7">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
            About DukaLink UG
          </p>
          <h2
            id="about-duka-heading"
            className="mt-1.5 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl text-balance"
          >
            Turning TikTok &amp; WhatsApp viewers into trusted Cash on Delivery orders across Uganda
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            DukaLink UG connects Ugandan shoppers with local storefronts like{' '}
            <strong className="font-semibold text-slate-900">{merchant.shopName}</strong> in{' '}
            {merchant.location}. Browse full product pages, message the seller privately on your
            order, track your boda rider, and pay cash only after inspecting your parcel.
          </p>

          <div className="mt-6 grid grid-cols-1 gap-4 border-t border-slate-100 pt-5 sm:grid-cols-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>Cash on Delivery</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Inspect your order physically when the boda rider arrives before handing over cash.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <MapPin className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>District &amp; Map Pin</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Share your district, town, landmark, and gate instructions directly with the shop.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <KeyRound className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>6-Digit Delivery Code</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                A private code verifies your handoff safely when the rider delivers your item.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 lg:col-span-5">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 pb-4">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-500">Active Storefront Details</p>
              <h3 className="mt-0.5 truncate text-base font-bold text-slate-900">
                {merchant.shopName}
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                {merchant.category} · {merchant.location}
              </p>
            </div>
            <Store className="h-5 w-5 text-emerald-800 shrink-0" />
          </div>

          <dl className="mt-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">TikTok Handle</dt>
              <dd className="font-mono font-semibold text-slate-900">{merchant.tiktokHandle}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Verification</dt>
              <dd className="font-semibold text-slate-900">
                {merchant.verifiedBadge ? 'Verified Merchant' : 'Starter Seller'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Payment Method</dt>
              <dd className="font-semibold text-emerald-800">Cash on Delivery</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Customer Reviews</dt>
              <dd className="font-mono font-semibold text-slate-900 tabular-nums">
                {merchant.rating.toFixed(1)} / 5.0 ({merchant.reviewCount})
              </dd>
            </div>
          </dl>

          <div className="mt-5 flex flex-wrap gap-2.5 border-t border-slate-200/80 pt-4">
            <button
              type="button"
              onClick={onOpenAbout}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Info className="h-3.5 w-3.5 text-emerald-800" />
              <span>About DukaLink UG</span>
            </button>
            <button
              type="button"
              onClick={onOpenBuyerTerms}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Buyer Terms</span>
            </button>
          </div>
        </div>
      </div>

      <footer className="mt-6 flex flex-col gap-3 border-t border-slate-100 pt-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
        <p>DukaLink UG · Social Commerce Storefronts &amp; Verified Cash on Delivery in Uganda</p>
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={onOpenAbout}
            className="font-semibold text-slate-700 underline-offset-2 hover:text-emerald-800 hover:underline"
          >
            About DukaLink UG
          </button>
          <button
            type="button"
            onClick={onOpenBuyerTerms}
            className="font-semibold text-slate-700 underline-offset-2 hover:text-emerald-800 hover:underline"
          >
            Buyer Terms &amp; Conditions
          </button>
        </div>
      </footer>
    </section>
  );
}

export function DukaInfoModal({
  isOpen,
  initialTab,
  merchant,
  scope,
  onClose,
  onSelectTab,
}: DukaInfoModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const availableTabs: { id: DukaDocTab; label: string }[] =
    scope === 'owner'
      ? [
          { id: 'owner_terms', label: 'Owner Terms & Conditions' },
          { id: 'about', label: 'About DukaLink UG' },
          { id: 'buyer_terms', label: 'Buyer Terms' },
        ]
      : [
          { id: 'about', label: 'About DukaLink UG' },
          { id: 'buyer_terms', label: 'Buyer Terms & Conditions' },
        ];

  const activeTab =
    availableTabs.some((t) => t.id === initialTab) ? initialTab : availableTabs[0].id;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="DukaLink UG Information and Terms"
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-emerald-800 shrink-0" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {activeTab === 'about'
                  ? 'About DukaLink UG'
                  : activeTab === 'buyer_terms'
                  ? 'Buyer Terms & Conditions'
                  : 'Shop Owner Terms & Conditions'}
              </h2>
              <p className="text-xs text-slate-500">
                Uganda Social Commerce &amp; Cash on Delivery Platform
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-2.5">
          <div className="flex flex-wrap gap-1.5">
            {availableTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-emerald-800 text-white'
                    : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5 text-sm text-slate-700">
          {activeTab === 'about' && (
            <>
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-4">
                <h3 className="text-sm font-bold text-emerald-950">What is DukaLink UG?</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-emerald-900">
                  DukaLink UG helps Ugandan sellers turn TikTok, WhatsApp, Instagram, and Facebook
                  viewers into real customers. Sellers create online shops, generate AI product videos
                  and captions, receive Cash on Delivery orders, message buyers directly per order,
                  and verify deliveries using a private 6-digit buyer code.
                </p>
              </div>

              {merchant && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-slate-500">Current Duka Profile</p>
                      <h4 className="text-sm font-bold text-slate-900">{merchant.shopName}</h4>
                    </div>
                    <span className="text-xs font-mono text-slate-600">{merchant.tiktokHandle}</span>
                  </div>
                  <p className="mt-2 text-xs text-slate-600">
                    Located at <strong className="font-semibold text-slate-800">{merchant.location}</strong>.{' '}
                    {merchant.description || 'Verified Cash on Delivery storefront on DukaLink UG.'}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <ShieldCheck className="h-4 w-4 text-emerald-700" />
                    <span>1. Order Online, Pay Cash at Delivery</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Choose Guest Checkout or sign in with Google, enter your Ugandan delivery details,
                    and pay Cash on Delivery only when your item arrives.
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 p-3.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <Truck className="h-4 w-4 text-emerald-700" />
                    <span>2. Private Chat &amp; 6-Digit Code</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Message the seller inside your order room, inspect your delivery when the rider
                    arrives, and share your 6-digit code only after receipt.
                  </p>
                </div>
              </div>
            </>
          )}

          {activeTab === 'buyer_terms' && (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-600">
                By placing an order through DukaLink UG, you agree to the following Buyer Terms &amp;
                Conditions:
              </p>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {BUYER_TERMS_SECTIONS.map((sec) => (
                  <div key={sec.title} className="p-4">
                    <h3 className="text-xs font-bold text-slate-900">{sec.title}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{sec.body}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'owner_terms' && (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-600">
                By operating a storefront on the DukaLink UG Shop Owner Portal, you agree to the
                following Shop Owner Terms &amp; Conditions:
              </p>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {OWNER_TERMS_SECTIONS.map((sec) => (
                  <div key={sec.title} className="p-4">
                    <h3 className="text-xs font-bold text-slate-900">{sec.title}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{sec.body}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <p className="text-[11px] text-slate-500">
            Questions or disputes? Contact DukaLink UG Trust Desk via your order reference.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 whitespace-nowrap"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
