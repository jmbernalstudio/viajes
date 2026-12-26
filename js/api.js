// Fuentes abiertas, sin clave:
//  - Wikipedia: sitios conocidos, fotos, textos y coordenadas
//  - OpenStreetMap (Nominatim): restaurantes, hoteles y direcciones
//  - Open-Meteo: ciudades y previsión del tiempo
import { norm, dist } from './util.js';

// El pueblo portugués es Nazaré; «Nazaret» es la ciudad de Israel.
export const fixName = (p) => (/^nazaret$/i.test(p.name || '') && p.lat > 39 && p.lat < 40 && p.lon < -8 ? { ...p, name: 'Nazaré' } : p);

const get = async (url, params, signal) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  signal?.addEventListener('abort', () => ctl.abort());
  try {
    const r = await fetch(url + '?' + new URLSearchParams(params), { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
};

export async function cities(q, signal) {
  const d = await get('https://geocoding-api.open-meteo.com/v1/search', { name: q, language: 'es', count: 10 }, signal);
  return (d.results || []).map((c) => ({ name: c.name, country: c.country || '', region: c.admin1 || '', lat: c.latitude, lon: c.longitude, tz: c.timezone || null })).map(fixName);
}

const badImg = /\.svg|logo|flag|bandera|escudo|coat_of|map[a_]|locator|blank/i;
const wiki = async (lang, params, signal) => {
  const d = await get(`https://${lang}.wikipedia.org/w/api.php`, {
    action: 'query', format: 'json', formatversion: 2, origin: '*', generator: 'search',
    prop: 'pageimages|coordinates|description', piprop: 'thumbnail', pithumbsize: 960, pilimit: 50, colimit: 50, ...params,
  }, signal);
  return (d.query?.pages || []).filter((p) => p.coordinates?.[0]).sort((a, b) => a.index - b.index).map((p) => {
    const src = p.thumbnail?.source?.split('?')[0];
    return {
      name: p.title.replace(/ \([^)]*\)$/, ''), desc: p.description || '',
      lat: p.coordinates[0].lat, lon: p.coordinates[0].lon,
      photo: src && !badImg.test(decodeURIComponent(src)) ? src : null,
      wiki: { lang, title: p.title }, kind: 'pin',
    };
  }).map(fixName);
};

const clean = (q) => q.replace(/["~:*?\\/|]/g, ' ').trim();
const near = (t, km) => `nearcoord:${km}km,${t.lat},${t.lon}`;

export async function searchPlaces(q, t, signal) {
  const params = { gsrsearch: `${clean(q)} ${near(t, 70)}`, gsrlimit: 10 };
  // Más lejos y perdonando una letra: "Nazaret" también encuentra Nazaré.
  const loose = clean(q).split(/\s+/).map((w) => (w.length > 4 ? w + '~1' : w)).join(' ');
  const wide = wiki('es', { gsrsearch: `${loose} ${near(t, 250)}`, gsrlimit: 8 }, signal).catch(() => []);
  const [es, en] = await Promise.allSettled([wiki('es', params, signal), wiki('en', params, signal)]);
  if (es.status === 'rejected' && en.status === 'rejected') throw es.reason;
  const list = es.value || [], words = norm(clean(q)).split(/\s+/);
  // La Wikipedia en inglés solo completa: sitios que faltan en la española y se llaman como lo buscado.
  const more = (en.value || []).filter((p) => words.every((w) => norm(p.name).includes(w)) && !list.some((o) => dist(o, p) < 60));
  const hits = (p) => words.filter((w) => norm(p.name).includes(w.slice(0, Math.max(4, w.length - 1)))).length;
  const far = (await wide).filter((p) => hits(p) && ![...more, ...list].some((o) => o.wiki.title === p.wiki.title));
  // Si cerca no hay nada con ese nombre, lo de lejos va primero.
  const nearList = [...more, ...list];
  return (nearList.some(hits) ? [...nearList.slice(0, 8), ...far] : [...far, ...nearList]).slice(0, 12);
}

// Ciudades a las que se puede ir a pasar el día desde el destino del viaje.
export async function citiesNear(q, t, signal) {
  const [geo, pages] = await Promise.allSettled([cities(q, signal), wiki('es', { gsrsearch: `${clean(q).split(/\s+/).map((w) => (w.length > 4 ? w + '~1' : w)).join(' ')} ${near(t, 250)}`, gsrlimit: 8 }, signal)]);
  if (geo.status === 'rejected' && pages.status === 'rejected') throw geo.reason;
  const close = (geo.value || []).filter((c) => dist(c, t) < 3e5);
  const towns = (pages.value || []).filter((p) => /municipio|ciudad|localidad|villa|pueblo|capital|freguesia|comuna|aldea/.test(norm(p.desc)) && !/antigua freguesia/.test(norm(p.desc)) && norm(p.name).slice(0, 4) === norm(q).slice(0, 4))
    .map((p) => ({ name: p.name, country: '', region: '', lat: p.lat, lon: p.lon, tz: null }));
  return [...close, ...towns].filter((c, i, a) => a.findIndex((o) => dist(o, c) < 5000) === i).slice(0, 5);
}

export async function cityPhoto(c) {
  const list = await wiki('es', { gsrsearch: `${clean(c.name)} ${near(c, 40)}`, gsrlimit: 8 });
  const same = list.find((p) => p.photo && norm(p.name) === norm(c.name));
  return (same || list.find((p) => p.photo))?.photo || null;
}

const good = /museo|palacio|castillo|torre\b|monasterio|convento|iglesia|catedral|basilica|capilla|templo|mezquita|plaza|praca|parque|jardin|puente|mirador|estadio|teatro|opera|monumento|barrio|mercado|acuario|oceanario|elevador|ascensor|funicular|tranvia|playa|santuario|fortaleza|muralla|arco\b|fuente|panteon|galeria|rascacielos|faro|yacimiento|anfiteatro|alcazar|calle\b|avenida|cementerio|zoologico|noria|ermita|fuerte\b|cabo\b|cueva|laguna|acantilado|acueducto|biblioteca/;
const bad = /universidad|empresa|municipio|freguesia|parroquia civil|distrito de|imperio|reino|republica|batalla|equipo|club|estacion|aeropuerto|television|radio|patriarcado|archidiocesis|parlamento|desaparecid|demolid|antigua provincia|accidente|atentado|conferencia|tratado|hospital|escuela/;

// Manda el nombre: "Ermita de la Memoria" vale aunque su descripción diga "distrito de Leiría".
const visitable = (p) => {
  const n = norm(p.name), d = norm(p.desc);
  if (bad.test(n) || /desaparecid|demolid|batalla|accidente|atentado/.test(d)) return false;
  return good.test(n) || (good.test(d) && !bad.test(d));
};
const goodEn = /fort\b|fortress|church|chapel|beach|museum|castle|lighthouse|monastery|convent|tower|square|park\b|bridge|palace|cathedral|sanctuary|market|garden|viewpoint|waterfall|cave/;

// Lo más enlazado no siempre es lo más visitado: los estadios bajan y los monumentos suben.
const iconic = /monasterio|torre\b|castillo|catedral|plaza\b|praca|elevador|mirador|oceanario|acuario|barrio|palacio|basilica|monumento|coliseo|parque/;
const minor = /estadio|arena\b|plaza de toros|archivo|cementerio|cemiterio|biblioteca|fundacion|teatro/;

// Lo más enlazado de Wikipedia alrededor de la ciudad, quedándonos con lo que se puede visitar.
export async function ideas(t) {
  const main = await ideasEs(t);
  if (main.length > 11) return main;
  // Pueblo pequeño: se completa con la Wikipedia en inglés.
  const en = await wiki('en', { gsrsearch: near(t, 12), gsrsort: 'incoming_links_desc', gsrlimit: 50 }).catch(() => []);
  return [...main, ...en.filter((p) => p.photo && goodEn.test(norm(p.name + ' ' + p.desc)) && !main.some((o) => o.photo === p.photo || dist(o, p) < 60))].slice(0, 40);
}
async function ideasEs(t) {
  const pages = await Promise.all([0, 50, 100, 150].map((gsroffset) =>
    wiki('es', { gsrsearch: near(t, 12), gsrsort: 'incoming_links_desc', gsrlimit: 50, gsroffset }).catch(() => null)));
  if (pages.every((p) => !p)) throw new Error('red');
  const seen = new Set(), names = new Set();
  return pages.flatMap((p) => p || []).filter((p) => {
    const n = norm(p.name);
    if (!p.photo || seen.has(p.photo) || names.has(n) || !visitable(p)) return false;
    seen.add(p.photo); names.add(n);
    return true;
  }).map((p, i) => {
    const text = norm(p.name + ' ' + p.desc);
    return { p, k: i + (minor.test(text) ? 60 : 0) - (iconic.test(text) ? 30 : 0) };
  }).sort((x, y) => x.k - y.k).map((x) => x.p).slice(0, 40);
}

export async function about(w) {
  const d = await get(`https://${w.lang}.wikipedia.org/w/api.php`, {
    action: 'query', format: 'json', formatversion: 2, origin: '*', prop: 'extracts', exintro: 1, explaintext: 1, exsentences: 4, redirects: 1, titles: w.title,
  });
  return (d.query?.pages?.[0]?.extract || '').trim();
}

const kinds = [
  [/restaurant|cafe|bar|pub|fast_food|food_court|ice_cream|bakery|pastry|biergarten/, 'food', 'Comer y beber'],
  [/hotel|hostel|guest_house|apartment|motel|chalet/, 'bed', 'Alojamiento'],
  [/station|stop|halt|platform|terminal|aerodrome|ferry|subway|tram/, 'train', 'Transporte'],
  [/shop|mall|supermarket|marketplace|clothes|department_store/, 'shop', 'Tienda'],
];
// Nominatim no admite autocompletar: solo se llama cuando la persona pulsa buscar.
const box = (t, d = 0.6) => ({ w: t.lon - d, n: t.lat + d, e: t.lon + d, s: t.lat - d });
async function nominatim(q, t) {
  const b = box(t);
  const list = await get('https://nominatim.openstreetmap.org/search', {
    q, format: 'jsonv2', limit: 10, 'accept-language': 'es', viewbox: [b.w, b.n, b.e, b.s].join(','), bounded: 1,
  });
  return list.map((r) => ({ name: r.name, type: `${r.category} ${r.type}`, parts: r.display_name.split(', '), lat: +r.lat, lon: +r.lon }));
}
// Mismos datos por otra vía, por si el primero no responde.
async function photon(q, t) {
  const b = box(t);
  const d = await get('https://photon.komoot.io/api/', { q, limit: 10, lat: t.lat, lon: t.lon, bbox: [b.w, b.s, b.e, b.n].join(',') });
  return d.features.map(({ properties: p, geometry: g }) => ({
    name: p.name, type: `${p.osm_key} ${p.osm_value}`, lat: g.coordinates[1], lon: g.coordinates[0],
    parts: [p.name, [p.street, p.housenumber].filter(Boolean).join(' '), p.district, p.city].filter(Boolean),
  }));
}
// Tercera vía, por si las dos anteriores están caídas.
async function transitous(q, t) {
  const list = await get('https://api.transitous.org/api/v1/geocode', { text: q, language: 'es', place: `${t.lat},${t.lon}`, placeBias: 5 });
  return list.filter((r) => dist(r, t) < 60000).slice(0, 10).map((r) => ({
    name: r.name + (r.houseNumber ? ' ' + r.houseNumber : ''), type: r.type === 'STOP' ? 'station' : r.category || '', lat: r.lat, lon: r.lon,
    parts: (r.areas || []).filter((x) => x.adminLevel > 6).sort((x, y) => y.adminLevel - x.adminLevel).map((x) => x.name),
  }));
}
export async function searchMap(q, t) {
  const list = await nominatim(q, t).catch(() => photon(q, t)).catch(() => transitous(q, t));
  return list.filter((r) => r.name || r.parts.length).map((r) => {
    const k = kinds.find(([re]) => re.test(r.type));
    const name = r.name || r.parts.slice(0, 2).join(', ');
    return { name, desc: (k ? k[2] + '. ' : '') + r.parts.filter((p) => p !== name).slice(0, 3).join(', '), lat: r.lat, lon: r.lon, photo: null, wiki: null, kind: k ? k[1] : 'pin' };
  }).filter((p, i, a) => a.findIndex((o) => o.name === p.name && dist(o, p) < 150) === i);
}

export async function weather(t, from, to) {
  const d = await get('https://api.open-meteo.com/v1/forecast', {
    latitude: t.lat, longitude: t.lon, timezone: 'auto', start_date: from, end_date: to,
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
  });
  const w = {};
  d.daily.time.forEach((day, i) => {
    if (d.daily.temperature_2m_max[i] == null) return;
    w[day] = { code: d.daily.weather_code[i], max: Math.round(d.daily.temperature_2m_max[i]), min: Math.round(d.daily.temperature_2m_min[i]), rain: d.daily.precipitation_probability_max[i] };
  });
  return { days: w, tz: d.timezone || null };
}
export const wxInfo = (c) => {
  if (c === 0) return ['sun', 'Despejado'];
  if (c <= 2) return ['partly', 'Algunas nubes'];
  if (c === 3) return ['cloud', 'Nublado'];
  if (c <= 48) return ['fog', 'Niebla'];
  if (c >= 95) return ['storm', 'Tormenta'];
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return ['snow', 'Nieve'];
  return ['rain', c <= 57 ? 'Llovizna' : 'Lluvia'];
};
