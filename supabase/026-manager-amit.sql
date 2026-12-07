-- Rainbow Colour Lab · Album Desk · 026
-- Create manager account: amit / counteramit111 · Counter booking only.
-- Idempotent. Run once in Supabase → SQL Editor, after 023 (customer_scope).

begin;

do $$
declare
  v_id uuid;
  v_email text := 'amit@rainbowcolourlabs.com';
  v_username text := 'amit';
  v_password text := 'counteramit111';
  v_name text := 'Amit';
begin
  select id into v_id from auth.users where email = v_email;
  if v_id is null then
    v_id := gen_random_uuid();
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
      extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}',
      jsonb_build_object('username', v_username, 'full_name', v_name, 'phone', null, 'customer_scope', 'counter'),
      now(), now(), '', '', '', '', '', '', '', ''
    );
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (
      gen_random_uuid(), v_id, v_id::text,
      jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
      'email', now(), now(), now()
    );
  else
    update auth.users
    set encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf')),
        updated_at = now()
    where id = v_id;
  end if;

  insert into public.profiles (id, username, role, approved, full_name, customer_scope)
  values (v_id, v_username, 'manager', true, v_name, 'counter')
  on conflict (id) do update
    set role = 'manager',
        approved = true,
        username = excluded.username,
        full_name = coalesce(public.profiles.full_name, excluded.full_name),
        customer_scope = 'counter';
end $$;

commit;
