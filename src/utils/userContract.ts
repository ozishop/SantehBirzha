import type { AdminMember, ImmutableMasterCore, Master, MasterLeagueId } from '../types/domain';

export const MASTER_SESSION_BACKUP_KEY = 'santeh_master_session_v1';

export const CORE_PROFILE_COLUMNS = [
  'id',
  'role',
  'full_name',
  'phone',
  'city',
  'rating',
  'rating_score',
  'reviews_count',
  'completed_orders',
  'invite_code',
  'invited_by',
  'verified_by_invite',
  'is_blocked',
  'debt_balance',
  'earned_referral_balance',
  'oldest_unpaid_debt_at',
  'unconfirmed_cancellations',
  'needs_admin_review',
  'telegram_chat_id',
  'telegram_username',
  'telegram_notifications_enabled',
  'email',
  'sbp_phone',
  'sbp_bank_name',
  'is_admin',
  'admin_level',
  'admin_assigned_by',
  'admin_assigned_at',
  'created_at',
] as const;

export const CORE_CHAT_TABLES = [
  'chat_threads',
  'chat_messages',
  'chat_bans',
  'chat_read_cursors',
] as const;

export interface MasterSessionBackup {
  masterId: string;
  phone: string;
  email?: string;
  inviteCode?: string;
  updatedAt: string;
}

function normalizePhoneDigitsSafe(phone: string | undefined | null): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    return `7${digits.slice(1)}`;
  }
  return digits;
}

export function isDemoProfileId(id: string | undefined | null): boolean {
  const trimmed = String(id ?? '').trim();
  if (!trimmed) return false;
  return /^m-\d+$/i.test(trimmed) || /^demo-/i.test(trimmed);
}

export function serializeMasterSessionBackup(
  master: Pick<Master, 'id' | 'phone' | 'email' | 'inviteCode'>,
  nowIso = new Date().toISOString()
): string | null {
  if (!master.id || isDemoProfileId(master.id)) return null;
  const payload: MasterSessionBackup = {
    masterId: master.id.trim(),
    phone: String(master.phone ?? '').trim(),
    email: master.email ? master.email.trim().toLowerCase() : undefined,
    inviteCode: master.inviteCode ? master.inviteCode.trim().toUpperCase() : undefined,
    updatedAt: nowIso,
  };
  return JSON.stringify(payload);
}

export function parseMasterSessionBackup(raw: string | null | undefined): MasterSessionBackup | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<MasterSessionBackup> | null;
    if (!parsed || typeof parsed.masterId !== 'string' || !parsed.masterId.trim()) {
      return null;
    }
    if (isDemoProfileId(parsed.masterId)) {
      return null;
    }
    return {
      masterId: parsed.masterId.trim(),
      phone: typeof parsed.phone === 'string' ? parsed.phone.trim() : '',
      email: typeof parsed.email === 'string' && parsed.email.trim() ? parsed.email.trim().toLowerCase() : undefined,
      inviteCode:
        typeof parsed.inviteCode === 'string' && parsed.inviteCode.trim()
          ? parsed.inviteCode.trim().toUpperCase()
          : undefined,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function readMasterSessionBackup(): MasterSessionBackup | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseMasterSessionBackup(window.localStorage.getItem(MASTER_SESSION_BACKUP_KEY));
  } catch {
    return null;
  }
}

export function writeMasterSessionBackup(
  master: Pick<Master, 'id' | 'phone' | 'email' | 'inviteCode'> | null | undefined
): void {
  if (typeof window === 'undefined' || !master) return;
  try {
    const serialized = serializeMasterSessionBackup(master);
    if (serialized) {
      window.localStorage.setItem(MASTER_SESSION_BACKUP_KEY, serialized);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearMasterSessionBackup(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(MASTER_SESSION_BACKUP_KEY);
  } catch {
    // ignore
  }
}

function canUseMasterCandidate(
  candidate: Master,
  admins: AdminMember[],
  isAdminSession: boolean
): boolean {
  if (isAdminSession) return true;
  if (candidate.isAdmin) return false;
  const emailLower = candidate.email?.trim().toLowerCase();
  return !admins.some(
    (a) =>
      a.id === candidate.id ||
      (Boolean(emailLower) && Boolean(a.email) && a.email?.trim().toLowerCase() === emailLower)
  );
}

export function resolvePreservedMasterId(params: {
  masters: Master[];
  admins: AdminMember[];
  prefsActiveMasterId?: string | null;
  sessionBackup?: MasterSessionBackup | null;
  isAdminSession: boolean;
  defaultMasterId: string;
}): string {
  const { masters, admins, prefsActiveMasterId, sessionBackup, isAdminSession, defaultMasterId } = params;

  if (prefsActiveMasterId && !isDemoProfileId(prefsActiveMasterId)) {
    const byPrefs = masters.find((m) => m.id === prefsActiveMasterId);
    if (byPrefs && canUseMasterCandidate(byPrefs, admins, isAdminSession)) {
      return byPrefs.id;
    }
  }

  if (sessionBackup) {
    const byId = masters.find((m) => m.id === sessionBackup.masterId);
    if (byId && canUseMasterCandidate(byId, admins, isAdminSession)) {
      return byId.id;
    }

    if (sessionBackup.email) {
      const targetEmail = sessionBackup.email.trim().toLowerCase();
      const byEmail = masters.find((m) => m.email?.trim().toLowerCase() === targetEmail);
      if (byEmail && canUseMasterCandidate(byEmail, admins, isAdminSession)) {
        return byEmail.id;
      }
    }

    const targetDigits = normalizePhoneDigitsSafe(sessionBackup.phone);
    if (targetDigits.length >= 10) {
      const byPhone = masters.find((m) => normalizePhoneDigitsSafe(m.phone) === targetDigits);
      if (byPhone && canUseMasterCandidate(byPhone, admins, isAdminSession)) {
        return byPhone.id;
      }
    }

    if (sessionBackup.inviteCode) {
      const targetInvite = sessionBackup.inviteCode.trim().toUpperCase();
      const byInvite = masters.find((m) => m.inviteCode.trim().toUpperCase() === targetInvite);
      if (byInvite && canUseMasterCandidate(byInvite, admins, isAdminSession)) {
        return byInvite.id;
      }
    }
  }

  if (prefsActiveMasterId) {
    const fallbackPrefs = masters.find((m) => m.id === prefsActiveMasterId);
    if (fallbackPrefs && canUseMasterCandidate(fallbackPrefs, admins, isAdminSession)) {
      return fallbackPrefs.id;
    }
  }

  return defaultMasterId;
}

export function sanitizeMasterProfile(raw: Master): Master {
  const core: ImmutableMasterCore = {
    id: String(raw.id),
    fullName: String(raw.fullName || 'Мастер').trim() || 'Мастер',
    email: raw.email ? String(raw.email).trim() : undefined,
    phone: String(raw.phone ?? ''),
    city: raw.city ? String(raw.city).trim() : 'Москва',
    rating: Number.isFinite(Number(raw.rating)) ? Number(raw.rating) : 0,
    ratingScore: Number.isFinite(Number(raw.ratingScore)) ? Number(raw.ratingScore) : 0,
    reviewsCount: Number.isFinite(Number(raw.reviewsCount)) ? Number(raw.reviewsCount) : 0,
    completedOrders: Number.isFinite(Number(raw.completedOrders)) ? Number(raw.completedOrders) : 0,
    invitedByMasterId: raw.invitedByMasterId ? String(raw.invitedByMasterId) : undefined,
    invitedByName: raw.invitedByName ? String(raw.invitedByName) : undefined,
    verifiedByInvite: Boolean(raw.verifiedByInvite),
    inviteCode: String(raw.inviteCode ?? ''),
    earnedFromReferrals: Number.isFinite(Number(raw.earnedFromReferrals)) ? Number(raw.earnedFromReferrals) : 0,
    receivableBalance: Number.isFinite(Number(raw.receivableBalance)) ? Number(raw.receivableBalance) : 0,
    debtBalance: Number.isFinite(Number(raw.debtBalance)) ? Number(raw.debtBalance) : 0,
    oldestUnpaidDebtAt: raw.oldestUnpaidDebtAt ? String(raw.oldestUnpaidDebtAt) : undefined,
    isBlocked: Boolean(raw.isBlocked),
    unconfirmedCancellations: Number.isFinite(Number(raw.unconfirmedCancellations))
      ? Number(raw.unconfirmedCancellations)
      : 0,
    needsAdminReview: Boolean(raw.needsAdminReview),
    telegramChatId: raw.telegramChatId ? String(raw.telegramChatId) : undefined,
    telegramUsername: raw.telegramUsername ? String(raw.telegramUsername) : undefined,
    telegramNotificationsEnabled: Boolean(raw.telegramNotificationsEnabled),
    sbpPhone: raw.sbpPhone ? String(raw.sbpPhone) : undefined,
    sbpBankName: raw.sbpBankName ? String(raw.sbpBankName) : undefined,
    isAdmin: Boolean(raw.isAdmin),
    adminLevel: raw.adminLevel,
    joinedAt: String(raw.joinedAt || new Date().toISOString()),
  };

  const result: Master = { ...core };

  if (raw.extensions && typeof raw.extensions === 'object' && !Array.isArray(raw.extensions)) {
    result.extensions = { ...raw.extensions };
  }
  if (typeof raw.invited_by_code === 'string' && raw.invited_by_code.trim()) {
    result.invited_by_code = raw.invited_by_code.trim().toUpperCase();
  }
  if (typeof raw.invited_by_master_id === 'string' && raw.invited_by_master_id.trim()) {
    result.invited_by_master_id = raw.invited_by_master_id.trim();
  }
  if (raw.invited_clients_count !== undefined && Number.isFinite(Number(raw.invited_clients_count))) {
    result.invited_clients_count = Math.max(0, Math.round(Number(raw.invited_clients_count)));
  }
  if (raw.invited_masters_count !== undefined && Number.isFinite(Number(raw.invited_masters_count))) {
    result.invited_masters_count = Math.max(0, Math.round(Number(raw.invited_masters_count)));
  }
  if (Array.isArray(raw.invited_referrals)) {
    result.invited_referrals = raw.invited_referrals;
  }
  if (raw.xp !== undefined && Number.isFinite(Number(raw.xp))) {
    result.xp = Math.max(0, Math.round(Number(raw.xp)));
  }
  if (
    raw.league === 'novice' ||
    raw.league === 'svoy' ||
    raw.league === 'profi' ||
    raw.league === 'legend'
  ) {
    result.league = raw.league as MasterLeagueId;
  }
  if (Array.isArray(raw.boosters)) {
    result.boosters = raw.boosters;
  }
  if (raw.rating_count !== undefined && Number.isFinite(Number(raw.rating_count))) {
    result.rating_count = Math.max(0, Math.round(Number(raw.rating_count)));
  }
  if (Array.isArray(raw.xp_history)) {
    result.xp_history = raw.xp_history;
  }
  if (typeof raw.debt_shield_until === 'string' && raw.debt_shield_until.trim()) {
    result.debt_shield_until = raw.debt_shield_until.trim();
  }
  if (raw.discount_orders_left !== undefined && Number.isFinite(Number(raw.discount_orders_left))) {
    result.discount_orders_left = Math.max(0, Math.round(Number(raw.discount_orders_left)));
  }
  if (typeof raw.last_stability_bonus_at === 'string' && raw.last_stability_bonus_at.trim()) {
    result.last_stability_bonus_at = raw.last_stability_bonus_at.trim();
  }
  if (Array.isArray(raw.awarded_referral_milestone_ids)) {
    result.awarded_referral_milestone_ids = raw.awarded_referral_milestone_ids;
  }
  if (typeof raw.overdue_block_cycle_at === 'string' && raw.overdue_block_cycle_at.trim()) {
    result.overdue_block_cycle_at = raw.overdue_block_cycle_at.trim();
  }
  if (
    raw.completed_order_proofs &&
    typeof raw.completed_order_proofs === 'object' &&
    !Array.isArray(raw.completed_order_proofs)
  ) {
    result.completed_order_proofs = raw.completed_order_proofs;
  }
  if (Array.isArray(raw.turbo_order_ids)) {
    result.turbo_order_ids = raw.turbo_order_ids;
  }

  return result;
}

export function mergeProfileExtensionsSafely(
  master: Master,
  extensionsByNamespace: Record<string, Record<string, unknown>> | undefined
): Master {
  const sanitized = sanitizeMasterProfile(master);
  if (!extensionsByNamespace || Object.keys(extensionsByNamespace).length === 0) {
    return sanitized;
  }
  return {
    ...sanitized,
    extensions: {
      ...(sanitized.extensions ?? {}),
      ...extensionsByNamespace,
    },
  };
}

export function isClientDemoModeEnabled(): boolean {
  try {
    return (
      typeof import.meta !== 'undefined' &&
      String(import.meta.env?.VITE_ENABLE_DEMO_MODE ?? '').trim().toLowerCase() === 'true'
    );
  } catch {
    return false;
  }
}

export interface StableAccountLike {
  id: string;
  phone?: string | null;
  email?: string | null;
}

function getAccountMatchIndex<T extends StableAccountLike>(list: T[], candidate: T): number {
  const candidateId = String(candidate.id ?? '').trim();
  if (candidateId) {
    const byId = list.findIndex((item) => String(item.id ?? '').trim() === candidateId);
    if (byId >= 0) return byId;
  }

  const candidateDigits = normalizePhoneDigitsSafe(candidate.phone);
  if (candidateDigits.length >= 10) {
    const byPhone = list.findIndex((item) => normalizePhoneDigitsSafe(item.phone) === candidateDigits);
    if (byPhone >= 0) return byPhone;
  }

  const candidateEmail = typeof candidate.email === 'string' ? candidate.email.trim().toLowerCase() : '';
  if (candidateEmail) {
    const byEmail = list.findIndex(
      (item) => typeof item.email === 'string' && item.email.trim().toLowerCase() === candidateEmail
    );
    if (byEmail >= 0) return byEmail;
  }

  return -1;
}

function mergeDefinedFields<T extends object>(base: T, patch: T): T {
  const next: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value !== undefined && value !== null) {
      next[key] = value;
    }
  }
  return next as T;
}

export function mergeAccountsByStableKey<T extends StableAccountLike>(
  existing: T[],
  incoming: T[]
): T[] {
  const result = existing.map((item) => ({ ...item }));
  for (const candidate of incoming) {
    const idx = getAccountMatchIndex(result, candidate);
    if (idx >= 0) {
      result[idx] = mergeDefinedFields(result[idx], candidate);
    } else {
      result.push({ ...candidate });
    }
  }
  return result;
}

export function shouldFallbackToLocalOnBootstrapError(params: {
  isServerNotConfigured: boolean;
  hasActiveServerSession: boolean;
  activeBackend: 'server' | 'direct' | 'local';
  demoModeEnabled?: boolean;
}): boolean {
  if (!params.demoModeEnabled) {
    return false;
  }
  if (params.isServerNotConfigured) {
    return !params.hasActiveServerSession;
  }
  return false;
}

