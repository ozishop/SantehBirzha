-- ============================================================================
-- СантехБиржа — Stage 4 Migration
-- Avito Messenger API Integrations (master_integrations),
-- Lead Channel Tracking on Orders (lead_channel, avito_chat_id),
-- and Safe RLS View Excluding OAuth Tokens from Client Queries
-- ============================================================================

-- 1. Create master_integrations table
CREATE TABLE IF NOT EXISTS public.master_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  master_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  avito_user_id text,
  access_token text,
  refresh_token text,
  token_expires_at timestamptz,
  mode text NOT NULL CHECK (mode IN ('manual_phrase', 'auto_busy', 'off')) DEFAULT 'manual_phrase',
  trigger_phrase text NOT NULL DEFAULT 'передам напарнику, #биржа',
  auto_reply_text text NOT NULL DEFAULT 'Здравствуйте! Сейчас на другом объекте, передаю вашу заявку проверенному напарнику — он свяжется с вами в ближайшее время.',
  is_active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_master_integrations_avito_user
  ON public.master_integrations(avito_user_id)
  WHERE avito_user_id IS NOT NULL AND is_active = true;

ALTER TABLE public.master_integrations ENABLE ROW LEVEL SECURITY;

-- Only service_role (Edge Functions / backend server) or admin may read/write raw tokens
DROP POLICY IF EXISTS "master_integrations_admin_all" ON public.master_integrations;
CREATE POLICY "master_integrations_admin_all" ON public.master_integrations
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Safe view for master client UI: NEVER exposes access_token or refresh_token
CREATE OR REPLACE VIEW public.master_integrations_safe
WITH (security_barrier = true)
AS
SELECT
  id,
  master_id,
  avito_user_id,
  mode,
  trigger_phrase,
  auto_reply_text,
  is_active,
  created_at,
  updated_at
FROM public.master_integrations
WHERE master_id = public.current_profile_id() OR public.is_admin();

GRANT SELECT ON public.master_integrations_safe TO authenticated;

-- RPC so masters can safely update their non-secret integration preferences
CREATE OR REPLACE FUNCTION public.upsert_master_avito_settings(
  p_master_id uuid,
  p_mode text,
  p_trigger_phrase text,
  p_auto_reply_text text,
  p_is_active boolean DEFAULT NULL
)
RETURNS public.master_integrations_safe
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid;
  v_row public.master_integrations_safe%ROWTYPE;
BEGIN
  v_caller := public.current_profile_id();
  IF NOT public.is_admin() AND (v_caller IS NULL OR v_caller <> p_master_id) THEN
    RAISE EXCEPTION 'Нет прав для изменения настроек интеграции другого мастера';
  END IF;

  IF p_mode NOT IN ('manual_phrase', 'auto_busy', 'off') THEN
    RAISE EXCEPTION 'Некорректный режим работы перехватчика';
  END IF;

  INSERT INTO public.master_integrations (master_id, mode, trigger_phrase, auto_reply_text, is_active, updated_at)
  VALUES (
    p_master_id,
    p_mode,
    COALESCE(NULLIF(trim(p_trigger_phrase), ''), 'передам напарнику, #биржа'),
    COALESCE(NULLIF(trim(p_auto_reply_text), ''), 'Здравствуйте! Сейчас на объекте, передаю вашу заявку напарнику.'),
    COALESCE(p_is_active, false),
    now()
  )
  ON CONFLICT (master_id) DO UPDATE
  SET
    mode = EXCLUDED.mode,
    trigger_phrase = EXCLUDED.trigger_phrase,
    auto_reply_text = EXCLUDED.auto_reply_text,
    is_active = COALESCE(p_is_active, public.master_integrations.is_active),
    updated_at = now();

  SELECT id, master_id, avito_user_id, mode, trigger_phrase, auto_reply_text, is_active, created_at, updated_at
  INTO v_row
  FROM public.master_integrations_safe
  WHERE master_id = p_master_id;

  RETURN v_row;
END;
$$;

-- 2. Extend orders with lead_channel and avito_chat_id
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS lead_channel text NOT NULL DEFAULT 'direct' CHECK (lead_channel IN ('direct', 'avito', 'telegram_forward')),
  ADD COLUMN IF NOT EXISTS avito_chat_id text;

-- Recreate masked exchange view including lead_channel (keeping completion_pin hidden)
CREATE OR REPLACE VIEW public.exchange_orders
WITH (security_barrier = true)
AS
SELECT
  o.id,
  o.order_number,
  o.client_id,
  o.creator_master_id,
  o.executor_master_id,
  o.status,
  o.work_stage,
  o.lead_channel,
  o.items_json,
  o.total_price,
  o.district_street,
  CASE
    WHEN o.executor_master_id = public.current_profile_id()
      OR o.client_id = public.current_profile_id()
      OR o.creator_master_id = public.current_profile_id()
      OR public.is_admin()
    THEN o.full_address_phone
    ELSE NULL
  END AS full_address_phone,
  o.description,
  o.photo_url,
  o.after_photo_url,
  o.is_urgent,
  o.is_repeat_order,
  o.cancel_reason,
  o.created_at,
  o.completed_at,
  p.full_name AS creator_master_name,
  p.rating AS creator_master_rating
FROM public.orders o
LEFT JOIN public.profiles p ON p.id = o.creator_master_id
WHERE o.status = 'new'
  AND (public.is_master() OR public.is_admin());

GRANT SELECT ON public.exchange_orders TO authenticated;
