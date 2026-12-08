-- ============================================================
-- تنبيهات تيليجرام — كلها جوه قاعدة البيانات (من غير أي سيرفر خارجي)
-- المطلوب: امتدادا pg_cron و pg_net (متاحين على الخطة المجانية)
-- ============================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- اسم الشهر بالعربي
create or replace function public.aq_ar_month(m int) returns text
language sql immutable as $$
  select (array['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'])[m];
$$;

-- نص التنبيه بالعربي المصري
create or replace function public.aq_reminder_text(
  p_name text, p_product text, p_amount numeric, p_seq int, p_count int,
  p_due date, p_remind_count int
) returns text
language plpgsql stable as $$
declare
  v_today date := (now() at time zone 'Africa/Cairo')::date;
  v_late int := (now() at time zone 'Africa/Cairo')::date - p_due;
  v_date text := extract(day from p_due)::int || ' ' || public.aq_ar_month(extract(month from p_due)::int) || ' ' || extract(year from p_due)::int;
  v_money text := trim(to_char(round(p_amount, 2), 'FM999999990.##'));
begin
  return concat_ws(E'\n',
    case when v_late > 0 then '🔴 قسط متأخر ' || v_late || ' يوم' else '⏰ قسط مستحق النهاردة' end,
    '👤 العميل: ' || coalesce(p_name, 'عميل'),
    '📦 ' || coalesce(p_product, 'منتج'),
    '💰 المبلغ: ' || v_money || ' ج',
    '🗓 القسط ' || p_seq || ' من ' || p_count || ' — الميعاد ' || v_date,
    case when coalesce(p_remind_count, 0) > 0 then '🔔 تنبيه رقم ' || (p_remind_count + 1) else null end,
    '',
    'دفعت؟ اضغط «تمام». لسه؟ اضغط «لسه» وهفكرك بكرة.'
  );
end $$;

-- المهمة اللي بتشتغل كل ١٠ دقايق
create or replace function public.aq_run_reminders()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_token text; v_chat bigint; v_hour int; v_app text; v_name text;
  r record; v_sent int := 0; v_next timestamptz;
begin
  select bot_token, chat_id, remind_hour, app_url, shop_name
    into v_token, v_chat, v_hour, v_app, v_name
    from public.aq_settings where id = 1;

  if v_token is null or length(v_token) < 10 then
    return jsonb_build_object('ok', false, 'reason', 'no_token');
  end if;
  if v_chat is null then
    return jsonb_build_object('ok', false, 'reason', 'no_chat');
  end if;

  for r in
    select i.id, i.seq, i.due_date, i.amount, i.remind_count,
           c.name, s.product, s.installments_count
      from public.aq_installments i
      join public.aq_customers c on c.id = i.customer_id
      join public.aq_sales s on s.id = i.sale_id
     where i.status = 'pending' and i.remind_at is not null and i.remind_at <= now()
     order by i.remind_at asc
     limit 40
  loop
    perform net.http_post(
      url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
      headers := '{"Content-Type":"application/json"}'::jsonb,
      body := jsonb_build_object(
        'chat_id', v_chat,
        'text', public.aq_reminder_text(r.name, r.product, r.amount, r.seq, r.installments_count, r.due_date, r.remind_count),
        'disable_web_page_preview', true,
        'reply_markup', jsonb_build_object('inline_keyboard', jsonb_build_array(
          jsonb_build_array(
            jsonb_build_object('text', '✅ تمام', 'url', coalesce(v_app, '') || '#pay=' || r.id),
            jsonb_build_object('text', '⏳ لسه', 'url', coalesce(v_app, '') || '#later=' || r.id)
          )
        ))
      ),
      timeout_milliseconds := 15000
    );

    -- التنبيه الجاي: بكرة نفس الساعة (بتوقيت القاهرة)
    v_next := ((date_trunc('day', now() at time zone 'Africa/Cairo') + interval '1 day')
               + make_interval(hours => v_hour)) at time zone 'Africa/Cairo';

    update public.aq_installments
       set remind_at = v_next,
           last_reminded_at = now(),
           remind_count = remind_count + 1
     where id = r.id;
    v_sent := v_sent + 1;
  end loop;

  insert into public.aq_log(kind, ok, detail) values ('remind', true, 'sent=' || v_sent);
  return jsonb_build_object('ok', true, 'sent', v_sent);
end $$;

revoke all on function public.aq_run_reminders() from public;
grant execute on function public.aq_run_reminders() to authenticated, service_role;

-- ---------- الجدولة ----------
do $$ begin perform cron.unschedule('aq_remind'); exception when others then null; end $$;
select cron.schedule('aq_remind', '*/10 * * * *', $job$ select public.aq_run_reminders(); $job$);

-- للمتابعة:
-- select * from cron.job;
-- select id, status_code, content, created_at from net._http_response order by created_at desc limit 10;
