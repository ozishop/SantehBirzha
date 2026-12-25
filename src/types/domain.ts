export type UserRole = 'client' | 'master' | 'admin';
export type AdminAccessLevel = 'superadmin' | 'moderator';

export interface AdminMember {
  id: string;
  fullName: string;
  email?: string;
  phone: string;
  city: string;
  accessLevel: AdminAccessLevel;
  isMasterToo: boolean;
  assignedByName?: string;
  assignedAt: string;
}

export type ServiceCategory =
  | 'Смесители и раковины'
  | 'Унитазы и инсталляции'
  | 'Засоры и канализация'
  | 'Счетчики и арматура'
  | 'Отопление и полотенцесушители'
  | 'Аварийный ремонт';

export interface PriceItem {
  id: string;
  title: string;
  category: ServiceCategory;
  basePrice: number;
  unit: string;
  estimatedMinutes: number;
  active: boolean;
}

export type OrderSource = 'client' | 'master';
export type LeadChannel = 'direct' | 'avito' | 'telegram_forward';
export type OrderUrgency = 'emergency' | 'planned';
export type OrderStatus = 'searching' | 'assigned' | 'en_route' | 'on_site' | 'completed';

export type ClientCancelConfirmationStatus = 'pending' | 'confirmed' | 'disputed';

export type AvitoIntegrationMode = 'manual_phrase' | 'auto_busy' | 'off';

export interface MasterIntegration {
  masterId: string;
  avitoUserId?: string;
  mode: AvitoIntegrationMode;
  triggerPhrase: string;
  autoReplyText: string;
  isActive: boolean;
  updatedAt: string;
}

export interface AvitoParsedOrderResult {
  city?: string;
  matched_price_items: string[];
  calculated_price: number;
  district_street: string;
  full_address_phone: string;
  problem_summary: string;
  is_urgent: boolean;
}

export type ScreenshotSourcePlatform = 'avito' | 'profi' | 'yandex' | 'messenger' | 'other';

export interface ScreenshotParsedWorkMatch {
  id: string;
  quantity: number;
}

export interface ScreenshotParsedOrderResult {
  detected_source: ScreenshotSourcePlatform;
  city?: string;
  matched_price_items: ScreenshotParsedWorkMatch[];
  calculated_price: number;
  district: string;
  street: string;
  apartment: string;
  client_phone: string;
  client_name: string;
  problem_summary: string;
  is_urgent: boolean;
  confidence_note?: string;
}

export interface OrderWorkItem {
  priceItemId: string;
  title: string;
  price: number;
  quantity: number;
}

export type MasterLeagueId = 'novice' | 'svoy' | 'profi' | 'legend';
export type MasterBoosterType = 'shield_24h' | 'turbo_order' | 'platform_fee_1pct_3';
export type MasterBoosterStatus = 'available' | 'active' | 'used';

export interface MasterBooster {
  id: string;
  type: MasterBoosterType;
  title: string;
  description: string;
  milestoneXp: number;
  status: MasterBoosterStatus;
  grantedAt: string;
  activatedAt?: string;
  usedAt?: string;
  targetOrderId?: string;
}

export type XpHistoryCategory =
  | 'invite_registered'
  | 'referral_first_order_completed'
  | 'transferred_order_completed'
  | 'quality_5star_pin_photo'
  | 'fast_debt_payment'
  | 'monthly_stability_bonus'
  | 'unjustified_cancel'
  | 'debt_overdue_block'
  | 'low_rating_or_complaint'
  | 'admin_adjustment'
  | 'legacy_sync';

export interface XpHistoryEntry {
  id: string;
  delta: number;
  reason: string;
  category: XpHistoryCategory;
  orderId?: string;
  createdAt: string;
  balanceAfter: number;
}

export interface LeagueConfig {
  id: MasterLeagueId;
  name: string;
  minXp: number;
  maxXp: number | null;
  earlyAccessDelayMinutes: number;
  debtLimit: number;
  graceHours: number;
  platformFeePercent: number;
  hasFeedBadge: boolean;
  badgeLabel?: string;
}

export interface Order {
  id: string;
  number: string;
  source: OrderSource;
  leadChannel?: LeadChannel;
  avitoChatId?: string;
  clientId?: string;
  senderMasterId?: string;
  senderMasterName?: string;
  senderMasterRating?: number;
  senderMasterLeague?: MasterLeagueId;
  isTurbo?: boolean;
  turboActivatedAt?: string;
  assignedMasterId?: string;
  clientPhone: string;
  clientName?: string;
  city?: string;
  district: string;
  street: string;
  apartment: string;
  urgency: OrderUrgency;
  items: OrderWorkItem[];
  totalPrice: number;
  description: string;
  photoUrl?: string;
  photoUrls?: string[];
  afterPhotoUrl?: string;
  completionPin?: string;
  isRepeatOrder?: boolean;
  cancelReason?: string;
  cancelledByMasterId?: string;
  cancelledByMasterName?: string;
  cancelledAt?: string;
  clientCancelConfirmation?: ClientCancelConfirmationStatus;
  status: OrderStatus;
  createdAt: string;
  completedAt?: string;
  deletedAt?: string;
  deletedReason?: 'auto_expired' | 'manual_admin' | string;
  restoredAt?: string;
  clientRating?: number;
  clientReview?: string;
}

export type PaymentReceiptTargetType = 'platform' | 'p2p_master';

export interface PaymentReceiptSubmission {
  id: string;
  masterId: string;
  targetType?: PaymentReceiptTargetType;
  creditorMasterId?: string;
  orderId?: string;
  bankName?: string;
  recipientPhone?: string;
  amount: number;
  receiptUrl: string;
  comment?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt?: string;
}

export interface ImmutableMasterCore {
  id: string;
  fullName: string;
  email?: string;
  phone: string;
  city?: string;
  rating: number;
  ratingScore: number;
  reviewsCount: number;
  completedOrders: number;
  invitedByMasterId?: string;
  invitedByName?: string;
  verifiedByInvite: boolean;
  inviteCode: string;
  earnedFromReferrals: number;
  receivableBalance: number;
  debtBalance: number;
  oldestUnpaidDebtAt?: string;
  isBlocked: boolean;
  unconfirmedCancellations: number;
  needsAdminReview: boolean;
  telegramChatId?: string;
  telegramUsername?: string;
  telegramNotificationsEnabled: boolean;
  sbpPhone?: string;
  sbpBankName?: string;
  isAdmin?: boolean;
  adminLevel?: AdminAccessLevel;
  joinedAt: string;
}

export interface InvitedReferralItem {
  id: string;
  fullName: string;
  role: 'client' | 'master';
  maskedPhone: string;
  joinedAt: string;
  viaCode?: string;
}

export interface Master extends ImmutableMasterCore {
  extensions?: Record<string, Record<string, unknown>>;
  invited_by_code?: string;
  invited_by_master_id?: string;
  invited_clients_count?: number;
  invited_masters_count?: number;
  invited_referrals?: InvitedReferralItem[];
  xp?: number;
  league?: MasterLeagueId;
  boosters?: MasterBooster[];
  rating_count?: number;
  xp_history?: XpHistoryEntry[];
  debt_shield_until?: string;
  discount_orders_left?: number;
  last_stability_bonus_at?: string;
  awarded_referral_milestone_ids?: string[];
  overdue_block_cycle_at?: string;
  completed_order_proofs?: Record<string, { hadPin: boolean; hadAfterPhoto: boolean }>;
  turbo_order_ids?: string[];
}

export type TransactionType =
  | 'platform_fee'
  | 'p2p_reward'
  | 'p2p_debt'
  | 'p2p_offset'
  | 'debt_payment'
  | 'debt_adjustment'
  | 'invite_bonus';

export interface Transaction {
  id: string;
  masterId: string;
  creditorMasterId?: string;
  orderId?: string;
  orderNumber?: string;
  type: TransactionType;
  amount: number;
  status?: 'unpaid' | 'paid';
  description: string;
  createdAt: string;
}

export type AppNotificationKind =
  | 'order'
  | 'admin_personal'
  | 'chat_ban'
  | 'chat_message'
  | 'system';

export interface AppNotification {
  id: string;
  targetRole: 'admin' | 'master' | 'client';
  targetMasterId?: string;
  orderId?: string;
  kind?: AppNotificationKind;
  senderName?: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export type ChatThreadType = 'general' | 'direct_admin';

export interface ChatThread {
  id: string;
  type: ChatThreadType;
  masterId?: string;
  masterName?: string;
  masterCity?: string;
  title: string;
  lastMessageAt?: string;
  lastMessagePreview?: string;
  unreadCount: number;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  senderRole: 'master' | 'admin';
  senderMasterId?: string;
  senderName: string;
  body: string;
  replyToMessageId?: string;
  isPinned: boolean;
  pinnedAt?: string;
  pinnedByName?: string;
  editedAt?: string;
  deletedAt?: string;
  deletedByRole?: 'author' | 'admin';
  reactions?: Record<string, number>;
  createdAt: string;
}

export interface ChatBan {
  id: string;
  masterId: string;
  masterName?: string;
  reason: string;
  bannedByAdminId?: string;
  bannedByName: string;
  expiresAt: string;
  liftedAt?: string;
  createdAt: string;
}

export interface ChatMasterReadCursor {
  masterId: string;
  threadId: string;
  lastReadAt: string;
}

export interface ChatBootstrapPayload {
  threads: ChatThread[];
  messages: ChatMessage[];
  bans: ChatBan[];
  personalNotices: AppNotification[];
  masterReadCursors?: ChatMasterReadCursor[];
  onlineMasterIds?: string[];
  masterLastSeen?: Record<string, string>;
}

export interface GlobalSettings {
  p2pRewardEnabled: boolean;
  p2pRewardPercent: number;
  p2pFixedBonus: number;
  platformFeePercent: number;
  maxDebtLimit: number;
  debtGraceHours: number;
  urgentOrderAutoDeleteEnabled: boolean;
  urgentOrderAutoDeleteDays: number;
  plannedOrderAutoDeleteEnabled: boolean;
  plannedOrderAutoDeleteDays: number;
  orderTrashAutoDeleteEnabled: boolean;
  orderTrashRetentionDays: number;
  platformSbpPhone?: string;
  platformSbpBankName?: string;
  min_payout_amount?: number;
  referrer_order_percent?: number;
  referrer_bonus_enabled?: boolean;
}

export type PayoutRequestStatus =
  | 'waiting_master'
  | 'awaiting_confirmation'
  | 'completed'
  | 'rejected';

export type ClientBonusStatus = 'pending_commission' | 'available' | 'cancelled';

export interface ClientBonusHistoryEntry {
  id: string;
  order_id: string;
  order_number?: string;
  commission_paid_order_id?: string;
  executor_master_id?: string;
  referrer_id: string;
  referrer_phone?: string;
  reason_label?: string;
  amount: number;
  bonus_status: ClientBonusStatus;
  createdAt: string;
  unlockedAt?: string;
}

export interface PayoutRequest {
  id: string;
  clientId: string;
  clientPhone: string;
  clientName?: string;
  amount: number;
  payout_phone: string;
  payout_bank: string;
  status: PayoutRequestStatus;
  assigned_master_id?: string;
  assigned_master_name?: string;
  receipt_url?: string;
  comment?: string;
  source_order_ids?: string[];
  source_master_ids?: string[];
  createdAt: string;
  transferredAt?: string;
  completedAt?: string;
  updatedAt: string;
}

export interface ClientPayoutProfile {
  id?: string;
  clientKey: string;
  clientPhone: string;
  clientName?: string;
  client_bonus_balance: number;
  pending_bonus_balance?: number;
  client_bonus_history?: ClientBonusHistoryEntry[];
  payout_phone?: string;
  payout_bank?: string;
  invite_code?: string;
  invited_by_code?: string;
  invited_clients_count?: number;
  invited_masters_count?: number;
  updatedAt: string;
}

