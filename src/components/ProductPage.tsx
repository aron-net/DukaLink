import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bike,
  Check,
  Copy,
  Flag,
  MapPin,
  MessageCircle,
  Plus,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Truck,
} from 'lucide-react';
import type { MerchantProfile, Product, ProductReview } from '../types';
import { formatDeliveryRuleLabel, formatTimeShort, formatUgx } from '../utils/format';
import { ProductImage } from './ProductImage';

interface ProductPageProps {
  slugOrId: string;
  merchants: MerchantProfile[];
  products: Product[];
  reviews: ProductReview[];
  onAddToCart: (product: Product, variant: string) => void;
  onBuyNow: (product: Product, variant: string) => void;
  onVisitShop: (handle: string) => void;
  onBackHome: () => void;
  onTrackAnalytics: (
    productId: string,
    eventType: 'view' | 'link_click' | 'whatsapp_share' | 'social_share' | 'enquiry',
    source?: string
  ) => void;
}

export function ProductPage({
  slugOrId,
  merchants,
  products,
  reviews: initialReviews,
  onAddToCart,
  onBuyNow,
  onVisitShop,
  onBackHome,
  onTrackAnalytics,
}: ProductPageProps) {
  const [fetchedData, setFetchedData] = useState<{
    product: Product;
    merchant: MerchantProfile;
    reviews: ProductReview[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedVariant, setSelectedVariant] = useState<string>('');
  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedTikTok, setCopiedTikTok] = useState(false);
  const [addedToast, setAddedToast] = useState(false);

  // Report listing modal
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportSent, setReportSent] = useState(false);

  const localProduct = useMemo(
    () => products.find((p) => p.slug === slugOrId || p.id === slugOrId) ?? null,
    [products, slugOrId]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setActiveMediaIndex(0);
    fetch(`/api/products/${encodeURIComponent(slugOrId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.product && data?.merchant) {
          setFetchedData({
            product: data.product as Product,
            merchant: data.merchant as MerchantProfile,
            reviews: (data.reviews || []) as ProductReview[],
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slugOrId]);

  const product = fetchedData?.product ?? localProduct;
  const merchant = useMemo(() => {
    if (fetchedData?.merchant) return fetchedData.merchant;
    if (!product) return null;
    return merchants.find((m) => m.id === product.merchantId) ?? null;
  }, [fetchedData, product, merchants]);

  const productReviews = useMemo(() => {
    if (fetchedData?.reviews) return fetchedData.reviews;
    if (!product) return [];
    return initialReviews.filter((r) => r.productId === product.id);
  }, [fetchedData, initialReviews, product]);

  useEffect(() => {
    if (!product) return;
    onTrackAnalytics(product.id, 'view', 'product_page');
    onTrackAnalytics(product.id, 'link_click', 'direct_url');
    const firstValid =
      product.variants.find((v) => !(product.outOfStockVariants || []).includes(v)) ||
      product.variants[0] ||
      'Standard';
    setSelectedVariant(firstValid);
  }, [product?.id]);

  if (loading && !product) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div className="h-96 animate-pulse rounded-2xl bg-slate-200/70" />
      </div>
    );
  }

  if (!product || !merchant) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="text-xl font-bold text-slate-900">Product Not Found</h1>
        <p className="mt-2 text-sm text-slate-600">
          This listing may have been removed or is no longer available.
        </p>
        <button
          type="button"
          onClick={onBackHome}
          className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Storefront</span>
        </button>
      </div>
    );
  }

  const galleryImages =
    product.images && product.images.length > 0 ? product.images : [product.imageUrl];
  const hasVideo = Boolean(product.videoUrl);
  const effectivePrice =
    product.discountPriceUgx && product.discountPriceUgx > 0
      ? product.discountPriceUgx
      : product.priceUgx;
  const hasDiscount = Boolean(
    product.discountPriceUgx &&
      product.discountPriceUgx > 0 &&
      product.discountPriceUgx < product.priceUgx
  );
  const productUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/product/${product.slug}`
      : `/product/${product.slug}`;

  const whatsappShareText = encodeURIComponent(
    `Check out ${product.title} for UGX ${effectivePrice.toLocaleString('en-US')} at ${
      merchant.shopName
    } (Cash on Delivery): ${productUrl}`
  );
  const whatsappSellerDigits = merchant.whatsappNumber.replace(/\D/g, '');
  const whatsappEnquiryUrl = `https://wa.me/${whatsappSellerDigits}?text=${encodeURIComponent(
    `Hello ${merchant.shopName}, I viewed ${product.title} (${productUrl}) on DukaLink UG and have a question.`
  )}`;

  const handleCopyProductLink = () => {
    navigator.clipboard?.writeText(productUrl).catch(() => {});
    onTrackAnalytics(product.id, 'social_share', 'copy_link');
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleSocialShare = (network: 'tiktok' | 'instagram' | 'facebook') => {
    onTrackAnalytics(product.id, 'social_share', network);
    if (network === 'facebook' && typeof window !== 'undefined') {
      window.open(
        `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(productUrl)}`,
        '_blank',
        'noopener,noreferrer'
      );
      return;
    }
    const captionText = `${product.title} — UGX ${effectivePrice.toLocaleString(
      'en-US'
    )} (Cash on Delivery) at ${merchant.shopName}. Order: ${productUrl}`;
    navigator.clipboard?.writeText(captionText).catch(() => {});
    setCopiedTikTok(true);
    window.setTimeout(() => setCopiedTikTok(false), 2000);
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reportReason.trim().length < 5) return;
    await fetch(`/api/products/${encodeURIComponent(product.slug)}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: reportReason }),
    });
    setReportSent(true);
    setReportReason('');
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pb-24 pt-6 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onVisitShop(merchant.handle)}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to {merchant.shopName}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setReportOpen(true);
            setReportSent(false);
          }}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700"
        >
          <Flag className="h-3.5 w-3.5" />
          <span>Report Product</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Multi-Image Gallery & Video Player */}
        <div className="space-y-3 lg:col-span-6">
          <div className="relative aspect-[4/4] w-full overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
            {hasVideo && activeMediaIndex === galleryImages.length ? (
              <video
                src={product.videoUrl}
                controls
                playsInline
                className="h-full w-full object-cover bg-black"
              />
            ) : (
              <ProductImage
                src={galleryImages[activeMediaIndex] || product.imageUrl}
                alt={product.title}
                className="h-full w-full object-cover"
              />
            )}
            {!product.inStock && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-900/55">
                <span className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-slate-900">
                  Out of Stock
                </span>
              </div>
            )}
          </div>

          {(galleryImages.length > 1 || hasVideo) && (
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
              {galleryImages.map((imgUrl, idx) => (
                <button
                  key={`${imgUrl}-${idx}`}
                  type="button"
                  onClick={() => setActiveMediaIndex(idx)}
                  className={`h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 transition-colors ${
                    activeMediaIndex === idx ? 'border-emerald-800' : 'border-slate-200'
                  }`}
                >
                  <ProductImage src={imgUrl} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
              {hasVideo && (
                <button
                  type="button"
                  onClick={() => setActiveMediaIndex(galleryImages.length)}
                  className={`flex h-16 w-20 shrink-0 items-center justify-center rounded-xl border-2 bg-slate-900 text-[11px] font-bold text-white ${
                    activeMediaIndex === galleryImages.length
                      ? 'border-emerald-600'
                      : 'border-slate-200'
                  }`}
                >
                  Product Video
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right: Product Info, Stock, Social Share & COD Checkout */}
        <div className="space-y-5 lg:col-span-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-emerald-800">{product.category}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDeliveryRuleLabel(product.deliveryRule)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                {product.inStock && product.stockQuantity > 0
                  ? `${product.stockQuantity} in stock`
                  : 'Out of stock'}
              </span>
            </div>

            <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
              {product.title}
            </h1>

            <div className="mt-3 flex flex-wrap items-baseline gap-3">
              <span className="font-mono text-2xl font-bold text-emerald-900 tabular-nums">
                {formatUgx(effectivePrice)}
              </span>
              {hasDiscount && (
                <span className="font-mono text-sm text-slate-400 line-through tabular-nums">
                  {formatUgx(product.priceUgx)}
                </span>
              )}
              <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-900">
                Cash on Delivery
              </span>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              {product.description ||
                `${product.title} from ${merchant.shopName}. Available for fast boda delivery across ${
                  merchant.deliveryAreas || 'Kampala, Wakiso, Entebbe & Mukono'
                }. Inspect your parcel before paying cash.`}
            </p>

            {/* Variants */}
            <div className="mt-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Select Size / Option
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {product.variants.map((variant) => {
                  const oos = !product.inStock || (product.outOfStockVariants || []).includes(variant);
                  const active = !oos && selectedVariant === variant;
                  return (
                    <button
                      key={variant}
                      type="button"
                      disabled={oos}
                      onClick={() => setSelectedVariant(variant)}
                      className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                        oos
                          ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400 line-through'
                          : active
                          ? 'border-emerald-800 bg-emerald-50 text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {variant}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary Order CTAs */}
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                disabled={!product.inStock || product.stockQuantity <= 0}
                onClick={() => onBuyNow(product, selectedVariant)}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-900 disabled:opacity-50"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Buy Now (Cash on Delivery)</span>
              </button>
              <button
                type="button"
                disabled={!product.inStock || product.stockQuantity <= 0}
                onClick={() => {
                  onAddToCart(product, selectedVariant);
                  setAddedToast(true);
                  window.setTimeout(() => setAddedToast(false), 1800);
                }}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {addedToast ? <Check className="h-4 w-4 text-emerald-700" /> : <Plus className="h-4 w-4" />}
                <span>{addedToast ? 'Added to Cart' : 'Add to Cart'}</span>
              </button>
            </div>

            {/* Delivery & Seller Info */}
            <div className="mt-5 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs text-slate-600">
              <div className="flex items-start gap-2">
                <Truck className="mt-0.5 h-4 w-4 text-emerald-700 shrink-0" />
                <span>
                  Delivery from{' '}
                  <strong className="font-mono text-slate-900">
                    {formatUgx(merchant.deliveryFeeUgx ?? 5000)}
                  </strong>{' '}
                  across {merchant.deliveryAreas || 'Kampala, Wakiso, Entebbe & Mukono'}
                </span>
              </div>
              <div className="flex items-start gap-2">
                <Bike className="mt-0.5 h-4 w-4 text-emerald-700 shrink-0" />
                <span>Pay Cash on Delivery + verify handoff with your secret 6-digit buyer code</span>
              </div>
            </div>
          </div>

          {/* Seller Storefront Card + WhatsApp Enquiry */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                  <ProductImage
                    src={merchant.logoUrl || merchant.avatarUrl}
                    alt={merchant.shopName}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="truncate text-sm font-bold text-slate-900">{merchant.shopName}</h2>
                    {merchant.verifiedBadge && (
                      <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                    )}
                  </div>
                  <p className="flex items-center gap-1 text-xs text-slate-500">
                    <MapPin className="h-3.5 w-3.5" />
                    <span>{merchant.location}</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={whatsappEnquiryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => onTrackAnalytics(product.id, 'enquiry', 'whatsapp')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  <span>Ask Seller on WhatsApp</span>
                </a>
                <button
                  type="button"
                  onClick={() => onVisitShop(merchant.handle)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Store className="h-3.5 w-3.5" />
                  <span>Visit Shop</span>
                </button>
              </div>
            </div>
          </div>

          {/* Multi-Platform Social Share Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Share2 className="h-4 w-4 text-emerald-800" />
                <h2 className="text-sm font-bold text-slate-900">Share This Product Link</h2>
              </div>
              <button
                type="button"
                onClick={handleCopyProductLink}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedLink ? 'Link Copied!' : 'Copy Product Link'}</span>
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <a
                href={`https://wa.me/?text=${whatsappShareText}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onTrackAnalytics(product.id, 'whatsapp_share', 'whatsapp')}
                className="flex min-h-[40px] items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
              >
                WhatsApp
              </a>
              <button
                type="button"
                onClick={() => handleSocialShare('tiktok')}
                className="flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                {copiedTikTok ? 'Copied for TikTok!' : 'TikTok Bio / Caption'}
              </button>
              <button
                type="button"
                onClick={() => handleSocialShare('facebook')}
                className="flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Facebook
              </button>
              <button
                type="button"
                onClick={() => handleSocialShare('instagram')}
                className="flex min-h-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Instagram Link
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Customer Reviews Section */}
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <h2 className="text-base font-bold text-slate-900">
          Verified Buyer Reviews ({productReviews.length})
        </h2>
        {productReviews.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            No reviews yet. Buyers can rate and review this product after Cash on Delivery completion.
          </p>
        ) : (
          <div className="mt-4 divide-y divide-slate-100">
            {productReviews.map((rev) => (
              <div key={rev.id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">{rev.buyerName}</span>
                  <div className="flex items-center gap-1 text-amber-500">
                    <Star className="h-3.5 w-3.5 fill-current" />
                    <span className="font-mono text-xs font-semibold text-slate-800">{rev.rating}/5</span>
                    <span className="ml-2 text-[11px] text-slate-400">
                      {formatTimeShort(rev.createdAt)}
                    </span>
                  </div>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{rev.comment}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {reportOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-center gap-2 text-red-700">
              <AlertTriangle className="h-5 w-5" />
              <h3 className="text-base font-bold text-slate-900">Report This Listing</h3>
            </div>
            {reportSent ? (
              <div className="mt-3 space-y-3 text-xs text-slate-700">
                <p>Thank you. Your report has been sent to the Platform Admin Trust Center.</p>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  className="min-h-[40px] w-full rounded-xl bg-emerald-800 px-4 py-2 font-semibold text-white"
                >
                  Close
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmitReport} className="mt-3 space-y-3">
                <textarea
                  rows={3}
                  required
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="Describe why this product appears misleading, counterfeit, or unsafe..."
                  className="w-full rounded-xl border border-slate-200 p-3 text-xs focus:border-emerald-700 focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="min-h-[40px] rounded-xl bg-red-700 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Submit Report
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
