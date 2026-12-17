# DukaLink UG Security Specification (Customer, Seller, Rider & Admin RBAC)

## 1. Data Invariants
1. **No Self-Assigned Admin Role**: An unprivileged user creating `/users/{uid}` must have `role` in `["customer", "merchant", "rider"]` and `suspended == false` (if present). Only an existing verified Admin (`isAdmin()`) may set `role == "admin"`, toggle `suspended`, or create `/admins/{uid}`.
2. **Email Verification Mandatory**: Every authenticated write requires `request.auth.token.email_verified == true`.
3. **Shop Verification & Suspension Integrity**: When a shop owner creates `/shops/{shopId}`, `kycStatus` must be `"pending"`, `verifiedBadge` must be `false`, and `suspended` (if present) must be `false`. Only `isAdmin()` may transition `kycStatus`, toggle `verifiedBadge`, or suspend a shop.
4. **Master Gate on KYC PII**: Access to `/shops/{shopId}/kyc/profile` requires verifying the parent `/shops/{shopId}` document exists and its `ownerUid == request.auth.uid` (or `isAdmin()`).
5. **PII Isolation**: Email/phone/addresses in `/users/{uid}/private/info` and NIN/payout details in `/shops/{shopId}/kyc/profile` are strictly inaccessible to public shoppers or other merchants.
6. **Immutable Ownership & Timestamps**: `uid`, `ownerUid`, `id`, and `createdAt` cannot change after creation, and `createdAt`/`updatedAt` must equal `request.time`.
7. **Server-Authoritative Orders & 6-Digit OTP Security**: All COD orders, order items, private buyer-seller chat threads, persistent notifications, analytics events, delivery status transitions, payment confirmations, and hashed 6-digit OTP verification attempts live in the server-side SQLite database (`data/dukalink.sqlite`) behind Firebase ID token / signed guest-order token validation, rate limiting, and audit logs. Plain 6-digit OTPs are never exposed to sellers, riders, public APIs, or analytics.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Self-Admin Escalation on User Create**: `POST /users/uid123` with `{ uid: "uid123", displayName: "Attacker", role: "admin" }` by non-admin -> `PERMISSION_DENIED`.
2. **Role Escalation on User Update**: `PATCH /users/uid123` updating `role: "admin"` by owner `uid123` -> `PERMISSION_DENIED`.
3. **Unverified Email Spoofing**: Request with `token.email = "aronmilahela@gmail.com"` and `token.email_verified = false` -> `PERMISSION_DENIED`.
4. **Ghost / Shadow Field Injection**: `POST /shops/shop1` including extra field `isFeatured: true` -> `PERMISSION_DENIED`.
5. **Self-Verified Badge Bypass**: Owner creating `/shops/shop1` with `kycStatus: "verified"` and `verifiedBadge: true` -> `PERMISSION_DENIED`.
6. **Owner Modifying Verification Badge on Update**: Owner `PATCH /shops/shop1` touching `verifiedBadge` or `suspended` -> `PERMISSION_DENIED`.
7. **Terminal KYC Lock Bypass**: Owner attempting to modify `/shops/shop1` `kycStatus` after `"verified"` -> `PERMISSION_DENIED`.
8. **Cross-Owner Shop Hijack**: User B updating `/shops/shop1` owned by User A -> `PERMISSION_DENIED`.
9. **ID Poisoning (>128 chars / invalid chars)**: Creating `/shops/${"a".repeat(200)}` or `/shops/shop..slash` -> `PERMISSION_DENIED`.
10. **PII Cross-Read on User Private Info**: Non-owner User B reading `/users/uidA/private/info` -> `PERMISSION_DENIED`.
11. **PII Cross-Read on Shop KYC**: Non-owner User B reading `/shops/shopA/kyc/profile` -> `PERMISSION_DENIED`.
12. **Blanket List Scraping**: Unprivileged merchant querying `collection(db, "shops")` without `where("ownerUid", "==", uid)` -> `PERMISSION_DENIED`.
