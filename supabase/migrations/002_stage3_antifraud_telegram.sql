-- ============================================================================
-- СантехБиржа — Stage 3 Migration
-- Antifraud (4-digit PIN, anti-dumping floor, anti-collusion cancellations),
-- 48h Debt Grace Auto-Blocking + Payment Receipts, Before/After Storage,
-- and Telegram Notification Preferences
-- ============================================================================

-- 1. Extend app_settings with debt grace period & lower default debt threshold
ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS debt_grace_hours integer NOT NULL DEFAULT 48 CHECK (debt_grace_hours >= 0);

UPDATE public.app_settings
SET max_debt_limit = 3000, debt_grace_hours = 48
WHERE id = 1;

-- 2. Extend profiles with antifraud strikes, debt timestamps, and Telegram binding
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS oldest_unpaid_debt_at timestamptz,
  ADD COLUMN IF NOT EXISTS unconfirmed_cancellations integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS needs_admin_review boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS telegram_chat_id text,
  ADD COLUMN IF NOT EXISTS telegram_username text,
  ADD COLUMN IF NOT EXISTS telegram_notifications_enabled boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_profiles_telegram_active
  ON public.profiles(role, is_blocked, telegram_notifications_enabled)
  WHERE telegram_chat_id IS NOT NULL;

-- 3. Extend orders with PIN code, after-work photo, and repeat/cancellation metadata
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS after_photo_url text,
  ADD COLUMN IF NOT EXISTS completion_pin text NOT NULL DEFAULT (floor(1000 + random() * 9000)::text),
  ADD COLUMN IF NOT EXISTS is_repeat_order boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_by_master_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS client_cancel_confirmation text CHECK (client_cancel_confirmation IN ('pending', 'confirmed', 'disputed'));

-- Keep completion_pin invisible in public.exchange_orders view (recreate cleanly)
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

-- 4. Payment receipt submissions table ("Я оплатил комиссию")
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

ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;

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

-- 5. Notifications table (Admin + Sender master cancellation alerts)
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

ALTER TABLE public.app_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_select" ON public.app_notifications;
CREATE POLICY "notifications_select" ON public.app_notifications
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (target_role = 'master' AND target_master_id = public.current_profile_id())
  );

-- 6. Storage buckets for Before/After job photos and payment receipts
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

-- 7. Update accept_order to enforce BOTH max_debt_limit AND 48h debt_grace_hours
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

-- 8. Update complete_order with PIN/after-photo check and anti-dumping price floor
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

  -- Antifraud check 1: PIN or After-Photo required (and if PIN supplied, it MUST match)
  IF v_pin_clean <> '' THEN
    IF v_pin_clean <> v_order.completion_pin THEN
      RAISE EXCEPTION 'Неверный 4-значный PIN-код подтверждения от клиента';
    END IF;
  ELSIF v_photo_clean = '' AND COALESCE(v_order.after_photo_url, '') = '' THEN
    RAISE EXCEPTION 'Введите 4-значный PIN-код от клиента или загрузите фотоотчёт выполненной работы';
  END IF;

  -- Antifraud check 2: Anti-dumping floor from items_json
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
    after_photo_url = CASE WHEN v_photo_clean <> '' THEN v_photo_clean ELSE after_photo_url END,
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

-- 9. Anti-collusion cancellation RPCs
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
