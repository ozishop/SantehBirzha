import type { ChatBan, ChatMasterReadCursor, ChatMessage, ChatThread } from '../types/domain';

export const CHAT_MESSAGE_MAX_LENGTH = 2000;
export const CHAT_BAN_MIN_MINUTES = 1;
export const CHAT_BAN_MAX_MINUTES = 30 * 24 * 60;

export const CHAT_QUICK_EMOJIS: readonly string[] = [
  '👍', '👎', '👌', '🤝', '👏', '🔥',
  '✅', '❌', '⚠️', '🚨', '🔧', '🪛',
  '🚿', '🚰', '🚽', '🛁', '🧰', '📍',
  '⏱️', '💰', '📸', '📞', '💬', '🙏',
  '😄', '😊', '😉', '🤔', '😅', '💪',
  '❤️', '🎉', '👀', '📌', '⚡', '🏠',
];

export interface ChatBanPreset {
  label: string;
  minutes: number;
}

export const CHAT_BAN_PRESETS: readonly ChatBanPreset[] = [
  { label: '15 мин', minutes: 15 },
  { label: '1 час', minutes: 60 },
  { label: '6 часов', minutes: 360 },
  { label: '24 часа', minutes: 1440 },
  { label: '3 дня', minutes: 4320 },
  { label: '7 дней', minutes: 10080 },
];

export function validateChatMessageBody(
  raw: string
): { ok: true; body: string } | { ok: false; error: string } {
  const cleaned = String(raw ?? '').trim();
  if (!cleaned) {
    return { ok: false, error: 'Введите текст сообщения' };
  }
  if (cleaned.length > CHAT_MESSAGE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Сообщение не должно превышать ${CHAT_MESSAGE_MAX_LENGTH} символов`,
    };
  }
  return { ok: true, body: cleaned };
}

export function validateChatBanInput(
  rawReason: string,
  durationMinutes: number
): { ok: true; reason: string; durationMinutes: number } | { ok: false; error: string } {
  const reason = String(rawReason ?? '').trim();
  if (reason.length < 3) {
    return { ok: false, error: 'Укажите причину блокировки (минимум 3 символа)' };
  }
  if (reason.length > 300) {
    return { ok: false, error: 'Причина блокировки не должна превышать 300 символов' };
  }
  const rounded = Math.round(Number(durationMinutes));
  if (
    !Number.isFinite(rounded) ||
    rounded < CHAT_BAN_MIN_MINUTES ||
    rounded > CHAT_BAN_MAX_MINUTES
  ) {
    return {
      ok: false,
      error: 'Срок блокировки должен быть от 1 минуты до 30 дней',
    };
  }
  return { ok: true, reason, durationMinutes: rounded };
}

export function validatePersonalNoticeInput(
  rawTitle: string,
  rawMessage: string
): { ok: true; title: string; message: string } | { ok: false; error: string } {
  const title = String(rawTitle ?? '').trim();
  const message = String(rawMessage ?? '').trim();
  if (title.length < 2) {
    return { ok: false, error: 'Укажите заголовок уведомления (минимум 2 символа)' };
  }
  if (title.length > 120) {
    return { ok: false, error: 'Заголовок не должен превышать 120 символов' };
  }
  if (message.length < 3) {
    return { ok: false, error: 'Введите текст личного уведомления' };
  }
  if (message.length > 1000) {
    return { ok: false, error: 'Текст уведомления не должен превышать 1000 символов' };
  }
  return { ok: true, title, message };
}

export function isChatBanActive(ban: ChatBan, nowMs: number = Date.now()): boolean {
  if (ban.liftedAt) return false;
  const expMs = Date.parse(ban.expiresAt);
  if (!Number.isFinite(expMs)) return false;
  return expMs > nowMs;
}

export function getActiveChatBanForMaster(
  bans: ChatBan[],
  masterId: string | undefined,
  nowMs: number = Date.now()
): ChatBan | null {
  if (!masterId) return null;
  let latest: ChatBan | null = null;
  let latestExp = -1;
  for (const ban of bans) {
    if (ban.masterId !== masterId) continue;
    if (!isChatBanActive(ban, nowMs)) continue;
    const expMs = Date.parse(ban.expiresAt);
    if (expMs > latestExp) {
      latest = ban;
      latestExp = expMs;
    }
  }
  return latest;
}

export function formatChatBanRemaining(
  expiresAtIso: string,
  nowMs: number = Date.now()
): string {
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    return 'истекла';
  }
  const diffMin = Math.max(1, Math.ceil((expMs - nowMs) / 60_000));
  if (diffMin < 60) {
    return `${diffMin} мин.`;
  }
  const totalHours = Math.floor(diffMin / 60);
  const remMinutes = diffMin % 60;
  if (totalHours < 24) {
    return remMinutes > 0 ? `${totalHours} ч ${remMinutes} мин.` : `${totalHours} ч`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days} дн. ${remHours} ч` : `${days} дн.`;
}

export interface ChatActor {
  role: 'master' | 'admin';
  masterId?: string;
}

export function canViewerReadChatThread(
  actor: ChatActor,
  thread: Pick<ChatThread, 'type' | 'masterId'>
): boolean {
  if (actor.role === 'admin') return true;
  if (thread.type === 'general') return Boolean(actor.masterId);
  return Boolean(actor.masterId && thread.masterId === actor.masterId);
}

export function canViewerSendInChatThread(
  actor: ChatActor,
  thread: Pick<ChatThread, 'type' | 'masterId'>,
  bans: ChatBan[],
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string; activeBan?: ChatBan } {
  if (!canViewerReadChatThread(actor, thread)) {
    return { allowed: false, reason: 'Нет доступа к этому чату' };
  }
  if (actor.role === 'admin') {
    return { allowed: true };
  }
  if (thread.type === 'general') {
    const activeBan = getActiveChatBanForMaster(bans, actor.masterId, nowMs);
    if (activeBan) {
      return {
        allowed: false,
        activeBan,
        reason: `Вы временно заблокированы в общем чате ещё на ${formatChatBanRemaining(
          activeBan.expiresAt,
          nowMs
        )}. Причина: ${activeBan.reason}`,
      };
    }
  }
  return { allowed: true };
}

export function isChatMessageAuthor(actor: ChatActor, message: ChatMessage): boolean {
  if (actor.role === 'admin') {
    return message.senderRole === 'admin';
  }
  return (
    message.senderRole === 'master' &&
    Boolean(actor.masterId && message.senderMasterId === actor.masterId)
  );
}

export function canActorEditChatMessage(
  actor: ChatActor,
  message: ChatMessage,
  thread: Pick<ChatThread, 'type' | 'masterId'>,
  bans: ChatBan[],
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string } {
  if (message.deletedAt) {
    return { allowed: false, reason: 'Удалённое сообщение нельзя редактировать' };
  }
  if (!isChatMessageAuthor(actor, message)) {
    return { allowed: false, reason: 'Можно редактировать только свои сообщения' };
  }
  if (actor.role === 'master' && thread.type === 'general') {
    const activeBan = getActiveChatBanForMaster(bans, actor.masterId, nowMs);
    if (activeBan) {
      return {
        allowed: false,
        reason: 'Редактирование в общем чате недоступно во время блокировки',
      };
    }
  }
  return { allowed: true };
}

export function canActorDeleteChatMessage(actor: ChatActor, message: ChatMessage): boolean {
  if (message.deletedAt) return false;
  if (actor.role === 'admin') return true;
  return isChatMessageAuthor(actor, message);
}

export function canActorPinChatMessage(
  actor: ChatActor,
  message: ChatMessage
): boolean {
  if (message.deletedAt) return false;
  return actor.role === 'admin';
}

export function countThreadUnreadMessages(
  messages: ChatMessage[],
  lastReadAtIso: string | undefined,
  actor: ChatActor
): number {
  const lastReadMs = lastReadAtIso ? Date.parse(lastReadAtIso) : 0;
  const safeCursorMs = Number.isFinite(lastReadMs) ? lastReadMs : 0;
  let count = 0;
  for (const msg of messages) {
    if (msg.deletedAt) continue;
    if (isChatMessageAuthor(actor, msg)) continue;
    const createdMs = Date.parse(msg.createdAt);
    if (Number.isFinite(createdMs) && createdMs > safeCursorMs) {
      count += 1;
    }
  }
  return count;
}

export function insertEmojiAtCursor(
  text: string,
  emoji: string,
  selectionStart?: number | null,
  selectionEnd?: number | null
): { nextText: string; nextCursor: number } {
  const base = String(text ?? '');
  const start =
    typeof selectionStart === 'number' && selectionStart >= 0 && selectionStart <= base.length
      ? selectionStart
      : base.length;
  const end =
    typeof selectionEnd === 'number' && selectionEnd >= start && selectionEnd <= base.length
      ? selectionEnd
      : start;
  const nextText = base.slice(0, start) + emoji + base.slice(end);
  return {
    nextText,
    nextCursor: start + emoji.length,
  };
}

export function mergeChatMessageList(
  existing: ChatMessage[],
  incoming: ChatMessage
): ChatMessage[] {
  const idx = existing.findIndex((m) => m.id === incoming.id);
  const next =
    idx >= 0
      ? existing.map((m, i) => (i === idx ? incoming : m))
      : [...existing, incoming];
  return next.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export interface DetectedChatAlert {
  id: string;
  kind: 'message' | 'notice';
  title: string;
  body: string;
  threadId?: string;
}

export function detectNewChatAlertsFromBootstrap(params: {
  actor: ChatActor;
  threads: ChatThread[];
  messages: ChatMessage[];
  personalNotices: Array<{
    id: string;
    targetMasterId?: string;
    title: string;
    message: string;
    isRead: boolean;
    createdAt: string;
  }>;
  knownMessageIds: Set<string>;
  knownNoticeIds: Set<string>;
  activeThreadId: string | null;
  isChatVisible: boolean;
}): {
  newMessages: ChatMessage[];
  newNotices: Array<{ id: string; title: string; message: string }>;
  latestAlert: DetectedChatAlert | null;
} {
  const {
    actor,
    threads,
    messages,
    personalNotices,
    knownMessageIds,
    knownNoticeIds,
    activeThreadId,
    isChatVisible,
  } = params;

  const threadById = new Map(threads.map((t) => [t.id, t]));
  const newMessages: ChatMessage[] = [];
  for (const msg of messages) {
    if (knownMessageIds.has(msg.id)) continue;
    if (msg.deletedAt) continue;
    if (isChatMessageAuthor(actor, msg)) continue;
    if (isChatVisible && activeThreadId === msg.threadId) continue;
    newMessages.push(msg);
  }

  const newNotices: Array<{ id: string; title: string; message: string }> = [];
  if (actor.role === 'master' && actor.masterId) {
    for (const notice of personalNotices) {
      if (knownNoticeIds.has(notice.id)) continue;
      if (notice.isRead) continue;
      if (notice.targetMasterId !== actor.masterId) continue;
      newNotices.push({
        id: notice.id,
        title: notice.title,
        message: notice.message,
      });
    }
  }

  let latestAlert: DetectedChatAlert | null = null;
  if (newNotices.length > 0) {
    const latestNotice = newNotices[0];
    latestAlert = {
      id: latestNotice.id,
      kind: 'notice',
      title: latestNotice.title,
      body: latestNotice.message,
    };
  } else if (newMessages.length > 0) {
    const sorted = [...newMessages].sort(
      (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
    );
    const latestMsg = sorted[sorted.length - 1];
    const thread = threadById.get(latestMsg.threadId);
    const title =
      thread?.type === 'direct_admin'
        ? `Личный чат · ${latestMsg.senderName}`
        : `Общий чат · ${latestMsg.senderName}`;
    latestAlert = {
      id: latestMsg.id,
      kind: 'message',
      title,
      body: latestMsg.body,
      threadId: latestMsg.threadId,
    };
  }

  return { newMessages, newNotices, latestAlert };
}

export function countMessageViewsByMasters(
  message: Pick<
    ChatMessage,
    'threadId' | 'createdAt' | 'deletedAt' | 'senderRole' | 'senderMasterId'
  >,
  masterReadCursors: readonly ChatMasterReadCursor[],
  validMasterIds?: ReadonlySet<string>
): { viewCount: number; viewerMasterIds: string[] } {
  if (message.deletedAt) {
    return { viewCount: 0, viewerMasterIds: [] };
  }
  const msgMs = Date.parse(message.createdAt);
  if (!Number.isFinite(msgMs)) {
    return { viewCount: 0, viewerMasterIds: [] };
  }
  const viewerIds = new Set<string>();
  for (const cursor of masterReadCursors) {
    if (cursor.threadId !== message.threadId) continue;
    if (!cursor.masterId) continue;
    if (validMasterIds && !validMasterIds.has(cursor.masterId)) continue;
    if (
      message.senderRole === 'master' &&
      message.senderMasterId &&
      cursor.masterId === message.senderMasterId
    ) {
      continue;
    }
    const readMs = Date.parse(cursor.lastReadAt);
    if (Number.isFinite(readMs) && readMs >= msgMs) {
      viewerIds.add(cursor.masterId);
    }
  }
  return {
    viewCount: viewerIds.size,
    viewerMasterIds: Array.from(viewerIds),
  };
}

export function upsertMasterReadCursorList(
  cursors: readonly ChatMasterReadCursor[],
  incoming: ChatMasterReadCursor
): ChatMasterReadCursor[] {
  const incomingMs = Date.parse(incoming.lastReadAt);
  const idx = cursors.findIndex(
    (c) => c.masterId === incoming.masterId && c.threadId === incoming.threadId
  );
  if (idx < 0) {
    return [...cursors, incoming];
  }
  const existing = cursors[idx];
  const existingMs = Date.parse(existing.lastReadAt);
  if (Number.isFinite(existingMs) && Number.isFinite(incomingMs) && existingMs > incomingMs) {
    return [...cursors];
  }
  return cursors.map((c, i) => (i === idx ? incoming : c));
}

export function isMasterOnline(
  masterId: string | undefined | null,
  onlineMasterIds: readonly string[]
): boolean {
  if (!masterId) return false;
  return onlineMasterIds.includes(masterId);
}

export function formatMasterPresenceLabel(
  online: boolean,
  lastSeenAt?: string | null,
  nowMs: number = Date.now()
): string {
  if (online) return 'В сети';
  if (lastSeenAt) {
    const seenMs = Date.parse(lastSeenAt);
    if (Number.isFinite(seenMs)) {
      const diffSec = Math.max(0, Math.floor((nowMs - seenMs) / 1000));
      if (diffSec < 60) {
        return 'Не в сети · только что';
      }
      const diffMin = Math.floor(diffSec / 60);
      if (diffMin < 60) {
        return `Не в сети · ${diffMin} мин. назад`;
      }
    }
  }
  return 'Не в сети';
}


