import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClientPayoutProfile } from '../types/domain';
import {
  adjustMasterDebt,
  applyAutomaticDebtBlocks,
  authenticateAppUser,
  buildOrderAlertSignature,
  buildPoliteGeneralChatDebtInquiryMessage,
  calculateLeadEconomics,
  calculateOrderTotal,
  cancelOrderByMasterLogic,
  canMasterClaimOrder,
  completeOrderAccounting,
  computeSupplierReceivablesBreakdown,
  detectOrderSnapshotAlerts,
  evaluateMasterDebtBlocking,
  getClientOrders,
  maskAddressForExchange,
  matchesAvitoTriggerPhrase,
  normalizeAvitoParsedOrder,
  registerMasterWithOptionalInvite,
  resolveClientCancellationConfirmation,
  validateOrderCompletionInput,
  normalizeTelegramUsername,
  isValidTelegramChatId,
  parseTelegramStartPayload,
  normalizeScreenshotParsedOrder,
  mapScreenshotSourceToLeadChannel,
  extractAvitoWebhookSecret,
  parseAvitoWebhookPayload,
  normalizeAvitoWebhookGeminiOrder,
  buildAvitoOAuthAuthorizeUrl,
  encodeAvitoOAuthStatePayload,
  decodeAvitoOAuthStatePayload,
  isSafeAvitoReturnOrigin,
  shouldSendAvitoAutoReply,
  selectAvitoIntegrationForEvent,
  resolveAvitoWebhookUrlPreference,
  isAvitoMessengerPaywallText,
  parseOrderPhotoList,
  serializeOrderPhotoList,
  getOrderPhotos,
  extractSupabaseStoragePathFromUrl,
  collectOrderPhotoStoragePaths,
  DEFAULT_CITY,
  normalizeCity,
  citiesMatch,
  filterOrdersByCity,
  encodeDistrictStreetWithCity,
  splitLocationFields,
  normalizeAdminAccessLevel,
  validateNewAdminInput,
  canRevokeOrDowngradeAdmin,
  PRIMARY_SUPERADMIN_EMAIL,
  isAdminProfile,
  pickDefaultMasterId,
  canUserSeeAdminButton,
  authenticateAdminByEmail,
  clearDemoDataFromSnapshot,
  summarizeOrdersByCity,
  buildOrderGeocodeCacheKey,
  buildOrderGeocodeQuery,
  buildCityGeocodeQuery,
  deconflictMarkerPositions,
  isQuotaExceededPayload,
  parseRoleQueryParam,
  isAutostartQueryParam,
  resolveInitialEntryState,
  resolvePortalAuthRequired,
  shouldShowMasterAuthGate,
  COOKIE_NOTICE_STORAGE_KEY,
  PDN_CONSENTS_STORAGE_KEY,
  validatePersonalDataConsent,
  validateLeadTransferConsent,
  parseCookieConsentRecord,
  serializeCookieConsentRecord,
  buildLocalDataKeysToClear,
  parseStreetAndHouseInput,
  normalizeStreetAndHouseInput,
  normalizeGoogleUserClaims,
  mapFirebaseAuthError,
  mapFirebaseGoogleAuthError,
  resolveLocalGoogleAuth,
  isValidEmailAddress,
  maskEmailAddress,
  findProfileEmailByPhone,
  parseFirebaseEmailLinkUrl,
  normalizeFirebaseEmailLinkInput,
  parsePendingFirebaseEmailContext,
  serializePendingFirebaseEmailContext,
  FIREBASE_EMAIL_LINK_STORAGE_KEY,
  clampAutoDeleteDays,
  normalizeOrderAutoDeleteSettings,
  isOrderExpiredForAutoDelete,
  partitionOrdersByAutoDelete,
  getOrderAutoDeleteCountdownLabel,
  isTrashedOrderExpiredForPermanentDelete,
  partitionTrashedOrdersByRetention,
  getTrashedOrderCountdownLabel,
  RUSSIAN_SBP_BANKS,
  computeMasterSettlementBreakdown,
  applyTargetedDebtSettlement,
  buildSbpTransferSummary,
  REF_CODE_STORAGE_KEY,
  parseRefQueryParam,
  buildClientReferralUrl,
  buildMasterReferralUrl,
  maskReferralPhone,
  isSelfReferralAttempt,
  resolveReferralInviter,
  LEAGUE_CONFIGS,
  BOOSTER_MILESTONES,
  getMasterXp,
  getMasterLeague,
  getLeagueProgress,
  formatMasterRatingDisplay,
  getEffectiveLeagueLimits,
  getEffectivePlatformFeePercent,
  getOrderEarlyAccessStatus,
  applyMasterXpEvent,
  DEFAULT_MIN_PAYOUT_AMOUNT,
  normalizeMinPayoutAmount,
  normalizeClientPayoutKey,
  normalizeSbpPhone,
  maskReferrerNameForMaster,
  isSafeReceiptUrl,
  validatePayoutRequisites,
  validatePayoutRequestAmount,
  isPayoutRequestEligibleForMaster,
  findBestPayoutRequestForMaster,
  getPendingReferrerBonusForMaster,
  getPayoutRequestStatusLabel,
  computePayoutOffsetSettlement,
  DEFAULT_REFERRER_ORDER_PERCENT,
  normalizeReferrerOrderPercent,
  isReferrerBonusEnabled,
  calculateReferrerOrderBonus,
  computeDeterministicClientInviteCode,
  generateClientInviteCode,
  shouldAwardReferrerOrderBonus,
  activateBoosterCard,
  rateOrderGamificationUpdate,
  fastDebtPaymentCheck,
  checkMonthlyStabilityBonus,
  sortExchangeOrdersWithTurbo,
  ADMIN_SETTINGS_STORAGE_KEY,
  parseAdminSettingsBackup,
  serializeAdminSettingsBackup,
  mergeSettingsPreservingSaved,
} from './exchangeLogic';
import {
  INITIAL_ADMINS,
  INITIAL_INTEGRATIONS,
  INITIAL_MASTERS,
  INITIAL_NOTIFICATIONS,
  INITIAL_ORDERS,
  INITIAL_PRICE_LIST,
  INITIAL_RECEIPTS,
  INITIAL_SETTINGS,
  INITIAL_TRANSACTIONS,
} from '../data/seedData';
import type {
  AdminMember,
  GlobalSettings,
  Master,
  Order,
  PaymentReceiptSubmission,
  Transaction,
} from '../types/domain';

const defaultSettings: GlobalSettings = {
  p2pRewardEnabled: true,
  p2pRewardPercent: 10,
  p2pFixedBonus: 300,
  platformFeePercent: 1,
  maxDebtLimit: 5000,
  debtGraceHours: 48,
  urgentOrderAutoDeleteEnabled: false,
  urgentOrderAutoDeleteDays: 7,
  plannedOrderAutoDeleteEnabled: false,
  plannedOrderAutoDeleteDays: 14,
  orderTrashAutoDeleteEnabled: true,
  orderTrashRetentionDays: 30,
};

const sampleMasterA: Master = {
  id: 'm-1',
  fullName: 'Сергей Учин',
  email: 'uchinserg@gmail.com',
  phone: '+7 916 111-22-33',
  rating: 4.9,
  ratingScore: 145,
  reviewsCount: 38,
  completedOrders: 64,
  verifiedByInvite: true,
  inviteCode: 'UCHIN-77',
  earnedFromReferrals: 4200,
  receivableBalance: 1650,
  debtBalance: 350,
  isBlocked: false,
  unconfirmedCancellations: 0,
  needsAdminReview: false,
  telegramNotificationsEnabled: true,
  isAdmin: true,
  adminLevel: 'superadmin',
  joinedAt: '2026-01-10T10:00:00Z',
};

const sampleMasterB: Master = {
  id: 'm-2',
  fullName: 'Дмитрий Волков',
  phone: '+7 926 444-55-66',
  rating: 4.8,
  ratingScore: 118,
  reviewsCount: 21,
  completedOrders: 39,
  verifiedByInvite: true,
  invitedByMasterId: 'm-1',
  invitedByName: 'Сергей Учин',
  inviteCode: 'VOLK-42',
  earnedFromReferrals: 0,
  receivableBalance: 0,
  debtBalance: 500,
  isBlocked: false,
  unconfirmedCancellations: 0,
  needsAdminReview: false,
  telegramNotificationsEnabled: false,
  joinedAt: '2026-02-15T10:00:00Z',
};

const sampleClientOrder: Order = {
  id: 'o-1',
  number: 'СБ-1042',
  source: 'client',
  assignedMasterId: 'm-2',
  clientPhone: '+7 903 777-88-99',
  district: 'Приокский р-н',
  street: 'пр-т Гагарина, д. 42',
  apartment: '18',
  urgency: 'emergency',
  items: [{ priceItemId: 'p-1', title: 'Замена смесителя', price: 2500, quantity: 1 }],
  totalPrice: 2500,
  description: 'Течет кран на кухне',
  completionPin: '4821',
  status: 'on_site',
  createdAt: '2026-12-03T08:00:00Z',
};

const sampleP2POrder: Order = {
  id: 'o-2',
  number: 'СБ-1043',
  source: 'master',
  senderMasterId: 'm-1',
  assignedMasterId: 'm-2',
  clientPhone: '+7 905 222-33-44',
  district: 'Советский р-н',
  street: 'ул. Бекетова, д. 15',
  apartment: '74',
  urgency: 'planned',
  items: [{ priceItemId: 'p-5', title: 'Монтаж полотенцесушителя', price: 5000, quantity: 1 }],
  totalPrice: 5000,
  description: 'Замена старого полотенцесушителя',
  completionPin: '7319',
  status: 'on_site',
  createdAt: '2026-12-03T09:00:00Z',
};

test('calculateLeadEconomics computes 1% platform fee for direct client orders', () => {
  const econ = calculateLeadEconomics(4500, 'client', defaultSettings);
  assert.equal(econ.platformFee, 45);
  assert.equal(econ.senderReward, 0);
  assert.equal(econ.executorTotalDebt, 45);
  assert.equal(econ.executorNetIncome, 4455);
});

test('calculateLeadEconomics computes 10% + 300 RUB P2P reward + 1% platform fee', () => {
  const econ = calculateLeadEconomics(5000, 'master', defaultSettings);
  assert.equal(econ.p2pPercentAmount, 500);
  assert.equal(econ.p2pFixedAmount, 300);
  assert.equal(econ.senderReward, 800);
  assert.equal(econ.platformFee, 50);
  assert.equal(econ.executorTotalDebt, 850);
  assert.equal(econ.executorNetIncome, 4150);
});

test('calculateLeadEconomics respects p2pRewardEnabled=false toggle', () => {
  const econ = calculateLeadEconomics(5000, 'master', {
    ...defaultSettings,
    p2pRewardEnabled: false,
  });
  assert.equal(econ.senderReward, 0);
  assert.equal(econ.platformFee, 50);
  assert.equal(econ.executorTotalDebt, 50);
});

test('completeOrderAccounting updates balances and logs transactions for P2P order', () => {
  const result = completeOrderAccounting(
    sampleP2POrder,
    [sampleMasterA, sampleMasterB],
    defaultSettings,
    5000,
    '2026-12-03T12:00:00Z'
  );
  assert.equal(result.updatedOrder.status, 'completed');
  const updatedA = result.updatedMasters.find((m) => m.id === 'm-1')!;
  const updatedB = result.updatedMasters.find((m) => m.id === 'm-2')!;
  assert.equal(updatedA.receivableBalance, 1650 + 800);
  assert.equal(updatedA.earnedFromReferrals, 4200 + 800);
  assert.equal(getMasterXp(updatedA), 5);
  assert.equal(updatedB.debtBalance, 500 + 500 + 800);
  assert.equal(updatedB.completedOrders, 40);
  assert.equal(result.newTransactions.length, 3);
});

test('completeOrderAccounting updates only platform fee for direct client order', () => {
  const result = completeOrderAccounting(
    sampleClientOrder,
    [sampleMasterA, sampleMasterB],
    defaultSettings
  );
  const updatedB = result.updatedMasters.find((m) => m.id === 'm-2')!;
  assert.equal(updatedB.debtBalance, 500 + 250);
  assert.equal(result.newTransactions.length, 1);
  assert.equal(result.newTransactions[0].type, 'platform_fee');
});

test('canMasterClaimOrder blocks blocked debtors and own P2P leads', () => {
  const searchingOrder: Order = { ...sampleP2POrder, status: 'searching' };
  const blockedMaster: Master = { ...sampleMasterB, isBlocked: true };

  assert.equal(canMasterClaimOrder(blockedMaster, searchingOrder).allowed, false);
  assert.equal(canMasterClaimOrder(sampleMasterA, searchingOrder).allowed, false);
  assert.equal(canMasterClaimOrder(sampleMasterB, searchingOrder).allowed, true);
});

test('registerMasterWithOptionalInvite starts at 0 stars/0 XP and adds +5 XP to both masters', () => {
  const inviterWithXp: Master = { ...sampleMasterA, xp: 145 };
  const res = registerMasterWithOptionalInvite(
    [inviterWithXp],
    {
      fullName: 'Павел Кузнецов',
      phone: '+7 999 123-45-67',
      inviteCode: 'uchin-77',
    },
    '2026-12-03T11:00:00Z'
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.newMaster.verifiedByInvite, true);
    assert.equal(res.newMaster.rating, 0);
    assert.equal(res.newMaster.reviewsCount, 0);
    assert.equal(res.newMaster.xp, 5);
    assert.equal(res.newMaster.ratingScore, 5);
    assert.equal(res.newMaster.invitedByMasterId, 'm-1');
    const updatedInviter = res.updatedMasters.find((m) => m.id === 'm-1')!;
    assert.equal(updatedInviter.xp, 150);
    assert.equal(updatedInviter.boosters?.length, 1);
    assert.equal(res.transactions.length, 2);
  }
});

test('registerMasterWithOptionalInvite rejects unknown invite code', () => {
  const res = registerMasterWithOptionalInvite([sampleMasterA], {
    fullName: 'Иван Петров',
    phone: '+7 999 123-45-67',
    inviteCode: 'INVALID-99',
  });
  assert.equal(res.ok, false);
});

test('maskAddressForExchange omits apartment number and calculateOrderTotal sums quantities', () => {
  assert.equal(maskAddressForExchange('Советский р-н', 'ул. Бекетова, д. 15'), 'Советский р-н, ул. Бекетова, д. 15');
  assert.equal(
    calculateOrderTotal([
      { priceItemId: 'p-1', title: 'Смеситель', price: 2500, quantity: 2 },
      { priceItemId: 'p-2', title: 'Засор', price: 2000, quantity: 1 },
    ]),
    7000
  );
});

test('adjustMasterDebt clears debt and unblocks master', () => {
  const blocked: Master = { ...sampleMasterB, debtBalance: 1200, isBlocked: true };
  const { updatedMaster, transaction } = adjustMasterDebt(blocked, { mode: 'clear' });
  assert.equal(updatedMaster.debtBalance, 0);
  assert.equal(updatedMaster.isBlocked, false);
  assert.equal(transaction?.amount, -1200);
});

test('canMasterClaimOrder rejects masters exceeding maxDebtLimit', () => {
  const searchingOrder: Order = { ...sampleP2POrder, status: 'searching' };
  const highDebtMaster: Master = { ...sampleMasterB, debtBalance: 5500, isBlocked: false };
  assert.equal(canMasterClaimOrder(highDebtMaster, searchingOrder, 5000).allowed, false);
  assert.equal(canMasterClaimOrder(sampleMasterB, searchingOrder, 5000).allowed, true);
});

test('completeOrderAccounting auto-blocks executor when debt exceeds maxDebtLimit', () => {
  const lowLimitSettings: GlobalSettings = { ...defaultSettings, maxDebtLimit: 1000 };
  const result = completeOrderAccounting(
    sampleP2POrder,
    [sampleMasterA, sampleMasterB],
    lowLimitSettings
  );
  const updatedB = result.updatedMasters.find((m) => m.id === 'm-2')!;
  assert.equal(updatedB.debtBalance, 500 + 1300);
  assert.equal(updatedB.isBlocked, true);
});

// Stage 3 Tests: Antifraud PIN, Anti-dumping, Anti-collusion, 48h Debt Grace Period
test('validateOrderCompletionInput rejects price dumping below base price list floor', () => {
  const res = validateOrderCompletionInput(sampleClientOrder, {
    finalTotal: 1500,
    enteredPin: '4821',
  });
  assert.equal(res.ok, false);
});

test('validateOrderCompletionInput requires valid PIN or after photo, and rejects wrong PIN', () => {
  const missingBoth = validateOrderCompletionInput(sampleClientOrder, { finalTotal: 2500 });
  assert.equal(missingBoth.ok, false);

  const wrongPinEvenWithPhoto = validateOrderCompletionInput(sampleClientOrder, {
    finalTotal: 2500,
    enteredPin: '9999',
    afterPhotoUrl: '/src/assets/images/test.jpg',
  });
  assert.equal(wrongPinEvenWithPhoto.ok, false);

  const validPin = validateOrderCompletionInput(sampleClientOrder, {
    finalTotal: 2500,
    enteredPin: '4821',
  });
  assert.equal(validPin.ok, true);

  const validPhotoOnly = validateOrderCompletionInput(sampleClientOrder, {
    finalTotal: 2800,
    afterPhotoUrl: '/src/assets/images/test.jpg',
  });
  assert.equal(validPhotoOnly.ok, true);
});

test('cancelOrderByMasterLogic returns order as repeat and notifies admin and sender master', () => {
  const { updatedOrder, notifications } = cancelOrderByMasterLogic(
    sampleP2POrder,
    sampleMasterB,
    'Клиент не открыл дверь'
  );
  assert.equal(updatedOrder.status, 'searching');
  assert.equal(updatedOrder.assignedMasterId, undefined);
  assert.equal(updatedOrder.isRepeatOrder, true);
  assert.equal(updatedOrder.clientCancelConfirmation, 'pending');
  assert.equal(notifications.length, 2);
});

test('resolveClientCancellationConfirmation flags master for admin review after 2 disputed cancellations', () => {
  const cancelledOrder: Order = {
    ...sampleClientOrder,
    status: 'searching',
    assignedMasterId: undefined,
    cancelledByMasterId: 'm-2',
    clientCancelConfirmation: 'pending',
  };
  const masterWithOneStrike: Master = {
    ...sampleMasterB,
    unconfirmedCancellations: 1,
    needsAdminReview: false,
  };
  const res = resolveClientCancellationConfirmation(
    cancelledOrder,
    [sampleMasterA, masterWithOneStrike],
    false
  );
  assert.equal(res.updatedOrder.clientCancelConfirmation, 'disputed');
  assert.equal(res.flaggedForAdminReview, true);
  const updatedB = res.updatedMasters.find((m) => m.id === 'm-2')!;
  assert.equal(updatedB.unconfirmedCancellations, 2);
  assert.equal(updatedB.needsAdminReview, true);
});

test('evaluateMasterDebtBlocking and applyAutomaticDebtBlocks enforce 48h grace period', () => {
  const nowMs = Date.parse('2026-12-03T12:00:00Z');
  const overdueMaster: Master = {
    ...sampleMasterB,
    debtBalance: 400,
    oldestUnpaidDebtAt: '2026-12-01T10:00:00Z', // 50 hours ago
    isBlocked: false,
  };
  const evalRes = evaluateMasterDebtBlocking(overdueMaster, defaultSettings, nowMs);
  assert.equal(evalRes.shouldBlock, true);

  const blockedList = applyAutomaticDebtBlocks([overdueMaster], defaultSettings, nowMs);
  assert.equal(blockedList[0].isBlocked, true);
});

// Stage 4 Tests: Avito trigger phrase detection & AI structured JSON normalization
test('matchesAvitoTriggerPhrase detects custom CSV trigger phrases and #биржа case-insensitively', () => {
  assert.equal(matchesAvitoTriggerPhrase('Добрый день, передам напарнику сейчас', 'передам напарнику, #биржа'), true);
  assert.equal(matchesAvitoTriggerPhrase('Скину в #БИРЖА', 'передам напарнику, #биржа'), true);
  assert.equal(matchesAvitoTriggerPhrase('Приеду сам в 18:00', 'передам напарнику, #биржа'), false);
});

test('normalizeAvitoParsedOrder enforces price floor and maps district, phone, and urgency', () => {
  const normalized = normalizeAvitoParsedOrder(
    {
      matched_price_items: ['p-1', 'p-8'],
      calculated_price: 1200, // deliberately lower than 2500 + 1800 = 4300 to test anti-dumping floor
      district_street: 'Советский р-н, ул. Бекетова, д. 24',
      full_address_phone: 'Советский р-н, ул. Бекетова, д. 24, кв. 88 | +7 (920) 555-12-34',
      problem_summary: 'Течет смеситель на кухне, старый кран под мойкой не перекрывает воду.',
      is_urgent: true,
    },
    INITIAL_PRICE_LIST
  );

  assert.equal(normalized.items.length, 2);
  assert.equal(normalized.totalPrice, 4300);
  assert.equal(normalized.district, 'Советский р-н');
  assert.equal(normalized.street, 'ул. Бекетова, д. 24');
  assert.equal(normalized.apartment, '88');
  assert.equal(normalized.clientPhone, '+7 (920) 555-12-34');
  assert.equal(normalized.isUrgent, true);
});

test('isValidTelegramChatId validates numeric chat IDs and rejects fake placeholders or @handles', () => {
  assert.equal(isValidTelegramChatId('492817401'), true);
  assert.equal(isValidTelegramChatId('-1001982736451'), true);
  assert.equal(isValidTelegramChatId('tg-m-2'), false);
  assert.equal(isValidTelegramChatId('@uchin_santeh'), false);
  assert.equal(isValidTelegramChatId('123'), false);
});

test('normalizeTelegramUsername strips leading @ and handles empty values', () => {
  assert.equal(normalizeTelegramUsername('@uchin_santeh'), 'uchin_santeh');
  assert.equal(normalizeTelegramUsername('  @@igor_nn  '), 'igor_nn');
  assert.equal(normalizeTelegramUsername('   '), undefined);
});

test('parseTelegramStartPayload extracts deep-link token from /start command', () => {
  assert.equal(parseTelegramStartPayload('/start bind_a1b2c3d4'), 'bind_a1b2c3d4');
  assert.equal(parseTelegramStartPayload('/start@SantehBirzhaBot m-2'), 'm-2');
  assert.equal(parseTelegramStartPayload('/start'), '');
  assert.equal(parseTelegramStartPayload('Привет'), null);
});

test('normalizeScreenshotParsedOrder merges quantities, enforces price floor, and maps source channel', () => {
  const normalized = normalizeScreenshotParsedOrder(
    {
      detected_source: 'avito',
      matched_price_items: [
        { id: 'p-1', quantity: 1 },
        { id: 'p-4', quantity: 2 },
        { id: 'p-4', quantity: 1 }, // duplicate ID should merge to quantity 3
        { id: 'non-existent', quantity: 1 },
      ],
      calculated_price: 500, // deliberately below floor (2500 + 3*3000 = 11500)
      district: 'Нижегородский р-н',
      street: 'ул. Минина, д. 10',
      apartment: '42',
      client_phone: '+7 (920) 111-22-33',
      client_name: 'Елена',
      problem_summary: 'Замена смесителя на кухне и двух счётчиков воды.',
      is_urgent: true,
    },
    INITIAL_PRICE_LIST
  );

  assert.equal(normalized.items.length, 2);
  assert.equal(normalized.items[0].priceItemId, 'p-1');
  assert.equal(normalized.items[1].priceItemId, 'p-4');
  assert.equal(normalized.items[1].quantity, 3);
  assert.equal(normalized.totalPrice, 11500);
  assert.equal(normalized.district, 'Нижегородский р-н');
  assert.equal(normalized.street, 'ул. Минина, д. 10');
  assert.equal(normalized.apartment, '42');
  assert.equal(normalized.clientPhone, '+7 (920) 111-22-33');
  assert.equal(normalized.clientName, 'Елена');
  assert.equal(normalized.isUrgent, true);
  assert.equal(normalized.leadChannel, 'avito');
  assert.equal(normalized.sourceLabel, 'Авито');
  assert.equal(mapScreenshotSourceToLeadChannel('profi'), 'direct');
  assert.equal(mapScreenshotSourceToLeadChannel('messenger'), 'telegram_forward');
});

test('extractAvitoWebhookSecret reads query secret or fallback headers for real Avito webhooks', () => {
  assert.equal(
    extractAvitoWebhookSecret({ 'x-avito-webhook-secret': 'hdr-1' }, 'qry-secret'),
    'qry-secret'
  );
  assert.equal(
    extractAvitoWebhookSecret({ 'x-avito-webhook-secret': 'hdr-secret' }, null),
    'hdr-secret'
  );
  assert.equal(
    extractAvitoWebhookSecret({ 'x-webhook-secret': 'legacy-secret' }, ''),
    'legacy-secret'
  );
  assert.equal(extractAvitoWebhookSecret({}, undefined), '');
});

test('parseAvitoWebhookPayload handles pings, system messages, incoming client and outgoing master messages', () => {
  const ping = parseAvitoWebhookPayload({});
  assert.equal(ping.kind, 'skip');

  const sysMsg = parseAvitoWebhookPayload({
    payload: {
      type: 'message',
      value: { chat_id: 'c1', user_id: 1001, author_id: 0, type: 'system', content: { text: 'Системное' } },
    },
  });
  assert.equal(sysMsg.kind, 'skip');
  assert.equal(sysMsg.reason, 'system_message');

  const clientMsg = parseAvitoWebhookPayload({
    payload: {
      type: 'message',
      value: {
        chat_id: 'u2i-99',
        user_id: 294810,
        author_id: 777111,
        type: 'text',
        content: { text: 'Срочно течет труба, ул. Бекетова 12' },
      },
    },
  });
  assert.equal(clientMsg.kind, 'message');
  assert.equal(clientMsg.avitoUserId, '294810');
  assert.equal(clientMsg.chatId, 'u2i-99');
  assert.equal(clientMsg.isOutgoingFromMaster, false);
  assert.equal(clientMsg.messageText, 'Срочно течет труба, ул. Бекетова 12');

  const masterMsg = parseAvitoWebhookPayload({
    payload: {
      type: 'message',
      value: {
        chat_id: 'u2i-99',
        user_id: 294810,
        author_id: 294810,
        type: 'text',
        content: { text: 'Передам напарнику' },
      },
    },
  });
  assert.equal(masterMsg.kind, 'message');
  assert.equal(masterMsg.isOutgoingFromMaster, true);
});

test('normalizeAvitoWebhookGeminiOrder extracts clientPhone, clientName and enforces anti-dumping floor', () => {
  const order = normalizeAvitoWebhookGeminiOrder(
    {
      matched_price_items: ['p-1'],
      calculated_price: 900,
      district_street: 'Советский р-н, ул. Бекетова, д. 24',
      full_address_phone: 'Советский р-н, ул. Бекетова, д. 24, кв. 88 | +7 (920) 555-12-34',
      client_name: 'Игорь',
      problem_summary: 'Протекает смеситель на кухне',
      is_urgent: true,
    },
    INITIAL_PRICE_LIST
  );
  assert.equal(order.totalPrice, 2500);
  assert.equal(order.clientPhone, '+7 (920) 555-12-34');
  assert.equal(order.clientName, 'Игорь');
  assert.equal(order.isUrgent, true);
});

test('buildAvitoOAuthAuthorizeUrl formats comma-separated Avito scopes without user:read by default', () => {
  const url = buildAvitoOAuthAuthorizeUrl({
    clientId: 'jSTqYmDPa-2A268e3Lik',
    redirectUri: 'https://vsfdzwvoofvyqyxdbchi.supabase.co/functions/v1/avito-webhook-handler',
    state: 'abc123',
  });
  assert.ok(url.startsWith('https://avito.ru/oauth?'));
  assert.ok(url.includes('client_id=jSTqYmDPa-2A268e3Lik'));
  assert.ok(url.includes('scope=messenger:read,messenger:write'));
  assert.equal(url.includes('user:read'), false);
  assert.equal(url.includes('%20'), false);
  assert.ok(
    url.includes(
      'redirect_uri=https%3A%2F%2Fvsfdzwvoofvyqyxdbchi.supabase.co%2Ffunctions%2Fv1%2Favito-webhook-handler'
    )
  );

  const customUrl = buildAvitoOAuthAuthorizeUrl({
    clientId: 'jSTqYmDPa-2A268e3Lik',
    redirectUri: 'https://example.com/callback',
    state: 'xyz',
    scopes: 'messenger:read messenger:write',
  });
  assert.ok(customUrl.includes('scope=messenger:read,messenger:write'));

  const noScopeUrl = buildAvitoOAuthAuthorizeUrl({
    clientId: 'jSTqYmDPa-2A268e3Lik',
    redirectUri: 'https://example.com/callback',
    state: 'xyz',
    scopes: 'none',
  });
  assert.equal(noScopeUrl.includes('scope='), false);
});

test('encodeAvitoOAuthStatePayload and decodeAvitoOAuthStatePayload roundtrip Cyrillic/ASCII safely and validate return origins', () => {
  const payload = {
    n: 'nonce123',
    m: 'm-1',
    o: 'https://ais-dev-dlrbsiwo2fahbu3mnqngfh-153578799505.us-west1.run.app',
    exp: 1893456000000,
  };
  const b64 = encodeAvitoOAuthStatePayload(payload);
  const decoded = decodeAvitoOAuthStatePayload(`${b64}.sigapp123.sigwh456`);
  assert.ok(decoded);
  assert.equal(decoded.payload.n, 'nonce123');
  assert.equal(decoded.payload.m, 'm-1');
  assert.equal(decoded.payload.o, payload.o);
  assert.equal(decoded.sigApp, 'sigapp123');
  assert.equal(decoded.sigWh, 'sigwh456');

  assert.equal(decodeAvitoOAuthStatePayload('plain-hex-without-dots'), null);
  assert.equal(isSafeAvitoReturnOrigin(payload.o), true);
  assert.equal(isSafeAvitoReturnOrigin('http://localhost:3000'), true);
  assert.equal(isSafeAvitoReturnOrigin('javascript:alert(1)'), false);
  assert.equal(isSafeAvitoReturnOrigin('http://evil.example.com'), false);
});

test('shouldSendAvitoAutoReply enables bot reply in both manual_phrase and auto_busy modes', () => {
  assert.equal(shouldSendAvitoAutoReply('manual_phrase', 'tok-123', 'Передал напарнику'), true);
  assert.equal(shouldSendAvitoAutoReply('auto_busy', 'tok-123', 'Сейчас занят'), true);
  assert.equal(shouldSendAvitoAutoReply('off', 'tok-123', 'Передал напарнику'), false);
  assert.equal(shouldSendAvitoAutoReply('manual_phrase', null, 'Передал напарнику'), false);
  assert.equal(shouldSendAvitoAutoReply('manual_phrase', 'tok-123', '   '), false);
});

test('selectAvitoIntegrationForEvent resolves duplicate avitoUserId rows without failing and prefers matching mode + access token', () => {
  const candidates = [
    {
      masterId: 'master-sergey',
      avitoUserId: '8653289516',
      mode: 'auto_busy' as const,
      triggerPhrase: 'передам напарнику, #биржа',
      autoReplyText: 'Автоответ Сергея',
      isActive: true,
      hasAccessToken: false,
      updatedAt: '2026-12-08T14:01:19Z',
    },
    {
      masterId: 'master-alexey',
      avitoUserId: '8653289516',
      mode: 'manual_phrase' as const,
      triggerPhrase: 'передам напарнику, #биржа',
      autoReplyText: 'Автоответ Алексея',
      isActive: true,
      hasAccessToken: true,
      updatedAt: '2026-12-08T13:56:30Z',
    },
  ];

  const outgoingTrigger = selectAvitoIntegrationForEvent(candidates, {
    isOutgoingFromMaster: true,
    messageText: 'передам напарнику, он рядом',
  });
  assert.equal(outgoingTrigger.selected?.masterId, 'master-alexey');

  const incomingClient = selectAvitoIntegrationForEvent(candidates, {
    isOutgoingFromMaster: false,
    messageText: 'Здравствуйте, течет кран',
  });
  assert.equal(incomingClient.selected?.masterId, 'master-sergey');

  const outgoingNoTrigger = selectAvitoIntegrationForEvent(
    [candidates[1]],
    { isOutgoingFromMaster: true, messageText: 'Приеду в 18:00' }
  );
  assert.equal(outgoingNoTrigger.selected, null);
  assert.equal(outgoingNoTrigger.reason, 'trigger_phrase_not_matched');
});

test('resolveAvitoWebhookUrlPreference prefers always-on Supabase Edge Function over ais-pre/ais-dev proxy unless overridden', () => {
  const url = resolveAvitoWebhookUrlPreference({
    webhookSecret: 'sec-1',
    supabaseUrl: 'https://vsfdzwvoofvyqyxdbchi.supabase.co',
    appOrigin: 'https://ais-pre-dlrbsiwo2fahbu3mnqngfh-153578799505.us-west1.run.app',
  });
  assert.equal(
    url,
    'https://vsfdzwvoofvyqyxdbchi.supabase.co/functions/v1/avito-webhook-handler?secret=sec-1'
  );

  const preferredApp = resolveAvitoWebhookUrlPreference({
    webhookSecret: 'sec-1',
    supabaseUrl: 'https://vsfdzwvoofvyqyxdbchi.supabase.co',
    appOrigin: 'https://ais-pre-dlrbsiwo2fahbu3mnqngfh-153578799505.us-west1.run.app',
    preferAppOrigin: true,
  });
  assert.equal(
    preferredApp,
    'https://ais-pre-dlrbsiwo2fahbu3mnqngfh-153578799505.us-west1.run.app/api/avito/webhook?secret=sec-1'
  );
});

test('isAvitoMessengerPaywallText detects Avito subscription paywall stub in HTTP 200 chat responses', () => {
  assert.equal(
    isAvitoMessengerPaywallText('Перейдите на подписку с API мессенджера, чтобы получить доступ к чатам'),
    true
  );
  assert.equal(
    isAvitoMessengerPaywallText('передам напарнику, он рядом'),
    false
  );
  assert.equal(isAvitoMessengerPaywallText(''), false);
});

test('parseOrderPhotoList and serializeOrderPhotoList handle empty, single, multi, and deduplicated photos up to 8', () => {
  assert.deepEqual(parseOrderPhotoList(null, undefined), []);
  assert.equal(serializeOrderPhotoList([], undefined), null);

  assert.deepEqual(parseOrderPhotoList('/img/1.jpg'), ['/img/1.jpg']);
  assert.equal(serializeOrderPhotoList(['/img/1.jpg']), '/img/1.jpg');

  const serializedMulti = serializeOrderPhotoList(['/img/1.jpg', '/img/2.jpg', '/img/1.jpg']);
  assert.equal(serializedMulti, JSON.stringify(['/img/1.jpg', '/img/2.jpg']));
  assert.deepEqual(parseOrderPhotoList(serializedMulti), ['/img/1.jpg', '/img/2.jpg']);

  const manyUrls = Array.from({ length: 12 }, (_, idx) => `/img/${idx}.jpg`);
  assert.equal(parseOrderPhotoList(null, manyUrls).length, 8);

  assert.deepEqual(
    getOrderPhotos({
      photoUrl: '/img/a.jpg',
      photoUrls: ['/img/a.jpg', '/img/b.jpg'],
    }),
    ['/img/a.jpg', '/img/b.jpg']
  );
});

test('extractSupabaseStoragePathFromUrl and collectOrderPhotoStoragePaths extract storage paths and skip data URLs', () => {
  const pubUrl =
    'https://vsfdzwvoofvyqyxdbchi.supabase.co/storage/v1/object/public/order-photos/draft-m-1/photo-123.jpg';
  const signUrl =
    'https://vsfdzwvoofvyqyxdbchi.supabase.co/storage/v1/object/sign/order-photos/o-1/after-456.png?token=abc';
  assert.equal(extractSupabaseStoragePathFromUrl(pubUrl), 'draft-m-1/photo-123.jpg');
  assert.equal(extractSupabaseStoragePathFromUrl(signUrl), 'o-1/after-456.png');
  assert.equal(extractSupabaseStoragePathFromUrl('data:image/jpeg;base64,/9j/4AAQ'), null);
  assert.equal(extractSupabaseStoragePathFromUrl('/src/assets/images/demo.jpg'), null);

  const collected = collectOrderPhotoStoragePaths(
    {
      photoUrl: pubUrl,
      photoUrls: [pubUrl, 'data:image/png;base64,AAA'],
      afterPhotoUrl: signUrl,
    },
    ['/local/demo.jpg']
  );
  assert.deepEqual(collected, ['draft-m-1/photo-123.jpg', 'o-1/after-456.png']);
});

test('completeOrderAccounting clears photoUrl, photoUrls, and afterPhotoUrl when order completes', () => {
  const orderWithPhotos: Order = {
    ...sampleP2POrder,
    photoUrl: '/img/leak-1.jpg',
    photoUrls: ['/img/leak-1.jpg', '/img/leak-2.jpg'],
    afterPhotoUrl: '/img/fixed-1.jpg',
  };
  const result = completeOrderAccounting(
    orderWithPhotos,
    [sampleMasterA, sampleMasterB],
    defaultSettings,
    5000,
    '2026-12-03T12:00:00Z',
    '/img/fixed-final.jpg'
  );
  assert.equal(result.updatedOrder.status, 'completed');
  assert.equal(result.updatedOrder.photoUrl, undefined);
  assert.deepEqual(result.updatedOrder.photoUrls, []);
  assert.equal(result.updatedOrder.afterPhotoUrl, undefined);
});

test('normalizeCity and citiesMatch normalize prefixes, case, and ё/е equivalence', () => {
  assert.equal(normalizeCity(undefined), DEFAULT_CITY);
  assert.equal(normalizeCity('  г. Казань  '), 'Казань');
  assert.equal(normalizeCity('город Орёл'), 'Орёл');
  assert.equal(citiesMatch('г. Казань', 'казань'), true);
  assert.equal(citiesMatch('Орёл', 'Орел'), true);
  assert.equal(citiesMatch('Нижний Новгород', 'Москва'), false);
});

test('filterOrdersByCity isolates orders to master city unless scope is all', () => {
  const nnOrder: Order = { ...sampleClientOrder, id: 'o-nn', city: 'Нижний Новгород' };
  const kznOrder: Order = { ...sampleP2POrder, id: 'o-kzn', city: 'Казань' };
  const legacyOrder: Order = { ...sampleClientOrder, id: 'o-legacy', city: undefined };

  const forKazan = filterOrdersByCity([nnOrder, kznOrder, legacyOrder], 'Казань', 'my_city');
  assert.deepEqual(
    forKazan.map((o) => o.id),
    ['o-kzn']
  );

  const forNn = filterOrdersByCity([nnOrder, kznOrder, legacyOrder], 'Нижний Новгород', 'my_city');
  assert.deepEqual(
    forNn.map((o) => o.id),
    ['o-nn', 'o-legacy']
  );

  const allCities = filterOrdersByCity([nnOrder, kznOrder, legacyOrder], 'Казань', 'all');
  assert.equal(allCities.length, 3);
});

test('encodeDistrictStreetWithCity and splitLocationFields roundtrip city, district, and street cleanly', () => {
  const encoded = encodeDistrictStreetWithCity('Казань', 'Вахитовский р-н', 'ул. Баумана, д. 42');
  assert.equal(encoded, 'г. Казань · Вахитовский р-н, ул. Баумана, д. 42');

  const decoded = splitLocationFields(encoded);
  assert.equal(decoded.city, 'Казань');
  assert.equal(decoded.district, 'Вахитовский р-н');
  assert.equal(decoded.street, 'ул. Баумана, д. 42');

  const explicitOverrides = splitLocationFields(encoded, 'Москва');
  assert.equal(explicitOverrides.city, 'Москва');
});

test('registerMasterWithOptionalInvite saves normalized custom city and email, rejecting invalid or duplicate email', () => {
  const res = registerMasterWithOptionalInvite([sampleMasterA], {
    fullName: 'Тимур Сафин',
    phone: '+7 917 555-44-33',
    email: '  Timur.Safin@Mail.Ru ',
    city: 'г. Казань',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.newMaster.city, 'Казань');
    assert.equal(res.newMaster.email, 'timur.safin@mail.ru');
  }

  const badEmail = registerMasterWithOptionalInvite([sampleMasterA], {
    fullName: 'Тимур Сафин',
    phone: '+7 917 555-44-33',
    email: 'not-an-email',
  });
  assert.equal(badEmail.ok, false);

  const dupEmail = registerMasterWithOptionalInvite([sampleMasterA], {
    fullName: 'Тимур Сафин',
    phone: '+7 917 555-44-33',
    email: 'UCHINSERG@GMAIL.COM',
  });
  assert.equal(dupEmail.ok, false);

  const superAdminReg = registerMasterWithOptionalInvite([sampleMasterB], {
    fullName: 'Сергей Учин',
    phone: '+7 916 482-19-04',
    email: 'UchinSerg@Gmail.com',
    city: 'Нижний Новгород',
  });
  assert.equal(superAdminReg.ok, true);
  if (superAdminReg.ok) {
    assert.equal(superAdminReg.newMaster.isAdmin, true);
    assert.equal(superAdminReg.newMaster.adminLevel, 'superadmin');
    assert.equal(
      canUserSeeAdminButton({
        role: 'master',
        activeMaster: superAdminReg.newMaster,
        admins: [],
        isAdminAuthenticated: false,
      }),
      true
    );
  }
});

test('validateNewAdminInput validates fields and prevents duplicate phone or email assignments', () => {
  const existing: AdminMember[] = [
    {
      id: 'm-1',
      fullName: 'Сергей Учин',
      email: 'uchinserg@gmail.com',
      phone: '+7 (916) 482-19-04',
      city: 'Нижний Новгород',
      accessLevel: 'superadmin',
      isMasterToo: true,
      assignedAt: '2026-01-12T09:00:00Z',
    },
  ];

  const badName = validateNewAdminInput({ fullName: 'А', phone: '+7 900 111-22-33', city: 'Москва' }, existing);
  assert.equal(badName.ok, false);

  const dupPhone = validateNewAdminInput({ fullName: 'Иван Петров', phone: '89164821904', city: 'Москва' }, existing);
  assert.equal(dupPhone.ok, false);

  const badEmail = validateNewAdminInput(
    { fullName: 'Иван Петров', phone: '+7 (920) 555-12-34', email: 'not-an-email', city: 'Москва' },
    existing
  );
  assert.equal(badEmail.ok, false);

  const dupEmail = validateNewAdminInput(
    { fullName: 'Иван Петров', phone: '+7 (920) 555-12-34', email: 'UCHINSERG@GMAIL.COM', city: 'Москва' },
    existing
  );
  assert.equal(dupEmail.ok, false);

  const valid = validateNewAdminInput(
    { fullName: 'Иван Петров', phone: '+7 (920) 555-12-34', email: 'ivan@santeh.ru', city: 'г. Казань' },
    existing
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.city, 'Казань');
    assert.equal(valid.email, 'ivan@santeh.ru');
  }
});

test('canRevokeOrDowngradeAdmin protects the sole superadmin and allows removing moderators or secondary superadmins', () => {
  assert.equal(normalizeAdminAccessLevel('superadmin'), 'superadmin');
  assert.equal(normalizeAdminAccessLevel('unknown'), 'moderator');

  const adminsSingleSuper: AdminMember[] = [
    {
      id: 'a-1',
      fullName: 'Главный',
      phone: '+7 916 000-00-01',
      city: 'Нижний Новгород',
      accessLevel: 'superadmin',
      isMasterToo: true,
      assignedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'a-2',
      fullName: 'Модератор',
      phone: '+7 916 000-00-02',
      city: 'Казань',
      accessLevel: 'moderator',
      isMasterToo: false,
      assignedAt: '2026-01-02T00:00:00Z',
    },
  ];

  assert.equal(canRevokeOrDowngradeAdmin(adminsSingleSuper, 'a-1', 'revoke').allowed, false);
  assert.equal(canRevokeOrDowngradeAdmin(adminsSingleSuper, 'a-1', 'downgrade').allowed, false);
  assert.equal(canRevokeOrDowngradeAdmin(adminsSingleSuper, 'a-2', 'revoke').allowed, true);

  const twoSupers: AdminMember[] = [
    adminsSingleSuper[0],
    { ...adminsSingleSuper[1], accessLevel: 'superadmin' },
  ];
  assert.equal(canRevokeOrDowngradeAdmin(twoSupers, 'a-1', 'revoke').allowed, true);
  assert.equal(canRevokeOrDowngradeAdmin(twoSupers, 'a-1', 'downgrade').allowed, true);
});

test('pickDefaultMasterId and canUserSeeAdminButton hide admin entry from ordinary users', () => {
  const admins: AdminMember[] = [
    {
      id: 'm-1',
      fullName: 'Сергей Учин',
      email: PRIMARY_SUPERADMIN_EMAIL,
      phone: '+7 916 111-22-33',
      city: 'Нижний Новгород',
      accessLevel: 'superadmin',
      isMasterToo: true,
      assignedAt: '2026-01-12T09:00:00Z',
    },
  ];

  assert.equal(isAdminProfile(sampleMasterA, admins), true);
  assert.equal(isAdminProfile(sampleMasterB, admins), false);
  assert.equal(pickDefaultMasterId([sampleMasterA, sampleMasterB], admins), 'm-2');
  assert.equal(pickDefaultMasterId([sampleMasterA], admins), '');

  // Ordinary master and client never see the Admin button when not authenticated as admin
  assert.equal(
    canUserSeeAdminButton({
      role: 'master',
      activeMaster: sampleMasterB,
      admins,
      isAdminAuthenticated: false,
    }),
    false
  );
  assert.equal(
    canUserSeeAdminButton({
      role: 'client',
      activeMaster: sampleMasterA,
      admins,
      isAdminAuthenticated: false,
    }),
    false
  );
  assert.equal(
    canUserSeeAdminButton({
      role: 'master',
      activeMaster: sampleMasterA,
      admins,
      isAdminAuthenticated: false,
    }),
    true
  );
  assert.equal(
    canUserSeeAdminButton({
      role: 'client',
      activeMaster: sampleMasterB,
      admins,
      isAdminAuthenticated: true,
    }),
    true
  );
});

test('authenticateAdminByEmail permits only superadmin and assigned admin emails', () => {
  const admins: AdminMember[] = [
    {
      id: 'm-1',
      fullName: 'Сергей Учин',
      email: PRIMARY_SUPERADMIN_EMAIL,
      phone: '+7 916 111-22-33',
      city: 'Нижний Новгород',
      accessLevel: 'superadmin',
      isMasterToo: true,
      assignedAt: '2026-01-12T09:00:00Z',
    },
    {
      id: 'adm-2',
      fullName: 'Иван Модератор',
      email: 'mod@santeh.ru',
      phone: '+7 920 111-22-33',
      city: 'Казань',
      accessLevel: 'moderator',
      isMasterToo: false,
      assignedAt: '2026-02-01T00:00:00Z',
    },
  ];

  const nonAdminMaster: Master = {
    ...sampleMasterB,
    email: 'volkov@mail.ru',
    isAdmin: false,
  };

  assert.equal(authenticateAdminByEmail('', admins, [sampleMasterA, nonAdminMaster]).ok, false);
  assert.equal(
    authenticateAdminByEmail('stranger@example.com', admins, [sampleMasterA, nonAdminMaster]).ok,
    false
  );
  assert.equal(
    authenticateAdminByEmail('volkov@mail.ru', admins, [sampleMasterA, nonAdminMaster]).ok,
    false
  );

  const superRes = authenticateAdminByEmail(
    '  UchinSerg@Gmail.com ',
    admins,
    [sampleMasterA, nonAdminMaster]
  );
  assert.equal(superRes.ok, true);
  if (superRes.ok) {
    assert.equal(superRes.email, PRIMARY_SUPERADMIN_EMAIL);
    assert.equal(superRes.matchedAdmin?.id, 'm-1');
    assert.equal(superRes.matchedMaster?.id, 'm-1');
  }

  const modRes = authenticateAdminByEmail('mod@santeh.ru', admins, [sampleMasterA, nonAdminMaster]);
  assert.equal(modRes.ok, true);
  if (modRes.ok) {
    assert.equal(modRes.matchedAdmin?.id, 'adm-2');
  }
});

test('authenticateAppUser logs in masters, superadmins, admin-only members, and clients by email or phone', () => {
  const admins: AdminMember[] = [
    {
      id: 'm-1',
      fullName: 'Сергей Учин',
      email: PRIMARY_SUPERADMIN_EMAIL,
      phone: '+7 (916) 482-19-04',
      city: 'Нижний Новгород',
      accessLevel: 'superadmin',
      isMasterToo: true,
      assignedAt: '2026-01-12T09:00:00Z',
    },
    {
      id: 'adm-only',
      fullName: 'Ольга Модератор',
      email: 'olga@santeh.ru',
      phone: '+7 (910) 000-11-22',
      city: 'Казань',
      accessLevel: 'moderator',
      isMasterToo: false,
      assignedAt: '2026-02-10T09:00:00Z',
    },
  ];

  // Empty / invalid input
  assert.equal(authenticateAppUser('', [sampleMasterA, sampleMasterB], admins, []).ok, false);
  assert.equal(authenticateAppUser('12345', [sampleMasterA, sampleMasterB], admins, []).ok, false);
  assert.equal(
    authenticateAppUser('unknown@example.com', [sampleMasterA, sampleMasterB], admins, []).ok,
    false
  );

  // Regular master by phone (non-admin)
  const regularPhoneLogin = authenticateAppUser(
    '89264445566',
    [sampleMasterA, sampleMasterB],
    admins,
    []
  );
  assert.equal(regularPhoneLogin.ok, true);
  if (regularPhoneLogin.ok) {
    assert.equal(regularPhoneLogin.accountType, 'master');
    assert.equal(regularPhoneLogin.isAdmin, false);
    assert.equal(regularPhoneLogin.master?.id, 'm-2');
  }

  // Primary superadmin master by email
  const superAdminLogin = authenticateAppUser(
    '  UCHINSERG@GMAIL.COM ',
    [sampleMasterA, sampleMasterB],
    admins,
    []
  );
  assert.equal(superAdminLogin.ok, true);
  if (superAdminLogin.ok) {
    assert.equal(superAdminLogin.accountType, 'master');
    assert.equal(superAdminLogin.isAdmin, true);
    assert.equal(superAdminLogin.master?.id, 'm-1');
    assert.equal(superAdminLogin.admin?.id, 'm-1');
  }

  // Admin-only profile without master record
  const adminOnlyLogin = authenticateAppUser(
    'olga@santeh.ru',
    [sampleMasterA, sampleMasterB],
    admins,
    []
  );
  assert.equal(adminOnlyLogin.ok, true);
  if (adminOnlyLogin.ok) {
    assert.equal(adminOnlyLogin.accountType, 'admin');
    assert.equal(adminOnlyLogin.isAdmin, true);
    assert.equal(adminOnlyLogin.admin?.id, 'adm-only');
  }

  // Client login by order phone
  const clientLogin = authenticateAppUser(
    sampleClientOrder.clientPhone,
    [sampleMasterA, sampleMasterB],
    admins,
    [sampleClientOrder]
  );
  assert.equal(clientLogin.ok, true);
  if (clientLogin.ok) {
    assert.equal(clientLogin.accountType, 'client');
    assert.equal(clientLogin.isAdmin, false);
    assert.equal(clientLogin.clientPhone, sampleClientOrder.clientPhone);
  }
});

test('clearDemoDataFromSnapshot deletes all demo records and resets superadmin demo balances while preserving real records', () => {
  const realMaster: Master = {
    ...sampleMasterB,
    id: 'real-m-1',
    fullName: 'Николай Настоящий',
    phone: '+7 (999) 111-22-33',
    inviteCode: 'REAL-01',
    debtBalance: 150,
    isAdmin: false,
  };
  const realOrder: Order = {
    ...sampleClientOrder,
    id: 'real-o-1',
    number: 'СБ-9001',
    clientPhone: '+7 (999) 555-66-77',
    assignedMasterId: realMaster.id,
  };

  const result = clearDemoDataFromSnapshot({
    masters: [...INITIAL_MASTERS, realMaster],
    admins: INITIAL_ADMINS,
    orders: [...INITIAL_ORDERS, realOrder],
    transactions: [
      ...INITIAL_TRANSACTIONS,
      {
        id: 'real-tx-1',
        masterId: realMaster.id,
        orderId: realOrder.id,
        orderNumber: realOrder.number,
        type: 'platform_fee',
        amount: 150,
        status: 'unpaid',
        description: 'Реальная комиссия',
        createdAt: '2026-12-09T10:00:00Z',
      },
    ],
    paymentReceipts: INITIAL_RECEIPTS,
    notifications: INITIAL_NOTIFICATIONS,
    integrations: INITIAL_INTEGRATIONS,
  });

  assert.equal(result.removed.masters, 4);
  assert.equal(result.removed.orders, INITIAL_ORDERS.length);
  assert.equal(result.removed.transactions, INITIAL_TRANSACTIONS.length);
  assert.equal(result.removed.receipts, INITIAL_RECEIPTS.length);
  assert.equal(result.removed.integrations, INITIAL_INTEGRATIONS.length);

  assert.equal(result.snapshot.masters.length, 2);
  const superAdmin = result.snapshot.masters.find((m) => m.email === PRIMARY_SUPERADMIN_EMAIL);
  assert.ok(superAdmin);
  assert.equal(superAdmin.debtBalance, 0);
  assert.equal(superAdmin.earnedFromReferrals, 0);
  assert.equal(superAdmin.completedOrders, 0);
  assert.equal(superAdmin.rating, 0);
  assert.equal(superAdmin.xp, 0);
  assert.equal(superAdmin.telegramChatId, undefined);

  assert.ok(result.snapshot.masters.some((m) => m.id === 'real-m-1'));
  assert.equal(result.snapshot.orders.length, 1);
  assert.equal(result.snapshot.orders[0].id, 'real-o-1');
  assert.equal(result.snapshot.transactions.length, 1);
  assert.equal(result.snapshot.transactions[0].id, 'real-tx-1');
  assert.equal(result.snapshot.paymentReceipts.length, 0);
  assert.equal(result.snapshot.integrations.length, 0);
});

test('summarizeOrdersByCity aggregates open order counts, urgency, and budgets per city', () => {
  const summary = summarizeOrdersByCity(INITIAL_ORDERS.filter((o) => o.status === 'searching'));
  assert.equal(summary.length, 2);
  assert.equal(summary[0].city, 'Нижний Новгород');
  assert.equal(summary[0].totalCount, 4);
  assert.equal(summary[0].emergencyCount, 2);
  assert.equal(summary[1].city, 'Казань');
  assert.equal(summary[1].totalCount, 1);
  assert.equal(summary[1].emergencyCount, 1);
});

test('buildOrderGeocodeQuery omits apartment and phone while normalizing city and street', () => {
  const query = buildOrderGeocodeQuery({
    city: 'г. Казань',
    district: 'Вахитовский р-н',
    street: 'ул. Баумана, д. 42, кв. 19',
  });
  assert.equal(query.includes('кв'), false);
  assert.equal(query, 'г. Казань, Вахитовский р-н, ул. Баумана, д. 42, Россия');
  assert.equal(buildCityGeocodeQuery('Москва'), 'г. Москва, Россия');

  const keyA = buildOrderGeocodeCacheKey({
    city: 'Москва',
    district: 'Центральный',
    street: 'Тверская ул., д. 5, кв. 12',
  });
  const keyB = buildOrderGeocodeCacheKey({
    city: 'г. Москва',
    district: 'Центральный',
    street: 'Тверская ул., д. 5',
  });
  assert.equal(keyA, keyB);
});

test('deconflictMarkerPositions separates overlapping markers deterministically', () => {
  const markers = deconflictMarkerPositions([
    { id: 'o-1', lat: 56.3269, lng: 44.0059 },
    { id: 'o-2', lat: 56.3269, lng: 44.0059 },
    { id: 'o-3', lat: 55.7961, lng: 49.1064 },
  ]);
  assert.equal(markers[0].displayLat, 56.3269);
  assert.equal(markers[0].displayLng, 44.0059);
  assert.notEqual(markers[1].displayLat, 56.3269);
  assert.notEqual(markers[1].displayLng, 44.0059);
  assert.equal(markers[2].displayLat, 55.7961);
});

test('isQuotaExceededPayload detects 429/RESOURCE_EXHAUSTED/OVER_QUERY_LIMIT without false positives', () => {
  assert.equal(isQuotaExceededPayload(429, {}), true);
  assert.equal(isQuotaExceededPayload(200, { status: 'OVER_QUERY_LIMIT' }), true);
  assert.equal(isQuotaExceededPayload(403, { error: { status: 'RESOURCE_EXHAUSTED' } }), true);
  assert.equal(isQuotaExceededPayload(200, { status: 'ZERO_RESULTS' }), false);
  assert.equal(isQuotaExceededPayload(404, { error: 'Not found' }), false);
});

test('parseRoleQueryParam and isAutostartQueryParam parse entry URL hints cleanly', () => {
  assert.equal(parseRoleQueryParam('?role=client'), 'client');
  assert.equal(parseRoleQueryParam('?role=customer'), 'client');
  assert.equal(parseRoleQueryParam('?role=master'), 'master');
  assert.equal(parseRoleQueryParam('?role=plumber'), 'master');
  assert.equal(parseRoleQueryParam('?role=unknown'), null);
  assert.equal(isAutostartQueryParam('?autostart=1'), true);
  assert.equal(isAutostartQueryParam(''), false);
});

test('resolveInitialEntryState requires role choice on first launch and respects saved role or deep links', () => {
  const firstLaunch = resolveInitialEntryState({
    search: '',
    pathname: '/',
    savedConfirmedRole: null,
    isAdminAuthenticated: false,
  });
  assert.equal(firstLaunch.needsRoleSelection, true);
  assert.equal(firstLaunch.source, 'onboarding');

  const clientLink = resolveInitialEntryState({
    search: '?role=client',
    pathname: '/',
    savedConfirmedRole: null,
    isAdminAuthenticated: false,
  });
  assert.equal(clientLink.needsRoleSelection, false);
  assert.equal(clientLink.role, 'client');
  assert.equal(clientLink.source, 'role_param');

  const masterSaved = resolveInitialEntryState({
    search: '',
    pathname: '/',
    savedConfirmedRole: 'master',
    isAdminAuthenticated: false,
  });
  assert.equal(masterSaved.needsRoleSelection, false);
  assert.equal(masterSaved.role, 'master');
  assert.equal(masterSaved.source, 'saved');

  const adminEntry = resolveInitialEntryState({
    search: '?admin=1',
    pathname: '/',
    savedConfirmedRole: null,
    isAdminAuthenticated: false,
  });
  assert.equal(adminEntry.needsRoleSelection, false);
  assert.equal(adminEntry.role, 'admin');
  assert.equal(adminEntry.source, 'admin_url');
});

test('resolvePortalAuthRequired enforces login/registration gate for client and master portals until authenticated', () => {
  assert.equal(
    resolvePortalAuthRequired({
      role: 'client',
      isClientAuthenticated: false,
      isMasterAuthenticated: false,
    }),
    true
  );
  assert.equal(
    resolvePortalAuthRequired({
      role: 'client',
      isClientAuthenticated: true,
      isMasterAuthenticated: false,
    }),
    false
  );
  assert.equal(
    resolvePortalAuthRequired({
      role: 'master',
      isClientAuthenticated: false,
      isMasterAuthenticated: false,
    }),
    true
  );
  assert.equal(
    resolvePortalAuthRequired({
      role: 'master',
      isClientAuthenticated: true,
      isMasterAuthenticated: false,
    }),
    true
  );
  assert.equal(
    resolvePortalAuthRequired({
      role: 'master',
      isClientAuthenticated: false,
      isMasterAuthenticated: true,
    }),
    false
  );
  assert.equal(
    resolvePortalAuthRequired({
      role: 'admin',
      isClientAuthenticated: false,
      isMasterAuthenticated: false,
    }),
    false
  );
});

test('shouldShowMasterAuthGate enforces auth when unauthenticated or activeMaster is missing', () => {
  assert.equal(
    shouldShowMasterAuthGate({ isMasterAuthenticated: false, hasActiveMaster: true }),
    true
  );
  assert.equal(
    shouldShowMasterAuthGate({ isMasterAuthenticated: true, hasActiveMaster: false }),
    true
  );
  assert.equal(
    shouldShowMasterAuthGate({ isMasterAuthenticated: true, hasActiveMaster: true }),
    false
  );
});

test('validatePersonalDataConsent and validateLeadTransferConsent require explicit acceptance under 152-FZ', () => {
  assert.equal(validatePersonalDataConsent(false, 'client_auth').ok, false);
  assert.equal(validatePersonalDataConsent(false, 'client_order').ok, false);
  assert.equal(validatePersonalDataConsent(false, 'master_register').ok, false);
  assert.equal(validatePersonalDataConsent(true, 'client_auth').ok, true);
  assert.equal(validatePersonalDataConsent(true, 'client_order').ok, true);
  assert.equal(validatePersonalDataConsent(true, 'master_register').ok, true);

  const leadErr = validateLeadTransferConsent(false);
  assert.equal(leadErr.ok, false);
  if (!leadErr.ok) {
    assert.ok(leadErr.error.includes('152-ФЗ'));
  }
  assert.equal(validateLeadTransferConsent(true).ok, true);
});

test('parseCookieConsentRecord and serializeCookieConsentRecord roundtrip cookie acknowledgment and buildLocalDataKeysToClear covers all keys', () => {
  assert.equal(parseCookieConsentRecord(null).accepted, false);
  assert.equal(parseCookieConsentRecord('corrupted').accepted, false);
  assert.equal(parseCookieConsentRecord('true').accepted, true);

  const serialized = serializeCookieConsentRecord('2026-12-11T10:00:00.000Z');
  const parsed = parseCookieConsentRecord(serialized);
  assert.equal(parsed.accepted, true);
  assert.equal(parsed.acceptedAt, '2026-12-11T10:00:00.000Z');

  const keys = buildLocalDataKeysToClear();
  assert.ok(keys.includes(COOKIE_NOTICE_STORAGE_KEY));
  assert.ok(keys.includes(PDN_CONSENTS_STORAGE_KEY));
  assert.ok(keys.includes('santehbirzha_prefs_v3'));
});

test('parseStreetAndHouseInput and normalizeStreetAndHouseInput understand concise street + house digit inputs like "Горького 12"', () => {
  const concise = parseStreetAndHouseInput('Горького 12');
  assert.equal(concise.streetType, 'ул.');
  assert.equal(concise.streetName, 'Горького');
  assert.equal(concise.streetFull, 'ул. Горького');
  assert.equal(concise.houseNumber, '12');
  assert.equal(concise.hasHouseNumber, true);
  assert.equal(concise.normalized, 'ул. Горького, д. 12');

  // Supports letters, slashes, corps, ordinal street numbers, and explicit street prefixes
  assert.equal(normalizeStreetAndHouseInput('Горького 12А'), 'ул. Горького, д. 12А');
  assert.equal(normalizeStreetAndHouseInput('Гагарина 102/1'), 'ул. Гагарина, д. 102/1');
  assert.equal(normalizeStreetAndHouseInput('Бекетова 15к2'), 'ул. Бекетова, д. 15к2');
  assert.equal(normalizeStreetAndHouseInput('2-я Оранжерейная 14'), 'ул. 2-я Оранжерейная, д. 14');
  assert.equal(normalizeStreetAndHouseInput('50 лет Октября 22'), 'ул. 50 лет Октября, д. 22');
  assert.equal(normalizeStreetAndHouseInput('пр. Ленина 5'), 'пр. Ленина, д. 5');
  assert.equal(normalizeStreetAndHouseInput('проспект Гагарина 102/1'), 'проспект Гагарина, д. 102/1');
  assert.equal(normalizeStreetAndHouseInput('Казанское шоссе 11'), 'Казанское шоссе, д. 11');
  assert.equal(normalizeStreetAndHouseInput('ул. Горького, д. 12'), 'ул. Горького, д. 12');

  // Street without house number or digits only are clearly distinguished
  const streetOnly = parseStreetAndHouseInput('Горького');
  assert.equal(streetOnly.streetName, 'Горького');
  assert.equal(streetOnly.hasHouseNumber, false);

  const digitsOnly = parseStreetAndHouseInput('12');
  assert.equal(digitsOnly.streetName, '');
  assert.equal(digitsOnly.hasHouseNumber, true);
});

test('splitLocationFields and geocode query preserve empty district cleanly when only street and house are provided', () => {
  const masked = maskAddressForExchange('', 'ул. Горького, д. 12');
  assert.equal(masked, 'ул. Горького, д. 12');

  const decodedDirect = splitLocationFields('ул. Горького, д. 12', 'Нижний Новгород');
  assert.equal(decodedDirect.city, 'Нижний Новгород');
  assert.equal(decodedDirect.district, '');
  assert.equal(decodedDirect.street, 'ул. Горького, д. 12');

  const encoded = encodeDistrictStreetWithCity('Нижний Новгород', '', 'ул. Горького, д. 12');
  const decodedEncoded = splitLocationFields(encoded);
  assert.equal(decodedEncoded.city, 'Нижний Новгород');
  assert.equal(decodedEncoded.district, '');
  assert.equal(decodedEncoded.street, 'ул. Горького, д. 12');

  const geocodeQuery = buildOrderGeocodeQuery({
    city: 'Нижний Новгород',
    district: '',
    street: 'ул. Горького, д. 12',
  });
  assert.equal(geocodeQuery, 'г. Нижний Новгород, ул. Горького, д. 12, Россия');
});

test('normalizeGoogleUserClaims and mapFirebaseGoogleAuthError handle claims and Firebase errors cleanly', () => {
  const okClaims = normalizeGoogleUserClaims({
    email: '  Master.Test@Gmail.com ',
    emailVerified: true,
    displayName: 'Иван Сантехник',
    phoneNumber: '+7 (920) 555-12-34',
  });
  assert.equal(okClaims.ok, true);
  if (okClaims.ok) {
    assert.equal(okClaims.claims.email, 'master.test@gmail.com');
    assert.equal(okClaims.claims.displayName, 'Иван Сантехник');
    assert.equal(okClaims.claims.phone, '+7 (920) 555-12-34');
  }

  const unverified = normalizeGoogleUserClaims({
    email: 'test@gmail.com',
    emailVerified: false,
  });
  assert.equal(unverified.ok, false);

  const fallbackName = normalizeGoogleUserClaims({
    email: 'ivan.petrov@gmail.com',
    emailVerified: true,
    displayName: '',
  });
  assert.equal(fallbackName.ok, true);
  if (fallbackName.ok) {
    assert.equal(fallbackName.claims.displayName, 'ivan petrov');
  }

  assert.ok(mapFirebaseGoogleAuthError('auth/popup-blocked').includes('всплывающее'));
  assert.ok(mapFirebaseGoogleAuthError('auth/unauthorized-domain').includes('Authorized domains'));
});

test('resolveLocalGoogleAuth supports 1-click sign-in and 1-step phone completion for both master and client', () => {
  // Existing master logs in immediately without completion step
  const existingMasterLogin = resolveLocalGoogleAuth({
    role: 'master',
    claims: {
      email: INITIAL_MASTERS[0].email,
      emailVerified: true,
      displayName: INITIAL_MASTERS[0].fullName,
    },
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
  });
  assert.equal(existingMasterLogin.ok, true);
  if (existingMasterLogin.ok) {
    assert.equal(existingMasterLogin.status, 'authenticated');
    if (existingMasterLogin.status === 'authenticated') {
      assert.equal(existingMasterLogin.accountType, 'master');
      assert.equal(existingMasterLogin.master?.id, INITIAL_MASTERS[0].id);
    }
  }

  // New master needs phone/city completion first
  const newMasterNeedsPhone = resolveLocalGoogleAuth({
    role: 'master',
    claims: {
      email: 'newmaster@gmail.com',
      emailVerified: true,
      displayName: 'Сергей Смирнов',
    },
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
  });
  assert.equal(newMasterNeedsPhone.ok, true);
  if (newMasterNeedsPhone.ok) {
    assert.equal(newMasterNeedsPhone.status, 'needs_completion');
    if (newMasterNeedsPhone.status === 'needs_completion') {
      assert.equal(newMasterNeedsPhone.prefill.email, 'newmaster@gmail.com');
      assert.equal(newMasterNeedsPhone.prefill.fullName, 'Сергей Смирнов');
      assert.equal(newMasterNeedsPhone.prefill.city, '');
    }
  }

  // New master completes registration with invite code
  const newMasterCompleted = resolveLocalGoogleAuth({
    role: 'master',
    claims: {
      email: 'newmaster@gmail.com',
      emailVerified: true,
      displayName: 'Сергей Смирнов',
    },
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
    completion: {
      fullName: 'Сергей Смирнов',
      phone: '+7 (920) 777-88-99',
      city: 'Казань',
      inviteCode: INITIAL_MASTERS[0].inviteCode,
    },
  });
  assert.equal(newMasterCompleted.ok, true);
  if (newMasterCompleted.ok && newMasterCompleted.status === 'authenticated') {
    assert.equal(newMasterCompleted.isNewRegistration, true);
    assert.equal(newMasterCompleted.master?.verifiedByInvite, true);
    assert.equal(newMasterCompleted.master?.city, 'Казань');
  }

  // New client needs phone completion when Google has no phoneNumber
  const newClientNeedsPhone = resolveLocalGoogleAuth({
    role: 'client',
    claims: {
      email: 'client.one@gmail.com',
      emailVerified: true,
      displayName: 'Ольга Иванова',
    },
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
  });
  assert.equal(newClientNeedsPhone.ok, true);
  if (newClientNeedsPhone.ok) {
    assert.equal(newClientNeedsPhone.status, 'needs_completion');
    if (newClientNeedsPhone.status === 'needs_completion') {
      assert.equal(newClientNeedsPhone.prefill.city, '');
    }
  }

  // Client completes registration and later logs in in 1 click
  const completedClient = resolveLocalGoogleAuth({
    role: 'client',
    claims: {
      email: 'client.one@gmail.com',
      emailVerified: true,
      displayName: 'Ольга Иванова',
    },
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
    completion: {
      fullName: 'Ольга Иванова',
      phone: '+7 (910) 333-44-55',
      city: 'Нижний Новгород',
    },
  });
  assert.equal(completedClient.ok, true);
  if (completedClient.ok && completedClient.status === 'authenticated') {
    assert.equal(completedClient.accountType, 'client');
    assert.equal(completedClient.clientPhone, '+7 (910) 333-44-55');
    assert.equal(completedClient.clientName, 'Ольга Иванова');
  }

  const repeatClient = resolveLocalGoogleAuth({
    role: 'client',
    claims: {
      email: 'client.one@gmail.com',
      emailVerified: true,
      displayName: 'Ольга Иванова',
    },
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
    clientProfiles: [
      {
        fullName: 'Ольга Иванова',
        email: 'client.one@gmail.com',
        phone: '+7 (910) 333-44-55',
        city: 'Нижний Новгород',
      },
    ],
  });
  assert.equal(repeatClient.ok, true);
  if (repeatClient.ok && repeatClient.status === 'authenticated') {
    assert.equal(repeatClient.isNewRegistration, false);
    assert.equal(repeatClient.clientPhone, '+7 (910) 333-44-55');
  }
});

test('parseFirebaseEmailLinkUrl and resolveInitialEntryState bypass onboarding on email link landing', () => {
  const masterLink = parseFirebaseEmailLinkUrl(
    'https://app.example.com/?emailRole=master&mode=signIn&oobCode=ABC123456&apiKey=testKey'
  );
  assert.equal(masterLink.isEmailLink, true);
  assert.equal(masterLink.oobCode, 'ABC123456');
  assert.equal(masterLink.roleHint, 'master');

  const initialMaster = resolveInitialEntryState({
    search: '?emailRole=master&mode=signIn&oobCode=ABC123456&apiKey=testKey',
    pathname: '/',
    savedConfirmedRole: null,
    isAdminAuthenticated: false,
  });
  assert.equal(initialMaster.needsRoleSelection, false);
  assert.equal(initialMaster.role, 'master');

  const bareLink = resolveInitialEntryState({
    search: '?mode=signIn&oobCode=XYZ987654&apiKey=testKey',
    pathname: '/',
    savedConfirmedRole: null,
    isAdminAuthenticated: false,
  });
  assert.equal(bareLink.needsRoleSelection, false);
  assert.equal(bareLink.role, 'client');
});

test('normalizeFirebaseEmailLinkInput, pending context serialization, and email-link errors work cleanly', () => {
  assert.equal(isValidEmailAddress('master@mail.ru'), true);
  assert.equal(isValidEmailAddress('not-an-email'), false);

  const rawCode = normalizeFirebaseEmailLinkInput('AbC_123-xyz98', 'https://santeh.example.com/', 'AIzaTestKey');
  assert.equal(rawCode.ok, true);
  if (rawCode.ok) {
    assert.equal(rawCode.oobCode, 'AbC_123-xyz98');
    assert.ok(rawCode.link.startsWith('https://santeh.example.com/?mode=signIn&oobCode=AbC_123-xyz98'));
    assert.ok(rawCode.link.includes('apiKey=AIzaTestKey'));
  }

  const fullUrl = normalizeFirebaseEmailLinkInput(
    'https://witty-attic-04cnq.firebaseapp.com/__/auth/action?mode=signIn&oobCode=FullCode777&apiKey=MyKey',
    'https://santeh.example.com/'
  );
  assert.equal(fullUrl.ok, true);
  if (fullUrl.ok) {
    assert.equal(fullUrl.oobCode, 'FullCode777');
    assert.ok(fullUrl.link.includes('oobCode=FullCode777'));
  }

  const badUrl = normalizeFirebaseEmailLinkInput('javascript:alert(1)', 'https://santeh.example.com/');
  assert.equal(badUrl.ok, false);

  const missingCode = normalizeFirebaseEmailLinkInput('https://santeh.example.com/?mode=signIn', 'https://santeh.example.com/');
  assert.equal(missingCode.ok, false);

  const serialized = serializePendingFirebaseEmailContext({
    email: '  Master@Example.COM ',
    role: 'master',
    mode: 'register',
    completion: {
      fullName: 'Павел Кузнецов',
      phone: '+7 (920) 111-22-33',
      city: 'Казань',
      inviteCode: 'UCHIN-77',
    },
    createdAt: '2026-12-13T10:00:00Z',
  });
  const parsed = parsePendingFirebaseEmailContext(serialized);
  assert.ok(parsed);
  assert.equal(parsed?.email, 'master@example.com');
  assert.equal(parsed?.role, 'master');
  assert.equal(parsed?.completion?.city, 'Казань');
  assert.equal(parsePendingFirebaseEmailContext('invalid json'), null);

  assert.ok(mapFirebaseAuthError('auth/invalid-action-code', 'email_link').includes('устарели'));
  assert.ok(mapFirebaseAuthError('INVALID_OOB_CODE', 'email_link').includes('устарели'));
  assert.ok(mapFirebaseAuthError('auth/operation-not-allowed', 'email_link').includes('Email link'));
  assert.ok(mapFirebaseAuthError('OPERATION_NOT_ALLOWED', 'email_link').includes('Email link'));
  assert.ok(mapFirebaseAuthError('auth/too-many-requests', 'email_link').includes('лимит'));
  assert.ok(mapFirebaseAuthError('TOO_MANY_ATTEMPTS_TRY_LATER', 'email_link').includes('лимит'));
  assert.ok(mapFirebaseAuthError('UNAUTHORIZED_CONTINUE_URI', 'email_link').includes('Authorized domains'));
  assert.ok(buildLocalDataKeysToClear().includes(FIREBASE_EMAIL_LINK_STORAGE_KEY));
});

test('maskEmailAddress, findProfileEmailByPhone, and masked pending context support phone-to-email login', () => {
  assert.equal(maskEmailAddress('uchinserg@gmail.com'), 'u***g@gmail.com');
  assert.equal(maskEmailAddress('ab@mail.ru'), 'a***@mail.ru');
  assert.equal(maskEmailAddress('a@mail.ru'), 'a***@mail.ru');
  assert.equal(maskEmailAddress('invalid'), '');

  const masterFound = findProfileEmailByPhone({
    phone: INITIAL_MASTERS[0].phone,
    role: 'master',
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
  });
  assert.equal(masterFound.ok, true);
  if (masterFound.ok) {
    assert.equal(masterFound.email, 'uchinserg@gmail.com');
    assert.equal(masterFound.maskedEmail, 'u***g@gmail.com');
  }

  const clientFound = findProfileEmailByPhone({
    phone: '+7 (910) 555-66-77',
    role: 'client',
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
    clientProfiles: [
      {
        fullName: 'Ольга',
        email: 'olga.client@yandex.ru',
        phone: '+79105556677',
        city: 'Москва',
      },
    ],
  });
  assert.equal(clientFound.ok, true);
  if (clientFound.ok) {
    assert.equal(clientFound.email, 'olga.client@yandex.ru');
    assert.equal(clientFound.maskedEmail, 'o***t@yandex.ru');
  }

  const noEmail = findProfileEmailByPhone({
    phone: INITIAL_MASTERS[1].phone,
    role: 'master',
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
  });
  assert.equal(noEmail.ok, false);
  if (!noEmail.ok) {
    assert.equal(noEmail.reason, 'no_email');
  }

  const notFound = findProfileEmailByPhone({
    phone: '+7 (999) 000-11-22',
    role: 'client',
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
  });
  assert.equal(notFound.ok, false);
  if (!notFound.ok) {
    assert.equal(notFound.reason, 'not_found');
  }

  const serializedMasked = serializePendingFirebaseEmailContext({
    email: '',
    maskedEmail: 'u***g@gmail.com',
    initiatedPhone: '+7 (916) 111-22-33',
    role: 'master',
    mode: 'login',
    createdAt: '2026-12-13T10:00:00.000Z',
  });
  const parsedMasked = parsePendingFirebaseEmailContext(serializedMasked);
  assert.equal(parsedMasked?.email, '');
  assert.equal(parsedMasked?.maskedEmail, 'u***g@gmail.com');
  assert.equal(parsedMasked?.initiatedPhone, '+7 (916) 111-22-33');
  assert.equal(parsedMasked?.role, 'master');
});

test('order auto-delete helpers enforce separate urgent/planned toggles, day limits, and countdown labels', () => {
  assert.equal(clampAutoDeleteDays(0, 7), 1);
  assert.equal(clampAutoDeleteDays(999, 7), 365);
  assert.equal(clampAutoDeleteDays('abc', 14), 14);
  assert.equal(clampAutoDeleteDays(5.6, 7), 6);

  const normalized = normalizeOrderAutoDeleteSettings(
    {
      urgentOrderAutoDeleteEnabled: true,
      urgentOrderAutoDeleteDays: 3,
      plannedOrderAutoDeleteEnabled: false,
      plannedOrderAutoDeleteDays: 21,
    },
    INITIAL_SETTINGS
  );
  assert.equal(normalized.urgentOrderAutoDeleteEnabled, true);
  assert.equal(normalized.urgentOrderAutoDeleteDays, 3);
  assert.equal(normalized.plannedOrderAutoDeleteEnabled, false);
  assert.equal(normalized.plannedOrderAutoDeleteDays, 21);

  const nowMs = Date.parse('2026-12-14T12:00:00.000Z');
  const urgentOld = {
    id: 'o-u-old',
    urgency: 'emergency' as const,
    createdAt: '2026-12-10T12:00:00.000Z', // 4 days ago
  };
  const urgentFresh = {
    id: 'o-u-fresh',
    urgency: 'emergency' as const,
    createdAt: '2026-12-13T12:00:00.000Z', // 1 day ago
  };
  const plannedVeryOld = {
    id: 'o-p-old',
    urgency: 'planned' as const,
    createdAt: '2026-11-01T12:00:00.000Z', // 43 days ago
  };

  assert.equal(isOrderExpiredForAutoDelete(urgentOld, normalized, nowMs), true);
  assert.equal(isOrderExpiredForAutoDelete(urgentFresh, normalized, nowMs), false);
  // Planned auto-delete is disabled, so even 43-day-old planned order stays
  assert.equal(isOrderExpiredForAutoDelete(plannedVeryOld, normalized, nowMs), false);

  const part1 = partitionOrdersByAutoDelete([urgentOld, urgentFresh, plannedVeryOld], normalized, nowMs);
  assert.equal(part1.expired.length, 1);
  assert.equal(part1.expiredUrgentCount, 1);
  assert.equal(part1.expiredPlannedCount, 0);
  assert.deepEqual(
    part1.kept.map((o) => o.id),
    ['o-u-fresh', 'o-p-old']
  );

  // When planned auto-delete is enabled for 30 days, old planned order expires too
  const bothEnabled = { ...normalized, plannedOrderAutoDeleteEnabled: true, plannedOrderAutoDeleteDays: 30 };
  const part2 = partitionOrdersByAutoDelete([urgentOld, urgentFresh, plannedVeryOld], bothEnabled, nowMs);
  assert.equal(part2.expired.length, 2);
  assert.equal(part2.expiredUrgentCount, 1);
  assert.equal(part2.expiredPlannedCount, 1);
  assert.deepEqual(
    part2.kept.map((o) => o.id),
    ['o-u-fresh']
  );

  // Countdown labels
  assert.equal(getOrderAutoDeleteCountdownLabel(urgentOld, normalized, nowMs), 'Срок истёк — в корзину');
  assert.equal(getOrderAutoDeleteCountdownLabel(urgentFresh, normalized, nowMs), 'В корзину через 2 дн.');
  assert.equal(getOrderAutoDeleteCountdownLabel(plannedVeryOld, normalized, nowMs), null);
});

test('order trash retention, restore countdown reset, and permanent purge helpers work cleanly', () => {
  const settings = normalizeOrderAutoDeleteSettings(
    {
      urgentOrderAutoDeleteEnabled: true,
      urgentOrderAutoDeleteDays: 3,
      orderTrashAutoDeleteEnabled: true,
      orderTrashRetentionDays: 10,
    },
    INITIAL_SETTINGS
  );
  assert.equal(settings.orderTrashAutoDeleteEnabled, true);
  assert.equal(settings.orderTrashRetentionDays, 10);

  const nowMs = Date.parse('2026-12-14T12:00:00.000Z');

  // Restored order keeps old createdAt but uses restoredAt as new expiration anchor
  const restoredOrder = {
    id: 'o-restored',
    urgency: 'emergency' as const,
    createdAt: '2026-12-01T12:00:00.000Z', // 13 days old!
    restoredAt: '2026-12-13T12:00:00.000Z', // restored 1 day ago -> 2 days left
  };
  assert.equal(isOrderExpiredForAutoDelete(restoredOrder, settings, nowMs), false);
  assert.equal(getOrderAutoDeleteCountdownLabel(restoredOrder, settings, nowMs), 'В корзину через 2 дн.');

  // Already trashed order is skipped by active auto-delete partitioning
  const alreadyTrashed = {
    id: 'o-trashed-old',
    urgency: 'emergency' as const,
    createdAt: '2026-12-01T12:00:00.000Z',
    deletedAt: '2026-12-02T12:00:00.000Z', // 12 days in trash -> expired (> 10d)
  };
  const activePartition = partitionOrdersByAutoDelete([restoredOrder, alreadyTrashed], settings, nowMs);
  assert.equal(activePartition.kept.length, 1);
  assert.equal(activePartition.expired.length, 0);

  const trashedFresh = {
    id: 'o-trashed-fresh',
    deletedAt: '2026-12-11T12:00:00.000Z', // 3 days in trash -> 7 days left
  };
  assert.equal(isTrashedOrderExpiredForPermanentDelete(alreadyTrashed, settings, nowMs), true);
  assert.equal(isTrashedOrderExpiredForPermanentDelete(trashedFresh, settings, nowMs), false);

  const trashPart = partitionTrashedOrdersByRetention([alreadyTrashed, trashedFresh], settings, nowMs);
  assert.deepEqual(
    trashPart.expired.map((o) => o.id),
    ['o-trashed-old']
  );
  assert.deepEqual(
    trashPart.kept.map((o) => o.id),
    ['o-trashed-fresh']
  );

  assert.equal(
    getTrashedOrderCountdownLabel(alreadyTrashed, settings, nowMs),
    'Срок хранения истёк — к окончательному удалению'
  );
  assert.equal(
    getTrashedOrderCountdownLabel(trashedFresh, settings, nowMs),
    'Окончательное удаление через 7 дн.'
  );

  // Disabled trash auto-purge keeps trashed orders indefinitely
  const disabledTrashSettings = normalizeOrderAutoDeleteSettings(
    { orderTrashAutoDeleteEnabled: false },
    settings
  );
  assert.equal(isTrashedOrderExpiredForPermanentDelete(alreadyTrashed, disabledTrashSettings, nowMs), false);
  assert.equal(
    getTrashedOrderCountdownLabel(alreadyTrashed, disabledTrashSettings, nowMs),
    'Хранится в корзине без автоочистки'
  );
});

test('computeMasterSettlementBreakdown separates platform fee vs per-creditor P2P debts without double-counting', () => {
  const creditorOne: Master = {
    ...sampleMasterA,
    id: 'm-1',
    fullName: 'Сергей Учин',
    sbpPhone: '+7 (916) 482-19-04',
    sbpBankName: 'Т-Банк (Тинькофф)',
  };
  const creditorTwo: Master = {
    ...sampleMasterA,
    id: 'm-4',
    fullName: 'Игорь Новиков',
    phone: '+7 (985) 390-12-67',
    sbpPhone: undefined,
    sbpBankName: 'Альфа-Банк',
  };
  const debtor: Master = {
    ...sampleMasterB,
    id: 'm-2',
    xp: 350,
    debtBalance: 1385,
  };

  // completeOrderAccounting sets creditorMasterId on p2p_debt
  const completed = completeOrderAccounting(
    sampleP2POrder,
    [creditorOne, debtor],
    defaultSettings,
    5000,
    '2026-12-14T10:00:00Z'
  );
  const p2pDebtTx = completed.newTransactions.find((tx) => tx.type === 'p2p_debt');
  assert.equal(p2pDebtTx?.creditorMasterId, 'm-1');

  const txs = [
    ...completed.newTransactions, // platform_fee=50, p2p_debt=800 (to m-1), p2p_reward=800 (on m-1)
    {
      id: 'tx-p2p-m4',
      masterId: 'm-2',
      creditorMasterId: 'm-4',
      orderId: 'o-extra',
      orderNumber: 'СБ-2501',
      type: 'p2p_debt' as const,
      amount: 535,
      status: 'unpaid' as const,
      description: 'P2P долг от Игоря',
      createdAt: '2026-12-14T11:00:00Z',
    },
  ];

  const breakdown = computeMasterSettlementBreakdown(
    debtor,
    [sampleP2POrder],
    [creditorOne, creditorTwo, debtor],
    txs
  );
  assert.equal(breakdown.platformFeeDebt, 50);
  assert.equal(breakdown.unallocatedDebt, 0);
  assert.equal(breakdown.totalPlatformDue, 50);
  assert.equal(breakdown.totalP2pDue, 1335);
  assert.equal(breakdown.p2pDebtsByCreditor.length, 2);
  assert.equal(breakdown.p2pDebtsByCreditor[0].creditorId, 'm-1');
  assert.equal(breakdown.p2pDebtsByCreditor[0].amount, 800);
  assert.equal(breakdown.p2pDebtsByCreditor[0].creditorSbpBankName, 'Т-Банк (Тинькофф)');
  assert.equal(breakdown.p2pDebtsByCreditor[1].creditorId, 'm-4');
  assert.equal(breakdown.p2pDebtsByCreditor[1].creditorSbpPhone, '+7 (985) 390-12-67');
});

test('applyTargetedDebtSettlement settles only targeted track and updates creditor receivable', () => {
  const creditor: Master = {
    ...sampleMasterA,
    id: 'm-1',
    receivableBalance: 800,
  };
  const debtor: Master = {
    ...sampleMasterB,
    id: 'm-2',
    debtBalance: 850,
    isBlocked: true,
    oldestUnpaidDebtAt: '2026-12-10T10:00:00Z',
  };
  const txs = [
    {
      id: 'tx-pf',
      masterId: 'm-2',
      orderId: 'o-2',
      orderNumber: 'СБ-1043',
      type: 'platform_fee' as const,
      amount: 50,
      status: 'unpaid' as const,
      description: 'Комиссия площадки',
      createdAt: '2026-12-10T10:00:00Z',
    },
    {
      id: 'tx-p2p',
      masterId: 'm-2',
      creditorMasterId: 'm-1',
      orderId: 'o-2',
      orderNumber: 'СБ-1043',
      type: 'p2p_debt' as const,
      amount: 800,
      status: 'unpaid' as const,
      description: 'P2P вознаграждение',
      createdAt: '2026-12-10T10:00:00Z',
    },
  ];

  // Step 1: Pay P2P master 800 RUB -> platform_fee remains unpaid, debtor debt drops to 50, creditor receivable drops to 0
  const p2pRes = applyTargetedDebtSettlement({
    master: debtor,
    creditorMaster: creditor,
    amount: 800,
    targetType: 'p2p_master',
    creditorMasterId: 'm-1',
    bankName: 'Т-Банк (Тинькофф)',
    recipientPhone: '+7 (916) 482-19-04',
    transactions: txs,
    nowIso: '2026-12-15T10:00:00Z',
  });
  assert.equal(p2pRes.settledAmount, 800);
  assert.equal(p2pRes.updatedMaster.debtBalance, 50);
  assert.equal(p2pRes.updatedCreditorMaster?.receivableBalance, 0);
  assert.deepEqual(p2pRes.settledTxIds, ['tx-p2p']);
  assert.equal(p2pRes.updatedTransactions.find((t) => t.id === 'tx-pf')?.status, 'unpaid');
  assert.equal(p2pRes.updatedTransactions.find((t) => t.id === 'tx-p2p')?.status, 'paid');

  // Step 2: Pay platform 50 RUB -> debt drops to 0 and unblocks debtor
  const platformRes = applyTargetedDebtSettlement({
    master: p2pRes.updatedMaster,
    amount: 50,
    targetType: 'platform',
    bankName: 'Сбербанк',
    recipientPhone: '+7 (999) 777-55-33',
    transactions: p2pRes.updatedTransactions,
    nowIso: '2026-12-15T10:05:00Z',
  });
  assert.equal(platformRes.settledAmount, 50);
  assert.equal(platformRes.updatedMaster.debtBalance, 0);
  assert.equal(platformRes.updatedMaster.isBlocked, false);
  assert.equal(platformRes.updatedMaster.oldestUnpaidDebtAt, undefined);
  assert.equal(platformRes.updatedTransactions.find((t) => t.id === 'tx-pf')?.status, 'paid');

  assert.ok(RUSSIAN_SBP_BANKS.includes('Сбербанк'));
  assert.ok(RUSSIAN_SBP_BANKS.includes('Т-Банк (Тинькофф)'));
  const summary = buildSbpTransferSummary({
    recipientTitle: 'Сергей Учин',
    phone: '+7 (916) 482-19-04',
    bankName: 'Т-Банк (Тинькофф)',
    amount: 800,
    orderNumbers: ['СБ-1043'],
  });
  assert.ok(summary.includes('Сергей Учин'));
  assert.ok(summary.includes('Т-Банк'));
  assert.ok(summary.includes('СБ-1043'));
});

test('getClientOrders and phone matching surface master-transferred orders and PIN to registering client by phone', () => {
  const masterTransferredOrder: Order = {
    id: 'o-master-lead-1',
    number: 'СБ-7001',
    source: 'master',
    leadChannel: 'direct',
    senderMasterId: 'm-1',
    senderMasterName: 'Сергей Учин',
    clientPhone: '8 (901) 555-44-33',
    clientName: 'Алексей',
    city: 'Москва',
    district: 'ЦАО',
    street: 'Тверская 10',
    apartment: '15',
    urgency: 'planned',
    items: [{ priceItemId: 'p-1', title: 'Замена смесителя', price: 2500, quantity: 1 }],
    totalPrice: 2500,
    description: 'Замена смесителя на кухне',
    completionPin: '4821',
    status: 'assigned',
    assignedMasterId: 'm-2',
    createdAt: '2026-12-15T10:00:00.000Z',
  };

  const avitoOrder: Order = {
    ...masterTransferredOrder,
    id: 'o-avito-lead-2',
    number: 'СБ-7002',
    leadChannel: 'avito',
    clientPhone: '9015554433',
    completionPin: '9134',
  };

  const trashedOrder: Order = {
    ...masterTransferredOrder,
    id: 'o-trashed-3',
    number: 'СБ-7003',
    deletedAt: '2026-12-15T11:00:00.000Z',
  };

  const otherClientOrder: Order = {
    ...masterTransferredOrder,
    id: 'o-other-4',
    number: 'СБ-7004',
    source: 'client',
    senderMasterId: undefined,
    clientPhone: '+7 (999) 111-22-33',
    completionPin: '1111',
  };

  const allOrders = [masterTransferredOrder, avitoOrder, trashedOrder, otherClientOrder];

  // Newly registered client using +7 format matches both 8(...) and 10-digit master-submitted orders + PIN
  const matched = getClientOrders(allOrders, '+7 (901) 555-44-33');
  assert.deepEqual(
    matched.map((o) => o.id),
    ['o-master-lead-1', 'o-avito-lead-2']
  );
  assert.equal(matched[0].completionPin, '4821');
  assert.equal(matched[1].completionPin, '9134');

  // Invalid / empty phone returns nothing
  assert.deepEqual(getClientOrders(allOrders, ''), []);
  assert.deepEqual(getClientOrders(allOrders, '12345'), []);

  // authenticateAppUser recognizes master-created order by client phone
  const authMatch = authenticateAppUser('8 (901) 555-44-33', [], [], allOrders);
  assert.equal(authMatch.ok, true);
  if (authMatch.ok) {
    assert.equal(authMatch.accountType, 'client');
  }

  // resolveLocalGoogleAuth honors newly supplied completion phone when email already existed with another phone
  const updatedPhoneAuth = resolveLocalGoogleAuth({
    role: 'client',
    claims: {
      email: 'client@example.com',
      emailVerified: true,
      displayName: 'Алексей',
    },
    masters: [],
    admins: [],
    clientProfiles: [
      {
        fullName: 'Алексей',
        email: 'client@example.com',
        phone: '+7 (910) 000-00-00',
        city: 'Москва',
      },
    ],
    completion: {
      fullName: 'Алексей',
      phone: '+7 (901) 555-44-33',
      city: 'Москва',
    },
  });
  assert.equal(updatedPhoneAuth.ok, true);
  if (updatedPhoneAuth.ok && updatedPhoneAuth.status === 'authenticated') {
    assert.equal(updatedPhoneAuth.clientPhone, '+7 (901) 555-44-33');
  }
});

test('detectOrderSnapshotAlerts notifies city masters on new orders, admins on all events, and clients on order status transitions', () => {
  // Master baseline
  const masterBase = detectOrderSnapshotAlerts({
    viewerRole: 'master',
    activeMasterId: sampleMasterA.id,
    activeMasterCity: 'Нижний Новгород',
    orders: [sampleClientOrder],
    notifications: [],
    prevOrderSignatures: null,
    prevNotifIds: null,
  });
  assert.equal(masterBase.alerts.length, 0);

  // New urgent order arrives in master city (from another sender)
  const newCityOrder: Order = {
    ...sampleClientOrder,
    id: 'ord-city-new',
    number: 'СБ-7788',
    city: 'Нижний Новгород',
    urgency: 'emergency',
    status: 'searching',
    senderMasterId: sampleMasterB.id,
  };
  // Order in different city should NOT alert local master
  const otherCityOrder: Order = {
    ...sampleClientOrder,
    id: 'ord-other-city',
    number: 'СБ-9900',
    city: 'Казань',
    status: 'searching',
    senderMasterId: sampleMasterB.id,
  };

  const masterNext = detectOrderSnapshotAlerts({
    viewerRole: 'master',
    activeMasterId: sampleMasterA.id,
    activeMasterCity: 'Нижний Новгород',
    orders: [sampleClientOrder, newCityOrder, otherCityOrder],
    notifications: [],
    prevOrderSignatures: masterBase.nextOrderSignatures,
    prevNotifIds: masterBase.nextNotifIds,
  });
  assert.equal(masterNext.alerts.length, 1);
  assert.equal(masterNext.alerts[0].orderId, 'ord-city-new');
  assert.ok(masterNext.alerts[0].title.includes('Срочный'));

  // Client baseline -> transition searching -> en_route
  const clientOrderSearching: Order = {
    ...sampleClientOrder,
    id: 'ord-cl-1',
    number: 'СБ-5511',
    clientPhone: '+7 (910) 451-22-18',
    status: 'searching',
  };
  const clientBase = detectOrderSnapshotAlerts({
    viewerRole: 'client',
    clientPhone: '8 (910) 451-22-18',
    orders: [clientOrderSearching],
    notifications: [],
    prevOrderSignatures: null,
    prevNotifIds: null,
  });
  assert.equal(clientBase.alerts.length, 0);

  const clientOrderEnRoute: Order = {
    ...clientOrderSearching,
    status: 'en_route',
    assignedMasterId: sampleMasterA.id,
  };
  const clientStep1 = detectOrderSnapshotAlerts({
    viewerRole: 'client',
    clientPhone: '+79104512218',
    orders: [clientOrderEnRoute],
    notifications: [],
    prevOrderSignatures: clientBase.nextOrderSignatures,
    prevNotifIds: clientBase.nextNotifIds,
  });
  assert.equal(clientStep1.alerts.length, 1);
  assert.ok(clientStep1.alerts[0].title.includes('выехал'));
  assert.ok(buildOrderAlertSignature(clientOrderEnRoute).includes('en_route'));

  // Admin receives alerts for new searching orders regardless of city
  const adminBase = detectOrderSnapshotAlerts({
    viewerRole: 'admin',
    orders: [sampleClientOrder],
    notifications: [],
    prevOrderSignatures: null,
    prevNotifIds: null,
  });
  const adminNext = detectOrderSnapshotAlerts({
    viewerRole: 'admin',
    orders: [sampleClientOrder, otherCityOrder],
    notifications: [],
    prevOrderSignatures: adminBase.nextOrderSignatures,
    prevNotifIds: adminBase.nextNotifIds,
  });
  assert.equal(adminNext.alerts.length, 1);
  assert.equal(adminNext.alerts[0].orderId, 'ord-other-city');
});

test('computeSupplierReceivablesBreakdown aggregates unpaid P2P debts by executor with phone, orders, and pending receipts', () => {
  const supplier: Master = {
    ...sampleMasterA,
    id: 'm-sup',
    fullName: 'Сергей Поставщик',
    receivableBalance: 1650,
  };
  const debtor1: Master = {
    ...sampleMasterB,
    id: 'm-deb-1',
    fullName: 'Дмитрий Волков',
    phone: '+7 (926) 715-38-20',
    city: 'Нижний Новгород',
  };
  const debtor2: Master = {
    ...sampleMasterB,
    id: 'm-deb-2',
    fullName: 'Игорь Новиков',
    phone: '',
    sbpPhone: '+7 (985) 390-12-67',
    city: 'Казань',
  };

  const legacyOrder: Order = {
    ...sampleClientOrder,
    id: 'ord-legacy',
    number: 'СБ-3002',
    source: 'master',
    senderMasterId: supplier.id,
    assignedMasterId: debtor2.id,
    status: 'completed',
  };

  const txs: Transaction[] = [
    // Unpaid P2P debt from debtor1 directly attributed
    {
      id: 'tx-a',
      masterId: debtor1.id,
      creditorMasterId: supplier.id,
      orderId: 'ord-a',
      orderNumber: 'СБ-3001',
      type: 'p2p_debt',
      amount: 680,
      status: 'unpaid',
      description: 'Вознаграждение за СБ-3001',
      createdAt: '2026-12-10T10:00:00.000Z',
    },
    // Second unpaid P2P debt from debtor1
    {
      id: 'tx-b',
      masterId: debtor1.id,
      creditorMasterId: supplier.id,
      orderId: 'ord-b',
      orderNumber: 'СБ-3005',
      type: 'p2p_debt',
      amount: 320,
      status: 'unpaid',
      description: 'Вознаграждение за СБ-3005',
      createdAt: '2026-12-11T10:00:00.000Z',
    },
    // Paid P2P debt (should be excluded)
    {
      id: 'tx-paid',
      masterId: debtor1.id,
      creditorMasterId: supplier.id,
      orderId: 'ord-old',
      orderNumber: 'СБ-2000',
      type: 'p2p_debt',
      amount: 500,
      status: 'paid',
      description: 'Погашено',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    // Legacy P2P debt without creditorMasterId, resolved via order.senderMasterId
    {
      id: 'tx-legacy',
      masterId: debtor2.id,
      orderId: legacyOrder.id,
      orderNumber: legacyOrder.number,
      type: 'p2p_debt',
      amount: 450,
      status: 'unpaid',
      description: 'Начислено за СБ-3002',
      createdAt: '2026-12-09T10:00:00.000Z',
    },
    // Platform fee or debt to another creditor (excluded)
    {
      id: 'tx-other',
      masterId: debtor2.id,
      creditorMasterId: 'someone-else',
      orderNumber: 'СБ-9999',
      type: 'p2p_debt',
      amount: 900,
      status: 'unpaid',
      description: 'Другому поставщику',
      createdAt: '2026-12-12T10:00:00.000Z',
    },
  ];

  const receipts: PaymentReceiptSubmission[] = [
    {
      id: 'rcpt-p2p-1',
      masterId: debtor2.id,
      targetType: 'p2p_master',
      creditorMasterId: supplier.id,
      amount: 450,
      receiptUrl: 'data:image/png;base64,AA==',
      status: 'pending',
      createdAt: '2026-12-12T12:00:00.000Z',
    },
  ];

  const res = computeSupplierReceivablesBreakdown(
    supplier,
    [legacyOrder],
    [supplier, debtor1, debtor2],
    txs,
    receipts
  );

  assert.equal(res.debtors.length, 2);
  assert.equal(res.debtors[0].debtorId, debtor1.id);
  assert.equal(res.debtors[0].debtorName, 'Дмитрий Волков');
  assert.equal(res.debtors[0].debtorPhone, '+7 (926) 715-38-20');
  assert.equal(res.debtors[0].amount, 1000);
  assert.deepEqual(res.debtors[0].orderNumbers, ['СБ-3001', 'СБ-3005']);
  assert.equal(res.debtors[0].oldestDebtAt, '2026-12-10T10:00:00.000Z');
  assert.equal(res.debtors[0].hasPendingReceipt, false);

  assert.equal(res.debtors[1].debtorId, debtor2.id);
  assert.equal(res.debtors[1].debtorPhone, '+7 (985) 390-12-67');
  assert.equal(res.debtors[1].amount, 450);
  assert.deepEqual(res.debtors[1].orderNumbers, ['СБ-3002']);
  assert.equal(res.debtors[1].hasPendingReceipt, true);
  assert.equal(res.debtors[1].pendingReceiptAmount, 450);

  assert.equal(res.totalTrackedReceivable, 1450);
  assert.equal(res.unattributedReceivable, 200);
  assert.equal(res.totalReceivable, 1650);
});

test('buildPoliteGeneralChatDebtInquiryMessage formats polite Russian template with name, amount, and orders', () => {
  const oneOrderMsg = buildPoliteGeneralChatDebtInquiryMessage({
    debtorName: 'Дмитрий Волков',
    amount: 680,
    orderNumbers: ['СБ-2380'],
  });
  assert.ok(oneOrderMsg.includes('Здравствуйте, Дмитрий Волков!'));
  assert.ok(oneOrderMsg.includes('680'));
  assert.ok(oneOrderMsg.includes('за переданный заказ СБ-2380'));
  assert.ok(oneOrderMsg.includes('Заранее спасибо!'));

  const multiOrderMsg = buildPoliteGeneralChatDebtInquiryMessage({
    debtorName: 'Игорь Новиков',
    amount: 1200,
    orderNumbers: ['СБ-2380', 'СБ-2385'],
  });
  assert.ok(multiOrderMsg.includes('за переданные заказы СБ-2380, СБ-2385'));

  const noOrderMsg = buildPoliteGeneralChatDebtInquiryMessage({
    debtorName: '',
    amount: 500,
    orderNumbers: [],
  });
  assert.ok(noOrderMsg.includes('Здравствуйте, коллега!'));
  assert.ok(noOrderMsg.includes('за переданный заказ?'));
});

test('dual referral URL helpers build and parse role/ref links cleanly and mask phones', () => {
  assert.equal(parseRefQueryParam('?role=master&ref=uchin-77'), 'UCHIN-77');
  assert.equal(parseRefQueryParam('?role=client'), null);

  assert.equal(
    buildClientReferralUrl('https://santeh.app/', 'uchin-77'),
    'https://santeh.app/?role=client&ref=UCHIN-77'
  );
  assert.equal(
    buildMasterReferralUrl('https://santeh.app', 'ozi-01'),
    'https://santeh.app/?role=master&ref=OZI-01'
  );

  assert.equal(maskReferralPhone('+7 (926) 715-38-20'), '+7 (***) ***-38-20');
  assert.ok(buildLocalDataKeysToClear().includes(REF_CODE_STORAGE_KEY));
});

test('referral attribution blocks self-referral and increments inviter master/client counters once', () => {
  const inviter = INITIAL_MASTERS[0];
  assert.equal(
    isSelfReferralAttempt(inviter, { email: inviter.email, phone: '+79990001122' }),
    true
  );
  assert.equal(
    resolveReferralInviter(INITIAL_MASTERS, inviter.inviteCode, { phone: inviter.phone }),
    null
  );

  // Master registration via refCode increments invited_masters_count and populates invited_by_code
  const masterReg = registerMasterWithOptionalInvite(INITIAL_MASTERS, {
    fullName: 'Алексей Рефералов',
    phone: '+7 (926) 555-77-88',
    email: 'alex.ref@example.com',
    city: 'Москва',
    refCode: inviter.inviteCode,
  });
  assert.equal(masterReg.ok, true);
  if (masterReg.ok) {
    assert.equal(masterReg.newMaster.invited_by_code, inviter.inviteCode);
    assert.equal(masterReg.newMaster.invited_by_master_id, inviter.id);
    const updatedInviter = masterReg.updatedMasters.find((m) => m.id === inviter.id);
    assert.equal(updatedInviter?.invited_masters_count, (inviter.invited_masters_count ?? 0) + 1);
  }

  // Master registration via client referral code (CL-XXXX)
  const clientRefProfile: ClientPayoutProfile = {
    clientKey: 'client:79161234567',
    clientPhone: '+7 (916) 123-45-67',
    clientName: 'Анна Заказчикова',
    invite_code: 'CL-9999',
    client_bonus_balance: 0,
    invited_masters_count: 0,
    updatedAt: new Date().toISOString(),
  };
  const masterViaClientReg = registerMasterWithOptionalInvite(
    INITIAL_MASTERS,
    {
      fullName: 'Максим Мастеров',
      phone: '+7 (926) 111-22-33',
      email: 'maxim.master@example.com',
      city: 'Москва',
      refCode: 'CL-9999',
    },
    new Date().toISOString(),
    [clientRefProfile]
  );
  assert.equal(masterViaClientReg.ok, true);
  if (masterViaClientReg.ok) {
    assert.equal(masterViaClientReg.newMaster.invited_by_code, 'CL-9999');
    assert.equal(
      masterViaClientReg.updatedClientPayoutProfiles?.find((cp) => cp.invite_code === 'CL-9999')
        ?.invited_masters_count,
      1
    );
  }

  // Self-invite via explicit inviteCode fails with error
  const selfReg = registerMasterWithOptionalInvite(INITIAL_MASTERS, {
    fullName: 'Сам Себе',
    phone: inviter.phone,
    email: 'another@example.com',
    inviteCode: inviter.inviteCode,
  });
  assert.equal(selfReg.ok, false);

  // New client via Google/email link increments invited_clients_count once, repeat client does not
  const newClientRes = resolveLocalGoogleAuth({
    role: 'client',
    claims: {
      email: 'client.ref@example.com',
      emailVerified: true,
      displayName: 'Мария Заказчик',
    },
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
    refCode: inviter.inviteCode,
    completion: {
      fullName: 'Мария Заказчик',
      phone: '+7 (916) 222-33-44',
      city: 'Москва',
    },
  });
  assert.equal(newClientRes.ok, true);
  if (newClientRes.ok && newClientRes.status === 'authenticated') {
    assert.equal(newClientRes.isNewRegistration, true);
    assert.equal(newClientRes.referralAttributed, true);
    const updatedInviter = newClientRes.updatedMasters?.find((m) => m.id === inviter.id);
    assert.equal(updatedInviter?.invited_clients_count, (inviter.invited_clients_count ?? 0) + 1);
  }

  // Duplicate phone client does NOT re-attribute
  const dupClientRes = resolveLocalGoogleAuth({
    role: 'client',
    claims: {
      email: 'client.dup@example.com',
      emailVerified: true,
      displayName: 'Мария Дубль',
    },
    masters: INITIAL_MASTERS,
    admins: INITIAL_ADMINS,
    clientProfiles: [
      {
        fullName: 'Мария Заказчик',
        email: 'client.ref@example.com',
        phone: '+7 (916) 222-33-44',
        city: 'Москва',
      },
    ],
    refCode: inviter.inviteCode,
    completion: {
      fullName: 'Мария Дубль',
      phone: '+7 (916) 222-33-44',
      city: 'Москва',
    },
  });
  assert.equal(dupClientRes.ok, true);
  if (dupClientRes.ok && dupClientRes.status === 'authenticated') {
    assert.equal(dupClientRes.isNewRegistration, false);
    assert.equal(dupClientRes.referralAttributed, false);
  }
});

test('leagues, progress, zero rating display, and league platform fees (10/8/5/1%) work accurately without touching P2P reward', () => {
  assert.equal(formatMasterRatingDisplay(0, 0).shortLabel, '0.0 · Нет оценок');
  assert.equal(formatMasterRatingDisplay(4.9, 12).valueLabel, '4.9');

  assert.equal(getMasterLeague(0).id, 'novice');
  assert.equal(getMasterLeague(119).id, 'novice');
  assert.equal(getMasterLeague(120).id, 'svoy');
  assert.equal(getMasterLeague(199).id, 'svoy');
  assert.equal(getMasterLeague(200).id, 'profi');
  assert.equal(getMasterLeague(349).id, 'profi');
  assert.equal(getMasterLeague(350).id, 'legend');

  const prog = getLeagueProgress(160);
  assert.equal(prog.current.id, 'svoy');
  assert.equal(prog.next?.id, 'profi');
  assert.equal(prog.xpToNext, 40);
  assert.equal(prog.progressPercent, 50);

  const legendProg = getLeagueProgress(420);
  assert.equal(legendProg.next, null);
  assert.equal(legendProg.progressPercent, 100);

  // League fee discounts platform fee ONLY; P2P sender still receives full 10% + 300 RUB
  const econNovice = calculateLeadEconomics(5000, 'master', defaultSettings, { ...sampleMasterB, xp: 20 });
  assert.equal(econNovice.platformFee, 500);
  assert.equal(econNovice.senderReward, 800);

  const econSvoy = calculateLeadEconomics(5000, 'master', defaultSettings, { ...sampleMasterB, xp: 150 });
  assert.equal(econSvoy.platformFee, 400);
  assert.equal(econSvoy.senderReward, 800);

  const econProfi = calculateLeadEconomics(5000, 'master', defaultSettings, { ...sampleMasterB, xp: 250 });
  assert.equal(econProfi.platformFee, 250);
  assert.equal(econProfi.senderReward, 800);

  const econLegend = calculateLeadEconomics(5000, 'master', defaultSettings, { ...sampleMasterB, xp: 380 });
  assert.equal(econLegend.platformFee, 50);
  assert.equal(econLegend.senderReward, 800);

  // League debt limits (3k / 5k / 7k / 10k) and grace hours (48 / 48 / 48 / 60)
  assert.equal(getEffectiveLeagueLimits({ ...sampleMasterB, xp: 50 }, defaultSettings).debtLimit, 3000);
  assert.equal(getEffectiveLeagueLimits({ ...sampleMasterB, xp: 150 }, defaultSettings).debtLimit, 5000);
  assert.equal(getEffectiveLeagueLimits({ ...sampleMasterB, xp: 250 }, defaultSettings).debtLimit, 7000);
  assert.equal(getEffectiveLeagueLimits({ ...sampleMasterB, xp: 360 }, defaultSettings).debtLimit, 10000);
  assert.equal(getEffectiveLeagueLimits({ ...sampleMasterB, xp: 360 }, defaultSettings).graceHours, 60);
});

test('early access visibility delays enforce 7/5/2/0 min windows while allowing older and own orders', () => {
  const createdMs = Date.parse('2026-12-23T10:00:00.000Z');
  const freshOrder: Order = {
    ...sampleClientOrder,
    status: 'searching',
    createdAt: '2026-12-23T10:00:00.000Z',
  };

  // At +1 min: Legend allowed (0m), Profi/Svoy/Novice waiting
  const plus1Min = createdMs + 60 * 1000;
  assert.equal(getOrderEarlyAccessStatus(freshOrder, { ...sampleMasterB, xp: 350 }, plus1Min).canAccess, true);
  assert.equal(getOrderEarlyAccessStatus(freshOrder, { ...sampleMasterB, xp: 220 }, plus1Min).canAccess, false);
  assert.equal(canMasterClaimOrder({ ...sampleMasterB, xp: 220 }, freshOrder, defaultSettings, plus1Min).allowed, false);

  // At +3 min: Profi (2m) allowed, Svoy (5m) & Novice (7m) waiting
  const plus3Min = createdMs + 3 * 60 * 1000;
  assert.equal(getOrderEarlyAccessStatus(freshOrder, { ...sampleMasterB, xp: 220 }, plus3Min).canAccess, true);
  assert.equal(getOrderEarlyAccessStatus(freshOrder, { ...sampleMasterB, xp: 130 }, plus3Min).canAccess, false);

  // At +5.5 min: Svoy (5m) allowed, Novice (7m) waiting
  const plus5Min = createdMs + 330 * 1000;
  assert.equal(getOrderEarlyAccessStatus(freshOrder, { ...sampleMasterB, xp: 130 }, plus5Min).canAccess, true);
  assert.equal(getOrderEarlyAccessStatus(freshOrder, { ...sampleMasterB, xp: 10 }, plus5Min).canAccess, false);

  // At +7 min: Novice allowed
  const plus7Min = createdMs + 7 * 60 * 1000;
  assert.equal(getOrderEarlyAccessStatus(freshOrder, { ...sampleMasterB, xp: 10 }, plus7Min).canAccess, true);
});

test('XP events grant milestone boosters once (even after dip/re-cross) and clamp XP >= 0', () => {
  let m: Master = { ...sampleMasterB, xp: 145, boosters: [], xp_history: [] };
  // Cross 150 -> grants shield_24h
  const step1 = applyMasterXpEvent(m, {
    delta: 10,
    reason: 'Тест +10',
    category: 'admin_adjustment',
    nowIso: '2026-12-23T10:00:00.000Z',
  });
  m = step1.updatedMaster;
  assert.equal(m.xp, 155);
  assert.equal(m.boosters?.length, 1);
  assert.equal(m.boosters?.[0].type, 'shield_24h');

  // Drop below 150 then re-cross -> must NOT duplicate shield_24h
  m = applyMasterXpEvent(m, {
    delta: -20,
    reason: 'Штраф',
    category: 'low_rating_or_complaint',
  }).updatedMaster;
  assert.equal(m.xp, 135);
  m = applyMasterXpEvent(m, {
    delta: 25,
    reason: 'Возврат',
    category: 'admin_adjustment',
  }).updatedMaster;
  assert.equal(m.xp, 160);
  assert.equal(m.boosters?.filter((b) => b.type === 'shield_24h').length, 1);

  // Clamp at 0
  const floorRes = applyMasterXpEvent(m, {
    delta: -999,
    reason: 'Большой штраф',
    category: 'admin_adjustment',
  }).updatedMaster;
  assert.equal(floorRes.xp, 0);
  assert.equal(floorRes.league, 'novice');
  assert.equal(BOOSTER_MILESTONES.length, 3);
  assert.equal(LEAGUE_CONFIGS.legend.graceHours, 60);
});

test('booster cards activate shield (+24h), discount (3 client orders at 1%), and turbo order pinning', () => {
  const nowIso = '2026-12-23T10:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  let master: Master = {
    ...sampleMasterB,
    id: 'm-boost',
    xp: 0,
    debtBalance: 400,
    oldestUnpaidDebtAt: '2026-12-21T08:00:00.000Z', // 50h ago (normally blocked at 48h)
  };
  master = applyMasterXpEvent(master, {
    delta: 320,
    reason: 'Разгон',
    category: 'admin_adjustment',
    nowIso,
  }).updatedMaster;
  assert.equal(master.boosters?.length, 3);

  // Before shield, 50h debt >= 48h blocks
  assert.equal(evaluateMasterDebtBlocking(master, defaultSettings, nowMs).shouldBlock, true);

  // Activate shield_24h -> extends graceHours to 72h -> no longer overdue at 50h!
  const shieldBooster = master.boosters!.find((b) => b.type === 'shield_24h')!;
  const shieldRes = activateBoosterCard({ master, boosterId: shieldBooster.id, nowIso });
  assert.equal(shieldRes.ok, true);
  if (shieldRes.ok) {
    master = shieldRes.updatedMaster;
    assert.equal(evaluateMasterDebtBlocking(master, defaultSettings, nowMs).shouldBlock, false);
  }

  // Activate platform_fee_1pct_3 -> discount_orders_left = 3, fee = 1% on client order, decrements on completion
  const discountBooster = master.boosters!.find((b) => b.type === 'platform_fee_1pct_3')!;
  const discRes = activateBoosterCard({ master, boosterId: discountBooster.id, nowIso });
  assert.equal(discRes.ok, true);
  if (discRes.ok) {
    master = discRes.updatedMaster;
    assert.equal(master.discount_orders_left, 3);
    const fee = getEffectivePlatformFeePercent(master, defaultSettings, 'client');
    assert.equal(fee.percent, 1);
    assert.equal(fee.usedDiscountBooster, true);

    const comp = completeOrderAccounting(
      { ...sampleClientOrder, assignedMasterId: master.id },
      [master],
      defaultSettings,
      3000,
      nowIso,
      '/after.jpg',
      '4821'
    );
    const updatedExec = comp.updatedMasters[0];
    assert.equal(comp.economics.platformFee, 30);
    assert.equal(updatedExec.discount_orders_left, 2);

    // 5-star rating with both PIN & afterPhoto grants +3 XP
    const rated = rateOrderGamificationUpdate({
      master: updatedExec,
      order: comp.updatedOrder,
      cleanRating: 5,
      nowIso,
    });
    assert.equal(rated.delta, 3);
    assert.equal(rated.updatedMaster.xp, 323);
  }

  // Activate turbo_order on master's own searching order and sort feed
  const ownOrder: Order = {
    ...sampleP2POrder,
    id: 'ord-turbo-1',
    senderMasterId: master.id,
    assignedMasterId: undefined,
    status: 'searching',
  };
  const regularEmergencyOrder: Order = {
    ...sampleClientOrder,
    id: 'ord-normal-1',
    urgency: 'emergency',
    status: 'searching',
  };
  const turboBooster = master.boosters!.find((b) => b.type === 'turbo_order')!;
  const turboRes = activateBoosterCard({
    master,
    boosterId: turboBooster.id,
    targetOrderId: ownOrder.id,
    orders: [regularEmergencyOrder, ownOrder],
    nowIso,
  });
  assert.equal(turboRes.ok, true);
  if (turboRes.ok && turboRes.updatedOrder) {
    const sorted = sortExchangeOrdersWithTurbo([regularEmergencyOrder, turboRes.updatedOrder]);
    assert.equal(sorted[0].id, 'ord-turbo-1');
    assert.equal(sorted[0].isTurbo, true);
  }
});

test('first completed order referral bonus (+30 each), fast debt payment (+2), monthly stability (+15), and overdue block penalty (-15)', () => {
  const inviter: Master = { ...sampleMasterA, id: 'm-inv', xp: 10, completedOrders: 5 };
  const newcomer: Master = {
    ...sampleMasterB,
    id: 'm-new',
    xp: 5,
    completedOrders: 0,
    invitedByMasterId: inviter.id,
    invited_by_master_id: inviter.id,
  };
  const firstOrder: Order = {
    ...sampleClientOrder,
    id: 'o-first',
    assignedMasterId: newcomer.id,
    status: 'on_site',
  };

  // First order completes -> +30 XP to both
  const comp1 = completeOrderAccounting(firstOrder, [inviter, newcomer], defaultSettings, 2500, '2026-12-23T10:00:00Z');
  const inv1 = comp1.updatedMasters.find((m) => m.id === inviter.id)!;
  const new1 = comp1.updatedMasters.find((m) => m.id === newcomer.id)!;
  assert.equal(inv1.xp, 40);
  assert.equal(new1.xp, 35);

  // Fast debt payment within 12h -> +2 XP
  const fastCheck = fastDebtPaymentCheck({
    master: { ...new1, debtBalance: 0, oldestUnpaidDebtAt: undefined },
    prevOldestUnpaidDebtAt: '2026-12-23T04:00:00.000Z',
    nowIso: '2026-12-23T11:00:00.000Z',
  });
  assert.equal(fastCheck.awarded, true);
  assert.equal(fastCheck.updatedMaster.xp, 37);

  // Monthly stability bonus (+15 XP after 30 days clean)
  const monthLaterMs = Date.parse('2026-03-20T10:00:00.000Z');
  const stab = checkMonthlyStabilityBonus(
    { ...sampleMasterB, xp: 20, joinedAt: '2026-02-01T10:00:00.000Z', unconfirmedCancellations: 0, isBlocked: false },
    monthLaterMs
  );
  assert.equal(stab.awarded, true);
  assert.equal(stab.updatedMaster.xp, 35);
  // Repeating immediately must NOT grant again
  const stabRepeat = checkMonthlyStabilityBonus(stab.updatedMaster, monthLaterMs + 1000);
  assert.equal(stabRepeat.awarded, false);

  // Overdue block penalty (-15 XP once per debt cycle)
  const overdue: Master = {
    ...sampleMasterB,
    xp: 40,
    debtBalance: 400,
    oldestUnpaidDebtAt: '2026-12-01T10:00:00.000Z',
    isBlocked: false,
  };
  const blocked = applyAutomaticDebtBlocks([overdue], defaultSettings, Date.parse('2026-12-03T12:00:00.000Z'));
  assert.equal(blocked[0].isBlocked, true);
  assert.equal(blocked[0].xp, 25);
});

test('P2P offset helpers validate min_payout_amount, requisites, FIFO matching, masking, receipt URLs, and settlement', () => {
  assert.equal(DEFAULT_MIN_PAYOUT_AMOUNT, 500);
  assert.equal(normalizeMinPayoutAmount(undefined), 500);
  assert.equal(normalizeMinPayoutAmount(-100), 500);
  assert.equal(normalizeMinPayoutAmount(350.6), 351);
  assert.equal(normalizeClientPayoutKey('+7 (910) 111-22-33'), 'client:79101112233');

  // Referrer name masking
  assert.equal(maskReferrerNameForMaster('Иван Петров'), 'Иван П.');
  assert.equal(maskReferrerNameForMaster('Елена'), 'Елена');
  assert.equal(maskReferrerNameForMaster(''), 'Заказчик-реферер');

  // Receipt URL safety
  assert.equal(isSafeReceiptUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeReceiptUrl('https://cdn.example.com/receipt.jpg'), true);
  assert.equal(isSafeReceiptUrl('/uploads/rcpt.webp'), true);
  assert.equal(isSafeReceiptUrl('javascript:alert(1)'), false);
  assert.equal(isSafeReceiptUrl('data:text/html;base64,PGh0bWw+'), false);

  // Requisites & min amount validation
  assert.equal(normalizeSbpPhone('+7 (999) 123-45-67'), '+79991234567');
  assert.equal(normalizeSbpPhone('79991234567'), '+79991234567');
  assert.equal(normalizeSbpPhone('89991234567'), '+79991234567');
  assert.equal(normalizeSbpPhone('9991234567'), '+79991234567');
  assert.equal(validatePayoutRequisites({ payout_phone: '123', payout_bank: 'Сбербанк' }).ok, false);
  assert.equal(validatePayoutRequisites({ payout_phone: '1234567890123456', payout_bank: 'Сбербанк' }).ok, false);
  assert.equal(validatePayoutRequisites({ payout_phone: '+7 910 111 22 33', payout_bank: '' }).ok, false);
  const validReq = validatePayoutRequisites({ payout_phone: ' 8 (910) 111-22-33 ', payout_bank: ' Сбербанк ' });
  assert.equal(validReq.ok, true);
  if (validReq.ok) {
    assert.equal(validReq.payout_phone, '+79101112233');
    assert.equal(validReq.payout_bank, 'Сбербанк');
  }

  assert.equal(
    validatePayoutRequestAmount({
      amount: 400,
      bonusBalance: 1000,
      minPayoutAmount: 500,
      payout_phone: '+7 (910) 111-22-33',
      payout_bank: 'Сбербанк',
    }).ok,
    false
  );
  assert.equal(
    validatePayoutRequestAmount({
      amount: 1200,
      bonusBalance: 1000,
      minPayoutAmount: 500,
      payout_phone: '+7 (910) 111-22-33',
      payout_bank: 'Сбербанк',
    }).ok,
    false
  );
  assert.equal(
    validatePayoutRequestAmount({
      amount: 700,
      bonusBalance: 1000,
      minPayoutAmount: 500,
      payout_phone: '+7 (910) 111-22-33',
      payout_bank: 'Сбербанк',
    }).ok,
    true
  );

  // Admin lowers min_payout_amount to 300 -> 350 becomes allowed
  assert.equal(
    validatePayoutRequestAmount({
      amount: 350,
      bonusBalance: 400,
      minPayoutAmount: 300,
      payout_phone: '+7 (910) 111-22-33',
      payout_bank: 'Сбербанк',
    }).ok,
    true
  );

  // FIFO matching (oldest waiting_master where amount <= masterDebt)
  const queue = [
    { id: 'r-too-big', status: 'waiting_master', amount: 1500, createdAt: '2026-12-01T10:00:00Z' },
    { id: 'r-busy', status: 'awaiting_confirmation', amount: 500, createdAt: '2026-12-02T10:00:00Z' },
    { id: 'r-newer', status: 'waiting_master', amount: 600, createdAt: '2026-12-04T10:00:00Z' },
    { id: 'r-oldest-fit', status: 'waiting_master', amount: 700, createdAt: '2026-12-03T10:00:00Z' },
  ];
  assert.equal(findBestPayoutRequestForMaster(queue, 1000), 3);
  assert.equal(findBestPayoutRequestForMaster(queue, 400), -1);
  assert.equal(findBestPayoutRequestForMaster(queue, 0), -1);

  // Settlement math clamps cleanly at 0 and computes remaining debt
  const partial = computePayoutOffsetSettlement({
    masterDebtBalance: 1200,
    clientBonusBalance: 700,
    amount: 700,
  });
  assert.equal(partial.nextMasterDebt, 500);
  assert.equal(partial.nextClientBonusBalance, 0);
  assert.equal(partial.remainingDebt, 500);

  const clamped = computePayoutOffsetSettlement({
    masterDebtBalance: 400,
    clientBonusBalance: 400,
    amount: 500,
  });
  assert.equal(clamped.nextMasterDebt, 0);
  assert.equal(clamped.nextClientBonusBalance, 0);

  assert.equal(getPayoutRequestStatusLabel('waiting_master'), 'Ожидает третьего мастера');
  assert.equal(getPayoutRequestStatusLabel('awaiting_confirmation'), 'Мастер перевёл, проверьте чек');
});

test('referrer order bonus helpers normalize percent, calculate bonus, block self-referral and duplicates', () => {
  assert.equal(DEFAULT_REFERRER_ORDER_PERCENT, 3);
  assert.equal(normalizeReferrerOrderPercent(undefined), 3);
  assert.equal(normalizeReferrerOrderPercent(-5), 3);
  assert.equal(normalizeReferrerOrderPercent('abc'), 3);
  assert.equal(normalizeReferrerOrderPercent(0), 0);
  assert.equal(normalizeReferrerOrderPercent(2.5), 2.5);
  assert.equal(normalizeReferrerOrderPercent(85), 50);

  assert.equal(isReferrerBonusEnabled(undefined), true);
  assert.equal(isReferrerBonusEnabled({}), true);
  assert.equal(isReferrerBonusEnabled({ referrer_bonus_enabled: true }), true);
  assert.equal(isReferrerBonusEnabled({ referrer_bonus_enabled: false }), false);

  assert.equal(calculateReferrerOrderBonus(10000, 3), 300);
  assert.equal(calculateReferrerOrderBonus(4500, 2.5), 113);
  assert.equal(calculateReferrerOrderBonus(10000, 0), 0);
  assert.equal(calculateReferrerOrderBonus(0, 5), 0);

  // Normal referral allowed
  assert.equal(
    shouldAwardReferrerOrderBonus({
      orderId: 'ord-1',
      referrerId: 'ref-1',
      referrerPhone: '+7 (999) 111-22-33',
      subjectId: 'cli-1',
      subjectPhone: '+7 (999) 444-55-66',
      alreadyAwardedReferrerIds: [],
    }),
    true
  );

  // Self-referral by ID blocked
  assert.equal(
    shouldAwardReferrerOrderBonus({
      orderId: 'ord-1',
      referrerId: 'same-id',
      referrerPhone: '+7 (999) 111-22-33',
      subjectId: 'same-id',
      subjectPhone: '+7 (999) 444-55-66',
    }),
    false
  );

  // Self-referral by phone digits blocked
  assert.equal(
    shouldAwardReferrerOrderBonus({
      orderId: 'ord-1',
      referrerId: 'ref-1',
      referrerPhone: '89991112233',
      subjectId: 'cli-1',
      subjectPhone: '+7 (999) 111-22-33',
    }),
    false
  );

  // Duplicate award for same order + referrer blocked
  assert.equal(
    shouldAwardReferrerOrderBonus({
      orderId: 'ord-1',
      referrerId: 'ref-1',
      referrerPhone: '+7 (999) 111-22-33',
      subjectId: 'cli-1',
      subjectPhone: '+7 (999) 444-55-66',
      alreadyAwardedReferrerIds: ['ref-1'],
    }),
    false
  );
});

test('client invite code helpers generate unique CL-XXXX codes and valid referral URLs', () => {
  const code = generateClientInviteCode(['CL-1000', 'CL-4821'], () => 0);
  assert.match(code, /^CL-\d{4,}$/);
  assert.notEqual(code, 'CL-1000');

  const d1 = computeDeterministicClientInviteCode('+7 (999) 123-45-67');
  const d2 = computeDeterministicClientInviteCode('89991234567');
  assert.match(d1, /^CL-\d{4}$/);
  assert.equal(d1, d2);
  assert.equal(computeDeterministicClientInviteCode(''), '');

  assert.equal(
    buildClientReferralUrl('https://santeh.app', d1),
    `https://santeh.app/?role=client&ref=${d1}`
  );
  assert.equal(
    buildMasterReferralUrl('https://santeh.app', d1),
    `https://santeh.app/?role=master&ref=${d1}`
  );
});

test('P2P third-master exclusion and pending referrer bonus helper work strictly', () => {
  // 1) Exclude request if master executed a source order (by source_master_ids or blockedOrderIds)
  const reqFromOrder1 = {
    id: 'po-1',
    status: 'waiting_master',
    amount: 600,
    createdAt: '2026-12-20T10:00:00Z',
    clientId: 'client:79990001122',
    clientPhone: '+7 (999) 000-11-22',
    payout_phone: '+7 (999) 000-11-22',
    source_order_ids: ['ord-100'],
    source_master_ids: ['m-executor'],
  };
  const reqSamePhoneAsMasterSbp = {
    id: 'po-2',
    status: 'waiting_master',
    amount: 600,
    createdAt: '2026-12-20T11:00:00Z',
    clientId: 'client:79112223344',
    clientPhone: '+7 (911) 222-33-44',
    payout_phone: '+7 (920) 555-66-77',
    source_order_ids: ['ord-200'],
    source_master_ids: ['m-other'],
  };
  const reqThirdParty = {
    id: 'po-3',
    status: 'waiting_master',
    amount: 600,
    createdAt: '2026-12-20T12:00:00Z',
    clientId: 'client:79158889900',
    clientPhone: '+7 (915) 888-99-00',
    payout_phone: '+7 (915) 888-99-00',
    source_order_ids: ['ord-300'],
    source_master_ids: ['m-other'],
  };

  assert.equal(
    isPayoutRequestEligibleForMaster(reqFromOrder1, {
      masterId: 'm-executor',
      masterPhone: '+7 (900) 111-00-00',
    }),
    false
  );
  assert.equal(
    isPayoutRequestEligibleForMaster(reqFromOrder1, {
      masterId: 'm-unrelated-id',
      blockedOrderIds: ['ord-100'],
    }),
    false
  );
  assert.equal(
    isPayoutRequestEligibleForMaster(reqSamePhoneAsMasterSbp, {
      masterId: 'm-executor',
      masterPhone: '+7 (900) 111-00-00',
      blockedClientKeys: [normalizeClientPayoutKey('+7 (920) 555-66-77')],
    }),
    false
  );
  assert.equal(
    isPayoutRequestEligibleForMaster(reqThirdParty, {
      masterId: 'm-executor',
      masterPhone: '+7 (900) 111-00-00',
      blockedOrderIds: ['ord-100'],
      blockedClientKeys: [normalizeClientPayoutKey('+7 (920) 555-66-77')],
    }),
    true
  );

  // findBestPayoutRequestForMaster skips po-1 & po-2 and picks po-3 (third independent master)
  const queue = [reqFromOrder1, reqSamePhoneAsMasterSbp, reqThirdParty];
  const matchedIdx = findBestPayoutRequestForMaster(queue, 1500, {
    masterId: 'm-executor',
    masterPhone: '+7 (900) 111-00-00',
    blockedOrderIds: ['ord-100'],
    blockedClientKeys: [normalizeClientPayoutKey('+7 (920) 555-66-77')],
  });
  assert.equal(matchedIdx, 2);

  // 2) getPendingReferrerBonusForMaster sums only pending_commission entries for that master
  const pending = getPendingReferrerBonusForMaster({
    masterId: 'm-executor',
    orders: [
      { id: 'ord-100', number: '100', assignedMasterId: 'm-executor' },
      { id: 'ord-200', number: '200', assignedMasterId: 'm-other' },
    ],
    transactions: [],
    clientPayoutProfiles: [
      {
        client_bonus_history: [
          {
            order_id: 'ord-100',
            order_number: '100',
            executor_master_id: 'm-executor',
            amount: 300,
            bonus_status: 'pending_commission',
          },
          {
            order_id: 'ord-101',
            order_number: '101',
            executor_master_id: 'm-executor',
            amount: 150,
            bonus_status: 'available',
          },
          {
            order_id: 'ord-200',
            order_number: '200',
            executor_master_id: 'm-other',
            amount: 500,
            bonus_status: 'pending_commission',
          },
        ],
      },
    ],
  });
  assert.equal(pending.totalPendingBonus, 300);
  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].orderId, 'ord-100');
});

test('Bonus settings normalization distinguishes null/empty from explicit zero and preserves admin settings across updates', () => {
  assert.equal(ADMIN_SETTINGS_STORAGE_KEY, 'santeh_admin_settings');

  // Null, undefined, and blank strings use fallback, while explicit 0 is preserved
  assert.equal(normalizeMinPayoutAmount(null, 500), 500);
  assert.equal(normalizeMinPayoutAmount(undefined, 500), 500);
  assert.equal(normalizeMinPayoutAmount('', 500), 500);
  assert.equal(normalizeMinPayoutAmount(0, 500), 0);
  assert.equal(normalizeMinPayoutAmount('0', 500), 0);

  assert.equal(normalizeReferrerOrderPercent(null, 3), 3);
  assert.equal(normalizeReferrerOrderPercent(undefined, 3), 3);
  assert.equal(normalizeReferrerOrderPercent('', 3), 3);
  assert.equal(normalizeReferrerOrderPercent(0, 3), 0);
  assert.equal(normalizeReferrerOrderPercent('0', 3), 0);

  // Roundtrip backup serialization preserves custom and zero values
  const serializedCustom = serializeAdminSettingsBackup({
    min_payout_amount: 1200,
    referrer_order_percent: 7.5,
    referrer_bonus_enabled: false,
  });
  const parsedCustom = parseAdminSettingsBackup(serializedCustom);
  assert.ok(parsedCustom);
  assert.equal(parsedCustom?.min_payout_amount, 1200);
  assert.equal(parsedCustom?.referrer_order_percent, 7.5);
  assert.equal(parsedCustom?.referrer_bonus_enabled, false);

  const parsedZero = parseAdminSettingsBackup(
    serializeAdminSettingsBackup({
      min_payout_amount: 0,
      referrer_order_percent: 0,
      referrer_bonus_enabled: true,
    })
  );
  assert.equal(parsedZero?.min_payout_amount, 0);
  assert.equal(parsedZero?.referrer_order_percent, 0);
  assert.equal(parsedZero?.referrer_bonus_enabled, true);

  // When server had no persisted row (serverBonusSettingsPersisted: false), saved local backup is NOT overwritten by defaults
  const preservedFromBackup = mergeSettingsPreservingSaved({
    defaults: INITIAL_SETTINGS,
    server: { ...INITIAL_SETTINGS, min_payout_amount: 500, referrer_order_percent: 3, referrer_bonus_enabled: true },
    backup: parsedCustom,
    serverBonusSettingsPersisted: false,
  });
  assert.equal(preservedFromBackup.min_payout_amount, 1200);
  assert.equal(preservedFromBackup.referrer_order_percent, 7.5);
  assert.equal(preservedFromBackup.referrer_bonus_enabled, false);

  // When server DOES have persisted DB values (serverBonusSettingsPersisted: true), server values win (including 0)
  const fromPersistedServer = mergeSettingsPreservingSaved({
    defaults: INITIAL_SETTINGS,
    server: { ...INITIAL_SETTINGS, min_payout_amount: 0, referrer_order_percent: 5, referrer_bonus_enabled: true },
    backup: parsedCustom,
    serverBonusSettingsPersisted: true,
  });
  assert.equal(fromPersistedServer.min_payout_amount, 0);
  assert.equal(fromPersistedServer.referrer_order_percent, 5);
  assert.equal(fromPersistedServer.referrer_bonus_enabled, true);

  // Initial startup with neither server nor backup falls back safely to INITIAL_SETTINGS
  const freshDefault = mergeSettingsPreservingSaved({
    defaults: INITIAL_SETTINGS,
    server: null,
    backup: null,
  });
  assert.equal(freshDefault.min_payout_amount, DEFAULT_MIN_PAYOUT_AMOUNT);
  assert.equal(freshDefault.referrer_order_percent, DEFAULT_REFERRER_ORDER_PERCENT);
  assert.equal(freshDefault.referrer_bonus_enabled, true);
});



