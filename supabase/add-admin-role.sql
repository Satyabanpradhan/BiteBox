-- For databases that already ran schema.sql, run this statement by itself first.
alter type public.user_role add value if not exists 'admin';
