import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  isSignInWithEmailLink,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { INITIAL_SETTINGS } from '../data/seedData';
import { auth, firebaseApiKey, googleAuthProvider } from '../lib/firebase';
import { buildChatWsUrl } from '../services/chatClient';
import {
  exchangeRepository,
  localRepository,
  readAdminBonusSettingsBackup,
  writeAdminBonusSettingsBackup,
  type AssignAdminInput,
  type CreateOrderInput,
  type ReceiptTargetMeta,
} from '../services/exchangeRepository';
import type {
  AdminAccessLevel,
  AdminMember,
  AppNotification,
  ClientPayoutProfile,
  GlobalSettings,
  Master,
  MasterIntegration,
  Order,
  OrderStatus,
  PaymentReceiptSubmission,
  PayoutRequest,
  PriceItem,
  Transaction,
  UserRole,
  XpHistoryEntry,
} from '../types/domain';
import {
  applyAutomaticDebtBlocks,
  authenticateAdminByEmail,
  buildLocalDataKeysToClear,
  buildOrderAlertSignature,
  canUserSeeAdminButton,
  CLIENT_AUTH_STORAGE_KEY,
  COOKIE_NOTICE_STORAGE_KEY,
  DEFAULT_CITY,
  type DemoCleanupSummary,
  detectOrderSnapshotAlerts,
  FIREBASE_EMAIL_LINK_STORAGE_KEY,
  type GoogleAuthCompletionInput,
  type GoogleAuthFlowResult,
  type GoogleUserClaimsInput,
  isAdminProfile,
  isValidEmailAddress,
  mapFirebaseAuthError,
  mapFirebaseGoogleAuthError,
  maskEmailAddress,
  MASTER_AUTH_STORAGE_KEY,
  mergeSettingsPreservingSaved,
  normalizeCity,
  normalizeFirebaseEmailLinkInput,
  normalizePhoneDigits,
  normalizeReferralCode,
  normalizeTelegramUsername,
  type OrderSnapshotAlert,
  parseCookieConsentRecord,
  parseFirebaseEmailLinkUrl,
  parsePendingFirebaseEmailContext,
  parseRefQueryParam,
  parseRoleQueryParam,
  partitionOrdersByAutoDelete,
  partitionTrashedOrdersByRetention,
  PDN_CONSENTS_STORAGE_KEY,
  type PendingFirebaseEmailContext,
  pickDefaultMasterId,
  PRIMARY_SUPERADMIN_EMAIL,
  rateOrderGamificationUpdate,
  REF_CODE_STORAGE_KEY,
  resolveInitialEntryState,
  ROLE_CONFIRMED_STORAGE_KEY,
  serializeCookieConsentRecord,
  serializePendingFirebaseEmailContext,
  type InviteRegistrationInput,
} from '../utils/exchangeLogic';
import {
  PUSH_BROADCAST_CHANNEL_NAME,
  PushEventDeduplicator,
  getClientPushViewerKey,
  getPushPermissionState,
  isCurrentBrowserIosNonStandalone,
  isPushNotificationSupported,
  playNotificationSound,
  prefetchVapidPublicKey,
  setupGlobalAudioUnlock,
  subscribeToPushFromUserClick,
  syncAppIconBadge,
  triggerDelayedTestPush,
  unlockAudioContext,
  unsubscribeCurrentDevicePush,
  verifyAndHealPushSubscription,
  type PushIdentity,
} from '../utils/pushNotifications';
import {
  clearMasterSessionBackup,
  isClientDemoModeEnabled,
  isDemoProfileId,
  mergeAccountsByStableKey,
  readMasterSessionBackup,
  writeMasterSessionBackup,
} from '../utils/userContract';
import type { PrivacyModalTab } from '../components/PrivacyPolicyModal';

function isAdminEntryUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('admin') === '1' || window.location.pathname === '/admin';
}

function clearAdminEntryUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    if (url.searchParams.has('admin')) {
      url.searchParams.delete('admin');
      changed = true;
    }
    if (url.pathname === '/admin') {
      url.pathname = '/';
      changed = true;
    }
    if (changed) {
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // ignore
  }
}

function clearRoleQueryParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('role')) {
      url.searchParams.delete('role');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // ignore
  }
}

function clearAutostartQueryParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('autostart')) {
      url.searchParams.delete('autostart');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // ignore
  }
}

function clearRefQueryParam(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('ref')) {
      url.searchParams.delete('ref');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // ignore
  }
}

function readPendingRefCodeFromStorage(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = normalizeReferralCode(window.localStorage.getItem(REF_CODE_STORAGE_KEY));
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

function writePendingRefCodeToStorage(code: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = normalizeReferralCode(code);
    if (clean) {
      window.localStorage.setItem(REF_CODE_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(REF_CODE_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function clearFirebaseEmailLinkParams(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const keys = ['mode', 'oobCode', 'apiKey', 'lang', 'continueUrl', 'emailRole', 'tenantId'];
    let changed = false;
    for (const k of keys) {
      if (url.searchParams.has(k)) {
        url.searchParams.delete(k);
        changed = true;
      }
    }
    if (changed) {
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    // ignore
  }
}

function readPendingFirebaseEmailFromStorage(): PendingFirebaseEmailContext | null {
  if (typeof window === 'undefined') return null;
  try {
    return parsePendingFirebaseEmailContext(
      window.localStorage.getItem(FIREBASE_EMAIL_LINK_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}

function writePendingFirebaseEmailToStorage(ctx: PendingFirebaseEmailContext | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!ctx) {
      window.localStorage.removeItem(FIREBASE_EMAIL_LINK_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        FIREBASE_EMAIL_LINK_STORAGE_KEY,
        serializePendingFirebaseEmailContext(ctx)
      );
    }
  } catch {
    // ignore
  }
}

function readConfirmedRoleFromStorage(): UserRole | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ROLE_CONFIRMED_STORAGE_KEY);
    if (raw === 'client' || raw === 'master' || raw === 'admin') {
      return raw;
    }
  } catch {
    // ignore
  }
  return null;
}

function writeConfirmedRoleToStorage(role: UserRole): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ROLE_CONFIRMED_STORAGE_KEY, role);
  } catch {
    // ignore
  }
}

function readAuthFlagFromStorage(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

function writeAuthFlagToStorage(key: string, value: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) {
      window.localStorage.setItem(key, 'true');
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}

const CLIENT_NAME_STORAGE_KEY = 'santeh_client_name';

function readClientNameFromStorage(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(CLIENT_NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function writeClientNameToStorage(name: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = name.trim();
    if (clean) {
      window.localStorage.setItem(CLIENT_NAME_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(CLIENT_NAME_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export type StartGoogleAuthResult =
  | {
      ok: true;
      status: 'authenticated';
      accountType: 'client' | 'master' | 'admin';
      isAdmin: boolean;
      displayName: string;
      isNewRegistration?: boolean;
    }
  | {
      ok: true;
      status: 'needs_completion';
      role: 'client' | 'master';
      prefill: {
        fullName: string;
        email: string;
        phone: string;
        city: string;
      };
      idToken: string;
      claims: GoogleUserClaimsInput;
    }
  | { ok: false; error: string };

export type CompleteGoogleAuthResult =
  | {
      ok: true;
      accountType: 'client' | 'master' | 'admin';
      isAdmin: boolean;
      displayName: string;
      isNewRegistration?: boolean;
      verifiedByInvite?: boolean;
    }
  | { ok: false; error: string };

interface AppState {
  isLoading: boolean;
  isSettingsLoaded: boolean;
  role: UserRole;
  needsRoleSelection: boolean;
  theme: 'light' | 'dark';
  clientPhone: string;
  clientCity: string;
  clientName: string;
  activeMasterId: string;
  activeAdminId: string;
  settings: GlobalSettings;
  priceList: PriceItem[];
  masters: Master[];
  admins: AdminMember[];
  orders: Order[];
  trashedOrders: Order[];
  transactions: Transaction[];
  paymentReceipts: PaymentReceiptSubmission[];
  notifications: AppNotification[];
  integrations: MasterIntegration[];
  payoutRequests: PayoutRequest[];
  clientPayoutProfiles: ClientPayoutProfile[];
}

interface AppContextValue {
  isLoading: boolean;
  isSettingsLoaded: boolean;
  backendMode: 'supabase' | 'local';
  role: UserRole;
  needsRoleSelection: boolean;
  isClientAuthenticated: boolean;
  setClientAuthenticated: (authenticated: boolean) => void;
  isMasterAuthenticated: boolean;
  confirmInitialRole: (role: 'client' | 'master') => void;
  setRole: (role: UserRole) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  clientPhone: string;
  setClientPhone: (phone: string) => void;
  clientCity: string;
  setClientCity: (city: string) => void;
  clientName: string;
  setClientName: (name: string) => void;
  signInClientByPhone: (phone: string) => Promise<{ ok: true; requiresOtp: boolean } | { ok: false; error: string }>;
  verifyClientOtp: (phone: string, token: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  activeMasterId: string;
  setActiveMasterId: (id: string) => void;
  activeMaster: Master | undefined;
  settings: GlobalSettings;
  updateSettings: (
    next: Partial<GlobalSettings>
  ) => Promise<
    | {
        ok: true;
        settings: GlobalSettings;
        deletedCount: number;
        trashedCount: number;
        permanentlyDeletedCount: number;
      }
    | { ok: false; error: string }
  >;
  priceList: PriceItem[];
  addPriceItem: (item: Omit<PriceItem, 'id'>) => Promise<void>;
  updatePriceItem: (id: string, patch: Partial<PriceItem>) => Promise<void>;
  deletePriceItem: (id: string) => Promise<void>;
  masters: Master[];
  registerMaster: (input: InviteRegistrationInput) => Promise<{ ok: true; master: Master } | { ok: false; error: string }>;
  loginUser: (
    identifier: string
  ) => Promise<
    | { ok: true; accountType: 'master' | 'admin' | 'client'; isAdmin: boolean; displayName: string }
    | { ok: false; error: string }
  >;
  startGoogleAuth: (role: 'client' | 'master') => Promise<StartGoogleAuthResult>;
  completeGoogleAuth: (params: {
    role: 'client' | 'master';
    completion: GoogleAuthCompletionInput;
    fallbackIdToken?: string;
    fallbackClaims?: GoogleUserClaimsInput;
  }) => Promise<CompleteGoogleAuthResult>;
  pendingFirebaseEmail: PendingFirebaseEmailContext | null;
  incomingEmailLinkPrompt: {
    linkUrl: string;
    role: 'client' | 'master';
    maskedEmail?: string;
    error?: string;
  } | null;
  pendingAutoEmailCompletion: Extract<StartGoogleAuthResult, { ok: true; status: 'needs_completion' }> | null;
  consumeAutoEmailCompletion: () => void;
  emailLinkAutoBusy: boolean;
  sendFirebaseEmailAuthLink: (params: {
    email: string;
    role: 'client' | 'master';
    mode: 'login' | 'register';
    completion?: GoogleAuthCompletionInput;
  }) => Promise<{ ok: true; email: string } | { ok: false; error: string }>;
  requestPhoneEmailAuth: (params: {
    role: 'client' | 'master';
    identifier: string;
  }) => Promise<{ ok: true; maskedEmail: string } | { ok: false; error: string }>;
  verifyFirebaseEmailLink: (params: {
    role: 'client' | 'master';
    email: string;
    linkOrCode: string;
    completion?: GoogleAuthCompletionInput;
  }) => Promise<StartGoogleAuthResult>;
  clearPendingFirebaseEmail: () => void;
  updateMasterCity: (masterId: string, city: string) => Promise<void>;
  updateMasterSbp: (
    masterId: string,
    sbpPhone: string,
    sbpBankName: string
  ) => Promise<{ ok: true; sbpPhone: string; sbpBankName: string } | { ok: false; error: string }>;
  toggleMasterBlock: (masterId: string) => Promise<void>;
  clearMasterReviewFlag: (masterId: string) => Promise<void>;
  clearMasterDebt: (masterId: string) => Promise<void>;
  setMasterDebt: (masterId: string, newDebt: number, reason?: string) => Promise<void>;
  activateMasterBooster: (
    boosterId: string,
    targetOrderId?: string
  ) => Promise<{ ok: true; updatedMaster: Master; updatedOrder?: Order } | { ok: false; error: string }>;
  adjustMasterXp: (
    masterId: string,
    delta: number,
    reason: string
  ) => Promise<{ ok: true; updatedMaster: Master; entry: XpHistoryEntry } | { ok: false; error: string }>;
  payoutRequests: PayoutRequest[];
  clientPayoutProfiles: ClientPayoutProfile[];
  ensureClientReferralProfile: (params: {
    clientPhone: string;
    clientName?: string;
    city?: string;
    refCode?: string;
  }) => Promise<{ ok: true; profile: ClientPayoutProfile } | { ok: false; error: string }>;
  saveClientPayoutRequisites: (params: {
    clientId?: string;
    clientPhone: string;
    clientName?: string;
    payout_phone: string;
    payout_bank: string;
  }) => Promise<{ ok: true; profile: ClientPayoutProfile } | { ok: false; error: string }>;
  createPayoutRequest: (params: {
    clientPhone: string;
    clientName?: string;
    amount: number;
  }) => Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }>;
  markPayoutRequestTransferred: (params: {
    requestId: string;
    masterId: string;
    receiptUrl: string;
    comment?: string;
  }) => Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }>;
  confirmPayoutRequestAsClient: (params: {
    requestId: string;
    clientPhone: string;
  }) => Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }>;
  adminConfirmPayoutRequest: (
    requestId: string
  ) => Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }>;
  adminRejectPayoutRequest: (
    requestId: string,
    reason?: string
  ) => Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }>;
  orders: Order[];
  trashedOrders: Order[];
  trashOrder: (orderId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  restoreOrder: (orderId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  permanentlyDeleteOrder: (orderId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  emptyOrderTrash: () => Promise<{ ok: true; deletedCount: number } | { ok: false; error: string }>;
  createOrder: (input: CreateOrderInput) => Promise<Order>;
  claimOrder: (orderId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  advanceOrderStatus: (orderId: string, nextStatus: Exclude<OrderStatus, 'searching' | 'completed'>) => Promise<void>;
  uploadJobPhoto: (orderId: string, fileOrDataUrl: File | string) => Promise<string>;
  attachOrderAfterPhoto: (orderId: string, afterPhotoUrl: string) => void;
  completeOrder: (
    orderId: string,
    opts?: { finalTotal?: number; enteredPin?: string; afterPhotoUrl?: string }
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  cancelOrderByMaster: (
    orderId: string,
    reason: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  confirmClientCancellation: (orderId: string, confirmed: boolean) => Promise<void>;
  rateOrder: (orderId: string, rating: number, review?: string) => Promise<void>;
  transactions: Transaction[];
  paymentReceipts: PaymentReceiptSubmission[];
  submitPaymentReceipt: (
    masterId: string,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string,
    meta?: ReceiptTargetMeta
  ) => Promise<void>;
  approvePaymentReceipt: (receiptId: string) => Promise<void>;
  confirmP2pReceipt: (
    receiptId: string,
    creditorMasterId: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  bindMasterTelegram: (
    masterId: string,
    chatId: string,
    username: string | undefined,
    enabled: boolean
  ) => Promise<void>;
  notifications: AppNotification[];
  markNotificationsRead: () => Promise<void>;
  integrations: MasterIntegration[];
  saveMasterAvitoIntegration: (
    integration: Omit<MasterIntegration, 'updatedAt'>
  ) => Promise<MasterIntegration>;
  disconnectMasterAvito: (masterId: string) => Promise<void>;
  admins: AdminMember[];
  activeAdminId: string;
  setActiveAdminId: (id: string) => void;
  activeAdmin: AdminMember | undefined;
  hasAdminAccess: boolean;
  isAdminAuthenticated: boolean;
  authenticateAdmin: (email: string) => { ok: true } | { ok: false; error: string };
  logoutAdmin: () => void;
  logoutAppUser: () => void;
  openMasterPortalAsAdmin: (masterId: string) => void;
  assignAdmin: (
    input: AssignAdminInput
  ) => Promise<{ ok: true; admin: AdminMember } | { ok: false; error: string }>;
  updateAdminLevel: (
    adminId: string,
    accessLevel: AdminAccessLevel
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  revokeAdmin: (adminId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  resetDemoData: () => Promise<
    { ok: true; removed: DemoCleanupSummary } | { ok: false; error: string }
  >;
  seedDemoData: () => Promise<{ ok: true } | { ok: false; error: string }>;
  privacyModalOpen: boolean;
  privacyModalTab: PrivacyModalTab;
  openPrivacyModal: (tab?: PrivacyModalTab) => void;
  closePrivacyModal: () => void;
  setPrivacyModalTab: (tab: PrivacyModalTab) => void;
  cookieNoticeAccepted: boolean;
  acceptCookieNotice: () => void;
  recordLocalPdnConsent: (scope: string) => void;
  withdrawLocalPrivacyConsent: () => void;
  requestedOrderId: string | null;
  requestOpenOrder: (orderId: string | null) => void;
  incomingOrderAlert: OrderSnapshotAlert | null;
  dismissIncomingOrderAlert: () => void;
  appExtraBadgeCount: number;
  clientPushSupported: boolean;
  clientPushPermission: NotificationPermission | 'unsupported';
  clientPushEnabled: boolean;
  clientWsConnected: boolean;
  isIosNonStandalone: boolean;
  toggleClientPushNotifications: () => Promise<{ ok: boolean; message?: string }>;
  sendClientTestPush: (
    delaySeconds?: number
  ) => Promise<{ ok: boolean; scheduledInSeconds?: number; error?: string }>;
  bootstrapError: string | null;
  retryBootstrap: () => Promise<void>;
  pendingRefCode: string | null;
  refEntryIntent: 'client' | 'master' | null;
  clearPendingRefCode: () => void;
  consumeRefEntryIntent: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [initialEntrySource] = useState(() => {
    const isAdminAuth =
      typeof window !== 'undefined' &&
      window.localStorage.getItem('santeh_admin_auth') === 'true';
    return resolveInitialEntryState({
      search: typeof window !== 'undefined' ? window.location.search : '',
      pathname: typeof window !== 'undefined' ? window.location.pathname : '/',
      savedConfirmedRole: readConfirmedRoleFromStorage(),
      isAdminAuthenticated: isAdminAuth,
    });
  });

  const [state, setState] = useState<AppState>(() => ({
    isLoading: true,
    isSettingsLoaded: false,
    role: initialEntrySource.role,
    needsRoleSelection: initialEntrySource.needsRoleSelection,
    theme: 'light',
    clientPhone: '',
    clientCity: DEFAULT_CITY,
    clientName: readClientNameFromStorage(),
    activeMasterId: '',
    activeAdminId: '',
    settings: mergeSettingsPreservingSaved({
      defaults: INITIAL_SETTINGS,
      server: null,
      backup: readAdminBonusSettingsBackup(),
    }),
    priceList: [],
    masters: [],
    admins: [],
    orders: [],
    trashedOrders: [],
    transactions: [],
    paymentReceipts: [],
    notifications: [],
    integrations: [],
    payoutRequests: [],
    clientPayoutProfiles: [],
  }));

  const [requestedOrderId, setRequestedOrderId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const orderParam = params.get('order');
    return orderParam ? orderParam.trim() : null;
  });
  const [incomingOrderAlert, setIncomingOrderAlert] = useState<OrderSnapshotAlert | null>(null);
  const [clientPushPermission, setClientPushPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getPushPermissionState());
  const [clientPushEnabled, setClientPushEnabled] = useState<boolean>(false);
  const [clientWsConnected, setClientWsConnected] = useState<boolean>(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [isIosNonStandalone] = useState<boolean>(() => isCurrentBrowserIosNonStandalone());
  const [pendingRefCode, setPendingRefCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const urlRef = parseRefQueryParam(window.location.search);
    if (urlRef) {
      writePendingRefCodeToStorage(urlRef);
      return urlRef;
    }
    return readPendingRefCodeFromStorage();
  });
  const [refEntryIntent, setRefEntryIntent] = useState<'client' | 'master' | null>(() => {
    if (typeof window === 'undefined') return null;
    const urlRef = parseRefQueryParam(window.location.search);
    const urlRole = parseRoleQueryParam(window.location.search);
    if (urlRef && (urlRole === 'client' || urlRole === 'master')) {
      return urlRole;
    }
    return null;
  });

  const clearPendingRefCode = useCallback(() => {
    writePendingRefCodeToStorage(null);
    setPendingRefCode(null);
  }, []);

  const consumeRefEntryIntent = useCallback(() => {
    setRefEntryIntent(null);
  }, []);

  const hasSuccessfulServerHydrationRef = useRef<boolean>(false);
  const knownOrdersRef = useRef<Map<string, string> | null>(null);
  const knownNotifIdsRef = useRef<Set<string> | null>(null);
  const knownViewerScopeRef = useRef<string>('anon');
  const orderAlertDedupRef = useRef<PushEventDeduplicator>(new PushEventDeduplicator(20_000));
  const selfMutatedOrdersRef = useRef<Map<string, number>>(new Map());
  const alertContextRef = useRef<{
    viewerScope: string;
    role: UserRole;
    masterId: string;
    masterCity: string;
    clientPhone: string;
    isAdminAuth: boolean;
    isMasterAuth: boolean;
    isClientAuth: boolean;
  }>({
    viewerScope: 'anon',
    role: 'client',
    masterId: '',
    masterCity: DEFAULT_CITY,
    clientPhone: '',
    isAdminAuth: false,
    isMasterAuth: false,
    isClientAuth: false,
  });

  const markSelfOrderMutation = useCallback((orderId: string) => {
    if (!orderId) return;
    selfMutatedOrdersRef.current.set(orderId, Date.now() + 4_000);
  }, []);

  const requestOpenOrder = useCallback((orderId: string | null) => {
    setRequestedOrderId(orderId ? orderId.trim() : null);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('order')) {
        url.searchParams.delete('order');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (initialEntrySource.source === 'role_param') {
      writeConfirmedRoleToStorage(initialEntrySource.role);
      clearRoleQueryParam();
    }
    clearRefQueryParam();
  }, [initialEntrySource]);

  const hydrate = useCallback(async () => {
    try {
      const snapshot = await exchangeRepository.loadAll();
      const nowMs = Date.now();
      const ctx = alertContextRef.current;
      const nowIso = new Date().toISOString();
      const { kept: keptOrders, expired: newlyExpired } = partitionOrdersByAutoDelete(
        snapshot.orders,
        snapshot.settings
      );

      if (ctx.viewerScope !== 'anon') {
        if (knownViewerScopeRef.current !== ctx.viewerScope) {
          knownViewerScopeRef.current = ctx.viewerScope;
          knownOrdersRef.current = null;
          knownNotifIdsRef.current = null;
        }
        const detection = detectOrderSnapshotAlerts({
          viewerRole: ctx.role,
          activeMasterId: ctx.masterId || undefined,
          activeMasterCity: ctx.masterCity || undefined,
          clientPhone: ctx.clientPhone || undefined,
          orders: keptOrders,
          notifications: snapshot.notifications ?? [],
          prevOrderSignatures: knownOrdersRef.current,
          prevNotifIds: knownNotifIdsRef.current,
        });
        knownOrdersRef.current = detection.nextOrderSignatures;
        knownNotifIdsRef.current = detection.nextNotifIds;

        const freshAlerts = detection.alerts.filter((alert) => {
          if (alert.orderId) {
            const suppressUntil = selfMutatedOrdersRef.current.get(alert.orderId) ?? 0;
            if (suppressUntil > nowMs) return false;
          }
          return orderAlertDedupRef.current.shouldProcess(alert.id);
        });

        if (freshAlerts.length > 0) {
          const latest = freshAlerts[freshAlerts.length - 1];
          playNotificationSound(latest.id);
          setIncomingOrderAlert(latest);
        }
      } else {
        knownViewerScopeRef.current = 'anon';
        knownOrdersRef.current = null;
        knownNotifIdsRef.current = null;
      }

      setState((prev) => {
        const isAdminSession =
          typeof window !== 'undefined' &&
          window.localStorage.getItem('santeh_admin_auth') === 'true';
        const adminEntryRequested = prev.role === 'admin' || isAdminEntryUrl();
        const confirmedRole = readConfirmedRoleFromStorage();
        const nextRole: UserRole = adminEntryRequested
          ? 'admin'
          : prev.needsRoleSelection
          ? prev.role
          : initialEntrySource.source === 'role_param'
          ? initialEntrySource.role
          : confirmedRole
          ? confirmedRole === 'admin' && !isAdminSession
            ? 'master'
            : confirmedRole
          : snapshot.role === 'admin' && !isAdminSession
          ? 'master'
          : snapshot.role;
        const existingTrashed = Array.isArray(snapshot.trashedOrders) ? snapshot.trashedOrders : [];
        const existingTrashedIds = new Set(existingTrashed.map((o) => o.id));
        const mergedTrashed = [
          ...newlyExpired
            .filter((o) => !existingTrashedIds.has(o.id))
            .map((o) => ({
              ...o,
              deletedAt: o.deletedAt ?? nowIso,
              deletedReason: o.deletedReason ?? 'auto_expired',
            })),
          ...existingTrashed,
        ];
        const { kept: keptTrashed } = partitionTrashedOrdersByRetention(
          mergedTrashed,
          snapshot.settings
        );
        if (exchangeRepository.mode === 'supabase') {
          hasSuccessfulServerHydrationRef.current = true;
        }
        setBootstrapError(null);
        return {
          ...prev,
          ...snapshot,
          clientPhone: prev.isLoading ? snapshot.clientPhone : prev.clientPhone,
          clientCity: prev.isLoading ? snapshot.clientCity : prev.clientCity,
          orders: keptOrders,
          trashedOrders: keptTrashed,
          payoutRequests: Array.isArray(snapshot.payoutRequests) ? snapshot.payoutRequests : [],
          clientPayoutProfiles: Array.isArray(snapshot.clientPayoutProfiles)
            ? snapshot.clientPayoutProfiles
            : [],
          role: nextRole,
          isLoading: false,
          isSettingsLoaded: true,
        };
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Не удалось подключиться к базе данных. Ваши аккаунты и переписка сохранены.';
      setBootstrapError(message);
      setState((prev) => ({
        ...prev,
        isLoading: false,
      }));
    }
  }, [initialEntrySource]);

  const retryBootstrap = useCallback(async () => {
    setBootstrapError(null);
    await hydrate();
  }, [hydrate]);

  useEffect(() => {
    void hydrate();
    const unsubscribe = exchangeRepository.subscribeRealtime(() => {
      void hydrate();
    });
    return unsubscribe;
  }, [hydrate]);

  useEffect(() => {
    const root = document.documentElement;
    if (state.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.theme]);

  useEffect(() => {
    if (state.isLoading || !state.isSettingsLoaded || bootstrapError) return;
    if (isDemoProfileId(state.activeMasterId) && readMasterSessionBackup()) {
      return;
    }
    exchangeRepository.savePreferences({
      role: state.role,
      theme: state.theme,
      clientPhone: state.clientPhone,
      clientCity: state.clientCity,
      activeMasterId: state.activeMasterId,
    });
    if (exchangeRepository.mode === 'local' && isClientDemoModeEnabled()) {
      localRepository.persistSnapshot({
        role: state.role,
        theme: state.theme,
        clientPhone: state.clientPhone,
        clientCity: state.clientCity,
        activeMasterId: state.activeMasterId,
        settings: state.settings,
        priceList: state.priceList,
        masters: state.masters,
        admins: state.admins,
        orders: state.orders,
        trashedOrders: state.trashedOrders,
        transactions: state.transactions,
        paymentReceipts: state.paymentReceipts,
        notifications: state.notifications,
        integrations: state.integrations,
      });
    }
  }, [state, bootstrapError]);

  const activeMaster = state.masters.find((m) => m.id === state.activeMasterId);
  const activeAdmin =
    state.admins.find((a) => a.id === state.activeAdminId) ??
    state.admins.find((a) => a.accessLevel === 'superadmin') ??
    state.admins[0];

  const [isClientAuthenticated, setIsClientAuthenticatedState] = useState<boolean>(() =>
    readAuthFlagFromStorage(CLIENT_AUTH_STORAGE_KEY)
  );
  const [isMasterAuthenticated, setIsMasterAuthenticatedState] = useState<boolean>(() =>
    readAuthFlagFromStorage(MASTER_AUTH_STORAGE_KEY)
  );

  const setClientAuthenticated = (authenticated: boolean) => {
    setIsClientAuthenticatedState(authenticated);
    writeAuthFlagToStorage(CLIENT_AUTH_STORAGE_KEY, authenticated);
  };

  const setMasterAuthenticated = (authenticated: boolean) => {
    setIsMasterAuthenticatedState(authenticated);
    writeAuthFlagToStorage(MASTER_AUTH_STORAGE_KEY, authenticated);
  };

  useEffect(() => {
    if (!state.isLoading && isMasterAuthenticated && activeMaster && !isDemoProfileId(activeMaster.id)) {
      writeMasterSessionBackup(activeMaster);
    }
  }, [state.isLoading, isMasterAuthenticated, activeMaster]);

  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('santeh_admin_auth') === 'true';
  });

  const normalizedClientPhoneDigits = normalizePhoneDigits(state.clientPhone);
  const currentViewerScope =
    state.isLoading || state.needsRoleSelection
      ? 'anon'
      : state.role === 'admin' && isAdminAuthenticated
      ? 'admin'
      : state.role === 'master' && isMasterAuthenticated && activeMaster?.id
      ? `master:${activeMaster.id}`
      : state.role === 'client' && isClientAuthenticated && normalizedClientPhoneDigits.length >= 10
      ? `client:${normalizedClientPhoneDigits}`
      : 'anon';

  alertContextRef.current = {
    viewerScope: currentViewerScope,
    role: state.role,
    masterId: activeMaster?.id ?? '',
    masterCity: activeMaster?.city ?? DEFAULT_CITY,
    clientPhone: state.clientPhone,
    isAdminAuth: isAdminAuthenticated,
    isMasterAuth: isMasterAuthenticated,
    isClientAuth: isClientAuthenticated,
  };

  if (knownViewerScopeRef.current !== currentViewerScope) {
    knownViewerScopeRef.current = currentViewerScope;
    knownOrdersRef.current = null;
    knownNotifIdsRef.current = null;
  }

  useEffect(() => {
    if (currentViewerScope === 'anon' || state.isLoading) {
      return;
    }
    if (knownOrdersRef.current === null || knownNotifIdsRef.current === null) {
      const baseline = detectOrderSnapshotAlerts({
        viewerRole: state.role,
        activeMasterId: activeMaster?.id,
        activeMasterCity: activeMaster?.city,
        clientPhone: state.clientPhone,
        orders: state.orders,
        notifications: state.notifications,
        prevOrderSignatures: null,
        prevNotifIds: null,
      });
      knownOrdersRef.current = baseline.nextOrderSignatures;
      knownNotifIdsRef.current = baseline.nextNotifIds;
    }
  }, [
    currentViewerScope,
    state.isLoading,
    state.role,
    activeMaster?.id,
    activeMaster?.city,
    state.clientPhone,
    state.orders,
    state.notifications,
  ]);

  const appExtraBadgeCount =
    state.role === 'admin' && isAdminAuthenticated
      ? state.notifications.filter((n) => n.targetRole === 'admin' && !n.isRead).length
      : state.role === 'master' && isMasterAuthenticated && activeMaster?.id
      ? state.notifications.filter(
          (n) =>
            n.targetRole === 'master' &&
            n.targetMasterId === activeMaster.id &&
            !n.isRead &&
            n.kind !== 'admin_personal' &&
            n.kind !== 'chat_ban'
        ).length
      : state.role === 'client' && isClientAuthenticated && normalizedClientPhoneDigits.length >= 10
      ? state.orders.filter(
          (o) =>
            normalizePhoneDigits(o.clientPhone || '') === normalizedClientPhoneDigits &&
            o.clientCancelConfirmation === 'pending'
        ).length
      : 0;

  useEffect(() => {
    if (state.role === 'client') {
      void syncAppIconBadge(isClientAuthenticated ? appExtraBadgeCount : 0);
    } else if (currentViewerScope === 'anon') {
      void syncAppIconBadge(0);
    }
  }, [state.role, isClientAuthenticated, appExtraBadgeCount, currentViewerScope]);

  // Global realtime order change & Service Worker deep-link / foreground push sync
  useEffect(() => {
    setupGlobalAudioUnlock();

    const onOrdersChanged = () => {
      void hydrate();
    };
    window.addEventListener('santeh-exchange-orders-changed', onOrdersChanged);

    const handleSwOrderPayload = (data: {
      type?: string;
      orderId?: string | null;
      payload?: { orderId?: string | null; eventId?: string; messageId?: string };
    }) => {
      if (!data) return;
      if (data.type === 'CHAT_NOTIFICATION_CLICK' && data.orderId) {
        requestOpenOrder(String(data.orderId));
      } else if (data.type === 'PUSH_NOTIFICATION_RECEIVED') {
        const dedupId = data.payload?.messageId || data.payload?.eventId || data.payload?.orderId || undefined;
        if (orderAlertDedupRef.current.shouldProcess(dedupId)) {
          playNotificationSound(dedupId ?? undefined);
          void hydrate();
        }
      }
    };

    const onSwMessage = (ev: MessageEvent) => {
      handleSwOrderPayload(ev.data);
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(PUSH_BROADCAST_CHANNEL_NAME);
        bc.onmessage = (ev) => {
          handleSwOrderPayload(ev.data);
        };
      }
    } catch {
      bc = null;
    }

    return () => {
      window.removeEventListener('santeh-exchange-orders-changed', onOrdersChanged);
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
      bc?.close();
    };
  }, [hydrate, requestOpenOrder]);

  // Client WebSocket + Self-healing Web Push + Fallback Polling for all authenticated views
  useEffect(() => {
    if (currentViewerScope === 'anon') {
      setClientWsConnected(false);
      return;
    }

    let disposed = false;
    let clientWs: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;

    const clientViewerKey =
      state.role === 'client' && isClientAuthenticated && normalizedClientPhoneDigits.length >= 10
        ? getClientPushViewerKey(state.clientPhone)
        : '';

    const clientIdentity: PushIdentity | null = clientViewerKey
      ? {
          viewerKey: clientViewerKey,
          userId: null,
          email: null,
        }
      : null;

    if (clientIdentity) {
      void prefetchVapidPublicKey();
      void verifyAndHealPushSubscription(clientIdentity).then((verified) => {
        if (!disposed) {
          setClientPushPermission(getPushPermissionState());
          setClientPushEnabled(verified);
        }
      });
    } else {
      setClientPushEnabled(false);
    }

    const connectClientWs = async () => {
      if (disposed || !clientViewerKey) return;
      const wsUrl = await buildChatWsUrl({
        role: 'client',
        clientPhone: state.clientPhone,
      });
      if (!wsUrl || disposed) return;

      try {
        clientWs = new WebSocket(wsUrl);
      } catch {
        scheduleClientReconnect();
        return;
      }

      clientWs.onopen = () => {
        if (disposed) return;
        reconnectAttempt = 0;
        setClientWsConnected(true);
      };

      clientWs.onmessage = (ev) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(ev.data || '{}')) as { type?: string };
          if (msg.type === 'exchange:orders_changed') {
            void hydrate();
          }
        } catch {
          // ignore malformed WS message
        }
      };

      clientWs.onclose = () => {
        if (disposed) return;
        setClientWsConnected(false);
        scheduleClientReconnect();
      };

      clientWs.onerror = () => {
        // onclose handles reconnect
      };
    };

    const scheduleClientReconnect = () => {
      if (disposed || !clientViewerKey || reconnectTimer !== null) return;
      const delay = Math.min(15_000, 1500 * Math.pow(2, reconnectAttempt));
      reconnectAttempt += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (!disposed) {
          void hydrate();
          void connectClientWs();
        }
      }, delay);
    };

    if (clientViewerKey) {
      void connectClientWs();
    }

    // Background fallback polling ensures order updates arrive even if WS proxy times out
    const pollIntervalMs = state.role === 'client' ? 8_000 : 12_000;
    const pollTimer = window.setInterval(() => {
      if (!disposed && document.visibilityState === 'visible') {
        void hydrate();
      }
    }, pollIntervalMs);

    const onVisibilityOrFocus = () => {
      if (disposed) return;
      if (document.visibilityState === 'visible') {
        void hydrate();
        if (clientIdentity) {
          setClientPushPermission(getPushPermissionState());
          void verifyAndHealPushSubscription(clientIdentity).then((verified) => {
            if (!disposed) setClientPushEnabled(verified);
          });
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);
    window.addEventListener('online', onVisibilityOrFocus);

    return () => {
      disposed = true;
      window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
      window.removeEventListener('online', onVisibilityOrFocus);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (clientWs) clientWs.close();
      setClientWsConnected(false);
    };
  }, [currentViewerScope, state.role, state.clientPhone, isClientAuthenticated, normalizedClientPhoneDigits, hydrate]);

  const toggleClientPushNotifications = useCallback(async () => {
    const digits = normalizePhoneDigits(state.clientPhone);
    if (!isClientAuthenticated || digits.length < 10) {
      return {
        ok: false,
        message: 'Войдите по номеру телефона или email для включения уведомлений',
      };
    }
    if (!isPushNotificationSupported()) {
      return {
        ok: false,
        message: isIosNonStandalone
          ? 'На iPhone/iPad добавьте сайт на экран «Домой» (Поделиться → На экран «Домой»), чтобы включить уведомления на заблокированном экране.'
          : 'Браузер не поддерживает push-уведомления',
      };
    }
    const viewerKey = getClientPushViewerKey(state.clientPhone);
    if (clientPushEnabled) {
      await unsubscribeCurrentDevicePush(viewerKey);
      setClientPushEnabled(false);
      return { ok: true, message: 'Push-уведомления на этом устройстве отключены' };
    }
    const res = await subscribeToPushFromUserClick({
      viewerKey,
      userId: null,
      email: null,
    });
    setClientPushPermission(res.permission);
    if (res.ok) {
      setClientPushEnabled(true);
      return { ok: true, message: 'Push-уведомления о заказах включены (с пробуждением экрана)' };
    }
    setClientPushEnabled(false);
    return {
      ok: false,
      message: res.error || 'Не удалось включить push-уведомления',
    };
  }, [state.clientPhone, isClientAuthenticated, clientPushEnabled, isIosNonStandalone]);

  const sendClientTestPush = useCallback(
    async (delaySeconds = 5) => {
      const digits = normalizePhoneDigits(state.clientPhone);
      if (!isClientAuthenticated || digits.length < 10) {
        return { ok: false, error: 'Авторизуйтесь для проверки уведомлений' };
      }
      await unlockAudioContext();
      const viewerKey = getClientPushViewerKey(state.clientPhone);
      if (getPushPermissionState() === 'granted') {
        const healed = await verifyAndHealPushSubscription({
          viewerKey,
          userId: null,
          email: null,
        });
        setClientPushEnabled(healed);
      }
      return triggerDelayedTestPush({
        viewerKey,
        delaySeconds,
        title: 'СантехБиржа · Проверка заказа',
        body: 'Уведомления о статусе мастера приходят даже при заблокированном экране.',
      });
    },
    [state.clientPhone, isClientAuthenticated]
  );

  const hasAdminAccess = canUserSeeAdminButton({
    role: state.role,
    activeMaster,
    admins: state.admins,
    isAdminAuthenticated,
  });

  const authenticateAdmin = (emailInput: string): { ok: true } | { ok: false; error: string } => {
    const res = authenticateAdminByEmail(emailInput, state.admins, state.masters);
    if (!res.ok) {
      return res;
    }

    setIsAdminAuthenticated(true);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('santeh_admin_auth', 'true');
      window.localStorage.setItem('santeh_admin_email', res.email);
    }
    clearAdminEntryUrl();
    setState((prev) => ({
      ...prev,
      role: 'admin',
      activeMasterId: res.matchedMaster?.id ?? prev.activeMasterId,
      activeAdminId: res.matchedAdmin?.id ?? prev.activeAdminId,
    }));
    return { ok: true };
  };

  const logoutAdmin = () => {
    setIsAdminAuthenticated(false);
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('santeh_admin_auth');
      window.localStorage.removeItem('santeh_admin_email');
    }
    clearAdminEntryUrl();
    setState((prev) => ({
      ...prev,
      role: 'master',
      activeMasterId: pickDefaultMasterId(prev.masters, prev.admins),
    }));
  };

  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [privacyModalTab, setPrivacyModalTab] = useState<PrivacyModalTab>('policy');
  const [cookieNoticeAccepted, setCookieNoticeAccepted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return parseCookieConsentRecord(window.localStorage.getItem(COOKIE_NOTICE_STORAGE_KEY)).accepted;
    } catch {
      return false;
    }
  });

  const openPrivacyModal = (tab: PrivacyModalTab = 'policy') => {
    setPrivacyModalTab(tab);
    setPrivacyModalOpen(true);
  };

  const closePrivacyModal = () => setPrivacyModalOpen(false);

  const acceptCookieNotice = () => {
    setCookieNoticeAccepted(true);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(COOKIE_NOTICE_STORAGE_KEY, serializeCookieConsentRecord());
      } catch {
        // ignore storage quota errors
      }
    }
  };

  const recordLocalPdnConsent = (scope: string) => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(PDN_CONSENTS_STORAGE_KEY);
      const existing = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      existing[scope] = new Date().toISOString();
      window.localStorage.setItem(PDN_CONSENTS_STORAGE_KEY, JSON.stringify(existing));
    } catch {
      // ignore
    }
  };

  const logoutAppUser = () => {
    void signOut(auth).catch(() => {});
    setIsAdminAuthenticated(false);
    setClientAuthenticated(false);
    setMasterAuthenticated(false);
    writeClientNameToStorage('');
    writePendingFirebaseEmailToStorage(null);
    clearMasterSessionBackup();
    setPendingFirebaseEmail(null);
    setIncomingEmailLinkPrompt(null);
    setPendingAutoEmailCompletion(null);
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('santeh_admin_auth');
      window.localStorage.removeItem('santeh_admin_email');
      window.localStorage.removeItem('santehbirzha_prefs_v3');
      window.localStorage.removeItem(ROLE_CONFIRMED_STORAGE_KEY);
    }
    clearAdminEntryUrl();
    clearRoleQueryParam();
    clearAutostartQueryParam();
    clearFirebaseEmailLinkParams();
    setState((prev) => ({
      ...prev,
      role: 'client',
      needsRoleSelection: true,
      clientPhone: '+7 (910) 451-22-18',
      clientName: '',
      activeMasterId: pickDefaultMasterId(prev.masters, prev.admins),
    }));
  };

  const withdrawLocalPrivacyConsent = () => {
    clearMasterSessionBackup();
    if (typeof window !== 'undefined') {
      for (const key of buildLocalDataKeysToClear()) {
        try {
          window.localStorage.removeItem(key);
        } catch {
          // ignore
        }
      }
      window.localStorage.removeItem(CLIENT_NAME_STORAGE_KEY);
    }
    setCookieNoticeAccepted(false);
    setPendingRefCode(null);
    setRefEntryIntent(null);
    logoutAppUser();
  };

  const setActiveAdminId = (activeAdminId: string) => {
    const matched = state.admins.find((a) => a.id === activeAdminId);
    if (typeof window !== 'undefined' && isAdminAuthenticated && matched?.email) {
      window.localStorage.setItem('santeh_admin_email', matched.email.trim().toLowerCase());
    }
    setState((prev) => ({ ...prev, activeAdminId }));
  };

  const confirmInitialRole = (chosenRole: 'client' | 'master') => {
    writeConfirmedRoleToStorage(chosenRole);
    clearAdminEntryUrl();
    clearRoleQueryParam();
    setState((prev) => ({
      ...prev,
      role: chosenRole,
      needsRoleSelection: false,
    }));
  };

  const setRole = (nextRole: UserRole) => {
    if (nextRole === 'admin' && !hasAdminAccess) return;
    if (nextRole !== 'admin') {
      clearAdminEntryUrl();
      writeConfirmedRoleToStorage(nextRole);
    }
    clearRoleQueryParam();
    setState((prev) => ({ ...prev, role: nextRole, needsRoleSelection: false }));
  };

  const openMasterPortalAsAdmin = (masterId: string) => {
    if (!isAdminAuthenticated) return;
    const exists = state.masters.some((m) => m.id === masterId);
    if (!exists) return;
    clearAdminEntryUrl();
    clearRoleQueryParam();
    writeConfirmedRoleToStorage('master');
    setMasterAuthenticated(true);
    setState((prev) => ({
      ...prev,
      role: 'master',
      needsRoleSelection: false,
      activeMasterId: masterId,
    }));
  };

  const toggleTheme = () =>
    setState((prev) => ({ ...prev, theme: prev.theme === 'light' ? 'dark' : 'light' }));

  const setClientPhone = (clientPhone: string) =>
    setState((prev) => ({ ...prev, clientPhone }));

  const setClientCity = (clientCity: string) =>
    setState((prev) => ({ ...prev, clientCity: normalizeCity(clientCity) }));

  const setClientName = (clientName: string) => {
    writeClientNameToStorage(clientName);
    setState((prev) => ({ ...prev, clientName }));
  };

  const signInClientByPhone = async (phone: string) => {
    const res = await exchangeRepository.signInClientByPhone(phone);
    if (res.ok && !res.requiresOtp) {
      setClientAuthenticated(true);
      setState((prev) => ({ ...prev, clientPhone: phone.trim() }));
    }
    return res;
  };

  const verifyClientOtp = async (phone: string, token: string) => {
    const res = await exchangeRepository.verifyClientOtp(phone, token);
    if (res.ok) {
      setClientAuthenticated(true);
      setState((prev) => ({ ...prev, clientPhone: phone.trim() }));
      await hydrate();
    }
    return res;
  };

  const setActiveMasterId = (activeMasterId: string) =>
    setState((prev) => ({ ...prev, activeMasterId }));

  const updateSettings = async (
    next: Partial<GlobalSettings>
  ): Promise<
    | {
        ok: true;
        settings: GlobalSettings;
        deletedCount: number;
        trashedCount: number;
        permanentlyDeletedCount: number;
      }
    | { ok: false; error: string }
  > => {
    if (!isAdminAuthenticated || state.role !== 'admin') {
      return {
        ok: false,
        error: 'Изменять настройки площадки может только авторизованный администратор.',
      };
    }
    if (!state.isSettingsLoaded) {
      return {
        ok: false,
        error: 'Дождитесь завершения загрузки настроек платформы.',
      };
    }
    try {
      const updated = await exchangeRepository.updateSettings(next, state.settings);
      writeAdminBonusSettingsBackup(updated);
      let trashedCount = 0;
      let permanentlyDeletedCount = 0;
      const nowIso = new Date().toISOString();
      setState((prev) => {
        const { kept, expired } = partitionOrdersByAutoDelete(prev.orders, updated);
        trashedCount = expired.length;
        const newlyTrashed = expired.map((o) => ({
          ...o,
          deletedAt: nowIso,
          deletedReason: 'auto_expired',
        }));
        const { kept: keptTrashed, expired: permExpired } = partitionTrashedOrdersByRetention(
          [...newlyTrashed, ...prev.trashedOrders],
          updated
        );
        permanentlyDeletedCount = permExpired.length;
        const permIds = new Set(permExpired.map((o) => o.id));
        return {
          ...prev,
          settings: updated,
          masters: applyAutomaticDebtBlocks(prev.masters, updated),
          orders: kept,
          trashedOrders: keptTrashed,
          transactions:
            permIds.size > 0
              ? prev.transactions.map((t) =>
                  t.orderId && permIds.has(t.orderId) ? { ...t, orderId: undefined } : t
                )
              : prev.transactions,
          notifications:
            permIds.size > 0
              ? prev.notifications.filter((n) => !n.orderId || !permIds.has(n.orderId))
              : prev.notifications,
        };
      });
      if (exchangeRepository.mode === 'supabase') {
        await hydrate();
      }
      return {
        ok: true,
        settings: updated,
        deletedCount: trashedCount + permanentlyDeletedCount,
        trashedCount,
        permanentlyDeletedCount,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось сохранить настройки',
      };
    }
  };

  const addPriceItem = async (item: Omit<PriceItem, 'id'>) => {
    const created = await exchangeRepository.addPriceItem(item);
    setState((prev) => ({ ...prev, priceList: [...prev.priceList, created] }));
  };

  const updatePriceItem = async (id: string, patch: Partial<PriceItem>) => {
    await exchangeRepository.updatePriceItem(id, patch);
    setState((prev) => ({
      ...prev,
      priceList: prev.priceList.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const deletePriceItem = async (id: string) => {
    await exchangeRepository.deletePriceItem(id);
    setState((prev) => ({
      ...prev,
      priceList: prev.priceList.filter((p) => p.id !== id),
    }));
  };

  const registerMaster = async (
    input: InviteRegistrationInput
  ): Promise<{ ok: true; master: Master } | { ok: false; error: string }> => {
    const effectiveInput: InviteRegistrationInput = {
      ...input,
      refCode: input.inviteCode?.trim() || pendingRefCode || readPendingRefCodeFromStorage() || undefined,
    };
    const result = await exchangeRepository.registerMaster(state.masters, effectiveInput);
    if (!result.ok) {
      return result;
    }
    clearPendingRefCode();
    setRefEntryIntent(null);
    const registeredIsAdmin = isAdminProfile(result.master, state.admins);
    setMasterAuthenticated(true);
    writeMasterSessionBackup(result.master);
    if (registeredIsAdmin) {
      setIsAdminAuthenticated(true);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('santeh_admin_auth', 'true');
        window.localStorage.setItem(
          'santeh_admin_email',
          result.master.email?.trim().toLowerCase() || PRIMARY_SUPERADMIN_EMAIL
        );
      }
    }
    setState((prev) => {
      const nextAdmins = registeredIsAdmin
        ? [
            {
              id: result.master.id,
              fullName: result.master.fullName,
              email: result.master.email,
              phone: result.master.phone,
              city: normalizeCity(result.master.city),
              accessLevel: result.master.adminLevel ?? 'superadmin',
              isMasterToo: true,
              assignedAt: result.master.joinedAt,
            },
            ...prev.admins.filter((a) => a.id !== result.master.id),
          ]
        : prev.admins;
      return {
        ...prev,
        masters: result.updatedMasters,
        admins: nextAdmins,
        activeMasterId: result.master.id,
        activeAdminId: registeredIsAdmin ? result.master.id : prev.activeAdminId,
        transactions:
          exchangeRepository.mode === 'supabase'
            ? result.newTransactions
            : [...result.newTransactions, ...prev.transactions],
      };
    });
    return { ok: true, master: result.master };
  };

  const loginUser = async (
    identifier: string
  ): Promise<
    | { ok: true; accountType: 'master' | 'admin' | 'client'; isAdmin: boolean; displayName: string }
    | { ok: false; error: string }
  > => {
    const res = await exchangeRepository.loginUser(identifier, {
      masters: state.masters,
      admins: state.admins,
      orders: state.orders,
    });
    if (!res.ok) {
      return res;
    }

    if (res.isAdmin) {
      setIsAdminAuthenticated(true);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('santeh_admin_auth', 'true');
        window.localStorage.setItem(
          'santeh_admin_email',
          res.master?.email?.trim().toLowerCase() ??
            res.admin?.email?.trim().toLowerCase() ??
            PRIMARY_SUPERADMIN_EMAIL
        );
      }
    } else {
      setIsAdminAuthenticated(false);
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem('santeh_admin_auth');
        window.localStorage.removeItem('santeh_admin_email');
      }
      clearAdminEntryUrl();
    }

    if (res.accountType === 'client' || res.accountType === 'master') {
      writeConfirmedRoleToStorage(res.accountType);
    }
    if (res.accountType === 'client') {
      setClientAuthenticated(true);
    } else if (res.accountType === 'master') {
      setMasterAuthenticated(true);
      if (res.master) {
        writeMasterSessionBackup(res.master);
      }
    }

    if (res.accountType === 'client') {
      exchangeRepository.savePreferences({
        role: 'client',
        theme: state.theme,
        clientPhone: res.clientPhone ?? state.clientPhone,
        clientCity: normalizeCity(res.clientCity ?? state.clientCity),
        activeMasterId: state.activeMasterId,
      });
    }

    setState((prev) => {
      if (res.accountType === 'client') {
        return {
          ...prev,
          role: 'client',
          needsRoleSelection: false,
          clientPhone: res.clientPhone ?? prev.clientPhone,
          clientCity: normalizeCity(res.clientCity ?? prev.clientCity),
        };
      }

      const nextMasters =
        res.master && !prev.masters.some((m) => m.id === res.master!.id)
          ? [res.master, ...prev.masters]
          : prev.masters;

      const nextAdmins =
        res.admin && !prev.admins.some((a) => a.id === res.admin!.id)
          ? [res.admin, ...prev.admins]
          : prev.admins;

      if (res.accountType === 'admin' || !res.master) {
        return {
          ...prev,
          role: 'admin',
          needsRoleSelection: false,
          masters: nextMasters,
          admins: nextAdmins,
          activeAdminId: res.admin?.id ?? prev.activeAdminId,
        };
      }

      return {
        ...prev,
        role: 'master',
        needsRoleSelection: false,
        masters: nextMasters,
        admins: nextAdmins,
        activeMasterId: res.master.id,
        activeAdminId: res.isAdmin ? res.admin?.id ?? res.master.id : prev.activeAdminId,
      };
    });

    const displayName =
      res.master?.fullName ??
      res.admin?.fullName ??
      res.clientName ??
      res.clientPhone ??
      'пользователь';

    return {
      ok: true,
      accountType: res.accountType,
      isAdmin: res.isAdmin,
      displayName,
    };
  };

  const applyAuthenticatedGoogleResult = (
    res: Extract<GoogleAuthFlowResult, { ok: true; status: 'authenticated' }>
  ) => {
    if (res.isAdmin) {
      setIsAdminAuthenticated(true);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('santeh_admin_auth', 'true');
        window.localStorage.setItem(
          'santeh_admin_email',
          res.master?.email?.trim().toLowerCase() ??
            res.admin?.email?.trim().toLowerCase() ??
            res.email ??
            PRIMARY_SUPERADMIN_EMAIL
        );
      }
    } else {
      setIsAdminAuthenticated(false);
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem('santeh_admin_auth');
        window.localStorage.removeItem('santeh_admin_email');
      }
      clearAdminEntryUrl();
    }

    if (res.accountType === 'client' || res.accountType === 'master') {
      writeConfirmedRoleToStorage(res.accountType);
    }
    if (res.accountType === 'client') {
      setClientAuthenticated(true);
      if (res.clientName) {
        writeClientNameToStorage(res.clientName);
      }
    } else {
      setMasterAuthenticated(true);
      if (res.master) {
        writeMasterSessionBackup(res.master);
      }
    }

    if (res.accountType === 'client') {
      exchangeRepository.savePreferences({
        role: 'client',
        theme: state.theme,
        clientPhone: res.clientPhone ?? state.clientPhone,
        clientCity: normalizeCity(res.clientCity ?? state.clientCity),
        activeMasterId: state.activeMasterId,
      });
    }

    if (res.isNewRegistration || res.referralAttributed) {
      clearPendingRefCode();
      setRefEntryIntent(null);
    }

    setState((prev) => {
      if (res.accountType === 'client') {
        return {
          ...prev,
          role: 'client',
          needsRoleSelection: false,
          masters: res.updatedMasters ?? prev.masters,
          clientPhone: res.clientPhone ?? prev.clientPhone,
          clientCity: normalizeCity(res.clientCity ?? prev.clientCity),
          clientName: res.clientName ?? prev.clientName,
        };
      }

      let nextMasters = res.updatedMasters
        ? mergeAccountsByStableKey(prev.masters, res.updatedMasters)
        : prev.masters;
      if (res.master) {
        nextMasters = mergeAccountsByStableKey(nextMasters, [res.master]);
      }

      let nextAdmins = prev.admins;
      if (res.isAdmin) {
        const adminEntry: AdminMember | undefined =
          res.admin ??
          (res.master
            ? {
                id: res.master.id,
                fullName: res.master.fullName,
                email: res.master.email ?? res.email,
                phone: res.master.phone,
                city: normalizeCity(res.master.city),
                accessLevel: res.master.adminLevel ?? 'superadmin',
                isMasterToo: true,
                assignedAt: res.master.joinedAt,
              }
            : undefined);
        if (adminEntry) {
          nextAdmins = [adminEntry, ...prev.admins.filter((a) => a.id !== adminEntry.id)];
        }
      }

      const nextTransactions =
        res.newTransactions && res.newTransactions.length > 0
          ? exchangeRepository.mode === 'supabase'
            ? res.newTransactions
            : [...res.newTransactions, ...prev.transactions]
          : prev.transactions;

      if (res.accountType === 'admin' || !res.master) {
        return {
          ...prev,
          role: 'admin',
          needsRoleSelection: false,
          masters: nextMasters,
          admins: nextAdmins,
          transactions: nextTransactions,
          activeAdminId: res.admin?.id ?? prev.activeAdminId,
        };
      }

      return {
        ...prev,
        role: 'master',
        needsRoleSelection: false,
        masters: nextMasters,
        admins: nextAdmins,
        transactions: nextTransactions,
        activeMasterId: res.master.id,
        activeAdminId: res.isAdmin ? res.admin?.id ?? res.master.id : prev.activeAdminId,
      };
    });

    const displayName =
      res.master?.fullName ??
      res.admin?.fullName ??
      res.clientName ??
      res.clientPhone ??
      res.email ??
      'пользователь';

    if (res.accountType === 'client' && exchangeRepository.mode === 'supabase') {
      void hydrate();
    }

    return {
      ok: true as const,
      accountType: res.accountType,
      isAdmin: res.isAdmin,
      displayName,
      isNewRegistration: res.isNewRegistration,
      verifiedByInvite: res.master?.verifiedByInvite,
    };
  };

  const startGoogleAuth = async (targetRole: 'client' | 'master'): Promise<StartGoogleAuthResult> => {
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      const claims: GoogleUserClaimsInput = {
        uid: cred.user.uid,
        email: cred.user.email,
        emailVerified: cred.user.emailVerified,
        displayName: cred.user.displayName,
        phoneNumber: cred.user.phoneNumber,
      };
      const res = await exchangeRepository.loginWithGoogle(
        {
          idToken,
          claims,
          role: targetRole,
          refCode: pendingRefCode || readPendingRefCodeFromStorage() || undefined,
        },
        { masters: state.masters, admins: state.admins }
      );
      if (!res.ok) {
        return res;
      }
      if (res.status === 'needs_completion') {
        return {
          ok: true,
          status: 'needs_completion',
          role: res.role,
          prefill: res.prefill,
          idToken,
          claims,
        };
      }
      const applied = applyAuthenticatedGoogleResult(res);
      return {
        ok: true,
        status: 'authenticated',
        accountType: applied.accountType,
        isAdmin: applied.isAdmin,
        displayName: applied.displayName,
        isNewRegistration: applied.isNewRegistration,
      };
    } catch (err) {
      const codeOrMessage =
        typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
          ? err.code
          : err instanceof Error
          ? err.message
          : '';
      return {
        ok: false,
        error: mapFirebaseGoogleAuthError(codeOrMessage),
      };
    }
  };

  const completeGoogleAuth = async (params: {
    role: 'client' | 'master';
    completion: GoogleAuthCompletionInput;
    fallbackIdToken?: string;
    fallbackClaims?: GoogleUserClaimsInput;
  }): Promise<CompleteGoogleAuthResult> => {
    try {
      const currentUser = auth.currentUser;
      const idToken = (currentUser ? await currentUser.getIdToken() : '') || params.fallbackIdToken || '';
      if (!idToken) {
        return {
          ok: false,
          error: 'Сессия Google истекла. Нажмите «Войти через Google» ещё раз.',
        };
      }
      const claims: GoogleUserClaimsInput = currentUser
        ? {
            uid: currentUser.uid,
            email: currentUser.email,
            emailVerified: currentUser.emailVerified,
            displayName: currentUser.displayName,
            phoneNumber: currentUser.phoneNumber,
          }
        : params.fallbackClaims ?? {};

      const res = await exchangeRepository.loginWithGoogle(
        {
          idToken,
          claims,
          role: params.role,
          completion: params.completion,
          refCode:
            params.completion.inviteCode?.trim() ||
            pendingRefCode ||
            readPendingRefCodeFromStorage() ||
            undefined,
        },
        { masters: state.masters, admins: state.admins }
      );
      if (!res.ok) {
        return res;
      }
      if (res.status === 'needs_completion') {
        return {
          ok: false,
          error: 'Заполните номер телефона и имя для завершения регистрации.',
        };
      }
      return applyAuthenticatedGoogleResult(res);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось завершить регистрацию.',
      };
    }
  };

  const [pendingFirebaseEmail, setPendingFirebaseEmail] = useState<PendingFirebaseEmailContext | null>(
    () => readPendingFirebaseEmailFromStorage()
  );
  const [incomingEmailLinkPrompt, setIncomingEmailLinkPrompt] = useState<{
    linkUrl: string;
    role: 'client' | 'master';
    maskedEmail?: string;
    error?: string;
  } | null>(null);
  const [pendingAutoEmailCompletion, setPendingAutoEmailCompletion] = useState<
    Extract<StartGoogleAuthResult, { ok: true; status: 'needs_completion' }> | null
  >(null);
  const [emailLinkAutoBusy, setEmailLinkAutoBusy] = useState(false);
  const emailLinkHandledRef = useRef(false);

  const consumeAutoEmailCompletion = useCallback(() => {
    setPendingAutoEmailCompletion(null);
  }, []);

  const clearPendingFirebaseEmail = useCallback(() => {
    writePendingFirebaseEmailToStorage(null);
    setPendingFirebaseEmail(null);
    setIncomingEmailLinkPrompt(null);
    setPendingAutoEmailCompletion(null);
    clearFirebaseEmailLinkParams();
  }, []);

  const sendFirebaseEmailAuthLink = async (params: {
    email: string;
    role: 'client' | 'master';
    mode: 'login' | 'register';
    completion?: GoogleAuthCompletionInput;
  }): Promise<{ ok: true; email: string } | { ok: false; error: string }> => {
    const cleanEmail = String(params.email || '').trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      return { ok: false, error: 'Укажите корректный адрес электронной почты.' };
    }
    try {
      auth.languageCode = 'ru';
      const returnUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/?emailRole=${params.role}`
          : 'http://localhost:3000/';
      await sendSignInLinkToEmail(auth, cleanEmail, {
        url: returnUrl,
        handleCodeInApp: true,
      });
      const nextCtx: PendingFirebaseEmailContext = {
        email: cleanEmail,
        maskedEmail: maskEmailAddress(cleanEmail),
        role: params.role,
        mode: params.mode,
        completion: params.completion,
        createdAt: new Date().toISOString(),
      };
      writePendingFirebaseEmailToStorage(nextCtx);
      setPendingFirebaseEmail(nextCtx);
      setIncomingEmailLinkPrompt(null);
      return { ok: true, email: cleanEmail };
    } catch (err) {
      const codeOrMessage =
        typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
          ? err.code
          : err instanceof Error
          ? err.message
          : '';
      return {
        ok: false,
        error: mapFirebaseAuthError(codeOrMessage, 'email_link'),
      };
    }
  };

  const requestPhoneEmailAuth = async (params: {
    role: 'client' | 'master';
    identifier: string;
  }): Promise<{ ok: true; maskedEmail: string } | { ok: false; error: string }> => {
    const clean = String(params.identifier || '').trim();
    if (!clean) {
      return { ok: false, error: 'Введите номер телефона для входа.' };
    }
    if (clean.includes('@')) {
      const sent = await sendFirebaseEmailAuthLink({
        email: clean,
        role: params.role,
        mode: 'login',
      });
      if (!sent.ok) return sent;
      return { ok: true, maskedEmail: maskEmailAddress(sent.email) };
    }

    if (normalizePhoneDigits(clean).length < 10) {
      return {
        ok: false,
        error: 'Введите корректный номер телефона (минимум 10 цифр).',
      };
    }

    const res = await exchangeRepository.requestPhoneEmailLink(
      { phone: clean, role: params.role },
      { masters: state.masters, admins: state.admins }
    );
    if (!res.ok) {
      return res;
    }

    if (res.localEmail) {
      const sent = await sendFirebaseEmailAuthLink({
        email: res.localEmail,
        role: params.role,
        mode: 'login',
      });
      if (!sent.ok) return sent;
      const updatedCtx: PendingFirebaseEmailContext = {
        email: sent.email,
        maskedEmail: res.maskedEmail,
        initiatedPhone: clean,
        role: params.role,
        mode: 'login',
        createdAt: new Date().toISOString(),
      };
      writePendingFirebaseEmailToStorage(updatedCtx);
      setPendingFirebaseEmail(updatedCtx);
      return { ok: true, maskedEmail: res.maskedEmail };
    }

    const maskedCtx: PendingFirebaseEmailContext = {
      email: '',
      maskedEmail: res.maskedEmail,
      initiatedPhone: clean,
      role: params.role,
      mode: 'login',
      createdAt: new Date().toISOString(),
    };
    writePendingFirebaseEmailToStorage(maskedCtx);
    setPendingFirebaseEmail(maskedCtx);
    setIncomingEmailLinkPrompt(null);
    return { ok: true, maskedEmail: res.maskedEmail };
  };

  const verifyFirebaseEmailLink = async (params: {
    role: 'client' | 'master';
    email: string;
    linkOrCode: string;
    completion?: GoogleAuthCompletionInput;
  }): Promise<StartGoogleAuthResult> => {
    const cleanEmail = String(params.email || '').trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      return { ok: false, error: 'Укажите корректный адрес электронной почты.' };
    }

    const originUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    const normalizedInput = normalizeFirebaseEmailLinkInput(
      params.linkOrCode,
      originUrl,
      firebaseApiKey
    );
    if (!normalizedInput.ok) {
      return normalizedInput;
    }

    try {
      const cred = await signInWithEmailLink(auth, cleanEmail, normalizedInput.link);
      const idToken = await cred.user.getIdToken();
      const claims: GoogleUserClaimsInput = {
        uid: cred.user.uid,
        email: cred.user.email || cleanEmail,
        emailVerified: cred.user.emailVerified,
        displayName: cred.user.displayName || params.completion?.fullName,
        phoneNumber: cred.user.phoneNumber || params.completion?.phone,
      };
      const effectiveCompletion = params.completion ?? pendingFirebaseEmail?.completion;
      const res = await exchangeRepository.loginWithGoogle(
        {
          idToken,
          claims,
          role: params.role,
          completion: effectiveCompletion,
          refCode:
            effectiveCompletion?.inviteCode?.trim() ||
            pendingRefCode ||
            readPendingRefCodeFromStorage() ||
            undefined,
        },
        { masters: state.masters, admins: state.admins }
      );
      if (!res.ok) {
        return res;
      }

      writePendingFirebaseEmailToStorage(null);
      setPendingFirebaseEmail(null);
      setIncomingEmailLinkPrompt(null);
      clearFirebaseEmailLinkParams();

      if (res.status === 'needs_completion') {
        return {
          ok: true,
          status: 'needs_completion',
          role: res.role,
          prefill: {
            ...res.prefill,
            fullName: effectiveCompletion?.fullName?.trim() || res.prefill.fullName,
            phone: effectiveCompletion?.phone?.trim() || res.prefill.phone,
            city: effectiveCompletion?.city?.trim() || res.prefill.city,
          },
          idToken,
          claims,
        };
      }

      const applied = applyAuthenticatedGoogleResult(res);
      return {
        ok: true,
        status: 'authenticated',
        accountType: applied.accountType,
        isAdmin: applied.isAdmin,
        displayName: applied.displayName,
        isNewRegistration: applied.isNewRegistration,
      };
    } catch (err) {
      const codeOrMessage =
        typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
          ? err.code
          : err instanceof Error
          ? err.message
          : '';
      return {
        ok: false,
        error: mapFirebaseAuthError(codeOrMessage, 'email_link'),
      };
    }
  };

  useEffect(() => {
    if (state.isLoading || typeof window === 'undefined' || emailLinkHandledRef.current) {
      return;
    }
    const href = window.location.href;
    const parsedLink = parseFirebaseEmailLinkUrl(href);
    const firebaseMatch = isSignInWithEmailLink(auth, href);
    if (!firebaseMatch && !parsedLink.isEmailLink) {
      return;
    }

    emailLinkHandledRef.current = true;
    const saved = readPendingFirebaseEmailFromStorage();
    const targetRole: 'client' | 'master' =
      parsedLink.roleHint ??
      saved?.role ??
      (state.role === 'master' ? 'master' : 'client');

    if (saved?.email) {
      setEmailLinkAutoBusy(true);
      void verifyFirebaseEmailLink({
        role: targetRole,
        email: saved.email,
        linkOrCode: href,
        completion: saved.completion,
      })
        .then((res) => {
          if (!res.ok) {
            clearFirebaseEmailLinkParams();
            setIncomingEmailLinkPrompt({
              linkUrl: href,
              role: targetRole,
              error: res.error,
            });
            return;
          }
          if (res.status === 'needs_completion') {
            setPendingAutoEmailCompletion(res);
          }
        })
        .finally(() => {
          setEmailLinkAutoBusy(false);
        });
      return;
    }

    setIncomingEmailLinkPrompt({
      linkUrl: href,
      role: targetRole,
      maskedEmail: saved?.maskedEmail,
    });
  }, [state.isLoading]);

  const updateMasterCity = async (masterId: string, city: string) => {
    const cleanCity = await exchangeRepository.updateMasterCity(masterId, city);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) => (m.id === masterId ? { ...m, city: cleanCity } : m)),
    }));
  };

  const updateMasterSbp = async (
    masterId: string,
    sbpPhone: string,
    sbpBankName: string
  ): Promise<
    { ok: true; sbpPhone: string; sbpBankName: string } | { ok: false; error: string }
  > => {
    try {
      const saved = await exchangeRepository.updateMasterSbp(masterId, sbpPhone, sbpBankName);
      setState((prev) => ({
        ...prev,
        masters: prev.masters.map((m) =>
          m.id === masterId
            ? { ...m, sbpPhone: saved.sbpPhone || undefined, sbpBankName: saved.sbpBankName || undefined }
            : m
        ),
      }));
      return { ok: true, sbpPhone: saved.sbpPhone, sbpBankName: saved.sbpBankName };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось сохранить реквизиты СБП',
      };
    }
  };

  const toggleMasterBlock = async (masterId: string) => {
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) return;
    const nextBlocked = !target.isBlocked;
    await exchangeRepository.toggleMasterBlock(masterId, nextBlocked);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) =>
        m.id === masterId ? { ...m, isBlocked: nextBlocked } : m
      ),
    }));
  };

  const clearMasterReviewFlag = async (masterId: string) => {
    await exchangeRepository.clearMasterReviewFlag(masterId);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) =>
        m.id === masterId ? { ...m, needsAdminReview: false, unconfirmedCancellations: 0 } : m
      ),
    }));
  };

  const clearMasterDebt = async (masterId: string) => {
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) return;
    const { updatedMaster, transaction } = await exchangeRepository.clearMasterDebt(target);
    setState((prev) => ({
      ...prev,
      masters: mergeAccountsByStableKey(prev.masters, [updatedMaster]),
      transactions: transaction ? [transaction, ...prev.transactions] : prev.transactions,
      paymentReceipts: prev.paymentReceipts.map((r) =>
        r.masterId === masterId && r.status === 'pending'
          ? { ...r, status: 'approved', reviewedAt: new Date().toISOString() }
          : r
      ),
    }));
    void hydrate();
  };

  const setMasterDebt = async (masterId: string, newDebt: number, reason?: string) => {
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) return;
    const { updatedMaster, transaction } = await exchangeRepository.setMasterDebt(
      target,
      newDebt,
      reason
    );
    setState((prev) => ({
      ...prev,
      masters: applyAutomaticDebtBlocks(
        mergeAccountsByStableKey(prev.masters, [updatedMaster]),
        prev.settings
      ),
      transactions: transaction ? [transaction, ...prev.transactions] : prev.transactions,
    }));
  };

  const activateMasterBooster = async (
    boosterId: string,
    targetOrderId?: string
  ): Promise<{ ok: true; updatedMaster: Master; updatedOrder?: Order } | { ok: false; error: string }> => {
    if (!activeMaster) {
      return { ok: false, error: 'Авторизуйтесь как мастер для активации бустера' };
    }
    const res = await exchangeRepository.activateMasterBooster(
      activeMaster.id,
      boosterId,
      targetOrderId,
      { master: activeMaster, orders: state.orders }
    );
    if (!res.ok) return res;
    if (!isDemoProfileId(res.updatedMaster.id)) {
      writeMasterSessionBackup(res.updatedMaster);
    }
    setState((prev) => ({
      ...prev,
      masters: mergeAccountsByStableKey(prev.masters, [res.updatedMaster]),
      orders: res.updatedOrder
        ? prev.orders.map((o) => (o.id === res.updatedOrder!.id ? res.updatedOrder! : o))
        : prev.orders,
    }));
    return res;
  };

  const adjustMasterXp = async (
    masterId: string,
    delta: number,
    reason: string
  ): Promise<{ ok: true; updatedMaster: Master; entry: XpHistoryEntry } | { ok: false; error: string }> => {
    if (!isAdminAuthenticated) {
      return { ok: false, error: 'Начислять и корректировать баллы может только администратор' };
    }
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) {
      return { ok: false, error: 'Мастер не найден' };
    }
    const res = await exchangeRepository.adjustMasterXp(masterId, delta, reason, {
      master: target,
    });
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      masters: applyAutomaticDebtBlocks(
        prev.masters.map((m) => (m.id === masterId ? res.updatedMaster : m)),
        prev.settings
      ),
    }));
    return res;
  };

  const ensureClientReferralProfile = async (params: {
    clientPhone: string;
    clientName?: string;
    city?: string;
    refCode?: string;
  }) => {
    const res = await exchangeRepository.ensureClientReferralProfile(params);
    if (!res.ok) return res;
    setState((prev) => {
      const exists = prev.clientPayoutProfiles.some((p) => p.clientKey === res.profile.clientKey);
      return {
        ...prev,
        clientPayoutProfiles: exists
          ? prev.clientPayoutProfiles.map((p) =>
              p.clientKey === res.profile.clientKey ? { ...p, ...res.profile } : p
            )
          : [res.profile, ...prev.clientPayoutProfiles],
      };
    });
    return res;
  };

  const saveClientPayoutRequisites = async (params: {
    clientId?: string;
    clientPhone: string;
    clientName?: string;
    payout_phone: string;
    payout_bank: string;
  }) => {
    const res = await exchangeRepository.saveClientPayoutRequisites(params);
    if (!res.ok) return res;
    setState((prev) => {
      const exists = prev.clientPayoutProfiles.some((p) => p.clientKey === res.profile.clientKey);
      return {
        ...prev,
        clientPayoutProfiles: exists
          ? prev.clientPayoutProfiles.map((p) =>
              p.clientKey === res.profile.clientKey ? { ...p, ...res.profile } : p
            )
          : [res.profile, ...prev.clientPayoutProfiles],
      };
    });
    return res;
  };

  const createPayoutRequest = async (params: {
    clientPhone: string;
    clientName?: string;
    amount: number;
  }) => {
    const res = await exchangeRepository.createPayoutRequest(params);
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      payoutRequests: [...prev.payoutRequests, res.request],
    }));
    return res;
  };

  const markPayoutRequestTransferred = async (params: {
    requestId: string;
    masterId: string;
    receiptUrl: string;
    comment?: string;
  }) => {
    const res = await exchangeRepository.markPayoutRequestTransferred(params);
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      payoutRequests: prev.payoutRequests.map((r) =>
        r.id === res.request.id ? res.request : r
      ),
    }));
    return res;
  };

  const confirmPayoutRequestAsClient = async (params: {
    requestId: string;
    clientPhone: string;
  }): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> => {
    const res = await exchangeRepository.confirmPayoutRequestAsClient(params);
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      payoutRequests: prev.payoutRequests.map((r) =>
        r.id === res.request.id ? res.request : r
      ),
      masters: applyAutomaticDebtBlocks(
        prev.masters.map((m) =>
          m.id === res.request.assigned_master_id
            ? {
                ...m,
                debtBalance: res.nextMasterDebt,
                oldestUnpaidDebtAt: res.nextMasterDebt === 0 ? undefined : m.oldestUnpaidDebtAt,
              }
            : m
        ),
        prev.settings
      ),
      clientPayoutProfiles: prev.clientPayoutProfiles.map((p) =>
        p.clientKey === res.request.clientId
          ? { ...p, client_bonus_balance: res.nextClientBonusBalance, updatedAt: res.request.updatedAt }
          : p
      ),
      transactions: [res.transaction, ...prev.transactions],
    }));
    return { ok: true, request: res.request };
  };

  const adminConfirmPayoutRequest = async (
    requestId: string
  ): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> => {
    if (!isAdminAuthenticated) {
      return { ok: false, error: 'Подтверждать выплаты вручную может только администратор' };
    }
    const res = await exchangeRepository.adminConfirmPayoutRequest(requestId);
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      payoutRequests: prev.payoutRequests.map((r) =>
        r.id === res.request.id ? res.request : r
      ),
      masters: applyAutomaticDebtBlocks(
        prev.masters.map((m) =>
          m.id === res.request.assigned_master_id
            ? {
                ...m,
                debtBalance: res.nextMasterDebt,
                oldestUnpaidDebtAt: res.nextMasterDebt === 0 ? undefined : m.oldestUnpaidDebtAt,
              }
            : m
        ),
        prev.settings
      ),
      clientPayoutProfiles: prev.clientPayoutProfiles.map((p) =>
        p.clientKey === res.request.clientId
          ? { ...p, client_bonus_balance: res.nextClientBonusBalance, updatedAt: res.request.updatedAt }
          : p
      ),
      transactions: [res.transaction, ...prev.transactions],
    }));
    return { ok: true, request: res.request };
  };

  const adminRejectPayoutRequest = async (
    requestId: string,
    reason?: string
  ): Promise<{ ok: true; request: PayoutRequest } | { ok: false; error: string }> => {
    if (!isAdminAuthenticated) {
      return { ok: false, error: 'Отклонять заявки может только администратор' };
    }
    const res = await exchangeRepository.adminRejectPayoutRequest(requestId, reason);
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      payoutRequests: prev.payoutRequests.map((r) =>
        r.id === res.request.id ? res.request : r
      ),
    }));
    return { ok: true, request: res.request };
  };

  const createOrder = async (input: CreateOrderInput): Promise<Order> => {
    const created = await exchangeRepository.createOrder(input);
    markSelfOrderMutation(created.id);
    if (knownOrdersRef.current) {
      knownOrdersRef.current.set(created.id, buildOrderAlertSignature(created));
    }
    setState((prev) => ({ ...prev, orders: [created, ...prev.orders] }));
    return created;
  };

  const trashOrder = async (orderId: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!isAdminAuthenticated) {
      return { ok: false, error: 'Перемещать заказы в корзину может только администратор.' };
    }
    try {
      const trashed = await exchangeRepository.trashOrder(orderId);
      setState((prev) => ({
        ...prev,
        orders: prev.orders.filter((o) => o.id !== orderId),
        trashedOrders: [trashed, ...prev.trashedOrders.filter((o) => o.id !== orderId)],
      }));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось переместить заказ в корзину',
      };
    }
  };

  const restoreOrder = async (orderId: string): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!isAdminAuthenticated) {
      return { ok: false, error: 'Восстанавливать заказы может только администратор.' };
    }
    try {
      const restored = await exchangeRepository.restoreOrder(orderId);
      setState((prev) => ({
        ...prev,
        trashedOrders: prev.trashedOrders.filter((o) => o.id !== orderId),
        orders: [restored, ...prev.orders.filter((o) => o.id !== orderId)],
      }));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось восстановить заказ из корзины',
      };
    }
  };

  const permanentlyDeleteOrder = async (
    orderId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!isAdminAuthenticated) {
      return { ok: false, error: 'Удалять заказы навсегда может только администратор.' };
    }
    try {
      await exchangeRepository.permanentlyDeleteOrder(orderId);
      setState((prev) => ({
        ...prev,
        trashedOrders: prev.trashedOrders.filter((o) => o.id !== orderId),
        transactions: prev.transactions.map((t) =>
          t.orderId === orderId ? { ...t, orderId: undefined } : t
        ),
        notifications: prev.notifications.filter((n) => n.orderId !== orderId),
      }));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось окончательно удалить заказ',
      };
    }
  };

  const emptyOrderTrash = async (): Promise<
    { ok: true; deletedCount: number } | { ok: false; error: string }
  > => {
    if (!isAdminAuthenticated) {
      return { ok: false, error: 'Очищать корзину заказов может только администратор.' };
    }
    try {
      const res = await exchangeRepository.emptyOrderTrash();
      const deletedSet = new Set(
        res.deletedOrderIds.length > 0
          ? res.deletedOrderIds
          : state.trashedOrders.map((o) => o.id)
      );
      setState((prev) => ({
        ...prev,
        trashedOrders: [],
        transactions: prev.transactions.map((t) =>
          t.orderId && deletedSet.has(t.orderId) ? { ...t, orderId: undefined } : t
        ),
        notifications: prev.notifications.filter((n) => !n.orderId || !deletedSet.has(n.orderId)),
      }));
      return { ok: true, deletedCount: res.deletedCount };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось очистить корзину заказов',
      };
    }
  };

  const claimOrder = async (
    orderId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return { ok: false, error: 'Заказ не найден' };
    markSelfOrderMutation(orderId);
    const result = await exchangeRepository.acceptOrder(
      orderId,
      activeMaster,
      order,
      state.settings
    );
    if (!result.ok) {
      return result;
    }
    if (knownOrdersRef.current) {
      knownOrdersRef.current.set(orderId, buildOrderAlertSignature(result.updatedOrder));
    }
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? result.updatedOrder : o)),
    }));
    return { ok: true };
  };

  const advanceOrderStatus = async (
    orderId: string,
    nextStatus: Exclude<OrderStatus, 'searching' | 'completed'>
  ) => {
    markSelfOrderMutation(orderId);
    await exchangeRepository.advanceOrderStatus(orderId, nextStatus);
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => {
        if (o.id !== orderId) return o;
        const nextOrder = { ...o, status: nextStatus };
        if (knownOrdersRef.current) {
          knownOrdersRef.current.set(orderId, buildOrderAlertSignature(nextOrder));
        }
        return nextOrder;
      }),
    }));
  };

  const uploadJobPhoto = async (orderId: string, fileOrDataUrl: File | string) => {
    return exchangeRepository.uploadJobPhoto(orderId, fileOrDataUrl);
  };

  const attachOrderAfterPhoto = (orderId: string, afterPhotoUrl: string) => {
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? { ...o, afterPhotoUrl } : o)),
    }));
  };

  const completeOrder = async (
    orderId: string,
    opts?: { finalTotal?: number; enteredPin?: string; afterPhotoUrl?: string }
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const target = state.orders.find((o) => o.id === orderId);
    if (!target || target.status === 'completed') {
      return { ok: false, error: 'Заказ не найден или уже завершён' };
    }
    markSelfOrderMutation(orderId);
    const res = await exchangeRepository.completeOrder({
      order: target,
      masters: state.masters,
      settings: state.settings,
      finalTotal: opts?.finalTotal,
      enteredPin: opts?.enteredPin,
      afterPhotoUrl: opts?.afterPhotoUrl,
    });
    if (!res.ok) {
      return res;
    }
    if (knownOrdersRef.current) {
      knownOrdersRef.current.set(orderId, buildOrderAlertSignature(res.updatedOrder));
    }
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? res.updatedOrder : o)),
      masters: res.updatedMasters,
      transactions:
        exchangeRepository.mode === 'supabase'
          ? res.newTransactions
          : [...res.newTransactions, ...prev.transactions],
    }));
    return { ok: true };
  };

  const cancelOrderByMaster = async (
    orderId: string,
    reason: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const target = state.orders.find((o) => o.id === orderId);
    if (!target || !activeMaster) return { ok: false, error: 'Заказ или мастер не найден' };
    markSelfOrderMutation(orderId);
    const res = await exchangeRepository.cancelOrderByMaster(target, activeMaster, reason);
    if (!res.ok) return res;
    if (knownOrdersRef.current) {
      knownOrdersRef.current.set(orderId, buildOrderAlertSignature(res.updatedOrder));
    }
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? res.updatedOrder : o)),
      notifications:
        exchangeRepository.mode === 'supabase'
          ? res.newNotifications
          : [...res.newNotifications, ...prev.notifications],
    }));
    return { ok: true };
  };

  const confirmClientCancellation = async (orderId: string, confirmed: boolean) => {
    const target = state.orders.find((o) => o.id === orderId);
    if (!target) return;
    const res = await exchangeRepository.confirmClientCancellation(
      target,
      state.masters,
      confirmed
    );
    const adminAlert: AppNotification | null =
      !confirmed
        ? {
            id: `notif-${Date.now()}-disp`,
            targetRole: 'admin',
            targetMasterId: target.cancelledByMasterId,
            orderId: target.id,
            title: res.flaggedForAdminReview
              ? `Проверка мастера после 2 спорных отмен`
              : `Клиент оспорил отмену заказа ${target.number}`,
            message: `Клиент указал, что мастер ${target.cancelledByMasterName ?? ''} приезжал на объект по заказу ${target.number}.`,
            isRead: false,
            createdAt: new Date().toISOString(),
          }
        : null;

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? res.updatedOrder : o)),
      masters: res.updatedMasters,
      notifications: adminAlert ? [adminAlert, ...prev.notifications] : prev.notifications,
    }));
  };

  const rateOrder = async (orderId: string, rating: number, review?: string) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || order.clientRating !== undefined) return;
    await exchangeRepository.rateOrder(orderId, rating, review);
    const masterId = order.assignedMasterId;
    const cleanRating = Math.max(1, Math.min(5, Math.round(rating)));
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId ? { ...o, clientRating: cleanRating, clientReview: review?.trim() } : o
      ),
      masters: prev.masters.map((m) => {
        if (m.id !== masterId) return m;
        const prevCount = m.reviewsCount;
        const totalScore = prevCount > 0 ? m.rating * prevCount + cleanRating : cleanRating;
        const nextCount = prevCount + 1;
        const nextRating = Number((totalScore / nextCount).toFixed(1));
        return rateOrderGamificationUpdate({
          master: {
            ...m,
            rating: nextRating,
            reviewsCount: nextCount,
          },
          order,
          cleanRating,
        }).updatedMaster;
      }),
    }));
    if (exchangeRepository.mode === 'supabase') {
      void hydrate();
    }
  };

  const submitPaymentReceipt = async (
    masterId: string,
    amount: number,
    fileOrDataUrl: File | string,
    comment?: string,
    meta?: ReceiptTargetMeta
  ) => {
    const target = state.masters.find((m) => m.id === masterId);
    if (!target) return;
    const { receipt, notification } = await exchangeRepository.submitPaymentReceipt(
      target,
      amount,
      fileOrDataUrl,
      comment,
      meta
    );
    setState((prev) => ({
      ...prev,
      paymentReceipts: [receipt, ...prev.paymentReceipts],
      notifications: [notification, ...prev.notifications],
    }));
  };

  const approvePaymentReceipt = async (receiptId: string) => {
    const receipt = state.paymentReceipts.find((r) => r.id === receiptId);
    if (!receipt) return;
    const master = state.masters.find((m) => m.id === receipt.masterId);
    if (!master) return;
    const creditorMaster = receipt.creditorMasterId
      ? state.masters.find((m) => m.id === receipt.creditorMasterId)
      : undefined;
    const result = await exchangeRepository.approvePaymentReceipt(receiptId, master, {
      receipt,
      creditorMaster,
      transactions: state.transactions,
    });
    const settledSet = new Set(result.settledTxIds ?? []);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) => {
        if (m.id === result.updatedMaster.id) return result.updatedMaster;
        if (result.updatedCreditorMaster && m.id === result.updatedCreditorMaster.id) {
          return result.updatedCreditorMaster;
        }
        return m;
      }),
      transactions: [
        ...(result.transaction ? [result.transaction] : []),
        ...prev.transactions.map((t) =>
          settledSet.has(t.id) ? { ...t, status: 'paid' as const } : t
        ),
      ],
      paymentReceipts: prev.paymentReceipts.map((r) =>
        r.id === receiptId ? { ...r, status: 'approved', reviewedAt: new Date().toISOString() } : r
      ),
    }));
    if (receipt.targetType !== 'p2p_master') {
      void hydrate();
    }
  };

  const confirmP2pReceipt = async (
    receiptId: string,
    creditorMasterId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const receipt = state.paymentReceipts.find((r) => r.id === receiptId);
    if (!receipt) {
      return { ok: false, error: 'Чек о переводе не найден' };
    }
    const debtorMaster = state.masters.find((m) => m.id === receipt.masterId);
    if (!debtorMaster) {
      return { ok: false, error: 'Мастер-отправитель не найден' };
    }
    const creditorMaster = state.masters.find((m) => m.id === creditorMasterId);
    try {
      const result = await exchangeRepository.confirmP2pReceipt(receiptId, creditorMasterId, {
        receipt,
        debtorMaster,
        creditorMaster,
        transactions: state.transactions,
      });
      const settledSet = new Set(result.settledTxIds ?? []);
      setState((prev) => ({
        ...prev,
        masters: prev.masters.map((m) => {
          if (m.id === result.updatedMaster.id) return result.updatedMaster;
          if (result.updatedCreditorMaster && m.id === result.updatedCreditorMaster.id) {
            return result.updatedCreditorMaster;
          }
          return m;
        }),
        transactions: [
          ...(result.transaction ? [result.transaction] : []),
          ...prev.transactions.map((t) =>
            settledSet.has(t.id) ? { ...t, status: 'paid' as const } : t
          ),
        ],
        paymentReceipts: prev.paymentReceipts.map((r) =>
          r.id === receiptId
            ? { ...r, status: 'approved', reviewedAt: new Date().toISOString() }
            : r
        ),
      }));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось подтвердить получение по СБП',
      };
    }
  };

  const bindMasterTelegram = async (
    masterId: string,
    chatId: string,
    username: string | undefined,
    enabled: boolean
  ) => {
    const cleanChatId = chatId.trim();
    const cleanUsername = normalizeTelegramUsername(username);
    await exchangeRepository.bindMasterTelegram(masterId, cleanChatId, cleanUsername, enabled);
    setState((prev) => ({
      ...prev,
      masters: prev.masters.map((m) =>
        m.id === masterId
          ? {
              ...m,
              telegramChatId: cleanChatId || undefined,
              telegramUsername: cleanUsername,
              telegramNotificationsEnabled: Boolean(enabled && cleanChatId),
            }
          : m
      ),
    }));
  };

  const markNotificationsRead = async () => {
    await exchangeRepository.markNotificationsRead();
    setState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, isRead: true })),
    }));
  };

  const saveMasterAvitoIntegration = async (
    integration: Omit<MasterIntegration, 'updatedAt'>
  ): Promise<MasterIntegration> => {
    const saved = await exchangeRepository.upsertMasterIntegration(integration);
    setState((prev) => {
      const exists = prev.integrations.some((i) => i.masterId === saved.masterId);
      return {
        ...prev,
        integrations: exists
          ? prev.integrations.map((i) => (i.masterId === saved.masterId ? saved : i))
          : [...prev.integrations, saved],
      };
    });
    return saved;
  };

  const disconnectMasterAvito = async (masterId: string) => {
    await exchangeRepository.disconnectMasterAvito(masterId);
    setState((prev) => ({
      ...prev,
      integrations: prev.integrations.map((i) =>
        i.masterId === masterId
          ? { ...i, isActive: false, mode: 'off', updatedAt: new Date().toISOString() }
          : i
      ),
    }));
  };

  const assignAdmin = async (
    input: AssignAdminInput
  ): Promise<{ ok: true; admin: AdminMember } | { ok: false; error: string }> => {
    const res = await exchangeRepository.assignAdmin(
      {
        ...input,
        assignedById: activeAdmin?.id,
        assignedByName: activeAdmin?.fullName,
      },
      state.masters,
      state.admins
    );
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      admins: [res.admin, ...prev.admins.filter((a) => a.id !== res.admin.id)],
      masters: prev.masters.map((m) =>
        m.id === res.admin.id
          ? { ...m, isAdmin: true, adminLevel: res.admin.accessLevel }
          : m
      ),
      notifications: res.notification
        ? [res.notification, ...prev.notifications]
        : prev.notifications,
    }));
    return { ok: true, admin: res.admin };
  };

  const updateAdminLevel = async (
    adminId: string,
    accessLevel: AdminAccessLevel
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const res = await exchangeRepository.updateAdminLevel(adminId, accessLevel, state.admins);
    if (!res.ok) return res;
    setState((prev) => ({
      ...prev,
      admins: prev.admins.map((a) =>
        a.id === adminId ? { ...a, accessLevel } : a
      ),
      masters: prev.masters.map((m) =>
        m.id === adminId ? { ...m, adminLevel: accessLevel } : m
      ),
    }));
    return { ok: true };
  };

  const revokeAdmin = async (
    adminId: string
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const res = await exchangeRepository.revokeAdmin(adminId, state.admins);
    if (!res.ok) return res;
    setState((prev) => {
      const nextAdmins = prev.admins.filter((a) => a.id !== adminId);
      const nextActiveAdminId =
        prev.activeAdminId === adminId
          ? nextAdmins.find((a) => a.accessLevel === 'superadmin')?.id ?? nextAdmins[0]?.id ?? ''
          : prev.activeAdminId;
      return {
        ...prev,
        admins: nextAdmins,
        activeAdminId: nextActiveAdminId,
        masters: prev.masters.map((m) =>
          m.id === adminId ? { ...m, isAdmin: false, adminLevel: undefined } : m
        ),
      };
    });
    return { ok: true };
  };

  const resetDemoData = async (): Promise<
    { ok: true; removed: DemoCleanupSummary } | { ok: false; error: string }
  > => {
    try {
      const { snapshot, removed } = await exchangeRepository.resetDemoData();
      setState((prev) => {
        const preservedMaster = snapshot.masters.find((m) => m.id === prev.activeMasterId);
        const nextActiveMasterId = preservedMaster
          ? preservedMaster.id
          : isAdminAuthenticated
          ? snapshot.masters.find((m) => isAdminProfile(m, snapshot.admins))?.id ??
            snapshot.activeMasterId
          : snapshot.activeMasterId;
        return {
          ...prev,
          ...snapshot,
          role: prev.role,
          activeMasterId: nextActiveMasterId,
          activeAdminId: snapshot.admins.some((a) => a.id === prev.activeAdminId)
            ? prev.activeAdminId
            : snapshot.admins[0]?.id ?? '',
          isLoading: false,
        };
      });
      return { ok: true, removed };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось удалить демо-данные',
      };
    }
  };

  const seedDemoData = async (): Promise<
    { ok: true } | { ok: false; error: string }
  > => {
    try {
      const { snapshot } = await exchangeRepository.seedDemoData();
      setState((prev) => {
        const preservedMaster = snapshot.masters.find((m) => m.id === prev.activeMasterId);
        const nextActiveMasterId = preservedMaster
          ? preservedMaster.id
          : isAdminAuthenticated
          ? snapshot.masters.find((m) => isAdminProfile(m, snapshot.admins))?.id ??
            snapshot.activeMasterId
          : snapshot.activeMasterId;
        return {
          ...prev,
          ...snapshot,
          role: prev.role,
          activeMasterId: nextActiveMasterId,
          activeAdminId: snapshot.admins.some((a) => a.id === prev.activeAdminId)
            ? prev.activeAdminId
            : snapshot.admins[0]?.id ?? '',
          isLoading: false,
        };
      });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось включить демо-данные',
      };
    }
  };

  return (
    <AppContext.Provider
      value={{
        isLoading: state.isLoading,
        isSettingsLoaded: state.isSettingsLoaded,
        backendMode: exchangeRepository.mode,
        role: state.role,
        needsRoleSelection: state.needsRoleSelection,
        isClientAuthenticated,
        setClientAuthenticated,
        isMasterAuthenticated,
        confirmInitialRole,
        setRole,
        theme: state.theme,
        toggleTheme,
        clientPhone: state.clientPhone,
        setClientPhone,
        clientCity: state.clientCity,
        setClientCity,
        clientName: state.clientName,
        setClientName,
        signInClientByPhone,
        verifyClientOtp,
        activeMasterId: activeMaster?.id ?? '',
        setActiveMasterId,
        activeMaster,
        settings: state.settings,
        updateSettings,
        priceList: state.priceList,
        addPriceItem,
        updatePriceItem,
        deletePriceItem,
        masters: state.masters,
        registerMaster,
        loginUser,
        startGoogleAuth,
        completeGoogleAuth,
        pendingFirebaseEmail,
        incomingEmailLinkPrompt,
        pendingAutoEmailCompletion,
        consumeAutoEmailCompletion,
        emailLinkAutoBusy,
        sendFirebaseEmailAuthLink,
        requestPhoneEmailAuth,
        verifyFirebaseEmailLink,
        clearPendingFirebaseEmail,
        updateMasterCity,
        updateMasterSbp,
        toggleMasterBlock,
        clearMasterReviewFlag,
        clearMasterDebt,
        setMasterDebt,
        activateMasterBooster,
        adjustMasterXp,
        payoutRequests: state.payoutRequests,
        clientPayoutProfiles: state.clientPayoutProfiles,
        ensureClientReferralProfile,
        saveClientPayoutRequisites,
        createPayoutRequest,
        markPayoutRequestTransferred,
        confirmPayoutRequestAsClient,
        adminConfirmPayoutRequest,
        adminRejectPayoutRequest,
        orders: state.orders,
        trashedOrders: state.trashedOrders,
        trashOrder,
        restoreOrder,
        permanentlyDeleteOrder,
        emptyOrderTrash,
        createOrder,
        claimOrder,
        advanceOrderStatus,
        uploadJobPhoto,
        attachOrderAfterPhoto,
        completeOrder,
        cancelOrderByMaster,
        confirmClientCancellation,
        rateOrder,
        transactions: state.transactions,
        paymentReceipts: state.paymentReceipts,
        submitPaymentReceipt,
        approvePaymentReceipt,
        confirmP2pReceipt,
        bindMasterTelegram,
        notifications: state.notifications,
        markNotificationsRead,
        integrations: state.integrations,
        saveMasterAvitoIntegration,
        disconnectMasterAvito,
        admins: state.admins,
        activeAdminId: activeAdmin?.id ?? '',
        setActiveAdminId,
        activeAdmin,
        hasAdminAccess,
        isAdminAuthenticated,
        authenticateAdmin,
        logoutAdmin,
        logoutAppUser,
        openMasterPortalAsAdmin,
        assignAdmin,
        updateAdminLevel,
        revokeAdmin,
        resetDemoData,
        seedDemoData,
        privacyModalOpen,
        privacyModalTab,
        openPrivacyModal,
        closePrivacyModal,
        setPrivacyModalTab,
        cookieNoticeAccepted,
        acceptCookieNotice,
        recordLocalPdnConsent,
        withdrawLocalPrivacyConsent,
        requestedOrderId,
        requestOpenOrder,
        incomingOrderAlert,
        dismissIncomingOrderAlert: () => setIncomingOrderAlert(null),
        appExtraBadgeCount,
        clientPushSupported: isPushNotificationSupported(),
        clientPushPermission,
        clientPushEnabled,
        clientWsConnected,
        isIosNonStandalone,
        toggleClientPushNotifications,
        sendClientTestPush,
        bootstrapError,
        retryBootstrap,
        pendingRefCode,
        refEntryIntent,
        clearPendingRefCode,
        consumeRefEntryIntent,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
