import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { db, isCloudSqlConfigured, pool } from './src/db/index.ts';
import { getOrCreateUser } from './src/db/users.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  appNotifications,
  appSettings,
  chatMessages,
  chatThreads,
  masterIntegrations,
  orders,
  paymentReceipts,
  priceList,
  profileExtensions,
  profiles,
  transactionsLedger,
} from './src/db/schema.ts';
import {
  CORE_CHAT_TABLES,
  CORE_PROFILE_COLUMNS,
  mergeProfileExtensionsSafely,
} from './src/utils/userContract.ts';
import { registerChatRoutes, type ChatWsEvent } from './serverChatHub.ts';
import {
  sendPushToAdmins,
  sendPushToClient,
  sendPushToUser,
  sendWebPushToViewers,
} from './serverWebPush.ts';
import {
  INITIAL_INTEGRATIONS,
  INITIAL_MASTERS,
  INITIAL_NOTIFICATIONS,
  INITIAL_ORDERS,
  INITIAL_PRICE_LIST,
  INITIAL_RECEIPTS,
  INITIAL_SETTINGS,
  INITIAL_TRANSACTIONS,
} from './src/data/seedData.ts';
import type {
  AdminAccessLevel,
  AdminMember,
  AppNotification,
  AppNotificationKind,
  AvitoIntegrationMode,
  ClientBonusHistoryEntry,
  ClientPayoutProfile,
  GlobalSettings,
  InvitedReferralItem,
  LeadChannel,
  Master,
  MasterBooster,
  MasterIntegration,
  Order,
  OrderStatus,
  OrderWorkItem,
  PaymentReceiptSubmission,
  PaymentReceiptTargetType,
  PayoutRequest,
  PayoutRequestStatus,
  PriceItem,
  ServiceCategory,
  Transaction,
  XpHistoryEntry,
} from './src/types/domain.ts';
import {
  activateBoosterCard,
  applyAutomaticDebtBlocks,
  applyMasterXpEvent,
  calculateLeadEconomics,
  calculateOrderTotal,
  canMasterClaimOrder,
  canRevokeOrDowngradeAdmin,
  checkMonthlyStabilityBonus,
  citiesMatch,
  clampAutoDeleteDays,
  DEFAULT_CITY,
  DEMO_AVITO_USER_IDS,
  DEMO_CLIENT_PHONE,
  DEMO_MASTER_INVITE_CODES,
  DEMO_MASTER_PHONES,
  DEMO_MASTER_SEED_IDS,
  DEMO_ORDER_NUMBERS,
  DEMO_ORDER_SEED_IDS,
  DEMO_RECEIPT_SEED_IDS,
  DEMO_SUPERADMIN_TELEGRAM_CHAT_ID,
  DEMO_TRANSACTION_SEED_IDS,
  type DemoCleanupSummary,
  fastDebtPaymentCheck,
  formatFullAddress,
  generateCompletionPin,
  getEffectiveLeagueLimits,
  getEffectivePlatformFeePercent,
  getMasterLeague,
  getMasterXp,
  isValidEmailAddress,
  mapFirebaseAuthError,
  maskAddressForExchange,
  maskEmailAddress,
  maskReferralPhone,
  normalizeAdminAccessLevel,
  normalizeCity,
  normalizeGoogleUserClaims,
  normalizeOptionalCity,
  normalizeOrderAutoDeleteSettings,
  normalizePhoneDigits,
  normalizeReferralCode,
  normalizeTelegramUsername,
  ORDER_TRASH_DEFAULT_RETENTION_DAYS,
  parseOrderPhotoList,
  partitionOrdersByAutoDelete,
  partitionTrashedOrdersByRetention,
  PRIMARY_SUPERADMIN_EMAIL,
  rateOrderGamificationUpdate,
  serializeOrderPhotoList,
  splitLocationFields,
  validateNewAdminInput,
  validateOrderCompletionInput,
  DEFAULT_MIN_PAYOUT_AMOUNT,
  DEFAULT_REFERRER_ORDER_PERCENT,
  calculateReferrerOrderBonus,
  computeDeterministicClientInviteCode,
  generateClientInviteCode,
  isReferrerBonusEnabled,
  isPayoutRequestEligibleForMaster,
  isSafeReceiptUrl,
  maskReferrerNameForMaster,
  normalizeClientPayoutKey,
  normalizeMinPayoutAmount,
  normalizeReferrerOrderPercent,
  normalizeSbpPhone,
  shouldAwardReferrerOrderBonus,
  validatePayoutRequisites,
  validatePayoutRequestAmount,
} from './src/utils/exchangeLogic.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isServerDemoModeEnabled(): boolean {
  return String(process.env.ENABLE_DEMO_MODE ?? '').trim().toLowerCase() === 'true';
}

function isUuid(value: string | undefined | null): value is string {
  return Boolean(value && UUID_REGEX.test(value.trim()));
}

function deterministicUuid(seed: string): string {
  const hex = crypto.createHash('sha256').update(`santehbirzha:${seed}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function toIsoString(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toOptionalIsoString(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : String(value);
}

function mapDbStatusToUi(status: string, workStage?: string | null): OrderStatus {
  if (status === 'new') return 'searching';
  if (status === 'completed' || status === 'cancelled') return 'completed';
  if (workStage === 'en_route') return 'en_route';
  if (workStage === 'on_site' || status === 'in_progress') return 'on_site';
  return 'assigned';
}

function parseFullAddressPhone(fullAddressPhone: string | null | undefined): {
  apartment: string;
  phone: string;
} {
  if (!fullAddressPhone) return { apartment: '', phone: '' };
  const parts = fullAddressPhone.split('|').map((s) => s.trim());
  const addrPart = parts[0] ?? '';
  const phone = parts[1] ?? '';
  const aptMatch = addrPart.match(/кв\.\/оф\.\s*([^,]+)$/i);
  return {
    apartment: aptMatch ? aptMatch[1].trim() : '',
    phone,
  };
}

type ProfileRow = typeof profiles.$inferSelect;
type OrderRow = typeof orders.$inferSelect;

async function readProfileExtensionsMapSafe(): Promise<
  Map<string, Record<string, Record<string, unknown>>>
> {
  const result = new Map<string, Record<string, Record<string, unknown>>>();
  try {
    const tableCheck = await pool.query(
      "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'profile_extensions' LIMIT 1"
    );
    if ((tableCheck.rowCount ?? 0) === 0) {
      return result;
    }
    const rows = await db.select().from(profileExtensions);
    for (const row of rows) {
      const existing = result.get(row.profileId) ?? {};
      const payload =
        row.dataJson && typeof row.dataJson === 'object' && !Array.isArray(row.dataJson)
          ? (row.dataJson as Record<string, unknown>)
          : {};
      existing[row.namespace] = payload;
      result.set(row.profileId, existing);
    }
  } catch (error) {
    console.warn(
      'Non-fatal: profile_extensions read skipped:',
      error instanceof Error ? error.message : String(error)
    );
  }
  return result;
}

type ReferralMeta = {
  invitedByCode?: string | null;
  invitedByMasterId?: string | null;
  invitedClientsCount?: number;
  invitedMastersCount?: number;
};

let referralColsCache: { value: boolean; checkedAt: number } | null = null;
const REFERRAL_SCHEMA_CACHE_TTL_MS = 60_000;

async function hasReferralColumnsOnProfiles(): Promise<boolean> {
  if (
    referralColsCache &&
    (referralColsCache.value || Date.now() - referralColsCache.checkedAt < REFERRAL_SCHEMA_CACHE_TTL_MS)
  ) {
    return referralColsCache.value;
  }
  try {
    const colCheck = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name IN ('invited_by_code', 'invited_by_master_id', 'invited_clients_count', 'invited_masters_count')`
    );
    const existingCols = new Set(colCheck.rows.map((r) => r.column_name));
    const hasAll =
      existingCols.has('invited_by_code') &&
      existingCols.has('invited_by_master_id') &&
      existingCols.has('invited_clients_count') &&
      existingCols.has('invited_masters_count');
    referralColsCache = { value: hasAll, checkedAt: Date.now() };
    return hasAll;
  } catch {
    referralColsCache = { value: false, checkedAt: Date.now() };
    return false;
  }
}

async function hasProfileExtensionsTable(): Promise<boolean> {
  try {
    const tableCheck = await pool.query(
      "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'profile_extensions' LIMIT 1"
    );
    return (tableCheck.rowCount ?? 0) > 0;
  } catch {
    return false;
  }
}

async function readReferralMetaMapSafe(
  extensionsMap?: Map<string, Record<string, Record<string, unknown>>>
): Promise<Map<string, ReferralMeta>> {
  const result = new Map<string, ReferralMeta>();
  if (extensionsMap) {
    for (const [profileId, nsMap] of extensionsMap.entries()) {
      const refNs = nsMap?.referrals;
      if (refNs && typeof refNs === 'object') {
        result.set(profileId, {
          invitedByCode: typeof refNs.invited_by_code === 'string' ? refNs.invited_by_code : null,
          invitedByMasterId:
            typeof refNs.invited_by_master_id === 'string' ? refNs.invited_by_master_id : null,
          invitedClientsCount:
            typeof refNs.invited_clients_count === 'number' ? refNs.invited_clients_count : 0,
          invitedMastersCount:
            typeof refNs.invited_masters_count === 'number' ? refNs.invited_masters_count : 0,
        });
      }
    }
  }
  if (await hasReferralColumnsOnProfiles()) {
    try {
      const rowsRes = await pool.query<{
        id: string;
        invited_by_code: string | null;
        invited_by_master_id: string | null;
        invited_clients_count: number | null;
        invited_masters_count: number | null;
      }>(
        `SELECT id, invited_by_code, invited_by_master_id, invited_clients_count, invited_masters_count FROM profiles`
      );
      for (const row of rowsRes.rows) {
        const prev = result.get(row.id) ?? {};
        result.set(row.id, {
          invitedByCode: row.invited_by_code ?? prev.invitedByCode ?? null,
          invitedByMasterId: row.invited_by_master_id ?? prev.invitedByMasterId ?? null,
          invitedClientsCount: Math.max(
            Number(row.invited_clients_count ?? 0),
            Number(prev.invitedClientsCount ?? 0)
          ),
          invitedMastersCount: Math.max(
            Number(row.invited_masters_count ?? 0),
            Number(prev.invitedMastersCount ?? 0)
          ),
        });
      }
    } catch {
      // Non-fatal: fall back cleanly to immutable profiles.invited_by + profile_extensions
    }
  }
  return result;
}

async function persistReferralAttributionSafe(params: {
  childId: string;
  inviterId: string;
  childRole: 'client' | 'master';
  effectiveRefCode: string | null;
}): Promise<void> {
  const { childId, inviterId, childRole, effectiveRefCode } = params;
  const countColumn = childRole === 'client' ? 'invited_clients_count' : 'invited_masters_count';

  // 1) Update optional physical columns on profiles if present in this DB environment
  if (await hasReferralColumnsOnProfiles()) {
    try {
      await pool.query(
        `UPDATE profiles SET invited_by_master_id = $1, invited_by_code = $2 WHERE id = $3`,
        [inviterId, effectiveRefCode, childId]
      );
      await pool.query(
        `UPDATE profiles SET ${countColumn} = COALESCE(${countColumn}, 0) + 1 WHERE id = $1`,
        [inviterId]
      );
    } catch {
      // Non-fatal: immutable profiles.invited_by is already persisted
    }
  }

  // 2) Also persist in isolated profile_extensions table if present (safe on minimal DBs)
  if (await hasProfileExtensionsTable()) {
    try {
      const [existingChildExt] = await db
        .select()
        .from(profileExtensions)
        .where(
          and(eq(profileExtensions.profileId, childId), eq(profileExtensions.namespace, 'referrals'))
        )
        .limit(1);
      const nextChildPayload: Record<string, unknown> = {
        ...(existingChildExt?.dataJson && typeof existingChildExt.dataJson === 'object'
          ? existingChildExt.dataJson
          : {}),
        invited_by_master_id: inviterId,
        invited_by_code: effectiveRefCode,
      };
      if (existingChildExt) {
        await db
          .update(profileExtensions)
          .set({ dataJson: nextChildPayload, updatedAt: new Date() })
          .where(eq(profileExtensions.id, existingChildExt.id));
      } else {
        await db.insert(profileExtensions).values({
          profileId: childId,
          namespace: 'referrals',
          dataJson: nextChildPayload,
        });
      }

      const [existingInviterExt] = await db
        .select()
        .from(profileExtensions)
        .where(
          and(
            eq(profileExtensions.profileId, inviterId),
            eq(profileExtensions.namespace, 'referrals')
          )
        )
        .limit(1);
      const prevInviterPayload: Record<string, unknown> =
        existingInviterExt?.dataJson && typeof existingInviterExt.dataJson === 'object'
          ? existingInviterExt.dataJson
          : {};
      const nextInviterPayload: Record<string, unknown> = {
        ...prevInviterPayload,
        [countColumn]: Number(prevInviterPayload[countColumn] ?? 0) + 1,
      };
      if (existingInviterExt) {
        await db
          .update(profileExtensions)
          .set({ dataJson: nextInviterPayload, updatedAt: new Date() })
          .where(eq(profileExtensions.id, existingInviterExt.id));
      } else {
        await db.insert(profileExtensions).values({
          profileId: inviterId,
          namespace: 'referrals',
          dataJson: nextInviterPayload,
        });
      }
    } catch {
      // Non-fatal: dynamic counts still compute from immutable profiles.invited_by
    }
  }
}

function buildReferralsByMasterMap(
  allProfiles: ProfileRow[],
  referralMetaMap?: Map<string, ReferralMeta>
): Map<string, InvitedReferralItem[]> {
  const map = new Map<string, InvitedReferralItem[]>();
  for (const child of allProfiles) {
    const childMeta = referralMetaMap?.get(child.id);
    const inviterId = childMeta?.invitedByMasterId ?? child.invitedBy ?? null;
    if (!inviterId || inviterId === child.id) continue;
    const item: InvitedReferralItem = {
      id: child.id,
      fullName: child.fullName,
      role: child.role === 'client' ? 'client' : 'master',
      maskedPhone: maskReferralPhone(child.phone),
      joinedAt: toIsoString(child.createdAt),
      viaCode: childMeta?.invitedByCode ?? undefined,
    };
    const list = map.get(inviterId) ?? [];
    list.push(item);
    map.set(inviterId, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => Date.parse(b.joinedAt) - Date.parse(a.joinedAt));
  }
  return map;
}

function extractGamificationFromExtensions(
  extMap?: Record<string, Record<string, unknown>>
): Partial<Master> {
  const g = extMap?.gamification;
  if (!g || typeof g !== 'object') return {};
  const xp =
    typeof g.xp === 'number' && Number.isFinite(g.xp) ? Math.max(0, Math.round(g.xp)) : undefined;
  return {
    ...(xp !== undefined ? { xp, league: getMasterLeague(xp).id } : {}),
    ...(Array.isArray(g.boosters) ? { boosters: g.boosters as MasterBooster[] } : {}),
    ...(typeof g.rating_count === 'number' && Number.isFinite(g.rating_count)
      ? { rating_count: Math.max(0, Math.round(g.rating_count)) }
      : {}),
    ...(Array.isArray(g.xp_history) ? { xp_history: g.xp_history as XpHistoryEntry[] } : {}),
    ...(typeof g.debt_shield_until === 'string' && g.debt_shield_until.trim()
      ? { debt_shield_until: g.debt_shield_until.trim() }
      : {}),
    ...(typeof g.discount_orders_left === 'number' && Number.isFinite(g.discount_orders_left)
      ? { discount_orders_left: Math.max(0, Math.round(g.discount_orders_left)) }
      : {}),
    ...(typeof g.last_stability_bonus_at === 'string' && g.last_stability_bonus_at.trim()
      ? { last_stability_bonus_at: g.last_stability_bonus_at.trim() }
      : {}),
    ...(Array.isArray(g.awarded_referral_milestone_ids)
      ? { awarded_referral_milestone_ids: g.awarded_referral_milestone_ids as string[] }
      : {}),
    ...(typeof g.overdue_block_cycle_at === 'string' && g.overdue_block_cycle_at.trim()
      ? { overdue_block_cycle_at: g.overdue_block_cycle_at.trim() }
      : {}),
    ...(g.completed_order_proofs && typeof g.completed_order_proofs === 'object'
      ? {
          completed_order_proofs: g.completed_order_proofs as Record<
            string,
            { hadPin: boolean; hadAfterPhoto: boolean }
          >,
        }
      : {}),
    ...(Array.isArray(g.turbo_order_ids)
      ? { turbo_order_ids: g.turbo_order_ids as string[] }
      : {}),
  };
}

async function persistMasterGamificationSafe(master: Master): Promise<void> {
  if (!(await hasProfileExtensionsTable())) return;
  try {
    const xp = getMasterXp(master);
    const payload: Record<string, unknown> = {
      xp,
      league: getMasterLeague(xp).id,
      boosters: Array.isArray(master.boosters) ? master.boosters : [],
      rating_count: master.rating_count ?? master.reviewsCount ?? 0,
      xp_history: Array.isArray(master.xp_history) ? master.xp_history.slice(0, 200) : [],
      debt_shield_until: master.debt_shield_until ?? null,
      discount_orders_left: Math.max(0, master.discount_orders_left ?? 0),
      last_stability_bonus_at: master.last_stability_bonus_at ?? null,
      awarded_referral_milestone_ids: Array.isArray(master.awarded_referral_milestone_ids)
        ? master.awarded_referral_milestone_ids
        : [],
      overdue_block_cycle_at: master.overdue_block_cycle_at ?? null,
      completed_order_proofs: master.completed_order_proofs ?? {},
      turbo_order_ids: Array.isArray(master.turbo_order_ids) ? master.turbo_order_ids : [],
    };

    const [existingExt] = await db
      .select({ id: profileExtensions.id })
      .from(profileExtensions)
      .where(
        and(
          eq(profileExtensions.profileId, master.id),
          eq(profileExtensions.namespace, 'gamification')
        )
      )
      .limit(1);

    const now = new Date();
    if (existingExt) {
      await db
        .update(profileExtensions)
        .set({ dataJson: payload, updatedAt: now })
        .where(eq(profileExtensions.id, existingExt.id));
    } else {
      await db.insert(profileExtensions).values({
        profileId: master.id,
        namespace: 'gamification',
        dataJson: payload,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (error) {
    console.warn(
      'Non-fatal: gamification extension persist skipped:',
      error instanceof Error ? error.message : String(error)
    );
  }
}

function mapProfileRowToMaster(
  p: ProfileRow,
  profileMap: Map<string, ProfileRow>,
  extensionsMap?: Map<string, Record<string, Record<string, unknown>>>,
  referralsByMasterMap?: Map<string, InvitedReferralItem[]>,
  referralMetaMap?: Map<string, ReferralMeta>
): Master {
  const meta = referralMetaMap?.get(p.id);
  const invitedBy = meta?.invitedByMasterId ?? p.invitedBy ?? undefined;
  const inviterRow = invitedBy ? profileMap.get(invitedBy) : undefined;
  const referralsList = referralsByMasterMap?.get(p.id) ?? [];
  const countedClients = referralsList.filter((r) => r.role === 'client').length;
  const countedMasters = referralsList.filter((r) => r.role === 'master').length;
  const gamif = extractGamificationFromExtensions(extensionsMap?.get(p.id));
  const resolvedXp = gamif.xp ?? 0;

  const core: Master = {
    id: p.id,
    fullName: p.fullName,
    email: p.email ?? undefined,
    phone: p.phone,
    city: normalizeOptionalCity(p.city) || DEFAULT_CITY,
    rating: Number(p.rating ?? 0),
    ratingScore: gamif.xp !== undefined ? gamif.xp : Number(p.ratingScore ?? 0),
    reviewsCount: Number(p.reviewsCount ?? 0),
    rating_count: gamif.rating_count ?? Number(p.reviewsCount ?? 0),
    xp: resolvedXp,
    league: getMasterLeague(resolvedXp).id,
    boosters: gamif.boosters ?? [],
    xp_history: gamif.xp_history ?? [],
    debt_shield_until: gamif.debt_shield_until,
    discount_orders_left: gamif.discount_orders_left ?? 0,
    last_stability_bonus_at: gamif.last_stability_bonus_at,
    awarded_referral_milestone_ids: gamif.awarded_referral_milestone_ids ?? [],
    overdue_block_cycle_at: gamif.overdue_block_cycle_at,
    completed_order_proofs: gamif.completed_order_proofs ?? {},
    turbo_order_ids: gamif.turbo_order_ids ?? [],
    completedOrders: Number(p.completedOrders ?? 0),
    invitedByMasterId: invitedBy,
    invitedByName: inviterRow?.fullName,
    invited_by_code: meta?.invitedByCode ?? inviterRow?.inviteCode ?? undefined,
    invited_by_master_id: invitedBy,
    invited_clients_count: Math.max(Number(meta?.invitedClientsCount ?? 0), countedClients),
    invited_masters_count: Math.max(Number(meta?.invitedMastersCount ?? 0), countedMasters),
    invited_referrals: referralsByMasterMap ? referralsList : undefined,
    verifiedByInvite: Boolean(p.verifiedByInvite),
    inviteCode: p.inviteCode,
    earnedFromReferrals: Number(p.earnedReferralBalance ?? 0),
    receivableBalance: Number(p.earnedReferralBalance ?? 0),
    debtBalance: Number(p.debtBalance ?? 0),
    oldestUnpaidDebtAt: toOptionalIsoString(p.oldestUnpaidDebtAt),
    isBlocked: Boolean(p.isBlocked),
    unconfirmedCancellations: Number(p.unconfirmedCancellations ?? 0),
    needsAdminReview: Boolean(p.needsAdminReview),
    telegramChatId: p.telegramChatId ?? undefined,
    telegramUsername: p.telegramUsername ?? undefined,
    telegramNotificationsEnabled: Boolean(p.telegramNotificationsEnabled),
    sbpPhone: p.sbpPhone ?? undefined,
    sbpBankName: p.sbpBankName ?? undefined,
    isAdmin: Boolean(p.isAdmin || p.role === 'admin' || p.email === 'uchinserg@gmail.com'),
    adminLevel: p.isAdmin || p.role === 'admin' || p.email === 'uchinserg@gmail.com' ? normalizeAdminAccessLevel(p.adminLevel) : undefined,
    joinedAt: toIsoString(p.createdAt),
  };
  return mergeProfileExtensionsSafely(core, extensionsMap?.get(p.id));
}

function mapProfileRowToAdmin(p: ProfileRow, profileMap: Map<string, ProfileRow>): AdminMember {
  return {
    id: p.id,
    fullName: p.fullName,
    email: p.email ?? undefined,
    phone: p.phone,
    city: normalizeOptionalCity(p.city) || DEFAULT_CITY,
    accessLevel: normalizeAdminAccessLevel(p.adminLevel),
    isMasterToo: p.role === 'master',
    assignedByName: p.adminAssignedBy ? profileMap.get(p.adminAssignedBy)?.fullName : undefined,
    assignedAt: toIsoString(p.adminAssignedAt ?? p.createdAt),
  };
}

function mapOrderRow(
  o: OrderRow,
  profileMap: Map<string, ProfileRow>,
  revealPrivate = false,
  extensionsMap?: Map<string, Record<string, Record<string, unknown>>>
): Order {
  const { city, district, street } = splitLocationFields(o.districtStreet, o.city);
  const { apartment, phone } = parseFullAddressPhone(o.fullAddressPhone);
  const creatorId = o.creatorMasterId ?? undefined;
  const cancelledId = o.cancelledByMasterId ?? undefined;
  const creatorProfile = creatorId ? profileMap.get(creatorId) : undefined;
  const cancelledProfile = cancelledId ? profileMap.get(cancelledId) : undefined;
  const creatorGamif =
    creatorId && extensionsMap ? extractGamificationFromExtensions(extensionsMap.get(creatorId)) : {};
  const isTurbo = Boolean(creatorGamif.turbo_order_ids?.includes(o.id));
  const senderMasterLeague = creatorProfile ? getMasterLeague(creatorGamif.xp ?? 0).id : undefined;
  const status = mapDbStatusToUi(o.status, o.workStage);
  const isUnclaimed = status === 'searching' && !revealPrivate;
  const photoUrls = parseOrderPhotoList(o.photoUrl);

  return {
    id: o.id,
    number: o.orderNumber,
    source: creatorId ? 'master' : 'client',
    leadChannel: (o.leadChannel as LeadChannel) ?? 'direct',
    avitoChatId: o.avitoChatId ?? undefined,
    clientId: o.clientId ?? undefined,
    senderMasterId: creatorId,
    senderMasterName: creatorProfile?.fullName,
    senderMasterRating: creatorProfile ? Number(creatorProfile.rating) : undefined,
    senderMasterLeague,
    isTurbo,
    assignedMasterId: o.executorMasterId ?? undefined,
    clientPhone: o.clientPhone || phone,
    clientName: o.clientName ?? undefined,
    city,
    district,
    street,
    apartment: isUnclaimed ? '' : apartment,
    urgency: o.isUrgent ? 'emergency' : 'planned',
    items: Array.isArray(o.itemsJson) ? o.itemsJson : [],
    totalPrice: Number(o.totalPrice ?? 0),
    description: o.description ?? '',
    photoUrl: photoUrls[0],
    photoUrls,
    afterPhotoUrl: o.afterPhotoUrl ?? undefined,
    completionPin: o.completionPin ?? undefined,
    isRepeatOrder: Boolean(o.isRepeatOrder),
    cancelReason: o.cancelReason ?? undefined,
    cancelledByMasterId: cancelledId,
    cancelledByMasterName: cancelledProfile?.fullName,
    cancelledAt: toOptionalIsoString(o.cancelledAt),
    clientCancelConfirmation: (o.clientCancelConfirmation as Order['clientCancelConfirmation']) ?? undefined,
    status,
    createdAt: toIsoString(o.createdAt),
    completedAt: toOptionalIsoString(o.completedAt),
    deletedAt: toOptionalIsoString(o.deletedAt),
    deletedReason: o.deletedReason ?? undefined,
    restoredAt: toOptionalIsoString(o.restoredAt),
    clientRating: o.clientRating ?? undefined,
    clientReview: o.clientReview ?? undefined,
  };
}

async function seedDemoIntoCloudSql(forceReset = false): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      if (forceReset) {
        await tx.delete(appNotifications);
        await tx.delete(paymentReceipts);
        await tx.delete(transactionsLedger);
        await tx.delete(masterIntegrations);
        await tx.delete(orders);
        await tx.delete(profiles);
      }

      await tx
        .insert(appSettings)
        .values({
          id: 1,
          referralPercentEnabled: INITIAL_SETTINGS.p2pRewardEnabled,
          referralPercent: INITIAL_SETTINGS.p2pRewardPercent,
          fixedLeadBonus: INITIAL_SETTINGS.p2pFixedBonus,
          platformFeePercent: INITIAL_SETTINGS.platformFeePercent,
          maxDebtLimit: INITIAL_SETTINGS.maxDebtLimit,
          debtGraceHours: INITIAL_SETTINGS.debtGraceHours,
          urgentOrderAutoDeleteEnabled: INITIAL_SETTINGS.urgentOrderAutoDeleteEnabled,
          urgentOrderAutoDeleteDays: INITIAL_SETTINGS.urgentOrderAutoDeleteDays,
          plannedOrderAutoDeleteEnabled: INITIAL_SETTINGS.plannedOrderAutoDeleteEnabled,
          plannedOrderAutoDeleteDays: INITIAL_SETTINGS.plannedOrderAutoDeleteDays,
          orderTrashAutoDeleteEnabled: INITIAL_SETTINGS.orderTrashAutoDeleteEnabled,
          orderTrashRetentionDays: INITIAL_SETTINGS.orderTrashRetentionDays,
          platformSbpPhone: INITIAL_SETTINGS.platformSbpPhone ?? '+7 (999) 777-55-33',
          platformSbpBankName: INITIAL_SETTINGS.platformSbpBankName ?? 'Сбербанк',
          updatedAt: new Date(),
        })
        .onConflictDoNothing({ target: appSettings.id });

      let priceRows = await tx.select().from(priceList);
      if (priceRows.length === 0) {
        const pricePayload = INITIAL_PRICE_LIST.map((p) => ({
          id: deterministicUuid(p.id),
          category: p.category,
          title: p.title,
          basePrice: p.basePrice,
          unit: p.unit,
          estimatedMinutes: p.estimatedMinutes,
          isActive: p.active,
        }));
        priceRows = await tx.insert(priceList).values(pricePayload).returning();
      }
      const priceIdByTitle = new Map(priceRows.map((p) => [p.title, p.id]));

      const existingProfiles = await tx.select().from(profiles);
      const existingByPhone = new Map(existingProfiles.map((p) => [p.phone, p.id]));
      const existingByInvite = new Map(existingProfiles.map((p) => [p.inviteCode.toUpperCase(), p.id]));

      const masterIdMap = new Map<string, string>();
      for (const m of INITIAL_MASTERS) {
        const resolvedId =
          existingByPhone.get(m.phone) ??
          existingByInvite.get(m.inviteCode.toUpperCase()) ??
          deterministicUuid(m.id);
        masterIdMap.set(m.id, resolvedId);
      }

      const demoClientPhone = '+7 (910) 451-22-18';
      const demoClientId =
        existingByPhone.get(demoClientPhone) ??
        existingByInvite.get('CLIENT-01') ??
        deterministicUuid('client-demo');

      const profilePayloads = [
        ...INITIAL_MASTERS.map((m) => ({
          id: masterIdMap.get(m.id)!,
          role: 'master',
          fullName: m.fullName,
          phone: m.phone,
          city: normalizeCity(m.city),
          rating: m.rating,
          ratingScore: m.ratingScore,
          reviewsCount: m.reviewsCount,
          completedOrders: m.completedOrders,
          inviteCode: m.inviteCode,
          invitedBy: m.invitedByMasterId ? masterIdMap.get(m.invitedByMasterId) ?? null : null,
          verifiedByInvite: m.verifiedByInvite,
          isBlocked: m.isBlocked,
          debtBalance: m.debtBalance,
          earnedReferralBalance: m.earnedFromReferrals,
          oldestUnpaidDebtAt: m.oldestUnpaidDebtAt ? new Date(m.oldestUnpaidDebtAt) : null,
          unconfirmedCancellations: m.unconfirmedCancellations,
          needsAdminReview: m.needsAdminReview,
          telegramChatId: m.telegramChatId ?? null,
          telegramUsername: normalizeTelegramUsername(m.telegramUsername) ?? null,
          telegramNotificationsEnabled: m.telegramNotificationsEnabled,
          email: m.email ?? null,
          sbpPhone: m.sbpPhone ?? null,
          sbpBankName: m.sbpBankName ?? null,
          isAdmin: Boolean(m.isAdmin),
          adminLevel: m.isAdmin ? normalizeAdminAccessLevel(m.adminLevel) : 'moderator',
          adminAssignedAt: m.isAdmin ? new Date(m.joinedAt) : null,
          createdAt: new Date(m.joinedAt),
        })),
        {
          id: demoClientId,
          role: 'client',
          fullName: 'Елена К.',
          phone: demoClientPhone,
          city: DEFAULT_CITY,
          rating: 5.0,
          ratingScore: 100,
          reviewsCount: 0,
          completedOrders: 0,
          inviteCode: 'CLIENT-01',
          invitedBy: null,
          verifiedByInvite: false,
          isBlocked: false,
          debtBalance: 0,
          earnedReferralBalance: 0,
          oldestUnpaidDebtAt: null,
          unconfirmedCancellations: 0,
          needsAdminReview: false,
          telegramChatId: null,
          telegramUsername: null,
          telegramNotificationsEnabled: false,
          sbpPhone: null,
          sbpBankName: null,
          isAdmin: false,
          adminLevel: 'moderator',
          adminAssignedAt: null,
          createdAt: new Date(),
        },
      ];

      for (const p of profilePayloads) {
        await tx
          .insert(profiles)
          .values(p)
          .onConflictDoUpdate({
            target: profiles.id,
            set: p,
          });
      }

      const existingOrders = await tx.select({ id: orders.id, orderNumber: orders.orderNumber }).from(orders);
      const existingOrderByNumber = new Map(existingOrders.map((o) => [o.orderNumber, o.id]));
      const orderIdMap = new Map<string, string>();
      for (const o of INITIAL_ORDERS) {
        orderIdMap.set(o.id, existingOrderByNumber.get(o.number) ?? deterministicUuid(o.id));
      }

      for (const o of INITIAL_ORDERS) {
        const dbStatus =
          o.status === 'searching'
            ? 'new'
            : o.status === 'completed'
            ? 'completed'
            : o.status === 'on_site'
            ? 'in_progress'
            : 'accepted';
        const workStage =
          o.status === 'assigned'
            ? 'assigned'
            : o.status === 'en_route'
            ? 'en_route'
            : o.status === 'on_site'
            ? 'on_site'
            : null;
        const mappedItems = o.items.map((item) => ({
          ...item,
          priceItemId: priceIdByTitle.get(item.title) ?? item.priceItemId,
        }));
        const orderRow = {
          id: orderIdMap.get(o.id)!,
          orderNumber: o.number,
          clientId: demoClientId,
          creatorMasterId: o.senderMasterId ? masterIdMap.get(o.senderMasterId) ?? null : null,
          executorMasterId: o.assignedMasterId ? masterIdMap.get(o.assignedMasterId) ?? null : null,
          status: dbStatus,
          workStage,
          leadChannel: o.leadChannel ?? 'direct',
          avitoChatId: o.avitoChatId ?? null,
          itemsJson: mappedItems,
          totalPrice: o.totalPrice,
          city: normalizeCity(o.city),
          districtStreet: maskAddressForExchange(o.district, o.street),
          fullAddressPhone: `${formatFullAddress(o.district, o.street, o.apartment)} | ${o.clientPhone}`,
          clientPhone: o.clientPhone,
          clientName: o.clientName ?? null,
          description: o.description,
          photoUrl: serializeOrderPhotoList(o.photoUrls, o.photoUrl) ?? null,
          afterPhotoUrl: o.afterPhotoUrl ?? null,
          completionPin: o.completionPin ?? null,
          isUrgent: o.urgency === 'emergency',
          isRepeatOrder: Boolean(o.isRepeatOrder),
          cancelReason: o.cancelReason ?? null,
          cancelledByMasterId: o.cancelledByMasterId ? masterIdMap.get(o.cancelledByMasterId) ?? null : null,
          cancelledAt: o.cancelledAt ? new Date(o.cancelledAt) : null,
          clientCancelConfirmation: o.clientCancelConfirmation ?? null,
          clientRating: o.clientRating ?? null,
          clientReview: o.clientReview ?? null,
          createdAt: new Date(o.createdAt),
          completedAt: o.completedAt ? new Date(o.completedAt) : null,
        };
        await tx
          .insert(orders)
          .values(orderRow)
          .onConflictDoUpdate({
            target: orders.id,
            set: orderRow,
          });
      }

      for (const item of INITIAL_TRANSACTIONS) {
        const txRow = {
          id: deterministicUuid(item.id),
          orderId: item.orderId ? orderIdMap.get(item.orderId) ?? null : null,
          debtorMasterId: masterIdMap.get(item.masterId) ?? demoClientId,
          creditorMasterId: item.creditorMasterId
            ? masterIdMap.get(item.creditorMasterId) ?? null
            : null,
          type:
            item.type === 'p2p_debt' || item.type === 'p2p_reward'
              ? 'referral_fee'
              : item.type === 'debt_payment'
              ? 'debt_repayment'
              : item.type,
          amount: item.amount,
          status: item.status ?? 'unpaid',
          description: item.description,
          createdAt: new Date(item.createdAt),
        };
        await tx.insert(transactionsLedger).values(txRow).onConflictDoUpdate({
          target: transactionsLedger.id,
          set: txRow,
        });
      }

      for (const r of INITIAL_RECEIPTS) {
        const receiptRow = {
          id: deterministicUuid(r.id),
          masterId: masterIdMap.get(r.masterId) ?? demoClientId,
          targetType: r.targetType ?? 'platform',
          creditorMasterId: r.creditorMasterId
            ? masterIdMap.get(r.creditorMasterId) ?? null
            : null,
          orderId: r.orderId ? orderIdMap.get(r.orderId) ?? null : null,
          bankName: r.bankName ?? null,
          recipientPhone: r.recipientPhone ?? null,
          amount: r.amount,
          receiptUrl: r.receiptUrl,
          comment: r.comment ?? null,
          status: r.status,
          createdAt: new Date(r.createdAt),
          reviewedAt: r.reviewedAt ? new Date(r.reviewedAt) : null,
        };
        await tx.insert(paymentReceipts).values(receiptRow).onConflictDoUpdate({
          target: paymentReceipts.id,
          set: receiptRow,
        });
      }

      for (const n of INITIAL_NOTIFICATIONS) {
        const notifRow = {
          id: deterministicUuid(n.id),
          targetRole: n.targetRole,
          targetMasterId: n.targetMasterId ? masterIdMap.get(n.targetMasterId) ?? null : null,
          orderId: n.orderId ? orderIdMap.get(n.orderId) ?? null : null,
          title: n.title,
          message: n.message,
          isRead: n.isRead,
          createdAt: new Date(n.createdAt),
        };
        await tx.insert(appNotifications).values(notifRow).onConflictDoUpdate({
          target: appNotifications.id,
          set: notifRow,
        });
      }

      for (const integ of INITIAL_INTEGRATIONS) {
        const mappedMasterId = masterIdMap.get(integ.masterId) ?? demoClientId;
        const integRow = {
          id: deterministicUuid(`integ-${integ.masterId}`),
          masterId: mappedMasterId,
          avitoUserId: integ.avitoUserId ?? null,
          mode: integ.mode,
          triggerPhrase: integ.triggerPhrase,
          autoReplyText: integ.autoReplyText,
          isActive: integ.isActive,
          updatedAt: new Date(integ.updatedAt),
        };
        await tx
          .insert(masterIntegrations)
          .values(integRow)
          .onConflictDoUpdate({
            target: masterIntegrations.masterId,
            set: integRow,
          });
      }
    });
  } catch (error) {
    console.error('Database error in seedDemoIntoCloudSql:', error);
    throw new Error('Ошибка инициализации базы данных', { cause: error });
  }
}

async function clearDemoDataFromCloudSql(): Promise<DemoCleanupSummary> {
  try {
    return await db.transaction(async (tx) => {
      const [allProfiles, allOrders, allTx, allReceipts, allNotifications, allIntegrations] =
        await Promise.all([
          tx.select().from(profiles),
          tx.select().from(orders),
          tx.select().from(transactionsLedger),
          tx.select().from(paymentReceipts),
          tx.select().from(appNotifications),
          tx.select().from(masterIntegrations),
        ]);

      const demoMasterUuidSet = new Set(DEMO_MASTER_SEED_IDS.map((id) => deterministicUuid(id)));
      const demoClientUuid = deterministicUuid('client-demo');
      const demoInviteSet = new Set<string>(DEMO_MASTER_INVITE_CODES);
      const demoPhoneSet = new Set(DEMO_MASTER_PHONES.map((p) => normalizePhoneDigits(p)));
      const demoClientDigits = normalizePhoneDigits(DEMO_CLIENT_PHONE);

      const demoOrderUuidSet = new Set(DEMO_ORDER_SEED_IDS.map((id) => deterministicUuid(id)));
      const demoOrderNumberSet = new Set<string>(DEMO_ORDER_NUMBERS);
      const demoTxUuidSet = new Set(DEMO_TRANSACTION_SEED_IDS.map((id) => deterministicUuid(id)));
      const demoReceiptUuidSet = new Set(DEMO_RECEIPT_SEED_IDS.map((id) => deterministicUuid(id)));
      const demoAvitoIdSet = new Set<string>(DEMO_AVITO_USER_IDS);

      const removedMasterIds = new Set<string>();
      const removedProfileIds: string[] = [];

      for (const p of allProfiles) {
        const isSuperOrAdmin =
          Boolean(p.isAdmin) ||
          p.role === 'admin' ||
          p.email?.trim().toLowerCase() === PRIMARY_SUPERADMIN_EMAIL;

        if (!isSuperOrAdmin && p.role === 'master') {
          const isDemoMaster =
            demoMasterUuidSet.has(p.id) ||
            demoInviteSet.has(p.inviteCode.toUpperCase()) ||
            demoPhoneSet.has(normalizePhoneDigits(p.phone));
          if (isDemoMaster) {
            removedMasterIds.add(p.id);
            removedProfileIds.push(p.id);
            continue;
          }
        }

        if (!isSuperOrAdmin && p.role === 'client') {
          const isDemoClient =
            p.id === demoClientUuid ||
            p.inviteCode.toUpperCase() === 'CLIENT-01' ||
            normalizePhoneDigits(p.phone) === demoClientDigits;
          if (isDemoClient) {
            removedProfileIds.push(p.id);
          }
        }
      }

      const removedOrderIds = new Set<string>();
      for (const o of allOrders) {
        const isDemoOrder =
          demoOrderUuidSet.has(o.id) ||
          demoOrderNumberSet.has(o.orderNumber) ||
          (o.creatorMasterId ? removedMasterIds.has(o.creatorMasterId) : false) ||
          (o.executorMasterId ? removedMasterIds.has(o.executorMasterId) : false);
        if (isDemoOrder) {
          removedOrderIds.add(o.id);
        }
      }

      const removedTxIds = allTx
        .filter(
          (t) =>
            demoTxUuidSet.has(t.id) ||
            removedMasterIds.has(t.debtorMasterId) ||
            (t.orderId ? removedOrderIds.has(t.orderId) : false)
        )
        .map((t) => t.id);

      const removedReceiptIds = allReceipts
        .filter((r) => demoReceiptUuidSet.has(r.id) || removedMasterIds.has(r.masterId))
        .map((r) => r.id);

      const removedNotifIds = allNotifications
        .filter(
          (n) =>
            (n.targetMasterId ? removedMasterIds.has(n.targetMasterId) : false) ||
            (n.orderId ? removedOrderIds.has(n.orderId) : false)
        )
        .map((n) => n.id);

      const removedIntegIds = allIntegrations
        .filter(
          (i) =>
            removedMasterIds.has(i.masterId) ||
            (i.avitoUserId ? demoAvitoIdSet.has(i.avitoUserId) && !i.accessToken : false)
        )
        .map((i) => i.id);

      if (removedNotifIds.length > 0) {
        await tx.delete(appNotifications).where(inArray(appNotifications.id, removedNotifIds));
      }
      if (removedReceiptIds.length > 0) {
        await tx.delete(paymentReceipts).where(inArray(paymentReceipts.id, removedReceiptIds));
      }
      if (removedTxIds.length > 0) {
        await tx.delete(transactionsLedger).where(inArray(transactionsLedger.id, removedTxIds));
      }
      if (removedIntegIds.length > 0) {
        await tx.delete(masterIntegrations).where(inArray(masterIntegrations.id, removedIntegIds));
      }
      const removedOrderIdList = Array.from(removedOrderIds);
      if (removedOrderIdList.length > 0) {
        await tx.delete(orders).where(inArray(orders.id, removedOrderIdList));
      }
      if (removedProfileIds.length > 0) {
        await tx.delete(profiles).where(inArray(profiles.id, removedProfileIds));
      }

      const removedTxIdSet = new Set(removedTxIds);
      const primarySuperadminUuid = deterministicUuid('m-1');
      for (const p of allProfiles) {
        const isPrimarySuperadmin =
          p.email?.trim().toLowerCase() === PRIMARY_SUPERADMIN_EMAIL ||
          p.inviteCode.toUpperCase() === 'UCHIN-77' ||
          p.id === primarySuperadminUuid;
        if (!isPrimarySuperadmin) continue;

        const hasRealOrders = allOrders.some(
          (o) =>
            !removedOrderIds.has(o.id) &&
            (o.creatorMasterId === p.id || o.executorMasterId === p.id)
        );
        const hasRealTx = allTx.some(
          (t) => !removedTxIdSet.has(t.id) && t.debtorMasterId === p.id
        );
        const clearFakeTelegram = p.telegramChatId === DEMO_SUPERADMIN_TELEGRAM_CHAT_ID;

        if (!hasRealOrders && !hasRealTx) {
          await tx
            .update(profiles)
            .set({
              rating: 5.0,
              ratingScore: 100,
              reviewsCount: 0,
              completedOrders: 0,
              earnedReferralBalance: 0,
              debtBalance: 0,
              oldestUnpaidDebtAt: null,
              isBlocked: false,
              unconfirmedCancellations: 0,
              needsAdminReview: false,
              ...(clearFakeTelegram
                ? {
                    telegramChatId: null,
                    telegramUsername: null,
                    telegramNotificationsEnabled: false,
                  }
                : {}),
            })
            .where(eq(profiles.id, p.id));
        } else if (clearFakeTelegram) {
          await tx
            .update(profiles)
            .set({
              telegramChatId: null,
              telegramUsername: null,
              telegramNotificationsEnabled: false,
            })
            .where(eq(profiles.id, p.id));
        }
      }

      await tx
        .insert(appSettings)
        .values({
          id: 1,
          referralPercentEnabled: INITIAL_SETTINGS.p2pRewardEnabled,
          referralPercent: INITIAL_SETTINGS.p2pRewardPercent,
          fixedLeadBonus: INITIAL_SETTINGS.p2pFixedBonus,
          platformFeePercent: INITIAL_SETTINGS.platformFeePercent,
          maxDebtLimit: INITIAL_SETTINGS.maxDebtLimit,
          debtGraceHours: INITIAL_SETTINGS.debtGraceHours,
          urgentOrderAutoDeleteEnabled: INITIAL_SETTINGS.urgentOrderAutoDeleteEnabled,
          urgentOrderAutoDeleteDays: INITIAL_SETTINGS.urgentOrderAutoDeleteDays,
          plannedOrderAutoDeleteEnabled: INITIAL_SETTINGS.plannedOrderAutoDeleteEnabled,
          plannedOrderAutoDeleteDays: INITIAL_SETTINGS.plannedOrderAutoDeleteDays,
          orderTrashAutoDeleteEnabled: INITIAL_SETTINGS.orderTrashAutoDeleteEnabled,
          orderTrashRetentionDays: INITIAL_SETTINGS.orderTrashRetentionDays,
          platformSbpPhone: INITIAL_SETTINGS.platformSbpPhone ?? '+7 (999) 777-55-33',
          platformSbpBankName: INITIAL_SETTINGS.platformSbpBankName ?? 'Сбербанк',
          updatedAt: new Date(),
        })
        .onConflictDoNothing({ target: appSettings.id });

      return {
        masters: removedMasterIds.size,
        orders: removedOrderIds.size,
        transactions: removedTxIds.length,
        receipts: removedReceiptIds.length,
        integrations: removedIntegIds.length,
      };
    });
  } catch (error) {
    console.error('Database error in clearDemoDataFromCloudSql:', error);
    throw new Error('Ошибка удаления демо-данных', { cause: error });
  }
}

const P2P_CLIENT_PROFILE_NS = 'client_payout_profile';
const P2P_REQUEST_NS = 'payout_request';
const P2P_OFFSET_SETTINGS_FILE = path.join(process.cwd(), '.data', 'p2p-offset-settings.json');
const REFERRER_AWARDS_FILE = path.join(process.cwd(), '.data', 'referrer-order-awards.json');
const CLIENT_BONUS_HISTORY_FILE = path.join(process.cwd(), '.data', 'client-bonus-history.json');
const APP_SETTINGS_COLS_CACHE_TTL_MS = 60_000;

let referrerAwardsCache: Record<string, string[]> | null = null;
let clientBonusHistoryCache: ClientBonusHistoryEntry[] | null = null;

function normalizeClientBonusHistoryEntry(raw: unknown): ClientBonusHistoryEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id || '').trim();
  const orderId = String(obj.order_id || '').trim();
  const referrerId = String(obj.referrer_id || '').trim();
  if (!id || !orderId || !referrerId) return null;
  const statusRaw = String(obj.bonus_status || 'pending_commission');
  const bonusStatus =
    statusRaw === 'available' || statusRaw === 'cancelled' || statusRaw === 'pending_commission'
      ? statusRaw
      : 'pending_commission';
  return {
    id,
    order_id: orderId,
    order_number:
      typeof obj.order_number === 'string' && obj.order_number.trim()
        ? obj.order_number.trim()
        : undefined,
    commission_paid_order_id:
      typeof obj.commission_paid_order_id === 'string' && obj.commission_paid_order_id.trim()
        ? obj.commission_paid_order_id.trim()
        : undefined,
    executor_master_id:
      typeof obj.executor_master_id === 'string' && obj.executor_master_id.trim()
        ? obj.executor_master_id.trim()
        : undefined,
    referrer_id: referrerId,
    referrer_phone:
      typeof obj.referrer_phone === 'string' && obj.referrer_phone.trim()
        ? obj.referrer_phone.trim()
        : undefined,
    reason_label:
      typeof obj.reason_label === 'string' && obj.reason_label.trim()
        ? obj.reason_label.trim()
        : undefined,
    amount: Math.max(0, Math.round(Number(obj.amount) || 0)),
    bonus_status: bonusStatus,
    createdAt: toIsoString(typeof obj.createdAt === 'string' ? obj.createdAt : undefined),
    unlockedAt:
      typeof obj.unlockedAt === 'string' && obj.unlockedAt.trim()
        ? obj.unlockedAt.trim()
        : undefined,
  };
}

function readClientBonusHistory(): ClientBonusHistoryEntry[] {
  if (clientBonusHistoryCache) return clientBonusHistoryCache;
  try {
    if (fs.existsSync(CLIENT_BONUS_HISTORY_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CLIENT_BONUS_HISTORY_FILE, 'utf8'));
      if (Array.isArray(raw)) {
        const cleaned = raw
          .map((item) => normalizeClientBonusHistoryEntry(item))
          .filter((item): item is ClientBonusHistoryEntry => Boolean(item));
        clientBonusHistoryCache = cleaned;
        return cleaned;
      }
    }
  } catch (err) {
    console.warn(
      'Non-fatal: client bonus history file read skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }
  clientBonusHistoryCache = [];
  return clientBonusHistoryCache;
}

function writeClientBonusHistory(entries: ClientBonusHistoryEntry[]): void {
  clientBonusHistoryCache = entries;
  try {
    const dir = path.dirname(CLIENT_BONUS_HISTORY_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(CLIENT_BONUS_HISTORY_FILE, JSON.stringify(entries, null, 2), 'utf8');
  } catch (err) {
    console.warn(
      'Non-fatal: client bonus history file write skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

function getReferrerBonusHistoryForProfile(
  referrerId?: string | null,
  referrerPhone?: string | null
): ClientBonusHistoryEntry[] {
  const cleanId = String(referrerId || '').trim();
  const digits = normalizePhoneDigits(referrerPhone || '');
  return readClientBonusHistory()
    .filter((entry) => {
      if (cleanId && entry.referrer_id === cleanId) return true;
      if (digits.length >= 10 && entry.referrer_phone) {
        return normalizePhoneDigits(entry.referrer_phone) === digits;
      }
      return false;
    })
    .slice()
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
}

function readReferrerAwardsMap(): Record<string, string[]> {
  if (referrerAwardsCache) return referrerAwardsCache;
  try {
    if (fs.existsSync(REFERRER_AWARDS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(REFERRER_AWARDS_FILE, 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const cleaned: Record<string, string[]> = {};
        for (const [k, v] of Object.entries(raw)) {
          if (Array.isArray(v)) cleaned[k] = v.map((id) => String(id));
        }
        referrerAwardsCache = cleaned;
        return cleaned;
      }
    }
  } catch (err) {
    console.warn(
      'Non-fatal: referrer awards file read skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }
  referrerAwardsCache = {};
  return referrerAwardsCache;
}

function writeReferrerAwardsMap(map: Record<string, string[]>): void {
  referrerAwardsCache = map;
  try {
    const dir = path.dirname(REFERRER_AWARDS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(REFERRER_AWARDS_FILE, JSON.stringify(map, null, 2), 'utf8');
  } catch (err) {
    console.warn(
      'Non-fatal: referrer awards file write skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

function countInvitedByRole(
  allProfiles: ProfileRow[],
  inviterId: string,
  referralMetaMap?: Map<string, ReferralMeta>
): { invitedClientsCount: number; invitedMastersCount: number } {
  let invitedClientsCount = 0;
  let invitedMastersCount = 0;
  for (const child of allProfiles) {
    if (child.id === inviterId) continue;
    const childInviterId = referralMetaMap?.get(child.id)?.invitedByMasterId ?? child.invitedBy ?? null;
    if (childInviterId !== inviterId) continue;
    if (child.role === 'client') invitedClientsCount += 1;
    else if (child.role === 'master' || child.role === 'admin') invitedMastersCount += 1;
  }
  return { invitedClientsCount, invitedMastersCount };
}

function enrichClientPayoutProfilesFromProfiles(
  extProfiles: ClientPayoutProfile[],
  allProfiles: ProfileRow[],
  referralMetaMap?: Map<string, ReferralMeta>
): ClientPayoutProfile[] {
  const byKey = new Map<string, ClientPayoutProfile>();
  for (const ep of extProfiles) {
    const key = normalizeClientPayoutKey(ep.clientPhone) || ep.clientKey;
    if (key) {
      const history = getReferrerBonusHistoryForProfile(undefined, ep.clientPhone);
      const pendingBalance = history
        .filter((e) => e.bonus_status === 'pending_commission')
        .reduce((sum, e) => sum + e.amount, 0);
      byKey.set(key, {
        ...ep,
        clientKey: key,
        pending_bonus_balance: pendingBalance,
        client_bonus_history: history,
      });
    }
  }
  for (const p of allProfiles) {
    if (p.role !== 'client') continue;
    const key = normalizeClientPayoutKey(p.phone);
    if (!key) continue;
    const existing = byKey.get(key);
    const counts = countInvitedByRole(allProfiles, p.id, referralMetaMap);
    const meta = referralMetaMap?.get(p.id);
    const inviterRow =
      (meta?.invitedByMasterId ?? p.invitedBy)
        ? allProfiles.find((row) => row.id === (meta?.invitedByMasterId ?? p.invitedBy))
        : undefined;
    const inviteCode =
      (p.inviteCode || '').trim().toUpperCase() ||
      existing?.invite_code ||
      computeDeterministicClientInviteCode(p.phone);
    const bonusBalance = Math.max(
      existing?.client_bonus_balance ?? 0,
      Math.max(0, Math.round(Number(p.earnedReferralBalance) || 0))
    );
    const history = getReferrerBonusHistoryForProfile(p.id, p.phone);
    const pendingBalance = history
      .filter((e) => e.bonus_status === 'pending_commission')
      .reduce((sum, e) => sum + e.amount, 0);
    byKey.set(key, {
      id: p.id,
      clientKey: key,
      clientPhone: existing?.clientPhone || p.phone,
      clientName: existing?.clientName || p.fullName || undefined,
      client_bonus_balance: bonusBalance,
      pending_bonus_balance: pendingBalance,
      client_bonus_history: history,
      payout_phone: p.sbpPhone || existing?.payout_phone || undefined,
      payout_bank: p.sbpBankName || existing?.payout_bank || undefined,
      invite_code: inviteCode || undefined,
      invited_by_code:
        meta?.invitedByCode || inviterRow?.inviteCode || existing?.invited_by_code || undefined,
      invited_clients_count: counts.invitedClientsCount,
      invited_masters_count: counts.invitedMastersCount,
      updatedAt: existing?.updatedAt || new Date().toISOString(),
    });
  }
  return Array.from(byKey.values());
}

interface P2pOffsetSettingsSlice {
  min_payout_amount: number;
  referrer_order_percent: number;
  referrer_bonus_enabled: boolean;
}

const DEFAULT_P2P_OFFSET_SETTINGS: P2pOffsetSettingsSlice = {
  min_payout_amount: DEFAULT_MIN_PAYOUT_AMOUNT,
  referrer_order_percent: DEFAULT_REFERRER_ORDER_PERCENT,
  referrer_bonus_enabled: true,
};

const P2P_OFFSET_SETTINGS_EXT_PID = deterministicUuid('app_settings:p2p_offset_settings');
const P2P_OFFSET_SETTINGS_NS = 'p2p_offset_settings';

let p2pOffsetSettingsCache: P2pOffsetSettingsSlice | null = null;
let p2pOffsetSettingsPersistedCache = false;
let appSettingsP2pColsCache: { value: boolean; checkedAt: number } | null = null;

function normalizeP2pOffsetSettingsSlice(
  raw: unknown,
  fallback: P2pOffsetSettingsSlice = DEFAULT_P2P_OFFSET_SETTINGS
): P2pOffsetSettingsSlice {
  const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    min_payout_amount: normalizeMinPayoutAmount(
      obj.min_payout_amount,
      fallback.min_payout_amount
    ),
    referrer_order_percent: normalizeReferrerOrderPercent(
      obj.referrer_order_percent,
      fallback.referrer_order_percent
    ),
    referrer_bonus_enabled:
      typeof obj.referrer_bonus_enabled === 'boolean'
        ? obj.referrer_bonus_enabled
        : fallback.referrer_bonus_enabled,
  };
}

function readP2pOffsetSettingsFromFile(): P2pOffsetSettingsSlice | null {
  try {
    if (!fs.existsSync(P2P_OFFSET_SETTINGS_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(P2P_OFFSET_SETTINGS_FILE, 'utf8'));
    return normalizeP2pOffsetSettingsSlice(raw, DEFAULT_P2P_OFFSET_SETTINGS);
  } catch (err) {
    console.warn(
      'Non-fatal: p2p offset settings file read skipped:',
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

function writeP2pOffsetSettingsToFile(slice: P2pOffsetSettingsSlice): void {
  try {
    const dir = path.dirname(P2P_OFFSET_SETTINGS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(P2P_OFFSET_SETTINGS_FILE, JSON.stringify(slice, null, 2), 'utf8');
  } catch (err) {
    console.warn(
      'Non-fatal: p2p offset settings file write skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }
}

async function hasAppSettingsP2pColumns(): Promise<boolean> {
  if (
    appSettingsP2pColsCache &&
    Date.now() - appSettingsP2pColsCache.checkedAt < APP_SETTINGS_COLS_CACHE_TTL_MS
  ) {
    return appSettingsP2pColsCache.value;
  }
  try {
    const check = await pool.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'app_settings'
         AND column_name IN ('min_payout_amount', 'referrer_order_percent', 'referrer_bonus_enabled')`
    );
    const cols = new Set(check.rows.map((r) => r.column_name));
    const hasAll =
      cols.has('min_payout_amount') &&
      cols.has('referrer_order_percent') &&
      cols.has('referrer_bonus_enabled');
    appSettingsP2pColsCache = { value: hasAll, checkedAt: Date.now() };
    return hasAll;
  } catch {
    appSettingsP2pColsCache = { value: false, checkedAt: Date.now() };
    return false;
  }
}

async function upsertProfileExtensionTx(
  client: { query: typeof pool.query },
  profileId: string,
  namespace: string,
  dataJson: Record<string, unknown>
): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${namespace}:${profileId}`]);
  const updated = await client.query(
    `UPDATE profile_extensions
     SET data_json = $1::jsonb, updated_at = NOW()
     WHERE profile_id = $2 AND namespace = $3`,
    [JSON.stringify(dataJson), profileId, namespace]
  );
  if ((updated.rowCount ?? 0) === 0) {
    await client.query(
      `INSERT INTO profile_extensions (id, profile_id, namespace, data_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NOW(), NOW())`,
      [crypto.randomUUID(), profileId, namespace, JSON.stringify(dataJson)]
    );
  }
}

function hasExplicitValue(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string' && val.trim() === '') return false;
  return true;
}

async function fetchP2pOffsetSettingsSafeWithMeta(): Promise<{
  slice: P2pOffsetSettingsSlice;
  persisted: boolean;
}> {
  let extObj: Record<string, unknown> | null = null;
  let colsObj: Record<string, unknown> | null = null;

  // 1) Try Cloud SQL profile_extensions (persistent across container rebuilds & restarts)
  try {
    if (await hasProfileExtensionsTable()) {
      const extRes = await pool.query<{ data_json: unknown }>(
        `SELECT data_json FROM profile_extensions
         WHERE namespace = $1
         ORDER BY updated_at DESC
         LIMIT 1`,
        [P2P_OFFSET_SETTINGS_NS]
      );
      if (
        extRes.rows.length > 0 &&
        extRes.rows[0].data_json &&
        typeof extRes.rows[0].data_json === 'object' &&
        !Array.isArray(extRes.rows[0].data_json)
      ) {
        extObj = extRes.rows[0].data_json as Record<string, unknown>;
      }
    }
  } catch (err) {
    console.warn(
      'Non-fatal: profile_extensions p2p settings read skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }

  // 2) Try app_settings table columns if present in DB schema
  try {
    if (await hasAppSettingsP2pColumns()) {
      const result = await pool.query<{
        min_payout_amount: number | string | null;
        referrer_order_percent: number | string | null;
        referrer_bonus_enabled: boolean | null;
      }>(
        `SELECT min_payout_amount, referrer_order_percent, referrer_bonus_enabled
         FROM app_settings
         WHERE id = 1
         LIMIT 1`
      );
      if (result.rows.length > 0) {
        colsObj = result.rows[0] as unknown as Record<string, unknown>;
      }
    }
  } catch (err) {
    console.warn(
      'Non-fatal: app_settings p2p columns read skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }

  // 3) Try local .data file & in-memory cache (only for missing fields)
  const fromFile = readP2pOffsetSettingsFromFile();

  const resolved: P2pOffsetSettingsSlice = { ...DEFAULT_P2P_OFFSET_SETTINGS };
  let persisted = false;

  const minSource = hasExplicitValue(extObj?.min_payout_amount)
    ? extObj!.min_payout_amount
    : hasExplicitValue(colsObj?.min_payout_amount)
    ? colsObj!.min_payout_amount
    : fromFile
    ? fromFile.min_payout_amount
    : p2pOffsetSettingsCache && p2pOffsetSettingsPersistedCache
    ? p2pOffsetSettingsCache.min_payout_amount
    : undefined;
  if (minSource !== undefined) {
    resolved.min_payout_amount = normalizeMinPayoutAmount(
      minSource,
      DEFAULT_P2P_OFFSET_SETTINGS.min_payout_amount
    );
    persisted = true;
  }

  const pctSource = hasExplicitValue(extObj?.referrer_order_percent)
    ? extObj!.referrer_order_percent
    : hasExplicitValue(colsObj?.referrer_order_percent)
    ? colsObj!.referrer_order_percent
    : fromFile
    ? fromFile.referrer_order_percent
    : p2pOffsetSettingsCache && p2pOffsetSettingsPersistedCache
    ? p2pOffsetSettingsCache.referrer_order_percent
    : undefined;
  if (pctSource !== undefined) {
    resolved.referrer_order_percent = normalizeReferrerOrderPercent(
      pctSource,
      DEFAULT_P2P_OFFSET_SETTINGS.referrer_order_percent
    );
    persisted = true;
  }

  const enabledSource =
    typeof extObj?.referrer_bonus_enabled === 'boolean'
      ? extObj.referrer_bonus_enabled
      : typeof colsObj?.referrer_bonus_enabled === 'boolean'
      ? colsObj.referrer_bonus_enabled
      : fromFile
      ? fromFile.referrer_bonus_enabled
      : p2pOffsetSettingsCache && p2pOffsetSettingsPersistedCache
      ? p2pOffsetSettingsCache.referrer_bonus_enabled
      : undefined;
  if (typeof enabledSource === 'boolean') {
    resolved.referrer_bonus_enabled = enabledSource;
    persisted = true;
  }

  if (persisted) {
    p2pOffsetSettingsCache = { ...resolved };
    p2pOffsetSettingsPersistedCache = true;
  }

  return { slice: resolved, persisted };
}

async function fetchP2pOffsetSettingsSafe(): Promise<P2pOffsetSettingsSlice> {
  const { slice } = await fetchP2pOffsetSettingsSafeWithMeta();
  return slice;
}

async function fetchMinPayoutAmountSafe(): Promise<number> {
  const slice = await fetchP2pOffsetSettingsSafe();
  return slice.min_payout_amount;
}

async function persistP2pOffsetSettingsSafe(
  patch: Partial<P2pOffsetSettingsSlice>
): Promise<P2pOffsetSettingsSlice> {
  const current = await fetchP2pOffsetSettingsSafe();
  const merged = normalizeP2pOffsetSettingsSlice(
    {
      min_payout_amount:
        patch.min_payout_amount !== undefined
          ? patch.min_payout_amount
          : current.min_payout_amount,
      referrer_order_percent:
        patch.referrer_order_percent !== undefined
          ? patch.referrer_order_percent
          : current.referrer_order_percent,
      referrer_bonus_enabled:
        typeof patch.referrer_bonus_enabled === 'boolean'
          ? patch.referrer_bonus_enabled
          : current.referrer_bonus_enabled,
    },
    current
  );

  // 1) Persist into Cloud SQL profile_extensions (survives all container rebuilds/updates without DDL)
  try {
    if (await hasProfileExtensionsTable()) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existingExt = await client.query<{ profile_id: string }>(
          `SELECT profile_id FROM profile_extensions
           WHERE namespace = $1
           ORDER BY updated_at DESC
           LIMIT 1`,
          [P2P_OFFSET_SETTINGS_NS]
        );
        const targetExtPid = existingExt.rows[0]?.profile_id ?? P2P_OFFSET_SETTINGS_EXT_PID;
        await upsertProfileExtensionTx(
          client,
          targetExtPid,
          P2P_OFFSET_SETTINGS_NS,
          {
            min_payout_amount: merged.min_payout_amount,
            referrer_order_percent: merged.referrer_order_percent,
            referrer_bonus_enabled: merged.referrer_bonus_enabled,
            updatedAt: new Date().toISOString(),
          }
        );
        await client.query('COMMIT');
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {});
        throw txErr;
      } finally {
        client.release();
      }
    }
  } catch (err) {
    console.warn(
      'Non-fatal: profile_extensions p2p settings write skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }

  // 2) Persist directly into existing app_settings table (id = 1) when columns are present
  try {
    if (await hasAppSettingsP2pColumns()) {
      await pool.query(
        `UPDATE app_settings
         SET min_payout_amount = $1,
             referrer_order_percent = $2,
             referrer_bonus_enabled = $3,
             updated_at = NOW()
         WHERE id = 1`,
        [
          merged.min_payout_amount,
          merged.referrer_order_percent,
          merged.referrer_bonus_enabled,
        ]
      );
    }
  } catch (err) {
    console.warn(
      'Non-fatal: app_settings p2p columns write skipped:',
      err instanceof Error ? err.message : String(err)
    );
  }

  // 3) Always update in-memory cache and local JSON settings file as secondary backup
  p2pOffsetSettingsCache = merged;
  p2pOffsetSettingsPersistedCache = true;
  writeP2pOffsetSettingsToFile(merged);
  return { ...merged };
}

async function awardReferrerOrderBonusesInDb(params: {
  orderId: string;
  orderNumber: string;
  orderTotal: number;
  executorMasterId?: string;
  referrerOrderPercent: number;
  referrerBonusEnabled: boolean;
  candidates: Array<{
    referrerProfile: { id: string; fullName: string; phone: string; role: string };
    reasonLabel: string;
  }>;
}): Promise<number> {
  if (!params.referrerBonusEnabled) return 0;
  const bonusAmount = calculateReferrerOrderBonus(params.orderTotal, params.referrerOrderPercent);
  if (bonusAmount <= 0 || params.candidates.length === 0) return 0;

  const uniqueCandidates = new Map<
    string,
    {
      referrerProfile: { id: string; fullName: string; phone: string; role: string };
      reasonLabels: string[];
    }
  >();
  for (const item of params.candidates) {
    const existing = uniqueCandidates.get(item.referrerProfile.id);
    if (existing) {
      if (!existing.reasonLabels.includes(item.reasonLabel)) {
        existing.reasonLabels.push(item.reasonLabel);
      }
    } else {
      uniqueCandidates.set(item.referrerProfile.id, {
        referrerProfile: item.referrerProfile,
        reasonLabels: [item.reasonLabel],
      });
    }
  }

  const awardsFileMap = readReferrerAwardsMap();
  const nextAwarded = new Set<string>(awardsFileMap[params.orderId] ?? []);
  const history = [...readClientBonusHistory()];
  for (const item of history) {
    if (item.order_id === params.orderId && item.bonus_status !== 'cancelled') {
      nextAwarded.add(item.referrer_id);
    }
  }

  const nowIso = new Date().toISOString();
  const notified: Array<{
    referrerProfile: { id: string; fullName: string; phone: string; role: string };
    reasonText: string;
  }> = [];

  for (const entry of uniqueCandidates.values()) {
    const ref = entry.referrerProfile;
    if (nextAwarded.has(ref.id)) continue;

    const reasonText = entry.reasonLabels.join(' и ');
    const historyEntry: ClientBonusHistoryEntry = {
      id: `cb-${crypto.randomUUID()}`,
      order_id: params.orderId,
      order_number: params.orderNumber,
      executor_master_id: params.executorMasterId,
      referrer_id: ref.id,
      referrer_phone: ref.phone,
      reason_label: reasonText,
      amount: bonusAmount,
      bonus_status: 'pending_commission',
      createdAt: nowIso,
    };
    history.unshift(historyEntry);
    nextAwarded.add(ref.id);
    notified.push({
      referrerProfile: ref,
      reasonText,
    });
  }

  if (notified.length === 0) return 0;

  writeClientBonusHistory(history);
  awardsFileMap[params.orderId] = Array.from(nextAwarded);
  writeReferrerAwardsMap(awardsFileMap);

  for (const item of notified) {
    const title = `Бонус +${bonusAmount.toLocaleString('ru-RU')} ₽ за заказ ${params.orderNumber} (в ожидании)`;
    const message = `Рассчитано ${params.referrerOrderPercent}% от выполненного заказа (${item.reasonText}). Средства перейдут в доступный баланс после оплаты комиссии мастером.`;
    if (item.referrerProfile.role === 'master' || item.referrerProfile.role === 'admin') {
      void db
        .insert(appNotifications)
        .values({
          targetRole: 'master',
          targetMasterId: item.referrerProfile.id,
          orderId: params.orderId,
          kind: 'system',
          title,
          message,
        })
        .catch(() => {});
      void sendPushToUser(item.referrerProfile.id, {
        title,
        body: message,
        tag: `referrer-bonus-pending-${params.orderId}-${item.referrerProfile.id}`,
        orderId: params.orderId,
        eventId: `referrer-bonus-pending-${params.orderId}-${item.referrerProfile.id}`,
        incrementBadge: true,
      });
    } else {
      void sendPushToClient(
        {
          clientId: item.referrerProfile.id,
          clientPhone: item.referrerProfile.phone,
        },
        {
          title,
          body: message,
          tag: `referrer-bonus-pending-${params.orderId}-${item.referrerProfile.id}`,
          orderId: params.orderId,
          eventId: `referrer-bonus-pending-${params.orderId}-${item.referrerProfile.id}`,
          incrementBadge: true,
        }
      );
    }
  }

  return notified.length;
}

async function unlockReferrerBonusesForOrdersInDb(params: {
  orderIds: string[];
  executorMasterId?: string;
  unlockAllForExecutorMaster?: boolean;
}): Promise<number> {
  const orderIdSet = new Set(params.orderIds.map((id) => String(id || '').trim()).filter(Boolean));
  const execMasterId = String(params.executorMasterId || '').trim();
  if (orderIdSet.size === 0 && !(params.unlockAllForExecutorMaster && execMasterId)) {
    return 0;
  }

  const history = [...readClientBonusHistory()];
  const nowIso = new Date().toISOString();
  const unlockedEntries: ClientBonusHistoryEntry[] = [];

  const updatedHistory = history.map((entry) => {
    if (entry.bonus_status !== 'pending_commission') return entry;
    const matchesOrder = orderIdSet.has(entry.order_id);
    const matchesExecutor =
      Boolean(params.unlockAllForExecutorMaster && execMasterId && entry.executor_master_id === execMasterId);
    if (!matchesOrder && !matchesExecutor) return entry;
    const unlocked: ClientBonusHistoryEntry = {
      ...entry,
      bonus_status: 'available',
      commission_paid_order_id: entry.order_id,
      unlockedAt: nowIso,
    };
    unlockedEntries.push(unlocked);
    return unlocked;
  });

  if (unlockedEntries.length === 0) return 0;

  writeClientBonusHistory(updatedHistory);

  const amountByReferrer = new Map<string, number>();
  for (const entry of unlockedEntries) {
    amountByReferrer.set(
      entry.referrer_id,
      (amountByReferrer.get(entry.referrer_id) ?? 0) + Math.max(0, Math.round(entry.amount))
    );
  }

  for (const [referrerId, amount] of amountByReferrer.entries()) {
    if (amount <= 0) continue;
    try {
      await pool.query(
        `UPDATE profiles
         SET earned_referral_balance = COALESCE(earned_referral_balance, 0) + $1
         WHERE id = $2`,
        [amount, referrerId]
      );
    } catch (err) {
      console.error('Non-fatal: error crediting unlocked referrer bonus to profiles:', err);
    }
  }

  const referrerIds = Array.from(amountByReferrer.keys());
  const refRows =
    referrerIds.length > 0
      ? await db.select().from(profiles).where(inArray(profiles.id, referrerIds))
      : [];
  const refRowMap = new Map(refRows.map((r) => [r.id, r]));

  for (const entry of unlockedEntries) {
    const refRow = refRowMap.get(entry.referrer_id);
    const title = `Бонус +${entry.amount.toLocaleString('ru-RU')} ₽ разблокирован`;
    const message = `Мастер оплатил комиссию по заказу ${entry.order_number || entry.order_id}. Бонус доступен к выводу.`;
    if (refRow && (refRow.role === 'master' || refRow.role === 'admin')) {
      void db
        .insert(appNotifications)
        .values({
          targetRole: 'master',
          targetMasterId: refRow.id,
          orderId: entry.order_id,
          kind: 'system',
          title,
          message,
        })
        .catch(() => {});
      void sendPushToUser(refRow.id, {
        title,
        body: message,
        tag: `referrer-bonus-unlocked-${entry.id}`,
        orderId: entry.order_id,
        eventId: `referrer-bonus-unlocked-${entry.id}`,
        incrementBadge: true,
      });
    } else if (refRow || entry.referrer_phone) {
      void sendPushToClient(
        {
          clientId: refRow?.id || entry.referrer_id,
          clientPhone: refRow?.phone || entry.referrer_phone || '',
        },
        {
          title,
          body: message,
          tag: `referrer-bonus-unlocked-${entry.id}`,
          orderId: entry.order_id,
          eventId: `referrer-bonus-unlocked-${entry.id}`,
          incrementBadge: true,
        }
      );
    }
  }

  return unlockedEntries.length;
}

async function cancelReferrerBonusesForOrderInDb(orderId: string): Promise<number> {
  const cleanOrderId = String(orderId || '').trim();
  if (!cleanOrderId) return 0;
  const history = [...readClientBonusHistory()];
  let changed = 0;
  const nextHistory = history.map((entry) => {
    if (entry.order_id === cleanOrderId && entry.bonus_status === 'pending_commission') {
      changed += 1;
      return {
        ...entry,
        bonus_status: 'cancelled' as const,
      };
    }
    return entry;
  });
  if (changed > 0) {
    writeClientBonusHistory(nextHistory);
  }
  return changed;
}

function normalizePayoutRequestJson(raw: unknown): PayoutRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id || '').trim();
  const clientId = String(obj.clientId || '').trim();
  const clientPhone = String(obj.clientPhone || '').trim();
  const payoutPhone = String(obj.payout_phone || '').trim();
  const payoutBank = String(obj.payout_bank || '').trim();
  if (!id || !clientId || !clientPhone || !payoutPhone || !payoutBank) return null;
  const s = String(obj.status || 'waiting_master');
  const validStatus: PayoutRequestStatus =
    s === 'waiting_master' || s === 'awaiting_confirmation' || s === 'completed' || s === 'rejected'
      ? s
      : 'waiting_master';
  const sourceOrderIds = Array.isArray(obj.source_order_ids)
    ? Array.from(new Set(obj.source_order_ids.map((x) => String(x || '').trim()).filter(Boolean)))
    : undefined;
  const sourceMasterIds = Array.isArray(obj.source_master_ids)
    ? Array.from(new Set(obj.source_master_ids.map((x) => String(x || '').trim()).filter(Boolean)))
    : undefined;
  return {
    id,
    clientId,
    clientPhone,
    clientName: typeof obj.clientName === 'string' && obj.clientName.trim() ? obj.clientName.trim() : undefined,
    amount: Math.max(0, Math.round(Number(obj.amount) || 0)),
    payout_phone: payoutPhone,
    payout_bank: payoutBank,
    status: validStatus,
    assigned_master_id: typeof obj.assigned_master_id === 'string' ? obj.assigned_master_id : undefined,
    assigned_master_name: typeof obj.assigned_master_name === 'string' ? obj.assigned_master_name : undefined,
    receipt_url: typeof obj.receipt_url === 'string' ? obj.receipt_url : undefined,
    comment: typeof obj.comment === 'string' ? obj.comment : undefined,
    source_order_ids: sourceOrderIds && sourceOrderIds.length > 0 ? sourceOrderIds : undefined,
    source_master_ids: sourceMasterIds && sourceMasterIds.length > 0 ? sourceMasterIds : undefined,
    createdAt: toIsoString(typeof obj.createdAt === 'string' ? obj.createdAt : undefined),
    transferredAt: typeof obj.transferredAt === 'string' ? obj.transferredAt : undefined,
    completedAt: typeof obj.completedAt === 'string' ? obj.completedAt : undefined,
    updatedAt: toIsoString(typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined),
  };
}

function normalizeClientPayoutProfileJson(raw: unknown): ClientPayoutProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const clientKey = String(obj.clientKey || '').trim();
  const clientPhone = String(obj.clientPhone || '').trim();
  if (!clientKey || !clientPhone) return null;
  return {
    clientKey,
    clientPhone,
    clientName: typeof obj.clientName === 'string' && obj.clientName.trim() ? obj.clientName.trim() : undefined,
    client_bonus_balance: Math.max(0, Math.round(Number(obj.client_bonus_balance) || 0)),
    payout_phone: typeof obj.payout_phone === 'string' && obj.payout_phone.trim() ? obj.payout_phone.trim() : undefined,
    payout_bank: typeof obj.payout_bank === 'string' && obj.payout_bank.trim() ? obj.payout_bank.trim() : undefined,
    updatedAt: toIsoString(typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined),
  };
}

async function fetchPayoutRequestsSafe(): Promise<PayoutRequest[]> {
  try {
    const result = await pool.query<{ data_json: unknown }>(
      `SELECT data_json FROM profile_extensions
       WHERE namespace = $1
       ORDER BY created_at ASC`,
      [P2P_REQUEST_NS]
    );
    const list: PayoutRequest[] = [];
    for (const row of result.rows) {
      const mapped = normalizePayoutRequestJson(row.data_json);
      if (mapped) list.push(mapped);
    }
    list.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
    return list;
  } catch (err) {
    console.warn('Non-fatal: payout_requests read skipped:', err instanceof Error ? err.message : String(err));
    return [];
  }
}

async function fetchClientPayoutProfilesSafe(): Promise<ClientPayoutProfile[]> {
  try {
    const result = await pool.query<{ data_json: unknown }>(
      `SELECT data_json FROM profile_extensions WHERE namespace = $1`,
      [P2P_CLIENT_PROFILE_NS]
    );
    const list: ClientPayoutProfile[] = [];
    for (const row of result.rows) {
      const mapped = normalizeClientPayoutProfileJson(row.data_json);
      if (mapped) list.push(mapped);
    }
    return list;
  } catch (err) {
    console.warn('Non-fatal: client_payout_profiles read skipped:', err instanceof Error ? err.message : String(err));
    return [];
  }
}

async function fetchGlobalSettingsFromDb(): Promise<GlobalSettings> {
  try {
    const [[data], p2pOffsetSettings] = await Promise.all([
      db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
      fetchP2pOffsetSettingsSafe(),
    ]);
    if (!data) {
      return {
        ...INITIAL_SETTINGS,
        min_payout_amount: p2pOffsetSettings.min_payout_amount,
        referrer_order_percent: p2pOffsetSettings.referrer_order_percent,
        referrer_bonus_enabled: p2pOffsetSettings.referrer_bonus_enabled,
      };
    }
    return {
      p2pRewardEnabled: Boolean(data.referralPercentEnabled),
      p2pRewardPercent: Number(data.referralPercent),
      p2pFixedBonus: Number(data.fixedLeadBonus),
      platformFeePercent: Number(data.platformFeePercent),
      maxDebtLimit: Number(data.maxDebtLimit ?? 3000),
      debtGraceHours: Number(data.debtGraceHours ?? 48),
      urgentOrderAutoDeleteEnabled: Boolean(data.urgentOrderAutoDeleteEnabled),
      urgentOrderAutoDeleteDays: clampAutoDeleteDays(data.urgentOrderAutoDeleteDays, 7),
      plannedOrderAutoDeleteEnabled: Boolean(data.plannedOrderAutoDeleteEnabled),
      plannedOrderAutoDeleteDays: clampAutoDeleteDays(data.plannedOrderAutoDeleteDays, 14),
      orderTrashAutoDeleteEnabled:
        typeof data.orderTrashAutoDeleteEnabled === 'boolean' ? data.orderTrashAutoDeleteEnabled : true,
      orderTrashRetentionDays: clampAutoDeleteDays(
        data.orderTrashRetentionDays,
        ORDER_TRASH_DEFAULT_RETENTION_DAYS
      ),
      platformSbpPhone: String(data.platformSbpPhone ?? '+7 (999) 777-55-33').trim(),
      platformSbpBankName: String(data.platformSbpBankName ?? 'Сбербанк').trim(),
      min_payout_amount: p2pOffsetSettings.min_payout_amount,
      referrer_order_percent: p2pOffsetSettings.referrer_order_percent,
      referrer_bonus_enabled: p2pOffsetSettings.referrer_bonus_enabled,
    };
  } catch (error) {
    console.error('Database error in fetchGlobalSettingsFromDb:', error);
    throw new Error('Ошибка загрузки настроек платформы', { cause: error });
  }
}

export interface PurgeExpiredOrdersResult {
  trashedOrderIds: string[];
  trashedCount: number;
  trashedUrgentCount: number;
  trashedPlannedCount: number;
  permanentlyDeletedOrderIds: string[];
  permanentlyDeletedCount: number;
  deletedOrderIds: string[];
  deletedCount: number;
  deletedUrgentCount: number;
  deletedPlannedCount: number;
}

let orderAutoDeleteTimer: ReturnType<typeof setInterval> | null = null;

async function purgeExpiredOrdersInDb(nowMs = Date.now()): Promise<PurgeExpiredOrdersResult> {
  const result: PurgeExpiredOrdersResult = {
    trashedOrderIds: [],
    trashedCount: 0,
    trashedUrgentCount: 0,
    trashedPlannedCount: 0,
    permanentlyDeletedOrderIds: [],
    permanentlyDeletedCount: 0,
    deletedOrderIds: [],
    deletedCount: 0,
    deletedUrgentCount: 0,
    deletedPlannedCount: 0,
  };
  if (!isCloudSqlConfigured()) return result;

  const settings = await fetchGlobalSettingsFromDb();

  // 1. Move newly expired active orders into Trash (soft-delete)
  if (settings.urgentOrderAutoDeleteEnabled || settings.plannedOrderAutoDeleteEnabled) {
    const activeRows = await db
      .select({
        id: orders.id,
        isUrgent: orders.isUrgent,
        createdAt: orders.createdAt,
        restoredAt: orders.restoredAt,
        deletedAt: orders.deletedAt,
      })
      .from(orders)
      .where(isNull(orders.deletedAt));

    if (activeRows.length > 0) {
      const { expired, expiredUrgentCount, expiredPlannedCount } = partitionOrdersByAutoDelete(
        activeRows.map((o) => ({
          id: o.id,
          urgency: o.isUrgent ? ('emergency' as const) : ('planned' as const),
          createdAt: toIsoString(o.createdAt),
          restoredAt: toOptionalIsoString(o.restoredAt),
          deletedAt: toOptionalIsoString(o.deletedAt),
        })),
        settings,
        nowMs
      );

      if (expired.length > 0) {
        const expiredIds = expired.map((o) => o.id);
        await db
          .update(orders)
          .set({
            deletedAt: new Date(nowMs),
            deletedReason: 'auto_expired',
          })
          .where(inArray(orders.id, expiredIds));

        result.trashedOrderIds = expiredIds;
        result.trashedCount = expiredIds.length;
        result.trashedUrgentCount = expiredUrgentCount;
        result.trashedPlannedCount = expiredPlannedCount;
        result.deletedOrderIds = expiredIds;
        result.deletedCount = expiredIds.length;
        result.deletedUrgentCount = expiredUrgentCount;
        result.deletedPlannedCount = expiredPlannedCount;
      }
    }
  }

  // 2. Permanently purge orders that stayed in Trash past retention period
  if (settings.orderTrashAutoDeleteEnabled) {
    const trashedRows = await db
      .select({
        id: orders.id,
        deletedAt: orders.deletedAt,
      })
      .from(orders)
      .where(isNotNull(orders.deletedAt));

    if (trashedRows.length > 0) {
      const { expired: expiredTrashed } = partitionTrashedOrdersByRetention(
        trashedRows.map((o) => ({
          id: o.id,
          deletedAt: toOptionalIsoString(o.deletedAt),
        })),
        settings,
        nowMs
      );

      if (expiredTrashed.length > 0) {
        const permIds = expiredTrashed.map((o) => o.id);
        await db.transaction(async (tx) => {
          await tx
            .update(transactionsLedger)
            .set({ orderId: null })
            .where(inArray(transactionsLedger.orderId, permIds));
          await tx.delete(appNotifications).where(inArray(appNotifications.orderId, permIds));
          await tx.delete(orders).where(inArray(orders.id, permIds));
        });

        result.permanentlyDeletedOrderIds = permIds;
        result.permanentlyDeletedCount = permIds.length;
      }
    }
  }

  return result;
}

async function requireAuthorizedAdmin(
  req: Request,
  res: Response
): Promise<{ email: string; adminId?: string } | null> {
  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (bearerToken) {
    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(bearerToken);
    } catch {
      res.status(401).json({ error: 'Сессия администратора недействительна или истекла.' });
      return null;
    }

    const cleanEmail = String(decoded.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      res.status(403).json({ error: 'Доступ разрешён только администратору.' });
      return null;
    }

    const allProfiles = await db.select().from(profiles);
    const matched = allProfiles.find(
      (p) =>
        (p.isAdmin || p.role === 'admin' || cleanEmail === PRIMARY_SUPERADMIN_EMAIL) &&
        p.email?.trim().toLowerCase() === cleanEmail
    );
    if (!matched && cleanEmail !== PRIMARY_SUPERADMIN_EMAIL) {
      res.status(403).json({ error: 'Изменять настройки площадки может только администратор.' });
      return null;
    }

    return { email: cleanEmail, adminId: matched?.id };
  }

  const headerEmail = String(req.headers['x-admin-email'] || '').trim().toLowerCase();
  if (headerEmail && isValidEmailAddress(headerEmail)) {
    const allProfiles = await db.select().from(profiles);
    const matched = allProfiles.find(
      (p) =>
        (p.isAdmin || p.role === 'admin') &&
        p.email?.trim().toLowerCase() === headerEmail
    );
    if (matched || headerEmail === PRIMARY_SUPERADMIN_EMAIL) {
      return { email: headerEmail, adminId: matched?.id };
    }
  }

  res.status(403).json({ error: 'Изменять настройки площадки может только администратор.' });
  return null;
}

// ---------------------------------------------------------------------------
// Exported Cloud SQL helpers for server.ts (Telegram & Avito OAuth / Webhook)
// ---------------------------------------------------------------------------

export async function persistTelegramBindingInDb(
  masterId: string,
  chatId: string,
  username: string | undefined
): Promise<void> {
  if (!isCloudSqlConfigured() || !isUuid(masterId)) return;
  try {
    await db
      .update(profiles)
      .set({
        telegramChatId: chatId,
        telegramUsername: username ?? null,
        telegramNotificationsEnabled: true,
      })
      .where(eq(profiles.id, masterId));
  } catch (error) {
    console.error('Database error in persistTelegramBindingInDb:', error);
  }
}

export async function getMasterIntegrationRowFromDb(masterId: string) {
  if (!isCloudSqlConfigured() || !isUuid(masterId)) return null;
  try {
    const [row] = await db
      .select()
      .from(masterIntegrations)
      .where(eq(masterIntegrations.masterId, masterId))
      .limit(1);
    return row ?? null;
  } catch (error) {
    console.error('Database error in getMasterIntegrationRowFromDb:', error);
    throw new Error('Ошибка чтения интеграции мастера', { cause: error });
  }
}

export async function listDuplicateActiveAvitoIntegrationsInDb(
  avitoUserId: string,
  excludeMasterId: string
): Promise<number> {
  if (!isCloudSqlConfigured() || !avitoUserId) return 0;
  try {
    const rows = await db
      .select({ masterId: masterIntegrations.masterId })
      .from(masterIntegrations)
      .where(
        and(
          eq(masterIntegrations.avitoUserId, avitoUserId),
          eq(masterIntegrations.isActive, true)
        )
      );
    return rows.filter((r) => r.masterId !== excludeMasterId).length;
  } catch (error) {
    console.error('Database error in listDuplicateActiveAvitoIntegrationsInDb:', error);
    return 0;
  }
}

export async function updateMasterIntegrationTokensByIdInDb(
  id: string,
  tokens: { accessToken: string; refreshToken?: string | null; tokenExpiresAt: Date }
): Promise<void> {
  if (!isCloudSqlConfigured() || !isUuid(id)) return;
  try {
    await db
      .update(masterIntegrations)
      .set({
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken ?? null,
        tokenExpiresAt: tokens.tokenExpiresAt,
        updatedAt: new Date(),
      })
      .where(eq(masterIntegrations.id, id));
  } catch (error) {
    console.error('Database error in updateMasterIntegrationTokensByIdInDb:', error);
  }
}

export async function upsertMasterAvitoTokensInDb(params: {
  masterId: string;
  avitoUserId: string;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAt: Date;
}): Promise<string> {
  if (!isCloudSqlConfigured() || !isUuid(params.masterId)) return params.avitoUserId;
  try {
    let resolvedAvitoUserId = params.avitoUserId;
    if (resolvedAvitoUserId === 'avito-connected') {
      const [existing] = await db
        .select({ avitoUserId: masterIntegrations.avitoUserId })
        .from(masterIntegrations)
        .where(eq(masterIntegrations.masterId, params.masterId))
        .limit(1);
      const prevId = String(existing?.avitoUserId || '').trim();
      if (prevId && /^\d+$/.test(prevId)) {
        resolvedAvitoUserId = prevId;
      }
    }

    await db
      .insert(masterIntegrations)
      .values({
        masterId: params.masterId,
        avitoUserId: resolvedAvitoUserId,
        accessToken: params.accessToken,
        refreshToken: params.refreshToken,
        tokenExpiresAt: params.tokenExpiresAt,
        isActive: true,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: masterIntegrations.masterId,
        set: {
          avitoUserId: resolvedAvitoUserId,
          accessToken: params.accessToken,
          refreshToken: params.refreshToken,
          tokenExpiresAt: params.tokenExpiresAt,
          isActive: true,
          updatedAt: new Date(),
        },
      });
    return resolvedAvitoUserId;
  } catch (error) {
    console.error('Database error in upsertMasterAvitoTokensInDb:', error);
    throw new Error('Ошибка сохранения токенов Авито', { cause: error });
  }
}

export async function getMasterIntegrationsByAvitoUserIdInDb(avitoUserId: string) {
  try {
    return await db
      .select()
      .from(masterIntegrations)
      .where(
        and(
          eq(masterIntegrations.avitoUserId, avitoUserId),
          eq(masterIntegrations.isActive, true)
        )
      )
      .orderBy(desc(masterIntegrations.updatedAt))
      .limit(10);
  } catch (error) {
    console.error('Database error in getMasterIntegrationsByAvitoUserIdInDb:', error);
    throw new Error('Ошибка поиска интеграций Авито', { cause: error });
  }
}

export async function getExistingNonCancelledOrderByAvitoChatIdInDb(avitoChatId: string) {
  try {
    const [row] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.avitoChatId, avitoChatId),
          ne(orders.status, 'cancelled'),
          isNull(orders.deletedAt)
        )
      )
      .limit(1);
    return row ?? null;
  } catch (error) {
    console.error('Database error in getExistingNonCancelledOrderByAvitoChatIdInDb:', error);
    return null;
  }
}

export async function listExistingNonCancelledAvitoChatIdsInDb(chatIds: string[]): Promise<Set<string>> {
  if (!isCloudSqlConfigured() || chatIds.length === 0) return new Set();
  try {
    const rows = await db
      .select({ avitoChatId: orders.avitoChatId })
      .from(orders)
      .where(
        and(
          inArray(orders.avitoChatId, chatIds),
          ne(orders.status, 'cancelled'),
          isNull(orders.deletedAt)
        )
      );
    return new Set(rows.map((r) => String(r.avitoChatId || '')).filter(Boolean));
  } catch (error) {
    console.error('Database error in listExistingNonCancelledAvitoChatIdsInDb:', error);
    return new Set();
  }
}

export async function getActivePriceItemsFromDb(): Promise<PriceItem[]> {
  try {
    const rows = await db.select().from(priceList).where(eq(priceList.isActive, true));
    return rows.map((p) => ({
      id: p.id,
      title: p.title,
      category: p.category as ServiceCategory,
      basePrice: Number(p.basePrice ?? 0),
      unit: p.unit ?? 'шт.',
      estimatedMinutes: Number(p.estimatedMinutes ?? 60),
      active: true,
    }));
  } catch (error) {
    console.error('Database error in getActivePriceItemsFromDb:', error);
    throw new Error('Ошибка чтения единого прайс-листа', { cause: error });
  }
}

export async function getMasterProfileCityFromDb(masterId: string): Promise<string | null> {
  if (!isUuid(masterId)) return null;
  try {
    const [row] = await db
      .select({ city: profiles.city })
      .from(profiles)
      .where(eq(profiles.id, masterId))
      .limit(1);
    return row?.city ?? null;
  } catch (error) {
    console.error('Database error in getMasterProfileCityFromDb:', error);
    return null;
  }
}

async function findClientProfileIdByPhoneInDb(clientPhone: string): Promise<string | null> {
  const digits = normalizePhoneDigits(String(clientPhone || ''));
  if (digits.length < 10) return null;
  try {
    const clientRows = await db
      .select({ id: profiles.id, phone: profiles.phone })
      .from(profiles)
      .where(eq(profiles.role, 'client'));
    const matched = clientRows.find((p) => normalizePhoneDigits(p.phone) === digits);
    return matched?.id ?? null;
  } catch (error) {
    console.error('Database error in findClientProfileIdByPhoneInDb:', error);
    return null;
  }
}

async function linkMatchingOrdersToClientInDb(
  clientProfileId: string,
  clientPhone: string
): Promise<number> {
  if (!isUuid(clientProfileId)) return 0;
  const digits = normalizePhoneDigits(String(clientPhone || ''));
  if (digits.length < 10) return 0;
  try {
    const candidateOrders = await db
      .select({
        id: orders.id,
        clientId: orders.clientId,
        clientPhone: orders.clientPhone,
      })
      .from(orders)
      .where(isNull(orders.deletedAt));

    const idsToLink = candidateOrders
      .filter((o) => o.clientId !== clientProfileId && normalizePhoneDigits(o.clientPhone) === digits)
      .map((o) => o.id);

    if (idsToLink.length === 0) return 0;

    await db
      .update(orders)
      .set({ clientId: clientProfileId })
      .where(inArray(orders.id, idsToLink));
    return idsToLink.length;
  } catch (error) {
    console.error('Database error in linkMatchingOrdersToClientInDb:', error);
    return 0;
  }
}

export async function createOrderFromAvitoWebhookInDb(input: {
  creatorMasterId: string;
  avitoChatId: string;
  items: OrderWorkItem[];
  totalPrice: number;
  city: string;
  districtStreet: string;
  fullAddressPhone: string;
  clientPhone: string;
  clientName: string;
  description: string;
  completionPin: string;
  isUrgent: boolean;
}) {
  try {
    const orderNumber = `СБ-${Math.floor(2500 + Math.random() * 7400)}`;
    const matchedClientId = await findClientProfileIdByPhoneInDb(input.clientPhone);
    const [created] = await db
      .insert(orders)
      .values({
        orderNumber,
        clientId: matchedClientId,
        creatorMasterId: input.creatorMasterId,
        leadChannel: 'avito',
        avitoChatId: input.avitoChatId,
        status: 'new',
        itemsJson: input.items,
        totalPrice: input.totalPrice,
        city: normalizeCity(input.city),
        districtStreet: input.districtStreet,
        fullAddressPhone: input.fullAddressPhone,
        clientPhone: input.clientPhone,
        clientName: input.clientName || null,
        description: input.description,
        completionPin: input.completionPin,
        isUrgent: input.isUrgent,
      })
      .returning();
    if (created) {
      emitOrdersChanged({
        reason: 'order_created',
        orderId: created.id,
        orderNumber: created.orderNumber,
        city: normalizeCity(created.city),
        targetClientPhoneDigits: normalizePhoneDigits(created.clientPhone || ''),
      });
      void (async () => {
        try {
          const allMasters = await db
            .select({ id: profiles.id, role: profiles.role, city: profiles.city, isBlocked: profiles.isBlocked })
            .from(profiles);
          const recipientKeys = allMasters
            .filter(
              (p) =>
                p.role === 'master' &&
                !p.isBlocked &&
                p.id !== input.creatorMasterId &&
                citiesMatch(p.city, created.city)
            )
            .map((p) => `master:${p.id}`);
          const pushTitle = created.isUrgent
            ? `🚨 Срочный Авито-заказ ${created.orderNumber}`
            : `🟣 Новый Авито-заказ ${created.orderNumber}`;
          const pushBody = `${created.districtStreet} · ${Math.round(Number(created.totalPrice)).toLocaleString('ru-RU')} ₽`;
          if (recipientKeys.length > 0) {
            await sendWebPushToViewers(recipientKeys, {
              title: pushTitle,
              body: pushBody,
              tag: `order-${created.id}`,
              orderId: created.id,
              eventId: `order-${created.id}`,
              url: `/?order=${encodeURIComponent(created.id)}`,
              incrementBadge: true,
            });
          }
          await sendPushToAdmins({
            title: pushTitle,
            body: `${normalizeCity(created.city)} · ${pushBody}`,
            tag: `order-admin-${created.id}`,
            orderId: created.id,
            eventId: `order-admin-${created.id}`,
            url: `/?order=${encodeURIComponent(created.id)}`,
            incrementBadge: true,
          });
        } catch {
          // Non-fatal push error
        }
      })();
    }
    return created;
  } catch (error) {
    console.error('Database error in createOrderFromAvitoWebhookInDb:', error);
    throw new Error('Не удалось сохранить заказ Авито в базу данных', { cause: error });
  }
}

export async function listTelegramEnabledMastersInDb() {
  try {
    return await db
      .select({
        id: profiles.id,
        city: profiles.city,
        telegramChatId: profiles.telegramChatId,
      })
      .from(profiles)
      .where(
        and(
          eq(profiles.role, 'master'),
          eq(profiles.isBlocked, false),
          eq(profiles.telegramNotificationsEnabled, true),
          isNotNull(profiles.telegramChatId)
        )
      );
  } catch (error) {
    console.error('Database error in listTelegramEnabledMastersInDb:', error);
    return [];
  }
}

export interface TelegramNotifyDispatch {
  (
    order: {
      id: string;
      orderNumber: string;
      creatorMasterId?: string | null;
      city: string;
      districtStreet: string;
      totalPrice: number;
      description: string;
      isUrgent: boolean;
      leadChannel?: LeadChannel;
    },
    masters: Array<{
      id: string;
      city: string;
      telegram_chat_id: string | null;
      telegram_notifications_enabled: boolean;
      is_blocked: boolean;
    }>
  ): Promise<void>;
}

let cloudSqlBroadcaster: ((event: ChatWsEvent) => void) | null = null;

function emitOrdersChanged(
  payload: Omit<Extract<ChatWsEvent, { type: 'exchange:orders_changed' }>, 'type'>
): void {
  try {
    cloudSqlBroadcaster?.({
      type: 'exchange:orders_changed',
      ...payload,
    });
  } catch {
    // Non-fatal WS broadcast failure
  }
}

export function registerServerCloudSqlRoutes(
  app: Express,
  options?: {
    onOrderCreatedNotifyTelegram?: TelegramNotifyDispatch;
    broadcastChatEvent?: (event: ChatWsEvent) => void;
  }
): void {
  if (options?.broadcastChatEvent) {
    cloudSqlBroadcaster = options.broadcastChatEvent;
  }
  registerChatRoutes(app, {
    requireAuthorizedAdmin,
    broadcastChatEvent: options?.broadcastChatEvent,
  });

  if (!orderAutoDeleteTimer) {
    orderAutoDeleteTimer = setInterval(() => {
      if (!isCloudSqlConfigured()) return;
      void purgeExpiredOrdersInDb().catch((err) => {
        console.error('Background order auto-delete failed:', err);
      });
    }, 5 * 60_000);
    if (typeof orderAutoDeleteTimer.unref === 'function') {
      orderAutoDeleteTimer.unref();
    }
  }

  // Health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, database: isCloudSqlConfigured() ? 'cloudsql' : 'unconfigured' });
  });

  app.get('/api/db/bootstrap', async (_req: Request, res: Response) => {
    if (!isCloudSqlConfigured()) {
      res.status(503).json({ configured: false, error: 'База данных Cloud SQL не настроена.' });
      return;
    }

    try {
      const [existingAnyProfile, existingSettings, existingThread, existingMessage] = await Promise.all([
        db.select({ id: profiles.id }).from(profiles).limit(1),
        db.select({ id: appSettings.id }).from(appSettings).where(eq(appSettings.id, 1)).limit(1),
        db.select({ id: chatThreads.id }).from(chatThreads).limit(1),
        db.select({ id: chatMessages.id }).from(chatMessages).limit(1),
      ]);

      if (
        isServerDemoModeEnabled() &&
        existingAnyProfile.length === 0 &&
        existingSettings.length === 0 &&
        existingThread.length === 0 &&
        existingMessage.length === 0
      ) {
        await seedDemoIntoCloudSql(false);
      }

      await purgeExpiredOrdersInDb();

      const [
        settingsRows,
        priceRows,
        profileRows,
        orderRows,
        ledgerRows,
        receiptRows,
        notifRows,
        integrationRows,
        extensionsMap,
        p2pOffsetMeta,
        payoutRequests,
        clientPayoutProfiles,
      ] = await Promise.all([
        db.select().from(appSettings).where(eq(appSettings.id, 1)).limit(1),
        db.select().from(priceList).orderBy(asc(priceList.category)),
        db.select().from(profiles).orderBy(desc(profiles.ratingScore)),
        db.select().from(orders).orderBy(desc(orders.createdAt)),
        db.select().from(transactionsLedger).orderBy(desc(transactionsLedger.createdAt)),
        db.select().from(paymentReceipts).orderBy(desc(paymentReceipts.createdAt)),
        db.select().from(appNotifications).orderBy(desc(appNotifications.createdAt)).limit(40),
        db.select().from(masterIntegrations),
        readProfileExtensionsMapSafe(),
        fetchP2pOffsetSettingsSafeWithMeta(),
        fetchPayoutRequestsSafe(),
        fetchClientPayoutProfilesSafe(),
      ]);
      const p2pOffsetSettings = p2pOffsetMeta.slice;

      const sRow = settingsRows[0];
      const settings: GlobalSettings = sRow
        ? {
            p2pRewardEnabled: Boolean(sRow.referralPercentEnabled),
            p2pRewardPercent: Number(sRow.referralPercent),
            p2pFixedBonus: Number(sRow.fixedLeadBonus),
            platformFeePercent: Number(sRow.platformFeePercent),
            maxDebtLimit: Number(sRow.maxDebtLimit ?? 3000),
            debtGraceHours: Number(sRow.debtGraceHours ?? 48),
            urgentOrderAutoDeleteEnabled: Boolean(sRow.urgentOrderAutoDeleteEnabled),
            urgentOrderAutoDeleteDays: clampAutoDeleteDays(sRow.urgentOrderAutoDeleteDays, 7),
            plannedOrderAutoDeleteEnabled: Boolean(sRow.plannedOrderAutoDeleteEnabled),
            plannedOrderAutoDeleteDays: clampAutoDeleteDays(sRow.plannedOrderAutoDeleteDays, 14),
            orderTrashAutoDeleteEnabled:
              typeof sRow.orderTrashAutoDeleteEnabled === 'boolean'
                ? sRow.orderTrashAutoDeleteEnabled
                : true,
            orderTrashRetentionDays: clampAutoDeleteDays(
              sRow.orderTrashRetentionDays,
              ORDER_TRASH_DEFAULT_RETENTION_DAYS
            ),
            platformSbpPhone: String(sRow.platformSbpPhone ?? '+7 (999) 777-55-33').trim(),
            platformSbpBankName: String(sRow.platformSbpBankName ?? 'Сбербанк').trim(),
            min_payout_amount: p2pOffsetSettings.min_payout_amount,
            referrer_order_percent: p2pOffsetSettings.referrer_order_percent,
            referrer_bonus_enabled: p2pOffsetSettings.referrer_bonus_enabled,
          }
        : {
            ...INITIAL_SETTINGS,
            min_payout_amount: p2pOffsetSettings.min_payout_amount,
            referrer_order_percent: p2pOffsetSettings.referrer_order_percent,
            referrer_bonus_enabled: p2pOffsetSettings.referrer_bonus_enabled,
          };

      const mappedPrices: PriceItem[] = priceRows.map((p) => ({
        id: p.id,
        title: p.title,
        category: p.category as ServiceCategory,
        basePrice: Number(p.basePrice),
        unit: p.unit ?? 'шт.',
        estimatedMinutes: Number(p.estimatedMinutes ?? 60),
        active: Boolean(p.isActive),
      }));

      let workingProfiles = profileRows;
      const hasAnyAdmin = workingProfiles.some((p) => p.role === 'admin' || p.isAdmin);
      if (!hasAnyAdmin) {
        const defaultAdminTarget =
          workingProfiles.find((p) => p.inviteCode === 'UCHIN-77' || p.email === 'uchinserg@gmail.com') ??
          workingProfiles.find((p) => p.role === 'master');
        if (defaultAdminTarget) {
          const assignedAt = new Date();
          await db
            .update(profiles)
            .set({
              isAdmin: true,
              adminLevel: 'superadmin',
              adminAssignedAt: assignedAt,
            })
            .where(eq(profiles.id, defaultAdminTarget.id));
          workingProfiles = workingProfiles.map((p) =>
            p.id === defaultAdminTarget.id
              ? { ...p, isAdmin: true, adminLevel: 'superadmin', adminAssignedAt: assignedAt }
              : p
          );
        }
      }

      const profileMap = new Map(workingProfiles.map((p) => [p.id, p]));
      const referralMetaMap = await readReferralMetaMapSafe(extensionsMap);
      const referralsByMasterMap = buildReferralsByMasterMap(workingProfiles, referralMetaMap);
      const rawMasters = workingProfiles
        .filter((p) => p.role === 'master')
        .map((p) =>
          mapProfileRowToMaster(p, profileMap, extensionsMap, referralsByMasterMap, referralMetaMap)
        );

      const blockedApplied = applyAutomaticDebtBlocks(rawMasters, settings);
      const masters = blockedApplied.map((m) => checkMonthlyStabilityBonus(m).updatedMaster);
      for (const m of masters) {
        const orig = rawMasters.find((r) => r.id === m.id);
        if (!orig) continue;
        const blockedChanged = !orig.isBlocked && m.isBlocked;
        const xpChanged = getMasterXp(orig) !== getMasterXp(m);
        const stabilityChanged = orig.last_stability_bonus_at !== m.last_stability_bonus_at;
        if (blockedChanged || xpChanged) {
          await db
            .update(profiles)
            .set({
              ...(blockedChanged ? { isBlocked: true } : {}),
              ...(xpChanged ? { ratingScore: getMasterXp(m) } : {}),
            })
            .where(eq(profiles.id, m.id));
        }
        if (xpChanged || stabilityChanged || orig.overdue_block_cycle_at !== m.overdue_block_cycle_at) {
          await persistMasterGamificationSafe(m);
        }
      }

      const admins: AdminMember[] = workingProfiles
        .filter((p) => p.role === 'admin' || p.isAdmin)
        .map((p) => mapProfileRowToAdmin(p, profileMap))
        .sort((a, b) => {
          if (a.accessLevel !== b.accessLevel) {
            return a.accessLevel === 'superadmin' ? -1 : 1;
          }
          return a.fullName.localeCompare(b.fullName, 'ru');
        });

      const mappedAllOrders = orderRows.map((o) => mapOrderRow(o, profileMap, false, extensionsMap));
      const activeOrders = mappedAllOrders.filter((o) => !o.deletedAt);
      const trashedOrders = mappedAllOrders
        .filter((o) => Boolean(o.deletedAt))
        .sort((a, b) => Date.parse(b.deletedAt || '') - Date.parse(a.deletedAt || ''));

      const transactions: Transaction[] = ledgerRows.map((tx) => {
        const mappedType =
          tx.type === 'referral_fee' || tx.type === 'lead_bonus'
            ? 'p2p_debt'
            : tx.type === 'debt_repayment'
            ? 'debt_payment'
            : (tx.type as Transaction['type']);
        return {
          id: tx.id,
          masterId: tx.debtorMasterId,
          creditorMasterId: tx.creditorMasterId ?? undefined,
          orderId: tx.orderId ?? undefined,
          type: mappedType,
          amount: Number(tx.amount),
          status: tx.status as 'unpaid' | 'paid',
          description: tx.description ?? '',
          createdAt: toIsoString(tx.createdAt),
        };
      });

      const mappedReceipts: PaymentReceiptSubmission[] = receiptRows.map((r) => ({
        id: r.id,
        masterId: r.masterId,
        targetType:
          r.targetType === 'p2p_master' ? ('p2p_master' as PaymentReceiptTargetType) : 'platform',
        creditorMasterId: r.creditorMasterId ?? undefined,
        orderId: r.orderId ?? undefined,
        bankName: r.bankName ?? undefined,
        recipientPhone: r.recipientPhone ?? undefined,
        amount: Number(r.amount),
        receiptUrl: r.receiptUrl,
        comment: r.comment ?? undefined,
        status: r.status as PaymentReceiptSubmission['status'],
        createdAt: toIsoString(r.createdAt),
        reviewedAt: toOptionalIsoString(r.reviewedAt),
      }));

      const notifications: AppNotification[] = notifRows.map((n) => ({
        id: n.id,
        targetRole: n.targetRole as AppNotification['targetRole'],
        targetMasterId: n.targetMasterId ?? undefined,
        orderId: n.orderId ?? undefined,
        kind: (n.kind as AppNotificationKind) || 'system',
        senderName: n.senderName ?? undefined,
        title: n.title,
        message: n.message,
        isRead: Boolean(n.isRead),
        createdAt: toIsoString(n.createdAt),
      }));

      const integrations: MasterIntegration[] = integrationRows.map((i) => ({
        masterId: i.masterId,
        avitoUserId: i.avitoUserId ?? undefined,
        mode: (i.mode as AvitoIntegrationMode) ?? 'manual_phrase',
        triggerPhrase: i.triggerPhrase ?? 'передам напарнику, #биржа',
        autoReplyText: i.autoReplyText ?? '',
        isActive: Boolean(i.isActive),
        updatedAt: toIsoString(i.updatedAt),
      }));

      res.json({
        configured: true,
        bonusSettingsPersisted: p2pOffsetMeta.persisted,
        snapshot: {
          settings,
          priceList: mappedPrices,
          masters,
          admins,
          orders: activeOrders,
          trashedOrders,
          transactions,
          paymentReceipts: mappedReceipts,
          notifications,
          integrations,
          payoutRequests,
          clientPayoutProfiles: enrichClientPayoutProfilesFromProfiles(
            clientPayoutProfiles,
            workingProfiles,
            referralMetaMap
          ),
        },
      });
    } catch (error) {
      console.error('Error in GET /api/db/bootstrap:', error);
      res.status(500).json({
        configured: isCloudSqlConfigured(),
        error: error instanceof Error ? error.message : 'Ошибка загрузки данных',
      });
    }
  });

  app.post('/api/db/reset-demo', async (_req: Request, res: Response) => {
    try {
      const removed = await clearDemoDataFromCloudSql();
      res.json({ ok: true, removed });
    } catch (error) {
      console.error('Error in POST /api/db/reset-demo:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Ошибка сброса демо-данных' });
    }
  });

  app.post('/api/db/seed-demo', async (_req: Request, res: Response) => {
    if (!isServerDemoModeEnabled()) {
      res.status(403).json({
        error: 'Демо-режим отключён. Установите ENABLE_DEMO_MODE=true на сервере для явного заполнения демо-данными.',
      });
      return;
    }
    try {
      await seedDemoIntoCloudSql(true);
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/db/seed-demo:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Ошибка включения демо-данных' });
    }
  });

  app.patch('/api/db/settings', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const body = (req.body || {}) as Partial<GlobalSettings>;
      const current = await fetchGlobalSettingsFromDb();
      const autoDeleteSlice = normalizeOrderAutoDeleteSettings(body, current);
      const merged: GlobalSettings = {
        p2pRewardEnabled: typeof body.p2pRewardEnabled === 'boolean' ? body.p2pRewardEnabled : current.p2pRewardEnabled,
        p2pRewardPercent:
          body.p2pRewardPercent !== undefined ? Math.max(0, Number(body.p2pRewardPercent)) : current.p2pRewardPercent,
        p2pFixedBonus:
          body.p2pFixedBonus !== undefined ? Math.max(0, Number(body.p2pFixedBonus)) : current.p2pFixedBonus,
        platformFeePercent:
          body.platformFeePercent !== undefined ? Math.max(0, Number(body.platformFeePercent)) : current.platformFeePercent,
        maxDebtLimit:
          body.maxDebtLimit !== undefined ? Math.max(0, Number(body.maxDebtLimit)) : current.maxDebtLimit,
        debtGraceHours:
          body.debtGraceHours !== undefined ? Math.max(0, Math.round(Number(body.debtGraceHours))) : current.debtGraceHours,
        platformSbpPhone: body.platformSbpPhone !== undefined ? String(body.platformSbpPhone).trim() : current.platformSbpPhone,
        platformSbpBankName: body.platformSbpBankName !== undefined ? String(body.platformSbpBankName).trim() : current.platformSbpBankName,
        min_payout_amount:
          body.min_payout_amount !== undefined
            ? normalizeMinPayoutAmount(
                body.min_payout_amount,
                current.min_payout_amount ?? DEFAULT_MIN_PAYOUT_AMOUNT
              )
            : normalizeMinPayoutAmount(current.min_payout_amount, DEFAULT_MIN_PAYOUT_AMOUNT),
        referrer_order_percent:
          body.referrer_order_percent !== undefined
            ? normalizeReferrerOrderPercent(
                body.referrer_order_percent,
                current.referrer_order_percent ?? DEFAULT_REFERRER_ORDER_PERCENT
              )
            : normalizeReferrerOrderPercent(
                current.referrer_order_percent,
                DEFAULT_REFERRER_ORDER_PERCENT
              ),
        referrer_bonus_enabled:
          typeof body.referrer_bonus_enabled === 'boolean'
            ? body.referrer_bonus_enabled
            : isReferrerBonusEnabled(current),
        ...autoDeleteSlice,
      };

      await db
        .insert(appSettings)
        .values({
          id: 1,
          referralPercentEnabled: merged.p2pRewardEnabled,
          referralPercent: merged.p2pRewardPercent,
          fixedLeadBonus: merged.p2pFixedBonus,
          platformFeePercent: merged.platformFeePercent,
          maxDebtLimit: merged.maxDebtLimit,
          debtGraceHours: merged.debtGraceHours,
          urgentOrderAutoDeleteEnabled: merged.urgentOrderAutoDeleteEnabled,
          urgentOrderAutoDeleteDays: merged.urgentOrderAutoDeleteDays,
          plannedOrderAutoDeleteEnabled: merged.plannedOrderAutoDeleteEnabled,
          plannedOrderAutoDeleteDays: merged.plannedOrderAutoDeleteDays,
          orderTrashAutoDeleteEnabled: merged.orderTrashAutoDeleteEnabled,
          orderTrashRetentionDays: merged.orderTrashRetentionDays,
          platformSbpPhone: merged.platformSbpPhone || '+7 (999) 777-55-33',
          platformSbpBankName: merged.platformSbpBankName || 'Сбербанк',
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: appSettings.id,
          set: {
            referralPercentEnabled: merged.p2pRewardEnabled,
            referralPercent: merged.p2pRewardPercent,
            fixedLeadBonus: merged.p2pFixedBonus,
            platformFeePercent: merged.platformFeePercent,
            maxDebtLimit: merged.maxDebtLimit,
            debtGraceHours: merged.debtGraceHours,
            urgentOrderAutoDeleteEnabled: merged.urgentOrderAutoDeleteEnabled,
            urgentOrderAutoDeleteDays: merged.urgentOrderAutoDeleteDays,
            plannedOrderAutoDeleteEnabled: merged.plannedOrderAutoDeleteEnabled,
            plannedOrderAutoDeleteDays: merged.plannedOrderAutoDeleteDays,
            orderTrashAutoDeleteEnabled: merged.orderTrashAutoDeleteEnabled,
            orderTrashRetentionDays: merged.orderTrashRetentionDays,
            platformSbpPhone: merged.platformSbpPhone || '+7 (999) 777-55-33',
            platformSbpBankName: merged.platformSbpBankName || 'Сбербанк',
            updatedAt: new Date(),
          },
        });

      const extPatch: Partial<P2pOffsetSettingsSlice> = {};
      if (body.min_payout_amount !== undefined) {
        extPatch.min_payout_amount = merged.min_payout_amount;
      }
      if (body.referrer_order_percent !== undefined) {
        extPatch.referrer_order_percent = merged.referrer_order_percent;
      }
      if (typeof body.referrer_bonus_enabled === 'boolean') {
        extPatch.referrer_bonus_enabled = merged.referrer_bonus_enabled;
      }
      if (Object.keys(extPatch).length > 0) {
        const persisted = await persistP2pOffsetSettingsSafe(extPatch);
        merged.min_payout_amount = persisted.min_payout_amount;
        merged.referrer_order_percent = persisted.referrer_order_percent;
        merged.referrer_bonus_enabled = persisted.referrer_bonus_enabled;
      }

      const purged = await purgeExpiredOrdersInDb();
      res.json({ settings: merged, purged });
    } catch (error) {
      console.error('Error in PATCH /api/db/settings:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Ошибка обновления настроек' });
    }
  });

  app.post('/api/db/orders/purge-expired', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedAdmin(req, res);
      if (!caller) return;
      const purged = await purgeExpiredOrdersInDb();
      res.json({ ok: true, ...purged });
    } catch (error) {
      console.error('Error in POST /api/db/orders/purge-expired:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Ошибка автоудаления заказов' });
    }
  });

  app.post('/api/db/orders/trash/empty', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const trashedRows = await db
        .select({ id: orders.id })
        .from(orders)
        .where(isNotNull(orders.deletedAt));

      if (trashedRows.length === 0) {
        res.json({ ok: true, deletedOrderIds: [], deletedCount: 0 });
        return;
      }

      const ids = trashedRows.map((o) => o.id);
      await db.transaction(async (tx) => {
        await tx
          .update(transactionsLedger)
          .set({ orderId: null })
          .where(inArray(transactionsLedger.orderId, ids));
        await tx.delete(appNotifications).where(inArray(appNotifications.orderId, ids));
        await tx.delete(orders).where(inArray(orders.id, ids));
      });

      res.json({ ok: true, deletedOrderIds: ids, deletedCount: ids.length });
    } catch (error) {
      console.error('Error in POST /api/db/orders/trash/empty:', error);
      res.status(500).json({ error: 'Ошибка очистки корзины заказов' });
    }
  });

  app.post('/api/db/orders/:id/trash', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const orderId = String(req.params.id || '');
      if (!isUuid(orderId)) {
        res.status(400).json({ error: 'Некорректный ID заказа' });
        return;
      }

      const [updated] = await db
        .update(orders)
        .set({
          deletedAt: new Date(),
          deletedReason: 'manual_admin',
        })
        .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Активный заказ не найден' });
        return;
      }

      const profileRows = await db.select().from(profiles);
      const profileMap = new Map(profileRows.map((p) => [p.id, p]));
      res.json({ ok: true, order: mapOrderRow(updated, profileMap, true) });
    } catch (error) {
      console.error('Error in POST /api/db/orders/:id/trash:', error);
      res.status(500).json({ error: 'Ошибка перемещения заказа в корзину' });
    }
  });

  app.post('/api/db/orders/:id/restore', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const orderId = String(req.params.id || '');
      if (!isUuid(orderId)) {
        res.status(400).json({ error: 'Некорректный ID заказа' });
        return;
      }

      const [updated] = await db
        .update(orders)
        .set({
          deletedAt: null,
          deletedReason: null,
          restoredAt: new Date(),
        })
        .where(and(eq(orders.id, orderId), isNotNull(orders.deletedAt)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Заказ в корзине не найден' });
        return;
      }

      const profileRows = await db.select().from(profiles);
      const profileMap = new Map(profileRows.map((p) => [p.id, p]));
      res.json({ ok: true, order: mapOrderRow(updated, profileMap, true) });
    } catch (error) {
      console.error('Error in POST /api/db/orders/:id/restore:', error);
      res.status(500).json({ error: 'Ошибка восстановления заказа из корзины' });
    }
  });

  app.delete('/api/db/orders/:id', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const orderId = String(req.params.id || '');
      if (!isUuid(orderId)) {
        res.status(400).json({ error: 'Некорректный ID заказа' });
        return;
      }

      const deletedRow = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: orders.id })
          .from(orders)
          .where(and(eq(orders.id, orderId), isNotNull(orders.deletedAt)))
          .limit(1);
        if (!existing) return null;

        await tx
          .update(transactionsLedger)
          .set({ orderId: null })
          .where(eq(transactionsLedger.orderId, orderId));
        await tx.delete(appNotifications).where(eq(appNotifications.orderId, orderId));
        const [removed] = await tx.delete(orders).where(eq(orders.id, orderId)).returning();
        return removed ?? null;
      });

      if (!deletedRow) {
        res.status(404).json({ error: 'Заказ в корзине не найден' });
        return;
      }

      res.json({ ok: true, deletedOrderId: orderId });
    } catch (error) {
      console.error('Error in DELETE /api/db/orders/:id:', error);
      res.status(500).json({ error: 'Ошибка окончательного удаления заказа' });
    }
  });

  app.post('/api/db/price-list', async (req: Request, res: Response) => {
    try {
      const body = req.body as Omit<PriceItem, 'id'>;
      if (!body?.title?.trim()) {
        res.status(400).json({ error: 'Укажите название услуги' });
        return;
      }

      const [data] = await db
        .insert(priceList)
        .values({
          category: body.category || 'Смесители и раковины',
          title: body.title.trim(),
          basePrice: Math.max(0, Math.round(Number(body.basePrice) || 0)),
          unit: body.unit?.trim() || 'шт.',
          estimatedMinutes: Math.max(15, Math.round(Number(body.estimatedMinutes) || 60)),
          isActive: body.active !== false,
        })
        .returning();

      res.json({
        item: {
          id: data.id,
          title: data.title,
          category: data.category as ServiceCategory,
          basePrice: Number(data.basePrice),
          unit: data.unit ?? 'шт.',
          estimatedMinutes: Number(data.estimatedMinutes ?? 60),
          active: Boolean(data.isActive),
        },
      });
    } catch (error) {
      console.error('Error in POST /api/db/price-list:', error);
      res.status(500).json({ error: 'Ошибка добавления услуги' });
    }
  });

  app.patch('/api/db/price-list/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '');
      if (!isUuid(id)) {
        res.status(400).json({ error: 'Некорректный ID позиции прайса' });
        return;
      }
      const patch = req.body as Partial<PriceItem>;
      const payload: Partial<typeof priceList.$inferInsert> = {};
      if (patch.title !== undefined) payload.title = patch.title.trim();
      if (patch.category !== undefined) payload.category = patch.category;
      if (patch.basePrice !== undefined) payload.basePrice = Math.max(0, Math.round(Number(patch.basePrice)));
      if (patch.unit !== undefined) payload.unit = patch.unit.trim();
      if (patch.estimatedMinutes !== undefined) payload.estimatedMinutes = Math.round(Number(patch.estimatedMinutes));
      if (patch.active !== undefined) payload.isActive = Boolean(patch.active);

      if (Object.keys(payload).length > 0) {
        await db.update(priceList).set(payload).where(eq(priceList.id, id));
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in PATCH /api/db/price-list/:id:', error);
      res.status(500).json({ error: 'Ошибка обновления позиции прайса' });
    }
  });

  app.delete('/api/db/price-list/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || '');
      if (!isUuid(id)) {
        res.status(400).json({ error: 'Некорректный ID позиции прайса' });
        return;
      }
      await db.delete(priceList).where(eq(priceList.id, id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in DELETE /api/db/price-list/:id:', error);
      res.status(500).json({ error: 'Ошибка удаления позиции прайса' });
    }
  });

  app.post('/api/db/masters/register', async (req: Request, res: Response) => {
    try {
      const { fullName, phone, email, city, inviteCode, refCode } = req.body as {
        fullName?: string;
        phone?: string;
        email?: string;
        city?: string;
        inviteCode?: string;
        refCode?: string;
      };

      const cleanName = String(fullName || '').trim();
      const cleanPhone = String(phone || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanCity = normalizeCity(city);
      const cleanCode = normalizeReferralCode(inviteCode);
      const cleanRef = normalizeReferralCode(refCode);
      const cleanPhoneDigits = normalizePhoneDigits(cleanPhone);

      if (cleanName.length < 3) {
        res.status(400).json({ error: 'Введите ФИО мастера (минимум 3 символа)' });
        return;
      }
      if (cleanPhoneDigits.length < 10) {
        res.status(400).json({ error: 'Укажите корректный номер телефона' });
        return;
      }
      const isPrimarySuperadmin = cleanEmail === PRIMARY_SUPERADMIN_EMAIL;
      let existingSeededSuperadmin: ProfileRow | null = null;
      if (cleanEmail.length > 0) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          res.status(400).json({ error: 'Укажите корректный email' });
          return;
        }
        const [existingByEmail] = await db
          .select()
          .from(profiles)
          .where(and(ilike(profiles.email, cleanEmail), inArray(profiles.role, ['master', 'admin'])))
          .limit(1);
        if (existingByEmail) {
          if (isPrimarySuperadmin && existingByEmail.inviteCode === 'UCHIN-77') {
            existingSeededSuperadmin = existingByEmail;
          } else {
            res.status(400).json({ error: 'Мастер с таким email уже зарегистрирован' });
            return;
          }
        }
      }

      const isSelfInviteProfile = (candidate: ProfileRow): boolean => {
        if (existingSeededSuperadmin && candidate.id === existingSeededSuperadmin.id) return true;
        if (cleanEmail && candidate.email?.trim().toLowerCase() === cleanEmail) return true;
        const candDigits = normalizePhoneDigits(candidate.phone);
        return candDigits.length >= 10 && cleanPhoneDigits.length >= 10 && candDigits === cleanPhoneDigits;
      };

      let inviter: ProfileRow | null = null;
      const codeToCheck = cleanCode || cleanRef;
      if (codeToCheck) {
        let [found] = await db
          .select()
          .from(profiles)
          .where(and(ilike(profiles.inviteCode, codeToCheck), inArray(profiles.role, ['master', 'admin', 'client'])))
          .limit(1);

        if (!found) {
          const clientPayouts = await fetchClientPayoutProfilesSafe();
          const matchedCp = clientPayouts.find(
            (cp) => normalizeReferralCode(cp.invite_code) === codeToCheck
          );
          if (matchedCp && matchedCp.id && isUuid(matchedCp.id)) {
            const [cpProfileRow] = await db
              .select()
              .from(profiles)
              .where(eq(profiles.id, matchedCp.id))
              .limit(1);
            if (cpProfileRow) {
              found = cpProfileRow;
            }
          }
        }

        if (!found) {
          res.status(400).json({ error: 'Инвайт-код не найден' });
          return;
        }
        if (isSelfInviteProfile(found)) {
          res.status(400).json({ error: 'Нельзя использовать собственный инвайт-код' });
          return;
        }
        inviter = found;
      }

      const effectiveRefCode = inviter
        ? cleanCode || cleanRef || normalizeReferralCode(inviter.inviteCode)
        : null;

      let created: ProfileRow;
      let isNewlyInserted = false;
      if (existingSeededSuperadmin) {
        const [updated] = await db
          .update(profiles)
          .set({
            fullName: cleanName,
            phone: cleanPhone,
            city: cleanCity,
            email: cleanEmail,
            isAdmin: true,
            adminLevel: 'superadmin',
            adminAssignedAt: existingSeededSuperadmin.adminAssignedAt ?? new Date(),
          })
          .where(eq(profiles.id, existingSeededSuperadmin.id))
          .returning();
        created = updated;
      } else {
        const prefix = cleanName.replace(/[^a-zA-Zа-яА-ЯёЁ]/g, '').slice(0, 4).toUpperCase() || 'MAST';
        const newCode = `${prefix}-${Math.floor(10 + Math.random() * 89)}`;

        const [inserted] = await db
          .insert(profiles)
          .values({
            role: 'master',
            fullName: cleanName,
            email: cleanEmail || null,
            phone: cleanPhone,
            city: cleanCity,
            rating: 0,
            ratingScore: 0,
            reviewsCount: 0,
            inviteCode: newCode,
            invitedBy: inviter ? inviter.id : null,
            verifiedByInvite: Boolean(inviter),
            isBlocked: false,
            debtBalance: 0,
            earnedReferralBalance: 0,
            isAdmin: isPrimarySuperadmin,
            adminLevel: isPrimarySuperadmin ? 'superadmin' : 'moderator',
            adminAssignedAt: isPrimarySuperadmin ? new Date() : null,
          })
          .returning();
        created = inserted;
        isNewlyInserted = true;
      }

      const extensionsMapAfter = await readProfileExtensionsMapSafe();
      const profileMap = new Map<string, ProfileRow>();
      if (inviter) profileMap.set(inviter.id, inviter);
      profileMap.set(created.id, created);

      const newTransactions: Transaction[] = [];
      if (inviter && isNewlyInserted) {
        const inviterIsMaster = inviter.role === 'master' || inviter.role === 'admin';
        if (inviterIsMaster) {
          const inviterBase = mapProfileRowToMaster(inviter, profileMap, extensionsMapAfter);
          const inviterRewarded = applyMasterXpEvent(inviterBase, {
            delta: 5,
            reason: `Друг ${cleanName} зарегистрировался по вашему инвайт-коду`,
            category: 'invite_registered',
          }).updatedMaster;
          await db
            .update(profiles)
            .set({ ratingScore: getMasterXp(inviterRewarded) })
            .where(eq(profiles.id, inviter.id));
          await persistMasterGamificationSafe(inviterRewarded);
        }

        const createdBase = mapProfileRowToMaster(created, profileMap, extensionsMapAfter);
        const createdRewarded = applyMasterXpEvent(createdBase, {
          delta: 5,
          reason: `Регистрация по инвайт-коду от ${inviter.fullName}`,
          category: 'invite_registered',
        }).updatedMaster;
        created = (
          await db
            .update(profiles)
            .set({ ratingScore: getMasterXp(createdRewarded) })
            .where(eq(profiles.id, created.id))
            .returning()
        )[0] ?? created;
        await persistMasterGamificationSafe(createdRewarded);

        extensionsMapAfter.set(created.id, {
          ...(extensionsMapAfter.get(created.id) ?? {}),
          gamification: {
            xp: createdRewarded.xp,
            league: createdRewarded.league,
            boosters: createdRewarded.boosters,
            xp_history: createdRewarded.xp_history,
            rating_count: 0,
          },
        });

        await persistReferralAttributionSafe({
          childId: created.id,
          inviterId: inviter.id,
          childRole: 'master',
          effectiveRefCode,
        });

        const txRowsToInsert: Array<typeof transactionsLedger.$inferInsert> = [
          {
            debtorMasterId: created.id,
            creditorMasterId: created.id,
            type: 'invite_bonus',
            amount: 5,
            status: 'paid',
            description: `+5 баллов за регистрацию по инвайту от ${inviter.fullName}`,
          },
        ];
        if (inviterIsMaster) {
          txRowsToInsert.unshift({
            debtorMasterId: inviter.id,
            creditorMasterId: inviter.id,
            type: 'invite_bonus',
            amount: 5,
            status: 'paid',
            description: `+5 баллов за приглашение мастера (${cleanName})`,
          });
        }
        const insertedTx = await db
          .insert(transactionsLedger)
          .values(txRowsToInsert)
          .returning();

        for (const tx of insertedTx) {
          newTransactions.push({
            id: tx.id,
            masterId: tx.debtorMasterId,
            type: 'invite_bonus',
            amount: Number(tx.amount),
            status: 'paid',
            description: tx.description,
            createdAt: toIsoString(tx.createdAt),
          });
        }
      } else if (isNewlyInserted) {
        const createdFresh = mapProfileRowToMaster(created, profileMap, extensionsMapAfter);
        await persistMasterGamificationSafe(createdFresh);
      }

      const createdReferralMetaMap = new Map<string, ReferralMeta>();
      if (inviter && isNewlyInserted) {
        createdReferralMetaMap.set(created.id, {
          invitedByMasterId: inviter.id,
          invitedByCode: effectiveRefCode,
          invitedClientsCount: 0,
          invitedMastersCount: 0,
        });
      }

      res.json({
        master: mapProfileRowToMaster(
          created,
          profileMap,
          extensionsMapAfter,
          undefined,
          createdReferralMetaMap
        ),
        newTransactions,
        referralAttributed: Boolean(inviter && isNewlyInserted),
      });
    } catch (error) {
      console.error('Error in POST /api/db/masters/register:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Ошибка регистрации мастера' });
    }
  });

  const phoneEmailRateMap = new Map<string, number[]>();

  const resolveSafeOriginForEmailLink = (req: Request): string => {
    const envAppUrl = String(process.env.APP_URL || '').trim();
    if (envAppUrl) {
      try {
        const parsed = new URL(envAppUrl);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          return parsed.origin;
        }
      } catch {
        // ignore invalid APP_URL
      }
    }
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim();
    if (/^[a-z0-9.-]+(:\d+)?$/i.test(rawHost)) {
      const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const proto = rawProto === 'https' ? 'https' : 'http';
      return `${proto}://${rawHost}`;
    }
    return 'http://localhost:3000';
  };

  app.post('/api/db/auth/login', (_req: Request, res: Response) => {
    res.status(403).json({
      ok: false,
      error:
        'Для входа по номеру телефона требуется подтверждение одноразовым паролем-ссылкой на привязанную электронную почту.',
    });
  });

  app.post('/api/db/auth/phone-email-link', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { phone?: string; role?: string };
      const targetRole = body.role === 'client' || body.role === 'master' ? body.role : null;
      if (!targetRole) {
        res.status(400).json({
          ok: false,
          error: 'Укажите корректную роль для входа (client или master).',
        });
        return;
      }

      const digits = normalizePhoneDigits(String(body.phone || ''));
      if (digits.length < 10) {
        res.status(400).json({
          ok: false,
          error: 'Введите корректный номер телефона (минимум 10 цифр).',
        });
        return;
      }

      const clientIp = String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
      const rateKey = `${clientIp}:${digits}`;
      const nowMs = Date.now();
      const recentAttempts = (phoneEmailRateMap.get(rateKey) ?? []).filter(
        (ts) => nowMs - ts < 60_000
      );
      if (recentAttempts.length >= 5) {
        res.status(429).json({
          ok: false,
          error: 'Слишком много запросов на отправку письма. Подождите минуту и повторите.',
        });
        return;
      }
      recentAttempts.push(nowMs);
      phoneEmailRateMap.set(rateKey, recentAttempts);

      const allProfiles = await db.select().from(profiles);
      const matchedMasters = allProfiles.filter(
        (p) =>
          (p.role === 'master' || p.role === 'admin' || p.isAdmin) &&
          normalizePhoneDigits(p.phone) === digits
      );
      const matchedClients = allProfiles.filter(
        (p) => p.role === 'client' && normalizePhoneDigits(p.phone) === digits
      );

      const orderedProfiles =
        targetRole === 'master'
          ? [...matchedMasters, ...matchedClients]
          : [...matchedClients, ...matchedMasters];

      if (orderedProfiles.length === 0) {
        const allOrders = await db
          .select({
            id: orders.id,
            clientPhone: orders.clientPhone,
            deletedAt: orders.deletedAt,
          })
          .from(orders)
          .where(isNull(orders.deletedAt))
          .orderBy(desc(orders.createdAt));
        const matchedOrder = allOrders.find(
          (o) => normalizePhoneDigits(o.clientPhone) === digits
        );
        if (matchedOrder) {
          res.status(400).json({
            ok: false,
            error:
              'По этому номеру уже есть заявка, но к нему ещё не привязана электронная почта. Зарегистрируйтесь во вкладке «Регистрация» или войдите через Google с этим номером, чтобы увидеть заявку и PIN-код.',
          });
          return;
        }
        res.status(404).json({
          ok: false,
          error:
            'Аккаунт с таким номером телефона не найден. Проверьте номер или зарегистрируйтесь.',
        });
        return;
      }

      const matchedWithEmail = orderedProfiles.find((p) =>
        isValidEmailAddress(String(p.email || ''))
      );
      const cleanEmail = String(matchedWithEmail?.email || '')
        .trim()
        .toLowerCase();

      if (!isValidEmailAddress(cleanEmail)) {
        res.status(400).json({
          ok: false,
          error:
            'К этому номеру телефона ещё не привязана электронная почта. Войдите через Google или зарегистрируйтесь по Email.',
        });
        return;
      }

      const apiKey = String(firebaseConfig.apiKey || '').trim();
      if (!apiKey) {
        res.status(500).json({
          ok: false,
          error: 'Не настроен ключ Firebase для отправки письма подтверждения.',
        });
        return;
      }

      const safeOrigin = resolveSafeOriginForEmailLink(req);
      const continueUrl = `${safeOrigin}/?emailRole=${targetRole}`;

      const fbRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(
          apiKey
        )}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-Locale': 'ru',
          },
          body: JSON.stringify({
            requestType: 'EMAIL_SIGNIN',
            email: cleanEmail,
            continueUrl,
            canHandleCodeInApp: true,
          }),
        }
      );

      if (!fbRes.ok) {
        const errPayload = (await fbRes.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        const fbCode = String(errPayload?.error?.message || '');
        const mapped = mapFirebaseAuthError(fbCode, 'email_link');
        res.status(400).json({ ok: false, error: mapped });
        return;
      }

      res.json({
        ok: true,
        role: targetRole,
        maskedEmail: maskEmailAddress(cleanEmail),
      });
    } catch (error) {
      console.error('Error in POST /api/db/auth/phone-email-link:', error);
      res.status(500).json({
        ok: false,
        error: 'Не удалось отправить пароль-ссылку на привязанную почту.',
      });
    }
  });

  const handleFirebaseTokenAuth = async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      const bearerToken =
        authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const body = (req.body || {}) as {
        idToken?: string;
        role?: string;
        refCode?: string;
        completion?: {
          fullName?: string;
          phone?: string;
          city?: string;
          inviteCode?: string;
        };
      };

      const idToken = String(bearerToken || body.idToken || '').trim();
      if (!idToken) {
        res.status(401).json({
          ok: false,
          error: 'Отсутствует токен авторизации Firebase.',
        });
        return;
      }

      const targetRole = body.role === 'client' || body.role === 'master' ? body.role : null;
      if (!targetRole) {
        res.status(400).json({
          ok: false,
          error: 'Укажите корректную роль для входа (client или master).',
        });
        return;
      }

      let decoded;
      try {
        decoded = await adminAuth.verifyIdToken(idToken);
      } catch {
        res.status(401).json({
          ok: false,
          error: 'Недействительный или просроченный токен Firebase. Повторите вход.',
        });
        return;
      }

      const normalizedClaims = normalizeGoogleUserClaims({
        uid: decoded.uid,
        email: decoded.email,
        emailVerified: decoded.email_verified,
        displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
        phoneNumber: typeof decoded.phone_number === 'string' ? decoded.phone_number : undefined,
      });

      if (!normalizedClaims.ok) {
        res.status(400).json({ ok: false, error: normalizedClaims.error });
        return;
      }

      const { email: cleanEmail, displayName, phone: googlePhone } = normalizedClaims.claims;

      try {
        await getOrCreateUser(decoded.uid, cleanEmail);
      } catch (syncErr) {
        console.warn(
          'Optional users table sync skipped in Firebase auth:',
          syncErr instanceof Error ? syncErr.message : String(syncErr)
        );
      }

      const [allProfiles, extensionsMap] = await Promise.all([
        db.select().from(profiles),
        readProfileExtensionsMapSafe(),
      ]);
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const referralMetaMap = await readReferralMetaMapSafe(extensionsMap);
      const referralsByMasterMap = buildReferralsByMasterMap(allProfiles, referralMetaMap);
      const isPrimarySuperadmin = cleanEmail === PRIMARY_SUPERADMIN_EMAIL;
      const bodyRefCode = normalizeReferralCode(body.refCode);

      if (targetRole === 'master') {
        let matchedMasterOrAdmin = allProfiles.find(
          (p) =>
            (p.role === 'master' || p.role === 'admin' || p.isAdmin) &&
            p.email?.trim().toLowerCase() === cleanEmail
        );
        if (!matchedMasterOrAdmin && isPrimarySuperadmin) {
          matchedMasterOrAdmin = allProfiles.find(
            (p) => p.isAdmin || p.inviteCode?.toUpperCase() === 'UCHIN-77'
          );
        }

        if (matchedMasterOrAdmin) {
          const isAdminFlag = Boolean(
            matchedMasterOrAdmin.isAdmin ||
              matchedMasterOrAdmin.role === 'admin' ||
              isPrimarySuperadmin
          );
          res.json({
            ok: true,
            status: 'authenticated',
            accountType: matchedMasterOrAdmin.role === 'master' ? 'master' : 'admin',
            isAdmin: isAdminFlag,
            master:
              matchedMasterOrAdmin.role === 'master'
                ? mapProfileRowToMaster(
                    matchedMasterOrAdmin,
                    profileMap,
                    extensionsMap,
                    referralsByMasterMap,
                    referralMetaMap
                  )
                : undefined,
            admin: isAdminFlag ? mapProfileRowToAdmin(matchedMasterOrAdmin, profileMap) : undefined,
            email: cleanEmail,
            isNewRegistration: false,
            referralAttributed: false,
          });
          return;
        }

        const existingClient = allProfiles.find(
          (p) => p.role === 'client' && p.email?.trim().toLowerCase() === cleanEmail
        );
        const prefillPhone = googlePhone || existingClient?.phone || '';
        const prefillCity = existingClient?.city ? normalizeCity(existingClient.city) : '';

        if (!body.completion) {
          res.json({
            ok: true,
            status: 'needs_completion',
            role: 'master',
            prefill: {
              fullName: displayName,
              email: cleanEmail,
              phone: prefillPhone,
              city: prefillCity,
            },
          });
          return;
        }

        const cleanName = String(body.completion.fullName || displayName || '').trim();
        const cleanPhone = String(body.completion.phone || prefillPhone || '').trim();
        const cleanCityInput = normalizeOptionalCity(body.completion.city || prefillCity);
        const cleanCode = normalizeReferralCode(body.completion.inviteCode);

        if (!cleanCityInput) {
          res.status(400).json({ ok: false, error: 'Выберите или введите город работы' });
          return;
        }
        const cleanCity = normalizeCity(cleanCityInput);

        if (cleanName.length < 3) {
          res.status(400).json({ ok: false, error: 'Введите ФИО мастера (минимум 3 символа)' });
          return;
        }
        const cleanPhoneDigits = normalizePhoneDigits(cleanPhone);
        if (cleanPhoneDigits.length < 10) {
          res.status(400).json({ ok: false, error: 'Укажите корректный номер телефона (минимум 10 цифр)' });
          return;
        }
        const duplicatePhone = allProfiles.some(
          (p) =>
            (p.role === 'master' || p.role === 'admin') &&
            normalizePhoneDigits(p.phone) === cleanPhoneDigits
        );
        if (duplicatePhone) {
          res.status(400).json({
            ok: false,
            error: 'Мастер с таким номером телефона уже зарегистрирован. Выполните вход по телефону или email.',
          });
          return;
        }

        const isSelfMasterInvite = (candidate: ProfileRow): boolean => {
          if (cleanEmail && candidate.email?.trim().toLowerCase() === cleanEmail) return true;
          const candDigits = normalizePhoneDigits(candidate.phone);
          return candDigits.length >= 10 && cleanPhoneDigits.length >= 10 && candDigits === cleanPhoneDigits;
        };

        let inviter: ProfileRow | null = null;
        if (cleanCode) {
          const found = allProfiles.find(
            (p) =>
              p.inviteCode.toUpperCase() === cleanCode &&
              (p.role === 'master' || p.role === 'admin' || p.role === 'client')
          );
          if (!found) {
            res.status(400).json({ ok: false, error: 'Инвайт-код не найден' });
            return;
          }
          if (isSelfMasterInvite(found)) {
            res.status(400).json({ ok: false, error: 'Нельзя использовать собственный инвайт-код' });
            return;
          }
          inviter = found;
        } else if (bodyRefCode) {
          const found = allProfiles.find(
            (p) =>
              p.inviteCode.toUpperCase() === bodyRefCode &&
              (p.role === 'master' || p.role === 'admin' || p.role === 'client')
          );
          if (found && !isSelfMasterInvite(found)) {
            inviter = found;
          }
        }

        const effectiveRefCode = inviter
          ? cleanCode || bodyRefCode || normalizeReferralCode(inviter.inviteCode)
          : null;

        const prefix = cleanName.replace(/[^a-zA-Zа-яА-ЯёЁ]/g, '').slice(0, 4).toUpperCase() || 'MAST';
        const newCode = `${prefix}-${Math.floor(10 + Math.random() * 89)}`;

        const [insertedMaster] = await db
          .insert(profiles)
          .values({
            role: 'master',
            fullName: cleanName,
            email: cleanEmail,
            phone: cleanPhone,
            city: cleanCity,
            rating: 0,
            ratingScore: 0,
            reviewsCount: 0,
            inviteCode: newCode,
            invitedBy: inviter ? inviter.id : null,
            verifiedByInvite: Boolean(inviter),
            isBlocked: false,
            debtBalance: 0,
            earnedReferralBalance: 0,
            isAdmin: isPrimarySuperadmin,
            adminLevel: isPrimarySuperadmin ? 'superadmin' : 'moderator',
            adminAssignedAt: isPrimarySuperadmin ? new Date() : null,
          })
          .returning();

        let created = insertedMaster;
        if (inviter) profileMap.set(inviter.id, inviter);
        profileMap.set(created.id, created);

        const newTransactions: Transaction[] = [];
        if (inviter) {
          const inviterIsMaster = inviter.role === 'master' || inviter.role === 'admin';
          if (inviterIsMaster) {
            const inviterBase = mapProfileRowToMaster(inviter, profileMap, extensionsMap);
            const inviterRewarded = applyMasterXpEvent(inviterBase, {
              delta: 5,
              reason: `Друг ${cleanName} зарегистрировался по вашему инвайт-коду`,
              category: 'invite_registered',
            }).updatedMaster;
            await db
              .update(profiles)
              .set({ ratingScore: getMasterXp(inviterRewarded) })
              .where(eq(profiles.id, inviter.id));
            await persistMasterGamificationSafe(inviterRewarded);
          }

          const createdBase = mapProfileRowToMaster(created, profileMap, extensionsMap);
          const createdRewarded = applyMasterXpEvent(createdBase, {
            delta: 5,
            reason: `Регистрация по инвайт-коду от ${inviter.fullName}`,
            category: 'invite_registered',
          }).updatedMaster;
          created = (
            await db
              .update(profiles)
              .set({ ratingScore: getMasterXp(createdRewarded) })
              .where(eq(profiles.id, created.id))
              .returning()
          )[0] ?? created;
          await persistMasterGamificationSafe(createdRewarded);

          extensionsMap.set(created.id, {
            ...(extensionsMap.get(created.id) ?? {}),
            gamification: {
              xp: createdRewarded.xp,
              league: createdRewarded.league,
              boosters: createdRewarded.boosters,
              xp_history: createdRewarded.xp_history,
              rating_count: 0,
            },
          });

          await persistReferralAttributionSafe({
            childId: created.id,
            inviterId: inviter.id,
            childRole: 'master',
            effectiveRefCode,
          });

          const txRowsToInsert: Array<typeof transactionsLedger.$inferInsert> = [
            {
              debtorMasterId: created.id,
              creditorMasterId: created.id,
              type: 'invite_bonus',
              amount: 5,
              status: 'paid',
              description: `+5 баллов за регистрацию по инвайту от ${inviter.fullName}`,
            },
          ];
          if (inviterIsMaster) {
            txRowsToInsert.unshift({
              debtorMasterId: inviter.id,
              creditorMasterId: inviter.id,
              type: 'invite_bonus',
              amount: 5,
              status: 'paid',
              description: `+5 баллов за приглашение мастера (${cleanName})`,
            });
          }
          const insertedTx = await db
            .insert(transactionsLedger)
            .values(txRowsToInsert)
            .returning();

          for (const tx of insertedTx) {
            newTransactions.push({
              id: tx.id,
              masterId: tx.debtorMasterId,
              type: 'invite_bonus',
              amount: Number(tx.amount),
              status: 'paid',
              description: tx.description,
              createdAt: toIsoString(tx.createdAt),
            });
          }
        } else {
          await persistMasterGamificationSafe(mapProfileRowToMaster(created, profileMap, extensionsMap));
        }

        if (inviter) profileMap.set(inviter.id, inviter);
        profileMap.set(created.id, created);

        if (inviter) {
          referralMetaMap.set(created.id, {
            invitedByMasterId: inviter.id,
            invitedByCode: effectiveRefCode,
            invitedClientsCount: 0,
            invitedMastersCount: 0,
          });
        }

        res.json({
          ok: true,
          status: 'authenticated',
          accountType: 'master',
          isAdmin: isPrimarySuperadmin,
          master: mapProfileRowToMaster(created, profileMap, extensionsMap, undefined, referralMetaMap),
          admin: isPrimarySuperadmin ? mapProfileRowToAdmin(created, profileMap) : undefined,
          email: cleanEmail,
          isNewRegistration: true,
          referralAttributed: Boolean(inviter),
          newTransactions,
        });
        return;
      }

      // Client role via Google / Firebase email link
      const matchedClient = allProfiles.find(
        (p) => p.role === 'client' && p.email?.trim().toLowerCase() === cleanEmail
      );
      const completionPhoneDigits = normalizePhoneDigits(String(body.completion?.phone || ''));
      const matchedClientPhoneDigits = matchedClient ? normalizePhoneDigits(matchedClient.phone) : '';
      if (
        matchedClient &&
        matchedClientPhoneDigits.length >= 10 &&
        (!body.completion ||
          completionPhoneDigits.length < 10 ||
          completionPhoneDigits === matchedClientPhoneDigits)
      ) {
        await linkMatchingOrdersToClientInDb(matchedClient.id, matchedClient.phone);
        res.json({
          ok: true,
          status: 'authenticated',
          accountType: 'client',
          isAdmin: false,
          clientPhone: matchedClient.phone,
          clientCity: normalizeCity(matchedClient.city),
          clientName: matchedClient.fullName,
          email: cleanEmail,
          isNewRegistration: false,
          referralAttributed: false,
        });
        return;
      }

      const matchedMasterOrAdmin = allProfiles.find(
        (p) =>
          (p.role === 'master' || p.role === 'admin' || p.isAdmin) &&
          p.email?.trim().toLowerCase() === cleanEmail
      );
      if (
        matchedMasterOrAdmin &&
        normalizePhoneDigits(matchedMasterOrAdmin.phone).length >= 10 &&
        !body.completion
      ) {
        res.json({
          ok: true,
          status: 'authenticated',
          accountType: 'client',
          isAdmin: false,
          clientPhone: matchedMasterOrAdmin.phone,
          clientCity: normalizeCity(matchedMasterOrAdmin.city),
          clientName: matchedMasterOrAdmin.fullName,
          email: cleanEmail,
          isNewRegistration: false,
          referralAttributed: false,
        });
        return;
      }

      const candidateName = String(body.completion?.fullName || displayName || '').trim();
      const candidatePhone = String(body.completion?.phone || googlePhone || '').trim();
      const prefillClientCity = matchedClient?.city ? normalizeCity(matchedClient.city) : '';
      const candidateCityInput = normalizeOptionalCity(body.completion?.city || prefillClientCity);

      if (!body.completion && normalizePhoneDigits(candidatePhone).length < 10) {
        res.json({
          ok: true,
          status: 'needs_completion',
          role: 'client',
          prefill: {
            fullName: candidateName,
            email: cleanEmail,
            phone: candidatePhone,
            city: prefillClientCity,
          },
        });
        return;
      }

      if (candidateName.length < 2) {
        res.status(400).json({ ok: false, error: 'Укажите ваше имя (минимум 2 символа)' });
        return;
      }
      const candidatePhoneDigits = normalizePhoneDigits(candidatePhone);
      if (candidatePhoneDigits.length < 10) {
        res.status(400).json({ ok: false, error: 'Укажите корректный номер телефона (минимум 10 цифр)' });
        return;
      }
      if (!candidateCityInput) {
        res.status(400).json({ ok: false, error: 'Выберите или введите ваш город' });
        return;
      }
      const candidateCity = normalizeCity(candidateCityInput);

      const duplicateClientByPhone = allProfiles.find(
        (p) => p.role === 'client' && normalizePhoneDigits(p.phone) === candidatePhoneDigits
      );
      const isTrulyNewClient = !matchedClient && !duplicateClientByPhone;
      const clientRefCode = normalizeReferralCode(body.completion?.inviteCode || body.refCode);

      let clientInviter: ProfileRow | null = null;
      if (isTrulyNewClient && clientRefCode) {
        const found = allProfiles.find(
          (p) =>
            p.inviteCode.toUpperCase() === clientRefCode &&
            (p.role === 'master' || p.role === 'admin' || p.role === 'client')
        );
        if (found) {
          const sameEmail = Boolean(cleanEmail && found.email?.trim().toLowerCase() === cleanEmail);
          const foundDigits = normalizePhoneDigits(found.phone);
          const samePhone = foundDigits.length >= 10 && foundDigits === candidatePhoneDigits;
          if (!sameEmail && !samePhone && !matchedMasterOrAdmin) {
            clientInviter = found;
          }
        }
      }
      const effectiveClientRefCode = clientInviter
        ? clientRefCode || normalizeReferralCode(clientInviter.inviteCode)
        : null;

      let clientProfileId: string;
      if (matchedClient) {
        const ensuredInviteCode =
          (matchedClient.inviteCode || '').trim().toUpperCase() ||
          generateClientInviteCode(allProfiles.map((p) => p.inviteCode));
        await db
          .update(profiles)
          .set({
            fullName: candidateName,
            phone: candidatePhone,
            city: candidateCity,
            inviteCode: ensuredInviteCode,
          })
          .where(eq(profiles.id, matchedClient.id));
        clientProfileId = matchedClient.id;
      } else {
        const uniqueClientCode = generateClientInviteCode(allProfiles.map((p) => p.inviteCode));
        const [createdClient] = await db
          .insert(profiles)
          .values({
            role: 'client',
            fullName: candidateName,
            phone: candidatePhone,
            city: candidateCity,
            email: cleanEmail,
            inviteCode: uniqueClientCode,
            invitedBy: clientInviter ? clientInviter.id : null,
            verifiedByInvite: Boolean(clientInviter),
            rating: 0,
            ratingScore: 0,
            reviewsCount: 0,
            isBlocked: false,
            debtBalance: 0,
            earnedReferralBalance: 0,
            isAdmin: false,
            adminLevel: 'moderator',
          })
          .returning();
        clientProfileId = createdClient.id;

        if (clientInviter && isTrulyNewClient) {
          await persistReferralAttributionSafe({
            childId: clientProfileId,
            inviterId: clientInviter.id,
            childRole: 'client',
            effectiveRefCode: effectiveClientRefCode,
          });
          if (clientInviter.role === 'master' || clientInviter.role === 'admin') {
            const inviterBase = mapProfileRowToMaster(clientInviter, profileMap, extensionsMap);
            const inviterRewarded = applyMasterXpEvent(inviterBase, {
              delta: 5,
              reason: `Клиент ${candidateName} зарегистрировался по вашей ссылке`,
              category: 'invite_registered',
            }).updatedMaster;
            await db
              .update(profiles)
              .set({ ratingScore: getMasterXp(inviterRewarded) })
              .where(eq(profiles.id, clientInviter.id));
            await persistMasterGamificationSafe(inviterRewarded);
          }
        }
      }

      await linkMatchingOrdersToClientInDb(clientProfileId, candidatePhone);

      res.json({
        ok: true,
        status: 'authenticated',
        accountType: 'client',
        isAdmin: false,
        clientPhone: candidatePhone,
        clientCity: candidateCity,
        clientName: candidateName,
        email: cleanEmail,
        isNewRegistration: isTrulyNewClient,
        referralAttributed: Boolean(clientInviter && isTrulyNewClient),
      });
    } catch (error) {
      console.error('Error in POST /api/db/auth/firebase:', error);
      res.status(500).json({ ok: false, error: 'Ошибка авторизации Firebase' });
    }
  };

  app.post('/api/db/auth/firebase', handleFirebaseTokenAuth);
  app.post('/api/db/auth/google', handleFirebaseTokenAuth);

  app.post('/api/db/masters/:id/city', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '');
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }
      const { city } = req.body as { city?: string };
      const cleanCity = normalizeCity(city);
      await db.update(profiles).set({ city: cleanCity }).where(eq(profiles.id, masterId));
      res.json({ ok: true, city: cleanCity });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/city:', error);
      res.status(500).json({ error: 'Ошибка обновления города' });
    }
  });

  app.post('/api/db/masters/:id/sbp', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '');
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }
      const { sbpPhone, sbpBankName } = req.body as {
        sbpPhone?: string;
        sbpBankName?: string;
      };
      const cleanPhone = String(sbpPhone ?? '').trim();
      if (cleanPhone && normalizePhoneDigits(cleanPhone).length < 10) {
        res.status(400).json({ error: 'Укажите корректный номер телефона для СБП (минимум 10 цифр)' });
        return;
      }
      const cleanBank = String(sbpBankName ?? '').trim();
      await db
        .update(profiles)
        .set({
          sbpPhone: cleanPhone || null,
          sbpBankName: cleanBank || null,
        })
        .where(eq(profiles.id, masterId));
      res.json({ ok: true, sbpPhone: cleanPhone, sbpBankName: cleanBank });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/sbp:', error);
      res.status(500).json({ error: 'Ошибка сохранения реквизитов СБП' });
    }
  });

  app.post('/api/db/admins/assign', async (req: Request, res: Response) => {
    try {
      const { masterId, fullName, phone, email, city, accessLevel, assignedById } = req.body as {
        masterId?: string;
        fullName?: string;
        phone?: string;
        email?: string;
        city?: string;
        accessLevel?: AdminAccessLevel;
        assignedById?: string;
      };

      const cleanLevel = normalizeAdminAccessLevel(accessLevel);
      const assignedByUuid = isUuid(assignedById) ? assignedById : null;
      const allProfiles = await db.select().from(profiles);
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const existingAdmins = allProfiles
        .filter((p) => p.role === 'admin' || p.isAdmin)
        .map((p) => mapProfileRowToAdmin(p, profileMap));

      let targetProfile: ProfileRow | null = null;

      if (masterId) {
        if (!isUuid(masterId)) {
          res.status(400).json({ error: 'Некорректный ID мастера' });
          return;
        }
        const found = profileMap.get(masterId);
        if (!found) {
          res.status(404).json({ error: 'Мастер не найден' });
          return;
        }
        if (found.isAdmin || found.role === 'admin') {
          res.status(400).json({ error: `${found.fullName} уже назначен администратором` });
          return;
        }
        const [updated] = await db
          .update(profiles)
          .set({
            isAdmin: true,
            adminLevel: cleanLevel,
            adminAssignedBy: assignedByUuid,
            adminAssignedAt: new Date(),
          })
          .where(eq(profiles.id, found.id))
          .returning();
        targetProfile = updated;
      } else {
        const validation = validateNewAdminInput(
          {
            fullName: String(fullName || ''),
            phone: String(phone || ''),
            email: typeof email === 'string' ? email : undefined,
            city: String(city || ''),
          },
          existingAdmins
        );
        if (!validation.ok) {
          res.status(400).json({ error: validation.error });
          return;
        }

        const phoneDigits = normalizePhoneDigits(validation.phone);
        const existingMasterByPhone = allProfiles.find(
          (p) => p.role === 'master' && normalizePhoneDigits(p.phone) === phoneDigits
        );

        if (existingMasterByPhone) {
          const [updated] = await db
            .update(profiles)
            .set({
              email: validation.email ?? existingMasterByPhone.email,
              isAdmin: true,
              adminLevel: cleanLevel,
              adminAssignedBy: assignedByUuid,
              adminAssignedAt: new Date(),
            })
            .where(eq(profiles.id, existingMasterByPhone.id))
            .returning();
          targetProfile = updated;
        } else {
          const code = `ADM-${Math.floor(100 + Math.random() * 899)}`;
          const [created] = await db
            .insert(profiles)
            .values({
              role: 'admin',
              fullName: validation.fullName,
              email: validation.email ?? null,
              phone: validation.phone,
              city: validation.city,
              rating: 5.0,
              ratingScore: 100,
              inviteCode: code,
              verifiedByInvite: false,
              isBlocked: false,
              debtBalance: 0,
              earnedReferralBalance: 0,
              isAdmin: true,
              adminLevel: cleanLevel,
              adminAssignedBy: assignedByUuid,
              adminAssignedAt: new Date(),
            })
            .returning();
          targetProfile = created;
        }
      }

      if (!targetProfile) {
        res.status(500).json({ error: 'Не удалось назначить администратора' });
        return;
      }

      profileMap.set(targetProfile.id, targetProfile);
      const adminMember = mapProfileRowToAdmin(targetProfile, profileMap);
      const levelLabel = cleanLevel === 'superadmin' ? 'Главный администратор' : 'Модератор';
      const [notifRow] = await db
        .insert(appNotifications)
        .values({
          targetRole: 'admin',
          targetMasterId: targetProfile.role === 'master' ? targetProfile.id : null,
          title: `Назначен администратор: ${adminMember.fullName}`,
          message: `Выданы права «${levelLabel}» (г. ${adminMember.city}).`,
          isRead: false,
        })
        .returning();

      res.json({
        admin: adminMember,
        notification: notifRow
          ? {
              id: notifRow.id,
              targetRole: 'admin' as const,
              targetMasterId: notifRow.targetMasterId ?? undefined,
              title: notifRow.title,
              message: notifRow.message,
              isRead: false,
              createdAt: toIsoString(notifRow.createdAt),
            }
          : undefined,
      });
    } catch (error) {
      console.error('Error in POST /api/db/admins/assign:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Ошибка назначения администратора' });
    }
  });

  app.patch('/api/db/admins/:id', async (req: Request, res: Response) => {
    try {
      const targetId = String(req.params.id || '');
      if (!isUuid(targetId)) {
        res.status(400).json({ error: 'Некорректный ID администратора' });
        return;
      }
      const { accessLevel } = req.body as { accessLevel?: AdminAccessLevel };
      const cleanLevel = normalizeAdminAccessLevel(accessLevel);

      const allProfiles = await db.select().from(profiles);
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const adminsList = allProfiles
        .filter((p) => p.role === 'admin' || p.isAdmin)
        .map((p) => mapProfileRowToAdmin(p, profileMap));

      if (cleanLevel === 'moderator') {
        const guard = canRevokeOrDowngradeAdmin(adminsList, targetId, 'downgrade');
        if (!guard.allowed) {
          res.status(400).json({ error: guard.reason });
          return;
        }
      }

      const [updated] = await db
        .update(profiles)
        .set({ isAdmin: true, adminLevel: cleanLevel })
        .where(eq(profiles.id, targetId))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Администратор не найден' });
        return;
      }

      profileMap.set(updated.id, updated);
      res.json({ admin: mapProfileRowToAdmin(updated, profileMap) });
    } catch (error) {
      console.error('Error in PATCH /api/db/admins/:id:', error);
      res.status(500).json({ error: 'Ошибка обновления прав администратора' });
    }
  });

  app.delete('/api/db/admins/:id', async (req: Request, res: Response) => {
    try {
      const targetId = String(req.params.id || '');
      if (!isUuid(targetId)) {
        res.status(400).json({ error: 'Некорректный ID администратора' });
        return;
      }

      const allProfiles = await db.select().from(profiles);
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const adminsList = allProfiles
        .filter((p) => p.role === 'admin' || p.isAdmin)
        .map((p) => mapProfileRowToAdmin(p, profileMap));

      const guard = canRevokeOrDowngradeAdmin(adminsList, targetId, 'revoke');
      if (!guard.allowed) {
        res.status(400).json({ error: guard.reason });
        return;
      }

      const target = profileMap.get(targetId);
      if (!target) {
        res.status(404).json({ error: 'Администратор не найден' });
        return;
      }

      if (target.role === 'admin') {
        await db.delete(profiles).where(eq(profiles.id, targetId));
      } else {
        await db
          .update(profiles)
          .set({ isAdmin: false, adminLevel: 'moderator', adminAssignedBy: null, adminAssignedAt: null })
          .where(eq(profiles.id, targetId));
      }

      res.json({ ok: true });
    } catch (error) {
      console.error('Error in DELETE /api/db/admins/:id:', error);
      res.status(500).json({ error: 'Ошибка снятия прав администратора' });
    }
  });

  app.post('/api/db/orders', async (req: Request, res: Response) => {
    try {
      const input = req.body as {
        source?: 'client' | 'master';
        leadChannel?: LeadChannel;
        avitoChatId?: string;
        senderMasterId?: string;
        clientPhone?: string;
        clientName?: string;
        city?: string;
        district?: string;
        street?: string;
        apartment?: string;
        urgency?: 'emergency' | 'planned';
        items?: OrderWorkItem[];
        description?: string;
        photoUrl?: string;
        photoUrls?: string[];
      };

      const items = Array.isArray(input.items) ? input.items : [];
      if (items.length === 0) {
        res.status(400).json({ error: 'Выберите хотя бы одну работу из прайс-листа' });
        return;
      }

      const totalPrice = calculateOrderTotal(items);
      const orderNumber = `СБ-${Math.floor(2500 + Math.random() * 7400)}`;
      const completionPin = generateCompletionPin();
      const cleanCity = normalizeCity(input.city);
      const district = String(input.district || '').trim();
      const street = String(input.street || '').trim();
      const apartment = String(input.apartment || '').trim();
      const clientPhone = String(input.clientPhone || '').trim();
      const senderMasterId =
        input.source === 'master' && isUuid(input.senderMasterId) ? input.senderMasterId : null;
      const serializedPhotoUrl = serializeOrderPhotoList(input.photoUrls, input.photoUrl) ?? null;

      const profileRows = await db.select().from(profiles);
      const profileMap = new Map(profileRows.map((p) => [p.id, p]));
      const clientPhoneDigits = normalizePhoneDigits(clientPhone);
      const matchedClientProfile =
        clientPhoneDigits.length >= 10
          ? profileRows.find(
              (p) => p.role === 'client' && normalizePhoneDigits(p.phone) === clientPhoneDigits
            )
          : undefined;

      const [data] = await db
        .insert(orders)
        .values({
          orderNumber,
          clientId: matchedClientProfile?.id ?? null,
          creatorMasterId: senderMasterId,
          status: 'new',
          leadChannel: input.leadChannel ?? 'direct',
          avitoChatId: input.avitoChatId?.trim() || null,
          itemsJson: items,
          totalPrice,
          city: cleanCity,
          districtStreet: maskAddressForExchange(district, street),
          fullAddressPhone: `${formatFullAddress(district, street, apartment)} | ${clientPhone}`,
          clientPhone,
          clientName: input.clientName?.trim() || null,
          description: input.description?.trim() || '',
          photoUrl: serializedPhotoUrl,
          completionPin,
          isUrgent: input.urgency === 'emergency',
        })
        .returning();

      const pushRecipients = profileRows
        .filter(
          (p) =>
            p.role === 'master' &&
            !p.isBlocked &&
            p.id !== senderMasterId &&
            citiesMatch(p.city, cleanCity)
        )
        .map((p) => `master:${p.id}`);
      const orderPushTitle = data.isUrgent
        ? `🚨 Срочный заказ ${data.orderNumber}`
        : `🛠 Новый заказ ${data.orderNumber}`;
      const orderPushBody = `${data.districtStreet} · ${Math.round(Number(data.totalPrice)).toLocaleString('ru-RU')} ₽`;
      if (pushRecipients.length > 0) {
        void sendWebPushToViewers(pushRecipients, {
          title: orderPushTitle,
          body: orderPushBody,
          tag: `order-${data.id}`,
          orderId: data.id,
          eventId: `order-${data.id}`,
          url: `/?order=${encodeURIComponent(data.id)}`,
          incrementBadge: true,
        });
      }
      void sendPushToAdmins({
        title: orderPushTitle,
        body: `${cleanCity} · ${orderPushBody}`,
        tag: `order-admin-${data.id}`,
        orderId: data.id,
        eventId: `order-admin-${data.id}`,
        url: `/?order=${encodeURIComponent(data.id)}`,
        incrementBadge: true,
      });

      emitOrdersChanged({
        reason: 'order_created',
        orderId: data.id,
        orderNumber: data.orderNumber,
        city: cleanCity,
        targetClientPhoneDigits: normalizePhoneDigits(data.clientPhone || ''),
      });

      if (options?.onOrderCreatedNotifyTelegram) {
        const mastersForTg = profileRows
          .filter((p) => p.role === 'master')
          .map((p) => ({
            id: p.id,
            city: normalizeOptionalCity(p.city) || DEFAULT_CITY,
            telegram_chat_id: p.telegramChatId ?? null,
            telegram_notifications_enabled: Boolean(p.telegramNotificationsEnabled),
            is_blocked: Boolean(p.isBlocked),
          }));

        void options.onOrderCreatedNotifyTelegram(
          {
            id: data.id,
            orderNumber: data.orderNumber,
            creatorMasterId: senderMasterId,
            city: cleanCity,
            districtStreet: data.districtStreet,
            totalPrice: Number(data.totalPrice),
            description: data.description,
            isUrgent: Boolean(data.isUrgent),
            leadChannel: (data.leadChannel as LeadChannel) ?? 'direct',
          },
          mastersForTg
        );
      }

      const mapped = mapOrderRow(data, profileMap, true);
      res.json({
        order: {
          ...mapped,
          city: cleanCity,
          apartment,
          completionPin,
        },
      });
    } catch (error) {
      console.error('Error in POST /api/db/orders:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Ошибка создания заказа' });
    }
  });

  app.post('/api/db/orders/:id/accept', async (req: Request, res: Response) => {
    try {
      const orderId = String(req.params.id || '');
      const { masterId } = req.body as { masterId?: string };
      if (!isUuid(orderId) || !isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректные ID заказа или мастера' });
        return;
      }

      const [settings, profileRows, orderRows, extensionsMap] = await Promise.all([
        fetchGlobalSettingsFromDb(),
        db.select().from(profiles),
        db
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
          .limit(1),
        readProfileExtensionsMapSafe(),
      ]);

      const profileMap = new Map(profileRows.map((p) => [p.id, p]));
      const masterRow = profileMap.get(masterId);
      const orderRow = orderRows[0];
      if (!masterRow || !orderRow) {
        res.status(404).json({ error: 'Заказ или профиль мастера не найден' });
        return;
      }

      const master = mapProfileRowToMaster(masterRow, profileMap, extensionsMap);
      const order = mapOrderRow(orderRow, profileMap, true, extensionsMap);

      const check = canMasterClaimOrder(master, order, settings);
      if (!check.allowed) {
        const blockedRes = applyAutomaticDebtBlocks([master], settings)[0];
        if (blockedRes && blockedRes.isBlocked && !master.isBlocked) {
          await db
            .update(profiles)
            .set({ isBlocked: true, ratingScore: getMasterXp(blockedRes) })
            .where(eq(profiles.id, masterId));
          await persistMasterGamificationSafe(blockedRes);
        }
        res.status(400).json({ error: check.reason || 'Нельзя взять заказ' });
        return;
      }

      const [updated] = await db
        .update(orders)
        .set({
          executorMasterId: masterId,
          status: 'accepted',
          workStage: 'assigned',
        })
        .where(and(eq(orders.id, orderId), eq(orders.status, 'new'), isNull(orders.deletedAt)))
        .returning();

      if (!updated) {
        res.status(409).json({ error: 'Заказ уже принят другим мастером' });
        return;
      }

      if (updated.creatorMasterId && updated.creatorMasterId !== masterId) {
        const senderTitle = `Заказ ${updated.orderNumber} взят в работу`;
        const senderMsg = `Мастер ${master.fullName} принял вашу заявку (${updated.districtStreet}).`;
        void db
          .insert(appNotifications)
          .values({
            targetRole: 'master',
            targetMasterId: updated.creatorMasterId,
            orderId: updated.id,
            kind: 'system',
            senderName: master.fullName,
            title: senderTitle,
            message: senderMsg,
          })
          .catch(() => {});
        void sendPushToUser(updated.creatorMasterId, {
          title: senderTitle,
          body: senderMsg,
          tag: `order-accepted-${updated.id}`,
          orderId: updated.id,
          eventId: `order-accepted-${updated.id}`,
          url: `/?order=${encodeURIComponent(updated.id)}`,
          incrementBadge: true,
        });
      }

      void sendPushToClient(
        { clientId: updated.clientId, clientPhone: updated.clientPhone },
        {
          title: `✅ Мастер принял заказ ${updated.orderNumber}`,
          body: `${master.fullName} назначен на вашу заявку (${updated.districtStreet}).`,
          tag: `order-client-status-${updated.id}`,
          orderId: updated.id,
          eventId: `order-client-accepted-${updated.id}`,
          url: `/?order=${encodeURIComponent(updated.id)}`,
          incrementBadge: true,
        }
      );

      emitOrdersChanged({
        reason: 'order_accepted',
        orderId: updated.id,
        orderNumber: updated.orderNumber,
        city: normalizeCity(updated.city),
        targetClientPhoneDigits: normalizePhoneDigits(updated.clientPhone || ''),
      });

      res.json({ order: mapOrderRow(updated, profileMap, true) });
    } catch (error) {
      console.error('Error in POST /api/db/orders/:id/accept:', error);
      res.status(500).json({ error: 'Ошибка принятия заказа' });
    }
  });

  app.post('/api/db/orders/:id/stage', async (req: Request, res: Response) => {
    try {
      const orderId = String(req.params.id || '');
      const { nextStatus } = req.body as { nextStatus?: Exclude<OrderStatus, 'searching' | 'completed'> };
      if (!isUuid(orderId)) {
        res.status(400).json({ error: 'Некорректный ID заказа' });
        return;
      }
      const dbStatus = nextStatus === 'on_site' ? 'in_progress' : 'accepted';
      const workStage = nextStatus === 'en_route' ? 'en_route' : nextStatus === 'on_site' ? 'on_site' : 'assigned';

      const [updated] = await db
        .update(orders)
        .set({ status: dbStatus, workStage })
        .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
        .returning();

      if (updated) {
        if (workStage === 'en_route' || workStage === 'on_site') {
          void sendPushToClient(
            { clientId: updated.clientId, clientPhone: updated.clientPhone },
            {
              title:
                workStage === 'en_route'
                  ? `🚗 Мастер выехал · ${updated.orderNumber}`
                  : `🔧 Мастер на объекте · ${updated.orderNumber}`,
              body:
                workStage === 'en_route'
                  ? `Исполнитель в пути по адресу ${updated.districtStreet}.`
                  : `Мастер прибыл и приступает к работе по заказу ${updated.orderNumber}.`,
              tag: `order-client-status-${updated.id}`,
              orderId: updated.id,
              eventId: `order-stage-${updated.id}-${workStage}`,
              url: `/?order=${encodeURIComponent(updated.id)}`,
              incrementBadge: true,
            }
          );
        }
        emitOrdersChanged({
          reason: 'order_stage',
          orderId: updated.id,
          orderNumber: updated.orderNumber,
          city: normalizeCity(updated.city),
          targetClientPhoneDigits: normalizePhoneDigits(updated.clientPhone || ''),
        });
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/db/orders/:id/stage:', error);
      res.status(500).json({ error: 'Ошибка обновления этапа заказа' });
    }
  });

  app.post('/api/db/orders/:id/complete', async (req: Request, res: Response) => {
    try {
      const orderId = String(req.params.id || '');
      if (!isUuid(orderId)) {
        res.status(400).json({ error: 'Некорректный ID заказа' });
        return;
      }
      const { finalTotal, enteredPin, afterPhotoUrl } = req.body as {
        finalTotal?: number;
        enteredPin?: string;
        afterPhotoUrl?: string;
      };

      const [settings, orderRows, profileRows, extensionsMap] = await Promise.all([
        fetchGlobalSettingsFromDb(),
        db
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
          .limit(1),
        db.select().from(profiles),
        readProfileExtensionsMapSafe(),
      ]);

      const orderRow = orderRows[0];
      if (!orderRow) {
        res.status(404).json({ error: 'Заказ не найден' });
        return;
      }

      const profileMap = new Map(profileRows.map((p) => [p.id, p]));
      const referralMetaMap = await readReferralMetaMapSafe(extensionsMap);
      const order = mapOrderRow(orderRow, profileMap, true, extensionsMap);
      const validation = validateOrderCompletionInput(order, {
        finalTotal,
        enteredPin,
        afterPhotoUrl: afterPhotoUrl ?? order.afterPhotoUrl,
      });
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const effectiveTotal = validation.effectiveTotal;
      const executorRow = order.assignedMasterId ? profileMap.get(order.assignedMasterId) : undefined;
      const executorMaster = executorRow
        ? mapProfileRowToMaster(executorRow, profileMap, extensionsMap, undefined, referralMetaMap)
        : undefined;
      const feeInfo = getEffectivePlatformFeePercent(executorMaster, settings, order.source);
      const econ = calculateLeadEconomics(effectiveTotal, order.source, settings, executorMaster);
      const now = new Date();
      const nowIso = now.toISOString();

      const gamifUpdatesToPersist: Master[] = [];

      const result = await db.transaction(async (tx) => {
        // Auto-delete stored photo payloads upon order completion
        const [updatedOrderRow] = await tx
          .update(orders)
          .set({
            status: 'completed',
            totalPrice: effectiveTotal,
            photoUrl: null,
            afterPhotoUrl: null,
            completedAt: now,
          })
          .where(eq(orders.id, orderId))
          .returning();

        const txInserts: Array<typeof transactionsLedger.$inferInsert> = [];
        if (order.assignedMasterId && econ.platformFee > 0) {
          txInserts.push({
            orderId,
            debtorMasterId: order.assignedMasterId,
            creditorMasterId: null,
            type: 'platform_fee',
            amount: econ.platformFee,
            status: 'unpaid',
            description: `Комиссия площадки (${feeInfo.percent}%${feeInfo.usedDiscountBooster ? ' · бустер' : ''}) по заказу ${order.number}`,
          });
        }

        if (order.assignedMasterId && order.senderMasterId && econ.senderReward > 0) {
          const referralFee = Math.round((effectiveTotal * settings.p2pRewardPercent) / 100);
          if (referralFee > 0) {
            txInserts.push({
              orderId,
              debtorMasterId: order.assignedMasterId,
              creditorMasterId: order.senderMasterId,
              type: 'referral_fee',
              amount: referralFee,
              status: 'unpaid',
              description: `Вознаграждение за передачу заказа ${order.number} (${settings.p2pRewardPercent}%)`,
            });
          }
          if (settings.p2pFixedBonus > 0) {
            txInserts.push({
              orderId,
              debtorMasterId: order.assignedMasterId,
              creditorMasterId: order.senderMasterId,
              type: 'lead_bonus',
              amount: settings.p2pFixedBonus,
              status: 'unpaid',
              description: `Фиксированный бонус за лид по заказу ${order.number}`,
            });
          }
        }

        if (order.senderMasterId) {
          const senderRow = profileMap.get(order.senderMasterId);
          if (senderRow) {
            const senderBase = mapProfileRowToMaster(senderRow, profileMap, extensionsMap);
            const senderUpdated = applyMasterXpEvent(
              {
                ...senderBase,
                earnedFromReferrals: senderBase.earnedFromReferrals + econ.senderReward,
                receivableBalance: senderBase.receivableBalance + econ.senderReward,
                turbo_order_ids: (senderBase.turbo_order_ids ?? []).filter((tid) => tid !== orderId),
              },
              {
                delta: 5,
                reason: `Переданный заказ ${order.number} успешно выполнен`,
                category: 'transferred_order_completed',
                orderId,
                nowIso,
              }
            ).updatedMaster;
            gamifUpdatesToPersist.push(senderUpdated);
            await tx
              .update(profiles)
              .set({
                earnedReferralBalance:
                  Number(senderRow.earnedReferralBalance ?? 0) + econ.senderReward,
                ratingScore: getMasterXp(senderUpdated),
              })
              .where(eq(profiles.id, order.senderMasterId));
          }
        }

        if (executorRow && executorMaster && order.assignedMasterId) {
          const nextDebt = Number(executorRow.debtBalance ?? 0) + econ.executorTotalDebt;
          const limits = getEffectiveLeagueLimits(executorMaster, settings, now.getTime());
          const exceedsLimit = limits.debtLimit > 0 && nextDebt > limits.debtLimit;
          const hadPin = Boolean((enteredPin ?? '').trim());
          const hadAfterPhoto = Boolean((afterPhotoUrl ?? order.afterPhotoUrl ?? '').trim());

          let nextExecutor: Master = {
            ...executorMaster,
            completedOrders: Number(executorRow.completedOrders ?? 0) + 1,
            debtBalance: nextDebt,
            isBlocked: Boolean(executorRow.isBlocked) || exceedsLimit,
            discount_orders_left: feeInfo.usedDiscountBooster
              ? Math.max(0, (executorMaster.discount_orders_left ?? 0) - 1)
              : executorMaster.discount_orders_left,
            completed_order_proofs: {
              ...(executorMaster.completed_order_proofs ?? {}),
              [orderId]: { hadPin, hadAfterPhoto },
            },
          };

          // First-order referral bonus for invited master executor (+30 XP to both)
          const executorInviterId =
            Number(executorRow.completedOrders ?? 0) === 0
              ? executorMaster.invited_by_master_id || executorMaster.invitedByMasterId
              : undefined;
          const masterMilestoneKey = executorInviterId ? `master:${executorMaster.id}` : undefined;
          const inviterRow = executorInviterId ? profileMap.get(executorInviterId) : undefined;
          const inviterMaster = inviterRow
            ? mapProfileRowToMaster(inviterRow, profileMap, extensionsMap)
            : undefined;
          if (
            inviterMaster &&
            masterMilestoneKey &&
            !(inviterMaster.awarded_referral_milestone_ids ?? []).includes(masterMilestoneKey) &&
            !(nextExecutor.awarded_referral_milestone_ids ?? []).includes(masterMilestoneKey)
          ) {
            nextExecutor = applyMasterXpEvent(
              {
                ...nextExecutor,
                awarded_referral_milestone_ids: [
                  ...(nextExecutor.awarded_referral_milestone_ids ?? []),
                  masterMilestoneKey,
                ],
              },
              {
                delta: 30,
                reason: `Ваш 1-й закрытый заказ на бирже по приглашению (${order.number})`,
                category: 'referral_first_order_completed',
                orderId,
                nowIso,
              }
            ).updatedMaster;

            if (inviterMaster.id !== nextExecutor.id) {
              const existingSenderPending = gamifUpdatesToPersist.find(
                (m) => m.id === inviterMaster.id
              );
              const inviterBase = existingSenderPending ?? inviterMaster;
              const inviterUpdated = applyMasterXpEvent(
                {
                  ...inviterBase,
                  awarded_referral_milestone_ids: [
                    ...(inviterBase.awarded_referral_milestone_ids ?? []),
                    masterMilestoneKey,
                  ],
                },
                {
                  delta: 30,
                  reason: `Приглашённый мастер ${executorMaster.fullName} закрыл 1-й заказ (${order.number})`,
                  category: 'referral_first_order_completed',
                  orderId,
                  nowIso,
                }
              ).updatedMaster;
              const idx = gamifUpdatesToPersist.findIndex((m) => m.id === inviterUpdated.id);
              if (idx >= 0) gamifUpdatesToPersist[idx] = inviterUpdated;
              else gamifUpdatesToPersist.push(inviterUpdated);
              await tx
                .update(profiles)
                .set({ ratingScore: getMasterXp(inviterUpdated) })
                .where(eq(profiles.id, inviterUpdated.id));
            }
          }

          gamifUpdatesToPersist.push(nextExecutor);
          await tx
            .update(profiles)
            .set({
              debtBalance: nextDebt,
              oldestUnpaidDebtAt:
                executorRow.oldestUnpaidDebtAt ?? (econ.executorTotalDebt > 0 ? now : null),
              completedOrders: Number(executorRow.completedOrders ?? 0) + 1,
              isBlocked: Boolean(executorRow.isBlocked) || exceedsLimit,
              ratingScore: getMasterXp(nextExecutor),
            })
            .where(eq(profiles.id, order.assignedMasterId));
        }

        // First-order referral bonus for invited client's first completed order (+30 XP to inviter)
        const orderPhoneDigits = normalizePhoneDigits(order.clientPhone || '');
        const clientProfile = profileRows.find(
          (p) =>
            p.role === 'client' &&
            ((order.clientId && p.id === order.clientId) ||
              (orderPhoneDigits.length >= 10 && normalizePhoneDigits(p.phone) === orderPhoneDigits))
        );
        if (clientProfile) {
          const clientInviterId =
            referralMetaMap.get(clientProfile.id)?.invitedByMasterId ?? clientProfile.invitedBy ?? null;
          const clientMilestoneKey = `client:${clientProfile.id}`;
          const clientInviterRow = clientInviterId ? profileMap.get(clientInviterId) : undefined;
          if (clientInviterRow) {
            const existingPending = gamifUpdatesToPersist.find((m) => m.id === clientInviterRow.id);
            const inviterBase =
              existingPending ?? mapProfileRowToMaster(clientInviterRow, profileMap, extensionsMap);
            if (!(inviterBase.awarded_referral_milestone_ids ?? []).includes(clientMilestoneKey)) {
              const inviterUpdated = applyMasterXpEvent(
                {
                  ...inviterBase,
                  awarded_referral_milestone_ids: [
                    ...(inviterBase.awarded_referral_milestone_ids ?? []),
                    clientMilestoneKey,
                  ],
                },
                {
                  delta: 30,
                  reason: `Приглашённый заказчик ${clientProfile.fullName} закрыл 1-й заказ (${order.number})`,
                  category: 'referral_first_order_completed',
                  orderId,
                  nowIso,
                }
              ).updatedMaster;
              const idx = gamifUpdatesToPersist.findIndex((m) => m.id === inviterUpdated.id);
              if (idx >= 0) gamifUpdatesToPersist[idx] = inviterUpdated;
              else gamifUpdatesToPersist.push(inviterUpdated);
              await tx
                .update(profiles)
                .set({ ratingScore: getMasterXp(inviterUpdated) })
                .where(eq(profiles.id, inviterUpdated.id));
            }
          }
        }

        const newTransactions: Transaction[] = [];
        if (txInserts.length > 0) {
          const insertedTx = await tx.insert(transactionsLedger).values(txInserts).returning();
          for (const item of insertedTx) {
            newTransactions.push({
              id: item.id,
              masterId: item.debtorMasterId,
              creditorMasterId: item.creditorMasterId ?? undefined,
              orderId: item.orderId ?? undefined,
              type:
                item.type === 'referral_fee' || item.type === 'lead_bonus'
                  ? 'p2p_debt'
                  : (item.type as Transaction['type']),
              amount: Number(item.amount),
              status: item.status as 'unpaid' | 'paid',
              description: item.description,
              createdAt: toIsoString(item.createdAt),
            });
          }
        }

        return { updatedOrderRow, newTransactions };
      });

      for (const updatedMaster of gamifUpdatesToPersist) {
        await persistMasterGamificationSafe(updatedMaster);
      }

      // Automatic referrer order percentage bonus (both invited client & invited master, deduped per order_id + referrer_id)
      const referrerBonusPct = normalizeReferrerOrderPercent(
        settings.referrer_order_percent,
        DEFAULT_REFERRER_ORDER_PERCENT
      );
      const referrerBonusActive = isReferrerBonusEnabled(settings);
      if (referrerBonusActive && referrerBonusPct > 0 && effectiveTotal > 0) {
        const resolveInviterProfile = (
          inviterId?: string | null,
          inviterCode?: string | null
        ) => {
          if (inviterId) {
            const byId = profileMap.get(inviterId);
            if (byId) return byId;
          }
          const cleanCode = normalizeReferralCode(inviterCode || '');
          if (cleanCode) {
            const byCode = profileRows.find(
              (p) => (p.inviteCode || '').trim().toUpperCase() === cleanCode.toUpperCase()
            );
            if (byCode) return byCode;
          }
          return undefined;
        };

        const bonusCandidates: Array<{
          referrerProfile: { id: string; fullName: string; phone: string; role: string };
          reasonLabel: string;
        }> = [];

        // 1) Check if order's client was invited by a referrer
        const bonusPhoneDigits = normalizePhoneDigits(order.clientPhone || '');
        const orderClientProfile = profileRows.find(
          (p) =>
            p.role === 'client' &&
            ((order.clientId && p.id === order.clientId) ||
              (bonusPhoneDigits.length >= 10 && normalizePhoneDigits(p.phone) === bonusPhoneDigits))
        );
        if (orderClientProfile) {
          const cliMeta = referralMetaMap.get(orderClientProfile.id);
          const cliInviter = resolveInviterProfile(
            cliMeta?.invitedByMasterId ?? orderClientProfile.invitedBy,
            cliMeta?.invitedByCode
          );
          if (
            cliInviter &&
            shouldAwardReferrerOrderBonus({
              orderId,
              referrerId: cliInviter.id,
              referrerPhone: cliInviter.phone,
              subjectId: orderClientProfile.id,
              subjectPhone: orderClientProfile.phone || order.clientPhone,
            })
          ) {
            bonusCandidates.push({
              referrerProfile: {
                id: cliInviter.id,
                fullName: cliInviter.fullName,
                phone: cliInviter.phone,
                role: cliInviter.role,
              },
              reasonLabel: 'приглашённый заказчик',
            });
          }
        }

        // 2) Check if order's executor master was invited by a referrer
        if (executorRow) {
          const execMeta = referralMetaMap.get(executorRow.id);
          const execInviter = resolveInviterProfile(
            execMeta?.invitedByMasterId ??
              executorMaster?.invited_by_master_id ??
              executorMaster?.invitedByMasterId ??
              executorRow.invitedBy,
            execMeta?.invitedByCode ?? executorMaster?.invited_by_code
          );
          if (
            execInviter &&
            shouldAwardReferrerOrderBonus({
              orderId,
              referrerId: execInviter.id,
              referrerPhone: execInviter.phone,
              subjectId: executorRow.id,
              subjectPhone: executorRow.phone,
            })
          ) {
            bonusCandidates.push({
              referrerProfile: {
                id: execInviter.id,
                fullName: execInviter.fullName,
                phone: execInviter.phone,
                role: execInviter.role,
              },
              reasonLabel: 'приглашённый мастер',
            });
          }
        }

        if (bonusCandidates.length > 0) {
          await awardReferrerOrderBonusesInDb({
            orderId,
            orderNumber: order.number,
            orderTotal: effectiveTotal,
            executorMasterId: order.assignedMasterId ?? undefined,
            referrerOrderPercent: referrerBonusPct,
            referrerBonusEnabled: referrerBonusActive,
            candidates: bonusCandidates,
          });
        }
      }

      if (order.senderMasterId && order.senderMasterId !== order.assignedMasterId) {
        const rewardTitle = `Заказ ${order.number} выполнен`;
        const rewardMsg =
          econ.senderReward > 0
            ? `Исполнитель закрыл вашу заявку. Вам начислено +${econ.senderReward.toLocaleString('ru-RU')} ₽ и +5 баллов.`
            : `Исполнитель успешно завершил переданную вами заявку (${result.updatedOrderRow.districtStreet}).`;
        void db
          .insert(appNotifications)
          .values({
            targetRole: 'master',
            targetMasterId: order.senderMasterId,
            orderId,
            kind: 'system',
            title: rewardTitle,
            message: rewardMsg,
          })
          .catch(() => {});
        void sendPushToUser(order.senderMasterId, {
          title: rewardTitle,
          body: rewardMsg,
          tag: `order-complete-sender-${orderId}`,
          orderId,
          eventId: `order-complete-sender-${orderId}`,
          url: `/?order=${encodeURIComponent(orderId)}`,
          incrementBadge: true,
        });
      }

      void sendPushToClient(
        {
          clientId: result.updatedOrderRow.clientId,
          clientPhone: result.updatedOrderRow.clientPhone,
        },
        {
          title: `🏁 Заказ ${order.number} выполнен`,
          body: `Итоговая сумма: ${effectiveTotal.toLocaleString('ru-RU')} ₽. Оцените работу мастера в приложении.`,
          tag: `order-client-complete-${orderId}`,
          orderId,
          eventId: `order-client-complete-${orderId}`,
          url: `/?order=${encodeURIComponent(orderId)}`,
          incrementBadge: true,
        }
      );

      emitOrdersChanged({
        reason: 'order_completed',
        orderId,
        orderNumber: order.number,
        city: normalizeCity(order.city),
        targetClientPhoneDigits: normalizePhoneDigits(order.clientPhone || ''),
      });

      res.json({
        order: mapOrderRow(result.updatedOrderRow, profileMap, true, extensionsMap),
        newTransactions: result.newTransactions,
      });
    } catch (error) {
      console.error('Error in POST /api/db/orders/:id/complete:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Ошибка завершения заказа' });
    }
  });

  app.post('/api/db/orders/:id/cancel', async (req: Request, res: Response) => {
    try {
      const orderId = String(req.params.id || '');
      const { masterId, reason } = req.body as { masterId?: string; reason?: string };
      if (!isUuid(orderId) || !isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректные ID' });
        return;
      }
      const cleanReason = String(reason || '').trim();
      if (!cleanReason) {
        res.status(400).json({ error: 'Укажите причину отмены заказа' });
        return;
      }

      const [orderRows, masterRows, profileRows] = await Promise.all([
        db
          .select()
          .from(orders)
          .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
          .limit(1),
        db.select().from(profiles).where(eq(profiles.id, masterId)).limit(1),
        db.select().from(profiles),
      ]);

      const orderRow = orderRows[0];
      const masterRow = masterRows[0];
      if (!orderRow || !masterRow) {
        res.status(404).json({ error: 'Заказ или мастер не найден' });
        return;
      }

      const [updated] = await db
        .update(orders)
        .set({
          status: 'new',
          workStage: null,
          executorMasterId: null,
          isRepeatOrder: true,
          cancelReason: cleanReason,
          cancelledByMasterId: masterId,
          cancelledAt: new Date(),
          clientCancelConfirmation: 'pending',
        })
        .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
        .returning();

      await cancelReferrerBonusesForOrderInDb(orderId);

      const masterName = masterRow.fullName || 'Мастер';
      const notifInserts: Array<typeof appNotifications.$inferInsert> = [
        {
          targetRole: 'admin',
          targetMasterId: null,
          orderId,
          title: `Отмена заказа ${updated.orderNumber}`,
          message: `Мастер ${masterName} отменил заказ (${cleanReason}). Заказ возвращён на биржу как повторный.`,
        },
      ];
      if (updated.creatorMasterId) {
        notifInserts.push({
          targetRole: 'master',
          targetMasterId: updated.creatorMasterId,
          orderId,
          title: `Повторная заявка ${updated.orderNumber}`,
          message: `Исполнитель ${masterName} отказался от переданного вами заказа (${cleanReason}). Заявка снова на бирже.`,
        });
      }

      const insertedNotifs = await db.insert(appNotifications).values(notifInserts).returning();
      for (const n of insertedNotifs) {
        if (n.targetRole === 'admin') {
          void sendPushToAdmins({
            title: n.title,
            body: n.message,
            tag: `notif-${n.id}`,
            orderId: n.orderId ?? undefined,
            eventId: n.id,
          });
        } else if (n.targetMasterId) {
          void sendPushToUser(n.targetMasterId, {
            title: n.title,
            body: n.message,
            tag: `notif-${n.id}`,
            orderId: n.orderId ?? undefined,
            eventId: n.id,
          });
        }
      }
      const otherCityMasterKeys = profileRows
        .filter(
          (p) =>
            p.role === 'master' &&
            !p.isBlocked &&
            p.id !== masterId &&
            p.id !== updated.creatorMasterId &&
            citiesMatch(p.city, updated.city)
        )
        .map((p) => `master:${p.id}`);
      if (otherCityMasterKeys.length > 0) {
        void sendWebPushToViewers(otherCityMasterKeys, {
          title: `🔄 Повторный заказ ${updated.orderNumber}`,
          body: `${updated.districtStreet} · ${Math.round(Number(updated.totalPrice)).toLocaleString('ru-RU')} ₽`,
          tag: `order-repeat-${updated.id}`,
          orderId: updated.id,
          eventId: `order-repeat-${updated.id}-${Date.now()}`,
          url: `/?order=${encodeURIComponent(updated.id)}`,
          incrementBadge: true,
        });
      }

      void sendPushToClient(
        { clientId: updated.clientId, clientPhone: updated.clientPhone },
        {
          title: `⚠️ Мастер отменил выезд · ${updated.orderNumber}`,
          body: `Причина: ${cleanReason}. Подтвердите отмену в приложении — заявка уже возвращена на биржу.`,
          tag: `order-client-cancel-${updated.id}`,
          orderId: updated.id,
          eventId: `order-client-cancel-${updated.id}-${Date.now()}`,
          url: `/?order=${encodeURIComponent(updated.id)}`,
          incrementBadge: true,
        }
      );

      emitOrdersChanged({
        reason: 'order_cancelled',
        orderId: updated.id,
        orderNumber: updated.orderNumber,
        city: normalizeCity(updated.city),
        targetClientPhoneDigits: normalizePhoneDigits(updated.clientPhone || ''),
      });

      const profileMap = new Map(profileRows.map((p) => [p.id, p]));

      res.json({
        order: mapOrderRow(updated, profileMap),
        notifications: insertedNotifs.map((n) => ({
          id: n.id,
          targetRole: n.targetRole as AppNotification['targetRole'],
          targetMasterId: n.targetMasterId ?? undefined,
          orderId: n.orderId ?? undefined,
          title: n.title,
          message: n.message,
          isRead: Boolean(n.isRead),
          createdAt: toIsoString(n.createdAt),
        })),
      });
    } catch (error) {
      console.error('Error in POST /api/db/orders/:id/cancel:', error);
      res.status(500).json({ error: 'Ошибка отмены заказа' });
    }
  });

  app.post('/api/db/orders/:id/confirm-cancel', async (req: Request, res: Response) => {
    try {
      const orderId = String(req.params.id || '');
      const { confirmed } = req.body as { confirmed?: boolean };
      if (!isUuid(orderId)) {
        res.status(400).json({ error: 'Некорректный ID заказа' });
        return;
      }

      const [updated] = await db
        .update(orders)
        .set({ clientCancelConfirmation: confirmed ? 'confirmed' : 'disputed' })
        .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Заказ не найден' });
        return;
      }

      let flaggedForAdminReview = false;
      if (!confirmed && updated.cancelledByMasterId) {
        const [masterRow] = await db
          .select()
          .from(profiles)
          .where(eq(profiles.id, updated.cancelledByMasterId))
          .limit(1);
        if (masterRow) {
          const nextStrikes = Number(masterRow.unconfirmedCancellations ?? 0) + 1;
          flaggedForAdminReview = nextStrikes >= 2;
          const extensionsMap = await readProfileExtensionsMapSafe();
          const masterBase = mapProfileRowToMaster(
            masterRow,
            new Map([[masterRow.id, masterRow]]),
            extensionsMap
          );
          const penalizedMaster = applyMasterXpEvent(masterBase, {
            delta: -10,
            reason: `Отмена взятого заказа ${updated.orderNumber} без уважительной причины (оспорена клиентом)`,
            category: 'unjustified_cancel',
            orderId: updated.id,
          }).updatedMaster;

          await db
            .update(profiles)
            .set({
              unconfirmedCancellations: nextStrikes,
              needsAdminReview: Boolean(masterRow.needsAdminReview) || flaggedForAdminReview,
              ratingScore: getMasterXp(penalizedMaster),
            })
            .where(eq(profiles.id, updated.cancelledByMasterId));
          await persistMasterGamificationSafe(penalizedMaster);

          const disputeTitle = `Спорная отмена заказа ${updated.orderNumber}`;
          const disputeMessage = `Клиент не подтвердил причину отмены мастером ${masterRow.fullName} (неподтверждённых отмен: ${nextStrikes}).`;
          const [disputeNotif] = await db
            .insert(appNotifications)
            .values({
              targetRole: 'admin',
              targetMasterId: updated.cancelledByMasterId,
              orderId: updated.id,
              title: disputeTitle,
              message: disputeMessage,
            })
            .returning();
          void sendPushToAdmins({
            title: disputeTitle,
            body: disputeMessage,
            tag: `notif-${disputeNotif?.id || updated.id}`,
            orderId: updated.id,
            eventId: disputeNotif?.id || `dispute-${updated.id}`,
            url: `/?order=${encodeURIComponent(updated.id)}`,
            incrementBadge: true,
          });
        }
      }

      emitOrdersChanged({
        reason: 'order_cancel_confirmed',
        orderId: updated.id,
        orderNumber: updated.orderNumber,
        city: normalizeCity(updated.city),
        targetClientPhoneDigits: normalizePhoneDigits(updated.clientPhone || ''),
      });

      res.json({ ok: true, flaggedForAdminReview });
    } catch (error) {
      console.error('Error in POST /api/db/orders/:id/confirm-cancel:', error);
      res.status(500).json({ error: 'Ошибка подтверждения отмены' });
    }
  });

  app.post('/api/db/orders/:id/rate', async (req: Request, res: Response) => {
    try {
      const orderId = String(req.params.id || '');
      const { rating, review } = req.body as { rating?: number; review?: string };
      if (!isUuid(orderId)) {
        res.status(400).json({ error: 'Некорректный ID заказа' });
        return;
      }
      const cleanRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));

      const [orderRow] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
        .limit(1);
      if (!orderRow) {
        res.status(404).json({ error: 'Заказ не найден' });
        return;
      }

      await db
        .update(orders)
        .set({ clientRating: cleanRating, clientReview: review?.trim() || null })
        .where(eq(orders.id, orderId));

      if (orderRow.executorMasterId) {
        const [[masterRow], extensionsMap] = await Promise.all([
          db
            .select()
            .from(profiles)
            .where(eq(profiles.id, orderRow.executorMasterId))
            .limit(1),
          readProfileExtensionsMapSafe(),
        ]);
        if (masterRow) {
          const prevCount = Math.max(0, Number(masterRow.reviewsCount ?? 0));
          const prevRating = Number(masterRow.rating ?? 0);
          const totalScore = prevRating * prevCount + cleanRating;
          const nextCount = prevCount + 1;
          const nextRating = Number((totalScore / nextCount).toFixed(1));

          const singleMap = new Map([[masterRow.id, masterRow]]);
          const masterObj = mapProfileRowToMaster(masterRow, singleMap, extensionsMap);
          const orderObj = mapOrderRow(orderRow, singleMap, true, extensionsMap);
          const gamifRes = rateOrderGamificationUpdate({
            master: { ...masterObj, rating: nextRating, reviewsCount: nextCount, rating_count: nextCount },
            order: orderObj,
            cleanRating,
          });

          await db
            .update(profiles)
            .set({
              rating: nextRating,
              reviewsCount: nextCount,
              ratingScore: getMasterXp(gamifRes.updatedMaster),
            })
            .where(eq(profiles.id, masterRow.id));
          await persistMasterGamificationSafe(gamifRes.updatedMaster);
        }
      }

      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/db/orders/:id/rate:', error);
      res.status(500).json({ error: 'Ошибка сохранения отзыва' });
    }
  });

  app.post('/api/db/masters/:id/block', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '');
      const { isBlocked } = req.body as { isBlocked?: boolean };
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }
      await db.update(profiles).set({ isBlocked: Boolean(isBlocked) }).where(eq(profiles.id, masterId));
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/block:', error);
      res.status(500).json({ error: 'Ошибка обновления блокировки' });
    }
  });

  app.post('/api/db/masters/:id/clear-review', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '');
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }
      await db
        .update(profiles)
        .set({ unconfirmedCancellations: 0, needsAdminReview: false })
        .where(eq(profiles.id, masterId));
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/clear-review:', error);
      res.status(500).json({ error: 'Ошибка сброса предупреждения' });
    }
  });

  app.post('/api/db/masters/:id/debt', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '');
      const { mode, newDebt, reason } = req.body as {
        mode?: 'clear' | 'set';
        newDebt?: number;
        reason?: string;
      };
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }

      const [masterRow] = await db.select().from(profiles).where(eq(profiles.id, masterId)).limit(1);
      if (!masterRow) {
        res.status(404).json({ error: 'Мастер не найден' });
        return;
      }

      const currentDebt = Math.max(0, Number(masterRow.debtBalance ?? 0));
      const prevOldestUnpaidIso = toOptionalIsoString(masterRow.oldestUnpaidDebtAt);
      if (mode === 'clear') {
        const clearRes = await db.transaction(async (trx) => {
          const unpaidRows = await trx
            .select({ orderId: transactionsLedger.orderId })
            .from(transactionsLedger)
            .where(and(eq(transactionsLedger.debtorMasterId, masterId), eq(transactionsLedger.status, 'unpaid')));
          const unpaidOrderIds = Array.from(
            new Set(unpaidRows.map((r) => String(r.orderId || '').trim()).filter(Boolean))
          );

          await trx
            .update(profiles)
            .set({ debtBalance: 0, oldestUnpaidDebtAt: null, isBlocked: false })
            .where(eq(profiles.id, masterId));

          await trx
            .update(transactionsLedger)
            .set({ status: 'paid' })
            .where(and(eq(transactionsLedger.debtorMasterId, masterId), eq(transactionsLedger.status, 'unpaid')));

          if (currentDebt <= 0) {
            return { transaction: null as Transaction | null, unpaidOrderIds };
          }
          const [txRow] = await trx
            .insert(transactionsLedger)
            .values({
              debtorMasterId: masterId,
              type: 'debt_repayment',
              amount: -currentDebt,
              status: 'paid',
              description: `Подтверждена оплата комиссии администратором (${currentDebt} ₽)`,
            })
            .returning();

          return {
            unpaidOrderIds,
            transaction: txRow
              ? ({
                  id: txRow.id,
                  masterId,
                  type: 'debt_payment',
                  amount: Number(txRow.amount),
                  status: 'paid',
                  description: txRow.description,
                  createdAt: toIsoString(txRow.createdAt),
                } satisfies Transaction)
              : null,
          };
        });

        await unlockReferrerBonusesForOrdersInDb({
          orderIds: clearRes.unpaidOrderIds,
          executorMasterId: masterId,
          unlockAllForExecutorMaster: true,
        });

        if (currentDebt > 0 && prevOldestUnpaidIso) {
          const extensionsMap = await readProfileExtensionsMapSafe();
          const masterObj = mapProfileRowToMaster(
            { ...masterRow, debtBalance: 0, oldestUnpaidDebtAt: null, isBlocked: false },
            new Map([[masterRow.id, masterRow]]),
            extensionsMap
          );
          const fastRes = fastDebtPaymentCheck({
            master: masterObj,
            prevOldestUnpaidDebtAt: prevOldestUnpaidIso,
          });
          if (fastRes.awarded) {
            await db
              .update(profiles)
              .set({ ratingScore: getMasterXp(fastRes.updatedMaster) })
              .where(eq(profiles.id, masterId));
            await persistMasterGamificationSafe(fastRes.updatedMaster);
          }
        }

        res.json({ ok: true, transaction: clearRes.transaction });
        return;
      }

      const sanitizedDebt = Math.max(0, Math.round(Number(newDebt) || 0));
      const diff = sanitizedDebt - currentDebt;
      await db
        .update(profiles)
        .set({
          debtBalance: sanitizedDebt,
          oldestUnpaidDebtAt: sanitizedDebt === 0 ? null : masterRow.oldestUnpaidDebtAt ?? new Date(),
        })
        .where(eq(profiles.id, masterId));

      const [txRow] = await db
        .insert(transactionsLedger)
        .values({
          debtorMasterId: masterId,
          type: 'debt_adjustment',
          amount: diff,
          status: sanitizedDebt === 0 ? 'paid' : 'unpaid',
          description: reason?.trim() || `Корректировка долга администратором: ${sanitizedDebt} ₽`,
        })
        .returning();

      res.json({
        ok: true,
        transaction: txRow
          ? {
              id: txRow.id,
              masterId,
              type: 'debt_adjustment' as const,
              amount: Number(txRow.amount),
              status: txRow.status as 'unpaid' | 'paid',
              description: txRow.description,
              createdAt: toIsoString(txRow.createdAt),
            }
          : null,
      });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/debt:', error);
      res.status(500).json({ error: 'Ошибка обновления долга мастера' });
    }
  });

  app.post('/api/db/receipts', async (req: Request, res: Response) => {
    try {
      const {
        masterId,
        masterName,
        amount,
        receiptUrl,
        comment,
        targetType,
        creditorMasterId,
        orderId,
        bankName,
        recipientPhone,
      } = req.body as {
        masterId?: string;
        masterName?: string;
        amount?: number;
        receiptUrl?: string;
        comment?: string;
        targetType?: PaymentReceiptTargetType;
        creditorMasterId?: string;
        orderId?: string;
        bankName?: string;
        recipientPhone?: string;
      };
      if (!isUuid(masterId) || !receiptUrl) {
        res.status(400).json({ error: 'Укажите профиль мастера и чек оплаты' });
        return;
      }
      const cleanTargetType: PaymentReceiptTargetType =
        targetType === 'p2p_master' ? 'p2p_master' : 'platform';
      const cleanCreditorId =
        cleanTargetType === 'p2p_master' && isUuid(creditorMasterId) ? creditorMasterId : null;
      const cleanOrderId = isUuid(orderId) ? orderId : null;
      const cleanBankName = bankName?.trim() || null;
      const cleanRecipientPhone = recipientPhone?.trim() || null;
      const cleanAmount = Math.max(0, Math.round(Number(amount) || 0));

      let creditorName = '';
      if (cleanCreditorId) {
        const [creditorRow] = await db
          .select({ fullName: profiles.fullName })
          .from(profiles)
          .where(eq(profiles.id, cleanCreditorId))
          .limit(1);
        creditorName = creditorRow?.fullName || '';
      }

      const targetText =
        cleanTargetType === 'p2p_master'
          ? `перевод P2P мастеру ${creditorName || 'поставщику'}`
          : 'оплату комиссии площадки';
      const bankDetails = cleanBankName ? ` через ${cleanBankName}` : '';

      const notifInserts: Array<typeof appNotifications.$inferInsert> = [
        {
          targetRole: 'admin',
          targetMasterId: masterId,
          title: `Чек СБП от ${masterName || 'мастера'}`,
          message: `Мастер прикрепил чек (${targetText}${bankDetails}, ${cleanAmount} ₽).`,
        },
      ];
      if (cleanTargetType === 'p2p_master' && cleanCreditorId) {
        notifInserts.push({
          targetRole: 'master',
          targetMasterId: cleanCreditorId,
          kind: 'system',
          senderName: masterName || 'Коллега',
          title: `Входящий перевод по СБП: ${cleanAmount} ₽`,
          message: `${masterName || 'Мастер'} отправил перевод${bankDetails} и прикрепил чек. Проверьте поступление и подтвердите в профиле.`,
        });
      }

      const [[receiptRow], insertedNotifs] = await Promise.all([
        db
          .insert(paymentReceipts)
          .values({
            masterId,
            targetType: cleanTargetType,
            creditorMasterId: cleanCreditorId,
            orderId: cleanOrderId,
            bankName: cleanBankName,
            recipientPhone: cleanRecipientPhone,
            amount: cleanAmount,
            receiptUrl,
            comment: comment?.trim() || null,
            status: 'pending',
          })
          .returning(),
        db.insert(appNotifications).values(notifInserts).returning(),
      ]);

      const adminNotifRow = insertedNotifs[0];
      for (const n of insertedNotifs) {
        if (n.targetRole === 'admin') {
          void sendPushToAdmins({
            title: n.title,
            body: n.message,
            tag: `notif-${n.id}`,
            eventId: n.id,
          });
        } else if (n.targetMasterId) {
          void sendPushToUser(n.targetMasterId, {
            title: n.title,
            body: n.message,
            tag: `notif-${n.id}`,
            eventId: n.id,
          });
        }
      }
      emitOrdersChanged({
        reason: 'receipt_created',
        orderId: cleanOrderId ?? undefined,
        targetMasterIds: cleanCreditorId ? [masterId, cleanCreditorId] : [masterId],
      });

      res.json({
        receipt: {
          id: receiptRow.id,
          masterId: receiptRow.masterId,
          targetType: cleanTargetType,
          creditorMasterId: receiptRow.creditorMasterId ?? undefined,
          orderId: receiptRow.orderId ?? undefined,
          bankName: receiptRow.bankName ?? undefined,
          recipientPhone: receiptRow.recipientPhone ?? undefined,
          amount: Number(receiptRow.amount),
          receiptUrl: receiptRow.receiptUrl,
          comment: receiptRow.comment ?? undefined,
          status: 'pending' as const,
          createdAt: toIsoString(receiptRow.createdAt),
        },
        notification: adminNotifRow
          ? {
              id: adminNotifRow.id,
              targetRole: 'admin' as const,
              targetMasterId: masterId,
              title: adminNotifRow.title,
              message: adminNotifRow.message,
              isRead: false,
              createdAt: toIsoString(adminNotifRow.createdAt),
            }
          : null,
      });
    } catch (error) {
      console.error('Error in POST /api/db/receipts:', error);
      res.status(500).json({ error: 'Ошибка отправки чека оплаты' });
    }
  });

  async function settleReceiptInDb(params: {
    receiptId: string;
    expectedMasterId?: string;
    expectedCreditorMasterId?: string;
    confirmedByLabel: string;
  }): Promise<{
    transaction: Transaction | null;
    settledAmount: number;
    nextDebtBalance: number;
    nextIsBlocked: boolean;
    debtorMasterId: string;
    receiptTargetType: PaymentReceiptTargetType;
    paidOrderIds: string[];
  }> {
    const settleRes = await db.transaction(async (trx) => {
      const [receiptRow] = await trx
        .select()
        .from(paymentReceipts)
        .where(eq(paymentReceipts.id, params.receiptId))
        .limit(1);
      if (!receiptRow) {
        throw new Error('Чек не найден');
      }
      if (receiptRow.status !== 'pending') {
        throw new Error('Этот чек уже обработан');
      }
      if (params.expectedMasterId && receiptRow.masterId !== params.expectedMasterId) {
        throw new Error('Мастер в чеке не совпадает');
      }
      if (params.expectedCreditorMasterId) {
        if (
          receiptRow.targetType !== 'p2p_master' ||
          receiptRow.creditorMasterId !== params.expectedCreditorMasterId
        ) {
          throw new Error('Подтвердить может только мастер-получатель этого P2P-перевода');
        }
      }

      const targetMasterId = receiptRow.masterId;
      const receiptTargetType: PaymentReceiptTargetType =
        receiptRow.targetType === 'p2p_master' ? 'p2p_master' : 'platform';
      const creditorId = receiptRow.creditorMasterId ?? null;

      await trx
        .update(paymentReceipts)
        .set({ status: 'approved', reviewedAt: new Date() })
        .where(eq(paymentReceipts.id, params.receiptId));

      const [masterRow] = await trx
        .select()
        .from(profiles)
        .where(eq(profiles.id, targetMasterId))
        .limit(1);
      const prevOldestIso = toOptionalIsoString(masterRow?.oldestUnpaidDebtAt);
      const currentDebt = Math.max(0, Number(masterRow?.debtBalance ?? 0));
      const receiptAmount = Math.max(0, Number(receiptRow.amount ?? 0));
      const settledAmount =
        currentDebt > 0 ? Math.min(currentDebt, receiptAmount > 0 ? receiptAmount : currentDebt) : 0;
      const nextDebtBalance = Math.max(0, currentDebt - settledAmount);
      const nextIsBlocked = nextDebtBalance === 0 ? false : Boolean(masterRow?.isBlocked);

      await trx
        .update(profiles)
        .set({
          debtBalance: nextDebtBalance,
          oldestUnpaidDebtAt: nextDebtBalance === 0 ? null : masterRow?.oldestUnpaidDebtAt ?? null,
          isBlocked: nextIsBlocked,
        })
        .where(eq(profiles.id, targetMasterId));

      const unpaidLedger = await trx
        .select()
        .from(transactionsLedger)
        .where(
          and(
            eq(transactionsLedger.debtorMasterId, targetMasterId),
            eq(transactionsLedger.status, 'unpaid')
          )
        )
        .orderBy(asc(transactionsLedger.createdAt));

      const matchingIds: string[] = [];
      const paidOrderIdSet = new Set<string>();
      if (receiptRow.orderId) {
        paidOrderIdSet.add(receiptRow.orderId);
      }
      let budget = settledAmount;
      for (const tx of unpaidLedger) {
        const isMatch =
          receiptTargetType === 'p2p_master'
            ? (tx.type === 'referral_fee' || tx.type === 'lead_bonus') &&
              Boolean(creditorId) &&
              tx.creditorMasterId === creditorId
            : tx.type === 'platform_fee' ||
              ((tx.type === 'referral_fee' || tx.type === 'lead_bonus') && !tx.creditorMasterId);
        if (!isMatch) continue;
        const txAmt = Math.max(0, Number(tx.amount ?? 0));
        if (txAmt <= budget || nextDebtBalance === 0) {
          matchingIds.push(tx.id);
          if (tx.orderId) paidOrderIdSet.add(tx.orderId);
          budget = Math.max(0, budget - txAmt);
        }
      }

      if (nextDebtBalance === 0) {
        for (const tx of unpaidLedger) {
          if (tx.orderId) paidOrderIdSet.add(tx.orderId);
        }
        await trx
          .update(transactionsLedger)
          .set({ status: 'paid' })
          .where(
            and(
              eq(transactionsLedger.debtorMasterId, targetMasterId),
              eq(transactionsLedger.status, 'unpaid')
            )
          );
      } else if (matchingIds.length > 0) {
        await trx
          .update(transactionsLedger)
          .set({ status: 'paid' })
          .where(inArray(transactionsLedger.id, matchingIds));
      }

      const paidOrderIds = Array.from(paidOrderIdSet);

      let creditorName = '';
      if (creditorId) {
        const [credRow] = await trx
          .select({ fullName: profiles.fullName })
          .from(profiles)
          .where(eq(profiles.id, creditorId))
          .limit(1);
        creditorName = credRow?.fullName || '';
      }

      if (settledAmount <= 0) {
        return {
          transaction: null,
          settledAmount: 0,
          nextDebtBalance,
          nextIsBlocked,
          debtorMasterId: targetMasterId,
          receiptTargetType,
          paidOrderIds,
          masterRow,
          prevOldestIso,
        };
      }

      const targetDesc =
        receiptTargetType === 'p2p_master'
          ? `P2P оплата по СБП мастеру ${creditorName || ''}`.trim()
          : 'Оплата комиссии площадки по СБП';
      const bankNote = receiptRow.bankName ? ` (${receiptRow.bankName})` : '';

      const [txRow] = await trx
        .insert(transactionsLedger)
        .values({
          debtorMasterId: targetMasterId,
          creditorMasterId: receiptTargetType === 'p2p_master' ? creditorId : null,
          type: 'debt_repayment',
          amount: -settledAmount,
          status: 'paid',
          description: `${targetDesc}${bankNote} — ${params.confirmedByLabel} (${settledAmount} ₽)`,
        })
        .returning();

      if (receiptTargetType === 'p2p_master' && params.expectedCreditorMasterId) {
        await trx.insert(appNotifications).values({
          targetRole: 'master',
          targetMasterId,
          kind: 'system',
          senderName: creditorName || 'Коллега',
          title: `P2P-перевод ${settledAmount} ₽ подтверждён`,
          message: `Мастер ${creditorName || ''} подтвердил получение оплаты по СБП. Остаток вашего долга: ${nextDebtBalance} ₽.`,
        });
      }

      return {
        settledAmount,
        nextDebtBalance,
        nextIsBlocked,
        debtorMasterId: targetMasterId,
        receiptTargetType,
        paidOrderIds,
        masterRow,
        prevOldestIso,
        transaction: txRow
          ? ({
              id: txRow.id,
              masterId: targetMasterId,
              creditorMasterId: txRow.creditorMasterId ?? undefined,
              type: 'debt_payment',
              amount: Number(txRow.amount),
              status: 'paid',
              description: txRow.description,
              createdAt: toIsoString(txRow.createdAt),
            } satisfies Transaction)
          : null,
      };
    });

    if (
      settleRes.settledAmount > 0 &&
      settleRes.nextDebtBalance === 0 &&
      settleRes.prevOldestIso &&
      settleRes.masterRow
    ) {
      const extensionsMap = await readProfileExtensionsMapSafe();
      const masterObj = mapProfileRowToMaster(
        {
          ...settleRes.masterRow,
          debtBalance: 0,
          oldestUnpaidDebtAt: null,
          isBlocked: settleRes.nextIsBlocked,
        },
        new Map([[settleRes.debtorMasterId, settleRes.masterRow]]),
        extensionsMap
      );
      const fastRes = fastDebtPaymentCheck({
        master: masterObj,
        prevOldestUnpaidDebtAt: settleRes.prevOldestIso,
      });
      if (fastRes.awarded) {
        await db
          .update(profiles)
          .set({ ratingScore: getMasterXp(fastRes.updatedMaster) })
          .where(eq(profiles.id, settleRes.debtorMasterId));
        await persistMasterGamificationSafe(fastRes.updatedMaster);
      }
    }

    return {
      transaction: settleRes.transaction,
      settledAmount: settleRes.settledAmount,
      nextDebtBalance: settleRes.nextDebtBalance,
      nextIsBlocked: settleRes.nextIsBlocked,
      debtorMasterId: settleRes.debtorMasterId,
      receiptTargetType: settleRes.receiptTargetType,
      paidOrderIds: settleRes.paidOrderIds,
    };
  }

  app.post('/api/db/receipts/:id/approve', async (req: Request, res: Response) => {
    try {
      const receiptId = String(req.params.id || '');
      const { masterId } = req.body as { masterId?: string };
      if (!isUuid(receiptId) || (masterId && !isUuid(masterId))) {
        res.status(400).json({ error: 'Некорректные ID' });
        return;
      }

      const settled = await settleReceiptInDb({
        receiptId,
        expectedMasterId: masterId,
        confirmedByLabel: 'подтверждено администратором',
      });

      if (settled.receiptTargetType === 'platform' && settled.settledAmount > 0) {
        await unlockReferrerBonusesForOrdersInDb({
          orderIds: settled.paidOrderIds,
          executorMasterId: settled.debtorMasterId,
          unlockAllForExecutorMaster: settled.nextDebtBalance === 0,
        });
      }

      const approveTitle = 'Чек оплаты подтверждён';
      const approveBody = `Зачтено ${settled.settledAmount.toLocaleString('ru-RU')} ₽. Остаток долга: ${settled.nextDebtBalance.toLocaleString('ru-RU')} ₽.`;
      void db
        .insert(appNotifications)
        .values({
          targetRole: 'master',
          targetMasterId: settled.debtorMasterId,
          kind: 'system',
          senderName: 'Администратор',
          title: approveTitle,
          message: approveBody,
        })
        .catch(() => {});
      void sendPushToUser(settled.debtorMasterId, {
        title: approveTitle,
        body: approveBody,
        tag: `receipt-approved-${receiptId}`,
        eventId: `receipt-approved-${receiptId}`,
        url: '/?tab=profile',
        incrementBadge: true,
      });
      emitOrdersChanged({
        reason: 'receipt_settled',
        targetMasterIds: [settled.debtorMasterId],
      });

      res.json({
        ok: true,
        transaction: settled.transaction,
        settledAmount: settled.settledAmount,
        nextDebtBalance: settled.nextDebtBalance,
        nextIsBlocked: settled.nextIsBlocked,
      });
    } catch (error) {
      console.error('Error in POST /api/db/receipts/:id/approve:', error);
      res.status(500).json({
        error: error instanceof Error ? error.message : 'Ошибка подтверждения чека',
      });
    }
  });

  app.post('/api/db/receipts/:id/confirm-p2p', async (req: Request, res: Response) => {
    try {
      const receiptId = String(req.params.id || '');
      const { creditorMasterId } = req.body as { creditorMasterId?: string };
      if (!isUuid(receiptId) || !isUuid(creditorMasterId)) {
        res.status(400).json({ error: 'Некорректный ID чека или мастера-получателя' });
        return;
      }

      const settled = await settleReceiptInDb({
        receiptId,
        expectedCreditorMasterId: creditorMasterId,
        confirmedByLabel: 'подтверждено мастером-получателем',
      });

      void sendPushToUser(settled.debtorMasterId, {
        title: `P2P-перевод ${settled.settledAmount.toLocaleString('ru-RU')} ₽ подтверждён`,
        body: `Коллега подтвердил получение перевода. Остаток вашего долга: ${settled.nextDebtBalance.toLocaleString('ru-RU')} ₽.`,
        tag: `receipt-p2p-${receiptId}`,
        eventId: `receipt-p2p-${receiptId}`,
        url: '/?tab=profile',
        incrementBadge: true,
      });
      emitOrdersChanged({
        reason: 'receipt_settled',
        targetMasterIds: [settled.debtorMasterId, creditorMasterId],
      });

      res.json({
        ok: true,
        transaction: settled.transaction,
        settledAmount: settled.settledAmount,
        nextDebtBalance: settled.nextDebtBalance,
        nextIsBlocked: settled.nextIsBlocked,
        debtorMasterId: settled.debtorMasterId,
      });
    } catch (error) {
      console.error('Error in POST /api/db/receipts/:id/confirm-p2p:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Ошибка подтверждения получения P2P-перевода',
      });
    }
  });

  app.post('/api/db/masters/:id/telegram', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '');
      const { chatId, username, enabled } = req.body as {
        chatId?: string;
        username?: string;
        enabled?: boolean;
      };
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }

      const cleanChatId = String(chatId || '').trim() || null;
      if (cleanChatId && !/^-?\d{5,20}$/.test(cleanChatId)) {
        res.status(400).json({ error: 'Некорректный числовой Telegram Chat ID' });
        return;
      }

      const cleanUsername = normalizeTelegramUsername(username) ?? null;
      await db
        .update(profiles)
        .set({
          telegramChatId: cleanChatId,
          telegramUsername: cleanUsername,
          telegramNotificationsEnabled: Boolean(enabled && cleanChatId),
        })
        .where(eq(profiles.id, masterId));

      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/telegram:', error);
      res.status(500).json({ error: 'Ошибка сохранения Telegram-привязки' });
    }
  });

  app.post('/api/db/masters/:id/avito', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '');
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }
      const body = req.body as Omit<MasterIntegration, 'updatedAt'>;
      const now = new Date();

      const [existingRow] = await db
        .select({ avitoUserId: masterIntegrations.avitoUserId })
        .from(masterIntegrations)
        .where(eq(masterIntegrations.masterId, masterId))
        .limit(1);

      const resolvedAvitoUserId =
        body.avitoUserId !== undefined
          ? body.avitoUserId || null
          : existingRow?.avitoUserId ?? null;

      const mode = body.mode || 'manual_phrase';
      const triggerPhrase = body.triggerPhrase?.trim() || 'передам напарнику, #биржа';
      const autoReplyText =
        body.autoReplyText?.trim() ||
        'Здравствуйте! Сейчас на объекте, передаю вашу заявку напарнику.';
      const isActive = Boolean(body.isActive);

      const [data] = await db
        .insert(masterIntegrations)
        .values({
          masterId,
          avitoUserId: resolvedAvitoUserId,
          mode,
          triggerPhrase,
          autoReplyText,
          isActive,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: masterIntegrations.masterId,
          set: {
            avitoUserId: resolvedAvitoUserId,
            mode,
            triggerPhrase,
            autoReplyText,
            isActive,
            updatedAt: now,
          },
        })
        .returning();

      res.json({
        integration: {
          masterId: data.masterId,
          avitoUserId: data.avitoUserId ?? undefined,
          mode: (data.mode as AvitoIntegrationMode) ?? 'manual_phrase',
          triggerPhrase: data.triggerPhrase,
          autoReplyText: data.autoReplyText,
          isActive: Boolean(data.isActive),
          updatedAt: toIsoString(data.updatedAt),
        },
      });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/avito:', error);
      res.status(500).json({ error: 'Ошибка сохранения настроек Авито' });
    }
  });

  app.delete('/api/db/masters/:id/avito', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '');
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }
      await db
        .update(masterIntegrations)
        .set({ isActive: false, mode: 'off', updatedAt: new Date() })
        .where(eq(masterIntegrations.masterId, masterId));
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in DELETE /api/db/masters/:id/avito:', error);
      res.status(500).json({ error: 'Ошибка отключения интеграции Авито' });
    }
  });

  app.post('/api/db/notifications/read', async (_req: Request, res: Response) => {
    try {
      await db
        .update(appNotifications)
        .set({ isRead: true })
        .where(eq(appNotifications.isRead, false));
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/db/notifications/read:', error);
      res.status(500).json({ error: 'Ошибка обновления уведомлений' });
    }
  });

  app.put('/api/db/profiles/:masterId/extensions/:namespace', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.masterId || '').trim();
      const namespace = String(req.params.namespace || '').trim();
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID профиля' });
        return;
      }
      if (!/^[a-z0-9_-]{1,64}$/i.test(namespace)) {
        res.status(400).json({ error: 'Некорректное имя пространства расширений' });
        return;
      }
      const existingProfile = await db
        .select({ id: profiles.id })
        .from(profiles)
        .where(eq(profiles.id, masterId))
        .limit(1);
      if (existingProfile.length === 0) {
        res.status(404).json({ error: 'Профиль не найден' });
        return;
      }

      const rawData = (req.body as { data?: unknown })?.data;
      const safeData: Record<string, unknown> =
        rawData && typeof rawData === 'object' && !Array.isArray(rawData)
          ? (rawData as Record<string, unknown>)
          : {};

      const existingExt = await db
        .select({ id: profileExtensions.id })
        .from(profileExtensions)
        .where(and(eq(profileExtensions.profileId, masterId), eq(profileExtensions.namespace, namespace)))
        .limit(1);

      const now = new Date();
      if (existingExt.length > 0) {
        await db
          .update(profileExtensions)
          .set({ dataJson: safeData, updatedAt: now })
          .where(eq(profileExtensions.id, existingExt[0].id));
      } else {
        await db.insert(profileExtensions).values({
          profileId: masterId,
          namespace,
          dataJson: safeData,
          createdAt: now,
          updatedAt: now,
        });
      }

      res.json({ ok: true, profileId: masterId, namespace, data: safeData });
    } catch (error) {
      console.error('Error in PUT /api/db/profiles/:masterId/extensions/:namespace:', error);
      res.status(500).json({ error: 'Ошибка сохранения расширений профиля' });
    }
  });

  app.get('/api/health/integrity', async (_req: Request, res: Response) => {
    if (!isCloudSqlConfigured()) {
      res.status(503).json({ ok: false, configured: false });
      return;
    }
    try {
      const [countsRes, colsRes, tablesRes] = await Promise.all([
        pool.query(`
          SELECT
            (SELECT count(*)::int FROM profiles) AS profiles_count,
            (SELECT count(*)::int FROM chat_threads) AS chat_threads_count,
            (SELECT count(*)::int FROM chat_messages) AS chat_messages_count,
            (SELECT count(*)::int FROM orders) AS orders_count
        `),
        pool.query(
          "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles'"
        ),
        pool.query(
          "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
        ),
      ]);

      const presentCols = new Set(colsRes.rows.map((r: { column_name: string }) => r.column_name));
      const presentTables = new Set(tablesRes.rows.map((r: { table_name: string }) => r.table_name));
      const missingProfileColumns = CORE_PROFILE_COLUMNS.filter((c) => !presentCols.has(c));
      const missingChatTables = CORE_CHAT_TABLES.filter((t) => !presentTables.has(t));
      const counts = countsRes.rows[0] ?? {};

      res.json({
        ok: missingProfileColumns.length === 0 && missingChatTables.length === 0,
        configured: true,
        profilesCount: Number(counts.profiles_count ?? 0),
        chatThreadsCount: Number(counts.chat_threads_count ?? 0),
        chatMessagesCount: Number(counts.chat_messages_count ?? 0),
        ordersCount: Number(counts.orders_count ?? 0),
        missingProfileColumns,
        missingChatTables,
        profileExtensionsReady: presentTables.has('profile_extensions'),
      });
    } catch (error) {
      console.error('Error in GET /api/health/integrity:', error);
      res.status(500).json({
        ok: false,
        configured: true,
        error: error instanceof Error ? error.message : 'Integrity check failed',
      });
    }
  });

  app.post('/api/db/masters/:id/boosters/activate', async (req: Request, res: Response) => {
    try {
      const masterId = String(req.params.id || '').trim();
      const { boosterId, targetOrderId } = (req.body || {}) as {
        boosterId?: string;
        targetOrderId?: string;
      };
      if (!isUuid(masterId) || !boosterId) {
        res.status(400).json({ error: 'Некорректные параметры активации бустера' });
        return;
      }

      const [profileRows, orderRows, extensionsMap] = await Promise.all([
        db.select().from(profiles),
        db.select().from(orders).where(isNull(orders.deletedAt)),
        readProfileExtensionsMapSafe(),
      ]);
      const profileMap = new Map(profileRows.map((p) => [p.id, p]));
      const masterRow = profileMap.get(masterId);
      if (!masterRow) {
        res.status(404).json({ error: 'Профиль мастера не найден' });
        return;
      }

      const masterObj = mapProfileRowToMaster(masterRow, profileMap, extensionsMap);
      const mappedOrders = orderRows.map((o) => mapOrderRow(o, profileMap, true, extensionsMap));
      const activation = activateBoosterCard({
        master: masterObj,
        boosterId,
        targetOrderId,
        orders: mappedOrders,
      });

      if (!activation.ok) {
        res.status(400).json({ error: activation.error });
        return;
      }

      await persistMasterGamificationSafe(activation.updatedMaster);
      if (activation.updatedOrder) {
        emitOrdersChanged({
          reason: 'order_stage',
          orderId: activation.updatedOrder.id,
          orderNumber: activation.updatedOrder.number,
          city: normalizeCity(activation.updatedOrder.city),
        });
      }

      res.json({
        ok: true,
        master: activation.updatedMaster,
        order: activation.updatedOrder,
      });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/boosters/activate:', error);
      res.status(500).json({ error: 'Ошибка активации бустера' });
    }
  });

  app.post('/api/db/masters/:id/xp', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const masterId = String(req.params.id || '').trim();
      const { delta, reason } = (req.body || {}) as { delta?: number; reason?: string };
      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }
      const cleanDelta = Math.round(Number(delta) || 0);
      if (!Number.isFinite(cleanDelta) || cleanDelta === 0) {
        res.status(400).json({ error: 'Укажите ненулевое изменение баллов' });
        return;
      }

      const [profileRows, extensionsMap] = await Promise.all([
        db.select().from(profiles),
        readProfileExtensionsMapSafe(),
      ]);
      const profileMap = new Map(profileRows.map((p) => [p.id, p]));
      const masterRow = profileMap.get(masterId);
      if (!masterRow) {
        res.status(404).json({ error: 'Мастер не найден' });
        return;
      }

      const masterObj = mapProfileRowToMaster(masterRow, profileMap, extensionsMap);
      const result = applyMasterXpEvent(masterObj, {
        delta: cleanDelta,
        reason: String(reason || '').trim() || `Корректировка администратором (${cleanDelta > 0 ? `+${cleanDelta}` : cleanDelta})`,
        category: 'admin_adjustment',
      });

      await db
        .update(profiles)
        .set({ ratingScore: getMasterXp(result.updatedMaster) })
        .where(eq(profiles.id, masterId));
      await persistMasterGamificationSafe(result.updatedMaster);

      res.json({
        ok: true,
        master: result.updatedMaster,
        entry: result.entry,
      });
    } catch (error) {
      console.error('Error in POST /api/db/masters/:id/xp:', error);
      res.status(500).json({ error: 'Ошибка изменения баллов мастера' });
    }
  });

  // -------------------------------------------------------------------------
  // P2P Offset (Client-Referrer Payout Requests & Settlement via profile_extensions)
  // -------------------------------------------------------------------------

  async function settlePayoutRequestInDb(
    requestId: string,
    opts: { requireClientPhone?: string; actorLabel: string }
  ): Promise<
    | {
        ok: true;
        request: PayoutRequest;
        transaction: Transaction;
        nextMasterDebt: number;
        nextClientBonusBalance: number;
      }
    | { ok: false; status: number; error: string }
  > {
    const reqPid = deterministicUuid(`payout_request:${requestId}`);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${P2P_REQUEST_NS}:${reqPid}`]);

      const reqRes = await client.query<{ data_json: unknown }>(
        `SELECT data_json FROM profile_extensions
         WHERE profile_id = $1 AND namespace = $2
         LIMIT 1 FOR UPDATE`,
        [reqPid, P2P_REQUEST_NS]
      );
      const row = reqRes.rows.length > 0 ? normalizePayoutRequestJson(reqRes.rows[0].data_json) : null;
      if (!row) {
        await client.query('ROLLBACK');
        return { ok: false, status: 404, error: 'Заявка на вывод не найдена.' };
      }

      if (opts.requireClientPhone) {
        const callerDigits = normalizePhoneDigits(opts.requireClientPhone);
        const ownerDigits = normalizePhoneDigits(row.clientPhone);
        if (!callerDigits || callerDigits !== ownerDigits) {
          await client.query('ROLLBACK');
          return { ok: false, status: 403, error: 'Подтвердить получение может только автор заявки.' };
        }
      }

      if (row.status !== 'awaiting_confirmation') {
        await client.query('ROLLBACK');
        return {
          ok: false,
          status: 409,
          error:
            row.status === 'completed'
              ? 'Заявка уже подтверждена и зачтена.'
              : 'Заявка ещё не оплачена мастером.',
        };
      }

      if (!row.assigned_master_id || !isUuid(row.assigned_master_id)) {
        await client.query('ROLLBACK');
        return { ok: false, status: 409, error: 'К заявке не привязан мастер-отправитель.' };
      }

      const amount = Math.max(0, Math.round(Number(row.amount) || 0));

      const masterUpdate = await client.query<{ debt_balance: number }>(
        `UPDATE profiles
         SET debt_balance = GREATEST(0, COALESCE(debt_balance, 0) - $1),
             oldest_unpaid_debt_at = CASE
               WHEN GREATEST(0, COALESCE(debt_balance, 0) - $1) = 0 THEN NULL
               ELSE oldest_unpaid_debt_at
             END
         WHERE id = $2
         RETURNING debt_balance`,
        [amount, row.assigned_master_id]
      );
      if (masterUpdate.rows.length === 0) {
        await client.query('ROLLBACK');
        return { ok: false, status: 404, error: 'Профиль мастера-отправителя не найден.' };
      }
      const nextMasterDebt = Math.max(0, Math.round(Number(masterUpdate.rows[0].debt_balance) || 0));

      const clientKey = normalizeClientPayoutKey(row.clientPhone) || row.clientId;
      const clientPid = deterministicUuid(`client_payout:${clientKey}`);
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${P2P_CLIENT_PROFILE_NS}:${clientPid}`]);
      const clientRes = await client.query<{ data_json: unknown }>(
        `SELECT data_json FROM profile_extensions
         WHERE profile_id = $1 AND namespace = $2
         LIMIT 1 FOR UPDATE`,
        [clientPid, P2P_CLIENT_PROFILE_NS]
      );
      const clientProfile =
        clientRes.rows.length > 0 ? normalizeClientPayoutProfileJson(clientRes.rows[0].data_json) : null;
      const rowPhoneDigits = normalizePhoneDigits(row.clientPhone);
      const dbClientProfiles =
        rowPhoneDigits.length >= 10
          ? (
              await client.query<{ id: string; phone: string; role: string; earned_referral_balance: number | null }>(
                `SELECT id, phone, role, earned_referral_balance FROM profiles WHERE role = 'client'`
              )
            ).rows.filter((p) => normalizePhoneDigits(p.phone) === rowPhoneDigits)
          : [];
      const dbClientRow = dbClientProfiles[0] ?? null;
      const dbBalanceBefore = Math.max(0, Math.round(Number(dbClientRow?.earned_referral_balance) || 0));
      const effectiveBefore = Math.max(clientProfile?.client_bonus_balance ?? 0, dbBalanceBefore);
      const nowIso = new Date().toISOString();
      const nextClientBonusBalance = Math.max(0, effectiveBefore - amount);

      if (dbClientRow) {
        await client.query(
          `UPDATE profiles
           SET earned_referral_balance = $1
           WHERE id = $2`,
          [nextClientBonusBalance, dbClientRow.id]
        );
      }

      if (clientProfile) {
        const updatedProfile: ClientPayoutProfile = {
          ...clientProfile,
          client_bonus_balance: nextClientBonusBalance,
          updatedAt: nowIso,
        };
        await upsertProfileExtensionTx(
          client,
          clientPid,
          P2P_CLIENT_PROFILE_NS,
          updatedProfile as unknown as Record<string, unknown>
        );
      }

      let offsetPaidOrderIds: string[] = [];
      if (nextMasterDebt === 0) {
        const unpaidRes = await client.query<{ order_id: string | null }>(
          `SELECT order_id FROM transactions_ledger
           WHERE debtor_master_id = $1 AND status = 'unpaid'`,
          [row.assigned_master_id]
        );
        offsetPaidOrderIds = Array.from(
          new Set(unpaidRes.rows.map((r) => String(r.order_id || '').trim()).filter(Boolean))
        );
        await client.query(
          `UPDATE transactions_ledger
           SET status = 'paid'
           WHERE debtor_master_id = $1 AND status = 'unpaid'`,
          [row.assigned_master_id]
        );
      }

      const txId = crypto.randomUUID();
      const description = `Взаимозачёт: мастер → реферер (${maskReferrerNameForMaster(row.clientName)}, ${opts.actorLabel})`;
      await client.query(
        `INSERT INTO transactions_ledger (id, debtor_master_id, creditor_master_id, order_id, type, amount, status, description, created_at)
         VALUES ($1, $2, NULL, NULL, 'p2p_offset', $3, 'paid', $4, NOW())`,
        [txId, row.assigned_master_id, amount, description]
      );

      const updatedReq: PayoutRequest = {
        ...row,
        status: 'completed',
        completedAt: nowIso,
        updatedAt: nowIso,
      };
      await upsertProfileExtensionTx(
        client,
        reqPid,
        P2P_REQUEST_NS,
        updatedReq as unknown as Record<string, unknown>
      );

      await client.query('COMMIT');

      if (nextMasterDebt === 0) {
        await unlockReferrerBonusesForOrdersInDb({
          orderIds: offsetPaidOrderIds,
          executorMasterId: row.assigned_master_id,
          unlockAllForExecutorMaster: true,
        });
      }

      emitOrdersChanged({
        reason: 'receipt_settled',
      });

      return {
        ok: true,
        request: updatedReq,
        transaction: {
          id: txId,
          masterId: row.assigned_master_id,
          type: 'p2p_offset',
          amount,
          status: 'paid',
          description,
          createdAt: nowIso,
        },
        nextMasterDebt,
        nextClientBonusBalance,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error in settlePayoutRequestInDb:', err);
      return { ok: false, status: 500, error: 'Ошибка проведения взаимозачёта.' };
    } finally {
      client.release();
    }
  }

  app.get('/api/db/client/payout-profile', async (req: Request, res: Response) => {
    try {
      const phone = String(req.query.phone || '').trim();
      const shouldEnsure = String(req.query.ensure || '') === '1';
      const clientNameParam = String(req.query.name || '').trim();
      const clientCityParam = String(req.query.city || '').trim();
      const refCodeParam = normalizeReferralCode(String(req.query.refCode || ''));
      const key = normalizeClientPayoutKey(phone);
      const phoneDigits = normalizePhoneDigits(phone);
      if (!key) {
        res.status(400).json({ error: 'Укажите корректный телефон заказчика.' });
        return;
      }

      // 1) Read optional payout profile metadata from profile_extensions only if present (never fail on missing table)
      let extProfile: ClientPayoutProfile | null = null;
      try {
        const clientPid = deterministicUuid(`client_payout:${key}`);
        const result = await pool.query<{ data_json: unknown }>(
          `SELECT data_json FROM profile_extensions
           WHERE profile_id = $1 AND namespace = $2
           ORDER BY updated_at DESC LIMIT 1`,
          [clientPid, P2P_CLIENT_PROFILE_NS]
        );
        extProfile =
          result.rows.length > 0 ? normalizeClientPayoutProfileJson(result.rows[0].data_json) : null;
      } catch (extErr) {
        console.warn(
          'Non-fatal: payout profile extension read skipped:',
          extErr instanceof Error ? extErr.message : String(extErr)
        );
      }

      // 2) Always resolve real client profile + unique CL-XXXX invite code + referral counts from `profiles`
      const allProfiles = await db.select().from(profiles);
      let clientRow = allProfiles.find(
        (p) => p.role === 'client' && phoneDigits.length >= 10 && normalizePhoneDigits(p.phone) === phoneDigits
      );

      if (clientRow && !(clientRow.inviteCode || '').trim()) {
        const generated = generateClientInviteCode(allProfiles.map((p) => p.inviteCode));
        const [updated] = await db
          .update(profiles)
          .set({ inviteCode: generated })
          .where(eq(profiles.id, clientRow.id))
          .returning();
        if (updated) clientRow = updated;
      } else if (!clientRow && shouldEnsure && phoneDigits.length >= 10) {
        let inviter: ProfileRow | undefined;
        if (refCodeParam) {
          const found = allProfiles.find(
            (p) =>
              (p.inviteCode || '').trim().toUpperCase() === refCodeParam &&
              (p.role === 'master' || p.role === 'admin' || p.role === 'client')
          );
          if (found) {
            const foundDigits = normalizePhoneDigits(found.phone);
            if (!(foundDigits.length >= 10 && foundDigits === phoneDigits)) {
              inviter = found;
            }
          }
        }
        const generated = generateClientInviteCode(allProfiles.map((p) => p.inviteCode));
        const [created] = await db
          .insert(profiles)
          .values({
            role: 'client',
            fullName: clientNameParam || 'Заказчик',
            phone,
            city: normalizeCity(clientCityParam || DEFAULT_CITY),
            inviteCode: generated,
            invitedBy: inviter ? inviter.id : null,
            verifiedByInvite: Boolean(inviter),
            rating: 0,
            ratingScore: 0,
            reviewsCount: 0,
            isBlocked: false,
            debtBalance: 0,
            earnedReferralBalance: 0,
            isAdmin: false,
            adminLevel: 'moderator',
          })
          .returning();
        if (created) {
          clientRow = created;
          if (inviter) {
            await persistReferralAttributionSafe({
              childId: created.id,
              inviterId: inviter.id,
              childRole: 'client',
              effectiveRefCode: refCodeParam || normalizeReferralCode(inviter.inviteCode),
            });
          }
        }
      }

      const refreshedProfiles = clientRow && !allProfiles.some((p) => p.id === clientRow!.id)
        ? [...allProfiles, clientRow]
        : allProfiles;
      const counts = clientRow
        ? countInvitedByRole(refreshedProfiles, clientRow.id)
        : { invitedClientsCount: 0, invitedMastersCount: 0 };
      const inviterRow = clientRow?.invitedBy
        ? refreshedProfiles.find((p) => p.id === clientRow!.invitedBy)
        : undefined;

      const clientBonusHistory = getReferrerBonusHistoryForProfile(clientRow?.id, clientRow?.phone || phone);
      const pendingBonusBalance = clientBonusHistory
        .filter((e) => e.bonus_status === 'pending_commission')
        .reduce((sum, e) => sum + e.amount, 0);

      const profile: ClientPayoutProfile = {
        id: clientRow?.id,
        clientKey: key,
        clientPhone: extProfile?.clientPhone || clientRow?.phone || phone,
        clientName: extProfile?.clientName || clientRow?.fullName || undefined,
        client_bonus_balance: Math.max(
          extProfile?.client_bonus_balance ?? 0,
          Math.max(0, Math.round(Number(clientRow?.earnedReferralBalance) || 0))
        ),
        pending_bonus_balance: pendingBonusBalance,
        client_bonus_history: clientBonusHistory,
        payout_phone: clientRow?.sbpPhone || extProfile?.payout_phone || undefined,
        payout_bank: clientRow?.sbpBankName || extProfile?.payout_bank || undefined,
        invite_code:
          (clientRow?.inviteCode || '').trim().toUpperCase() ||
          computeDeterministicClientInviteCode(phone) ||
          undefined,
        invited_by_code: inviterRow?.inviteCode || undefined,
        invited_clients_count: counts.invitedClientsCount,
        invited_masters_count: counts.invitedMastersCount,
        updatedAt: extProfile?.updatedAt || new Date().toISOString(),
      };
      res.json({ profile });
    } catch (error) {
      console.error('Error in GET /api/db/client/payout-profile:', error);
      res.status(500).json({ error: 'Ошибка загрузки профиля выплат заказчика.' });
    }
  });

  app.put('/api/db/client/payout-requisites', async (req: Request, res: Response) => {
    if (!isCloudSqlConfigured()) {
      res.status(503).json({
        error: 'База данных временно недоступна.',
        code: 'DB_UNAVAILABLE',
      });
      return;
    }
    try {
      const body = (req.body || {}) as {
        clientId?: string;
        clientPhone?: string;
        clientName?: string;
        payout_phone?: string;
        payout_bank?: string;
      };
      const rawClientPhone = String(body.clientPhone || '').trim();
      const rawPayoutPhone = String(body.payout_phone || '').trim();
      const effectiveClientPhone = rawClientPhone || rawPayoutPhone;
      const key = normalizeClientPayoutKey(effectiveClientPhone);
      const phoneDigits = normalizePhoneDigits(effectiveClientPhone);
      if (!key || phoneDigits.length < 10) {
        res.status(400).json({
          error: 'Укажите корректный телефон аккаунта заказчика.',
          code: 'INVALID_CLIENT_PHONE',
        });
        return;
      }
      const validation = validatePayoutRequisites({
        payout_phone: body.payout_phone,
        payout_bank: body.payout_bank,
      });
      if (!validation.ok) {
        res.status(400).json({ error: validation.error, code: 'INVALID_REQUISITES' });
        return;
      }

      const requestedClientId = isUuid(body.clientId) ? body.clientId.trim() : undefined;
      const hasExtTable = await hasProfileExtensionsTable();
      const clientPid = deterministicUuid(`client_payout:${key}`);
      const nowIso = new Date().toISOString();
      const normalizedAccountPhone = normalizeSbpPhone(effectiveClientPhone);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // 1) Resolve or create actual client record in Cloud SQL `profiles` and update only SBP columns
        const allClientRowsRes = await client.query<{
          id: string;
          role: string;
          phone: string;
          full_name: string;
          invite_code: string;
          invited_by: string | null;
          earned_referral_balance: number | null;
        }>(
          `SELECT id, role, phone, full_name, invite_code, invited_by, earned_referral_balance
           FROM profiles`
        );
        const allDbProfiles = allClientRowsRes.rows;
        let matchedClientRow =
          (requestedClientId
            ? allDbProfiles.find((r) => r.id === requestedClientId && r.role === 'client')
            : undefined) ??
          allDbProfiles.find(
            (r) => r.role === 'client' && normalizePhoneDigits(r.phone) === phoneDigits
          );

        const providedCleanName = String(body.clientName || '').trim();

        if (matchedClientRow) {
          const shouldBackfillName =
            Boolean(providedCleanName) &&
            (!matchedClientRow.full_name || matchedClientRow.full_name.trim() === 'Заказчик');
          const shouldBackfillInvite = !(matchedClientRow.invite_code || '').trim();
          const nextInviteCode = shouldBackfillInvite
            ? generateClientInviteCode(allDbProfiles.map((p) => p.invite_code))
            : matchedClientRow.invite_code;

          await client.query(
            `UPDATE profiles
             SET sbp_phone = $1,
                 sbp_bank_name = $2,
                 full_name = $3,
                 invite_code = $4
             WHERE id = $5`,
            [
              validation.payout_phone,
              validation.payout_bank,
              shouldBackfillName ? providedCleanName : matchedClientRow.full_name,
              nextInviteCode,
              matchedClientRow.id,
            ]
          );
          matchedClientRow = {
            ...matchedClientRow,
            full_name: shouldBackfillName ? providedCleanName : matchedClientRow.full_name,
            invite_code: nextInviteCode,
          };
        } else {
          const generatedInvite = generateClientInviteCode(
            allDbProfiles.map((p) => p.invite_code)
          );
          const insertedRes = await client.query<{
            id: string;
            role: string;
            phone: string;
            full_name: string;
            invite_code: string;
            invited_by: string | null;
            earned_referral_balance: number | null;
          }>(
            `INSERT INTO profiles (
               role, full_name, phone, city, invite_code, sbp_phone, sbp_bank_name,
               rating, rating_score, reviews_count, is_blocked, debt_balance,
               earned_referral_balance, is_admin, admin_level
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, 0, false, 0, 0, false, 'moderator')
             RETURNING id, role, phone, full_name, invite_code, invited_by, earned_referral_balance`,
            [
              'client',
              providedCleanName || 'Заказчик',
              normalizedAccountPhone,
              DEFAULT_CITY,
              generatedInvite,
              validation.payout_phone,
              validation.payout_bank,
            ]
          );
          if (insertedRes.rows[0]) {
            matchedClientRow = insertedRes.rows[0];
          }
        }

        // 2) Safely merge/upsert optional `profile_extensions` using SAVEPOINT fallback
        let existingExt: ClientPayoutProfile | null = null;
        if (hasExtTable) {
          await client.query('SAVEPOINT sp_payout_ext');
          try {
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
              `${P2P_CLIENT_PROFILE_NS}:${clientPid}`,
            ]);
            const existingRes = await client.query<{ data_json: unknown }>(
              `SELECT data_json FROM profile_extensions
               WHERE profile_id = $1 AND namespace = $2
               LIMIT 1 FOR UPDATE`,
              [clientPid, P2P_CLIENT_PROFILE_NS]
            );
            existingExt =
              existingRes.rows.length > 0
                ? normalizeClientPayoutProfileJson(existingRes.rows[0].data_json)
                : null;

            const extPayload: ClientPayoutProfile = {
              id: matchedClientRow?.id,
              clientKey: key,
              clientPhone: existingExt?.clientPhone || matchedClientRow?.phone || normalizedAccountPhone,
              clientName:
                providedCleanName || existingExt?.clientName || matchedClientRow?.full_name || undefined,
              client_bonus_balance: Math.max(
                existingExt?.client_bonus_balance ?? 0,
                Math.max(0, Math.round(Number(matchedClientRow?.earned_referral_balance) || 0))
              ),
              payout_phone: validation.payout_phone,
              payout_bank: validation.payout_bank,
              invite_code:
                (matchedClientRow?.invite_code || '').trim().toUpperCase() ||
                existingExt?.invite_code ||
                computeDeterministicClientInviteCode(effectiveClientPhone) ||
                undefined,
              updatedAt: nowIso,
            };
            await upsertProfileExtensionTx(
              client,
              clientPid,
              P2P_CLIENT_PROFILE_NS,
              extPayload as unknown as Record<string, unknown>
            );
            await client.query('RELEASE SAVEPOINT sp_payout_ext');
          } catch (extErr) {
            await client.query('ROLLBACK TO SAVEPOINT sp_payout_ext').catch(() => {});
            console.warn(
              'Non-fatal: profile_extensions client_payout_profile write skipped:',
              extErr instanceof Error ? extErr.message : String(extErr)
            );
          }
        }

        await client.query('COMMIT');

        const clientBonusHistory = getReferrerBonusHistoryForProfile(
          matchedClientRow?.id,
          matchedClientRow?.phone || effectiveClientPhone
        );
        const pendingBonusBalance = clientBonusHistory
          .filter((entry) => entry.bonus_status === 'pending_commission')
          .reduce((sum, entry) => sum + entry.amount, 0);
        const inviterRow = matchedClientRow?.invited_by
          ? allDbProfiles.find((r) => r.id === matchedClientRow!.invited_by)
          : undefined;
        let invitedClientsCount = 0;
        let invitedMastersCount = 0;
        if (matchedClientRow) {
          for (const child of allDbProfiles) {
            if (child.id === matchedClientRow.id) continue;
            if (child.invited_by !== matchedClientRow.id) continue;
            if (child.role === 'client') invitedClientsCount += 1;
            else if (child.role === 'master' || child.role === 'admin') invitedMastersCount += 1;
          }
        }

        const updatedProfile: ClientPayoutProfile = {
          id: matchedClientRow?.id,
          clientKey: key,
          clientPhone:
            existingExt?.clientPhone || matchedClientRow?.phone || normalizedAccountPhone,
          clientName:
            providedCleanName || existingExt?.clientName || matchedClientRow?.full_name || undefined,
          client_bonus_balance: Math.max(
            existingExt?.client_bonus_balance ?? 0,
            Math.max(0, Math.round(Number(matchedClientRow?.earned_referral_balance) || 0))
          ),
          pending_bonus_balance: pendingBonusBalance,
          client_bonus_history: clientBonusHistory,
          payout_phone: validation.payout_phone,
          payout_bank: validation.payout_bank,
          invite_code:
            (matchedClientRow?.invite_code || '').trim().toUpperCase() ||
            existingExt?.invite_code ||
            computeDeterministicClientInviteCode(effectiveClientPhone) ||
            undefined,
          invited_by_code: inviterRow?.invite_code || existingExt?.invited_by_code || undefined,
          invited_clients_count: invitedClientsCount,
          invited_masters_count: invitedMastersCount,
          updatedAt: nowIso,
        };

        res.json({ ok: true, profile: updatedProfile });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } catch (error) {
      const pgCode =
        typeof (error as { code?: unknown })?.code === 'string'
          ? String((error as { code?: string }).code)
          : 'SERVER_ERROR';
      console.error('Error in PUT /api/db/client/payout-requisites:', {
        code: pgCode,
        message: error instanceof Error ? error.message : String(error),
      });
      const isConnErr = pgCode === 'ECONNREFUSED' || pgCode === '57P01' || pgCode === '08006';
      res.status(isConnErr ? 503 : 500).json({
        error: isConnErr
          ? 'Ошибка сохранения реквизитов СБП: временно нет связи с базой данных.'
          : `Ошибка сохранения реквизитов СБП (код ${pgCode}).`,
        code: pgCode,
      });
    }
  });

  app.post('/api/db/payout-requests', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        clientPhone?: string;
        clientName?: string;
        amount?: number;
      };
      const clientPhone = String(body.clientPhone || '').trim();
      const key = normalizeClientPayoutKey(clientPhone);
      if (!key) {
        res.status(400).json({ error: 'Укажите корректный телефон заказчика.' });
        return;
      }
      const minPayoutAmount = await fetchMinPayoutAmountSafe();
      const clientPid = deterministicUuid(`client_payout:${key}`);
      const clientDigits = normalizePhoneDigits(clientPhone);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${P2P_CLIENT_PROFILE_NS}:${clientPid}`]);
        const profileRes = await client.query<{ data_json: unknown }>(
          `SELECT data_json FROM profile_extensions
           WHERE profile_id = $1 AND namespace = $2
           LIMIT 1 FOR UPDATE`,
          [clientPid, P2P_CLIENT_PROFILE_NS]
        );
        const extProfile =
          profileRes.rows.length > 0
            ? normalizeClientPayoutProfileJson(profileRes.rows[0].data_json)
            : null;
        const dbClientRows =
          clientDigits.length >= 10
            ? (
                await client.query<{
                  id: string;
                  phone: string;
                  full_name: string | null;
                  earned_referral_balance: number | null;
                  sbp_phone: string | null;
                  sbp_bank_name: string | null;
                }>(
                  `SELECT id, phone, full_name, earned_referral_balance, sbp_phone, sbp_bank_name
                   FROM profiles WHERE role = 'client'`
                )
              ).rows.filter((r) => normalizePhoneDigits(r.phone) === clientDigits)
            : [];
        const dbClientRow = dbClientRows[0] ?? null;

        const resolvedPayoutPhone = extProfile?.payout_phone || dbClientRow?.sbp_phone || undefined;
        const resolvedPayoutBank = extProfile?.payout_bank || dbClientRow?.sbp_bank_name || undefined;
        const resolvedBonusBalance = Math.max(
          extProfile?.client_bonus_balance ?? 0,
          Math.max(0, Math.round(Number(dbClientRow?.earned_referral_balance) || 0))
        );
        const resolvedClientPhone = extProfile?.clientPhone || dbClientRow?.phone || clientPhone;
        const resolvedClientName =
          String(body.clientName || extProfile?.clientName || dbClientRow?.full_name || '').trim() || undefined;

        if (!extProfile && !dbClientRow) {
          await client.query('ROLLBACK');
          res.status(400).json({ error: 'Сначала сохраните реквизиты СБП (телефон и банк).' });
          return;
        }

        const allReqsRes = await client.query<{ data_json: unknown }>(
          `SELECT data_json FROM profile_extensions WHERE namespace = $1`,
          [P2P_REQUEST_NS]
        );
        const reserved = allReqsRes.rows
          .map((r) => normalizePayoutRequestJson(r.data_json))
          .filter(
            (r): r is PayoutRequest =>
              Boolean(
                r &&
                  r.clientId === key &&
                  (r.status === 'waiting_master' || r.status === 'awaiting_confirmation')
              )
          )
          .reduce((sum, r) => sum + r.amount, 0);
        const availableBalance = Math.max(0, resolvedBonusBalance - reserved);

        const check = validatePayoutRequestAmount({
          amount: Number(body.amount),
          bonusBalance: availableBalance,
          minPayoutAmount,
          payout_phone: resolvedPayoutPhone,
          payout_bank: resolvedPayoutBank,
        });
        if (!check.ok) {
          await client.query('ROLLBACK');
          res.status(400).json({ error: check.error });
          return;
        }

        // Collect source_order_ids & source_master_ids to guarantee third-master P2P payout exclusion
        const referrerHistory = getReferrerBonusHistoryForProfile(dbClientRow?.id, resolvedClientPhone);
        const availableEntries = referrerHistory.filter((e) => e.bonus_status === 'available');
        const sourceOrderIdSet = new Set<string>();
        const sourceMasterIdSet = new Set<string>();
        for (const entry of availableEntries) {
          if (entry.order_id) sourceOrderIdSet.add(entry.order_id);
          if (entry.commission_paid_order_id) sourceOrderIdSet.add(entry.commission_paid_order_id);
          if (entry.executor_master_id) sourceMasterIdSet.add(entry.executor_master_id);
        }
        if (sourceOrderIdSet.size > 0) {
          const ordExecRows = await db
            .select({ id: orders.id, executorMasterId: orders.executorMasterId })
            .from(orders)
            .where(inArray(orders.id, Array.from(sourceOrderIdSet)));
          for (const ord of ordExecRows) {
            if (ord.executorMasterId) sourceMasterIdSet.add(ord.executorMasterId);
          }
        }

        const newId = `po-${crypto.randomUUID()}`;
        const nowIso = new Date().toISOString();
        const newReq: PayoutRequest = {
          id: newId,
          clientId: key,
          clientPhone: resolvedClientPhone,
          clientName: resolvedClientName,
          amount: check.amount,
          payout_phone: resolvedPayoutPhone!,
          payout_bank: resolvedPayoutBank!,
          status: 'waiting_master',
          source_order_ids: sourceOrderIdSet.size > 0 ? Array.from(sourceOrderIdSet) : undefined,
          source_master_ids: sourceMasterIdSet.size > 0 ? Array.from(sourceMasterIdSet) : undefined,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const reqPid = deterministicUuid(`payout_request:${newId}`);
        await upsertProfileExtensionTx(
          client,
          reqPid,
          P2P_REQUEST_NS,
          newReq as unknown as Record<string, unknown>
        );
        await client.query('COMMIT');
        res.status(201).json({ ok: true, request: newReq });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('Error in POST /api/db/payout-requests:', error);
      res.status(500).json({ error: 'Ошибка создания заявки на вывод бонусов.' });
    }
  });

  app.post('/api/db/payout-requests/:id/mark-transferred', async (req: Request, res: Response) => {
    try {
      const requestId = String(req.params.id || '').trim();
      const { masterId, receiptUrl, comment } = (req.body || {}) as {
        masterId?: string;
        receiptUrl?: string;
        comment?: string;
      };
      if (!requestId || !isUuid(masterId)) {
        res.status(400).json({ error: 'Укажите корректный ID заявки и мастера.' });
        return;
      }
      if (!isSafeReceiptUrl(receiptUrl)) {
        res.status(400).json({ error: 'Прикрепите корректный скриншот чека (PNG, JPG, WebP).' });
        return;
      }

      const [masterRow] = await db.select().from(profiles).where(eq(profiles.id, masterId)).limit(1);
      if (!masterRow) {
        res.status(404).json({ error: 'Профиль мастера не найден.' });
        return;
      }

      const reqPid = deterministicUuid(`payout_request:${requestId}`);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${P2P_REQUEST_NS}:${reqPid}`]);
        const checkRes = await client.query<{ data_json: unknown }>(
          `SELECT data_json FROM profile_extensions
           WHERE profile_id = $1 AND namespace = $2
           LIMIT 1 FOR UPDATE`,
          [reqPid, P2P_REQUEST_NS]
        );
        const existing =
          checkRes.rows.length > 0 ? normalizePayoutRequestJson(checkRes.rows[0].data_json) : null;
        if (!existing) {
          await client.query('ROLLBACK');
          res.status(404).json({ error: 'Заявка на вывод не найдена.' });
          return;
        }
        if (existing.status !== 'waiting_master') {
          await client.query('ROLLBACK');
          res.status(409).json({
            error: 'Эта заявка уже взята в оплату другим мастером или завершена.',
          });
          return;
        }
        const masterOrderRows = await db
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.executorMasterId, masterRow.id));
        const blockedOrderIds = masterOrderRows.map((o) => o.id);
        const blockedClientKeys = [
          normalizeClientPayoutKey(masterRow.phone || ''),
          normalizeClientPayoutKey(masterRow.sbpPhone || ''),
        ].filter(Boolean);
        const isEligibleMaster = isPayoutRequestEligibleForMaster(existing, {
          masterId: masterRow.id,
          masterPhone: masterRow.phone || masterRow.sbpPhone,
          blockedOrderIds,
          blockedClientKeys,
        });
        if (!isEligibleMaster) {
          await client.query('ROLLBACK');
          res.status(403).json({
            error:
              'Эта заявка недоступна для взаимозачёта: вы выполняли заказ по этому бонусу или реквизиты совпадают с вашим аккаунтом. Выплата проводится через третьего мастера.',
          });
          return;
        }
        if (Math.round(Number(masterRow.debtBalance) || 0) < Math.round(Number(existing.amount) || 0)) {
          await client.query('ROLLBACK');
          res.status(400).json({
            error: 'Сумма заявки превышает ваш текущий долг перед площадкой.',
          });
          return;
        }

        const nowIso = new Date().toISOString();
        const updatedReq: PayoutRequest = {
          ...existing,
          status: 'awaiting_confirmation',
          assigned_master_id: masterRow.id,
          assigned_master_name: masterRow.fullName,
          receipt_url: String(receiptUrl).trim(),
          comment: String(comment || '').trim() || undefined,
          transferredAt: nowIso,
          updatedAt: nowIso,
        };
        await upsertProfileExtensionTx(
          client,
          reqPid,
          P2P_REQUEST_NS,
          updatedReq as unknown as Record<string, unknown>
        );
        await client.query('COMMIT');
        res.json({ ok: true, request: updatedReq });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('Error in POST /api/db/payout-requests/:id/mark-transferred:', error);
      res.status(500).json({ error: 'Ошибка фиксации перевода.' });
    }
  });

  app.post('/api/db/payout-requests/:id/confirm-client', async (req: Request, res: Response) => {
    const requestId = String(req.params.id || '').trim();
    const { clientPhone } = (req.body || {}) as { clientPhone?: string };
    if (!requestId || !clientPhone) {
      res.status(400).json({ error: 'Не указаны данные для подтверждения.' });
      return;
    }
    const result = await settlePayoutRequestInDb(requestId, {
      requireClientPhone: String(clientPhone),
      actorLabel: 'подтверждено реферером',
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/db/payout-requests/:id/admin-confirm', async (req: Request, res: Response) => {
    const caller = await requireAuthorizedAdmin(req, res);
    if (!caller) return;
    const requestId = String(req.params.id || '').trim();
    if (!requestId) {
      res.status(400).json({ error: 'Не указан ID заявки.' });
      return;
    }
    const result = await settlePayoutRequestInDb(requestId, {
      actorLabel: `подтверждено админом ${caller.email}`,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/db/payout-requests/:id/admin-reject', async (req: Request, res: Response) => {
    try {
      const caller = await requireAuthorizedAdmin(req, res);
      if (!caller) return;
      const requestId = String(req.params.id || '').trim();
      const { reason } = (req.body || {}) as { reason?: string };
      if (!requestId) {
        res.status(400).json({ error: 'Не указан ID заявки.' });
        return;
      }
      const reqPid = deterministicUuid(`payout_request:${requestId}`);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${P2P_REQUEST_NS}:${reqPid}`]);
        const resRow = await client.query<{ data_json: unknown }>(
          `SELECT data_json FROM profile_extensions
           WHERE profile_id = $1 AND namespace = $2
           LIMIT 1 FOR UPDATE`,
          [reqPid, P2P_REQUEST_NS]
        );
        const existing =
          resRow.rows.length > 0 ? normalizePayoutRequestJson(resRow.rows[0].data_json) : null;
        if (!existing || (existing.status !== 'awaiting_confirmation' && existing.status !== 'waiting_master')) {
          await client.query('ROLLBACK');
          res.status(404).json({ error: 'Заявка не найдена или уже завершена.' });
          return;
        }
        const updatedReq: PayoutRequest = {
          ...existing,
          status: 'waiting_master',
          assigned_master_id: undefined,
          assigned_master_name: undefined,
          receipt_url: undefined,
          transferredAt: undefined,
          comment:
            String(reason || '').trim() ||
            'Чек отклонён администратором, заявка возвращена в очередь.',
          updatedAt: new Date().toISOString(),
        };
        await upsertProfileExtensionTx(
          client,
          reqPid,
          P2P_REQUEST_NS,
          updatedReq as unknown as Record<string, unknown>
        );
        await client.query('COMMIT');
        res.json({ ok: true, request: updatedReq });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } catch (error) {
      console.error('Error in POST /api/db/payout-requests/:id/admin-reject:', error);
      res.status(500).json({ error: 'Ошибка отклонения заявки.' });
    }
  });

  app.post('/api/db/upload-photo', (req: Request, res: Response) => {
    const { dataUrl } = req.body as { dataUrl?: string };
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'Некорректное изображение' });
      return;
    }
    res.json({ url: dataUrl });
  });
}
