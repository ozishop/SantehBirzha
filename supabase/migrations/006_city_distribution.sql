-- ============================================================================
-- СантехБиржа — Миграция 006: Распределение заявок и мастеров по городам
-- Безопасно запускается в Supabase SQL Editor поверх существующей БД.
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT 'Нижний Новгород';

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT 'Нижний Новгород';

CREATE INDEX IF NOT EXISTS idx_profiles_city ON public.profiles(city);
CREATE INDEX IF NOT EXISTS idx_orders_city_status ON public.orders(city, status);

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

GRANT SELECT ON public.exchange_orders TO authenticated;

DROP FUNCTION IF EXISTS public.register_master_with_invite(text, text, text);
DROP FUNCTION IF EXISTS public.register_master_with_invite(text, text, text, text);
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

GRANT EXECUTE ON FUNCTION public.register_master_with_invite(text, text, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
