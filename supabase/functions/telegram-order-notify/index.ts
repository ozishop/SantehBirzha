// Supabase Edge Function (Deno / TypeScript)
// Triggered by Supabase Database Webhook on INSERT into public.orders.
// Sends order alerts with an "Открыть на бирже" inline button to all active,
// non-blocked masters who have bound their Telegram chat_id via deep-link.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface OrderWebhookPayload {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  table: string;
  record: {
    id: string;
    order_number: string;
    creator_master_id: string | null;
    district_street: string;
    total_price: number;
    description: string;
    is_urgent: boolean;
    is_repeat_order?: boolean;
    lead_channel?: string;
    status: string;
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  const expectedSecret = Deno.env.get('WEBHOOK_SECRET') ?? '';
  const providedSecret = req.headers.get('x-webhook-secret') ?? '';
  if (!expectedSecret || !constantTimeEquals(providedSecret, expectedSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized webhook caller' }), { status: 401 });
  }

  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const appUrl = (Deno.env.get('APP_URL') ?? 'https://santehbirzha.example.com').replace(/\/$/, '');

  if (!botToken || !supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Missing required server environment secrets' }), {
      status: 500,
    });
  }

  const payload = (await req.json()) as OrderWebhookPayload;
  if (payload.type !== 'INSERT' || payload.table !== 'orders' || !payload.record) {
    return new Response(JSON.stringify({ skipped: true }), { status: 200 });
  }

  const order = payload.record;
  if (order.status !== 'new') {
    return new Response(JSON.stringify({ skipped: 'not new' }), { status: 200 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // Query all active, non-blocked masters with Telegram notifications enabled
  const { data: recipients, error } = await supabase
    .from('profiles')
    .select('id, full_name, telegram_chat_id')
    .eq('role', 'master')
    .eq('is_blocked', false)
    .eq('telegram_notifications_enabled', true)
    .not('telegram_chat_id', 'is', null);

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  interface RecipientMaster {
    id: string;
    full_name: string;
    telegram_chat_id: string | null;
  }

  const activeMasters = ((recipients ?? []) as RecipientMaster[]).filter(
    (m: RecipientMaster): m is RecipientMaster & { telegram_chat_id: string } =>
      Boolean(m.telegram_chat_id) && m.id !== order.creator_master_id
  );

  const urgencyHeader = order.is_urgent
    ? '🚨 <b>СРОЧНЫЙ ЗАКАЗ / АВАРИЯ</b>'
    : '🔧 <b>Новый заказ на бирже</b>';
  const avitoLine =
    order.lead_channel === 'avito' ? '\n🟣 <b>Авито-партнёр (горячий лид от коллеги)</b>' : '';
  const repeatLine = order.is_repeat_order ? '\n♻️ <i>Повторная заявка после отмены</i>' : '';
  const formattedPrice = new Intl.NumberFormat('ru-RU').format(Math.round(order.total_price));

  const messageText = [
    urgencyHeader + avitoLine + repeatLine,
    '',
    `<b>Номер:</b> ${escapeHtml(order.order_number)}`,
    `<b>Район и улица:</b> ${escapeHtml(order.district_street)}`,
    `<b>Сумма по прайсу:</b> ${formattedPrice} ₽`,
    order.description ? `<b>Описание:</b> ${escapeHtml(order.description.slice(0, 240))}` : '',
    '',
    '<i>Точный номер квартиры и телефон клиента откроются сразу после нажатия «Забрать заказ».</i>',
  ]
    .filter(Boolean)
    .join('\n');

  const exchangeDeepLink = `${appUrl}/?order=${encodeURIComponent(order.id)}`;

  const results = await Promise.allSettled(
    activeMasters.map(async (master) => {
      const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: master.telegram_chat_id,
          text: messageText,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: 'Открыть на бирже',
                  url: exchangeDeepLink,
                },
              ],
            ],
          },
        }),
      });
      if (!resp.ok) {
        const body = await resp.text();
        throw new Error(`Telegram API ${resp.status}: ${body}`);
      }
      return master.id;
    })
  );

  const sentCount = results.filter((r: PromiseSettledResult<string>) => r.status === 'fulfilled').length;
  return new Response(
    JSON.stringify({ ok: true, orderId: order.id, sentCount, totalTargets: activeMasters.length }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
