import type { Server as HttpServer } from 'node:http';
import type { Express, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db, isCloudSqlConfigured } from './src/db/index.ts';
import {
  appNotifications,
  chatBans,
  chatMessages,
  chatReadCursors,
  chatThreads,
  profiles,
} from './src/db/schema.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import type {
  AppNotification,
  AppNotificationKind,
  ChatBan,
  ChatMasterReadCursor,
  ChatMessage,
  ChatThread,
  ChatThreadType,
} from './src/types/domain.ts';
import {
  PRIMARY_SUPERADMIN_EMAIL,
  isValidEmailAddress,
  normalizeCity,
  normalizePhoneDigits,
} from './src/utils/exchangeLogic.ts';
import {
  canActorDeleteChatMessage as canDeleteMsg,
  canActorEditChatMessage as canEditMsg,
  canActorPinChatMessage as canPinMsg,
  canViewerReadChatThread as canReadThread,
  canViewerSendInChatThread as canSendInThread,
  countThreadUnreadMessages as countUnreadMsgs,
  validateChatBanInput as validateBan,
  validateChatMessageBody as validateMsgBody,
  validatePersonalNoticeInput as validateNotice,
} from './src/utils/chatLogic.ts';

import {
  formatDbErrorDetail,
  getAdminPushTargetKeys,
  getVapidPublicKey,
  removePushSubscription,
  savePushSubscription,
  scheduleDelayedTestPush,
  sendPushToUser,
  sendWebPushToViewers,
  verifyPushSubscription,
} from './serverWebPush.ts';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: string | undefined | null): value is string {
  return Boolean(value && UUID_REGEX.test(value.trim()));
}

function toIsoString(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : String(value);
}

function toOptionalIsoString(value: Date | string | null | undefined): string | undefined {
  if (!value) return undefined;
  return value instanceof Date ? value.toISOString() : String(value);
}

export type ChatWsEvent =
  | {
      type: 'chat:connected';
      viewerRole: 'master' | 'admin' | 'client';
      masterId?: string;
      clientPhoneDigits?: string;
    }
  | {
      type: 'chat:message_created';
      threadType: ChatThreadType;
      threadMasterId?: string;
      message: ChatMessage;
    }
  | {
      type: 'chat:message_updated';
      threadType: ChatThreadType;
      threadMasterId?: string;
      message: ChatMessage;
    }
  | {
      type: 'chat:message_deleted';
      threadType: ChatThreadType;
      threadMasterId?: string;
      message: ChatMessage;
    }
  | {
      type: 'chat:ban_updated';
      masterId: string;
      ban: ChatBan;
    }
  | {
      type: 'chat:notice_created';
      targetMasterId?: string;
      notification: AppNotification;
    }
  | {
      type: 'chat:notice_read';
      targetMasterId?: string;
      notificationId: string;
    }
  | {
      type: 'chat:thread_read';
      threadId: string;
      masterId: string;
      lastReadAt: string;
    }
  | {
      type: 'chat:presence_updated';
      onlineMasterIds: string[];
      masterLastSeen: Record<string, string>;
      masterId?: string;
      isOnline?: boolean;
    }
  | {
      type: 'exchange:orders_changed';
      reason:
        | 'order_created'
        | 'order_accepted'
        | 'order_stage'
        | 'order_completed'
        | 'order_cancelled'
        | 'order_cancel_confirmed'
        | 'receipt_created'
        | 'receipt_settled';
      orderId?: string;
      orderNumber?: string;
      city?: string;
      targetClientPhoneDigits?: string;
      targetMasterIds?: string[];
    };

interface ChatSocketMeta {
  ws: WebSocket;
  role: 'master' | 'admin' | 'client';
  masterId?: string;
  phoneDigits?: string;
  isAlive: boolean;
}

export interface ChatWebSocketHub {
  broadcast: (event: ChatWsEvent) => void;
  close: () => void;
}

const activeMasterSockets = new Map<string, Set<WebSocket>>();
const masterLastSeenMap = new Map<string, string>();

function recordMasterOnlineSocket(masterId: string, ws: WebSocket): boolean {
  let set = activeMasterSockets.get(masterId);
  const wasOffline = !set || set.size === 0;
  if (!set) {
    set = new Set<WebSocket>();
    activeMasterSockets.set(masterId, set);
  }
  set.add(ws);
  masterLastSeenMap.set(masterId, new Date().toISOString());
  return wasOffline;
}

function removeMasterOnlineSocket(masterId: string, ws: WebSocket): boolean {
  const set = activeMasterSockets.get(masterId);
  if (!set) return false;
  const removed = set.delete(ws);
  if (!removed) return false;
  masterLastSeenMap.set(masterId, new Date().toISOString());
  if (set.size === 0) {
    activeMasterSockets.delete(masterId);
    return true;
  }
  return false;
}

function touchMasterLastSeen(masterId: string, atIso?: string): void {
  if (!masterId) return;
  masterLastSeenMap.set(masterId, atIso || new Date().toISOString());
}

function getPresenceSnapshot(): {
  onlineMasterIds: string[];
  masterLastSeen: Record<string, string>;
} {
  const onlineMasterIds: string[] = [];
  for (const [mId, sockets] of activeMasterSockets.entries()) {
    let hasOpen = false;
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        hasOpen = true;
        break;
      }
    }
    if (hasOpen) {
      onlineMasterIds.push(mId);
    }
  }
  const masterLastSeen: Record<string, string> = {};
  for (const [mId, ts] of masterLastSeenMap.entries()) {
    masterLastSeen[mId] = ts;
  }
  return { onlineMasterIds, masterLastSeen };
}

async function verifyAdminWsCredentials(
  token: string,
  headerEmail: string
): Promise<boolean> {
  if (!isCloudSqlConfigured()) return false;
  let emailToCheck = '';
  if (token) {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      emailToCheck = String(decoded.email || '').trim().toLowerCase();
    } catch {
      return false;
    }
  } else if (headerEmail && isValidEmailAddress(headerEmail)) {
    emailToCheck = headerEmail.trim().toLowerCase();
  }
  if (!emailToCheck) return false;
  if (emailToCheck === PRIMARY_SUPERADMIN_EMAIL) return true;
  const allProfiles = await db.select().from(profiles);
  return allProfiles.some(
    (p) =>
      (p.isAdmin || p.role === 'admin') &&
      p.email?.trim().toLowerCase() === emailToCheck
  );
}

async function verifyMasterWsCredentials(masterId: string): Promise<boolean> {
  if (!isCloudSqlConfigured() || !isUuid(masterId)) return false;
  const [found] = await db
    .select({ id: profiles.id, role: profiles.role })
    .from(profiles)
    .where(eq(profiles.id, masterId))
    .limit(1);
  return Boolean(found && (found.role === 'master' || found.role === 'admin'));
}

export function createChatWebSocketHub(httpServer: HttpServer): ChatWebSocketHub {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/chat' });
  const clients = new Set<ChatSocketMeta>();

  const sendEventToMatchingClients = (event: ChatWsEvent) => {
    const payload = JSON.stringify(event);
    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (event.type === 'exchange:orders_changed') {
        if (client.role === 'client') {
          const eventDigits = normalizePhoneDigits(event.targetClientPhoneDigits || '');
          if (!eventDigits || !client.phoneDigits || eventDigits !== client.phoneDigits) {
            continue;
          }
        }
      } else {
        // Chat events are strictly for master and admin sockets
        if (client.role === 'client') {
          continue;
        }
        if (event.type === 'chat:thread_read' || event.type === 'chat:presence_updated') {
          if (client.role !== 'admin') {
            continue;
          }
        } else if (
          event.type === 'chat:message_created' ||
          event.type === 'chat:message_updated' ||
          event.type === 'chat:message_deleted'
        ) {
          if (event.threadType === 'direct_admin') {
            if (client.role !== 'admin' && client.masterId !== event.threadMasterId) {
              continue;
            }
          }
        } else if (event.type === 'chat:ban_updated') {
          if (client.role !== 'admin' && client.masterId !== event.masterId) {
            continue;
          }
        } else if (event.type === 'chat:notice_created' || event.type === 'chat:notice_read') {
          if (
            event.targetMasterId &&
            client.role !== 'admin' &&
            client.masterId !== event.targetMasterId
          ) {
            continue;
          }
        }
      }

      try {
        client.ws.send(payload);
      } catch {
        // Ignore send errors on closing sockets
      }
    }
  };

  const cleanupClient = (target: ChatSocketMeta | null) => {
    if (!target) return;
    const existed = clients.delete(target);
    if (!existed) return;
    if (target.role === 'master' && target.masterId) {
      const becameOffline = removeMasterOnlineSocket(target.masterId, target.ws);
      if (becameOffline) {
        sendEventToMatchingClients({
          type: 'chat:presence_updated',
          ...getPresenceSnapshot(),
          masterId: target.masterId,
          isOnline: false,
        });
      }
    }
  };

  wss.on('connection', (ws, req) => {
    let meta: ChatSocketMeta | null = null;
    const url = new URL(req.url || '/ws/chat', 'http://localhost');
    const roleParam = (url.searchParams.get('role') || '').trim();
    const requestedRole: 'admin' | 'master' | 'client' =
      roleParam === 'admin' ? 'admin' : roleParam === 'client' ? 'client' : 'master';
    const masterId = (url.searchParams.get('masterId') || '').trim();
    const phoneDigits = normalizePhoneDigits(url.searchParams.get('phoneDigits') || '');
    const adminEmail = (url.searchParams.get('adminEmail') || '').trim();
    const token = (url.searchParams.get('token') || '').trim();

    ws.on('pong', () => {
      if (meta) meta.isAlive = true;
    });

    ws.on('close', () => {
      cleanupClient(meta);
    });

    ws.on('error', () => {
      cleanupClient(meta);
    });

    void (async () => {
      try {
        if (requestedRole === 'admin') {
          const ok = await verifyAdminWsCredentials(token, adminEmail);
          if (!ok || ws.readyState !== WebSocket.OPEN) {
            ws.close(4403, 'Unauthorized admin');
            return;
          }
          meta = { ws, role: 'admin', isAlive: true };
          clients.add(meta);
          ws.send(JSON.stringify({ type: 'chat:connected', viewerRole: 'admin' } satisfies ChatWsEvent));
          ws.send(
            JSON.stringify({
              type: 'chat:presence_updated',
              ...getPresenceSnapshot(),
            } satisfies ChatWsEvent)
          );
        } else if (requestedRole === 'client') {
          if (phoneDigits.length < 10 || ws.readyState !== WebSocket.OPEN) {
            ws.close(4403, 'Unauthorized client');
            return;
          }
          meta = { ws, role: 'client', phoneDigits, isAlive: true };
          clients.add(meta);
          ws.send(
            JSON.stringify({
              type: 'chat:connected',
              viewerRole: 'client',
              clientPhoneDigits: phoneDigits,
            } satisfies ChatWsEvent)
          );
        } else {
          const ok = await verifyMasterWsCredentials(masterId);
          if (!ok || ws.readyState !== WebSocket.OPEN) {
            ws.close(4403, 'Unauthorized master');
            return;
          }
          meta = { ws, role: 'master', masterId, isAlive: true };
          clients.add(meta);
          const becameOnline = recordMasterOnlineSocket(masterId, ws);
          ws.send(
            JSON.stringify({
              type: 'chat:connected',
              viewerRole: 'master',
              masterId,
            } satisfies ChatWsEvent)
          );
          if (becameOnline) {
            sendEventToMatchingClients({
              type: 'chat:presence_updated',
              ...getPresenceSnapshot(),
              masterId,
              isOnline: true,
            });
          }
        }
      } catch {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, 'Auth error');
        }
      }
    })();
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.isAlive) {
        client.ws.terminate();
        cleanupClient(client);
        continue;
      }
      client.isAlive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }, 30_000);

  return {
    broadcast: sendEventToMatchingClients,
    close() {
      clearInterval(heartbeat);
      for (const client of clients) {
        client.ws.terminate();
      }
      clients.clear();
      activeMasterSockets.clear();
      wss.close();
    },
  };
}

type ThreadRow = typeof chatThreads.$inferSelect;
type MessageRow = typeof chatMessages.$inferSelect;
type BanRow = typeof chatBans.$inferSelect;
type NotifRow = typeof appNotifications.$inferSelect;
type ProfileRow = typeof profiles.$inferSelect;

function mapMessageRow(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    threadId: row.threadId,
    senderRole: row.senderRole === 'admin' ? 'admin' : 'master',
    senderMasterId: row.senderMasterId ?? undefined,
    senderName: row.senderName,
    body: row.body,
    replyToMessageId: row.replyToMessageId ?? undefined,
    isPinned: Boolean(row.isPinned),
    pinnedAt: toOptionalIsoString(row.pinnedAt),
    pinnedByName: row.pinnedByName ?? undefined,
    editedAt: toOptionalIsoString(row.editedAt),
    deletedAt: toOptionalIsoString(row.deletedAt),
    deletedByRole:
      row.deletedByRole === 'admin'
        ? 'admin'
        : row.deletedByRole === 'author'
        ? 'author'
        : undefined,
    createdAt: toIsoString(row.createdAt),
  };
}

function mapBanRow(row: BanRow, profileMap: Map<string, ProfileRow>): ChatBan {
  return {
    id: row.id,
    masterId: row.masterId,
    masterName: profileMap.get(row.masterId)?.fullName,
    reason: row.reason,
    bannedByAdminId: row.bannedByAdminId ?? undefined,
    bannedByName: row.bannedByName,
    expiresAt: toIsoString(row.expiresAt),
    liftedAt: toOptionalIsoString(row.liftedAt),
    createdAt: toIsoString(row.createdAt),
  };
}

function mapNoticeRow(row: NotifRow): AppNotification {
  return {
    id: row.id,
    targetRole: row.targetRole as AppNotification['targetRole'],
    targetMasterId: row.targetMasterId ?? undefined,
    orderId: row.orderId ?? undefined,
    kind: (row.kind as AppNotificationKind) || 'system',
    senderName: row.senderName ?? undefined,
    title: row.title,
    message: row.message,
    isRead: Boolean(row.isRead),
    createdAt: toIsoString(row.createdAt),
  };
}

async function ensureGeneralThread(): Promise<ThreadRow> {
  const [existing] = await db
    .select()
    .from(chatThreads)
    .where(eq(chatThreads.type, 'general'))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(chatThreads)
    .values({
      type: 'general',
      masterId: null,
      title: 'Общий чат мастеров',
    })
    .returning();
  return created;
}

async function ensureDirectAdminThread(master: ProfileRow): Promise<ThreadRow> {
  const [existing] = await db
    .select()
    .from(chatThreads)
    .where(and(eq(chatThreads.type, 'direct_admin'), eq(chatThreads.masterId, master.id)))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(chatThreads)
    .values({
      type: 'direct_admin',
      masterId: master.id,
      title: `Чат с ${master.fullName}`,
    })
    .returning();
  return created;
}

async function upsertReadCursor(viewerKey: string, threadId: string, at: Date = new Date()): Promise<void> {
  const [existing] = await db
    .select({ id: chatReadCursors.id })
    .from(chatReadCursors)
    .where(and(eq(chatReadCursors.viewerKey, viewerKey), eq(chatReadCursors.threadId, threadId)))
    .limit(1);

  if (existing) {
    await db
      .update(chatReadCursors)
      .set({ lastReadAt: at })
      .where(eq(chatReadCursors.id, existing.id));
  } else {
    await db.insert(chatReadCursors).values({
      viewerKey,
      threadId,
      lastReadAt: at,
    });
  }
}

export function registerChatRoutes(
  app: Express,
  deps: {
    requireAuthorizedAdmin: (
      req: Request,
      res: Response
    ) => Promise<{ email: string; adminId?: string } | null>;
    broadcastChatEvent?: (event: ChatWsEvent) => void;
  }
): void {
  const emit = (event: ChatWsEvent) => {
    deps.broadcastChatEvent?.(event);
  };

  // VAPID Public Key (both canonical /api/push/* and legacy /api/chat/push/* aliases)
  app.get(
    ['/api/push/vapid-public-key', '/api/chat/push/vapid-key'],
    async (_req: Request, res: Response) => {
      try {
        const publicKey = await getVapidPublicKey();
        res.json({ publicKey });
      } catch (err) {
        console.error('Error getting VAPID public key:', err);
        res.status(500).json({ error: 'Не удалось получить VAPID-ключ' });
      }
    }
  );

  // Save multi-device push subscription
  app.post(
    ['/api/push/subscribe', '/api/chat/push/subscribe'],
    async (req: Request, res: Response) => {
      try {
        const { viewerKey, userId, email, userAgent, oldEndpoint, subscription } =
          (req.body || {}) as {
            viewerKey?: string;
            userId?: string;
            email?: string;
            userAgent?: string;
            oldEndpoint?: string;
            subscription?: {
              endpoint?: string;
              expirationTime?: number | null;
              keys?: { p256dh?: string; auth?: string };
            };
          };

        const result = await savePushSubscription({
          viewerKey: String(viewerKey || '').trim(),
          userId: userId ?? null,
          email: email ?? null,
          userAgent: userAgent || req.get('user-agent') || null,
          oldEndpoint: oldEndpoint ?? null,
          subscription: subscription || {},
        });

        if (!result.ok) {
          res.status(400).json({ error: result.error || 'Некорректные параметры подписки' });
          return;
        }
        res.json({ ok: true, endpoint: result.endpoint });
      } catch (error) {
        const detail = formatDbErrorDetail(error);
        console.error('Error in POST /api/push/subscribe:', detail);
        res.status(500).json({
          error: detail
            ? `Ошибка сохранения push-подписки: ${detail}`
            : 'Ошибка сохранения push-подписки',
        });
      }
    }
  );

  // Unsubscribe push (scoped to device endpoint when provided)
  app.post(
    ['/api/push/unsubscribe', '/api/chat/push/unsubscribe'],
    async (req: Request, res: Response) => {
      try {
        const { viewerKey, endpoint } = (req.body || {}) as {
          viewerKey?: string;
          endpoint?: string;
        };
        await removePushSubscription({ viewerKey, endpoint });
        res.json({ ok: true });
      } catch {
        res.json({ ok: true });
      }
    }
  );

  // Verify subscription exists in backend DB for self-healing
  app.post(
    ['/api/push/verify', '/api/chat/push/verify'],
    async (req: Request, res: Response) => {
      try {
        const { viewerKey, endpoint } = (req.body || {}) as {
          viewerKey?: string;
          endpoint?: string;
        };
        const status = await verifyPushSubscription({ viewerKey, endpoint });
        res.json(status);
      } catch (error) {
        console.error('Error in POST /api/push/verify:', error);
        res.status(500).json({ valid: false, reason: 'server_error' });
      }
    }
  );

  // Delayed server-side test push for testing locked/sleeping screens
  app.post(
    ['/api/push/test', '/api/chat/push/test'],
    async (req: Request, res: Response) => {
      try {
        const { viewerKey, endpoint, delaySeconds, title, body } = (req.body || {}) as {
          viewerKey?: string;
          endpoint?: string;
          delaySeconds?: number;
          title?: string;
          body?: string;
        };
        const result = await scheduleDelayedTestPush({
          viewerKey: String(viewerKey || '').trim(),
          endpoint,
          delaySeconds,
          title,
          body,
        });
        if (!result.ok) {
          res.status(400).json(result);
          return;
        }
        res.json(result);
      } catch (error) {
        console.error('Error in POST /api/push/test:', error);
        res.status(500).json({ ok: false, error: 'Ошибка планирования тестового push' });
      }
    }
  );

  async function resolveActor(
    req: Request,
    res: Response,
    preferredRole?: string,
    bodyMasterId?: string
  ): Promise<
    | {
        role: 'admin';
        adminId?: string;
        adminName: string;
        viewerKey: string;
      }
    | {
        role: 'master';
        masterId: string;
        masterName: string;
        viewerKey: string;
      }
    | null
  > {
    if (preferredRole === 'admin') {
      const caller = await deps.requireAuthorizedAdmin(req, res);
      if (!caller) return null;
      const allProfiles = await db.select().from(profiles);
      const adminProfile = allProfiles.find(
        (p) => p.email?.trim().toLowerCase() === caller.email
      );
      return {
        role: 'admin',
        adminId: caller.adminId ?? adminProfile?.id,
        adminName: adminProfile?.fullName || 'Администратор',
        viewerKey: 'admin',
      };
    }

    const candidateMasterId = String(
      bodyMasterId || req.query.masterId || req.headers['x-master-id'] || ''
    ).trim();
    if (!isUuid(candidateMasterId)) {
      res.status(401).json({ error: 'Требуется авторизация мастера или администратора' });
      return null;
    }

    const [master] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.id, candidateMasterId))
      .limit(1);

    if (!master || (master.role !== 'master' && master.role !== 'admin')) {
      res.status(403).json({ error: 'Профиль мастера не найден' });
      return null;
    }

    return {
      role: 'master',
      masterId: master.id,
      masterName: master.fullName,
      viewerKey: `master:${master.id}`,
    };
  }

  // Ensure Cloud SQL guard for all /api/chat/* endpoints
  app.use('/api/chat', (_req, res, next) => {
    if (!isCloudSqlConfigured()) {
      res.status(503).json({ error: 'База данных Cloud SQL не настроена на сервере' });
      return;
    }
    next();
  });

  // 1. Bootstrap chat state (threads, messages, bans, personal notices, unread counts)
  app.get('/api/chat/bootstrap', async (req: Request, res: Response) => {
    try {
      const requestedRole = String(req.query.role || '').trim();
      const actor = await resolveActor(req, res, requestedRole);
      if (!actor) return;

      const allProfiles = await db.select().from(profiles).orderBy(asc(profiles.createdAt));
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const masterProfiles = allProfiles.filter((p) => p.role === 'master');

      const generalThread = await ensureGeneralThread();

      let visibleThreadRows: ThreadRow[] = [generalThread];
      if (actor.role === 'admin') {
        const existingDirect = await db
          .select()
          .from(chatThreads)
          .where(eq(chatThreads.type, 'direct_admin'));
        const existingByMaster = new Map(
          existingDirect.filter((t) => t.masterId).map((t) => [t.masterId!, t])
        );
        for (const master of masterProfiles) {
          if (!existingByMaster.has(master.id)) {
            const created = await ensureDirectAdminThread(master);
            existingByMaster.set(master.id, created);
          }
        }
        visibleThreadRows = [generalThread, ...Array.from(existingByMaster.values())];
      } else {
        const masterProfile = profileMap.get(actor.masterId);
        if (masterProfile) {
          const direct = await ensureDirectAdminThread(masterProfile);
          visibleThreadRows = [generalThread, direct];
        }
      }

      if (actor.role === 'master') {
        touchMasterLastSeen(actor.masterId);
      }

      const visibleThreadIds = visibleThreadRows.map((t) => t.id);
      const [messageRows, allThreadCursorRows, banRows, noticeRows] = await Promise.all([
        visibleThreadIds.length > 0
          ? db
              .select()
              .from(chatMessages)
              .where(inArray(chatMessages.threadId, visibleThreadIds))
              .orderBy(asc(chatMessages.createdAt))
          : Promise.resolve([]),
        actor.role === 'admin' && visibleThreadIds.length > 0
          ? db
              .select()
              .from(chatReadCursors)
              .where(inArray(chatReadCursors.threadId, visibleThreadIds))
          : db
              .select()
              .from(chatReadCursors)
              .where(eq(chatReadCursors.viewerKey, actor.viewerKey)),
        actor.role === 'admin'
          ? db.select().from(chatBans).orderBy(desc(chatBans.createdAt))
          : db
              .select()
              .from(chatBans)
              .where(eq(chatBans.masterId, actor.masterId))
              .orderBy(desc(chatBans.createdAt)),
        actor.role === 'admin'
          ? db
              .select()
              .from(appNotifications)
              .where(inArray(appNotifications.kind, ['admin_personal', 'chat_ban']))
              .orderBy(desc(appNotifications.createdAt))
          : db
              .select()
              .from(appNotifications)
              .where(
                and(
                  eq(appNotifications.targetRole, 'master'),
                  eq(appNotifications.targetMasterId, actor.masterId),
                  inArray(appNotifications.kind, ['admin_personal', 'chat_ban'])
                )
              )
              .orderBy(desc(appNotifications.createdAt)),
      ]);

      const cursorRows = allThreadCursorRows.filter((c) => c.viewerKey === actor.viewerKey);
      const masterReadCursors: ChatMasterReadCursor[] | undefined =
        actor.role === 'admin'
          ? allThreadCursorRows
              .filter((c) => c.viewerKey.startsWith('master:'))
              .map((c) => ({
                masterId: c.viewerKey.slice('master:'.length),
                threadId: c.threadId,
                lastReadAt: toIsoString(c.lastReadAt),
              }))
          : undefined;
      const presenceSnapshot = actor.role === 'admin' ? getPresenceSnapshot() : undefined;

      const cursorMap = new Map(cursorRows.map((c) => [c.threadId, toIsoString(c.lastReadAt)]));
      const messages = messageRows.map(mapMessageRow);
      const messagesByThread = new Map<string, ChatMessage[]>();
      for (const m of messages) {
        const list = messagesByThread.get(m.threadId) ?? [];
        list.push(m);
        messagesByThread.set(m.threadId, list);
      }

      const chatActor =
        actor.role === 'admin'
          ? ({ role: 'admin' } as const)
          : ({ role: 'master', masterId: actor.masterId } as const);

      const threads: ChatThread[] = visibleThreadRows
        .map((row) => {
          const threadMsgs = messagesByThread.get(row.id) ?? [];
          const nonDeleted = threadMsgs.filter((m) => !m.deletedAt);
          const lastMsg = nonDeleted[nonDeleted.length - 1];
          const targetMaster = row.masterId ? profileMap.get(row.masterId) : undefined;
          const threadType: ChatThreadType =
            row.type === 'direct_admin' ? 'direct_admin' : 'general';
          const isGeneral = threadType === 'general';
          const title = isGeneral
            ? 'Общий чат мастеров'
            : actor.role === 'admin'
            ? targetMaster?.fullName || row.title
            : 'Связь с администратором';

          return {
            id: row.id,
            type: threadType,
            masterId: row.masterId ?? undefined,
            masterName: targetMaster?.fullName,
            masterCity: targetMaster ? normalizeCity(targetMaster.city) : undefined,
            title,
            lastMessageAt: lastMsg?.createdAt ?? toOptionalIsoString(row.lastMessageAt),
            lastMessagePreview: lastMsg
              ? `${lastMsg.senderName}: ${lastMsg.body.slice(0, 72)}`
              : undefined,
            unreadCount: countUnreadMsgs(threadMsgs, cursorMap.get(row.id), chatActor),
            createdAt: toIsoString(row.createdAt),
          };
        })
        .sort((a, b) => {
          if (a.type === 'general' && b.type !== 'general') return -1;
          if (b.type === 'general' && a.type !== 'general') return 1;
          const tA = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
          const tB = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
          if (tA !== tB) return tB - tA;
          return a.title.localeCompare(b.title, 'ru');
        });

      res.json({
        threads,
        messages,
        bans: banRows.map((b) => mapBanRow(b, profileMap)),
        personalNotices: noticeRows.map(mapNoticeRow),
        ...(masterReadCursors ? { masterReadCursors } : {}),
        ...(presenceSnapshot
          ? {
              onlineMasterIds: presenceSnapshot.onlineMasterIds,
              masterLastSeen: presenceSnapshot.masterLastSeen,
            }
          : {}),
      });
    } catch (error) {
      console.error('Error in GET /api/chat/bootstrap:', error);
      res.status(500).json({ error: 'Ошибка загрузки чата' });
    }
  });

  // 2. Mark a thread as read
  app.post('/api/chat/threads/:id/read', async (req: Request, res: Response) => {
    try {
      const threadId = String(req.params.id || '');
      if (!isUuid(threadId)) {
        res.status(400).json({ error: 'Некорректный ID чата' });
        return;
      }
      const { role, masterId } = (req.body || {}) as { role?: string; masterId?: string };
      const actor = await resolveActor(req, res, role, masterId);
      if (!actor) return;

      const [thread] = await db
        .select()
        .from(chatThreads)
        .where(eq(chatThreads.id, threadId))
        .limit(1);
      if (!thread) {
        res.status(404).json({ error: 'Чат не найден' });
        return;
      }

      const allowed = canReadThread(
        actor.role === 'admin'
          ? { role: 'admin' }
          : { role: 'master', masterId: actor.masterId },
        {
          type: thread.type === 'direct_admin' ? 'direct_admin' : 'general',
          masterId: thread.masterId ?? undefined,
        }
      );
      if (!allowed) {
        res.status(403).json({ error: 'Нет доступа к этому чату' });
        return;
      }

      const now = new Date();
      await upsertReadCursor(actor.viewerKey, threadId, now);
      if (actor.role === 'master') {
        const nowIso = now.toISOString();
        touchMasterLastSeen(actor.masterId, nowIso);
        emit({
          type: 'chat:thread_read',
          threadId,
          masterId: actor.masterId,
          lastReadAt: nowIso,
        });
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/chat/threads/:id/read:', error);
      res.status(500).json({ error: 'Ошибка отметки прочтения' });
    }
  });

  // 3. Send a message
  app.post('/api/chat/messages', async (req: Request, res: Response) => {
    try {
      const { threadId, body, replyToMessageId, senderRole, masterId } = (req.body || {}) as {
        threadId?: string;
        body?: string;
        replyToMessageId?: string;
        senderRole?: string;
        masterId?: string;
      };

      if (!isUuid(threadId)) {
        res.status(400).json({ error: 'Некорректный ID чата' });
        return;
      }

      const validation = validateMsgBody(body || '');
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const actor = await resolveActor(req, res, senderRole, masterId);
      if (!actor) return;

      const [thread] = await db
        .select()
        .from(chatThreads)
        .where(eq(chatThreads.id, threadId))
        .limit(1);
      if (!thread) {
        res.status(404).json({ error: 'Чат не найден' });
        return;
      }

      const threadMeta = {
        type: (thread.type === 'direct_admin' ? 'direct_admin' : 'general') as ChatThreadType,
        masterId: thread.masterId ?? undefined,
      };
      const chatActor =
        actor.role === 'admin'
          ? ({ role: 'admin' } as const)
          : ({ role: 'master', masterId: actor.masterId } as const);

      const allProfiles = await db.select().from(profiles);
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const activeBanRows =
        actor.role === 'master'
          ? await db
              .select()
              .from(chatBans)
              .where(and(eq(chatBans.masterId, actor.masterId), isNull(chatBans.liftedAt)))
          : [];
      const mappedBans = activeBanRows.map((b) => mapBanRow(b, profileMap));

      const sendCheck = canSendInThread(chatActor, threadMeta, mappedBans);
      if (!sendCheck.allowed) {
        res.status(403).json({
          error: sendCheck.reason || 'Отправка сообщений в этот чат недоступна',
          activeBan: sendCheck.activeBan ?? null,
        });
        return;
      }

      const validReplyId = isUuid(replyToMessageId) ? replyToMessageId : null;
      const now = new Date();
      const [inserted] = await db
        .insert(chatMessages)
        .values({
          threadId: thread.id,
          senderRole: actor.role,
          senderMasterId: actor.role === 'master' ? actor.masterId : actor.adminId ?? null,
          senderName: actor.role === 'admin' ? `${actor.adminName} (Админ)` : actor.masterName,
          body: validation.body,
          replyToMessageId: validReplyId,
          createdAt: now,
        })
        .returning();

      await Promise.all([
        db.update(chatThreads).set({ lastMessageAt: now }).where(eq(chatThreads.id, thread.id)),
        upsertReadCursor(actor.viewerKey, thread.id, now),
      ]);

      const mapped = mapMessageRow(inserted);
      emit({
        type: 'chat:message_created',
        threadType: threadMeta.type,
        threadMasterId: threadMeta.masterId,
        message: mapped,
      });
      if (actor.role === 'master') {
        const nowIso = now.toISOString();
        touchMasterLastSeen(actor.masterId, nowIso);
        emit({
          type: 'chat:thread_read',
          threadId: thread.id,
          masterId: actor.masterId,
          lastReadAt: nowIso,
        });
      }

      const actorUserId = actor.role === 'master' ? actor.masterId : actor.adminId;
      const targetKeys = new Set<string>();
      let notifyAdmins = false;
      if (thread.type === 'general') {
        for (const p of allProfiles) {
          if ((p.role === 'admin' || p.isAdmin) && actor.role !== 'admin') {
            notifyAdmins = true;
          }
          if (p.role === 'master' && p.id !== actorUserId) {
            targetKeys.add(`master:${p.id}`);
          }
        }
      } else {
        if (actor.role === 'admin') {
          if (thread.masterId) targetKeys.add(`master:${thread.masterId}`);
        } else {
          notifyAdmins = true;
        }
      }

      if (notifyAdmins) {
        const adminKeys = await getAdminPushTargetKeys();
        for (const k of adminKeys) {
          if (k !== actor.viewerKey) {
            targetKeys.add(k);
          }
        }
      }

      let exactBadgeCount: number | undefined;
      if (thread.type === 'direct_admin' && actor.role === 'admin' && thread.masterId) {
        try {
          const targetMasterKey = `master:${thread.masterId}`;
          const [masterThreads, masterCursors, unreadNotifs] = await Promise.all([
            db
              .select({ id: chatThreads.id, type: chatThreads.type, masterId: chatThreads.masterId })
              .from(chatThreads),
            db
              .select({ threadId: chatReadCursors.threadId, lastReadAt: chatReadCursors.lastReadAt })
              .from(chatReadCursors)
              .where(eq(chatReadCursors.viewerKey, targetMasterKey)),
            db
              .select({ id: appNotifications.id })
              .from(appNotifications)
              .where(
                and(
                  eq(appNotifications.targetRole, 'master'),
                  eq(appNotifications.targetMasterId, thread.masterId),
                  eq(appNotifications.isRead, false),
                  inArray(appNotifications.kind, ['admin_personal', 'chat_ban'])
                )
              ),
          ]);
          const relevantThreads = masterThreads.filter(
            (t) => t.type === 'general' || t.masterId === thread.masterId
          );
          const relevantIds = relevantThreads.map((t) => t.id);
          const cursorByThread = new Map(
            masterCursors.map((c) => [c.threadId, toIsoString(c.lastReadAt)])
          );
          const relevantMsgs =
            relevantIds.length > 0
              ? await db
                  .select()
                  .from(chatMessages)
                  .where(inArray(chatMessages.threadId, relevantIds))
              : [];
          const mappedRelevant = relevantMsgs.map(mapMessageRow);
          let totalUnread = unreadNotifs.length;
          for (const t of relevantThreads) {
            const threadMsgs = mappedRelevant.filter((m) => m.threadId === t.id);
            totalUnread += countUnreadMsgs(threadMsgs, cursorByThread.get(t.id), {
              role: 'master',
              masterId: thread.masterId,
            });
          }
          exactBadgeCount = Math.max(1, totalUnread);
        } catch {
          exactBadgeCount = undefined;
        }
      }

      const pushPayload = {
        title:
          thread.type === 'general'
            ? `Общий чат · ${inserted.senderName}`
            : `Личный чат · ${inserted.senderName}`,
        body: inserted.body,
        tag: `chat-${thread.id}-${inserted.id}`,
        threadId: thread.id,
        messageId: inserted.id,
        eventId: inserted.id,
        badgeCount: exactBadgeCount,
        incrementBadge: true,
      };
      if (targetKeys.size > 0) {
        void sendWebPushToViewers(Array.from(targetKeys), pushPayload, {
          excludeViewerKeys: [actor.viewerKey],
          excludeUserIds: actorUserId ? [actorUserId] : undefined,
        });
      }

      res.json({ ok: true, message: mapped });
    } catch (error) {
      console.error('Error in POST /api/chat/messages:', error);
      res.status(500).json({ error: 'Ошибка отправки сообщения' });
    }
  });

  // 4. Edit a message
  app.patch('/api/chat/messages/:id', async (req: Request, res: Response) => {
    try {
      const messageId = String(req.params.id || '');
      if (!isUuid(messageId)) {
        res.status(400).json({ error: 'Некорректный ID сообщения' });
        return;
      }

      const { body, senderRole, masterId } = (req.body || {}) as {
        body?: string;
        senderRole?: string;
        masterId?: string;
      };

      const validation = validateMsgBody(body || '');
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const actor = await resolveActor(req, res, senderRole, masterId);
      if (!actor) return;

      const [existing] = await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.id, messageId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Сообщение не найдено' });
        return;
      }

      const [thread] = await db
        .select()
        .from(chatThreads)
        .where(eq(chatThreads.id, existing.threadId))
        .limit(1);
      if (!thread) {
        res.status(404).json({ error: 'Чат не найден' });
        return;
      }

      const threadMeta = {
        type: (thread.type === 'direct_admin' ? 'direct_admin' : 'general') as ChatThreadType,
        masterId: thread.masterId ?? undefined,
      };
      const chatActor =
        actor.role === 'admin'
          ? ({ role: 'admin' } as const)
          : ({ role: 'master', masterId: actor.masterId } as const);

      const allProfiles = await db.select().from(profiles);
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const activeBanRows =
        actor.role === 'master'
          ? await db
              .select()
              .from(chatBans)
              .where(and(eq(chatBans.masterId, actor.masterId), isNull(chatBans.liftedAt)))
          : [];
      const mappedBans = activeBanRows.map((b) => mapBanRow(b, profileMap));

      const editCheck = canEditMsg(chatActor, mapMessageRow(existing), threadMeta, mappedBans);
      if (!editCheck.allowed) {
        res.status(403).json({ error: editCheck.reason || 'Редактирование запрещено' });
        return;
      }

      const [updated] = await db
        .update(chatMessages)
        .set({
          body: validation.body,
          editedAt: new Date(),
        })
        .where(eq(chatMessages.id, messageId))
        .returning();

      const mapped = mapMessageRow(updated);
      emit({
        type: 'chat:message_updated',
        threadType: threadMeta.type,
        threadMasterId: threadMeta.masterId,
        message: mapped,
      });

      res.json({ ok: true, message: mapped });
    } catch (error) {
      console.error('Error in PATCH /api/chat/messages/:id:', error);
      res.status(500).json({ error: 'Ошибка редактирования сообщения' });
    }
  });

  // 5. Delete a message (Author or Admin moderation)
  app.delete('/api/chat/messages/:id', async (req: Request, res: Response) => {
    try {
      const messageId = String(req.params.id || '');
      if (!isUuid(messageId)) {
        res.status(400).json({ error: 'Некорректный ID сообщения' });
        return;
      }

      const senderRole = String(req.body?.senderRole || req.query.senderRole || '').trim();
      const masterId = String(req.body?.masterId || req.query.masterId || '').trim();
      const actor = await resolveActor(req, res, senderRole, masterId);
      if (!actor) return;

      const [existing] = await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.id, messageId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Сообщение не найдено' });
        return;
      }

      const [thread] = await db
        .select()
        .from(chatThreads)
        .where(eq(chatThreads.id, existing.threadId))
        .limit(1);
      if (!thread) {
        res.status(404).json({ error: 'Чат не найден' });
        return;
      }

      const chatActor =
        actor.role === 'admin'
          ? ({ role: 'admin' } as const)
          : ({ role: 'master', masterId: actor.masterId } as const);

      if (!canDeleteMsg(chatActor, mapMessageRow(existing))) {
        res.status(403).json({ error: 'Нет прав на удаление этого сообщения' });
        return;
      }

      const [updated] = await db
        .update(chatMessages)
        .set({
          deletedAt: new Date(),
          deletedByRole: actor.role === 'admin' ? 'admin' : 'author',
          isPinned: false,
          pinnedAt: null,
          pinnedByName: null,
        })
        .where(eq(chatMessages.id, messageId))
        .returning();

      const mapped = mapMessageRow(updated);
      emit({
        type: 'chat:message_deleted',
        threadType: thread.type === 'direct_admin' ? 'direct_admin' : 'general',
        threadMasterId: thread.masterId ?? undefined,
        message: mapped,
      });

      res.json({ ok: true, message: mapped });
    } catch (error) {
      console.error('Error in DELETE /api/chat/messages/:id:', error);
      res.status(500).json({ error: 'Ошибка удаления сообщения' });
    }
  });

  // 6. Pin / Unpin message (Admin only)
  app.post('/api/chat/messages/:id/pin', async (req: Request, res: Response) => {
    try {
      const caller = await deps.requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const messageId = String(req.params.id || '');
      if (!isUuid(messageId)) {
        res.status(400).json({ error: 'Некорректный ID сообщения' });
        return;
      }

      const pinned = Boolean(req.body?.pinned ?? true);
      const [existing] = await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.id, messageId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Сообщение не найдено' });
        return;
      }

      if (pinned && !canPinMsg({ role: 'admin' }, mapMessageRow(existing))) {
        res.status(400).json({ error: 'Нельзя закрепить удалённое сообщение' });
        return;
      }

      const [thread] = await db
        .select()
        .from(chatThreads)
        .where(eq(chatThreads.id, existing.threadId))
        .limit(1);

      const allProfiles = await db.select().from(profiles);
      const adminProfile = allProfiles.find(
        (p) => p.email?.trim().toLowerCase() === caller.email
      );

      const [updated] = await db
        .update(chatMessages)
        .set({
          isPinned: pinned,
          pinnedAt: pinned ? new Date() : null,
          pinnedByName: pinned ? adminProfile?.fullName || 'Администратор' : null,
        })
        .where(eq(chatMessages.id, messageId))
        .returning();

      const mapped = mapMessageRow(updated);
      if (thread) {
        emit({
          type: 'chat:message_updated',
          threadType: thread.type === 'direct_admin' ? 'direct_admin' : 'general',
          threadMasterId: thread.masterId ?? undefined,
          message: mapped,
        });
      }

      res.json({ ok: true, message: mapped });
    } catch (error) {
      console.error('Error in POST /api/chat/messages/:id/pin:', error);
      res.status(500).json({ error: 'Ошибка закрепления сообщения' });
    }
  });

  // 7. Temporary Ban / Mute in General Chat (Admin only)
  app.post('/api/chat/bans', async (req: Request, res: Response) => {
    try {
      const caller = await deps.requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const { masterId, reason, durationMinutes } = (req.body || {}) as {
        masterId?: string;
        reason?: string;
        durationMinutes?: number;
      };

      if (!isUuid(masterId)) {
        res.status(400).json({ error: 'Некорректный ID мастера' });
        return;
      }

      const validation = validateBan(reason || '', Number(durationMinutes));
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const allProfiles = await db.select().from(profiles);
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const targetMaster = profileMap.get(masterId);
      if (!targetMaster) {
        res.status(404).json({ error: 'Мастер не найден' });
        return;
      }

      const adminProfile = allProfiles.find(
        (p) => p.email?.trim().toLowerCase() === caller.email
      );
      const adminName = adminProfile?.fullName || 'Администратор';
      const now = new Date();
      const expiresAt = new Date(now.getTime() + validation.durationMinutes * 60_000);

      // Lift previous active bans for this master so there is 1 clear current ban
      await db
        .update(chatBans)
        .set({ liftedAt: now })
        .where(and(eq(chatBans.masterId, masterId), isNull(chatBans.liftedAt)));

      const [banRow] = await db
        .insert(chatBans)
        .values({
          masterId,
          reason: validation.reason,
          bannedByAdminId: caller.adminId ?? adminProfile?.id ?? null,
          bannedByName: adminName,
          expiresAt,
          createdAt: now,
        })
        .returning();

      const [notifRow] = await db
        .insert(appNotifications)
        .values({
          targetRole: 'master',
          targetMasterId: masterId,
          kind: 'chat_ban',
          senderName: adminName,
          title: 'Временная блокировка в общем чате',
          message: `Доступ к отправке сообщений в общем чате ограничен до ${expiresAt.toLocaleString(
            'ru-RU',
            { dateStyle: 'short', timeStyle: 'short' }
          )}. Причина: ${validation.reason}`,
          isRead: false,
          createdAt: now,
        })
        .returning();

      const mappedBan = mapBanRow(banRow, profileMap);
      const mappedNotif = mapNoticeRow(notifRow);

      emit({ type: 'chat:ban_updated', masterId, ban: mappedBan });
      emit({ type: 'chat:notice_created', targetMasterId: masterId, notification: mappedNotif });
      void sendPushToUser(masterId, {
        title: mappedNotif.title,
        body: mappedNotif.message,
        tag: `notice-${mappedNotif.id}`,
        eventId: mappedNotif.id,
        incrementBadge: true,
      });

      res.json({ ok: true, ban: mappedBan, notification: mappedNotif });
    } catch (error) {
      console.error('Error in POST /api/chat/bans:', error);
      res.status(500).json({ error: 'Ошибка блокировки пользователя в чате' });
    }
  });

  // 8. Lift a temporary ban early (Admin only)
  app.post('/api/chat/bans/:id/lift', async (req: Request, res: Response) => {
    try {
      const caller = await deps.requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const banId = String(req.params.id || '');
      if (!isUuid(banId)) {
        res.status(400).json({ error: 'Некорректный ID блокировки' });
        return;
      }

      const [updated] = await db
        .update(chatBans)
        .set({ liftedAt: new Date() })
        .where(eq(chatBans.id, banId))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Блокировка не найдена' });
        return;
      }

      const allProfiles = await db.select().from(profiles);
      const profileMap = new Map(allProfiles.map((p) => [p.id, p]));
      const mappedBan = mapBanRow(updated, profileMap);
      emit({ type: 'chat:ban_updated', masterId: updated.masterId, ban: mappedBan });

      res.json({ ok: true, ban: mappedBan });
    } catch (error) {
      console.error('Error in POST /api/chat/bans/:id/lift:', error);
      res.status(500).json({ error: 'Ошибка снятия блокировки' });
    }
  });

  // 9. Send Personal Notification from Admin (Admin only)
  app.post('/api/chat/notices', async (req: Request, res: Response) => {
    try {
      const caller = await deps.requireAuthorizedAdmin(req, res);
      if (!caller) return;

      const { masterId, broadcastAll, title, message } = (req.body || {}) as {
        masterId?: string;
        broadcastAll?: boolean;
        title?: string;
        message?: string;
      };

      const validation = validateNotice(title || '', message || '');
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const allProfiles = await db.select().from(profiles);
      const adminProfile = allProfiles.find(
        (p) => p.email?.trim().toLowerCase() === caller.email
      );
      const adminName = adminProfile?.fullName || 'Администратор';

      let targetMasterIds: string[] = [];
      if (broadcastAll) {
        targetMasterIds = allProfiles.filter((p) => p.role === 'master').map((p) => p.id);
      } else {
        if (!isUuid(masterId)) {
          res.status(400).json({ error: 'Выберите мастера для личного уведомления' });
          return;
        }
        const exists = allProfiles.some((p) => p.id === masterId && p.role === 'master');
        if (!exists) {
          res.status(404).json({ error: 'Мастер не найден' });
          return;
        }
        targetMasterIds = [masterId];
      }

      if (targetMasterIds.length === 0) {
        res.status(400).json({ error: 'Нет получателей для уведомления' });
        return;
      }

      const now = new Date();
      const inserted = await db
        .insert(appNotifications)
        .values(
          targetMasterIds.map((targetId) => ({
            targetRole: 'master',
            targetMasterId: targetId,
            kind: 'admin_personal',
            senderName: adminName,
            title: validation.title,
            message: validation.message,
            isRead: false,
            createdAt: now,
          }))
        )
        .returning();

      const notifications = inserted.map(mapNoticeRow);
      for (const notif of notifications) {
        emit({
          type: 'chat:notice_created',
          targetMasterId: notif.targetMasterId,
          notification: notif,
        });
        if (notif.targetMasterId) {
          void sendPushToUser(notif.targetMasterId, {
            title: notif.title,
            body: notif.message,
            tag: `notice-${notif.id}`,
            eventId: notif.id,
            incrementBadge: true,
          });
        }
      }

      res.json({ ok: true, notifications });
    } catch (error) {
      console.error('Error in POST /api/chat/notices:', error);
      res.status(500).json({ error: 'Ошибка отправки личного уведомления' });
    }
  });

  // 10. Mark personal notification as read
  app.post('/api/chat/notices/:id/read', async (req: Request, res: Response) => {
    try {
      const noticeId = String(req.params.id || '');
      if (!isUuid(noticeId)) {
        res.status(400).json({ error: 'Некорректный ID уведомления' });
        return;
      }
      const { role, masterId } = (req.body || {}) as { role?: string; masterId?: string };
      const actor = await resolveActor(req, res, role, masterId);
      if (!actor) return;

      const [existing] = await db
        .select()
        .from(appNotifications)
        .where(eq(appNotifications.id, noticeId))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Уведомление не найдено' });
        return;
      }
      if (actor.role === 'master' && existing.targetMasterId !== actor.masterId) {
        res.status(403).json({ error: 'Нельзя отметить чужое уведомление' });
        return;
      }

      await db
        .update(appNotifications)
        .set({ isRead: true })
        .where(eq(appNotifications.id, noticeId));

      emit({
        type: 'chat:notice_read',
        targetMasterId: existing.targetMasterId ?? undefined,
        notificationId: noticeId,
      });

      res.json({ ok: true });
    } catch (error) {
      console.error('Error in POST /api/chat/notices/:id/read:', error);
      res.status(500).json({ error: 'Ошибка обновления уведомления' });
    }
  });
}
