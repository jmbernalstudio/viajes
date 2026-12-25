export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// --- Fechas. Siempre 'AAAA-MM-DD' y a mediodía UTC, para que un cambio de hora no mueva el día.
const at = (iso) => new Date(iso + 'T12:00:00Z');
const f = (opts) => { const x = new Intl.DateTimeFormat('es-ES', { ...opts, timeZone: 'UTC' }); return (iso) => x.format(at(iso)); };
export const fmtLong = f({ weekday: 'long', day: 'numeric', month: 'long' });
export const fmtShort = f({ weekday: 'short', day: 'numeric' });
export const fmtWeekday = f({ weekday: 'short' });
export const fmtDay = f({ day: 'numeric', month: 'short' });
export const fmtMonth = f({ month: 'long', year: 'numeric' });
const fmtDM = f({ day: 'numeric', month: 'short' });
const fmtDMY = f({ day: 'numeric', month: 'short', year: 'numeric' });

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const addDays = (iso, n) => { const d = at(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const diffDays = (a, b) => Math.round((at(b) - at(a)) / 864e5);
export const daysOf = (t) => Array.from({ length: diffDays(t.from, t.to) + 1 }, (_, i) => addDays(t.from, i));
export const fmtRange = (a, b) => {
  if (a === b) return fmtDMY(a);
  if (a.slice(0, 7) === b.slice(0, 7)) return `${+a.slice(8)} – ${fmtDMY(b)}`;
  return `${fmtDM(a)} – ${fmtDMY(b)}`;
};
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// --- Distancias
export const dist = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
};
export const hasPos = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon);
export const fmtDist = (m) => {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  const km = m / 1000;
  return `${km.toLocaleString('es-ES', { maximumFractionDigits: km < 20 ? 1 : 0 })} km`;
};
// La distancia es en línea recta; por calle se anda en torno a un 30 % más, a unos 80 m por minuto.
export const walkMin = (m) => Math.max(1, Math.round((m * 1.3) / 80));
export const fmtWalk = (m) => {
  const w = walkMin(m);
  return w > 90 ? '' : `unos ${w} min andando`;
};

// Cómo conviene ir de un sitio a otro.
export const wayOf = (m) => (walkMin(m) <= 25 ? 'walk' : m < 30000 ? 'transit' : 'car');
export const wayText = (m) => ({ walk: 'andando', transit: 'en metro o bus', car: 'en coche o tren' })[wayOf(m)];
export const wayInfo = (m) => (wayOf(m) === 'walk' ? `${fmtDist(m)}, unos ${walkMin(m)} min` : fmtDist(m));

// Encadena siempre el sitio más cercano al anterior.
export const nearestOrder = (stops, start) => {
  const left = stops.filter(hasPos), out = [];
  let cur = start && hasPos(start) ? start : left.shift();
  if (!cur) return stops;
  if (cur !== start) out.push(cur);
  while (left.length) {
    let k = 0;
    left.forEach((s, i) => { if (dist(cur, s) < dist(cur, left[k])) k = i; });
    cur = left.splice(k, 1)[0];
    out.push(cur);
  }
  return [...out, ...stops.filter((s) => !hasPos(s))];
};
