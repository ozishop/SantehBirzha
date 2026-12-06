import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustMasterDebt,
  applyAutomaticDebtBlocks,
  calculateLeadEconomics,
  calculateOrderTotal,
  cancelOrderByMasterLogic,
  canMasterClaimOrder,
  completeOrderAccounting,
  evaluateMasterDebtBlocking,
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
} from './exchangeLogic';
import { INITIAL_PRICE_LIST } from '../data/seedData';
import type { GlobalSettings, Master, Order } from '../types/domain';

const defaultSettings: GlobalSettings = {
  p2pRewardEnabled: true,
  p2pRewardPercent: 10,
  p2pFixedBonus: 300,
  platformFeePercent: 1,
  maxDebtLimit: 5000,
  debtGraceHours: 48,
};

const sampleMasterA: Master = {
  id: 'm-1',
  fullName: 'Алексей Соколов',
  phone: '+7 916 111-22-33',
  rating: 4.9,
  ratingScore: 145,
  reviewsCount: 38,
  completedOrders: 64,
  verifiedByInvite: true,
  inviteCode: 'SOKOL-77',
  earnedFromReferrals: 4200,
  receivableBalance: 1650,
  debtBalance: 350,
  isBlocked: false,
  unconfirmedCancellations: 0,
  needsAdminReview: false,
  telegramNotificationsEnabled: true,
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
  invitedByName: 'Алексей Соколов',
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
  assert.equal(updatedA.ratingScore, 150);
  assert.equal(updatedB.debtBalance, 500 + 850);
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
  assert.equal(updatedB.debtBalance, 500 + 25);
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

test('registerMasterWithOptionalInvite adds +10 rating and verified flag to both masters', () => {
  const res = registerMasterWithOptionalInvite(
    [sampleMasterA],
    {
      fullName: 'Павел Кузнецов',
      phone: '+7 999 123-45-67',
      inviteCode: 'sokol-77',
    },
    '2026-12-03T11:00:00Z'
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.newMaster.verifiedByInvite, true);
    assert.equal(res.newMaster.ratingScore, 110);
    assert.equal(res.newMaster.invitedByMasterId, 'm-1');
    const updatedInviter = res.updatedMasters.find((m) => m.id === 'm-1')!;
    assert.equal(updatedInviter.ratingScore, 155);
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
  assert.equal(updatedB.debtBalance, 500 + 850);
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
  assert.equal(isValidTelegramChatId('@sokolov_santeh'), false);
  assert.equal(isValidTelegramChatId('123'), false);
});

test('normalizeTelegramUsername strips leading @ and handles empty values', () => {
  assert.equal(normalizeTelegramUsername('@sokolov_santeh'), 'sokolov_santeh');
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
