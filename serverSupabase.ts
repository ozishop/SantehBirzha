import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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
  AppNotification,
  AvitoIntegrationMode,
  GlobalSettings,
  LeadChannel,
  Master,
  MasterIntegration,
  Order,
  OrderStatus,
  OrderWorkItem,
  PaymentReceiptSubmission,
  PriceItem,
  ServiceCategory,
  Transaction,
} from './src/types/domain.ts';
import {
  applyAutomaticDebtBlocks,
  calculateLeadEconomics,
  calculateMinimumOrderPrice,
  calculateOrderTotal,
  canMasterClaimOrder,
  collectOrderPhotoStoragePaths,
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
  encodeDistrictStreetWithCity,
  formatFullAddress,
  generateCompletionPin,
  maskAddressForExchange,
  normalizeCity,
  normalizeOptionalCity,
  normalizeOrderAutoDeleteSettings,
  normalizePhoneDigits,
  normalizeTelegramUsername,
  parseOrderPhotoList,
  PRIMARY_SUPERADMIN_EMAIL,
  serializeOrderPhotoList,
  splitLocationFields,
  validateOrderCompletionInput,
} from './src/utils/exchangeLogic.ts';

const masterCityFallbackCache = new Map<string, string>();

function isMissingCityColumnError(err: { code?: string; message?: string; details?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = `${err.message ?? ''} ${err.details ?? ''}`.toLowerCase();
  const code = String(err.code ?? '').toUpperCase();
  return (
    msg.includes('city') &&
    (code === 'PGRST204' || code === '42703' || msg.includes('schema cache') || msg.includes('column') || msg.includes('does not exist'))
  );
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: string | undefined | null): value is string {
  return Boolean(value && UUID_REGEX.test(value.trim()));
}

function deterministicUuid(seed: string): string {
  const hex = crypto.createHash('sha256').update(`santehbirzha:${seed}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function getSupabaseAdminConfig(): { url: string; serviceRoleKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceRoleKey || url.includes('your-project-ref')) {
    return null;
  }
  return { url, serviceRoleKey };
}

export function createSupabaseAdminClient(): SupabaseClient | null {
  const cfg = getSupabaseAdminConfig();
  if (!cfg) return null;
  return createClient(cfg.url, cfg.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function mapDbStatusToUi(status: string, workStage?: string | null): OrderStatus {
  if (status === 'new') return 'searching';
  if (status === 'completed' || status === 'cancelled') return 'completed';
  if (workStage === 'en_route') return 'en_route';
  if (workStage === 'on_site' || status === 'in_progress') return 'on_site';
  return 'assigned';
}

function splitDistrictStreet(districtStreet: string): { district: string; street: string } {
  const idx = districtStreet.indexOf(',');
  if (idx === -1) return { district: districtStreet, street: '' };
  return {
    district: districtStreet.slice(0, idx).trim(),
    street: districtStreet.slice(idx + 1).trim(),
  };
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

function mapProfileRowToMaster(
  p: Record<string, unknown>,
  profileMap: Map<string, Record<string, unknown>>
): Master {
  const invitedBy = (p.invited_by as string | null) ?? undefined;
  const masterId = String(p.id);
  const resolvedCity =
    normalizeOptionalCity(p.city as string | null | undefined) ||
    masterCityFallbackCache.get(masterId) ||
    DEFAULT_CITY;
  return {
    id: masterId,
    fullName: String(p.full_name ?? ''),
    phone: String(p.phone ?? ''),
    city: resolvedCity,
    rating: Number(p.rating ?? 4.8),
    ratingScore: Number(p.rating_score ?? 100),
    reviewsCount: Number(p.reviews_count ?? 0),
    completedOrders: Number(p.completed_orders ?? 0),
    invitedByMasterId: invitedBy,
    invitedByName: invitedBy ? String(profileMap.get(invitedBy)?.full_name ?? '') || undefined : undefined,
    verifiedByInvite: Boolean(p.verified_by_invite),
    inviteCode: String(p.invite_code ?? ''),
    earnedFromReferrals: Number(p.earned_referral_balance ?? 0),
    receivableBalance: Number(p.earned_referral_balance ?? 0),
    debtBalance: Number(p.debt_balance ?? 0),
    oldestUnpaidDebtAt: (p.oldest_unpaid_debt_at as string | null) ?? undefined,
    isBlocked: Boolean(p.is_blocked),
    unconfirmedCancellations: Number(p.unconfirmed_cancellations ?? 0),
    needsAdminReview: Boolean(p.needs_admin_review),
    telegramChatId: (p.telegram_chat_id as string | null) ?? undefined,
    telegramUsername: (p.telegram_username as string | null) ?? undefined,
    telegramNotificationsEnabled: Boolean(p.telegram_notifications_enabled),
    joinedAt: String(p.created_at ?? new Date().toISOString()),
  };
}

function mapOrderRow(
  o: Record<string, unknown>,
  profileMap: Map<string, Record<string, unknown>>
): Order {
  const { city, district, street } = splitLocationFields(
    String(o.district_street ?? ''),
    (o.city as string | null | undefined) ?? null
  );
  const { apartment, phone } = parseFullAddressPhone(o.full_address_phone as string | null);
  const creatorId = (o.creator_master_id as string | null) ?? undefined;
  const cancelledId = (o.cancelled_by_master_id as string | null) ?? undefined;
  const creatorProfile = creatorId ? profileMap.get(creatorId) : undefined;
  const cancelledProfile = cancelledId ? profileMap.get(cancelledId) : undefined;
  const status = mapDbStatusToUi(String(o.status ?? 'new'), (o.work_stage as string | null) ?? null);

  // Mask private apartment/phone for unclaimed orders in exchange feed
  const isUnclaimed = status === 'searching';

  const photoUrls = parseOrderPhotoList(o.photo_url as string | null);

  return {
    id: String(o.id),
    number: String(o.order_number ?? 'СБ-0000'),
    source: creatorId ? 'master' : 'client',
    leadChannel: ((o.lead_channel as LeadChannel | null) ?? 'direct'),
    avitoChatId: (o.avito_chat_id as string | null) ?? undefined,
    clientId: (o.client_id as string | null) ?? undefined,
    senderMasterId: creatorId,
    senderMasterName: creatorProfile ? String(creatorProfile.full_name ?? '') : undefined,
    senderMasterRating: creatorProfile ? Number(creatorProfile.rating ?? 4.8) : undefined,
    assignedMasterId: (o.executor_master_id as string | null) ?? undefined,
    clientPhone: String(o.client_phone ?? phone ?? ''),
    clientName: (o.client_name as string | null) ?? undefined,
    city,
    district,
    street,
    apartment: isUnclaimed ? '' : apartment,
    urgency: o.is_urgent ? 'emergency' : 'planned',
    items: Array.isArray(o.items_json) ? (o.items_json as OrderWorkItem[]) : [],
    totalPrice: Number(o.total_price ?? 0),
    description: String(o.description ?? ''),
    photoUrl: photoUrls[0],
    photoUrls,
    afterPhotoUrl: (o.after_photo_url as string | null) ?? undefined,
    completionPin: (o.completion_pin as string | null) ?? undefined,
    isRepeatOrder: Boolean(o.is_repeat_order),
    cancelReason: (o.cancel_reason as string | null) ?? undefined,
    cancelledByMasterId: cancelledId,
    cancelledByMasterName: cancelledProfile ? String(cancelledProfile.full_name ?? '') : undefined,
    cancelledAt: (o.cancelled_at as string | null) ?? undefined,
    clientCancelConfirmation: (o.client_cancel_confirmation as Order['clientCancelConfirmation']) ?? undefined,
    status,
    createdAt: String(o.created_at ?? new Date().toISOString()),
    completedAt: (o.completed_at as string | null) ?? undefined,
    deletedAt: (o.deleted_at as string | null) ?? undefined,
    deletedReason: (o.deleted_reason as string | null) ?? undefined,
    restoredAt: (o.restored_at as string | null) ?? undefined,
    clientRating: o.client_rating ? Number(o.client_rating) : undefined,
    clientReview: (o.client_review as string | null) ?? undefined,
  };
}

async function seedDemoIntoSupabase(client: SupabaseClient, forceReset = false): Promise<void> {
  if (forceReset) {
    await client.from('app_notifications').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await client.from('payment_receipts').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await client.from('transactions_ledger').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await client.from('master_integrations').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await client.from('orders').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    await client.from('profiles').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  }

  // Ensure app_settings singleton exists
  await client.from('app_settings').upsert(
    {
      id: 1,
      referral_percent_enabled: INITIAL_SETTINGS.p2pRewardEnabled,
      referral_percent: INITIAL_SETTINGS.p2pRewardPercent,
      fixed_lead_bonus: INITIAL_SETTINGS.p2pFixedBonus,
      platform_fee_percent: INITIAL_SETTINGS.platformFeePercent,
      max_debt_limit: INITIAL_SETTINGS.maxDebtLimit,
      debt_grace_hours: INITIAL_SETTINGS.debtGraceHours,
      urgent_order_auto_delete_enabled: INITIAL_SETTINGS.urgentOrderAutoDeleteEnabled,
      urgent_order_auto_delete_days: INITIAL_SETTINGS.urgentOrderAutoDeleteDays,
      planned_order_auto_delete_enabled: INITIAL_SETTINGS.plannedOrderAutoDeleteEnabled,
      planned_order_auto_delete_days: INITIAL_SETTINGS.plannedOrderAutoDeleteDays,
      order_trash_auto_delete_enabled: INITIAL_SETTINGS.orderTrashAutoDeleteEnabled,
      order_trash_retention_days: INITIAL_SETTINGS.orderTrashRetentionDays,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  // Ensure price_list has entries
  const existingPrices = await client.from('price_list').select('*');
  let priceRows = existingPrices.data ?? [];
  if (priceRows.length === 0) {
    const pricePayload = INITIAL_PRICE_LIST.map((p) => ({
      id: deterministicUuid(p.id),
      category: p.category,
      title: p.title,
      base_price: p.basePrice,
      unit: p.unit,
      estimated_minutes: p.estimatedMinutes,
      is_active: p.active,
    }));
    const ins = await client.from('price_list').insert(pricePayload).select('*');
    priceRows = ins.data ?? [];
  }

  const priceIdByTitle = new Map<string, string>(
    priceRows.map((p) => [String(p.title), String(p.id)])
  );

  const existingProfilesRes = await client.from('profiles').select('id, phone, invite_code, role');
  if (existingProfilesRes.error) {
    throw new Error(`profiles select failed: ${existingProfilesRes.error.message}`);
  }
  const existingByPhone = new Map(
    (existingProfilesRes.data ?? []).map((p) => [String(p.phone), String(p.id)])
  );
  const existingByInvite = new Map(
    (existingProfilesRes.data ?? []).map((p) => [String(p.invite_code).toUpperCase(), String(p.id)])
  );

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

  const masterRowsPayload = [
    ...INITIAL_MASTERS.map((m) => ({
      id: masterIdMap.get(m.id)!,
      role: 'master',
      full_name: m.fullName,
      phone: m.phone,
      city: normalizeCity(m.city),
      rating: m.rating,
      rating_score: m.ratingScore,
      reviews_count: m.reviewsCount,
      completed_orders: m.completedOrders,
      invite_code: m.inviteCode,
      invited_by: m.invitedByMasterId ? masterIdMap.get(m.invitedByMasterId) ?? null : null,
      verified_by_invite: m.verifiedByInvite,
      is_blocked: m.isBlocked,
      debt_balance: m.debtBalance,
      earned_referral_balance: m.earnedFromReferrals,
      oldest_unpaid_debt_at: m.oldestUnpaidDebtAt ?? null,
      unconfirmed_cancellations: m.unconfirmedCancellations,
      needs_admin_review: m.needsAdminReview,
      telegram_chat_id: m.telegramChatId ?? null,
      telegram_username: normalizeTelegramUsername(m.telegramUsername) ?? null,
      telegram_notifications_enabled: m.telegramNotificationsEnabled,
      created_at: m.joinedAt,
    })),
    {
      id: demoClientId,
      role: 'client',
      full_name: 'Елена К.',
      phone: demoClientPhone,
      city: DEFAULT_CITY,
      rating: 5.0,
      rating_score: 100,
      reviews_count: 0,
      completed_orders: 0,
      invite_code: 'CLIENT-01',
      verified_by_invite: false,
      is_blocked: false,
      debt_balance: 0,
      earned_referral_balance: 0,
      unconfirmed_cancellations: 0,
      needs_admin_review: false,
      telegram_chat_id: null,
      telegram_username: null,
      telegram_notifications_enabled: false,
      created_at: new Date().toISOString(),
    },
  ];

  let profUpsert = await client.from('profiles').upsert(masterRowsPayload, { onConflict: 'id' });
  if (profUpsert.error && isMissingCityColumnError(profUpsert.error)) {
    for (const row of masterRowsPayload) {
      masterCityFallbackCache.set(String(row.id), normalizeCity(row.city));
    }
    const strippedProfiles = masterRowsPayload.map(({ city: _city, ...rest }) => rest);
    profUpsert = await client.from('profiles').upsert(strippedProfiles, { onConflict: 'id' });
  }
  if (profUpsert.error) {
    throw new Error(`profiles upsert failed: ${profUpsert.error.message}`);
  }

  const existingOrdersRes = await client.from('orders').select('id, order_number');
  const existingOrderByNumber = new Map(
    (existingOrdersRes.data ?? []).map((o) => [String(o.order_number), String(o.id)])
  );
  const orderIdMap = new Map<string, string>();
  for (const o of INITIAL_ORDERS) {
    orderIdMap.set(o.id, existingOrderByNumber.get(o.number) ?? deterministicUuid(o.id));
  }

  const ordersPayload = INITIAL_ORDERS.map((o) => {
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
    const orderCity = normalizeCity(o.city);
    return {
      id: orderIdMap.get(o.id)!,
      order_number: o.number,
      client_id: demoClientId,
      creator_master_id: o.senderMasterId ? masterIdMap.get(o.senderMasterId) ?? null : null,
      executor_master_id: o.assignedMasterId ? masterIdMap.get(o.assignedMasterId) ?? null : null,
      status: dbStatus,
      work_stage: workStage,
      lead_channel: o.leadChannel ?? 'direct',
      avito_chat_id: o.avitoChatId ?? null,
      items_json: mappedItems,
      total_price: o.totalPrice,
      city: orderCity,
      district_street: maskAddressForExchange(o.district, o.street),
      full_address_phone: `${formatFullAddress(o.district, o.street, o.apartment)} | ${o.clientPhone}`,
      client_phone: o.clientPhone,
      client_name: o.clientName ?? null,
      description: o.description,
      photo_url: serializeOrderPhotoList(o.photoUrls, o.photoUrl),
      after_photo_url: o.afterPhotoUrl ?? null,
      completion_pin: o.completionPin,
      is_urgent: o.urgency === 'emergency',
      is_repeat_order: Boolean(o.isRepeatOrder),
      cancel_reason: o.cancelReason ?? null,
      cancelled_by_master_id: o.cancelledByMasterId ? masterIdMap.get(o.cancelledByMasterId) ?? null : null,
      cancelled_at: o.cancelledAt ?? null,
      client_cancel_confirmation: o.clientCancelConfirmation ?? null,
      client_rating: o.clientRating ?? null,
      client_review: o.clientReview ?? null,
      created_at: o.createdAt,
      completed_at: o.completedAt ?? null,
    };
  });

  let ordUpsert = await client.from('orders').upsert(ordersPayload, { onConflict: 'id' });
  if (ordUpsert.error && isMissingCityColumnError(ordUpsert.error)) {
    const fallbackOrders = ordersPayload.map(({ city: orderCity, ...rest }) => {
      const seedOrder = INITIAL_ORDERS.find((item) => orderIdMap.get(item.id) === rest.id);
      return {
        ...rest,
        district_street: seedOrder
          ? encodeDistrictStreetWithCity(orderCity, seedOrder.district, seedOrder.street)
          : rest.district_street,
      };
    });
    ordUpsert = await client.from('orders').upsert(fallbackOrders, { onConflict: 'id' });
  }
  if (ordUpsert.error) {
    throw new Error(`orders upsert failed: ${ordUpsert.error.message}`);
  }

  const txPayload = INITIAL_TRANSACTIONS.map((tx) => ({
    id: deterministicUuid(tx.id),
    order_id: tx.orderId ? orderIdMap.get(tx.orderId) ?? null : null,
    debtor_master_id: masterIdMap.get(tx.masterId) ?? demoClientId,
    creditor_master_id: null,
    type:
      tx.type === 'p2p_debt' || tx.type === 'p2p_reward'
        ? 'referral_fee'
        : tx.type === 'debt_payment'
        ? 'debt_repayment'
        : tx.type,
    amount: tx.amount,
    status: tx.status,
    description: tx.description,
    created_at: tx.createdAt,
  }));
  const txUpsert = await client.from('transactions_ledger').upsert(txPayload, { onConflict: 'id' });
  if (txUpsert.error) {
    throw new Error(`transactions_ledger upsert failed: ${txUpsert.error.message}`);
  }

  const receiptPayload = INITIAL_RECEIPTS.map((r) => ({
    id: deterministicUuid(r.id),
    master_id: masterIdMap.get(r.masterId) ?? demoClientId,
    amount: r.amount,
    receipt_url: r.receiptUrl,
    comment: r.comment ?? null,
    status: r.status,
    created_at: r.createdAt,
    reviewed_at: r.reviewedAt ?? null,
  }));
  const rcptUpsert = await client.from('payment_receipts').upsert(receiptPayload, { onConflict: 'id' });
  if (rcptUpsert.error) {
    throw new Error(`payment_receipts upsert failed: ${rcptUpsert.error.message}`);
  }

  const notifPayload = INITIAL_NOTIFICATIONS.map((n) => ({
    id: deterministicUuid(n.id),
    target_role: n.targetRole,
    target_master_id: n.targetMasterId ? masterIdMap.get(n.targetMasterId) ?? null : null,
    order_id: n.orderId ? orderIdMap.get(n.orderId) ?? null : null,
    title: n.title,
    message: n.message,
    is_read: n.isRead,
    created_at: n.createdAt,
  }));
  const notifUpsert = await client.from('app_notifications').upsert(notifPayload, { onConflict: 'id' });
  if (notifUpsert.error) {
    throw new Error(`app_notifications upsert failed: ${notifUpsert.error.message}`);
  }

  const integPayload = INITIAL_INTEGRATIONS.map((i) => ({
    id: deterministicUuid(`integ-${i.masterId}`),
    master_id: masterIdMap.get(i.masterId) ?? demoClientId,
    avito_user_id: i.avitoUserId ?? null,
    mode: i.mode,
    trigger_phrase: i.triggerPhrase,
    auto_reply_text: i.autoReplyText,
    is_active: i.isActive,
    updated_at: i.updatedAt,
  }));
  const integUpsert = await client.from('master_integrations').upsert(integPayload, { onConflict: 'master_id' });
  if (integUpsert.error) {
    throw new Error(`master_integrations upsert failed: ${integUpsert.error.message}`);
  }
}

async function clearDemoDataFromSupabase(client: SupabaseClient): Promise<DemoCleanupSummary> {
  const [profilesRes, ordersRes, txRes, receiptsRes, notifRes, integRes] = await Promise.all([
    client.from('profiles').select('id, role, phone, invite_code, email, is_admin, telegram_chat_id'),
    client.from('orders').select('id, order_number, creator_master_id, executor_master_id'),
    client.from('transactions_ledger').select('id, debtor_master_id, order_id'),
    client.from('payment_receipts').select('id, master_id'),
    client.from('app_notifications').select('id, target_master_id, order_id'),
    client.from('master_integrations').select('id, master_id, avito_user_id, access_token'),
  ]);

  const allProfiles = (profilesRes.data ?? []) as Array<Record<string, unknown>>;
  const allOrders = (ordersRes.data ?? []) as Array<Record<string, unknown>>;
  const allTx = (txRes.data ?? []) as Array<Record<string, unknown>>;
  const allReceipts = (receiptsRes.data ?? []) as Array<Record<string, unknown>>;
  const allNotifications = (notifRes.data ?? []) as Array<Record<string, unknown>>;
  const allIntegrations = (integRes.data ?? []) as Array<Record<string, unknown>>;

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
    const id = String(p.id);
    const role = String(p.role ?? 'master');
    const inviteCode = String(p.invite_code ?? '').toUpperCase();
    const phone = String(p.phone ?? '');
    const email = typeof p.email === 'string' ? p.email.trim().toLowerCase() : '';
    const isSuperOrAdmin = Boolean(p.is_admin) || role === 'admin' || email === PRIMARY_SUPERADMIN_EMAIL;

    if (!isSuperOrAdmin && role === 'master') {
      if (
        demoMasterUuidSet.has(id) ||
        demoInviteSet.has(inviteCode) ||
        demoPhoneSet.has(normalizePhoneDigits(phone))
      ) {
        removedMasterIds.add(id);
        removedProfileIds.push(id);
        continue;
      }
    }

    if (!isSuperOrAdmin && role === 'client') {
      if (
        id === demoClientUuid ||
        inviteCode === 'CLIENT-01' ||
        normalizePhoneDigits(phone) === demoClientDigits
      ) {
        removedProfileIds.push(id);
      }
    }
  }

  const removedOrderIds = new Set<string>();
  for (const o of allOrders) {
    const id = String(o.id);
    const orderNumber = String(o.order_number ?? '');
    const creator = o.creator_master_id ? String(o.creator_master_id) : '';
    const executor = o.executor_master_id ? String(o.executor_master_id) : '';
    if (
      demoOrderUuidSet.has(id) ||
      demoOrderNumberSet.has(orderNumber) ||
      (creator && removedMasterIds.has(creator)) ||
      (executor && removedMasterIds.has(executor))
    ) {
      removedOrderIds.add(id);
    }
  }

  const removedTxIds = allTx
    .filter((t) => {
      const id = String(t.id);
      const debtor = String(t.debtor_master_id ?? '');
      const orderId = t.order_id ? String(t.order_id) : '';
      return demoTxUuidSet.has(id) || removedMasterIds.has(debtor) || (orderId && removedOrderIds.has(orderId));
    })
    .map((t) => String(t.id));

  const removedReceiptIds = allReceipts
    .filter((r) => demoReceiptUuidSet.has(String(r.id)) || removedMasterIds.has(String(r.master_id ?? '')))
    .map((r) => String(r.id));

  const removedNotifIds = allNotifications
    .filter((n) => {
      const target = n.target_master_id ? String(n.target_master_id) : '';
      const orderId = n.order_id ? String(n.order_id) : '';
      return (target && removedMasterIds.has(target)) || (orderId && removedOrderIds.has(orderId));
    })
    .map((n) => String(n.id));

  const removedIntegIds = allIntegrations
    .filter((i) => {
      const masterId = String(i.master_id ?? '');
      const avitoUserId = i.avito_user_id ? String(i.avito_user_id) : '';
      const hasToken = Boolean(i.access_token);
      return removedMasterIds.has(masterId) || (avitoUserId && demoAvitoIdSet.has(avitoUserId) && !hasToken);
    })
    .map((i) => String(i.id));

  if (removedNotifIds.length > 0) {
    await client.from('app_notifications').delete().in('id', removedNotifIds);
  }
  if (removedReceiptIds.length > 0) {
    await client.from('payment_receipts').delete().in('id', removedReceiptIds);
  }
  if (removedTxIds.length > 0) {
    await client.from('transactions_ledger').delete().in('id', removedTxIds);
  }
  if (removedIntegIds.length > 0) {
    await client.from('master_integrations').delete().in('id', removedIntegIds);
  }
  const removedOrderIdList = Array.from(removedOrderIds);
  if (removedOrderIdList.length > 0) {
    await client.from('orders').delete().in('id', removedOrderIdList);
  }
  if (removedProfileIds.length > 0) {
    await client.from('profiles').delete().in('id', removedProfileIds);
  }

  const removedTxIdSet = new Set(removedTxIds);
  const primarySuperadminUuid = deterministicUuid('m-1');
  for (const p of allProfiles) {
    const id = String(p.id);
    const email = typeof p.email === 'string' ? p.email.trim().toLowerCase() : '';
    const inviteCode = String(p.invite_code ?? '').toUpperCase();
    const isPrimarySuperadmin =
      email === PRIMARY_SUPERADMIN_EMAIL || inviteCode === 'UCHIN-77' || id === primarySuperadminUuid;
    if (!isPrimarySuperadmin) continue;

    const hasRealOrders = allOrders.some(
      (o) =>
        !removedOrderIds.has(String(o.id)) &&
        (String(o.creator_master_id ?? '') === id || String(o.executor_master_id ?? '') === id)
    );
    const hasRealTx = allTx.some(
      (t) => !removedTxIdSet.has(String(t.id)) && String(t.debtor_master_id ?? '') === id
    );
    const clearFakeTelegram = String(p.telegram_chat_id ?? '') === DEMO_SUPERADMIN_TELEGRAM_CHAT_ID;

    if (!hasRealOrders && !hasRealTx) {
      await client
        .from('profiles')
        .update({
          rating: 5.0,
          rating_score: 100,
          reviews_count: 0,
          completed_orders: 0,
          earned_referral_balance: 0,
          debt_balance: 0,
          oldest_unpaid_debt_at: null,
          is_blocked: false,
          unconfirmed_cancellations: 0,
          needs_admin_review: false,
          ...(clearFakeTelegram
            ? {
                telegram_chat_id: null,
                telegram_username: null,
                telegram_notifications_enabled: false,
              }
            : {}),
        })
        .eq('id', id);
    } else if (clearFakeTelegram) {
      await client
        .from('profiles')
        .update({
          telegram_chat_id: null,
          telegram_username: null,
          telegram_notifications_enabled: false,
        })
        .eq('id', id);
    }
  }

  return {
    masters: removedMasterIds.size,
    orders: removedOrderIds.size,
    transactions: removedTxIds.length,
    receipts: removedReceiptIds.length,
    integrations: removedIntegIds.length,
  };
}

async function fetchGlobalSettings(client: SupabaseClient): Promise<GlobalSettings> {
  const { data } = await client.from('app_settings').select('*').eq('id', 1).maybeSingle();
  if (!data) return INITIAL_SETTINGS;
  return {
    p2pRewardEnabled: Boolean(data.referral_percent_enabled),
    p2pRewardPercent: Number(data.referral_percent),
    p2pFixedBonus: Number(data.fixed_lead_bonus),
    platformFeePercent: Number(data.platform_fee_percent),
    maxDebtLimit: Number(data.max_debt_limit ?? 3000),
    debtGraceHours: Number(data.debt_grace_hours ?? 48),
    ...normalizeOrderAutoDeleteSettings({
      urgentOrderAutoDeleteEnabled: Boolean(data.urgent_order_auto_delete_enabled),
      urgentOrderAutoDeleteDays: Number(data.urgent_order_auto_delete_days ?? 7),
      plannedOrderAutoDeleteEnabled: Boolean(data.planned_order_auto_delete_enabled),
      plannedOrderAutoDeleteDays: Number(data.planned_order_auto_delete_days ?? 14),
      orderTrashAutoDeleteEnabled:
        typeof data.order_trash_auto_delete_enabled === 'boolean'
          ? data.order_trash_auto_delete_enabled
          : true,
      orderTrashRetentionDays: Number(data.order_trash_retention_days ?? 30),
    }),
  };
}

export interface TelegramNotifyDispatch {
  (order: {
    id: string;
    orderNumber: string;
    creatorMasterId?: string | null;
    city: string;
    districtStreet: string;
    totalPrice: number;
    description: string;
    isUrgent: boolean;
    leadChannel?: LeadChannel;
  }, masters: Array<{ id: string; city: string; telegram_chat_id: string | null; telegram_notifications_enabled: boolean; is_blocked: boolean }>): Promise<void>;
}

export function registerServerSupabaseRoutes(
  app: Express,
  options?: { onOrderCreatedNotifyTelegram?: TelegramNotifyDispatch }
): void {
  // Bootstrap all application state via service_role
  app.get('/api/db/bootstrap', async (_req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.json({ configured: false });
      return;
    }

    try {
      const [{ data: initialMastersCheck, error: checkErr }, { data: initialSettingsCheck }] =
        await Promise.all([
          client.from('profiles').select('id').eq('role', 'master').limit(1),
          client.from('app_settings').select('id').eq('id', 1).limit(1),
        ]);

      if (checkErr) {
        res.status(502).json({ configured: false, error: checkErr.message });
        return;
      }

      if (
        (!initialMastersCheck || initialMastersCheck.length === 0) &&
        (!initialSettingsCheck || initialSettingsCheck.length === 0)
      ) {
        await seedDemoIntoSupabase(client, false);
      }

      const [
        settingsRes,
        priceRes,
        profilesRes,
        ordersRes,
        ledgerRes,
        receiptsRes,
        notifRes,
        integrationsRes,
      ] = await Promise.all([
        client.from('app_settings').select('*').eq('id', 1).maybeSingle(),
        client.from('price_list').select('*').order('category', { ascending: true }),
        client.from('profiles').select('*').order('rating_score', { ascending: false }),
        client.from('orders').select('*').order('created_at', { ascending: false }),
        client.from('transactions_ledger').select('*').order('created_at', { ascending: false }),
        client.from('payment_receipts').select('*').order('created_at', { ascending: false }),
        client.from('app_notifications').select('*').order('created_at', { ascending: false }).limit(40),
        client
          .from('master_integrations')
          .select('id, master_id, avito_user_id, mode, trigger_phrase, auto_reply_text, is_active, created_at, updated_at'),
      ]);

      if (priceRes.error || profilesRes.error || ordersRes.error) {
        res.status(502).json({
          configured: false,
          error: priceRes.error?.message || profilesRes.error?.message || ordersRes.error?.message,
        });
        return;
      }

      const settings: GlobalSettings = settingsRes.data
        ? {
            p2pRewardEnabled: Boolean(settingsRes.data.referral_percent_enabled),
            p2pRewardPercent: Number(settingsRes.data.referral_percent),
            p2pFixedBonus: Number(settingsRes.data.fixed_lead_bonus),
            platformFeePercent: Number(settingsRes.data.platform_fee_percent),
            maxDebtLimit: Number(settingsRes.data.max_debt_limit ?? 3000),
            debtGraceHours: Number(settingsRes.data.debt_grace_hours ?? 48),
            ...normalizeOrderAutoDeleteSettings({
              urgentOrderAutoDeleteEnabled: Boolean(settingsRes.data.urgent_order_auto_delete_enabled),
              urgentOrderAutoDeleteDays: Number(settingsRes.data.urgent_order_auto_delete_days ?? 7),
              plannedOrderAutoDeleteEnabled: Boolean(settingsRes.data.planned_order_auto_delete_enabled),
              plannedOrderAutoDeleteDays: Number(settingsRes.data.planned_order_auto_delete_days ?? 14),
              orderTrashAutoDeleteEnabled:
                typeof settingsRes.data.order_trash_auto_delete_enabled === 'boolean'
                  ? settingsRes.data.order_trash_auto_delete_enabled
                  : true,
              orderTrashRetentionDays: Number(settingsRes.data.order_trash_retention_days ?? 30),
            }),
          }
        : INITIAL_SETTINGS;

      const priceList: PriceItem[] = (priceRes.data ?? []).map((p) => ({
        id: String(p.id),
        title: String(p.title),
        category: String(p.category) as ServiceCategory,
        basePrice: Number(p.base_price),
        unit: String(p.unit ?? 'шт.'),
        estimatedMinutes: Number(p.estimated_minutes ?? 60),
        active: Boolean(p.is_active),
      }));

      const profileRows = (profilesRes.data ?? []) as Array<Record<string, unknown>>;
      const profileMap = new Map(profileRows.map((p) => [String(p.id), p]));

      const rawMasters = profileRows
        .filter((p) => p.role === 'master')
        .map((p) => mapProfileRowToMaster(p, profileMap));

      const masters = applyAutomaticDebtBlocks(rawMasters, settings);

      // Sync automatic 48h debt blocks back to Supabase if any master crossed threshold
      for (const m of masters) {
        const orig = rawMasters.find((r) => r.id === m.id);
        if (orig && !orig.isBlocked && m.isBlocked) {
          await client.from('profiles').update({ is_blocked: true }).eq('id', m.id);
        }
      }

      const allMappedOrders = ((ordersRes.data ?? []) as Array<Record<string, unknown>>).map((o) =>
        mapOrderRow(o, profileMap)
      );
      const orders = allMappedOrders.filter((o) => !o.deletedAt);
      const trashedOrders = allMappedOrders
        .filter((o) => Boolean(o.deletedAt))
        .sort((a, b) => Date.parse(b.deletedAt ?? '') - Date.parse(a.deletedAt ?? ''));

      const transactions: Transaction[] = (ledgerRes.data ?? []).map((tx) => {
        const mappedType =
          tx.type === 'referral_fee' || tx.type === 'lead_bonus'
            ? 'p2p_debt'
            : tx.type === 'debt_repayment'
            ? 'debt_payment'
            : (tx.type as Transaction['type']);
        return {
          id: String(tx.id),
          masterId: String(tx.debtor_master_id),
          orderId: tx.order_id ? String(tx.order_id) : undefined,
          type: mappedType,
          amount: Number(tx.amount),
          status: tx.status as 'unpaid' | 'paid',
          description: String(tx.description ?? ''),
          createdAt: String(tx.created_at),
        };
      });

      const paymentReceipts: PaymentReceiptSubmission[] = (receiptsRes.data ?? []).map((r) => ({
        id: String(r.id),
        masterId: String(r.master_id),
        amount: Number(r.amount),
        receiptUrl: String(r.receipt_url),
        comment: (r.comment as string | null) ?? undefined,
        status: r.status as PaymentReceiptSubmission['status'],
        createdAt: String(r.created_at),
        reviewedAt: (r.reviewed_at as string | null) ?? undefined,
      }));

      const notifications: AppNotification[] = (notifRes.data ?? []).map((n) => ({
        id: String(n.id),
        targetRole: n.target_role as AppNotification['targetRole'],
        targetMasterId: (n.target_master_id as string | null) ?? undefined,
        orderId: (n.order_id as string | null) ?? undefined,
        title: String(n.title),
        message: String(n.message),
        isRead: Boolean(n.is_read),
        createdAt: String(n.created_at),
      }));

      const integrations: MasterIntegration[] = (integrationsRes.data ?? []).map((i) => ({
        masterId: String(i.master_id),
        avitoUserId: (i.avito_user_id as string | null) ?? undefined,
        mode: (i.mode as AvitoIntegrationMode) ?? 'manual_phrase',
        triggerPhrase: String(i.trigger_phrase ?? 'передам напарнику, #биржа'),
        autoReplyText: String(i.auto_reply_text ?? ''),
        isActive: Boolean(i.is_active),
        updatedAt: String(i.updated_at ?? new Date().toISOString()),
      }));

      res.json({
        configured: true,
        snapshot: {
          settings,
          priceList,
          masters,
          orders,
          trashedOrders,
          transactions,
          paymentReceipts,
          notifications,
          integrations,
        },
      });
    } catch (err) {
      res.status(500).json({
        configured: false,
        error: err instanceof Error ? err.message : 'Ошибка загрузки Supabase',
      });
    }
  });

  app.post('/api/db/reset-demo', async (_req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен на сервере' });
      return;
    }
    try {
      const removed = await clearDemoDataFromSupabase(client);
      res.json({ ok: true, removed });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка сброса демо-данных' });
    }
  });

  app.patch('/api/db/settings', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const body = req.body as Partial<GlobalSettings>;
    const current = await fetchGlobalSettings(client);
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
      ...normalizeOrderAutoDeleteSettings(body, current),
    };

    const { error } = await client.from('app_settings').upsert(
      {
        id: 1,
        referral_percent_enabled: merged.p2pRewardEnabled,
        referral_percent: merged.p2pRewardPercent,
        fixed_lead_bonus: merged.p2pFixedBonus,
        platform_fee_percent: merged.platformFeePercent,
        max_debt_limit: merged.maxDebtLimit,
        debt_grace_hours: merged.debtGraceHours,
        urgent_order_auto_delete_enabled: merged.urgentOrderAutoDeleteEnabled,
        urgent_order_auto_delete_days: merged.urgentOrderAutoDeleteDays,
        planned_order_auto_delete_enabled: merged.plannedOrderAutoDeleteEnabled,
        planned_order_auto_delete_days: merged.plannedOrderAutoDeleteDays,
        order_trash_auto_delete_enabled: merged.orderTrashAutoDeleteEnabled,
        order_trash_retention_days: merged.orderTrashRetentionDays,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ settings: merged });
  });

  app.post('/api/db/price-list', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const body = req.body as Omit<PriceItem, 'id'>;
    if (!body?.title?.trim()) {
      res.status(400).json({ error: 'Укажите название услуги' });
      return;
    }
    const { data, error } = await client
      .from('price_list')
      .insert({
        category: body.category || 'Смесители и раковины',
        title: body.title.trim(),
        base_price: Math.max(0, Number(body.basePrice) || 0),
        unit: body.unit?.trim() || 'шт.',
        estimated_minutes: Math.max(15, Number(body.estimatedMinutes) || 60),
        is_active: body.active !== false,
      })
      .select('*')
      .single();

    if (error || !data) {
      res.status(400).json({ error: error?.message || 'Ошибка добавления услуги' });
      return;
    }
    res.json({
      item: {
        id: String(data.id),
        title: String(data.title),
        category: String(data.category) as ServiceCategory,
        basePrice: Number(data.base_price),
        unit: String(data.unit ?? 'шт.'),
        estimatedMinutes: Number(data.estimated_minutes ?? 60),
        active: Boolean(data.is_active),
      },
    });
  });

  app.patch('/api/db/price-list/:id', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const id = String(req.params.id || '');
    if (!isUuid(id)) {
      res.status(400).json({ error: 'Некорректный ID позиции прайса' });
      return;
    }
    const patch = req.body as Partial<PriceItem>;
    const payload: Record<string, unknown> = {};
    if (patch.title !== undefined) payload.title = patch.title.trim();
    if (patch.category !== undefined) payload.category = patch.category;
    if (patch.basePrice !== undefined) payload.base_price = Math.max(0, Number(patch.basePrice));
    if (patch.unit !== undefined) payload.unit = patch.unit.trim();
    if (patch.estimatedMinutes !== undefined) payload.estimated_minutes = Number(patch.estimatedMinutes);
    if (patch.active !== undefined) payload.is_active = Boolean(patch.active);

    const { error } = await client.from('price_list').update(payload).eq('id', id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/db/price-list/:id', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const id = String(req.params.id || '');
    if (!isUuid(id)) {
      res.status(400).json({ error: 'Некорректный ID позиции прайса' });
      return;
    }
    const { error } = await client.from('price_list').delete().eq('id', id);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/masters/register', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const { fullName, phone, city, inviteCode } = req.body as {
      fullName?: string;
      phone?: string;
      city?: string;
      inviteCode?: string;
    };

    const cleanName = String(fullName || '').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanCity = normalizeCity(city);
    const cleanCode = String(inviteCode || '').trim().toUpperCase();

    if (cleanName.length < 3) {
      res.status(400).json({ error: 'Введите ФИО мастера (минимум 3 символа)' });
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      res.status(400).json({ error: 'Укажите корректный номер телефона' });
      return;
    }

    let inviter: Record<string, unknown> | null = null;
    if (cleanCode) {
      const { data } = await client
        .from('profiles')
        .select('*')
        .ilike('invite_code', cleanCode)
        .in('role', ['master', 'admin'])
        .maybeSingle();
      if (!data) {
        res.status(400).json({ error: 'Инвайт-код не найден' });
        return;
      }
      inviter = data as Record<string, unknown>;
    }

    const prefix = cleanName.replace(/[^a-zA-Zа-яА-ЯёЁ]/g, '').slice(0, 4).toUpperCase() || 'MAST';
    const newCode = `${prefix}-${Math.floor(10 + Math.random() * 89)}`;

    const baseInsert = {
      role: 'master',
      full_name: cleanName,
      phone: cleanPhone,
      rating: inviter ? 4.9 : 4.7,
      rating_score: inviter ? 110 : 100,
      invite_code: newCode,
      invited_by: inviter ? String(inviter.id) : null,
      verified_by_invite: Boolean(inviter),
      is_blocked: false,
      debt_balance: 0,
      earned_referral_balance: 0,
    };

    let { data: created, error } = await client
      .from('profiles')
      .insert({ ...baseInsert, city: cleanCity })
      .select('*')
      .single();

    if (error && isMissingCityColumnError(error)) {
      const retry = await client.from('profiles').insert(baseInsert).select('*').single();
      created = retry.data;
      error = retry.error;
    }

    if (error || !created) {
      res.status(400).json({ error: error?.message || 'Ошибка регистрации мастера' });
      return;
    }

    masterCityFallbackCache.set(String(created.id), cleanCity);

    const newTransactions: Transaction[] = [];
    if (inviter) {
      const inviterId = String(inviter.id);
      const nextRating = Math.min(5.0, Number(inviter.rating ?? 4.8) + 0.1);
      const nextScore = Number(inviter.rating_score ?? 100) + 10;
      await client
        .from('profiles')
        .update({ rating: nextRating, rating_score: nextScore })
        .eq('id', inviterId);

      const { data: txRows } = await client
        .from('transactions_ledger')
        .insert([
          {
            debtor_master_id: inviterId,
            creditor_master_id: inviterId,
            type: 'invite_bonus',
            amount: 10,
            status: 'paid',
            description: `+10 к рейтингу за приглашение мастера (${cleanName})`,
          },
          {
            debtor_master_id: String(created.id),
            creditor_master_id: String(created.id),
            type: 'invite_bonus',
            amount: 10,
            status: 'paid',
            description: `+10 к рейтингу за регистрацию по инвайту от ${String(inviter.full_name)}`,
          },
        ])
        .select('*');

      for (const tx of txRows ?? []) {
        newTransactions.push({
          id: String(tx.id),
          masterId: String(tx.debtor_master_id),
          type: 'invite_bonus',
          amount: Number(tx.amount),
          status: 'paid',
          description: String(tx.description ?? ''),
          createdAt: String(tx.created_at),
        });
      }
    }

    const profileMap = new Map<string, Record<string, unknown>>();
    if (inviter) profileMap.set(String(inviter.id), inviter);
    profileMap.set(String(created.id), created as Record<string, unknown>);

    const mappedMaster = mapProfileRowToMaster(created as Record<string, unknown>, profileMap);
    res.json({
      master: {
        ...mappedMaster,
        city: cleanCity,
      },
      newTransactions,
    });
  });

  app.post('/api/db/masters/:id/city', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    const masterId = String(req.params.id || '');
    const { city } = req.body as { city?: string };
    const cleanCity = normalizeCity(city);

    if (isUuid(masterId)) {
      masterCityFallbackCache.set(masterId, cleanCity);
    }

    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен на сервере' });
      return;
    }
    if (!isUuid(masterId)) {
      res.status(400).json({ error: 'Некорректный ID мастера' });
      return;
    }

    const { error } = await client
      .from('profiles')
      .update({ city: cleanCity })
      .eq('id', masterId);

    if (error && !isMissingCityColumnError(error)) {
      res.status(400).json({ error: error.message });
      return;
    }

    res.json({ ok: true, city: cleanCity });
  });

  app.post('/api/db/orders', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }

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
    const serializedPhotoUrl = serializeOrderPhotoList(input.photoUrls, input.photoUrl);

    const baseOrderInsert = {
      order_number: orderNumber,
      creator_master_id: senderMasterId,
      status: 'new',
      lead_channel: input.leadChannel ?? 'direct',
      avito_chat_id: input.avitoChatId?.trim() || null,
      items_json: items,
      total_price: totalPrice,
      district_street: maskAddressForExchange(district, street),
      full_address_phone: `${formatFullAddress(district, street, apartment)} | ${clientPhone}`,
      client_phone: clientPhone,
      client_name: input.clientName?.trim() || null,
      description: input.description?.trim() || '',
      photo_url: serializedPhotoUrl,
      completion_pin: completionPin,
      is_urgent: input.urgency === 'emergency',
    };

    let { data, error } = await client
      .from('orders')
      .insert({ ...baseOrderInsert, city: cleanCity })
      .select('*')
      .single();

    if (error && isMissingCityColumnError(error)) {
      const fallbackOrderInsert = {
        ...baseOrderInsert,
        district_street: encodeDistrictStreetWithCity(cleanCity, district, street),
      };
      const retry = await client.from('orders').insert(fallbackOrderInsert).select('*').single();
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      res.status(400).json({ error: error?.message || 'Ошибка создания заказа' });
      return;
    }

    const profilesRes = await client.from('profiles').select('*');
    const profileMap = new Map(
      ((profilesRes.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
    );

    // Fire Telegram broadcast if handler registered
    if (options?.onOrderCreatedNotifyTelegram) {
      const mastersForTg = ((profilesRes.data ?? []) as Array<Record<string, unknown>>)
        .filter((p) => p.role === 'master')
        .map((p) => {
          const mId = String(p.id);
          const mCity =
            normalizeOptionalCity(p.city as string | null | undefined) ||
            masterCityFallbackCache.get(mId) ||
            DEFAULT_CITY;
          return {
            id: mId,
            city: mCity,
            telegram_chat_id: (p.telegram_chat_id as string | null) ?? null,
            telegram_notifications_enabled: Boolean(p.telegram_notifications_enabled),
            is_blocked: Boolean(p.is_blocked),
          };
        });
      void options.onOrderCreatedNotifyTelegram(
        {
          id: String(data.id),
          orderNumber: String(data.order_number),
          creatorMasterId: senderMasterId,
          city: cleanCity,
          districtStreet: maskAddressForExchange(district, street),
          totalPrice: Number(data.total_price),
          description: String(data.description ?? ''),
          isUrgent: Boolean(data.is_urgent),
          leadChannel: (data.lead_channel as LeadChannel) ?? 'direct',
        },
        mastersForTg
      );
    }

    const mapped = mapOrderRow(data as Record<string, unknown>, profileMap);
    // Creator/client receives the full apartment + PIN on creation
    res.json({
      order: {
        ...mapped,
        city: cleanCity,
        apartment,
        completionPin,
      },
    });
  });

  app.post('/api/db/orders/:id/accept', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const orderId = String(req.params.id || '');
    const { masterId } = req.body as { masterId?: string };
    if (!isUuid(orderId) || !isUuid(masterId)) {
      res.status(400).json({ error: 'Некорректные ID заказа или мастера' });
      return;
    }

    const [settings, masterRes, orderRes, profilesRes] = await Promise.all([
      fetchGlobalSettings(client),
      client.from('profiles').select('*').eq('id', masterId).maybeSingle(),
      client.from('orders').select('*').eq('id', orderId).maybeSingle(),
      client.from('profiles').select('*'),
    ]);

    if (!masterRes.data || !orderRes.data) {
      res.status(404).json({ error: 'Заказ или профиль мастера не найден' });
      return;
    }

    const profileMap = new Map(
      ((profilesRes.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
    );
    const master = mapProfileRowToMaster(masterRes.data as Record<string, unknown>, profileMap);
    const order = mapOrderRow(orderRes.data as Record<string, unknown>, profileMap);

    const check = canMasterClaimOrder(master, order, settings);
    if (!check.allowed) {
      if (master.debtBalance > 0 && !master.isBlocked) {
        await client.from('profiles').update({ is_blocked: true }).eq('id', masterId);
      }
      res.status(400).json({ error: check.reason || 'Нельзя взять заказ' });
      return;
    }

    const { data: updated, error } = await client
      .from('orders')
      .update({
        executor_master_id: masterId,
        status: 'accepted',
        work_stage: 'assigned',
      })
      .eq('id', orderId)
      .eq('status', 'new')
      .select('*')
      .maybeSingle();

    if (error || !updated) {
      res.status(409).json({ error: error?.message || 'Заказ уже принят другим мастером' });
      return;
    }

    res.json({ order: mapOrderRow(updated as Record<string, unknown>, profileMap) });
  });

  app.post('/api/db/orders/:id/stage', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const orderId = String(req.params.id || '');
    const { nextStatus } = req.body as { nextStatus?: Exclude<OrderStatus, 'searching' | 'completed'> };
    if (!isUuid(orderId)) {
      res.status(400).json({ error: 'Некорректный ID заказа' });
      return;
    }
    const dbStatus = nextStatus === 'on_site' ? 'in_progress' : 'accepted';
    const workStage = nextStatus === 'en_route' ? 'en_route' : nextStatus === 'on_site' ? 'on_site' : 'assigned';

    const { error } = await client
      .from('orders')
      .update({ status: dbStatus, work_stage: workStage })
      .eq('id', orderId);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/orders/:id/complete', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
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

    const [settings, orderRes, profilesRes] = await Promise.all([
      fetchGlobalSettings(client),
      client.from('orders').select('*').eq('id', orderId).maybeSingle(),
      client.from('profiles').select('*'),
    ]);

    if (!orderRes.data) {
      res.status(404).json({ error: 'Заказ не найден' });
      return;
    }

    const profileMap = new Map(
      ((profilesRes.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
    );
    const order = mapOrderRow(orderRes.data as Record<string, unknown>, profileMap);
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
    const econ = calculateLeadEconomics(effectiveTotal, order.source, settings);
    const nowIso = new Date().toISOString();
    const storagePathsToRemove = collectOrderPhotoStoragePaths(order, [afterPhotoUrl]);

    const { data: updatedOrderRow, error: updErr } = await client
      .from('orders')
      .update({
        status: 'completed',
        total_price: effectiveTotal,
        photo_url: null,
        after_photo_url: null,
        completed_at: nowIso,
      })
      .eq('id', orderId)
      .select('*')
      .single();

    if (updErr || !updatedOrderRow) {
      res.status(400).json({ error: updErr?.message || 'Не удалось завершить заказ' });
      return;
    }

    if (storagePathsToRemove.length > 0) {
      try {
        await client.storage.from('order-photos').remove(storagePathsToRemove);
      } catch {
        // Ignore storage cleanup errors if bucket doesn't exist or files already removed
      }
    }

    const txInserts: Array<Record<string, unknown>> = [];
    if (order.assignedMasterId && econ.platformFee > 0) {
      txInserts.push({
        order_id: orderId,
        debtor_master_id: order.assignedMasterId,
        creditor_master_id: null,
        type: 'platform_fee',
        amount: econ.platformFee,
        status: 'unpaid',
        description: `Комиссия площадки (${settings.platformFeePercent}%) по заказу ${order.number}`,
      });
    }
    if (order.assignedMasterId && order.senderMasterId && econ.senderReward > 0) {
      const referralFee = Math.round((effectiveTotal * settings.p2pRewardPercent) / 100);
      if (referralFee > 0) {
        txInserts.push({
          order_id: orderId,
          debtor_master_id: order.assignedMasterId,
          creditor_master_id: order.senderMasterId,
          type: 'referral_fee',
          amount: referralFee,
          status: 'unpaid',
          description: `Вознаграждение за передачу заказа ${order.number} (${settings.p2pRewardPercent}%)`,
        });
      }
      if (settings.p2pFixedBonus > 0) {
        txInserts.push({
          order_id: orderId,
          debtor_master_id: order.assignedMasterId,
          creditor_master_id: order.senderMasterId,
          type: 'lead_bonus',
          amount: settings.p2pFixedBonus,
          status: 'unpaid',
          description: `Фиксированный бонус за лид по заказу ${order.number}`,
        });
      }

      const sender = profileMap.get(order.senderMasterId);
      if (sender) {
        await client
          .from('profiles')
          .update({
            earned_referral_balance: Number(sender.earned_referral_balance ?? 0) + econ.senderReward,
            rating_score: Number(sender.rating_score ?? 100) + 5,
          })
          .eq('id', order.senderMasterId);
      }
    }

    if (order.assignedMasterId) {
      const executor = profileMap.get(order.assignedMasterId);
      if (executor) {
        const nextDebt = Number(executor.debt_balance ?? 0) + econ.executorTotalDebt;
        const exceedsLimit = settings.maxDebtLimit > 0 && nextDebt > settings.maxDebtLimit;
        await client
          .from('profiles')
          .update({
            debt_balance: nextDebt,
            oldest_unpaid_debt_at:
              (executor.oldest_unpaid_debt_at as string | null) ??
              (econ.executorTotalDebt > 0 ? nowIso : null),
            completed_orders: Number(executor.completed_orders ?? 0) + 1,
            is_blocked: Boolean(executor.is_blocked) || exceedsLimit,
          })
          .eq('id', order.assignedMasterId);
      }
    }

    const newTransactions: Transaction[] = [];
    if (txInserts.length > 0) {
      const { data: insertedTx } = await client.from('transactions_ledger').insert(txInserts).select('*');
      for (const tx of insertedTx ?? []) {
        newTransactions.push({
          id: String(tx.id),
          masterId: String(tx.debtor_master_id),
          orderId: tx.order_id ? String(tx.order_id) : undefined,
          type:
            tx.type === 'referral_fee' || tx.type === 'lead_bonus'
              ? 'p2p_debt'
              : (tx.type as Transaction['type']),
          amount: Number(tx.amount),
          status: tx.status as 'unpaid' | 'paid',
          description: String(tx.description ?? ''),
          createdAt: String(tx.created_at),
        });
      }
    }

    res.json({
      order: mapOrderRow(updatedOrderRow as Record<string, unknown>, profileMap),
      newTransactions,
    });
  });

  app.post('/api/db/orders/:id/cancel', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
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

    const [orderRes, masterRes, profilesRes] = await Promise.all([
      client.from('orders').select('*').eq('id', orderId).maybeSingle(),
      client.from('profiles').select('*').eq('id', masterId).maybeSingle(),
      client.from('profiles').select('*'),
    ]);
    if (!orderRes.data || !masterRes.data) {
      res.status(404).json({ error: 'Заказ или мастер не найден' });
      return;
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await client
      .from('orders')
      .update({
        status: 'new',
        work_stage: null,
        executor_master_id: null,
        is_repeat_order: true,
        cancel_reason: cleanReason,
        cancelled_by_master_id: masterId,
        cancelled_at: nowIso,
        client_cancel_confirmation: 'pending',
      })
      .eq('id', orderId)
      .select('*')
      .single();

    if (error || !updated) {
      res.status(400).json({ error: error?.message || 'Ошибка отмены заказа' });
      return;
    }

    const masterName = String(masterRes.data.full_name ?? 'Мастер');
    const orderNumber = String(updated.order_number);
    const notifInserts: Array<Record<string, unknown>> = [
      {
        target_role: 'admin',
        target_master_id: null,
        order_id: orderId,
        title: `Отмена заказа ${orderNumber}`,
        message: `Мастер ${masterName} отменил заказ (${cleanReason}). Заказ возвращён на биржу как повторный.`,
      },
    ];
    if (updated.creator_master_id) {
      notifInserts.push({
        target_role: 'master',
        target_master_id: updated.creator_master_id,
        order_id: orderId,
        title: `Повторная заявка ${orderNumber}`,
        message: `Исполнитель ${masterName} отказался от переданного вами заказа (${cleanReason}). Заявка снова на бирже.`,
      });
    }

    const { data: notifRows } = await client.from('app_notifications').insert(notifInserts).select('*');
    const profileMap = new Map(
      ((profilesRes.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p])
    );

    res.json({
      order: mapOrderRow(updated as Record<string, unknown>, profileMap),
      notifications: (notifRows ?? []).map((n) => ({
        id: String(n.id),
        targetRole: n.target_role as AppNotification['targetRole'],
        targetMasterId: (n.target_master_id as string | null) ?? undefined,
        orderId: (n.order_id as string | null) ?? undefined,
        title: String(n.title),
        message: String(n.message),
        isRead: Boolean(n.is_read),
        createdAt: String(n.created_at),
      })),
    });
  });

  app.post('/api/db/orders/:id/confirm-cancel', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const orderId = String(req.params.id || '');
    const { confirmed } = req.body as { confirmed?: boolean };
    if (!isUuid(orderId)) {
      res.status(400).json({ error: 'Некорректный ID заказа' });
      return;
    }

    const { data: updated, error } = await client
      .from('orders')
      .update({ client_cancel_confirmation: confirmed ? 'confirmed' : 'disputed' })
      .eq('id', orderId)
      .select('*')
      .single();

    if (error || !updated) {
      res.status(400).json({ error: error?.message || 'Ошибка подтверждения отмены' });
      return;
    }

    let flaggedForAdminReview = false;
    if (!confirmed && updated.cancelled_by_master_id) {
      const { data: masterRow } = await client
        .from('profiles')
        .select('*')
        .eq('id', updated.cancelled_by_master_id)
        .maybeSingle();
      if (masterRow) {
        const nextStrikes = Number(masterRow.unconfirmed_cancellations ?? 0) + 1;
        flaggedForAdminReview = nextStrikes >= 2;
        await client
          .from('profiles')
          .update({
            unconfirmed_cancellations: nextStrikes,
            needs_admin_review: Boolean(masterRow.needs_admin_review) || flaggedForAdminReview,
          })
          .eq('id', updated.cancelled_by_master_id);
      }
    }

    res.json({ ok: true, flaggedForAdminReview });
  });

  app.post('/api/db/orders/:id/rate', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const orderId = String(req.params.id || '');
    const { rating, review } = req.body as { rating?: number; review?: string };
    if (!isUuid(orderId)) {
      res.status(400).json({ error: 'Некорректный ID заказа' });
      return;
    }
    const cleanRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
    const { error } = await client
      .from('orders')
      .update({ client_rating: cleanRating, client_review: review?.trim() || null })
      .eq('id', orderId);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/masters/:id/block', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const masterId = String(req.params.id || '');
    const { isBlocked } = req.body as { isBlocked?: boolean };
    if (!isUuid(masterId)) {
      res.status(400).json({ error: 'Некорректный ID мастера' });
      return;
    }
    const { error } = await client
      .from('profiles')
      .update({ is_blocked: Boolean(isBlocked) })
      .eq('id', masterId);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/masters/:id/clear-review', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const masterId = String(req.params.id || '');
    if (!isUuid(masterId)) {
      res.status(400).json({ error: 'Некорректный ID мастера' });
      return;
    }
    const { error } = await client
      .from('profiles')
      .update({ unconfirmed_cancellations: 0, needs_admin_review: false })
      .eq('id', masterId);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/masters/:id/debt', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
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

    const { data: masterRow } = await client.from('profiles').select('*').eq('id', masterId).maybeSingle();
    if (!masterRow) {
      res.status(404).json({ error: 'Мастер не найден' });
      return;
    }

    const currentDebt = Number(masterRow.debt_balance ?? 0);
    if (mode === 'clear') {
      await client
        .from('profiles')
        .update({ debt_balance: 0, oldest_unpaid_debt_at: null, is_blocked: false })
        .eq('id', masterId);

      await client
        .from('transactions_ledger')
        .update({ status: 'paid' })
        .eq('debtor_master_id', masterId)
        .eq('status', 'unpaid');

      let tx: Transaction | null = null;
      if (currentDebt > 0) {
        const { data: txRow } = await client
          .from('transactions_ledger')
          .insert({
            debtor_master_id: masterId,
            type: 'debt_repayment',
            amount: -currentDebt,
            status: 'paid',
            description: `Подтверждена оплата комиссии администратором (${currentDebt} ₽)`,
          })
          .select('*')
          .single();
        if (txRow) {
          tx = {
            id: String(txRow.id),
            masterId,
            type: 'debt_payment',
            amount: Number(txRow.amount),
            status: 'paid',
            description: String(txRow.description ?? ''),
            createdAt: String(txRow.created_at),
          };
        }
      }
      res.json({ ok: true, transaction: tx });
      return;
    }

    const sanitizedDebt = Math.max(0, Math.round(Number(newDebt) || 0));
    const diff = sanitizedDebt - currentDebt;
    await client
      .from('profiles')
      .update({
        debt_balance: sanitizedDebt,
        oldest_unpaid_debt_at:
          sanitizedDebt === 0 ? null : (masterRow.oldest_unpaid_debt_at as string | null) ?? new Date().toISOString(),
      })
      .eq('id', masterId);

    const { data: txRow } = await client
      .from('transactions_ledger')
      .insert({
        debtor_master_id: masterId,
        type: 'debt_adjustment',
        amount: diff,
        status: sanitizedDebt === 0 ? 'paid' : 'unpaid',
        description: reason?.trim() || `Корректировка долга администратором: ${sanitizedDebt} ₽`,
      })
      .select('*')
      .single();

    res.json({
      ok: true,
      transaction: txRow
        ? {
            id: String(txRow.id),
            masterId,
            type: 'debt_adjustment' as const,
            amount: Number(txRow.amount),
            status: txRow.status as 'unpaid' | 'paid',
            description: String(txRow.description ?? ''),
            createdAt: String(txRow.created_at),
          }
        : null,
    });
  });

  app.post('/api/db/receipts', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const { masterId, masterName, amount, receiptUrl, comment } = req.body as {
      masterId?: string;
      masterName?: string;
      amount?: number;
      receiptUrl?: string;
      comment?: string;
    };
    if (!isUuid(masterId) || !receiptUrl) {
      res.status(400).json({ error: 'Укажите профиль мастера и чек оплаты' });
      return;
    }
    const cleanAmount = Math.max(0, Number(amount) || 0);
    const [receiptRes, notifRes] = await Promise.all([
      client
        .from('payment_receipts')
        .insert({
          master_id: masterId,
          amount: cleanAmount,
          receipt_url: receiptUrl,
          comment: comment?.trim() || null,
          status: 'pending',
        })
        .select('*')
        .single(),
      client
        .from('app_notifications')
        .insert({
          target_role: 'admin',
          target_master_id: masterId,
          title: `Чек оплаты от ${masterName || 'мастера'}`,
          message: `Мастер прикрепил чек оплаты комиссии (${cleanAmount} ₽). Проверьте и подтвердите разблокировку.`,
        })
        .select('*')
        .single(),
    ]);

    if (receiptRes.error || !receiptRes.data) {
      res.status(400).json({ error: receiptRes.error?.message || 'Ошибка отправки чека' });
      return;
    }

    res.json({
      receipt: {
        id: String(receiptRes.data.id),
        masterId: String(receiptRes.data.master_id),
        amount: Number(receiptRes.data.amount),
        receiptUrl: String(receiptRes.data.receipt_url),
        comment: (receiptRes.data.comment as string | null) ?? undefined,
        status: 'pending' as const,
        createdAt: String(receiptRes.data.created_at),
      },
      notification: notifRes.data
        ? {
            id: String(notifRes.data.id),
            targetRole: 'admin' as const,
            targetMasterId: masterId,
            title: String(notifRes.data.title),
            message: String(notifRes.data.message),
            isRead: false,
            createdAt: String(notifRes.data.created_at),
          }
        : null,
    });
  });

  app.post('/api/db/receipts/:id/approve', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const receiptId = String(req.params.id || '');
    const { masterId } = req.body as { masterId?: string };
    if (!isUuid(receiptId) || !isUuid(masterId)) {
      res.status(400).json({ error: 'Некорректные ID' });
      return;
    }

    await client
      .from('payment_receipts')
      .update({ status: 'approved', reviewed_at: new Date().toISOString() })
      .eq('id', receiptId);

    const { data: masterRow } = await client.from('profiles').select('*').eq('id', masterId).maybeSingle();
    const currentDebt = Number(masterRow?.debt_balance ?? 0);

    await client
      .from('profiles')
      .update({ debt_balance: 0, oldest_unpaid_debt_at: null, is_blocked: false })
      .eq('id', masterId);

    await client
      .from('transactions_ledger')
      .update({ status: 'paid' })
      .eq('debtor_master_id', masterId)
      .eq('status', 'unpaid');

    let transaction: Transaction | null = null;
    if (currentDebt > 0) {
      const { data: txRow } = await client
        .from('transactions_ledger')
        .insert({
          debtor_master_id: masterId,
          type: 'debt_repayment',
          amount: -currentDebt,
          status: 'paid',
          description: `Оплата комиссии подтверждена по чеку (${currentDebt} ₽)`,
        })
        .select('*')
        .single();
      if (txRow) {
        transaction = {
          id: String(txRow.id),
          masterId,
          type: 'debt_payment',
          amount: Number(txRow.amount),
          status: 'paid',
          description: String(txRow.description ?? ''),
          createdAt: String(txRow.created_at),
        };
      }
    }

    res.json({ ok: true, transaction });
  });

  app.post('/api/db/masters/:id/telegram', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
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
    const { error } = await client
      .from('profiles')
      .update({
        telegram_chat_id: cleanChatId,
        telegram_username: cleanUsername,
        telegram_notifications_enabled: Boolean(enabled && cleanChatId),
      })
      .eq('id', masterId);

    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/masters/:id/avito', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const masterId = String(req.params.id || '');
    if (!isUuid(masterId)) {
      res.status(400).json({ error: 'Некорректный ID мастера' });
      return;
    }
    const body = req.body as Omit<MasterIntegration, 'updatedAt'>;
    const nowIso = new Date().toISOString();

    const { data: existingRow } = await client
      .from('master_integrations')
      .select('avito_user_id')
      .eq('master_id', masterId)
      .maybeSingle();

    const resolvedAvitoUserId =
      body.avitoUserId !== undefined
        ? body.avitoUserId || null
        : (existingRow?.avito_user_id as string | null) ?? null;

    const { data, error } = await client
      .from('master_integrations')
      .upsert(
        {
          master_id: masterId,
          avito_user_id: resolvedAvitoUserId,
          mode: body.mode || 'manual_phrase',
          trigger_phrase: body.triggerPhrase?.trim() || 'передам напарнику, #биржа',
          auto_reply_text:
            body.autoReplyText?.trim() ||
            'Здравствуйте! Сейчас на объекте, передаю вашу заявку напарнику.',
          is_active: Boolean(body.isActive),
          updated_at: nowIso,
        },
        { onConflict: 'master_id' }
      )
      .select('id, master_id, avito_user_id, mode, trigger_phrase, auto_reply_text, is_active, updated_at')
      .single();

    if (error || !data) {
      res.status(400).json({ error: error?.message || 'Ошибка сохранения настроек Авито' });
      return;
    }

    res.json({
      integration: {
        masterId: String(data.master_id),
        avitoUserId: (data.avito_user_id as string | null) ?? undefined,
        mode: (data.mode as AvitoIntegrationMode) ?? 'manual_phrase',
        triggerPhrase: String(data.trigger_phrase ?? ''),
        autoReplyText: String(data.auto_reply_text ?? ''),
        isActive: Boolean(data.is_active),
        updatedAt: String(data.updated_at ?? nowIso),
      },
    });
  });

  app.delete('/api/db/masters/:id/avito', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    const masterId = String(req.params.id || '');
    if (!isUuid(masterId)) {
      res.status(400).json({ error: 'Некорректный ID мастера' });
      return;
    }
    const { error } = await client
      .from('master_integrations')
      .update({ is_active: false, mode: 'off', updated_at: new Date().toISOString() })
      .eq('master_id', masterId);
    if (error) {
      res.status(400).json({ error: error.message });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/db/notifications/read', async (_req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    if (!client) {
      res.status(503).json({ error: 'SUPABASE_SERVICE_ROLE_KEY не настроен' });
      return;
    }
    await client.from('app_notifications').update({ is_read: true }).eq('is_read', false);
    res.json({ ok: true });
  });

  app.post('/api/db/upload-photo', async (req: Request, res: Response) => {
    const client = createSupabaseAdminClient();
    const { bucket, objectPath, dataUrl } = req.body as {
      bucket?: 'order-photos' | 'payment-receipts';
      objectPath?: string;
      dataUrl?: string;
    };
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'Некорректное изображение' });
      return;
    }
    if (!client || !bucket || !objectPath) {
      res.json({ url: dataUrl });
      return;
    }

    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      res.json({ url: dataUrl });
      return;
    }

    try {
      const contentType = match[1];
      const buffer = Buffer.from(match[2], 'base64');
      const safePath = objectPath.replace(/[^a-zA-Z0-9/_.-]/g, '_');
      const { error } = await client.storage.from(bucket).upload(safePath, buffer, {
        upsert: true,
        contentType,
      });
      if (error) {
        res.json({ url: dataUrl });
        return;
      }
      if (bucket === 'order-photos') {
        const { data } = client.storage.from(bucket).getPublicUrl(safePath);
        res.json({ url: data.publicUrl || dataUrl });
        return;
      }
      const { data } = await client.storage.from(bucket).createSignedUrl(safePath, 60 * 60 * 24 * 30);
      res.json({ url: data?.signedUrl || dataUrl });
    } catch {
      res.json({ url: dataUrl });
    }
  });
}
