import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  doublePrecision,
  timestamp,
  uuid,
  jsonb,
} from 'drizzle-orm/pg-core';
import type { OrderWorkItem } from '../types/domain.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const appSettings = pgTable('app_settings', {
  id: integer('id').primaryKey(),
  referralPercentEnabled: boolean('referral_percent_enabled').notNull().default(true),
  referralPercent: integer('referral_percent').notNull().default(10),
  fixedLeadBonus: integer('fixed_lead_bonus').notNull().default(300),
  platformFeePercent: integer('platform_fee_percent').notNull().default(1),
  maxDebtLimit: integer('max_debt_limit').notNull().default(3000),
  debtGraceHours: integer('debt_grace_hours').notNull().default(48),
  urgentOrderAutoDeleteEnabled: boolean('urgent_order_auto_delete_enabled').notNull().default(false),
  urgentOrderAutoDeleteDays: integer('urgent_order_auto_delete_days').notNull().default(7),
  plannedOrderAutoDeleteEnabled: boolean('planned_order_auto_delete_enabled').notNull().default(false),
  plannedOrderAutoDeleteDays: integer('planned_order_auto_delete_days').notNull().default(14),
  orderTrashAutoDeleteEnabled: boolean('order_trash_auto_delete_enabled').notNull().default(true),
  orderTrashRetentionDays: integer('order_trash_retention_days').notNull().default(30),
  platformSbpPhone: text('platform_sbp_phone').notNull().default('+7 (999) 777-55-33'),
  platformSbpBankName: text('platform_sbp_bank_name').notNull().default('Сбербанк'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const priceList = pgTable('price_list', {
  id: uuid('id').defaultRandom().primaryKey(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  basePrice: integer('base_price').notNull(),
  unit: text('unit').notNull().default('шт.'),
  estimatedMinutes: integer('estimated_minutes').notNull().default(60),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const profiles = pgTable('profiles', {
  id: uuid('id').defaultRandom().primaryKey(),
  role: text('role').notNull().default('master'),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  city: text('city').notNull().default('Москва'),
  rating: doublePrecision('rating').notNull().default(4.8),
  ratingScore: integer('rating_score').notNull().default(100),
  reviewsCount: integer('reviews_count').notNull().default(0),
  completedOrders: integer('completed_orders').notNull().default(0),
  inviteCode: text('invite_code').notNull(),
  invitedBy: uuid('invited_by'),
  verifiedByInvite: boolean('verified_by_invite').notNull().default(false),
  isBlocked: boolean('is_blocked').notNull().default(false),
  debtBalance: integer('debt_balance').notNull().default(0),
  earnedReferralBalance: integer('earned_referral_balance').notNull().default(0),
  oldestUnpaidDebtAt: timestamp('oldest_unpaid_debt_at', { withTimezone: true }),
  unconfirmedCancellations: integer('unconfirmed_cancellations').notNull().default(0),
  needsAdminReview: boolean('needs_admin_review').notNull().default(false),
  telegramChatId: text('telegram_chat_id'),
  telegramUsername: text('telegram_username'),
  telegramNotificationsEnabled: boolean('telegram_notifications_enabled').notNull().default(false),
  email: text('email'),
  sbpPhone: text('sbp_phone'),
  sbpBankName: text('sbp_bank_name'),
  isAdmin: boolean('is_admin').notNull().default(false),
  adminLevel: text('admin_level').notNull().default('moderator'),
  adminAssignedBy: uuid('admin_assigned_by'),
  adminAssignedAt: timestamp('admin_assigned_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orders = pgTable('orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderNumber: text('order_number').notNull(),
  clientId: uuid('client_id'),
  creatorMasterId: uuid('creator_master_id'),
  executorMasterId: uuid('executor_master_id'),
  status: text('status').notNull().default('new'),
  workStage: text('work_stage'),
  leadChannel: text('lead_channel').notNull().default('direct'),
  avitoChatId: text('avito_chat_id'),
  itemsJson: jsonb('items_json').$type<OrderWorkItem[]>().notNull().default([]),
  totalPrice: integer('total_price').notNull().default(0),
  city: text('city').notNull().default('Москва'),
  districtStreet: text('district_street').notNull(),
  fullAddressPhone: text('full_address_phone').notNull(),
  clientPhone: text('client_phone').notNull(),
  clientName: text('client_name'),
  description: text('description').notNull().default(''),
  photoUrl: text('photo_url'),
  afterPhotoUrl: text('after_photo_url'),
  completionPin: text('completion_pin'),
  isUrgent: boolean('is_urgent').notNull().default(false),
  isRepeatOrder: boolean('is_repeat_order').notNull().default(false),
  cancelReason: text('cancel_reason'),
  cancelledByMasterId: uuid('cancelled_by_master_id'),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  clientCancelConfirmation: text('client_cancel_confirmation'),
  clientRating: integer('client_rating'),
  clientReview: text('client_review'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedReason: text('deleted_reason'),
  restoredAt: timestamp('restored_at', { withTimezone: true }),
});

export const transactionsLedger = pgTable('transactions_ledger', {
  id: uuid('id').defaultRandom().primaryKey(),
  orderId: uuid('order_id'),
  debtorMasterId: uuid('debtor_master_id').notNull(),
  creditorMasterId: uuid('creditor_master_id'),
  type: text('type').notNull(),
  amount: integer('amount').notNull(),
  status: text('status').notNull().default('unpaid'),
  description: text('description').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const paymentReceipts = pgTable('payment_receipts', {
  id: uuid('id').defaultRandom().primaryKey(),
  masterId: uuid('master_id').notNull(),
  targetType: text('target_type').notNull().default('platform'),
  creditorMasterId: uuid('creditor_master_id'),
  orderId: uuid('order_id'),
  bankName: text('bank_name'),
  recipientPhone: text('recipient_phone'),
  amount: integer('amount').notNull(),
  receiptUrl: text('receipt_url').notNull(),
  comment: text('comment'),
  status: text('status').notNull().default('pending'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
});

export const appNotifications = pgTable('app_notifications', {
  id: uuid('id').defaultRandom().primaryKey(),
  targetRole: text('target_role').notNull(),
  targetMasterId: uuid('target_master_id'),
  orderId: uuid('order_id'),
  kind: text('kind').notNull().default('system'),
  senderName: text('sender_name'),
  title: text('title').notNull(),
  message: text('message').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const chatThreads = pgTable('chat_threads', {
  id: uuid('id').defaultRandom().primaryKey(),
  type: text('type').notNull(),
  masterId: uuid('master_id'),
  title: text('title').notNull(),
  lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const chatMessages = pgTable('chat_messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  threadId: uuid('thread_id').notNull(),
  senderRole: text('sender_role').notNull(),
  senderMasterId: uuid('sender_master_id'),
  senderName: text('sender_name').notNull(),
  body: text('body').notNull(),
  replyToMessageId: uuid('reply_to_message_id'),
  isPinned: boolean('is_pinned').notNull().default(false),
  pinnedAt: timestamp('pinned_at', { withTimezone: true }),
  pinnedByName: text('pinned_by_name'),
  editedAt: timestamp('edited_at', { withTimezone: true }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedByRole: text('deleted_by_role'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const chatBans = pgTable('chat_bans', {
  id: uuid('id').defaultRandom().primaryKey(),
  masterId: uuid('master_id').notNull(),
  reason: text('reason').notNull(),
  bannedByAdminId: uuid('banned_by_admin_id'),
  bannedByName: text('banned_by_name').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  liftedAt: timestamp('lifted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const chatReadCursors = pgTable('chat_read_cursors', {
  id: uuid('id').defaultRandom().primaryKey(),
  viewerKey: text('viewer_key').notNull(),
  threadId: uuid('thread_id').notNull(),
  lastReadAt: timestamp('last_read_at', { withTimezone: true }).defaultNow().notNull(),
});

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  viewerKey: text('viewer_key').notNull(),
  userId: text('user_id'),
  email: text('email'),
  endpoint: text('endpoint').notNull().unique(),
  userAgent: text('user_agent'),
  pushHost: text('push_host'),
  subscriptionJson: text('subscription_json').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const pushVapidConfig = pgTable('push_vapid_config', {
  id: text('id').primaryKey(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  subject: text('subject').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const masterIntegrations = pgTable('master_integrations', {
  id: uuid('id').defaultRandom().primaryKey(),
  masterId: uuid('master_id').notNull().unique(),
  avitoUserId: text('avito_user_id'),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
  mode: text('mode').notNull().default('manual_phrase'),
  triggerPhrase: text('trigger_phrase').notNull().default('передам напарнику, #биржа'),
  autoReplyText: text('auto_reply_text')
    .notNull()
    .default('Здравствуйте! Сейчас на объекте, передаю вашу заявку напарнику.'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Isolated extensible user metadata table so new features never alter immutable `profiles` columns
export const profileExtensions = pgTable('profile_extensions', {
  id: uuid('id').defaultRandom().primaryKey(),
  profileId: uuid('profile_id').notNull(),
  namespace: text('namespace').notNull(),
  dataJson: jsonb('data_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

