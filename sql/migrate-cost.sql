-- تكلفة المنتج ونسبة المكسب على البيعة
alter table public.aq_sales add column if not exists cost numeric(12,2);
alter table public.aq_sales add column if not exists margin_pct numeric(6,2);

drop function if exists public.aq_create_sale(text,text,text,text,numeric,numeric,int,date,text,jsonb,uuid);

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
  p_customer_id uuid default null,
  p_cost        numeric default null,
  p_margin_pct  numeric default null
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

  insert into public.aq_sales (customer_id, product, total, down_payment, installments_count, first_due, notes, cost, margin_pct)
  values (v_cust, btrim(p_product), p_total, coalesce(p_down,0), p_count, p_first,
          nullif(btrim(coalesce(p_notes,'')),''), p_cost, p_margin_pct)
  returning id into v_sale;

  insert into public.aq_installments (sale_id, customer_id, seq, due_date, amount, remind_at)
  select v_sale, v_cust, x.seq, x.due_date, x.amount,
         ((x.due_date + make_interval(hours => v_hour))::timestamp at time zone 'Africa/Cairo')
  from jsonb_to_recordset(p_installments) as x(seq int, due_date date, amount numeric);

  return v_sale;
end $$;

revoke all on function public.aq_create_sale(text,text,text,text,numeric,numeric,int,date,text,jsonb,uuid,numeric,numeric) from public;
grant execute on function public.aq_create_sale(text,text,text,text,numeric,numeric,int,date,text,jsonb,uuid,numeric,numeric) to authenticated;
