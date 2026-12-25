// Todo se guarda en el propio móvil (IndexedDB). Para pasar a una base de datos
// en la nube basta con cambiar read() y write().
const open = () => new Promise((ok, ko) => {
  const r = indexedDB.open('viajes', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ko(r.error);
});
let db;
const tx = async (mode, fn) => {
  db ??= await open();
  return new Promise((ok, ko) => {
    const t = db.transaction('kv', mode), r = fn(t.objectStore('kv'));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => ko(t.error);
  });
};
const read = () => tx('readonly', (s) => s.get('state'));
const write = (v) => tx('readwrite', (s) => s.put(v, 'state'));

export const state = { trips: [], geo: false };

export async function load() {
  const saved = await read().catch(() => null);
  if (saved) Object.assign(state, saved);
  navigator.storage?.persist?.().catch(() => {});
}

let failed = () => {};
export const onSaveError = (fn) => { failed = fn; };
let queue = Promise.resolve();
export function save() {
  const copy = JSON.parse(JSON.stringify(state));
  queue = queue.then(() => write(copy)).catch((e) => { db = null; failed(e); });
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

// Una copia puede venir de cualquier sitio: se reconstruye campo a campo.
export function parseBackup(text) {
  const data = JSON.parse(text);
  if (data?.app !== 'viajes' || !Array.isArray(data.trips)) throw new Error('formato');
  return data.trips.filter((t) => DAY.test(t?.from) && DAY.test(t?.to) && t.from <= t.to && num(t.lat) !== null && num(t.lon) !== null).map((t) => ({
    id: str(t.id, 40).replace(/[^\w-]/g, '') || 'v' + Math.random().toString(36).slice(2),
    name: str(t.name, 80) || 'Viaje', country: str(t.country, 80), lat: t.lat, lon: t.lon,
    from: t.from, to: t.to, photo: img(t.photo), tz: zone(t.tz), ...parseCities(t),
    stops: (Array.isArray(t.stops) ? t.stops : []).map((s, i) => ({
      id: 's' + i + Math.random().toString(36).slice(2), name: str(s.name, 120) || 'Sitio', desc: str(s.desc, 300), about: str(s.about, 3000),
      lat: num(s.lat), lon: num(s.lon), photo: img(s.photo), kind: str(s.kind, 10),
      wiki: s.wiki && /^[a-z]{2,3}$/.test(s.wiki.lang) ? { lang: s.wiki.lang, title: str(s.wiki.title, 200) } : null,
      day: DAY.test(s.day) ? s.day : null, done: !!s.done, time: /^\d\d:\d\d$/.test(s.time) ? s.time : '', part: s.part === 't' || s.part === 'm' ? s.part : undefined,
      alarms: Array.isArray(s.alarms) ? s.alarms.filter((a) => [0, 30, 60, 120].includes(a)) : undefined, note: str(s.note, 2000),
    })),
  }));
}
