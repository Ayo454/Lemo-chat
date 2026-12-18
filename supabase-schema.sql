CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL UNIQUE,
  country_code CHAR(2),
  password_hash TEXT NOT NULL,
  about TEXT NOT NULL DEFAULT 'A softer place to stay in touch.',
  avatar_data TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  suspended BOOLEAN NOT NULL DEFAULT FALSE,
  subscription_expires_at BIGINT,
  created_at BIGINT NOT NULL
);

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS country_code CHAR(2);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS subscription_expires_at BIGINT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS about TEXT NOT NULL DEFAULT 'A softer place to stay in touch.';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS avatar_data TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'));
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS suspended BOOLEAN NOT NULL DEFAULT FALSE;

-- Older deployments had required user fields that current registration no longer writes.
DO $migration$
DECLARE
  legacy_column TEXT;
BEGIN
  FOREACH legacy_column IN ARRAY ARRAY['password_salt', 'share_token'] LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
        AND column_name = legacy_column
        AND is_nullable = 'NO'
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.users ALTER COLUMN %I DROP NOT NULL',
        legacy_column
      );
    END IF;
  END LOOP;
END;
$migration$;

CREATE TABLE IF NOT EXISTS public.pending_registrations (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  country_code CHAR(2),
  password_hash TEXT NOT NULL,
  password_salt TEXT,
  code_hash TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  sent_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL DEFAULT 0
);

ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS country_code CHAR(2);
ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS password_salt TEXT;
ALTER TABLE public.pending_registrations ALTER COLUMN password_salt DROP NOT NULL;
ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS code_hash TEXT;
ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS sent_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.pending_registrations ADD COLUMN IF NOT EXISTS created_at BIGINT NOT NULL DEFAULT 0;

-- Older deployments used required columns that current registration inserts omit.
DO $migration$
DECLARE
  legacy_column TEXT;
BEGIN
  FOREACH legacy_column IN ARRAY ARRAY['verification_hash', 'last_sent_at'] LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'pending_registrations'
        AND column_name = legacy_column
        AND is_nullable = 'NO'
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.pending_registrations ALTER COLUMN %I DROP NOT NULL',
        legacy_column
      );
    END IF;
  END LOOP;
END;
$migration$;

CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
ALTER TABLE public.sessions ADD COLUMN IF NOT EXISTS created_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE public.sessions ALTER COLUMN created_at DROP DEFAULT;
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'sessions'
      AND column_name = 'role'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.sessions ALTER COLUMN role DROP NOT NULL;
  END IF;
END;
$migration$;
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON public.sessions(user_id);

CREATE TABLE IF NOT EXISTS public.contacts (
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, contact_id),
  CHECK (user_id <> contact_id)
);
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS created_at BIGINT NOT NULL DEFAULT 0;
ALTER TABLE public.contacts ALTER COLUMN created_at DROP DEFAULT;
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'contacts'
      AND column_name = 'owner_id'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'contacts'
      AND column_name = 'user_id'
  ) THEN
    ALTER TABLE public.contacts RENAME COLUMN owner_id TO user_id;
  END IF;
END;
$migration$;
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'contacts'
      AND column_name = 'display_name'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.contacts ALTER COLUMN display_name DROP NOT NULL;
  END IF;
END;
$migration$;
CREATE INDEX IF NOT EXISTS contacts_contact_id_idx ON public.contacts(contact_id);

CREATE TABLE IF NOT EXISTS public.conversations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('direct', 'group', 'community')),
  name TEXT,
  direct_key TEXT UNIQUE,
  created_by TEXT NOT NULL REFERENCES public.users(id),
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.conversation_members (
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  joined_at BIGINT NOT NULL,
  last_read_at BIGINT NOT NULL DEFAULT 0,
  favorite BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS conversation_members_user_id_idx ON public.conversation_members(user_id);

CREATE TABLE IF NOT EXISTS public.messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES public.users(id),
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'messages'
      AND column_name = 'chat_id'
  ) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'messages'
        AND column_name = 'conversation_id'
    ) THEN
      ALTER TABLE public.messages RENAME COLUMN chat_id TO conversation_id;
    ELSE
      UPDATE public.messages
      SET conversation_id = COALESCE(conversation_id, chat_id::TEXT)
      WHERE conversation_id IS NULL;
      ALTER TABLE public.messages ALTER COLUMN chat_id DROP NOT NULL;
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'messages'
      AND column_name = 'text'
  ) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'messages'
        AND column_name = 'body'
    ) THEN
      ALTER TABLE public.messages RENAME COLUMN text TO body;
    ELSE
      UPDATE public.messages
      SET body = COALESCE(body, text)
      WHERE body IS NULL;
      ALTER TABLE public.messages ALTER COLUMN text DROP NOT NULL;
    END IF;
  END IF;
END;
$migration$;
CREATE INDEX IF NOT EXISTS messages_conversation_created_idx ON public.messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS messages_sender_created_idx ON public.messages(sender_id, created_at);

CREATE TABLE IF NOT EXISTS public.statuses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  text TEXT NOT NULL DEFAULT '',
  image_data TEXT,
  audience TEXT NOT NULL CHECK (audience IN ('friends', 'only-me', 'everyone')),
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
ALTER TABLE public.statuses ADD COLUMN IF NOT EXISTS image_data TEXT;
ALTER TABLE public.statuses ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT 'friends'
  CHECK (audience IN ('friends', 'only-me', 'everyone'));
ALTER TABLE public.statuses ALTER COLUMN audience DROP DEFAULT;
CREATE INDEX IF NOT EXISTS statuses_expiry_idx ON public.statuses(expires_at);
CREATE INDEX IF NOT EXISTS statuses_user_created_idx ON public.statuses(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.status_reactions (
  status_id TEXT NOT NULL REFERENCES public.statuses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reaction TEXT NOT NULL CHECK (reaction IN ('like', 'love', 'laugh', 'wow', 'sad')),
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (status_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.status_replies (
  id TEXT PRIMARY KEY,
  status_id TEXT NOT NULL REFERENCES public.statuses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS status_replies_status_created_idx ON public.status_replies(status_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  setting_key TEXT NOT NULL,
  setting_value TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, setting_key)
);

CREATE TABLE IF NOT EXISTS public.feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.activity_logs (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  actor_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_logs_created_idx ON public.activity_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS public.billing_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.phone_numbers (
  id TEXT PRIMARY KEY,
  phone_e164 TEXT NOT NULL UNIQUE,
  country_code CHAR(2) NOT NULL,
  country_name TEXT NOT NULL,
  price_minor BIGINT NOT NULL CHECK (price_minor > 0),
  currency CHAR(3) NOT NULL DEFAULT 'NGN',
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'assigned', 'inactive')),
  assigned_user_id TEXT REFERENCES public.users(id),
  rental_expires_at BIGINT,
  reserved_by TEXT REFERENCES public.users(id),
  reserved_until BIGINT,
  created_by TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  CHECK (
    (status = 'available' AND assigned_user_id IS NULL AND reserved_by IS NULL)
    OR (status = 'reserved' AND assigned_user_id IS NULL AND reserved_by IS NOT NULL AND reserved_until IS NOT NULL)
    OR (status = 'assigned' AND assigned_user_id IS NOT NULL AND reserved_by IS NULL)
    OR (status = 'inactive' AND reserved_by IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS phone_numbers_inventory_idx ON public.phone_numbers(country_code, status, price_minor);
CREATE INDEX IF NOT EXISTS phone_numbers_assigned_user_idx ON public.phone_numbers(assigned_user_id);

CREATE TABLE IF NOT EXISTS public.billing_orders (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  authorization_url TEXT,
  user_id TEXT NOT NULL REFERENCES public.users(id),
  order_type TEXT NOT NULL CHECK (order_type IN ('plan', 'phone')),
  phone_number_id TEXT REFERENCES public.phone_numbers(id),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency CHAR(3) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  created_at BIGINT NOT NULL,
  paid_at BIGINT,
  CHECK ((order_type = 'plan' AND phone_number_id IS NULL) OR (order_type = 'phone' AND phone_number_id IS NOT NULL))
);
ALTER TABLE public.billing_orders ADD COLUMN IF NOT EXISTS authorization_url TEXT;
CREATE INDEX IF NOT EXISTS billing_orders_user_created_idx ON public.billing_orders(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS billing_orders_one_pending_plan_idx
  ON public.billing_orders(user_id)
  WHERE order_type = 'plan' AND status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS billing_orders_one_pending_number_idx
  ON public.billing_orders(phone_number_id)
  WHERE order_type = 'phone' AND status = 'pending';

-- Normalize legacy timestamp columns to the Unix milliseconds used by the app.
DO $migration$
DECLARE
  timestamp_column RECORD;
BEGIN
  FOR timestamp_column IN
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND (table_name, column_name) IN (
        ('users', 'created_at'),
        ('users', 'subscription_expires_at'),
        ('pending_registrations', 'expires_at'),
        ('pending_registrations', 'sent_at'),
        ('pending_registrations', 'created_at'),
        ('contacts', 'created_at'),
        ('conversations', 'created_at'),
        ('conversation_members', 'joined_at'),
        ('conversation_members', 'last_read_at'),
        ('messages', 'created_at'),
        ('statuses', 'created_at'),
        ('statuses', 'expires_at'),
        ('user_settings', 'updated_at'),
        ('feedback', 'created_at'),
        ('activity_logs', 'created_at'),
        ('sessions', 'expires_at'),
        ('sessions', 'created_at'),
        ('billing_settings', 'updated_at'),
        ('phone_numbers', 'rental_expires_at'),
        ('phone_numbers', 'reserved_until'),
        ('phone_numbers', 'created_at'),
        ('phone_numbers', 'updated_at'),
        ('billing_orders', 'created_at'),
        ('billing_orders', 'paid_at')
      )
      AND data_type IN ('timestamp with time zone', 'timestamp without time zone')
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I DROP DEFAULT',
      timestamp_column.table_name,
      timestamp_column.column_name
    );
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I TYPE BIGINT USING (EXTRACT(EPOCH FROM %I) * 1000)::BIGINT',
      timestamp_column.table_name,
      timestamp_column.column_name,
      timestamp_column.column_name
    );
  END LOOP;
END;
$migration$;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pending_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.status_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.status_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.phone_numbers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_orders ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.luma_execute_sql(p_statement TEXT, p_operation TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_result JSONB;
  v_changes BIGINT;
  v_statement TEXT := REGEXP_REPLACE(p_statement, '^[[:space:]]+', '');
BEGIN
  IF p_statement IS NULL OR OCTET_LENGTH(p_statement) > 8500000 THEN
    RAISE EXCEPTION 'SQL statement is empty or too large.';
  END IF;

  IF p_operation IN ('get', 'all') THEN
    IF v_statement !~* '^SELECT([[:space:]]|$)' THEN
      RAISE EXCEPTION 'Read operations accept SELECT statements only.';
    END IF;
    IF v_statement !~* '\m(users|pending_registrations|sessions|contacts|conversations|conversation_members|messages|statuses|status_reactions|status_replies|user_settings|feedback|activity_logs|billing_settings|phone_numbers|billing_orders)\M'
      AND v_statement !~* '^SELECT[[:space:]]+1([[:space:]]|$)' THEN
      RAISE EXCEPTION 'The query does not reference an allowed Luma table.';
    END IF;
    IF v_statement ~* '\m(pg_catalog|information_schema|pg_sleep|pg_read_file|pg_write_file|dblink|lo_import|lo_export)\M' THEN
      RAISE EXCEPTION 'The query contains a restricted database reference.';
    END IF;

    EXECUTE 'SELECT COALESCE(jsonb_agg(to_jsonb(sql_result)), ''[]''::jsonb) FROM (' ||
      p_statement || ') AS sql_result'
      INTO v_result;
    IF p_operation = 'get' THEN
      RETURN v_result -> 0;
    END IF;
    RETURN COALESCE(v_result, '[]'::jsonb);
  END IF;

  IF p_operation = 'run' THEN
    IF v_statement !~* '^(INSERT[[:space:]]+INTO|UPDATE|DELETE[[:space:]]+FROM)([[:space:]]|$)' THEN
      RAISE EXCEPTION 'Write operations accept INSERT, UPDATE, or DELETE statements only.';
    END IF;
    IF v_statement !~* '^(INSERT[[:space:]]+INTO|UPDATE|DELETE[[:space:]]+FROM)[[:space:]]+(public\.)?(users|pending_registrations|sessions|contacts|conversations|conversation_members|messages|statuses|status_reactions|status_replies|user_settings|feedback|activity_logs|billing_settings|phone_numbers|billing_orders)\M'
        OR v_statement ~* '\m(pg_catalog|information_schema)\M' THEN
      RAISE EXCEPTION 'The write does not target an allowed Luma table.';
    END IF;

    EXECUTE p_statement;
    GET DIAGNOSTICS v_changes = ROW_COUNT;
    RETURN jsonb_build_object('changes', v_changes);
  END IF;

  RAISE EXCEPTION 'Unsupported SQL operation.';
END;
$function$;

CREATE OR REPLACE FUNCTION public.luma_finalize_registration(
  p_user_id TEXT,
  p_email TEXT,
  p_created_at BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_pending public.pending_registrations%ROWTYPE;
  v_user public.users%ROWTYPE;
BEGIN
  SELECT * INTO v_pending
  FROM public.pending_registrations
  WHERE email = p_email
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No signup is waiting for verification.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.users (id, name, email, phone, country_code, password_hash, created_at)
  VALUES (p_user_id, v_pending.name, v_pending.email, v_pending.phone,
    v_pending.country_code, v_pending.password_hash, p_created_at)
  RETURNING * INTO v_user;
  DELETE FROM public.pending_registrations WHERE email = p_email;
  RETURN to_jsonb(v_user);
END;
$function$;

CREATE OR REPLACE FUNCTION public.luma_add_contact(
  p_user_id TEXT,
  p_contact_id TEXT,
  p_conversation_id TEXT,
  p_created_at BIGINT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_direct_key TEXT;
  v_conversation_id TEXT;
BEGIN
  IF p_user_id = p_contact_id THEN
    RAISE EXCEPTION 'A user cannot add themselves as a contact.';
  END IF;

  INSERT INTO public.contacts (user_id, contact_id, created_at)
  VALUES (p_user_id, p_contact_id, p_created_at)
  ON CONFLICT (user_id, contact_id) DO NOTHING;
  INSERT INTO public.contacts (user_id, contact_id, created_at)
  VALUES (p_contact_id, p_user_id, p_created_at)
  ON CONFLICT (user_id, contact_id) DO NOTHING;

  IF p_user_id COLLATE "C" < p_contact_id COLLATE "C" THEN
    v_direct_key := p_user_id || ':' || p_contact_id;
  ELSE
    v_direct_key := p_contact_id || ':' || p_user_id;
  END IF;
  INSERT INTO public.conversations (id, kind, direct_key, created_by, created_at)
  VALUES (p_conversation_id, 'direct', v_direct_key, p_user_id, p_created_at)
  ON CONFLICT (direct_key) DO NOTHING;
  SELECT id INTO v_conversation_id
  FROM public.conversations
  WHERE direct_key = v_direct_key;

  INSERT INTO public.conversation_members (conversation_id, user_id, joined_at)
  VALUES (v_conversation_id, p_user_id, p_created_at),
    (v_conversation_id, p_contact_id, p_created_at)
  ON CONFLICT (conversation_id, user_id) DO NOTHING;
  RETURN v_conversation_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.luma_create_group_conversation(
  p_conversation_id TEXT,
  p_kind TEXT,
  p_name TEXT,
  p_created_by TEXT,
  p_created_at BIGINT,
  p_member_ids TEXT[]
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_member_id TEXT;
BEGIN
  IF p_kind NOT IN ('group', 'community') OR CARDINALITY(p_member_ids) < 1 OR CARDINALITY(p_member_ids) > 50 THEN
    RAISE EXCEPTION 'Invalid group details.';
  END IF;

  INSERT INTO public.conversations (id, kind, name, created_by, created_at)
  VALUES (p_conversation_id, p_kind, p_name, p_created_by, p_created_at);
  INSERT INTO public.conversation_members (conversation_id, user_id, joined_at)
  VALUES (p_conversation_id, p_created_by, p_created_at);

  FOREACH v_member_id IN ARRAY p_member_ids LOOP
    INSERT INTO public.conversation_members (conversation_id, user_id, joined_at)
    VALUES (p_conversation_id, v_member_id, p_created_at);
  END LOOP;

  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.luma_send_message(
  p_user_id TEXT,
  p_conversation_id TEXT,
  p_message_id TEXT,
  p_body TEXT,
  p_created_at BIGINT,
  p_month_start BIGINT,
  p_free_limit INTEGER,
  p_paid_limit INTEGER,
  p_sender_name TEXT,
  p_sender_avatar TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_account public.users%ROWTYPE;
  v_sent BIGINT;
  v_paid BOOLEAN;
  v_limit INTEGER;
  v_usage JSONB;
BEGIN
  SELECT * INTO v_account
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User account was not found.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id = p_conversation_id AND user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Conversation not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT COUNT(*) INTO v_sent
  FROM public.messages
  WHERE sender_id = p_user_id AND created_at >= p_month_start;
  v_paid := COALESCE(v_account.subscription_expires_at, 0) > p_created_at;
  v_limit := CASE WHEN v_paid THEN p_paid_limit ELSE p_free_limit END;
  v_usage := jsonb_build_object(
    'plan', CASE WHEN v_paid THEN 'plus' ELSE 'free' END,
    'sent', v_sent,
    'limit', v_limit,
    'remaining', GREATEST(0, v_limit - v_sent),
    'periodStartsAt', p_month_start,
    'subscriptionExpiresAt', v_account.subscription_expires_at
  );
  IF v_sent >= v_limit THEN
    RETURN jsonb_build_object('quotaExceeded', TRUE, 'usage', v_usage);
  END IF;

  INSERT INTO public.messages (id, conversation_id, sender_id, body, created_at)
  VALUES (p_message_id, p_conversation_id, p_user_id, p_body, p_created_at);

  RETURN jsonb_build_object(
    'message', jsonb_build_object(
      'id', p_message_id,
      'conversationId', p_conversation_id,
      'body', p_body,
      'createdAt', p_created_at,
      'senderId', p_user_id,
      'senderName', p_sender_name,
      'senderAvatar', p_sender_avatar
    ),
    'usage', jsonb_build_object(
      'plan', CASE WHEN v_paid THEN 'plus' ELSE 'free' END,
      'sent', v_sent + 1,
      'limit', v_limit,
      'remaining', GREATEST(0, v_limit - v_sent - 1),
      'periodStartsAt', p_month_start,
      'subscriptionExpiresAt', v_account.subscription_expires_at
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.luma_complete_billing_order(
  p_reference TEXT,
  p_amount_minor BIGINT,
  p_currency TEXT,
  p_metadata JSONB,
  p_timestamp BIGINT,
  p_plan_duration_ms BIGINT,
  p_phone_duration_ms BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_order public.billing_orders%ROWTYPE;
  v_number public.phone_numbers%ROWTYPE;
  v_changed BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_order
  FROM public.billing_orders
  WHERE reference = p_reference
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment reference was not found.' USING ERRCODE = 'P0002';
  END IF;
  IF p_amount_minor IS DISTINCT FROM v_order.amount_minor OR p_currency IS DISTINCT FROM v_order.currency THEN
    RAISE EXCEPTION 'The confirmed payment amount or currency does not match this order.';
  END IF;
  IF p_metadata ->> 'order_id' IS DISTINCT FROM v_order.id
    OR p_metadata ->> 'user_id' IS DISTINCT FROM v_order.user_id
    OR p_metadata ->> 'order_type' IS DISTINCT FROM v_order.order_type THEN
    RAISE EXCEPTION 'The confirmed payment metadata does not match this order.';
  END IF;
  IF v_order.status = 'paid' THEN
    RETURN jsonb_build_object('order', to_jsonb(v_order), 'changed', FALSE);
  END IF;
  IF v_order.status <> 'pending' THEN
    RAISE EXCEPTION 'This payment order is no longer pending.';
  END IF;

  IF v_order.order_type = 'plan' THEN
    UPDATE public.users
    SET subscription_expires_at = GREATEST(COALESCE(subscription_expires_at, 0), p_timestamp) + p_plan_duration_ms
    WHERE id = v_order.user_id;
  ELSE
    SELECT * INTO v_number
    FROM public.phone_numbers
    WHERE id = v_order.phone_number_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The phone number for this order no longer exists.';
    END IF;

    IF v_number.assigned_user_id = v_order.user_id AND v_number.status = 'assigned' THEN
      UPDATE public.phone_numbers
      SET rental_expires_at = GREATEST(COALESCE(rental_expires_at, 0), p_timestamp) + p_phone_duration_ms,
        updated_at = p_timestamp
      WHERE id = v_number.id;
    ELSIF v_number.status = 'reserved' AND v_number.reserved_by = v_order.user_id THEN
      UPDATE public.phone_numbers
      SET status = 'assigned', assigned_user_id = v_order.user_id, reserved_by = NULL,
        reserved_until = NULL, rental_expires_at = p_timestamp + p_phone_duration_ms, updated_at = p_timestamp
      WHERE id = v_number.id;
    ELSE
      RAISE EXCEPTION 'This number is no longer reserved for your order. Contact support before paying again.';
    END IF;
  END IF;

  UPDATE public.billing_orders
  SET status = 'paid', paid_at = p_timestamp
  WHERE reference = p_reference
  RETURNING * INTO v_order;
  v_changed := TRUE;
  RETURN jsonb_build_object('order', to_jsonb(v_order), 'changed', v_changed);
END;
$function$;

REVOKE ALL ON FUNCTION public.luma_execute_sql(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.luma_finalize_registration(TEXT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.luma_add_contact(TEXT, TEXT, TEXT, BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.luma_create_group_conversation(TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.luma_send_message(TEXT, TEXT, TEXT, TEXT, BIGINT, BIGINT, INTEGER, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.luma_complete_billing_order(TEXT, BIGINT, TEXT, JSONB, BIGINT, BIGINT, BIGINT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.luma_execute_sql(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.luma_finalize_registration(TEXT, TEXT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.luma_add_contact(TEXT, TEXT, TEXT, BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.luma_create_group_conversation(TEXT, TEXT, TEXT, TEXT, BIGINT, TEXT[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.luma_send_message(TEXT, TEXT, TEXT, TEXT, BIGINT, BIGINT, INTEGER, INTEGER, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.luma_complete_billing_order(TEXT, BIGINT, TEXT, JSONB, BIGINT, BIGINT, BIGINT) TO service_role;

-- Promote a trusted, already-verified account by email in the Supabase SQL Editor:
-- UPDATE public.users SET role = 'admin' WHERE lower(email) = lower('admin@example.com');
