-- Rainbow Colour Lab · Album Desk · 023
-- Staff can be limited to counter customers, collection customers, or both.
-- Admin sets this on Users & passwords; new accounts pick it at sign-up (default both).
-- Managers and admins always see every customer.
-- Run once in Supabase → SQL Editor, after 022.

begin;

alter table public.profiles
  add column if not exists customer_scope text not null default 'both';

alter table public.profiles
  drop constraint if exists profiles_customer_scope_check;

alter table public.profiles
  add constraint profiles_customer_scope_check
  check (customer_scope in ('counter', 'collection', 'both'));

comment on column public.profiles.customer_scope is
  'Which customers a staff member may pick on New album order: counter, collection, or both. Ignored for admin and manager.';

-- Existing accounts keep "both" so nothing changes until admin edits them.
update public.profiles set customer_scope = 'both' where customer_scope is null;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_scope text := coalesce(nullif(new.raw_user_meta_data ->> 'customer_scope', ''), 'both');
begin
  if v_scope not in ('counter', 'collection', 'both') then
    v_scope := 'both';
  end if;
  insert into profiles (id, username, role, approved, full_name, phone, customer_scope)
  values (
    new.id,
    lower(coalesce(nullif(new.raw_user_meta_data ->> 'username', ''), split_part(new.email, '@', 1))),
    'staff',
    false,
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'phone', '')), ''),
    v_scope
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop function if exists public.sign_up_staff(text, text, text, text);
create or replace function public.sign_up_staff(
  p_username text,
  p_password text,
  p_full_name text,
  p_phone text,
  p_customer_scope text default 'both'
) returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_username text := lower(trim(coalesce(p_username, '')));
  v_name text := trim(coalesce(p_full_name, ''));
  v_phone text := nullif(trim(coalesce(p_phone, '')), '');
  v_scope text := coalesce(nullif(trim(p_customer_scope), ''), 'both');
  v_email text;
  v_id uuid := gen_random_uuid();
begin
  if v_username !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then
    raise exception 'Login ID must be 3–30 letters or numbers (dot, dash and underscore allowed)';
  end if;
  if length(coalesce(p_password, '')) < 6 then
    raise exception 'Password must be at least 6 characters';
  end if;
  if v_name = '' then
    raise exception 'Please enter your name';
  end if;
  if v_scope not in ('counter', 'collection', 'both') then
    raise exception 'Choose Counter, Collection, or Both';
  end if;

  v_email := v_username || '@rainbowcolourlabs.com';
  if exists (select 1 from profiles where username = v_username)
     or exists (select 1 from auth.users where email = v_email) then
    raise exception 'That login ID is already taken';
  end if;
  if (select count(*) from profiles where not approved) >= 20 then
    raise exception 'Too many accounts are waiting for approval. Please ask the admin.';
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}',
    jsonb_build_object('username', v_username, 'full_name', v_name, 'phone', v_phone, 'customer_scope', v_scope),
    now(), now(), '', '', '', '', '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text,
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
          'email', now(), now(), now());

  update profiles set customer_scope = v_scope where id = v_id;
end $$;

revoke execute on function public.sign_up_staff(text, text, text, text, text) from public, anon;
grant execute on function public.sign_up_staff(text, text, text, text, text) to anon, authenticated;

drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table (
  id uuid, username text, role text, full_name text, phone text,
  approved boolean, created_at timestamptz, last_sign_in_at timestamptz,
  customer_scope text
)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then
    raise exception 'Only admin can do this';
  end if;
  return query
    select p.id, p.username, p.role, p.full_name, p.phone, p.approved, p.created_at, u.last_sign_in_at, p.customer_scope
    from public.profiles p join auth.users u on u.id = p.id
    order by p.approved, p.role, p.username;
end $$;

revoke execute on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

create or replace function public.admin_set_customer_scope(p_user_id uuid, p_customer_scope text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admin can do this';
  end if;
  if p_customer_scope not in ('counter', 'collection', 'both') then
    raise exception 'Choose Counter, Collection, or Both';
  end if;
  if exists (select 1 from profiles where id = p_user_id and role = 'admin') then
    raise exception 'Admin accounts are not limited by customer type';
  end if;
  update profiles set customer_scope = p_customer_scope where id = p_user_id and role in ('staff', 'manager');
end $$;

revoke execute on function public.admin_set_customer_scope(uuid, text) from public, anon;
grant execute on function public.admin_set_customer_scope(uuid, text) to authenticated;

commit;

notify pgrst, 'reload schema';
