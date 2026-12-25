// Fuentes abiertas, sin clave:
//  - Wikipedia: sitios conocidos, fotos, textos y coordenadas
//  - OpenStreetMap (Nominatim): restaurantes, hoteles y direcciones
//  - Open-Meteo: ciudades y previsión del tiempo
import { norm, dist } from './util.js';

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
  const d = await get('https://geocoding-api.open-meteo.com/v1/search', { name: q, language: 'es', count: 6 }, signal);
  return (d.results || []).map((c) => ({ name: c.name, country: c.country || '', region: c.admin1 || '', lat: c.latitude, lon: c.longitude }));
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
  });
};

const clean = (q) => q.replace(/["~:*?\\/|]/g, ' ').trim();
const near = (t, km) => `nearcoord:${km}km,${t.lat},${t.lon}`;

export async function searchPlaces(q, t, signal) {
  const params = { gsrsearch: `${clean(q)} ${near(t, 70)}`, gsrlimit: 10 };
  const es = await wiki('es', params, signal);
  return es.length ? es : wiki('en', params, signal);
}

export async function cityPhoto(c) {
  const list = await wiki('es', { gsrsearch: `${clean(c.name)} ${near(c, 40)}`, gsrlimit: 8 });
  const same = list.find((p) => p.photo && norm(p.name) === norm(c.name));
  return (same || list.find((p) => p.photo))?.photo || null;
}

const good = /museo|palacio|castillo|torre\b|monasterio|convento|iglesia|catedral|basilica|capilla|templo|mezquita|plaza|praca|parque|jardin|puente|mirador|estadio|teatro|opera|monumento|barrio|mercado|acuario|oceanario|elevador|ascensor|funicular|tranvia|playa|santuario|fortaleza|muralla|arco\b|fuente|panteon|galeria|rascacielos|faro|yacimiento|anfiteatro|alcazar|calle\b|avenida|cementerio|zoologico|noria|acueducto|biblioteca/;
const bad = /universidad|empresa|municipio|freguesia|parroquia civil|distrito de|imperio|reino|republica|batalla|equipo|club|estacion|aeropuerto|television|radio|patriarcado|archidiocesis|parlamento|desaparecid|demolid|antigua provincia|accidente|atentado|conferencia|tratado|hospital|escuela/;

// Lo más enlazado de Wikipedia alrededor de la ciudad, quedándonos con lo que se puede visitar.
export async function ideas(t) {
  const pages = await Promise.all([0, 50, 100, 150].map((gsroffset) =>
    wiki('es', { gsrsearch: near(t, 12), gsrsort: 'incoming_links_desc', gsrlimit: 50, gsroffset }).catch(() => null)));
  if (pages.every((p) => !p)) throw new Error('red');
  const seen = new Set();
  return pages.flatMap((p) => p || []).filter((p) => {
    const text = norm(p.name + ' ' + p.desc);
    if (!p.photo || seen.has(p.photo) || bad.test(text) || !good.test(text)) return false;
    seen.add(p.photo);
    return true;
  }).slice(0, 40);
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
export async function searchMap(q, t) {
  const d = 0.6;
  const list = await get('https://nominatim.openstreetmap.org/search', {
    q, format: 'jsonv2', limit: 10, 'accept-language': 'es', viewbox: [t.lon - d, t.lat + d, t.lon + d, t.lat - d].join(','), bounded: 1,
  });
  return list.map((r) => {
    const k = kinds.find(([re]) => re.test(r.type) || re.test(r.category));
    const parts = r.display_name.split(', ');
    const name = r.name || parts.slice(0, 2).join(', ');
    return { name, desc: (k ? k[2] + '. ' : '') + parts.filter((p) => p !== name).slice(0, 3).join(', '), lat: +r.lat, lon: +r.lon, photo: null, wiki: null, kind: k ? k[1] : 'pin' };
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
  return w;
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
