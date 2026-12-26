// Cuenta y viajes en la nube (Supabase). La clave es pública a propósito: los
// permisos los pone la base de datos, en supabase/esquema.sql.
import { state, save, cleanTrip } from './store.js';
import { uid } from './util.js';

const local = location.hostname === 'localhost' && localStorage.getItem('viajes-pruebas');
const URL_ = local || 'https://bnjvktywmkzkivghjnmc.supabase.co';
const KEY = 'sb_publishable_3yAu_UoAVvLbAbA0njC6PA_jzEfVLGg';
const SESSION = 'viajes-sesion';

/* ---------- Sesión ---------- */
let sess = null;
const readSess = () => { try { return JSON.parse(localStorage.getItem(SESSION)); } catch { return null; } };
sess = readSess();
const setSess = (d) => {
  sess = d && { access: d.access_token, refresh: d.refresh_token, until: Date.now() + (d.expires_in - 60) * 1000, user: { id: d.user.id, email: d.user.email, name: d.user.user_metadata?.name || '' } };
  try { sess ? localStorage.setItem(SESSION, JSON.stringify(sess)) : localStorage.removeItem(SESSION); } catch { /* sin espacio */ }
};
export const user = () => (sess ? { ...sess.user, ...state.me, name: state.me?.name || sess.user.name } : null);

class CloudError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function http(path, { method = 'GET', body, token, headers } = {}) {
  let r;
  try {
    r = await fetch(URL_ + path, { method, signal: AbortSignal.timeout?.(20000), body: body === undefined ? undefined : JSON.stringify(body),
      headers: { apikey: KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } });
  } catch { throw new CloudError(0, 'sin conexión'); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new CloudError(r.status, d?.error_code || d?.code || d?.error || d?.message || '');
  return d;
}
let refreshing = null;
async function access() {
  if (!sess) throw new CloudError(401, 'sin sesión');
  if (sess.until > Date.now()) return sess.access;
  refreshing ??= (async () => {
    const other = readSess(); // otra pestaña puede haberla renovado
    if (other?.until > Date.now()) { sess = other; return; }
    try { setSess(await http('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: sess.refresh } })); } catch (e) {
      if (e.status >= 400 && e.status < 500 && e.status !== 429) setSess(null);
      throw e;
    }
  })().finally(() => { refreshing = null; });
  await refreshing;
  return sess.access;
}
const rest = async (path, o = {}) => http('/rest/v1/' + path, { ...o, token: await access() });
const rpc = (fn, body = {}) => rest('rpc/' + fn, { method: 'POST', body });

export async function signIn(email, password) {
  setSess(await http('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
}
export async function signUp(name, email, password) {
  await http('/functions/v1/registro', { method: 'POST', body: { name, email, password } });
  await signIn(email, password);
}
export async function signOut() {
  const t = await access().catch(() => null);
  if (t) await http('/auth/v1/logout?scope=local', { method: 'POST', token: t }).catch(() => {});
  setSess(null);
  const s = state.sync || {};
  state.trips = state.trips.filter((x) => !s[x.id]);
  state.sync = {}; state.waiting = []; state.deleted = []; state.me = null;
  await save();
}

/* ---------- Mezcla de cambios ---------- */
const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const eq = (a, b) => stable(a) === stable(b);
const strip = (t) => cleanTrip(t, true);

function mergeObj(b, l, r) {
  const out = {};
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) out[k] = b && eq(l[k] ?? null, b[k] ?? null) ? r[k] : l[k];
  return out;
}
function mergeList(b, l, r) {
  const at = (x) => new Map((x || []).map((o) => [o.id, o]));
  const B = at(b), L = at(l), R = at(r), keep = new Map();
  for (const id of new Set([...L.keys(), ...R.keys()])) {
    const x = L.get(id), y = R.get(id), z = B.get(id);
    if (x && y) keep.set(id, mergeObj(z, x, y));
    else if (x && (!z || !eq(x, z))) keep.set(id, x); // nuevo aquí, o cambiado aquí y quitado allí
    else if (y && (!z || !eq(y, z))) keep.set(id, y);
  }
  const ids = (x) => (x || []).map((o) => o.id);
  const first = b && eq(ids(l), ids(b)) ? ids(r) : ids(l);
  const order = [...first, ...[...ids(r), ...ids(l)].filter((id) => !first.includes(id))];
  return [...new Set(order)].filter((id) => keep.has(id)).map((id) => keep.get(id));
}
export function merge(b, l, r) {
  const { stops: bs, cities: bc, ...B } = b || {}, { stops: ls, cities: lc, ...L } = l, { stops: rs, cities: rc, ...R } = r;
  const m = mergeObj(b ? B : null, L, R);
  if (m.from > m.to) { m.from = R.from; m.to = R.to; }
  return { ...m, cities: mergeList(bc, lc, rc), stops: mergeList(bs, ls, rs) };
}

/* ---------- Sincronizar ---------- */
let hooks = { busy: () => false, changed: () => {}, status: () => {} };
export const setHooks = (h) => { hooks = { ...hooks, ...h }; };
export const info = (id) => state.sync?.[id] || null;

function applyTo(t, data) {
  const old = new Map(t.stops.map((s) => [s.id, s]));
  Object.assign(t, data, { stops: data.stops.map((s) => { const o = old.get(s.id); return o ? Object.assign(o, { part: undefined, alarms: undefined, after: undefined }, s) : s; }),
    cities: data.cities.map((c) => { const o = t.cities?.find((x) => x.id === c.id); return o?.ideas ? { ...c, ideas: o.ideas } : c; }) });
}

let pulled = 0;
async function pull() {
  const [list, me] = await Promise.all([rpc('my_trips'), rpc('my_profile')]);
  if (hooks.busy()) return false;
  const S = (state.sync ??= {}), gone = (state.deleted ??= []);
  let changed = false;
  if (me && !eq(me, state.me)) { state.me = me; changed = true; }
  const waiting = list.filter((r) => r.status === 'pending').map(({ id, name, from, to, by }) => ({ id, name, from, to, by }));
  if (!eq(waiting, state.waiting || [])) { state.waiting = waiting; changed = true; }
  const ok = list.filter((r) => r.status === 'ok');
  for (const r of ok) {
    if (gone.some((g) => g.id === r.id)) continue;
    const data = cleanTrip({ ...r.data, id: r.id }, true);
    if (!data) continue;
    const t = state.trips.find((x) => x.id === r.id), s = S[r.id];
    const meta = { token: r.token, mine: r.mine, people: r.people || [] };
    if (!t) { state.trips.push(structuredClone(data)); S[r.id] = { rev: r.rev, base: data, ...meta }; changed = true; continue; }
    if (!s || s.rev !== r.rev) {
      const now = strip(t), m = merge(s?.base, now, data);
      if (!eq(m, now)) { applyTo(t, m); changed = true; }
      S[r.id] = { rev: r.rev, base: data, ...meta };
    } else if (!eq({ token: s.token, mine: s.mine, people: s.people }, meta)) { Object.assign(s, meta); changed = true; }
  }
  // Viajes que ya no están en la cuenta: borrados en otro sitio o sin acceso. Se apartan, no se destruyen.
  for (const id of Object.keys(S)) {
    if (ok.some((r) => r.id === id)) continue;
    const i = state.trips.findIndex((t) => t.id === id);
    if (i >= 0) { const [t] = state.trips.splice(i, 1); if (S[id].mine) state.trash = [t, ...(state.trash || [])].slice(0, 5); changed = true; }
    delete S[id];
  }
  pulled = Date.now();
  return changed;
}

async function push() {
  let again = false;
  for (const g of [...(state.deleted || [])]) {
    if (g.at > Date.now() - 6000) { again = true; continue; } // margen para deshacer
    if (g.mine) await rest(`trips?id=eq.${g.id}`, { method: 'DELETE' }); else await rpc('leave_trip', { trip: g.id });
    state.deleted = state.deleted.filter((x) => x !== g);
    delete state.sync?.[g.id];
  }
  for (const t of [...state.trips]) {
    const s = state.sync?.[t.id], data = strip(t);
    if (!data || (s && eq(data, s.base))) continue;
    if (!s) {
      try {
        const [r] = await rest('trips?select=rev,token', { method: 'POST', body: { id: t.id, owner: sess.user.id, data }, headers: { Prefer: 'return=representation' } });
        (state.sync ??= {})[t.id] = { rev: r.rev, token: r.token, base: data, mine: true, people: [{ id: sess.user.id, name: user().name, avatar: state.me?.avatar || null, owner: true, status: 'ok' }] };
      } catch (e) {
        if (e.status !== 409) throw e;
        if (!hooks.busy() && !location.hash.includes(t.id)) t.id = uid(); // ese identificador es de otra persona
        again = true;
      }
      continue;
    }
    const r = await rest(`trips?id=eq.${t.id}&rev=eq.${s.rev}&select=rev`, { method: 'PATCH', body: { data }, headers: { Prefer: 'return=representation' } });
    if (r.length) { s.rev = r[0].rev; s.base = data; } else { pulled = 0; again = true; } // alguien ha guardado antes: se mezcla
  }
  return again;
}

let running = null, queued = false, timer = null;
export function sync(force) {
  if (!sess) return Promise.resolve();
  if (running) { queued = true; return running; }
  running = (async () => {
    let again = false;
    try {
      const changed = (force || Date.now() - pulled > 20000) && !hooks.busy() ? await pull() : false;
      again = await push();
      await save(true);
      hooks.status('ok');
      if (changed) hooks.changed();
    } catch (e) { hooks.status(e.status === 401 && !sess ? 'fuera' : e.status ? 'error' : 'red'); } finally { running = null; }
    if (again || queued) { queued = false; later(again ? 2500 : 300); }
  })();
  return running;
}
export function later(ms = 1200) { clearTimeout(timer); timer = setTimeout(() => sync(), ms); }
export const pending = () => state.trips.filter((t) => { const s = info(t.id); return !s || !eq(strip(t), s.base); }).length + (state.deleted?.length || 0);

/* ---------- Compartir ---------- */
export const linkOf = (id) => `${location.origin}${location.pathname}#/u/${info(id)?.token}`;
export const peek = (link) => rpc('peek_trip', { link });
export const ask = (link) => rpc('request_access', { link });
export const answer = (trip, person, accept) => rpc('answer_request', { trip, person, accept });
export async function people(id) {
  const r = (await rpc('my_trips')).find((x) => x.id === id);
  if (r && state.sync[id]) state.sync[id].people = r.people;
  save(true);
}
export async function saveProfile(name, avatar) {
  await rpc('save_profile', { new_name: name, new_avatar: avatar || null });
  state.me = { name, avatar: avatar || null };
  for (const x of Object.values(state.sync || {})) x.people?.forEach((p) => { if (p.id === sess.user.id) Object.assign(p, state.me); });
  await save(true);
}
