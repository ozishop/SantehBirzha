-- ============================================================================
-- СантехБиржа — Единый идемпотентный SQL-скрипт (Этапы 2 + 3 + 4 + GRANTs)
-- Безопасно запускается в Supabase SQL Editor поверх пустой или частично
-- настроенной базы данных. Исправляет 401 (42501 permission denied),
-- 404 (PGRST205 отсутствующие таблицы/view) и перегрузки функций.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. БАЗОВЫЕ ТАБЛИЦЫ (ЭТАП 2)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  role text NOT NULL CHECK (role IN ('client', 'master', 'admin')) DEFAULT 'client',
  full_name text NOT NULL,
  phone text NOT NULL UNIQUE,
  rating numeric(3, 2) NOT NULL DEFAULT 4.80 CHECK (rating >= 1.00 AND rating <= 5.00),
  rating_score integer NOT NULL DEFAULT 100,
  reviews_count integer NOT NULL DEFAULT 0,
  completed_orders integer NOT NULL DEFAULT 0,
  invite_code text NOT NULL UNIQUE,
  invited_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_by_invite boolean NOT NULL DEFAULT false,
  is_blocked boolean NOT NULL DEFAULT false,
  debt_balance numeric(12, 2) NOT NULL DEFAULT 0 CHECK (debt_balance >= 0),
  earned_referral_balance numeric(12, 2) NOT NULL DEFAULT 0 CHECK (earned_referral_balance >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_invite_code ON public.profiles(invite_code);
CREATE INDEX IF NOT EXISTS idx_profiles_phone ON public.profiles(phone);

CREATE TABLE IF NOT EXISTS public.price_list (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  title text NOT NULL,
  base_price numeric(12, 2) NOT NULL CHECK (base_price >= 0),
  unit text NOT NULL DEFAULT 'шт.',
  estimated_minutes integer NOT NULL DEFAULT 60,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_price_list_active ON public.price_list(is_active, category);

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number text NOT NULL UNIQUE DEFAULT ('СБ-' || floor(1000 + random() * 8999)::text),
  client_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  creator_master_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  executor_master_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('new', 'accepted', 'in_progress', 'completed', 'cancelled')) DEFAULT 'new',
  work_stage text CHECK (work_stage IN ('assigned', 'en_route', 'on_site')) DEFAULT NULL,
  items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_price numeric(12, 2) NOT NULL CHECK (total_price >= 0),
  district_street text NOT NULL,
  full_address_phone text NOT NULL,
  client_phone text NOT NULL DEFAULT '',
  client_name text,
  description text NOT NULL DEFAULT '',
  photo_url text,
  is_urgent boolean NOT NULL DEFAULT false,
  client_rating integer CHECK (client_rating IS NULL OR (client_rating BETWEEN 1 AND 5)),
  client_review text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_executor ON public.orders(executor_master_id);
CREATE INDEX IF NOT EXISTS idx_orders_client ON public.orders(client_id);

CREATE TABLE IF NOT EXISTS public.transactions_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  debtor_master_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  creditor_master_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  type text NOT NULL CHECK (type IN ('referral_fee', 'lead_bonus', 'platform_fee', 'debt_repayment', 'debt_adjustment', 'invite_bonus')),
  amount numeric(12, 2) NOT NULL,
  status text NOT NULL CHECK (status IN ('unpaid', 'paid')) DEFAULT 'unpaid',
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ledger_debtor ON public.transactions_ledger(debtor_master_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_creditor ON public.transactions_ledger(creditor_master_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.app_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  referral_percent_enabled boolean NOT NULL DEFAULT true,
  referral_percent numeric(5, 2) NOT NULL DEFAULT 10.00 CHECK (referral_percent >= 0),
  fixed_lead_bonus numeric(12, 2) NOT NULL DEFAULT 300.00 CHECK (fixed_lead_bonus >= 0),
  platform_fee_percent numeric(5, 2) NOT NULL DEFAULT 1.00 CHECK (platform_fee_percent >= 0),
  max_debt_limit numeric(12, 2) NOT NULL DEFAULT 3000.00 CHECK (max_debt_limit >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. РАСШИРЕНИЯ СХЕМЫ (ЭТАПЫ 3 И 4)
-- ----------------------------------------------------------------------------

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS debt_grace_hours integer NOT NULL DEFAULT 48 CHECK (debt_grace_hours >= 0);

INSERT INTO public.app_settings (id, referral_percent_enabled, referral_percent, fixed_lead_bonus, platform_fee_percent, max_debt_limit, debt_grace_hours)
VALUES (1, true, 10.00, 300.00, 1.00, 3000.00, 48)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT 'Нижний Новгород',
  ADD COLUMN IF NOT EXISTS oldest_unpaid_debt_at timestamptz,
  ADD COLUMN IF NOT EXISTS unconfirmed_cancellations integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS needs_admin_review boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS telegram_chat_id text,
  ADD COLUMN IF NOT EXISTS telegram_username text,
  ADD COLUMN IF NOT EXISTS telegram_notifications_enabled boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_profiles_city ON public.profiles(city);
CREATE INDEX IF NOT EXISTS idx_profiles_telegram_active
  ON public.profiles(role, is_blocked, telegram_notifications_enabled)
  WHERE telegram_chat_id IS NOT NULL;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT 'Нижний Новгород',
  ADD COLUMN IF NOT EXISTS after_photo_url text,
  ADD COLUMN IF NOT EXISTS completion_pin text NOT NULL DEFAULT (floor(1000 + random() * 9000)::text),
  ADD COLUMN IF NOT EXISTS is_repeat_order boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_by_master_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS client_cancel_confirmation text CHECK (client_cancel_confirmation IN ('pending', 'confirmed', 'disputed')),
  ADD COLUMN IF NOT EXISTS lead_channel text NOT NULL DEFAULT 'direct' CHECK (lead_channel IN ('direct', 'avito', 'telegram_forward')),
  ADD COLUMN IF NOT EXISTS avito_chat_id text;

CREATE INDEX IF NOT EXISTS idx_orders_city_status ON public.orders(city, status);

CREATE TABLE IF NOT EXISTS public.payment_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  master_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  receipt_url text NOT NULL,
  comment text,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.app_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_role text NOT NULL CHECK (target_role IN ('admin', 'master', 'client')),
  target_master_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  order_id uuid REFERENCES public.orders(id) ON DELETE CASCADE,
  title text NOT NULL,
  message text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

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

-- ----------------------------------------------------------------------------
-- 3. ФУНКЦИИ ПРОВЕРКИ РОЛЕЙ ДЛЯ RLS
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE auth_user_id = auth.uid() LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE auth_user_id = auth.uid() AND role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_master()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE auth_user_id = auth.uid() AND role IN ('master', 'admin')
  );
$$;

-- ----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS) И ПОЛИТИКИ ДОСТУПА
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_list ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_integrations ENABLE ROW LEVEL SECURITY;

-- PROFILES
DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_authenticated" ON public.profiles
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "profiles_update_self_or_admin" ON public.profiles;
CREATE POLICY "profiles_update_self_or_admin" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth_user_id = auth.uid() OR public.is_admin())
  WITH CHECK (
    public.is_admin()
    OR (
      auth_user_id = auth.uid()
      AND is_blocked = (SELECT p.is_blocked FROM public.profiles p WHERE p.id = profiles.id)
      AND debt_balance = (SELECT p.debt_balance FROM public.profiles p WHERE p.id = profiles.id)
      AND earned_referral_balance = (SELECT p.earned_referral_balance FROM public.profiles p WHERE p.id = profiles.id)
      AND role = (SELECT p.role FROM public.profiles p WHERE p.id = profiles.id)
    )
  );

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth_user_id = auth.uid() AND role IN ('client', 'master'));

-- PRICE LIST (публичное чтение, изменение только админом)
DROP POLICY IF EXISTS "price_list_select_all" ON public.price_list;
CREATE POLICY "price_list_select_all" ON public.price_list
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "price_list_admin_write" ON public.price_list;
CREATE POLICY "price_list_admin_write" ON public.price_list
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- APP SETTINGS (публичное чтение тарифов, изменение только админом)
DROP POLICY IF EXISTS "app_settings_select_authenticated" ON public.app_settings;
DROP POLICY IF EXISTS "app_settings_select_all" ON public.app_settings;
CREATE POLICY "app_settings_select_all" ON public.app_settings
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "app_settings_admin_update" ON public.app_settings;
CREATE POLICY "app_settings_admin_update" ON public.app_settings
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ORDERS (скрытие full_address_phone и чужих заказов)
DROP POLICY IF EXISTS "orders_select_restricted" ON public.orders;
CREATE POLICY "orders_select_restricted" ON public.orders
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR client_id = public.current_profile_id()
    OR creator_master_id = public.current_profile_id()
    OR executor_master_id = public.current_profile_id()
  );

DROP POLICY IF EXISTS "orders_insert_client_or_master" ON public.orders;
CREATE POLICY "orders_insert_client_or_master" ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR client_id = public.current_profile_id()
    OR creator_master_id = public.current_profile_id()
  );

DROP POLICY IF EXISTS "orders_update_executor_or_client_or_admin" ON public.orders;
CREATE POLICY "orders_update_executor_or_client_or_admin" ON public.orders
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR executor_master_id = public.current_profile_id()
    OR client_id = public.current_profile_id()
  )
  WITH CHECK (
    public.is_admin()
    OR executor_master_id = public.current_profile_id()
    OR client_id = public.current_profile_id()
  );

-- TRANSACTIONS LEDGER
DROP POLICY IF EXISTS "ledger_select_involved_or_admin" ON public.transactions_ledger;
CREATE POLICY "ledger_select_involved_or_admin" ON public.transactions_ledger
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR debtor_master_id = public.current_profile_id()
    OR creditor_master_id = public.current_profile_id()
  );

DROP POLICY IF EXISTS "ledger_admin_all" ON public.transactions_ledger;
CREATE POLICY "ledger_admin_all" ON public.transactions_ledger
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- PAYMENT RECEIPTS
DROP POLICY IF EXISTS "payment_receipts_select" ON public.payment_receipts;
CREATE POLICY "payment_receipts_select" ON public.payment_receipts
  FOR SELECT TO authenticated
  USING (public.is_admin() OR master_id = public.current_profile_id());

DROP POLICY IF EXISTS "payment_receipts_insert_own" ON public.payment_receipts;
CREATE POLICY "payment_receipts_insert_own" ON public.payment_receipts
  FOR INSERT TO authenticated
  WITH CHECK (master_id = public.current_profile_id() OR public.is_admin());

DROP POLICY IF EXISTS "payment_receipts_admin_update" ON public.payment_receipts;
CREATE POLICY "payment_receipts_admin_update" ON public.payment_receipts
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- APP NOTIFICATIONS
DROP POLICY IF EXISTS "notifications_select" ON public.app_notifications;
CREATE POLICY "notifications_select" ON public.app_notifications
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (target_role = 'master' AND target_master_id = public.current_profile_id())
  );

DROP POLICY IF EXISTS "notifications_update" ON public.app_notifications;
CREATE POLICY "notifications_update" ON public.app_notifications
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (target_role = 'master' AND target_master_id = public.current_profile_id())
  )
  WITH CHECK (
    public.is_admin()
    OR (target_role = 'master' AND target_master_id = public.current_profile_id())
  );

-- MASTER INTEGRATIONS (токены доступны только админу / service_role)
DROP POLICY IF EXISTS "master_integrations_admin_all" ON public.master_integrations;
CREATE POLICY "master_integrations_admin_all" ON public.master_integrations
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 5. БЕЗОПАСНЫЕ ПРЕДСТАВЛЕНИЯ (VIEWS)
-- ----------------------------------------------------------------------------

DROP VIEW IF EXISTS public.exchange_orders CASCADE;
CREATE VIEW public.exchange_orders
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
  o.city,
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

DROP VIEW IF EXISTS public.master_integrations_safe CASCADE;
CREATE VIEW public.master_integrations_safe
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

-- ----------------------------------------------------------------------------
-- 6. STORAGE BUCKETS И ПОЛИТИКИ
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES ('order-photos', 'order-photos', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.buckets (id, name, public)
VALUES ('payment-receipts', 'payment-receipts', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "order_photos_public_read" ON storage.objects;
CREATE POLICY "order_photos_public_read" ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'order-photos');

DROP POLICY IF EXISTS "order_photos_auth_upload" ON storage.objects;
CREATE POLICY "order_photos_auth_upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'order-photos');

DROP POLICY IF EXISTS "receipts_auth_upload_and_admin_read" ON storage.objects;
CREATE POLICY "receipts_auth_upload_and_admin_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'payment-receipts' AND (public.is_admin() OR owner = auth.uid()));

DROP POLICY IF EXISTS "receipts_auth_insert" ON storage.objects;
CREATE POLICY "receipts_auth_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'payment-receipts');

-- ----------------------------------------------------------------------------
-- 7. RPC-ФУНКЦИИ (С ОЧИСТКОЙ СТАРЫХ ПЕРЕГРУЗОК)
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.complete_order(uuid, numeric);

CREATE OR REPLACE FUNCTION public.accept_order(p_order_id uuid, p_master_id uuid)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_master public.profiles%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_settings public.app_settings%ROWTYPE;
  v_caller_profile uuid;
  v_overdue boolean := false;
BEGIN
  v_caller_profile := public.current_profile_id();
  IF NOT public.is_admin() AND (v_caller_profile IS NULL OR v_caller_profile <> p_master_id) THEN
    RAISE EXCEPTION 'Нет прав для принятия заказа от имени другого мастера';
  END IF;

  SELECT * INTO v_settings FROM public.app_settings WHERE id = 1;

  SELECT * INTO v_master
  FROM public.profiles
  WHERE id = p_master_id
  FOR UPDATE;

  IF NOT FOUND OR v_master.role NOT IN ('master', 'admin') THEN
    RAISE EXCEPTION 'Профиль мастера не найден';
  END IF;

  IF v_master.debt_balance > 0 AND v_settings.debt_grace_hours > 0 AND v_master.oldest_unpaid_debt_at IS NOT NULL THEN
    v_overdue := (now() - v_master.oldest_unpaid_debt_at) >= make_interval(hours => v_settings.debt_grace_hours);
  END IF;

  IF v_master.is_blocked OR (v_settings.max_debt_limit > 0 AND v_master.debt_balance > v_settings.max_debt_limit) OR v_overdue THEN
    UPDATE public.profiles SET is_blocked = true WHERE id = p_master_id;
    RAISE EXCEPTION 'Доступ к бирже автоматически приостановлен: превышен лимит или срок погашения комиссии (% ₽)', v_master.debt_balance;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Заказ не найден';
  END IF;

  IF v_order.status <> 'new' OR v_order.executor_master_id IS NOT NULL THEN
    RAISE EXCEPTION 'Заказ уже принят другим мастером';
  END IF;

  IF v_order.creator_master_id IS NOT NULL AND v_order.creator_master_id = p_master_id THEN
    RAISE EXCEPTION 'Нельзя забрать собственный переданный заказ';
  END IF;

  UPDATE public.orders
  SET
    executor_master_id = p_master_id,
    status = 'accepted',
    work_stage = 'assigned'
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_order(
  p_order_id uuid,
  p_final_total numeric DEFAULT NULL,
  p_completion_pin text DEFAULT NULL,
  p_after_photo_url text DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_settings public.app_settings%ROWTYPE;
  v_min_price numeric(12, 2);
  v_final_total numeric(12, 2);
  v_platform_fee numeric(12, 2);
  v_referral_fee numeric(12, 2) := 0;
  v_lead_bonus numeric(12, 2) := 0;
  v_total_debt numeric(12, 2);
  v_caller_profile uuid;
  v_pin_clean text := trim(COALESCE(p_completion_pin, ''));
  v_photo_clean text := trim(COALESCE(p_after_photo_url, ''));
BEGIN
  v_caller_profile := public.current_profile_id();

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Заказ не найден';
  END IF;

  IF v_order.status NOT IN ('accepted', 'in_progress') THEN
    RAISE EXCEPTION 'Заказ уже завершён или отменён';
  END IF;

  IF NOT public.is_admin() AND (v_caller_profile IS NULL OR v_order.executor_master_id <> v_caller_profile) THEN
    RAISE EXCEPTION 'Завершить заказ может только назначенный исполнитель или администратор';
  END IF;

  IF v_pin_clean <> '' THEN
    IF v_pin_clean <> v_order.completion_pin THEN
      RAISE EXCEPTION 'Неверный 4-значный PIN-код подтверждения от клиента';
    END IF;
  ELSIF v_photo_clean = '' AND COALESCE(v_order.after_photo_url, '') = '' THEN
    RAISE EXCEPTION 'Введите 4-значный PIN-код от клиента или загрузите фотоотчёт выполненной работы';
  END IF;

  SELECT COALESCE(SUM((item->>'price')::numeric * GREATEST(1, COALESCE((item->>'quantity')::integer, 1))), 0)
  INTO v_min_price
  FROM jsonb_array_elements(v_order.items_json) AS item;

  IF v_min_price <= 0 THEN
    v_min_price := v_order.total_price;
  END IF;

  v_final_total := ROUND(COALESCE(p_final_total, v_order.total_price), 2);
  IF v_final_total < v_min_price THEN
    RAISE EXCEPTION 'Демпинг запрещён: итоговый чек (% ₽) ниже суммы по прайсу (% ₽)', v_final_total, v_min_price;
  END IF;

  SELECT * INTO v_settings FROM public.app_settings WHERE id = 1;

  v_platform_fee := ROUND(v_final_total * (v_settings.platform_fee_percent / 100.0), 2);

  IF v_order.creator_master_id IS NOT NULL AND v_settings.referral_percent_enabled THEN
    v_referral_fee := ROUND(v_final_total * (v_settings.referral_percent / 100.0), 2);
    v_lead_bonus := ROUND(v_settings.fixed_lead_bonus, 2);
  END IF;

  v_total_debt := v_platform_fee + v_referral_fee + v_lead_bonus;

  UPDATE public.orders
  SET
    status = 'completed',
    total_price = v_final_total,
    photo_url = NULL,
    after_photo_url = NULL,
    completed_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  IF v_order.executor_master_id IS NOT NULL AND v_platform_fee > 0 THEN
    INSERT INTO public.transactions_ledger (order_id, debtor_master_id, creditor_master_id, type, amount, status, description)
    VALUES (
      v_order.id,
      v_order.executor_master_id,
      NULL,
      'platform_fee',
      v_platform_fee,
      'unpaid',
      format('Комиссия площадки (%s%%) по заказу %s', v_settings.platform_fee_percent, v_order.order_number)
    );
  END IF;

  IF v_order.executor_master_id IS NOT NULL AND v_order.creator_master_id IS NOT NULL THEN
    IF v_referral_fee > 0 THEN
      INSERT INTO public.transactions_ledger (order_id, debtor_master_id, creditor_master_id, type, amount, status, description)
      VALUES (
        v_order.id,
        v_order.executor_master_id,
        v_order.creator_master_id,
        'referral_fee',
        v_referral_fee,
        'unpaid',
        format('Вознаграждение за передачу заказа %s (%s%%)', v_order.order_number, v_settings.referral_percent)
      );
    END IF;

    IF v_lead_bonus > 0 THEN
      INSERT INTO public.transactions_ledger (order_id, debtor_master_id, creditor_master_id, type, amount, status, description)
      VALUES (
        v_order.id,
        v_order.executor_master_id,
        v_order.creator_master_id,
        'lead_bonus',
        v_lead_bonus,
        'unpaid',
        format('Фиксированный бонус за лид по заказу %s', v_order.order_number)
      );
    END IF;

    UPDATE public.profiles
    SET
      earned_referral_balance = earned_referral_balance + v_referral_fee + v_lead_bonus,
      rating_score = rating_score + 5
    WHERE id = v_order.creator_master_id;
  END IF;

  IF v_order.executor_master_id IS NOT NULL THEN
    UPDATE public.profiles
    SET
      debt_balance = debt_balance + v_total_debt,
      oldest_unpaid_debt_at = COALESCE(oldest_unpaid_debt_at, CASE WHEN v_total_debt > 0 THEN now() ELSE NULL END),
      completed_orders = completed_orders + 1,
      is_blocked = CASE
        WHEN v_settings.max_debt_limit > 0 AND (debt_balance + v_total_debt) > v_settings.max_debt_limit THEN true
        ELSE is_blocked
      END
    WHERE id = v_order.executor_master_id;
  END IF;

  RETURN v_order;
END;
$$;

DROP FUNCTION IF EXISTS public.register_master_with_invite(text, text, text);
CREATE OR REPLACE FUNCTION public.register_master_with_invite(
  p_full_name text,
  p_phone text,
  p_invite_code text DEFAULT NULL,
  p_city text DEFAULT 'Нижний Новгород'
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inviter public.profiles%ROWTYPE;
  v_created public.profiles%ROWTYPE;
  v_clean_code text := upper(trim(COALESCE(p_invite_code, '')));
  v_clean_city text := COALESCE(NULLIF(trim(p_city), ''), 'Нижний Новгород');
  v_new_code text;
BEGIN
  IF char_length(trim(p_full_name)) < 3 THEN
    RAISE EXCEPTION 'Введите ФИО мастера (минимум 3 символа)';
  END IF;

  IF v_clean_code <> '' THEN
    SELECT * INTO v_inviter
    FROM public.profiles
    WHERE upper(invite_code) = v_clean_code AND role IN ('master', 'admin')
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Инвайт-код не найден';
    END IF;
  END IF;

  v_new_code := upper(left(regexp_replace(p_full_name, '[^a-zA-Zа-яА-ЯёЁ]', '', 'g'), 4)) || '-' || floor(10 + random() * 89)::text;

  INSERT INTO public.profiles (
    auth_user_id,
    role,
    full_name,
    phone,
    city,
    rating,
    rating_score,
    invite_code,
    invited_by,
    verified_by_invite
  )
  VALUES (
    auth.uid(),
    'master',
    trim(p_full_name),
    trim(p_phone),
    v_clean_city,
    CASE WHEN v_inviter.id IS NOT NULL THEN 4.90 ELSE 4.70 END,
    CASE WHEN v_inviter.id IS NOT NULL THEN 110 ELSE 100 END,
    v_new_code,
    v_inviter.id,
    v_inviter.id IS NOT NULL
  )
  RETURNING * INTO v_created;

  IF v_inviter.id IS NOT NULL THEN
    UPDATE public.profiles
    SET
      rating = LEAST(5.00, rating + 0.10),
      rating_score = rating_score + 10
    WHERE id = v_inviter.id;

    INSERT INTO public.transactions_ledger (debtor_master_id, creditor_master_id, type, amount, status, description)
    VALUES
      (v_inviter.id, v_inviter.id, 'invite_bonus', 10, 'paid', format('+10 к рейтингу за приглашение мастера (%s)', trim(p_full_name))),
      (v_created.id, v_created.id, 'invite_bonus', 10, 'paid', format('+10 к рейтингу за регистрацию по инвайту от %s', v_inviter.full_name));
  END IF;

  RETURN v_created;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_order_by_master(p_order_id uuid, p_reason text)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_master public.profiles%ROWTYPE;
  v_caller_profile uuid;
  v_clean_reason text := COALESCE(NULLIF(trim(p_reason), ''), 'Причина отмены не указана');
BEGIN
  v_caller_profile := public.current_profile_id();

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Заказ не найден';
  END IF;

  IF NOT public.is_admin() AND (v_caller_profile IS NULL OR v_order.executor_master_id <> v_caller_profile) THEN
    RAISE EXCEPTION 'Отменить заказ может только назначенный исполнитель';
  END IF;

  SELECT * INTO v_master FROM public.profiles WHERE id = v_order.executor_master_id;

  UPDATE public.orders
  SET
    status = 'new',
    work_stage = NULL,
    executor_master_id = NULL,
    is_repeat_order = true,
    cancel_reason = v_clean_reason,
    cancelled_by_master_id = v_master.id,
    cancelled_at = now(),
    client_cancel_confirmation = 'pending'
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  INSERT INTO public.app_notifications (target_role, target_master_id, order_id, title, message)
  VALUES (
    'admin',
    NULL,
    v_order.id,
    format('Отмена заказа %s', v_order.order_number),
    format('Мастер %s отменил заказ (%s). Заказ возвращён на биржу.', v_master.full_name, v_clean_reason)
  );

  IF v_order.creator_master_id IS NOT NULL THEN
    INSERT INTO public.app_notifications (target_role, target_master_id, order_id, title, message)
    VALUES (
      'master',
      v_order.creator_master_id,
      v_order.id,
      format('Повторная заявка %s', v_order.order_number),
      format('Исполнитель %s отказался от вашего заказа (%s). Заявка снова на бирже.', v_master.full_name, v_clean_reason)
    );
  END IF;

  RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_client_cancellation(p_order_id uuid, p_confirmed boolean)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_caller_profile uuid;
BEGIN
  v_caller_profile := public.current_profile_id();
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Заказ не найден';
  END IF;

  IF NOT public.is_admin() AND (v_caller_profile IS NULL OR v_order.client_id <> v_caller_profile) THEN
    RAISE EXCEPTION 'Нет прав для подтверждения отмены';
  END IF;

  UPDATE public.orders
  SET client_cancel_confirmation = CASE WHEN p_confirmed THEN 'confirmed' ELSE 'disputed' END
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  IF NOT p_confirmed AND v_order.cancelled_by_master_id IS NOT NULL THEN
    UPDATE public.profiles
    SET
      unconfirmed_cancellations = unconfirmed_cancellations + 1,
      needs_admin_review = (unconfirmed_cancellations + 1) >= 2
    WHERE id = v_order.cancelled_by_master_id;
  END IF;

  RETURN v_order;
END;
$$;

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

-- ----------------------------------------------------------------------------
-- 8. ПРАВА ДОСТУПА (GRANT) — ИСПРАВЛЕНИЕ ОШИБКИ 401 / 42501 permission denied
-- ----------------------------------------------------------------------------

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Публичный каталог и тарифы (без персональных данных)
GRANT SELECT ON public.price_list, public.app_settings TO anon, authenticated;

-- Авторизованные пользователи (контролируются политиками RLS)
GRANT SELECT, INSERT, UPDATE ON public.profiles, public.orders, public.payment_receipts, public.app_notifications TO authenticated;
GRANT SELECT ON public.transactions_ledger, public.exchange_orders, public.master_integrations_safe TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. НАЧАЛЬНЫЙ ПРАЙС-ЛИСТ (ТОЛЬКО ЕСЛИ ТАБЛИЦА ПУСТАЯ) И ОБНОВЛЕНИЕ КЭША API
-- ----------------------------------------------------------------------------

INSERT INTO public.price_list (category, title, base_price, unit, estimated_minutes, is_active)
SELECT v.category, v.title, v.base_price, v.unit, v.estimated_minutes, v.is_active
FROM (
  VALUES
    ('Смесители и раковины', 'Замена смесителя', 2500, 'шт.', 60, true),
    ('Унитазы и инсталляции', 'Установка унитаза', 4500, 'шт.', 120, true),
    ('Засоры и канализация', 'Устранение засора', 2000, 'услуга', 45, true),
    ('Счетчики и арматура', 'Замена счетчиков воды (2 шт.)', 3000, 'компл.', 75, true),
    ('Отопление и полотенцесушители', 'Монтаж полотенцесушителя', 5000, 'шт.', 150, true),
    ('Аварийный ремонт', 'Устранение протечки труб', 3500, 'узел', 90, true),
    ('Унитазы и инсталляции', 'Установка инсталляции с подвесным унитазом', 7500, 'компл.', 210, true),
    ('Счетчики и арматура', 'Замена шарового крана на стояке', 1800, 'шт.', 45, true),
    ('Засоры и канализация', 'Прочистка канализации электромеханическим тросом', 3800, 'услуга', 80, true),
    ('Смесители и раковины', 'Установка раковины с сифоном', 3200, 'шт.', 90, true)
) AS v(category, title, base_price, unit, estimated_minutes, is_active)
WHERE NOT EXISTS (SELECT 1 FROM public.price_list LIMIT 1);

NOTIFY pgrst, 'reload schema';
