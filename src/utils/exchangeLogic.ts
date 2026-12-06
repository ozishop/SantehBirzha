import type {
  AppNotification,
  AvitoParsedOrderResult,
  GlobalSettings,
  LeadChannel,
  Master,
  Order,
  OrderSource,
  OrderWorkItem,
  PriceItem,
  ScreenshotParsedOrderResult,
  ScreenshotSourcePlatform,
  Transaction,
} from '../types/domain.ts';

export interface LeadEconomics {
  totalPrice: number;
  platformFee: number;
  p2pPercentAmount: number;
  p2pFixedAmount: number;
  senderReward: number;
  executorTotalDebt: number;
  executorNetIncome: number;
}

export function formatRub(amount: number): string {
  const rounded = Math.round(amount);
  const formatted = new Intl.NumberFormat('ru-RU').format(rounded);
  return `${formatted} ₽`;
}

export function maskAddressForExchange(district: string, street: string): string {
  const d = district.trim();
  const s = street.trim();
  if (d && s) return `${d}, ${s}`;
  return d || s || 'Район уточняется';
}

export function formatFullAddress(district: string, street: string, apartment: string): string {
  const parts = [district.trim(), street.trim(), apartment.trim() ? `кв./оф. ${apartment.trim()}` : ''].filter(Boolean);
  return parts.join(', ');
}

export function generateCompletionPin(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function calculateOrderTotal(items: OrderWorkItem[]): number {
  return items.reduce((sum, item) => sum + Math.max(0, item.price) * Math.max(1, item.quantity), 0);
}

export function calculateMinimumOrderPrice(order: Order): number {
  const itemsSum = calculateOrderTotal(order.items);
  return itemsSum > 0 ? itemsSum : Math.max(0, order.totalPrice);
}

export function calculateLeadEconomics(
  totalPrice: number,
  source: OrderSource,
  settings: GlobalSettings
): LeadEconomics {
  const safeTotal = Math.max(0, Math.round(totalPrice));
  const platformFee = Math.round((safeTotal * Math.max(0, settings.platformFeePercent)) / 100);

  const p2pActive = source === 'master' && settings.p2pRewardEnabled;
  const p2pPercentAmount = p2pActive
    ? Math.round((safeTotal * Math.max(0, settings.p2pRewardPercent)) / 100)
    : 0;
  const p2pFixedAmount = p2pActive ? Math.max(0, Math.round(settings.p2pFixedBonus)) : 0;

  const senderReward = p2pPercentAmount + p2pFixedAmount;
  const executorTotalDebt = platformFee + senderReward;
  const executorNetIncome = Math.max(0, safeTotal - executorTotalDebt);

  return {
    totalPrice: safeTotal,
    platformFee,
    p2pPercentAmount,
    p2pFixedAmount,
    senderReward,
    executorTotalDebt,
    executorNetIncome,
  };
}

export function evaluateMasterDebtBlocking(
  master: Master,
  settings: GlobalSettings,
  nowMs: number = Date.now()
): { shouldBlock: boolean; reason?: string; overdueHours?: number } {
  if (master.isBlocked) {
    return {
      shouldBlock: true,
      reason: `Доступ к бирже приостановлен до погашения комиссии: ${formatRub(master.debtBalance)}`,
    };
  }
  if (settings.maxDebtLimit > 0 && master.debtBalance > settings.maxDebtLimit) {
    return {
      shouldBlock: true,
      reason: `Превышен лимит долга (${formatRub(settings.maxDebtLimit)}). Погасите комиссию.`,
    };
  }
  if (master.debtBalance > 0 && settings.debtGraceHours > 0 && master.oldestUnpaidDebtAt) {
    const oldestMs = Date.parse(master.oldestUnpaidDebtAt);
    if (Number.isFinite(oldestMs)) {
      const elapsedHours = (nowMs - oldestMs) / (1000 * 60 * 60);
      if (elapsedHours >= settings.debtGraceHours) {
        return {
          shouldBlock: true,
          overdueHours: Math.floor(elapsedHours),
          reason: `Просрочен срок погашения комиссии (${settings.debtGraceHours} ч). Оплатите долг: ${formatRub(master.debtBalance)}.`,
        };
      }
    }
  }
  return { shouldBlock: false };
}

export function applyAutomaticDebtBlocks(
  masters: Master[],
  settings: GlobalSettings,
  nowMs: number = Date.now()
): Master[] {
  return masters.map((m) => {
    const evalRes = evaluateMasterDebtBlocking(m, settings, nowMs);
    if (evalRes.shouldBlock && !m.isBlocked) {
      return { ...m, isBlocked: true };
    }
    return m;
  });
}

export function canMasterClaimOrder(
  master: Master | undefined,
  order: Order,
  settingsOrLimit: GlobalSettings | number = 0,
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string } {
  if (!master) {
    return { allowed: false, reason: 'Авторизуйтесь как мастер' };
  }

  const normalizedSettings: GlobalSettings =
    typeof settingsOrLimit === 'number'
      ? {
          p2pRewardEnabled: true,
          p2pRewardPercent: 10,
          p2pFixedBonus: 300,
          platformFeePercent: 1,
          maxDebtLimit: settingsOrLimit,
          debtGraceHours: 48,
        }
      : settingsOrLimit;

  const debtCheck = evaluateMasterDebtBlocking(master, normalizedSettings, nowMs);
  if (debtCheck.shouldBlock) {
    return {
      allowed: false,
      reason: debtCheck.reason,
    };
  }
  if (order.status !== 'searching') {
    return { allowed: false, reason: 'Заказ уже в работе у другого мастера' };
  }
  if (order.source === 'master' && order.senderMasterId === master.id) {
    return { allowed: false, reason: 'Нельзя забрать заказ, который вы сами передали на биржу' };
  }
  return { allowed: true };
}

export function validateOrderCompletionInput(
  order: Order,
  input: {
    finalTotal?: number;
    enteredPin?: string;
    afterPhotoUrl?: string;
  }
): { ok: true; effectiveTotal: number } | { ok: false; error: string } {
  const minPrice = calculateMinimumOrderPrice(order);
  const candidateTotal =
    input.finalTotal !== undefined ? Math.round(input.finalTotal) : order.totalPrice;

  if (!Number.isFinite(candidateTotal) || candidateTotal < minPrice) {
    return {
      ok: false,
      error: `Демпинг запрещён: итоговый чек не может быть ниже минимальной суммы по прайсу (${formatRub(minPrice)})`,
    };
  }

  const trimmedPin = (input.enteredPin ?? '').trim();
  const hasAfterPhoto = Boolean(input.afterPhotoUrl && input.afterPhotoUrl.trim().length > 0);
  const expectedPin = (order.completionPin ?? '').trim();

  if (trimmedPin.length > 0) {
    if (expectedPin && trimmedPin !== expectedPin) {
      return {
        ok: false,
        error: 'Неверный 4-значный PIN-код подтверждения от клиента',
      };
    }
    return { ok: true, effectiveTotal: candidateTotal };
  }

  if (hasAfterPhoto) {
    return { ok: true, effectiveTotal: candidateTotal };
  }

  return {
    ok: false,
    error: 'Для закрытия заказа введите 4-значный PIN-код от клиента или загрузите фотоотчёт «После»',
  };
}

export function cancelOrderByMasterLogic(
  order: Order,
  master: Master,
  reason: string,
  nowIso: string = new Date().toISOString()
): {
  updatedOrder: Order;
  notifications: AppNotification[];
} {
  const cleanReason = reason.trim() || 'Причина отмены не указана';
  const updatedOrder: Order = {
    ...order,
    status: 'searching',
    assignedMasterId: undefined,
    isRepeatOrder: true,
    cancelReason: cleanReason,
    cancelledByMasterId: master.id,
    cancelledByMasterName: master.fullName,
    cancelledAt: nowIso,
    clientCancelConfirmation: 'pending',
  };

  const notifications: AppNotification[] = [
    {
      id: `notif-${Date.now()}-adm`,
      targetRole: 'admin',
      orderId: order.id,
      title: `Отмена заказа ${order.number}`,
      message: `Мастер ${master.fullName} отменил заказ (${cleanReason}). Заказ возвращён на биржу; ожидается подтверждение клиента.`,
      isRead: false,
      createdAt: nowIso,
    },
  ];

  if (order.source === 'master' && order.senderMasterId) {
    notifications.push({
      id: `notif-${Date.now()}-snd`,
      targetRole: 'master',
      targetMasterId: order.senderMasterId,
      orderId: order.id,
      title: `Повторная заявка ${order.number}`,
      message: `Исполнитель ${master.fullName} отказался от переданного вами заказа (${cleanReason}). Заявка снова на бирже.`,
      isRead: false,
      createdAt: nowIso,
    });
  }

  return { updatedOrder, notifications };
}

export function resolveClientCancellationConfirmation(
  order: Order,
  masters: Master[],
  clientConfirmedCancelled: boolean
): {
  updatedOrder: Order;
  updatedMasters: Master[];
  flaggedForAdminReview: boolean;
} {
  const updatedOrder: Order = {
    ...order,
    clientCancelConfirmation: clientConfirmedCancelled ? 'confirmed' : 'disputed',
  };

  let flaggedForAdminReview = false;
  const updatedMasters = masters.map((m) => {
    if (!clientConfirmedCancelled && order.cancelledByMasterId && m.id === order.cancelledByMasterId) {
      const nextCount = m.unconfirmedCancellations + 1;
      const needsReview = nextCount >= 2;
      if (needsReview) flaggedForAdminReview = true;
      return {
        ...m,
        unconfirmedCancellations: nextCount,
        needsAdminReview: m.needsAdminReview || needsReview,
      };
    }
    return m;
  });

  return { updatedOrder, updatedMasters, flaggedForAdminReview };
}

export function generateInviteCode(fullName: string): string {
  const clean = fullName
    .replace(/[^a-zA-Zа-яА-ЯёЁ]/g, '')
    .slice(0, 4)
    .toUpperCase();
  const num = Math.floor(10 + Math.random() * 89);
  return `${clean || 'MAST'}-${num}`;
}

export interface InviteRegistrationInput {
  fullName: string;
  phone: string;
  inviteCode?: string;
}

export function registerMasterWithOptionalInvite(
  existingMasters: Master[],
  input: InviteRegistrationInput,
  nowIso: string = new Date().toISOString()
): {
  ok: true;
  newMaster: Master;
  updatedMasters: Master[];
  transactions: Transaction[];
} | {
  ok: false;
  error: string;
} {
  const fullName = input.fullName.trim();
  const phone = input.phone.trim();
  if (fullName.length < 3) {
    return { ok: false, error: 'Введите ФИО мастера (минимум 3 символа)' };
  }
  if (phone.replace(/\D/g, '').length < 10) {
    return { ok: false, error: 'Введите корректный номер телефона' };
  }

  const trimmedCode = (input.inviteCode ?? '').trim().toUpperCase();
  let inviter: Master | undefined;
  if (trimmedCode.length > 0) {
    inviter = existingMasters.find((m) => m.inviteCode.toUpperCase() === trimmedCode);
    if (!inviter) {
      return { ok: false, error: 'Инвайт-код не найден. Проверьте код или оставьте поле пустым.' };
    }
  }

  const newMasterId = `m-${Date.now()}`;
  const isInvited = Boolean(inviter);
  const newMaster: Master = {
    id: newMasterId,
    fullName,
    phone,
    rating: isInvited ? 4.9 : 4.7,
    ratingScore: isInvited ? 110 : 100,
    reviewsCount: 0,
    completedOrders: 0,
    invitedByMasterId: inviter?.id,
    invitedByName: inviter?.fullName,
    verifiedByInvite: isInvited,
    inviteCode: generateInviteCode(fullName),
    earnedFromReferrals: 0,
    receivableBalance: 0,
    debtBalance: 0,
    isBlocked: false,
    unconfirmedCancellations: 0,
    needsAdminReview: false,
    telegramNotificationsEnabled: false,
    joinedAt: nowIso,
  };

  const transactions: Transaction[] = [];
  const updatedMasters = existingMasters.map((m) => {
    if (inviter && m.id === inviter.id) {
      const bumpedRating = Math.min(5.0, Number((m.rating + 0.1).toFixed(1)));
      return {
        ...m,
        rating: bumpedRating,
        ratingScore: m.ratingScore + 10,
      };
    }
    return m;
  });

  if (inviter) {
    transactions.push(
      {
        id: `tx-${Date.now()}-inv1`,
        masterId: inviter.id,
        type: 'invite_bonus',
        amount: 10,
        status: 'paid',
        description: `+10 к рейтингу за приглашение мастера (${fullName})`,
        createdAt: nowIso,
      },
      {
        id: `tx-${Date.now()}-inv2`,
        masterId: newMaster.id,
        type: 'invite_bonus',
        amount: 10,
        status: 'paid',
        description: `+10 к рейтингу за регистрацию по инвайту от ${inviter.fullName}`,
        createdAt: nowIso,
      }
    );
  }

  return {
    ok: true,
    newMaster,
    updatedMasters: [newMaster, ...updatedMasters],
    transactions,
  };
}

export function completeOrderAccounting(
  order: Order,
  masters: Master[],
  settings: GlobalSettings,
  finalTotal?: number,
  nowIso: string = new Date().toISOString(),
  afterPhotoUrl?: string
): {
  updatedOrder: Order;
  updatedMasters: Master[];
  newTransactions: Transaction[];
  economics: LeadEconomics;
} {
  const minPrice = calculateMinimumOrderPrice(order);
  const rawTotal = finalTotal !== undefined ? Math.max(0, Math.round(finalTotal)) : order.totalPrice;
  const effectiveTotal = Math.max(minPrice, rawTotal);
  const economics = calculateLeadEconomics(effectiveTotal, order.source, settings);
  const updatedOrder: Order = {
    ...order,
    totalPrice: effectiveTotal,
    afterPhotoUrl: afterPhotoUrl?.trim() || order.afterPhotoUrl,
    status: 'completed',
    completedAt: nowIso,
  };

  const newTransactions: Transaction[] = [];
  const executorId = order.assignedMasterId;
  const senderId = order.source === 'master' ? order.senderMasterId : undefined;

  if (executorId && economics.platformFee > 0) {
    newTransactions.push({
      id: `tx-${Date.now()}-pf-${order.id}`,
      masterId: executorId,
      orderId: order.id,
      orderNumber: order.number,
      type: 'platform_fee',
      amount: economics.platformFee,
      status: 'unpaid',
      description: `Комиссия площадки (${settings.platformFeePercent}%) по заказу ${order.number}`,
      createdAt: nowIso,
    });
  }

  if (executorId && senderId && economics.senderReward > 0) {
    newTransactions.push({
      id: `tx-${Date.now()}-p2pd-${order.id}`,
      masterId: executorId,
      orderId: order.id,
      orderNumber: order.number,
      type: 'p2p_debt',
      amount: economics.senderReward,
      status: 'unpaid',
      description: `Вознаграждение отправителю лида (${settings.p2pRewardPercent}% + ${formatRub(settings.p2pFixedBonus)}) по заказу ${order.number}`,
      createdAt: nowIso,
    });
    newTransactions.push({
      id: `tx-${Date.now()}-p2pr-${order.id}`,
      masterId: senderId,
      orderId: order.id,
      orderNumber: order.number,
      type: 'p2p_reward',
      amount: economics.senderReward,
      status: 'unpaid',
      description: `Начислено за переданный заказ ${order.number} (+5 к рейтингу)`,
      createdAt: nowIso,
    });
  }

  const updatedMasters = masters.map((m) => {
    if (m.id === executorId) {
      const nextDebt = m.debtBalance + economics.executorTotalDebt;
      const exceedsLimit = settings.maxDebtLimit > 0 && nextDebt > settings.maxDebtLimit;
      const nextOldest = m.oldestUnpaidDebtAt ?? (economics.executorTotalDebt > 0 ? nowIso : undefined);
      return {
        ...m,
        completedOrders: m.completedOrders + 1,
        debtBalance: nextDebt,
        oldestUnpaidDebtAt: nextOldest,
        isBlocked: m.isBlocked || exceedsLimit,
      };
    }
    if (senderId && m.id === senderId) {
      return {
        ...m,
        earnedFromReferrals: m.earnedFromReferrals + economics.senderReward,
        receivableBalance: m.receivableBalance + economics.senderReward,
        ratingScore: m.ratingScore + 5,
      };
    }
    return m;
  });

  return {
    updatedOrder,
    updatedMasters,
    newTransactions,
    economics,
  };
}

export function adjustMasterDebt(
  master: Master,
  action: { mode: 'clear' } | { mode: 'set'; newDebt: number; reason?: string },
  nowIso: string = new Date().toISOString()
): { updatedMaster: Master; transaction: Transaction | null } {
  if (action.mode === 'clear') {
    const paid = master.debtBalance;
    if (paid <= 0 && !master.isBlocked) {
      return { updatedMaster: master, transaction: null };
    }
    const updatedMaster: Master = {
      ...master,
      debtBalance: 0,
      oldestUnpaidDebtAt: undefined,
      isBlocked: false,
    };
    const transaction: Transaction = {
      id: `tx-${Date.now()}-pay-${master.id}`,
      masterId: master.id,
      type: 'debt_payment',
      amount: -paid,
      status: 'paid',
      description: `Подтверждена оплата комиссии администратором (${formatRub(paid)})`,
      createdAt: nowIso,
    };
    return { updatedMaster, transaction };
  }

  const sanitizedDebt = Math.max(0, Math.round(action.newDebt));
  const diff = sanitizedDebt - master.debtBalance;
  const updatedMaster: Master = {
    ...master,
    debtBalance: sanitizedDebt,
    oldestUnpaidDebtAt: sanitizedDebt === 0 ? undefined : master.oldestUnpaidDebtAt ?? nowIso,
  };
  const transaction: Transaction = {
    id: `tx-${Date.now()}-adj-${master.id}`,
    masterId: master.id,
    type: 'debt_adjustment',
    amount: diff,
    status: sanitizedDebt === 0 ? 'paid' : 'unpaid',
    description: action.reason?.trim() || `Корректировка долга администратором: ${formatRub(sanitizedDebt)}`,
    createdAt: nowIso,
  };
  return { updatedMaster, transaction };
}

export function matchesAvitoTriggerPhrase(messageText: string, triggerPhraseCsv: string): boolean {
  const normalizedMsg = messageText.trim().toLowerCase();
  if (!normalizedMsg) return false;

  const phrases = triggerPhraseCsv
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length > 0);

  const effectivePhrases = phrases.length > 0 ? phrases : ['передам напарнику', '#биржа'];
  return effectivePhrases.some((phrase) => normalizedMsg.includes(phrase));
}

export function normalizeAvitoParsedOrder(
  parsed: AvitoParsedOrderResult,
  priceList: PriceItem[]
): {
  items: OrderWorkItem[];
  totalPrice: number;
  district: string;
  street: string;
  apartment: string;
  clientPhone: string;
  description: string;
  isUrgent: boolean;
} {
  const activePrices = priceList.filter((p) => p.active);
  const byId = new Map(activePrices.map((p) => [p.id, p]));

  const matchedItems: OrderWorkItem[] = [];
  const seenIds = new Set<string>();
  for (const rawId of parsed.matched_price_items ?? []) {
    const cleanId = String(rawId).trim();
    const item = byId.get(cleanId);
    if (item && !seenIds.has(item.id)) {
      seenIds.add(item.id);
      matchedItems.push({
        priceItemId: item.id,
        title: item.title,
        price: item.basePrice,
        quantity: 1,
      });
    }
  }

  if (matchedItems.length === 0 && activePrices.length > 0) {
    const fallback = activePrices[0];
    matchedItems.push({
      priceItemId: fallback.id,
      title: fallback.title,
      price: fallback.basePrice,
      quantity: 1,
    });
  }

  const floorTotal = calculateOrderTotal(matchedItems);
  const candidateTotal = Math.round(Number(parsed.calculated_price) || 0);
  const totalPrice = Math.max(floorTotal, candidateTotal);

  const rawDistrictStreet = (parsed.district_street ?? '').trim();
  const commaIdx = rawDistrictStreet.indexOf(',');
  const district =
    commaIdx >= 0
      ? rawDistrictStreet.slice(0, commaIdx).trim() || 'Район уточняется'
      : rawDistrictStreet || 'Район уточняется';
  const street = commaIdx >= 0 ? rawDistrictStreet.slice(commaIdx + 1).trim() : '';

  const rawFull = (parsed.full_address_phone ?? '').trim();
  const phoneMatch = rawFull.match(/(\+?\d[\d\s\-()]{8,}\d)/);
  const clientPhone = phoneMatch ? phoneMatch[1].trim() : 'Уточнить в чате Авито';
  const aptMatch = rawFull.match(/(?:кв\.?|оф\.?|квартира)\s*([0-9а-яА-Яa-zA-Z-]+)/i);
  const apartment = aptMatch ? aptMatch[1].trim() : 'уточн.';

  return {
    items: matchedItems,
    totalPrice,
    district,
    street: street || rawFull.replace(clientPhone, '').replace(/\|/g, '').trim() || 'Улица уточняется',
    apartment,
    clientPhone,
    description: (parsed.problem_summary ?? '').trim() || 'Заявка перенесена из чата Авито',
    isUrgent: Boolean(parsed.is_urgent),
  };
}

export function normalizeTelegramUsername(raw?: string | null): string | undefined {
  const cleaned = (raw ?? '').trim().replace(/^@+/, '');
  return cleaned.length > 0 ? cleaned : undefined;
}

export function isValidTelegramChatId(chatId: string): boolean {
  const trimmed = chatId.trim();
  return /^-?\d{5,20}$/.test(trimmed);
}

export function parseTelegramStartPayload(text: string): string | null {
  const match = text.trim().match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{1,64}))?/i);
  if (!match) return null;
  return match[1]?.trim() || '';
}

export function mapScreenshotSourceToLeadChannel(source: ScreenshotSourcePlatform): LeadChannel {
  if (source === 'avito') return 'avito';
  if (source === 'messenger') return 'telegram_forward';
  return 'direct';
}

export function getScreenshotSourceLabel(source: ScreenshotSourcePlatform): string {
  switch (source) {
    case 'avito':
      return 'Авито';
    case 'profi':
      return 'Профи.ру';
    case 'yandex':
      return 'Яндекс Услуги';
    case 'messenger':
      return 'Мессенджер (WhatsApp / Telegram)';
    default:
      return 'Другая система / CRM';
  }
}

export function normalizeScreenshotParsedOrder(
  parsed: ScreenshotParsedOrderResult,
  priceList: PriceItem[]
): {
  items: OrderWorkItem[];
  totalPrice: number;
  district: string;
  street: string;
  apartment: string;
  clientPhone: string;
  clientName: string;
  description: string;
  isUrgent: boolean;
  leadChannel: LeadChannel;
  sourceLabel: string;
} {
  const activePrices = priceList.filter((p) => p.active);
  const byId = new Map(activePrices.map((p) => [p.id, p]));

  const qtyById = new Map<string, number>();
  for (const entry of parsed.matched_price_items ?? []) {
    if (!entry || typeof entry.id !== 'string') continue;
    const cleanId = entry.id.trim();
    if (!byId.has(cleanId)) continue;
    const rawQty = Math.round(Number(entry.quantity) || 1);
    const clampedQty = Math.min(20, Math.max(1, rawQty));
    qtyById.set(cleanId, Math.min(20, (qtyById.get(cleanId) ?? 0) + clampedQty));
  }

  const matchedItems: OrderWorkItem[] = [];
  for (const [id, quantity] of qtyById.entries()) {
    const item = byId.get(id);
    if (!item) continue;
    matchedItems.push({
      priceItemId: item.id,
      title: item.title,
      price: item.basePrice,
      quantity,
    });
  }

  if (matchedItems.length === 0 && activePrices.length > 0) {
    const fallback = activePrices[0];
    matchedItems.push({
      priceItemId: fallback.id,
      title: fallback.title,
      price: fallback.basePrice,
      quantity: 1,
    });
  }

  const floorTotal = calculateOrderTotal(matchedItems);
  const candidateTotal = Math.round(Number(parsed.calculated_price) || 0);
  const totalPrice = Math.max(floorTotal, candidateTotal);

  const detectedSource: ScreenshotSourcePlatform =
    parsed.detected_source === 'avito' ||
    parsed.detected_source === 'profi' ||
    parsed.detected_source === 'yandex' ||
    parsed.detected_source === 'messenger'
      ? parsed.detected_source
      : 'other';

  const sourceLabel = getScreenshotSourceLabel(detectedSource);
  const rawSummary = (parsed.problem_summary ?? '').trim();
  const description = rawSummary || `Заявка перенесена со скриншота (${sourceLabel})`;

  return {
    items: matchedItems,
    totalPrice,
    district: (parsed.district ?? '').trim(),
    street: (parsed.street ?? '').trim(),
    apartment: (parsed.apartment ?? '').trim(),
    clientPhone: (parsed.client_phone ?? '').trim(),
    clientName: (parsed.client_name ?? '').trim(),
    description,
    isUrgent: Boolean(parsed.is_urgent),
    leadChannel: mapScreenshotSourceToLeadChannel(detectedSource),
    sourceLabel,
  };
}
