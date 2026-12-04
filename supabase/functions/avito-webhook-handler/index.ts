// Supabase Edge Function (Deno / TypeScript)
// Handles Avito Messenger API webhooks, checks master interceptor rules
// ('manual_phrase' or 'auto_busy'), parses the last 5-10 chat messages via
// Gemini Structured Outputs against `price_list`, and auto-publishes the
// order onto `public.orders` with lead_channel = 'avito'.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface AvitoWebhookPayload {
  payload?: {
    type?: string;
    value?: {
      id?: string;
      chat_id?: string;
      user_id?: number | string;
      author_id?: number | string;
      content?: { text?: string };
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
  matched_price_items: string[];
  calculated_price: number;
  district_street: string;
  full_address_phone: string;
  problem_summary: string;
  is_urgent: boolean;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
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

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  const expectedSecret = Deno.env.get('AVITO_WEBHOOK_SECRET') || Deno.env.get('WEBHOOK_SECRET') || '';
  const providedSecret =
    req.headers.get('x-avito-webhook-secret') || req.headers.get('x-webhook-secret') || '';

  if (!expectedSecret || !constantTimeEquals(providedSecret, expectedSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized webhook caller' }), { status: 401 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const geminiApiKey = Deno.env.get('GEMINI_API_KEY');

  if (!supabaseUrl || !serviceRoleKey || !geminiApiKey) {
    return new Response(JSON.stringify({ error: 'Missing required server environment secrets' }), {
      status: 500,
    });
  }

  const body = (await req.json()) as AvitoWebhookPayload;
  const msgValue = body.payload?.value;
  if (!msgValue?.user_id || !msgValue?.chat_id) {
    return new Response(JSON.stringify({ skipped: 'invalid payload' }), { status: 200 });
  }

  const avitoUserId = String(msgValue.user_id);
  const chatId = String(msgValue.chat_id);
  const authorId = msgValue.author_id !== undefined ? String(msgValue.author_id) : '';
  const messageText = String(msgValue.content?.text ?? '').trim();
  const isOutgoingFromMaster = authorId === avitoUserId;

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // 1. Check active master integration for this Avito user
  const { data: integration, error: intError } = await supabase
    .from('master_integrations')
    .select('*, profiles:master_id(id, full_name, is_blocked)')
    .eq('avito_user_id', avitoUserId)
    .eq('is_active', true)
    .maybeSingle();

  if (intError || !integration || integration.mode === 'off') {
    return new Response(JSON.stringify({ skipped: 'integration inactive or not found' }), {
      status: 200,
    });
  }

  // 2. Evaluate trigger conditions based on selected mode
  if (integration.mode === 'manual_phrase') {
    if (!isOutgoingFromMaster || !matchesTriggerPhrase(messageText, integration.trigger_phrase)) {
      return new Response(JSON.stringify({ skipped: 'trigger phrase not matched' }), {
        status: 200,
      });
    }
  } else if (integration.mode === 'auto_busy') {
    if (isOutgoingFromMaster) {
      return new Response(JSON.stringify({ skipped: 'outgoing message ignored in auto_busy mode' }), {
        status: 200,
      });
    }
  }

  // Prevent duplicate order creation for the same Avito chat
  const { data: existingOrder } = await supabase
    .from('orders')
    .select('id')
    .eq('avito_chat_id', chatId)
    .neq('status', 'cancelled')
    .limit(1)
    .maybeSingle();

  if (existingOrder?.id) {
    return new Response(JSON.stringify({ skipped: 'order already created for chat', orderId: existingOrder.id }), {
      status: 200,
    });
  }

  // 3. Fetch last 5-10 messages from Avito Messenger API (or fallback payload messages)
  let transcriptLines: string[] = [];
  if (integration.access_token) {
    try {
      const avitoRes = await fetch(
        `https://api.avito.ru/messenger/v3/accounts/${encodeURIComponent(avitoUserId)}/chats/${encodeURIComponent(chatId)}/messages/?limit=10`,
        {
          headers: { Authorization: `Bearer ${integration.access_token}` },
        }
      );
      if (avitoRes.ok) {
        const avitoData = (await avitoRes.json()) as {
          messages?: Array<{ author_id?: number | string; content?: { text?: string } }>;
        };
        const rawMsgs = Array.isArray(avitoData.messages) ? avitoData.messages.slice(-10) : [];
        transcriptLines = rawMsgs
          .map((m) => {
            const roleLabel = String(m.author_id) === avitoUserId ? 'Мастер' : 'Клиент';
            const txt = String(m.content?.text ?? '').trim();
            return txt ? `${roleLabel}: ${txt}` : '';
          })
          .filter(Boolean);
      }
    } catch {
      // Fallback to payload transcript below
    }
  }

  if (transcriptLines.length === 0 && Array.isArray(body.recent_messages)) {
    transcriptLines = body.recent_messages
      .slice(-10)
      .map((m) => `${m.sender === 'master' ? 'Мастер' : 'Клиент'}: ${m.text.trim()}`);
  }
  if (transcriptLines.length === 0 && messageText) {
    transcriptLines = [`${isOutgoingFromMaster ? 'Мастер' : 'Клиент'}: ${messageText}`];
  }

  // 4. Fetch current Unified Base Price List
  const { data: priceRows, error: priceErr } = await supabase
    .from('price_list')
    .select('id, title, category, base_price, is_active')
    .eq('is_active', true);

  if (priceErr || !priceRows || priceRows.length === 0) {
    return new Response(JSON.stringify({ error: 'Price list unavailable' }), { status: 500 });
  }

  const activePrices = priceRows as PriceListRow[];
  const priceContext = activePrices
    .map((p) => `- id: "${p.id}", название: "${p.title}", категория: "${p.category}", базовая цена: ${p.base_price} ₽`)
    .join('\n');

  // 5. Call Gemini 4 Hydrogen with Structured Outputs (strict JSON)
  const geminiResp = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent',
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
              text: 'Ты диспетчер закрытой биржи сантехников «СантехБиржа». Верни строго структурированный JSON: сопоставь проблему с ID позиций из прайс-листа, посчитай сумму по прайсу, раздели открытый район/улицу и скрытый полный адрес с квартирой и телефоном, опиши задачу кратко и без воды, определи срочность по словам течет/потоп/срочно/авария.',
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
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              matched_price_items: {
                type: 'ARRAY',
                items: { type: 'STRING' },
              },
              calculated_price: { type: 'NUMBER' },
              district_street: { type: 'STRING' },
              full_address_phone: { type: 'STRING' },
              problem_summary: { type: 'STRING' },
              is_urgent: { type: 'BOOLEAN' },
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
      }),
    }
  );

  if (!geminiResp.ok) {
    const errBody = await geminiResp.text();
    return new Response(JSON.stringify({ error: `Gemini error: ${errBody}` }), { status: 502 });
  }

  const geminiJson = (await geminiResp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawJsonText = geminiJson.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  if (!rawJsonText) {
    return new Response(JSON.stringify({ error: 'Empty Gemini structured response' }), { status: 502 });
  }

  const parsed = JSON.parse(rawJsonText) as GeminiParsedOrder;
  const priceById = new Map(activePrices.map((p) => [p.id, p]));
  const itemsJson = (parsed.matched_price_items ?? [])
    .map((id) => priceById.get(id))
    .filter((p): p is PriceListRow => Boolean(p))
    .map((p) => ({
      priceItemId: p.id,
      title: p.title,
      price: Number(p.base_price),
      quantity: 1,
    }));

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

  // 6. Auto-publish to `orders` with creator_master_id = master.id & lead_channel = 'avito'
  const { data: createdOrder, error: orderErr } = await supabase
    .from('orders')
    .insert({
      creator_master_id: integration.master_id,
      lead_channel: 'avito',
      avito_chat_id: chatId,
      status: 'new',
      items_json: itemsJson,
      total_price: finalTotal,
      district_street: String(parsed.district_street || 'Район уточняется').trim(),
      full_address_phone: String(parsed.full_address_phone || 'Уточнить в Авито').trim(),
      description: String(parsed.problem_summary || 'Заявка с Авито').trim(),
      completion_pin: completionPin,
      is_urgent: Boolean(parsed.is_urgent),
    })
    .select()
    .single();

  if (orderErr || !createdOrder) {
    return new Response(JSON.stringify({ error: orderErr?.message || 'Failed to insert order' }), {
      status: 500,
    });
  }

  // 7. In 'auto_busy' mode, send master's auto-reply back to client in Avito chat
  if (integration.mode === 'auto_busy' && integration.access_token && integration.auto_reply_text) {
    try {
      await fetch(
        `https://api.avito.ru/messenger/v1/accounts/${encodeURIComponent(avitoUserId)}/chats/${encodeURIComponent(chatId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${integration.access_token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            type: 'text',
            message: { text: integration.auto_reply_text },
          }),
        }
      );
    } catch {
      // Non-fatal: order is already published
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      orderId: createdOrder.id,
      orderNumber: createdOrder.order_number,
      leadChannel: 'avito',
      parsed,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
