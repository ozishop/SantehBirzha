export type UserRole = 'client' | 'master' | 'admin';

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
  assignedMasterId?: string;
  clientPhone: string;
  clientName?: string;
  district: string;
  street: string;
  apartment: string;
  urgency: OrderUrgency;
  items: OrderWorkItem[];
  totalPrice: number;
  description: string;
  photoUrl?: string;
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
  clientRating?: number;
  clientReview?: string;
}

export interface PaymentReceiptSubmission {
  id: string;
  masterId: string;
  amount: number;
  receiptUrl: string;
  comment?: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt?: string;
}

export interface Master {
  id: string;
  fullName: string;
  phone: string;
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
  joinedAt: string;
}

export type TransactionType =
  | 'platform_fee'
  | 'p2p_reward'
  | 'p2p_debt'
  | 'debt_payment'
  | 'debt_adjustment'
  | 'invite_bonus';

export interface Transaction {
  id: string;
  masterId: string;
  orderId?: string;
  orderNumber?: string;
  type: TransactionType;
  amount: number;
  status?: 'unpaid' | 'paid';
  description: string;
  createdAt: string;
}

export interface AppNotification {
  id: string;
  targetRole: 'admin' | 'master' | 'client';
  targetMasterId?: string;
  orderId?: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface GlobalSettings {
  p2pRewardEnabled: boolean;
  p2pRewardPercent: number;
  p2pFixedBonus: number;
  platformFeePercent: number;
  maxDebtLimit: number;
  debtGraceHours: number;
}
