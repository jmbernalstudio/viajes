-- Viajes: cuentas, viajes compartidos y permisos.
-- Nadie lee ni escribe un viaje si no es quien lo creó o alguien a quien ha dejado entrar.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  email text not null
);

create table public.trips (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{6,40}$'),
  owner uuid not null references auth.users (id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 8000000),
  rev bigint not null default 1,
  token uuid not null unique default gen_random_uuid(),
  updated_at timestamptz not null default now()
);
create index trips_owner on public.trips (owner);

create table public.trip_members (
  trip_id text not null references public.trips (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'ok', 'no')),
  created_at timestamptz not null default now(),
  primary key (trip_id, user_id)
);
create index trip_members_user on public.trip_members (user_id);

alter table public.profiles enable row level security;
alter table public.trips enable row level security;
alter table public.trip_members enable row level security;

-- Funciones internas, fuera de la API.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create function private.is_member(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trip_members m where m.trip_id = t and m.user_id = (select auth.uid()) and m.status = 'ok');
$$;
revoke all on function private.is_member(text) from public;
grant execute on function private.is_member(text) to authenticated;

create function private.new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name, email)
  values (new.id, coalesce(nullif(left(trim(new.raw_user_meta_data ->> 'name'), 40), ''), 'Viajero'), coalesce(new.email, ''));
  return new;
end $$;
create trigger on_new_user after insert on auth.users for each row execute function private.new_user();

create function private.trip_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.trip_members (trip_id, user_id, status) values (new.id, new.owner, 'ok');
  return new;
end $$;
create trigger on_trip_created after insert on public.trips for each row execute function private.trip_created();

create function private.trip_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.rev := old.rev + 1;
  new.updated_at := now();
  return new;
end $$;
create trigger on_trip_changed before update on public.trips for each row execute function private.trip_changed();
revoke all on function private.new_user(), private.trip_created(), private.trip_changed() from public;

-- Permisos de tabla: solo lo justo. Dueño, versión y enlace no se pueden cambiar desde la app.
revoke all on public.profiles, public.trips, public.trip_members from anon, authenticated;
grant select, delete on public.trips to authenticated;
grant insert (id, owner, data) on public.trips to authenticated;
grant update (data) on public.trips to authenticated;

create policy "leer mis viajes" on public.trips for select to authenticated
  using (owner = (select auth.uid()) or private.is_member(id));
create policy "crear viajes propios" on public.trips for insert to authenticated
  with check (owner = (select auth.uid()));
create policy "editar mis viajes" on public.trips for update to authenticated
  using (private.is_member(id)) with check (private.is_member(id));
create policy "borrar solo quien lo creó" on public.trips for delete to authenticated
  using (owner = (select auth.uid()));

-- Mis viajes con su gente. Los pendientes solo enseñan nombre, fechas y quién invita.
create function public.my_trips() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
    case when m.status = 'ok' then jsonb_build_object(
      'id', t.id, 'status', 'ok', 'rev', t.rev, 'data', t.data, 'token', t.token, 'mine', t.owner = m.user_id,
      'people', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'owner', p.id = t.owner, 'status', o.status)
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

-- Qué viaje hay detrás de un enlace.
create function public.peek_trip(link uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', t.id, 'name', t.data ->> 'name', 'from', t.data ->> 'from', 'to', t.data ->> 'to', 'by', p.name,
    'status', (select m.status from public.trip_members m where m.trip_id = t.id and m.user_id = (select auth.uid())))
  from public.trips t join public.profiles p on p.id = t.owner
  where t.token = link and (select auth.uid()) is not null;
$$;

create function public.request_access(link uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare t text; s text;
begin
  if auth.uid() is null then raise exception 'sin sesion'; end if;
  select id into t from public.trips where token = link;
  if t is null then raise exception 'enlace no valido'; end if;
  insert into public.trip_members (trip_id, user_id) values (t, auth.uid()) on conflict do nothing;
  select status into s from public.trip_members where trip_id = t and user_id = auth.uid();
  return s;
end $$;

-- Aceptar, rechazar o quitar a alguien: solo quien creó el viaje.
create function public.answer_request(trip text, person uuid, accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.trips where id = trip and owner = auth.uid()) then raise exception 'solo quien creo el viaje'; end if;
  if person = auth.uid() then raise exception 'no te puedes quitar'; end if;
  update public.trip_members set status = case when accept then 'ok' else 'no' end where trip_id = trip and user_id = person;
end $$;

create function public.leave_trip(trip text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.trips where id = trip and owner = auth.uid()) then raise exception 'es tu viaje'; end if;
  delete from public.trip_members where trip_id = trip and user_id = auth.uid() and status <> 'no';
end $$;

revoke all on function public.my_trips(), public.peek_trip(uuid), public.request_access(uuid), public.answer_request(text, uuid, boolean), public.leave_trip(text) from public, anon;
grant execute on function public.my_trips(), public.peek_trip(uuid), public.request_access(uuid), public.answer_request(text, uuid, boolean), public.leave_trip(text) to authenticated;
