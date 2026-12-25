// Supabase Edge Function (Deno / TypeScript)
// Bridges Avito Messenger API webhooks -> Supabase (`master_integrations`, `price_list`, `orders`)
// -> Gemini AI Structured Outputs (`gemini-4-hydrogen` with `gemini-3.1-flash-lite` fallback)
// and optional direct Telegram alerts / Avito auto-reply.

import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface AvitoWebhookPayload {
  payload?: {
    type?: string;
    value?: {
      id?: string;
      chat_id?: string;
      user_id?: number | string;
      author_id?: number | string;
      direction?: string;
      type?: string;
      content?: { text?: string; link?: { text?: string } };
      created?: number;
    };
  };
  recent_messages?: Array<{ sender: 'client' | 'master'; text: string }>;
}

interface PriceListRow {
  id: string;
  title: string;
  category: string;
  base_price: number;
  is_active: boolean;
}

interface GeminiParsedOrder {
  city?: string;
  matched_price_items: string[];
  calculated_price: number;
  district_street: string;
  full_address_phone: string;
  client_phone?: string;
  client_name?: string;
  problem_summary: string;
  is_urgent: boolean;
}

interface MasterIntegrationRow {
  id: string;
  master_id: string;
  avito_user_id: string | null;
  access_token: string | null;
  refresh_token: string | null;
  token_expires_at: string | null;
  mode: 'manual_phrase' | 'auto_busy' | 'off';
  trigger_phrase: string;
  auto_reply_text: string;
  is_active: boolean;
  updated_at?: string;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-avito-webhook-secret, x-webhook-secret',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function matchesTriggerPhrase(text: string, csv: string): boolean {
  const clean = text.trim().toLowerCase();
  if (!clean) return false;
  const phrases = csv
    .split(',')
    .map((p: string) => p.trim().toLowerCase())
    .filter((p: string) => p.length > 0);
  const list = phrases.length > 0 ? phrases : ['передам напарнику', '#биржа'];
  return list.some((phrase: string) => clean.includes(phrase));
}

function extractPhoneFromAddress(fullAddressPhone: string): string {
  const match = fullAddressPhone.match(/(\+?\d[\d\s\-()]{8,}\d)/);
  return match ? match[1].trim() : '';
}

async function refreshAvitoAccessToken(
  supabase: SupabaseClient,
  integration: MasterIntegrationRow
): Promise<string | null> {
  const clientId = (Deno.env.get('AVITO_CLIENT_ID') || '').trim();
  const clientSecret = (Deno.env.get('AVITO_CLIENT_SECRET') || '').trim();
  if (!clientId || !clientSecret || !integration.refresh_token) {
    return integration.access_token;
  }

  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: integration.refresh_token,
    });
    const res = await fetch('https://api.avito.ru/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) return integration.access_token;

    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) return integration.access_token;

    const expiresAt = new Date(Date.now() + (json.expires_in ?? 86400) * 1000).toISOString();
    await supabase
      .from('master_integrations')
      .update({
        access_token: json.access_token,
        refresh_token: json.refresh_token ?? integration.refresh_token,
        token_expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', integration.id);

    return json.access_token;
  } catch {
    return integration.access_token;
  }
}

async function callGeminiWithFallback(
  geminiApiKey: string,
  priceContext: string,
  transcriptLines: string[]
): Promise<{ ok: true; parsed: GeminiParsedOrder } | { ok: false; status: number; error: string }> {
  const candidates: Array<{ model: string; thinkingLevel: 'LOW' | 'MINIMAL' }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: 'LOW' },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: 'MINIMAL' },
  ];

  let lastStatus = 502;
  let lastError = 'Gemini request failed';

  for (const candidate of candidates) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${candidate.model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [
                {
                  text: 'Ты диспетчер закрытой биржи сантехников «СантехБиржа». Верни строго структурированный JSON на русском языке: сопоставь проблему с ID позиций из прайс-листа, посчитай сумму по прайсу, раздели открытый район/улицу (без квартиры и телефона) и скрытый полный адрес с квартирой и телефоном, отдельно извлеки телефон (client_phone) и имя клиента (client_name), опиши задачу кратко и без воды, определи срочность (true при течи, потопе, прорыве, аварии, «срочно»).',
                },
              ],
            },
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `Единый прайс-лист:\n${priceContext}\n\nПереписка Авито:\n${transcriptLines.join('\n')}`,
                  },
                ],
              },
            ],
            generationConfig: {
              thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
              responseMimeType: 'application/json',
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  city: { type: 'STRING' },
                  matched_price_items: {
                    type: 'ARRAY',
                    items: { type: 'STRING' },
                  },
                  calculated_price: { type: 'NUMBER' },
                  district_street: { type: 'STRING' },
                  full_address_phone: { type: 'STRING' },
                  client_phone: { type: 'STRING' },
                  client_name: { type: 'STRING' },
                  problem_summary: { type: 'STRING' },
                  is_urgent: { type: 'BOOLEAN' },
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
          }),
        }
      );

      if (!resp.ok) {
        lastStatus = resp.status;
        lastError = await resp.text();
        if (resp.status === 401 || resp.status === 403) {
          return { ok: false, status: 502, error: `Gemini error (${resp.status}): ${lastError}` };
        }
        continue;
      }

      const geminiJson = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawJsonText = geminiJson.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      if (!rawJsonText) {
        lastStatus = 502;
        lastError = 'Empty Gemini structured response';
        continue;
      }

      return { ok: true, parsed: JSON.parse(rawJsonText) as GeminiParsedOrder };
    } catch (err) {
      lastStatus = 502;
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return { ok: false, status: lastStatus === 429 || lastStatus === 503 ? lastStatus : 502, error: lastError };
}

const TRUSTED_APP_ORIGIN_RE =
  /^https:\/\/ais-(dev|pre)-dlrbsiwo2fahbu3mnqngfh-153578799505\.us-west1\.run\.app$/;

async function verifySignedReturnOrigin(state: string | null, webhookSecret: string): Promise<string | null> {
  if (!state) return null;
  const parts = state.trim().split('.');
  if (parts.length !== 3) return null;
  const [payloadB64, , sigWh] = parts;
  if (!payloadB64) return null;
  try {
    const padded = payloadB64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((payloadB64.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { o?: string; exp?: number };
    const origin = typeof parsed.o === 'string' ? parsed.o.trim().replace(/\/$/, '') : '';
    if (!origin) return null;
    const url = new URL(origin);
    const isHttps = url.protocol === 'https:';
    const isLocal = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if (!isHttps && !isLocal) return null;
    if (typeof parsed.exp === 'number' && parsed.exp < Date.now()) return null;

    if (TRUSTED_APP_ORIGIN_RE.test(origin)) {
      return origin;
    }

    if (!webhookSecret || !sigWh) return null;
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(webhookSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(origin));
    const expectedSigWh = Array.from(new Uint8Array(mac))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 24);
    return constantTimeEquals(sigWh, expectedSigWh) ? origin : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method === 'GET') {
    const reqUrl = new URL(req.url);
    const code = reqUrl.searchParams.get('code');
    const state = reqUrl.searchParams.get('state');
    const oauthErr = reqUrl.searchParams.get('error');
    const webhookSecret = (
      Deno.env.get('AVITO_WEBHOOK_SECRET') ||
      Deno.env.get('WEBHOOK_SECRET') ||
      ''
    ).trim();
    const envAppUrl = (Deno.env.get('APP_URL') || '').trim().replace(/\/$/, '');
    if (code || oauthErr) {
      const signedOrigin = await verifySignedReturnOrigin(state, webhookSecret);
      const targetBase = signedOrigin || envAppUrl;
      if (targetBase) {
        const target = new URL(`${targetBase}/auth/avito/callback`);
        if (code) target.searchParams.set('code', code);
        if (state) target.searchParams.set('state', state);
        if (oauthErr) target.searchParams.set('error', oauthErr);
        return Response.redirect(target.toString(), 302);
      }
      return new Response(
        '<!doctype html><html lang="ru"><head><meta charset="utf-8" /><title>Требуется APP_URL</title></head><body style="font-family:sans-serif;padding:24px;line-height:1.5;"><h2>Авторизация Авито получена, но не удалось определить адрес приложения</h2><p>Укажите секрет <code>APP_URL</code> (или проверьте совпадение <code>AVITO_WEBHOOK_SECRET</code>) в Supabase Edge Function Secrets для функции <code>avito-webhook-handler</code>.</p></body></html>',
        { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
    return jsonResponse({ ok: true, service: 'avito-webhook-handler' });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const reqUrl = new URL(req.url);
  const expectedSecret = (
    Deno.env.get('AVITO_WEBHOOK_SECRET') ||
    Deno.env.get('WEBHOOK_SECRET') ||
    ''
  ).trim();

  if (!expectedSecret) {
    return jsonResponse(
      { error: 'AVITO_WEBHOOK_SECRET or WEBHOOK_SECRET is not configured in Supabase Edge Function Secrets' },
      500
    );
  }

  // Real Avito Messenger webhooks do not send custom HTTP headers, so accept ?secret= / ?token= in URL as well
  const providedSecret = (
    reqUrl.searchParams.get('secret') ||
    reqUrl.searchParams.get('token') ||
    req.headers.get('x-avito-webhook-secret') ||
    req.headers.get('x-webhook-secret') ||
    ''
  ).trim();

  if (!constantTimeEquals(providedSecret, expectedSecret)) {
    return jsonResponse({ error: 'Unauthorized webhook caller' }, 401);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const geminiApiKey = Deno.env.get('GEMINI_API_KEY');

  if (!supabaseUrl || !serviceRoleKey || !geminiApiKey) {
    return jsonResponse({ error: 'Missing required server environment secrets (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY)' }, 500);
  }

  let body: AvitoWebhookPayload;
  try {
    const rawText = await req.text();
    if (!rawText.trim()) {
      return jsonResponse({ ok: true, skipped: 'empty_ping_body' });
    }
    body = JSON.parse(rawText) as AvitoWebhookPayload;
  } catch {
    return jsonResponse({ ok: true, skipped: 'non_json_ping' });
  }

  const eventType = String(body.payload?.type ?? '').trim().toLowerCase();
  if (eventType && eventType !== 'message') {
    return jsonResponse({ ok: true, skipped: `unsupported_event:${eventType}` });
  }

  const msgValue = body.payload?.value;
  if (!msgValue?.user_id || !msgValue?.chat_id) {
    return jsonResponse({ ok: true, skipped: 'invalid_or_ping_payload' });
  }

  const msgType = String(msgValue.type ?? '').trim().toLowerCase();
  const authorId = msgValue.author_id !== undefined && msgValue.author_id !== null ? String(msgValue.author_id).trim() : '';
  if (msgType === 'system' || authorId === '0') {
    return jsonResponse({ ok: true, skipped: 'system_message' });
  }

  const avitoUserId = String(msgValue.user_id).trim();
  const chatId = String(msgValue.chat_id).trim();
  const messageText = String(msgValue.content?.text ?? msgValue.content?.link?.text ?? '').trim();
  const direction = String(msgValue.direction ?? '').trim().toLowerCase();
  const isOutgoingFromMaster = (Boolean(authorId) && authorId === avitoUserId) || direction === 'out';

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // 1. Check active master integration(s) for this Avito user (safe even if multiple masters share avito_user_id)
  const { data: integrationRows, error: intError } = await supabase
    .from('master_integrations')
    .select('id, master_id, avito_user_id, access_token, refresh_token, token_expires_at, mode, trigger_phrase, auto_reply_text, is_active, updated_at')
    .eq('avito_user_id', avitoUserId)
    .eq('is_active', true)
    .order('updated_at', { ascending: false })
    .limit(10);

  let candidates = (integrationRows ?? []) as MasterIntegrationRow[];

  // Fallback: if OAuth stored 'avito-connected' instead of numeric ID, probe matching active token
  if (!intError && candidates.length === 0) {
    const { data: placeholderRows } = await supabase
      .from('master_integrations')
      .select('id, master_id, avito_user_id, access_token, refresh_token, token_expires_at, mode, trigger_phrase, auto_reply_text, is_active, updated_at')
      .eq('avito_user_id', 'avito-connected')
      .eq('is_active', true)
      .not('access_token', 'is', null)
      .order('updated_at', { ascending: false })
      .limit(5);

    for (const row of (placeholderRows ?? []) as MasterIntegrationRow[]) {
      if (!row.access_token) continue;
      try {
        const probe = await fetch(
          `https://api.avito.ru/messenger/v3/accounts/${encodeURIComponent(avitoUserId)}/chats/${encodeURIComponent(chatId)}/messages/?limit=1`,
          { headers: { Authorization: `Bearer ${row.access_token}` } }
        );
        if (probe.ok) {
          await supabase
            .from('master_integrations')
            .update({ avito_user_id: avitoUserId, updated_at: new Date().toISOString() })
            .eq('id', row.id);
          candidates.push({ ...row, avito_user_id: avitoUserId });
          break;
        }
      } catch {
        // Ignore probe failure
      }
    }
  }

  const activeCandidates = candidates.filter((c) => c.mode !== 'off');
  if (intError || activeCandidates.length === 0) {
    return jsonResponse({
      ok: true,
      skipped: 'integration_inactive_or_not_found',
      avitoUserId,
      error: intError?.message,
    });
  }

  // 2. Evaluate trigger conditions across candidate integrations
  const matchingCandidates = activeCandidates.filter((c) => {
    if (c.mode === 'manual_phrase') {
      return isOutgoingFromMaster && matchesTriggerPhrase(messageText, c.trigger_phrase);
    }
    if (c.mode === 'auto_busy') {
      return !isOutgoingFromMaster;
    }
    return false;
  });

  if (matchingCandidates.length === 0) {
    const hasManual = activeCandidates.some((c) => c.mode === 'manual_phrase');
    const hasAutoBusy = activeCandidates.some((c) => c.mode === 'auto_busy');
    const reason =
      hasManual && !hasAutoBusy
        ? 'trigger_phrase_not_matched'
        : hasAutoBusy && !hasManual && isOutgoingFromMaster
        ? 'outgoing_message_ignored_in_auto_busy'
        : 'trigger_phrase_not_matched';
    return jsonResponse({ ok: true, skipped: reason });
  }

  matchingCandidates.sort((a, b) => {
    const tokenDiff = Number(Boolean(b.access_token)) - Number(Boolean(a.access_token));
    if (tokenDiff !== 0) return tokenDiff;
    const tA = a.updated_at ? Date.parse(a.updated_at) || 0 : 0;
    const tB = b.updated_at ? Date.parse(b.updated_at) || 0 : 0;
    return tB - tA;
  });

  const integration = matchingCandidates[0];

  // Prevent duplicate order creation for the same Avito chat
  const { data: existingOrder } = await supabase
    .from('orders')
    .select('id')
    .eq('avito_chat_id', chatId)
    .neq('status', 'cancelled')
    .limit(1)
    .maybeSingle();

  if (existingOrder?.id) {
    return jsonResponse({ ok: true, skipped: 'order_already_created_for_chat', orderId: existingOrder.id });
  }

  // 3. Ensure valid Avito access_token & fetch last 10 messages from Avito Messenger API
  let activeAccessToken = integration.access_token;
  if (activeAccessToken && integration.token_expires_at) {
    const expMs = Date.parse(integration.token_expires_at);
    if (Number.isFinite(expMs) && expMs - Date.now() < 120_000) {
      activeAccessToken = await refreshAvitoAccessToken(supabase, integration);
    }
  }

  let transcriptLines: string[] = [];
  if (activeAccessToken) {
    const fetchAvitoHistory = async (token: string) =>
      fetch(
        `https://api.avito.ru/messenger/v3/accounts/${encodeURIComponent(avitoUserId)}/chats/${encodeURIComponent(chatId)}/messages/?limit=10`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

    try {
      let avitoRes = await fetchAvitoHistory(activeAccessToken);
      if (avitoRes.status === 401 && integration.refresh_token) {
        const refreshed = await refreshAvitoAccessToken(supabase, integration);
        if (refreshed && refreshed !== activeAccessToken) {
          activeAccessToken = refreshed;
          avitoRes = await fetchAvitoHistory(activeAccessToken);
        }
      }

      if (avitoRes.ok) {
        const avitoData = (await avitoRes.json()) as {
          messages?: Array<{ created?: number; author_id?: number | string; content?: { text?: string; link?: { text?: string } } }>;
        };
        const rawMsgs = Array.isArray(avitoData.messages)
          ? [...avitoData.messages].sort((a, b) => Number(a.created ?? 0) - Number(b.created ?? 0)).slice(-10)
          : [];
        transcriptLines = rawMsgs
          .map((m) => {
            const roleLabel = String(m.author_id) === avitoUserId ? 'Мастер' : 'Клиент';
            const txt = String(m.content?.text ?? m.content?.link?.text ?? '').trim();
            if (!txt || txt.toLowerCase().includes('подписку с api мессенджера')) return '';
            return `${roleLabel}: ${txt}`;
          })
          .filter(Boolean);
      }
    } catch {
      // Fallback to payload transcript below
    }
  }

  if (messageText.toLowerCase().includes('подписку с api мессенджера') && transcriptLines.length === 0) {
    return jsonResponse({ ok: true, skipped: 'avito_messenger_subscription_required' });
  }

  if (transcriptLines.length === 0 && Array.isArray(body.recent_messages)) {
    transcriptLines = body.recent_messages
      .slice(-10)
      .map((m) => `${m.sender === 'master' ? 'Мастер' : 'Клиент'}: ${String(m.text ?? '').trim()}`)
      .filter((line) => !line.endsWith(':'));
  }
  if (transcriptLines.length === 0 && messageText) {
    transcriptLines = [`${isOutgoingFromMaster ? 'Мастер' : 'Клиент'}: ${messageText}`];
  }
  if (transcriptLines.length === 0) {
    return jsonResponse({ ok: true, skipped: 'empty_message_content' });
  }

  // 4. Fetch current Unified Base Price List
  const { data: priceRows, error: priceErr } = await supabase
    .from('price_list')
    .select('id, title, category, base_price, is_active')
    .eq('is_active', true);

  if (priceErr || !priceRows || priceRows.length === 0) {
    return jsonResponse({ error: 'Price list unavailable' }, 500);
  }

  const activePrices = priceRows as PriceListRow[];
  const priceContext = activePrices
    .map((p) => `- id: "${p.id}", название: "${p.title}", категория: "${p.category}", базовая цена: ${p.base_price} ₽`)
    .join('\n');

  // 5. Call Gemini (gemini-4-hydrogen -> gemini-3.1-flash-lite fallback)
  const geminiRes = await callGeminiWithFallback(geminiApiKey, priceContext, transcriptLines);
  if (!geminiRes.ok) {
    return jsonResponse({ error: geminiRes.error }, geminiRes.status);
  }

  const parsed = geminiRes.parsed;
  const priceById = new Map(activePrices.map((p) => [p.id, p]));
  const seenIds = new Set<string>();
  const itemsJson: Array<{ priceItemId: string; title: string; price: number; quantity: number }> = [];

  for (const rawId of parsed.matched_price_items ?? []) {
    const cleanId = String(rawId).trim();
    const row = priceById.get(cleanId);
    if (row && !seenIds.has(row.id)) {
      seenIds.add(row.id);
      itemsJson.push({
        priceItemId: row.id,
        title: row.title,
        price: Number(row.base_price),
        quantity: 1,
      });
    }
  }

  if (itemsJson.length === 0) {
    const first = activePrices[0];
    itemsJson.push({
      priceItemId: first.id,
      title: first.title,
      price: Number(first.base_price),
      quantity: 1,
    });
  }

  const floorTotal = itemsJson.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const finalTotal = Math.max(floorTotal, Math.round(Number(parsed.calculated_price) || 0));
  const completionPin = String(Math.floor(1000 + Math.random() * 9000));
  const resolvedFullAddress = String(parsed.full_address_phone || 'Уточнить в Авито').trim();
  const resolvedPhone = String(parsed.client_phone || '').trim() || extractPhoneFromAddress(resolvedFullAddress);
  const resolvedName = String(parsed.client_name || '').trim() || null;

  const { data: senderProfile } = await supabase
    .from('profiles')
    .select('id, city')
    .eq('id', integration.master_id)
    .maybeSingle();
  const orderCity =
    String(parsed.city || '').trim().replace(/^(?:г\.|город)\s+/i, '') ||
    String((senderProfile as { city?: string } | null)?.city || '').trim() ||
    'Нижний Новгород';

  // 6. Auto-publish to `orders` with creator_master_id = master.id & lead_channel = 'avito'
  const orderPayloadBase = {
    creator_master_id: integration.master_id,
    lead_channel: 'avito',
    avito_chat_id: chatId,
    status: 'new',
    items_json: itemsJson,
    total_price: finalTotal,
    district_street: String(parsed.district_street || 'Район уточняется').trim(),
    full_address_phone: resolvedFullAddress,
    client_phone: resolvedPhone,
    client_name: resolvedName,
    description: String(parsed.problem_summary || 'Заявка с Авито').trim(),
    completion_pin: completionPin,
    is_urgent: Boolean(parsed.is_urgent),
  };

  let { data: createdOrder, error: orderErr } = await supabase
    .from('orders')
    .insert({ ...orderPayloadBase, city: orderCity })
    .select()
    .single();

  if (orderErr && String(orderErr.message || '').toLowerCase().includes('city')) {
    const retry = await supabase
      .from('orders')
      .insert({
        ...orderPayloadBase,
        district_street: `г. ${orderCity} · ${orderPayloadBase.district_street}`,
      })
      .select()
      .single();
    createdOrder = retry.data;
    orderErr = retry.error;
  }

  if (orderErr || !createdOrder) {
    return jsonResponse({ error: orderErr?.message || 'Failed to insert order' }, 500);
  }

  // 7. Optional direct Telegram notify when Database Webhook is not configured
  const directTgNotify = Deno.env.get('AVITO_DIRECT_TELEGRAM_NOTIFY') === 'true';
  const botToken = (Deno.env.get('TELEGRAM_BOT_TOKEN') || '').trim();
  if (directTgNotify && botToken) {
    try {
      const { data: recipients } = await supabase
        .from('profiles')
        .select('*')
        .eq('role', 'master')
        .eq('is_blocked', false)
        .eq('telegram_notifications_enabled', true)
        .not('telegram_chat_id', 'is', null);

      const normalizeCityCmp = (val?: string | null) =>
        (String(val || '').trim().replace(/^(?:г\.|город)\s+/i, '') || 'Нижний Новгород')
          .toLowerCase()
          .replace(/ё/g, 'е');

      const appUrl = (Deno.env.get('APP_URL') || '').trim().replace(/\/$/, '');
      const tgText = [
        createdOrder.is_urgent ? '🚨 <b>СРОЧНЫЙ ЗАКАЗ (АВИТО)</b>' : '🟣 <b>Новый Авито-лид от коллеги</b>',
        '',
        `<b>Номер:</b> ${escapeHtml(String(createdOrder.order_number))}`,
        `<b>Город:</b> ${escapeHtml(orderCity)}`,
        `<b>Район и улица:</b> ${escapeHtml(String(createdOrder.district_street))}`,
        `<b>Сумма по прайсу:</b> ${new Intl.NumberFormat('ru-RU').format(Math.round(finalTotal))} ₽`,
        createdOrder.description ? `<b>Описание:</b> ${escapeHtml(String(createdOrder.description).slice(0, 240))}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      await Promise.allSettled(
        (recipients ?? [])
          .filter(
            (r) =>
              r.telegram_chat_id &&
              r.id !== integration.master_id &&
              normalizeCityCmp((r as { city?: string }).city) === normalizeCityCmp(orderCity)
          )
          .map((r) =>
            fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: r.telegram_chat_id,
                text: tgText,
                parse_mode: 'HTML',
                disable_web_page_preview: true,
                ...(appUrl.startsWith('https://')
                  ? {
                      reply_markup: {
                        inline_keyboard: [[{ text: 'Открыть на бирже', url: `${appUrl}/?order=${encodeURIComponent(createdOrder.id)}` }]],
                      },
                    }
                  : {}),
              }),
            })
          )
      );
    } catch {
      // Non-fatal
    }
  }

  // 8. Send master's auto-reply back to client in Avito chat (both manual_phrase and auto_busy)
  let avitoReplySent = false;
  let avitoReplyStatus: number | null = null;
  let avitoReplyError: string | null = null;
  const replyText = String(integration.auto_reply_text || '').trim();

  if ((integration.mode === 'auto_busy' || integration.mode === 'manual_phrase') && activeAccessToken && replyText) {
    const postAvitoReply = (token: string) =>
      fetch(
        `https://api.avito.ru/messenger/v1/accounts/${encodeURIComponent(avitoUserId)}/chats/${encodeURIComponent(chatId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            type: 'text',
            message: { text: replyText },
          }),
        }
      );

    try {
      let replyRes = await postAvitoReply(activeAccessToken);
      if (replyRes.status === 401 && integration.refresh_token) {
        const refreshed = await refreshAvitoAccessToken(supabase, integration);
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
        console.error('Avito auto-reply failed:', replyRes.status, avitoReplyError);
      }
    } catch (err) {
      avitoReplyError = err instanceof Error ? err.message : String(err);
      console.error('Avito auto-reply network error:', avitoReplyError);
    }
  }

  return jsonResponse({
    ok: true,
    orderId: createdOrder.id,
    orderNumber: createdOrder.order_number,
    leadChannel: 'avito',
    avitoReplySent,
    avitoReplyStatus,
    avitoReplyError,
    parsed,
  });
});
