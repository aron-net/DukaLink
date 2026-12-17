import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAPPED_ADMIN_EMAIL = 'aronmilahela@gmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function signInWithGooglePopup(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutStaffUser(): Promise<void> {
  await signOut(auth);
}

export async function syncAuthenticatedUserToFirestore(
  user: User,
  merchantId?: string,
  preferredRole?: 'customer' | 'merchant' | 'rider' | 'admin'
): Promise<void> {
  if (!user.uid || !user.email || !user.emailVerified) return;

  const isBootstrappedAdmin =
    user.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
  const userPath = `users/${user.uid}`;
  const privatePath = `users/${user.uid}/private/info`;

  try {
    const existingSnap = await getDoc(doc(db, 'users', user.uid));
    const desiredRole = isBootstrappedAdmin
      ? 'admin'
      : preferredRole || (merchantId ? 'merchant' : 'customer');
    const displayName = (user.displayName || user.email.split('@')[0] || 'DukaLink User').slice(
      0,
      80
    );

    if (!existingSnap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName,
        role: desiredRole,
        suspended: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (merchantId) {
        payload.merchantId = merchantId;
      }
      await setDoc(doc(db, 'users', user.uid), payload);
    } else if (merchantId || preferredRole) {
      const patch: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (merchantId) patch.merchantId = merchantId;
      if (preferredRole && !isBootstrappedAdmin && existingSnap.data()?.role !== 'admin') {
        patch.role = preferredRole;
      }
      await setDoc(doc(db, 'users', user.uid), patch, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  try {
    await setDoc(
      doc(db, 'users', user.uid, 'private', 'info'),
      {
        uid: user.uid,
        email: user.email.slice(0, 160),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

export async function syncShopRegistrationToFirestore(params: {
  user: User;
  shopId: string;
  shopName: string;
  handle: string;
  location: string;
  category: string;
  description?: string;
  tiktokHandle: string;
  ownerFullName: string;
  nin: string;
  momoRegisteredName: string;
  momoNumber: string;
  whatsappNumber: string;
  deliveryFeeUgx?: number;
  deliveryAreas?: string;
}): Promise<void> {
  const { user, shopId } = params;
  const shopPath = `shops/${shopId}`;
  const kycPath = `shops/${shopId}/kyc/profile`;

  try {
    const existingShop = await getDoc(doc(db, 'shops', shopId));
    if (!existingShop.exists()) {
      await setDoc(doc(db, 'shops', shopId), {
        id: shopId,
        ownerUid: user.uid,
        shopName: params.shopName.trim().slice(0, 80),
        handle: params.handle.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40) || 'shop',
        location: params.location.trim().slice(0, 120),
        category: params.category.trim().slice(0, 80),
        description: (params.description || '').trim().slice(0, 400),
        tiktokHandle: params.tiktokHandle.trim().slice(0, 60),
        whatsappNumber: params.whatsappNumber.trim().slice(0, 20),
        deliveryFeeUgx: params.deliveryFeeUgx ?? 5000,
        deliveryAreas: (params.deliveryAreas || 'Kampala, Wakiso, Entebbe, Mukono').slice(0, 200),
        kycStatus: 'pending',
        verifiedBadge: false,
        suspended: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, shopPath);
  }

  try {
    await setDoc(doc(db, 'shops', shopId, 'kyc', 'profile'), {
      shopId,
      ownerUid: user.uid,
      ownerFullName: params.ownerFullName.trim().slice(0, 100),
      nin: params.nin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20),
      momoRegisteredName: params.momoRegisteredName.trim().slice(0, 100),
      momoNumber: params.momoNumber.trim().slice(0, 20),
      whatsappNumber: params.whatsappNumber.trim().slice(0, 20),
      submittedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, kycPath);
  }
}
