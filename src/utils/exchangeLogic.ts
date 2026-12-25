import type {
  AdminAccessLevel,
  AdminMember,
  AppNotification,
  AvitoIntegrationMode,
  AvitoParsedOrderResult,
  GlobalSettings,
  LeadChannel,
  LeagueConfig,
  Master,
  MasterBooster,
  MasterBoosterType,
  MasterIntegration,
  MasterLeagueId,
  Order,
  OrderSource,
  OrderWorkItem,
  PaymentReceiptSubmission,
  PaymentReceiptTargetType,
  PriceItem,
  ScreenshotParsedOrderResult,
  ScreenshotSourcePlatform,
  Transaction,
  UserRole,
  XpHistoryCategory,
  XpHistoryEntry,
  ClientPayoutProfile,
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

export const DEFAULT_CITY = 'Нижний Новгород';

export const POPULAR_CITIES: string[] = [
  'Нижний Новгород',
  'Москва',
  'Санкт-Петербург',
  'Казань',
  'Екатеринбург',
  'Новосибирск',
  'Самара',
  'Краснодар',
  'Ростов-на-Дону',
  'Воронеж',
  'Уфа',
  'Пермь',
  'Челябинск',
  'Красноярск',
  'Волгоград',
];

export function normalizeOptionalCity(city?: string | null): string {
  const raw = String(city ?? '')
    .trim()
    .replace(/^(?:г\.|город)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return raw;
}

export function normalizeCity(city?: string | null): string {
  const cleaned = normalizeOptionalCity(city);
  return cleaned.length > 0 ? cleaned : DEFAULT_CITY;
}

export function citiesMatch(cityA?: string | null, cityB?: string | null): boolean {
  const normA = normalizeCity(cityA).toLowerCase().replace(/ё/g, 'е');
  const normB = normalizeCity(cityB).toLowerCase().replace(/ё/g, 'е');
  return normA === normB;
}

export function filterOrdersByCity(
  orders: Order[],
  masterCity?: string | null,
  scope: 'my_city' | 'all' = 'my_city'
): Order[] {
  if (scope === 'all') return orders;
  return orders.filter((order) => citiesMatch(order.city, masterCity));
}

export function encodeDistrictStreetWithCity(
  city: string | null | undefined,
  district: string,
  street: string
): string {
  const cleanCity = normalizeCity(city);
  const loc = maskAddressForExchange(district, street);
  return `г. ${cleanCity} · ${loc}`;
}

const STREET_TYPE_PREFIX_RE =
  /^(ул\.?|улица|пр\.?|пр-т|просп\.?|проспект|бул\.?|б-р|бульвар|пер\.?|переулок|ш\.?|шоссе|наб\.?|набережная|пл\.?|площадь|проезд|съезд|туп\.?|тупик|тракт|аллея|линия|мкр\.?|мкр-н|микрорайон|квартал|кв-л|пос\.?|поселок|посёлок|с\.|село|дер\.|деревня|тер\.|территория|слобода|разъезд|остров)(?:\s+(.+))?$/i;

const EMBEDDED_STREET_TYPE_RE =
  /(?:^|[\s,])(ул\.?|улица|пр\.?|пр-т|просп\.?|проспект|бул\.?|б-р|бульвар|пер\.?|переулок|ш\.?|шоссе|наб\.?|набережная|пл\.?|площадь|проезд|съезд|туп\.?|тупик|тракт|аллея|линия|мкр\.?|мкр-н|микрорайон|квартал|кв-л|пос\.?|поселок|посёлок|слобода)(?=$|[\s,.])/i;

const HOUSE_VALUE_PATTERN =
  '(?:\\d+(?:[а-яА-Яa-zA-Z](?!\\d))?(?:\\s*\\/\\s*\\d+[а-яА-Яa-zA-Z]?|\\s*-\\s*[0-9а-яА-Яa-zA-Z]+)?(?:\\s*(?:к\\.?|корп\\.?|корпус|стр\\.?|строение|лит\\.?|литер)\\s*[0-9а-яА-Яa-zA-Z]+)*|б\\/?н)';

const EXPLICIT_HOUSE_SPLIT_RE = new RegExp(
  `^(.+?)(?:,\\s*|\\s+)(?:д\\.?|дом)\\s*(${HOUSE_VALUE_PATTERN})$`,
  'i'
);

const IMPLICIT_HOUSE_SPLIT_RE = new RegExp(
  `^(.+?)(?:,\\s*|\\s+)(${HOUSE_VALUE_PATTERN})$`,
  'i'
);

const PURE_HOUSE_VALUE_RE = new RegExp(`^${HOUSE_VALUE_PATTERN}$`, 'i');

export interface ParsedStreetAndHouse {
  streetType: string;
  streetName: string;
  streetFull: string;
  houseNumber: string;
  hasHouseNumber: boolean;
  normalized: string;
}

function normalizeStreetPrefixToken(token: string): string {
  const lower = token.toLowerCase();
  if (lower === 'ул') return 'ул.';
  if (lower === 'пр') return 'пр.';
  if (lower === 'просп') return 'просп.';
  if (lower === 'бул') return 'бул.';
  if (lower === 'пер') return 'пер.';
  if (lower === 'ш') return 'ш.';
  if (lower === 'наб') return 'наб.';
  if (lower === 'пл') return 'пл.';
  if (lower === 'туп') return 'туп.';
  if (lower === 'мкр') return 'мкр.';
  if (lower === 'пос') return 'пос.';
  return token;
}

export function parseStreetAndHouseInput(raw?: string | null): ParsedStreetAndHouse {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .trim();

  if (!cleaned) {
    return {
      streetType: '',
      streetName: '',
      streetFull: '',
      houseNumber: '',
      hasHouseNumber: false,
      normalized: '',
    };
  }

  let rawStreetPart = cleaned;
  let rawHousePart = '';

  const explicitMatch = cleaned.match(EXPLICIT_HOUSE_SPLIT_RE);
  if (explicitMatch) {
    rawStreetPart = explicitMatch[1].trim();
    rawHousePart = explicitMatch[2].trim();
  } else {
    const implicitMatch = cleaned.match(IMPLICIT_HOUSE_SPLIT_RE);
    if (implicitMatch) {
      rawStreetPart = implicitMatch[1].trim();
      rawHousePart = implicitMatch[2].trim();
    } else if (PURE_HOUSE_VALUE_RE.test(cleaned)) {
      return {
        streetType: '',
        streetName: '',
        streetFull: '',
        houseNumber: cleaned.replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim(),
        hasHouseNumber: true,
        normalized: cleaned,
      };
    }
  }

  const trimmedStreet = rawStreetPart.replace(/,+$/, '').trim();
  const houseNumber = rawHousePart
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  const hasHouseNumber = Boolean(houseNumber);

  let streetType = '';
  let streetName = trimmedStreet;
  let streetFull = trimmedStreet;

  if (trimmedStreet) {
    const prefixMatch = trimmedStreet.match(STREET_TYPE_PREFIX_RE);
    if (prefixMatch && prefixMatch[2]) {
      streetType = normalizeStreetPrefixToken(prefixMatch[1]);
      streetName = prefixMatch[2].trim();
      streetFull = `${streetType} ${streetName}`;
    } else if (EMBEDDED_STREET_TYPE_RE.test(trimmedStreet)) {
      streetType = '';
      streetName = trimmedStreet;
      streetFull = trimmedStreet;
    } else {
      streetType = 'ул.';
      streetName = trimmedStreet;
      streetFull = `ул. ${trimmedStreet}`;
    }
  }

  const normalized =
    streetFull && houseNumber
      ? `${streetFull}, д. ${houseNumber}`
      : streetFull || cleaned;

  return {
    streetType,
    streetName,
    streetFull,
    houseNumber,
    hasHouseNumber,
    normalized,
  };
}

export function normalizeStreetAndHouseInput(raw?: string | null): string {
  const parsed = parseStreetAndHouseInput(raw);
  return parsed.normalized;
}

export function splitLocationFields(
  rawDistrictStreet?: string | null,
  explicitCity?: string | null
): { city: string; district: string; street: string } {
  let working = String(rawDistrictStreet ?? '').trim();
  let parsedCity = '';

  const prefixMatch = working.match(/^г\.\s*([^·|]+?)\s*[·|]\s*(.+)$/i);
  if (prefixMatch) {
    parsedCity = normalizeOptionalCity(prefixMatch[1]);
    working = prefixMatch[2].trim();
  }

  const city = normalizeOptionalCity(explicitCity) || parsedCity || DEFAULT_CITY;
  if (!working) {
    return {
      city,
      district: 'Район уточняется',
      street: '',
    };
  }

  const commaIdx = working.indexOf(',');
  if (commaIdx === -1) {
    const isDistrictLike = /(?:р-н|район|округ|уточняет)/i.test(working);
    if (!isDistrictLike) {
      const parsedSingle = parseStreetAndHouseInput(working);
      if (EMBEDDED_STREET_TYPE_RE.test(working) || (parsedSingle.hasHouseNumber && Boolean(parsedSingle.streetName))) {
        return {
          city,
          district: '',
          street: working,
        };
      }
    }
    return {
      city,
      district: working || 'Район уточняется',
      street: '',
    };
  }

  const firstPart = working.slice(0, commaIdx).trim();
  const restPart = working.slice(commaIdx + 1).trim();
  const firstIsDistrict = /(?:р-н|район|округ|уточняет)/i.test(firstPart);
  const restStartsWithHouse = /^(?:д\.?|дом|корп\.?|к\.?|стр\.?|строение|лит\.?|литер)\b/i.test(restPart) ||
    PURE_HOUSE_VALUE_RE.test(restPart);
  const firstStartsWithStreet = Boolean(firstPart.match(STREET_TYPE_PREFIX_RE)?.[2]);
  const restStartsWithStreet = Boolean(restPart.match(STREET_TYPE_PREFIX_RE)?.[2]);

  if (!firstIsDistrict && (restStartsWithHouse || (firstStartsWithStreet && !restStartsWithStreet))) {
    return {
      city,
      district: '',
      street: working,
    };
  }

  return {
    city,
    district: firstPart || 'Район уточняется',
    street: restPart,
  };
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

export const LEAGUE_CONFIGS: Record<MasterLeagueId, LeagueConfig> = {
  novice: {
    id: 'novice',
    name: 'Новичок',
    minXp: 0,
    maxXp: 119,
    earlyAccessDelayMinutes: 7,
    debtLimit: 3000,
    graceHours: 48,
    platformFeePercent: 10,
    hasFeedBadge: false,
  },
  svoy: {
    id: 'svoy',
    name: 'Свой',
    minXp: 120,
    maxXp: 199,
    earlyAccessDelayMinutes: 5,
    debtLimit: 5000,
    graceHours: 48,
    platformFeePercent: 8,
    hasFeedBadge: false,
  },
  profi: {
    id: 'profi',
    name: 'Профи',
    minXp: 200,
    maxXp: 349,
    earlyAccessDelayMinutes: 2,
    debtLimit: 7000,
    graceHours: 48,
    platformFeePercent: 5,
    hasFeedBadge: true,
    badgeLabel: 'Профи',
  },
  legend: {
    id: 'legend',
    name: 'Легенда',
    minXp: 350,
    maxXp: null,
    earlyAccessDelayMinutes: 0,
    debtLimit: 10000,
    graceHours: 60,
    platformFeePercent: 1,
    hasFeedBadge: true,
    badgeLabel: 'Легенда',
  },
};

export const LEAGUE_ORDER: MasterLeagueId[] = ['novice', 'svoy', 'profi', 'legend'];

export interface BoosterMilestoneSpec {
  xp: number;
  type: MasterBoosterType;
  title: string;
  description: string;
}

export const BOOSTER_MILESTONES: BoosterMilestoneSpec[] = [
  {
    xp: 150,
    type: 'shield_24h',
    title: 'Щит на сутки',
    description: 'Добавляет +24 ч к сроку погашения долга до автоблокировки.',
  },
  {
    xp: 200,
    type: 'turbo_order',
    title: 'Турбо-заказ',
    description: 'Выделяет ваш заказ в ленте биржи и поднимает его на самый верх.',
  },
  {
    xp: 300,
    type: 'platform_fee_1pct_3',
    title: 'Скидка с площадки',
    description: '3 прямых заказа от клиентов с комиссией площадки всего 1%.',
  },
];

export function getMasterXp(master?: Pick<Master, 'xp'> | null): number {
  if (!master) return 0;
  const raw = Number(master.xp ?? 0);
  return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
}

export function getMasterLeague(xpInput: number): LeagueConfig {
  const xp = Number.isFinite(xpInput) ? Math.max(0, Math.round(xpInput)) : 0;
  if (xp >= LEAGUE_CONFIGS.legend.minXp) return LEAGUE_CONFIGS.legend;
  if (xp >= LEAGUE_CONFIGS.profi.minXp) return LEAGUE_CONFIGS.profi;
  if (xp >= LEAGUE_CONFIGS.svoy.minXp) return LEAGUE_CONFIGS.svoy;
  return LEAGUE_CONFIGS.novice;
}

export function getLeagueProgress(xpInput: number): {
  xp: number;
  current: LeagueConfig;
  next: LeagueConfig | null;
  xpToNext: number;
  progressPercent: number;
} {
  const xp = Number.isFinite(xpInput) ? Math.max(0, Math.round(xpInput)) : 0;
  const current = getMasterLeague(xp);
  const idx = LEAGUE_ORDER.indexOf(current.id);
  const next = idx >= 0 && idx < LEAGUE_ORDER.length - 1 ? LEAGUE_CONFIGS[LEAGUE_ORDER[idx + 1]] : null;
  if (!next) {
    return {
      xp,
      current,
      next: null,
      xpToNext: 0,
      progressPercent: 100,
    };
  }
  const span = Math.max(1, next.minXp - current.minXp);
  const gained = Math.max(0, xp - current.minXp);
  const progressPercent = Math.min(100, Math.max(0, Math.round((gained / span) * 100)));
  return {
    xp,
    current,
    next,
    xpToNext: Math.max(0, next.minXp - xp),
    progressPercent,
  };
}

export function formatMasterRatingDisplay(
  rating?: number | null,
  reviewsCount?: number | null
): { valueLabel: string; hasReviews: boolean; shortLabel: string } {
  const count = Math.max(0, Math.round(Number(reviewsCount ?? 0) || 0));
  const safeRating = Number.isFinite(Number(rating)) ? Math.max(0, Math.min(5, Number(rating))) : 0;
  if (count === 0 || safeRating <= 0) {
    return { valueLabel: '0.0', hasReviews: false, shortLabel: '0.0 · Нет оценок' };
  }
  const formatted = safeRating.toFixed(1);
  return { valueLabel: formatted, hasReviews: true, shortLabel: formatted };
}

export function getEffectiveLeagueLimits(
  master: Master | undefined,
  settings: GlobalSettings,
  nowMs: number = Date.now()
): {
  league: LeagueConfig;
  debtLimit: number;
  graceHours: number;
  shieldActive: boolean;
  shieldRemainingHours: number;
} {
  const league = getMasterLeague(getMasterXp(master));
  const debtLimit =
    settings.maxDebtLimit > 0 && settings.maxDebtLimit < LEAGUE_CONFIGS.novice.debtLimit
      ? settings.maxDebtLimit
      : league.debtLimit;

  const baseGraceHours =
    settings.debtGraceHours > 0 && settings.debtGraceHours < LEAGUE_CONFIGS.novice.graceHours
      ? settings.debtGraceHours
      : league.graceHours;

  const shieldUntilMs = master?.debt_shield_until ? Date.parse(master.debt_shield_until) : NaN;
  const shieldActive = Number.isFinite(shieldUntilMs) && shieldUntilMs > nowMs;
  const shieldRemainingHours = shieldActive ? Math.max(1, Math.ceil((shieldUntilMs - nowMs) / (1000 * 60 * 60))) : 0;

  return {
    league,
    debtLimit,
    graceHours: baseGraceHours + (shieldActive ? 24 : 0),
    shieldActive,
    shieldRemainingHours,
  };
}

export function getEffectivePlatformFeePercent(
  executorMaster: Master | undefined,
  settings: GlobalSettings,
  source: OrderSource
): { percent: number; usedDiscountBooster: boolean; league: LeagueConfig } {
  if (!executorMaster) {
    return {
      percent: Math.max(0, settings.platformFeePercent),
      usedDiscountBooster: false,
      league: LEAGUE_CONFIGS.novice,
    };
  }
  const league = getMasterLeague(getMasterXp(executorMaster));
  const hasDiscount = source === 'client' && (executorMaster.discount_orders_left ?? 0) > 0;
  if (hasDiscount) {
    return {
      percent: 1,
      usedDiscountBooster: true,
      league,
    };
  }
  return {
    percent: league.platformFeePercent,
    usedDiscountBooster: false,
    league,
  };
}

export function getOrderEarlyAccessStatus(
  order: Pick<Order, 'createdAt' | 'status' | 'senderMasterId'>,
  master: Master | undefined,
  nowMs: number = Date.now()
): {
  canAccess: boolean;
  delayMinutes: number;
  remainingSeconds: number;
  league: LeagueConfig;
} {
  const league = getMasterLeague(getMasterXp(master));
  if (order.status !== 'searching') {
    return { canAccess: true, delayMinutes: league.earlyAccessDelayMinutes, remainingSeconds: 0, league };
  }
  if (master && order.senderMasterId && order.senderMasterId === master.id) {
    return { canAccess: true, delayMinutes: league.earlyAccessDelayMinutes, remainingSeconds: 0, league };
  }
  const createdMs = Date.parse(order.createdAt);
  if (!Number.isFinite(createdMs)) {
    return { canAccess: true, delayMinutes: league.earlyAccessDelayMinutes, remainingSeconds: 0, league };
  }
  const ageMs = nowMs - createdMs;
  if (ageMs >= 7 * 60 * 1000) {
    return { canAccess: true, delayMinutes: league.earlyAccessDelayMinutes, remainingSeconds: 0, league };
  }
  const requiredDelayMs = league.earlyAccessDelayMinutes * 60 * 1000;
  if (ageMs >= requiredDelayMs) {
    return { canAccess: true, delayMinutes: league.earlyAccessDelayMinutes, remainingSeconds: 0, league };
  }
  const remainingSeconds = Math.max(1, Math.ceil((requiredDelayMs - ageMs) / 1000));
  return {
    canAccess: false,
    delayMinutes: league.earlyAccessDelayMinutes,
    remainingSeconds,
    league,
  };
}

export function applyMasterXpEvent(
  master: Master,
  params: {
    delta: number;
    reason: string;
    category: XpHistoryCategory;
    orderId?: string;
    nowIso?: string;
  }
): {
  updatedMaster: Master;
  entry: XpHistoryEntry;
  newlyUnlockedBoosters: MasterBooster[];
} {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const prevXp = getMasterXp(master);
  const cleanDelta = Math.round(params.delta);
  const nextXp = Math.max(0, prevXp + cleanDelta);
  const nextLeague = getMasterLeague(nextXp).id;

  const existingBoosters = Array.isArray(master.boosters) ? [...master.boosters] : [];
  const newlyUnlockedBoosters: MasterBooster[] = [];
  for (const milestone of BOOSTER_MILESTONES) {
    if (nextXp >= milestone.xp) {
      const alreadyGranted = existingBoosters.some(
        (b) => b.type === milestone.type || b.milestoneXp === milestone.xp
      );
      if (!alreadyGranted) {
        const granted: MasterBooster = {
          id: `bst-${milestone.type}-${master.id}-${Date.now()}`,
          type: milestone.type,
          title: milestone.title,
          description: milestone.description,
          milestoneXp: milestone.xp,
          status: 'available',
          grantedAt: nowIso,
        };
        existingBoosters.push(granted);
        newlyUnlockedBoosters.push(granted);
      }
    }
  }

  const entry: XpHistoryEntry = {
    id: `xp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    delta: cleanDelta,
    reason: params.reason.trim() || 'Изменение баллов',
    category: params.category,
    orderId: params.orderId,
    createdAt: nowIso,
    balanceAfter: nextXp,
  };

  const prevHistory = Array.isArray(master.xp_history) ? master.xp_history : [];
  const nextHistory = [entry, ...prevHistory].slice(0, 200);

  const updatedMaster: Master = {
    ...master,
    xp: nextXp,
    ratingScore: nextXp,
    league: nextLeague,
    boosters: existingBoosters,
    xp_history: nextHistory,
  };

  return { updatedMaster, entry, newlyUnlockedBoosters };
}

export function calculateLeadEconomics(
  totalPrice: number,
  source: OrderSource,
  settings: GlobalSettings,
  executorMaster?: Master
): LeadEconomics {
  const safeTotal = Math.max(0, Math.round(totalPrice));
  const { percent: effectivePlatformPercent } = getEffectivePlatformFeePercent(
    executorMaster,
    settings,
    source
  );
  const platformFee = Math.round((safeTotal * Math.max(0, effectivePlatformPercent)) / 100);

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
): { shouldBlock: boolean; reason?: string; overdueHours?: number; wasOverdue?: boolean } {
  const limits = getEffectiveLeagueLimits(master, settings, nowMs);

  if (master.isBlocked) {
    return {
      shouldBlock: true,
      reason: `Доступ к бирже приостановлен до погашения комиссии: ${formatRub(master.debtBalance)}`,
    };
  }
  if (limits.debtLimit > 0 && master.debtBalance > limits.debtLimit) {
    return {
      shouldBlock: true,
      reason: `Превышен лимит долга лиги «${limits.league.name}» (${formatRub(limits.debtLimit)}). Погасите комиссию.`,
    };
  }
  if (master.debtBalance > 0 && limits.graceHours > 0 && master.oldestUnpaidDebtAt) {
    const oldestMs = Date.parse(master.oldestUnpaidDebtAt);
    if (Number.isFinite(oldestMs)) {
      const elapsedHours = (nowMs - oldestMs) / (1000 * 60 * 60);
      if (elapsedHours >= limits.graceHours) {
        return {
          shouldBlock: true,
          wasOverdue: true,
          overdueHours: Math.floor(elapsedHours),
          reason: `Просрочен срок погашения комиссии (${limits.graceHours} ч). Оплатите долг: ${formatRub(master.debtBalance)}.`,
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
  const nowIso = new Date(nowMs).toISOString();
  return masters.map((m) => {
    const evalRes = evaluateMasterDebtBlocking(m, settings, nowMs);
    if (evalRes.shouldBlock && !m.isBlocked) {
      let nextMaster: Master = { ...m, isBlocked: true };
      const cycleAt = m.oldestUnpaidDebtAt || 'legacy';
      if (evalRes.wasOverdue && m.overdue_block_cycle_at !== cycleAt) {
        nextMaster = applyMasterXpEvent(
          { ...nextMaster, overdue_block_cycle_at: cycleAt },
          {
            delta: -15,
            reason: `Просрочка погашения долга более ${getEffectiveLeagueLimits(m, settings, nowMs).graceHours} ч (автоблокировка)`,
            category: 'debt_overdue_block',
            nowIso,
          }
        ).updatedMaster;
      }
      return nextMaster;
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
          urgentOrderAutoDeleteEnabled: false,
          urgentOrderAutoDeleteDays: 7,
          plannedOrderAutoDeleteEnabled: false,
          plannedOrderAutoDeleteDays: 14,
          orderTrashAutoDeleteEnabled: true,
          orderTrashRetentionDays: 30,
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

  const earlyAccess = getOrderEarlyAccessStatus(order, master, nowMs);
  if (!earlyAccess.canAccess) {
    const mins = Math.floor(earlyAccess.remainingSeconds / 60);
    const secs = earlyAccess.remainingSeconds % 60;
    const waitText = mins > 0 ? `${mins} мин ${secs} сек` : `${secs} сек`;
    return {
      allowed: false,
      reason: `Ранний доступ для старших лиг. Для вашей лиги «${earlyAccess.league.name}» заказ откроется через ${waitText}.`,
    };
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
  clientConfirmedCancelled: boolean,
  nowIso: string = new Date().toISOString()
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
      const penalized = applyMasterXpEvent(
        {
          ...m,
          unconfirmedCancellations: nextCount,
          needsAdminReview: m.needsAdminReview || needsReview,
        },
        {
          delta: -10,
          reason: `Отмена взятого заказа ${order.number} без уважительной причины (оспорена клиентом)`,
          category: 'unjustified_cancel',
          orderId: order.id,
          nowIso,
        }
      );
      return penalized.updatedMaster;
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
  email?: string;
  city?: string;
  inviteCode?: string;
  refCode?: string;
}

export function registerMasterWithOptionalInvite(
  existingMasters: Master[],
  input: InviteRegistrationInput,
  nowIso: string = new Date().toISOString(),
  clientPayoutProfiles?: ClientPayoutProfile[]
): {
  ok: true;
  newMaster: Master;
  updatedMasters: Master[];
  transactions: Transaction[];
  updatedClientPayoutProfiles?: ClientPayoutProfile[];
} | {
  ok: false;
  error: string;
} {
  const fullName = input.fullName.trim();
  const phone = input.phone.trim();
  const cleanEmail = (input.email ?? '').trim().toLowerCase();
  if (fullName.length < 3) {
    return { ok: false, error: 'Введите ФИО мастера (минимум 3 символа)' };
  }
  if (phone.replace(/\D/g, '').length < 10) {
    return { ok: false, error: 'Введите корректный номер телефона' };
  }
  if (cleanEmail.length > 0) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Укажите корректный email' };
    }
    const emailTaken = existingMasters.some(
      (m) => m.email?.trim().toLowerCase() === cleanEmail
    );
    if (emailTaken) {
      return { ok: false, error: 'Мастер с таким email уже зарегистрирован' };
    }
  }

  const trimmedInvite = normalizeReferralCode(input.inviteCode);
  const trimmedRef = normalizeReferralCode(input.refCode);
  const codeToCheck = trimmedInvite || trimmedRef;
  let inviter: Master | undefined;
  let clientInviter: ClientPayoutProfile | undefined;

  if (codeToCheck.length > 0) {
    const matchedMaster = existingMasters.find(
      (m) => normalizeReferralCode(m.inviteCode) === codeToCheck
    );
    if (matchedMaster) {
      if (isSelfReferralAttempt(matchedMaster, { email: cleanEmail, phone })) {
        return { ok: false, error: 'Нельзя использовать собственный инвайт-код.' };
      }
      inviter = matchedMaster;
    } else {
      const matchedClient = clientPayoutProfiles?.find(
        (cp) => normalizeReferralCode(cp.invite_code) === codeToCheck
      );
      if (matchedClient) {
        const clientPhoneDigits = normalizePhoneDigits(matchedClient.clientPhone);
        const candidatePhoneDigits = normalizePhoneDigits(phone);
        if (clientPhoneDigits.length >= 10 && candidatePhoneDigits.length >= 10 && clientPhoneDigits === candidatePhoneDigits) {
          return { ok: false, error: 'Нельзя использовать собственный инвайт-код.' };
        }
        clientInviter = matchedClient;
      } else {
        return { ok: false, error: 'Инвайт-код не найден. Проверьте код или оставьте поле пустым.' };
      }
    }
  }

  const effectiveRefCode = inviter
    ? trimmedInvite || trimmedRef || normalizeReferralCode(inviter.inviteCode)
    : clientInviter
    ? trimmedInvite || trimmedRef || normalizeReferralCode(clientInviter.invite_code)
    : undefined;

  const newMasterId = `m-${Date.now()}`;
  const isInvited = Boolean(inviter || clientInviter);
  const isPrimarySuperadminEmail = cleanEmail === PRIMARY_SUPERADMIN_EMAIL;
  let newMaster: Master = {
    id: newMasterId,
    fullName,
    email: cleanEmail || undefined,
    phone,
    city: normalizeCity(input.city),
    rating: 0,
    ratingScore: 0,
    reviewsCount: 0,
    rating_count: 0,
    xp: 0,
    league: 'novice',
    boosters: [],
    xp_history: [],
    completedOrders: 0,
    invitedByMasterId: inviter?.id,
    invitedByName: inviter?.fullName || clientInviter?.clientName || clientInviter?.clientPhone,
    invited_by_master_id: inviter?.id,
    invited_by_code: effectiveRefCode,
    invited_clients_count: 0,
    invited_masters_count: 0,
    verifiedByInvite: isInvited,
    inviteCode: generateInviteCode(fullName),
    earnedFromReferrals: 0,
    receivableBalance: 0,
    debtBalance: 0,
    isBlocked: false,
    unconfirmedCancellations: 0,
    needsAdminReview: false,
    telegramNotificationsEnabled: false,
    isAdmin: isPrimarySuperadminEmail ? true : undefined,
    adminLevel: isPrimarySuperadminEmail ? 'superadmin' : undefined,
    joinedAt: nowIso,
  };

  if (inviter) {
    newMaster = applyMasterXpEvent(newMaster, {
      delta: 5,
      reason: `Регистрация по инвайт-коду от ${inviter.fullName}`,
      category: 'invite_registered',
      nowIso,
    }).updatedMaster;
  } else if (clientInviter) {
    newMaster = applyMasterXpEvent(newMaster, {
      delta: 5,
      reason: `Регистрация по реферальной ссылке заказчика (${clientInviter.invite_code})`,
      category: 'invite_registered',
      nowIso,
    }).updatedMaster;
  }

  const transactions: Transaction[] = [];
  const updatedMasters = existingMasters.map((m) => {
    if (inviter && m.id === inviter.id) {
      const awarded = applyMasterXpEvent(
        {
          ...m,
          invited_masters_count: (m.invited_masters_count ?? 0) + 1,
        },
        {
          delta: 5,
          reason: `Друг ${fullName} зарегистрировался по вашему инвайт-коду`,
          category: 'invite_registered',
          nowIso,
        }
      );
      return awarded.updatedMaster;
    }
    return m;
  });

  if (inviter) {
    transactions.push(
      {
        id: `tx-${Date.now()}-inv1`,
        masterId: inviter.id,
        type: 'invite_bonus',
        amount: 5,
        status: 'paid',
        description: `+5 баллов за приглашение мастера (${fullName})`,
        createdAt: nowIso,
      },
      {
        id: `tx-${Date.now()}-inv2`,
        masterId: newMaster.id,
        type: 'invite_bonus',
        amount: 5,
        status: 'paid',
        description: `+5 баллов за регистрацию по инвайту от ${inviter.fullName}`,
        createdAt: nowIso,
      }
    );
  }

  const updatedClientPayoutProfiles = clientPayoutProfiles?.map((cp) => {
    if (clientInviter && (cp.clientKey === clientInviter.clientKey || cp.id === clientInviter.id || normalizeReferralCode(cp.invite_code) === normalizeReferralCode(clientInviter.invite_code))) {
      return {
        ...cp,
        invited_masters_count: (cp.invited_masters_count ?? 0) + 1,
      };
    }
    return cp;
  });

  return {
    ok: true,
    newMaster,
    updatedMasters: [newMaster, ...updatedMasters],
    transactions,
    updatedClientPayoutProfiles,
  };
}

export function completeOrderAccounting(
  order: Order,
  masters: Master[],
  settings: GlobalSettings,
  finalTotal?: number,
  nowIso: string = new Date().toISOString(),
  afterPhotoUrl?: string,
  enteredPin?: string
): {
  updatedOrder: Order;
  updatedMasters: Master[];
  newTransactions: Transaction[];
  economics: LeadEconomics;
} {
  const minPrice = calculateMinimumOrderPrice(order);
  const rawTotal = finalTotal !== undefined ? Math.max(0, Math.round(finalTotal)) : order.totalPrice;
  const effectiveTotal = Math.max(minPrice, rawTotal);

  const executorId = order.assignedMasterId;
  const senderId = order.source === 'master' ? order.senderMasterId : undefined;
  const executorMaster = executorId ? masters.find((m) => m.id === executorId) : undefined;
  const feeInfo = getEffectivePlatformFeePercent(executorMaster, settings, order.source);
  const economics = calculateLeadEconomics(effectiveTotal, order.source, settings, executorMaster);

  const updatedOrder: Order = {
    ...order,
    totalPrice: effectiveTotal,
    photoUrl: undefined,
    photoUrls: [],
    afterPhotoUrl: undefined,
    status: 'completed',
    completedAt: nowIso,
  };

  const newTransactions: Transaction[] = [];

  if (executorId && economics.platformFee > 0) {
    newTransactions.push({
      id: `tx-${Date.now()}-pf-${order.id}`,
      masterId: executorId,
      orderId: order.id,
      orderNumber: order.number,
      type: 'platform_fee',
      amount: economics.platformFee,
      status: 'unpaid',
      description: `Комиссия площадки (${feeInfo.percent}%${feeInfo.usedDiscountBooster ? ' · бустер' : ''}) по заказу ${order.number}`,
      createdAt: nowIso,
    });
  }

  if (executorId && senderId && economics.senderReward > 0) {
    newTransactions.push({
      id: `tx-${Date.now()}-p2pd-${order.id}`,
      masterId: executorId,
      creditorMasterId: senderId,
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
      description: `Начислено за переданный заказ ${order.number} (+5 баллов)`,
      createdAt: nowIso,
    });
  }

  const inviterToRewardId =
    executorMaster && executorMaster.completedOrders === 0
      ? executorMaster.invited_by_master_id || executorMaster.invitedByMasterId
      : undefined;
  const referralMilestoneKey =
    executorMaster && inviterToRewardId ? `master:${executorMaster.id}` : undefined;
  const inviterMaster = inviterToRewardId
    ? masters.find((m) => m.id === inviterToRewardId)
    : undefined;
  const shouldAwardFirstOrderReferral = Boolean(
    executorMaster &&
      inviterMaster &&
      referralMilestoneKey &&
      !(inviterMaster.awarded_referral_milestone_ids ?? []).includes(referralMilestoneKey) &&
      !(executorMaster.awarded_referral_milestone_ids ?? []).includes(referralMilestoneKey)
  );

  const hadPin = Boolean((enteredPin ?? '').trim());
  const hadAfterPhoto = Boolean((afterPhotoUrl ?? order.afterPhotoUrl ?? '').trim());
  const nowMs = Date.parse(nowIso) || Date.now();

  const updatedMasters = masters.map((m) => {
    let current = m;

    if (current.id === executorId) {
      const nextDebt = current.debtBalance + economics.executorTotalDebt;
      const limits = getEffectiveLeagueLimits(current, settings, nowMs);
      const exceedsLimit = limits.debtLimit > 0 && nextDebt > limits.debtLimit;
      const nextOldest = current.oldestUnpaidDebtAt ?? (economics.executorTotalDebt > 0 ? nowIso : undefined);
      const nextDiscountLeft = feeInfo.usedDiscountBooster
        ? Math.max(0, (current.discount_orders_left ?? 0) - 1)
        : current.discount_orders_left;
      const nextProofs = {
        ...(current.completed_order_proofs ?? {}),
        [order.id]: { hadPin, hadAfterPhoto },
      };

      current = {
        ...current,
        completedOrders: current.completedOrders + 1,
        debtBalance: nextDebt,
        oldestUnpaidDebtAt: nextOldest,
        isBlocked: current.isBlocked || exceedsLimit,
        discount_orders_left: nextDiscountLeft,
        completed_order_proofs: nextProofs,
      };

      if (shouldAwardFirstOrderReferral && referralMilestoneKey) {
        current = applyMasterXpEvent(
          {
            ...current,
            awarded_referral_milestone_ids: [
              ...(current.awarded_referral_milestone_ids ?? []),
              referralMilestoneKey,
            ],
          },
          {
            delta: 30,
            reason: `Ваш 1-й закрытый заказ на бирже по приглашению (${order.number})`,
            category: 'referral_first_order_completed',
            orderId: order.id,
            nowIso,
          }
        ).updatedMaster;
      }
    }

    if (senderId && current.id === senderId) {
      current = applyMasterXpEvent(
        {
          ...current,
          earnedFromReferrals: current.earnedFromReferrals + economics.senderReward,
          receivableBalance: current.receivableBalance + economics.senderReward,
          turbo_order_ids: (current.turbo_order_ids ?? []).filter((tid) => tid !== order.id),
        },
        {
          delta: 5,
          reason: `Переданный заказ ${order.number} успешно выполнен`,
          category: 'transferred_order_completed',
          orderId: order.id,
          nowIso,
        }
      ).updatedMaster;
    }

    if (
      shouldAwardFirstOrderReferral &&
      referralMilestoneKey &&
      inviterToRewardId &&
      current.id === inviterToRewardId
    ) {
      current = applyMasterXpEvent(
        {
          ...current,
          awarded_referral_milestone_ids: [
            ...(current.awarded_referral_milestone_ids ?? []),
            referralMilestoneKey,
          ],
        },
        {
          delta: 30,
          reason: `Приглашённый мастер ${executorMaster?.fullName || ''} закрыл 1-й заказ (${order.number})`,
          category: 'referral_first_order_completed',
          orderId: order.id,
          nowIso,
        }
      ).updatedMaster;
    }

    return current;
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
  city: string;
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
    city: normalizeOptionalCity(parsed.city),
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
  city: string;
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
    city: normalizeOptionalCity(parsed.city),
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

export function extractAvitoWebhookSecret(
  headers: Record<string, string | string[] | undefined>,
  querySecret?: string | null
): string {
  const queryCandidate = typeof querySecret === 'string' ? querySecret.trim() : '';
  if (queryCandidate) return queryCandidate;

  for (const key of ['x-avito-webhook-secret', 'x-webhook-secret']) {
    const raw = headers[key] ?? headers[key.toLowerCase()];
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim();
    }
    if (Array.isArray(raw) && raw[0]?.trim()) {
      return raw[0].trim();
    }
  }
  return '';
}

export interface ParsedAvitoWebhookEvent {
  kind: 'message' | 'skip';
  reason?: string;
  avitoUserId?: string;
  chatId?: string;
  authorId?: string;
  messageText?: string;
  isOutgoingFromMaster?: boolean;
  recentMessages: Array<{ sender: 'client' | 'master'; text: string }>;
}

export function parseAvitoWebhookPayload(rawBody: unknown): ParsedAvitoWebhookEvent {
  if (!rawBody || typeof rawBody !== 'object') {
    return { kind: 'skip', reason: 'empty_or_ping_payload', recentMessages: [] };
  }

  const body = rawBody as {
    payload?: {
      type?: unknown;
      value?: {
        chat_id?: unknown;
        user_id?: unknown;
        author_id?: unknown;
        type?: unknown;
        content?: { text?: unknown; link?: { text?: unknown } };
      };
    };
    recent_messages?: Array<{ sender?: unknown; text?: unknown }>;
  };

  const eventType = typeof body.payload?.type === 'string' ? body.payload.type.trim().toLowerCase() : '';
  if (eventType && eventType !== 'message') {
    return { kind: 'skip', reason: `unsupported_event_type:${eventType}`, recentMessages: [] };
  }

  const msgValue = body.payload?.value;
  if (!msgValue || msgValue.user_id === undefined || msgValue.user_id === null || !msgValue.chat_id) {
    return { kind: 'skip', reason: 'missing_chat_or_user_id', recentMessages: [] };
  }

  const msgType = typeof msgValue.type === 'string' ? msgValue.type.trim().toLowerCase() : '';
  const authorId =
    msgValue.author_id !== undefined && msgValue.author_id !== null ? String(msgValue.author_id).trim() : '';
  if (msgType === 'system' || authorId === '0') {
    return { kind: 'skip', reason: 'system_message', recentMessages: [] };
  }

  const avitoUserId = String(msgValue.user_id).trim();
  const chatId = String(msgValue.chat_id).trim();
  const rawText =
    typeof msgValue.content?.text === 'string'
      ? msgValue.content.text
      : typeof msgValue.content?.link?.text === 'string'
      ? msgValue.content.link.text
      : '';
  const messageText = rawText.trim();
  const recentMessages = Array.isArray(body.recent_messages)
    ? body.recent_messages
        .map((m) => ({
          sender: (m?.sender === 'master' ? 'master' : 'client') as 'client' | 'master',
          text: typeof m?.text === 'string' ? m.text.trim() : '',
        }))
        .filter((m) => m.text.length > 0)
    : [];

  const direction =
    typeof (msgValue as { direction?: unknown }).direction === 'string'
      ? String((msgValue as { direction?: unknown }).direction).trim().toLowerCase()
      : '';

  return {
    kind: 'message',
    avitoUserId,
    chatId,
    authorId,
    messageText,
    isOutgoingFromMaster: (Boolean(authorId) && authorId === avitoUserId) || direction === 'out',
    recentMessages,
  };
}

export function isAvitoMessengerPaywallText(text: string | null | undefined): boolean {
  const clean = String(text || '').trim().toLowerCase();
  if (!clean) return false;
  return (
    clean.includes('перейдите на подписку с api мессенджера') ||
    clean.includes('подписку с api мессенджера')
  );
}

export function shouldSendAvitoAutoReply(
  mode: AvitoIntegrationMode | string | null | undefined,
  accessToken: string | null | undefined,
  autoReplyText: string | null | undefined
): boolean {
  if (mode !== 'auto_busy' && mode !== 'manual_phrase') return false;
  if (!accessToken || !accessToken.trim()) return false;
  if (!autoReplyText || !autoReplyText.trim()) return false;
  return true;
}

export interface AvitoIntegrationCandidate {
  id?: string;
  masterId: string;
  avitoUserId?: string | null;
  mode: AvitoIntegrationMode;
  triggerPhrase: string;
  autoReplyText: string;
  isActive: boolean;
  hasAccessToken?: boolean;
  updatedAt?: string;
}

export function selectAvitoIntegrationForEvent<T extends AvitoIntegrationCandidate>(
  candidates: T[],
  event: { isOutgoingFromMaster: boolean; messageText: string }
): { selected: T | null; reason?: string } {
  const active = candidates.filter((c) => c.isActive && c.mode !== 'off');
  if (active.length === 0) {
    return { selected: null, reason: 'integration_inactive_or_not_found' };
  }

  const matching = active.filter((c) => {
    if (c.mode === 'manual_phrase') {
      return event.isOutgoingFromMaster && matchesAvitoTriggerPhrase(event.messageText, c.triggerPhrase);
    }
    if (c.mode === 'auto_busy') {
      return !event.isOutgoingFromMaster;
    }
    return false;
  });

  if (matching.length === 0) {
    const hasManual = active.some((c) => c.mode === 'manual_phrase');
    const hasAutoBusy = active.some((c) => c.mode === 'auto_busy');
    if (hasManual && !hasAutoBusy) {
      return { selected: null, reason: 'trigger_phrase_not_matched' };
    }
    if (hasAutoBusy && !hasManual && event.isOutgoingFromMaster) {
      return { selected: null, reason: 'outgoing_message_ignored_in_auto_busy' };
    }
    return { selected: null, reason: 'trigger_phrase_not_matched' };
  }

  const sorted = [...matching].sort((a, b) => {
    const tokenDiff = Number(Boolean(b.hasAccessToken)) - Number(Boolean(a.hasAccessToken));
    if (tokenDiff !== 0) return tokenDiff;
    const timeA = a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0;
    const timeB = b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0;
    return timeB - timeA;
  });

  return { selected: sorted[0] };
}

export function resolveAvitoWebhookUrlPreference(params: {
  explicitWebhookUrl?: string;
  webhookSecret?: string;
  supabaseUrl?: string;
  appOrigin?: string;
  preferAppOrigin?: boolean;
}): string | null {
  const explicit = (params.explicitWebhookUrl || '').trim();
  if (explicit) return explicit;

  const secret = (params.webhookSecret || '').trim();
  if (!secret) return null;

  const supabaseUrl = (params.supabaseUrl || '').trim().replace(/\/$/, '');
  const hasValidSupabase = Boolean(supabaseUrl) && !supabaseUrl.includes('your-project-ref');

  const origin = (params.appOrigin || '').trim().replace(/\/$/, '');
  const isPublicHttps =
    origin.startsWith('https://') && !origin.includes('ais-dev-') && !origin.includes('localhost');

  if (params.preferAppOrigin && isPublicHttps) {
    return `${origin}/api/avito/webhook?secret=${encodeURIComponent(secret)}`;
  }

  if (hasValidSupabase) {
    return `${supabaseUrl}/functions/v1/avito-webhook-handler?secret=${encodeURIComponent(secret)}`;
  }

  return isPublicHttps ? `${origin}/api/avito/webhook?secret=${encodeURIComponent(secret)}` : null;
}

export interface AvitoGeminiWebhookResult extends AvitoParsedOrderResult {
  client_phone?: string;
  client_name?: string;
}

export function normalizeAvitoWebhookGeminiOrder(
  parsed: AvitoGeminiWebhookResult,
  priceList: PriceItem[]
): {
  city: string;
  items: OrderWorkItem[];
  totalPrice: number;
  districtStreet: string;
  fullAddressPhone: string;
  clientPhone: string;
  clientName: string;
  description: string;
  isUrgent: boolean;
} {
  const baseNormalized = normalizeAvitoParsedOrder(parsed, priceList);
  const explicitPhone = typeof parsed.client_phone === 'string' ? parsed.client_phone.trim() : '';
  const phoneMatch = (parsed.full_address_phone ?? '').match(/(\+?\d[\d\s\-()]{8,}\d)/);
  const resolvedPhone = explicitPhone || (phoneMatch ? phoneMatch[1].trim() : '');
  const resolvedName = typeof parsed.client_name === 'string' ? parsed.client_name.trim() : '';

  return {
    city: baseNormalized.city,
    items: baseNormalized.items,
    totalPrice: baseNormalized.totalPrice,
    districtStreet: String(parsed.district_street || 'Район уточняется').trim(),
    fullAddressPhone: String(parsed.full_address_phone || resolvedPhone || 'Уточнить в Авито').trim(),
    clientPhone: resolvedPhone,
    clientName: resolvedName,
    description: String(parsed.problem_summary || 'Заявка с Авито').trim(),
    isUrgent: Boolean(parsed.is_urgent),
  };
}

export function buildAvitoOAuthAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  scopes?: string;
}): string {
  const defaultScopes = 'messenger:read,messenger:write';
  const rawInput = params.scopes === undefined ? defaultScopes : params.scopes.trim();
  const normalizedScopes =
    rawInput.toLowerCase() === 'none' || rawInput === ''
      ? ''
      : rawInput
          .split(/[\s,]+/)
          .map((s) => s.trim().replace(/[^a-zA-Z0-9_.:-]/g, ''))
          .filter(Boolean)
          .join(',');

  const queryParts = [
    `response_type=code`,
    `client_id=${encodeURIComponent(params.clientId.trim())}`,
    ...(normalizedScopes ? [`scope=${normalizedScopes}`] : []),
    `redirect_uri=${encodeURIComponent(params.redirectUri.trim())}`,
    `state=${encodeURIComponent(params.state.trim())}`,
  ];
  return `https://avito.ru/oauth?${queryParts.join('&')}`;
}

export interface AvitoOAuthStatePayload {
  n: string;
  m: string;
  o: string;
  exp: number;
}

export function isSafeAvitoReturnOrigin(origin: string): boolean {
  const trimmed = origin.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return Boolean(parsed.hostname);
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function encodeAvitoOAuthStatePayload(payload: AvitoOAuthStatePayload): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeAvitoOAuthStatePayload(state: string): {
  payloadB64: string;
  sigApp: string;
  sigWh: string;
  payload: AvitoOAuthStatePayload;
} | null {
  const parts = state.trim().split('.');
  if (parts.length !== 3) return null;
  const [payloadB64, sigApp, sigWh] = parts;
  if (!payloadB64 || !sigApp) return null;
  try {
    const padded = payloadB64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((payloadB64.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<AvitoOAuthStatePayload>;
    if (
      typeof parsed.n !== 'string' ||
      typeof parsed.m !== 'string' ||
      typeof parsed.o !== 'string' ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp)
    ) {
      return null;
    }
    return {
      payloadB64,
      sigApp,
      sigWh: sigWh || '',
      payload: {
        n: parsed.n,
        m: parsed.m,
        o: parsed.o,
        exp: parsed.exp,
      },
    };
  } catch {
    return null;
  }
}

export const MAX_ORDER_PHOTOS = 8;

export function parseOrderPhotoList(
  rawPhotoUrl?: string | null,
  explicitUrls?: string[] | null
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (val: unknown) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  if (Array.isArray(explicitUrls)) {
    for (const url of explicitUrls) {
      pushUnique(url);
      if (result.length >= MAX_ORDER_PHOTOS) return result;
    }
  }

  const raw = typeof rawPhotoUrl === 'string' ? rawPhotoUrl.trim() : '';
  if (raw) {
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            pushUnique(item);
            if (result.length >= MAX_ORDER_PHOTOS) return result;
          }
          return result;
        }
      } catch {
        // Fallback to treating raw string as a single URL
      }
    }
    pushUnique(raw);
  }

  return result.slice(0, MAX_ORDER_PHOTOS);
}

export function serializeOrderPhotoList(
  urls?: string[] | null,
  fallbackSingleUrl?: string | null
): string | null {
  const list = parseOrderPhotoList(fallbackSingleUrl, urls);
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  return JSON.stringify(list);
}

export function getOrderPhotos(order: Pick<Order, 'photoUrl' | 'photoUrls'>): string[] {
  return parseOrderPhotoList(order.photoUrl, order.photoUrls);
}

export function extractSupabaseStoragePathFromUrl(
  photoUrl: string,
  bucket = 'order-photos'
): string | null {
  const trimmed = photoUrl.trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;
  const escapedBucket = bucket.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const markerRegex = new RegExp(
    `/storage/v1/object/(?:public|sign|authenticated)/${escapedBucket}/([^?#]+)`
  );
  const match = trimmed.match(markerRegex);
  if (!match || !match[1]) return null;
  try {
    return decodeURIComponent(match[1]).replace(/^\/+/, '');
  } catch {
    return match[1].replace(/^\/+/, '');
  }
}

export function collectOrderPhotoStoragePaths(
  order: Pick<Order, 'photoUrl' | 'photoUrls' | 'afterPhotoUrl'>,
  extraUrls: Array<string | null | undefined> = [],
  bucket = 'order-photos'
): string[] {
  const allUrls = [
    ...getOrderPhotos(order),
    order.afterPhotoUrl,
    ...extraUrls,
  ];
  const paths = new Set<string>();
  for (const url of allUrls) {
    if (!url) continue;
    const path = extractSupabaseStoragePathFromUrl(url, bucket);
    if (path) paths.add(path);
  }
  return Array.from(paths);
}

export function normalizeAdminAccessLevel(value?: string | null): AdminAccessLevel {
  return value === 'superadmin' ? 'superadmin' : 'moderator';
}

export function normalizePhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `7${digits}`;
  }
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    return `7${digits.slice(1)}`;
  }
  return digits;
}

export function getClientOrders(
  orders: Order[],
  clientPhone: string,
  clientId?: string
): Order[] {
  const phoneDigits = normalizePhoneDigits(clientPhone);
  const hasValidPhone = phoneDigits.length >= 10;
  const cleanClientId = clientId?.trim();
  if (!hasValidPhone && !cleanClientId) {
    return [];
  }
  return orders.filter((o) => {
    if (o.deletedAt) return false;
    if (cleanClientId && o.clientId && o.clientId === cleanClientId) {
      return true;
    }
    if (hasValidPhone && normalizePhoneDigits(o.clientPhone) === phoneDigits) {
      return true;
    }
    return false;
  });
}

export function validateNewAdminInput(
  input: { fullName: string; phone: string; email?: string; city?: string },
  existingAdmins: AdminMember[]
):
  | { ok: true; fullName: string; phone: string; email?: string; city: string }
  | { ok: false; error: string } {
  const cleanName = input.fullName.trim();
  const cleanPhone = input.phone.trim();
  const cleanEmail = (input.email ?? '').trim().toLowerCase();
  const cleanCity = normalizeCity(input.city);

  if (cleanName.length < 3) {
    return { ok: false, error: 'Введите ФИО администратора (минимум 3 символа)' };
  }

  const digits = normalizePhoneDigits(cleanPhone);
  if (digits.length < 10) {
    return { ok: false, error: 'Укажите корректный номер телефона' };
  }

  if (cleanEmail.length > 0) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Укажите корректный email администратора' };
    }
    const duplicateEmail = existingAdmins.find(
      (a) => a.email?.trim().toLowerCase() === cleanEmail
    );
    if (duplicateEmail) {
      return {
        ok: false,
        error: `Администратор с этим email уже назначен (${duplicateEmail.fullName})`,
      };
    }
  }

  const duplicate = existingAdmins.find((a) => normalizePhoneDigits(a.phone) === digits);
  if (duplicate) {
    return {
      ok: false,
      error: `Администратор с этим телефоном уже назначен (${duplicate.fullName})`,
    };
  }

  return {
    ok: true,
    fullName: cleanName,
    phone: cleanPhone,
    email: cleanEmail || undefined,
    city: cleanCity,
  };
}

export function canRevokeOrDowngradeAdmin(
  admins: AdminMember[],
  targetId: string,
  action: 'revoke' | 'downgrade'
): { allowed: boolean; reason?: string } {
  const target = admins.find((a) => a.id === targetId);
  if (!target) {
    return { allowed: false, reason: 'Администратор не найден' };
  }

  if (target.accessLevel !== 'superadmin') {
    return { allowed: true };
  }

  const remainingSuperadmins = admins.filter(
    (a) => a.id !== targetId && a.accessLevel === 'superadmin'
  );
  if (remainingSuperadmins.length === 0) {
    return {
      allowed: false,
      reason:
        action === 'revoke'
          ? 'Нельзя снять права с единственного Главного администратора. Сначала назначьте другого Главного администратора.'
          : 'Нельзя понизить единственного Главного администратора. Сначала назначьте другого Главного администратора.',
    };
  }

  return { allowed: true };
}

export const PRIMARY_SUPERADMIN_EMAIL = 'uchinserg@gmail.com';

export function isAdminProfile(
  master: Pick<Master, 'id' | 'email' | 'isAdmin'> | undefined,
  admins: AdminMember[]
): boolean {
  if (!master) return false;
  const emailLower = master.email?.trim().toLowerCase();
  return Boolean(
    master.isAdmin ||
      emailLower === PRIMARY_SUPERADMIN_EMAIL ||
      admins.some((a) => a.id === master.id)
  );
}

export function pickDefaultMasterId(masters: Master[], admins: AdminMember[]): string {
  const regularMaster = masters.find((m) => !isAdminProfile(m, admins));
  return regularMaster?.id ?? '';
}

export function canUserSeeAdminButton(params: {
  role: UserRole;
  activeMaster?: Master;
  admins: AdminMember[];
  isAdminAuthenticated: boolean;
}): boolean {
  if (params.isAdminAuthenticated) {
    return true;
  }
  if (params.role === 'client') {
    return false;
  }
  return isAdminProfile(params.activeMaster, params.admins);
}

export function authenticateAdminByEmail(
  emailInput: string,
  admins: AdminMember[],
  masters: Master[]
):
  | { ok: true; email: string; matchedAdmin?: AdminMember; matchedMaster?: Master }
  | { ok: false; error: string } {
  const clean = emailInput.trim().toLowerCase();
  if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { ok: false, error: 'Введите корректный адрес электронной почты' };
  }

  const matchedAdmin = admins.find((a) => a.email?.trim().toLowerCase() === clean);
  const matchedMaster = masters.find(
    (m) =>
      m.email?.trim().toLowerCase() === clean &&
      (Boolean(m.isAdmin) ||
        clean === PRIMARY_SUPERADMIN_EMAIL ||
        admins.some((a) => a.id === m.id))
  );

  if (clean !== PRIMARY_SUPERADMIN_EMAIL && !matchedAdmin && !matchedMaster) {
    return { ok: false, error: 'Указанный email не зарегистрирован как администратор' };
  }

  const resolvedMaster =
    matchedMaster ??
    (clean === PRIMARY_SUPERADMIN_EMAIL
      ? masters.find((m) => m.email?.trim().toLowerCase() === clean || m.isAdmin)
      : matchedAdmin
      ? masters.find((m) => m.id === matchedAdmin.id)
      : undefined);

  const resolvedAdmin =
    matchedAdmin ??
    (clean === PRIMARY_SUPERADMIN_EMAIL
      ? admins.find((a) => a.email?.trim().toLowerCase() === clean || a.accessLevel === 'superadmin')
      : undefined);

  return {
    ok: true,
    email: clean,
    matchedAdmin: resolvedAdmin,
    matchedMaster: resolvedMaster,
  };
}

export type AppLoginResult =
  | {
      ok: true;
      accountType: 'master' | 'admin' | 'client';
      isAdmin: boolean;
      master?: Master;
      admin?: AdminMember;
      clientPhone?: string;
      clientCity?: string;
      clientName?: string;
    }
  | {
      ok: false;
      error: string;
    };

export function authenticateAppUser(
  identifierInput: string,
  masters: Master[],
  admins: AdminMember[],
  orders: Order[] = []
): AppLoginResult {
  const clean = identifierInput.trim();
  if (!clean) {
    return { ok: false, error: 'Введите email или номер телефона для входа' };
  }

  if (clean.includes('@')) {
    const cleanEmail = clean.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, error: 'Укажите корректный email или номер телефона' };
    }

    let matchedMaster = masters.find(
      (m) => m.email?.trim().toLowerCase() === cleanEmail
    );
    let matchedAdmin = admins.find(
      (a) => a.email?.trim().toLowerCase() === cleanEmail
    );

    if (cleanEmail === PRIMARY_SUPERADMIN_EMAIL) {
      matchedMaster =
        matchedMaster ??
        masters.find((m) => m.isAdmin || m.inviteCode.toUpperCase() === 'UCHIN-77');
      matchedAdmin =
        matchedAdmin ??
        admins.find((a) => a.accessLevel === 'superadmin');
    }

    if (matchedMaster) {
      const hasAdmin =
        isAdminProfile(matchedMaster, admins) ||
        Boolean(matchedAdmin) ||
        cleanEmail === PRIMARY_SUPERADMIN_EMAIL;
      const resolvedAdmin =
        matchedAdmin ??
        (hasAdmin
          ? admins.find((a) => a.id === matchedMaster!.id) ??
            (cleanEmail === PRIMARY_SUPERADMIN_EMAIL
              ? admins.find((a) => a.accessLevel === 'superadmin')
              : undefined)
          : undefined);
      return {
        ok: true,
        accountType: 'master',
        isAdmin: hasAdmin,
        master: matchedMaster,
        admin: resolvedAdmin,
      };
    }

    if (matchedAdmin) {
      const linkedMaster = masters.find((m) => m.id === matchedAdmin.id);
      return {
        ok: true,
        accountType: linkedMaster ? 'master' : 'admin',
        isAdmin: true,
        master: linkedMaster,
        admin: matchedAdmin,
      };
    }

    return {
      ok: false,
      error: 'Пользователь с таким email не найден. Проверьте адрес или перейдите во вкладку «Регистрация».',
    };
  }

  const digits = normalizePhoneDigits(clean);
  if (digits.length < 10) {
    return {
      ok: false,
      error: 'Введите корректный номер телефона (минимум 10 цифр) или email',
    };
  }

  const matchedMaster = masters.find((m) => normalizePhoneDigits(m.phone) === digits);
  const matchedAdmin = admins.find((a) => normalizePhoneDigits(a.phone) === digits);

  if (matchedMaster || matchedAdmin) {
    const resolvedMaster =
      matchedMaster ??
      (matchedAdmin ? masters.find((m) => m.id === matchedAdmin.id) : undefined);
    const masterIsAdmin = isAdminProfile(resolvedMaster, admins);
    const hasAdmin = Boolean(matchedAdmin || masterIsAdmin);
    const resolvedAdmin =
      matchedAdmin ??
      (resolvedMaster && hasAdmin
        ? admins.find((a) => a.id === resolvedMaster.id)
        : undefined);
    return {
      ok: true,
      accountType: resolvedMaster ? 'master' : 'admin',
      isAdmin: hasAdmin,
      master: resolvedMaster,
      admin: resolvedAdmin,
    };
  }

  const matchedClientOrder = orders.find(
    (o) => !o.deletedAt && normalizePhoneDigits(o.clientPhone) === digits
  );
  if (matchedClientOrder) {
    return {
      ok: true,
      accountType: 'client',
      isAdmin: false,
      clientPhone: matchedClientOrder.clientPhone,
      clientCity: normalizeCity(matchedClientOrder.city),
      clientName: matchedClientOrder.clientName,
    };
  }

  return {
    ok: false,
    error: 'Аккаунт с таким номером телефона не найден. Проверьте номер или зарегистрируйтесь.',
  };
}

export const DEMO_MASTER_SEED_IDS = ['m-2', 'm-3', 'm-4', 'm-5'] as const;
export const DEMO_MASTER_INVITE_CODES = ['VOLK-42', 'MOROZ-19', 'NOVIK-88', 'KAZAN-16'] as const;
export const DEMO_MASTER_PHONES = [
  '+7 (926) 715-38-20',
  '+7 (903) 612-84-55',
  '+7 (985) 390-12-67',
  '+7 (917) 842-55-19',
] as const;
export const DEMO_CLIENT_PHONE = '+7 (910) 451-22-18';
export const DEMO_ORDER_SEED_IDS = ['o-101', 'o-102', 'o-103', 'o-104', 'o-105', 'o-106', 'o-107'] as const;
export const DEMO_ORDER_NUMBERS = [
  'СБ-2401',
  'СБ-2402',
  'СБ-2403',
  'СБ-2404',
  'СБ-2398',
  'СБ-2391',
  'СБ-2405',
] as const;
export const DEMO_TRANSACTION_SEED_IDS = ['tx-1', 'tx-2', 'tx-3', 'tx-4', 'tx-5', 'tx-6'] as const;
export const DEMO_RECEIPT_SEED_IDS = ['rcpt-1'] as const;
export const DEMO_AVITO_USER_IDS = ['avito-294810', 'avito-510422'] as const;
export const DEMO_SUPERADMIN_TELEGRAM_CHAT_ID = '492817401';

export interface DemoCleanupSummary {
  masters: number;
  orders: number;
  transactions: number;
  receipts: number;
  integrations: number;
}

export function clearDemoDataFromSnapshot<
  T extends {
    masters: Master[];
    admins: AdminMember[];
    orders: Order[];
    trashedOrders?: Order[];
    transactions: Transaction[];
    paymentReceipts: PaymentReceiptSubmission[];
    notifications: AppNotification[];
    integrations: MasterIntegration[];
  },
>(snapshot: T): { snapshot: T; removed: DemoCleanupSummary } {
  const demoPhoneSet = new Set(DEMO_MASTER_PHONES.map((p) => normalizePhoneDigits(p)));
  const demoInviteSet = new Set<string>(DEMO_MASTER_INVITE_CODES);
  const demoMasterSeedIdSet = new Set<string>(DEMO_MASTER_SEED_IDS);
  const demoOrderSeedIdSet = new Set<string>(DEMO_ORDER_SEED_IDS);
  const demoOrderNumberSet = new Set<string>(DEMO_ORDER_NUMBERS);
  const demoTxSeedIdSet = new Set<string>(DEMO_TRANSACTION_SEED_IDS);
  const demoReceiptSeedIdSet = new Set<string>(DEMO_RECEIPT_SEED_IDS);
  const demoAvitoIdSet = new Set<string>(DEMO_AVITO_USER_IDS);

  const removedMasterIds = new Set<string>();
  const keptMastersRaw = snapshot.masters.filter((m) => {
    const isAdmin = isAdminProfile(m, snapshot.admins);
    const isDemoMaster =
      !isAdmin &&
      (demoMasterSeedIdSet.has(m.id) ||
        demoInviteSet.has(m.inviteCode.toUpperCase()) ||
        demoPhoneSet.has(normalizePhoneDigits(m.phone)));
    if (isDemoMaster) {
      removedMasterIds.add(m.id);
      return false;
    }
    return true;
  });

  const removedOrderIds = new Set<string>();
  const filterDemoOrder = (o: Order): boolean => {
    const isDemoOrder =
      demoOrderSeedIdSet.has(o.id) ||
      demoOrderNumberSet.has(o.number) ||
      (o.senderMasterId ? removedMasterIds.has(o.senderMasterId) : false) ||
      (o.assignedMasterId ? removedMasterIds.has(o.assignedMasterId) : false);
    if (isDemoOrder) {
      removedOrderIds.add(o.id);
      return false;
    }
    return true;
  };
  const keptOrders = snapshot.orders.filter(filterDemoOrder);
  const keptTrashedOrders = Array.isArray(snapshot.trashedOrders)
    ? snapshot.trashedOrders.filter(filterDemoOrder)
    : undefined;

  const keptTransactions = snapshot.transactions.filter((tx) => {
    const isDemoTx =
      demoTxSeedIdSet.has(tx.id) ||
      removedMasterIds.has(tx.masterId) ||
      (tx.orderId ? removedOrderIds.has(tx.orderId) : false) ||
      (tx.orderNumber ? demoOrderNumberSet.has(tx.orderNumber) || tx.orderNumber === 'СБ-2380' || tx.orderNumber === 'СБ-2374' || tx.orderNumber === 'СБ-2362' : false);
    return !isDemoTx;
  });

  const keptReceipts = snapshot.paymentReceipts.filter((r) => {
    const isDemoReceipt = demoReceiptSeedIdSet.has(r.id) || removedMasterIds.has(r.masterId);
    return !isDemoReceipt;
  });

  const keptNotifications = snapshot.notifications.filter((n) => {
    const isDemoNotif =
      (n.targetMasterId ? removedMasterIds.has(n.targetMasterId) : false) ||
      (n.orderId ? removedOrderIds.has(n.orderId) : false);
    return !isDemoNotif;
  });

  const keptIntegrations = snapshot.integrations.filter((integ) => {
    const isDemoInteg =
      removedMasterIds.has(integ.masterId) ||
      (integ.avitoUserId ? demoAvitoIdSet.has(integ.avitoUserId) : false);
    return !isDemoInteg;
  });

  const keptMasters = keptMastersRaw.map((m) => {
    const isPrimarySuperadmin =
      m.email?.trim().toLowerCase() === PRIMARY_SUPERADMIN_EMAIL ||
      m.inviteCode.toUpperCase() === 'UCHIN-77' ||
      m.id === 'm-1';
    if (!isPrimarySuperadmin) return m;

    const hasRemainingOrders = keptOrders.some(
      (o) => o.assignedMasterId === m.id || o.senderMasterId === m.id
    );
    const hasRemainingTx = keptTransactions.some((tx) => tx.masterId === m.id);
    const clearFakeTelegram = m.telegramChatId === DEMO_SUPERADMIN_TELEGRAM_CHAT_ID;

    if (!hasRemainingOrders && !hasRemainingTx) {
      return {
        ...m,
        rating: 0,
        ratingScore: 0,
        xp: 0,
        league: 'novice' as const,
        reviewsCount: 0,
        rating_count: 0,
        completedOrders: 0,
        earnedFromReferrals: 0,
        receivableBalance: 0,
        debtBalance: 0,
        oldestUnpaidDebtAt: undefined,
        isBlocked: false,
        unconfirmedCancellations: 0,
        needsAdminReview: false,
        telegramChatId: clearFakeTelegram ? undefined : m.telegramChatId,
        telegramUsername: clearFakeTelegram ? undefined : m.telegramUsername,
        telegramNotificationsEnabled: clearFakeTelegram ? false : m.telegramNotificationsEnabled,
      };
    }

    return clearFakeTelegram
      ? {
          ...m,
          telegramChatId: undefined,
          telegramUsername: undefined,
          telegramNotificationsEnabled: false,
        }
      : m;
  });

  return {
    snapshot: {
      ...snapshot,
      masters: keptMasters,
      orders: keptOrders,
      ...(keptTrashedOrders !== undefined ? { trashedOrders: keptTrashedOrders } : {}),
      transactions: keptTransactions,
      paymentReceipts: keptReceipts,
      notifications: keptNotifications,
      integrations: keptIntegrations,
    },
    removed: {
      masters: snapshot.masters.length - keptMasters.length,
      orders:
        snapshot.orders.length -
        keptOrders.length +
        ((snapshot.trashedOrders?.length ?? 0) - (keptTrashedOrders?.length ?? 0)),
      transactions: snapshot.transactions.length - keptTransactions.length,
      receipts: snapshot.paymentReceipts.length - keptReceipts.length,
      integrations: snapshot.integrations.length - keptIntegrations.length,
    },
  };
}

export interface CityOrderSummary {
  city: string;
  totalCount: number;
  emergencyCount: number;
  totalBudget: number;
}

export function summarizeOrdersByCity(orders: Order[]): CityOrderSummary[] {
  const buckets = new Map<string, CityOrderSummary>();
  for (const order of orders) {
    const cityName = normalizeCity(order.city);
    const key = cityName.toLowerCase().replace(/ё/g, 'е');
    const existing = buckets.get(key);
    if (existing) {
      existing.totalCount += 1;
      if (order.urgency === 'emergency') {
        existing.emergencyCount += 1;
      }
      existing.totalBudget += Math.max(0, Math.round(order.totalPrice));
    } else {
      buckets.set(key, {
        city: cityName,
        totalCount: 1,
        emergencyCount: order.urgency === 'emergency' ? 1 : 0,
        totalBudget: Math.max(0, Math.round(order.totalPrice)),
      });
    }
  }
  return Array.from(buckets.values()).sort((a, b) => {
    if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
    if (b.emergencyCount !== a.emergencyCount) return b.emergencyCount - a.emergencyCount;
    return a.city.localeCompare(b.city, 'ru');
  });
}

function stripApartmentFragments(raw: string): string {
  return raw
    .replace(/,?\s*(?:кв\.?|оф\.?|квартира|подъезд|эт\.?)\s*[0-9а-яА-Яa-zA-Z-]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildOrderGeocodeCacheKey(
  input: Pick<Order, 'city' | 'district' | 'street'>
): string {
  const city = normalizeCity(input.city).toLowerCase().replace(/ё/g, 'е');
  const district = stripApartmentFragments(input.district || '')
    .toLowerCase()
    .replace(/ё/g, 'е');
  const street = stripApartmentFragments(input.street || '')
    .toLowerCase()
    .replace(/ё/g, 'е');
  return `${city}|${district}|${street}`;
}

export function buildCityGeocodeQuery(city?: string | null): string {
  return `г. ${normalizeCity(city)}, Россия`;
}

export function buildOrderGeocodeQuery(
  input: Pick<Order, 'city' | 'district' | 'street'>
): string {
  const city = normalizeCity(input.city);
  const cleanDistrict = stripApartmentFragments(input.district || '');
  const cleanStreet = stripApartmentFragments(input.street || '');
  const usableDistrict =
    cleanDistrict &&
    !/уточняет/i.test(cleanDistrict)
      ? cleanDistrict
      : '';
  const usableStreet =
    cleanStreet &&
    !/уточняет/i.test(cleanStreet)
      ? cleanStreet
      : '';

  const parts = [`г. ${city}`, usableDistrict, usableStreet, 'Россия'].filter(Boolean);
  return parts.join(', ');
}

export function deconflictMarkerPositions<
  T extends { id: string; lat: number; lng: number },
>(items: T[]): Array<T & { displayLat: number; displayLng: number }> {
  const occupied: Array<{ lat: number; lng: number }> = [];
  return items.map((item) => {
    let lat = item.lat;
    let lng = item.lng;
    const collisionIndex = occupied.filter(
      (pt) => Math.abs(pt.lat - lat) < 0.00025 && Math.abs(pt.lng - lng) < 0.00035
    ).length;

    if (collisionIndex > 0) {
      const ring = Math.floor((collisionIndex - 1) / 6) + 1;
      const angle = ((collisionIndex - 1) % 6) * (Math.PI / 3) + ring * 0.35;
      const radiusLat = 0.0011 * ring;
      const radiusLng = 0.0017 * ring;
      lat = Number((lat + Math.sin(angle) * radiusLat).toFixed(6));
      lng = Number((lng + Math.cos(angle) * radiusLng).toFixed(6));
    }

    occupied.push({ lat: item.lat, lng: item.lng });
    return {
      ...item,
      displayLat: lat,
      displayLng: lng,
    };
  });
}

export function isQuotaExceededPayload(status: number, body: unknown): boolean {
  if (status === 429) return true;
  if (!body || typeof body !== 'object') return false;
  const obj = body as {
    status?: unknown;
    error?: { status?: unknown; code?: unknown; message?: unknown } | string;
    error_message?: unknown;
  };
  if (obj.status === 'OVER_QUERY_LIMIT' || obj.status === 'RESOURCE_EXHAUSTED') {
    return true;
  }
  if (typeof obj.error === 'object' && obj.error !== null) {
    if (obj.error.status === 'RESOURCE_EXHAUSTED' || obj.error.code === 429) {
      return true;
    }
    if (
      typeof obj.error.message === 'string' &&
      /quota|rate\s*limit|resource_exhausted/i.test(obj.error.message)
    ) {
      return true;
    }
  }
  if (typeof obj.error_message === 'string' && /quota|over_query_limit/i.test(obj.error_message)) {
    return true;
  }
  return false;
}

export const ROLE_CONFIRMED_STORAGE_KEY = 'santehbirzha_role_confirmed_v1';

export type InitialRoleSource = 'admin_url' | 'role_param' | 'autostart' | 'saved' | 'onboarding';

export interface InitialEntryDecision {
  role: UserRole;
  needsRoleSelection: boolean;
  source: InitialRoleSource;
}

export function parseRoleQueryParam(search: string): 'client' | 'master' | null {
  try {
    const params = new URLSearchParams(search);
    const raw = (params.get('role') || params.get('emailRole') || '').trim().toLowerCase();
    if (raw === 'client' || raw === 'customer' || raw === 'zakazchik') {
      return 'client';
    }
    if (raw === 'master' || raw === 'plumber') {
      return 'master';
    }
    return null;
  } catch {
    return null;
  }
}

export const REF_CODE_STORAGE_KEY = 'santeh_ref_code';

export function normalizeReferralCode(raw: string | null | undefined): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function parseRefQueryParam(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const code = normalizeReferralCode(params.get('ref'));
    return code.length > 0 ? code : null;
  } catch {
    return null;
  }
}

export function generateClientInviteCode(
  existingCodes?: Iterable<string | null | undefined>,
  randomFn: () => number = Math.random
): string {
  const taken = new Set<string>();
  if (existingCodes) {
    for (const raw of existingCodes) {
      const clean = normalizeReferralCode(raw);
      if (clean) taken.add(clean);
    }
  }
  for (let i = 0; i < 40; i += 1) {
    const digits = 1000 + Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * 9000);
    const candidate = `CL-${digits}`;
    if (!taken.has(candidate)) return candidate;
  }
  const fallback = `CL-${Date.now().toString().slice(-4)}${Math.floor(randomFn() * 10)}`;
  return fallback;
}

export function computeDeterministicClientInviteCode(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  if (!digits) return '';
  let hash = 2166136261;
  for (let i = 0; i < digits.length; i += 1) {
    hash ^= digits.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const num = 1000 + (Math.abs(hash >>> 0) % 9000);
  return `CL-${num}`;
}

export function buildClientReferralUrl(origin: string, inviteCode?: string): string {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '') || 'https://santehbirzha.ai.studio';
  const cleanCode = normalizeReferralCode(inviteCode);
  return cleanCode
    ? `${cleanOrigin}/?role=client&ref=${encodeURIComponent(cleanCode)}`
    : `${cleanOrigin}/?role=client`;
}

export function buildMasterReferralUrl(origin: string, inviteCode?: string): string {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '') || 'https://santehbirzha.ai.studio';
  const cleanCode = normalizeReferralCode(inviteCode);
  return cleanCode
    ? `${cleanOrigin}/?role=master&ref=${encodeURIComponent(cleanCode)}`
    : `${cleanOrigin}/?role=master`;
}

export function maskReferralPhone(phone: string | null | undefined): string {
  const digits = normalizePhoneDigits(String(phone ?? ''));
  if (digits.length === 11 && digits.startsWith('7')) {
    return `+7 (***) ***-${digits.slice(7, 9)}-${digits.slice(9, 11)}`;
  }
  if (digits.length >= 4) {
    return `***-${digits.slice(-4, -2)}-${digits.slice(-2)}`;
  }
  return 'Телефон скрыт';
}

export function isSelfReferralAttempt(
  inviter: Pick<Master, 'id' | 'inviteCode' | 'email' | 'phone'>,
  candidate: { id?: string; email?: string; phone?: string; inviteCode?: string }
): boolean {
  if (candidate.id && inviter.id && candidate.id === inviter.id) {
    return true;
  }
  const inviterCode = normalizeReferralCode(inviter.inviteCode);
  const candidateCode = normalizeReferralCode(candidate.inviteCode);
  if (inviterCode && candidateCode && inviterCode === candidateCode) {
    return true;
  }
  const inviterEmail = (inviter.email ?? '').trim().toLowerCase();
  const candidateEmail = (candidate.email ?? '').trim().toLowerCase();
  if (inviterEmail && candidateEmail && inviterEmail === candidateEmail) {
    return true;
  }
  const inviterDigits = normalizePhoneDigits(inviter.phone);
  const candidateDigits = normalizePhoneDigits(candidate.phone ?? '');
  if (inviterDigits.length >= 10 && candidateDigits.length >= 10 && inviterDigits === candidateDigits) {
    return true;
  }
  return false;
}

export function resolveReferralInviter(
  masters: Master[],
  refCode: string | null | undefined,
  candidate?: { id?: string; email?: string; phone?: string; inviteCode?: string },
  clientPayoutProfiles?: ClientPayoutProfile[]
): Master | null {
  const cleanCode = normalizeReferralCode(refCode);
  if (!cleanCode) return null;
  const inviter = masters.find((m) => normalizeReferralCode(m.inviteCode) === cleanCode);
  if (inviter) {
    if (candidate && isSelfReferralAttempt(inviter, candidate)) {
      return null;
    }
    return inviter;
  }
  const matchedClient = clientPayoutProfiles?.find(
    (cp) => normalizeReferralCode(cp.invite_code) === cleanCode
  );
  if (matchedClient) {
    const clientPhoneDigits = normalizePhoneDigits(matchedClient.clientPhone);
    const candidateDigits = normalizePhoneDigits(candidate?.phone ?? '');
    if (clientPhoneDigits.length >= 10 && candidateDigits.length >= 10 && clientPhoneDigits === candidateDigits) {
      return null;
    }
    return {
      id: matchedClient.id || matchedClient.clientKey,
      fullName: matchedClient.clientName || matchedClient.clientPhone,
      email: undefined,
      phone: matchedClient.clientPhone,
      city: DEFAULT_CITY,
      rating: 5,
      ratingScore: 100,
      reviewsCount: 0,
      rating_count: 0,
      xp: 0,
      league: 'novice',
      boosters: [],
      xp_history: [],
      completedOrders: 0,
      verifiedByInvite: false,
      inviteCode: matchedClient.invite_code || cleanCode,
      earnedFromReferrals: 0,
      receivableBalance: 0,
      debtBalance: 0,
      isBlocked: false,
      unconfirmedCancellations: 0,
      needsAdminReview: false,
      telegramNotificationsEnabled: false,
      joinedAt: new Date().toISOString(),
    } as Master;
  }
  return null;
}

export function isAutostartQueryParam(search: string): boolean {
  try {
    const params = new URLSearchParams(search);
    return params.get('autostart') === '1';
  } catch {
    return false;
  }
}

export function parseFirebaseEmailLinkUrl(rawUrl: string): {
  isEmailLink: boolean;
  oobCode: string;
  roleHint: 'client' | 'master' | null;
} {
  try {
    const base = /^https?:\/\//i.test(rawUrl)
      ? new URL(rawUrl)
      : new URL(rawUrl.startsWith('?') ? `https://example.invalid/${rawUrl}` : `https://example.invalid/?${rawUrl}`);
    const mode = (base.searchParams.get('mode') || '').trim();
    const oobCode = (base.searchParams.get('oobCode') || '').trim();
    const directRole = parseRoleQueryParam(base.search);
    let continueRole: 'client' | 'master' | null = null;
    const continueUrl = base.searchParams.get('continueUrl');
    if (continueUrl) {
      try {
        continueRole = parseRoleQueryParam(new URL(continueUrl).search);
      } catch {
        continueRole = null;
      }
    }
    const isEmailLink =
      oobCode.length >= 6 && (mode === '' || mode === 'signIn' || mode === 'emailSignIn');
    return {
      isEmailLink,
      oobCode,
      roleHint: directRole || continueRole,
    };
  } catch {
    return { isEmailLink: false, oobCode: '', roleHint: null };
  }
}

export function resolveInitialEntryState(input: {
  search: string;
  pathname: string;
  savedConfirmedRole: UserRole | null;
  isAdminAuthenticated: boolean;
}): InitialEntryDecision {
  let isAdminUrl = input.pathname === '/admin';
  try {
    const params = new URLSearchParams(input.search);
    if (params.get('admin') === '1') {
      isAdminUrl = true;
    }
  } catch {
    // ignore
  }

  if (isAdminUrl) {
    return {
      role: 'admin',
      needsRoleSelection: false,
      source: 'admin_url',
    };
  }

  const emailLinkInfo = parseFirebaseEmailLinkUrl(input.search);
  const paramRole = parseRoleQueryParam(input.search);
  if (paramRole) {
    return {
      role: paramRole,
      needsRoleSelection: false,
      source: 'role_param',
    };
  }

  if (emailLinkInfo.isEmailLink) {
    const fallbackRole: UserRole =
      emailLinkInfo.roleHint ??
      (input.savedConfirmedRole && input.savedConfirmedRole !== 'admin'
        ? input.savedConfirmedRole
        : 'client');
    return {
      role: fallbackRole,
      needsRoleSelection: false,
      source: 'role_param',
    };
  }

  if (isAutostartQueryParam(input.search)) {
    const fallbackRole =
      input.savedConfirmedRole &&
      (input.savedConfirmedRole !== 'admin' || input.isAdminAuthenticated)
        ? input.savedConfirmedRole
        : 'master';
    return {
      role: fallbackRole,
      needsRoleSelection: false,
      source: 'autostart',
    };
  }

  if (input.savedConfirmedRole) {
    if (input.savedConfirmedRole === 'admin' && !input.isAdminAuthenticated) {
      return {
        role: 'master',
        needsRoleSelection: false,
        source: 'saved',
      };
    }
    return {
      role: input.savedConfirmedRole,
      needsRoleSelection: false,
      source: 'saved',
    };
  }

  return {
    role: 'client',
    needsRoleSelection: true,
    source: 'onboarding',
  };
}

export const CLIENT_AUTH_STORAGE_KEY = 'santehbirzha_client_auth_v1';
export const MASTER_AUTH_STORAGE_KEY = 'santehbirzha_master_auth_v1';

export function resolvePortalAuthRequired(input: {
  role: UserRole;
  isClientAuthenticated: boolean;
  isMasterAuthenticated: boolean;
}): boolean {
  if (input.role === 'client') {
    return !input.isClientAuthenticated;
  }
  if (input.role === 'master') {
    return !input.isMasterAuthenticated;
  }
  return false;
}

export function shouldShowMasterAuthGate(input: {
  isMasterAuthenticated: boolean;
  hasActiveMaster: boolean;
}): boolean {
  return !input.isMasterAuthenticated || !input.hasActiveMaster;
}

export const COOKIE_NOTICE_STORAGE_KEY = 'santehbirzha_cookie_notice_v1';
export const PDN_CONSENTS_STORAGE_KEY = 'santehbirzha_pdn_consents_v1';

export const LEGAL_OPERATOR_INFO = {
  serviceName: 'СантехБиржа',
  lawTitle: 'Федеральный закон от 27.07.2006 № 152-ФЗ «О персональных данных»',
  contactEmail: PRIMARY_SUPERADMIN_EMAIL,
  policyVersion: '1.0 (актуально для 152-ФЗ)',
} as const;

export type PersonalDataConsentContext =
  | 'client_auth'
  | 'client_order'
  | 'master_register';

export function validatePersonalDataConsent(
  accepted: boolean,
  context: PersonalDataConsentContext = 'client_auth'
): { ok: true } | { ok: false; error: string } {
  if (accepted) {
    return { ok: true };
  }
  switch (context) {
    case 'master_register':
      return {
        ok: false,
        error:
          'Для регистрации мастера необходимо подтвердить согласие на обработку персональных данных (152-ФЗ).',
      };
    case 'client_order':
      return {
        ok: false,
        error:
          'Подтвердите согласие на обработку и передачу контактов и адреса заявки назначенному мастеру (152-ФЗ).',
      };
    case 'client_auth':
    default:
      return {
        ok: false,
        error:
          'Для входа и регистрации необходимо подтвердить согласие на обработку персональных данных (152-ФЗ).',
      };
  }
}

export function validateLeadTransferConsent(
  accepted: boolean
): { ok: true } | { ok: false; error: string } {
  if (accepted) {
    return { ok: true };
  }
  return {
    ok: false,
    error:
      'Подтвердите наличие согласия клиента на передачу его телефона, адреса и фото партнёру биржи (152-ФЗ).',
  };
}

export function parseCookieConsentRecord(raw: string | null): {
  accepted: boolean;
  acceptedAt?: string;
} {
  if (!raw || !raw.trim()) {
    return { accepted: false };
  }
  const trimmed = raw.trim();
  if (trimmed === 'true' || trimmed === 'accepted') {
    return { accepted: true };
  }
  try {
    const parsed = JSON.parse(trimmed) as { accepted?: unknown; acceptedAt?: unknown };
    if (parsed && parsed.accepted === true) {
      return {
        accepted: true,
        acceptedAt: typeof parsed.acceptedAt === 'string' ? parsed.acceptedAt : undefined,
      };
    }
  } catch {
    // ignore malformed storage value
  }
  return { accepted: false };
}

export function serializeCookieConsentRecord(
  nowIso: string = new Date().toISOString()
): string {
  return JSON.stringify({
    accepted: true,
    acceptedAt: nowIso,
    version: LEGAL_OPERATOR_INFO.policyVersion,
  });
}

export const FIREBASE_EMAIL_LINK_STORAGE_KEY = 'santehbirzha_fb_email_link_v1';

export function buildLocalDataKeysToClear(): string[] {
  return [
    ROLE_CONFIRMED_STORAGE_KEY,
    CLIENT_AUTH_STORAGE_KEY,
    MASTER_AUTH_STORAGE_KEY,
    COOKIE_NOTICE_STORAGE_KEY,
    PDN_CONSENTS_STORAGE_KEY,
    FIREBASE_EMAIL_LINK_STORAGE_KEY,
    REF_CODE_STORAGE_KEY,
    'santehbirzha_prefs_v3',
    'santeh_admin_auth',
    'santeh_admin_email',
    'santehbirzha_geocode_cache_v1',
  ];
}

export interface GoogleUserClaimsInput {
  uid?: string;
  email?: string | null;
  emailVerified?: boolean;
  displayName?: string | null;
  phoneNumber?: string | null;
}

export interface NormalizedGoogleClaims {
  email: string;
  displayName: string;
  phone: string;
}

export interface GoogleAuthCompletionInput {
  fullName?: string;
  phone?: string;
  city?: string;
  inviteCode?: string;
}

export type GoogleAuthFlowResult =
  | {
      ok: true;
      status: 'authenticated';
      accountType: 'client' | 'master' | 'admin';
      isAdmin: boolean;
      master?: Master;
      admin?: AdminMember;
      clientPhone?: string;
      clientCity?: string;
      clientName?: string;
      email?: string;
      isNewRegistration?: boolean;
      referralAttributed?: boolean;
      updatedMasters?: Master[];
      newTransactions?: Transaction[];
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
    }
  | {
      ok: false;
      error: string;
    };

export function normalizeGoogleUserClaims(
  input: GoogleUserClaimsInput
): { ok: true; claims: NormalizedGoogleClaims } | { ok: false; error: string } {
  const email = String(input.email || '')
    .trim()
    .toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return {
      ok: false,
      error: 'Google-аккаунт не передал корректный адрес электронной почты.',
    };
  }
  if (input.emailVerified === false) {
    return {
      ok: false,
      error: 'Подтвердите email в вашем Google-аккаунте перед входом.',
    };
  }

  const rawName = String(input.displayName || '').trim();
  const emailFallbackName = email.split('@')[0]?.replace(/[._-]+/g, ' ').trim() || 'Пользователь';
  const displayName = rawName.length >= 2 ? rawName : emailFallbackName;

  const rawPhone = String(input.phoneNumber || '').trim();
  const phoneDigits = normalizePhoneDigits(rawPhone);
  const phone = phoneDigits.length >= 10 ? rawPhone : '';

  return {
    ok: true,
    claims: {
      email,
      displayName,
      phone,
    },
  };
}

export interface PendingFirebaseEmailContext {
  email: string;
  maskedEmail?: string;
  initiatedPhone?: string;
  role: 'client' | 'master';
  mode: 'login' | 'register';
  completion?: GoogleAuthCompletionInput;
  createdAt: string;
}

export function isValidEmailAddress(email: string): boolean {
  const clean = String(email || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

export function maskEmailAddress(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  if (!isValidEmailAddress(clean)) return '';
  const atIdx = clean.indexOf('@');
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (local.length <= 1) return `${local}***@${domain}`;
  if (local.length === 2) return `${local[0]}***@${domain}`;
  return `${local[0]}***${local[local.length - 1]}@${domain}`;
}

export function findProfileEmailByPhone(params: {
  phone: string;
  role: 'client' | 'master';
  masters: Master[];
  admins: AdminMember[];
  clientProfiles?: Array<{ fullName: string; email: string; phone: string; city: string }>;
}):
  | { ok: true; email: string; maskedEmail: string }
  | { ok: false; reason: 'invalid_phone' | 'not_found' | 'no_email'; error: string } {
  const digits = normalizePhoneDigits(params.phone);
  if (digits.length < 10) {
    return {
      ok: false,
      reason: 'invalid_phone',
      error: 'Введите корректный номер телефона (минимум 10 цифр).',
    };
  }

  const matchedMaster = params.masters.find((m) => normalizePhoneDigits(m.phone) === digits);
  const matchedAdmin = params.admins.find((a) => normalizePhoneDigits(a.phone) === digits);
  const matchedClient = params.clientProfiles?.find(
    (c) => normalizePhoneDigits(c.phone) === digits
  );

  const orderedCandidates =
    params.role === 'master'
      ? [matchedMaster?.email, matchedAdmin?.email, matchedClient?.email]
      : [matchedClient?.email, matchedMaster?.email, matchedAdmin?.email];

  const foundProfile = Boolean(matchedMaster || matchedAdmin || matchedClient);
  if (!foundProfile) {
    return {
      ok: false,
      reason: 'not_found',
      error: 'Аккаунт с таким номером телефона не найден. Проверьте номер или зарегистрируйтесь.',
    };
  }

  const validEmail = orderedCandidates
    .map((e) => String(e || '').trim().toLowerCase())
    .find((e) => isValidEmailAddress(e));

  if (!validEmail) {
    return {
      ok: false,
      reason: 'no_email',
      error:
        'К этому номеру телефона ещё не привязана электронная почта. Войдите через Google или зарегистрируйтесь по Email.',
    };
  }

  return {
    ok: true,
    email: validEmail,
    maskedEmail: maskEmailAddress(validEmail),
  };
}

export function serializePendingFirebaseEmailContext(
  ctx: PendingFirebaseEmailContext
): string {
  return JSON.stringify({
    email: ctx.email.trim().toLowerCase(),
    maskedEmail: ctx.maskedEmail?.trim().toLowerCase() || undefined,
    initiatedPhone: ctx.initiatedPhone?.trim() || undefined,
    role: ctx.role,
    mode: ctx.mode,
    completion: ctx.completion,
    createdAt: ctx.createdAt,
  });
}

export function parsePendingFirebaseEmailContext(
  raw: string | null
): PendingFirebaseEmailContext | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingFirebaseEmailContext>;
    if (!parsed || typeof parsed !== 'object') return null;
    const email = String(parsed.email || '').trim().toLowerCase();
    const maskedEmail =
      typeof parsed.maskedEmail === 'string' && parsed.maskedEmail.trim()
        ? parsed.maskedEmail.trim().toLowerCase()
        : undefined;
    if (!isValidEmailAddress(email) && !maskedEmail) return null;
    const role = parsed.role === 'client' || parsed.role === 'master' ? parsed.role : null;
    const mode = parsed.mode === 'login' || parsed.mode === 'register' ? parsed.mode : 'login';
    if (!role) return null;
    return {
      email: isValidEmailAddress(email) ? email : '',
      maskedEmail,
      initiatedPhone:
        typeof parsed.initiatedPhone === 'string' && parsed.initiatedPhone.trim()
          ? parsed.initiatedPhone.trim()
          : undefined,
      role,
      mode,
      completion: parsed.completion,
      createdAt:
        typeof parsed.createdAt === 'string' && parsed.createdAt
          ? parsed.createdAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function normalizeFirebaseEmailLinkInput(
  rawInput: string,
  originUrl: string,
  firebaseApiKey?: string
): { ok: true; link: string; oobCode: string } | { ok: false; error: string } {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Перейдите по ссылке из письма или вставьте ссылку / код подтверждения (oobCode).',
    };
  }

  let cleanOrigin = 'https://localhost';
  try {
    cleanOrigin = new URL(originUrl).origin;
  } catch {
    cleanOrigin = 'https://localhost';
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'Недопустимая схема ссылки подтверждения.' };
      }
      let oobCode = (parsed.searchParams.get('oobCode') || '').trim();
      const nestedLink = parsed.searchParams.get('link') || parsed.searchParams.get('continueUrl');
      if (!oobCode && nestedLink) {
        try {
          oobCode = (new URL(nestedLink).searchParams.get('oobCode') || '').trim();
        } catch {
          // ignore malformed nested URL
        }
      }
      if (!oobCode || oobCode.length < 6) {
        return {
          ok: false,
          error: 'В ссылке отсутствует код подтверждения (oobCode). Скопируйте полную ссылку из письма.',
        };
      }
      const mode = parsed.searchParams.get('mode');
      if (mode && mode !== 'signIn' && mode !== 'emailSignIn') {
        return {
          ok: false,
          error: 'Ссылка не предназначена для входа по электронной почте.',
        };
      }
      const apiKeyParam = parsed.searchParams.get('apiKey') || firebaseApiKey || '';
      const normalized = new URL(cleanOrigin);
      normalized.searchParams.set('mode', 'signIn');
      normalized.searchParams.set('oobCode', oobCode);
      if (apiKeyParam) {
        normalized.searchParams.set('apiKey', apiKeyParam);
      }
      const tenantId = parsed.searchParams.get('tenantId');
      if (tenantId) {
        normalized.searchParams.set('tenantId', tenantId);
      }
      return { ok: true, link: normalized.toString(), oobCode };
    } catch {
      return {
        ok: false,
        error: 'Не удалось разобрать ссылку из письма. Проверьте, что она скопирована полностью.',
      };
    }
  }

  let candidateCode = trimmed;
  if (candidateCode.includes('oobCode=')) {
    const queryLike = candidateCode.includes('?') ? candidateCode.split('?')[1] : candidateCode;
    const params = new URLSearchParams(queryLike);
    candidateCode = (params.get('oobCode') || '').trim();
  }

  if (!/^[A-Za-z0-9._-]{6,512}$/.test(candidateCode)) {
    return {
      ok: false,
      error: 'Укажите корректный код подтверждения (oobCode) или полную ссылку из письма Firebase.',
    };
  }

  const normalized = new URL(cleanOrigin);
  normalized.searchParams.set('mode', 'signIn');
  normalized.searchParams.set('oobCode', candidateCode);
  if (firebaseApiKey) {
    normalized.searchParams.set('apiKey', firebaseApiKey);
  }
  return { ok: true, link: normalized.toString(), oobCode: candidateCode };
}

export function mapFirebaseAuthError(
  codeOrMessage: string,
  channel: 'google' | 'email_link' = 'google'
): string {
  const raw = String(codeOrMessage || '').trim();
  const lower = raw.toLowerCase().replace(/_/g, '-');
  if (
    lower.includes('invalid-action-code') ||
    lower.includes('expired-action-code') ||
    lower.includes('invalid-oob-code') ||
    lower.includes('expired-oob-code')
  ) {
    return 'Ссылка или код подтверждения устарели или уже использованы. Запросите новое письмо.';
  }
  if (lower.includes('invalid-email')) {
    return 'Укажите корректный адрес электронной почты.';
  }
  if (lower.includes('missing-email')) {
    return 'Введите тот же email, на который вы запрашивали письмо.';
  }
  if (
    lower.includes('quota-exceeded') ||
    lower.includes('too-many-requests') ||
    lower.includes('too-many-attempts')
  ) {
    return 'Превышен лимит отправки писем Firebase. Подождите немного и повторите попытку.';
  }
  if (
    lower.includes('invalid-continue-uri') ||
    lower.includes('missing-continue-uri') ||
    lower.includes('unauthorized-continue-uri')
  ) {
    return 'Домен возврата для письма ещё не разрешён в Firebase Authentication → Settings → Authorized domains.';
  }
  if (lower.includes('popup-closed-by-user')) {
    return 'Вы закрыли окно входа Google. Нажмите кнопку ещё раз, чтобы продолжить.';
  }
  if (lower.includes('cancelled-popup-request')) {
    return 'Предыдущий запрос входа Google отменён. Попробуйте ещё раз.';
  }
  if (lower.includes('popup-blocked')) {
    return 'Браузер заблокировал всплывающее окно Google. Разрешите всплывающие окна для сайта и повторите.';
  }
  if (lower.includes('unauthorized-domain')) {
    return 'Текущий домен ещё не добавлен в Firebase Authentication → Settings → Authorized domains.';
  }
  if (lower.includes('operation-not-allowed') || lower.includes('admin-only-operation')) {
    return channel === 'email_link'
      ? 'Вход по ссылке/коду на email не включён в Firebase Authentication → Sign-in method (Email/Password → Email link).'
      : 'Вход через Google ещё не включён в Firebase Authentication → Sign-in method.';
  }
  if (lower.includes('network-request-failed')) {
    return channel === 'email_link'
      ? 'Не удалось подключиться к серверу Firebase. Проверьте интернет-соединение.'
      : 'Не удалось подключиться к Google. Проверьте интернет-соединение.';
  }
  if (lower.includes('account-exists-with-different-credential')) {
    return 'Аккаунт с этим email уже привязан к другому способу входа.';
  }
  return raw || (channel === 'email_link' ? 'Не удалось выполнить вход по электронной почте.' : 'Не удалось выполнить вход через Google.');
}

export function mapFirebaseGoogleAuthError(codeOrMessage: string): string {
  return mapFirebaseAuthError(codeOrMessage, 'google');
}

export function resolveLocalGoogleAuth(params: {
  role: 'client' | 'master';
  claims: GoogleUserClaimsInput;
  masters: Master[];
  admins: AdminMember[];
  clientProfiles?: Array<{ fullName: string; email: string; phone: string; city: string }>;
  completion?: GoogleAuthCompletionInput;
  refCode?: string;
}): GoogleAuthFlowResult {
  const normalized = normalizeGoogleUserClaims(params.claims);
  if (!normalized.ok) {
    return normalized;
  }
  const { email, displayName, phone: googlePhone } = normalized.claims;
  const isPrimarySuperadmin = email === PRIMARY_SUPERADMIN_EMAIL;
  const existingClientProfile = params.clientProfiles?.find(
    (c) => c.email.trim().toLowerCase() === email
  );

  if (params.role === 'master') {
    const matchedMaster = params.masters.find(
      (m) => m.email?.trim().toLowerCase() === email
    );
    const matchedAdmin =
      params.admins.find((a) => a.email?.trim().toLowerCase() === email) ??
      (isPrimarySuperadmin
        ? params.admins.find(
            (a) => a.accessLevel === 'superadmin' || a.email?.toLowerCase() === PRIMARY_SUPERADMIN_EMAIL
          )
        : undefined);

    if (matchedMaster || matchedAdmin) {
      const resolvedAdmin = matchedMaster ? isAdminProfile(matchedMaster, params.admins) : true;
      return {
        ok: true,
        status: 'authenticated',
        accountType: matchedMaster ? 'master' : 'admin',
        isAdmin: resolvedAdmin,
        master: matchedMaster,
        admin: matchedAdmin,
        email,
        isNewRegistration: false,
        referralAttributed: false,
      };
    }

    const prefillPhone = googlePhone || existingClientProfile?.phone || '';
    const prefillCity = existingClientProfile?.city ? normalizeCity(existingClientProfile.city) : '';

    if (!params.completion) {
      return {
        ok: true,
        status: 'needs_completion',
        role: 'master',
        prefill: {
          fullName: displayName,
          email,
          phone: prefillPhone,
          city: prefillCity,
        },
      };
    }

    const reg = registerMasterWithOptionalInvite(params.masters, {
      fullName: params.completion.fullName?.trim() || displayName,
      phone: params.completion.phone?.trim() || prefillPhone,
      email,
      city: params.completion.city?.trim() || prefillCity || DEFAULT_CITY,
      inviteCode: params.completion.inviteCode,
      refCode: params.refCode,
    });
    if (!reg.ok) {
      return reg;
    }

    const adminFlag = isPrimarySuperadmin || isAdminProfile(reg.newMaster, params.admins);
    return {
      ok: true,
      status: 'authenticated',
      accountType: 'master',
      isAdmin: adminFlag,
      master: reg.newMaster,
      email,
      isNewRegistration: true,
      referralAttributed: Boolean(reg.newMaster.invited_by_master_id),
      updatedMasters: reg.updatedMasters,
      newTransactions: reg.transactions,
    };
  }

  // Client role via Google / Email Link
  const completionPhoneDigits = normalizePhoneDigits(params.completion?.phone || '');
  const existingPhoneDigits = existingClientProfile
    ? normalizePhoneDigits(existingClientProfile.phone)
    : '';
  if (
    existingClientProfile &&
    existingPhoneDigits.length >= 10 &&
    (!params.completion ||
      completionPhoneDigits.length < 10 ||
      completionPhoneDigits === existingPhoneDigits)
  ) {
    return {
      ok: true,
      status: 'authenticated',
      accountType: 'client',
      isAdmin: false,
      clientPhone: existingClientProfile.phone,
      clientCity: normalizeCity(existingClientProfile.city),
      clientName: existingClientProfile.fullName,
      email,
      isNewRegistration: false,
      referralAttributed: false,
    };
  }

  const masterOrAdminWithEmail =
    params.masters.find((m) => m.email?.trim().toLowerCase() === email) ??
    params.admins.find((a) => a.email?.trim().toLowerCase() === email);

  if (masterOrAdminWithEmail && normalizePhoneDigits(masterOrAdminWithEmail.phone).length >= 10 && !params.completion) {
    return {
      ok: true,
      status: 'authenticated',
      accountType: 'client',
      isAdmin: false,
      clientPhone: masterOrAdminWithEmail.phone,
      clientCity: normalizeCity(masterOrAdminWithEmail.city),
      clientName: masterOrAdminWithEmail.fullName,
      email,
      isNewRegistration: false,
      referralAttributed: false,
    };
  }

  const candidatePhone = params.completion?.phone?.trim() || googlePhone;
  const candidateName = params.completion?.fullName?.trim() || displayName;
  const prefillClientCity = existingClientProfile?.city
    ? normalizeCity(existingClientProfile.city)
    : '';
  const candidateCity = params.completion?.city
    ? normalizeCity(params.completion.city)
    : prefillClientCity || DEFAULT_CITY;

  if (!params.completion && normalizePhoneDigits(candidatePhone).length < 10) {
    return {
      ok: true,
      status: 'needs_completion',
      role: 'client',
      prefill: {
        fullName: candidateName,
        email,
        phone: candidatePhone,
        city: prefillClientCity,
      },
    };
  }

  if (candidateName.length < 2) {
    return { ok: false, error: 'Укажите ваше имя (минимум 2 символа)' };
  }
  const candidatePhoneDigits = normalizePhoneDigits(candidatePhone);
  if (candidatePhoneDigits.length < 10) {
    return { ok: false, error: 'Укажите корректный номер телефона (минимум 10 цифр)' };
  }

  const duplicateClientByPhone = params.clientProfiles?.some(
    (c) => normalizePhoneDigits(c.phone) === candidatePhoneDigits
  );
  const inviter =
    !existingClientProfile && !duplicateClientByPhone
      ? resolveReferralInviter(
          params.masters,
          params.completion?.inviteCode || params.refCode,
          { email, phone: candidatePhone }
        )
      : null;

  const updatedMasters = inviter
    ? params.masters.map((m) =>
        m.id === inviter.id
          ? applyMasterXpEvent(
              { ...m, invited_clients_count: (m.invited_clients_count ?? 0) + 1 },
              {
                delta: 5,
                reason: `Клиент ${candidateName} зарегистрировался по вашей ссылке`,
                category: 'invite_registered',
              }
            ).updatedMaster
          : m
      )
    : undefined;

  return {
    ok: true,
    status: 'authenticated',
    accountType: 'client',
    isAdmin: false,
    clientPhone: candidatePhone,
    clientCity: candidateCity,
    clientName: candidateName,
    email,
    isNewRegistration: !existingClientProfile && !duplicateClientByPhone,
    referralAttributed: Boolean(inviter),
    updatedMasters,
  };
}

export const ORDER_AUTO_DELETE_MIN_DAYS = 1;
export const ORDER_AUTO_DELETE_MAX_DAYS = 365;
export const ORDER_TRASH_DEFAULT_RETENTION_DAYS = 30;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export type OrderAutoDeleteSettingsSlice = Pick<
  GlobalSettings,
  | 'urgentOrderAutoDeleteEnabled'
  | 'urgentOrderAutoDeleteDays'
  | 'plannedOrderAutoDeleteEnabled'
  | 'plannedOrderAutoDeleteDays'
  | 'orderTrashAutoDeleteEnabled'
  | 'orderTrashRetentionDays'
>;

export function clampAutoDeleteDays(value: unknown, fallback = 7): number {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback)
      ? Math.min(ORDER_AUTO_DELETE_MAX_DAYS, Math.max(ORDER_AUTO_DELETE_MIN_DAYS, Math.round(fallback)))
      : 7;
  if (typeof value === 'string' && value.trim() === '') {
    return safeFallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return safeFallback;
  }
  return Math.min(ORDER_AUTO_DELETE_MAX_DAYS, Math.max(ORDER_AUTO_DELETE_MIN_DAYS, Math.round(num)));
}

export function normalizeOrderAutoDeleteSettings(
  patch: Partial<GlobalSettings>,
  base: Partial<OrderAutoDeleteSettingsSlice> = {}
): OrderAutoDeleteSettingsSlice {
  const baseUrgentDays = clampAutoDeleteDays(base.urgentOrderAutoDeleteDays ?? 7, 7);
  const basePlannedDays = clampAutoDeleteDays(base.plannedOrderAutoDeleteDays ?? 14, 14);
  const baseTrashDays = clampAutoDeleteDays(
    base.orderTrashRetentionDays ?? ORDER_TRASH_DEFAULT_RETENTION_DAYS,
    ORDER_TRASH_DEFAULT_RETENTION_DAYS
  );

  return {
    urgentOrderAutoDeleteEnabled:
      typeof patch.urgentOrderAutoDeleteEnabled === 'boolean'
        ? patch.urgentOrderAutoDeleteEnabled
        : Boolean(base.urgentOrderAutoDeleteEnabled ?? false),
    urgentOrderAutoDeleteDays:
      patch.urgentOrderAutoDeleteDays !== undefined
        ? clampAutoDeleteDays(patch.urgentOrderAutoDeleteDays, baseUrgentDays)
        : baseUrgentDays,
    plannedOrderAutoDeleteEnabled:
      typeof patch.plannedOrderAutoDeleteEnabled === 'boolean'
        ? patch.plannedOrderAutoDeleteEnabled
        : Boolean(base.plannedOrderAutoDeleteEnabled ?? false),
    plannedOrderAutoDeleteDays:
      patch.plannedOrderAutoDeleteDays !== undefined
        ? clampAutoDeleteDays(patch.plannedOrderAutoDeleteDays, basePlannedDays)
        : basePlannedDays,
    orderTrashAutoDeleteEnabled:
      typeof patch.orderTrashAutoDeleteEnabled === 'boolean'
        ? patch.orderTrashAutoDeleteEnabled
        : typeof base.orderTrashAutoDeleteEnabled === 'boolean'
        ? base.orderTrashAutoDeleteEnabled
        : true,
    orderTrashRetentionDays:
      patch.orderTrashRetentionDays !== undefined
        ? clampAutoDeleteDays(patch.orderTrashRetentionDays, baseTrashDays)
        : baseTrashDays,
  };
}

function resolveOrderExpirationAnchorMs(
  order: Pick<Order, 'createdAt' | 'restoredAt'>
): number | null {
  const createdMs = Date.parse(order.createdAt);
  const restoredMs = order.restoredAt ? Date.parse(order.restoredAt) : NaN;
  if (Number.isFinite(restoredMs) && (!Number.isFinite(createdMs) || restoredMs > createdMs)) {
    return restoredMs;
  }
  return Number.isFinite(createdMs) ? createdMs : null;
}

export function isOrderExpiredForAutoDelete(
  order: Pick<Order, 'urgency' | 'createdAt' | 'restoredAt' | 'deletedAt'>,
  settings: Partial<OrderAutoDeleteSettingsSlice>,
  nowMs = Date.now()
): boolean {
  if (order.deletedAt) {
    return false;
  }
  const isUrgent = order.urgency === 'emergency';
  const enabled = isUrgent
    ? Boolean(settings.urgentOrderAutoDeleteEnabled)
    : Boolean(settings.plannedOrderAutoDeleteEnabled);
  if (!enabled) {
    return false;
  }
  const days = clampAutoDeleteDays(
    isUrgent ? settings.urgentOrderAutoDeleteDays : settings.plannedOrderAutoDeleteDays,
    isUrgent ? 7 : 14
  );
  const anchorMs = resolveOrderExpirationAnchorMs(order);
  if (anchorMs === null) {
    return false;
  }
  return nowMs - anchorMs >= days * ONE_DAY_MS;
}

export function partitionOrdersByAutoDelete<
  T extends Pick<Order, 'id' | 'urgency' | 'createdAt' | 'restoredAt' | 'deletedAt'>,
>(
  ordersList: T[],
  settings: Partial<OrderAutoDeleteSettingsSlice>,
  nowMs = Date.now()
): {
  kept: T[];
  expired: T[];
  expiredUrgentCount: number;
  expiredPlannedCount: number;
} {
  const kept: T[] = [];
  const expired: T[] = [];
  let expiredUrgentCount = 0;
  let expiredPlannedCount = 0;

  for (const order of ordersList) {
    if (order.deletedAt) {
      continue;
    }
    if (isOrderExpiredForAutoDelete(order, settings, nowMs)) {
      expired.push(order);
      if (order.urgency === 'emergency') expiredUrgentCount += 1;
      else expiredPlannedCount += 1;
    } else {
      kept.push(order);
    }
  }

  return { kept, expired, expiredUrgentCount, expiredPlannedCount };
}

export function getOrderAutoDeleteCountdownLabel(
  order: Pick<Order, 'urgency' | 'createdAt' | 'restoredAt' | 'deletedAt'>,
  settings: Partial<OrderAutoDeleteSettingsSlice>,
  nowMs = Date.now()
): string | null {
  if (order.deletedAt) {
    return null;
  }
  const isUrgent = order.urgency === 'emergency';
  const enabled = isUrgent
    ? Boolean(settings.urgentOrderAutoDeleteEnabled)
    : Boolean(settings.plannedOrderAutoDeleteEnabled);
  if (!enabled) {
    return null;
  }
  const days = clampAutoDeleteDays(
    isUrgent ? settings.urgentOrderAutoDeleteDays : settings.plannedOrderAutoDeleteDays,
    isUrgent ? 7 : 14
  );
  const anchorMs = resolveOrderExpirationAnchorMs(order);
  if (anchorMs === null) {
    return null;
  }
  const remainingMs = anchorMs + days * ONE_DAY_MS - nowMs;
  if (remainingMs <= 0) {
    return 'Срок истёк — в корзину';
  }
  if (remainingMs < ONE_DAY_MS) {
    return 'В корзину < 1 дн.';
  }
  const remainingDays = Math.ceil(remainingMs / ONE_DAY_MS);
  return `В корзину через ${remainingDays} дн.`;
}

export function isTrashedOrderExpiredForPermanentDelete(
  order: Pick<Order, 'deletedAt'>,
  settings: Partial<OrderAutoDeleteSettingsSlice>,
  nowMs = Date.now()
): boolean {
  if (!settings.orderTrashAutoDeleteEnabled || !order.deletedAt) {
    return false;
  }
  const deletedMs = Date.parse(order.deletedAt);
  if (!Number.isFinite(deletedMs)) {
    return false;
  }
  const retentionDays = clampAutoDeleteDays(
    settings.orderTrashRetentionDays ?? ORDER_TRASH_DEFAULT_RETENTION_DAYS,
    ORDER_TRASH_DEFAULT_RETENTION_DAYS
  );
  return nowMs - deletedMs >= retentionDays * ONE_DAY_MS;
}

export function partitionTrashedOrdersByRetention<
  T extends Pick<Order, 'id' | 'deletedAt'>,
>(
  trashedOrdersList: T[],
  settings: Partial<OrderAutoDeleteSettingsSlice>,
  nowMs = Date.now()
): {
  kept: T[];
  expired: T[];
} {
  const kept: T[] = [];
  const expired: T[] = [];

  for (const order of trashedOrdersList) {
    if (!order.deletedAt) continue;
    if (isTrashedOrderExpiredForPermanentDelete(order, settings, nowMs)) {
      expired.push(order);
    } else {
      kept.push(order);
    }
  }

  return { kept, expired };
}

export function getTrashedOrderCountdownLabel(
  order: Pick<Order, 'deletedAt'>,
  settings: Partial<OrderAutoDeleteSettingsSlice>,
  nowMs = Date.now()
): string {
  if (!settings.orderTrashAutoDeleteEnabled) {
    return 'Хранится в корзине без автоочистки';
  }
  if (!order.deletedAt) {
    return 'В корзине';
  }
  const deletedMs = Date.parse(order.deletedAt);
  if (!Number.isFinite(deletedMs)) {
    return 'В корзине';
  }
  const retentionDays = clampAutoDeleteDays(
    settings.orderTrashRetentionDays ?? ORDER_TRASH_DEFAULT_RETENTION_DAYS,
    ORDER_TRASH_DEFAULT_RETENTION_DAYS
  );
  const remainingMs = deletedMs + retentionDays * ONE_DAY_MS - nowMs;
  if (remainingMs <= 0) {
    return 'Срок хранения истёк — к окончательному удалению';
  }
  if (remainingMs < ONE_DAY_MS) {
    return 'Окончательное удаление < 1 дн.';
  }
  const remainingDays = Math.ceil(remainingMs / ONE_DAY_MS);
  return `Окончательное удаление через ${remainingDays} дн.`;
}

export const RUSSIAN_SBP_BANKS: string[] = [
  'Сбербанк',
  'Т-Банк (Тинькофф)',
  'ВТБ',
  'Альфа-Банк',
  'Газпромбанк',
  'Райффайзенбанк',
  'Ozon Банк',
  'Яндекс Банк',
  'Совкомбанк',
  'ПСБ (Промсвязьбанк)',
  'МТС Банк',
  'Россельхозбанк',
  'Другой банк (СБП)',
];

export interface P2pCreditorDebtItem {
  creditorId: string;
  creditorName: string;
  creditorPhone: string;
  creditorTelegramUsername?: string;
  creditorSbpPhone: string;
  creditorSbpBankName?: string;
  amount: number;
  orderNumbers: string[];
  orderIds: string[];
  transactionIds: string[];
}

export interface MasterSettlementBreakdown {
  platformFeeDebt: number;
  unallocatedDebt: number;
  totalPlatformDue: number;
  platformTxIds: string[];
  p2pDebtsByCreditor: P2pCreditorDebtItem[];
  totalP2pDue: number;
}

export function computeMasterSettlementBreakdown(
  master: Master,
  orders: Order[],
  masters: Master[],
  transactions: Transaction[]
): MasterSettlementBreakdown {
  const unpaidMine = transactions.filter(
    (tx) => tx.masterId === master.id && tx.status !== 'paid'
  );

  let platformFeeDebt = 0;
  const platformTxIds: string[] = [];

  const creditorBuckets = new Map<
    string,
    {
      amount: number;
      orderNumbers: Set<string>;
      orderIds: Set<string>;
      transactionIds: string[];
    }
  >();

  for (const tx of unpaidMine) {
    const safeAmount = Math.max(0, Math.round(tx.amount));
    if (safeAmount <= 0) continue;

    if (tx.type === 'platform_fee') {
      platformFeeDebt += safeAmount;
      platformTxIds.push(tx.id);
      continue;
    }

    if (tx.type === 'p2p_debt') {
      let resolvedCreditorId = tx.creditorMasterId;
      if (!resolvedCreditorId && (tx.orderId || tx.orderNumber)) {
        const matchedOrder = orders.find(
          (o) =>
            (tx.orderId && o.id === tx.orderId) ||
            (tx.orderNumber && o.number === tx.orderNumber)
        );
        if (matchedOrder?.senderMasterId) {
          resolvedCreditorId = matchedOrder.senderMasterId;
        }
      }
      const bucketKey = resolvedCreditorId || 'unknown';
      const existing = creditorBuckets.get(bucketKey) ?? {
        amount: 0,
        orderNumbers: new Set<string>(),
        orderIds: new Set<string>(),
        transactionIds: [],
      };
      existing.amount += safeAmount;
      if (tx.orderNumber) existing.orderNumbers.add(tx.orderNumber);
      if (tx.orderId) existing.orderIds.add(tx.orderId);
      existing.transactionIds.push(tx.id);
      creditorBuckets.set(bucketKey, existing);
    }
  }

  const p2pDebtsByCreditor: P2pCreditorDebtItem[] = [];
  let totalP2pDue = 0;

  for (const [creditorId, bucket] of creditorBuckets.entries()) {
    if (creditorId === 'unknown') {
      // Unattributed legacy P2P debt falls back into platform/general track so total payable stays consistent
      platformFeeDebt += bucket.amount;
      platformTxIds.push(...bucket.transactionIds);
      continue;
    }

    const creditor = masters.find((m) => m.id === creditorId);
    const creditorName = creditor?.fullName || 'Мастер-поставщик';
    const creditorPhone = creditor?.phone || '';
    const creditorSbpPhone = creditor?.sbpPhone?.trim() || creditorPhone;

    totalP2pDue += bucket.amount;
    p2pDebtsByCreditor.push({
      creditorId,
      creditorName,
      creditorPhone,
      creditorTelegramUsername: creditor?.telegramUsername,
      creditorSbpPhone,
      creditorSbpBankName: creditor?.sbpBankName,
      amount: bucket.amount,
      orderNumbers: Array.from(bucket.orderNumbers),
      orderIds: Array.from(bucket.orderIds),
      transactionIds: bucket.transactionIds,
    });
  }

  p2pDebtsByCreditor.sort((a, b) => b.amount - a.amount);

  const trackedTotal = platformFeeDebt + totalP2pDue;
  const masterDebt = Math.max(0, Math.round(master.debtBalance));
  const unallocatedDebt = masterDebt > trackedTotal ? masterDebt - trackedTotal : 0;
  const totalPlatformDue = platformFeeDebt + unallocatedDebt;

  return {
    platformFeeDebt,
    unallocatedDebt,
    totalPlatformDue,
    platformTxIds,
    p2pDebtsByCreditor,
    totalP2pDue,
  };
}

export function applyTargetedDebtSettlement(params: {
  master: Master;
  creditorMaster?: Master;
  amount: number;
  targetType: PaymentReceiptTargetType;
  creditorMasterId?: string;
  bankName?: string;
  recipientPhone?: string;
  transactions: Transaction[];
  reason?: string;
  nowIso?: string;
}): {
  updatedMaster: Master;
  updatedCreditorMaster?: Master;
  updatedTransactions: Transaction[];
  paymentTransaction: Transaction | null;
  settledTxIds: string[];
  settledAmount: number;
} {
  const {
    master,
    creditorMaster,
    amount,
    targetType,
    creditorMasterId,
    bankName,
    recipientPhone,
    transactions,
    reason,
    nowIso = new Date().toISOString(),
  } = params;

  const requestedAmount = Math.max(0, Math.round(amount));
  const currentDebt = Math.max(0, Math.round(master.debtBalance));
  if (requestedAmount <= 0 || currentDebt <= 0) {
    return {
      updatedMaster: master,
      updatedCreditorMaster: creditorMaster,
      updatedTransactions: transactions,
      paymentTransaction: null,
      settledTxIds: [],
      settledAmount: 0,
    };
  }

  const settledAmount = Math.min(currentDebt, requestedAmount);
  const matchingUnpaidTxs = transactions
    .filter((tx) => {
      if (tx.masterId !== master.id || tx.status === 'paid') return false;
      if (targetType === 'p2p_master') {
        return (
          tx.type === 'p2p_debt' &&
          Boolean(creditorMasterId) &&
          tx.creditorMasterId === creditorMasterId
        );
      }
      return tx.type === 'platform_fee' || (tx.type === 'p2p_debt' && !tx.creditorMasterId);
    })
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  const settledTxIds: string[] = [];
  let remainingBudget = settledAmount;
  for (const tx of matchingUnpaidTxs) {
    const txAmount = Math.max(0, Math.round(tx.amount));
    if (txAmount <= 0) continue;
    if (txAmount <= remainingBudget) {
      settledTxIds.push(tx.id);
      remainingBudget -= txAmount;
    }
  }

  const settledSet = new Set(settledTxIds);
  const nextDebt = Math.max(0, currentDebt - settledAmount);

  const updatedMaster: Master = {
    ...master,
    debtBalance: nextDebt,
    oldestUnpaidDebtAt: nextDebt === 0 ? undefined : master.oldestUnpaidDebtAt,
    isBlocked: nextDebt === 0 ? false : master.isBlocked,
  };

  let updatedCreditorMaster: Master | undefined = creditorMaster;
  if (targetType === 'p2p_master' && creditorMaster) {
    const nextReceivable = Math.max(0, Math.round(creditorMaster.receivableBalance) - settledAmount);
    updatedCreditorMaster = {
      ...creditorMaster,
      receivableBalance: nextReceivable,
    };
  }

  const targetDesc =
    targetType === 'p2p_master'
      ? `Оплата по СБП мастеру ${creditorMaster?.fullName ?? ''}`.trim()
      : 'Оплата комиссии площадки по СБП';
  const bankNote = bankName ? ` (${bankName}${recipientPhone ? `, ${recipientPhone}` : ''})` : '';
  const paymentTransaction: Transaction = {
    id: `tx-${Date.now()}-pay-${master.id}`,
    masterId: master.id,
    creditorMasterId: targetType === 'p2p_master' ? creditorMasterId : undefined,
    type: 'debt_payment',
    amount: -settledAmount,
    status: 'paid',
    description: `${reason ? `${reason} · ` : ''}${targetDesc}${bankNote}`,
    createdAt: nowIso,
  };

  const updatedTransactions = [
    paymentTransaction,
    ...transactions.map((tx) =>
      settledSet.has(tx.id) ? { ...tx, status: 'paid' as const } : tx
    ),
  ];

  return {
    updatedMaster,
    updatedCreditorMaster,
    updatedTransactions,
    paymentTransaction,
    settledTxIds,
    settledAmount,
  };
}

export function buildSbpTransferSummary(params: {
  recipientTitle: string;
  phone: string;
  bankName: string;
  amount: number;
  orderNumbers?: string[];
}): string {
  const parts = [
    `Получатель: ${params.recipientTitle}`,
    `Телефон СБП: ${params.phone}`,
    `Банк: ${params.bankName}`,
    `Сумма: ${formatRub(params.amount)}`,
  ];
  if (params.orderNumbers && params.orderNumbers.length > 0) {
    parts.push(`Заказы: ${params.orderNumbers.join(', ')}`);
  }
  return parts.join(' | ');
}

export interface OrderSnapshotAlert {
  id: string;
  title: string;
  body: string;
  orderId?: string;
}

export function buildOrderAlertSignature(order: Order): string {
  return [
    order.status,
    order.assignedMasterId || '',
    order.clientCancelConfirmation || '',
    order.isRepeatOrder ? '1' : '0',
    order.deletedAt ? '1' : '0',
  ].join('|');
}

export function detectOrderSnapshotAlerts(params: {
  viewerRole: UserRole;
  activeMasterId?: string;
  activeMasterCity?: string;
  clientPhone?: string;
  orders: Order[];
  notifications: AppNotification[];
  prevOrderSignatures: Map<string, string> | null;
  prevNotifIds: Set<string> | null;
}): {
  alerts: OrderSnapshotAlert[];
  nextOrderSignatures: Map<string, string>;
  nextNotifIds: Set<string>;
} {
  const {
    viewerRole,
    activeMasterId,
    activeMasterCity,
    clientPhone,
    orders,
    notifications,
    prevOrderSignatures,
    prevNotifIds,
  } = params;

  const nextOrderSignatures = new Map<string, string>();
  for (const order of orders) {
    nextOrderSignatures.set(order.id, buildOrderAlertSignature(order));
  }
  const nextNotifIds = new Set(notifications.map((n) => n.id));
  const alerts: OrderSnapshotAlert[] = [];

  if (!prevOrderSignatures || !prevNotifIds) {
    return { alerts, nextOrderSignatures, nextNotifIds };
  }

  if (viewerRole === 'master' && activeMasterId) {
    for (const order of orders) {
      if (order.deletedAt) continue;
      const prevSig = prevOrderSignatures.get(order.id);
      const isNewAvailable =
        !prevSig &&
        order.status === 'searching' &&
        order.senderMasterId !== activeMasterId &&
        (!activeMasterCity || citiesMatch(order.city, activeMasterCity));

      const returnedToExchange =
        Boolean(prevSig) &&
        !prevSig!.startsWith('searching|') &&
        order.status === 'searching' &&
        order.cancelledByMasterId !== activeMasterId &&
        (!activeMasterCity || citiesMatch(order.city, activeMasterCity));

      if (isNewAvailable || returnedToExchange) {
        const prefix = order.isRepeatOrder
          ? `🔄 Повторный заказ ${order.number}`
          : order.urgency === 'emergency'
          ? `🚨 Срочный заказ ${order.number}`
          : `🛠 Новый заказ ${order.number}`;
        alerts.push({
          id: `order:${order.id}:${buildOrderAlertSignature(order)}`,
          title: prefix,
          body: `${order.district}${order.street ? `, ${order.street}` : ''} · ${formatRub(order.totalPrice)}`,
          orderId: order.id,
        });
      }
    }

    for (const n of notifications) {
      if (prevNotifIds.has(n.id) || n.isRead) continue;
      if (n.targetRole !== 'master' || n.targetMasterId !== activeMasterId) continue;
      if (n.kind === 'admin_personal' || n.kind === 'chat_ban') continue;
      alerts.push({
        id: `notif:${n.id}`,
        title: n.title,
        body: n.message,
        orderId: n.orderId,
      });
    }
  } else if (viewerRole === 'admin') {
    for (const order of orders) {
      if (order.deletedAt) continue;
      if (!prevOrderSignatures.has(order.id)) {
        alerts.push({
          id: `admin-order-new:${order.id}`,
          title: `Новая заявка ${order.number}`,
          body: `г. ${normalizeCity(order.city)} · ${order.district}${order.street ? `, ${order.street}` : ''} · ${formatRub(order.totalPrice)}`,
          orderId: order.id,
        });
      }
    }

    for (const n of notifications) {
      if (prevNotifIds.has(n.id) || n.isRead) continue;
      if (n.targetRole !== 'admin') continue;
      if (n.kind === 'admin_personal' || n.kind === 'chat_ban') continue;
      alerts.push({
        id: `notif:${n.id}`,
        title: n.title,
        body: n.message,
        orderId: n.orderId,
      });
    }
  } else if (viewerRole === 'client' && normalizePhoneDigits(clientPhone || '').length >= 10) {
    const clientDigits = normalizePhoneDigits(clientPhone || '');
    for (const order of orders) {
      if (order.deletedAt) continue;
      if (normalizePhoneDigits(order.clientPhone) !== clientDigits) continue;
      const prevSig = prevOrderSignatures.get(order.id);
      if (!prevSig) continue;
      const [prevStatus, , prevCancelConfirm] = prevSig.split('|');

      if (order.clientCancelConfirmation === 'pending' && prevCancelConfirm !== 'pending') {
        alerts.push({
          id: `client-cancel:${order.id}:${order.cancelledAt || 'pending'}`,
          title: `Отмена выезда по заявке ${order.number}`,
          body: 'Мастер отменил выезд — подтвердите в приложении, заказ снова на бирже.',
          orderId: order.id,
        });
        continue;
      }

      if (order.status !== prevStatus) {
        let title = `Обновление по заявке ${order.number}`;
        let body = 'Статус заявки обновился.';
        if (order.status === 'assigned') {
          title = `Мастер назначен · ${order.number}`;
          body = 'Мастер принял вашу заявку и скоро свяжется с вами.';
        } else if (order.status === 'en_route') {
          title = `Мастер выехал · ${order.number}`;
          body = 'Исполнитель уже направляется по адресу.';
        } else if (order.status === 'on_site') {
          title = `Мастер на объекте · ${order.number}`;
          body = 'Сантехник приступил к выполнению работ.';
        } else if (order.status === 'completed') {
          title = `Заказ выполнен · ${order.number}`;
          body = `Итоговая сумма ${formatRub(order.totalPrice)}. Оцените работу мастера.`;
        }
        alerts.push({
          id: `client-status:${order.id}:${order.status}`,
          title,
          body,
          orderId: order.id,
        });
      }
    }
  }

  return { alerts, nextOrderSignatures, nextNotifIds };
}

export interface SupplierDebtorItem {
  debtorId: string;
  debtorName: string;
  debtorPhone: string;
  debtorSbpPhone?: string;
  debtorCity?: string;
  amount: number;
  orderNumbers: string[];
  orderIds: string[];
  transactionIds: string[];
  oldestDebtAt?: string;
  hasPendingReceipt: boolean;
  pendingReceiptAmount: number;
}

export interface SupplierReceivablesBreakdown {
  debtors: SupplierDebtorItem[];
  totalTrackedReceivable: number;
  unattributedReceivable: number;
  totalReceivable: number;
}

export function computeSupplierReceivablesBreakdown(
  supplierMaster: Master,
  orders: Order[],
  masters: Master[],
  transactions: Transaction[],
  paymentReceipts: PaymentReceiptSubmission[] = []
): SupplierReceivablesBreakdown {
  const debtorBuckets = new Map<
    string,
    {
      amount: number;
      orderNumbers: Set<string>;
      orderIds: Set<string>;
      transactionIds: string[];
      oldestDebtAt?: string;
    }
  >();

  for (const tx of transactions) {
    if (tx.type !== 'p2p_debt' || tx.status === 'paid') continue;
    const safeAmount = Math.max(0, Math.round(tx.amount));
    if (safeAmount <= 0) continue;
    if (!tx.masterId || tx.masterId === supplierMaster.id) continue;

    let resolvedCreditorId = tx.creditorMasterId;
    if (!resolvedCreditorId && (tx.orderId || tx.orderNumber)) {
      const matchedOrder = orders.find(
        (o) =>
          (tx.orderId && o.id === tx.orderId) ||
          (tx.orderNumber && o.number === tx.orderNumber)
      );
      if (matchedOrder?.senderMasterId) {
        resolvedCreditorId = matchedOrder.senderMasterId;
      }
    }

    if (resolvedCreditorId !== supplierMaster.id) continue;

    const existing = debtorBuckets.get(tx.masterId) ?? {
      amount: 0,
      orderNumbers: new Set<string>(),
      orderIds: new Set<string>(),
      transactionIds: [],
      oldestDebtAt: undefined,
    };
    existing.amount += safeAmount;
    if (tx.orderNumber) existing.orderNumbers.add(tx.orderNumber);
    if (tx.orderId) existing.orderIds.add(tx.orderId);
    existing.transactionIds.push(tx.id);

    const txMs = Date.parse(tx.createdAt);
    const prevMs = existing.oldestDebtAt ? Date.parse(existing.oldestDebtAt) : Infinity;
    if (Number.isFinite(txMs) && txMs < prevMs) {
      existing.oldestDebtAt = tx.createdAt;
    }

    debtorBuckets.set(tx.masterId, existing);
  }

  const debtors: SupplierDebtorItem[] = [];
  let totalTrackedReceivable = 0;

  for (const [debtorId, bucket] of debtorBuckets.entries()) {
    const debtor = masters.find((m) => m.id === debtorId);
    const debtorName = debtor?.fullName?.trim() || 'Мастер-исполнитель';
    const debtorPhone = debtor?.phone?.trim() || debtor?.sbpPhone?.trim() || '';
    const pendingForDebtor = paymentReceipts.filter(
      (r) =>
        r.status === 'pending' &&
        r.targetType === 'p2p_master' &&
        r.creditorMasterId === supplierMaster.id &&
        r.masterId === debtorId
    );
    const pendingReceiptAmount = pendingForDebtor.reduce(
      (sum, r) => sum + Math.max(0, Math.round(r.amount)),
      0
    );

    totalTrackedReceivable += bucket.amount;
    debtors.push({
      debtorId,
      debtorName,
      debtorPhone,
      debtorSbpPhone: debtor?.sbpPhone?.trim() || undefined,
      debtorCity: debtor?.city ? normalizeCity(debtor.city) : undefined,
      amount: bucket.amount,
      orderNumbers: Array.from(bucket.orderNumbers),
      orderIds: Array.from(bucket.orderIds),
      transactionIds: bucket.transactionIds,
      oldestDebtAt: bucket.oldestDebtAt,
      hasPendingReceipt: pendingForDebtor.length > 0,
      pendingReceiptAmount,
    });
  }

  debtors.sort((a, b) => {
    if (b.amount !== a.amount) return b.amount - a.amount;
    const aMs = a.oldestDebtAt ? Date.parse(a.oldestDebtAt) : Infinity;
    const bMs = b.oldestDebtAt ? Date.parse(b.oldestDebtAt) : Infinity;
    return aMs - bMs;
  });

  const profileReceivable = Math.max(0, Math.round(supplierMaster.receivableBalance || 0));
  const unattributedReceivable =
    profileReceivable > totalTrackedReceivable
      ? profileReceivable - totalTrackedReceivable
      : 0;
  const totalReceivable = Math.max(profileReceivable, totalTrackedReceivable);

  return {
    debtors,
    totalTrackedReceivable,
    unattributedReceivable,
    totalReceivable,
  };
}

export function buildPoliteGeneralChatDebtInquiryMessage(params: {
  debtorName: string;
  amount: number;
  orderNumbers?: string[];
}): string {
  const cleanName = String(params.debtorName || '').trim() || 'коллега';
  const cleanOrders = (params.orderNumbers || [])
    .map((o) => String(o || '').trim())
    .filter(Boolean);
  const amountLabel = formatRub(Math.max(0, Math.round(params.amount || 0)));

  const orderPhrase =
    cleanOrders.length === 1
      ? `за переданный заказ ${cleanOrders[0]}`
      : cleanOrders.length > 1
      ? `за переданные заказы ${cleanOrders.join(', ')}`
      : 'за переданный заказ';

  return `Здравствуйте, ${cleanName}! Подскажите, пожалуйста, когда вам будет удобно перевести вознаграждение ${amountLabel} ${orderPhrase}? Заранее спасибо!`;
}

export function activateBoosterCard(params: {
  master: Master;
  boosterId: string;
  targetOrderId?: string;
  orders?: Order[];
  nowIso?: string;
}):
  | { ok: true; updatedMaster: Master; updatedOrder?: Order }
  | { ok: false; error: string } {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso) || Date.now();
  const boosters = Array.isArray(params.master.boosters) ? params.master.boosters : [];
  const targetBooster = boosters.find((b) => b.id === params.boosterId);
  if (!targetBooster) {
    return { ok: false, error: 'Бустер не найден в профиле мастера' };
  }
  if (targetBooster.status !== 'available') {
    return { ok: false, error: 'Этот бустер уже активирован или использован' };
  }

  if (targetBooster.type === 'shield_24h') {
    const existingUntilMs = params.master.debt_shield_until
      ? Date.parse(params.master.debt_shield_until)
      : NaN;
    const baseMs = Number.isFinite(existingUntilMs) && existingUntilMs > nowMs ? existingUntilMs : nowMs;
    const shieldUntilIso = new Date(baseMs + 24 * 60 * 60 * 1000).toISOString();
    const nextBoosters = boosters.map((b) =>
      b.id === targetBooster.id
        ? { ...b, status: 'used' as const, activatedAt: nowIso, usedAt: nowIso }
        : b
    );
    return {
      ok: true,
      updatedMaster: {
        ...params.master,
        debt_shield_until: shieldUntilIso,
        boosters: nextBoosters,
      },
    };
  }

  if (targetBooster.type === 'platform_fee_1pct_3') {
    const nextBoosters = boosters.map((b) =>
      b.id === targetBooster.id
        ? { ...b, status: 'used' as const, activatedAt: nowIso, usedAt: nowIso }
        : b
    );
    return {
      ok: true,
      updatedMaster: {
        ...params.master,
        discount_orders_left: Math.max(0, params.master.discount_orders_left ?? 0) + 3,
        boosters: nextBoosters,
      },
    };
  }

  // turbo_order
  const orderId = (params.targetOrderId || '').trim();
  if (!orderId) {
    return { ok: false, error: 'Выберите активный переданный вами заказ для включения Турбо-режима' };
  }
  const targetOrder = (params.orders ?? []).find((o) => o.id === orderId);
  if (!targetOrder) {
    return { ok: false, error: 'Выбранный заказ не найден' };
  }
  if (targetOrder.deletedAt || targetOrder.status !== 'searching') {
    return { ok: false, error: 'Турбо-режим можно включить только для открытого заказа в поиске' };
  }
  if (targetOrder.senderMasterId !== params.master.id) {
    return { ok: false, error: 'Турбо-режим можно применить только к переданному вами заказу' };
  }
  if (targetOrder.isTurbo) {
    return { ok: false, error: 'Этот заказ уже в Турбо-режиме' };
  }

  const nextBoosters = boosters.map((b) =>
    b.id === targetBooster.id
      ? { ...b, status: 'used' as const, activatedAt: nowIso, usedAt: nowIso, targetOrderId: orderId }
      : b
  );
  const nextTurboIds = Array.from(new Set([...(params.master.turbo_order_ids ?? []), orderId]));

  return {
    ok: true,
    updatedMaster: {
      ...params.master,
      boosters: nextBoosters,
      turbo_order_ids: nextTurboIds,
    },
    updatedOrder: {
      ...targetOrder,
      isTurbo: true,
      turboActivatedAt: nowIso,
    },
  };
}

export function rateOrderGamificationUpdate(params: {
  master: Master;
  order: Order;
  cleanRating: number;
  nowIso?: string;
}): { updatedMaster: Master; delta: number } {
  const { master, order, cleanRating, nowIso = new Date().toISOString() } = params;
  const proof = master.completed_order_proofs?.[order.id];
  const hadBothPinAndPhoto = Boolean(proof?.hadPin && proof?.hadAfterPhoto);

  if (cleanRating === 5 && hadBothPinAndPhoto) {
    const res = applyMasterXpEvent(master, {
      delta: 3,
      reason: `Оценка 5★ с PIN-кодом и фотоотчётом «После» (${order.number})`,
      category: 'quality_5star_pin_photo',
      orderId: order.id,
      nowIso,
    });
    return { updatedMaster: res.updatedMaster, delta: 3 };
  }

  if (cleanRating <= 2) {
    const res = applyMasterXpEvent(master, {
      delta: -20,
      reason: `Низкая оценка клиента (${cleanRating}★) по заказу ${order.number}`,
      category: 'low_rating_or_complaint',
      orderId: order.id,
      nowIso,
    });
    return { updatedMaster: res.updatedMaster, delta: -20 };
  }

  return { updatedMaster: master, delta: 0 };
}

export function fastDebtPaymentCheck(params: {
  master: Master;
  prevOldestUnpaidDebtAt?: string;
  nowIso?: string;
}): { updatedMaster: Master; awarded: boolean } {
  const { master, prevOldestUnpaidDebtAt, nowIso = new Date().toISOString() } = params;
  if (master.debtBalance > 0 || !prevOldestUnpaidDebtAt) {
    return { updatedMaster: master, awarded: false };
  }
  const oldestMs = Date.parse(prevOldestUnpaidDebtAt);
  const nowMs = Date.parse(nowIso) || Date.now();
  if (!Number.isFinite(oldestMs)) {
    return { updatedMaster: master, awarded: false };
  }
  const elapsedHours = (nowMs - oldestMs) / (1000 * 60 * 60);
  if (elapsedHours >= 0 && elapsedHours <= 12) {
    const res = applyMasterXpEvent(master, {
      delta: 2,
      reason: 'Быстрое погашение комиссии (в течение 12 часов)',
      category: 'fast_debt_payment',
      nowIso,
    });
    return { updatedMaster: res.updatedMaster, awarded: true };
  }
  return { updatedMaster: master, awarded: false };
}

export function checkMonthlyStabilityBonus(
  master: Master,
  nowMs: number = Date.now()
): { updatedMaster: Master; awarded: boolean } {
  if (master.isBlocked || master.unconfirmedCancellations > 0) {
    return { updatedMaster: master, awarded: false };
  }
  const anchorIso = master.last_stability_bonus_at || master.joinedAt;
  const anchorMs = Date.parse(anchorIso);
  if (!Number.isFinite(anchorMs)) {
    return { updatedMaster: master, awarded: false };
  }
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  if (nowMs - anchorMs < thirtyDaysMs) {
    return { updatedMaster: master, awarded: false };
  }
  const nowIso = new Date(nowMs).toISOString();
  const res = applyMasterXpEvent(
    { ...master, last_stability_bonus_at: nowIso },
    {
      delta: 15,
      reason: 'Месяц стабильной работы без просрочек и споров',
      category: 'monthly_stability_bonus',
      nowIso,
    }
  );
  return { updatedMaster: res.updatedMaster, awarded: true };
}

export function sortExchangeOrdersWithTurbo(orders: Order[]): Order[] {
  return [...orders].sort((a, b) => {
    const turboDiff = Number(Boolean(b.isTurbo)) - Number(Boolean(a.isTurbo));
    if (turboDiff !== 0) return turboDiff;
    const urgencyDiff =
      Number(b.urgency === 'emergency') - Number(a.urgency === 'emergency');
    if (urgencyDiff !== 0) return urgencyDiff;
    return (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
  });
}

// ---------------------------------------------------------------------------
// P2P Offset (Master Platform Debt Settlement via Client-Referrer SBP Payout)
// ---------------------------------------------------------------------------

export const DEFAULT_MIN_PAYOUT_AMOUNT = 500;

export function normalizeMinPayoutAmount(
  value: unknown,
  fallback: number = DEFAULT_MIN_PAYOUT_AMOUNT
): number {
  const safeFallback =
    Number.isFinite(fallback) && fallback >= 0
      ? Math.max(0, Math.round(fallback))
      : DEFAULT_MIN_PAYOUT_AMOUNT;
  if (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    return safeFallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return safeFallback;
  return Math.max(0, Math.round(num));
}

export function normalizeClientPayoutKey(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  return digits ? `client:${digits}` : '';
}

export function maskReferrerNameForMaster(fullName?: string | null): string {
  const clean = String(fullName || '').trim();
  if (!clean) return 'Заказчик-реферер';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0];
  }
  return `${parts[0]} ${parts[1][0]?.toUpperCase() || ''}.`;
}

export function isSafeReceiptUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = String(url).trim();
  if (!trimmed) return false;
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed)) return true;
  if (trimmed.startsWith('/uploads/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeSbpPhone(phone: string): string {
  const trimmed = String(phone ?? '').trim();
  const digits = normalizePhoneDigits(trimmed);
  if (digits.length === 11 && digits.startsWith('7')) {
    return `+${digits}`;
  }
  if (digits.length >= 10) {
    return `+${digits}`;
  }
  return trimmed.replace(/[\s()-]+/g, '');
}

export function validatePayoutRequisites(input: {
  payout_phone?: string;
  payout_bank?: string;
}):
  | { ok: true; payout_phone: string; payout_bank: string }
  | { ok: false; error: string } {
  const rawPhone = String(input.payout_phone ?? '').trim();
  const bank = String(input.payout_bank ?? '').trim();
  const digits = normalizePhoneDigits(rawPhone);
  if (digits.length < 10 || digits.length > 15) {
    return {
      ok: false,
      error: 'Укажите корректный номер телефона СБП (формат +7XXXXXXXXXX, минимум 10 цифр).',
    };
  }
  if (!bank) {
    return {
      ok: false,
      error: 'Выберите банк для получения перевода по СБП.',
    };
  }
  return { ok: true, payout_phone: normalizeSbpPhone(rawPhone), payout_bank: bank };
}

export function validatePayoutRequestAmount(params: {
  amount: number;
  bonusBalance: number;
  minPayoutAmount: number;
  payout_phone?: string;
  payout_bank?: string;
}): { ok: true; amount: number } | { ok: false; error: string } {
  const reqCheck = validatePayoutRequisites({
    payout_phone: params.payout_phone,
    payout_bank: params.payout_bank,
  });
  if (!reqCheck.ok) {
    return {
      ok: false,
      error: 'Сначала сохраните реквизиты СБП (телефон и банк).',
    };
  }
  const minAmount = normalizeMinPayoutAmount(params.minPayoutAmount);
  const balance = Math.max(0, Math.floor(Number(params.bonusBalance) || 0));
  if (balance < minAmount) {
    return {
      ok: false,
      error: `Минимальная сумма вывода: ${minAmount} ₽`,
    };
  }
  const requested = Math.round(Number(params.amount) || 0);
  if (!Number.isFinite(requested) || requested <= 0) {
    return { ok: false, error: 'Укажите корректную сумму вывода.' };
  }
  if (requested < minAmount) {
    return {
      ok: false,
      error: `Минимальная сумма вывода: ${minAmount} ₽`,
    };
  }
  if (requested > balance) {
    return {
      ok: false,
      error: `Недостаточно бонусов на балансе (доступно ${balance} ₽).`,
    };
  }
  return { ok: true, amount: requested };
}

export interface PayoutMatchExclusionContext {
  masterId?: string | null;
  masterPhone?: string | null;
  blockedOrderIds?: Iterable<string>;
  blockedClientKeys?: Iterable<string>;
}

export function isPayoutRequestEligibleForMaster(
  req: {
    status: string;
    clientId?: string;
    clientPhone?: string;
    payout_phone?: string;
    source_order_ids?: string[];
    source_master_ids?: string[];
  },
  exclusion?: PayoutMatchExclusionContext
): boolean {
  if (!exclusion) return true;

  const masterId = String(exclusion.masterId ?? '').trim();
  const masterDigits = normalizePhoneDigits(exclusion.masterPhone ?? '');
  const reqPayoutDigits = normalizePhoneDigits(req.payout_phone ?? '');
  const reqClientDigits = normalizePhoneDigits(req.clientPhone ?? '');

  if (masterDigits.length >= 10) {
    if (reqPayoutDigits === masterDigits || reqClientDigits === masterDigits) {
      return false;
    }
  }

  if (masterId && Array.isArray(req.source_master_ids) && req.source_master_ids.includes(masterId)) {
    return false;
  }

  if (exclusion.blockedOrderIds && Array.isArray(req.source_order_ids) && req.source_order_ids.length > 0) {
    const blockedOrderSet = new Set(exclusion.blockedOrderIds);
    if (req.source_order_ids.some((oid) => blockedOrderSet.has(oid))) {
      return false;
    }
  }

  if (exclusion.blockedClientKeys) {
    const blockedKeySet = new Set(exclusion.blockedClientKeys);
    const reqClientKey = normalizeClientPayoutKey(req.clientPhone ?? '');
    const reqPayoutKey = normalizeClientPayoutKey(req.payout_phone ?? '');
    if (
      (req.clientId && blockedKeySet.has(req.clientId)) ||
      (reqClientKey && blockedKeySet.has(reqClientKey)) ||
      (reqPayoutKey && blockedKeySet.has(reqPayoutKey))
    ) {
      return false;
    }
  }

  return true;
}

export function findBestPayoutRequestForMaster(
  requests: Array<{
    id: string;
    status: string;
    amount: number;
    createdAt: string;
    clientId?: string;
    clientPhone?: string;
    payout_phone?: string;
    source_order_ids?: string[];
    source_master_ids?: string[];
  }>,
  masterDebtBalance: number,
  exclusion?: PayoutMatchExclusionContext
): number {
  const debt = Math.max(0, Math.floor(Number(masterDebtBalance) || 0));
  if (debt <= 0) return -1;

  let bestIndex = -1;
  let bestCreatedMs = Number.POSITIVE_INFINITY;

  for (let i = 0; i < requests.length; i += 1) {
    const req = requests[i];
    if (req.status !== 'waiting_master') continue;
    const reqAmount = Math.round(Number(req.amount) || 0);
    if (reqAmount <= 0 || reqAmount > debt) continue;
    if (!isPayoutRequestEligibleForMaster(req, exclusion)) continue;
    const createdMs = Date.parse(req.createdAt) || 0;
    if (createdMs < bestCreatedMs) {
      bestCreatedMs = createdMs;
      bestIndex = i;
    }
  }

  return bestIndex;
}

export function getPendingReferrerBonusForMaster(params: {
  masterId: string;
  orders: Array<{ id: string; number?: string; assignedMasterId?: string }>;
  transactions: Array<{ masterId: string; orderId?: string; type: string; status?: string }>;
  clientPayoutProfiles: Array<{
    client_bonus_history?: Array<{
      order_id: string;
      order_number?: string;
      executor_master_id?: string;
      amount: number;
      bonus_status: string;
    }>;
  }>;
  receiptOrderId?: string;
}): {
  totalPendingBonus: number;
  items: Array<{ orderId: string; orderNumber?: string; amount: number }>;
} {
  const masterId = String(params.masterId || '').trim();
  if (!masterId) return { totalPendingBonus: 0, items: [] };

  const masterOrderIds = new Set(
    params.orders.filter((o) => o.assignedMasterId === masterId).map((o) => o.id)
  );
  for (const tx of params.transactions) {
    if (tx.masterId === masterId && tx.status !== 'paid' && tx.type === 'platform_fee' && tx.orderId) {
      masterOrderIds.add(tx.orderId);
    }
  }

  const orderFilter = params.receiptOrderId?.trim();
  const seenKey = new Set<string>();
  const items: Array<{ orderId: string; orderNumber?: string; amount: number }> = [];
  let totalPendingBonus = 0;

  for (const prof of params.clientPayoutProfiles) {
    const history = prof.client_bonus_history;
    if (!Array.isArray(history)) continue;
    for (const entry of history) {
      if (entry.bonus_status !== 'pending_commission') continue;
      if (orderFilter && entry.order_id !== orderFilter) continue;
      const matchesMaster =
        entry.executor_master_id === masterId || masterOrderIds.has(entry.order_id);
      if (!matchesMaster) continue;
      const amt = Math.max(0, Math.round(Number(entry.amount) || 0));
      if (amt <= 0) continue;
      const dedup = `${entry.order_id}:${amt}:${entry.order_number ?? ''}`;
      if (seenKey.has(dedup)) continue;
      seenKey.add(dedup);
      totalPendingBonus += amt;
      items.push({
        orderId: entry.order_id,
        orderNumber: entry.order_number,
        amount: amt,
      });
    }
  }

  return { totalPendingBonus, items };
}

export function getPayoutRequestStatusLabel(status: string): string {
  switch (status) {
    case 'waiting_master':
      return 'Ожидает третьего мастера';
    case 'awaiting_confirmation':
      return 'Мастер перевёл, проверьте чек';
    case 'completed':
      return 'Выплачено и зачтено';
    case 'rejected':
      return 'Отклонено';
    default:
      return 'В обработке';
  }
}

export function computePayoutOffsetSettlement(params: {
  masterDebtBalance: number;
  clientBonusBalance: number;
  amount: number;
}): {
  nextMasterDebt: number;
  nextClientBonusBalance: number;
  offsetApplied: number;
  remainingDebt: number;
} {
  const debt = Math.max(0, Math.round(Number(params.masterDebtBalance) || 0));
  const bonus = Math.max(0, Math.round(Number(params.clientBonusBalance) || 0));
  const amount = Math.max(0, Math.round(Number(params.amount) || 0));
  const nextMasterDebt = Math.max(0, debt - amount);
  const nextClientBonusBalance = Math.max(0, bonus - amount);
  return {
    nextMasterDebt,
    nextClientBonusBalance,
    offsetApplied: amount,
    remainingDebt: nextMasterDebt,
  };
}

export const DEFAULT_REFERRER_ORDER_PERCENT = 3;

export function normalizeReferrerOrderPercent(
  value: unknown,
  fallback: number = DEFAULT_REFERRER_ORDER_PERCENT
): number {
  const safeFallback =
    Number.isFinite(fallback) && fallback >= 0 ? fallback : DEFAULT_REFERRER_ORDER_PERCENT;
  if (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    return Math.min(50, Math.round(safeFallback * 100) / 100);
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return Math.min(50, Math.round(safeFallback * 100) / 100);
  }
  return Math.min(50, Math.round(num * 100) / 100);
}

export function isReferrerBonusEnabled(settings?: { referrer_bonus_enabled?: boolean } | null): boolean {
  return settings?.referrer_bonus_enabled !== false;
}

export const ADMIN_SETTINGS_STORAGE_KEY = 'santeh_admin_settings';

export interface AdminBonusSettingsBackup {
  min_payout_amount?: number;
  referrer_order_percent?: number;
  referrer_bonus_enabled?: boolean;
  updatedAt?: string;
}

export function parseAdminSettingsBackup(
  raw: string | null | undefined
): AdminBonusSettingsBackup | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    const result: AdminBonusSettingsBackup = {};
    let hasAnyField = false;

    if (
      obj.min_payout_amount !== null &&
      obj.min_payout_amount !== undefined &&
      !(typeof obj.min_payout_amount === 'string' && obj.min_payout_amount.trim() === '')
    ) {
      const n = Number(obj.min_payout_amount);
      if (Number.isFinite(n) && n >= 0) {
        result.min_payout_amount = Math.max(0, Math.round(n));
        hasAnyField = true;
      }
    }

    if (
      obj.referrer_order_percent !== null &&
      obj.referrer_order_percent !== undefined &&
      !(typeof obj.referrer_order_percent === 'string' && obj.referrer_order_percent.trim() === '')
    ) {
      const n = Number(obj.referrer_order_percent);
      if (Number.isFinite(n) && n >= 0) {
        result.referrer_order_percent = Math.min(50, Math.round(n * 100) / 100);
        hasAnyField = true;
      }
    }

    if (typeof obj.referrer_bonus_enabled === 'boolean') {
      result.referrer_bonus_enabled = obj.referrer_bonus_enabled;
      hasAnyField = true;
    }

    if (typeof obj.updatedAt === 'string' && obj.updatedAt.trim()) {
      result.updatedAt = obj.updatedAt.trim();
    }

    return hasAnyField ? result : null;
  } catch {
    return null;
  }
}

export function serializeAdminSettingsBackup(
  settings: Pick<
    GlobalSettings,
    'min_payout_amount' | 'referrer_order_percent' | 'referrer_bonus_enabled'
  >
): string {
  return JSON.stringify({
    min_payout_amount: normalizeMinPayoutAmount(
      settings.min_payout_amount,
      DEFAULT_MIN_PAYOUT_AMOUNT
    ),
    referrer_order_percent: normalizeReferrerOrderPercent(
      settings.referrer_order_percent,
      DEFAULT_REFERRER_ORDER_PERCENT
    ),
    referrer_bonus_enabled: isReferrerBonusEnabled(settings),
    updatedAt: new Date().toISOString(),
  });
}

export function mergeSettingsPreservingSaved(params: {
  defaults: GlobalSettings;
  server?: Partial<GlobalSettings> | null;
  backup?: AdminBonusSettingsBackup | null;
  serverBonusSettingsPersisted?: boolean;
}): GlobalSettings {
  const { defaults, server, backup, serverBonusSettingsPersisted } = params;
  const base: GlobalSettings = {
    ...defaults,
    ...(server ?? {}),
  };

  const serverHasMinPayout =
    server?.min_payout_amount !== null && server?.min_payout_amount !== undefined;
  const serverHasPercent =
    server?.referrer_order_percent !== null && server?.referrer_order_percent !== undefined;
  const serverHasEnabled = typeof server?.referrer_bonus_enabled === 'boolean';

  const canUseServerBonus = serverBonusSettingsPersisted !== false;

  const resolvedMinPayout =
    canUseServerBonus && serverHasMinPayout
      ? normalizeMinPayoutAmount(
          server!.min_payout_amount,
          backup?.min_payout_amount ?? defaults.min_payout_amount ?? DEFAULT_MIN_PAYOUT_AMOUNT
        )
      : backup?.min_payout_amount !== undefined
      ? backup.min_payout_amount
      : normalizeMinPayoutAmount(
          server?.min_payout_amount,
          defaults.min_payout_amount ?? DEFAULT_MIN_PAYOUT_AMOUNT
        );

  const resolvedPercent =
    canUseServerBonus && serverHasPercent
      ? normalizeReferrerOrderPercent(
          server!.referrer_order_percent,
          backup?.referrer_order_percent ??
            defaults.referrer_order_percent ??
            DEFAULT_REFERRER_ORDER_PERCENT
        )
      : backup?.referrer_order_percent !== undefined
      ? backup.referrer_order_percent
      : normalizeReferrerOrderPercent(
          server?.referrer_order_percent,
          defaults.referrer_order_percent ?? DEFAULT_REFERRER_ORDER_PERCENT
        );

  const resolvedEnabled =
    canUseServerBonus && serverHasEnabled
      ? server!.referrer_bonus_enabled!
      : typeof backup?.referrer_bonus_enabled === 'boolean'
      ? backup.referrer_bonus_enabled
      : isReferrerBonusEnabled(server ?? defaults);

  return {
    ...base,
    min_payout_amount: resolvedMinPayout,
    referrer_order_percent: resolvedPercent,
    referrer_bonus_enabled: resolvedEnabled,
  };
}

export function calculateReferrerOrderBonus(
  orderTotal: number,
  referrerOrderPercent: unknown
): number {
  const safeTotal = Math.max(0, Math.round(Number(orderTotal) || 0));
  const pct = normalizeReferrerOrderPercent(referrerOrderPercent, 0);
  if (safeTotal <= 0 || pct <= 0) return 0;
  return Math.max(0, Math.round((safeTotal * pct) / 100));
}

export function shouldAwardReferrerOrderBonus(params: {
  orderId: string;
  referrerId: string;
  referrerPhone?: string | null;
  subjectId?: string | null;
  subjectPhone?: string | null;
  alreadyAwardedReferrerIds?: string[];
}): boolean {
  const orderId = String(params.orderId || '').trim();
  const referrerId = String(params.referrerId || '').trim();
  if (!orderId || !referrerId) return false;
  if (params.subjectId && params.subjectId === referrerId) return false;
  const refDigits = normalizePhoneDigits(params.referrerPhone || '');
  const subDigits = normalizePhoneDigits(params.subjectPhone || '');
  if (refDigits.length >= 10 && subDigits.length >= 10 && refDigits === subDigits) {
    return false;
  }
  if (
    Array.isArray(params.alreadyAwardedReferrerIds) &&
    params.alreadyAwardedReferrerIds.includes(referrerId)
  ) {
    return false;
  }
  return true;
}

