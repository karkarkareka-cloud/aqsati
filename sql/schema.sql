-- ============================================================
-- «أقساطي» — قاعدة بيانات مستقلة تمامًا (لا تلمس تطبيق المطاعم ولا المشاوير)
-- كل الجداول ببادئة aq_
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- الإعدادات (سرية: لا يقرأها إلا owner عبر دوال definer) ----------
create table if not exists public.aq_settings (
  id            int primary key default 1 check (id = 1),
  owner_uid     uuid,
  bot_token     text,
  chat_id       bigint,
  webhook_secret text not null default encode(gen_random_bytes(16), 'hex'),
  remind_hour   int not null default 11 check (remind_hour between 0 and 23),
  shop_name     text not null default 'أقساطي',
  app_url       text,
  created_at    timestamptz not null default now()
);
insert into public.aq_settings (id) values (1) on conflict do nothing;

alter table public.aq_settings enable row level security;
-- لا توجد أي سياسة: لا anon ولا authenticated يقرأ أو يكتب هنا.
revoke all on public.aq_settings from anon, authenticated;

-- هل المستخدم الحالي هو صاحب التطبيق؟
create or replace function public.aq_is_owner()
returns boolean
language sql stable security definer set search_path = public
as $$
  select auth.uid() is not null
     and auth.uid() = (select owner_uid from public.aq_settings where id = 1);
$$;
revoke all on function public.aq_is_owner() from public;
grant execute on function public.aq_is_owner() to authenticated;

-- ---------- العملاء ----------
create table if not exists public.aq_customers (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  phone      text,
  address    text,
  note       text,
  created_at timestamptz not null default now()
);

-- ---------- البيعات ----------
create table if not exists public.aq_sales (
  id                 uuid primary key default gen_random_uuid(),
  customer_id        uuid not null references public.aq_customers(id) on delete cascade,
  product            text not null,
  total              numeric(12,2) not null check (total > 0),
  down_payment       numeric(12,2) not null default 0 check (down_payment >= 0),
  installments_count int not null check (installments_count between 1 and 120),
  first_due          date not null,
  notes              text,
  created_at         timestamptz not null default now()
);
create index if not exists aq_sales_customer_idx on public.aq_sales(customer_id);

-- ---------- الأقساط ----------
create table if not exists public.aq_installments (
  id               uuid primary key default gen_random_uuid(),
  sale_id          uuid not null references public.aq_sales(id) on delete cascade,
  customer_id      uuid not null references public.aq_customers(id) on delete cascade,
  seq              int not null,
  due_date         date not null,
  amount           numeric(12,2) not null,
  status           text not null default 'pending' check (status in ('pending','paid')),
  paid_at          timestamptz,
  paid_amount      numeric(12,2),
  remind_at        timestamptz,
  last_reminded_at timestamptz,
  remind_count     int not null default 0,
  created_at       timestamptz not null default now()
);
create index if not exists aq_inst_due_idx on public.aq_installments(status, due_date);
create index if not exists aq_inst_customer_idx on public.aq_installments(customer_id);
create index if not exists aq_inst_remind_idx on public.aq_installments(remind_at) where status = 'pending';

-- ---------- المستندات (صور البطاقة + إيصالات الأمانة) ----------
create table if not exists public.aq_documents (
  id          uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.aq_customers(id) on delete cascade,
  sale_id     uuid references public.aq_sales(id) on delete set null,
  kind        text not null check (kind in ('id_front','id_back','receipt')),
  path        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists aq_docs_customer_idx on public.aq_documents(customer_id);

-- ---------- سجل التنبيهات ----------
create table if not exists public.aq_log (
  id         bigserial primary key,
  created_at timestamptz not null default now(),
  kind       text,
  ref        text,
  ok         boolean,
  detail     text
);

-- ---------- RLS: المالك فقط ----------
alter table public.aq_customers    enable row level security;
alter table public.aq_sales        enable row level security;
alter table public.aq_installments enable row level security;
alter table public.aq_documents    enable row level security;
alter table public.aq_log          enable row level security;

do $$
declare t text;
begin
  foreach t in array array['aq_customers','aq_sales','aq_installments','aq_documents','aq_log'] loop
    execute format('drop policy if exists %I_sel on public.%I', t, t);
    execute format('drop policy if exists %I_ins on public.%I', t, t);
    execute format('drop policy if exists %I_upd on public.%I', t, t);
    execute format('drop policy if exists %I_del on public.%I', t, t);
    execute format('create policy %I_sel on public.%I for select to authenticated using (public.aq_is_owner())', t, t);
    execute format('create policy %I_ins on public.%I for insert to authenticated with check (public.aq_is_owner())', t, t);
    execute format('create policy %I_upd on public.%I for update to authenticated using (public.aq_is_owner()) with check (public.aq_is_owner())', t, t);
    execute format('create policy %I_del on public.%I for delete to authenticated using (public.aq_is_owner())', t, t);
  end loop;
end $$;

-- ---------- تخزين خاص للصور ----------
insert into storage.buckets (id, name, public)
values ('aq-docs', 'aq-docs', false)
on conflict (id) do nothing;

drop policy if exists aq_docs_all on storage.objects;
create policy aq_docs_all on storage.objects for all to authenticated
  using (bucket_id = 'aq-docs' and public.aq_is_owner())
  with check (bucket_id = 'aq-docs' and public.aq_is_owner());

-- ============================================================
-- دوال العمليات (تعمل كـ definer مع التحقق من المالك)
-- ============================================================

-- إنشاء بيعة + جدول الأقساط في عملية واحدة
create or replace function public.aq_create_sale(
  p_name        text,
  p_phone       text,
  p_address     text,
  p_product     text,
  p_total       numeric,
  p_down        numeric,
  p_count       int,
  p_first       date,
  p_notes       text,
  p_installments jsonb,
  p_customer_id uuid default null
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_cust uuid;
  v_sale uuid;
  v_hour int;
begin
  if not public.aq_is_owner() then
    raise exception 'غير مصرح';
  end if;
  if p_count is null or p_count < 1 then
    raise exception 'عدد الأقساط غير صحيح';
  end if;
  if jsonb_typeof(p_installments) <> 'array' or jsonb_array_length(p_installments) <> p_count then
    raise exception 'جدول الأقساط مش مطابق للعدد';
  end if;

  select coalesce(remind_hour, 11) into v_hour from public.aq_settings where id = 1;

  if p_customer_id is null then
    insert into public.aq_customers (name, phone, address)
    values (btrim(p_name), nullif(btrim(coalesce(p_phone,'')), ''), nullif(btrim(coalesce(p_address,'')), ''))
    returning id into v_cust;
  else
    v_cust := p_customer_id;
  end if;

  insert into public.aq_sales (customer_id, product, total, down_payment, installments_count, first_due, notes)
  values (v_cust, btrim(p_product), p_total, coalesce(p_down,0), p_count, p_first, nullif(btrim(coalesce(p_notes,'')),''))
  returning id into v_sale;

  insert into public.aq_installments (sale_id, customer_id, seq, due_date, amount, remind_at)
  select v_sale, v_cust, x.seq, x.due_date, x.amount,
         ((x.due_date + make_interval(hours => v_hour))::timestamp at time zone 'Africa/Cairo')
  from jsonb_to_recordset(p_installments) as x(seq int, due_date date, amount numeric);

  return v_sale;
end $$;

-- تسجيل قسط مدفوع
create or replace function public.aq_mark_paid(
  p_id uuid, p_amount numeric default null, p_at timestamptz default null
) returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not public.aq_is_owner() then raise exception 'غير مصرح'; end if;
  update public.aq_installments
     set status = 'paid',
         paid_at = coalesce(p_at, now()),
         paid_amount = coalesce(p_amount, amount),
         remind_at = null
   where id = p_id;
end $$;

-- رجوع عن الدفع
create or replace function public.aq_mark_unpaid(p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_hour int;
begin
  if not public.aq_is_owner() then raise exception 'غير مصرح'; end if;
  select coalesce(remind_hour, 11) into v_hour from public.aq_settings where id = 1;
  update public.aq_installments
     set status = 'pending',
         paid_at = null,
         paid_amount = null,
         remind_at = ((due_date + make_interval(hours => v_hour))::timestamp at time zone 'Africa/Cairo')
   where id = p_id;
end $$;

-- تأجيل تنبيه قسط ليوم واحد (يستخدمه زر «لسه»)
create or replace function public.aq_snooze(p_id uuid, p_days int default 1)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_hour int;
begin
  if not public.aq_is_owner() then raise exception 'غير مصرح'; end if;
  select coalesce(remind_hour, 11) into v_hour from public.aq_settings where id = 1;
  update public.aq_installments
     set remind_at = ((date_trunc('day', now() at time zone 'Africa/Cairo')
                       + make_interval(days => coalesce(p_days, 1))
                       + make_interval(hours => v_hour)) at time zone 'Africa/Cairo')
   where id = p_id and status = 'pending';
end $$;

revoke all on function public.aq_create_sale(text,text,text,text,numeric,numeric,int,date,text,jsonb,uuid) from public;
revoke all on function public.aq_mark_paid(uuid,numeric,timestamptz) from public;
revoke all on function public.aq_mark_unpaid(uuid) from public;
revoke all on function public.aq_snooze(uuid,int) from public;
grant execute on function public.aq_create_sale(text,text,text,text,numeric,numeric,int,date,text,jsonb,uuid) to authenticated;
grant execute on function public.aq_mark_paid(uuid,numeric,timestamptz) to authenticated;
grant execute on function public.aq_mark_unpaid(uuid) to authenticated;
grant execute on function public.aq_snooze(uuid,int) to authenticated;

-- ============================================================
-- إعدادات يقرأها/يكتبها التطبيق (بدون كشف التوكن)
-- ============================================================
alter table public.aq_settings add column if not exists callback_mode boolean not null default true;

create or replace function public.aq_get_settings()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare r record;
begin
  if not public.aq_is_owner() then raise exception 'غير مصرح'; end if;
  select * into r from public.aq_settings where id = 1;
  return jsonb_build_object(
    'has_token', (r.bot_token is not null and length(r.bot_token) > 10),
    'chat_id', r.chat_id,
    'remind_hour', r.remind_hour,
    'shop_name', r.shop_name,
    'app_url', r.app_url,
    'callback_mode', r.callback_mode
  );
end $$;

create or replace function public.aq_save_settings(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.aq_is_owner() then raise exception 'غير مصرح'; end if;
  update public.aq_settings set
    bot_token   = case when p ? 'bot_token' then nullif(btrim(p->>'bot_token'), '') else bot_token end,
    chat_id     = case when p ? 'chat_id' then nullif(p->>'chat_id','')::bigint else chat_id end,
    remind_hour = case when p ? 'remind_hour' then (p->>'remind_hour')::int else remind_hour end,
    shop_name   = case when p ? 'shop_name' then coalesce(nullif(btrim(p->>'shop_name'),''), shop_name) else shop_name end,
    app_url     = case when p ? 'app_url' then nullif(btrim(p->>'app_url'),'') else app_url end,
    callback_mode = case when p ? 'callback_mode' then (p->>'callback_mode')::boolean else callback_mode end
  where id = 1;
  return public.aq_get_settings();
end $$;

-- التوكن بيرجع للمالك بس (لأزرار التجربة وربط الشات)
create or replace function public.aq_get_bot_token()
returns text
language plpgsql stable security definer set search_path = public
as $$
declare v text;
begin
  if not public.aq_is_owner() then raise exception 'غير مصرح'; end if;
  select bot_token into v from public.aq_settings where id = 1;
  return v;
end $$;

revoke all on function public.aq_get_settings() from public;
revoke all on function public.aq_save_settings(jsonb) from public;
revoke all on function public.aq_get_bot_token() from public;
grant execute on function public.aq_get_settings() to authenticated;
grant execute on function public.aq_save_settings(jsonb) to authenticated;
grant execute on function public.aq_get_bot_token() to authenticated;
