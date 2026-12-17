import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Bike,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  MapPin,
  MessageCircle,
  Minus,
  PackageCheck,
  Play,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Star,
  Store,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  DeliveryCoords,
  DeliveryZoneId,
  MerchantProfile,
  Order,
  OrderItem,
  Product,
} from '../types';
import { DELIVERY_ZONES, ZONE_DEFAULT_COORDS } from '../data/seedData';
import { formatDeliveryRuleLabel, formatTimeShort, formatUgx } from '../utils/format';
import { ProductImage } from './ProductImage';
import { DeliveryPinMap } from './DeliveryPinMap';
import { AboutDukaSection, DukaDocTab, DukaInfoModal } from './DukaInfoModal';
import { loadGuestOrderTokens, saveGuestOrderToken } from './CustomerOrdersView';

interface BuyerStorefrontProps {
  merchant: MerchantProfile;
  merchants: MerchantProfile[];
  products: Product[];
  orders: Order[];
  cart: OrderItem[];
  onAddToCart: (product: Product, variant: string) => void;
  onUpdateQty: (productId: string, variant: string, delta: number) => void;
  onRemoveFromCart: (productId: string, variant: string) => void;
  onSwapCartVariant: (productId: string, oldVariant: string, newVariant: string) => void;
  onClearCart: () => void;
  onSelectShop: (handle: string) => void;
  onOpenProduct: (slugOrId: string) => void;
  onOpenOrders: (orderId?: string) => void;
  isCheckoutOpen: boolean;
  setIsCheckoutOpen: (open: boolean) => void;
  onSubmitOrder: (payload: {
    merchantId: string;
    buyerName: string;
    buyerPhone: string;
    district: string;
    townArea: string;
    deliveryAddress: string;
    deliveryInstructions?: string;
    deliveryZoneId: DeliveryZoneId;
    deliveryLandmark: string;
    deliveryCoords?: DeliveryCoords;
    externalReference: string;
  }) => Promise<{ order: Order; guestAccessToken?: string }>;
}

const DELIVERY_STEPS = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready for Delivery',
  'Out for Delivery',
  'Delivered',
] as const;

function DeliveryStatusTimeline({
  order,
  onOpenOrders,
}: {
  order: Order;
  onOpenOrders: (orderId?: string) => void;
}) {
  const stepIdx = DELIVERY_STEPS.indexOf(
    order.deliveryStatus as (typeof DELIVERY_STEPS)[number]
  );
  const activeIndex = stepIdx >= 0 ? stepIdx : 0;
  const isBlocked =
    order.deliveryStatus === 'Cancelled' || order.deliveryStatus === 'Rejected';

  const toneStyles =
    order.deliveryStatus === 'Delivered'
      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
      : order.deliveryStatus === 'Out for Delivery' ||
        order.deliveryStatus === 'Delivery Verification Pending'
      ? 'border-amber-200 bg-amber-50/70 text-amber-950'
      : isBlocked
      ? 'border-red-200 bg-red-50/70 text-red-950'
      : 'border-slate-200 bg-slate-50 text-slate-900';

  return (
    <div className={`rounded-xl border p-4 ${toneStyles}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {order.deliveryStatus === 'Delivered' ? (
            <PackageCheck className="h-4 w-4 shrink-0 text-emerald-700" />
          ) : order.deliveryStatus === 'Out for Delivery' ? (
            <Bike className="h-4 w-4 shrink-0 text-amber-800" />
          ) : (
            <Clock className="h-4 w-4 shrink-0 text-slate-600" />
          )}
          <p className="text-xs font-bold sm:text-sm">
            {order.deliveryStatus} · {order.paymentStatus}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
            {order.orderNumber || order.id} · {formatTimeShort(order.createdAt)}
          </span>
          <button
            type="button"
            onClick={() => onOpenOrders(order.id)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-slate-50"
          >
            <span>Open Order &amp; Chat</span>
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      </div>

      {!isBlocked && (
        <div className="mt-3 grid grid-cols-6 gap-1 sm:gap-1.5">
          {DELIVERY_STEPS.map((label, idx) => {
            const reached = idx <= activeIndex;
            return (
              <div key={label} className="min-w-0">
                <div
                  className={`h-1.5 w-full rounded-full ${
                    reached ? 'bg-emerald-700' : 'bg-slate-200'
                  }`}
                />
                <p
                  className={`mt-1 truncate text-[10px] font-semibold ${
                    reached ? 'text-emerald-950' : 'text-slate-400'
                  }`}
                >
                  {label}
                </p>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200/70 pt-2.5 text-xs text-slate-700">
        {order.riderName && (
          <span>
            Rider: <strong className="font-semibold text-slate-900">{order.riderName}</strong>
            {order.riderPhone ? (
              <span className="font-mono text-slate-600"> ({order.riderPhone})</span>
            ) : null}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
          <span>{order.deliveryAddress || order.deliveryLandmark}</span>
        </span>
      </div>
    </div>
  );
}

export function BuyerStorefront({
  merchant,
  merchants,
  products,
  orders,
  cart,
  onAddToCart,
  onUpdateQty,
  onRemoveFromCart,
  onSwapCartVariant,
  onClearCart,
  onSelectShop,
  onOpenProduct,
  onOpenOrders,
  isCheckoutOpen,
  setIsCheckoutOpen,
  onSubmitOrder,
}: BuyerStorefrontProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedVariants, setSelectedVariants] = useState<Record<string, string>>({});
  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  const [showTrustModal, setShowTrustModal] = useState(false);
  const [infoModalTab, setInfoModalTab] = useState<DukaDocTab | null>(null);

  // Order status tracker selection
  const [trackedOrderId, setTrackedOrderId] = useState<string | null>(null);

  // Cash on Delivery Checkout Form State
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('+256 7');
  const [district, setDistrict] = useState('Kampala');
  const [townArea, setTownArea] = useState('Kampala Central');
  const [deliveryZoneId, setDeliveryZoneId] = useState<DeliveryZoneId>('kampala_central');
  const [deliveryCoords, setDeliveryCoords] = useState<DeliveryCoords>(
    ZONE_DEFAULT_COORDS.kampala_central
  );
  const [hasCustomPin, setHasCustomPin] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [acceptedBuyerTerms, setAcceptedBuyerTerms] = useState(true);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);

  // Recent orders placed in this browser (stored with guestAccessToken for privacy)
  const [sessionPlacedOrders, setSessionPlacedOrders] = useState<Order[]>(() => {
    try {
      const saved = localStorage.getItem('dukalink_buyer_receipts_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? (parsed as Order[]) : [];
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  });

  useEffect(() => {
    setSelectedCategory('All');
    setSearchQuery('');
    setShowTrustModal(false);
    setTrackedOrderId(null);
  }, [merchant.id]);

  // Refresh guest orders placed in this browser using saved guest tokens
  useEffect(() => {
    const tokens = loadGuestOrderTokens();
    const ids = Object.keys(tokens).slice(0, 5);
    if (ids.length === 0) return;
    let active = true;
    Promise.all(
      ids.map((id) =>
        fetch(`/api/orders/${encodeURIComponent(id)}`, {
          headers: { 'X-Guest-Order-Token': tokens[id] },
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => (d?.order ? (d.order as Order) : null))
          .catch(() => null)
      )
    ).then((fetched) => {
      if (!active) return;
      const valid = fetched.filter((o): o is Order => Boolean(o));
      if (valid.length > 0) {
        setSessionPlacedOrders((prev) => {
          const map = new Map(prev.map((o) => [o.id, o]));
          for (const o of valid) map.set(o.id, o);
          return Array.from(map.values());
        });
      }
    });
    return () => {
      active = false;
    };
  }, [merchant.id]);

  const merchantProducts = useMemo(
    () => products.filter((p) => p.merchantId === merchant.id),
    [products, merchant.id]
  );

  const productLookupMap = useMemo(() => {
    const record: Record<string, Product> = {};
    for (const p of products) {
      record[p.id] = p;
    }
    return record;
  }, [products]);

  const pinnedTikTokProduct = useMemo(
    () =>
      merchantProducts.find((p) => p.pinnedForTikTok) ?? merchantProducts[0] ?? null,
    [merchantProducts]
  );

  const mergedOrders = useMemo(() => {
    const ownMap = new Map(sessionPlacedOrders.map((o) => [o.id, o]));
    for (const serverOrder of orders) {
      ownMap.set(serverOrder.id, serverOrder);
    }
    return Array.from(ownMap.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }, [orders, sessionPlacedOrders]);

  const recentShopOrders = useMemo(
    () =>
      mergedOrders
        .filter((o) => o.merchantId === merchant.id && o.deliveryStatus !== 'Cancelled')
        .slice(0, 4),
    [mergedOrders, merchant.id]
  );

  const trackedOrder = useMemo(() => {
    if (trackedOrderId) {
      const match = mergedOrders.find((o) => o.id === trackedOrderId);
      if (match) return match;
    }
    if (completedOrder) {
      return mergedOrders.find((o) => o.id === completedOrder.id) ?? completedOrder;
    }
    return recentShopOrders[0] ?? null;
  }, [trackedOrderId, mergedOrders, completedOrder, recentShopOrders]);

  const categories = useMemo(() => {
    const cats = Array.from(new Set(merchantProducts.map((p) => p.category)));
    return ['All', ...cats];
  }, [merchantProducts]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return merchantProducts.filter((p) => {
      const catMatch = selectedCategory === 'All' || p.category === selectedCategory;
      const searchMatch =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q);
      return catMatch && searchMatch;
    });
  }, [merchantProducts, selectedCategory, searchQuery]);

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const subtotalUgx = cart.reduce((sum, item) => sum + item.priceUgx * item.quantity, 0);

  const cartSellerId = cart[0]?.merchantId || merchant.id;
  const cartSeller =
    merchants.find((m) => m.id === cartSellerId) ?? merchant;

  const selectedZone = useMemo(
    () => DELIVERY_ZONES.find((z) => z.id === deliveryZoneId) ?? DELIVERY_ZONES[0],
    [deliveryZoneId]
  );

  // Delivery fee preview matching server COD calculation
  const pricingSummary = useMemo(() => {
    const cartProds = cart
      .map((c) => productLookupMap[c.productId])
      .filter((p): p is Product => Boolean(p));
    const hasSellerAbsorbs = cartProds.some((p) => p.deliveryRule === 'seller_absorbs');
    const hasFreeOver100k = cartProds.some((p) => p.deliveryRule === 'free_over_100k');

    const baseFee =
      deliveryZoneId === 'kampala_central' && cartSeller.deliveryFeeUgx !== undefined
        ? cartSeller.deliveryFeeUgx
        : selectedZone.feeUgx;
    let buyerDeliveryFee = cart.length === 0 ? 0 : baseFee;
    let freeReason: string | null = null;

    if (cart.length > 0) {
      if (hasSellerAbsorbs) {
        buyerDeliveryFee = 0;
        freeReason = 'Seller covers delivery';
      } else if (hasFreeOver100k && subtotalUgx >= 100000) {
        buyerDeliveryFee = 0;
        freeReason = 'Free delivery unlocked (order over UGX 100,000)';
      }
    }

    return {
      buyerDeliveryFee,
      freeReason,
      totalCodUgx: subtotalUgx + buyerDeliveryFee,
    };
  }, [
    cart,
    productLookupMap,
    deliveryZoneId,
    cartSeller.deliveryFeeUgx,
    selectedZone.feeUgx,
    subtotalUgx,
  ]);

  const isVariantOutOfStock = (product: Product, variant: string) =>
    !product.inStock ||
    product.stockQuantity <= 0 ||
    (product.outOfStockVariants?.includes(variant) ?? false);

  const getActiveVariant = (product: Product): string => {
    const chosen = selectedVariants[product.id];
    if (chosen && !isVariantOutOfStock(product, chosen)) {
      return chosen;
    }
    const firstAvailable = product.variants.find((v) => !isVariantOutOfStock(product, v));
    return firstAvailable ?? product.variants[0] ?? 'Standard';
  };

  const handleSelectVariant = (product: Product, variant: string) => {
    if (isVariantOutOfStock(product, variant)) return;
    const previousVariant = getActiveVariant(product);
    setSelectedVariants((prev) => ({ ...prev, [product.id]: variant }));

    if (previousVariant !== variant) {
      const existingLine = cart.find(
        (item) => item.productId === product.id && item.variant === previousVariant
      );
      if (existingLine) {
        onSwapCartVariant(product.id, previousVariant, variant);
      }
    }
  };

  const handleAdd = (product: Product) => {
    if (!product.inStock || product.stockQuantity <= 0) return;
    const variant = getActiveVariant(product);
    if (isVariantOutOfStock(product, variant)) return;

    onAddToCart(product, variant);
    setJustAddedId(product.id);
    window.setTimeout(() => {
      setJustAddedId((curr) => (curr === product.id ? null : curr));
    }, 1200);
  };

  const handleBuySpotlightNow = (product: Product) => {
    if (!product.inStock || product.stockQuantity <= 0) return;
    const variant = getActiveVariant(product);
    if (isVariantOutOfStock(product, variant)) return;

    const alreadyInBag = cart.some(
      (item) => item.productId === product.id && item.variant === variant
    );
    if (!alreadyInBag) {
      onAddToCart(product, variant);
    }
    setCompletedOrder(null);
    setCheckoutError(null);
    setIsCheckoutOpen(true);
  };

  const handleZoneSelect = (zoneId: DeliveryZoneId) => {
    setDeliveryZoneId(zoneId);
    const z = DELIVERY_ZONES.find((item) => item.id === zoneId);
    if (z) {
      setTownArea(z.label);
    }
    if (!hasCustomPin) {
      setDeliveryCoords(ZONE_DEFAULT_COORDS[zoneId] ?? ZONE_DEFAULT_COORDS.kampala_central);
    }
  };

  const handleMapPinChange = (nextCoords: DeliveryCoords, suggestedLabel?: string) => {
    setDeliveryCoords(nextCoords);
    setHasCustomPin(true);
    if (suggestedLabel && !deliveryAddress.trim()) {
      setDeliveryAddress(suggestedLabel);
    }
  };

  const handleConfirmCodOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingOrder) return;
    setCheckoutError(null);

    if (cart.length === 0) {
      setCheckoutError('Add at least one item to your bag first.');
      return;
    }
    if (buyerName.trim().length < 2) {
      setCheckoutError('Please enter your full name.');
      return;
    }
    if (buyerPhone.replace(/\D/g, '').length < 9) {
      setCheckoutError('Enter a valid Ugandan phone number (e.g., +256 772 123 456).');
      return;
    }
    if (deliveryAddress.trim().length < 3 && !hasCustomPin) {
      setCheckoutError('Enter your delivery street, estate, or landmark.');
      return;
    }

    setIsSubmittingOrder(true);
    const externalReference = `DL-EXT-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const landmarkText =
      deliveryAddress.trim() ||
      `${selectedZone.label} Pin (${deliveryCoords.lat.toFixed(5)}, ${deliveryCoords.lng.toFixed(5)})`;

    try {
      const { order, guestAccessToken } = await onSubmitOrder({
        merchantId: cartSeller.id,
        buyerName: buyerName.trim(),
        buyerPhone: buyerPhone.trim(),
        district: district.trim() || 'Kampala',
        townArea: townArea.trim() || selectedZone.label,
        deliveryAddress: landmarkText,
        deliveryInstructions: deliveryInstructions.trim() || undefined,
        deliveryZoneId,
        deliveryLandmark: landmarkText,
        deliveryCoords,
        externalReference,
      });

      if (guestAccessToken) {
        saveGuestOrderToken(order.id, guestAccessToken);
      }

      setCompletedOrder(order);
      setSessionPlacedOrders((prev) => {
        const next = [order, ...prev.filter((o) => o.id !== order.id)].slice(0, 12);
        try {
          localStorage.setItem('dukalink_buyer_receipts_v1', JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
      setTrackedOrderId(order.id);
      onClearCart();
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Could not place Cash on Delivery order.');
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  const whatsappDigits = (merchant.whatsappNumber || merchant.phone || '').replace(/\D/g, '');
  const whatsappUrl = whatsappDigits
    ? `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
        `Hello ${merchant.shopName}, I am interested in ordering from your DukaLink UG storefront.`
      )}`
    : null;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-16">
      {/* Browse Ugandan Shops / Owners by Product Type */}
      {merchants.length > 1 && (
        <section
          aria-label="Browse Dukas by Shop Owner and Category"
          className="mb-5 rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
            <div className="flex items-center gap-2">
              <Store className="h-4 w-4 shrink-0 text-emerald-800" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Explore Ugandan Shops ({merchants.length})
              </h2>
            </div>
            <span className="text-[11px] text-slate-500">
              Select a shop owner to browse their catalog
            </span>
          </div>
          <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
            {merchants.map((shop) => {
              const isCurrent = shop.id === merchant.id;
              return (
                <button
                  key={shop.id}
                  type="button"
                  onClick={() => {
                    if (!isCurrent) onSelectShop(shop.handle);
                  }}
                  className={`flex min-w-[205px] max-w-[240px] shrink-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                    isCurrent
                      ? 'border-emerald-800 bg-emerald-50/70'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                    <ProductImage
                      src={shop.logoUrl || shop.avatarUrl}
                      alt={shop.shopName}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-xs font-bold ${
                        isCurrent ? 'text-emerald-950' : 'text-slate-900'
                      }`}
                    >
                      {shop.shopName}
                    </p>
                    <p className="truncate text-[11px] text-slate-500">{shop.category}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Shop Link-in-Bio Header Banner */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {merchant.coverUrl && (
          <div className="h-28 w-full overflow-hidden bg-slate-100 sm:h-36">
            <ProductImage
              src={merchant.coverUrl}
              alt={`${merchant.shopName} cover`}
              className="h-full w-full object-cover"
            />
          </div>
        )}
        <div className="p-5 sm:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 sm:h-20 sm:w-20">
                <ProductImage
                  src={merchant.logoUrl || merchant.avatarUrl}
                  alt={merchant.shopName}
                  className="h-full w-full object-cover"
                />
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl text-balance">
                    {merchant.shopName}
                  </h1>
                  {merchant.verifiedBadge ? (
                    <button
                      type="button"
                      onClick={() => setShowTrustModal((v) => !v)}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 whitespace-nowrap"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-amber-700" />
                      <span>Verified Seller ✓</span>
                    </button>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 whitespace-nowrap">
                      Starter Seller (KYC Pending)
                    </span>
                  )}
                </div>

                {merchant.description && (
                  <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-slate-600 sm:text-sm">
                    {merchant.description}
                  </p>
                )}

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 sm:text-sm">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    <span>{merchant.location}</span>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-slate-800 tabular-nums">
                    <Star className="h-3.5 w-3.5 shrink-0 fill-amber-500 text-amber-500" />
                    <span>{merchant.rating.toFixed(1)}</span>
                    <span className="font-normal text-slate-500">
                      ({merchant.reviewCount} reviews)
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="font-mono text-xs text-slate-500">{merchant.tiktokHandle}</span>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                  {whatsappUrl && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>WhatsApp Shop</span>
                    </a>
                  )}
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => setInfoModalTab('about')}
                    className="font-semibold text-slate-700 underline-offset-2 hover:underline"
                  >
                    About Duka &amp; COD Protection
                  </button>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => setInfoModalTab('buyer_terms')}
                    className="font-semibold text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline"
                  >
                    Buyer Terms
                  </button>
                </div>
              </div>
            </div>

            <div className="hidden shrink-0 items-center gap-2.5 sm:flex">
              <button
                type="button"
                onClick={() => onOpenOrders()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <span>Track Order</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCompletedOrder(null);
                  setIsCheckoutOpen(true);
                }}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-900 whitespace-nowrap"
              >
                <ShoppingCart className="h-4 w-4" />
                <span>Cart</span>
                <span className="ml-0.5 rounded-md bg-emerald-950/60 px-1.5 py-0.5 font-mono text-xs tabular-nums">
                  {cartCount}
                </span>
              </button>
            </div>
          </div>

          {showTrustModal && merchant.verifiedBadge && (
            <div className="mt-5 rounded-xl border border-amber-200/80 bg-amber-50/50 p-4 text-sm text-slate-700">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold text-slate-900">
                    DukaLink National ID &amp; Shop Identity Verified
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Owner NIN ({merchant.nin.slice(0, 6)}••••) and social handle{' '}
                    <span className="font-mono">{merchant.tiktokHandle}</span> are verified by
                    DukaLink UG. Pay Cash on Delivery only after inspecting your item and confirming
                    your secret 6-digit delivery verification code.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTrustModal(false)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                  aria-label="Close verification details"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Cash on Delivery & Verification Strip */}
          <div className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 text-xs text-slate-600 sm:grid-cols-3">
            <div className="flex items-center gap-2">
              <Banknote className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>Cash on Delivery: Pay only when your order physically arrives</span>
            </div>
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>
                Covers {merchant.deliveryAreas || 'Kampala, Wakiso, Entebbe & Mukono'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />
              <span>6-digit secret delivery code &amp; private order chat</span>
            </div>
          </div>
        </div>
      </section>

      {/* Pinned TikTok Product Hero Spotlight */}
      {pinnedTikTokProduct && (
        <section
          aria-label="Pinned TikTok Product Spotlight"
          className="mt-6 overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-sm"
        >
          <div className="grid grid-cols-1 md:grid-cols-12">
            <button
              type="button"
              onClick={() => onOpenProduct(pinnedTikTokProduct.slug || pinnedTikTokProduct.id)}
              className="relative aspect-[16/10] bg-slate-100 text-left md:col-span-5 md:aspect-auto"
            >
              <ProductImage
                src={pinnedTikTokProduct.imageUrl}
                alt={pinnedTikTokProduct.title}
                className="h-full w-full object-cover"
              />
              <div className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-950/85 px-2.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
                <Play className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
                <span>Featured in Latest Video</span>
              </div>
            </button>

            <div className="flex flex-col justify-between p-5 sm:p-6 md:col-span-7">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-emerald-800">Pinned Product Spotlight</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{merchant.tiktokHandle}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatDeliveryRuleLabel(pinnedTikTokProduct.deliveryRule)}</span>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenProduct(pinnedTikTokProduct.slug || pinnedTikTokProduct.id)}
                  className="mt-2 text-left text-lg font-bold tracking-tight text-slate-900 hover:text-emerald-800 sm:text-xl"
                >
                  {pinnedTikTokProduct.title}
                </button>
                {pinnedTikTokProduct.tiktokVideoTitle && (
                  <p className="mt-1 text-xs text-slate-600">
                    Seen in clip: “{pinnedTikTokProduct.tiktokVideoTitle}”
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-baseline gap-2.5">
                  <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {formatUgx(
                      pinnedTikTokProduct.discountPriceUgx || pinnedTikTokProduct.priceUgx
                    )}
                  </p>
                  {pinnedTikTokProduct.discountPriceUgx && (
                    <span className="font-mono text-sm text-slate-400 line-through">
                      {formatUgx(pinnedTikTokProduct.priceUgx)}
                    </span>
                  )}
                  <span className="text-xs font-medium text-emerald-800">
                    · Cash on Delivery · {pinnedTikTokProduct.stockQuantity} in stock
                  </span>
                </div>

                <div className="mt-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Select Size / Option
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {pinnedTikTokProduct.variants.map((variant) => {
                      const outOfStock = isVariantOutOfStock(pinnedTikTokProduct, variant);
                      const active =
                        !outOfStock && getActiveVariant(pinnedTikTokProduct) === variant;
                      return (
                        <button
                          key={variant}
                          type="button"
                          disabled={outOfStock}
                          onClick={() => handleSelectVariant(pinnedTikTokProduct, variant)}
                          className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                            outOfStock
                              ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400 line-through opacity-75'
                              : active
                              ? 'border-emerald-800 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-800/20'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          {variant}
                          {outOfStock ? ' (Out)' : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  disabled={!pinnedTikTokProduct.inStock || pinnedTikTokProduct.stockQuantity <= 0}
                  onClick={() => handleBuySpotlightNow(pinnedTikTokProduct)}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-900 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 sm:flex-none"
                >
                  <span>Order Cash on Delivery</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!pinnedTikTokProduct.inStock || pinnedTikTokProduct.stockQuantity <= 0}
                  onClick={() => handleAdd(pinnedTikTokProduct)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  <span>
                    {justAddedId === pinnedTikTokProduct.id ? 'Added to Cart' : 'Add to Cart'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenProduct(pinnedTikTokProduct.slug || pinnedTikTokProduct.id)
                  }
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                >
                  View Full Page
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Live Delivery Tracker for Buyer's Recent Orders */}
      {trackedOrder && (
        <section
          id="order-tracker"
          aria-label="Your Recent Orders"
          className="mt-6 scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Your Recent Order Progress</h2>
              <p className="text-xs text-slate-500">
                Open My Orders for private chat with the shop &amp; your secret 6-digit delivery code.
              </p>
            </div>
            {recentShopOrders.length > 1 && (
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {recentShopOrders.map((o) => {
                  const selected = o.id === trackedOrder.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setTrackedOrderId(o.id)}
                      className={`min-h-[36px] rounded-lg border px-2.5 py-1 font-mono text-xs font-semibold whitespace-nowrap ${
                        selected
                          ? 'border-emerald-800 bg-emerald-800 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      {o.orderNumber || o.id}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <DeliveryStatusTimeline order={trackedOrder} onOpenOrders={onOpenOrders} />
        </section>
      )}

      {/* Search & Category Filter Tabs */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`min-h-[44px] shrink-0 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                selectedCategory === cat
                  ? 'bg-emerald-800 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search products..."
            className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none"
          />
        </div>
      </div>

      {/* Product Grid */}
      <section
        id="shop-catalog"
        className="mt-5 grid scroll-mt-20 grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
      >
        {filteredProducts.map((product) => {
          const activeVariant = getActiveVariant(product);
          const isJustAdded = justAddedId === product.id;
          const isSoldOut = !product.inStock || product.stockQuantity <= 0;

          return (
            <article
              key={product.id}
              className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white transition-transform duration-200 hover:-translate-y-0.5"
            >
              <button
                type="button"
                onClick={() => onOpenProduct(product.slug || product.id)}
                className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100 text-left"
              >
                <ProductImage
                  src={product.imageUrl}
                  alt={product.title}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
                {product.pinnedForTikTok && (
                  <div className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-lg bg-slate-950/80 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
                    <Play className="h-3 w-3 fill-amber-400 text-amber-400" />
                    <span>TikTok Pick</span>
                  </div>
                )}
                {isSoldOut && (
                  <div className="absolute inset-0 flex items-center justify-center bg-slate-900/55">
                    <span className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-900">
                      Out of Stock
                    </span>
                  </div>
                )}
              </button>

              <div className="flex flex-1 flex-col p-4 sm:p-5">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-medium text-slate-600">{product.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatDeliveryRuleLabel(product.deliveryRule)}</span>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenProduct(product.slug || product.id)}
                  className="mt-1.5 text-left text-base font-semibold leading-snug text-slate-900 hover:text-emerald-800"
                >
                  {product.title}
                </button>

                <div className="mt-3 flex flex-wrap gap-2">
                  {product.variants.map((variant) => {
                    const outOfStock = isVariantOutOfStock(product, variant);
                    const active = !outOfStock && variant === activeVariant;
                    return (
                      <button
                        key={variant}
                        type="button"
                        disabled={outOfStock}
                        onClick={() => handleSelectVariant(product, variant)}
                        aria-pressed={active}
                        className={`min-h-[40px] rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          outOfStock
                            ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400 line-through opacity-75'
                            : active
                            ? 'border-emerald-800 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-800/20'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        {variant}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 border-t border-slate-100 pt-4 mt-4">
                  <div>
                    <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                      {formatUgx(product.discountPriceUgx || product.priceUgx)}
                    </p>
                    {product.discountPriceUgx && (
                      <p className="font-mono text-[11px] text-slate-400 line-through">
                        {formatUgx(product.priceUgx)}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenProduct(product.slug || product.id)}
                      className="min-h-[42px] rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Details
                    </button>
                    <button
                      type="button"
                      disabled={isSoldOut}
                      onClick={() => handleAdd(product)}
                      className={`inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                        isSoldOut
                          ? 'cursor-not-allowed bg-slate-100 text-slate-400'
                          : isJustAdded
                          ? 'bg-amber-600 text-white'
                          : 'bg-emerald-800 text-white hover:bg-emerald-900'
                      }`}
                    >
                      {isJustAdded ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>Added</span>
                        </>
                      ) : (
                        <>
                          <Plus className="h-4 w-4" />
                          <span>Add to Cart</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </section>

      <AboutDukaSection
        merchant={merchant}
        onOpenAbout={() => setInfoModalTab('about')}
        onOpenBuyerTerms={() => setInfoModalTab('buyer_terms')}
      />

      {/* Sticky Mobile Checkout Bar */}
      {!isCheckoutOpen && (
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] backdrop-blur-md shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.18)] md:hidden">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  {cartCount} {cartCount === 1 ? 'item' : 'items'}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {formatUgx(cartCount > 0 ? pricingSummary.totalCodUgx : 0)}
                </span>
              </div>
              <p className="truncate text-[11px] text-slate-500">
                {cartCount === 0
                  ? 'Cash on Delivery · Inspect before paying'
                  : pricingSummary.buyerDeliveryFee === 0
                  ? pricingSummary.freeReason || 'Free delivery unlocked'
                  : `Includes ${formatUgx(pricingSummary.buyerDeliveryFee)} delivery`}
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setCompletedOrder(null);
                setIsCheckoutOpen(true);
              }}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 whitespace-nowrap"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>Checkout (COD)</span>
            </button>
          </div>
        </div>
      )}

      {/* Cash on Delivery Cart & Checkout Drawer */}
      {isCheckoutOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50 backdrop-blur-[2px]">
          <div
            className="relative flex h-full w-full max-w-lg flex-col bg-white shadow-2xl"
            role="dialog"
            aria-label="Cash on Delivery Checkout"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {completedOrder ? 'Order Confirmed — Cash on Delivery' : 'Your Cart & Checkout'}
                </h2>
                <p className="text-xs text-slate-500">
                  {cartSeller.shopName} · Pay Cash Only Upon Delivery
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCheckoutOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Close checkout drawer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-5">
              {completedOrder ? (
                <div className="space-y-5">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 text-center">
                    <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700" />
                    <h3 className="mt-2.5 text-lg font-bold text-slate-900">
                      Order {completedOrder.orderNumber || completedOrder.id} Placed!
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      Status: <strong>{completedOrder.deliveryStatus}</strong> ·{' '}
                      <strong>{completedOrder.paymentStatus}</strong>
                    </p>

                    <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-left text-xs text-amber-950">
                      <p className="font-bold">How Delivery Verification Works:</p>
                      <p className="mt-1 leading-relaxed">
                        Your private <strong>6-digit delivery code</strong> stays hidden while the
                        shop prepares your order and will appear automatically inside{' '}
                        <strong>My Orders</strong> once the rider is <strong>Out for Delivery</strong>.
                        Only share it with the rider after your product physically arrives!
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 p-4 text-xs">
                    <h4 className="font-semibold text-slate-900">Cash on Delivery Summary</h4>
                    <dl className="mt-2.5 space-y-1.5">
                      <div className="flex justify-between">
                        <dt className="text-slate-500">Buyer</dt>
                        <dd className="font-medium text-slate-900">
                          {completedOrder.buyerName} ({completedOrder.buyerPhone})
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-slate-500">Delivery Location</dt>
                        <dd className="max-w-[60%] text-right font-medium text-slate-900">
                          {completedOrder.district}, {completedOrder.townArea} —{' '}
                          {completedOrder.deliveryAddress || completedOrder.deliveryLandmark}
                        </dd>
                      </div>
                      <div className="flex justify-between border-t border-slate-100 pt-2">
                        <dt className="text-slate-600">Total Cash Due on Delivery</dt>
                        <dd className="font-mono text-sm font-bold text-emerald-800 tabular-nums">
                          {formatUgx(completedOrder.totalUgx)}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <button
                      type="button"
                      onClick={() => {
                        setIsCheckoutOpen(false);
                        onOpenOrders(completedOrder.id);
                      }}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900"
                    >
                      <Bike className="h-4 w-4" />
                      <span>Open Order &amp; Private Chat</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCompletedOrder(null);
                        setIsCheckoutOpen(false);
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Continue Shopping
                    </button>
                  </div>
                </div>
              ) : cart.length === 0 ? (
                <div className="py-10 text-center">
                  <ShoppingCart className="mx-auto h-10 w-10 text-slate-300" />
                  <h3 className="mt-3 text-base font-semibold text-slate-900">Your cart is empty</h3>
                  <p className="mt-1 text-sm text-slate-500">
                    Add products from {merchant.shopName} to place a Cash on Delivery order.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    {pinnedTikTokProduct &&
                      pinnedTikTokProduct.inStock &&
                      pinnedTikTokProduct.stockQuantity > 0 && (
                        <button
                          type="button"
                          onClick={() => handleBuySpotlightNow(pinnedTikTokProduct)}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-900"
                        >
                          <Plus className="h-4 w-4" />
                          <span>
                            Add Pinned Item (
                            {formatUgx(
                              pinnedTikTokProduct.discountPriceUgx ||
                                pinnedTikTokProduct.priceUgx
                            )}
                            )
                          </span>
                        </button>
                      )}
                  </div>
                </div>
              ) : (
                <form id="ug-checkout-form" onSubmit={handleConfirmCodOrder} className="space-y-5">
                  {/* 1. Cart Items */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        1. Cart Items from {cartSeller.shopName} ({cartCount})
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          onClearCart();
                          setCheckoutError(null);
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Clear Cart</span>
                      </button>
                    </div>
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                      {cart.map((item) => {
                        const catalogProd = productLookupMap[item.productId];
                        return (
                          <div key={`${item.productId}-${item.variant}`} className="p-3">
                            <div className="flex items-center gap-3">
                              <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                                <ProductImage
                                  src={item.imageUrl}
                                  alt={item.title}
                                  className="h-full w-full object-cover"
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-slate-900">
                                  {item.title}
                                </p>
                                <p className="truncate text-xs font-medium text-emerald-800">
                                  Option: {item.variant}
                                </p>
                                <p className="mt-0.5 font-mono text-xs font-semibold text-slate-800 tabular-nums">
                                  {formatUgx(item.priceUgx * item.quantity)}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-1.5">
                                <div className="flex items-center gap-0.5 rounded-lg border border-slate-200 p-0.5">
                                  <button
                                    type="button"
                                    onClick={() => onUpdateQty(item.productId, item.variant, -1)}
                                    className="flex h-8 w-7 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100"
                                    aria-label="Decrease quantity"
                                  >
                                    <Minus className="h-3.5 w-3.5" />
                                  </button>
                                  <span className="w-5 text-center font-mono text-xs font-semibold tabular-nums">
                                    {item.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onUpdateQty(item.productId, item.variant, 1)}
                                    className="flex h-8 w-7 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100"
                                    aria-label="Increase quantity"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onRemoveFromCart(item.productId, item.variant)}
                                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                                  aria-label={`Remove ${item.title} from cart`}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>

                            {catalogProd && catalogProd.variants.length > 1 && (
                              <div className="mt-2 flex flex-wrap gap-1.5 pl-[68px]">
                                {catalogProd.variants.map((variant) => {
                                  const outOfStock = isVariantOutOfStock(catalogProd, variant);
                                  const active = variant === item.variant;
                                  return (
                                    <button
                                      key={variant}
                                      type="button"
                                      disabled={outOfStock}
                                      onClick={() =>
                                        onSwapCartVariant(item.productId, item.variant, variant)
                                      }
                                      className={`min-h-[30px] rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                                        outOfStock
                                          ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400 line-through'
                                          : active
                                          ? 'border-emerald-800 bg-emerald-50 text-emerald-900'
                                          : 'border-slate-200 bg-white text-slate-600'
                                      }`}
                                    >
                                      {variant}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Customer & Ugandan Delivery Details */}
                  <div className="space-y-3.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      2. Customer &amp; Delivery Location
                    </h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Full Name</label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. Nakato Diana"
                          value={buyerName}
                          onChange={(e) => setBuyerName(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Phone / WhatsApp (+256)
                        </label>
                        <input
                          type="tel"
                          required
                          placeholder="+256 772 123 456"
                          value={buyerPhone}
                          onChange={(e) => setBuyerPhone(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-emerald-700 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">District</label>
                        <input
                          type="text"
                          required
                          value={district}
                          onChange={(e) => setDistrict(e.target.value)}
                          placeholder="Kampala / Wakiso / Mukono"
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Town / Area</label>
                        <input
                          type="text"
                          required
                          value={townArea}
                          onChange={(e) => setTownArea(e.target.value)}
                          placeholder="Ntinda, Kololo, Kira..."
                          className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Delivery Zone
                      </label>
                      <div className="mt-1.5 grid grid-cols-1 gap-2">
                        {DELIVERY_ZONES.map((zone) => {
                          const selected = zone.id === deliveryZoneId;
                          const displayFee =
                            zone.id === 'kampala_central' && cartSeller.deliveryFeeUgx !== undefined
                              ? cartSeller.deliveryFeeUgx
                              : zone.feeUgx;
                          return (
                            <button
                              key={zone.id}
                              type="button"
                              onClick={() => handleZoneSelect(zone.id)}
                              className={`flex min-h-[46px] items-center justify-between rounded-xl border p-3 text-left transition-colors ${
                                selected
                                  ? 'border-emerald-800 bg-emerald-50/70'
                                  : 'border-slate-200 bg-white hover:border-slate-300'
                              }`}
                            >
                              <div className="min-w-0 pr-3">
                                <p className="text-xs font-semibold text-slate-900">{zone.label}</p>
                                <p className="truncate text-[11px] text-slate-500">
                                  {zone.areas} · {zone.eta}
                                </p>
                              </div>
                              <span className="font-mono text-xs font-bold text-slate-900 tabular-nums shrink-0">
                                {formatUgx(displayFee)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <DeliveryPinMap
                      coords={deliveryCoords}
                      zoneId={deliveryZoneId}
                      onChange={handleMapPinChange}
                    />

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Delivery Address / Street / Landmark
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Plot 14 Acacia Ave, black gate opposite Total"
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Delivery Instructions (Optional)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Call me at the stage 5 minutes before arriving"
                        value={deliveryInstructions}
                        onChange={(e) => setDeliveryInstructions(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* 3. Payment Method: Cash on Delivery */}
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-emerald-950">
                        <Banknote className="h-4 w-4 text-emerald-800" />
                        <span>Payment Method: Cash on Delivery (COD)</span>
                      </span>
                      <span className="rounded-md bg-emerald-800 px-2 py-0.5 text-[10px] font-bold text-white">
                        Primary
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-emerald-900">
                      Pay cash directly to the boda rider or seller ONLY after your product arrives
                      and you verify the item. Mobile Money online payments will be added in a
                      future update.
                    </p>
                  </div>

                  {/* 4. Order Breakdown */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>Items Subtotal</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatUgx(subtotalUgx)}
                      </span>
                    </div>
                    <div className="mt-2 flex justify-between text-slate-600">
                      <span>
                        Delivery ({selectedZone.label})
                        {pricingSummary.freeReason ? ` · ${pricingSummary.freeReason}` : ''}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {pricingSummary.buyerDeliveryFee === 0
                          ? 'UGX 0'
                          : formatUgx(pricingSummary.buyerDeliveryFee)}
                      </span>
                    </div>
                    <div className="mt-3 flex justify-between border-t border-slate-200 pt-2.5 text-sm font-bold text-slate-900">
                      <span>Total Due on Delivery (Cash)</span>
                      <span className="font-mono text-emerald-800 tabular-nums">
                        {formatUgx(pricingSummary.totalCodUgx)}
                      </span>
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      required
                      checked={acceptedBuyerTerms}
                      onChange={(e) => setAcceptedBuyerTerms(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-800"
                    />
                    <span>
                      I agree to the{' '}
                      <button
                        type="button"
                        onClick={() => setInfoModalTab('buyer_terms')}
                        className="font-semibold text-emerald-800 hover:underline"
                      >
                        DukaLink UG Buyer Terms
                      </button>{' '}
                      and will pay cash upon receiving my order.
                    </span>
                  </label>

                  {checkoutError && (
                    <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                      <span>{checkoutError}</span>
                    </div>
                  )}
                </form>
              )}
            </div>

            {!completedOrder && cart.length > 0 && (
              <div className="border-t border-slate-200 bg-white px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsCheckoutOpen(false)}
                    className="flex min-h-[48px] items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    form="ug-checkout-form"
                    disabled={isSubmittingOrder || !acceptedBuyerTerms}
                    className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-800 px-5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
                  >
                    <span>
                      {isSubmittingOrder
                        ? 'Confirming Order...'
                        : `Confirm COD Order (${formatUgx(pricingSummary.totalCodUgx)})`}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <DukaInfoModal
        isOpen={infoModalTab !== null}
        initialTab={infoModalTab ?? 'about'}
        merchant={merchant}
        scope="buyer"
        onClose={() => setInfoModalTab(null)}
        onSelectTab={(tab) => setInfoModalTab(tab)}
      />
    </div>
  );
}
