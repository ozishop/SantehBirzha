// Supabase Edge Function (Deno / TypeScript)
// Handles incoming Telegram Bot Webhook updates (/start <masterId> or /myid),
// saves telegram_chat_id + telegram_username into public.profiles, and replies
// to the master inside Telegram.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

interface TelegramWebhookUpdate {
  update_id?: number;
  message?: {
    chat?: { id?: number | string; username?: string };
    from?: { id?: number | string; username?: string; first_name?: string };
    text?: string;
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

function parseStartPayload(text: string): string | null {
  const match = text.trim().match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{1,64}))?/i);
  if (!match) return null;
  return match[1]?.trim() || '';
}

async function replyTelegram(botToken: string, chatId: string, text: string): Promise<void> {
  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  const expectedSecret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET') || Deno.env.get('WEBHOOK_SECRET') || '';
  const providedSecret = req.headers.get('x-telegram-bot-api-secret-token') || '';
  if (expectedSecret && !constantTimeEquals(providedSecret, expectedSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized webhook caller' }), { status: 401 });
  }

  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!botToken || !supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Missing server secrets' }), { status: 500 });
  }

  const update = (await req.json()) as TelegramWebhookUpdate;
  const msg = update.message;
  if (!msg?.chat?.id || !msg.text) {
    return new Response(JSON.stringify({ ok: true, skipped: true }), { status: 200 });
  }

  const chatId = String(msg.chat.id);
  const username = (msg.from?.username || msg.chat?.username || '').trim().replace(/^@+/, '') || null;
  const text = msg.text.trim();

  if (/^\/(myid|id)(?:@[A-Za-z0-9_]+)?$/i.test(text)) {
    await replyTelegram(
      botToken,
      chatId,
      `🆔 Ваш <b>Telegram Chat ID</b>: <code>${escapeHtml(chatId)}</code>`
    );
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  const payload = parseStartPayload(text);
  if (payload === null) {
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  if (!payload) {
    await replyTelegram(
      botToken,
      chatId,
      `👋 Ваш <b>Telegram Chat ID</b>: <code>${escapeHtml(chatId)}</code>\nПерейдите в профиль мастера на «СантехБирже» и нажмите кнопку привязки.`
    );
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  const masterId = payload.startsWith('avito_') ? payload.slice(6) : payload;
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  const { data: updated, error } = await supabase
    .from('profiles')
    .update({
      telegram_chat_id: chatId,
      telegram_username: username,
      telegram_notifications_enabled: true,
    })
    .eq('id', masterId)
    .select('id, full_name')
    .maybeSingle();

  if (error || !updated) {
    await replyTelegram(
      botToken,
      chatId,
      `⚠️ Не удалось автоматически найти профиль мастера (<code>${escapeHtml(masterId)}</code>).\nВаш <b>Chat ID</b>: <code>${escapeHtml(chatId)}</code> — вставьте его вручную в разделе «Баланс и Профиль».`
    );
    return new Response(JSON.stringify({ ok: true, bound: false }), { status: 200 });
  }

  await replyTelegram(
    botToken,
    chatId,
    `✅ Профиль «${escapeHtml(String(updated.full_name || 'Мастер'))}» успешно привязан к <b>СантехБирже</b>!\nУведомления о новых заказах включены.`
  );

  return new Response(JSON.stringify({ ok: true, bound: true, masterId: updated.id }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
