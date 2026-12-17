import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import {
  createInitialSeedState,
  DELIVERY_ZONES,
} from './src/data/seedData';
import type {
  DeliveryCoords,
  DeliveryZoneId,
  MerchantProfile,
  Order,
  OrderMessage,
  PlatformState,
  Product,
  UserRole,
} from './src/types';
import {
  assertValidUgxAmount,
  formatMsisdnForDisplay,
  getMobileMoneyConfig,
  normalizeUgandanMsisdn,
} from './services/mobileMoneyService';
import {
  detectProductFraudSignals,
  doesMerchantNinMatchMomo,
  sanitizeMediaUrl,
  verifyGuestOrderToken,
} from './services/securityService';
import { synthesizeProductVoiceover } from './services/aiVoiceService';
import { generateProductMarketingCopy } from './services/aiMarketingService';
import { DukaDatabase } from './services/database';
import { MongoPersistenceStore } from './services/mongoStore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const LEGACY_JSON_PATH = path.resolve(DATA_DIR, 'dukalink-db.json');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const BOOTSTRAPPED_ADMIN_EMAILS = [
  'aronmilahela@gmail.com',
  ...(process.env.ADMIN_EMAILS ? process.env.ADMIN_EMAILS.split(',') : []),
]
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

const db = new DukaDatabase({
  dataDir: DATA_DIR,
  legacyJsonPath: LEGACY_JSON_PATH,
  bootstrappedAdminEmails: BOOTSTRAPPED_ADMIN_EMAILS,
});

const mongoStore = new MongoPersistenceStore();

// Initialize Firebase Admin Auth strictly for verifyIdToken() (requires no IAM role)
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = fs.existsSync(firebaseConfigPath)
  ? (JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as { projectId?: string })
  : {};
const adminApp =
  firebaseConfig.projectId && firebaseConfig.projectId !== 'remixed-project-id'
    ? getApps().length
      ? getApp()
      : initializeApp({ projectId: firebaseConfig.projectId })
    : null;
const adminAuth = adminApp ? getAdminAuth(adminApp) : null;

interface AuthenticatedCaller {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  role: UserRole;
  isAdmin: boolean;
  suspended: boolean;
}

function redactMerchantForPublic(m: MerchantProfile): MerchantProfile {
  return {
    ...m,
    ownerFullName: '',
    nin: m.verifiedBadge ? 'VERIFIED' : 'PENDING',
    momoRegisteredName: m.verifiedBadge ? m.shopName : '',
    momoNumber: '',
  };
}

function buildScopedState(caller: AuthenticatedCaller | null): PlatformState {
  const gatewayMode = getMobileMoneyConfig().isLiveConfigured ? 'live' : 'sandbox';
  const allMerchants = db.listMerchants();
  const allProducts = db.listProducts();
  const activeMerchantId =
    allMerchants.find((m) => !m.suspended)?.id || allMerchants[0]?.id || 'merch-kampala-kicks';

  if (caller?.isAdmin) {
    return {
      merchants: allMerchants,
      activeMerchantId,
      products: allProducts,
      orders: db.listOrders(),
      buyerProfiles: db.listBuyerProfiles(),
      fraudSignals: db.listFraudSignals(),
      auditLog: db.listGlobalAudit(),
      reviews: db.listReviews(),
      productReports: db.listProductReports(),
      disputes: db.listDisputes(),
      adminUids: db.listAdmins().map((a) => a.uid),
      gatewayMode,
    };
  }

  if (caller) {
    const ownedIds = allMerchants
      .filter((m) => m.ownerUid === caller.uid)
      .map((m) => m.id);
    const ownedSet = new Set(ownedIds);

    const visibleOrders = db.listOrders({
      merchantIds: ownedIds.length > 0 ? ownedIds : undefined,
      buyerUid: caller.uid,
      riderUid: caller.uid,
    });

    const buyerOwnedIds = new Set(
      visibleOrders.filter((o) => o.buyerUid === caller.uid).map((o) => o.id)
    );

    const scopedOrders = db.listOrders({
      merchantIds: ownedIds.length > 0 ? ownedIds : undefined,
      buyerUid: caller.uid,
      riderUid: caller.uid,
      includeBuyerOtpForOrderIds: buyerOwnedIds,
    });

    return {
      merchants: allMerchants.map((m) =>
        ownedSet.has(m.id) ? m : redactMerchantForPublic(m)
      ),
      activeMerchantId,
      products: allProducts,
      orders: scopedOrders,
      buyerProfiles: [],
      fraudSignals: ownedIds.length > 0 ? db.listFraudSignals(ownedIds) : [],
      auditLog: [],
      reviews: db.listReviews(),
      gatewayMode,
    };
  }

  // Anonymous public buyer view: STRICT ZERO customer/order/rider PII!
  return {
    merchants: allMerchants.filter((m) => !m.suspended).map(redactMerchantForPublic),
    activeMerchantId,
    products: allProducts.filter((p) => {
      const m = allMerchants.find((shop) => shop.id === p.merchantId);
      return m && !m.suspended;
    }),
    orders: [],
    buyerProfiles: [],
    fraudSignals: [],
    auditLog: [],
    reviews: db.listReviews(),
    gatewayMode,
  };
}

async function resolveCaller(req: express.Request): Promise<AuthenticatedCaller | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token || !adminAuth) {
    return null;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email || '').toLowerCase();
    const emailVerified = Boolean(decoded.email_verified);
    if (!decoded.uid || !email || !emailVerified) {
      return null;
    }
    const userRecord = db.upsertUser({
      uid: decoded.uid,
      email,
      displayName: typeof decoded.name === 'string' && decoded.name ? decoded.name : email,
    });
    const isAdmin = userRecord.role === 'admin' || db.isAdminEmailOrUid(decoded.uid, email);
    return {
      uid: decoded.uid,
      email,
      displayName: userRecord.displayName,
      emailVerified,
      role: isAdmin ? 'admin' : userRecord.role,
      isAdmin,
      suspended: userRecord.suspended,
    };
  } catch {
    return null;
  }
}

function canManageMerchant(caller: AuthenticatedCaller, merchant: MerchantProfile): boolean {
  if (caller.isAdmin) return true;
  if (caller.suspended) return false;
  return Boolean(merchant.ownerUid) && merchant.ownerUid === caller.uid;
}

function getGuestTokenFromReq(req: express.Request): string {
  const headerToken = req.headers['x-guest-order-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) return headerToken.trim();
  if (typeof req.query.token === 'string' && req.query.token.trim()) return req.query.token.trim();
  if (typeof req.body?.guestToken === 'string' && req.body.guestToken.trim()) {
    return req.body.guestToken.trim();
  }
  return '';
}

function authorizeOrderAccess(params: {
  order: Order;
  caller: AuthenticatedCaller | null;
  guestToken?: string;
}): {
  allowed: boolean;
  actorRole: 'buyer' | 'merchant' | 'rider' | 'admin';
  actorUid: string;
  actorName: string;
  isBuyer: boolean;
  isMerchant: boolean;
  isRider: boolean;
} {
  const { order, caller, guestToken } = params;
  const merchant = db.getMerchantById(order.merchantId);

  if (caller) {
    if (caller.isAdmin) {
      return {
        allowed: true,
        actorRole: 'admin',
        actorUid: caller.uid,
        actorName: caller.displayName,
        isBuyer: order.buyerUid === caller.uid,
        isMerchant: true,
        isRider: false,
      };
    }
    if (merchant && merchant.ownerUid === caller.uid && !caller.suspended) {
      return {
        allowed: true,
        actorRole: 'merchant',
        actorUid: caller.uid,
        actorName: merchant.shopName,
        isBuyer: false,
        isMerchant: true,
        isRider: false,
      };
    }
    if (order.assignedRiderUid && order.assignedRiderUid === caller.uid && !caller.suspended) {
      return {
        allowed: true,
        actorRole: 'rider',
        actorUid: caller.uid,
        actorName: order.riderName || caller.displayName,
        isBuyer: false,
        isMerchant: false,
        isRider: true,
      };
    }
    if (order.buyerUid && order.buyerUid === caller.uid) {
      return {
        allowed: true,
        actorRole: 'buyer',
        actorUid: caller.uid,
        actorName: order.buyerName,
        isBuyer: true,
        isMerchant: false,
        isRider: false,
      };
    }
  }

  if (
    guestToken &&
    verifyGuestOrderToken(order.id, order.buyerPhone, guestToken, db.secrets.guestTokenSecret)
  ) {
    return {
      allowed: true,
      actorRole: 'buyer',
      actorUid: `guest:${order.id}`,
      actorName: order.buyerName,
      isBuyer: true,
      isMerchant: false,
      isRider: false,
    };
  }

  return {
    allowed: false,
    actorRole: 'buyer',
    actorUid: '',
    actorName: '',
    isBuyer: false,
    isMerchant: false,
    isRider: false,
  };
}

// Multer validated media upload storage
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    cb(null, `dl-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}${ext}`);
  },
});

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype) || ALLOWED_VIDEO_MIMES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, PNG, WEBP images and MP4, WEBM, MOV videos are supported.'));
    }
  },
});

// WebSocket Client Registry
interface WsClientMeta {
  ws: WebSocket;
  uid?: string;
  orderSubscriptions: Set<string>;
}

const wsClients = new Set<WsClientMeta>();

function broadcastOrderEvent(order: Order, eventName: string, extra?: Record<string, unknown>) {
  const merchant = db.getMerchantById(order.merchantId);
  const payload = JSON.stringify({
    type: eventName,
    orderId: order.id,
    orderNumber: order.orderNumber,
    merchantId: order.merchantId,
    deliveryStatus: order.deliveryStatus,
    paymentStatus: order.paymentStatus,
    lifecycleStatus: order.lifecycleStatus,
    ...extra,
  });

  for (const client of wsClients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    const subscribed = client.orderSubscriptions.has(order.id);
    const matchesUser =
      Boolean(client.uid) &&
      (client.uid === order.buyerUid ||
        client.uid === merchant?.ownerUid ||
        client.uid === order.assignedRiderUid);
    if (subscribed || matchesUser) {
      client.ws.send(payload);
    }
  }
}

function broadcastMessageEvent(order: Order, msg: OrderMessage) {
  const merchant = db.getMerchantById(order.merchantId);
  const payload = JSON.stringify({
    type: 'order_message',
    orderId: order.id,
    message: msg,
  });

  for (const client of wsClients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    const subscribed = client.orderSubscriptions.has(order.id);
    const matchesUser =
      Boolean(client.uid) &&
      (client.uid === order.buyerUid ||
        client.uid === merchant?.ownerUid ||
        client.uid === order.assignedRiderUid);
    if (subscribed || matchesUser) {
      client.ws.send(payload);
    }
  }
}

function broadcastNotification(uid: string) {
  const payload = JSON.stringify({ type: 'notification_update', uid });
  for (const client of wsClients) {
    if (client.ws.readyState === WebSocket.OPEN && client.uid === uid) {
      client.ws.send(payload);
    }
  }
}

async function startServer() {
  await mongoStore.connectAndSync(db);

  const app = express();
  app.set('trust proxy', 1);
  const PORT = 3000;

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Serve validated local media uploads
  app.use('/uploads', express.static(UPLOADS_DIR));

  // Rate limiters
  const orderCreateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many order submissions. Please wait a few minutes and try again.' },
  });

  const otpVerifyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many delivery verification attempts. Please pause briefly.' },
  });

  const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 35,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'AI generation limit reached temporarily. Please try again shortly.' },
  });

  const analyticsLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 200,
    standardHeaders: true,
    legacyHeaders: false,
  });

  // Health & Database Persistence Mode (never exposes URI or credentials)
  app.get('/api/health', async (req, res) => {
    const verification =
      req.query.verify === '1' ? await mongoStore.verifyAtlasCollections() : undefined;
    res.json({
      ok: true,
      storageMode: mongoStore.isConnected() ? 'mongodb+sqlite' : 'sqlite',
      mongodb: mongoStore.getStatus(false),
      ...(verification ? { verification } : {}),
    });
  });

  // 1. Public & Scoped State
  app.get('/api/state', async (req, res) => {
    const caller = await resolveCaller(req);
    res.json(buildScopedState(caller));
  });

  app.get('/api/public/catalog', (_req, res) => {
    res.json(buildScopedState(null));
  });

  // Single public product page data (ZERO buyer/order/rider PII)
  app.get('/api/products/:slug', (req, res) => {
    const product = db.getProductByIdOrSlug(req.params.slug);
    if (!product) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const merchant = db.getMerchantById(product.merchantId);
    if (!merchant || merchant.suspended) {
      res.status(404).json({ error: 'This product shop is currently unavailable.' });
      return;
    }
    const reviews = db.listReviews(product.id);
    const otherProducts = db
      .listProducts()
      .filter((p) => p.merchantId === merchant.id && p.id !== product.id)
      .slice(0, 4);

    res.json({
      product,
      merchant: redactMerchantForPublic(merchant),
      reviews,
      relatedProducts: otherProducts,
    });
  });

  // Analytics tracking (Views, Link Clicks, WhatsApp Shares, Social Shares, Enquiries — NEVER counted as sales)
  app.post('/api/analytics/track', analyticsLimiter, (req, res) => {
    const { productId, eventType, source } = req.body ?? {};
    const validEvents = new Set([
      'view',
      'link_click',
      'whatsapp_share',
      'social_share',
      'enquiry',
    ]);
    if (!productId || !validEvents.has(String(eventType))) {
      res.status(400).json({ error: 'Valid productId and eventType are required.' });
      return;
    }
    const product = db.getProductByIdOrSlug(String(productId));
    if (!product) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    db.recordAnalyticsEvent({
      productId: product.id,
      merchantId: product.merchantId,
      eventType: eventType as 'view' | 'link_click' | 'whatsapp_share' | 'social_share' | 'enquiry',
      source: typeof source === 'string' ? source.slice(0, 40) : undefined,
    });
    res.json({ ok: true });
  });

  // 2. Auth & Role / Customer Profiles
  app.get('/api/auth/me', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Sign in with a verified Google account to continue.' });
      return;
    }
    const profile = db.getUserByUid(caller.uid);
    const ownedMerchantIds = db
      .listMerchants()
      .filter((m) => m.ownerUid === caller.uid)
      .map((m) => m.id);
    res.json({
      uid: caller.uid,
      email: caller.email,
      displayName: caller.displayName,
      emailVerified: caller.emailVerified,
      role: caller.isAdmin ? 'admin' : profile?.role || caller.role,
      ownedMerchantIds,
      phone: profile?.phone,
      defaultDistrict: profile?.defaultDistrict,
      defaultTownArea: profile?.defaultTownArea,
      defaultAddress: profile?.defaultAddress,
      defaultLandmark: profile?.defaultLandmark,
      suspended: caller.suspended,
    });
  });

  app.post('/api/auth/role', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const requestedRole = req.body?.role;
    if (requestedRole !== 'customer' && requestedRole !== 'rider' && requestedRole !== 'merchant') {
      res.status(400).json({ error: 'Role must be customer, rider, or merchant.' });
      return;
    }
    if (caller.isAdmin) {
      res.json({ role: 'admin' });
      return;
    }
    const updated = db.updateUserProfile(caller.uid, {
      role: requestedRole,
      phone: typeof req.body?.phone === 'string' ? req.body.phone.trim().slice(0, 24) : undefined,
    });
    res.json({ user: updated });
  });

  app.patch('/api/customer/profile', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const { displayName, phone, defaultDistrict, defaultTownArea, defaultAddress, defaultLandmark } =
      req.body ?? {};
    const updated = db.updateUserProfile(caller.uid, {
      displayName: typeof displayName === 'string' ? displayName.trim().slice(0, 80) : undefined,
      phone: typeof phone === 'string' ? phone.trim().slice(0, 24) : undefined,
      defaultDistrict:
        typeof defaultDistrict === 'string' ? defaultDistrict.trim().slice(0, 60) : undefined,
      defaultTownArea:
        typeof defaultTownArea === 'string' ? defaultTownArea.trim().slice(0, 80) : undefined,
      defaultAddress:
        typeof defaultAddress === 'string' ? defaultAddress.trim().slice(0, 160) : undefined,
      defaultLandmark:
        typeof defaultLandmark === 'string' ? defaultLandmark.trim().slice(0, 160) : undefined,
    });
    res.json({ profile: updated });
  });

  app.get('/api/riders', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const riders = db
      .listUsers()
      .filter((u) => u.role === 'rider' && !u.suspended)
      .map((u) => ({
        uid: u.uid,
        displayName: u.displayName,
        phone: u.phone || '',
      }));
    res.json({ riders });
  });

  // 3. Validated Media Uploads (Images <= 5MB, Videos <= 25MB)
  app.post('/api/uploads', async (req, res, next) => {
    const caller = await resolveCaller(req);
    const guestToken = getGuestTokenFromReq(req);
    const orderId = typeof req.query.orderId === 'string' ? req.query.orderId : '';
    let guestOk = false;
    if (!caller && orderId && guestToken) {
      const ord = db.getOrderById(orderId, false);
      if (ord && verifyGuestOrderToken(ord.id, ord.buyerPhone, guestToken, db.secrets.guestTokenSecret)) {
        guestOk = true;
      }
    }
    if (!caller && !guestOk) {
      res.status(401).json({ error: 'Sign in required to upload media.' });
      return;
    }
    next();
  }, (req, res) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Upload failed.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file attached.' });
        return;
      }
      const isImage = ALLOWED_IMAGE_MIMES.has(req.file.mimetype);
      if (isImage && req.file.size > 5 * 1024 * 1024) {
        fs.unlinkSync(req.file.path);
        res.status(400).json({ error: 'Images must be 5 MB or smaller.' });
        return;
      }
      res.status(201).json({
        url: `/uploads/${req.file.filename}`,
        mimeType: req.file.mimetype,
        size: req.file.size,
        kind: isImage ? 'image' : 'video',
      });
    });
  });

  // 4. Merchants & Storefronts
  app.post('/api/merchants/claim', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Sign in with a verified Google account first.' });
      return;
    }
    if (caller.suspended) {
      res.status(403).json({ error: 'Your account is suspended.' });
      return;
    }
    const targetId = typeof req.body?.merchantId === 'string' ? req.body.merchantId : '';
    const target = db.getMerchantById(targetId);
    if (!target) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    if (target.ownerUid && target.ownerUid !== caller.uid && !caller.isAdmin) {
      res.status(403).json({ error: 'This shop is already owned by another verified merchant.' });
      return;
    }

    const updated = db.updateMerchant(target.id, {
      ownerUid: caller.uid,
      ownerEmail: caller.email,
    })!;
    if (!caller.isAdmin) {
      db.updateUserProfile(caller.uid, { role: 'merchant' });
    }
    db.appendGlobalAudit({
      actorRole: caller.isAdmin ? 'admin' : 'merchant',
      action: 'SHOP_OWNERSHIP_CLAIMED',
      meta: { merchantId: updated.id, ownerUid: caller.uid },
    });
    res.json({ merchant: updated, state: buildScopedState(caller) });
  });

  app.post('/api/merchants/register', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Sign in with a verified Google account first.' });
      return;
    }
    if (caller.suspended) {
      res.status(403).json({ error: 'Suspended accounts cannot register new shops.' });
      return;
    }
    const {
      shopName,
      location,
      category,
      description,
      tiktokHandle,
      ownerFullName,
      nin,
      momoRegisteredName,
      momoNumber,
      whatsappNumber,
      deliveryFeeUgx,
      deliveryAreas,
      logoUrl,
      coverUrl,
    } = req.body ?? {};

    if (!shopName || typeof shopName !== 'string' || shopName.trim().length < 2) {
      res.status(400).json({ error: 'Shop name is required.' });
      return;
    }
    if (!location || typeof location !== 'string' || location.trim().length < 2) {
      res.status(400).json({ error: 'Shop location in Uganda is required.' });
      return;
    }
    if (!ownerFullName || typeof ownerFullName !== 'string' || ownerFullName.trim().length < 2) {
      res.status(400).json({ error: 'Full owner name is required.' });
      return;
    }
    if (!nin || typeof nin !== 'string' || nin.trim().length < 8) {
      res.status(400).json({ error: 'Valid Ugandan National ID (NIN) is required.' });
      return;
    }

    let formattedPhone = String(momoNumber || whatsappNumber || '').trim();
    try {
      formattedPhone = formatMsisdnForDisplay(normalizeUgandanMsisdn(formattedPhone));
    } catch {
      res.status(400).json({ error: 'Enter a valid Ugandan phone / WhatsApp number (+256 7XX...).' });
      return;
    }

    const cleanHandle =
      shopName.trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || `shop${Date.now()}`;
    const safeLogo = sanitizeMediaUrl(
      logoUrl,
      '/src/assets/images/shop_avatar_kampala_kicks_1797442196344.jpg'
    );
    const safeCover = sanitizeMediaUrl(coverUrl, safeLogo);

    const newMerchant: MerchantProfile = {
      id: `merch-${cleanHandle}-${Date.now().toString().slice(-4)}`,
      shopName: shopName.trim().slice(0, 80),
      handle: cleanHandle,
      location: location.trim().slice(0, 120),
      category:
        typeof category === 'string' && category.trim()
          ? category.trim().slice(0, 60)
          : 'Social Commerce',
      description:
        typeof description === 'string' && description.trim()
          ? description.trim().slice(0, 400)
          : `${shopName.trim()} — Trusted Ugandan DukaLink storefront offering Cash on Delivery.`,
      rating: 5.0,
      reviewCount: 0,
      tiktokHandle:
        typeof tiktokHandle === 'string' && tiktokHandle.trim()
          ? tiktokHandle.trim().slice(0, 60)
          : `@${cleanHandle}`,
      whatsappNumber:
        typeof whatsappNumber === 'string' && whatsappNumber.trim()
          ? whatsappNumber.trim().slice(0, 24)
          : formattedPhone,
      phone: formattedPhone,
      avatarUrl: safeLogo,
      logoUrl: safeLogo,
      coverUrl: safeCover,
      deliveryFeeUgx:
        Number.isFinite(Number(deliveryFeeUgx)) && Number(deliveryFeeUgx) >= 0
          ? Math.round(Number(deliveryFeeUgx))
          : 5000,
      deliveryAreas:
        typeof deliveryAreas === 'string' && deliveryAreas.trim()
          ? deliveryAreas.trim().slice(0, 200)
          : 'Kampala, Wakiso, Entebbe & Mukono',
      ownerFullName: ownerFullName.trim().toUpperCase().slice(0, 100),
      nin: nin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20),
      momoRegisteredName: (momoRegisteredName || ownerFullName).trim().toUpperCase().slice(0, 100),
      momoNumber: formattedPhone,
      kycStatus: 'pending',
      kycSubmittedAt: new Date().toISOString(),
      verifiedBadge: false,
      suspended: false,
      ownerUid: caller.uid,
      ownerEmail: caller.email,
    };

    const created = db.saveNewMerchant(newMerchant);
    if (!caller.isAdmin) {
      db.updateUserProfile(caller.uid, { role: 'merchant' });
    }

    if (!doesMerchantNinMatchMomo(created)) {
      db.addFraudSignal({
        id: `FRD-${Date.now()}-KYC`,
        merchantId: created.id,
        signalType: 'KYC_NAME_MISMATCH',
        severity: 'high',
        summary: `${created.shopName} submitted NIN (${created.ownerFullName}) but payout name is ${created.momoRegisteredName}.`,
        createdAt: new Date().toISOString(),
        resolved: false,
      });
    }

    db.appendGlobalAudit({
      actorRole: 'merchant',
      action: 'MERCHANT_SHOP_REGISTERED',
      meta: { merchantId: created.id, ownerUid: caller.uid },
    });

    res.status(201).json({ merchant: created, state: buildScopedState(caller) });
  });

  // Session-local shop switch (never mutates global catalog for other buyers)
  app.post('/api/merchants/:id/activate', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const target = db.getMerchantById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    if (!canManageMerchant(caller, target)) {
      res.status(403).json({ error: 'You do not have permission to manage this shop.' });
      return;
    }
    res.json({ activeMerchantId: target.id, state: buildScopedState(caller) });
  });

  app.patch('/api/merchants/:id/profile', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Shop Owner sign-in required.' });
      return;
    }
    const existing = db.getMerchantById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Merchant not found.' });
      return;
    }
    if (!canManageMerchant(caller, existing)) {
      res.status(403).json({ error: 'You can only edit your own shop profile.' });
      return;
    }
    const b = req.body ?? {};
    const updated = db.updateMerchant(existing.id, {
      shopName:
        typeof b.shopName === 'string' && b.shopName.trim()
          ? b.shopName.trim().slice(0, 80)
          : existing.shopName,
      location:
        typeof b.location === 'string' && b.location.trim()
          ? b.location.trim().slice(0, 120)
          : existing.location,
      handle:
        typeof b.handle === 'string' && b.handle.trim()
          ? b.handle.trim().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32)
          : existing.handle,
      description:
        typeof b.description === 'string' ? b.description.trim().slice(0, 500) : existing.description,
      category:
        typeof b.category === 'string' && b.category.trim()
          ? b.category.trim().slice(0, 60)
          : existing.category,
      tiktokHandle:
        typeof b.tiktokHandle === 'string'
          ? b.tiktokHandle.trim().slice(0, 60)
          : existing.tiktokHandle,
      whatsappNumber:
        typeof b.whatsappNumber === 'string' && b.whatsappNumber.trim()
          ? b.whatsappNumber.trim().slice(0, 24)
          : existing.whatsappNumber,
      phone:
        typeof b.phone === 'string' && b.phone.trim() ? b.phone.trim().slice(0, 24) : existing.phone,
      logoUrl: b.logoUrl ? sanitizeMediaUrl(b.logoUrl, existing.avatarUrl) : existing.logoUrl,
      avatarUrl: b.logoUrl ? sanitizeMediaUrl(b.logoUrl, existing.avatarUrl) : existing.avatarUrl,
      coverUrl: b.coverUrl ? sanitizeMediaUrl(b.coverUrl, existing.coverUrl || existing.avatarUrl) : existing.coverUrl,
      deliveryFeeUgx:
        Number.isFinite(Number(b.deliveryFeeUgx)) && Number(b.deliveryFeeUgx) >= 0
          ? Math.round(Number(b.deliveryFeeUgx))
          : existing.deliveryFeeUgx,
      deliveryAreas:
        typeof b.deliveryAreas === 'string'
          ? b.deliveryAreas.trim().slice(0, 240)
          : existing.deliveryAreas,
    });
    res.json({ merchant: updated, state: buildScopedState(caller) });
  });

  // 5. Products Full CRUD
  app.post('/api/products', async (req, res) => {
    try {
      const caller = await resolveCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Shop Owner sign-in required.' });
        return;
      }
      const {
        merchantId,
        title,
        category,
        description,
        priceUgx,
        discountPriceUgx,
        variants,
        deliveryRule,
        imageUrl,
        images,
        videoUrl,
        stockQuantity,
        pinnedForTikTok,
        tiktokVideoTitle,
      } = req.body ?? {};

      if (!title || typeof title !== 'string' || title.trim().length < 2) {
        res.status(400).json({ error: 'Product title is required.' });
        return;
      }
      const validPrice = assertValidUgxAmount(Math.round(Number(priceUgx)));
      const merchant = db.getMerchantById(String(merchantId || ''));
      if (!merchant || !canManageMerchant(caller, merchant)) {
        res.status(403).json({ error: 'You can only publish products to your own shop.' });
        return;
      }
      if (merchant.suspended) {
        res.status(403).json({ error: 'Suspended shops cannot add new products.' });
        return;
      }

      const cleanVariants = Array.isArray(variants)
        ? variants.map((v) => String(v).trim()).filter(Boolean)
        : ['Standard'];
      const cleanImages = Array.isArray(images) && images.length > 0
        ? images.map((u) => sanitizeMediaUrl(u))
        : [sanitizeMediaUrl(imageUrl)];
      const qty =
        Number.isFinite(Number(stockQuantity)) && Number(stockQuantity) >= 0
          ? Math.round(Number(stockQuantity))
          : 15;

      const draftProduct: Product = {
        id: `prod-${Date.now()}`,
        slug: '',
        merchantId: merchant.id,
        title: title.trim().slice(0, 120),
        category:
          typeof category === 'string' && category.trim() ? category.trim().slice(0, 60) : 'Featured',
        description:
          typeof description === 'string' && description.trim()
            ? description.trim().slice(0, 1000)
            : `${title.trim()} from ${merchant.shopName} (${merchant.location}). Pay Cash on Delivery after inspection.`,
        priceUgx: validPrice,
        discountPriceUgx:
          Number.isFinite(Number(discountPriceUgx)) &&
          Number(discountPriceUgx) > 0 &&
          Number(discountPriceUgx) < validPrice
            ? Math.round(Number(discountPriceUgx))
            : undefined,
        variants: cleanVariants.length > 0 ? cleanVariants.slice(0, 8) : ['Standard'],
        pinnedForTikTok: Boolean(pinnedForTikTok),
        tiktokVideoTitle:
          typeof tiktokVideoTitle === 'string' ? tiktokVideoTitle.trim().slice(0, 140) : undefined,
        deliveryRule:
          deliveryRule === 'free_over_100k' || deliveryRule === 'seller_absorbs'
            ? deliveryRule
            : 'buyer_pays',
        imageUrl: cleanImages[0],
        images: cleanImages,
        videoUrl: videoUrl ? sanitizeMediaUrl(videoUrl, '') || undefined : undefined,
        stockQuantity: qty,
        inStock: qty > 0,
        createdAt: new Date().toISOString(),
      };

      const detectedSignals = detectProductFraudSignals({
        product: draftProduct,
        existingProducts: db.listProducts(),
        merchant,
      });
      if (detectedSignals.length > 0) {
        draftProduct.fraudFlags = detectedSignals.map((s) => s.signalType);
        for (const sig of detectedSignals) {
          db.addFraudSignal(sig);
        }
      }

      const created = db.createProduct(draftProduct);
      db.appendGlobalAudit({
        actorRole: 'merchant',
        action: 'PRODUCT_PUBLISHED',
        meta: { productId: created.id, slug: created.slug, priceUgx: created.priceUgx },
      });

      res.status(201).json({
        product: created,
        fraudSignals: detectedSignals,
        state: buildScopedState(caller),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid product details.' });
    }
  });

  app.patch('/api/products/:id', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Shop Owner sign-in required.' });
      return;
    }
    const existing = db.getProductByIdOrSlug(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const ownerShop = db.getMerchantById(existing.merchantId);
    if (!ownerShop || !canManageMerchant(caller, ownerShop)) {
      res.status(403).json({ error: 'You can only update products in your own shop.' });
      return;
    }

    const b = req.body ?? {};
    const updated = db.updateProduct(existing.id, {
      title: typeof b.title === 'string' ? b.title : undefined,
      category: typeof b.category === 'string' ? b.category : undefined,
      description: typeof b.description === 'string' ? b.description : undefined,
      priceUgx: Number.isFinite(Number(b.priceUgx)) && Number(b.priceUgx) >= 500 ? Number(b.priceUgx) : undefined,
      discountPriceUgx:
        b.discountPriceUgx === null || b.discountPriceUgx === 0
          ? undefined
          : Number.isFinite(Number(b.discountPriceUgx))
          ? Number(b.discountPriceUgx)
          : undefined,
      variants: Array.isArray(b.variants) ? b.variants.map(String).filter(Boolean) : undefined,
      outOfStockVariants: Array.isArray(b.outOfStockVariants)
        ? b.outOfStockVariants.map(String)
        : undefined,
      stockQuantity:
        Number.isFinite(Number(b.stockQuantity)) ? Number(b.stockQuantity) : undefined,
      inStock: typeof b.inStock === 'boolean' ? b.inStock : undefined,
      pinnedForTikTok:
        typeof b.pinnedForTikTok === 'boolean' ? b.pinnedForTikTok : undefined,
      tiktokVideoTitle:
        typeof b.tiktokVideoTitle === 'string' ? b.tiktokVideoTitle : undefined,
      deliveryRule:
        b.deliveryRule === 'buyer_pays' ||
        b.deliveryRule === 'free_over_100k' ||
        b.deliveryRule === 'seller_absorbs'
          ? b.deliveryRule
          : undefined,
      imageUrl: typeof b.imageUrl === 'string' ? b.imageUrl : undefined,
      images: Array.isArray(b.images) ? b.images.map(String) : undefined,
      videoUrl: typeof b.videoUrl === 'string' ? b.videoUrl : undefined,
    });
    res.json({ product: updated, state: buildScopedState(caller) });
  });

  app.delete('/api/products/:id', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Shop Owner sign-in required.' });
      return;
    }
    const existing = db.getProductByIdOrSlug(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const ownerShop = db.getMerchantById(existing.merchantId);
    if (!ownerShop || !canManageMerchant(caller, ownerShop)) {
      res.status(403).json({ error: 'You can only delete products in your own shop.' });
      return;
    }
    db.deleteProduct(existing.id);
    db.appendGlobalAudit({
      actorRole: caller.isAdmin ? 'admin' : 'merchant',
      action: 'PRODUCT_DELETED',
      meta: { productId: existing.id, title: existing.title },
    });
    res.json({ deleted: true, state: buildScopedState(caller) });
  });

  app.post('/api/products/:slug/report', async (req, res) => {
    const product = db.getProductByIdOrSlug(req.params.slug);
    if (!product) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const caller = await resolveCaller(req);
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'Please describe why you are reporting this listing.' });
      return;
    }
    const report = db.createProductReport({
      productId: product.id,
      merchantId: product.merchantId,
      reporterName: caller?.displayName || String(req.body?.reporterName || 'Shopper'),
      reporterUid: caller?.uid,
      reason,
    });
    res.status(201).json({ report });
  });

  // 6. AI Studio Endpoints (Marketing Copy + TTS Voiceovers)
  app.post('/api/ai/marketing-copy', aiLimiter, async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Shop Owner sign-in required.' });
      return;
    }
    const { productId, tone, origin } = req.body ?? {};
    const product = db.getProductByIdOrSlug(String(productId || ''));
    if (!product) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const merchant = db.getMerchantById(product.merchantId);
    if (!merchant || !canManageMerchant(caller, merchant)) {
      res.status(403).json({ error: 'You can only generate copy for your own shop products.' });
      return;
    }
    const baseOrigin =
      typeof origin === 'string' && /^https?:\/\//i.test(origin)
        ? origin.replace(/\/+$/, '')
        : `${req.protocol}://${req.get('host')}`;
    const productUrl = `${baseOrigin}/product/${product.slug}`;
    const result = await generateProductMarketingCopy({
      product,
      merchant,
      productUrl,
      tone: typeof tone === 'string' ? tone : undefined,
    });
    res.json({ ...result, productUrl });
  });

  app.post('/api/ai/voiceover', aiLimiter, async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Shop Owner sign-in required to generate AI voiceovers.' });
      return;
    }
    const { script, toneId, voice } = req.body ?? {};
    if (!script || typeof script !== 'string') {
      res.status(400).json({ error: 'Voiceover script text is required.' });
      return;
    }
    const allowedVoices = ['Puck', 'Kore', 'Fenrir', 'Zephyr', 'Charon'] as const;
    const safeVoice = allowedVoices.includes(voice) ? voice : undefined;
    const allowedTones = ['energetic_tiktok', 'warm_boutique', 'flash_deal', 'luxury_calm'] as const;
    const safeTone = allowedTones.includes(toneId) ? toneId : 'energetic_tiktok';

    try {
      const result = await synthesizeProductVoiceover({
        script,
        toneId: safeTone,
        voice: safeVoice,
      });
      res.json(result);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Voiceover synthesis failed.';
      res.status(502).json({ error: rawMsg });
    }
  });

  // 7. Cash-on-Delivery Checkout & Scoped Order Management
  app.post('/api/orders', orderCreateLimiter, async (req, res) => {
    try {
      const caller = await resolveCaller(req);
      const {
        merchantId,
        buyerName,
        buyerPhone,
        district,
        townArea,
        deliveryAddress,
        deliveryInstructions,
        deliveryZoneId,
        deliveryLandmark,
        deliveryCoords,
        items,
        externalReference,
      } = req.body ?? {};

      if (!buyerName || typeof buyerName !== 'string' || buyerName.trim().length < 2) {
        res.status(400).json({ error: 'Full name is required.' });
        return;
      }
      const addressText = String(deliveryAddress || deliveryLandmark || '').trim();
      if (addressText.length < 3 && !deliveryCoords) {
        res.status(400).json({ error: 'Delivery address or landmark is required.' });
        return;
      }
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Your cart is empty.' });
        return;
      }

      const normalizedMsisdn = normalizeUgandanMsisdn(String(buyerPhone || ''));
      const displayPhone = formatMsisdnForDisplay(normalizedMsisdn);

      const clientExtRef =
        typeof externalReference === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(externalReference.trim())
          ? externalReference.trim()
          : `DL-EXT-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

      let validCoords: DeliveryCoords | undefined;
      if (
        deliveryCoords &&
        typeof deliveryCoords.lat === 'number' &&
        typeof deliveryCoords.lng === 'number' &&
        Number.isFinite(deliveryCoords.lat) &&
        Number.isFinite(deliveryCoords.lng)
      ) {
        validCoords = {
          lat: Number(deliveryCoords.lat.toFixed(6)),
          lng: Number(deliveryCoords.lng.toFixed(6)),
        };
      }

      const zone =
        DELIVERY_ZONES.find((z) => z.id === (deliveryZoneId as DeliveryZoneId)) ?? DELIVERY_ZONES[0];

      const { order, guestAccessToken, idempotentReplay } = db.createCodOrder({
        merchantId: String(merchantId || ''),
        buyerUid: caller?.uid,
        buyerName: buyerName.trim().slice(0, 80),
        buyerPhone: displayPhone,
        district: typeof district === 'string' && district.trim() ? district.trim().slice(0, 60) : 'Kampala',
        townArea: typeof townArea === 'string' && townArea.trim() ? townArea.trim().slice(0, 80) : zone.label,
        deliveryAddress: addressText.slice(0, 200),
        deliveryInstructions:
          typeof deliveryInstructions === 'string' ? deliveryInstructions.trim().slice(0, 240) : undefined,
        deliveryZoneId: zone.id,
        deliveryCoords: validCoords,
        items,
        externalReference: clientExtRef,
      });

      const merchant = db.getMerchantById(order.merchantId);
      if (merchant?.ownerUid) broadcastNotification(merchant.ownerUid);
      if (order.buyerUid) broadcastNotification(order.buyerUid);
      broadcastOrderEvent(order, 'order_created');

      res.status(idempotentReplay ? 200 : 201).json({
        order,
        guestAccessToken,
        idempotentReplay,
        state: buildScopedState(caller),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Checkout failed.' });
    }
  });

  // Scoped Orders listing (Authenticated user orders OR guest Order Number + Phone / Guest Token lookup)
  app.get('/api/orders', async (req, res) => {
    const caller = await resolveCaller(req);
    const orderNumberQuery = typeof req.query.orderNumber === 'string' ? req.query.orderNumber.trim() : '';
    const phoneQuery = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
    const guestToken = getGuestTokenFromReq(req);

    if (orderNumberQuery) {
      const candidate = db.getOrderById(orderNumberQuery, false);
      if (!candidate) {
        res.status(404).json({ error: 'No order found matching that Order Number.' });
        return;
      }

      let isPhoneOwner = false;
      if (phoneQuery) {
        try {
          const normQuery = formatMsisdnForDisplay(normalizeUgandanMsisdn(phoneQuery));
          isPhoneOwner = normQuery === candidate.buyerPhone;
        } catch {
          isPhoneOwner = false;
        }
      }

      const authz = authorizeOrderAccess({ order: candidate, caller, guestToken });
      if (!authz.allowed && !isPhoneOwner) {
        res.status(403).json({ error: 'Phone number or access token does not match this order.' });
        return;
      }

      const tokenForGuest =
        authz.isBuyer || isPhoneOwner
          ? candidate.buyerUid
            ? undefined
            : guestToken ||
              undefined
          : undefined;

      const orderWithSecret = db.getOrderById(
        candidate.id,
        authz.isBuyer || isPhoneOwner
      )!;
      res.json({
        orders: [
          {
            ...orderWithSecret,
            guestAccessToken: tokenForGuest,
          },
        ],
      });
      return;
    }

    if (!caller) {
      res.status(401).json({
        error: 'Sign in to view your orders, or enter your Order Number and Phone Number.',
      });
      return;
    }

    if (caller.isAdmin) {
      res.json({ orders: db.listOrders() });
      return;
    }

    const ownedMerchantIds = db
      .listMerchants()
      .filter((m) => m.ownerUid === caller.uid)
      .map((m) => m.id);
    const allVisible = db.listOrders({
      merchantIds: ownedMerchantIds.length > 0 ? ownedMerchantIds : undefined,
      buyerUid: caller.uid,
      riderUid: caller.uid,
    });
    const buyerIds = new Set(allVisible.filter((o) => o.buyerUid === caller.uid).map((o) => o.id));
    const orders = db.listOrders({
      merchantIds: ownedMerchantIds.length > 0 ? ownedMerchantIds : undefined,
      buyerUid: caller.uid,
      riderUid: caller.uid,
      includeBuyerOtpForOrderIds: buyerIds,
    });
    res.json({ orders });
  });

  app.get('/api/orders/:id', async (req, res) => {
    const caller = await resolveCaller(req);
    const guestToken = getGuestTokenFromReq(req);
    const base = db.getOrderById(req.params.id, false);
    if (!base) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const authz = authorizeOrderAccess({ order: base, caller, guestToken });
    if (!authz.allowed) {
      res.status(403).json({ error: 'You do not have permission to view this order.' });
      return;
    }
    const order = db.getOrderById(base.id, authz.isBuyer)!;
    const messages = db.listOrderMessages(base.id);
    res.json({ order, messages });
  });

  app.patch('/api/orders/:id/status', async (req, res) => {
    try {
      const caller = await resolveCaller(req);
      const guestToken = getGuestTokenFromReq(req);
      const base = db.getOrderById(req.params.id, false);
      if (!base) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const authz = authorizeOrderAccess({ order: base, caller, guestToken });
      if (!authz.allowed) {
        res.status(403).json({ error: 'You are not authorized to update this order.' });
        return;
      }

      const action = req.body?.action;
      const validActions = new Set([
        'accept',
        'reject',
        'prepare',
        'ready',
        'assign_rider',
        'out_for_delivery',
        'delivery_verification_pending',
        'cancel',
      ]);
      if (!validActions.has(String(action))) {
        res.status(400).json({ error: 'Invalid order status action.' });
        return;
      }

      if (authz.isBuyer && !authz.isMerchant && !caller?.isAdmin && action !== 'cancel') {
        res.status(403).json({ error: 'Buyers can only cancel eligible pending orders.' });
        return;
      }
      if (
        authz.isRider &&
        !authz.isMerchant &&
        !caller?.isAdmin &&
        action !== 'out_for_delivery' &&
        action !== 'delivery_verification_pending'
      ) {
        res.status(403).json({ error: 'Riders can only advance Out for Delivery status.' });
        return;
      }

      const updated = db.updateOrderLifecycle({
        orderId: base.id,
        actorUid: authz.actorUid,
        actorRole: authz.actorRole,
        action,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        deliveryMode: req.body?.deliveryMode,
        riderName: req.body?.riderName,
        riderPhone: req.body?.riderPhone,
        assignedRiderUid: req.body?.assignedRiderUid,
      });

      const responseOrder = db.getOrderById(updated.id, authz.isBuyer)!;
      broadcastOrderEvent(updated, 'order_updated');
      if (updated.buyerUid) broadcastNotification(updated.buyerUid);
      if (updated.assignedRiderUid) broadcastNotification(updated.assignedRiderUid);
      const merchant = db.getMerchantById(updated.merchantId);
      if (merchant?.ownerUid) broadcastNotification(merchant.ownerUid);

      res.json({ order: responseOrder, state: caller ? buildScopedState(caller) : undefined });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Status update failed.' });
    }
  });

  // 6-Digit Delivery OTP Verification (Rider / Authorized Seller / Admin ONLY; NEVER returns OTP)
  const handleVerifyDeliveryOtp: express.RequestHandler = async (req, res) => {
    try {
      const caller = await resolveCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Rider or Shop Owner sign-in required to verify delivery.' });
        return;
      }
      const base = db.getOrderById(req.params.id, false);
      if (!base) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const authz = authorizeOrderAccess({ order: base, caller });
      if (!authz.allowed || (authz.actorRole === 'buyer' && !caller.isAdmin)) {
        res.status(403).json({
          error: 'Only the assigned rider, shop owner, or admin can verify delivery.',
        });
        return;
      }

      const otp = String(req.body?.otp ?? '').trim();
      const result = db.verifyDeliveryOtp({
        orderId: base.id,
        otpInput: otp,
        actorUid: caller.uid,
        actorRole: authz.actorRole === 'rider' ? 'rider' : caller.isAdmin ? 'admin' : 'merchant',
      });

      broadcastOrderEvent(result.order, 'order_updated');
      if (result.order.buyerUid) broadcastNotification(result.order.buyerUid);
      const merchant = db.getMerchantById(result.order.merchantId);
      if (merchant?.ownerUid) broadcastNotification(merchant.ownerUid);

      if (!result.valid) {
        res.status(result.lockedNow ? 423 : 400).json({
          error: result.message,
          locked: result.lockedNow,
          remainingAttempts: result.remainingAttempts,
          order: result.order,
          state: buildScopedState(caller),
        });
        return;
      }

      res.json({
        verified: true,
        message: result.message,
        order: result.order,
        state: buildScopedState(caller),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
    }
  };

  app.post('/api/orders/:id/verify-delivery-otp', otpVerifyLimiter, handleVerifyDeliveryOtp);
  app.post('/api/orders/:id/release-otp', otpVerifyLimiter, handleVerifyDeliveryOtp);

  app.post('/api/orders/:id/recover-otp', async (req, res) => {
    try {
      const caller = await resolveCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const base = db.getOrderById(req.params.id, false);
      if (!base) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const merchant = db.getMerchantById(base.merchantId);
      if (!caller.isAdmin && (!merchant || merchant.ownerUid !== caller.uid)) {
        res.status(403).json({ error: 'Only Admin or the owning Seller can recover delivery verification.' });
        return;
      }
      const action =
        req.body?.action === 'audited_confirm_delivery'
          ? 'audited_confirm_delivery'
          : 'reset_unlock';
      const updated = db.recoverOrderOtp({
        orderId: base.id,
        actorUid: caller.uid,
        actorRole: caller.isAdmin ? 'admin' : 'merchant',
        action,
        identityNote: String(req.body?.identityNote || ''),
      });
      broadcastOrderEvent(updated, 'order_updated');
      res.json({ order: updated, state: buildScopedState(caller) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Recovery failed.' });
    }
  });

  // Cash on Delivery Payment Collection Confirmation
  app.post('/api/orders/:id/record-payment', async (req, res) => {
    try {
      const caller = await resolveCaller(req);
      if (!caller) {
        res.status(401).json({ error: 'Rider or Shop Owner sign-in required.' });
        return;
      }
      const base = db.getOrderById(req.params.id, false);
      if (!base) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      const authz = authorizeOrderAccess({ order: base, caller });
      if (!authz.allowed || (authz.actorRole === 'buyer' && !caller.isAdmin)) {
        res.status(403).json({
          error: 'Only the assigned rider, shop owner, or admin can record COD payment received.',
        });
        return;
      }

      const amountCollectedUgx = Math.round(
        Number(req.body?.amountCollectedUgx ?? base.totalUgx)
      );
      const updated = db.recordCashPayment({
        orderId: base.id,
        actorUid: caller.uid,
        actorRole: authz.actorRole === 'rider' ? 'rider' : caller.isAdmin ? 'admin' : 'merchant',
        actorName: authz.actorName,
        amountCollectedUgx,
        method: 'Cash',
      });

      broadcastOrderEvent(updated, 'order_updated');
      if (updated.buyerUid) broadcastNotification(updated.buyerUid);
      const merchant = db.getMerchantById(updated.merchantId);
      if (merchant?.ownerUid) broadcastNotification(merchant.ownerUid);

      res.json({ order: updated, state: buildScopedState(caller) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not record payment.' });
    }
  });

  app.post('/api/orders/:id/confirm-receipt', async (req, res) => {
    const caller = await resolveCaller(req);
    const guestToken = getGuestTokenFromReq(req);
    const base = db.getOrderById(req.params.id, false);
    if (!base) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const authz = authorizeOrderAccess({ order: base, caller, guestToken });
    if (!authz.allowed || !authz.isBuyer) {
      res.status(403).json({ error: 'Only the order buyer can confirm receipt.' });
      return;
    }
    const updated = db.markBuyerConfirmedReceipt(base.id, caller?.uid);
    res.json({ order: db.getOrderById(updated.id, true) });
  });

  app.post('/api/orders/:id/review', async (req, res) => {
    const caller = await resolveCaller(req);
    const guestToken = getGuestTokenFromReq(req);
    const base = db.getOrderById(req.params.id, false);
    if (!base) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const authz = authorizeOrderAccess({ order: base, caller, guestToken });
    if (!authz.allowed || !authz.isBuyer) {
      res.status(403).json({ error: 'Only the verified order buyer can submit a review.' });
      return;
    }
    if (base.deliveryStatus !== 'Delivered') {
      res.status(400).json({ error: 'You can leave a review after delivery is completed.' });
      return;
    }
    const rating = Number(req.body?.rating || 5);
    const comment = String(req.body?.comment || '').trim();
    const productId = String(req.body?.productId || base.items[0]?.productId || '');
    if (!comment || comment.length < 3) {
      res.status(400).json({ error: 'Please write a short review comment.' });
      return;
    }
    const review = db.addReview({
      productId,
      orderId: base.id,
      merchantId: base.merchantId,
      buyerName: base.buyerName,
      rating,
      comment,
    });
    res.status(201).json({ review });
  });

  // 8. Private Persistent Buyer-Seller-Rider Order Chat
  app.get('/api/orders/:id/messages', async (req, res) => {
    const caller = await resolveCaller(req);
    const guestToken = getGuestTokenFromReq(req);
    const base = db.getOrderById(req.params.id, false);
    if (!base) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const authz = authorizeOrderAccess({ order: base, caller, guestToken });
    if (!authz.allowed) {
      res.status(403).json({ error: 'Private chat access denied.' });
      return;
    }
    res.json({ messages: db.listOrderMessages(base.id) });
  });

  app.post('/api/orders/:id/messages', async (req, res) => {
    const caller = await resolveCaller(req);
    const guestToken = getGuestTokenFromReq(req);
    const base = db.getOrderById(req.params.id, false);
    if (!base) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const authz = authorizeOrderAccess({ order: base, caller, guestToken });
    if (!authz.allowed) {
      res.status(403).json({ error: 'Private chat access denied.' });
      return;
    }
    const text = String(req.body?.message || '').trim();
    const imageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl : undefined;
    if (!text && !imageUrl) {
      res.status(400).json({ error: 'Message text or image is required.' });
      return;
    }
    const msg = db.createOrderMessage({
      orderId: base.id,
      senderUid: authz.actorUid,
      senderRole: authz.actorRole,
      senderName: authz.actorName,
      message: text || 'Sent an image attachment',
      imageUrl,
    });

    broadcastMessageEvent(base, msg);
    if (base.buyerUid) broadcastNotification(base.buyerUid);
    const merchant = db.getMerchantById(base.merchantId);
    if (merchant?.ownerUid) broadcastNotification(merchant.ownerUid);

    res.status(201).json({ message: msg });
  });

  app.post('/api/orders/:id/messages/read', async (req, res) => {
    const caller = await resolveCaller(req);
    const guestToken = getGuestTokenFromReq(req);
    const base = db.getOrderById(req.params.id, false);
    if (!base) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const authz = authorizeOrderAccess({ order: base, caller, guestToken });
    if (!authz.allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    db.markOrderMessagesRead(
      base.id,
      authz.isBuyer ? 'buyer' : authz.isRider ? 'rider' : 'merchant'
    );
    res.json({ ok: true });
  });

  // 9. Persistent Notifications
  app.get('/api/notifications', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    res.json({ notifications: db.listNotifications(caller.uid) });
  });

  app.patch('/api/notifications/read', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const id = typeof req.body?.id === 'string' ? req.body.id : undefined;
    db.markNotificationsRead(caller.uid, id);
    res.json({ notifications: db.listNotifications(caller.uid) });
  });

  // 10. Seller Analytics
  app.get('/api/merchants/:id/analytics', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const merchant = db.getMerchantById(req.params.id);
    if (!merchant || !canManageMerchant(caller, merchant)) {
      res.status(403).json({ error: 'You can only view analytics for your own shop.' });
      return;
    }
    const range = req.query.range === '7d' || req.query.range === 'all' ? req.query.range : '30d';
    res.json(db.getMerchantAnalytics(merchant.id, range));
  });

  // 11. Disputes & Admin Trust Center
  app.post('/api/disputes', async (req, res) => {
    const caller = await resolveCaller(req);
    const guestToken = getGuestTokenFromReq(req);
    const order = db.getOrderById(String(req.body?.orderId || ''), false);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const authz = authorizeOrderAccess({ order, caller, guestToken });
    if (!authz.allowed) {
      res.status(403).json({ error: 'Not authorized to open a dispute on this order.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'Please explain the issue (at least 5 characters).' });
      return;
    }
    const dispute = db.createDispute({
      orderId: order.id,
      merchantId: order.merchantId,
      openedByUid: authz.actorUid,
      openedByRole: authz.actorRole === 'admin' ? 'merchant' : authz.actorRole,
      openedByName: authz.actorName,
      reason,
    });
    res.status(201).json({ dispute });
  });

  app.get('/api/admin/overview', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Platform Admin privileges required.' });
      return;
    }
    res.json({
      merchants: db.listMerchants(),
      users: db.listUsers(),
      admins: db.listAdmins(),
      orders: db.listOrders(),
      products: db.listProducts(),
      reports: db.listProductReports(),
      disputes: db.listDisputes(),
      fraudSignals: db.listFraudSignals(),
      auditLog: db.listGlobalAudit(),
    });
  });

  app.patch('/api/merchants/:id/kyc', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Only verified platform Admins can update KYC.' });
      return;
    }
    const decision = req.body?.decision;
    if (decision !== 'verified' && decision !== 'rejected' && decision !== 'pending') {
      res.status(400).json({ error: 'Invalid KYC decision.' });
      return;
    }
    const target = db.getMerchantById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Merchant not found.' });
      return;
    }
    if (decision === 'verified' && !doesMerchantNinMatchMomo(target)) {
      db.appendGlobalAudit({
        actorRole: 'admin',
        action: 'KYC_APPROVAL_BLOCKED_NAME_MISMATCH',
        meta: { merchantId: target.id },
      });
      res.status(409).json({
        error: `Cannot grant Verified Badge: NIN name (${target.ownerFullName}) does not match account name (${target.momoRegisteredName}).`,
      });
      return;
    }
    const updated = db.updateMerchant(target.id, {
      kycStatus: decision,
      verifiedBadge: decision === 'verified',
    });
    db.appendGlobalAudit({
      actorRole: 'admin',
      action: `ADMIN_KYC_${decision.toUpperCase()}`,
      meta: { merchantId: target.id },
    });
    res.json({ merchant: updated, state: buildScopedState(caller) });
  });

  app.patch('/api/admin/shops/:id/suspend', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Admin privileges required.' });
      return;
    }
    const suspended = Boolean(req.body?.suspended);
    const updated = db.updateMerchant(req.params.id, { suspended });
    if (!updated) {
      res.status(404).json({ error: 'Shop not found.' });
      return;
    }
    db.appendGlobalAudit({
      actorRole: 'admin',
      action: suspended ? 'ADMIN_SUSPENDED_SHOP' : 'ADMIN_UNSUSPENDED_SHOP',
      meta: { merchantId: updated.id, shopName: updated.shopName },
    });
    res.json({ merchant: updated, state: buildScopedState(caller) });
  });

  app.patch('/api/admin/users/:uid/suspend', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Admin privileges required.' });
      return;
    }
    const suspended = Boolean(req.body?.suspended);
    const updated = db.updateUserProfile(req.params.uid, { suspended });
    if (!updated) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    db.appendGlobalAudit({
      actorRole: 'admin',
      action: suspended ? 'ADMIN_SUSPENDED_USER' : 'ADMIN_UNSUSPENDED_USER',
      meta: { targetUid: updated.uid, email: updated.email },
    });
    res.json({ user: updated });
  });

  app.post('/api/admin/admins', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Admin privileges required.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid Google email address is required.' });
      return;
    }
    const admin = db.addAdmin({
      email,
      displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
      addedByUid: caller.uid,
    });
    db.appendGlobalAudit({
      actorRole: 'admin',
      action: 'ADMIN_ROLE_GRANTED',
      meta: { email: admin.email },
    });
    res.status(201).json({ admin, admins: db.listAdmins() });
  });

  app.patch('/api/admin/reports/:id', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Admin privileges required.' });
      return;
    }
    const status = req.body?.status === 'dismissed' ? 'dismissed' : 'reviewed';
    db.resolveProductReport(req.params.id, status);
    res.json({ reports: db.listProductReports() });
  });

  app.patch('/api/disputes/:id/resolve', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Admin privileges required.' });
      return;
    }
    const status = req.body?.status === 'under_review' ? 'under_review' : 'resolved';
    const note = String(req.body?.note || 'Reviewed by Platform Trust Center');
    db.resolveDispute(req.params.id, status, note);
    res.json({ disputes: db.listDisputes() });
  });

  app.post('/api/orders/:id/resolve-dispute', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Only verified platform Admins can resolve order locks.' });
      return;
    }
    const resolution = req.body?.resolution;
    if (resolution !== 'unlock' && resolution !== 'refund') {
      res.status(400).json({ error: 'Resolution must be "unlock" or "refund".' });
      return;
    }
    const updated =
      resolution === 'unlock'
        ? db.recoverOrderOtp({
            orderId: req.params.id,
            actorUid: caller.uid,
            actorRole: 'admin',
            action: 'reset_unlock',
            identityNote: 'Unlocked and rotated OTP by Admin Trust Center',
          })
        : db.updateOrderLifecycle({
            orderId: req.params.id,
            actorUid: caller.uid,
            actorRole: 'admin',
            action: 'cancel',
            reason: 'Cancelled by Admin Trust Center dispute resolution',
          });
    res.json({ order: updated, state: buildScopedState(caller) });
  });

  app.patch('/api/fraud-signals/:id/resolve', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Admin privileges required.' });
      return;
    }
    db.resolveFraudSignal(req.params.id);
    db.appendGlobalAudit({
      actorRole: 'admin',
      action: 'FRAUD_SIGNAL_RESOLVED',
      meta: { signalId: req.params.id },
    });
    res.json({ state: buildScopedState(caller) });
  });

  app.patch('/api/buyers/:phone/flag', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Admin privileges required.' });
      return;
    }
    const phone = decodeURIComponent(req.params.phone);
    const trustTier = req.body?.trustTier;
    if (trustTier !== 'trusted' && trustTier !== 'watchlist' && trustTier !== 'flagged') {
      res.status(400).json({ error: 'Invalid trust tier.' });
      return;
    }
    const buyer = db.updateBuyerTrust(
      phone,
      trustTier,
      trustTier === 'flagged'
        ? 'Flagged by Trust Center'
        : trustTier === 'trusted'
        ? 'Cleared by Trust Center'
        : undefined
    );
    res.json({ buyer, state: buildScopedState(caller) });
  });

  // Preserve reset-demo safely (Admin only): re-imports seed items only if missing without wiping
  app.post('/api/reset-demo', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Only verified platform Admins can run demo sync.' });
      return;
    }
    const seed = createInitialSeedState();
    for (const m of seed.merchants) {
      if (!db.getMerchantById(m.id)) db.saveNewMerchant(m);
    }
    res.json({ state: buildScopedState(caller) });
  });

  // Admin-only MongoDB Atlas Status & On-Demand Sync
  app.post('/api/admin/db/sync-mongo', async (req, res) => {
    const caller = await resolveCaller(req);
    if (!caller || !caller.isAdmin) {
      res.status(403).json({ error: 'Only verified platform Admins can manage MongoDB sync.' });
      return;
    }
    const status = await mongoStore.syncAllTables();
    res.json({ status });
  });

  // Vite / Static Frontend Hosting
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Attach real WebSocket Server on the shared port 3000 HTTP Server
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (ws, req) => {
    const clientMeta: WsClientMeta = {
      ws,
      orderSubscriptions: new Set<string>(),
    };
    wsClients.add(clientMeta);

    try {
      const parsedUrl = new URL(req.url || '/ws', 'http://localhost');
      const token = parsedUrl.searchParams.get('token');
      const guestToken = parsedUrl.searchParams.get('guestToken');
      const orderId = parsedUrl.searchParams.get('orderId');

      if (token && adminAuth) {
        try {
          const decoded = await adminAuth.verifyIdToken(token);
          if (decoded.uid) {
            clientMeta.uid = decoded.uid;
          }
        } catch {
          // Invalid token remains unauthenticated
        }
      }

      if (orderId && guestToken) {
        const order = db.getOrderById(orderId, false);
        if (
          order &&
          verifyGuestOrderToken(order.id, order.buyerPhone, guestToken, db.secrets.guestTokenSecret)
        ) {
          clientMeta.orderSubscriptions.add(order.id);
        }
      }
    } catch {
      // Ignore query parse issues
    }

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as {
          type?: string;
          orderId?: string;
          guestToken?: string;
          token?: string;
        };
        if (msg.token && adminAuth) {
          try {
            const decoded = await adminAuth.verifyIdToken(msg.token);
            if (decoded.uid) clientMeta.uid = decoded.uid;
          } catch {
            // ignore
          }
        }
        if (msg.type === 'subscribe_order' && msg.orderId) {
          const order = db.getOrderById(msg.orderId, false);
          if (!order) return;
          const merchant = db.getMerchantById(order.merchantId);
          const isAuthParticipant =
            Boolean(clientMeta.uid) &&
            (clientMeta.uid === order.buyerUid ||
              clientMeta.uid === merchant?.ownerUid ||
              clientMeta.uid === order.assignedRiderUid ||
              (clientMeta.uid && db.getUserByUid(clientMeta.uid)?.role === 'admin'));
          const isGuestValid =
            Boolean(msg.guestToken) &&
            verifyGuestOrderToken(
              order.id,
              order.buyerPhone,
              msg.guestToken!,
              db.secrets.guestTokenSecret
            );
          if (isAuthParticipant || isGuestValid) {
            clientMeta.orderSubscriptions.add(order.id);
          }
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });

    ws.on('close', () => {
      wsClients.delete(clientMeta);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`DukaLink UG server & WebSocket running on http://0.0.0.0:${PORT}`);
  });

  const shutdown = async () => {
    await mongoStore.close();
    server.close(() => process.exit(0));
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

startServer();
