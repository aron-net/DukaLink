export type RoleView = 'buyer' | 'product' | 'orders' | 'merchant' | 'rider' | 'admin';

export type UserRole = 'customer' | 'merchant' | 'rider' | 'admin';

export type MobileNetwork = 'MTN_MOMO' | 'AIRTEL_MONEY';

export type PaymentMode = 'cod' | 'escrow_full' | 'hybrid_pod';

export type PaymentMethod = 'COD' | 'MOMO_FUTURE';

export type DeliveryRule = 'buyer_pays' | 'free_over_100k' | 'seller_absorbs';

export type DeliveryZoneId =
  | 'kampala_central'
  | 'ntinda_kira_najjera'
  | 'entebbe_mukono'
  | 'upcountry_bus';

export interface DeliveryZone {
  id: DeliveryZoneId;
  label: string;
  areas: string;
  feeUgx: number;
  eta: string;
}

export interface DeliveryCoords {
  lat: number;
  lng: number;
}

export type DeliveryTrackingStage =
  | 'awaiting_dispatch'
  | 'picked_up'
  | 'on_the_way'
  | 'delivered';

// Explicit 12-status model across delivery & payment axes
export type DeliveryStatus =
  | 'Pending'
  | 'Accepted'
  | 'Rejected'
  | 'Preparing'
  | 'Ready for Delivery'
  | 'Out for Delivery'
  | 'Delivery Verification Pending'
  | 'Delivered'
  | 'Cancelled';

export type PaymentStatus = 'Payment Pending' | 'Paid';

export type OrderLifecycleStatus =
  | DeliveryStatus
  | PaymentStatus
  | 'Completed';

// Legacy status kept for compatibility & future Phase 2 Mobile Money / Escrow activation
export type OrderStatus =
  | 'cod_pending'
  | 'escrow_paid'
  | 'pod_deposit_paid'
  | 'completed'
  | 'failed_pod'
  | 'dispute_locked'
  | 'cancelled';

export type KycStatus = 'verified' | 'pending' | 'rejected';

export type PayoutStatus =
  | 'cod_seller_direct'
  | 'held_in_escrow'
  | 'disbursed'
  | 'held_kyc_review'
  | 'blocked_dispute';

export type CollectionVerificationStatus =
  | 'SUCCEEDED'
  | 'FAILED'
  | 'PENDING'
  | 'INDETERMINATE';

export interface MerchantProfile {
  id: string;
  shopName: string;
  handle: string;
  location: string;
  category: string;
  description?: string;
  rating: number;
  reviewCount: number;
  tiktokHandle: string;
  whatsappNumber: string;
  phone?: string;
  avatarUrl: string;
  logoUrl?: string;
  coverUrl?: string;
  deliveryFeeUgx?: number;
  deliveryAreas?: string;
  ownerFullName: string;
  nin: string;
  momoRegisteredName: string;
  momoNumber: string;
  kycStatus: KycStatus;
  kycSubmittedAt: string;
  verifiedBadge: boolean;
  suspended?: boolean;
  ownerUid?: string;
  ownerEmail?: string;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  phone?: string;
  defaultDistrict?: string;
  defaultTownArea?: string;
  defaultAddress?: string;
  defaultLandmark?: string;
  suspended: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminRecord {
  uid: string;
  email: string;
  displayName: string;
  addedByUid?: string;
  createdAt: string;
}

export interface AuthSessionUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  role: UserRole;
  ownedMerchantIds: string[];
  phone?: string;
  defaultDistrict?: string;
  defaultTownArea?: string;
  defaultAddress?: string;
  defaultLandmark?: string;
  suspended?: boolean;
}

export interface Product {
  id: string;
  slug: string;
  merchantId: string;
  title: string;
  category: string;
  description?: string;
  priceUgx: number;
  discountPriceUgx?: number;
  variants: string[];
  outOfStockVariants?: string[];
  pinnedForTikTok?: boolean;
  tiktokVideoTitle?: string;
  deliveryRule: DeliveryRule;
  imageUrl: string;
  images?: string[];
  videoUrl?: string;
  stockQuantity: number;
  inStock: boolean;
  createdAt: string;
  fraudFlags?: string[];
  viewsCount?: number;
  clicksCount?: number;
  whatsappSharesCount?: number;
  socialSharesCount?: number;
  enquiriesCount?: number;
}

export interface OrderItem {
  productId: string;
  merchantId?: string;
  slug?: string;
  title: string;
  variant: string;
  priceUgx: number;
  quantity: number;
  imageUrl: string;
}

export interface OrderAuditEntry {
  id: string;
  orderId: string;
  timestamp: string;
  actorUid?: string;
  actorRole: 'buyer' | 'merchant' | 'rider' | 'admin' | 'system';
  action: string;
  previousStatus?: string;
  newStatus?: string;
  note?: string;
  meta?: Record<string, string | number | boolean>;
}

export interface OrderMessage {
  id: string;
  orderId: string;
  senderUid: string;
  senderRole: 'buyer' | 'merchant' | 'rider' | 'admin';
  senderName: string;
  message: string;
  imageUrl?: string;
  readByBuyer: boolean;
  readBySeller: boolean;
  readByRider: boolean;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  recipientUid: string;
  recipientRole: UserRole;
  title: string;
  body: string;
  type:
    | 'new_order'
    | 'order_status'
    | 'new_message'
    | 'order_cancelled'
    | 'delivery_assigned'
    | 'delivery_verified'
    | 'payment_confirmed'
    | 'security_alert';
  relatedOrderId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface AnalyticsEvent {
  id: string;
  productId: string;
  merchantId: string;
  eventType:
    | 'view'
    | 'link_click'
    | 'whatsapp_share'
    | 'social_share'
    | 'enquiry'
    | 'order_confirmed';
  source?: string;
  createdAt: string;
}

export interface ProductReview {
  id: string;
  productId: string;
  orderId: string;
  merchantId: string;
  buyerName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface ProductReport {
  id: string;
  productId: string;
  merchantId: string;
  reporterName: string;
  reporterUid?: string;
  reason: string;
  status: 'open' | 'reviewed' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
}

export interface DisputeReport {
  id: string;
  orderId: string;
  merchantId: string;
  openedByUid?: string;
  openedByRole: 'buyer' | 'merchant' | 'rider';
  openedByName: string;
  reason: string;
  status: 'open' | 'under_review' | 'resolved';
  resolutionNote?: string;
  createdAt: string;
  resolvedAt?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  merchantId: string;
  buyerUid?: string;
  buyerName: string;
  buyerPhone: string;
  district?: string;
  townArea?: string;
  deliveryAddress?: string;
  deliveryInstructions?: string;
  deliveryZoneId: DeliveryZoneId;
  deliveryZoneLabel: string;
  deliveryLandmark: string;
  deliveryCoords?: DeliveryCoords;
  deliveryStage?: DeliveryTrackingStage;
  deliveryMode?: 'self' | 'rider';
  assignedRiderUid?: string;
  riderName?: string;
  riderPhone?: string;
  items: OrderItem[];
  subtotalUgx: number;
  baseDeliveryFeeUgx: number;
  buyerDeliveryFeeUgx: number;
  deliveryFeeUgx: number;
  sellerAbsorbedDeliveryUgx: number;
  platformFeeUgx: number;
  sellerNetUgx: number;
  totalUgx: number;
  paymentMethod: PaymentMethod;
  paymentMode: PaymentMode;
  network: MobileNetwork;
  amountPaidUpfrontUgx: number;
  balanceDueOnDeliveryUgx: number;
  lifecycleStatus: OrderLifecycleStatus;
  deliveryStatus: DeliveryStatus;
  paymentStatus: PaymentStatus;
  rejectionReason?: string;
  cancellationReason?: string;
  paymentCollectedBy?: string;
  paymentCollectedRole?: UserRole;
  paymentCollectedAt?: string;
  paymentMethodCollected?: 'Cash' | 'Future_MoMo';
  verifiedDeliveryAt?: string;
  verifiedByUid?: string;
  verifiedByRole?: UserRole;
  buyerConfirmedReceiptAt?: string;
  deliveryOtp?: string;
  otpFailedAttempts: number;
  otpRemainingAttempts?: number;
  otpLockedAt?: string;
  otpLockedUntil?: string;
  otpVisibleCode?: string;
  guestAccessToken?: string;
  unreadMessageCount?: number;
  status: OrderStatus;
  externalReference: string;
  paymentVerificationStatus: CollectionVerificationStatus;
  payoutStatus: PayoutStatus;
  payoutRef?: string;
  payoutHoldReason?: string;
  momoTransactionRef: string;
  createdAt: string;
  completedAt?: string;
  auditHistory?: OrderAuditEntry[];
}

export type BuyerTrustTier = 'trusted' | 'watchlist' | 'flagged';

export interface BuyerTrustProfile {
  phone: string;
  name: string;
  completedOrders: number;
  failedPodCount: number;
  totalSpentUgx: number;
  trustTier: BuyerTrustTier;
  lastOrderAt: string;
  note?: string;
}

export interface FraudSignal {
  id: string;
  merchantId: string;
  productId?: string;
  orderId?: string;
  signalType:
    | 'PRICE_ANOMALY'
    | 'DUPLICATE_IMAGE'
    | 'OTP_BRUTE_FORCE'
    | 'KYC_NAME_MISMATCH'
    | 'POD_ABUSE'
    | 'REPORTED_LISTING';
  severity: 'medium' | 'high';
  summary: string;
  createdAt: string;
  resolved: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorRole: 'buyer' | 'merchant' | 'rider' | 'admin' | 'system';
  action: string;
  orderId?: string;
  meta?: Record<string, string | number | boolean>;
}

export interface PlatformState {
  merchants: MerchantProfile[];
  activeMerchantId: string;
  products: Product[];
  orders: Order[];
  buyerProfiles: BuyerTrustProfile[];
  fraudSignals: FraudSignal[];
  auditLog: AuditLogEntry[];
  reviews?: ProductReview[];
  productReports?: ProductReport[];
  disputes?: DisputeReport[];
  adminUids?: string[];
  gatewayMode?: 'sandbox' | 'live';
}
