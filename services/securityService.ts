import crypto from 'node:crypto';
import type {
  AuditLogEntry,
  BuyerTrustProfile,
  FraudSignal,
  MerchantProfile,
  Order,
  Product,
} from '../src/types';

export const MAX_OTP_FAILED_ATTEMPTS = 5;
export const OTP_LOCKOUT_MINUTES = 15;
export const STARTER_DAILY_PAYOUT_CAP_UGX = 150000;
export const DEFAULT_FALLBACK_PRODUCT_IMAGE =
  '/src/assets/images/product_kampala_sneakers_1797442193974.jpg';

const MARKET_BASELINE_BY_CATEGORY: Record<string, number> = {
  footwear: 85000,
  sneakers: 85000,
  wearables: 120000,
  electronics: 250000,
  phones: 450000,
  fragrance: 65000,
  perfume: 65000,
  accessories: 55000,
  apparel: 90000,
  clothing: 80000,
};

export function createAuditEntry(params: {
  actorRole: AuditLogEntry['actorRole'];
  action: string;
  orderId?: string;
  meta?: Record<string, string | number | boolean>;
}): AuditLogEntry {
  return {
    id: `AUD-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    timestamp: new Date().toISOString(),
    actorRole: params.actorRole,
    action: params.action,
    orderId: params.orderId,
    meta: params.meta,
  };
}

export function appendAuditLog(
  currentLog: AuditLogEntry[] | undefined,
  entry: AuditLogEntry
): AuditLogEntry[] {
  const list = Array.isArray(currentLog) ? currentLog : [];
  return [entry, ...list].slice(0, 300);
}

/**
 * Checks whether a merchant's National ID legal name matches their Mobile Money registered name.
 */
export function doesMerchantNinMatchMomo(merchant: MerchantProfile): boolean {
  return (
    merchant.ownerFullName.trim().toUpperCase() ===
    merchant.momoRegisteredName.trim().toUpperCase()
  );
}

/**
 * Generates a cryptographically random 6-digit numeric OTP (100000-999999).
 */
export function generateNumericOtp6(): string {
  const n = crypto.randomInt(100000, 1000000);
  return String(n);
}

/**
 * Derives a 32-byte key from a hex or passphrase secret string.
 */
function deriveKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

export function hashOtp(otp: string, salt: string, secret: string): string {
  return crypto
    .createHmac('sha256', `${secret}:${salt}`)
    .update(otp.trim())
    .digest('hex');
}

export function verifyOtpHash(
  otpInput: string,
  salt: string,
  expectedHash: string,
  secret: string
): boolean {
  const clean = otpInput.trim();
  if (!/^\d{4,6}$/.test(clean)) return false;
  const candidate = hashOtp(clean, salt, secret);
  const a = Buffer.from(candidate, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * AES-256-GCM authenticated encryption so the DB never stores plaintext OTPs,
 * yet can reveal the 6-digit code strictly to the verified buyer when Out for Delivery.
 */
export function encryptOtpForBuyer(otp: string, secret: string): string {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(otp, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptOtpForBuyer(ciphertext: string, secret: string): string | undefined {
  try {
    const parts = ciphertext.split(':');
    if (parts.length !== 3) return undefined;
    const [ivHex, tagHex, encHex] = parts;
    const key = deriveKey(secret);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(encHex, 'hex')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    return undefined;
  }
}

export function signGuestOrderToken(
  orderId: string,
  buyerPhone: string,
  secret: string
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}:${buyerPhone.replace(/\s+/g, '')}`)
    .digest('hex');
}

export function verifyGuestOrderToken(
  orderId: string,
  buyerPhone: string,
  token: string,
  secret: string
): boolean {
  if (!token || typeof token !== 'string') return false;
  const expected = signGuestOrderToken(orderId, buyerPhone, secret);
  const a = Buffer.from(token.trim(), 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * SSRF-safe media URL sanitizer supporting local app assets/uploads and public HTTPS/HTTP URLs.
 */
export function sanitizeMediaUrl(
  raw: unknown,
  fallback = DEFAULT_FALLBACK_PRODUCT_IMAGE
): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val) return fallback;
  if (val.startsWith('/src/assets/') || val.startsWith('/uploads/')) {
    return val;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    const host = parsed.hostname.toLowerCase();
    // Block loopback, link-local metadata, and private RFC1918 networks
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('127.') ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return fallback;
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

export function slugifyProductTitle(title: string, suffix?: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const cleanBase = base || 'product';
  return suffix ? `${cleanBase}-${suffix}` : cleanBase;
}

/**
 * Evaluates whether an order's net funds can be released immediately upon OTP confirmation
 * (preserved for future Phase 2 Mobile Money / Escrow release).
 */
export function evaluatePayoutReleasePolicy(params: {
  merchant: MerchantProfile;
  order: Order;
  allOrders: Order[];
}): {
  canDisburseNow: boolean;
  payoutStatus: Order['payoutStatus'];
  holdReason?: string;
} {
  const { merchant, order, allOrders } = params;
  if (order.paymentMethod === 'COD') {
    return {
      canDisburseNow: false,
      payoutStatus: 'cod_seller_direct',
    };
  }

  const ninMatches = doesMerchantNinMatchMomo(merchant);

  if (merchant.kycStatus === 'verified' && !ninMatches) {
    return {
      canDisburseNow: false,
      payoutStatus: 'held_kyc_review',
      holdReason:
        'Payout blocked: Registered Mobile Money name does not match National ID (NIN) name.',
    };
  }

  if (merchant.kycStatus === 'rejected') {
    return {
      canDisburseNow: false,
      payoutStatus: 'held_kyc_review',
      holdReason: 'Payout held: Merchant KYC was rejected by Trust Center.',
    };
  }

  if (merchant.kycStatus !== 'verified') {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const disbursedTodayUgx = allOrders
      .filter(
        (o) =>
          o.merchantId === merchant.id &&
          o.payoutStatus === 'disbursed' &&
          (o.completedAt || o.createdAt).startsWith(todayPrefix)
      )
      .reduce((sum, o) => sum + o.sellerNetUgx, 0);

    if (disbursedTodayUgx + order.sellerNetUgx > STARTER_DAILY_PAYOUT_CAP_UGX) {
      return {
        canDisburseNow: false,
        payoutStatus: 'held_kyc_review',
        holdReason: `Starter seller daily payout cap (UGX ${STARTER_DAILY_PAYOUT_CAP_UGX.toLocaleString(
          'en-US'
        )}) exceeded. Remaining balance held in escrow until Verified KYC approval.`,
      };
    }

    return {
      canDisburseNow: false,
      payoutStatus: 'held_kyc_review',
      holdReason:
        'Starter seller funds held in escrow pending National ID & MoMo name verification.',
    };
  }

  return {
    canDisburseNow: true,
    payoutStatus: 'disbursed',
  };
}

/**
 * Legacy helper retained for compatibility; authoritative 6-digit OTP verification runs through SQLite hash verification.
 */
export function evaluateOtpAttempt(order: Order, otpInput: string): {
  valid: boolean;
  lockedNow: boolean;
  attemptsUsed: number;
  remainingAttempts: number;
  message: string;
} {
  if (order.status === 'dispute_locked' || (order.otpLockedUntil && new Date(order.otpLockedUntil) > new Date())) {
    return {
      valid: false,
      lockedNow: true,
      attemptsUsed: order.otpFailedAttempts ?? MAX_OTP_FAILED_ATTEMPTS,
      remainingAttempts: 0,
      message:
        'Delivery verification is temporarily locked after 5 failed code attempts. Contact Platform Support or wait for cooldown.',
    };
  }

  if (otpInput === order.deliveryOtp) {
    return {
      valid: true,
      lockedNow: false,
      attemptsUsed: order.otpFailedAttempts ?? 0,
      remainingAttempts: MAX_OTP_FAILED_ATTEMPTS - (order.otpFailedAttempts ?? 0),
      message: 'Delivery verification code confirmed.',
    };
  }

  const nextAttempts = (order.otpFailedAttempts ?? 0) + 1;
  const lockedNow = nextAttempts >= MAX_OTP_FAILED_ATTEMPTS;
  const remainingAttempts = Math.max(0, MAX_OTP_FAILED_ATTEMPTS - nextAttempts);

  return {
    valid: false,
    lockedNow,
    attemptsUsed: nextAttempts,
    remainingAttempts,
    message: lockedNow
      ? '5 failed code attempts reached. Order locked temporarily for Trust Center protection.'
      : `Invalid delivery code. ${remainingAttempts} attempt${
          remainingAttempts === 1 ? '' : 's'
        } remaining before temporary lockout.`,
  };
}

export function detectProductFraudSignals(params: {
  product: Product;
  existingProducts: Product[];
  merchant: MerchantProfile;
}): FraudSignal[] {
  const { product, existingProducts, merchant } = params;
  const signals: FraudSignal[] = [];
  const now = new Date().toISOString();
  const effectivePrice = product.discountPriceUgx && product.discountPriceUgx > 0
    ? product.discountPriceUgx
    : product.priceUgx;

  const catKey = product.category.trim().toLowerCase();
  const titleLower = product.title.toLowerCase();
  let baseline = MARKET_BASELINE_BY_CATEGORY[catKey];

  if (!baseline) {
    if (titleLower.includes('iphone') || titleLower.includes('samsung') || titleLower.includes('phone')) {
      baseline = 450000;
    } else if (titleLower.includes('watch') || titleLower.includes('airpod')) {
      baseline = 120000;
    } else if (titleLower.includes('sneaker') || titleLower.includes('shoe') || titleLower.includes('loafer')) {
      baseline = 85000;
    } else if (titleLower.includes('perfume') || titleLower.includes('oud')) {
      baseline = 65000;
    }
  }

  if (baseline && effectivePrice < baseline * 0.6) {
    const discountPct = Math.round((1 - effectivePrice / baseline) * 100);
    signals.push({
      id: `FRD-${Date.now()}-P`,
      merchantId: merchant.id,
      productId: product.id,
      signalType: 'PRICE_ANOMALY',
      severity: merchant.kycStatus !== 'verified' || discountPct >= 60 ? 'high' : 'medium',
      summary: `${merchant.shopName} listed "${product.title}" at UGX ${effectivePrice.toLocaleString(
        'en-US'
      )} (${discountPct}% below typical UGX ${baseline.toLocaleString('en-US')} market price).`,
      createdAt: now,
      resolved: false,
    });
  }

  const duplicateImageMatch = existingProducts.find(
    (p) =>
      p.id !== product.id &&
      p.imageUrl.trim() === product.imageUrl.trim() &&
      (p.merchantId !== product.merchantId ||
        p.title.trim().toLowerCase() !== product.title.trim().toLowerCase())
  );

  if (duplicateImageMatch) {
    signals.push({
      id: `FRD-${Date.now()}-I`,
      merchantId: merchant.id,
      productId: product.id,
      signalType: 'DUPLICATE_IMAGE',
      severity: merchant.kycStatus !== 'verified' ? 'high' : 'medium',
      summary: `"${product.title}" reuses the exact product image from "${duplicateImageMatch.title}" (${duplicateImageMatch.id}).`,
      createdAt: now,
      resolved: false,
    });
  }

  return signals;
}

export function isPodBlockedForBuyer(buyer: BuyerTrustProfile | undefined): boolean {
  if (!buyer) return false;
  return buyer.trustTier === 'flagged' || buyer.failedPodCount >= 3;
}
