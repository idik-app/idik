-- ==============================================================================
-- Migration: Secure Master Users Management RPC
-- RSUD Dr. M. Soewandhie Surabaya
-- Replaces client-side service_role key with secure SECURITY DEFINER functions
-- ==============================================================================

-- 1. Fungsi mengambil daftar akun master tanpa membocorkan password_hash
create or replace function public.siirs_get_master_users()
returns table (
  id uuid,
  username text,
  role text,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
security definer
set search_path = public, extensions
as $$
  select id, username, role, created_at, updated_at
  from public.app_users
  order by created_at desc;
$$;

grant execute on function public.siirs_get_master_users() to anon, authenticated, service_role;

-- 2. Fungsi memperbarui role user secara terkontrol
create or replace function public.siirs_update_user_role(
  p_user_id uuid,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  update public.app_users
  set role = p_role,
      updated_at = now()
  where id = p_user_id;

  if not found then
    return jsonb_build_object('success', false, 'message', 'Pengguna tidak ditemukan.');
  end if;

  return jsonb_build_object('success', true);
end;
$$;

grant execute on function public.siirs_update_user_role(uuid, text) to anon, authenticated, service_role;
