import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  BarChart3,
  Bike,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Film,
  KeyRound,
  Link2,
  Lock,
  MessageSquare,
  Package,
  PackagePlus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  DeliveryRule,
  FraudSignal,
  MerchantProfile,
  Order,
  OrderMessage,
  Product,
} from '../types';
import { formatDeliveryRuleLabel, formatTimeShort, formatUgx } from '../utils/format';
import { VoiceToneId } from '../utils/productClipKit';
import { ProductImage } from './ProductImage';
import {
  MarketingCopyApiResponse,
  ProductClipDownloader,
  VoiceoverApiResponse,
} from './ProductClipDownloader';
import { DukaDocTab, DukaInfoModal } from './DukaInfoModal';
import { OrderChatPanel } from './OrderChatPanel';

interface MerchantDashboardProps {
  merchant: MerchantProfile;
  products: Product[];
  orders: Order[];
  authToken: string | null;
  incomingChatMessages: OrderMessage[];
  onAddProduct: (payload: {
    title: string;
    category: string;
    description: string;
    priceUgx: number;
    discountPriceUgx?: number;
    stockQuantity: number;
    variants: string[];
    deliveryRule: DeliveryRule;
    imageUrl: string;
    images?: string[];
    videoUrl?: string;
  }) => Promise<{ fraudSignals?: FraudSignal[] } | void>;
  onUpdateProduct: (
    productId: string,
    patch: Partial<{
      title: string;
      category: string;
      description: string;
      priceUgx: number;
      discountPriceUgx: number | null;
      stockQuantity: number;
      inStock: boolean;
      pinnedForTikTok: boolean;
      tiktokVideoTitle: string;
      variants: string[];
      deliveryRule: DeliveryRule;
      imageUrl: string;
      images: string[];
      videoUrl: string;
    }>
  ) => Promise<void>;
  onDeleteProduct: (productId: string) => Promise<void>;
  onUpdateOrderStatus: (
    orderId: string,
    payload: {
      action:
        | 'accept'
        | 'reject'
        | 'prepare'
        | 'ready'
        | 'assign_rider'
        | 'out_for_delivery'
        | 'delivery_verification_pending'
        | 'cancel';
      reason?: string;
      deliveryMode?: 'self' | 'rider';
      riderName?: string;
      riderPhone?: string;
      assignedRiderUid?: string;
    }
  ) => Promise<void>;
  onVerifyDeliveryOtp: (orderId: string, otp: string) => Promise<void>;
  onRecoverOrderOtp: (
    orderId: string,
    action: 'reset_unlock' | 'audited_confirm_delivery',
    identityNote: string
  ) => Promise<void>;
  onRecordCashPayment: (orderId: string, amountCollectedUgx?: number) => Promise<void>;
  onUpdateMerchantProfile: (payload: {
    shopName: string;
    location: string;
    handle: string;
    category?: string;
    description?: string;
    tiktokHandle?: string;
    phone?: string;
    whatsappNumber?: string;
    deliveryFeeUgx?: number;
    deliveryAreas?: string;
    logoUrl?: string;
    coverUrl?: string;
  }) => Promise<void>;
  onOpenStorefront: () => void;
  onGenerateVoiceover: (payload: {
    script: string;
    toneId: VoiceToneId;
    voice: string;
  }) => Promise<VoiceoverApiResponse>;
  onGenerateMarketingCopy: (payload: {
    productId: string;
    tone?: string;
  }) => Promise<MarketingCopyApiResponse>;
}

interface AnalyticsSummary {
  range: string;
  totals: {
    views: number;
    linkClicks: number;
    whatsappShares: number;
    socialShares: number;
    enquiries: number;
    confirmedOrders: number;
    deliveredOrders: number;
    paidOrders: number;
    cancelledOrders: number;
    codTotalUgx: number;
    cashCollectedUgx: number;
    deliveryCompletionRate: number;
  };
  perProduct: Array<{
    productId: string;
    title: string;
    slug: string;
    views: number;
    linkClicks: number;
    shares: number;
    enquiries: number;
  }>;
}

const SAMPLE_STUDIO_IMAGES = [
  { label: 'Sneakers', url: '/src/assets/images/product_kampala_sneakers_1797442193974.jpg' },
  { label: 'Smart Watch', url: '/src/assets/images/product_smartwatch_amoled_1797442194567.jpg' },
  { label: 'Perfume', url: '/src/assets/images/product_oud_perfume_1797442194296.jpg' },
  { label: 'Crossbody Bag', url: '/src/assets/images/product_crossbody_bag_1797442195368.jpg' },
  { label: 'Hoodie', url: '/src/assets/images/product_hoodie_olive_1797442195360.jpg' },
  { label: 'Glow Serum', url: '/src/assets/images/product_skincare_serum_1797448160361.jpg' },
  { label: 'ANC Earbuds', url: '/src/assets/images/product_wireless_earbuds_1797448162604.jpg' },
  { label: 'Denim Jacket', url: '/src/assets/images/product_denim_jacket_1797448161995.jpg' },
  { label: 'Coffee Kettle', url: '/src/assets/images/product_espresso_kettle_1797448161139.jpg' },
  { label: 'Gym Flask', url: '/src/assets/images/product_fitness_flask_1797448162222.jpg' },
  { label: 'Coffee & Honey', url: '/src/assets/images/product_ugandan_coffee_honey_1797448162108.jpg' },
];

export function MerchantDashboard({
  merchant,
  products,
  orders,
  authToken,
  incomingChatMessages,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onUpdateOrderStatus,
  onVerifyDeliveryOtp,
  onRecoverOrderOtp,
  onRecordCashPayment,
  onUpdateMerchantProfile,
  onOpenStorefront,
  onGenerateVoiceover,
  onGenerateMarketingCopy,
}: MerchantDashboardProps) {
  const [activeTab, setActiveTab] = useState<
    'orders' | 'products' | 'analytics' | 'payments' | 'settings'
  >('orders');
  const [clipModalProductId, setClipModalProductId] = useState<string | null>(null);
  const [infoModalTab, setInfoModalTab] = useState<DukaDocTab | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const merchantOrders = useMemo(
    () => orders.filter((o) => o.merchantId === merchant.id),
    [orders, merchant.id]
  );
  const merchantProducts = useMemo(
    () => products.filter((p) => p.merchantId === merchant.id),
    [products, merchant.id]
  );

  // COD Financial & Operational KPIs
  const metrics = useMemo(() => {
    let cashCollectedUgx = 0;
    let cashPendingUgx = 0;
    let deliveredCount = 0;
    let paidCount = 0;
    let cancelledCount = 0;
    let activeDeliveryCount = 0;

    for (const o of merchantOrders) {
      if (o.deliveryStatus === 'Cancelled' || o.deliveryStatus === 'Rejected') {
        cancelledCount += 1;
        continue;
      }
      if (o.deliveryStatus === 'Delivered') deliveredCount += 1;
      if (o.deliveryStatus === 'Out for Delivery' || o.deliveryStatus === 'Delivery Verification Pending') {
        activeDeliveryCount += 1;
      }
      if (o.paymentStatus === 'Paid') {
        paidCount += 1;
        cashCollectedUgx += o.totalUgx;
      } else {
        cashPendingUgx += o.totalUgx;
      }
    }

    return {
      totalOrders: merchantOrders.length,
      deliveredCount,
      paidCount,
      cancelledCount,
      activeDeliveryCount,
      cashCollectedUgx,
      cashPendingUgx,
    };
  }, [merchantOrders]);

  // Orders Tab State
  const [orderFilter, setOrderFilter] = useState<
    'all' | 'pending' | 'progress' | 'out' | 'completed' | 'cancelled'
  >('all');
  const [otpInputs, setOtpInputs] = useState<Record<string, string>>({});
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [riderDrafts, setRiderDrafts] = useState<
    Record<string, { mode: 'rider' | 'self'; uid: string; name: string; phone: string }>
  >({});
  const [registeredRiders, setRegisteredRiders] = useState<
    Array<{ uid: string; displayName: string; phone: string }>
  >([]);
  const [openChatOrderId, setOpenChatOrderId] = useState<string | null>(null);
  const [recoveryNotes, setRecoveryNotes] = useState<Record<string, string>>({});
  const [orderBusyId, setOrderBusyId] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!authToken) return;
    fetch('/api/riders', { headers: { Authorization: `Bearer ${authToken}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.riders) setRegisteredRiders(d.riders);
      })
      .catch(() => {});
  }, [authToken]);

  const filteredOrders = useMemo(() => {
    return merchantOrders.filter((o) => {
      if (orderFilter === 'pending') return o.deliveryStatus === 'Pending';
      if (orderFilter === 'progress')
        return (
          o.deliveryStatus === 'Accepted' ||
          o.deliveryStatus === 'Preparing' ||
          o.deliveryStatus === 'Ready for Delivery'
        );
      if (orderFilter === 'out')
        return (
          o.deliveryStatus === 'Out for Delivery' ||
          o.deliveryStatus === 'Delivery Verification Pending'
        );
      if (orderFilter === 'completed') return o.lifecycleStatus === 'Completed' || o.deliveryStatus === 'Delivered';
      if (orderFilter === 'cancelled')
        return o.deliveryStatus === 'Cancelled' || o.deliveryStatus === 'Rejected';
      return true;
    });
  }, [merchantOrders, orderFilter]);

  // Product Form State (Create + Edit)
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Apparel');
  const [description, setDescription] = useState('');
  const [priceUgx, setPriceUgx] = useState('75000');
  const [discountPriceUgx, setDiscountPriceUgx] = useState('');
  const [stockQuantity, setStockQuantity] = useState('15');
  const [variantsText, setVariantsText] = useState('Medium · Black, Large · Black');
  const [deliveryRule, setDeliveryRule] = useState<DeliveryRule>('buyer_pays');
  const [imageUrls, setImageUrls] = useState<string[]>([SAMPLE_STUDIO_IMAGES[0].url]);
  const [videoUrl, setVideoUrl] = useState('');
  const [productSaving, setProductSaving] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [productMessage, setProductMessage] = useState<string | null>(null);

  // Analytics State
  const [analyticsRange, setAnalyticsRange] = useState<'7d' | '30d' | 'all'>('30d');
  const [analyticsData, setAnalyticsData] = useState<AnalyticsSummary | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  const loadAnalytics = async (range: '7d' | '30d' | 'all') => {
    if (!authToken) return;
    setAnalyticsLoading(true);
    try {
      const res = await fetch(
        `/api/merchants/${encodeURIComponent(merchant.id)}/analytics?range=${range}`,
        { headers: { Authorization: `Bearer ${authToken}` } }
      );
      if (res.ok) {
        setAnalyticsData((await res.json()) as AnalyticsSummary);
      }
    } finally {
      setAnalyticsLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'analytics') {
      void loadAnalytics(analyticsRange);
    }
  }, [activeTab, analyticsRange, merchant.id]);

  // Shop Settings Form State
  const [shopNameInput, setShopNameInput] = useState(merchant.shopName);
  const [locationInput, setLocationInput] = useState(merchant.location);
  const [handleInput, setHandleInput] = useState(merchant.handle);
  const [shopCategoryInput, setShopCategoryInput] = useState(merchant.category);
  const [shopDescInput, setShopDescInput] = useState(merchant.description || '');
  const [shopTiktokInput, setShopTiktokInput] = useState(merchant.tiktokHandle);
  const [shopPhoneInput, setShopPhoneInput] = useState(merchant.phone || merchant.whatsappNumber);
  const [shopWhatsappInput, setShopWhatsappInput] = useState(merchant.whatsappNumber);
  const [shopFeeInput, setShopFeeInput] = useState(String(merchant.deliveryFeeUgx ?? 5000));
  const [shopAreasInput, setShopAreasInput] = useState(
    merchant.deliveryAreas || 'Kampala, Wakiso, Entebbe & Mukono'
  );
  const [shopLogoInput, setShopLogoInput] = useState(merchant.logoUrl || merchant.avatarUrl);
  const [shopCoverInput, setShopCoverInput] = useState(merchant.coverUrl || '');
  const [savedShopNotice, setSavedShopNotice] = useState(false);

  useEffect(() => {
    setShopNameInput(merchant.shopName);
    setLocationInput(merchant.location);
    setHandleInput(merchant.handle);
    setShopCategoryInput(merchant.category);
    setShopDescInput(merchant.description || '');
    setShopTiktokInput(merchant.tiktokHandle);
    setShopPhoneInput(merchant.phone || merchant.whatsappNumber);
    setShopWhatsappInput(merchant.whatsappNumber);
    setShopFeeInput(String(merchant.deliveryFeeUgx ?? 5000));
    setShopAreasInput(merchant.deliveryAreas || 'Kampala, Wakiso, Entebbe & Mukono');
    setShopLogoInput(merchant.logoUrl || merchant.avatarUrl);
    setShopCoverInput(merchant.coverUrl || '');
  }, [merchant]);

  const bioUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/shop/${merchant.handle}`
      : `/shop/${merchant.handle}`;

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const uploadFileToServer = async (file: File): Promise<string> => {
    if (!authToken) throw new Error('Sign in required.');
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/uploads', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: form,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload failed.');
    return String(data.url);
  };

  const handleProductMediaUpload = async (
    files: FileList | null,
    target: 'image' | 'video'
  ) => {
    if (!files || files.length === 0) return;
    setUploadingMedia(true);
    setProductMessage(null);
    try {
      const urls: string[] = [];
      for (const file of Array.from(files).slice(0, 5)) {
        const url = await uploadFileToServer(file);
        urls.push(url);
      }
      if (target === 'video' && urls[0]) {
        setVideoUrl(urls[0]);
      } else if (urls.length > 0) {
        setImageUrls((prev) => Array.from(new Set([...urls, ...prev])).slice(0, 6));
      }
    } catch (err) {
      setProductMessage(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadingMedia(false);
    }
  };

  const startEditProduct = (prod: Product) => {
    setEditingProductId(prod.id);
    setTitle(prod.title);
    setCategory(prod.category);
    setDescription(prod.description || '');
    setPriceUgx(String(prod.priceUgx));
    setDiscountPriceUgx(prod.discountPriceUgx ? String(prod.discountPriceUgx) : '');
    setStockQuantity(String(prod.stockQuantity ?? 10));
    setVariantsText(prod.variants.join(', '));
    setDeliveryRule(prod.deliveryRule);
    setImageUrls(prod.images && prod.images.length > 0 ? prod.images : [prod.imageUrl]);
    setVideoUrl(prod.videoUrl || '');
    setActiveTab('products');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const resetProductForm = () => {
    setEditingProductId(null);
    setTitle('');
    setDescription('');
    setPriceUgx('75000');
    setDiscountPriceUgx('');
    setStockQuantity('15');
    setVariantsText('Medium · Black, Large · Black');
    setImageUrls([SAMPLE_STUDIO_IMAGES[0].url]);
    setVideoUrl('');
  };

  const handleSaveProductForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setProductMessage(null);
    setProductSaving(true);
    try {
      const variants = variantsText
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      const cleanImages = imageUrls.filter(Boolean);
      const primaryImg = cleanImages[0] || SAMPLE_STUDIO_IMAGES[0].url;
      const qty = Math.max(0, Math.round(Number(stockQuantity) || 0));
      const disc = Number(discountPriceUgx);

      if (editingProductId) {
        await onUpdateProduct(editingProductId, {
          title,
          category,
          description,
          priceUgx: Number(priceUgx),
          discountPriceUgx: disc > 0 && disc < Number(priceUgx) ? disc : null,
          stockQuantity: qty,
          inStock: qty > 0,
          variants: variants.length > 0 ? variants : ['Standard'],
          deliveryRule,
          imageUrl: primaryImg,
          images: cleanImages.length > 0 ? cleanImages : [primaryImg],
          videoUrl: videoUrl.trim() || undefined,
        });
        setProductMessage('Product updated on your storefront.');
        resetProductForm();
      } else {
        const result = await onAddProduct({
          title,
          category,
          description,
          priceUgx: Number(priceUgx),
          discountPriceUgx: disc > 0 && disc < Number(priceUgx) ? disc : undefined,
          stockQuantity: qty,
          variants: variants.length > 0 ? variants : ['Standard'],
          deliveryRule,
          imageUrl: primaryImg,
          images: cleanImages.length > 0 ? cleanImages : [primaryImg],
          videoUrl: videoUrl.trim() || undefined,
        });
        resetProductForm();
        if (result && result.fraudSignals && result.fraudSignals.length > 0) {
          setProductMessage(
            `Published with review alert (${result.fraudSignals.map((s) => s.signalType).join(', ')}).`
          );
        } else {
          setProductMessage('Product published to your DukaLink storefront.');
        }
      }
    } catch (err) {
      setProductMessage(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setProductSaving(false);
    }
  };

  const runOrderAction = async (
    orderId: string,
    fn: () => Promise<void>
  ) => {
    setOrderBusyId(orderId);
    setOrderError((prev) => ({ ...prev, [orderId]: '' }));
    try {
      await fn();
    } catch (err) {
      setOrderError((prev) => ({
        ...prev,
        [orderId]: err instanceof Error ? err.message : 'Action failed.',
      }));
    } finally {
      setOrderBusyId(null);
    }
  };

  const handleSaveShopSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateMerchantProfile({
      shopName: shopNameInput,
      location: locationInput,
      handle: handleInput,
      category: shopCategoryInput,
      description: shopDescInput,
      tiktokHandle: shopTiktokInput,
      phone: shopPhoneInput,
      whatsappNumber: shopWhatsappInput,
      deliveryFeeUgx: Number(shopFeeInput) || 0,
      deliveryAreas: shopAreasInput,
      logoUrl: shopLogoInput,
      coverUrl: shopCoverInput || undefined,
    });
    setSavedShopNotice(true);
    window.setTimeout(() => setSavedShopNotice(false), 2500);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pb-16">
      {/* Header & Top Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Seller Control Center
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {merchant.shopName} · {merchant.location}
            {merchant.suspended ? ' · SUSPENDED' : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {merchantProducts.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setClipModalProductId(
                  merchantProducts.find((p) => p.pinnedForTikTok)?.id ?? merchantProducts[0].id
                )
              }
              className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100 whitespace-nowrap"
            >
              <Film className="h-4 w-4 text-amber-800" />
              <span>AI Video &amp; Copy Studio</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenStorefront}
            className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <ExternalLink className="h-4 w-4 text-emerald-800" />
            <span>View Live Shop</span>
          </button>
          <button
            type="button"
            onClick={() => copyText('bio', bioUrl)}
            className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 whitespace-nowrap"
          >
            {copiedKey === 'bio' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            <span>{copiedKey === 'bio' ? 'Shop Link Copied!' : 'Copy Shop Link'}</span>
          </button>
        </div>
      </div>

      {/* 4 COD Operational & Cash KPI Cards */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total COD Orders</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.totalOrders}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            {metrics.deliveredCount} delivered · {metrics.cancelledCount} cancelled
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5">
          <p className="text-xs font-medium text-emerald-900">Cash Collected</p>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-900 tabular-nums">
            {formatUgx(metrics.cashCollectedUgx)}
          </p>
          <p className="mt-1.5 text-xs text-emerald-800">
            Across {metrics.paidCount} paid deliveries
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5">
          <p className="text-xs font-medium text-amber-900">Cash Pending Collection</p>
          <p className="mt-2 font-mono text-2xl font-bold text-amber-950 tabular-nums">
            {formatUgx(metrics.cashPendingUgx)}
          </p>
          <p className="mt-1.5 text-xs text-amber-800">
            Payable by buyers upon delivery
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Active Boda Deliveries</p>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.activeDeliveryCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Currently out for verification
          </p>
        </div>
      </section>

      {/* Portal Section Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 pb-2">
        {(
          [
            ['orders', `Orders (${merchantOrders.length})`, Bike],
            ['products', `Products (${merchantProducts.length})`, Package],
            ['analytics', 'Analytics', BarChart3],
            ['payments', 'Payments Ledger', Banknote],
            ['settings', 'Shop Settings', Settings],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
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

      {/* TAB 1: ORDERS & DELIVERY VERIFICATION */}
      {activeTab === 'orders' && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900">Orders &amp; COD Fulfillment</h2>
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
              {(
                [
                  ['all', 'All'],
                  ['pending', 'Pending'],
                  ['progress', 'Preparing'],
                  ['out', 'Out for Delivery'],
                  ['completed', 'Delivered / Paid'],
                  ['cancelled', 'Cancelled'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setOrderFilter(key)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                    orderFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm font-semibold text-slate-900">No orders in this filter</p>
              <p className="mt-1 text-xs text-slate-500">
                New Cash on Delivery customer orders appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredOrders.map((order) => {
                const draft = riderDrafts[order.id] ?? {
                  mode: order.deliveryMode || 'rider',
                  uid: order.assignedRiderUid || '',
                  name: order.riderName || '',
                  phone: order.riderPhone || '+256 7',
                };
                const isBusy = orderBusyId === order.id;
                const isTerminal =
                  order.deliveryStatus === 'Cancelled' || order.deliveryStatus === 'Rejected';
                const canVerifyOtp =
                  order.deliveryStatus === 'Out for Delivery' ||
                  order.deliveryStatus === 'Delivery Verification Pending';

                return (
                  <article
                    key={order.id}
                    className="rounded-2xl border border-slate-200 bg-white p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900">
                            {order.orderNumber || order.id}
                          </span>
                          <span className="text-xs text-slate-500">
                            {formatTimeShort(order.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-sm font-semibold text-slate-900">
                          {order.buyerName}{' '}
                          <span className="font-mono text-xs font-normal text-slate-600">
                            ({order.buyerPhone})
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800">
                          {order.deliveryStatus}
                        </span>
                        <span
                          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                            order.paymentStatus === 'Paid'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                              : 'border-amber-200 bg-amber-50 text-amber-900'
                          }`}
                        >
                          {order.paymentStatus}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
                      <p className="font-medium text-slate-800">
                        {order.items
                          .map((i) => `${i.quantity}× ${i.title} (${i.variant})`)
                          .join(', ')}
                      </p>
                      <p className="mt-1">
                        Destination: <strong>{order.district}, {order.townArea}</strong> —{' '}
                        {order.deliveryAddress || order.deliveryLandmark}
                      </p>
                      {order.deliveryInstructions && (
                        <p className="mt-0.5 text-slate-500">
                          Note: “{order.deliveryInstructions}”
                        </p>
                      )}
                      <p className="mt-1.5 font-mono text-sm font-bold text-slate-900">
                        Total Cash on Delivery: {formatUgx(order.totalUgx)}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          (Items {formatUgx(order.subtotalUgx)} + Delivery{' '}
                          {formatUgx(order.buyerDeliveryFeeUgx)})
                        </span>
                      </p>
                    </div>

                    {/* Lifecycle Controls */}
                    {!isTerminal && (
                      <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
                        {order.deliveryStatus === 'Pending' && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runOrderAction(order.id, () =>
                                  onUpdateOrderStatus(order.id, { action: 'accept' })
                                )
                              }
                              className="min-h-[38px] rounded-xl bg-emerald-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
                            >
                              Accept Order
                            </button>
                            <input
                              type="text"
                              placeholder="Rejection reason (optional)"
                              value={rejectReasons[order.id] || ''}
                              onChange={(e) =>
                                setRejectReasons((p) => ({ ...p, [order.id]: e.target.value }))
                              }
                              className="min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs"
                            />
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runOrderAction(order.id, () =>
                                  onUpdateOrderStatus(order.id, {
                                    action: 'reject',
                                    reason:
                                      rejectReasons[order.id] ||
                                      'Out of stock or delivery unavailable',
                                  })
                                )
                              }
                              className="min-h-[38px] rounded-xl border border-red-200 bg-red-50 px-3.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                            >
                              Reject
                            </button>
                          </div>
                        )}

                        {order.deliveryStatus === 'Accepted' && (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runOrderAction(order.id, () =>
                                  onUpdateOrderStatus(order.id, { action: 'prepare' })
                                )
                              }
                              className="min-h-[38px] rounded-xl bg-emerald-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900"
                            >
                              Mark Preparing
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runOrderAction(order.id, () =>
                                  onUpdateOrderStatus(order.id, { action: 'ready' })
                                )
                              }
                              className="min-h-[38px] rounded-xl border border-slate-200 px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Mark Ready for Delivery
                            </button>
                          </div>
                        )}

                        {order.deliveryStatus === 'Preparing' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void runOrderAction(order.id, () =>
                                onUpdateOrderStatus(order.id, { action: 'ready' })
                              )
                            }
                            className="min-h-[38px] rounded-xl bg-emerald-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900"
                          >
                            Mark Ready for Delivery
                          </button>
                        )}

                        {(order.deliveryStatus === 'Ready for Delivery' ||
                          order.deliveryStatus === 'Accepted' ||
                          order.deliveryStatus === 'Preparing') && (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                            <p className="font-semibold text-slate-800">
                              Assign Boda Rider or Self-Delivery
                            </p>
                            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-4">
                              <select
                                value={draft.mode}
                                onChange={(e) =>
                                  setRiderDrafts((p) => ({
                                    ...p,
                                    [order.id]: {
                                      ...draft,
                                      mode: e.target.value as 'rider' | 'self',
                                    },
                                  }))
                                }
                                className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                              >
                                <option value="rider">Boda Rider</option>
                                <option value="self">Self-Delivery (Owner)</option>
                              </select>

                              {draft.mode === 'rider' && (
                                <>
                                  {registeredRiders.length > 0 && (
                                    <select
                                      value={draft.uid}
                                      onChange={(e) => {
                                        const chosen = registeredRiders.find(
                                          (r) => r.uid === e.target.value
                                        );
                                        setRiderDrafts((p) => ({
                                          ...p,
                                          [order.id]: {
                                            ...draft,
                                            uid: e.target.value,
                                            name: chosen?.displayName || draft.name,
                                            phone: chosen?.phone || draft.phone,
                                          },
                                        }));
                                      }}
                                      className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                                    >
                                      <option value="">Manual Rider Entry</option>
                                      {registeredRiders.map((r) => (
                                        <option key={r.uid} value={r.uid}>
                                          {r.displayName} ({r.phone})
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                  <input
                                    type="text"
                                    placeholder="Rider Name"
                                    value={draft.name}
                                    onChange={(e) =>
                                      setRiderDrafts((p) => ({
                                        ...p,
                                        [order.id]: { ...draft, name: e.target.value },
                                      }))
                                    }
                                    className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                                  />
                                  <input
                                    type="tel"
                                    placeholder="Rider Phone +256..."
                                    value={draft.phone}
                                    onChange={(e) =>
                                      setRiderDrafts((p) => ({
                                        ...p,
                                        [order.id]: { ...draft, phone: e.target.value },
                                      }))
                                    }
                                    className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs"
                                  />
                                </>
                              )}
                            </div>
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void runOrderAction(order.id, () =>
                                    onUpdateOrderStatus(order.id, {
                                      action: 'assign_rider',
                                      deliveryMode: draft.mode,
                                      assignedRiderUid: draft.uid || undefined,
                                      riderName:
                                        draft.mode === 'self'
                                          ? merchant.ownerFullName
                                          : draft.name || 'SafeBoda Rider',
                                      riderPhone:
                                        draft.mode === 'self'
                                          ? merchant.phone || merchant.whatsappNumber
                                          : draft.phone,
                                    })
                                  )
                                }
                                className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                              >
                                Save Rider Assignment
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void runOrderAction(order.id, () =>
                                    onUpdateOrderStatus(order.id, {
                                      action: 'out_for_delivery',
                                      deliveryMode: draft.mode,
                                      assignedRiderUid: draft.uid || undefined,
                                      riderName:
                                        draft.mode === 'self'
                                          ? merchant.ownerFullName
                                          : draft.name || 'SafeBoda Rider',
                                      riderPhone:
                                        draft.mode === 'self'
                                          ? merchant.phone || merchant.whatsappNumber
                                          : draft.phone,
                                    })
                                  )
                                }
                                className="min-h-[36px] rounded-lg bg-emerald-800 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-900"
                              >
                                Dispatch: Out for Delivery
                              </button>
                            </div>
                          </div>
                        )}

                        {/* 6-Digit Secret Delivery Code Verification */}
                        {canVerifyOtp && (
                          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 text-xs">
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                              <div>
                                <p className="font-bold text-slate-900">
                                  Enter Buyer&apos;s 6-Digit Secret Delivery Code
                                </p>
                                <p className="text-[11px] text-slate-600">
                                  Ask the customer for their 6-digit code after delivering the item.
                                  Remaining attempts: {5 - (order.otpFailedAttempts ?? 0)} of 5
                                </p>
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  maxLength={6}
                                  placeholder="6-digit code"
                                  value={otpInputs[order.id] ?? ''}
                                  onChange={(e) =>
                                    setOtpInputs((p) => ({
                                      ...p,
                                      [order.id]: e.target.value.replace(/\D/g, ''),
                                    }))
                                  }
                                  className="w-32 rounded-xl border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm font-bold tracking-widest text-slate-900 focus:border-emerald-700 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy || (otpInputs[order.id] || '').length !== 6}
                                  onClick={() =>
                                    void runOrderAction(order.id, async () => {
                                      await onVerifyDeliveryOtp(
                                        order.id,
                                        otpInputs[order.id] || ''
                                      );
                                      setOtpInputs((p) => ({ ...p, [order.id]: '' }));
                                    })
                                  }
                                  className="min-h-[40px] rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                                >
                                  Verify Delivery
                                </button>
                              </div>
                            </div>

                            {order.otpLockedUntil && (
                              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-amber-200 pt-2.5">
                                <input
                                  type="text"
                                  placeholder="Identity check note for OTP unlock..."
                                  value={recoveryNotes[order.id] || ''}
                                  onChange={(e) =>
                                    setRecoveryNotes((p) => ({ ...p, [order.id]: e.target.value }))
                                  }
                                  className="min-h-[34px] flex-1 rounded-lg border border-amber-300 bg-white px-2.5 text-xs"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void runOrderAction(order.id, () =>
                                      onRecoverOrderOtp(
                                        order.id,
                                        'reset_unlock',
                                        recoveryNotes[order.id] ||
                                          'Verified buyer phone before unlocking OTP'
                                      )
                                    )
                                  }
                                  className="min-h-[34px] rounded-lg bg-amber-800 px-3 text-xs font-semibold text-white hover:bg-amber-900"
                                >
                                  Reset Lock &amp; Issue New Code
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Cash Payment Collection Recording */}
                        {(order.deliveryStatus === 'Delivered' ||
                          order.deliveryStatus === 'Out for Delivery' ||
                          order.deliveryStatus === 'Delivery Verification Pending') &&
                          order.paymentStatus !== 'Paid' && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
                              <span className="font-semibold text-emerald-950">
                                Record {formatUgx(order.totalUgx)} Cash Collected from Buyer
                              </span>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void runOrderAction(order.id, () =>
                                    onRecordCashPayment(order.id, order.totalUgx)
                                  )
                                }
                                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900"
                              >
                                <Banknote className="h-3.5 w-3.5" />
                                <span>Mark Cash Payment Received</span>
                              </button>
                            </div>
                          )}
                      </div>
                    )}

                    {orderError[order.id] && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-red-700">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{orderError[order.id]}</span>
                      </p>
                    )}

                    {/* Private Buyer-Seller-Rider Chat Toggle */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenChatOrderId((curr) => (curr === order.id ? null : order.id))
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 hover:underline"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        <span>
                          {openChatOrderId === order.id ? 'Hide Private Order Chat' : 'Private Order Chat'}
                        </span>
                      </button>

                      {order.paymentCollectedAt && (
                        <span className="text-[11px] font-semibold text-emerald-800">
                          Cash recorded by {order.paymentCollectedBy} ({formatTimeShort(order.paymentCollectedAt)})
                        </span>
                      )}
                    </div>

                    {openChatOrderId === order.id && (
                      <div className="mt-3">
                        <OrderChatPanel
                          order={order}
                          currentRole="merchant"
                          authToken={authToken}
                          incomingMessages={incomingChatMessages.filter(
                            (m) => m.orderId === order.id
                          )}
                        />
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: PRODUCTS FULL CRUD */}
      {activeTab === 'products' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Create / Edit Product Form */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PackagePlus className="h-5 w-5 text-emerald-800" />
                <h2 className="text-lg font-bold text-slate-900">
                  {editingProductId ? 'Edit Product' : 'Add New Product'}
                </h2>
              </div>
              {editingProductId && (
                <button
                  type="button"
                  onClick={resetProductForm}
                  className="text-xs font-semibold text-slate-600 hover:underline"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <form onSubmit={handleSaveProductForm} className="mt-4 space-y-3.5">
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-700">
                    Product Images ({imageUrls.length})
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline">
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploadingMedia ? 'Uploading...' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => void handleProductMediaUpload(e.target.files, 'image')}
                    />
                  </label>
                </div>
                <input
                  type="text"
                  value={imageUrls[0] || ''}
                  onChange={(e) => setImageUrls([e.target.value, ...imageUrls.slice(1)])}
                  placeholder="https://... or upload photo"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-800"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {SAMPLE_STUDIO_IMAGES.slice(0, 8).map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setImageUrls([preset.url])}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium ${
                        imageUrls[0] === preset.url
                          ? 'border-emerald-800 bg-emerald-50 text-emerald-900'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-slate-700">
                    Product Video (Optional MP4/WebM)
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Video</span>
                    <input
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime"
                      className="hidden"
                      onChange={(e) => void handleProductMediaUpload(e.target.files, 'video')}
                    />
                  </label>
                </div>
                <input
                  type="text"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="Optional uploaded video URL (/uploads/...)"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Product Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Kampala Leather Loafers"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Price (UGX)</label>
                  <input
                    type="number"
                    min={500}
                    step={500}
                    required
                    value={priceUgx}
                    onChange={(e) => setPriceUgx(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Discount Price (Optional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={discountPriceUgx}
                    onChange={(e) => setDiscountPriceUgx(e.target.value)}
                    placeholder="Optional"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Category</label>
                  <input
                    type="text"
                    required
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Stock Quantity
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={stockQuantity}
                    onChange={(e) => setStockQuantity(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Material, sizing, and delivery details..."
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Variants (comma-separated)
                </label>
                <input
                  type="text"
                  value={variantsText}
                  onChange={(e) => setVariantsText(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Delivery Rule</label>
                <select
                  value={deliveryRule}
                  onChange={(e) => setDeliveryRule(e.target.value as DeliveryRule)}
                  className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium"
                >
                  <option value="buyer_pays">Buyer Pays Delivery Zone Fee</option>
                  <option value="free_over_100k">Free Delivery Over UGX 100,000</option>
                  <option value="seller_absorbs">Free Delivery (Seller Covers)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={productSaving}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
              >
                {productSaving
                  ? 'Saving Product...'
                  : editingProductId
                  ? 'Save Product Changes'
                  : 'Publish Product'}
              </button>

              {productMessage && (
                <p className="text-xs font-medium text-emerald-800">{productMessage}</p>
              )}
            </form>
          </section>

          {/* Inventory & AI Promotion List */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 lg:col-span-7">
            <h2 className="text-lg font-bold text-slate-900">
              Shop Catalog ({merchantProducts.length})
            </h2>
            <div className="mt-4 divide-y divide-slate-100">
              {merchantProducts.map((prod) => {
                const productLink =
                  typeof window !== 'undefined'
                    ? `${window.location.origin}/product/${prod.slug || prod.id}`
                    : `/product/${prod.slug || prod.id}`;
                return (
                  <div
                    key={prod.id}
                    className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                        <ProductImage
                          src={prod.imageUrl}
                          alt={prod.title}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">{prod.title}</p>
                        <p className="font-mono text-xs text-slate-600 tabular-nums">
                          {formatUgx(prod.discountPriceUgx || prod.priceUgx)} · Stock:{' '}
                          {prod.stockQuantity} · {formatDeliveryRuleLabel(prod.deliveryRule)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {prod.viewsCount || 0} views · {prod.clicksCount || 0} clicks ·{' '}
                          {(prod.whatsappSharesCount || 0) + (prod.socialSharesCount || 0)} shares
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setClipModalProductId(prod.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        <Film className="h-3 w-3" />
                        <span>AI Studio</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(`p-${prod.id}`, productLink)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Link2 className="h-3 w-3" />
                        <span>{copiedKey === `p-${prod.id}` ? 'Copied!' : 'Copy Link'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditProduct(prod)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3 w-3" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateProduct(prod.id, { pinnedForTikTok: true })
                        }
                        disabled={Boolean(prod.pinnedForTikTok)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                          prod.pinnedForTikTok
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>{prod.pinnedForTikTok ? 'Featured' : 'Feature'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateProduct(prod.id, { inStock: !prod.inStock })
                        }
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                          prod.inStock
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {prod.inStock ? 'In Stock' : 'Out'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteProduct(prod.id)}
                        className="rounded-lg border border-red-200 p-1.5 text-red-700 hover:bg-red-50"
                        aria-label={`Delete ${prod.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: HONEST SELLER ANALYTICS */}
      {activeTab === 'analytics' && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Traffic, Social Clicks &amp; Sales Conversion
              </h2>
              <p className="text-xs text-slate-500">
                Product views, social link clicks, shares, and enquiries are tracked separately from
                confirmed Cash on Delivery orders.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {(
                [
                  ['7d', 'Last 7 Days'],
                  ['30d', 'Last 30 Days'],
                  ['all', 'All Time'],
                ] as const
              ).map(([r, label]) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setAnalyticsRange(r)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                    analyticsRange === r
                      ? 'border-emerald-800 bg-emerald-800 text-white'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => void loadAnalytics(analyticsRange)}
                className="rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50"
                aria-label="Refresh analytics"
              >
                <RefreshCw className={`h-4 w-4 ${analyticsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {analyticsData && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Product Views</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-slate-900">
                    {analyticsData.totals.views}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Link Clicks</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-slate-900">
                    {analyticsData.totals.linkClicks}
                  </p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">WhatsApp &amp; Social Shares</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-slate-900">
                    {analyticsData.totals.whatsappShares + analyticsData.totals.socialShares}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {analyticsData.totals.enquiries} enquiries
                  </p>
                </div>
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
                  <p className="text-xs text-emerald-900">Confirmed Orders / Completion</p>
                  <p className="mt-1 font-mono text-2xl font-bold text-emerald-900">
                    {analyticsData.totals.confirmedOrders} ({analyticsData.totals.deliveryCompletionRate}%)
                  </p>
                </div>
              </div>

              {/* Clean SVG Conversion Chart */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-bold text-slate-900">
                  Social Commerce Conversion Funnel
                </h3>
                {(() => {
                  const items = [
                    { label: 'Views', val: analyticsData.totals.views, color: '#065f46' },
                    { label: 'Link Clicks', val: analyticsData.totals.linkClicks, color: '#047857' },
                    {
                      label: 'Shares + Enquiries',
                      val:
                        analyticsData.totals.whatsappShares +
                        analyticsData.totals.socialShares +
                        analyticsData.totals.enquiries,
                      color: '#d97706',
                    },
                    {
                      label: 'Confirmed Orders',
                      val: analyticsData.totals.confirmedOrders,
                      color: '#0f172a',
                    },
                  ];
                  const maxVal = Math.max(1, ...items.map((i) => i.val));
                  return (
                    <svg viewBox="0 0 600 170" className="mt-4 w-full max-w-2xl">
                      {items.map((item, idx) => {
                        const y = 14 + idx * 38;
                        const barWidth = Math.max(8, Math.round((item.val / maxVal) * 340));
                        return (
                          <g key={item.label}>
                            <text
                              x="0"
                              y={y + 16}
                              fontSize="12"
                              fontWeight="600"
                              fill="#334155"
                            >
                              {item.label}
                            </text>
                            <rect
                              x="150"
                              y={y}
                              width={barWidth}
                              height="24"
                              rx="6"
                              fill={item.color}
                            />
                            <text
                              x={160 + barWidth}
                              y={y + 16}
                              fontSize="12"
                              fontWeight="700"
                              fill="#0f172a"
                            >
                              {item.val}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-bold text-slate-900">Per-Product Performance</h3>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="pb-2 pr-3 font-semibold">Product</th>
                        <th className="pb-2 pr-3 text-right font-semibold">Views</th>
                        <th className="pb-2 pr-3 text-right font-semibold">Link Clicks</th>
                        <th className="pb-2 pr-3 text-right font-semibold">Shares</th>
                        <th className="pb-2 text-right font-semibold">Enquiries</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {analyticsData.perProduct.map((row) => (
                        <tr key={row.productId}>
                          <td className="py-2.5 pr-3 font-semibold text-slate-900">{row.title}</td>
                          <td className="py-2.5 pr-3 text-right font-mono">{row.views}</td>
                          <td className="py-2.5 pr-3 text-right font-mono">{row.linkClicks}</td>
                          <td className="py-2.5 pr-3 text-right font-mono">{row.shares}</td>
                          <td className="py-2.5 text-right font-mono">{row.enquiries}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* TAB 4: COD PAYMENTS LEDGER */}
      {activeTab === 'payments' && (
        <section className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-bold text-slate-900">Cash on Delivery Payments Ledger</h2>
            <p className="mt-1 text-xs text-slate-500">
              Complete record of delivered orders, cash collected by sellers/riders, and pending
              collections.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2 pr-3 font-semibold">Order #</th>
                    <th className="pb-2 pr-3 font-semibold">Buyer</th>
                    <th className="pb-2 pr-3 font-semibold">Delivery</th>
                    <th className="pb-2 pr-3 font-semibold">Payment</th>
                    <th className="pb-2 pr-3 font-semibold">Collected By</th>
                    <th className="pb-2 text-right font-semibold">Amount (UGX)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {merchantOrders.map((o) => (
                    <tr key={o.id}>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900">
                        {o.orderNumber || o.id}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">{o.buyerName}</td>
                      <td className="py-2.5 pr-3">{o.deliveryStatus}</td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`rounded-md px-2 py-0.5 font-semibold ${
                            o.paymentStatus === 'Paid'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {o.paymentStatus}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">
                        {o.paymentCollectedBy
                          ? `${o.paymentCollectedBy} (${o.paymentMethodCollected || 'Cash'})`
                          : 'Pending'}
                      </td>
                      <td className="py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {formatUgx(o.totalUgx)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* TAB 5: SHOP SETTINGS & BRANDING */}
      {activeTab === 'settings' && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Shop Profile &amp; Delivery Settings</h2>
              <p className="text-xs text-slate-500">
                Customize your public DukaLink storefront branding, WhatsApp number, and boda
                delivery coverage.
              </p>
            </div>
            {merchant.verifiedBadge && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900">
                <ShieldCheck className="h-3.5 w-3.5" />
                Verified Seller
              </span>
            )}
          </div>

          {savedShopNotice && (
            <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">
              Shop branding and delivery settings updated!
            </div>
          )}

          <form onSubmit={handleSaveShopSettings} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Shop Name</label>
              <input
                type="text"
                required
                value={shopNameInput}
                onChange={(e) => setShopNameInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Storefront Handle</label>
              <input
                type="text"
                required
                value={handleInput}
                onChange={(e) => setHandleInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Location</label>
              <input
                type="text"
                required
                value={locationInput}
                onChange={(e) => setLocationInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Category</label>
              <input
                type="text"
                value={shopCategoryInput}
                onChange={(e) => setShopCategoryInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">Shop Description</label>
              <textarea
                rows={2}
                value={shopDescInput}
                onChange={(e) => setShopDescInput(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">WhatsApp Number</label>
              <input
                type="tel"
                value={shopWhatsappInput}
                onChange={(e) => setShopWhatsappInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">TikTok Handle</label>
              <input
                type="text"
                value={shopTiktokInput}
                onChange={(e) => setShopTiktokInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Kampala Central Delivery Fee (UGX)
              </label>
              <input
                type="number"
                min={0}
                step={500}
                value={shopFeeInput}
                onChange={(e) => setShopFeeInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Delivery Coverage Areas
              </label>
              <input
                type="text"
                value={shopAreasInput}
                onChange={(e) => setShopAreasInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 text-sm"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-slate-700">Shop Logo</label>
                <label className="cursor-pointer text-xs font-semibold text-emerald-800 hover:underline">
                  Upload Logo
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        void uploadFileToServer(f).then(setShopLogoInput).catch(() => {});
                      }
                    }}
                  />
                </label>
              </div>
              <input
                type="text"
                value={shopLogoInput}
                onChange={(e) => setShopLogoInput(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 font-mono text-xs"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-slate-700">Cover Banner</label>
                <label className="cursor-pointer text-xs font-semibold text-emerald-800 hover:underline">
                  Upload Cover
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        void uploadFileToServer(f).then(setShopCoverInput).catch(() => {});
                      }
                    }}
                  />
                </label>
              </div>
              <input
                type="text"
                value={shopCoverInput}
                onChange={(e) => setShopCoverInput(e.target.value)}
                placeholder="Optional cover image URL"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 px-3 font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-emerald-800 px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900"
              >
                Save Shop Profile
              </button>
            </div>
          </form>
        </section>
      )}

      {clipModalProductId && merchantProducts.length > 0 && (
        <ProductClipDownloader
          merchant={merchant}
          products={merchantProducts}
          initialProductId={clipModalProductId}
          onGenerateVoiceover={onGenerateVoiceover}
          onGenerateMarketingCopy={onGenerateMarketingCopy}
          onApplyProductCopy={async (productId, patch) => {
            await onUpdateProduct(productId, patch);
          }}
          onClose={() => setClipModalProductId(null)}
        />
      )}

      <footer className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
        <p>DukaLink UG Shop Owner Portal · Cash on Delivery &amp; 6-Digit Verification</p>
        <div className="flex flex-wrap items-center gap-4">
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
      </footer>

      <DukaInfoModal
        isOpen={infoModalTab !== null}
        initialTab={infoModalTab ?? 'owner_terms'}
        merchant={merchant}
        scope="owner"
        onClose={() => setInfoModalTab(null)}
        onSelectTab={(tab) => setInfoModalTab(tab)}
      />
    </div>
  );
}
