-- Apply after schema.sql. Refuse to proceed if existing data already has multiple admins.
do $$
begin
  if (select count(*) from public.users where role = 'admin') > 1 then
    raise exception 'More than one admin already exists. Resolve the duplicate admin roles before applying this migration.';
  end if;
end;
$$;

-- Enforce one platform admin account at the database level, including service-role updates.
create unique index if not exists users_single_platform_admin
  on public.users (role)
  where role = 'admin';
