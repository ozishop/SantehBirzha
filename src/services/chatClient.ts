import { authorizedFetch } from '../lib/apiClient';
import { auth } from '../lib/firebase';
import { updateServerClockOffsetFromResponse } from '../utils/pushNotifications';
import type {
  AppNotification,
  ChatBan,
  ChatBootstrapPayload,
  ChatMessage,
} from '../types/domain';

async function parseJsonOrThrow<T>(resp: Response): Promise<T> {
  updateServerClockOffsetFromResponse(resp);
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `Ошибка сервера (${resp.status})`);
  }
  return data;
}

export async function fetchChatBootstrap(params: {
  role: 'master' | 'admin';
  masterId?: string;
}): Promise<ChatBootstrapPayload> {
  const qs = new URLSearchParams({ role: params.role });
  if (params.role === 'master' && params.masterId) {
    qs.set('masterId', params.masterId);
  }
  const resp = await authorizedFetch(`/api/chat/bootstrap?${qs.toString()}`);
  return parseJsonOrThrow<ChatBootstrapPayload>(resp);
}

export async function markChatThreadRead(params: {
  threadId: string;
  role: 'master' | 'admin';
  masterId?: string;
}): Promise<void> {
  const resp = await authorizedFetch(`/api/chat/threads/${encodeURIComponent(params.threadId)}/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: params.role, masterId: params.masterId }),
  });
  await parseJsonOrThrow<{ ok: boolean }>(resp);
}

export async function sendChatMessageApi(params: {
  threadId: string;
  body: string;
  replyToMessageId?: string;
  senderRole: 'master' | 'admin';
  masterId?: string;
}): Promise<ChatMessage> {
  const resp = await authorizedFetch('/api/chat/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{ ok: boolean; message: ChatMessage }>(resp);
  return data.message;
}

export async function editChatMessageApi(params: {
  messageId: string;
  body: string;
  senderRole: 'master' | 'admin';
  masterId?: string;
}): Promise<ChatMessage> {
  const resp = await authorizedFetch(`/api/chat/messages/${encodeURIComponent(params.messageId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      body: params.body,
      senderRole: params.senderRole,
      masterId: params.masterId,
    }),
  });
  const data = await parseJsonOrThrow<{ ok: boolean; message: ChatMessage }>(resp);
  return data.message;
}

export async function deleteChatMessageApi(params: {
  messageId: string;
  senderRole: 'master' | 'admin';
  masterId?: string;
}): Promise<ChatMessage> {
  const resp = await authorizedFetch(`/api/chat/messages/${encodeURIComponent(params.messageId)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      senderRole: params.senderRole,
      masterId: params.masterId,
    }),
  });
  const data = await parseJsonOrThrow<{ ok: boolean; message: ChatMessage }>(resp);
  return data.message;
}

export async function pinChatMessageApi(params: {
  messageId: string;
  pinned: boolean;
}): Promise<ChatMessage> {
  const resp = await authorizedFetch(`/api/chat/messages/${encodeURIComponent(params.messageId)}/pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned: params.pinned }),
  });
  const data = await parseJsonOrThrow<{ ok: boolean; message: ChatMessage }>(resp);
  return data.message;
}

export async function createChatBanApi(params: {
  masterId: string;
  reason: string;
  durationMinutes: number;
}): Promise<{ ban: ChatBan; notification: AppNotification }> {
  const resp = await authorizedFetch('/api/chat/bans', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<{ ban: ChatBan; notification: AppNotification }>(resp);
}

export async function liftChatBanApi(banId: string): Promise<ChatBan> {
  const resp = await authorizedFetch(`/api/chat/bans/${encodeURIComponent(banId)}/lift`, {
    method: 'POST',
  });
  const data = await parseJsonOrThrow<{ ok: boolean; ban: ChatBan }>(resp);
  return data.ban;
}

export async function sendPersonalNoticeApi(params: {
  masterId?: string;
  broadcastAll?: boolean;
  title: string;
  message: string;
}): Promise<AppNotification[]> {
  const resp = await authorizedFetch('/api/chat/notices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{ ok: boolean; notifications: AppNotification[] }>(resp);
  return data.notifications;
}

export async function markPersonalNoticeReadApi(params: {
  noticeId: string;
  role: 'master' | 'admin';
  masterId?: string;
}): Promise<void> {
  const resp = await authorizedFetch(`/api/chat/notices/${encodeURIComponent(params.noticeId)}/read`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: params.role, masterId: params.masterId }),
  });
  await parseJsonOrThrow<{ ok: boolean }>(resp);
}

export async function buildChatWsUrl(params: {
  role: 'master' | 'admin' | 'client';
  masterId?: string;
  clientPhone?: string;
}): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const qs = new URLSearchParams({ role: params.role });
  if (params.role === 'master' && params.masterId) {
    qs.set('masterId', params.masterId);
  }
  if (params.role === 'client') {
    const digits = (params.clientPhone || '').replace(/\D/g, '');
    if (digits.length < 10) return null;
    qs.set('phoneDigits', digits);
  }
  if (params.role === 'admin') {
    if (auth.currentUser) {
      try {
        const token = await auth.currentUser.getIdToken();
        if (token) qs.set('token', token);
      } catch {
        // Fallback to adminEmail below
      }
    }
    const adminEmail = (window.localStorage.getItem('santeh_admin_email') || '').trim().toLowerCase();
    if (adminEmail) {
      qs.set('adminEmail', adminEmail);
    }
  }
  return `${proto}//${window.location.host}/ws/chat?${qs.toString()}`;
}
