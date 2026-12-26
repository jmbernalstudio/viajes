// Ir guiado de donde estás al siguiente sitio: la línea por las calles, el próximo giro y lo que falta.
// Andando y en coche: OSRM de FOSSGIS (routing.openstreetmap.de). Metro y bus: Transitous. Gratuitos: se pregunta poco.
import { dist } from './util.js';
import { plan, line, place } from './ways.js';

const R = Math.PI / 180;
// Texto con los puntos de la línea, como lo mandan los servicios de rutas.
export function decode(txt, precision) {
  const out = [], f = 10 ** precision;
  let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, m = 1, b; do { b = txt.charCodeAt(i++) - 63; r += (b & 31) * m; m *= 32; } while (b >= 32); return r % 2 ? -(r + 1) / 2 : r / 2; };
  while (i < txt.length) { lat += next(); lon += next(); out.push([lat / f, lon / f]); }
  return out;
}
const ll = (p) => [p.lat, p.lon], far = (a, b) => dist({ lat: a[0], lon: a[1] }, { lat: b[0], lon: b[1] });

const SIDE = { left: 'a la izquierda', right: 'a la derecha', 'slight left': 'ligeramente a la izquierda', 'slight right': 'ligeramente a la derecha', 'sharp left': 'todo a la izquierda', 'sharp right': 'todo a la derecha', straight: 'recto', uturn: 'da la vuelta' };
function say(s) {
  const { type, modifier: m, exit } = s.maneuver;
  if (type === 'arrive') return { t: 'Llegas', m: 'arrive' };
  if (/round|rotary/.test(type)) return { t: exit ? `Rotonda, salida ${exit}` : 'Entra en la rotonda', m };
  if (type === 'off ramp') return { t: `Sal ${SIDE[m] || 'por la salida'}`, m };
  if (m === 'uturn') return { t: 'Da la vuelta', m };
  if (!m || m === 'straight') return { t: 'Sigue recto', m: 'straight' };
  return { t: `Gira ${SIDE[m]}`, m };
}
async function streets(a, b, mode) {
  const r = await fetch(`https://routing.openstreetmap.de/routed-${mode === 'car' ? 'car' : 'foot'}/route/v1/driving/${[a, b].map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';')}?overview=full&geometries=polyline&steps=true`, { signal: AbortSignal.timeout?.(12000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = (await r.json()).routes?.[0];
  if (!d) throw new Error('sin ruta');
  let m = 0;
  const steps = d.legs[0].steps.map((s) => { const x = { at: m, ...say(s), name: s.name || s.ref || '' }; m += s.distance; return x; }).filter((s, i) => i && !(s.m === 'straight' && !s.name));
  return { mode, sec: d.duration, parts: [{ kind: mode, pts: [...decode(d.geometry, 5), ll(b)] }], steps };
}
async function transit(a, b, only) {
  const best = await plan(a, b, Date.now(), only);
  if (!best || best.legs.every((l) => l.mode === 'WALK')) return streets(a, b, 'walk');
  const parts = best.legs.map((l) => {
    const g = l.legGeometry, from = ll(l.from), to = ll(l.to);
    // La precisión cambia según la versión del servicio: vale la que empieza donde toca.
    const pts = g?.points ? [g.precision, 6, 7, 5].filter(Boolean).map((p) => decode(g.points, p)).find((x) => x.length > 1 && far(x[0], from) < 3000) : null;
    const walk = l.mode === 'WALK';
    return { kind: walk ? 'walk' : 'ride', pts: pts || [from, to], ...(walk ? {} : { line: line(l), from: place(l.from), to: place(l.to), dep: l.startTime, head: l.headsign || '' }) };
  });
  return { mode: 'transit', sec: best.duration, end: best.endTime, parts, steps: [] };
}
export async function route(a, b, mode, only) {
  const r = await (mode === 'transit' ? transit(a, b, only) : streets(a, b, mode));
  // Todos los puntos seguidos, con los metros recorridos hasta cada uno.
  r.pts = []; r.cum = []; r.part = [];
  r.parts.forEach((p, i) => p.pts.forEach((x) => { r.cum.push(r.pts.length ? r.cum.at(-1) + far(r.pts.at(-1), x) : 0); r.pts.push(x); r.part.push(i); }));
  r.len = r.cum.at(-1);
  if (!(r.len >= 0) || r.pts.length < 2) throw new Error('ruta rota');
  return r;
}

// Por dónde vas de la línea: el punto más cercano, cuánto te has separado y cuánto llevas.
export function snap(r, p) {
  let best = { off: Infinity };
  const kx = 111320 * Math.cos(p.lat * R), ky = 110540;
  for (let i = 0; i < r.pts.length - 1; i++) {
    const ax = (r.pts[i][1] - p.lon) * kx, ay = (r.pts[i][0] - p.lat) * ky, bx = (r.pts[i + 1][1] - p.lon) * kx, by = (r.pts[i + 1][0] - p.lat) * ky;
    const dx = bx - ax, dy = by - ay, q = dx * dx + dy * dy, k = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0, off = Math.hypot(ax + k * dx, ay + k * dy);
    if (off < best.off - 0.5) best = { off, i, at: [r.pts[i][0] + k * (r.pts[i + 1][0] - r.pts[i][0]), r.pts[i][1] + k * (r.pts[i + 1][1] - r.pts[i][1])], done: r.cum[i] + k * (r.cum[i + 1] - r.cum[i]) };
  }
  return best;
}
// Lo que queda de línea, por tramos, desde donde estás.
export const rest = (r, s) => r.parts.map((p, n) => ({ ...p, pts: [...(r.part[s.i] === n ? [s.at] : []), ...r.pts.filter((_, i) => i > s.i && r.part[i] === n)] })).filter((p) => p.pts.length > 1);
export const bearing = (a, b) => (Math.atan2((b.lon - a.lon) * Math.cos(a.lat * R), b.lat - a.lat) / R + 360) % 360;
