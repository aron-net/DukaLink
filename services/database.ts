import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createInitialSeedState,
  DELIVERY_ZONES,
  PLATFORM_FEE_RATE,
  ZONE_DEFAULT_COORDS,
} from '../src/data/seedData';
import type {
  AdminRecord,
  AnalyticsEvent,
  AuditLogEntry,
  BuyerTrustProfile,
  DeliveryCoords,
  DeliveryStatus,
  DeliveryZoneId,
  DisputeReport,
  FraudSignal,
  KycStatus,
  MerchantProfile,
  NotificationItem,
  Order,
  OrderAuditEntry,
  OrderItem,
  OrderLifecycleStatus,
  OrderMessage,
  PaymentStatus,
  PlatformState,
  Product,
  ProductReport,
  ProductReview,
  UserProfileRecord,
  UserRole,
} from '../src/types';
import {
  decryptOtpForBuyer,
  encryptOtpForBuyer,
  generateNumericOtp6,
  hashOtp,
  MAX_OTP_FAILED_ATTEMPTS,
  OTP_LOCKOUT_MINUTES,
  sanitizeMediaUrl,
  signGuestOrderToken,
  slugifyProductTitle,
  verifyOtpHash,
} from './securityService';

export interface DbSecrets {
  otpSecret: string;
  guestTokenSecret: string;
}

const DEFAULT_MERCHANT_DELIVERY_FEE = 5000;

function mapLegacyOrderAxes(legacyStatus: string, legacyStage?: string): {
  lifecycleStatus: OrderLifecycleStatus;
  deliveryStatus: DeliveryStatus;
  paymentStatus: PaymentStatus;
  paymentMethodCollected?: 'Cash' | 'Future_MoMo';
} {
  if (legacyStatus === 'completed') {
    return {
      lifecycleStatus: 'Completed',
      deliveryStatus: 'Delivered',
      paymentStatus: 'Paid',
      paymentMethodCollected: 'Future_MoMo',
    };
  }
  if (legacyStatus === 'failed_pod' || legacyStatus === 'cancelled') {
    return {
      lifecycleStatus: 'Cancelled',
      deliveryStatus: 'Cancelled',
      paymentStatus: 'Payment Pending',
    };
  }
  if (legacyStage === 'on_the_way') {
    return {
      lifecycleStatus: 'Out for Delivery',
      deliveryStatus: 'Out for Delivery',
      paymentStatus: 'Payment Pending',
    };
  }
  if (legacyStage === 'picked_up') {
    return {
      lifecycleStatus: 'Ready for Delivery',
      deliveryStatus: 'Ready for Delivery',
      paymentStatus: 'Payment Pending',
    };
  }
  return {
    lifecycleStatus: 'Pending',
    deliveryStatus: 'Pending',
    paymentStatus: 'Payment Pending',
  };
}

export class DukaDatabase {
  public readonly db: DatabaseSync;
  public secrets: DbSecrets;
  private readonly bootstrappedAdminEmails: Set<string>;
  private writeListener?: (tableName: string) => void;
  private suppressWriteTracking = false;

  constructor(options: {
    dataDir: string;
    legacyJsonPath: string;
    bootstrappedAdminEmails: string[];
  }) {
    if (!fs.existsSync(options.dataDir)) {
      fs.mkdirSync(options.dataDir, { recursive: true });
    }
    const sqlitePath = path.join(options.dataDir, 'dukalink.sqlite');
    this.db = new DatabaseSync(sqlitePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.bootstrappedAdminEmails = new Set(
      options.bootstrappedAdminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)
    );

    this.createSchema();
    this.installWriteTracker();
    this.secrets = this.ensureSecrets();
    this.ensureBootstrappedAdmins();
    this.runOneTimeMigration(options.legacyJsonPath);
  }

  private installWriteTracker(): void {
    const origPrepare = this.db.prepare.bind(this.db);
    this.db.prepare = ((sql: string) => {
      const stmt = origPrepare(sql);
      const match = sql.match(
        /^\s*(?:INSERT(?:\s+OR\s+(?:IGNORE|REPLACE))?\s+INTO|UPDATE|DELETE\s+FROM)\s+"?([a-zA-Z0-9_]+)"?/i
      );
      if (!match) return stmt;

      const tableName = match[1];
      const origRun = stmt.run.bind(stmt);
      stmt.run = ((...args: unknown[]) => {
        const result = origRun(...(args as Parameters<typeof origRun>));
        if (!this.suppressWriteTracking && result && Number(result.changes) > 0) {
          this.writeListener?.(tableName);
        }
        return result;
      }) as typeof stmt.run;

      return stmt;
    }) as typeof this.db.prepare;
  }

  public setWriteListener(listener?: (tableName: string) => void): void {
    this.writeListener = listener;
  }

  public async runWithWriteTrackingSuspended<T>(fn: () => Promise<T> | T): Promise<T> {
    const prev = this.suppressWriteTracking;
    this.suppressWriteTracking = true;
    try {
      return await fn();
    } finally {
      this.suppressWriteTracking = prev;
    }
  }

  public reloadSecretsFromStorage(): void {
    this.secrets = this.ensureSecrets();
  }

  private createSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS _server_secrets (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        uid TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'customer',
        phone TEXT,
        default_district TEXT,
        default_town_area TEXT,
        default_address TEXT,
        default_landmark TEXT,
        suspended INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admins (
        uid TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        added_by_uid TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS merchants (
        id TEXT PRIMARY KEY,
        shop_name TEXT NOT NULL,
        handle TEXT NOT NULL UNIQUE,
        location TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT,
        rating REAL NOT NULL DEFAULT 5.0,
        review_count INTEGER NOT NULL DEFAULT 0,
        tiktok_handle TEXT NOT NULL,
        whatsapp_number TEXT NOT NULL,
        phone TEXT,
        avatar_url TEXT NOT NULL,
        logo_url TEXT,
        cover_url TEXT,
        delivery_fee_ugx INTEGER NOT NULL DEFAULT 5000,
        delivery_areas TEXT,
        owner_full_name TEXT NOT NULL,
        nin TEXT NOT NULL,
        momo_registered_name TEXT NOT NULL,
        momo_number TEXT NOT NULL,
        kyc_status TEXT NOT NULL DEFAULT 'pending',
        kyc_submitted_at TEXT NOT NULL,
        verified_badge INTEGER NOT NULL DEFAULT 0,
        suspended INTEGER NOT NULL DEFAULT 0,
        owner_uid TEXT,
        owner_email TEXT
      );

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        merchant_id TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT,
        price_ugx INTEGER NOT NULL,
        discount_price_ugx INTEGER,
        variants_json TEXT NOT NULL,
        out_of_stock_variants_json TEXT,
        pinned_for_tiktok INTEGER NOT NULL DEFAULT 0,
        tiktok_video_title TEXT,
        delivery_rule TEXT NOT NULL DEFAULT 'buyer_pays',
        image_url TEXT NOT NULL,
        images_json TEXT,
        video_url TEXT,
        stock_quantity INTEGER NOT NULL DEFAULT 15,
        in_stock INTEGER NOT NULL DEFAULT 1,
        fraud_flags_json TEXT,
        views_count INTEGER NOT NULL DEFAULT 0,
        clicks_count INTEGER NOT NULL DEFAULT 0,
        whatsapp_shares_count INTEGER NOT NULL DEFAULT 0,
        social_shares_count INTEGER NOT NULL DEFAULT 0,
        enquiries_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (merchant_id) REFERENCES merchants(id)
      );

      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        order_number TEXT NOT NULL UNIQUE,
        merchant_id TEXT NOT NULL,
        buyer_uid TEXT,
        buyer_name TEXT NOT NULL,
        buyer_phone TEXT NOT NULL,
        district TEXT,
        town_area TEXT,
        delivery_address TEXT,
        delivery_instructions TEXT,
        delivery_zone_id TEXT NOT NULL,
        delivery_zone_label TEXT NOT NULL,
        delivery_landmark TEXT NOT NULL,
        delivery_lat REAL,
        delivery_lng REAL,
        delivery_stage TEXT NOT NULL DEFAULT 'awaiting_dispatch',
        delivery_mode TEXT NOT NULL DEFAULT 'rider',
        assigned_rider_uid TEXT,
        rider_name TEXT,
        rider_phone TEXT,
        items_json TEXT NOT NULL,
        subtotal_ugx INTEGER NOT NULL,
        base_delivery_fee_ugx INTEGER NOT NULL,
        buyer_delivery_fee_ugx INTEGER NOT NULL,
        delivery_fee_ugx INTEGER NOT NULL,
        seller_absorbed_delivery_ugx INTEGER NOT NULL DEFAULT 0,
        platform_fee_ugx INTEGER NOT NULL DEFAULT 0,
        seller_net_ugx INTEGER NOT NULL,
        total_ugx INTEGER NOT NULL,
        payment_method TEXT NOT NULL DEFAULT 'COD',
        payment_mode TEXT NOT NULL DEFAULT 'cod',
        network TEXT NOT NULL DEFAULT 'MTN_MOMO',
        amount_paid_upfront_ugx INTEGER NOT NULL DEFAULT 0,
        balance_due_on_delivery_ugx INTEGER NOT NULL DEFAULT 0,
        lifecycle_status TEXT NOT NULL DEFAULT 'Pending',
        delivery_status TEXT NOT NULL DEFAULT 'Pending',
        payment_status TEXT NOT NULL DEFAULT 'Payment Pending',
        rejection_reason TEXT,
        cancellation_reason TEXT,
        payment_collected_by TEXT,
        payment_collected_role TEXT,
        payment_collected_at TEXT,
        payment_method_collected TEXT,
        verified_delivery_at TEXT,
        verified_by_uid TEXT,
        verified_by_role TEXT,
        buyer_confirmed_receipt_at TEXT,
        status TEXT NOT NULL DEFAULT 'cod_pending',
        external_reference TEXT NOT NULL UNIQUE,
        payment_verification_status TEXT NOT NULL DEFAULT 'PENDING',
        payout_status TEXT NOT NULL DEFAULT 'cod_seller_direct',
        payout_ref TEXT,
        payout_hold_reason TEXT,
        momo_transaction_ref TEXT NOT NULL DEFAULT 'COD-ON-ARRIVAL',
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (merchant_id) REFERENCES merchants(id)
      );

      CREATE TABLE IF NOT EXISTS order_otp_security (
        order_id TEXT PRIMARY KEY,
        otp_hash TEXT NOT NULL,
        otp_salt TEXT NOT NULL,
        otp_ciphertext TEXT NOT NULL,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        lockout_until TEXT,
        last_attempt_at TEXT,
        invalidated_at TEXT,
        recovered_by_uid TEXT,
        recovery_note TEXT,
        verified_at TEXT,
        verified_by_uid TEXT,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS order_messages (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        sender_uid TEXT NOT NULL,
        sender_role TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        message TEXT NOT NULL,
        image_url TEXT,
        read_by_buyer INTEGER NOT NULL DEFAULT 0,
        read_by_seller INTEGER NOT NULL DEFAULT 0,
        read_by_rider INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS order_audit_history (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        actor_uid TEXT,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        previous_status TEXT,
        new_status TEXT,
        note TEXT,
        meta_json TEXT,
        FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        recipient_uid TEXT NOT NULL,
        recipient_role TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        type TEXT NOT NULL,
        related_order_id TEXT,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS analytics_events (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        merchant_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        source TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS product_reviews (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        merchant_id TEXT NOT NULL,
        buyer_name TEXT NOT NULL,
        rating INTEGER NOT NULL,
        comment TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS product_reports (
        id TEXT PRIMARY KEY,
        product_id TEXT NOT NULL,
        merchant_id TEXT NOT NULL,
        reporter_name TEXT NOT NULL,
        reporter_uid TEXT,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS disputes (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        merchant_id TEXT NOT NULL,
        opened_by_uid TEXT,
        opened_by_role TEXT NOT NULL,
        opened_by_name TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        resolution_note TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS buyer_profiles (
        phone TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        completed_orders INTEGER NOT NULL DEFAULT 0,
        failed_pod_count INTEGER NOT NULL DEFAULT 0,
        total_spent_ugx INTEGER NOT NULL DEFAULT 0,
        trust_tier TEXT NOT NULL DEFAULT 'trusted',
        last_order_at TEXT NOT NULL,
        note TEXT
      );

      CREATE TABLE IF NOT EXISTS fraud_signals (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        product_id TEXT,
        order_id TEXT,
        signal_type TEXT NOT NULL,
        severity TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL,
        resolved INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        order_id TEXT,
        meta_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_products_merchant ON products(merchant_id);
      CREATE INDEX IF NOT EXISTS idx_products_slug ON products(slug);
      CREATE INDEX IF NOT EXISTS idx_orders_merchant ON orders(merchant_id);
      CREATE INDEX IF NOT EXISTS idx_orders_buyer_uid ON orders(buyer_uid);
      CREATE INDEX IF NOT EXISTS idx_orders_rider_uid ON orders(assigned_rider_uid);
      CREATE INDEX IF NOT EXISTS idx_messages_order ON order_messages(order_id);
      CREATE INDEX IF NOT EXISTS idx_notifications_uid ON notifications(recipient_uid);
      CREATE INDEX IF NOT EXISTS idx_analytics_merchant_date ON analytics_events(merchant_id, created_at);
    `);
  }

  private ensureSecrets(): DbSecrets {
    const getOrCreate = (key: string, envVal?: string): string => {
      if (envVal && envVal.length >= 16) return envVal;
      const row = this.db
        .prepare('SELECT value FROM _server_secrets WHERE key = ?')
        .get(key) as { value: string } | undefined;
      if (row?.value) return row.value;
      const created = crypto.randomBytes(32).toString('hex');
      this.db
        .prepare('INSERT INTO _server_secrets (key, value) VALUES (?, ?)')
        .run(key, created);
      return created;
    };

    return {
      otpSecret: getOrCreate('otp_secret', process.env.OTP_SECRET),
      guestTokenSecret: getOrCreate('guest_token_secret', process.env.GUEST_TOKEN_SECRET),
    };
  }

  private ensureBootstrappedAdmins(): void {
    const now = new Date().toISOString();
    for (const email of this.bootstrappedAdminEmails) {
      const existing = this.db
        .prepare('SELECT uid FROM admins WHERE LOWER(email) = ?')
        .get(email.toLowerCase()) as { uid: string } | undefined;
      if (!existing) {
        this.db
          .prepare(
            'INSERT OR IGNORE INTO admins (uid, email, display_name, added_by_uid, created_at) VALUES (?, ?, ?, ?, ?)'
          )
          .run(`bootstrap:${email}`, email, email.split('@')[0] || 'Platform Admin', 'system', now);
      }
    }
  }

  private runOneTimeMigration(legacyJsonPath: string): void {
    const merchantCount = (
      this.db.prepare('SELECT COUNT(*) AS c FROM merchants').get() as { c: number }
    ).c;
    if (merchantCount > 0) return;

    const seed = createInitialSeedState();
    let legacy: Partial<PlatformState> | null = null;
    if (fs.existsSync(legacyJsonPath)) {
      try {
        legacy = JSON.parse(fs.readFileSync(legacyJsonPath, 'utf-8')) as Partial<PlatformState>;
      } catch {
        legacy = null;
      }
    }

    const existingMerchants = Array.isArray(legacy?.merchants) ? legacy.merchants : [];
    const existingMerchantIds = new Set(existingMerchants.map((m) => m.id));
    const merchants: MerchantProfile[] = [
      ...existingMerchants,
      ...seed.merchants.filter((m) => !existingMerchantIds.has(m.id)),
    ];

    const existingProducts = Array.isArray(legacy?.products) ? legacy.products : [];
    const existingProductIds = new Set(existingProducts.map((p) => p.id));
    const seedProductMap = new Map(seed.products.map((p) => [p.id, p]));
    const rawProducts = [
      ...existingProducts,
      ...seed.products.filter((p) => !existingProductIds.has(p.id)),
    ];

    const rawOrders =
      Array.isArray(legacy?.orders) && legacy.orders.length > 0 ? legacy.orders : seed.orders;
    const rawBuyers =
      Array.isArray(legacy?.buyerProfiles) && legacy.buyerProfiles.length > 0
        ? legacy.buyerProfiles
        : seed.buyerProfiles;
    const rawSignals =
      Array.isArray(legacy?.fraudSignals) && legacy.fraudSignals.length > 0
        ? legacy.fraudSignals
        : seed.fraudSignals;
    const rawAudit =
      Array.isArray(legacy?.auditLog) && legacy.auditLog.length > 0
        ? legacy.auditLog
        : seed.auditLog;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const insertMerchant = this.db.prepare(`
        INSERT INTO merchants (
          id, shop_name, handle, location, category, description, rating, review_count,
          tiktok_handle, whatsapp_number, phone, avatar_url, logo_url, cover_url,
          delivery_fee_ugx, delivery_areas, owner_full_name, nin, momo_registered_name,
          momo_number, kyc_status, kyc_submitted_at, verified_badge, suspended, owner_uid, owner_email
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const seenHandles = new Set<string>();
      for (const m of merchants) {
        let handle = (m.handle || slugifyProductTitle(m.shopName)).replace(/[^a-z0-9_-]/g, '');
        if (!handle || seenHandles.has(handle)) {
          handle = `${handle || 'shop'}${Math.floor(10 + Math.random() * 89)}`;
        }
        seenHandles.add(handle);

        insertMerchant.run(
          m.id,
          m.shopName,
          handle,
          m.location,
          m.category,
          m.description ||
            `${m.shopName} — Authentic ${m.category.toLowerCase()} in ${m.location}. Fast Kampala boda delivery with Cash on Delivery.`,
          m.rating ?? 4.8,
          m.reviewCount ?? 0,
          m.tiktokHandle || `@${handle}`,
          m.whatsappNumber,
          m.phone || m.whatsappNumber,
          sanitizeMediaUrl(m.avatarUrl),
          m.logoUrl || sanitizeMediaUrl(m.avatarUrl),
          m.coverUrl || sanitizeMediaUrl(m.avatarUrl),
          m.deliveryFeeUgx ?? DEFAULT_MERCHANT_DELIVERY_FEE,
          m.deliveryAreas || 'Kampala Central, Ntinda, Kira, Najjera, Entebbe, Mukono',
          m.ownerFullName,
          m.nin,
          m.momoRegisteredName,
          m.momoNumber,
          m.kycStatus || 'pending',
          m.kycSubmittedAt || new Date().toISOString(),
          m.verifiedBadge ? 1 : 0,
          m.suspended ? 1 : 0,
          m.ownerUid || null,
          m.ownerEmail || null
        );
      }

      const insertProduct = this.db.prepare(`
        INSERT INTO products (
          id, slug, merchant_id, title, category, description, price_ugx, discount_price_ugx,
          variants_json, out_of_stock_variants_json, pinned_for_tiktok, tiktok_video_title,
          delivery_rule, image_url, images_json, video_url, stock_quantity, in_stock,
          fraud_flags_json, views_count, clicks_count, whatsapp_shares_count, social_shares_count,
          enquiries_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const usedSlugs = new Set<string>();
      rawProducts.forEach((p, idx) => {
        const seedMatch = seedProductMap.get(p.id);
        let slug = p.slug || slugifyProductTitle(p.title);
        if (usedSlugs.has(slug)) {
          slug = `${slug}-${idx + 1}`;
        }
        usedSlugs.add(slug);

        const img = sanitizeMediaUrl(p.imageUrl);
        const images = Array.isArray(p.images) && p.images.length > 0 ? p.images : [img];
        const variants = Array.isArray(p.variants) && p.variants.length > 0 ? p.variants : seedMatch?.variants || ['Standard'];
        const oos = Array.isArray(p.outOfStockVariants)
          ? p.outOfStockVariants
          : seedMatch?.outOfStockVariants || [];
        const stockQty = typeof p.stockQuantity === 'number' ? p.stockQuantity : p.inStock === false ? 0 : 18;

        insertProduct.run(
          p.id,
          slug,
          p.merchantId,
          p.title,
          p.category,
          p.description ||
            `${p.title} — freshly stocked and ready for fast delivery across Kampala & surrounding districts. Pay Cash on Delivery only after inspecting your parcel.`,
          Math.round(Number(p.priceUgx)),
          p.discountPriceUgx ?? null,
          JSON.stringify(variants),
          JSON.stringify(oos),
          p.pinnedForTikTok || seedMatch?.pinnedForTikTok ? 1 : 0,
          p.tiktokVideoTitle || seedMatch?.tiktokVideoTitle || null,
          p.deliveryRule || 'buyer_pays',
          img,
          JSON.stringify(images),
          p.videoUrl || null,
          stockQty,
          p.inStock === false || stockQty <= 0 ? 0 : 1,
          p.fraudFlags ? JSON.stringify(p.fraudFlags) : null,
          p.viewsCount ?? 42 + idx * 7,
          p.clicksCount ?? 18 + idx * 3,
          p.whatsappSharesCount ?? 6 + (idx % 5),
          p.socialSharesCount ?? 9 + (idx % 6),
          p.enquiriesCount ?? 3 + (idx % 4),
          p.createdAt || new Date().toISOString()
        );
      });

      const insertOrder = this.db.prepare(`
        INSERT INTO orders (
          id, order_number, merchant_id, buyer_uid, buyer_name, buyer_phone,
          district, town_area, delivery_address, delivery_instructions,
          delivery_zone_id, delivery_zone_label, delivery_landmark, delivery_lat, delivery_lng,
          delivery_stage, delivery_mode, assigned_rider_uid, rider_name, rider_phone,
          items_json, subtotal_ugx, base_delivery_fee_ugx, buyer_delivery_fee_ugx, delivery_fee_ugx,
          seller_absorbed_delivery_ugx, platform_fee_ugx, seller_net_ugx, total_ugx,
          payment_method, payment_mode, network, amount_paid_upfront_ugx, balance_due_on_delivery_ugx,
          lifecycle_status, delivery_status, payment_status,
          rejection_reason, cancellation_reason, payment_collected_by, payment_collected_role,
          payment_collected_at, payment_method_collected, verified_delivery_at, verified_by_uid,
          verified_by_role, buyer_confirmed_receipt_at, status, external_reference,
          payment_verification_status, payout_status, payout_ref, payout_hold_reason,
          momo_transaction_ref, created_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertOtp = this.db.prepare(`
        INSERT INTO order_otp_security (
          order_id, otp_hash, otp_salt, otp_ciphertext, failed_attempts, lockout_until,
          verified_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      rawOrders.forEach((o, idx) => {
        const axes = mapLegacyOrderAxes(o.status, o.deliveryStage);
        const coords =
          o.deliveryCoords ||
          ZONE_DEFAULT_COORDS[o.deliveryZoneId as DeliveryZoneId] ||
          ZONE_DEFAULT_COORDS.kampala_central;
        const deliveryFee = o.deliveryFeeUgx ?? o.buyerDeliveryFeeUgx ?? 0;
        const totalUgx = o.totalUgx ?? o.subtotalUgx + deliveryFee;
        const rawOtp =
          typeof o.deliveryOtp === 'string' && /^\d{4,6}$/.test(o.deliveryOtp)
            ? o.deliveryOtp.padStart(6, '0')
            : generateNumericOtp6();
        const salt = crypto.randomBytes(16).toString('hex');
        const otpHash = hashOtp(rawOtp, salt, this.secrets.otpSecret);
        const otpCipher = encryptOtpForBuyer(rawOtp, this.secrets.otpSecret);

        insertOrder.run(
          o.id,
          o.orderNumber || o.id,
          o.merchantId,
          o.buyerUid || null,
          o.buyerName,
          o.buyerPhone,
          o.district || 'Kampala',
          o.townArea || o.deliveryZoneLabel,
          o.deliveryAddress || o.deliveryLandmark,
          o.deliveryInstructions || null,
          o.deliveryZoneId,
          o.deliveryZoneLabel,
          o.deliveryLandmark,
          coords.lat,
          coords.lng,
          o.deliveryStage || (axes.deliveryStatus === 'Delivered' ? 'delivered' : 'picked_up'),
          o.deliveryMode || 'rider',
          o.assignedRiderUid || null,
          o.riderName || null,
          o.riderPhone || null,
          JSON.stringify(o.items),
          o.subtotalUgx,
          o.baseDeliveryFeeUgx ?? deliveryFee,
          deliveryFee,
          deliveryFee,
          o.sellerAbsorbedDeliveryUgx ?? 0,
          o.platformFeeUgx ?? 0,
          o.sellerNetUgx ?? o.subtotalUgx,
          totalUgx,
          o.paymentMethod || 'COD',
          o.paymentMode || 'cod',
          o.network || 'MTN_MOMO',
          o.amountPaidUpfrontUgx ?? 0,
          o.balanceDueOnDeliveryUgx ?? totalUgx,
          axes.lifecycleStatus,
          axes.deliveryStatus,
          axes.paymentStatus,
          null,
          null,
          axes.paymentStatus === 'Paid' ? 'Seed Settlement' : null,
          axes.paymentStatus === 'Paid' ? 'merchant' : null,
          o.completedAt || null,
          axes.paymentMethodCollected || null,
          o.completedAt || null,
          null,
          null,
          null,
          o.status || 'cod_pending',
          o.externalReference || `DL-EXT-MIG-${idx + 1}`,
          o.paymentVerificationStatus || 'PENDING',
          o.payoutStatus || 'cod_seller_direct',
          o.payoutRef || null,
          o.payoutHoldReason || null,
          o.momoTransactionRef || 'COD-ON-ARRIVAL',
          o.createdAt,
          o.completedAt || null
        );

        insertOtp.run(
          o.id,
          otpHash,
          salt,
          otpCipher,
          o.otpFailedAttempts ?? 0,
          o.otpLockedAt ? new Date(Date.now() + OTP_LOCKOUT_MINUTES * 60000).toISOString() : null,
          axes.deliveryStatus === 'Delivered' ? o.completedAt || new Date().toISOString() : null
        );

        this.insertOrderAudit({
          orderId: o.id,
          actorRole: 'system',
          action: 'ORDER_IMPORTED_TO_SQLITE',
          newStatus: axes.lifecycleStatus,
          note: 'Migrated existing order into authoritative COD relational store.',
        });
      });

      const insertBuyer = this.db.prepare(`
        INSERT OR IGNORE INTO buyer_profiles (
          phone, name, completed_orders, failed_pod_count, total_spent_ugx, trust_tier, last_order_at, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const b of rawBuyers) {
        insertBuyer.run(
          b.phone,
          b.name,
          b.completedOrders ?? 0,
          b.failedPodCount ?? 0,
          b.totalSpentUgx ?? 0,
          b.trustTier || 'trusted',
          b.lastOrderAt || new Date().toISOString(),
          b.note || null
        );
      }

      const insertSignal = this.db.prepare(`
        INSERT OR IGNORE INTO fraud_signals (
          id, merchant_id, product_id, order_id, signal_type, severity, summary, created_at, resolved
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const s of rawSignals) {
        insertSignal.run(
          s.id,
          s.merchantId,
          s.productId || null,
          s.orderId || null,
          s.signalType,
          s.severity,
          s.summary,
          s.createdAt,
          s.resolved ? 1 : 0
        );
      }

      const insertAudit = this.db.prepare(`
        INSERT OR IGNORE INTO audit_log (id, timestamp, actor_role, action, order_id, meta_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const a of rawAudit) {
        insertAudit.run(
          a.id,
          a.timestamp,
          a.actorRole,
          a.action,
          a.orderId || null,
          a.meta ? JSON.stringify(a.meta) : null
        );
      }

      // Seed initial welcome conversation on DL-8401
      const firstOrderExists = this.db
        .prepare("SELECT id FROM orders WHERE id = 'DL-8401'")
        .get();
      if (firstOrderExists) {
        this.db
          .prepare(`
            INSERT OR IGNORE INTO order_messages (
              id, order_id, sender_uid, sender_role, sender_name, message, read_by_buyer, read_by_seller, read_by_rider, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            'MSG-SEED-8401-1',
            'DL-8401',
            'merchant-kampala-kicks',
            'merchant',
            'Kampala Kicks & Apparel',
            'Hello Nambatya! Your EU 42 sneakers have been dispatched with SafeBoda rider Musa. Please inspect them on arrival and share your 6-digit delivery code only after receiving them.',
            0,
            1,
            1,
            '2026-12-16T07:50:00Z'
          );
      }

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    // Archive legacy JSON file so split-brain persistence cannot happen
    if (fs.existsSync(legacyJsonPath)) {
      try {
        const bakPath = legacyJsonPath.replace(/\.json$/, '.migrated.bak.json');
        if (!fs.existsSync(bakPath)) {
          fs.renameSync(legacyJsonPath, bakPath);
        }
      } catch {
        // Non-fatal backup rename failure
      }
    }
  }

  public isAdminEmailOrUid(uid: string, email: string): boolean {
    const cleanEmail = email.trim().toLowerCase();
    if (this.bootstrappedAdminEmails.has(cleanEmail)) return true;
    const row = this.db
      .prepare('SELECT uid FROM admins WHERE uid = ? OR LOWER(email) = ?')
      .get(uid, cleanEmail) as { uid: string } | undefined;
    return Boolean(row);
  }

  public listAdmins(): AdminRecord[] {
    const rows = this.db
      .prepare('SELECT uid, email, display_name, added_by_uid, created_at FROM admins ORDER BY created_at DESC')
      .all() as Array<{
      uid: string;
      email: string;
      display_name: string;
      added_by_uid: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      uid: r.uid,
      email: r.email,
      displayName: r.display_name,
      addedByUid: r.added_by_uid || undefined,
      createdAt: r.created_at,
    }));
  }

  public addAdmin(params: { email: string; displayName?: string; uid?: string; addedByUid: string }): AdminRecord {
    const cleanEmail = params.email.trim().toLowerCase();
    const now = new Date().toISOString();
    const matchedUser = this.db
      .prepare('SELECT uid, display_name FROM users WHERE LOWER(email) = ?')
      .get(cleanEmail) as { uid: string; display_name: string } | undefined;
    const targetUid = params.uid || matchedUser?.uid || `pending:${cleanEmail}`;
    const displayName =
      params.displayName?.trim() || matchedUser?.display_name || cleanEmail.split('@')[0];

    this.db
      .prepare(`
        INSERT INTO admins (uid, email, display_name, added_by_uid, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET
          uid = COALESCE(excluded.uid, admins.uid),
          display_name = excluded.display_name
      `)
      .run(targetUid, cleanEmail, displayName, params.addedByUid, now);

    if (matchedUser?.uid) {
      this.db
        .prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE uid = ?")
        .run(now, matchedUser.uid);
    }

    return {
      uid: targetUid,
      email: cleanEmail,
      displayName,
      addedByUid: params.addedByUid,
      createdAt: now,
    };
  }

  public upsertUser(params: {
    uid: string;
    email: string;
    displayName: string;
    role?: UserRole;
  }): UserProfileRecord {
    const now = new Date().toISOString();
    const cleanEmail = params.email.trim().toLowerCase();
    const isAdmin = this.isAdminEmailOrUid(params.uid, cleanEmail);

    // Sync real Firebase UID onto any pre-invited admin record by email
    if (isAdmin) {
      this.db
        .prepare('UPDATE admins SET uid = ? WHERE LOWER(email) = ? AND uid != ?')
        .run(params.uid, cleanEmail, params.uid);
    }

    const existing = this.getUserByUid(params.uid);
    const resolvedRole: UserRole = isAdmin
      ? 'admin'
      : params.role || existing?.role || 'customer';

    if (!existing) {
      this.db
        .prepare(`
          INSERT INTO users (uid, email, display_name, role, suspended, created_at, updated_at)
          VALUES (?, ?, ?, ?, 0, ?, ?)
        `)
        .run(params.uid, cleanEmail, params.displayName, resolvedRole, now, now);
    } else {
      this.db
        .prepare(`
          UPDATE users
          SET email = ?, display_name = ?, role = ?, updated_at = ?
          WHERE uid = ?
        `)
        .run(cleanEmail, params.displayName, resolvedRole, now, params.uid);
    }

    return this.getUserByUid(params.uid)!;
  }

  public getUserByUid(uid: string): UserProfileRecord | null {
    const r = this.db
      .prepare('SELECT * FROM users WHERE uid = ?')
      .get(uid) as Record<string, unknown> | undefined;
    if (!r) return null;
    return this.mapUserRow(r);
  }

  public listUsers(): UserProfileRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM users ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapUserRow(r));
  }

  public updateUserProfile(
    uid: string,
    patch: Partial<{
      role: UserRole;
      displayName: string;
      phone: string;
      defaultDistrict: string;
      defaultTownArea: string;
      defaultAddress: string;
      defaultLandmark: string;
      suspended: boolean;
    }>
  ): UserProfileRecord | null {
    const existing = this.getUserByUid(uid);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextRole =
      existing.role === 'admin' && patch.role !== 'admin' ? 'admin' : patch.role || existing.role;

    this.db
      .prepare(`
        UPDATE users SET
          role = ?, display_name = ?, phone = ?, default_district = ?,
          default_town_area = ?, default_address = ?, default_landmark = ?,
          suspended = ?, updated_at = ?
        WHERE uid = ?
      `)
      .run(
        nextRole,
        patch.displayName ?? existing.displayName,
        patch.phone ?? existing.phone ?? null,
        patch.defaultDistrict ?? existing.defaultDistrict ?? null,
        patch.defaultTownArea ?? existing.defaultTownArea ?? null,
        patch.defaultAddress ?? existing.defaultAddress ?? null,
        patch.defaultLandmark ?? existing.defaultLandmark ?? null,
        typeof patch.suspended === 'boolean' ? (patch.suspended ? 1 : 0) : existing.suspended ? 1 : 0,
        now,
        uid
      );
    return this.getUserByUid(uid);
  }

  private mapUserRow(r: Record<string, unknown>): UserProfileRecord {
    return {
      uid: String(r.uid),
      email: String(r.email),
      displayName: String(r.display_name),
      role: String(r.role) as UserRole,
      phone: r.phone ? String(r.phone) : undefined,
      defaultDistrict: r.default_district ? String(r.default_district) : undefined,
      defaultTownArea: r.default_town_area ? String(r.default_town_area) : undefined,
      defaultAddress: r.default_address ? String(r.default_address) : undefined,
      defaultLandmark: r.default_landmark ? String(r.default_landmark) : undefined,
      suspended: Boolean(r.suspended),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public listMerchants(): MerchantProfile[] {
    const rows = this.db
      .prepare('SELECT * FROM merchants ORDER BY verified_badge DESC, shop_name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMerchantRow(r));
  }

  public getMerchantById(id: string): MerchantProfile | null {
    const r = this.db
      .prepare('SELECT * FROM merchants WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return r ? this.mapMerchantRow(r) : null;
  }

  public getMerchantByHandle(handle: string): MerchantProfile | null {
    const r = this.db
      .prepare('SELECT * FROM merchants WHERE LOWER(handle) = ?')
      .get(handle.trim().toLowerCase()) as Record<string, unknown> | undefined;
    return r ? this.mapMerchantRow(r) : null;
  }

  private mapMerchantRow(r: Record<string, unknown>): MerchantProfile {
    return {
      id: String(r.id),
      shopName: String(r.shop_name),
      handle: String(r.handle),
      location: String(r.location),
      category: String(r.category),
      description: r.description ? String(r.description) : undefined,
      rating: Number(r.rating ?? 4.8),
      reviewCount: Number(r.review_count ?? 0),
      tiktokHandle: String(r.tiktok_handle),
      whatsappNumber: String(r.whatsapp_number),
      phone: r.phone ? String(r.phone) : undefined,
      avatarUrl: String(r.avatar_url),
      logoUrl: r.logo_url ? String(r.logo_url) : undefined,
      coverUrl: r.cover_url ? String(r.cover_url) : undefined,
      deliveryFeeUgx: Number(r.delivery_fee_ugx ?? DEFAULT_MERCHANT_DELIVERY_FEE),
      deliveryAreas: r.delivery_areas ? String(r.delivery_areas) : undefined,
      ownerFullName: String(r.owner_full_name),
      nin: String(r.nin),
      momoRegisteredName: String(r.momo_registered_name),
      momoNumber: String(r.momo_number),
      kycStatus: String(r.kyc_status) as KycStatus,
      kycSubmittedAt: String(r.kyc_submitted_at),
      verifiedBadge: Boolean(r.verified_badge),
      suspended: Boolean(r.suspended),
      ownerUid: r.owner_uid ? String(r.owner_uid) : undefined,
      ownerEmail: r.owner_email ? String(r.owner_email) : undefined,
    };
  }

  public saveNewMerchant(m: MerchantProfile): MerchantProfile {
    let uniqueHandle = m.handle;
    if (this.getMerchantByHandle(uniqueHandle)) {
      uniqueHandle = `${uniqueHandle}${Date.now().toString().slice(-3)}`;
    }
    const finalM = { ...m, handle: uniqueHandle };
    this.db
      .prepare(`
        INSERT INTO merchants (
          id, shop_name, handle, location, category, description, rating, review_count,
          tiktok_handle, whatsapp_number, phone, avatar_url, logo_url, cover_url,
          delivery_fee_ugx, delivery_areas, owner_full_name, nin, momo_registered_name,
          momo_number, kyc_status, kyc_submitted_at, verified_badge, suspended, owner_uid, owner_email
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        finalM.id,
        finalM.shopName,
        finalM.handle,
        finalM.location,
        finalM.category,
        finalM.description || null,
        finalM.rating,
        finalM.reviewCount,
        finalM.tiktokHandle,
        finalM.whatsappNumber,
        finalM.phone || finalM.whatsappNumber,
        finalM.avatarUrl,
        finalM.logoUrl || finalM.avatarUrl,
        finalM.coverUrl || finalM.avatarUrl,
        finalM.deliveryFeeUgx ?? DEFAULT_MERCHANT_DELIVERY_FEE,
        finalM.deliveryAreas || 'Kampala, Wakiso, Entebbe & Mukono',
        finalM.ownerFullName,
        finalM.nin,
        finalM.momoRegisteredName,
        finalM.momoNumber,
        finalM.kycStatus,
        finalM.kycSubmittedAt,
        finalM.verifiedBadge ? 1 : 0,
        finalM.suspended ? 1 : 0,
        finalM.ownerUid || null,
        finalM.ownerEmail || null
      );
    return this.getMerchantById(finalM.id)!;
  }

  public updateMerchant(id: string, patch: Partial<MerchantProfile>): MerchantProfile | null {
    const existing = this.getMerchantById(id);
    if (!existing) return null;
    const next: MerchantProfile = { ...existing, ...patch };
    this.db
      .prepare(`
        UPDATE merchants SET
          shop_name = ?, handle = ?, location = ?, category = ?, description = ?,
          rating = ?, review_count = ?, tiktok_handle = ?, whatsapp_number = ?, phone = ?,
          avatar_url = ?, logo_url = ?, cover_url = ?, delivery_fee_ugx = ?, delivery_areas = ?,
          kyc_status = ?, verified_badge = ?, suspended = ?, owner_uid = ?, owner_email = ?
        WHERE id = ?
      `)
      .run(
        next.shopName,
        next.handle,
        next.location,
        next.category,
        next.description || null,
        next.rating,
        next.reviewCount,
        next.tiktokHandle,
        next.whatsappNumber,
        next.phone || next.whatsappNumber,
        next.avatarUrl,
        next.logoUrl || next.avatarUrl,
        next.coverUrl || next.avatarUrl,
        next.deliveryFeeUgx ?? DEFAULT_MERCHANT_DELIVERY_FEE,
        next.deliveryAreas || null,
        next.kycStatus,
        next.verifiedBadge ? 1 : 0,
        next.suspended ? 1 : 0,
        next.ownerUid || null,
        next.ownerEmail || null,
        id
      );
    return this.getMerchantById(id);
  }

  public listProducts(): Product[] {
    const rows = this.db
      .prepare('SELECT * FROM products ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProductRow(r));
  }

  public getProductByIdOrSlug(idOrSlug: string): Product | null {
    const r = this.db
      .prepare('SELECT * FROM products WHERE id = ? OR LOWER(slug) = ?')
      .get(idOrSlug, idOrSlug.trim().toLowerCase()) as Record<string, unknown> | undefined;
    return r ? this.mapProductRow(r) : null;
  }

  private mapProductRow(r: Record<string, unknown>): Product {
    const parseJson = <T>(raw: unknown, fallback: T): T => {
      if (typeof raw !== 'string' || !raw) return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    };
    const img = String(r.image_url);
    const images = parseJson<string[]>(r.images_json, [img]);
    return {
      id: String(r.id),
      slug: String(r.slug),
      merchantId: String(r.merchant_id),
      title: String(r.title),
      category: String(r.category),
      description: r.description ? String(r.description) : undefined,
      priceUgx: Number(r.price_ugx),
      discountPriceUgx: r.discount_price_ugx ? Number(r.discount_price_ugx) : undefined,
      variants: parseJson<string[]>(r.variants_json, ['Standard']),
      outOfStockVariants: parseJson<string[]>(r.out_of_stock_variants_json, []),
      pinnedForTikTok: Boolean(r.pinned_for_tiktok),
      tiktokVideoTitle: r.tiktok_video_title ? String(r.tiktok_video_title) : undefined,
      deliveryRule: String(r.delivery_rule) as Product['deliveryRule'],
      imageUrl: img,
      images: images.length > 0 ? images : [img],
      videoUrl: r.video_url ? String(r.video_url) : undefined,
      stockQuantity: Number(r.stock_quantity ?? 0),
      inStock: Boolean(r.in_stock),
      fraudFlags: parseJson<string[] | undefined>(r.fraud_flags_json, undefined),
      viewsCount: Number(r.views_count ?? 0),
      clicksCount: Number(r.clicks_count ?? 0),
      whatsappSharesCount: Number(r.whatsapp_shares_count ?? 0),
      socialSharesCount: Number(r.social_shares_count ?? 0),
      enquiriesCount: Number(r.enquiries_count ?? 0),
      createdAt: String(r.created_at),
    };
  }

  public createProduct(p: Omit<Product, 'slug'> & { slug?: string }): Product {
    let slug = p.slug || slugifyProductTitle(p.title);
    if (this.getProductByIdOrSlug(slug)) {
      slug = slugifyProductTitle(p.title, Date.now().toString().slice(-4));
    }
    const img = sanitizeMediaUrl(p.imageUrl);
    const images = Array.isArray(p.images) && p.images.length > 0
      ? p.images.map((i) => sanitizeMediaUrl(i))
      : [img];

    this.db
      .prepare(`
        INSERT INTO products (
          id, slug, merchant_id, title, category, description, price_ugx, discount_price_ugx,
          variants_json, out_of_stock_variants_json, pinned_for_tiktok, tiktok_video_title,
          delivery_rule, image_url, images_json, video_url, stock_quantity, in_stock,
          fraud_flags_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        p.id,
        slug,
        p.merchantId,
        p.title,
        p.category,
        p.description || null,
        Math.round(p.priceUgx),
        p.discountPriceUgx ? Math.round(p.discountPriceUgx) : null,
        JSON.stringify(p.variants),
        JSON.stringify(p.outOfStockVariants || []),
        p.pinnedForTikTok ? 1 : 0,
        p.tiktokVideoTitle || null,
        p.deliveryRule,
        images[0],
        JSON.stringify(images),
        p.videoUrl || null,
        Math.max(0, Math.round(p.stockQuantity)),
        p.inStock && p.stockQuantity > 0 ? 1 : 0,
        p.fraudFlags ? JSON.stringify(p.fraudFlags) : null,
        p.createdAt
      );
    return this.getProductByIdOrSlug(p.id)!;
  }

  public updateProduct(id: string, patch: Partial<Product>): Product | null {
    const existing = this.getProductByIdOrSlug(id);
    if (!existing) return null;

    if (patch.pinnedForTikTok === true) {
      this.db
        .prepare('UPDATE products SET pinned_for_tiktok = 0 WHERE merchant_id = ? AND id != ?')
        .run(existing.merchantId, existing.id);
    }

    const nextStock =
      typeof patch.stockQuantity === 'number'
        ? Math.max(0, Math.round(patch.stockQuantity))
        : existing.stockQuantity;
    const nextInStock =
      typeof patch.inStock === 'boolean' ? patch.inStock : nextStock > 0;
    const nextImages =
      Array.isArray(patch.images) && patch.images.length > 0
        ? patch.images.map((u) => sanitizeMediaUrl(u))
        : patch.imageUrl
        ? [sanitizeMediaUrl(patch.imageUrl)]
        : existing.images || [existing.imageUrl];

    this.db
      .prepare(`
        UPDATE products SET
          title = ?, category = ?, description = ?, price_ugx = ?, discount_price_ugx = ?,
          variants_json = ?, out_of_stock_variants_json = ?, pinned_for_tiktok = ?,
          tiktok_video_title = ?, delivery_rule = ?, image_url = ?, images_json = ?,
          video_url = ?, stock_quantity = ?, in_stock = ?
        WHERE id = ?
      `)
      .run(
        patch.title ? patch.title.trim().slice(0, 120) : existing.title,
        patch.category ? patch.category.trim().slice(0, 60) : existing.category,
        patch.description !== undefined ? patch.description : existing.description || null,
        typeof patch.priceUgx === 'number' ? Math.round(patch.priceUgx) : existing.priceUgx,
        patch.discountPriceUgx !== undefined
          ? patch.discountPriceUgx && patch.discountPriceUgx > 0
            ? Math.round(patch.discountPriceUgx)
            : null
          : existing.discountPriceUgx ?? null,
        JSON.stringify(patch.variants ?? existing.variants),
        JSON.stringify(patch.outOfStockVariants ?? existing.outOfStockVariants ?? []),
        typeof patch.pinnedForTikTok === 'boolean'
          ? patch.pinnedForTikTok
            ? 1
            : 0
          : existing.pinnedForTikTok
          ? 1
          : 0,
        patch.tiktokVideoTitle !== undefined
          ? patch.tiktokVideoTitle
          : existing.tiktokVideoTitle || null,
        patch.deliveryRule ?? existing.deliveryRule,
        nextImages[0],
        JSON.stringify(nextImages),
        patch.videoUrl !== undefined ? patch.videoUrl : existing.videoUrl || null,
        nextStock,
        nextInStock ? 1 : 0,
        existing.id
      );

    return this.getProductByIdOrSlug(existing.id);
  }

  public deleteProduct(id: string): boolean {
    const info = this.db.prepare('DELETE FROM products WHERE id = ?').run(id);
    return info.changes > 0;
  }

  public listOrders(options?: {
    merchantIds?: string[];
    buyerUid?: string;
    riderUid?: string;
    includeBuyerOtpForOrderIds?: Set<string>;
    includeAllBuyerOtp?: boolean;
  }): Order[] {
    let query = `
      SELECT o.*, s.failed_attempts AS otp_failed_attempts, s.lockout_until AS otp_lockout_until,
             s.otp_ciphertext AS otp_ciphertext, s.invalidated_at AS otp_invalidated_at,
             s.verified_at AS otp_verified_at
      FROM orders o
      LEFT JOIN order_otp_security s ON o.id = s.order_id
    `;
    const conditions: string[] = [];
    const args: Array<string> = [];

    if (options?.merchantIds && options.merchantIds.length > 0) {
      conditions.push(`o.merchant_id IN (${options.merchantIds.map(() => '?').join(',')})`);
      args.push(...options.merchantIds);
    }
    if (options?.buyerUid) {
      conditions.push('o.buyer_uid = ?');
      args.push(options.buyerUid);
    }
    if (options?.riderUid) {
      conditions.push('o.assigned_rider_uid = ?');
      args.push(options.riderUid);
    }
    if (conditions.length > 0) {
      query += ' WHERE ' + conditions.join(' OR ');
    }
    query += ' ORDER BY o.created_at DESC';

    const rows = this.db.prepare(query).all(...args) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const id = String(r.id);
      const revealOtp =
        Boolean(options?.includeAllBuyerOtp) ||
        Boolean(options?.includeBuyerOtpForOrderIds?.has(id));
      return this.mapOrderRow(r, revealOtp);
    });
  }

  public getOrderById(idOrOrderNumber: string, revealBuyerOtp = false): Order | null {
    const r = this.db
      .prepare(`
        SELECT o.*, s.failed_attempts AS otp_failed_attempts, s.lockout_until AS otp_lockout_until,
               s.otp_ciphertext AS otp_ciphertext, s.invalidated_at AS otp_invalidated_at,
               s.verified_at AS otp_verified_at
        FROM orders o
        LEFT JOIN order_otp_security s ON o.id = s.order_id
        WHERE o.id = ? OR UPPER(o.order_number) = ?
      `)
      .get(idOrOrderNumber, idOrOrderNumber.trim().toUpperCase()) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return this.mapOrderRow(r, revealBuyerOtp);
  }

  private mapOrderRow(r: Record<string, unknown>, revealBuyerOtp: boolean): Order {
    const id = String(r.id);
    const deliveryStatus = String(r.delivery_status) as DeliveryStatus;
    const paymentStatus = String(r.payment_status) as PaymentStatus;
    const lifecycleStatus = String(r.lifecycle_status) as OrderLifecycleStatus;
    const otpFailedAttempts = Number(r.otp_failed_attempts ?? 0);
    const otpLockedUntil = r.otp_lockout_until ? String(r.otp_lockout_until) : undefined;
    const isOtpRevealStage =
      deliveryStatus === 'Out for Delivery' ||
      deliveryStatus === 'Delivery Verification Pending';

    let otpVisibleCode: string | undefined;
    if (
      revealBuyerOtp &&
      isOtpRevealStage &&
      !r.otp_invalidated_at &&
      !r.otp_verified_at &&
      typeof r.otp_ciphertext === 'string'
    ) {
      otpVisibleCode = decryptOtpForBuyer(r.otp_ciphertext, this.secrets.otpSecret);
    }

    const unreadCountRow = this.db
      .prepare(
        'SELECT COUNT(*) AS c FROM order_messages WHERE order_id = ? AND (read_by_buyer = 0 OR read_by_seller = 0)'
      )
      .get(id) as { c: number } | undefined;

    const auditHistory = this.listOrderAuditHistory(id);

    return {
      id,
      orderNumber: String(r.order_number),
      merchantId: String(r.merchant_id),
      buyerUid: r.buyer_uid ? String(r.buyer_uid) : undefined,
      buyerName: String(r.buyer_name),
      buyerPhone: String(r.buyer_phone),
      district: r.district ? String(r.district) : undefined,
      townArea: r.town_area ? String(r.town_area) : undefined,
      deliveryAddress: r.delivery_address ? String(r.delivery_address) : undefined,
      deliveryInstructions: r.delivery_instructions ? String(r.delivery_instructions) : undefined,
      deliveryZoneId: String(r.delivery_zone_id) as DeliveryZoneId,
      deliveryZoneLabel: String(r.delivery_zone_label),
      deliveryLandmark: String(r.delivery_landmark),
      deliveryCoords:
        typeof r.delivery_lat === 'number' && typeof r.delivery_lng === 'number'
          ? { lat: r.delivery_lat, lng: r.delivery_lng }
          : undefined,
      deliveryStage: String(r.delivery_stage) as Order['deliveryStage'],
      deliveryMode: (r.delivery_mode ? String(r.delivery_mode) : 'rider') as 'self' | 'rider',
      assignedRiderUid: r.assigned_rider_uid ? String(r.assigned_rider_uid) : undefined,
      riderName: r.rider_name ? String(r.rider_name) : undefined,
      riderPhone: r.rider_phone ? String(r.rider_phone) : undefined,
      items: JSON.parse(String(r.items_json)) as OrderItem[],
      subtotalUgx: Number(r.subtotal_ugx),
      baseDeliveryFeeUgx: Number(r.base_delivery_fee_ugx),
      buyerDeliveryFeeUgx: Number(r.buyer_delivery_fee_ugx),
      deliveryFeeUgx: Number(r.delivery_fee_ugx),
      sellerAbsorbedDeliveryUgx: Number(r.seller_absorbed_delivery_ugx),
      platformFeeUgx: Number(r.platform_fee_ugx),
      sellerNetUgx: Number(r.seller_net_ugx),
      totalUgx: Number(r.total_ugx),
      paymentMethod: String(r.payment_method) as Order['paymentMethod'],
      paymentMode: String(r.payment_mode) as Order['paymentMode'],
      network: String(r.network) as Order['network'],
      amountPaidUpfrontUgx: Number(r.amount_paid_upfront_ugx),
      balanceDueOnDeliveryUgx: Number(r.balance_due_on_delivery_ugx),
      lifecycleStatus,
      deliveryStatus,
      paymentStatus,
      rejectionReason: r.rejection_reason ? String(r.rejection_reason) : undefined,
      cancellationReason: r.cancellation_reason ? String(r.cancellation_reason) : undefined,
      paymentCollectedBy: r.payment_collected_by ? String(r.payment_collected_by) : undefined,
      paymentCollectedRole: r.payment_collected_role
        ? (String(r.payment_collected_role) as UserRole)
        : undefined,
      paymentCollectedAt: r.payment_collected_at ? String(r.payment_collected_at) : undefined,
      paymentMethodCollected: r.payment_method_collected
        ? (String(r.payment_method_collected) as 'Cash' | 'Future_MoMo')
        : undefined,
      verifiedDeliveryAt: r.verified_delivery_at ? String(r.verified_delivery_at) : undefined,
      verifiedByUid: r.verified_by_uid ? String(r.verified_by_uid) : undefined,
      verifiedByRole: r.verified_by_role ? (String(r.verified_by_role) as UserRole) : undefined,
      buyerConfirmedReceiptAt: r.buyer_confirmed_receipt_at
        ? String(r.buyer_confirmed_receipt_at)
        : undefined,
      otpFailedAttempts,
      otpRemainingAttempts: Math.max(0, MAX_OTP_FAILED_ATTEMPTS - otpFailedAttempts),
      otpLockedUntil,
      otpVisibleCode,
      unreadMessageCount: Number(unreadCountRow?.c ?? 0),
      status: String(r.status) as Order['status'],
      externalReference: String(r.external_reference),
      paymentVerificationStatus: String(
        r.payment_verification_status
      ) as Order['paymentVerificationStatus'],
      payoutStatus: String(r.payout_status) as Order['payoutStatus'],
      payoutRef: r.payout_ref ? String(r.payout_ref) : undefined,
      payoutHoldReason: r.payout_hold_reason ? String(r.payout_hold_reason) : undefined,
      momoTransactionRef: String(r.momo_transaction_ref),
      createdAt: String(r.created_at),
      completedAt: r.completed_at ? String(r.completed_at) : undefined,
      auditHistory,
    };
  }

  public createCodOrder(params: {
    merchantId: string;
    buyerUid?: string;
    buyerName: string;
    buyerPhone: string;
    district: string;
    townArea: string;
    deliveryAddress: string;
    deliveryInstructions?: string;
    deliveryZoneId: DeliveryZoneId;
    deliveryCoords?: DeliveryCoords;
    items: Array<{ productId: string; variant?: string; quantity: number }>;
    externalReference: string;
  }): { order: Order; guestAccessToken: string; idempotentReplay: boolean } {
    const existing = this.db
      .prepare('SELECT id FROM orders WHERE external_reference = ?')
      .get(params.externalReference) as { id: string } | undefined;

    if (existing) {
      const ord = this.getOrderById(existing.id, false)!;
      return {
        order: ord,
        guestAccessToken: signGuestOrderToken(
          ord.id,
          ord.buyerPhone,
          this.secrets.guestTokenSecret
        ),
        idempotentReplay: true,
      };
    }

    const merchant = this.getMerchantById(params.merchantId);
    if (!merchant) throw new Error('Selected shop was not found.');
    if (merchant.suspended) {
      throw new Error('This shop is currently suspended and cannot accept new orders.');
    }

    const zone =
      DELIVERY_ZONES.find((z) => z.id === params.deliveryZoneId) ?? DELIVERY_ZONES[0];

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const sanitizedItems: OrderItem[] = [];
      let subtotalUgx = 0;
      const productsUsed: Product[] = [];

      for (const rawItem of params.items) {
        const prod = this.getProductByIdOrSlug(rawItem.productId);
        if (!prod) {
          throw new Error('One or more products are no longer available.');
        }
        if (prod.merchantId !== merchant.id) {
          throw new Error(
            'Single-seller checkout policy: please place separate orders for items from different shops.'
          );
        }
        const qty = Math.max(1, Math.min(20, Math.round(Number(rawItem.quantity) || 1)));
        if (!prod.inStock || prod.stockQuantity < qty) {
          throw new Error(
            `"${prod.title}" only has ${Math.max(0, prod.stockQuantity)} unit(s) left in stock.`
          );
        }
        const unitPrice =
          prod.discountPriceUgx && prod.discountPriceUgx > 0
            ? prod.discountPriceUgx
            : prod.priceUgx;
        sanitizedItems.push({
          productId: prod.id,
          merchantId: prod.merchantId,
          slug: prod.slug,
          title: prod.title,
          variant: String(rawItem.variant || prod.variants[0] || 'Standard'),
          priceUgx: unitPrice,
          quantity: qty,
          imageUrl: prod.imageUrl,
        });
        subtotalUgx += unitPrice * qty;
        productsUsed.push(prod);

        // Deduct inventory atomically
        const remaining = prod.stockQuantity - qty;
        this.db
          .prepare('UPDATE products SET stock_quantity = ?, in_stock = ? WHERE id = ?')
          .run(remaining, remaining > 0 ? 1 : 0, prod.id);
      }

      const sellerBaseFee = merchant.deliveryFeeUgx ?? zone.feeUgx;
      const baseDeliveryFeeUgx = Math.max(0, sellerBaseFee);
      const hasSellerAbsorbs = productsUsed.some((p) => p.deliveryRule === 'seller_absorbs');
      const hasFreeOver100k = productsUsed.some((p) => p.deliveryRule === 'free_over_100k');

      let buyerDeliveryFeeUgx = baseDeliveryFeeUgx;
      let sellerAbsorbedDeliveryUgx = 0;
      if (hasSellerAbsorbs || (hasFreeOver100k && subtotalUgx >= 100000)) {
        buyerDeliveryFeeUgx = 0;
        sellerAbsorbedDeliveryUgx = baseDeliveryFeeUgx;
      }

      const totalUgx = subtotalUgx + buyerDeliveryFeeUgx;
      const platformFeeUgx = Math.round(subtotalUgx * PLATFORM_FEE_RATE);
      const sellerNetUgx = Math.max(0, totalUgx - sellerAbsorbedDeliveryUgx);

      const countRow = this.db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number };
      const orderNum = `DL-${8401 + countRow.c + Math.floor(Math.random() * 5)}`;
      const uniqueOrderId =
        this.db.prepare('SELECT id FROM orders WHERE id = ?').get(orderNum)
          ? `DL-${Date.now().toString().slice(-6)}`
          : orderNum;

      const coords =
        params.deliveryCoords ?? ZONE_DEFAULT_COORDS[zone.id] ?? ZONE_DEFAULT_COORDS.kampala_central;
      const now = new Date().toISOString();

      this.db
        .prepare(`
          INSERT INTO orders (
            id, order_number, merchant_id, buyer_uid, buyer_name, buyer_phone,
            district, town_area, delivery_address, delivery_instructions,
            delivery_zone_id, delivery_zone_label, delivery_landmark, delivery_lat, delivery_lng,
            delivery_stage, delivery_mode, items_json,
            subtotal_ugx, base_delivery_fee_ugx, buyer_delivery_fee_ugx, delivery_fee_ugx,
            seller_absorbed_delivery_ugx, platform_fee_ugx, seller_net_ugx, total_ugx,
            payment_method, payment_mode, network, amount_paid_upfront_ugx, balance_due_on_delivery_ugx,
            lifecycle_status, delivery_status, payment_status, status, external_reference,
            payment_verification_status, payout_status, momo_transaction_ref, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          uniqueOrderId,
          uniqueOrderId,
          merchant.id,
          params.buyerUid || null,
          params.buyerName,
          params.buyerPhone,
          params.district,
          params.townArea,
          params.deliveryAddress,
          params.deliveryInstructions || null,
          zone.id,
          zone.label,
          params.deliveryAddress,
          coords.lat,
          coords.lng,
          'awaiting_dispatch',
          'rider',
          JSON.stringify(sanitizedItems),
          subtotalUgx,
          baseDeliveryFeeUgx,
          buyerDeliveryFeeUgx,
          buyerDeliveryFeeUgx,
          sellerAbsorbedDeliveryUgx,
          platformFeeUgx,
          sellerNetUgx,
          totalUgx,
          'COD',
          'cod',
          'MTN_MOMO',
          0,
          totalUgx,
          'Pending',
          'Pending',
          'Payment Pending',
          'cod_pending',
          params.externalReference,
          'PENDING',
          'cod_seller_direct',
          'COD-ON-ARRIVAL',
          now
        );

      const otp = generateNumericOtp6();
      const salt = crypto.randomBytes(16).toString('hex');
      const otpHash = hashOtp(otp, salt, this.secrets.otpSecret);
      const otpCipher = encryptOtpForBuyer(otp, this.secrets.otpSecret);

      this.db
        .prepare(`
          INSERT INTO order_otp_security (
            order_id, otp_hash, otp_salt, otp_ciphertext, failed_attempts
          ) VALUES (?, ?, ?, ?, 0)
        `)
        .run(uniqueOrderId, otpHash, salt, otpCipher);

      // Upsert buyer profile summary
      const existingBuyer = this.db
        .prepare('SELECT phone FROM buyer_profiles WHERE phone = ?')
        .get(params.buyerPhone);
      if (existingBuyer) {
        this.db
          .prepare('UPDATE buyer_profiles SET name = ?, last_order_at = ? WHERE phone = ?')
          .run(params.buyerName, now, params.buyerPhone);
      } else {
        this.db
          .prepare(`
            INSERT INTO buyer_profiles (phone, name, completed_orders, failed_pod_count, total_spent_ugx, trust_tier, last_order_at, note)
            VALUES (?, ?, 0, 0, 0, 'trusted', ?, 'Cash on Delivery shopper')
          `)
          .run(params.buyerPhone, params.buyerName, now);
      }

      // Record confirmed order analytics per product (separate from views/shares)
      for (const item of sanitizedItems) {
        this.recordAnalyticsEvent({
          productId: item.productId,
          merchantId: merchant.id,
          eventType: 'order_confirmed',
          source: 'checkout',
        });
      }

      this.insertOrderAudit({
        orderId: uniqueOrderId,
        actorUid: params.buyerUid,
        actorRole: 'buyer',
        action: 'COD_ORDER_CREATED',
        newStatus: 'Pending',
        note: `Order placed via Cash on Delivery (Total UGX ${totalUgx.toLocaleString('en-US')})`,
      });

      this.appendGlobalAudit({
        actorRole: 'buyer',
        action: 'COD_ORDER_CREATED',
        orderId: uniqueOrderId,
        meta: { totalUgx, merchantId: merchant.id },
      });

      // Persistent notifications for Seller and Buyer
      if (merchant.ownerUid) {
        this.createNotification({
          recipientUid: merchant.ownerUid,
          recipientRole: 'merchant',
          title: `New COD Order ${uniqueOrderId}`,
          body: `${params.buyerName} ordered ${sanitizedItems[0]?.title || 'item'} (UGX ${totalUgx.toLocaleString('en-US')}) to ${params.townArea}, ${params.district}.`,
          type: 'new_order',
          relatedOrderId: uniqueOrderId,
        });
      }
      if (params.buyerUid) {
        this.createNotification({
          recipientUid: params.buyerUid,
          recipientRole: 'customer',
          title: `Order ${uniqueOrderId} Placed`,
          body: `Your Cash on Delivery order with ${merchant.shopName} has been sent to the seller.`,
          type: 'new_order',
          relatedOrderId: uniqueOrderId,
        });
      }

      this.db.exec('COMMIT;');

      const createdOrder = this.getOrderById(uniqueOrderId, false)!;
      const guestAccessToken = signGuestOrderToken(
        createdOrder.id,
        createdOrder.buyerPhone,
        this.secrets.guestTokenSecret
      );
      return { order: createdOrder, guestAccessToken, idempotentReplay: false };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public updateOrderLifecycle(params: {
    orderId: string;
    actorUid?: string;
    actorRole: 'buyer' | 'merchant' | 'rider' | 'admin';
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
  }): Order {
    const order = this.getOrderById(params.orderId, false);
    if (!order) throw new Error('Order not found.');
    const merchant = this.getMerchantById(order.merchantId);

    if (
      order.deliveryStatus === 'Delivered' ||
      order.deliveryStatus === 'Cancelled' ||
      order.deliveryStatus === 'Rejected'
    ) {
      throw new Error(`Order cannot be modified because it is already ${order.deliveryStatus}.`);
    }

    const prevStatus = order.lifecycleStatus;
    let nextDeliveryStatus: DeliveryStatus = order.deliveryStatus;
    let nextStage = order.deliveryStage || 'awaiting_dispatch';
    let nextLifecycle: OrderLifecycleStatus = order.lifecycleStatus;
    let nextStatus = order.status;
    let riderName = order.riderName;
    let riderPhone = order.riderPhone;
    let assignedRiderUid = order.assignedRiderUid;
    let deliveryMode = order.deliveryMode || 'rider';
    let rejectionReason = order.rejectionReason;
    let cancellationReason = order.cancellationReason;

    const now = new Date().toISOString();

    switch (params.action) {
      case 'accept':
        nextDeliveryStatus = 'Accepted';
        nextLifecycle = 'Accepted';
        break;
      case 'reject':
        nextDeliveryStatus = 'Rejected';
        nextLifecycle = 'Rejected';
        nextStatus = 'cancelled';
        rejectionReason = params.reason?.trim() || 'Rejected by seller';
        this.restoreInventoryForOrder(order);
        this.db
          .prepare('UPDATE order_otp_security SET invalidated_at = ? WHERE order_id = ?')
          .run(now, order.id);
        break;
      case 'prepare':
        nextDeliveryStatus = 'Preparing';
        nextLifecycle = 'Preparing';
        break;
      case 'ready':
        nextDeliveryStatus = 'Ready for Delivery';
        nextLifecycle = 'Ready for Delivery';
        nextStage = 'picked_up';
        break;
      case 'assign_rider':
        deliveryMode = params.deliveryMode === 'self' ? 'self' : 'rider';
        riderName =
          deliveryMode === 'self'
            ? params.riderName?.trim() || `${merchant?.shopName || 'Seller'} Direct Delivery`
            : params.riderName?.trim() || order.riderName || 'Assigned Boda Rider';
        riderPhone = params.riderPhone?.trim() || order.riderPhone;
        assignedRiderUid = params.assignedRiderUid || order.assignedRiderUid;
        if (order.deliveryStatus === 'Pending' || order.deliveryStatus === 'Accepted' || order.deliveryStatus === 'Preparing') {
          nextDeliveryStatus = 'Ready for Delivery';
          nextLifecycle = 'Ready for Delivery';
          nextStage = 'picked_up';
        }
        break;
      case 'out_for_delivery':
        nextDeliveryStatus = 'Out for Delivery';
        nextLifecycle = 'Out for Delivery';
        nextStage = 'on_the_way';
        if (params.riderName) riderName = params.riderName.trim();
        if (params.riderPhone) riderPhone = params.riderPhone.trim();
        if (params.assignedRiderUid) assignedRiderUid = params.assignedRiderUid;
        if (params.deliveryMode) deliveryMode = params.deliveryMode;
        break;
      case 'delivery_verification_pending':
        nextDeliveryStatus = 'Delivery Verification Pending';
        nextLifecycle = 'Delivery Verification Pending';
        nextStage = 'on_the_way';
        break;
      case 'cancel':
        if (
          params.actorRole === 'buyer' &&
          !['Pending', 'Accepted', 'Preparing'].includes(order.deliveryStatus)
        ) {
          throw new Error(
            'Orders already Ready or Out for Delivery cannot be cancelled directly. Please chat with the seller.'
          );
        }
        nextDeliveryStatus = 'Cancelled';
        nextLifecycle = 'Cancelled';
        nextStatus = 'cancelled';
        cancellationReason = params.reason?.trim() || `Cancelled by ${params.actorRole}`;
        this.restoreInventoryForOrder(order);
        this.db
          .prepare('UPDATE order_otp_security SET invalidated_at = ? WHERE order_id = ?')
          .run(now, order.id);
        break;
    }

    this.db
      .prepare(`
        UPDATE orders SET
          lifecycle_status = ?, delivery_status = ?, delivery_stage = ?, status = ?,
          delivery_mode = ?, assigned_rider_uid = ?, rider_name = ?, rider_phone = ?,
          rejection_reason = ?, cancellation_reason = ?
        WHERE id = ?
      `)
      .run(
        nextLifecycle,
        nextDeliveryStatus,
        nextStage,
        nextStatus,
        deliveryMode,
        assignedRiderUid || null,
        riderName || null,
        riderPhone || null,
        rejectionReason || null,
        cancellationReason || null,
        order.id
      );

    this.insertOrderAudit({
      orderId: order.id,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: `ORDER_${params.action.toUpperCase()}`,
      previousStatus: prevStatus,
      newStatus: nextLifecycle,
      note: params.reason || (riderName ? `Rider: ${riderName}` : undefined),
    });

    if (order.buyerUid) {
      this.createNotification({
        recipientUid: order.buyerUid,
        recipientRole: 'customer',
        title: `Order ${order.orderNumber}: ${nextDeliveryStatus}`,
        body:
          nextDeliveryStatus === 'Out for Delivery'
            ? `Your order is on the way! View your secret 6-digit delivery code in My Orders.`
            : nextDeliveryStatus === 'Rejected'
            ? `Your order was rejected: ${rejectionReason}`
            : `Order status updated to ${nextDeliveryStatus}.`,
        type: nextDeliveryStatus === 'Cancelled' ? 'order_cancelled' : 'order_status',
        relatedOrderId: order.id,
      });
    }
    if (merchant?.ownerUid && params.actorRole === 'buyer' && nextDeliveryStatus === 'Cancelled') {
      this.createNotification({
        recipientUid: merchant.ownerUid,
        recipientRole: 'merchant',
        title: `Order ${order.orderNumber} Cancelled`,
        body: `Buyer cancelled order ${order.orderNumber}: ${cancellationReason}`,
        type: 'order_cancelled',
        relatedOrderId: order.id,
      });
    }
    if (assignedRiderUid && (params.action === 'assign_rider' || params.action === 'out_for_delivery')) {
      this.createNotification({
        recipientUid: assignedRiderUid,
        recipientRole: 'rider',
        title: `Delivery Assigned: ${order.orderNumber}`,
        body: `Deliver ${order.items[0]?.title || 'parcel'} to ${order.townArea || order.deliveryZoneLabel}.`,
        type: 'delivery_assigned',
        relatedOrderId: order.id,
      });
    }

    return this.getOrderById(order.id, false)!;
  }

  private restoreInventoryForOrder(order: Order): void {
    for (const item of order.items) {
      const prod = this.getProductByIdOrSlug(item.productId);
      if (prod) {
        const nextStock = prod.stockQuantity + item.quantity;
        this.db
          .prepare('UPDATE products SET stock_quantity = ?, in_stock = 1 WHERE id = ?')
          .run(nextStock, prod.id);
      }
    }
  }

  public verifyDeliveryOtp(params: {
    orderId: string;
    otpInput: string;
    actorUid: string;
    actorRole: 'merchant' | 'rider' | 'admin';
  }): {
    valid: boolean;
    lockedNow: boolean;
    remainingAttempts: number;
    message: string;
    order: Order;
  } {
    const order = this.getOrderById(params.orderId, false);
    if (!order) throw new Error('Order not found.');
    if (order.deliveryStatus === 'Cancelled' || order.deliveryStatus === 'Rejected') {
      throw new Error('Cannot verify delivery code for a cancelled or rejected order.');
    }
    if (order.deliveryStatus === 'Delivered') {
      throw new Error('Delivery has already been verified for this order.');
    }

    const sec = this.db
      .prepare('SELECT * FROM order_otp_security WHERE order_id = ?')
      .get(order.id) as Record<string, unknown> | undefined;
    if (!sec) throw new Error('Delivery security record missing.');
    if (sec.invalidated_at) {
      throw new Error('Delivery verification code was invalidated.');
    }

    const now = new Date();
    if (sec.lockout_until && new Date(String(sec.lockout_until)) > now) {
      return {
        valid: false,
        lockedNow: true,
        remainingAttempts: 0,
        message: `Delivery code locked temporarily due to ${MAX_OTP_FAILED_ATTEMPTS} failed attempts. Try again after cooldown or request Admin recovery.`,
        order,
      };
    }

    const valid = verifyOtpHash(
      params.otpInput,
      String(sec.otp_salt),
      String(sec.otp_hash),
      this.secrets.otpSecret
    );

    if (!valid) {
      const prevAttempts =
        sec.lockout_until && new Date(String(sec.lockout_until)) <= now
          ? 0
          : Number(sec.failed_attempts ?? 0);
      const nextAttempts = prevAttempts + 1;
      const lockedNow = nextAttempts >= MAX_OTP_FAILED_ATTEMPTS;
      const lockoutUntil = lockedNow
        ? new Date(Date.now() + OTP_LOCKOUT_MINUTES * 60000).toISOString()
        : null;
      const remainingAttempts = Math.max(0, MAX_OTP_FAILED_ATTEMPTS - nextAttempts);

      this.db
        .prepare(`
          UPDATE order_otp_security
          SET failed_attempts = ?, lockout_until = ?, last_attempt_at = ?
          WHERE order_id = ?
        `)
        .run(nextAttempts, lockoutUntil, now.toISOString(), order.id);

      this.insertOrderAudit({
        orderId: order.id,
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: lockedNow ? 'OTP_LOCKOUT_5_FAILED_ATTEMPTS' : 'OTP_FAILED_ATTEMPT',
        note: `Attempt ${nextAttempts}/${MAX_OTP_FAILED_ATTEMPTS}`,
      });

      if (lockedNow) {
        this.db
          .prepare(`
            INSERT INTO fraud_signals (id, merchant_id, order_id, signal_type, severity, summary, created_at, resolved)
            VALUES (?, ?, ?, 'OTP_BRUTE_FORCE', 'high', ?, ?, 0)
          `)
          .run(
            `FRD-${Date.now()}-OTP`,
            order.merchantId,
            order.id,
            `Order ${order.orderNumber} hit 5 wrong delivery verification code attempts and entered temporary lockout.`,
            now.toISOString()
          );
      }

      const updated = this.getOrderById(order.id, false)!;
      return {
        valid: false,
        lockedNow,
        remainingAttempts,
        message: lockedNow
          ? `5 failed verification attempts reached. Code entry locked for ${OTP_LOCKOUT_MINUTES} minutes.`
          : `Incorrect 6-digit delivery code. ${remainingAttempts} attempt${
              remainingAttempts === 1 ? '' : 's'
            } remaining.`,
        order: updated,
      };
    }

    // Valid OTP! Never store/replay again.
    const verifiedAt = now.toISOString();
    const nextLifecycle: OrderLifecycleStatus =
      order.paymentStatus === 'Paid' ? 'Completed' : 'Delivered';
    const nextStatus = order.paymentStatus === 'Paid' ? 'completed' : order.status;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db
        .prepare(`
          UPDATE order_otp_security
          SET verified_at = ?, verified_by_uid = ?, lockout_until = NULL
          WHERE order_id = ?
        `)
        .run(verifiedAt, params.actorUid, order.id);

      this.db
        .prepare(`
          UPDATE orders
          SET delivery_status = 'Delivered',
              lifecycle_status = ?,
              delivery_stage = 'delivered',
              verified_delivery_at = ?,
              verified_by_uid = ?,
              verified_by_role = ?,
              status = ?,
              completed_at = COALESCE(completed_at, ?)
          WHERE id = ?
        `)
        .run(
          nextLifecycle,
          verifiedAt,
          params.actorUid,
          params.actorRole,
          nextStatus,
          order.paymentStatus === 'Paid' ? verifiedAt : null,
          order.id
        );

      this.insertOrderAudit({
        orderId: order.id,
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: 'DELIVERY_OTP_VERIFIED',
        previousStatus: order.deliveryStatus,
        newStatus: nextLifecycle,
        note: '6-digit buyer verification code confirmed.',
      });

      this.appendGlobalAudit({
        actorRole: params.actorRole,
        action: 'DELIVERY_OTP_VERIFIED',
        orderId: order.id,
        meta: { verifiedByUid: params.actorUid },
      });

      if (order.buyerUid) {
        this.createNotification({
          recipientUid: order.buyerUid,
          recipientRole: 'customer',
          title: `Order ${order.orderNumber} Delivered`,
          body: `Delivery verification confirmed. ${
            order.paymentStatus === 'Paid'
              ? 'Order completed!'
              : 'Please complete Cash on Delivery payment if not yet handed over.'
          }`,
          type: 'delivery_verified',
          relatedOrderId: order.id,
        });
      }

      const merchant = this.getMerchantById(order.merchantId);
      if (merchant?.ownerUid) {
        this.createNotification({
          recipientUid: merchant.ownerUid,
          recipientRole: 'merchant',
          title: `Delivery Verified: ${order.orderNumber}`,
          body: `Buyer's 6-digit code verified for ${order.orderNumber}.`,
          type: 'delivery_verified',
          relatedOrderId: order.id,
        });
      }

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return {
      valid: true,
      lockedNow: false,
      remainingAttempts: MAX_OTP_FAILED_ATTEMPTS,
      message: 'Delivery verified! Buyer 6-digit code confirmed.',
      order: this.getOrderById(order.id, false)!,
    };
  }

  public recoverOrderOtp(params: {
    orderId: string;
    actorUid: string;
    actorRole: 'admin' | 'merchant';
    action: 'reset_unlock' | 'audited_confirm_delivery';
    identityNote: string;
  }): Order {
    const order = this.getOrderById(params.orderId, false);
    if (!order) throw new Error('Order not found.');
    if (!params.identityNote || params.identityNote.trim().length < 8) {
      throw new Error('Provide an identity verification & reason note (at least 8 characters).');
    }
    const now = new Date().toISOString();

    if (params.action === 'reset_unlock') {
      const freshOtp = generateNumericOtp6();
      const salt = crypto.randomBytes(16).toString('hex');
      const otpHash = hashOtp(freshOtp, salt, this.secrets.otpSecret);
      const otpCipher = encryptOtpForBuyer(freshOtp, this.secrets.otpSecret);

      this.db
        .prepare(`
          UPDATE order_otp_security
          SET otp_hash = ?, otp_salt = ?, otp_ciphertext = ?, failed_attempts = 0,
              lockout_until = NULL, recovered_by_uid = ?, recovery_note = ?
          WHERE order_id = ?
        `)
        .run(otpHash, salt, otpCipher, params.actorUid, params.identityNote.trim(), order.id);

      this.insertOrderAudit({
        orderId: order.id,
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: 'OTP_RECOVERED_AND_REGENERATED',
        note: params.identityNote.trim(),
      });
    } else {
      const nextLifecycle: OrderLifecycleStatus =
        order.paymentStatus === 'Paid' ? 'Completed' : 'Delivered';
      this.db
        .prepare(`
          UPDATE order_otp_security
          SET verified_at = ?, verified_by_uid = ?, lockout_until = NULL,
              recovered_by_uid = ?, recovery_note = ?
          WHERE order_id = ?
        `)
        .run(now, params.actorUid, params.actorUid, params.identityNote.trim(), order.id);
      this.db
        .prepare(`
          UPDATE orders
          SET delivery_status = 'Delivered', lifecycle_status = ?, delivery_stage = 'delivered',
              verified_delivery_at = ?, verified_by_uid = ?, verified_by_role = ?
          WHERE id = ?
        `)
        .run(nextLifecycle, now, params.actorUid, params.actorRole, order.id);
      this.insertOrderAudit({
        orderId: order.id,
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: 'OTP_AUDITED_DELIVERY_RECOVERY',
        previousStatus: order.deliveryStatus,
        newStatus: nextLifecycle,
        note: params.identityNote.trim(),
      });
    }

    return this.getOrderById(order.id, false)!;
  }

  public recordCashPayment(params: {
    orderId: string;
    actorUid: string;
    actorRole: 'merchant' | 'rider' | 'admin';
    actorName: string;
    amountCollectedUgx: number;
    method?: 'Cash' | 'Future_MoMo';
  }): Order {
    const order = this.getOrderById(params.orderId, false);
    if (!order) throw new Error('Order not found.');
    if (order.deliveryStatus === 'Cancelled' || order.deliveryStatus === 'Rejected') {
      throw new Error('Cannot record payment for a cancelled or rejected order.');
    }
    if (order.paymentStatus === 'Paid') {
      throw new Error('Payment has already been recorded for this order.');
    }
    if (params.amountCollectedUgx < order.totalUgx) {
      throw new Error(
        `Collected amount (UGX ${params.amountCollectedUgx.toLocaleString(
          'en-US'
        )}) cannot be less than order total (UGX ${order.totalUgx.toLocaleString('en-US')}).`
      );
    }

    const now = new Date().toISOString();
    const method = params.method || 'Cash';
    const isDelivered = order.deliveryStatus === 'Delivered';
    const nextLifecycle: OrderLifecycleStatus = isDelivered ? 'Completed' : 'Paid';
    const nextStatus = isDelivered ? 'completed' : order.status;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db
        .prepare(`
          UPDATE orders
          SET payment_status = 'Paid',
              lifecycle_status = ?,
              payment_collected_by = ?,
              payment_collected_role = ?,
              payment_collected_at = ?,
              payment_method_collected = ?,
              payment_verification_status = 'SUCCEEDED',
              status = ?,
              completed_at = ?
          WHERE id = ?
        `)
        .run(
          nextLifecycle,
          params.actorName,
          params.actorRole,
          now,
          method,
          nextStatus,
          isDelivered ? now : null,
          order.id
        );

      this.db
        .prepare(`
          UPDATE buyer_profiles
          SET completed_orders = completed_orders + 1,
              total_spent_ugx = total_spent_ugx + ?,
              last_order_at = ?
          WHERE phone = ?
        `)
        .run(order.totalUgx, now, order.buyerPhone);

      this.insertOrderAudit({
        orderId: order.id,
        actorUid: params.actorUid,
        actorRole: params.actorRole,
        action: 'COD_CASH_PAYMENT_RECORDED',
        previousStatus: order.paymentStatus,
        newStatus: nextLifecycle,
        note: `Collected UGX ${params.amountCollectedUgx.toLocaleString('en-US')} (${method}) by ${params.actorName}`,
      });

      this.appendGlobalAudit({
        actorRole: params.actorRole,
        action: 'COD_CASH_PAYMENT_RECORDED',
        orderId: order.id,
        meta: { amountUgx: params.amountCollectedUgx, method },
      });

      if (order.buyerUid) {
        this.createNotification({
          recipientUid: order.buyerUid,
          recipientRole: 'customer',
          title: `Payment Confirmed: ${order.orderNumber}`,
          body: `Cash payment of UGX ${params.amountCollectedUgx.toLocaleString(
            'en-US'
          )} recorded. ${isDelivered ? 'Order Completed!' : ''}`,
          type: 'payment_confirmed',
          relatedOrderId: order.id,
        });
      }

      const merchant = this.getMerchantById(order.merchantId);
      if (merchant?.ownerUid) {
        this.createNotification({
          recipientUid: merchant.ownerUid,
          recipientRole: 'merchant',
          title: `Cash Collected: ${order.orderNumber}`,
          body: `${params.actorName} recorded UGX ${params.amountCollectedUgx.toLocaleString(
            'en-US'
          )} received for ${order.orderNumber}.`,
          type: 'payment_confirmed',
          relatedOrderId: order.id,
        });
      }

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.getOrderById(order.id, false)!;
  }

  public markBuyerConfirmedReceipt(orderId: string, actorUid?: string): Order {
    const order = this.getOrderById(orderId, false);
    if (!order) throw new Error('Order not found.');
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE orders SET buyer_confirmed_receipt_at = ? WHERE id = ?')
      .run(now, order.id);
    this.insertOrderAudit({
      orderId: order.id,
      actorUid,
      actorRole: 'buyer',
      action: 'BUYER_CONFIRMED_RECEIPT',
      note: 'Buyer explicitly confirmed product arrival & condition.',
    });
    return this.getOrderById(order.id, false)!;
  }

  // Private persistent order chat
  public listOrderMessages(orderId: string): OrderMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM order_messages WHERE order_id = ? ORDER BY created_at ASC')
      .all(orderId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      orderId: String(r.order_id),
      senderUid: String(r.sender_uid),
      senderRole: String(r.sender_role) as OrderMessage['senderRole'],
      senderName: String(r.sender_name),
      message: String(r.message),
      imageUrl: r.image_url ? String(r.image_url) : undefined,
      readByBuyer: Boolean(r.read_by_buyer),
      readBySeller: Boolean(r.read_by_seller),
      readByRider: Boolean(r.read_by_rider),
      createdAt: String(r.created_at),
    }));
  }

  public createOrderMessage(params: {
    orderId: string;
    senderUid: string;
    senderRole: 'buyer' | 'merchant' | 'rider' | 'admin';
    senderName: string;
    message: string;
    imageUrl?: string;
  }): OrderMessage {
    const order = this.getOrderById(params.orderId, false);
    if (!order) throw new Error('Order not found.');
    const merchant = this.getMerchantById(order.merchantId);

    const id = `MSG-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const now = new Date().toISOString();
    const cleanImg = params.imageUrl ? sanitizeMediaUrl(params.imageUrl, '') : '';

    this.db
      .prepare(`
        INSERT INTO order_messages (
          id, order_id, sender_uid, sender_role, sender_name, message, image_url,
          read_by_buyer, read_by_seller, read_by_rider, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        order.id,
        params.senderUid,
        params.senderRole,
        params.senderName.trim().slice(0, 80),
        params.message.trim().slice(0, 1200),
        cleanImg || null,
        params.senderRole === 'buyer' ? 1 : 0,
        params.senderRole === 'merchant' ? 1 : 0,
        params.senderRole === 'rider' ? 1 : 0,
        now
      );

    // Notify counterparty
    if (params.senderRole === 'buyer' && merchant?.ownerUid) {
      this.createNotification({
        recipientUid: merchant.ownerUid,
        recipientRole: 'merchant',
        title: `Message on ${order.orderNumber}`,
        body: `${params.senderName}: ${params.message.slice(0, 90)}`,
        type: 'new_message',
        relatedOrderId: order.id,
      });
    } else if (params.senderRole !== 'buyer' && order.buyerUid) {
      this.createNotification({
        recipientUid: order.buyerUid,
        recipientRole: 'customer',
        title: `Message from ${params.senderName} (${order.orderNumber})`,
        body: params.message.slice(0, 90),
        type: 'new_message',
        relatedOrderId: order.id,
      });
    }

    return {
      id,
      orderId: order.id,
      senderUid: params.senderUid,
      senderRole: params.senderRole,
      senderName: params.senderName.trim().slice(0, 80),
      message: params.message.trim().slice(0, 1200),
      imageUrl: cleanImg || undefined,
      readByBuyer: params.senderRole === 'buyer',
      readBySeller: params.senderRole === 'merchant',
      readByRider: params.senderRole === 'rider',
      createdAt: now,
    };
  }

  public markOrderMessagesRead(orderId: string, readerRole: 'buyer' | 'merchant' | 'rider'): void {
    const col =
      readerRole === 'buyer'
        ? 'read_by_buyer'
        : readerRole === 'rider'
        ? 'read_by_rider'
        : 'read_by_seller';
    this.db.prepare(`UPDATE order_messages SET ${col} = 1 WHERE order_id = ?`).run(orderId);
  }

  // Notifications
  public createNotification(params: {
    recipientUid: string;
    recipientRole: UserRole;
    title: string;
    body: string;
    type: NotificationItem['type'];
    relatedOrderId?: string;
  }): NotificationItem {
    const item: NotificationItem = {
      id: `NTF-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      recipientUid: params.recipientUid,
      recipientRole: params.recipientRole,
      title: params.title,
      body: params.body,
      type: params.type,
      relatedOrderId: params.relatedOrderId,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare(`
        INSERT INTO notifications (
          id, recipient_uid, recipient_role, title, body, type, related_order_id, is_read, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      `)
      .run(
        item.id,
        item.recipientUid,
        item.recipientRole,
        item.title,
        item.body,
        item.type,
        item.relatedOrderId || null,
        item.createdAt
      );
    return item;
  }

  public listNotifications(uid: string): NotificationItem[] {
    const rows = this.db
      .prepare('SELECT * FROM notifications WHERE recipient_uid = ? ORDER BY created_at DESC LIMIT 60')
      .all(uid) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      recipientUid: String(r.recipient_uid),
      recipientRole: String(r.recipient_role) as UserRole,
      title: String(r.title),
      body: String(r.body),
      type: String(r.type) as NotificationItem['type'],
      relatedOrderId: r.related_order_id ? String(r.related_order_id) : undefined,
      isRead: Boolean(r.is_read),
      createdAt: String(r.created_at),
    }));
  }

  public markNotificationsRead(uid: string, notificationId?: string): void {
    if (notificationId) {
      this.db
        .prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND recipient_uid = ?')
        .run(notificationId, uid);
    } else {
      this.db
        .prepare('UPDATE notifications SET is_read = 1 WHERE recipient_uid = ?')
        .run(uid);
    }
  }

  // Analytics tracking (strictly separate from confirmed sales)
  public recordAnalyticsEvent(params: {
    productId: string;
    merchantId: string;
    eventType: AnalyticsEvent['eventType'];
    source?: string;
  }): void {
    const id = `ANA-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO analytics_events (id, product_id, merchant_id, event_type, source, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, params.productId, params.merchantId, params.eventType, params.source || null, now);

    const columnMap: Record<AnalyticsEvent['eventType'], string | null> = {
      view: 'views_count',
      link_click: 'clicks_count',
      whatsapp_share: 'whatsapp_shares_count',
      social_share: 'social_shares_count',
      enquiry: 'enquiries_count',
      order_confirmed: null,
    };
    const col = columnMap[params.eventType];
    if (col) {
      this.db
        .prepare(`UPDATE products SET ${col} = COALESCE(${col}, 0) + 1 WHERE id = ?`)
        .run(params.productId);
    }
  }

  public getMerchantAnalytics(merchantId: string, range: '7d' | '30d' | 'all' = '30d') {
    const days = range === '7d' ? 7 : range === '30d' ? 30 : 3650;
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();

    const products = this.listProducts().filter((p) => p.merchantId === merchantId);
    const orders = this.listOrders({ merchantIds: [merchantId] }).filter(
      (o) => o.createdAt >= cutoff
    );
    const events = this.db
      .prepare(
        'SELECT * FROM analytics_events WHERE merchant_id = ? AND created_at >= ? ORDER BY created_at ASC'
      )
      .all(merchantId, cutoff) as Array<{
      event_type: string;
      product_id: string;
      created_at: string;
    }>;

    // Combine baseline product counters + tracked events so pre-existing & newly tracked metrics are clear
    const sumField = (fn: (p: Product) => number) =>
      products.reduce((acc, p) => acc + fn(p), 0);

    const views =
      events.filter((e) => e.event_type === 'view').length + sumField((p) => p.viewsCount ?? 0);
    const linkClicks =
      events.filter((e) => e.event_type === 'link_click').length +
      sumField((p) => p.clicksCount ?? 0);
    const whatsappShares =
      events.filter((e) => e.event_type === 'whatsapp_share').length +
      sumField((p) => p.whatsappSharesCount ?? 0);
    const socialShares =
      events.filter((e) => e.event_type === 'social_share').length +
      sumField((p) => p.socialSharesCount ?? 0);
    const enquiries =
      events.filter((e) => e.event_type === 'enquiry').length +
      sumField((p) => p.enquiriesCount ?? 0);

    const totalOrders = orders.length;
    const confirmedOrders = orders.filter(
      (o) => o.deliveryStatus !== 'Cancelled' && o.deliveryStatus !== 'Rejected'
    );
    const cancelledOrders = orders.filter(
      (o) => o.deliveryStatus === 'Cancelled' || o.deliveryStatus === 'Rejected'
    );
    const deliveredOrders = orders.filter((o) => o.deliveryStatus === 'Delivered');
    const paidOrders = orders.filter((o) => o.paymentStatus === 'Paid');
    const unpaidDelivered = deliveredOrders.filter((o) => o.paymentStatus !== 'Paid');

    const totalSalesUgx = paidOrders.reduce((s, o) => s + o.totalUgx, 0);
    const outstandingCashUgx = confirmedOrders
      .filter((o) => o.paymentStatus !== 'Paid')
      .reduce((s, o) => s + o.totalUgx, 0);

    const deliveryCompletionRate =
      confirmedOrders.length > 0
        ? Math.round((deliveredOrders.length / confirmedOrders.length) * 100)
        : 0;

    return {
      range,
      views,
      linkClicks,
      whatsappShares,
      socialShares,
      enquiries,
      totalOrders,
      confirmedOrderCount: confirmedOrders.length,
      cancelledOrderCount: cancelledOrders.length,
      deliveredOrderCount: deliveredOrders.length,
      paidOrderCount: paidOrders.length,
      unpaidDeliveredCount: unpaidDelivered.length,
      deliveryCompletionRate,
      totalSalesUgx,
      outstandingCashUgx,
      topProducts: [...products]
        .sort((a, b) => (b.viewsCount ?? 0) - (a.viewsCount ?? 0))
        .slice(0, 5),
    };
  }

  // Reviews, Reports, Disputes
  public listReviews(productId?: string): ProductReview[] {
    const rows = (
      productId
        ? this.db
            .prepare('SELECT * FROM product_reviews WHERE product_id = ? ORDER BY created_at DESC')
            .all(productId)
        : this.db.prepare('SELECT * FROM product_reviews ORDER BY created_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      productId: String(r.product_id),
      orderId: String(r.order_id),
      merchantId: String(r.merchant_id),
      buyerName: String(r.buyer_name),
      rating: Number(r.rating),
      comment: String(r.comment),
      createdAt: String(r.created_at),
    }));
  }

  public addReview(params: {
    productId: string;
    orderId: string;
    merchantId: string;
    buyerName: string;
    rating: number;
    comment: string;
  }): ProductReview {
    const item: ProductReview = {
      id: `REV-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      productId: params.productId,
      orderId: params.orderId,
      merchantId: params.merchantId,
      buyerName: params.buyerName.trim().slice(0, 60),
      rating: Math.max(1, Math.min(5, Math.round(params.rating))),
      comment: params.comment.trim().slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare(`
        INSERT INTO product_reviews (id, product_id, order_id, merchant_id, buyer_name, rating, comment, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        item.id,
        item.productId,
        item.orderId,
        item.merchantId,
        item.buyerName,
        item.rating,
        item.comment,
        item.createdAt
      );
    // Update shop rating summary
    const stats = this.db
      .prepare('SELECT AVG(rating) AS avgR, COUNT(*) AS cnt FROM product_reviews WHERE merchant_id = ?')
      .get(item.merchantId) as { avgR: number | null; cnt: number };
    if (stats.cnt > 0 && stats.avgR) {
      this.db
        .prepare('UPDATE merchants SET rating = ?, review_count = review_count + 1 WHERE id = ?')
        .run(Number(stats.avgR.toFixed(1)), item.merchantId);
    }
    return item;
  }

  public createProductReport(params: {
    productId: string;
    merchantId: string;
    reporterName: string;
    reporterUid?: string;
    reason: string;
  }): ProductReport {
    const item: ProductReport = {
      id: `RPT-${Date.now()}`,
      productId: params.productId,
      merchantId: params.merchantId,
      reporterName: params.reporterName.trim().slice(0, 80) || 'Shopper',
      reporterUid: params.reporterUid,
      reason: params.reason.trim().slice(0, 500),
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare(`
        INSERT INTO product_reports (id, product_id, merchant_id, reporter_name, reporter_uid, reason, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?)
      `)
      .run(
        item.id,
        item.productId,
        item.merchantId,
        item.reporterName,
        item.reporterUid || null,
        item.reason,
        item.createdAt
      );
    this.db
      .prepare(`
        INSERT INTO fraud_signals (id, merchant_id, product_id, signal_type, severity, summary, created_at, resolved)
        VALUES (?, ?, ?, 'REPORTED_LISTING', 'medium', ?, ?, 0)
      `)
      .run(
        `FRD-${Date.now()}-RPT`,
        item.merchantId,
        item.productId,
        `Listing reported by ${item.reporterName}: ${item.reason}`,
        item.createdAt
      );
    return item;
  }

  public listProductReports(): ProductReport[] {
    const rows = this.db
      .prepare('SELECT * FROM product_reports ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      productId: String(r.product_id),
      merchantId: String(r.merchant_id),
      reporterName: String(r.reporter_name),
      reporterUid: r.reporter_uid ? String(r.reporter_uid) : undefined,
      reason: String(r.reason),
      status: String(r.status) as ProductReport['status'],
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : undefined,
    }));
  }

  public resolveProductReport(id: string, status: 'reviewed' | 'dismissed'): void {
    this.db
      .prepare('UPDATE product_reports SET status = ?, resolved_at = ? WHERE id = ?')
      .run(status, new Date().toISOString(), id);
  }

  public createDispute(params: {
    orderId: string;
    merchantId: string;
    openedByUid?: string;
    openedByRole: 'buyer' | 'merchant' | 'rider';
    openedByName: string;
    reason: string;
  }): DisputeReport {
    const item: DisputeReport = {
      id: `DSP-${Date.now()}`,
      orderId: params.orderId,
      merchantId: params.merchantId,
      openedByUid: params.openedByUid,
      openedByRole: params.openedByRole,
      openedByName: params.openedByName.trim().slice(0, 80),
      reason: params.reason.trim().slice(0, 600),
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare(`
        INSERT INTO disputes (id, order_id, merchant_id, opened_by_uid, opened_by_role, opened_by_name, reason, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
      `)
      .run(
        item.id,
        item.orderId,
        item.merchantId,
        item.openedByUid || null,
        item.openedByRole,
        item.openedByName,
        item.reason,
        item.createdAt
      );
    this.insertOrderAudit({
      orderId: item.orderId,
      actorUid: item.openedByUid,
      actorRole: item.openedByRole,
      action: 'DISPUTE_OPENED',
      note: item.reason,
    });
    return item;
  }

  public listDisputes(): DisputeReport[] {
    const rows = this.db
      .prepare('SELECT * FROM disputes ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      orderId: String(r.order_id),
      merchantId: String(r.merchant_id),
      openedByUid: r.opened_by_uid ? String(r.opened_by_uid) : undefined,
      openedByRole: String(r.opened_by_role) as DisputeReport['openedByRole'],
      openedByName: String(r.opened_by_name),
      reason: String(r.reason),
      status: String(r.status) as DisputeReport['status'],
      resolutionNote: r.resolution_note ? String(r.resolution_note) : undefined,
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : undefined,
    }));
  }

  public resolveDispute(id: string, status: 'under_review' | 'resolved', note: string): void {
    this.db
      .prepare('UPDATE disputes SET status = ?, resolution_note = ?, resolved_at = ? WHERE id = ?')
      .run(
        status,
        note.trim().slice(0, 400),
        status === 'resolved' ? new Date().toISOString() : null,
        id
      );
  }

  public listBuyerProfiles(): BuyerTrustProfile[] {
    const rows = this.db
      .prepare('SELECT * FROM buyer_profiles ORDER BY last_order_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      phone: String(r.phone),
      name: String(r.name),
      completedOrders: Number(r.completed_orders ?? 0),
      failedPodCount: Number(r.failed_pod_count ?? 0),
      totalSpentUgx: Number(r.total_spent_ugx ?? 0),
      trustTier: String(r.trust_tier) as BuyerTrustProfile['trustTier'],
      lastOrderAt: String(r.last_order_at),
      note: r.note ? String(r.note) : undefined,
    }));
  }

  public updateBuyerTrust(phone: string, trustTier: BuyerTrustProfile['trustTier'], note?: string): BuyerTrustProfile | null {
    this.db
      .prepare('UPDATE buyer_profiles SET trust_tier = ?, note = COALESCE(?, note) WHERE phone = ?')
      .run(trustTier, note ?? null, phone);
    const list = this.listBuyerProfiles();
    return list.find((b) => b.phone === phone) || null;
  }

  public listFraudSignals(merchantIds?: string[]): FraudSignal[] {
    let rows: Array<Record<string, unknown>>;
    if (merchantIds && merchantIds.length > 0) {
      rows = this.db
        .prepare(
          `SELECT * FROM fraud_signals WHERE merchant_id IN (${merchantIds
            .map(() => '?')
            .join(',')}) ORDER BY created_at DESC`
        )
        .all(...merchantIds) as Array<Record<string, unknown>>;
    } else {
      rows = this.db
        .prepare('SELECT * FROM fraud_signals ORDER BY created_at DESC')
        .all() as Array<Record<string, unknown>>;
    }
    return rows.map((r) => ({
      id: String(r.id),
      merchantId: String(r.merchant_id),
      productId: r.product_id ? String(r.product_id) : undefined,
      orderId: r.order_id ? String(r.order_id) : undefined,
      signalType: String(r.signal_type) as FraudSignal['signalType'],
      severity: String(r.severity) as FraudSignal['severity'],
      summary: String(r.summary),
      createdAt: String(r.created_at),
      resolved: Boolean(r.resolved),
    }));
  }

  public addFraudSignal(s: FraudSignal): void {
    this.db
      .prepare(`
        INSERT INTO fraud_signals (id, merchant_id, product_id, order_id, signal_type, severity, summary, created_at, resolved)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        s.id,
        s.merchantId,
        s.productId || null,
        s.orderId || null,
        s.signalType,
        s.severity,
        s.summary,
        s.createdAt,
        s.resolved ? 1 : 0
      );
  }

  public resolveFraudSignal(id: string): boolean {
    const res = this.db.prepare('UPDATE fraud_signals SET resolved = 1 WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public insertOrderAudit(params: {
    orderId: string;
    actorUid?: string;
    actorRole: OrderAuditEntry['actorRole'];
    action: string;
    previousStatus?: string;
    newStatus?: string;
    note?: string;
    meta?: Record<string, string | number | boolean>;
  }): void {
    this.db
      .prepare(`
        INSERT INTO order_audit_history (id, order_id, timestamp, actor_uid, actor_role, action, previous_status, new_status, note, meta_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        `OA-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        params.orderId,
        new Date().toISOString(),
        params.actorUid || null,
        params.actorRole,
        params.action,
        params.previousStatus || null,
        params.newStatus || null,
        params.note || null,
        params.meta ? JSON.stringify(params.meta) : null
      );
  }

  public listOrderAuditHistory(orderId: string): OrderAuditEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM order_audit_history WHERE order_id = ? ORDER BY timestamp ASC')
      .all(orderId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      orderId: String(r.order_id),
      timestamp: String(r.timestamp),
      actorUid: r.actor_uid ? String(r.actor_uid) : undefined,
      actorRole: String(r.actor_role) as OrderAuditEntry['actorRole'],
      action: String(r.action),
      previousStatus: r.previous_status ? String(r.previous_status) : undefined,
      newStatus: r.new_status ? String(r.new_status) : undefined,
      note: r.note ? String(r.note) : undefined,
      meta: r.meta_json ? (JSON.parse(String(r.meta_json)) as Record<string, string | number | boolean>) : undefined,
    }));
  }

  public appendGlobalAudit(params: {
    actorRole: AuditLogEntry['actorRole'];
    action: string;
    orderId?: string;
    meta?: Record<string, string | number | boolean>;
  }): void {
    this.db
      .prepare(
        'INSERT INTO audit_log (id, timestamp, actor_role, action, order_id, meta_json) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        `AUD-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        new Date().toISOString(),
        params.actorRole,
        params.action,
        params.orderId || null,
        params.meta ? JSON.stringify(params.meta) : null
      );
  }

  public listGlobalAudit(): AuditLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM audit_log ORDER BY timestamp DESC LIMIT 250')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      timestamp: String(r.timestamp),
      actorRole: String(r.actor_role) as AuditLogEntry['actorRole'],
      action: String(r.action),
      orderId: r.order_id ? String(r.order_id) : undefined,
      meta: r.meta_json ? (JSON.parse(String(r.meta_json)) as Record<string, string | number | boolean>) : undefined,
    }));
  }
}
