-- Perfil: nombre y foto. La foto es un JPEG pequeño dentro de la propia fila.
alter table public.profiles add column avatar text
  check (avatar is null or (char_length(avatar) < 60000 and avatar ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'));

create function public.my_profile() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', name, 'avatar', avatar) from public.profiles where id = (select auth.uid());
$$;

create function public.save_profile(new_name text, new_avatar text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sin sesion'; end if;
  update public.profiles set name = left(trim(new_name), 40), avatar = new_avatar where id = auth.uid();
end $$;

create or replace function public.my_trips() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
    case when m.status = 'ok' then jsonb_build_object(
      'id', t.id, 'status', 'ok', 'rev', t.rev, 'data', t.data, 'token', t.token, 'mine', t.owner = m.user_id,
      'people', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'avatar', p.avatar, 'owner', p.id = t.owner, 'status', o.status)
                   || case when t.owner = m.user_id then jsonb_build_object('email', p.email) else '{}'::jsonb end order by o.created_at)
                 from public.trip_members o join public.profiles p on p.id = o.user_id
                 where o.trip_id = t.id and (o.status = 'ok' or (o.status = 'pending' and t.owner = m.user_id))))
    else jsonb_build_object('id', t.id, 'status', m.status, 'name', t.data ->> 'name', 'from', t.data ->> 'from', 'to', t.data ->> 'to', 'by', w.name) end
    order by t.updated_at desc), '[]'::jsonb)
  from public.trip_members m
  join public.trips t on t.id = m.trip_id
  join public.profiles w on w.id = t.owner
  where m.user_id = (select auth.uid()) and m.status <> 'no';
$$;

revoke all on function public.my_profile(), public.save_profile(text, text) from public, anon;
grant execute on function public.my_profile(), public.save_profile(text, text) to authenticated;
