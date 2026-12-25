const CHAT_PUSH_PREF_KEY = 'santeh_chat_push_enabled_v1';
const AUDIO_UNLOCKED_KEY = 'santeh_audio_unlocked_v1';
export const PUSH_BROADCAST_CHANNEL_NAME = 'santehbirzha-push';

export interface PushIdentity {
  viewerKey: string;
  userId?: string | null;
  email?: string | null;
}

export function getClientPushViewerKey(clientPhone: string | null | undefined): string {
  const digits = String(clientPhone || '').replace(/\D/g, '');
  const normalized =
    digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))
      ? `7${digits.slice(1)}`
      : digits.length === 10
      ? `7${digits}`
      : digits;
  return normalized.length >= 10 ? `client-phone:${normalized}` : 'client-phone:anon';
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const clean = String(base64String || '').trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData =
    typeof globalThis.atob === 'function'
      ? globalThis.atob(base64)
      : Buffer.from(base64, 'base64').toString('binary');
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function areVapidKeysEqual(
  subscriptionKey: ArrayBuffer | Uint8Array | null | undefined,
  serverBase64PublicKey: string | null | undefined
): boolean {
  if (!subscriptionKey || !serverBase64PublicKey) return false;
  try {
    const a =
      subscriptionKey instanceof Uint8Array
        ? subscriptionKey
        : new Uint8Array(subscriptionKey);
    const b = urlBase64ToUint8Array(serverBase64PublicKey);
    if (a.length === 0 || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export class PushEventDeduplicator {
  private readonly seen = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(ttlMs = 15_000) {
    this.ttlMs = ttlMs;
  }

  shouldProcess(eventId: string | null | undefined, nowMs = Date.now()): boolean {
    const clean = String(eventId || '').trim();
    if (!clean) return true;

    const existing = this.seen.get(clean);
    if (existing !== undefined && nowMs - existing < this.ttlMs) {
      return false;
    }

    this.seen.set(clean, nowMs);
    if (this.seen.size > 200) {
      for (const [k, ts] of this.seen.entries()) {
        if (nowMs - ts >= this.ttlMs) {
          this.seen.delete(k);
        }
      }
    }
    return true;
  }
}

export function computeServerClockOffsetMs(
  serverDateHeader: string | null | undefined,
  localNowMs = Date.now()
): number {
  if (!serverDateHeader) return 0;
  const serverMs = Date.parse(serverDateHeader);
  if (!Number.isFinite(serverMs)) return 0;
  return serverMs - localNowMs;
}

export function adjustTimestampForClockOffset(
  timestampIsoOrMs: string | number,
  clockOffsetMs: number
): number {
  const serverMs =
    typeof timestampIsoOrMs === 'number' ? timestampIsoOrMs : Date.parse(timestampIsoOrMs);
  if (!Number.isFinite(serverMs)) return Date.now();
  return serverMs - clockOffsetMs;
}

export function isIosNonStandaloneBrowser(userAgent: string, isStandalone: boolean): boolean {
  if (isStandalone) return false;
  return /iphone|ipad|ipod/i.test(userAgent || '');
}

export function isCurrentBrowserIosNonStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    nav.standalone === true;
  const isTouchMac = /macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  return isIosNonStandaloneBrowser(navigator.userAgent, isStandalone) || (isTouchMac && !isStandalone);
}

let cachedChimeWavDataUrl: string | null = null;

function encodeBytesToBase64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa === 'function') {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return globalThis.btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function generateChimeWavDataUrl(): string {
  if (cachedChimeWavDataUrl) return cachedChimeWavDataUrl;

  const sampleRate = 22050;
  const durationSec = 0.38;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const freq = t < 0.13 ? 587.33 : 880.0; // D5 -> A5
    const noteT = t < 0.13 ? t : t - 0.13;
    const noteDur = t < 0.13 ? 0.13 : durationSec - 0.13;
    const attack = Math.min(1, noteT / 0.015);
    const decay = Math.max(0, 1 - noteT / noteDur);
    const sample = Math.sin(2 * Math.PI * freq * t) * attack * decay * 0.45;
    view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
  }

  cachedChimeWavDataUrl = `data:audio/wav;base64,${encodeBytesToBase64(new Uint8Array(buffer))}`;
  return cachedChimeWavDataUrl;
}

let globalAudioCtx: AudioContext | null = null;
let audioListenersAttached = false;
let serverClockOffsetMs = 0;
const soundDeduplicator = new PushEventDeduplicator(15_000);

export function updateServerClockOffsetFromResponse(res: Response): void {
  const dateHeader = res.headers?.get?.('date');
  if (dateHeader) {
    serverClockOffsetMs = computeServerClockOffsetMs(dateHeader);
  }
}

export function getServerClockOffsetMs(): number {
  return serverClockOffsetMs;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!globalAudioCtx) {
    const AudioCtxClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtxClass) {
      try {
        globalAudioCtx = new AudioCtxClass();
      } catch {
        globalAudioCtx = null;
      }
    }
  }
  return globalAudioCtx;
}

export async function unlockAudioContext(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    if ((ctx.state as string) !== 'running') {
      await ctx.resume();
    }
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
    window.localStorage.setItem(AUDIO_UNLOCKED_KEY, 'true');
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export function setupGlobalAudioUnlock(): void {
  if (typeof window === 'undefined' || audioListenersAttached) return;
  audioListenersAttached = true;
  const events: Array<keyof WindowEventMap> = ['pointerdown', 'touchstart', 'click', 'keydown'];
  const handler = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'running') return;
    void unlockAudioContext();
  };
  events.forEach((ev) => window.addEventListener(ev, handler, { passive: true, capture: true }));
}

function playFallbackWavBeep(): void {
  try {
    const audio = new Audio(generateChimeWavDataUrl());
    audio.volume = 0.85;
    void audio.play().catch(() => {});
  } catch {
    // Ignore autoplay blocks
  }
}

function executeOscillatorChime(ctx: AudioContext): void {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(587.33, now);
  osc.frequency.setValueAtTime(880.0, now + 0.13);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(0.35, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.4);
}

export function playNotificationSound(eventId?: string | null): void {
  if (typeof window === 'undefined') return;
  if (eventId && !soundDeduplicator.shouldProcess(`sound:${eventId}`)) {
    return;
  }
  const ctx = getAudioContext();
  if (!ctx) {
    playFallbackWavBeep();
    return;
  }

  void (async () => {
    try {
      if ((ctx.state as string) !== 'running') {
        await ctx.resume();
      }
      if (ctx.state === 'running') {
        executeOscillatorChime(ctx);
      } else {
        playFallbackWavBeep();
      }
    } catch {
      playFallbackWavBeep();
    }
  })();
}

export function normalizeBadgeCount(rawCount: number): number {
  const num = Number(rawCount);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(9999, Math.floor(num));
}

export async function syncAppIconBadge(rawCount: number): Promise<number> {
  const count = normalizeBadgeCount(rawCount);
  if (typeof navigator === 'undefined') return count;

  const nav = navigator as Navigator & {
    setAppBadge?: (contents?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };

  try {
    if (count > 0 && typeof nav.setAppBadge === 'function') {
      await nav.setAppBadge(count);
    } else if (count === 0 && typeof nav.clearAppBadge === 'function') {
      await nav.clearAppBadge();
    } else if (count === 0 && typeof nav.setAppBadge === 'function') {
      await nav.setAppBadge(0);
    }
  } catch {
    // Badging API may be restricted in non-installed browser tabs
  }

  try {
    if ('serviceWorker' in navigator) {
      const msg = { type: 'SYNC_APP_BADGE', count };
      navigator.serviceWorker.controller?.postMessage(msg);
      const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
      reg?.active?.postMessage(msg);
    }
  } catch {
    // Non-fatal SW message error
  }

  return count;
}

export function isPushNotificationSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    typeof window.ServiceWorkerRegistration !== 'undefined' &&
    'pushManager' in window.ServiceWorkerRegistration.prototype
  );
}

export function getPushPermissionState(): NotificationPermission | 'unsupported' {
  if (!isPushNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export function isChatPushEnabled(): boolean {
  if (!isPushNotificationSupported()) return false;
  if (window.Notification.permission !== 'granted') return false;
  const saved = window.localStorage.getItem(CHAT_PUSH_PREF_KEY);
  return saved !== 'false';
}

export function setChatPushEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(CHAT_PUSH_PREF_KEY, enabled ? 'true' : 'false');
}

export async function requestChatPushPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isPushNotificationSupported()) return 'unsupported';
  try {
    const result = await window.Notification.requestPermission();
    if (result === 'granted') {
      setChatPushEnabled(true);
    }
    return result;
  } catch {
    return window.Notification.permission;
  }
}

let cachedServerVapidPublicKey: string | null = null;

function arrayBufferToBase64Url(buf: ArrayBuffer | null | undefined): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  return encodeBytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function isEmbeddedIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export async function prefetchVapidPublicKey(forceRefresh = false): Promise<string | null> {
  if (!forceRefresh && cachedServerVapidPublicKey) {
    return cachedServerVapidPublicKey;
  }
  try {
    const keyResp = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
    updateServerClockOffsetFromResponse(keyResp);
    if (!keyResp.ok) return null;
    const keyData = (await keyResp.json().catch(() => ({}))) as { publicKey?: string };
    const clean = String(keyData.publicKey || '').trim();
    if (clean) {
      cachedServerVapidPublicKey = clean;
      return clean;
    }
    return null;
  } catch {
    return null;
  }
}

async function ensureServiceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('Service Worker не поддерживается в этом браузере');
  }

  let reg = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
  if (!reg) {
    reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  }
  if (!reg) {
    reg = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  }

  if (reg.waiting) {
    try {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      // Non-fatal
    }
  }

  if (reg.active) {
    return reg;
  }

  const readyOrTimeout = await Promise.race<ServiceWorkerRegistration | null>([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), 6000);
    }),
  ]);

  if (readyOrTimeout && readyOrTimeout.active) {
    return readyOrTimeout;
  }

  const refreshed = await navigator.serviceWorker.getRegistration('/').catch(() => undefined);
  if (refreshed && refreshed.active) {
    return refreshed;
  }

  throw new Error('Service Worker ещё не активировался. Обновите страницу и повторите попытку.');
}

export interface SerializedPushSubscriptionPayload {
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export function extractPushSubscriptionPayload(sub: {
  endpoint?: string | null;
  expirationTime?: number | null;
  getKey?: (name: 'p256dh' | 'auth') => ArrayBuffer | null;
  toJSON?: () => {
    endpoint?: string;
    expirationTime?: number | null;
    keys?: { p256dh?: string; auth?: string };
  };
}): SerializedPushSubscriptionPayload {
  const json = typeof sub.toJSON === 'function' ? sub.toJSON() : undefined;
  const endpoint = String(sub.endpoint || json?.endpoint || '').trim();
  const p256dhBuf = typeof sub.getKey === 'function' ? sub.getKey('p256dh') : null;
  const authBuf = typeof sub.getKey === 'function' ? sub.getKey('auth') : null;

  const p256dh = String(
    (p256dhBuf ? arrayBufferToBase64Url(p256dhBuf) : '') || json?.keys?.p256dh || ''
  ).trim();
  const auth = String(
    (authBuf ? arrayBufferToBase64Url(authBuf) : '') || json?.keys?.auth || ''
  ).trim();

  return {
    endpoint,
    expirationTime: sub.expirationTime ?? json?.expirationTime ?? null,
    keys: {
      p256dh,
      auth,
    },
  };
}

function serializePushSubscription(sub: PushSubscription): SerializedPushSubscriptionPayload {
  const payload = extractPushSubscriptionPayload(sub);
  if (!payload.endpoint || !payload.keys.p256dh || !payload.keys.auth) {
    throw new Error('Браузер вернул неполные ключи push-подписки. Обновите страницу и повторите попытку.');
  }
  return payload;
}

function formatPushSubscribeError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err || '');

  if (isEmbeddedIframe() && (name === 'NotAllowedError' || name === 'AbortError' || name === 'SecurityError')) {
    return 'Встроенное окно предпросмотра (iframe) блокирует Web Push. Откройте приложение в отдельной вкладке браузера (или как PWA на телефоне) и нажмите «Включить Push и звук».';
  }
  if (name === 'AbortError' || /push service error|registration failed/i.test(message)) {
    return 'Браузер не смог подключиться к push-сервису (Google FCM / Apple Push). Убедитесь, что страница открыта не в окне инкогнито, не внутри iframe, а в браузере включены push-уведомления.';
  }
  if (name === 'NotAllowedError') {
    return 'Браузер отклонил подписку на push-уведомления. Разрешите уведомления в настройках сайта и откройте приложение в отдельной вкладке.';
  }
  if (message) {
    return message;
  }
  return 'Не удалось создать push-подписку в браузере';
}

async function persistIdentityInSw(
  reg: ServiceWorkerRegistration,
  identity: PushIdentity
): Promise<void> {
  const message = {
    type: 'SAVE_PUSH_IDENTITY',
    viewerKey: identity.viewerKey,
    userId: identity.userId ?? null,
    email: identity.email ?? null,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
  };
  try {
    navigator.serviceWorker.controller?.postMessage(message);
    reg.active?.postMessage(message);
  } catch {
    // Non-fatal
  }
}

async function syncSubscriptionToServer(
  sub: PushSubscription,
  identity: PushIdentity,
  oldEndpoint?: string | null
): Promise<{ ok: boolean; error?: string }> {
  try {
    const serialized = serializePushSubscription(sub);
    const resp = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        viewerKey: identity.viewerKey,
        userId: identity.userId ?? null,
        email: identity.email ?? null,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
        oldEndpoint: oldEndpoint ?? null,
        subscription: serialized,
      }),
    });
    updateServerClockOffsetFromResponse(resp);
    if (!resp.ok) {
      const errData = (await resp.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        error: errData.error || `Сервер вернул ошибку HTTP ${resp.status} при сохранении подписки`,
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Сбой сети при сохранении подписки: ${err.message}` : 'Сбой сети при сохранении подписки',
    };
  }
}

async function subscribeWithRecovery(
  reg: ServiceWorkerRegistration,
  serverPublicKey: string
): Promise<PushSubscription> {
  const keyBytes = urlBase64ToUint8Array(serverPublicKey) as BufferSource;
  try {
    return await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes,
    });
  } catch (err: unknown) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'InvalidStateError') {
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await existing.unsubscribe().catch(() => {});
      }
      return await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes,
      });
    }
    throw err;
  }
}

export interface PushSyncResult {
  ok: boolean;
  error?: string;
}

export async function verifyAndHealPushSubscriptionDetailed(
  identity: PushIdentity,
  options?: { useCachedVapidKey?: boolean }
): Promise<PushSyncResult> {
  if (!isPushNotificationSupported()) {
    return {
      ok: false,
      error: isCurrentBrowserIosNonStandalone()
        ? 'На iPhone/iPad сначала добавьте приложение на экран «Домой» через «Поделиться».'
        : 'Браузер не поддерживает Web Push',
    };
  }
  if (window.Notification.permission !== 'granted') {
    return {
      ok: false,
      error:
        window.Notification.permission === 'denied'
          ? 'Уведомления заблокированы в настройках браузера'
          : 'Разрешение на уведомления не выдано',
    };
  }
  if (!isChatPushEnabled()) {
    return { ok: false, error: 'Push-уведомления отключены на этом устройстве' };
  }

  try {
    const reg = await ensureServiceWorkerRegistration();
    const serverPublicKey = await prefetchVapidPublicKey(!(options?.useCachedVapidKey ?? false));
    if (!serverPublicKey) {
      return {
        ok: false,
        error: 'Сервер не вернул публичный VAPID-ключ (/api/push/vapid-public-key). Проверьте соединение.',
      };
    }

    const currentSub = await reg.pushManager.getSubscription();
    const rawAppKey = currentSub?.options?.applicationServerKey;
    const keyMatches = currentSub
      ? rawAppKey
        ? areVapidKeysEqual(rawAppKey, serverPublicKey)
        : true
      : false;

    let serverValid = false;
    if (currentSub && keyMatches) {
      try {
        const verifyResp = await fetch('/api/push/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            viewerKey: identity.viewerKey,
            endpoint: currentSub.endpoint,
          }),
        });
        updateServerClockOffsetFromResponse(verifyResp);
        const verifyData = (await verifyResp.json().catch(() => ({}))) as { valid?: boolean };
        serverValid = Boolean(verifyResp.ok && verifyData.valid);
      } catch {
        serverValid = false;
      }
    }

    if (currentSub && keyMatches && serverValid) {
      await persistIdentityInSw(reg, identity);
      return { ok: true };
    }

    const oldEndpoint = currentSub?.endpoint ?? null;
    if (currentSub && rawAppKey && !keyMatches) {
      await currentSub.unsubscribe().catch(() => {});
    }

    let nextSub: PushSubscription;
    if (currentSub && keyMatches) {
      nextSub = currentSub;
    } else {
      try {
        nextSub = await subscribeWithRecovery(reg, serverPublicKey);
      } catch (subErr) {
        console.warn('[WebPush] pushManager.subscribe failed:', subErr);
        return { ok: false, error: formatPushSubscribeError(subErr) };
      }
    }

    await persistIdentityInSw(reg, identity);
    return await syncSubscriptionToServer(nextSub, identity, oldEndpoint);
  } catch (err) {
    console.warn('[WebPush] verifyAndHealPushSubscription failed:', err);
    return {
      ok: false,
      error: formatPushSubscribeError(err),
    };
  }
}

export async function verifyAndHealPushSubscription(identity: PushIdentity): Promise<boolean> {
  const res = await verifyAndHealPushSubscriptionDetailed(identity);
  return res.ok;
}

export async function registerPushSubscription(
  identityOrKey: string | PushIdentity
): Promise<boolean> {
  const identity: PushIdentity =
    typeof identityOrKey === 'string' ? { viewerKey: identityOrKey } : identityOrKey;
  return verifyAndHealPushSubscription(identity);
}

export async function subscribeToPushFromUserClick(
  identity: PushIdentity
): Promise<{ ok: boolean; permission: NotificationPermission | 'unsupported'; error?: string }> {
  if (!isPushNotificationSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      error: isCurrentBrowserIosNonStandalone()
        ? 'На iPhone/iPad сначала добавьте приложение на экран «Домой» через меню «Поделиться».'
        : 'Браузер не поддерживает Web Push',
    };
  }

  // Request permission IMMEDIATELY inside user click before async fetches can consume gesture activation
  const perm =
    window.Notification.permission === 'granted'
      ? 'granted'
      : await requestChatPushPermission();

  // Warm up WebAudio without blocking pushManager.subscribe user activation
  void unlockAudioContext();

  if (perm !== 'granted') {
    setChatPushEnabled(false);
    return {
      ok: false,
      permission: perm,
      error:
        perm === 'denied'
          ? 'Уведомления заблокированы в настройках браузера'
          : 'Разрешение на уведомления не выдано',
    };
  }

  setChatPushEnabled(true);
  const res = await verifyAndHealPushSubscriptionDetailed(identity, {
    useCachedVapidKey: true,
  });
  if (res.ok) {
    playNotificationSound(`push-enabled-${Date.now()}`);
  }
  return {
    ok: res.ok,
    permission: perm,
    error: res.ok ? undefined : res.error || 'Не удалось зарегистрировать подписку устройства на сервере',
  };
}

export async function unsubscribeCurrentDevicePush(viewerKey: string): Promise<void> {
  setChatPushEnabled(false);
  if (!isPushNotificationSupported()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    const endpoint = sub?.endpoint;
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ viewerKey, endpoint }),
    }).catch(() => {});
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
  } catch {
    // Non-fatal
  }
}

export async function triggerDelayedTestPush(params: {
  viewerKey: string;
  delaySeconds?: number;
  title?: string;
  body?: string;
}): Promise<{ ok: boolean; scheduledInSeconds?: number; error?: string }> {
  try {
    let endpoint: string | undefined;
    if (isPushNotificationSupported()) {
      const reg = await navigator.serviceWorker.ready.catch(() => null);
      const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
      endpoint = sub?.endpoint;
    }
    const resp = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        viewerKey: params.viewerKey,
        endpoint,
        delaySeconds: params.delaySeconds ?? 5,
        ...(params.title ? { title: params.title } : {}),
        ...(params.body ? { body: params.body } : {}),
      }),
    });
    updateServerClockOffsetFromResponse(resp);
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      scheduledInSeconds?: number;
      error?: string;
    };
    if (!resp.ok || !data.ok) {
      return { ok: false, error: data.error || 'Не удалось запланировать тестовый push' };
    }
    return { ok: true, scheduledInSeconds: data.scheduledInSeconds ?? 5 };
  } catch {
    return { ok: false, error: 'Ошибка сети при запуске теста push' };
  }
}
