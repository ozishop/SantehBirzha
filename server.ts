import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { createClient } from '@supabase/supabase-js';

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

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
