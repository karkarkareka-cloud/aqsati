-- ============================================================
-- اختبارات «أقساطي» — تتشغل بعد schema.sql و reminders.sql
-- بتشغّل كل حاجة على بيانات تيست وتمسحها في الآخر
-- ============================================================

-- 1) المالك
-- select owner_uid from public.aq_settings;

-- 2) بيعة تيست: قسط مستحق النهاردة + قسط متأخر + قسط جاي
-- (نشغّلها من التطبيق أو من REST بـ authenticated)

-- 3) أهم اختبار: هل التنبيه بيتبعت فعلًا لتيليجرام؟
-- select public.aq_run_reminders();
-- وبعد ثانية:
-- select status_code, content::jsonb->'ok' as tg_ok,
--        content::jsonb->'result'->>'message_id' as message_id,
--        created_at
--   from net._http_response order by created_at desc limit 5;

-- 4) بعد ما ندوس «تمام» (aq_mark_paid): القسط يبقى paid و remind_at = null
-- select id, status, paid_at, remind_at from public.aq_installments order by due_date;

-- 5) بعد «لسه» (aq_snooze): remind_at = بكرة الساعة remind_hour بتوقيت القاهرة
-- select id, remind_at at time zone 'Africa/Cairo' as cairo_time from public.aq_installments where status='pending';

-- 6) العزل: anon ميقدرش يقرأ ولا يكتب
-- (من التيرمنال بمفتاح anon)
-- curl -s "https://<REF>.supabase.co/rest/v1/aq_customers?select=*" -H "apikey: <ANON>"
--   => []

-- 7) تنظيف بيانات التيست
-- delete from public.aq_customers where name like '%تيست%';
-- delete from public.aq_log;
