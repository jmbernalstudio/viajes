// Qué transporte coger entre dos sitios, con los horarios reales de cada ciudad.
// Los datos son de Transitous (transitous.org), un servicio gratuito de voluntarios: se pregunta poco y se guarda.
import { fareOf } from './fares.js';
import { dist } from './util.js';
const KEY = 'viajes-rutas-2', WEEK = 6048e5;
let memo = {};
try { memo = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* sin memoria se vuelve a preguntar */ }
const keep = () => {
  memo = Object.fromEntries(Object.entries(memo).filter(([, v]) => Date.now() - v.at < WEEK).slice(-150));
  try { localStorage.setItem(KEY, JSON.stringify(memo)); } catch { /* lleno: no pasa nada */ }
};
const COLOR = { azul: 'azul', amarela: 'amarillo', verde: 'verde', vermelha: 'rojo' };
const KIND = { SUBWAY: 'metro', TRAM: 'tranvía', BUS: 'bus', FERRY: 'barco', FUNICULAR: 'funicular', CABLE_CAR: 'teleférico', AERIAL_LIFT: 'teleférico' };
const kind = (m) => KIND[m] || (/RAIL|SUBURBAN/.test(m) ? 'tren' : m === 'COACH' ? 'autocar' : 'transporte');
export const line = (l) => {
  const k = kind(l.mode), color = COLOR[(l.routeLongName || '').toLowerCase()];
  return color && k === 'metro' ? `metro ${color}` : k === 'tren' ? 'tren' : `${k} ${l.routeShortName || l.displayName || ''}`.trim();
};
export const place = (s) => s.name.replace(/\s*\/\s*/g, '-').replace(/\s*\(Metro\)/, '');

export const keyOf = (a, b, day, part) => [a.lat, a.lon, b.lat, b.lon].map((n) => n.toFixed(4)).join(',') + `|${day}|${part}`;
export const known = (k) => memo[k]?.r;

// El trayecto más corto, contando que cada transbordo cansa como 6 minutos más.
const choose = (d) => (d.itineraries || []).map((i) => ({ i, c: i.duration + 360 * (i.transfers || 0) })).sort((x, y) => x.c - y.c)[0]?.i || null;
export function pick(d) {
  const best = choose(d);
  if (!best) return null;
  const rides = best.legs.filter((l) => l.mode !== 'WALK');
  return { min: Math.round(best.duration / 60), kinds: [...new Set(rides.map((l) => kind(l.mode)))], rides: rides.map((l) => ({ line: line(l), from: place(l.from), to: place(l.to) })) };
}

async function ask(a, b, when, only, n = 5) {
  const q = new URLSearchParams({ fromPlace: `${a.lat},${a.lon}`, toPlace: `${b.lat},${b.lon}`, time: new Date(when).toISOString(), numItineraries: n });
  const here = fareOf(a);
  if (only) q.set('transitModes', only);
  else if (here && here === fareOf(b)) q.set('transitModes', here.modes);
  const r = await fetch(`https://api.transitous.org/api/v5/plan?${q}`, { signal: AbortSignal.timeout?.(12000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
// El trayecto entero, con el dibujo de cada tramo, para ir guiado.
// Saliendo ya, manda el que llega antes (cada transbordo cuenta como 5 minutos más).
export const plan = async (a, b, when, only) => ((await ask(a, b, when, only)).itineraries || []).map((i) => ({ i, c: +new Date(i.endTime) + 3e5 * (i.transfers || 0) })).sort((x, y) => x.c - y.c)[0]?.i || null;

// Formas de ir ahora mismo solo en autobús (o solo en metro): parada, línea, salida y llegada.
export const ONLY = { bus: 'BUS,TRAM', metro: 'SUBWAY' };
export async function options(a, b, kind) {
  const seen = new Set();
  const all = ((await ask(a, b, Date.now(), ONLY[kind], 8)).itineraries || []).flatMap((i) => {
    const rides = i.legs.filter((l) => l.mode !== 'WALK'), f = rides[0];
    if (!f) return [];
    const stop = { name: place(f.from), lat: f.from.lat, lon: f.from.lon }, w = i.legs[0].mode === 'WALK' ? i.legs[0] : null;
    return [{ stop, walk: Math.max(1, Math.round((w?.duration || dist(a, stop)) / (w?.duration ? 60 : 75))), m: Math.round(w?.distance || dist(a, stop)), end: +new Date(i.endTime), rides: rides.map((l) => ({ line: line(l), from: place(l.from), to: place(l.to), head: l.headsign || '', dep: +new Date(l.startTime) })) }];
  }).sort((x, y) => x.end + x.rides.length * 3e5 - (y.end + y.rides.length * 3e5))
    .filter((o) => { const k = o.rides.map((r) => r.line).join() + o.stop.name; return !seen.has(k) && seen.add(k); }).slice(0, 3);
  // La parada más cercana, primero; y se marca la que llega antes.
  const soon = Math.min(...all.map((o) => o.end));
  return all.sort((x, y) => x.m - y.m).map((o, n) => ({ ...o, near: all.length > 1 && !n, first: all.length > 1 && o.end === soon }));
}

const tried = new Map();
let queue = Promise.resolve();
export function find(k, when) {
  if (memo[k] || Date.now() - (tried.get(k) || 0) < 6e5) return Promise.resolve(memo[k]?.r || null);
  tried.set(k, Date.now());
  const run = async () => {
    const [p] = k.split('|'), [a, b, c, d] = p.split(',');
    const way = pick(await ask({ lat: +a, lon: +b }, { lat: +c, lon: +d }, when));
    if (way) { memo[k] = { r: way, at: Date.now() }; keep(); }
    await new Promise((ok) => setTimeout(ok, 250));
    return way;
  };
  return (queue = queue.then(run, run).catch(() => null));
}
