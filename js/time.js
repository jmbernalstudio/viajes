// Puesta de sol y avisos de calendario. Todo se calcula en el móvil, sin conexión.
const rad = Math.PI / 180;

// Algoritmo del Almanac for Computers: error de uno o dos minutos.
export function sunset({ lat, lon }, iso) {
  const start = Date.UTC(+iso.slice(0, 4), 0, 0), day0 = Date.parse(iso + 'T00:00:00Z');
  const h = lon / 15, t = (day0 - start) / 864e5 + (18 - h) / 24;
  const M = 0.9856 * t - 3.289;
  const L = (M + 1.916 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 282.634 + 360) % 360;
  let ra = (Math.atan(0.91764 * Math.tan(L * rad)) / rad + 360) % 360;
  ra = (ra + Math.floor(L / 90) * 90 - Math.floor(ra / 90) * 90) / 15;
  const sin = 0.39782 * Math.sin(L * rad), cos = Math.cos(Math.asin(sin));
  const x = (Math.cos(90.833 * rad) - sin * Math.sin(lat * rad)) / (cos * Math.cos(lat * rad));
  if (x > 1 || x < -1) return null; // noche o día polar
  const T = Math.acos(x) / rad / 15 + ra - 0.06571 * t - 6.622;
  const noon = day0 + (12 - h) * 36e5;
  let ut = day0 + (((T - h) % 24) + 24) % 24 * 36e5;
  while (ut < noon) ut += 864e5;
  while (ut - noon > 864e5) ut -= 864e5;
  return ut;
}

export const clock = (ms, tz) => new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(ms);

// Hora local del destino a instante exacto, tenga la hora que tenga el móvil.
export function instant(day, time, tz) {
  const want = Date.parse(`${day}T${time}:00Z`);
  const off = (ms) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(ms).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - ms;
  };
  const first = want - off(want);
  return want - off(first);
}

const text = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
const fold = (l) => {
  const enc = new TextEncoder(), out = [];
  let cur = '';
  for (const ch of l) { if (enc.encode(cur + ch).length > 73) { out.push(cur); cur = ' '; } cur += ch; }
  return [...out, cur].join('\r\n');
};
const utc = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');

export function ics(items) {
  const l = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Viajes//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  items.forEach(({ s, tz, city }) => {
    const local = `${s.day}T${s.time}:00`.replace(/[-:]/g, '');
    const a = tz && instant(s.day, s.time, tz);
    l.push('BEGIN:VEVENT', `UID:${s.id}-${local}@viajes`, `DTSTAMP:${utc(Date.now())}`,
      tz ? `DTSTART:${utc(a)}` : `DTSTART:${local}`, 'DURATION:PT1H',
      `SUMMARY:${text(s.name)}`, `LOCATION:${text(`${s.name}, ${city}`)}`);
    if (Number.isFinite(s.lat)) l.push(`GEO:${s.lat};${s.lon}`);
    if (s.note) l.push(`DESCRIPTION:${text(s.note)}`);
    s.alarms.forEach((min) => l.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(s.name)}`, `TRIGGER:${min ? `-PT${min}M` : 'PT0S'}`, 'END:VALARM'));
    l.push('END:VEVENT');
  });
  return [...l, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
