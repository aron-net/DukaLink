import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { Bell, Bike, Check, ShieldCheck, ShoppingCart, Store, X } from 'lucide-react';
import {
  AuthSessionUser,
  BuyerTrustTier,
  DeliveryCoords,
  DeliveryRule,
  DeliveryZoneId,
  KycStatus,
  NotificationItem,
  Order,
  OrderItem,
  OrderMessage,
  PlatformState,
  Product,
  RoleView,
} from './types';
import { createInitialSeedState } from './data/seedData';
import {
  auth,
  signInWithGooglePopup,
  signOutStaffUser,
  syncAuthenticatedUserToFirestore,
  syncShopRegistrationToFirestore,
} from './firebase';
import { BuyerStorefront } from './components/BuyerStorefront';
import { MerchantDashboard } from './components/MerchantDashboard';
import { AdminTrustCenter } from './components/AdminTrustCenter';
import { ProductPage } from './components/ProductPage';
import { CustomerOrdersView, loadGuestOrderTokens } from './components/CustomerOrdersView';
import { RiderDashboard } from './components/RiderDashboard';
import {
  MarketingCopyApiResponse,
  VoiceoverApiResponse,
} from './components/ProductClipDownloader';
import { VoiceToneId } from './utils/productClipKit';
import {
  RegisterShopPayload,
  StaffAuthGate,
  StaffSessionBar,
} from './components/StaffAuthGate';
import { DukaDocTab, DukaInfoModal } from './components/DukaInfoModal';

const LEGACY_CACHE_KEY = 'dukalink_ug_state_v1';

interface ParsedRoute {
  roleView: RoleView;
  shopHandle: string | null;
  productSlug: string | null;
}

function parseLocationRoute(pathname: string): ParsedRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const lower = clean.toLowerCase();

  if (lower === '/owner' || lower === '/merchant') {
    return { roleView: 'merchant', shopHandle: null, productSlug: null };
  }
  if (lower === '/rider') {
    return { roleView: 'rider', shopHandle: null, productSlug: null };
  }
  if (lower === '/admin') {
    return { roleView: 'admin', shopHandle: null, productSlug: null };
  }
  if (lower === '/orders') {
    return { roleView: 'orders', shopHandle: null, productSlug: null };
  }
  const prodMatch = clean.match(/^\/product\/([a-zA-Z0-9_-]+)$/i);
  if (prodMatch) {
    return { roleView: 'product', shopHandle: null, productSlug: prodMatch[1] };
  }
  const shopMatch = lower.match(/^\/(?:shop|s)\/([a-z0-9_-]+)$/);
  if (shopMatch) {
    return { roleView: 'buyer', shopHandle: shopMatch[1], productSlug: null };
  }
  return { roleView: 'buyer', shopHandle: null, productSlug: null };
}

export default function App() {
  const initialRoute = useMemo(
    () =>
      typeof window !== 'undefined'
        ? parseLocationRoute(window.location.pathname)
        : { roleView: 'buyer' as RoleView, shopHandle: null, productSlug: null },
    []
  );

  const [roleView, setRoleView] = useState<RoleView>(initialRoute.roleView);
  const [routeShopHandle, setRouteShopHandle] = useState<string | null>(initialRoute.shopHandle);
  const [routeProductSlug, setRouteProductSlug] = useState<string | null>(
    initialRoute.productSlug
  );
  const [platformState, setPlatformState] = useState<PlatformState>(() =>
    createInitialSeedState()
  );
  const [isLoading, setIsLoading] = useState(true);
  const [cart, setCart] = useState<OrderItem[]>([]);
  const [pendingCartSwitch, setPendingCartSwitch] = useState<{
    product: Product;
    variant: string;
    openCheckout: boolean;
  } | null>(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [navbarInfoTab, setNavbarInfoTab] = useState<DukaDocTab | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  // Auth & Real-time WebSocket state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authUser, setAuthUser] = useState<AuthSessionUser | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [incomingChatMessages, setIncomingChatMessages] = useState<OrderMessage[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const navigateTo = useCallback(
    (
      nextRole: RoleView,
      opts?: { shopHandle?: string | null; productSlug?: string | null }
    ) => {
      setRoleView(nextRole);
      let nextPath = '/';
      if (nextRole === 'merchant') {
        nextPath = '/owner';
        setRouteProductSlug(null);
      } else if (nextRole === 'rider') {
        nextPath = '/rider';
        setRouteProductSlug(null);
      } else if (nextRole === 'admin') {
        nextPath = '/admin';
        setRouteProductSlug(null);
      } else if (nextRole === 'orders') {
        nextPath = '/orders';
        setRouteProductSlug(null);
      } else if (nextRole === 'product' && opts?.productSlug) {
        nextPath = `/product/${opts.productSlug}`;
        setRouteProductSlug(opts.productSlug);
      } else if (opts?.shopHandle) {
        nextPath = `/shop/${opts.shopHandle}`;
        setRouteShopHandle(opts.shopHandle);
        setRouteProductSlug(null);
      } else {
        setRouteShopHandle(null);
        setRouteProductSlug(null);
      }

      if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
        window.history.pushState({}, '', nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_CACHE_KEY);
    } catch {
      // ignore
    }
    const handleQuota = () => setMapsQuotaExceeded(true);
    const handlePopState = () => {
      const parsed = parseLocationRoute(window.location.pathname);
      setRoleView(parsed.roleView);
      setRouteShopHandle(parsed.shopHandle);
      setRouteProductSlug(parsed.productSlug);
    };
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuota);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const syncState = useCallback((next: PlatformState) => {
    setPlatformState(next);
  }, []);

  const getFreshToken = useCallback(async (): Promise<string | null> => {
    const current = auth.currentUser ?? firebaseUser;
    if (!current) return null;
    try {
      const tok = await current.getIdToken();
      setAuthToken(tok);
      return tok;
    } catch {
      return null;
    }
  }, [firebaseUser]);

  const loadNotifications = useCallback(async (token: string | null) => {
    if (!token) {
      setNotifications([]);
      return;
    }
    const res = await fetch('/api/notifications', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const d = await res.json();
      setNotifications(Array.isArray(d.notifications) ? d.notifications : []);
    }
  }, []);

  const loadRoleScopedData = useCallback(
    async (user: User | null) => {
      let token: string | null = null;
      if (user) {
        try {
          token = await user.getIdToken();
        } catch {
          token = null;
        }
      }
      setAuthToken(token);

      const headers: Record<string, string> = token
        ? { Authorization: `Bearer ${token}` }
        : {};

      const [stateRes, meRes] = await Promise.all([
        fetch('/api/state', { headers }),
        token ? fetch('/api/auth/me', { headers }) : Promise.resolve(null),
      ]);

      if (stateRes.ok) {
        const nextState = (await stateRes.json()) as PlatformState;
        syncState(nextState);
      }

      if (meRes && meRes.ok) {
        const sessionUser = (await meRes.json()) as AuthSessionUser;
        setAuthUser(sessionUser);
        void loadNotifications(token);
      } else {
        setAuthUser(null);
        setNotifications([]);
      }
    },
    [syncState, loadNotifications]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      setAuthError(null);
      if (user) {
        void syncAuthenticatedUserToFirestore(user).catch(() => {});
      } else {
        setAuthUser(null);
        setAuthToken(null);
      }
      void loadRoleScopedData(user)
        .catch(() => {})
        .finally(() => setIsLoading(false));
    });
    return () => unsubscribe();
  }, [loadRoleScopedData]);

  // Real-time WebSocket connection for instant order status, chat, and notifications
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const query = authToken ? `?token=${encodeURIComponent(authToken)}` : '';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws${query}`);
    wsRef.current = ws;

    ws.onopen = () => {
      const guestTokens = loadGuestOrderTokens();
      for (const [orderId, guestToken] of Object.entries(guestTokens)) {
        ws.send(JSON.stringify({ type: 'subscribe_order', orderId, guestToken }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as {
          type?: string;
          order?: Order;
          message?: OrderMessage;
        };
        if (payload.type === 'order_created' || payload.type === 'order_updated') {
          if (payload.order) {
            setPlatformState((prev) => {
              const exists = prev.orders.some((o) => o.id === payload.order!.id);
              const nextOrders = exists
                ? prev.orders.map((o) => (o.id === payload.order!.id ? payload.order! : o))
                : [payload.order!, ...prev.orders];
              return { ...prev, orders: nextOrders };
            });
          }
        } else if (payload.type === 'order_message' && payload.message) {
          setIncomingChatMessages((prev) => [...prev.slice(-80), payload.message!]);
        } else if (payload.type === 'notification_update' && authToken) {
          void loadNotifications(authToken);
        }
      } catch {
        // Ignore malformed WS packets
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [authToken, loadNotifications]);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const user = await signInWithGooglePopup();
      if (!user.emailVerified) {
        setAuthError('Your Google account email must be verified before signing in.');
        return;
      }
      await syncAuthenticatedUserToFirestore(user).catch(() => {});
      await loadRoleScopedData(user);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Google sign-in could not be completed.';
      if (!message.includes('auth/popup-closed-by-user')) {
        setAuthError(message);
      }
      throw err;
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    await signOutStaffUser();
    setAuthUser(null);
    setAuthToken(null);
    await loadRoleScopedData(null);
  };

  const refreshAuthSession = useCallback(async () => {
    const token = await getFreshToken();
    if (!token) {
      setAuthUser(null);
      return;
    }
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setAuthUser((await res.json()) as AuthSessionUser);
    }
  }, [getFreshToken]);

  const activeMerchant = useMemo(() => {
    if (routeShopHandle) {
      const handleMatch = platformState.merchants.find(
        (m) => m.handle.toLowerCase() === routeShopHandle.toLowerCase()
      );
      if (handleMatch) return handleMatch;
    }
    return (
      platformState.merchants.find((m) => m.id === platformState.activeMerchantId) ??
      platformState.merchants[0]
    );
  }, [platformState.merchants, platformState.activeMerchantId, routeShopHandle]);

  const manageableMerchants = useMemo(() => {
    if (!authUser) return [];
    if (authUser.role === 'admin') return platformState.merchants;
    return platformState.merchants.filter(
      (m) => m.ownerUid === authUser.uid || authUser.ownedMerchantIds.includes(m.id)
    );
  }, [authUser, platformState.merchants]);

  const merchantForDashboard = useMemo(() => {
    if (manageableMerchants.length === 0) return activeMerchant;
    return (
      manageableMerchants.find((m) => m.id === platformState.activeMerchantId) ??
      manageableMerchants[0]
    );
  }, [manageableMerchants, activeMerchant, platformState.activeMerchantId]);

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const commitAddToCart = (product: Product, variant: string, replaceCart: boolean) => {
    const unitPrice =
      product.discountPriceUgx && product.discountPriceUgx > 0
        ? product.discountPriceUgx
        : product.priceUgx;
    setCart((prev) => {
      const base = replaceCart ? [] : prev;
      const idx = base.findIndex((i) => i.productId === product.id && i.variant === variant);
      if (idx > -1) {
        const next = [...base];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...base,
        {
          productId: product.id,
          merchantId: product.merchantId,
          slug: product.slug,
          title: product.title,
          variant,
          priceUgx: unitPrice,
          quantity: 1,
          imageUrl: product.imageUrl,
        },
      ];
    });
  };

  const handleAddToCart = (product: Product, variant: string, openCheckout = false) => {
    if (cart.length > 0 && cart[0].merchantId && cart[0].merchantId !== product.merchantId) {
      setPendingCartSwitch({ product, variant, openCheckout });
      return;
    }
    commitAddToCart(product, variant, false);
    if (openCheckout) {
      const shop = platformState.merchants.find((m) => m.id === product.merchantId);
      if (shop) setRouteShopHandle(shop.handle);
      setIsCheckoutOpen(true);
      navigateTo('buyer', { shopHandle: shop?.handle });
    }
  };

  const handleUpdateQty = (productId: string, variant: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.productId === productId && item.variant === variant
            ? { ...item, quantity: item.quantity + delta }
            : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleRemoveFromCart = (productId: string, variant: string) => {
    setCart((prev) =>
      prev.filter((item) => !(item.productId === productId && item.variant === variant))
    );
  };

  const handleSwapCartVariant = (productId: string, oldVariant: string, newVariant: string) => {
    if (oldVariant === newVariant) return;
    setCart((prev) => {
      const targetIdx = prev.findIndex(
        (i) => i.productId === productId && i.variant === oldVariant
      );
      if (targetIdx === -1) return prev;
      const duplicateIdx = prev.findIndex(
        (i) => i.productId === productId && i.variant === newVariant
      );
      if (duplicateIdx > -1) {
        return prev
          .map((item, idx) =>
            idx === duplicateIdx
              ? { ...item, quantity: item.quantity + prev[targetIdx].quantity }
              : item
          )
          .filter((_, idx) => idx !== targetIdx);
      }
      return prev.map((item, idx) =>
        idx === targetIdx ? { ...item, variant: newVariant } : item
      );
    });
  };

  const handleTrackAnalytics = (
    productId: string,
    eventType: 'view' | 'link_click' | 'whatsapp_share' | 'social_share' | 'enquiry',
    source?: string
  ) => {
    void fetch('/api/analytics/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, eventType, source }),
    }).catch(() => {});
  };

  const handleSubmitOrder = async (payload: {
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
  }): Promise<{ order: Order; guestAccessToken?: string }> => {
    const token = await getFreshToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch('/api/orders', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...payload,
        items: cart,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Checkout failed.');
    }
    if (data.state) syncState(data.state);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && data.guestAccessToken) {
      wsRef.current.send(
        JSON.stringify({
          type: 'subscribe_order',
          orderId: data.order.id,
          guestToken: data.guestAccessToken,
        })
      );
    }
    return { order: data.order as Order, guestAccessToken: data.guestAccessToken };
  };

  const requireStaffHeaders = async (): Promise<Record<string, string>> => {
    const token = await getFreshToken();
    if (!token) {
      throw new Error('Please sign in with your verified Google account first.');
    }
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
  };

  const handleActivateRiderRole = async (phone: string) => {
    const headers = await requireStaffHeaders();
    const res = await fetch('/api/auth/role', {
      method: 'POST',
      headers,
      body: JSON.stringify({ role: 'rider', phone }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not activate Rider role.');
    await loadRoleScopedData(auth.currentUser);
  };

  const handleClaimShop = async (merchantId: string) => {
    const headers = await requireStaffHeaders();
    const res = await fetch('/api/merchants/claim', {
      method: 'POST',
      headers,
      body: JSON.stringify({ merchantId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not claim this shop.');
    if (data.state) syncState(data.state);
    if (firebaseUser) {
      await syncAuthenticatedUserToFirestore(firebaseUser, merchantId).catch(() => {});
    }
    await refreshAuthSession();
  };

  const handleRegisterShop = async (payload: RegisterShopPayload) => {
    const headers = await requireStaffHeaders();
    const res = await fetch('/api/merchants/register', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not register shop.');
    if (data.state) syncState(data.state);
    const createdMerchant = data.merchant;
    if (firebaseUser && createdMerchant?.id) {
      await syncAuthenticatedUserToFirestore(firebaseUser, createdMerchant.id).catch(() => {});
      await syncShopRegistrationToFirestore({
        user: firebaseUser,
        shopId: createdMerchant.id,
        shopName: createdMerchant.shopName,
        handle: createdMerchant.handle,
        location: createdMerchant.location,
        category: createdMerchant.category,
        tiktokHandle: createdMerchant.tiktokHandle,
        ownerFullName: createdMerchant.ownerFullName,
        nin: createdMerchant.nin,
        momoRegisteredName: createdMerchant.momoRegisteredName,
        momoNumber: createdMerchant.momoNumber,
        whatsappNumber: createdMerchant.whatsappNumber,
      }).catch(() => {});
    }
    await refreshAuthSession();
  };

  const handleSwitchActiveShop = async (merchantId: string) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/merchants/${encodeURIComponent(merchantId)}/activate`, {
      method: 'POST',
      headers,
    });
    const data = await res.json();
    if (res.ok && data.state) {
      setPlatformState((prev) => ({ ...data.state, activeMerchantId: merchantId }));
    }
  };

  const handleAddProduct = async (payload: {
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
  }) => {
    const headers = await requireStaffHeaders();
    const res = await fetch('/api/products', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        merchantId: merchantForDashboard.id,
        ...payload,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not add product.');
    syncState(data.state);
    return { fraudSignals: data.fraudSignals || [] };
  };

  const handleUpdateProduct = async (productId: string, patch: Record<string, unknown>) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/products/${encodeURIComponent(productId)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not update product.');
    if (data.state) syncState(data.state);
  };

  const handleDeleteProduct = async (productId: string) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/products/${encodeURIComponent(productId)}`, {
      method: 'DELETE',
      headers,
    });
    const data = await res.json();
    if (res.ok && data.state) syncState(data.state);
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    payload: {
      action: string;
      reason?: string;
      deliveryMode?: 'self' | 'rider';
      riderName?: string;
      riderPhone?: string;
      assignedRiderUid?: string;
    }
  ) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not update order status.');
    if (data.state) syncState(data.state);
  };

  const handleVerifyDeliveryOtp = async (orderId: string, otp: string) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/verify-delivery-otp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ otp }),
    });
    const data = await res.json();
    if (data.state) syncState(data.state);
    if (!res.ok) throw new Error(data.error || 'Delivery verification failed.');
  };

  const handleRecoverOrderOtp = async (
    orderId: string,
    action: 'reset_unlock' | 'audited_confirm_delivery',
    identityNote: string
  ) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/recover-otp`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action, identityNote }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'OTP recovery failed.');
    if (data.state) syncState(data.state);
  };

  const handleRecordCashPayment = async (orderId: string, amountCollectedUgx?: number) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/record-payment`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ amountCollectedUgx }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not record Cash payment.');
    if (data.state) syncState(data.state);
  };

  const handleUpdateMerchantProfile = async (payload: Record<string, unknown>) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(
      `/api/merchants/${encodeURIComponent(merchantForDashboard.id)}/profile`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json();
    if (res.ok && data.state) syncState(data.state);
  };

  const handleKycDecision = async (merchantId: string, decision: KycStatus) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/merchants/${encodeURIComponent(merchantId)}/kyc`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ decision }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'KYC decision failed.');
    if (data.state) syncState(data.state);
  };

  const handleResolveDispute = async (orderId: string, resolution: 'unlock' | 'refund') => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/resolve-dispute`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ resolution }),
    });
    const data = await res.json();
    if (res.ok && data.state) syncState(data.state);
  };

  const handleResolveFraudSignal = async (signalId: string) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/fraud-signals/${encodeURIComponent(signalId)}/resolve`, {
      method: 'PATCH',
      headers,
    });
    const data = await res.json();
    if (res.ok && data.state) syncState(data.state);
  };

  const handleBuyerTrustChange = async (phone: string, trustTier: BuyerTrustTier) => {
    const headers = await requireStaffHeaders();
    const res = await fetch(`/api/buyers/${encodeURIComponent(phone)}/flag`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ trustTier }),
    });
    const data = await res.json();
    if (res.ok && data.state) syncState(data.state);
  };

  const handleResetDemo = async () => {
    const headers = await requireStaffHeaders();
    const res = await fetch('/api/reset-demo', { method: 'POST', headers });
    const data = await res.json();
    if (res.ok && data.state) {
      syncState(data.state);
      await refreshAuthSession();
    }
  };

  const handleGenerateVoiceover = async (payload: {
    script: string;
    toneId: VoiceToneId;
    voice: string;
  }): Promise<VoiceoverApiResponse> => {
    const headers = await requireStaffHeaders();
    const res = await fetch('/api/ai/voiceover', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not generate AI voiceover.');
    return data as VoiceoverApiResponse;
  };

  const handleGenerateMarketingCopy = async (payload: {
    productId: string;
    tone?: string;
  }): Promise<MarketingCopyApiResponse> => {
    const headers = await requireStaffHeaders();
    const res = await fetch('/api/ai/marketing-copy', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...payload,
        origin: typeof window !== 'undefined' ? window.location.origin : undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not generate AI marketing copy.');
    return data as MarketingCopyApiResponse;
  };

  const handleMarkNotifsRead = async (id?: string) => {
    if (!authToken) return;
    const res = await fetch('/api/notifications/read', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      const d = await res.json();
      setNotifications(Array.isArray(d.notifications) ? d.notifications : []);
    }
  };

  const unreadNotifCount = notifications.filter((n) => !n.isRead).length;
  const canAccessMerchantHub =
    Boolean(authUser) && (authUser!.role === 'admin' || manageableMerchants.length > 0);
  const canAccessAdminCenter = Boolean(authUser) && authUser!.role === 'admin';
  const isBuyerSurface =
    roleView === 'buyer' || roleView === 'product' || roleView === 'orders';

  return (
    <div className="min-h-screen bg-slate-50/70 text-slate-900">
      {mapsQuotaExceeded && (
        <div className="sticky top-0 z-50 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-center text-xs text-amber-900 shadow-sm md:text-sm">
          Google Maps Platform quota reached.
        </div>
      )}

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:h-16 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() =>
              navigateTo(isBuyerSurface ? 'buyer' : roleView, {
                shopHandle: isBuyerSurface ? routeShopHandle ?? activeMerchant.handle : undefined,
              })
            }
            className="shrink-0 text-left text-lg font-bold tracking-tight text-emerald-900 whitespace-nowrap"
          >
            DukaLink UG
          </button>

          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-4 text-xs font-medium text-slate-600 sm:gap-6 sm:text-sm"
          >
            {isBuyerSurface ? (
              <>
                <button
                  type="button"
                  onClick={() =>
                    navigateTo('buyer', { shopHandle: routeShopHandle ?? activeMerchant.handle })
                  }
                  className={`transition-colors whitespace-nowrap hover:text-emerald-900 ${
                    roleView === 'buyer' ? 'font-bold text-emerald-900' : ''
                  }`}
                >
                  Shop
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('orders')}
                  className={`transition-colors whitespace-nowrap hover:text-emerald-900 ${
                    roleView === 'orders' ? 'font-bold text-emerald-900' : ''
                  }`}
                >
                  My Orders
                </button>
                <button
                  type="button"
                  onClick={() => setNavbarInfoTab('about')}
                  className="hidden transition-colors whitespace-nowrap hover:text-emerald-900 sm:inline-flex"
                >
                  About
                </button>
                <button
                  type="button"
                  onClick={() => setNavbarInfoTab('buyer_terms')}
                  className="hidden transition-colors whitespace-nowrap hover:text-emerald-900 sm:inline-flex"
                >
                  Terms
                </button>
              </>
            ) : roleView === 'merchant' ? (
              <>
                <span className="hidden items-center gap-1.5 font-semibold text-slate-900 whitespace-nowrap md:inline-flex">
                  <Store className="h-4 w-4 text-emerald-700" />
                  <span>Shop Owner Portal</span>
                </span>
                <button
                  type="button"
                  onClick={() => setNavbarInfoTab('about')}
                  className="whitespace-nowrap hover:text-emerald-900"
                >
                  About
                </button>
                <button
                  type="button"
                  onClick={() => setNavbarInfoTab('owner_terms')}
                  className="whitespace-nowrap hover:text-emerald-900"
                >
                  Owner Terms
                </button>
              </>
            ) : roleView === 'rider' ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 whitespace-nowrap">
                  <Bike className="h-4 w-4 text-emerald-700" />
                  <span>Boda Rider Portal</span>
                </span>
                <button
                  type="button"
                  onClick={() => setNavbarInfoTab('about')}
                  className="whitespace-nowrap hover:text-emerald-900"
                >
                  About
                </button>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 whitespace-nowrap">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  <span>Admin Trust Center</span>
                </span>
                <button
                  type="button"
                  onClick={() => setNavbarInfoTab('about')}
                  className="whitespace-nowrap hover:text-emerald-900"
                >
                  About
                </button>
              </>
            )}
          </nav>

          {/* Zone 3: Notifications (authenticated) + Primary CTA */}
          <div className="relative flex shrink-0 items-center gap-2">
            {authUser && (
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notifications"
                className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                <Bell className="h-4 w-4" />
                {unreadNotifCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-600 px-1 text-[10px] font-bold text-white">
                    {unreadNotifCount}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (roleView === 'buyer') {
                  setIsCheckoutOpen(true);
                } else if (roleView === 'product' || roleView === 'orders') {
                  navigateTo('buyer', { shopHandle: activeMerchant.handle });
                  setIsCheckoutOpen(true);
                } else if (roleView === 'merchant') {
                  navigateTo('buyer', { shopHandle: merchantForDashboard.handle });
                } else {
                  navigateTo('buyer');
                }
              }}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 whitespace-nowrap sm:px-4"
            >
              <ShoppingCart className="h-4 w-4" />
              <span>
                {isBuyerSurface
                  ? `Cart (${cartCount})`
                  : roleView === 'merchant'
                  ? 'View Live Shop'
                  : 'Open Storefront'}
              </span>
            </button>

            {notifOpen && authUser && (
              <div className="absolute right-0 top-12 z-50 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-xs">
                  <span className="font-bold text-slate-900">Notifications</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleMarkNotifsRead()}
                      className="font-semibold text-emerald-800 hover:underline"
                    >
                      Mark all read
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <p className="p-4 text-center text-xs text-slate-500">
                      No notifications yet.
                    </p>
                  ) : (
                    notifications.slice(0, 12).map((n) => (
                      <div
                        key={n.id}
                        className={`p-3 text-xs ${n.isRead ? 'bg-white' : 'bg-emerald-50/50'}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-semibold text-slate-900">{n.title}</p>
                          {!n.isRead && (
                            <button
                              type="button"
                              onClick={() => void handleMarkNotifsRead(n.id)}
                              className="text-emerald-800"
                              title="Mark read"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <p className="mt-0.5 text-slate-600">{n.body}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main>
        {isLoading || (!isBuyerSurface && !authReady) ? (
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
            <div className="h-36 animate-pulse rounded-2xl bg-slate-200/70" />
            <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-3">
              <div className="h-72 animate-pulse rounded-2xl bg-slate-200/70" />
              <div className="h-72 animate-pulse rounded-2xl bg-slate-200/70" />
              <div className="h-72 animate-pulse rounded-2xl bg-slate-200/70" />
            </div>
          </div>
        ) : roleView === 'product' && routeProductSlug ? (
          <ProductPage
            slugOrId={routeProductSlug}
            merchants={platformState.merchants}
            products={platformState.products}
            reviews={platformState.reviews || []}
            onAddToCart={(product, variant) => handleAddToCart(product, variant, false)}
            onBuyNow={(product, variant) => handleAddToCart(product, variant, true)}
            onVisitShop={(handle) => navigateTo('buyer', { shopHandle: handle })}
            onBackHome={() => navigateTo('buyer', { shopHandle: activeMerchant.handle })}
            onTrackAnalytics={handleTrackAnalytics}
          />
        ) : roleView === 'orders' ? (
          <CustomerOrdersView
            authUser={authUser}
            authToken={authToken}
            merchants={platformState.merchants}
            orders={platformState.orders}
            incomingChatMessages={incomingChatMessages}
            onSignInGoogle={handleGoogleSignIn}
            onRefreshOrders={() => loadRoleScopedData(auth.currentUser)}
          />
        ) : roleView === 'buyer' ? (
          <BuyerStorefront
            merchant={activeMerchant}
            merchants={platformState.merchants}
            products={platformState.products}
            orders={platformState.orders}
            cart={cart}
            onAddToCart={(product, variant) => handleAddToCart(product, variant, false)}
            onUpdateQty={handleUpdateQty}
            onRemoveFromCart={handleRemoveFromCart}
            onSwapCartVariant={handleSwapCartVariant}
            onClearCart={() => setCart([])}
            onSelectShop={(handle) => navigateTo('buyer', { shopHandle: handle })}
            onOpenProduct={(slug) => navigateTo('product', { productSlug: slug })}
            onOpenOrders={() => navigateTo('orders')}
            isCheckoutOpen={isCheckoutOpen}
            setIsCheckoutOpen={setIsCheckoutOpen}
            onSubmitOrder={handleSubmitOrder}
          />
        ) : roleView === 'rider' ? (
          <>
            {authUser && (
              <StaffSessionBar
                portalScope="rider"
                authUser={authUser}
                onSignOut={handleSignOut}
              />
            )}
            <RiderDashboard
              authUser={authUser}
              authToken={authToken}
              orders={platformState.orders}
              incomingChatMessages={incomingChatMessages}
              onSignInGoogle={handleGoogleSignIn}
              onActivateRiderRole={handleActivateRiderRole}
              onOrderUpdated={(updated) => {
                setPlatformState((prev) => ({
                  ...prev,
                  orders: prev.orders.map((o) => (o.id === updated.id ? updated : o)),
                }));
              }}
            />
          </>
        ) : roleView === 'merchant' ? (
          canAccessMerchantHub && authUser ? (
            <>
              <StaffSessionBar
                portalScope="merchant"
                authUser={authUser}
                manageableMerchants={manageableMerchants}
                activeMerchantId={merchantForDashboard.id}
                activeShopHandle={merchantForDashboard.handle}
                onSelectMerchant={handleSwitchActiveShop}
                onSignOut={handleSignOut}
              />
              <MerchantDashboard
                merchant={merchantForDashboard}
                products={platformState.products}
                orders={platformState.orders}
                authToken={authToken}
                incomingChatMessages={incomingChatMessages}
                onAddProduct={handleAddProduct}
                onUpdateProduct={handleUpdateProduct}
                onDeleteProduct={handleDeleteProduct}
                onUpdateOrderStatus={handleUpdateOrderStatus}
                onVerifyDeliveryOtp={handleVerifyDeliveryOtp}
                onRecoverOrderOtp={handleRecoverOrderOtp}
                onRecordCashPayment={handleRecordCashPayment}
                onUpdateMerchantProfile={handleUpdateMerchantProfile}
                onOpenStorefront={() =>
                  navigateTo('buyer', { shopHandle: merchantForDashboard.handle })
                }
                onGenerateVoiceover={handleGenerateVoiceover}
                onGenerateMarketingCopy={handleGenerateMarketingCopy}
              />
            </>
          ) : (
            <StaffAuthGate
              targetRole="merchant"
              authUser={authUser}
              authLoading={authLoading}
              authError={authError}
              merchants={platformState.merchants}
              onSignIn={handleGoogleSignIn}
              onSignOut={handleSignOut}
              onClaimShop={handleClaimShop}
              onRegisterShop={handleRegisterShop}
              onBackToBuyer={() => navigateTo('buyer')}
            />
          )
        ) : canAccessAdminCenter && authUser ? (
          <>
            <StaffSessionBar
              portalScope="admin"
              authUser={authUser}
              activeShopHandle={activeMerchant.handle}
              onSignOut={handleSignOut}
            />
            <AdminTrustCenter
              authToken={authToken}
              merchants={platformState.merchants}
              orders={platformState.orders}
              buyerProfiles={platformState.buyerProfiles}
              fraudSignals={platformState.fraudSignals || []}
              auditLog={platformState.auditLog || []}
              onKycDecision={handleKycDecision}
              onBuyerTrustChange={handleBuyerTrustChange}
              onResolveDispute={handleResolveDispute}
              onResolveFraudSignal={handleResolveFraudSignal}
              onRefreshState={() => loadRoleScopedData(auth.currentUser)}
              onResetDemo={handleResetDemo}
            />
          </>
        ) : (
          <StaffAuthGate
            targetRole="admin"
            authUser={authUser}
            authLoading={authLoading}
            authError={authError}
            merchants={platformState.merchants}
            onSignIn={handleGoogleSignIn}
            onSignOut={handleSignOut}
            onClaimShop={handleClaimShop}
            onRegisterShop={handleRegisterShop}
            onBackToBuyer={() => navigateTo('buyer')}
            onSwitchToMerchant={() => navigateTo('merchant')}
          />
        )}
      </main>

      {/* Single-Seller Cart Switch Confirmation Modal */}
      {pendingCartSwitch && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">Start Cart with Another Shop?</h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Each DukaLink Cash on Delivery order goes directly to one shop for faster boda
              dispatch. Replace your current cart with{' '}
              <strong>{pendingCartSwitch.product.title}</strong>?
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setPendingCartSwitch(null)}
                className="min-h-[42px] flex-1 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Keep Current Cart
              </button>
              <button
                type="button"
                onClick={() => {
                  const { product, variant, openCheckout } = pendingCartSwitch;
                  commitAddToCart(product, variant, true);
                  setPendingCartSwitch(null);
                  if (openCheckout) {
                    const shop = platformState.merchants.find((m) => m.id === product.merchantId);
                    setIsCheckoutOpen(true);
                    navigateTo('buyer', { shopHandle: shop?.handle });
                  }
                }}
                className="min-h-[42px] flex-1 rounded-xl bg-emerald-800 text-xs font-semibold text-white hover:bg-emerald-900"
              >
                Switch Shop Cart
              </button>
            </div>
          </div>
        </div>
      )}

      <DukaInfoModal
        isOpen={navbarInfoTab !== null}
        initialTab={navbarInfoTab ?? 'about'}
        merchant={activeMerchant}
        scope={isBuyerSurface ? 'buyer' : 'owner'}
        onClose={() => setNavbarInfoTab(null)}
        onSelectTab={(tab) => setNavbarInfoTab(tab)}
      />
    </div>
  );
}
