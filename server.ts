import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createChatWebSocketHub } from './serverChatHub.ts';
import { ensureVapidConfigured } from './serverWebPush.ts';
import {
  registerServerCloudSqlRoutes,
  persistTelegramBindingInDb,
  getMasterIntegrationRowFromDb,
  listDuplicateActiveAvitoIntegrationsInDb,
  updateMasterIntegrationTokensByIdInDb,
  upsertMasterAvitoTokensInDb,
  getMasterIntegrationsByAvitoUserIdInDb,
  getExistingNonCancelledOrderByAvitoChatIdInDb,
  listExistingNonCancelledAvitoChatIdsInDb,
  getActivePriceItemsFromDb,
  getMasterProfileCityFromDb,
  createOrderFromAvitoWebhookInDb,
  listTelegramEnabledMastersInDb,
} from './serverCloudSql.ts';
import { isCloudSqlConfigured } from './src/db/index.ts';
import type { PriceItem } from './src/types/domain.ts';
import {
  extractAvitoWebhookSecret,
  matchesAvitoTriggerPhrase,
  normalizeAvitoWebhookGeminiOrder,
  parseAvitoWebhookPayload,
  buildAvitoOAuthAuthorizeUrl,
  encodeAvitoOAuthStatePayload,
  decodeAvitoOAuthStatePayload,
  isSafeAvitoReturnOrigin,
  shouldSendAvitoAutoReply,
  selectAvitoIntegrationForEvent,
  resolveAvitoWebhookUrlPreference,
  isAvitoMessengerPaywallText,
  DEFAULT_CITY,
  normalizeCity,
  normalizeOptionalCity,
  citiesMatch,
  encodeDistrictStreetWithCity,
  buildCityGeocodeQuery,
  buildOrderGeocodeCacheKey,
  buildOrderGeocodeQuery,
  isQuotaExceededPayload,
  type AvitoGeminiWebhookResult,
} from './src/utils/exchangeLogic.ts';

try {
  const { loadEnv } = await import('vite');
  const loadedViteEnv = loadEnv(process.env.NODE_ENV || 'development', process.cwd(), '');
  for (const [key, value] of Object.entries(loadedViteEnv)) {
    if (!process.env[key] && value) {
      process.env[key] = value;
    }
  }
} catch {
  // Optional in slim production runtimes where process.env is injected directly
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

interface PriceListEntry {
  id: string;
  title: string;
  category: string;
  basePrice: number;
  active?: boolean;
}

interface OAuthStateEntry {
  masterId: string;
  expiresAt: number;
}

const oauthStates = new Map<string, OAuthStateEntry>();
const usedAvitoStateNonces = new Map<string, number>();

function cleanupExpiredStates(): void {
  const now = Date.now();
  for (const [key, val] of oauthStates.entries()) {
    if (val.expiresAt < now) {
      oauthStates.delete(key);
    }
  }
  for (const [nonce, exp] of usedAvitoStateNonces.entries()) {
    if (exp < now) {
      usedAvitoStateNonces.delete(nonce);
    }
  }
}

function getAppBaseUrl(): string {
  const raw = (process.env.APP_URL || '').trim();
  if (raw && raw !== 'MY_APP_URL') {
    return raw.replace(/\/$/, '');
  }
  return `http://localhost:${PORT}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface TelegramLinkSession {
  masterId: string;
  masterName?: string;
  expiresAt: number;
}

interface TelegramBoundEntry {
  chatId: string;
  username?: string;
  firstName?: string;
  boundAt: string;
}

interface TelegramMessage {
  chat?: { id?: number | string; username?: string };
  from?: { id?: number | string; username?: string; first_name?: string };
  text?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

const tgLinkSessions = new Map<string, TelegramLinkSession>();
const tgBoundByMaster = new Map<string, TelegramBoundEntry>();
let tgLastUpdateOffset = 0;
let tgBotInfoCache: {
  tokenHash: string;
  username: string;
  firstName: string;
  fetchedAt: number;
} | null = null;

function getTelegramBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function getTelegramWebhookSecret(botToken: string): string {
  const explicit = (process.env.WEBHOOK_SECRET || '').trim();
  if (explicit) return explicit;
  return crypto
    .createHmac('sha256', botToken)
    .update('santehbirzha-tg-webhook')
    .digest('hex')
    .slice(0, 48);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function cleanupExpiredTgSessions(): void {
  const now = Date.now();
  for (const [token, session] of tgLinkSessions.entries()) {
    if (session.expiresAt < now) {
      tgLinkSessions.delete(token);
    }
  }
}

function normalizeTgUsername(raw?: string): string | undefined {
  const cleaned = (raw || '').trim().replace(/^@+/, '');
  return cleaned.length > 0 ? cleaned : undefined;
}

function parseTgStartParam(text: string): string | null {
  const match = text.trim().match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{1,64}))?/i);
  if (!match) return null;
  return match[1]?.trim() || '';
}

async function fetchTelegramBotInfo(botToken: string): Promise<{
  ok: boolean;
  username?: string;
  firstName?: string;
  error?: string;
}> {
  const tokenHash = crypto.createHash('sha256').update(botToken).digest('hex').slice(0, 16);
  if (tgBotInfoCache && tgBotInfoCache.tokenHash === tokenHash && Date.now() - tgBotInfoCache.fetchedAt < 60_000) {
    return {
      ok: true,
      username: tgBotInfoCache.username,
      firstName: tgBotInfoCache.firstName,
    };
  }
  const resp = await fetch(`https://api.telegram.org/bot${botToken}/getMe`);
  const json = (await resp.json()) as {
    ok?: boolean;
    description?: string;
    result?: { username?: string; first_name?: string };
  };
  if (!resp.ok || !json.ok || !json.result?.username) {
    return {
      ok: false,
      error: json.description || `HTTP ${resp.status}`,
    };
  }
  tgBotInfoCache = {
    tokenHash,
    username: json.result.username,
    firstName: json.result.first_name || 'СантехБиржа Бот',
    fetchedAt: Date.now(),
  };
  return {
    ok: true,
    username: tgBotInfoCache.username,
    firstName: tgBotInfoCache.firstName,
  };
}

async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
  inlineUrlButton?: { text: string; url: string }
): Promise<{ ok: boolean; error?: string }> {
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (inlineUrlButton && inlineUrlButton.url.startsWith('https://')) {
    payload.reply_markup = {
      inline_keyboard: [[{ text: inlineUrlButton.text, url: inlineUrlButton.url }]],
    };
  }
  const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (!resp.ok || json.ok === false) {
    return { ok: false, error: json.description || `HTTP ${resp.status}` };
  }
  return { ok: true };
}

async function persistTelegramBindingToDb(
  masterId: string,
  chatId: string,
  username: string | undefined
): Promise<void> {
  await persistTelegramBindingInDb(masterId, chatId, username);
}

async function processTelegramUpdate(update: TelegramUpdate, botToken: string): Promise<void> {
  const msg = update.message;
  if (!msg?.chat?.id || !msg.text) return;

  const chatId = String(msg.chat.id);
  const username = normalizeTgUsername(msg.from?.username || msg.chat?.username);
  const firstName = msg.from?.first_name;
  const trimmedText = msg.text.trim();

  if (/^\/(myid|id)(?:@[A-Za-z0-9_]+)?$/i.test(trimmedText)) {
    await sendTelegramMessage(
      botToken,
      chatId,
      `🆔 Ваш <b>Telegram Chat ID</b>: <code>${escapeHtml(chatId)}</code>\nСкопируйте это число в профиль мастера на «СантехБирже».`
    );
    return;
  }

  const startParam = parseTgStartParam(trimmedText);
  if (startParam === null) return;

  if (!startParam) {
    await sendTelegramMessage(
      botToken,
      chatId,
      `👋 Здравствуйте${firstName ? `, ${escapeHtml(firstName)}` : ''}!\nВаш <b>Telegram Chat ID</b>: <code>${escapeHtml(chatId)}</code>\n\nЧтобы привязать профиль автоматически, откройте «Баланс и Профиль» в «СантехБирже» и нажмите кнопку «Привязать через Telegram-бота».`
    );
    return;
  }

  cleanupExpiredTgSessions();
  const session = tgLinkSessions.get(startParam);
  let targetMasterId = session?.masterId;
  let targetMasterName = session?.masterName;

  if (!targetMasterId) {
    if (startParam.startsWith('avito_')) {
      targetMasterId = startParam.slice(6);
    } else {
      targetMasterId = startParam;
    }
  }

  if (!targetMasterId) return;

  const entry: TelegramBoundEntry = {
    chatId,
    username,
    firstName,
    boundAt: new Date().toISOString(),
  };
  tgBoundByMaster.set(targetMasterId, entry);
  if (session) {
    tgLinkSessions.delete(startParam);
  }

  await persistTelegramBindingToDb(targetMasterId, chatId, username);

  const label = targetMasterName ? `«${escapeHtml(targetMasterName)}»` : `ID ${escapeHtml(targetMasterId)}`;
  await sendTelegramMessage(
    botToken,
    chatId,
    `✅ Профиль мастера ${label} успешно привязан к <b>СантехБирже</b>!\n<b>Chat ID:</b> <code>${escapeHtml(chatId)}</code>\n\nТеперь вы будете получать мгновенные уведомления о новых и срочных заказах. Вернитесь в приложение.`
  );
}

async function startServer() {
  await ensureVapidConfigured().catch((err) => {
    console.error('[VAPID] Initialization failed:', err);
  });
  const app = express();
  const httpServer = http.createServer(app);
  const chatHub = createChatWebSocketHub(httpServer);
  app.use(express.json({ limit: '12mb' }));

  registerServerCloudSqlRoutes(app, {
    broadcastChatEvent: (event) => chatHub.broadcast(event),
    onOrderCreatedNotifyTelegram: async (order, masters) => {
      const botToken = getTelegramBotToken();
      if (!botToken) return;
      const recipients = masters.filter(
        (m) =>
          m.telegram_notifications_enabled &&
          Boolean(m.telegram_chat_id) &&
          !m.is_blocked &&
          m.id !== order.creatorMasterId &&
          citiesMatch(m.city, order.city)
      );
      if (recipients.length === 0) return;

      const urgencyLabel = order.isUrgent ? '🚨 СРОЧНО' : '🛠 Новый заказ';
      const channelLabel =
        order.leadChannel === 'avito'
          ? 'Авито-партнёр'
          : order.leadChannel === 'telegram_forward'
          ? 'Telegram-канал'
          : 'Биржа';
      const msgText = [
        `<b>${urgencyLabel} ${escapeHtml(order.orderNumber)}</b>`,
        `🏙 <b>Город:</b> ${escapeHtml(normalizeCity(order.city))}`,
        `📍 <b>Адрес:</b> ${escapeHtml(order.districtStreet)}`,
        `💰 <b>Сумма по прайсу:</b> ${Math.round(order.totalPrice).toLocaleString('ru-RU')} ₽`,
        `📌 <b>Источник:</b> ${escapeHtml(channelLabel)}`,
        order.description ? `📝 ${escapeHtml(order.description.slice(0, 220))}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const baseUrl = getAppBaseUrl();
      const inlineBtn = baseUrl.startsWith('https://')
        ? { text: 'Открыть на бирже', url: `${baseUrl}/?order=${encodeURIComponent(order.id)}` }
        : undefined;

      await Promise.allSettled(
        recipients.map((m) => sendTelegramMessage(botToken, String(m.telegram_chat_id), msgText, inlineBtn))
      );
    },
  });

  function resolveRequestOrigin(req: Request): string {
    const envBase = (process.env.APP_URL || '').trim();
    if (envBase && envBase !== 'MY_APP_URL') {
      return envBase.replace(/\/$/, '');
    }
    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader || req.protocol || 'http')
      .split(',')[0]
      .trim();
    const host = req.get('host');
    return host ? `${proto}://${host}` : `http://localhost:${PORT}`;
  }

  function resolveAvitoRedirectUri(req: Request): string {
    const explicit = (process.env.AVITO_REDIRECT_URI || '').trim();
    if (explicit) return explicit;
    return `${resolveRequestOrigin(req)}/auth/avito/callback`;
  }

  function resolveAvitoWebhookTargetUrl(req: Request): string | null {
    const secret = (process.env.AVITO_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '').trim();
    const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
    const appOrigin = resolveRequestOrigin(req);
    return resolveAvitoWebhookUrlPreference({
      explicitWebhookUrl: process.env.AVITO_WEBHOOK_URL,
      webhookSecret: secret,
      supabaseUrl,
      appOrigin,
      preferAppOrigin: process.env.AVITO_USE_APP_WEBHOOK === 'true',
    });
  }

  function maskWebhookUrlSecret(rawUrl: string): string {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.searchParams.has('secret')) parsed.searchParams.set('secret', '***');
      if (parsed.searchParams.has('token')) parsed.searchParams.set('token', '***');
      return parsed.toString();
    } catch {
      return rawUrl.split('?')[0] || rawUrl;
    }
  }

  async function refreshMasterAvitoTokenInDb(
    row: { id: string; accessToken?: string | null; refreshToken?: string | null }
  ): Promise<string | null> {
    const clientId = (process.env.AVITO_CLIENT_ID || '').trim();
    const clientSecret = (process.env.AVITO_CLIENT_SECRET || '').trim();
    const current = row.accessToken ?? null;
    if (!clientId || !clientSecret || !row.refreshToken) return current;
    try {
      const refreshRes = await fetch('https://api.avito.ru/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: String(row.refreshToken),
        }).toString(),
      });
      if (!refreshRes.ok) return current;
      const tokenJson = (await refreshRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!tokenJson.access_token) return current;
      await updateMasterIntegrationTokensByIdInDb(row.id, {
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token ?? row.refreshToken,
        tokenExpiresAt: new Date(Date.now() + (tokenJson.expires_in ?? 86400) * 1000),
      });
      return tokenJson.access_token;
    } catch {
      return current;
    }
  }

  async function fetchAvitoWebhookSubscriptions(accessToken: string): Promise<{
    ok: boolean;
    status: number;
    urls: string[];
    error?: string;
  }> {
    try {
      let resp = await fetch('https://api.avito.ru/messenger/v1/subscriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
        signal: AbortSignal.timeout(5000),
      });
      if (resp.status === 405 || resp.status === 404) {
        resp = await fetch('https://api.avito.ru/messenger/v1/subscriptions', {
          method: 'GET',
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(5000),
        });
      }
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        return { ok: false, status: resp.status, urls: [], error: errText.slice(0, 200) };
      }
      const data = (await resp.json().catch(() => ({}))) as {
        subscriptions?: Array<{ url?: string; version?: string }>;
      };
      const urls = Array.isArray(data.subscriptions)
        ? data.subscriptions.map((s) => String(s?.url || '').trim()).filter(Boolean)
        : [];
      return { ok: true, status: resp.status, urls };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        urls: [],
        error: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  // 1. Avito OAuth 2.0 URL Generator (Third-party popup flow)
  app.get('/api/avito/auth/url', async (req: Request, res: Response) => {
    cleanupExpiredStates();
    const masterId = String(req.query.masterId || '').trim();
    if (!masterId) {
      res.status(400).json({ error: 'Не указан идентификатор мастера' });
      return;
    }

    const clientId = (process.env.AVITO_CLIENT_ID || '').trim();
    const clientSecret = (process.env.AVITO_CLIENT_SECRET || '').trim();
    const redirectUri = resolveAvitoRedirectUri(req);

    if (!clientId || !clientSecret) {
      res.json({
        configured: false,
        redirectUri,
        message: 'Для OAuth-подключения к Авито задайте AVITO_CLIENT_ID и AVITO_CLIENT_SECRET в настройках секретов.',
      });
      return;
    }

    const returnOrigin = resolveRequestOrigin(req);
    const nonce = crypto.randomBytes(16).toString('hex');
    const expiresAt = Date.now() + 15 * 60 * 1000;
    const payloadB64 = encodeAvitoOAuthStatePayload({
      n: nonce,
      m: masterId,
      o: returnOrigin,
      exp: expiresAt,
    });
    const sigApp = crypto.createHmac('sha256', clientSecret).update(payloadB64).digest('hex').slice(0, 32);
    const webhookSecret = (process.env.AVITO_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '').trim();
    const sigWh = webhookSecret
      ? crypto.createHmac('sha256', webhookSecret).update(returnOrigin).digest('hex').slice(0, 24)
      : '';
    const state = `${payloadB64}.${sigApp}.${sigWh}`;

    oauthStates.set(state, { masterId, expiresAt });

    const scopeMode = String(req.query.scopeMode || '').trim();
    const requestedScopes =
      scopeMode === 'read_only'
        ? 'messenger:read'
        : scopeMode === 'none'
        ? 'none'
        : process.env.AVITO_OAUTH_SCOPES;

    const authUrl = buildAvitoOAuthAuthorizeUrl({
      clientId,
      redirectUri,
      state,
      scopes: requestedScopes,
    });

    let gatewayJwtBlocked = false;
    let edgeFunctionOutdated = false;
    let edgeFunctionNotFound = false;
    if (redirectUri.includes('.supabase.co/functions/v1/')) {
      try {
        const probeRes = await fetch(redirectUri, {
          method: 'GET',
          signal: AbortSignal.timeout(1500),
        });
        if (probeRes.status === 404) {
          edgeFunctionNotFound = true;
        } else if (probeRes.status === 401) {
          const probeText = await probeRes.text().catch(() => '');
          if (probeText.includes('UNAUTHORIZED_NO_AUTH_HEADER') || probeText.includes('Missing authorization header')) {
            gatewayJwtBlocked = true;
          }
        } else if (probeRes.status === 405) {
          edgeFunctionOutdated = true;
        }
      } catch {
        // Ignore transient timeout
      }
    }

    res.json({
      configured: true,
      redirectUri,
      url: authUrl,
      gatewayJwtBlocked,
      edgeFunctionOutdated,
      edgeFunctionNotFound,
    });
  });

  // 2. Avito OAuth 2.0 Callback (exchanges code server-side, stores tokens in DB, closes popup)
  app.get(['/auth/avito/callback', '/auth/avito/callback/'], async (req: Request, res: Response) => {
    cleanupExpiredStates();
    const code = String(req.query.code || '').trim();
    const state = String(req.query.state || '').trim();
    const oauthError = String(req.query.error || '').trim();

    if (oauthError) {
      res.status(400).send(`<!doctype html><html lang="ru"><body><p>Авторизация Авито отклонена: ${escapeHtml(oauthError)}</p></body></html>`);
      return;
    }

    const clientId = (process.env.AVITO_CLIENT_ID || '').trim();
    const clientSecret = (process.env.AVITO_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      res.status(500).send('<!doctype html><html lang="ru"><body><p>Серверные переменные AVITO_CLIENT_ID / AVITO_CLIENT_SECRET не настроены.</p></body></html>');
      return;
    }

    let resolvedMasterId = '';
    const memoryState = oauthStates.get(state);
    oauthStates.delete(state);
    if (memoryState && memoryState.expiresAt >= Date.now()) {
      resolvedMasterId = memoryState.masterId;
    } else {
      const decoded = decodeAvitoOAuthStatePayload(state);
      if (decoded && decoded.payload.exp >= Date.now() && !usedAvitoStateNonces.has(decoded.payload.n)) {
        const expectedSigApp = crypto
          .createHmac('sha256', clientSecret)
          .update(decoded.payloadB64)
          .digest('hex')
          .slice(0, 32);
        if (timingSafeStringEqual(decoded.sigApp, expectedSigApp) && isSafeAvitoReturnOrigin(decoded.payload.o)) {
          resolvedMasterId = decoded.payload.m;
          usedAvitoStateNonces.set(decoded.payload.n, decoded.payload.exp);
        }
      }
    }

    if (!code || !resolvedMasterId) {
      res.status(400).send('<!doctype html><html lang="ru"><body><p>Некорректный или устаревший state авторизации Авито.</p></body></html>');
      return;
    }

    const stateRecord = { masterId: resolvedMasterId };

    try {
      const redirectUri = resolveAvitoRedirectUri(req);
      const tokenBody = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      });

      const tokenRes = await fetch('https://api.avito.ru/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });

      if (!tokenRes.ok) {
        const errText = await tokenRes.text();
        res.status(502).send(`<!doctype html><html lang="ru"><body><p>Ошибка обмена токена Авито: ${escapeHtml(errText.slice(0, 200))}</p></body></html>`);
        return;
      }

      const tokenJson = (await tokenRes.json()) as {
        access_token: string;
        refresh_token?: string;
        expires_in?: number;
        user_id?: number | string;
      };

      let avitoUserId = tokenJson.user_id !== undefined ? String(tokenJson.user_id) : 'avito-connected';
      if (avitoUserId === 'avito-connected') {
        try {
          const selfRes = await fetch('https://api.avito.ru/core/v1/accounts/self', {
            headers: { Authorization: `Bearer ${tokenJson.access_token}` },
          });
          if (selfRes.ok) {
            const selfJson = (await selfRes.json()) as { id?: number | string };
            if (selfJson.id !== undefined) {
              avitoUserId = String(selfJson.id);
            }
          }
        } catch {
          // Non-fatal fallback if profile lookup fails
        }
      }

      if (avitoUserId === 'avito-connected' && tokenJson.access_token.split('.').length === 3) {
        try {
          const payloadB64 = tokenJson.access_token.split('.')[1];
          const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
            sub?: string | number;
            user_id?: string | number;
            uid?: string | number;
          };
          const jwtUid = decoded.user_id ?? decoded.uid ?? decoded.sub;
          if (jwtUid !== undefined && /^\d+$/.test(String(jwtUid))) {
            avitoUserId = String(jwtUid);
          }
        } catch {
          // Opaque token
        }
      }

      const expiresAt = new Date(Date.now() + (tokenJson.expires_in ?? 86400) * 1000);
      avitoUserId = await upsertMasterAvitoTokensInDb({
        masterId: stateRecord.masterId,
        avitoUserId,
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token ?? null,
        tokenExpiresAt: expiresAt,
      });

      // Auto-subscribe this Avito account to Messenger webhook events
      const webhookTargetUrl = resolveAvitoWebhookTargetUrl(req);
      let webhookSubscribed = false;
      if (webhookTargetUrl) {
        try {
          const whResp = await fetch('https://api.avito.ru/messenger/v3/webhook', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tokenJson.access_token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ url: webhookTargetUrl }),
          });
          webhookSubscribed = whResp.ok;
        } catch {
          // Non-fatal: webhook subscription can also be managed externally
        }
      }

      const payloadJson = JSON.stringify({
        type: 'AVITO_OAUTH_SUCCESS',
        masterId: stateRecord.masterId,
        avitoUserId,
        webhookSubscribed,
      });

      res.send(`<!doctype html>
<html lang="ru">
  <head><meta charset="utf-8" /><title>Авито подключён</title></head>
  <body style="font-family:sans-serif;padding:24px;">
    <p>Профиль Авито успешно подключён. Окно закроется автоматически.</p>
    <script>
      if (window.opener) {
        window.opener.postMessage(${payloadJson}, '*');
        window.close();
      } else {
        window.location.href = '/';
      }
    </script>
  </body>
</html>`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка OAuth';
      res.status(500).send(`<!doctype html><html lang="ru"><body><p>${escapeHtml(msg)}</p></body></html>`);
    }
  });

  // 2a. Live Avito Integration & Webhook Diagnostics
  app.get('/api/avito/status', async (req: Request, res: Response) => {
    const masterId = String(req.query.masterId || '').trim();
    if (!masterId) {
      res.status(400).json({ error: 'Не указан идентификатор мастера' });
      return;
    }

    const clientIdConfigured = Boolean((process.env.AVITO_CLIENT_ID || '').trim());
    const clientSecretConfigured = Boolean((process.env.AVITO_CLIENT_SECRET || '').trim());
    const webhookSecret = (process.env.AVITO_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '').trim();
    const targetWebhookUrl = resolveAvitoWebhookTargetUrl(req);
    const maskedTargetUrl = targetWebhookUrl ? maskWebhookUrlSecret(targetWebhookUrl) : null;

    if (!isCloudSqlConfigured()) {
      res.json({
        configured: clientIdConfigured && clientSecretConfigured,
        hasWebhookSecret: Boolean(webhookSecret),
        supabaseConfigured: false,
        targetWebhookUrl: maskedTargetUrl,
      });
      return;
    }

    let row = null;
    try {
      row = await getMasterIntegrationRowFromDb(masterId);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Ошибка чтения интеграции мастера',
      });
      return;
    }

    const avitoUserId = row?.avitoUserId ? String(row.avitoUserId).trim() : null;
    const isNumericAvitoUserId = Boolean(avitoUserId && /^\d+$/.test(avitoUserId));
    const duplicateMastersCount = avitoUserId
      ? await listDuplicateActiveAvitoIntegrationsInDb(avitoUserId, masterId)
      : 0;

    let edgeFunctionSecretValid: boolean | null = null;
    let edgeFunctionNotFound = false;
    let edgeFunctionError: string | null = null;
    let matchedSecretForWebhook = webhookSecret;
    if (targetWebhookUrl && targetWebhookUrl.includes('.supabase.co/functions/v1/')) {
      const candidateSecrets = Array.from(
        new Set(
          [
            (process.env.AVITO_WEBHOOK_SECRET || '').trim(),
            (process.env.WEBHOOK_SECRET || '').trim(),
          ].filter(Boolean)
        )
      );
      const baseEdgeUrl = targetWebhookUrl.split('?')[0];
      for (const sec of candidateSecrets) {
        try {
          const pingRes = await fetch(`${baseEdgeUrl}?secret=${encodeURIComponent(sec)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
            signal: AbortSignal.timeout(4000),
          });
          if (pingRes.ok) {
            edgeFunctionSecretValid = true;
            edgeFunctionNotFound = false;
            edgeFunctionError = null;
            matchedSecretForWebhook = sec;
            break;
          } else if (pingRes.status === 404) {
            edgeFunctionNotFound = true;
            edgeFunctionSecretValid = null;
            edgeFunctionError = await pingRes.text().catch(() => 'HTTP 404 NOT_FOUND');
            break;
          } else {
            edgeFunctionSecretValid = false;
            edgeFunctionError = await pingRes.text().catch(() => `HTTP ${pingRes.status}`);
          }
        } catch (err) {
          edgeFunctionSecretValid = false;
          edgeFunctionError = err instanceof Error ? err.message : 'Ping error';
        }
      }
    }

    let activeToken = row?.accessToken ?? null;
    if (activeToken && row?.tokenExpiresAt) {
      const expMs = row.tokenExpiresAt instanceof Date ? row.tokenExpiresAt.getTime() : Date.parse(String(row.tokenExpiresAt));
      if (Number.isFinite(expMs) && expMs - Date.now() < 120_000) {
        activeToken = await refreshMasterAvitoTokenInDb({
          id: row.id,
          accessToken: activeToken,
          refreshToken: row.refreshToken ?? null,
        });
      }
    }

    let subscriptions: string[] = [];
    let subscriptionsCheckOk = false;
    let subscriptionsError: string | null = null;
    let targetWebhookSubscribed = false;
    let avitoChatsCheck: { ok: boolean; status: number | null; paywallRequired?: boolean; error?: string } | null = null;
    let tokenAccountId: string | null = null;
    let selfAccountStatus: number | null = null;
    let tariffActive: boolean | null = null;
    let recentChatsSummary: Array<{
      chatId: string;
      direction: string | null;
      authorId: string | null;
      isOutgoingFromMaster: boolean;
      messageType: string | null;
      matchesTrigger: boolean;
      textPreview: string;
      alreadyInOrders: boolean;
      createdIso: string | null;
    }> = [];
    let edgeDryProbe: unknown = null;

    if (activeToken) {
      // Decode JWT user_id/sub if token is JWT (non-secret numeric account ID only)
      if (activeToken.split('.').length === 3) {
        try {
          const payloadB64 = activeToken.split('.')[1];
          const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Record<string, unknown>;
          const candidateId = decoded.user_id ?? decoded.uid ?? decoded.sub ?? decoded.account_id;
          if (candidateId !== undefined && /^\d+$/.test(String(candidateId))) {
            tokenAccountId = String(candidateId);
          }
        } catch {
          // Opaque or malformed JWT
        }
      }

      try {
        const selfRes = await fetch('https://api.avito.ru/core/v1/accounts/self', {
          headers: { Authorization: `Bearer ${activeToken}` },
          signal: AbortSignal.timeout(4000),
        });
        selfAccountStatus = selfRes.status;
        if (selfRes.ok) {
          const selfJson = (await selfRes.json().catch(() => ({}))) as { id?: number | string };
          if (selfJson.id !== undefined && /^\d+$/.test(String(selfJson.id))) {
            tokenAccountId = String(selfJson.id);
          }
        }
      } catch {
        // Ignore timeout
      }

      try {
        const tariffRes = await fetch('https://api.avito.ru/tariff/info/1', {
          headers: { Authorization: `Bearer ${activeToken}` },
          signal: AbortSignal.timeout(4000),
        });
        if (tariffRes.ok) {
          const tJson = (await tariffRes.json().catch(() => ({}))) as { current?: { isActive?: boolean } };
          if (typeof tJson.current?.isActive === 'boolean') {
            tariffActive = tJson.current.isActive;
          }
        }
      } catch {
        // Ignore
      }

      let subsRes = await fetchAvitoWebhookSubscriptions(activeToken);
      if (subsRes.status === 401 && row?.refreshToken) {
        const refreshed = await refreshMasterAvitoTokenInDb({
          id: row.id,
          accessToken: activeToken,
          refreshToken: row.refreshToken ?? null,
        });
        if (refreshed && refreshed !== activeToken) {
          activeToken = refreshed;
          subsRes = await fetchAvitoWebhookSubscriptions(activeToken);
        }
      }
      subscriptionsCheckOk = subsRes.ok;
      subscriptions = subsRes.urls.map(maskWebhookUrlSecret);
      subscriptionsError = subsRes.error || null;
      const effectiveTargetUrl =
        targetWebhookUrl && matchedSecretForWebhook
          ? `${targetWebhookUrl.split('?')[0]}?secret=${encodeURIComponent(matchedSecretForWebhook)}`
          : targetWebhookUrl;
      if (effectiveTargetUrl) {
        const targetBase = effectiveTargetUrl.split('?')[0];
        targetWebhookSubscribed = subsRes.urls.some(
          (u) => u === effectiveTargetUrl || (effectiveTargetUrl.includes('secret=') ? u === effectiveTargetUrl : u.startsWith(targetBase))
        );
      }

      const idToCheck = tokenAccountId || (isNumericAvitoUserId ? avitoUserId : null);

      if (idToCheck) {
        try {
          const chatsRes = await fetch(
            `https://api.avito.ru/messenger/v2/accounts/${encodeURIComponent(idToCheck)}/chats?limit=5`,
            {
              headers: { Authorization: `Bearer ${activeToken}` },
              signal: AbortSignal.timeout(4000),
            }
          );
          if (chatsRes.ok) {
            avitoChatsCheck = { ok: true, status: chatsRes.status };
            const chatsJson = (await chatsRes.json().catch(() => ({}))) as {
              chats?: Array<{
                id?: string;
                last_message?: {
                  author_id?: number | string;
                  direction?: string;
                  type?: string;
                  created?: number;
                  content?: { text?: string; link?: { text?: string } };
                };
              }>;
            };
            const chatsList = Array.isArray(chatsJson.chats) ? chatsJson.chats.slice(0, 5) : [];
            const chatIds = chatsList.map((c) => String(c.id || '')).filter(Boolean);
            const existingChatSet = await listExistingNonCancelledAvitoChatIdsInDb(chatIds);
            const triggerCsv = String(row?.triggerPhrase || 'передам напарнику, #биржа');
            recentChatsSummary = chatsList.map((c) => {
              const cid = String(c.id || '');
              const lm = c.last_message;
              const authorStr = lm?.author_id !== undefined && lm?.author_id !== null ? String(lm.author_id) : null;
              const dir = lm?.direction ? String(lm.direction) : null;
              const rawTxt = String(lm?.content?.text ?? lm?.content?.link?.text ?? '').trim();
              const redactedTxt = rawTxt
                .replace(/(\+?\d[\d\s\-()]{7,}\d)/g, '[телефон]')
                .slice(0, 120);
              const isOutgoing = (Boolean(authorStr) && authorStr === idToCheck) || dir === 'out';
              return {
                chatId: cid,
                direction: dir,
                authorId: authorStr,
                isOutgoingFromMaster: isOutgoing,
                messageType: lm?.type ? String(lm.type) : null,
                matchesTrigger: matchesAvitoTriggerPhrase(rawTxt, triggerCsv),
                textPreview: redactedTxt,
                alreadyInOrders: existingChatSet.has(cid),
                createdIso: lm?.created ? new Date(Number(lm.created) * 1000).toISOString() : null,
              };
            });
            const hasPaywallStub =
              recentChatsSummary.length > 0 &&
              recentChatsSummary.every((c) => isAvitoMessengerPaywallText(c.textPreview));
            if (hasPaywallStub) {
              avitoChatsCheck = {
                ok: false,
                status: 402,
                paywallRequired: true,
                error: 'Перейдите на подписку с API мессенджера, чтобы получить доступ к чатам',
              };
            } else {
              avitoChatsCheck = { ok: true, status: chatsRes.status };
            }
          } else {
            const errTxt = await chatsRes.text().catch(() => '');
            avitoChatsCheck = { ok: false, status: chatsRes.status, error: errTxt.slice(0, 200) };
          }
        } catch (err) {
          avitoChatsCheck = {
            ok: false,
            status: null,
            error: err instanceof Error ? err.message : 'Network error',
          };
        }

        if (edgeFunctionSecretValid && targetWebhookUrl && targetWebhookUrl.includes('.supabase.co/functions/v1/') && matchedSecretForWebhook) {
          try {
            const baseEdgeUrl = targetWebhookUrl.split('?')[0];
            const probeResp = await fetch(`${baseEdgeUrl}?secret=${encodeURIComponent(matchedSecretForWebhook)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                payload: {
                  type: 'message',
                  value: {
                    chat_id: '__diag_probe__',
                    user_id: idToCheck,
                    author_id: idToCheck,
                    direction: 'out',
                    type: 'text',
                    content: { text: 'тест диагностики без триггера' },
                  },
                },
              }),
              signal: AbortSignal.timeout(4000),
            });
            edgeDryProbe = await probeResp.json().catch(() => ({ status: probeResp.status }));
          } catch (err) {
            edgeDryProbe = { error: err instanceof Error ? err.message : 'probe failed' };
          }
        }
      }
    }

    res.json({
      configured: clientIdConfigured && clientSecretConfigured,
      hasWebhookSecret: Boolean(webhookSecret),
      supabaseConfigured: true,
      hasAccessToken: Boolean(activeToken),
      tokenExpiresAt: row?.tokenExpiresAt ? row.tokenExpiresAt.toISOString() : null,
      avitoUserId,
      tokenAccountId,
      selfAccountStatus,
      tariffActive,
      isNumericAvitoUserId,
      duplicateMastersCount,
      mode: row?.mode ?? null,
      triggerPhrase: row?.triggerPhrase ?? null,
      isActive: Boolean(row?.isActive),
      targetWebhookUrl: maskedTargetUrl,
      edgeFunctionSecretValid,
      edgeFunctionNotFound,
      edgeFunctionError: edgeFunctionError ? edgeFunctionError.slice(0, 200) : null,
      edgeDryProbe,
      subscriptionsCheckOk,
      subscriptions,
      subscriptionsError,
      targetWebhookSubscribed,
      avitoChatsCheck,
      recentChatsSummary,
    });
  });

  // 2b. Subscribe or Re-subscribe Avito Messenger Webhook v3 on demand
  app.post('/api/avito/subscribe-webhook', async (req: Request, res: Response) => {
    const { masterId } = (req.body || {}) as { masterId?: string };
    const cleanMasterId = String(masterId || '').trim();
    if (!cleanMasterId) {
      res.status(400).json({ error: 'Не указан идентификатор мастера' });
      return;
    }

    if (!isCloudSqlConfigured()) {
      res.status(503).json({ error: 'База данных Cloud SQL не настроена на сервере' });
      return;
    }

    const targetWebhookUrl = resolveAvitoWebhookTargetUrl(req);
    if (!targetWebhookUrl) {
      res.status(400).json({
        error: 'Не задан AVITO_WEBHOOK_SECRET (или WEBHOOK_SECRET) в Secrets приложения — невозможно сформировать URL вебхука.',
      });
      return;
    }

    let row = null;
    try {
      row = await getMasterIntegrationRowFromDb(cleanMasterId);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка чтения интеграции мастера',
      });
      return;
    }

    let activeToken = row?.accessToken ?? null;
    if (!activeToken && row?.refreshToken) {
      activeToken = await refreshMasterAvitoTokenInDb({
        id: row.id,
        accessToken: null,
        refreshToken: row.refreshToken,
      });
    }

    if (!activeToken) {
      res.status(400).json({
        error: 'В базе нет OAuth-токена Авито для этого мастера. Нажмите «Подключить профиль Авито» (или «Переподключить Авито»).',
      });
      return;
    }

    let effectiveTargetUrl = targetWebhookUrl;
    if (targetWebhookUrl.includes('.supabase.co/functions/v1/')) {
      const candidateSecrets = Array.from(
        new Set(
          [
            (process.env.AVITO_WEBHOOK_SECRET || '').trim(),
            (process.env.WEBHOOK_SECRET || '').trim(),
          ].filter(Boolean)
        )
      );
      const baseEdgeUrl = targetWebhookUrl.split('?')[0];
      let matchedSecret: string | null = null;
      let lastPingStatus: number | null = null;
      for (const sec of candidateSecrets) {
        try {
          const pingRes = await fetch(`${baseEdgeUrl}?secret=${encodeURIComponent(sec)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
            signal: AbortSignal.timeout(4000),
          });
          lastPingStatus = pingRes.status;
          if (pingRes.ok) {
            matchedSecret = sec;
            break;
          }
        } catch {
          // Try next candidate
        }
      }
      if (!matchedSecret) {
        res.status(400).json({
          ok: false,
          error:
            lastPingStatus === 404
              ? 'Edge-функция avito-webhook-handler не найдена в Supabase (HTTP 404 NOT_FOUND). Создайте/задеплойте функцию строго с именем avito-webhook-handler и отключённым Verify JWT, затем нажмите кнопку снова.'
              : `Секрет AVITO_WEBHOOK_SECRET в приложении не совпадает с секретом функции Supabase Edge (HTTP ${lastPingStatus ?? 'таймаут'}). Скопируйте одинаковое значение AVITO_WEBHOOK_SECRET в оба места, задеплойте функцию и нажмите кнопку ещё раз.`,
        });
        return;
      }
      effectiveTargetUrl = `${baseEdgeUrl}?secret=${encodeURIComponent(matchedSecret)}`;
    }

    const subscribeWithToken = (token: string) =>
      fetch('https://api.avito.ru/messenger/v3/webhook', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url: effectiveTargetUrl }),
        signal: AbortSignal.timeout(5000),
      });

    try {
      // Unsubscribe stale preview/dev URLs first if present
      const existingSubs = await fetchAvitoWebhookSubscriptions(activeToken);
      for (const oldUrl of existingSubs.urls) {
        if (oldUrl !== effectiveTargetUrl && (oldUrl.includes('ais-pre-') || oldUrl.includes('ais-dev-'))) {
          await fetch('https://api.avito.ru/messenger/v1/webhook/unsubscribe', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${activeToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ url: oldUrl }),
            signal: AbortSignal.timeout(4000),
          }).catch(() => undefined);
        }
      }

      let whRes = await subscribeWithToken(activeToken);
      if (whRes.status === 401 && row?.refreshToken) {
        const refreshed = await refreshMasterAvitoTokenInDb({
          id: row.id,
          accessToken: activeToken,
          refreshToken: row.refreshToken,
        });
        if (refreshed && refreshed !== activeToken) {
          activeToken = refreshed;
          whRes = await subscribeWithToken(activeToken);
        }
      }

      if (!whRes.ok) {
        const errTxt = await whRes.text().catch(() => '');
        res.status(502).json({
          ok: false,
          status: whRes.status,
          error: `Авито отклонил регистрацию вебхука (HTTP ${whRes.status}): ${errTxt.slice(0, 240)}`,
        });
        return;
      }

      const subsRes = await fetchAvitoWebhookSubscriptions(activeToken);
      res.json({
        ok: true,
        targetWebhookUrl: maskWebhookUrlSecret(effectiveTargetUrl),
        subscriptions: subsRes.urls.map(maskWebhookUrlSecret),
        targetWebhookSubscribed: subsRes.urls.includes(effectiveTargetUrl),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Не удалось подписать вебхук в Авито',
      });
    }
  });

  // 3. Server-side Gemini AI Parser for Avito Chat Transcripts (Structured Outputs)
  app.post('/api/avito/parse-order', async (req: Request, res: Response) => {
    try {
      const { transcript, priceList } = req.body as {
        transcript?: string;
        priceList?: PriceListEntry[];
      };

      const cleanTranscript = typeof transcript === 'string' ? transcript.trim().slice(0, 12000) : '';
      if (cleanTranscript.length < 10) {
        res.status(400).json({ error: 'Вставьте текст переписки с клиентом с Авито (минимум 10 символов).' });
        return;
      }

      const activePrices = Array.isArray(priceList)
        ? priceList.filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string' && p.active !== false)
        : [];

      if (activePrices.length === 0) {
        res.status(400).json({ error: 'Не передан актуальный единый прайс-лист для сопоставления.' });
        return;
      }

      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY не настроен на сервере. Добавьте ключ в Settings -> Secrets.',
        });
        return;
      }

      const priceReferenceText = activePrices
        .map((p) => `- id: "${p.id}", название: "${p.title}", категория: "${p.category}", базовая цена: ${p.basePrice} ₽`)
        .join('\n');

      const prompt = [
        'Проанализируй переписку мастера и клиента из Авито Мессенджера и извлеки структурированный заказ.',
        '',
        'Единый базовый прайс-лист (выбирай ID строго из этого списка):',
        priceReferenceText,
        '',
        'История последних сообщений диалога:',
        cleanTranscript,
      ].join('\n');

      let geminiResponse;
      let lastGeminiErr: unknown = null;
      for (const candidate of [
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
      ]) {
        try {
          geminiResponse = await ai.models.generateContent({
            model: candidate.model,
            contents: `Единый прайс-лист:\n${priceReferenceText}\n\nПереписка Авито:\n${cleanTranscript}`,
            config: {
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              systemInstruction:
                'Ты диспетчер закрытой биржи сантехников «СантехБиржа». Извлеки из диалога Авито строго структурированный JSON: сопоставь проблему с ID позиций из единого прайс-листа, посчитай сумму по прайсу, раздели район/улицу (без номера квартиры для публичной карточки) и полный адрес с квартирой и телефоном (для скрытого поля), извлеки client_phone и client_name (если указаны), составь краткое деловое описание задачи без воды на русском языке и определи срочность (true при словах течет, потоп, срочно, авария, прорвало, капает сильно).',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  city: {
                    type: Type.STRING,
                    description: 'Город из переписки, если упомянут (иначе пустая строка).',
                  },
                  matched_price_items: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Массив ID позиций из переданного прайс-листа.',
                  },
                  calculated_price: {
                    type: Type.NUMBER,
                    description: 'Суммарная стоимость выбранных позиций по прайсу в рублях.',
                  },
                  district_street: {
                    type: Type.STRING,
                    description: 'Район и улица/дом без номера квартиры (для открытой карточки на бирже).',
                  },
                  full_address_phone: {
                    type: Type.STRING,
                    description: 'Полный адрес включая номер квартиры и телефон клиента.',
                  },
                  client_phone: {
                    type: Type.STRING,
                    description: 'Номер телефона клиента, если упомянут в тексте.',
                  },
                  client_name: {
                    type: Type.STRING,
                    description: 'Имя клиента, если упомянуто в тексте.',
                  },
                  problem_summary: {
                    type: Type.STRING,
                    description: 'Краткое чистое описание задачи для мастера без воды.',
                  },
                  is_urgent: {
                    type: Type.BOOLEAN,
                    description: 'Признак срочности / аварии.',
                  },
                },
                required: [
                  'matched_price_items',
                  'calculated_price',
                  'district_street',
                  'full_address_phone',
                  'problem_summary',
                  'is_urgent',
                ],
              },
            },
          });
          lastGeminiErr = null;
          break;
        } catch (err) {
          lastGeminiErr = err;
          const raw = err instanceof Error ? err.message : String(err);
          // If rate limited, overloaded, or service unavailable, continue to next fallback model
          if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED') || raw.includes('OVERLOADED')) {
            continue;
          }
          break;
        }
      }

      if (lastGeminiErr || !geminiResponse?.text) {
        const errMsg = lastGeminiErr instanceof Error ? lastGeminiErr.message : 'Все модели перегружены или недоступны';
        res.status(502).json({ error: `Не удалось распознать сообщение через Gemini (${errMsg}). Попробуйте ещё раз.` });
        return;
      }

      const formattedPrices: PriceItem[] = activePrices.map((p) => ({
        id: String(p.id),
        title: String(p.title),
        category: (p.category ?? 'Сантехника') as PriceItem['category'],
        basePrice: Number(p.basePrice ?? 0),
        unit: 'шт.',
        estimatedMinutes: 60,
        active: p.active !== false,
      }));

      const parsed = JSON.parse(geminiResponse.text) as any;
      const normalized = normalizeAvitoWebhookGeminiOrder(parsed, formattedPrices);

      res.json({
        city: normalized.city,
        matched_price_items: normalized.items.map((i) => i.priceItemId),
        calculated_price: normalized.totalPrice,
        district_street: normalized.districtStreet,
        full_address_phone: normalized.fullAddressPhone,
        client_phone: normalized.clientPhone,
        client_name: normalized.clientName,
        problem_summary: normalized.description,
        is_urgent: normalized.isUrgent,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка ИИ-парсинга заявки';
      res.status(500).json({ error: message });
    }
  });

  // 3a. Server-side Avito Webhook Bridge (Avito Webhook -> Supabase -> Gemini -> Orders + Telegram Alerts)
  app.get('/api/avito/webhook', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'avito-webhook-bridge' });
  });

  app.post('/api/avito/webhook', async (req: Request, res: Response) => {
    try {
      const expectedSecret = (process.env.AVITO_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '').trim();
      if (!expectedSecret) {
        res.status(500).json({
          error: 'AVITO_WEBHOOK_SECRET или WEBHOOK_SECRET не задан на сервере.',
        });
        return;
      }

      const providedSecret = extractAvitoWebhookSecret(
        req.headers as Record<string, string | string[] | undefined>,
        typeof req.query.secret === 'string'
          ? req.query.secret
          : typeof req.query.token === 'string'
          ? req.query.token
          : null
      );

      if (!providedSecret || !timingSafeStringEqual(providedSecret, expectedSecret)) {
        res.status(401).json({ error: 'Unauthorized Avito webhook caller' });
        return;
      }

      const event = parseAvitoWebhookPayload(req.body);
      if (event.kind === 'skip' || !event.avitoUserId || !event.chatId) {
        res.json({ ok: true, skipped: event.reason || 'invalid_or_ping_payload' });
        return;
      }

      const ai = createGeminiClient();
      if (!isCloudSqlConfigured() || !ai) {
        res.status(503).json({
          error: 'На сервере не настроены база данных Cloud SQL или GEMINI_API_KEY.',
        });
        return;
      }

      const integrationRows = await getMasterIntegrationsByAvitoUserIdInDb(event.avitoUserId);

      const mappedCandidates = integrationRows.map((row) => ({
        row,
        id: row.id,
        masterId: row.masterId,
        avitoUserId: row.avitoUserId ?? null,
        mode: row.mode as 'manual_phrase' | 'auto_busy' | 'off',
        triggerPhrase: row.triggerPhrase ?? '',
        autoReplyText: row.autoReplyText ?? '',
        isActive: Boolean(row.isActive),
        hasAccessToken: Boolean(row.accessToken),
        updatedAt: row.updatedAt ? row.updatedAt.toISOString() : undefined,
      }));

      const selection = selectAvitoIntegrationForEvent(mappedCandidates, {
        isOutgoingFromMaster: Boolean(event.isOutgoingFromMaster),
        messageText: event.messageText || '',
      });

      if (!selection.selected) {
        res.json({ ok: true, skipped: selection.reason || 'integration_inactive_or_not_found' });
        return;
      }

      const integration = selection.selected.row;

      const existingOrder = await getExistingNonCancelledOrderByAvitoChatIdInDb(event.chatId);
      if (existingOrder?.id) {
        res.json({ ok: true, skipped: 'order_already_created_for_chat', orderId: existingOrder.id });
        return;
      }

      let activeAccessToken = integration.accessToken ?? null;
      const clientId = (process.env.AVITO_CLIENT_ID || '').trim();
      const clientSecret = (process.env.AVITO_CLIENT_SECRET || '').trim();

      const tryRefreshAvitoToken = async (): Promise<string | null> => {
        if (!clientId || !clientSecret || !integration.refreshToken) return activeAccessToken;
        try {
          const refreshRes = await fetch('https://api.avito.ru/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'refresh_token',
              client_id: clientId,
              client_secret: clientSecret,
              refresh_token: String(integration.refreshToken),
            }).toString(),
          });
          if (!refreshRes.ok) return activeAccessToken;
          const tokenJson = (await refreshRes.json()) as {
            access_token?: string;
            refresh_token?: string;
            expires_in?: number;
          };
          if (!tokenJson.access_token) return activeAccessToken;
          await updateMasterIntegrationTokensByIdInDb(integration.id, {
            accessToken: tokenJson.access_token,
            refreshToken: tokenJson.refresh_token ?? integration.refreshToken,
            tokenExpiresAt: new Date(Date.now() + (tokenJson.expires_in ?? 86400) * 1000),
          });
          return tokenJson.access_token;
        } catch {
          return activeAccessToken;
        }
      };

      if (activeAccessToken && integration.tokenExpiresAt) {
        const expMs =
          integration.tokenExpiresAt instanceof Date
            ? integration.tokenExpiresAt.getTime()
            : Date.parse(String(integration.tokenExpiresAt));
        if (Number.isFinite(expMs) && expMs - Date.now() < 120_000) {
          activeAccessToken = await tryRefreshAvitoToken();
        }
      }

      let transcriptLines: string[] = [];
      if (activeAccessToken) {
        const fetchChat = (token: string) =>
          fetch(
            `https://api.avito.ru/messenger/v3/accounts/${encodeURIComponent(event.avitoUserId!)}/chats/${encodeURIComponent(event.chatId!)}/messages/?limit=10`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
        try {
          let avitoRes = await fetchChat(activeAccessToken);
          if (avitoRes.status === 401 && integration.refreshToken) {
            const refreshed = await tryRefreshAvitoToken();
            if (refreshed && refreshed !== activeAccessToken) {
              activeAccessToken = refreshed;
              avitoRes = await fetchChat(activeAccessToken);
            }
          }
          if (avitoRes.ok) {
            const avitoData = (await avitoRes.json()) as {
              messages?: Array<{ created?: number; author_id?: number | string; content?: { text?: string; link?: { text?: string } } }>;
            };
            const sortedMsgs = Array.isArray(avitoData.messages)
              ? [...avitoData.messages].sort((a, b) => Number(a.created ?? 0) - Number(b.created ?? 0)).slice(-10)
              : [];
            transcriptLines = sortedMsgs
              .map((m) => {
                const roleLabel = String(m.author_id) === event.avitoUserId ? 'Мастер' : 'Клиент';
                const txt = String(m.content?.text ?? m.content?.link?.text ?? '').trim();
                if (!txt || isAvitoMessengerPaywallText(txt)) return '';
                return `${roleLabel}: ${txt}`;
              })
              .filter(Boolean);
          }
        } catch {
          // Fallback to webhook message payload
        }
      }

      if (isAvitoMessengerPaywallText(event.messageText) && transcriptLines.length === 0) {
        res.json({ ok: true, skipped: 'avito_messenger_subscription_required' });
        return;
      }

      if (transcriptLines.length === 0 && event.recentMessages.length > 0) {
        transcriptLines = event.recentMessages.slice(-10).map((m) => `${m.sender === 'master' ? 'Мастер' : 'Клиент'}: ${m.text}`);
      }
      if (transcriptLines.length === 0 && event.messageText) {
        transcriptLines = [`${event.isOutgoingFromMaster ? 'Мастер' : 'Клиент'}: ${event.messageText}`];
      }
      if (transcriptLines.length === 0) {
        res.json({ ok: true, skipped: 'empty_message_content' });
        return;
      }

      const activePrices = await getActivePriceItemsFromDb();

      if (activePrices.length === 0) {
        res.status(500).json({ error: 'Единый прайс-лист в базе данных пуст.' });
        return;
      }

      const priceContext = activePrices
        .map((p) => `- id: "${p.id}", название: "${p.title}", категория: "${p.category}", базовая цена: ${p.basePrice} ₽`)
        .join('\n');

      let geminiResponse;
      let lastGeminiErr: unknown = null;
      for (const candidate of [
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
      ]) {
        try {
          geminiResponse = await ai.models.generateContent({
            model: candidate.model,
            contents: `Единый прайс-лист:\n${priceContext}\n\nПереписка Авито:\n${transcriptLines.join('\n')}`,
            config: {
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              systemInstruction:
                'Ты диспетчер закрытой биржи сантехников «СантехБиржа». Верни строго структурированный JSON на русском языке: сопоставь проблему с ID позиций из прайс-листа, посчитай сумму по прайсу, раздели открытый район/улицу (без квартиры и телефона) и скрытый полный адрес с квартирой и телефоном, отдельно извлеки телефон (client_phone) и имя клиента (client_name), опиши задачу кратко и без воды, определи срочность (true при течи, потопе, прорыве, аварии, «срочно»).',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  city: { type: Type.STRING },
                  matched_price_items: { type: Type.ARRAY, items: { type: Type.STRING } },
                  calculated_price: { type: Type.NUMBER },
                  district_street: { type: Type.STRING },
                  full_address_phone: { type: Type.STRING },
                  client_phone: { type: Type.STRING },
                  client_name: { type: Type.STRING },
                  problem_summary: { type: Type.STRING },
                  is_urgent: { type: Type.BOOLEAN },
                },
                required: [
                  'matched_price_items',
                  'calculated_price',
                  'district_street',
                  'full_address_phone',
                  'client_phone',
                  'client_name',
                  'problem_summary',
                  'is_urgent',
                ],
              },
            },
          });
          lastGeminiErr = null;
          break;
        } catch (err) {
          lastGeminiErr = err;
          const raw = err instanceof Error ? err.message : String(err);
          if (!raw.includes('503') && !raw.includes('UNAVAILABLE') && !raw.includes('429') && !raw.includes('RESOURCE_EXHAUSTED')) {
            break;
          }
        }
      }

      if (lastGeminiErr || !geminiResponse?.text) {
        res.status(502).json({ error: 'Не удалось распознать сообщение через Gemini.' });
        return;
      }

      const parsed = JSON.parse(geminiResponse.text) as AvitoGeminiWebhookResult;
      const normalized = normalizeAvitoWebhookGeminiOrder(parsed, activePrices);
      const completionPin = String(Math.floor(1000 + Math.random() * 9000));

      const senderCity = await getMasterProfileCityFromDb(integration.masterId);
      const orderCity =
        normalizeOptionalCity(normalized.city) ||
        normalizeOptionalCity(senderCity) ||
        DEFAULT_CITY;

      const createdOrder = await createOrderFromAvitoWebhookInDb({
        creatorMasterId: integration.masterId,
        avitoChatId: event.chatId,
        items: normalized.items,
        totalPrice: normalized.totalPrice,
        city: orderCity,
        districtStreet: normalized.districtStreet,
        fullAddressPhone: normalized.fullAddressPhone,
        clientPhone: normalized.clientPhone,
        clientName: normalized.clientName,
        description: normalized.description,
        completionPin,
        isUrgent: normalized.isUrgent,
      });

      const botToken = getTelegramBotToken();
      if (botToken) {
        try {
          const recipients = await listTelegramEnabledMastersInDb();
          const baseUrl = getAppBaseUrl();
          const inlineBtn = baseUrl.startsWith('https://')
            ? { text: 'Открыть на бирже', url: `${baseUrl}/?order=${encodeURIComponent(createdOrder.id)}` }
            : undefined;
          const tgText = [
            `<b>${normalized.isUrgent ? '🚨 СРОЧНО' : '🟣 Новый Авито-лид'} ${escapeHtml(createdOrder.orderNumber)}</b>`,
            `🏙 <b>Город:</b> ${escapeHtml(orderCity)}`,
            `📍 <b>Адрес:</b> ${escapeHtml(normalized.districtStreet)}`,
            `💰 <b>Сумма по прайсу:</b> ${Math.round(normalized.totalPrice).toLocaleString('ru-RU')} ₽`,
            normalized.description ? `📝 ${escapeHtml(normalized.description.slice(0, 220))}` : '',
          ]
            .filter(Boolean)
            .join('\n');

          await Promise.allSettled(
            recipients
              .filter(
                (r) =>
                  r.telegramChatId &&
                  r.id !== integration.masterId &&
                  citiesMatch(r.city, orderCity)
              )
              .map((r) => sendTelegramMessage(botToken, String(r.telegramChatId), tgText, inlineBtn))
          );
        } catch {
          // Non-fatal
        }
      }

      let avitoReplySent = false;
      let avitoReplyStatus: number | null = null;
      let avitoReplyError: string | null = null;

      if (
        shouldSendAvitoAutoReply(
          String(integration.mode),
          activeAccessToken,
          integration.autoReplyText ? String(integration.autoReplyText) : ''
        )
      ) {
        const postAvitoReply = (token: string) =>
          fetch(
            `https://api.avito.ru/messenger/v1/accounts/${encodeURIComponent(event.avitoUserId!)}/chats/${encodeURIComponent(event.chatId!)}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                type: 'text',
                message: { text: String(integration.autoReplyText).trim() },
              }),
            }
          );

        try {
          let replyRes = await postAvitoReply(activeAccessToken!);
          if (replyRes.status === 401 && integration.refreshToken) {
            const refreshed = await tryRefreshAvitoToken();
            if (refreshed && refreshed !== activeAccessToken) {
              activeAccessToken = refreshed;
              replyRes = await postAvitoReply(activeAccessToken);
            }
          }
          avitoReplyStatus = replyRes.status;
          if (replyRes.ok) {
            avitoReplySent = true;
          } else {
            avitoReplyError = await replyRes.text().catch(() => `HTTP ${replyRes.status}`);
          }
        } catch (err) {
          avitoReplyError = err instanceof Error ? err.message : 'Network error';
        }
      }

      res.json({
        ok: true,
        orderId: createdOrder.id,
        orderNumber: createdOrder.orderNumber,
        leadChannel: 'avito',
        avitoReplySent,
        avitoReplyStatus,
        avitoReplyError,
        parsed,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка обработки Avito webhook';
      res.status(500).json({ error: msg });
    }
  });

  // 3b. Server-side Gemini Multimodal Vision Parser for Order Screenshots (Avito, Profi.ru, Yandex, Messengers, CRM)
  app.post('/api/orders/parse-screenshot', async (req: Request, res: Response) => {
    try {
      const { imageBase64, mimeType, sourceHint, extraNote, priceList } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        sourceHint?: string;
        extraNote?: string;
        priceList?: PriceListEntry[];
      };

      const rawInput = typeof imageBase64 === 'string' ? imageBase64.trim() : '';
      if (!rawInput) {
        res.status(400).json({ error: 'Загрузите изображение скриншота заказа.' });
        return;
      }

      let resolvedMime = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : '';
      let base64Data = rawInput;
      const dataUrlMatch = rawInput.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
      if (dataUrlMatch) {
        resolvedMime = dataUrlMatch[1].toLowerCase();
        base64Data = dataUrlMatch[2].replace(/\s+/g, '');
      } else {
        base64Data = rawInput.replace(/\s+/g, '');
      }

      const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);
      if (resolvedMime === 'image/jpg') {
        resolvedMime = 'image/jpeg';
      }
      if (!ALLOWED_MIMES.has(resolvedMime)) {
        res.status(400).json({ error: 'Поддерживаются только изображения PNG, JPEG, WEBP или GIF.' });
        return;
      }

      const approxBytes = Math.floor((base64Data.length * 3) / 4);
      if (approxBytes < 100) {
        res.status(400).json({ error: 'Файл скриншота повреждён или пуст.' });
        return;
      }
      if (approxBytes > 7 * 1024 * 1024) {
        res.status(400).json({ error: 'Слишком большой скриншот (максимум 7 МБ после сжатия).' });
        return;
      }

      const activePrices = Array.isArray(priceList)
        ? priceList.filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string' && p.active !== false)
        : [];
      if (activePrices.length === 0) {
        res.status(400).json({ error: 'Не передан актуальный единый прайс-лист для сопоставления.' });
        return;
      }

      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY не настроен на сервере. Добавьте ключ в Settings -> Secrets.',
        });
        return;
      }

      const priceReferenceText = activePrices
        .map((p) => `- id: "${p.id}", название: "${p.title}", категория: "${p.category}", базовая цена: ${p.basePrice} ₽`)
        .join('\n');

      const cleanHint = typeof sourceHint === 'string' ? sourceHint.trim().slice(0, 40) : 'auto';
      const cleanNote = typeof extraNote === 'string' ? extraNote.trim().slice(0, 500) : '';

      const promptLines = [
        'Изучи скриншот экрана с сантехнической заявкой (это может быть Авито Мессенджер, Профи.ру, Яндекс Услуги, WhatsApp, Telegram, SMS или карточка CRM).',
        `Подсказка по источнику от мастера: ${cleanHint || 'auto'}.`,
        cleanNote ? `Дополнительная заметка от мастера: ${cleanNote}` : '',
        '',
        'Единый базовый прайс-лист (выбирай ID строго из этого списка и указывай количество, если на скриншоте указано несколько штук/точек):',
        priceReferenceText,
        '',
        'Извлеки все данные, которые видны на скриншоте. Если какое-то поле (например, квартира или имя клиента) не указано на скриншоте — верни пустую строку "" для этого поля.',
      ].filter(Boolean);

      const requestContents = {
        parts: [
          {
            inlineData: {
              mimeType: resolvedMime,
              data: base64Data,
            },
          },
          {
            text: promptLines.join('\n'),
          },
        ],
      };

      const systemInstruction =
        'Ты диспетчер закрытой биржи сантехников «СантехБиржа». Проанализируй скриншот заказа и верни строго структурированный JSON на русском языке: определи платформу-источник (avito, profi, yandex, messenger, other), сопоставь виды работ с ID из переданного прайс-листа и их количеством, рассчитай минимальную сумму по прайсу, отдельно извлеки район города (district), улицу и дом (street, без номера квартиры), номер квартиры/офиса (apartment), телефон клиента (client_phone), имя клиента (client_name), чистое краткое описание задачи для мастера (problem_summary), срочность (is_urgent: true при аварии, течи, потопе, «срочно», «сегодня прямо сейчас») и короткую подсказку confidence_note, если каких-то полей на скриншоте не хватает.';

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          detected_source: {
            type: Type.STRING,
            description: 'Одно из значений: avito, profi, yandex, messenger, other.',
          },
          city: {
            type: Type.STRING,
            description: 'Город заказа, если виден на скриншоте (иначе пустая строка).',
          },
          matched_price_items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING, description: 'ID позиции из переданного прайс-листа.' },
                quantity: { type: Type.INTEGER, description: 'Количество (целое число >= 1).' },
              },
              required: ['id', 'quantity'],
            },
            description: 'Список сопоставленных работ из единого прайс-листа.',
          },
          calculated_price: {
            type: Type.NUMBER,
            description: 'Суммарная стоимость работ по прайс-листу в рублях.',
          },
          district: {
            type: Type.STRING,
            description: 'Район города, если виден на скриншоте (иначе пустая строка).',
          },
          street: {
            type: Type.STRING,
            description: 'Улица и номер дома без номера квартиры (иначе пустая строка).',
          },
          apartment: {
            type: Type.STRING,
            description: 'Номер квартиры/офиса без слова кв. (если отсутствует — пустая строка).',
          },
          client_phone: {
            type: Type.STRING,
            description: 'Телефон клиента со скриншота (если отсутствует — пустая строка).',
          },
          client_name: {
            type: Type.STRING,
            description: 'Имя клиента со скриншота (если отсутствует — пустая строка).',
          },
          problem_summary: {
            type: Type.STRING,
            description: 'Краткое деловое описание задачи и деталей со скриншота для мастера.',
          },
          is_urgent: {
            type: Type.BOOLEAN,
            description: 'Признак срочности / аварии.',
          },
          confidence_note: {
            type: Type.STRING,
            description: 'Короткое примечание, чего не хватило на скриншоте (например: не указана квартира или телефон скрыт).',
          },
        },
        required: [
          'detected_source',
          'matched_price_items',
          'calculated_price',
          'district',
          'street',
          'apartment',
          'client_phone',
          'client_name',
          'problem_summary',
          'is_urgent',
        ],
      };

      let response;
      let lastGeminiErr: unknown = null;
      const modelCandidates: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
      ];

      for (const candidate of modelCandidates) {
        try {
          response = await ai.models.generateContent({
            model: candidate.model,
            contents: requestContents,
            config: {
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema,
            },
          });
          lastGeminiErr = null;
          break;
        } catch (err) {
          lastGeminiErr = err;
          const rawMsg = err instanceof Error ? err.message : String(err);
          const isOverloaded =
            rawMsg.includes('503') ||
            rawMsg.includes('UNAVAILABLE') ||
            rawMsg.includes('429') ||
            rawMsg.includes('RESOURCE_EXHAUSTED');
          if (!isOverloaded) {
            break;
          }
        }
      }

      if (lastGeminiErr || !response) {
        const rawMsg = lastGeminiErr instanceof Error ? lastGeminiErr.message : String(lastGeminiErr || '');
        if (rawMsg.includes('503') || rawMsg.includes('UNAVAILABLE')) {
          res.status(503).json({
            error: 'ИИ-модель сейчас перегружена временными запросами. Нажмите «Распознать заказ ИИ» ещё раз через пару секунд.',
          });
          return;
        }
        if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
          res.status(429).json({
            error: 'Превышен лимит запросов к ИИ-сервису. Повторите попытку чуть позже.',
          });
          return;
        }
        throw lastGeminiErr ?? new Error('Не удалось получить ответ от ИИ-модели.');
      }

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'ИИ не смог вернуть распознанные данные со скриншота.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        detected_source?: string;
        city?: string;
        matched_price_items?: Array<{ id?: string; quantity?: number }>;
        calculated_price?: number;
        district?: string;
        street?: string;
        apartment?: string;
        client_phone?: string;
        client_name?: string;
        problem_summary?: string;
        is_urgent?: boolean;
        confidence_note?: string;
      };

      const validPriceMap = new Map(activePrices.map((p) => [p.id, p]));
      const qtyById = new Map<string, number>();
      for (const entry of parsed.matched_price_items ?? []) {
        const cleanId = typeof entry?.id === 'string' ? entry.id.trim() : '';
        if (!validPriceMap.has(cleanId)) continue;
        const qty = Math.min(20, Math.max(1, Math.round(Number(entry.quantity) || 1)));
        qtyById.set(cleanId, Math.min(20, (qtyById.get(cleanId) ?? 0) + qty));
      }

      const normalizedMatches =
        qtyById.size > 0
          ? Array.from(qtyById.entries()).map(([id, quantity]) => ({ id, quantity }))
          : [{ id: activePrices[0].id, quantity: 1 }];

      const floorSum = normalizedMatches.reduce((sum, entry) => {
        const item = validPriceMap.get(entry.id);
        return sum + (item ? item.basePrice * entry.quantity : 0);
      }, 0);

      const allowedSources = new Set(['avito', 'profi', 'yandex', 'messenger', 'other']);
      const detectedSource = allowedSources.has(String(parsed.detected_source || '').trim())
        ? String(parsed.detected_source).trim()
        : cleanHint && allowedSources.has(cleanHint)
        ? cleanHint
        : 'other';

      res.json({
        detected_source: detectedSource,
        city: normalizeOptionalCity(parsed.city),
        matched_price_items: normalizedMatches,
        calculated_price: Math.max(floorSum, Math.round(Number(parsed.calculated_price) || 0)),
        district: String(parsed.district || '').trim(),
        street: String(parsed.street || '').trim(),
        apartment: String(parsed.apartment || '').trim(),
        client_phone: String(parsed.client_phone || '').trim(),
        client_name: String(parsed.client_name || '').trim(),
        problem_summary: String(parsed.problem_summary || '').trim() || 'Заявка перенесена со скриншота',
        is_urgent: Boolean(parsed.is_urgent),
        confidence_note: String(parsed.confidence_note || '').trim() || undefined,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка ИИ-распознавания скриншота';
      res.status(500).json({ error: message });
    }
  });

  // 4. Telegram Bot Status, Deep-Link Sessions, Binding Verification & Test Alerts
  app.get('/api/telegram/status', async (_req: Request, res: Response) => {
    const botToken = getTelegramBotToken();
    const fallbackUsername = normalizeTgUsername(process.env.VITE_TELEGRAM_BOT_USERNAME);
    if (!botToken) {
      res.json({
        configured: false,
        botUsername: fallbackUsername || null,
        hasWebhook: false,
        message: 'Серверный секрет TELEGRAM_BOT_TOKEN не задан. Добавьте токен от @BotFather в Settings -> Secrets для автопривязки через бота.',
      });
      return;
    }

    try {
      const info = await fetchTelegramBotInfo(botToken);
      if (!info.ok || !info.username) {
        res.json({
          configured: false,
          invalidToken: true,
          botUsername: fallbackUsername || null,
          hasWebhook: false,
          message: `Токен TELEGRAM_BOT_TOKEN отклонён Telegram API (${info.error || 'неверный токен'}). Проверьте токен от @BotFather.`,
        });
        return;
      }

      let webhookUrl = '';
      let webhookLastError = '';
      let pendingUpdateCount = 0;
      try {
        const whResp = await fetch(`https://api.telegram.org/bot${botToken}/getWebhookInfo`);
        const whJson = (await whResp.json()) as {
          result?: { url?: string; last_error_message?: string; pending_update_count?: number };
        };
        webhookUrl = whJson.result?.url || '';
        webhookLastError = whJson.result?.last_error_message || '';
        pendingUpdateCount = Number(whJson.result?.pending_update_count || 0);
      } catch {
        // Ignore non-fatal webhook info error
      }

      const ownWebhookUrl = `${getAppBaseUrl()}/api/telegram/webhook`;
      res.json({
        configured: true,
        botUsername: info.username,
        botFirstName: info.firstName,
        hasWebhook: Boolean(webhookUrl),
        hasExternalWebhook: Boolean(webhookUrl) && webhookUrl !== ownWebhookUrl,
        webhookUrl,
        webhookLastError,
        pendingUpdateCount,
      });
    } catch (err) {
      res.status(502).json({
        configured: false,
        botUsername: fallbackUsername || null,
        hasWebhook: false,
        message: err instanceof Error ? err.message : 'Не удалось связаться с api.telegram.org',
      });
    }
  });

  app.post('/api/telegram/link-session', async (req: Request, res: Response) => {
    cleanupExpiredTgSessions();
    const { masterId, masterName } = req.body as { masterId?: string; masterName?: string };
    const cleanMasterId = String(masterId || '').trim();
    if (!cleanMasterId) {
      res.status(400).json({ error: 'Не указан идентификатор мастера' });
      return;
    }

    const token = `bind_${crypto.randomBytes(8).toString('hex')}`;
    tgLinkSessions.set(token, {
      masterId: cleanMasterId,
      masterName: typeof masterName === 'string' ? masterName.trim().slice(0, 80) : undefined,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });

    const botToken = getTelegramBotToken();
    let botUsername = normalizeTgUsername(process.env.VITE_TELEGRAM_BOT_USERNAME) || null;
    let configured = false;
    if (botToken) {
      const info = await fetchTelegramBotInfo(botToken).catch(() => ({ ok: false, username: undefined }));
      if (info.ok && info.username) {
        botUsername = info.username;
        configured = true;
      }
    }

    res.json({
      token,
      configured,
      botUsername,
      deepLink: botUsername ? `https://t.me/${botUsername}?start=${encodeURIComponent(token)}` : null,
    });
  });

  app.post('/api/telegram/check-binding', async (req: Request, res: Response) => {
    const { masterId } = req.body as { masterId?: string };
    const cleanMasterId = String(masterId || '').trim();
    if (!cleanMasterId) {
      res.status(400).json({ error: 'Не указан идентификатор мастера' });
      return;
    }

    const existing = tgBoundByMaster.get(cleanMasterId);
    if (existing) {
      res.json({ bound: true, ...existing });
      return;
    }

    const botToken = getTelegramBotToken();
    if (!botToken) {
      res.json({
        bound: false,
        error: 'TELEGRAM_BOT_TOKEN не задан на сервере.',
      });
      return;
    }

    try {
      const updatesResp = await fetch(
        `https://api.telegram.org/bot${botToken}/getUpdates?offset=${tgLastUpdateOffset}&limit=25&timeout=0`
      );
      if (updatesResp.status === 409) {
        res.json({
          bound: Boolean(tgBoundByMaster.get(cleanMasterId)),
          webhookConflict: true,
          error:
            'У бота включён внешний webhook, который перехватывает команды /start. Нажмите «Переключить бота для привязки», чтобы принимать /start в этом приложении.',
          ...(tgBoundByMaster.get(cleanMasterId) || {}),
        });
        return;
      }

      const updatesJson = (await updatesResp.json()) as {
        ok?: boolean;
        description?: string;
        result?: TelegramUpdate[];
      };

      if (!updatesResp.ok || !updatesJson.ok) {
        res.json({
          bound: false,
          error: updatesJson.description || `Telegram API ${updatesResp.status}`,
        });
        return;
      }

      const updates = Array.isArray(updatesJson.result) ? updatesJson.result : [];
      for (const upd of updates) {
        if (typeof upd.update_id === 'number' && upd.update_id >= tgLastUpdateOffset) {
          tgLastUpdateOffset = upd.update_id + 1;
        }
        await processTelegramUpdate(upd, botToken);
      }

      const matched = tgBoundByMaster.get(cleanMasterId);
      if (matched) {
        res.json({ bound: true, ...matched });
        return;
      }
      res.json({ bound: false });
    } catch (err) {
      res.status(502).json({
        bound: false,
        error: err instanceof Error ? err.message : 'Ошибка опроса Telegram API',
      });
    }
  });

  app.post('/api/telegram/enable-polling', async (req: Request, res: Response) => {
    const botToken = getTelegramBotToken();
    if (!botToken) {
      res.status(503).json({ error: 'TELEGRAM_BOT_TOKEN не задан на сервере.' });
      return;
    }
    const { masterId } = (req.body || {}) as { masterId?: string };
    const cleanMasterId = String(masterId || '').trim();

    try {
      const delResp = await fetch(`https://api.telegram.org/bot${botToken}/deleteWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ drop_pending_updates: false }),
      });
      const delJson = (await delResp.json()) as { ok?: boolean; description?: string };
      if (!delResp.ok || !delJson.ok) {
        res.status(502).json({ error: delJson.description || 'Не удалось отключить внешний webhook' });
        return;
      }

      let boundEntry: TelegramBoundEntry | undefined;
      if (cleanMasterId) {
        const updatesResp = await fetch(
          `https://api.telegram.org/bot${botToken}/getUpdates?offset=${tgLastUpdateOffset}&limit=25&timeout=0`
        );
        const updatesJson = (await updatesResp.json()) as { ok?: boolean; result?: TelegramUpdate[] };
        if (updatesResp.ok && updatesJson.ok && Array.isArray(updatesJson.result)) {
          for (const upd of updatesJson.result) {
            if (typeof upd.update_id === 'number' && upd.update_id >= tgLastUpdateOffset) {
              tgLastUpdateOffset = upd.update_id + 1;
            }
            await processTelegramUpdate(upd, botToken);
          }
        }
        boundEntry = tgBoundByMaster.get(cleanMasterId);
      }

      res.json({
        ok: true,
        bound: Boolean(boundEntry),
        ...(boundEntry || {}),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Ошибка переключения режима бота',
      });
    }
  });

  app.post('/api/telegram/setup-webhook', async (_req: Request, res: Response) => {
    const botToken = getTelegramBotToken();
    if (!botToken) {
      res.status(503).json({ error: 'TELEGRAM_BOT_TOKEN не задан на сервере.' });
      return;
    }
    const baseUrl = getAppBaseUrl();
    if (!baseUrl.startsWith('https://')) {
      res.status(400).json({
        error: 'Для регистрации webhook нужен публичный HTTPS APP_URL (сейчас используется локальный HTTP; вместо webhook работает авто-опрос привязки).',
      });
      return;
    }

    const webhookUrl = `${baseUrl}/api/telegram/webhook`;
    const secretToken = getTelegramWebhookSecret(botToken);
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: secretToken,
        allowed_updates: ['message'],
      }),
    });
    const json = (await resp.json()) as { ok?: boolean; description?: string };
    if (!resp.ok || !json.ok) {
      res.status(502).json({ error: json.description || 'Не удалось зарегистрировать webhook в Telegram' });
      return;
    }
    res.json({ ok: true, webhookUrl });
  });

  app.post('/api/telegram/webhook', async (req: Request, res: Response) => {
    const botToken = getTelegramBotToken();
    if (!botToken) {
      res.status(503).json({ error: 'TELEGRAM_BOT_TOKEN not configured' });
      return;
    }
    const expectedSecret = getTelegramWebhookSecret(botToken);
    const providedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!providedSecret || !timingSafeStringEqual(providedSecret, expectedSecret)) {
      res.status(401).json({ error: 'Unauthorized Telegram webhook request' });
      return;
    }

    const update = req.body as TelegramUpdate;
    if (update && typeof update === 'object') {
      await processTelegramUpdate(update, botToken);
    }
    res.json({ ok: true });
  });

  app.post('/api/telegram/test-message', async (req: Request, res: Response) => {
    const { chatId, masterName } = req.body as { chatId?: string; masterName?: string };
    const cleanChatId = String(chatId || '').trim();
    if (!/^-?\d{5,20}$/.test(cleanChatId)) {
      res.status(400).json({
        error: 'Некорректный Chat ID. Укажите числовой Telegram Chat ID (например, 492817401).',
      });
      return;
    }

    const botToken = getTelegramBotToken();
    if (!botToken) {
      res.status(503).json({
        error: 'Невозможно отправить тест: серверный секрет TELEGRAM_BOT_TOKEN не задан в Settings -> Secrets.',
      });
      return;
    }

    const label = typeof masterName === 'string' && masterName.trim() ? escapeHtml(masterName.trim()) : 'Мастер';
    const result = await sendTelegramMessage(
      botToken,
      cleanChatId,
      `🔔 <b>Тестовое уведомление «СантехБиржа»</b>\nПолучатель: ${label}\nКанал уведомлений о новых и срочных заказах работает исправно.`
    );
    if (!result.ok) {
      res.status(400).json({
        error: `Telegram отклонил отправку: ${result.error || 'проверьте Chat ID и убедитесь, что вы нажали /start в боте'}.`,
      });
      return;
    }
    res.json({ ok: true });
  });

  // 4. Server-side Google Maps Geocoding API Proxy (prevents CF1 CORS block & protects quota with 12h cache)
  interface CachedGeocodeEntry {
    lat: number;
    lng: number;
    formattedAddress?: string;
    precision: 'street' | 'city';
    cachedAt: number;
  }
  const geocodeCache = new Map<string, CachedGeocodeEntry>();
  const GEOCODE_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

  async function queryGoogleGeocodingRest(
    query: string,
    apiKey: string,
    refererOrigin: string
  ): Promise<
    | { ok: true; lat: number; lng: number; formattedAddress?: string }
    | { ok: false; quotaExceeded?: boolean; notFound?: boolean; error: string }
  > {
    const commonHeaders: Record<string, string> = {
      Referer: `${refererOrigin.replace(/\/$/, '')}/`,
    };

    try {
      const v4Url = `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(query)}?languageCode=ru&regionCode=RU`;
      const v4Res = await fetch(v4Url, {
        method: 'GET',
        headers: {
          ...commonHeaders,
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': 'results.location,results.formattedAddress,results.granularity',
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
        },
        signal: AbortSignal.timeout(6000),
      });
      const v4Json = (await v4Res.json().catch(() => ({}))) as {
        results?: Array<{
          location?: { latitude?: number; longitude?: number };
          formattedAddress?: string;
        }>;
        error?: { message?: string; status?: string };
      };

      if (isQuotaExceededPayload(v4Res.status, v4Json)) {
        return {
          ok: false,
          quotaExceeded: true,
          error: v4Json.error?.message || 'Google Maps Geocoding quota exceeded',
        };
      }

      if (v4Res.ok) {
        const first = v4Json.results?.[0];
        if (
          first?.location &&
          typeof first.location.latitude === 'number' &&
          typeof first.location.longitude === 'number'
        ) {
          return {
            ok: true,
            lat: first.location.latitude,
            lng: first.location.longitude,
            formattedAddress: first.formattedAddress,
          };
        }
        return { ok: false, notFound: true, error: 'ZERO_RESULTS' };
      }

      // Fallback to Geocoding REST v3 if v4 is not enabled on the project/key
      const v3Url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&language=ru&region=ru&key=${encodeURIComponent(apiKey)}`;
      const v3Res = await fetch(v3Url, {
        method: 'GET',
        headers: commonHeaders,
        signal: AbortSignal.timeout(6000),
      });
      const v3Json = (await v3Res.json().catch(() => ({}))) as {
        status?: string;
        error_message?: string;
        results?: Array<{
          formatted_address?: string;
          geometry?: { location?: { lat?: number; lng?: number } };
        }>;
      };

      if (isQuotaExceededPayload(v3Res.status, v3Json)) {
        return {
          ok: false,
          quotaExceeded: true,
          error: v3Json.error_message || 'Google Maps Geocoding quota exceeded',
        };
      }

      if (v3Json.status === 'ZERO_RESULTS') {
        return { ok: false, notFound: true, error: 'ZERO_RESULTS' };
      }

      const v3First = v3Json.results?.[0];
      if (
        v3Res.ok &&
        v3Json.status === 'OK' &&
        v3First?.geometry?.location &&
        typeof v3First.geometry.location.lat === 'number' &&
        typeof v3First.geometry.location.lng === 'number'
      ) {
        return {
          ok: true,
          lat: v3First.geometry.location.lat,
          lng: v3First.geometry.location.lng,
          formattedAddress: v3First.formatted_address,
        };
      }

      return {
        ok: false,
        error: v3Json.error_message || v4Json.error?.message || `Geocoding status: ${v3Json.status || v4Res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Geocoding network error',
      };
    }
  }

  app.get('/api/maps/client-config', (_req: Request, res: Response) => {
    const publicMapsKey = (process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
    res.json({ mapsApiKey: publicMapsKey });
  });

  app.post('/api/maps/geocode-orders', async (req: Request, res: Response) => {
    const apiKey = (
      process.env.VITE_GOOGLE_MAPS_API_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      ''
    ).trim();

    if (!apiKey) {
      res.status(503).json({
        error: { status: 'NOT_CONFIGURED', message: 'Google Maps API key is not configured.' },
      });
      return;
    }

    const body = (req.body || {}) as {
      items?: Array<{ key?: string; city?: string; district?: string; street?: string }>;
      cities?: string[];
    };
    const rawItems = Array.isArray(body.items) ? body.items.slice(0, 25) : [];
    const rawCities = Array.isArray(body.cities) ? body.cities.slice(0, 10) : [];
    const now = Date.now();
    const refererOrigin = resolveRequestOrigin(req);

    const locations: Record<
      string,
      { lat: number; lng: number; precision: 'street' | 'city'; formattedAddress?: string }
    > = {};
    const cityCenters: Record<string, { lat: number; lng: number; formattedAddress?: string }> = {};
    let lastError: string | null = null;

    const getCached = (cacheKey: string): CachedGeocodeEntry | null => {
      const hit = geocodeCache.get(cacheKey);
      if (!hit) return null;
      if (now - hit.cachedAt > GEOCODE_CACHE_TTL_MS) {
        geocodeCache.delete(cacheKey);
        return null;
      }
      return hit;
    };

    const setCached = (cacheKey: string, entry: CachedGeocodeEntry) => {
      if (geocodeCache.size >= 500) {
        const oldestKey = geocodeCache.keys().next().value;
        if (oldestKey) geocodeCache.delete(oldestKey);
      }
      geocodeCache.set(cacheKey, entry);
    };

    const ensureCityCenter = async (cleanCity: string): Promise<CachedGeocodeEntry | null> => {
      const cityKey = `city:${cleanCity.toLowerCase().replace(/ё/g, 'е')}`;
      let cityEntry = getCached(cityKey);
      if (!cityEntry) {
        const cityQuery = buildCityGeocodeQuery(cleanCity);
        const cityRes = await queryGoogleGeocodingRest(cityQuery, apiKey, refererOrigin);
        if (!cityRes.ok && cityRes.quotaExceeded) {
          throw new Error('QUOTA_EXCEEDED:' + cityRes.error);
        }
        if (cityRes.ok) {
          cityEntry = {
            lat: cityRes.lat,
            lng: cityRes.lng,
            formattedAddress: cityRes.formattedAddress,
            precision: 'city',
            cachedAt: now,
          };
          setCached(cityKey, cityEntry);
        } else if (!cityRes.notFound) {
          lastError = cityRes.error;
        }
      }
      if (cityEntry && !cityCenters[cleanCity]) {
        cityCenters[cleanCity] = {
          lat: cityEntry.lat,
          lng: cityEntry.lng,
          formattedAddress: cityEntry.formattedAddress,
        };
      }
      return cityEntry;
    };

    try {
      for (const rawCity of rawCities) {
        const cleanCity = normalizeCity(rawCity);
        if (!cleanCity || cityCenters[cleanCity]) continue;
        await ensureCityCenter(cleanCity);
      }

      for (const raw of rawItems) {
        const cleanCity = normalizeCity(raw?.city);
        const itemKey =
          typeof raw?.key === 'string' && raw.key.trim()
            ? raw.key.trim()
            : buildOrderGeocodeCacheKey({
                city: cleanCity,
                district: raw?.district || '',
                street: raw?.street || '',
              });

        if (locations[itemKey]) continue;

        const streetQuery = buildOrderGeocodeQuery({
          city: cleanCity,
          district: raw?.district || '',
          street: raw?.street || '',
        });

        const cachedStreet = getCached(`addr:${itemKey}`);
        if (cachedStreet) {
          locations[itemKey] = {
            lat: cachedStreet.lat,
            lng: cachedStreet.lng,
            precision: cachedStreet.precision,
            formattedAddress: cachedStreet.formattedAddress,
          };
        } else {
          const streetRes = await queryGoogleGeocodingRest(streetQuery, apiKey, refererOrigin);
          if (!streetRes.ok && streetRes.quotaExceeded) {
            res.status(429).json({
              error: { status: 'RESOURCE_EXHAUSTED', message: streetRes.error },
            });
            return;
          }
          if (streetRes.ok) {
            const entry: CachedGeocodeEntry = {
              lat: streetRes.lat,
              lng: streetRes.lng,
              formattedAddress: streetRes.formattedAddress,
              precision: 'street',
              cachedAt: now,
            };
            setCached(`addr:${itemKey}`, entry);
            locations[itemKey] = {
              lat: entry.lat,
              lng: entry.lng,
              precision: 'street',
              formattedAddress: entry.formattedAddress,
            };
          } else {
            if (!streetRes.notFound) {
              lastError = streetRes.error;
            }
            const cityEntry = await ensureCityCenter(cleanCity);
            if (cityEntry) {
              setCached(`addr:${itemKey}`, cityEntry);
              locations[itemKey] = {
                lat: cityEntry.lat,
                lng: cityEntry.lng,
                precision: 'city',
                formattedAddress: cityEntry.formattedAddress,
              };
            }
          }
        }

        if (!cityCenters[cleanCity]) {
          await ensureCityCenter(cleanCity);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('QUOTA_EXCEEDED:')) {
        res.status(429).json({
          error: {
            status: 'RESOURCE_EXHAUSTED',
            message: msg.slice('QUOTA_EXCEEDED:'.length) || 'Google Maps Geocoding quota exceeded',
          },
        });
        return;
      }
      throw err;
    }

    res.json({
      ok: true,
      locations,
      cityCenters,
      warning: Object.keys(locations).length === 0 && rawItems.length > 0 ? lastError : undefined,
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error('Unhandled server route error:', err);
    if (res.headersSent) return;
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Внутренняя ошибка сервера',
    });
  });

  app.get('/sw.js', (_req: Request, res: Response) => {
    const prodPath = path.resolve(__dirname, 'dist', 'sw.js');
    const devPath = path.resolve(__dirname, 'public', 'sw.js');
    const targetPath =
      process.env.NODE_ENV === 'production' && fs.existsSync(prodPath) ? prodPath : devPath;
    if (!fs.existsSync(targetPath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(targetPath);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`СантехБиржа server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
