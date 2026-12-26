// Todo se guarda en el propio móvil, por duplicado: IndexedDB (completo) y
// localStorage (sin las fotos propias). Si uno falla o se vacía, se recupera del otro.
const COPY = 'viajes-copia';
const limit = (p, ms) => Promise.race([p, new Promise((_, ko) => setTimeout(() => ko(new Error('tiempo')), ms))]);
const open = () => new Promise((ok, ko) => {
  const r = indexedDB.open('viajes', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => { r.result.onclose = () => { db = null; }; ok(r.result); };
  r.onerror = () => ko(r.error);
  r.onblocked = () => ko(new Error('ocupada'));
});
let db = null;
const once = async (mode, fn) => {
  db ??= await open();
  return new Promise((ok, ko) => {
    const t = db.transaction('kv', mode), r = fn(t.objectStore('kv'));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => ko(t.error);
  });
};
// Safari corta a veces la conexión al volver a la app: se abre otra y se repite.
const tx = async (mode, fn) => {
  for (let i = 0; ; i++) {
    try { return await limit(once(mode, fn), 3000); } catch (e) { db = null; if (i === 2) throw e; await new Promise((r) => setTimeout(r, 150)); }
  }
};
const read = () => tx('readonly', (s) => s.get('state'));
const write = (v) => tx('readwrite', (s) => s.put(v, 'state'));

const own = (src) => typeof src === 'string' && src.startsWith('data:');
const readCopy = () => { try { const v = JSON.parse(localStorage.getItem(COPY)); return Array.isArray(v?.trips) ? v : null; } catch { return null; } };
function writeCopy(v) {
  const slim = { ...v, trash: undefined, sync: Object.fromEntries(Object.entries(v.sync || {}).map(([k, { base, ...x }]) => [k, x])), trips: v.trips.map(({ ideas, cities, ...t }) => ({ ...t, photo: own(t.photo) ? null : t.photo,
    cities: cities?.map(({ ideas: _, ...c }) => c), stops: t.stops.map((s) => (own(s.photo) ? { ...s, photo: null, ownPhoto: true } : s)) })) };
  try { localStorage.setItem(COPY, JSON.stringify(slim)); return true; } catch { return false; }
}

export const state = { trips: [], geo: false, savedAt: 0 };
let ready = false;

// Lanza un error si no se puede leer: nunca se confunde "no he podido leer" con "no hay viajes".
export async function load() {
  let full = null, broken = false;
  try { full = await read(); } catch { broken = true; }
  const copy = readCopy();
  if (broken && !copy) throw new Error('lectura');
  let best = full;
  if (copy && (!full || (copy.savedAt || 0) > (full.savedAt || 0))) {
    best = copy;
    const photos = new Map((full?.trips || []).flatMap((t) => t.stops.map((s) => [s.id, s.photo])));
    best.trips.forEach((t) => t.stops.forEach((s) => { if (s.ownPhoto) { s.photo = photos.get(s.id) || null; if (s.photo) delete s.ownPhoto; } }));
  }
  if (best) Object.assign(state, best);
  ready = true;
  // Se igualan las dos copias. Si no se pudo leer la completa, no se pisa.
  if (best?.trips.length) { writeCopy(state); if (!broken && best !== full) write(JSON.parse(JSON.stringify(state))).catch(() => {}); }
  navigator.storage?.persist?.().catch(() => {});
}
// Otra pestaña ha guardado algo más nuevo.
export const isStale = () => ready && (readCopy()?.savedAt || 0) > (state.savedAt || 0);

let failed = () => {};
export const onSaveError = (fn) => { failed = fn; };
let queue = Promise.resolve();
let after = () => {};
export const onSave = (fn) => { after = fn; };
export function save(quiet) {
  if (!ready) return queue;
  if (!quiet) after();
  state.savedAt = Date.now();
  const copy = JSON.parse(JSON.stringify(state));
  const kept = writeCopy(copy);
  queue = queue.then(() => write(copy)).catch((e) => { if (!kept) failed(e); });
  return queue;
}

export const trip = (id) => state.trips.find((t) => t.id === id);

const DAY = /^\d{4}-\d\d-\d\d$/;
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const num = (v) => (Number.isFinite(v) ? v : null);
const img = (v) => (typeof v === 'string' && /^(https:\/\/|data:image\/)/.test(v) ? v : null);

const zone = (v) => { try { Intl.DateTimeFormat('es', { timeZone: v }); return v || null; } catch { return null; } };
function parseCities(t) {
  const cities = (Array.isArray(t.cities) ? t.cities : []).filter((c) => /^[\w-]{1,40}$/.test(c?.id) && num(c.lat) !== null && num(c.lon) !== null)
    .map((c) => ({ id: c.id, name: str(c.name, 80), lat: c.lat, lon: c.lon, tz: zone(c.tz) }));
  const base = Object.fromEntries(Object.entries(t.base || {}).filter(([d, id]) => DAY.test(d) && cities.some((c) => c.id === id)));
  return { cities, base };
}

// Un viaje puede venir de una copia o de otra persona: se reconstruye campo a campo.
// keep conserva los identificadores, para reconocer cada sitio entre dispositivos.
const ident = (v, min = 1) => (new RegExp(`^[\\w-]{${min},40}$`).test(v) ? v : Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4));
export function cleanTrip(t, keep) {
  if (!(DAY.test(t?.from) && DAY.test(t?.to) && t.from <= t.to && num(t.lat) !== null && num(t.lon) !== null)) return null;
  return {
    id: ident(t.id, 6), name: str(t.name, 80) || 'Viaje', country: str(t.country, 80), lat: t.lat, lon: t.lon,
    from: t.from, to: t.to, photo: img(t.photo), tz: zone(t.tz), ...parseCities(t),
    home: num(t.home?.lat) !== null && num(t.home?.lon) !== null ? { name: str(t.home.name, 120) || 'Tu casa', desc: str(t.home.desc, 200), lat: t.home.lat, lon: t.home.lon } : null,
    car: num(t.car?.lat) !== null && num(t.car?.lon) !== null ? { name: str(t.car.name, 120) || 'El coche', desc: str(t.car.desc, 200), lat: t.car.lat, lon: t.car.lon, at: num(t.car.at) } : null,
    stops: (Array.isArray(t.stops) ? t.stops : []).map((s) => ({
      id: ident(keep ? s.id : null), name: str(s.name, 120) || 'Sitio', desc: str(s.desc, 300), about: str(s.about, 3000),
      lat: num(s.lat), lon: num(s.lon), photo: img(s.photo), kind: str(s.kind, 10),
      wiki: s.wiki && /^[a-z]{2,3}$/.test(s.wiki.lang) ? { lang: s.wiki.lang, title: str(s.wiki.title, 200) } : null,
      day: DAY.test(s.day) ? s.day : null, done: !!s.done, time: /^\d\d:\d\d$/.test(s.time) ? s.time : '', part: s.part === 't' || s.part === 'm' ? s.part : undefined, after: s.after === 'home' || s.after === 'car' ? s.after : undefined,
      alarms: Array.isArray(s.alarms) ? s.alarms.filter((a) => [0, 30, 60, 120].includes(a)) : undefined, note: str(s.note, 2000),
    })),
  };
}
export function parseBackup(text) {
  const data = JSON.parse(text);
  if (data?.app !== 'viajes' || !Array.isArray(data.trips)) throw new Error('formato');
  return data.trips.map((t) => cleanTrip(t)).filter(Boolean);
}
