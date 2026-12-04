-- ============================================================================
-- СантехБиржа — Stage 2 PostgreSQL / Supabase Migration
-- Tables, Foreign Keys, Row Level Security (RLS), Masked Exchange View,
-- Atomic Order Acceptance RPC, and Automatic Financial Settlement RPC/Trigger
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. TABLES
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
  max_debt_limit numeric(12, 2) NOT NULL DEFAULT 5000.00 CHECK (max_debt_limit >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Insert singleton global settings row
INSERT INTO public.app_settings (id, referral_percent_enabled, referral_percent, fixed_lead_bonus, platform_fee_percent, max_debt_limit)
VALUES (1, true, 10.00, 300.00, 1.00, 5000.00)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. HELPER FUNCTIONS FOR RLS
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
-- 3. ROW LEVEL SECURITY (RLS) POLICIES
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_list ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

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

-- PRICE LIST (Publicly readable for offline caching & client catalog; Admin edits)
DROP POLICY IF EXISTS "price_list_select_all" ON public.price_list;
CREATE POLICY "price_list_select_all" ON public.price_list
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "price_list_admin_write" ON public.price_list;
CREATE POLICY "price_list_admin_write" ON public.price_list
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ORDERS (STRICT RLS: Masters CANNOT read full_address_phone on unclaimed orders)
-- Direct SELECT on public.orders is ONLY permitted if the caller is:
--   * client_id = current_profile_id()
--   * creator_master_id = current_profile_id()
--   * executor_master_id = current_profile_id()
--   * Admin
-- Open orders for the exchange feed are queried via the masked view/RPC below!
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

-- SECURE MASKED EXCHANGE VIEW (Hides full_address_phone and client_phone until claimed)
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
  o.is_urgent,
  o.created_at,
  o.completed_at,
  p.full_name AS creator_master_name,
  p.rating AS creator_master_rating
FROM public.orders o
LEFT JOIN public.profiles p ON p.id = o.creator_master_id
WHERE o.status = 'new'
  AND (public.is_master() OR public.is_admin());

GRANT SELECT ON public.exchange_orders TO authenticated;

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

-- APP SETTINGS
DROP POLICY IF EXISTS "app_settings_select_authenticated" ON public.app_settings;
CREATE POLICY "app_settings_select_authenticated" ON public.app_settings
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "app_settings_admin_update" ON public.app_settings;
CREATE POLICY "app_settings_admin_update" ON public.app_settings
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4. ATOMIC RPC FUNCTIONS (ACCEPT ORDER, COMPLETE ORDER, INVITE REGISTRATION)
-- ----------------------------------------------------------------------------

-- Atomic order acceptance: prevents race conditions and enforces block/debt rules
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
BEGIN
  v_caller_profile := public.current_profile_id();
  IF NOT public.is_admin() AND (v_caller_profile IS NULL OR v_caller_profile <> p_master_id) THEN
    RAISE EXCEPTION 'Нет прав для принятия заказа от имени другого мастера';
  END IF;

  SELECT * INTO v_settings FROM public.app_settings WHERE id = 1;

  -- Lock master row to verify active status and debt limits
  SELECT * INTO v_master
  FROM public.profiles
  WHERE id = p_master_id
  FOR UPDATE;

  IF NOT FOUND OR v_master.role NOT IN ('master', 'admin') THEN
    RAISE EXCEPTION 'Профиль мастера не найден';
  END IF;

  IF v_master.is_blocked THEN
    RAISE EXCEPTION 'Доступ к бирже приостановлен до погашения комиссии: % ₽', v_master.debt_balance;
  END IF;

  IF v_settings.max_debt_limit > 0 AND v_master.debt_balance > v_settings.max_debt_limit THEN
    RAISE EXCEPTION 'Превышен лимит долга (% ₽). Погасите комиссию для взятия новых заказов.', v_settings.max_debt_limit;
  END IF;

  -- Lock order row atomically (prevents two masters claiming simultaneously)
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

-- Atomic order completion & commission settlement (10% + fixed + 1% from app_settings)
CREATE OR REPLACE FUNCTION public.complete_order(p_order_id uuid, p_final_total numeric DEFAULT NULL)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_settings public.app_settings%ROWTYPE;
  v_final_total numeric(12, 2);
  v_platform_fee numeric(12, 2);
  v_referral_fee numeric(12, 2) := 0;
  v_lead_bonus numeric(12, 2) := 0;
  v_total_debt numeric(12, 2);
  v_caller_profile uuid;
  v_new_debt numeric(12, 2);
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

  SELECT * INTO v_settings FROM public.app_settings WHERE id = 1;

  v_final_total := GREATEST(0, ROUND(COALESCE(p_final_total, v_order.total_price), 2));
  v_platform_fee := ROUND(v_final_total * (v_settings.platform_fee_percent / 100.0), 2);

  IF v_order.creator_master_id IS NOT NULL AND v_settings.referral_percent_enabled THEN
    v_referral_fee := ROUND(v_final_total * (v_settings.referral_percent / 100.0), 2);
    v_lead_bonus := ROUND(v_settings.fixed_lead_bonus, 2);
  END IF;

  v_total_debt := v_platform_fee + v_referral_fee + v_lead_bonus;

  -- Update order status
  UPDATE public.orders
  SET
    status = 'completed',
    total_price = v_final_total,
    completed_at = now()
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  -- Record platform fee in ledger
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

  -- Record P2P referral fee and fixed lead bonus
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

    -- Credit sender master
    UPDATE public.profiles
    SET
      earned_referral_balance = earned_referral_balance + v_referral_fee + v_lead_bonus,
      rating_score = rating_score + 5
    WHERE id = v_order.creator_master_id;
  END IF;

  -- Debit executor master & auto-block if exceeding max_debt_limit
  IF v_order.executor_master_id IS NOT NULL THEN
    UPDATE public.profiles
    SET
      debt_balance = debt_balance + v_total_debt,
      completed_orders = completed_orders + 1,
      is_blocked = CASE
        WHEN v_settings.max_debt_limit > 0 AND (debt_balance + v_total_debt) > v_settings.max_debt_limit THEN true
        ELSE is_blocked
      END
    WHERE id = v_order.executor_master_id
    RETURNING debt_balance INTO v_new_debt;
  END IF;

  RETURN v_order;
END;
$$;

-- Invite registration RPC (+10 rating to both inviter and new master)
CREATE OR REPLACE FUNCTION public.register_master_with_invite(
  p_full_name text,
  p_phone text,
  p_invite_code text DEFAULT NULL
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

-- ----------------------------------------------------------------------------
-- 5. INITIAL SEED FOR UNIFIED PRICE LIST (PRODUCTION CATALOG)
-- ----------------------------------------------------------------------------

INSERT INTO public.price_list (category, title, base_price, unit, estimated_minutes, is_active)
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
ON CONFLICT DO NOTHING;
