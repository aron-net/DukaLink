import crypto from 'crypto';
import type { CollectionVerificationStatus, MobileNetwork } from '../src/types';

export interface MobileMoneyConfig {
  baseUrl: string;
  apiUser: string;
  apiKey: string;
  webhookSecret: string;
  isLiveConfigured: boolean;
}

export interface CollectionRequest {
  externalReference: string;
  msisdn: string;
  amountUgx: number;
  network: MobileNetwork;
  narrative: string;
}

export interface CollectionResult {
  externalReference: string;
  gatewayRef: string;
  msisdn: string;
  amountUgx: number;
  currency: 'UGX';
  status: CollectionVerificationStatus;
  mode: 'live' | 'sandbox';
  idempotentReplay: boolean;
}

export interface VerifyPaymentParams {
  externalReference: string;
  expectedAmountUgx: number;
  signatureHeaders?: Record<string, string | string[] | undefined>;
  rawBody?: string;
  gatewayStatusPayload?: {
    status?: string;
    currency?: string;
    amount?: number;
    transactionRef?: string;
  };
}

export interface VerifyPaymentResult {
  verified: boolean;
  status: CollectionVerificationStatus;
  currency: string;
  amountUgx: number;
  gatewayRef: string;
  mode: 'live' | 'sandbox';
  reason?: string;
}

export interface DisbursePayoutParams {
  orderId: string;
  merchantId: string;
  msisdn: string;
  netAmountUgx: number;
  platformCutUgx: number;
  otpVerified: boolean;
  kycStatus: 'verified' | 'pending' | 'rejected';
}

export interface DisbursePayoutResult {
  disbursed: boolean;
  payoutRef: string;
  msisdn: string;
  netAmountUgx: number;
  platformCutUgx: number;
  status: 'SUCCEEDED' | 'FAILED' | 'BLOCKED';
  mode: 'live' | 'sandbox';
  reason?: string;
}

// In-memory idempotency ledger keyed by externalReference so double-clicks never charge twice
const collectionIdempotencyStore = new Map<string, CollectionResult>();
const payoutIdempotencyStore = new Map<string, DisbursePayoutResult>();

const FIVE_MINUTES_MS = 5 * 60 * 1000;

export function getMobileMoneyConfig(): MobileMoneyConfig {
  const baseUrl = (process.env.MM_BASE_URL || '').trim();
  const apiUser = (process.env.MM_API_USER || '').trim();
  const apiKey = (process.env.MM_API_KEY || '').trim();
  const webhookSecret = (process.env.MM_WEBHOOK_SECRET || '').trim();

  const isLiveConfigured = Boolean(baseUrl && apiUser && apiKey);
  return {
    baseUrl,
    apiUser,
    apiKey,
    webhookSecret,
    isLiveConfigured,
  };
}

/**
 * Normalizes Ugandan phone numbers (`07...` or `+2567...`) into `2567XXXXXXXX`.
 */
export function normalizeUgandanMsisdn(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  let normalized = '';

  if (digits.startsWith('256') && digits.length === 12) {
    normalized = digits;
  } else if (digits.startsWith('0') && digits.length === 10) {
    normalized = `256${digits.slice(1)}`;
  } else if (digits.startsWith('7') && digits.length === 9) {
    normalized = `256${digits}`;
  } else {
    throw new Error(
      'Invalid Ugandan mobile number. Use format +256 7XX XXX XXX or 07XX XXX XXX.'
    );
  }

  if (!/^2567\d{8}$/.test(normalized)) {
    throw new Error('Mobile Money number must be a valid Ugandan 07X subscriber.');
  }
  return normalized;
}

export function formatMsisdnForDisplay(msisdn: string): string {
  const norm = normalizeUgandanMsisdn(msisdn);
  const local = norm.slice(3);
  return `+256 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6, 9)}`;
}

/**
 * Enforces integer UGX amounts with a minimum of UGX 500.
 */
export function assertValidUgxAmount(amount: unknown): number {
  const num = Number(amount);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    throw new Error('Payment amount must be a whole integer in UGX.');
  }
  if (num < 500) {
    throw new Error('Minimum Ugandan Mobile Money transaction is UGX 500.');
  }
  return num;
}

export function assertValidExternalReference(externalReference: string): string {
  const clean = String(externalReference || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(clean)) {
    throw new Error('Missing or invalid idempotency externalReference.');
  }
  return clean;
}

function getHeaderCaseInsensitive(
  headers: Record<string, string | string[] | undefined> | undefined,
  key: string
): string | undefined {
  if (!headers) return undefined;
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Initiates a Mobile Money collection with strict idempotency on externalReference.
 * Uses Ssentezo Wallet / Flutterwave Uganda style authenticated POST when configured,
 * and falls back safely to sandbox mode when API credentials are absent.
 */
export async function initiateCollection(req: CollectionRequest): Promise<CollectionResult> {
  const externalReference = assertValidExternalReference(req.externalReference);
  const msisdn = normalizeUgandanMsisdn(req.msisdn);
  const amountUgx = assertValidUgxAmount(req.amountUgx);

  const existing = collectionIdempotencyStore.get(externalReference);
  if (existing) {
    return { ...existing, idempotentReplay: true };
  }

  const config = getMobileMoneyConfig();
  const prefix = req.network === 'MTN_MOMO' ? 'MTN-UG' : 'AIR-UG';

  if (config.isLiveConfigured) {
    const authHeader = Buffer.from(`${config.apiUser}:${config.apiKey}`).toString('base64');
    const endpoint = `${config.baseUrl.replace(/\/+$/, '')}/collections`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${authHeader}`,
        'X-Idempotency-Key': externalReference,
      },
      body: JSON.stringify({
        externalReference,
        msisdn,
        amount: amountUgx,
        currency: 'UGX',
        channel: req.network === 'MTN_MOMO' ? 'MTN_UG' : 'AIRTEL_UG',
        narrative: req.narrative.slice(0, 120),
      }),
    });

    if (!response.ok) {
      throw new Error('Mobile Money gateway rejected the collection request.');
    }

    const payload = (await response.json()) as {
      transactionReference?: string;
      status?: string;
    };

    const mappedStatus: CollectionVerificationStatus =
      payload.status === 'SUCCEEDED' || payload.status === 'SUCCESSFUL'
        ? 'SUCCEEDED'
        : payload.status === 'FAILED'
        ? 'FAILED'
        : payload.status === 'PENDING'
        ? 'PENDING'
        : 'INDETERMINATE';

    const result: CollectionResult = {
      externalReference,
      gatewayRef: payload.transactionReference || `${prefix}-${Date.now().toString().slice(-7)}`,
      msisdn,
      amountUgx,
      currency: 'UGX',
      status: mappedStatus,
      mode: 'live',
      idempotentReplay: false,
    };
    collectionIdempotencyStore.set(externalReference, result);
    return result;
  }

  // Safe sandbox mode when live credentials are not configured
  const result: CollectionResult = {
    externalReference,
    gatewayRef: `${prefix}-${Math.floor(1000000 + Math.random() * 9000000)}`,
    msisdn,
    amountUgx,
    currency: 'UGX',
    status: 'SUCCEEDED',
    mode: 'sandbox',
    idempotentReplay: false,
  };

  collectionIdempotencyStore.set(externalReference, result);
  return result;
}

/**
 * Strictly verifies webhook signature + timestamp freshness (5 mins) + currency === "UGX"
 * + exact amount match + status === "SUCCEEDED". Ignores unverified redirects/callbacks.
 */
export async function verifyAndConfirmPayment({
  externalReference,
  expectedAmountUgx,
  signatureHeaders,
  rawBody,
  gatewayStatusPayload,
}: VerifyPaymentParams): Promise<VerifyPaymentResult> {
  const ref = assertValidExternalReference(externalReference);
  const expectedAmount = assertValidUgxAmount(expectedAmountUgx);
  const config = getMobileMoneyConfig();

  // 1. If signature headers or live webhook secret are present, validate timestamp & HMAC signature
  const timestampHeader =
    getHeaderCaseInsensitive(signatureHeaders, 'x-mm-timestamp') ||
    getHeaderCaseInsensitive(signatureHeaders, 'x-webhook-timestamp');

  const signatureHeader =
    getHeaderCaseInsensitive(signatureHeaders, 'x-mm-signature') ||
    getHeaderCaseInsensitive(signatureHeaders, 'verif-hash');

  if (config.webhookSecret) {
    if (!timestampHeader || !signatureHeader) {
      return {
        verified: false,
        status: 'INDETERMINATE',
        currency: 'UGX',
        amountUgx: 0,
        gatewayRef: ref,
        mode: config.isLiveConfigured ? 'live' : 'sandbox',
        reason: 'Missing webhook timestamp or HMAC signature headers.',
      };
    }

    const tsMs = Number(timestampHeader) > 1e12 ? Number(timestampHeader) : Number(timestampHeader) * 1000;
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > FIVE_MINUTES_MS) {
      return {
        verified: false,
        status: 'INDETERMINATE',
        currency: 'UGX',
        amountUgx: 0,
        gatewayRef: ref,
        mode: config.isLiveConfigured ? 'live' : 'sandbox',
        reason: 'Webhook timestamp expired (must be within 5 minutes).',
      };
    }

    const signedPayload = `${timestampHeader}.${rawBody ?? ''}`;
    const expectedHmac = crypto
      .createHmac('sha256', config.webhookSecret)
      .update(signedPayload)
      .digest('hex');

    if (!safeTimingEqual(signatureHeader, expectedHmac)) {
      return {
        verified: false,
        status: 'FAILED',
        currency: 'UGX',
        amountUgx: 0,
        gatewayRef: ref,
        mode: config.isLiveConfigured ? 'live' : 'sandbox',
        reason: 'Invalid Mobile Money webhook HMAC signature.',
      };
    }
  } else if (timestampHeader) {
    // Even in sandbox mode, if a caller supplies a timestamp header, enforce freshness
    const tsMs = Number(timestampHeader) > 1e12 ? Number(timestampHeader) : Number(timestampHeader) * 1000;
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > FIVE_MINUTES_MS) {
      return {
        verified: false,
        status: 'INDETERMINATE',
        currency: 'UGX',
        amountUgx: 0,
        gatewayRef: ref,
        mode: 'sandbox',
        reason: 'Stale callback timestamp rejected (> 5 minutes old).',
      };
    }
  }

  // 2. Fetch authoritative gateway state (live API or server-side sandbox record; never trust client redirects)
  let verifiedStatus: CollectionVerificationStatus = 'INDETERMINATE';
  let verifiedCurrency = 'UGX';
  let verifiedAmount = 0;
  let gatewayRef = ref;

  if (config.isLiveConfigured) {
    const authHeader = Buffer.from(`${config.apiUser}:${config.apiKey}`).toString('base64');
    const statusEndpoint = `${config.baseUrl.replace(/\/+$/, '')}/collections/${encodeURIComponent(ref)}`;
    const response = await fetch(statusEndpoint, {
      method: 'GET',
      headers: {
        Authorization: `Basic ${authHeader}`,
      },
    });
    if (!response.ok) {
      return {
        verified: false,
        status: 'INDETERMINATE',
        currency: 'UGX',
        amountUgx: 0,
        gatewayRef: ref,
        mode: 'live',
        reason: 'Unable to verify transaction status with Mobile Money gateway.',
      };
    }
    const payload = (await response.json()) as {
      status?: string;
      currency?: string;
      amount?: number;
      transactionReference?: string;
    };
    verifiedStatus =
      payload.status === 'SUCCEEDED' || payload.status === 'SUCCESSFUL'
        ? 'SUCCEEDED'
        : payload.status === 'FAILED'
        ? 'FAILED'
        : payload.status === 'PENDING'
        ? 'PENDING'
        : 'INDETERMINATE';
    verifiedCurrency = String(payload.currency || '').toUpperCase();
    verifiedAmount = Number(payload.amount || 0);
    gatewayRef = payload.transactionReference || ref;
  } else {
    const ledgerEntry = collectionIdempotencyStore.get(ref);
    if (gatewayStatusPayload && !ledgerEntry) {
      return {
        verified: false,
        status: 'INDETERMINATE',
        currency: String(gatewayStatusPayload.currency || ''),
        amountUgx: Number(gatewayStatusPayload.amount || 0),
        gatewayRef: ref,
        mode: 'sandbox',
        reason: 'Unrecognized externalReference; unverified callback ignored.',
      };
    }
    if (!ledgerEntry) {
      return {
        verified: false,
        status: 'INDETERMINATE',
        currency: 'UGX',
        amountUgx: 0,
        gatewayRef: ref,
        mode: 'sandbox',
        reason: 'Collection reference not found in server ledger.',
      };
    }
    verifiedStatus = gatewayStatusPayload?.status
      ? ((gatewayStatusPayload.status === 'SUCCEEDED' ||
        gatewayStatusPayload.status === 'FAILED' ||
        gatewayStatusPayload.status === 'PENDING'
          ? gatewayStatusPayload.status
          : 'INDETERMINATE') as CollectionVerificationStatus)
      : ledgerEntry.status;
    verifiedCurrency = gatewayStatusPayload?.currency
      ? String(gatewayStatusPayload.currency).toUpperCase()
      : ledgerEntry.currency;
    verifiedAmount =
      gatewayStatusPayload?.amount !== undefined
        ? Number(gatewayStatusPayload.amount)
        : ledgerEntry.amountUgx;
    gatewayRef = ledgerEntry.gatewayRef;
  }

  // 3. Enforce exact currency === 'UGX', exact amount match, and status === 'SUCCEEDED'
  if (verifiedCurrency !== 'UGX') {
    return {
      verified: false,
      status: 'FAILED',
      currency: verifiedCurrency,
      amountUgx: verifiedAmount,
      gatewayRef,
      mode: config.isLiveConfigured ? 'live' : 'sandbox',
      reason: `Currency mismatch: expected UGX, received ${verifiedCurrency || 'NONE'}.`,
    };
  }

  if (verifiedAmount !== expectedAmount) {
    return {
      verified: false,
      status: 'FAILED',
      currency: verifiedCurrency,
      amountUgx: verifiedAmount,
      gatewayRef,
      mode: config.isLiveConfigured ? 'live' : 'sandbox',
      reason: `Amount mismatch: expected UGX ${expectedAmount}, received UGX ${verifiedAmount}.`,
    };
  }

  if (verifiedStatus !== 'SUCCEEDED') {
    return {
      verified: false,
      status: verifiedStatus,
      currency: verifiedCurrency,
      amountUgx: verifiedAmount,
      gatewayRef,
      mode: config.isLiveConfigured ? 'live' : 'sandbox',
      reason: `Payment status is ${verifiedStatus}; escrow remains locked.`,
    };
  }

  return {
    verified: true,
    status: 'SUCCEEDED',
    currency: 'UGX',
    amountUgx: verifiedAmount,
    gatewayRef,
    mode: config.isLiveConfigured ? 'live' : 'sandbox',
  };
}

/**
 * Disburses seller net payout ONLY after verified delivery OTP and active KYC check.
 */
export async function disburseSellerPayout(
  params: DisbursePayoutParams
): Promise<DisbursePayoutResult> {
  const msisdn = normalizeUgandanMsisdn(params.msisdn);
  const netAmountUgx = assertValidUgxAmount(params.netAmountUgx);
  const platformCutUgx = Math.max(0, Math.round(params.platformCutUgx));

  if (!params.otpVerified) {
    return {
      disbursed: false,
      payoutRef: '',
      msisdn,
      netAmountUgx,
      platformCutUgx,
      status: 'BLOCKED',
      mode: getMobileMoneyConfig().isLiveConfigured ? 'live' : 'sandbox',
      reason: 'Delivery OTP confirmation is required before disbursing seller payout.',
    };
  }

  if (params.kycStatus !== 'verified') {
    return {
      disbursed: false,
      payoutRef: '',
      msisdn,
      netAmountUgx,
      platformCutUgx,
      status: 'BLOCKED',
      mode: getMobileMoneyConfig().isLiveConfigured ? 'live' : 'sandbox',
      reason: 'Merchant KYC must be verified before automatic Mobile Money disbursement.',
    };
  }

  const payoutKey = `PAYOUT-${params.orderId}`;
  const existing = payoutIdempotencyStore.get(payoutKey);
  if (existing) {
    return existing;
  }

  const config = getMobileMoneyConfig();
  if (config.isLiveConfigured) {
    const authHeader = Buffer.from(`${config.apiUser}:${config.apiKey}`).toString('base64');
    const endpoint = `${config.baseUrl.replace(/\/+$/, '')}/disbursements`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${authHeader}`,
        'X-Idempotency-Key': payoutKey,
      },
      body: JSON.stringify({
        externalReference: payoutKey,
        msisdn,
        amount: netAmountUgx,
        currency: 'UGX',
        narrative: `DukaLink UG escrow release for ${params.orderId}`,
      }),
    });

    if (!response.ok) {
      throw new Error('Mobile Money payout gateway could not complete disbursement.');
    }

    const payload = (await response.json()) as { transactionReference?: string };
    const liveResult: DisbursePayoutResult = {
      disbursed: true,
      payoutRef: payload.transactionReference || `PAY-${params.orderId}-${Date.now().toString().slice(-4)}`,
      msisdn,
      netAmountUgx,
      platformCutUgx,
      status: 'SUCCEEDED',
      mode: 'live',
    };
    payoutIdempotencyStore.set(payoutKey, liveResult);
    return liveResult;
  }

  const sandboxResult: DisbursePayoutResult = {
    disbursed: true,
    payoutRef: `DL-PAY-${params.orderId}-${Math.floor(1000 + Math.random() * 9000)}`,
    msisdn,
    netAmountUgx,
    platformCutUgx,
    status: 'SUCCEEDED',
    mode: 'sandbox',
  };
  payoutIdempotencyStore.set(payoutKey, sandboxResult);
  return sandboxResult;
}
