import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createClient } from '@supabase/supabase-js';
import { registerServerSupabaseRoutes } from './serverSupabase.ts';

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

function cleanupExpiredStates(): void {
  const now = Date.now();
  for (const [key, val] of oauthStates.entries()) {
    if (val.expiresAt < now) {
      oauthStates.delete(key);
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

async function persistTelegramBindingToSupabase(
  masterId: string,
  chatId: string,
  username: string | undefined
): Promise<void> {
  const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceRoleKey) return;
  try {
    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    await adminClient
      .from('profiles')
      .update({
        telegram_chat_id: chatId,
        telegram_username: username ?? null,
        telegram_notifications_enabled: true,
      })
      .eq('id', masterId);
  } catch {
    // Non-fatal if profile is demo-only or local
  }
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

  await persistTelegramBindingToSupabase(targetMasterId, chatId, username);

  const label = targetMasterName ? `«${escapeHtml(targetMasterName)}»` : `ID ${escapeHtml(targetMasterId)}`;
  await sendTelegramMessage(
    botToken,
    chatId,
    `✅ Профиль мастера ${label} успешно привязан к <b>СантехБирже</b>!\n<b>Chat ID:</b> <code>${escapeHtml(chatId)}</code>\n\nТеперь вы будете получать мгновенные уведомления о новых и срочных заказах. Вернитесь в приложение.`
  );
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  registerServerSupabaseRoutes(app, {
    onOrderCreatedNotifyTelegram: async (order, masters) => {
      const botToken = getTelegramBotToken();
      if (!botToken) return;
      const recipients = masters.filter(
        (m) =>
          m.telegram_notifications_enabled &&
          Boolean(m.telegram_chat_id) &&
          !m.is_blocked &&
          m.id !== order.creatorMasterId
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

  // 1. Avito OAuth 2.0 URL Generator (Third-party popup flow)
  app.get('/api/avito/auth/url', (req: Request, res: Response) => {
    cleanupExpiredStates();
    const masterId = String(req.query.masterId || '').trim();
    if (!masterId) {
      res.status(400).json({ error: 'Не указан идентификатор мастера' });
      return;
    }

    const clientId = (process.env.AVITO_CLIENT_ID || '').trim();
    const clientSecret = (process.env.AVITO_CLIENT_SECRET || '').trim();
    const redirectUri = `${getAppBaseUrl()}/auth/avito/callback`;

    if (!clientId || !clientSecret) {
      res.json({
        configured: false,
        redirectUri,
        message: 'Для OAuth-подключения к Авито задайте AVITO_CLIENT_ID и AVITO_CLIENT_SECRET в настройках секретов.',
      });
      return;
    }

    const state = crypto.randomBytes(24).toString('hex');
    oauthStates.set(state, { masterId, expiresAt: Date.now() + 10 * 60 * 1000 });

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      scope: 'messenger:read,messenger:write,user:read',
      redirect_uri: redirectUri,
      state,
    });

    res.json({
      configured: true,
      redirectUri,
      url: `https://avito.ru/oauth?${params.toString()}`,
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

    const stateRecord = oauthStates.get(state);
    oauthStates.delete(state);
    if (!code || !stateRecord || stateRecord.expiresAt < Date.now()) {
      res.status(400).send('<!doctype html><html lang="ru"><body><p>Некорректный или устаревший state авторизации Авито.</p></body></html>');
      return;
    }

    const clientId = (process.env.AVITO_CLIENT_ID || '').trim();
    const clientSecret = (process.env.AVITO_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      res.status(500).send('<!doctype html><html lang="ru"><body><p>Серверные переменные AVITO_CLIENT_ID / AVITO_CLIENT_SECRET не настроены.</p></body></html>');
      return;
    }

    try {
      const redirectUri = `${getAppBaseUrl()}/auth/avito/callback`;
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
      };

      let avitoUserId = 'avito-connected';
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

      const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
      const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
      if (supabaseUrl && serviceRoleKey) {
        const adminClient = createClient(supabaseUrl, serviceRoleKey);
        const expiresAt = new Date(Date.now() + (tokenJson.expires_in ?? 86400) * 1000).toISOString();
        await adminClient.from('master_integrations').upsert(
          {
            master_id: stateRecord.masterId,
            avito_user_id: avitoUserId,
            access_token: tokenJson.access_token,
            refresh_token: tokenJson.refresh_token ?? null,
            token_expires_at: expiresAt,
            is_active: true,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'master_id' }
        );
      }

      const payloadJson = JSON.stringify({
        type: 'AVITO_OAUTH_SUCCESS',
        masterId: stateRecord.masterId,
        avitoUserId,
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Ты диспетчер закрытой биржи сантехников «СантехБиржа». Извлеки из диалога Авито строго структурированный JSON: сопоставь проблему с ID позиций из единого прайс-листа, посчитай сумму по прайсу, раздели район/улицу (без номера квартиры для публичной карточки) и полный адрес с квартирой и телефоном (для скрытого поля), составь краткое деловое описание задачи без воды на русском языке и определи срочность (true при словах течет, потоп, срочно, авария, прорвало, капает сильно).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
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

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'ИИ-парсер вернул пустой ответ.' });
        return;
      }

      const parsed = JSON.parse(rawText) as {
        matched_price_items?: string[];
        calculated_price?: number;
        district_street?: string;
        full_address_phone?: string;
        problem_summary?: string;
        is_urgent?: boolean;
      };

      const validIdSet = new Set(activePrices.map((p) => p.id));
      const matchedIds = Array.isArray(parsed.matched_price_items)
        ? parsed.matched_price_items.filter((id) => validIdSet.has(id))
        : [];
      const effectiveIds = matchedIds.length > 0 ? matchedIds : [activePrices[0].id];
      const floorSum = activePrices
        .filter((p) => effectiveIds.includes(p.id))
        .reduce((sum, p) => sum + p.basePrice, 0);

      res.json({
        matched_price_items: effectiveIds,
        calculated_price: Math.max(floorSum, Math.round(Number(parsed.calculated_price) || 0)),
        district_street: String(parsed.district_street || 'Район уточняется').trim(),
        full_address_phone: String(parsed.full_address_phone || 'Адрес и телефон уточняются').trim(),
        problem_summary: String(parsed.problem_summary || 'Заявка с Авито').trim(),
        is_urgent: Boolean(parsed.is_urgent),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка ИИ-парсинга заявки';
      res.status(500).json({ error: message });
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
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
        { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`СантехБиржа server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
