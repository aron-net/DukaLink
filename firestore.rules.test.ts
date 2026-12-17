/**
 * DukaLink UG Security Rules Verification Suite (Phase 0 TDD Spec)
 * Maps each of the Dirty Dozen attack payloads from security_spec.md
 * to the hardened predicates enforced in firestore.rules.
 */

export interface SecurityTestCase {
  id: string;
  title: string;
  collectionPath: string;
  actor: 'anonymous' | 'unverified_email' | 'customer_a' | 'merchant_a' | 'merchant_b' | 'admin';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  payload?: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    title: 'Self-assigned admin role on /users/{uid} create',
    collectionPath: '/users/merchant_a',
    actor: 'merchant_a',
    operation: 'create',
    payload: { uid: 'merchant_a', displayName: 'Fake Admin', role: 'admin' },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    title: 'Role escalation on /users/{uid} update',
    collectionPath: '/users/customer_a',
    actor: 'customer_a',
    operation: 'update',
    payload: { role: 'admin' },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    title: 'Unverified email spoofing bootstrapped admin email',
    collectionPath: '/admins/attacker',
    actor: 'unverified_email',
    operation: 'create',
    payload: { uid: 'attacker', email: 'aronmilahela@gmail.com', grantedBy: 'attacker' },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    title: 'Shadow/ghost field injection on /shops/{shopId} create',
    collectionPath: '/shops/shop_1',
    actor: 'merchant_a',
    operation: 'create',
    payload: { id: 'shop_1', ownerUid: 'merchant_a', isFeatured: true },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    title: 'Self-verified badge on shop creation',
    collectionPath: '/shops/shop_1',
    actor: 'merchant_a',
    operation: 'create',
    payload: { id: 'shop_1', ownerUid: 'merchant_a', kycStatus: 'verified', verifiedBadge: true },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    title: 'Shop owner updating verifiedBadge or suspended directly',
    collectionPath: '/shops/shop_1',
    actor: 'merchant_a',
    operation: 'update',
    payload: { verifiedBadge: true, suspended: false },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    title: 'Shop owner changing kycStatus after verification',
    collectionPath: '/shops/shop_1',
    actor: 'merchant_a',
    operation: 'update',
    payload: { kycStatus: 'verified' },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    title: 'Cross-owner shop modification',
    collectionPath: '/shops/shop_1',
    actor: 'merchant_b',
    operation: 'update',
    payload: { shopName: 'Hijacked Shop' },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    title: 'ID poisoning with oversized ID string',
    collectionPath: `/shops/${'x'.repeat(200)}`,
    actor: 'merchant_a',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    title: 'Cross-user read of private email/phone/address PII',
    collectionPath: '/users/merchant_a/private/info',
    actor: 'merchant_b',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    title: 'Cross-user read of shop NIN & KYC PII',
    collectionPath: '/shops/shop_1/kyc/profile',
    actor: 'merchant_b',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    title: 'Unscoped collection list query on /shops',
    collectionPath: '/shops',
    actor: 'merchant_a',
    operation: 'list',
    expectedOutcome: 'PERMISSION_DENIED',
  },
];
