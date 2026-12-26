import * as upright from './upright.js';
import * as cloud from './cloud.js';
import { icon } from './icons.js';
import * as api from './api.js';
import * as ways from './ways.js';
import { fareOf, best, euro } from './fares.js';
import { parkingOf, payDays } from './parking.js';
import { dayPath, carOf } from './route.js';
import * as guide from './guide.js';
import { shopsNear } from './shops.js';
import * as geo from './geo.js';
import { sunset, clock, ics, instant } from './time.js';
import { state, load, save, trip, parseBackup, onSaveError, isStale, onSave } from './store.js';
import { uid, esc, norm, today, addDays, daysOf, diffDays, fmtLong, fmtShort, fmtWeekday, fmtDay, fmtMonth, fmtRange, cap, dist, hasPos, fmtDist, fmtWalk, wayOf, wayText, wayInfo, nearestOrder } from './util.js';

const $ = (s, r = document) => r.querySelector(s);
const app = $('#app'), sheet = $('#sheet'), toastEl = $('#toast');

// Lo que se está viendo ahora. No se guarda.
const ui = { part: 'm', look: null, id: null, day: null, view: 'list', sorting: false };
const cur = () => trip(ui.id);
// Mañana hasta las 15:00 y tarde después, salvo que se elija a mano.
const partOf = (s) => s.part || (s.time >= '15:00' ? 't' : 'm');
const stopsOf = (t, day) => {
  const l = t.stops.filter((s) => s.day === day);
  return day === null ? l : [...l.filter((s) => partOf(s) === 'm'), ...l.filter((s) => partOf(s) === 't')];
};
// Ciudad en la que se pasa el día: la del viaje o la de la excursión.
const cityOf = (t, day = ui.day) => t.cities?.find((c) => c.id === (day ? t.base?.[day] : ui.look)) || t;
const tzOf = (t, day) => cityOf(t, day).tz || t.tz || null;
const place = (t, id) => t.stops.find((s) => s.id === id);

// El borde de foco solo aparece si se navega con teclado.
addEventListener('keydown', (e) => { if (e.key === 'Tab') document.documentElement.classList.add('keys'); });
addEventListener('pointerdown', () => document.documentElement.classList.remove('keys'));

/* ---------- Avisos ---------- */
let toastTimer;
function toast(msg, action) {
  toastEl.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  if (action) $('button', toastEl).onclick = () => { action.run(); hideToast(); };
  // Se reabre para quedar siempre por encima de la hoja.
  if (toastEl.showPopover) { if (toastEl.matches(':popover-open')) toastEl.hidePopover(); toastEl.showPopover(); }
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 5000 : 2400);
}
function hideToast() {
  toastEl.classList.remove('on');
  if (toastEl.showPopover && toastEl.matches(':popover-open')) toastEl.hidePopover();
}
onSaveError(() => toast('No se ha podido guardar. Revisa el espacio libre del móvil.'));

/* ---------- Hojas ---------- */
function openSheet(html, tall) {
  sheet.className = 'sheet' + (tall ? ' tall' : '');
  sheet.style.transform = '';
  sheet.innerHTML = `<div class="grab" data-grab><i></i></div>${html}`;
  if (!sheet.open) sheet.showModal();
  sheet.focus({ preventScroll: true }); // que no se quede marcado el primer botón
}
function closeSheet() {
  if (!sheet.open || sheet.classList.contains('out')) return;
  sheet.classList.add('out');
  const end = () => { sheet.classList.remove('out'); sheet.close(); };
  matchMedia('(prefers-reduced-motion: reduce)').matches ? end() : setTimeout(end, 200);
}
// Al escribir, el iPhone puede empujar la página hacia arriba: al terminar vuelve a su sitio.
addEventListener('focusout', () => setTimeout(() => { if (!document.activeElement?.matches('input, textarea')) scrollTo(0, 0); }, 60));
sheet.addEventListener('close', () => { sheet.innerHTML = ''; scrollTo(0, 0); sheet.style.transform = ''; route(); });
sheet.addEventListener('cancel', (e) => { if (e.target === sheet) { e.preventDefault(); closeSheet(); } });
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
sheet.addEventListener('pointerdown', (e) => {
  const g = e.target.closest('[data-grab]');
  if (!g) return;
  const y0 = upright.point(e).y, t0 = e.timeStamp;
  let dy = 0;
  g.setPointerCapture(e.pointerId);
  sheet.classList.add('dragging');
  g.onpointermove = (m) => { dy = Math.max(0, upright.point(m).y - y0); sheet.style.transform = `translateY(${dy}px)`; };
  g.onpointerup = g.onpointercancel = (u) => {
    g.onpointermove = g.onpointerup = g.onpointercancel = null;
    sheet.classList.remove('dragging');
    if (dy > 120 || (dy > 24 && dy / (u.timeStamp - t0) > 0.5)) closeSheet(); else sheet.style.transform = '';
  };
});

/* ---------- Piezas ---------- */
const photo = (src, kind, small) => src
  ? `<img src="${esc(small ? src.replace('/960px-', '/330px-') : src)}" alt="" loading="lazy" decoding="async">`
  : `<span class="nophoto">${icon(['food', 'bed', 'train', 'shop'].includes(kind) ? kind : 'pin')}</span>`;
document.addEventListener('error', (e) => {
  if (e.target.tagName === 'IMG' && !e.target.classList.contains('leaflet-tile')) {
    const s = document.createElement('span'); s.className = 'nophoto'; s.innerHTML = icon('pin'); e.target.replaceWith(s);
  }
}, true);

// Con la casa puesta, el primer sitio del día se mide desde ella y los demás desde el sitio anterior.
// Sin casa, desde donde estés.
const originOf = (p) => {
  const home = cur()?.home;
  if (!home) return { at: geo.pos(), from: '' };
  const l = p.day && dayPath(cur(), stopsOf(cur(), p.day)).legs.get(p.id)?.into.at(-1);
  return l ? { at: l.a, from: { home: 'desde casa', car: 'desde el coche' }[l.from] || 'desde el anterior', leg: l } : { at: home, from: 'desde casa' };
};
const distText = (p) => {
  if (!hasPos(p)) return { d: '', w: 'Sin ubicación' };
  const { at, from } = originOf(p);
  if (!at) return { d: '', w: '' };
  const m = dist(at, p);
  return { d: fmtDist(m), w: from ? '' : fmtWalk(m), from };
};
// Las distancias se refrescan solas sin volver a pintar la pantalla.
function paintDistances() {
  const t = cur();
  if (!t) return;
  document.querySelectorAll('[data-dist]').forEach((el) => {
    const s = place(t, el.dataset.dist);
    if (!s) return;
    const { d, w, from } = distText(s);
    el.innerHTML = el.dataset.fmt === 'big'
      ? (d ? `<b>${d}</b><span>${[from, w].filter(Boolean).join(', ') || 'en línea recta'}</span>` : `<span>${w}</span>`)
      : esc((from && s.day ? '' : [d && `a ${d}`, w, from].filter(Boolean).join(', ')) || cap(s.desc)) /* en un día ya se lee en la línea que une los sitios */;
  });
}

/* ---------- Quiénes van ---------- */
const face = (p) => `<b class="face">${/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.avatar || '') ? `<img src="${p.avatar}" alt="">` : esc((p.name || '?').charAt(0).toUpperCase())}</b>`;
const goers = (t) => (cloud.info(t.id)?.people || []).filter((p) => p.status === 'ok');
const asking = (t) => (cloud.info(t.id)?.people || []).filter((p) => p.status === 'pending');
const names = (l) => { const n = l.map((p) => p.name); return n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} y ${n.at(-1)}`; };

/* ---------- Inicio ---------- */
const when = (t) => {
  const n = today();
  if (t.to < n) return 'Terminado';
  if (t.from <= n) return `Día ${diffDays(t.from, n) + 1} de ${diffDays(t.from, t.to) + 1}`;
  const d = diffDays(n, t.from);
  return d === 1 ? 'Mañana' : `En ${d} días`;
};
const shareBtn = (t, soft) => {
  const n = asking(t).length;
  return `<button class="round share${soft ? ' soft' : ''}" data-act="share" data-id="${t.id}" aria-label="Compartir ${esc(t.name)}${n ? `. ${n === 1 ? 'Una persona pide' : `${n} personas piden`} entrar` : ''}">${icon('download')}${n ? `<i>${n}</i>` : ''}</button>`;
};
const crew = (t) => {
  const l = goers(t).length ? goers(t) : [cloud.user()].filter(Boolean);
  return l.length ? `<span class="crew" role="img" aria-label="${l.length > 1 ? 'Vais' : 'Va'} ${esc(names(l))}">${l.slice(0, 4).map(face).join('')}${l.length > 4 ? `<b class="face">+${l.length - 4}</b>` : ''}</span>` : '';
};
const bigTrip = (t) => `<div class="trip-card"><a class="trip" href="#/v/${t.id}">${photo(t.photo)}<span class="trip-in">
  <span class="trip-when">${when(t)}</span><span class="trip-name"><strong>${esc(t.name)}</strong><span>${fmtRange(t.from, t.to)}</span></span>${crew(t)}</span></a>${shareBtn(t)}</div>`;
const rowTrip = (t, past) => {
  const n = t.stops.length, done = t.stops.filter((x) => x.done).length;
  const more = !past ? when(t) : !n ? 'Sin sitios' : `${done} de ${n} ${n === 1 ? 'sitio visitado' : 'sitios visitados'}`;
  return `<div class="trip-row"><a href="#/v/${t.id}"><span class="ph">${photo(t.photo, '', true)}</span><span class="txt"><strong>${esc(t.name)}</strong><span>${fmtRange(t.from, t.to)}</span><span>${more}</span></span></a>${shareBtn(t, true)}</div>`;
};
// Lo que se lee bajo el saludo.
function news(next, past) {
  if (ui.past) return past.length ? `Has hecho ${past.length} ${past.length === 1 ? 'viaje' : 'viajes'}` : 'Aquí se guardan tus viajes';
  if (!next.length) return '¿A dónde vas ahora?';
  const t = next[0], d = diffDays(today(), t.from);
  return d <= 0 ? `Estás de viaje en ${t.name}` : d === 1 ? `Mañana te vas a ${t.name}` : `Te vas a ${t.name} en ${d} días`;
}
function renderHome() {
  document.title = 'Viajes';
  const n = today(), u = cloud.user(), y = $('.home-list')?.scrollTop;
  const next = state.trips.filter((t) => t.to >= n).sort((a, b) => a.from.localeCompare(b.from));
  const past = state.trips.filter((t) => t.to < n).sort((a, b) => b.from.localeCompare(a.from));
  if (!u && !state.trips.length && !ui.guest) return renderAuth();
  const years = [...new Set(past.map((t) => t.from.slice(0, 4)))];
  const empty = (h, p) => `<div class="home-empty"><h2>${h}</h2><p>${p}</p></div>`;
  const list = ui.past
    ? past.length ? years.map((a) => `<h2>${a}</h2>${past.filter((t) => t.from.startsWith(a)).map((t) => rowTrip(t, true)).join('')}`).join('') : empty('Todavía ninguno', 'Cuando termine un viaje, pasará aquí solo, con sus sitios y sus fotos.')
    : next.length ? bigTrip(next[0]) + (next.length > 1 ? `<h2>Después</h2>${next.slice(1).map((t) => rowTrip(t)).join('')}` : '')
      : empty('¿A dónde vas?', 'Pon la ciudad y las fechas. Luego añades lo que quieres ver y lo repartes por días.');
  app.innerHTML = `<div class="home">
    <header class="home-top">
      ${u ? `<a class="me-btn" href="#/perfil" aria-label="Mi perfil">${face(u)}</a>` : ''}
      <div><h1>${u ? `Hola, ${esc(u.name)}` : 'Viajes'}</h1><p>${esc(news(next, past))}</p></div>
      ${u ? '' : `<button class="round soft" data-act="home-menu" aria-label="Opciones">${icon('more')}</button>`}</header>
    ${state.trips.length ? `<div class="seg wide" role="group" aria-label="Qué viajes ver">${[[0, 'Próximos'], [1, 'Pasados']].map(([k, t]) => `<button data-act="home-tab" data-past="${k}" aria-pressed="${!!ui.past === !!k}">${t}</button>`).join('')}</div>` : ''}
    <main class="home-list">
      ${u ? '' : `<button class="notice" data-act="account"><strong>Tus viajes solo están en este móvil</strong><span>Entra con tu correo para no perderlos</span></button>`}
      ${ui.past ? '' : (state.waiting || []).map((w) => `<div class="notice wait"><strong>${esc(w.name)}</strong><span>Esperando a que ${esc(w.by)} te deje entrar</span></div>`).join('')}
      ${list}
      ${state.trips.length || u ? '' : `<p class="home-note">${navigator.standalone ? '¿Lo creaste en Safari? Ábrelo allí: el icono y Safari guardan por separado.' : navigator.standalone === false ? '¿Lo creaste desde el icono de la pantalla de inicio? Ábrelo desde ahí: el icono y Safari guardan por separado.' : ''}</p>`}
    </main>
    <footer class="home-foot"><button class="btn blue" data-act="new-trip">${icon('plus')}Crear viaje</button></footer>
  </div>`;
  if (y) $('.home-list').scrollTop = y;
}

/* ---------- Perfil ---------- */
const options = () => {
  const u = cloud.user();
  return `${state.trips.length ? `<button data-act="backup-all">${icon('download')}Guardar una copia de mis viajes</button>` : ''}
    <label>${icon('upload')}Abrir una copia<input type="file" data-restore accept=".json,application/json"></label>
    ${state.trash?.length ? `<button data-act="untrash">${icon('tray')}Recuperar viajes quitados</button>` : ''}
    ${u ? `<button data-act="sign-out">${icon('leave')}Cerrar sesión</button>` : ''}
    <p>${u ? { ok: 'Todo guardado en tu cuenta.', red: 'Sin conexión. Los cambios se subirán al recuperarla.', error: 'No se ha podido guardar en tu cuenta. Se reintentará solo.' }[cloudState] || 'Guardando en tu cuenta…' : 'Tus viajes se guardan solo en este móvil. Si borras la app, se borran con ella.'}
    Datos de Wikipedia, OpenStreetMap, Open-Meteo y Transitous.</p>`;
};
const wireRestore = () => { $('[data-restore]').onchange = (e) => e.target.files[0] && restore(e.target.files[0]); };
// Toda la gente con la que se comparte algún viaje, sin repetir.
function mates() {
  const m = new Map(), me = cloud.user().id;
  for (const t of [...state.trips].sort((a, b) => b.from.localeCompare(a.from))) for (const p of goers(t)) {
    if (p.id !== me) m.set(p.id, { ...p, trips: [...(m.get(p.id)?.trips || []), t.name] });
  }
  return [...m.values()];
}
function renderProfile() {
  const u = cloud.user(), people = mates(), y = $('.profile-page')?.scrollTop;
  document.title = 'Mi perfil';
  app.innerHTML = `<div class="profile-page">
    <header class="page-top"><a class="round back" href="#/" aria-label="Volver a mis viajes">${icon('back')}</a><h1>Mi perfil</h1></header>
    <section class="profile">${face(u)}<div><strong>${esc(u.name)}</strong><p>${esc(u.email)}</p></div><button class="btn" data-act="edit-me">Editar</button></section>
    <h2>Viajas con</h2>
    <ul>${people.map((p) => `<li class="person">${face(p)}<span><strong>${esc(p.name)}</strong><small>${esc(p.trips.join(', '))}</small></span></li>`).join('')}
      <li><button class="person invite" data-act="invite"><b class="face">${icon('plus')}</b><span><strong>${people.length ? 'Invitar a alguien' : 'Invita a alguien a tu viaje'}</strong></span></button></li></ul>
    <div class="menu">${options()}</div></div>`;
  if (y) $('.profile-page').scrollTop = y;
  wireRestore();
}
// Nada cambia hasta pulsar «Guardar cambios»: la foto encajada y el nombre van juntos.
function openMe(me = { ...cloud.user() }) {
  openSheet(`<div class="sheet-head"><h2>Editar perfil</h2><button class="round soft" data-act="close" aria-label="Cerrar sin guardar">${icon('close')}</button></div>
    <form class="edit-form" novalidate><div class="edit-body">
      <div class="me-photo">${face(me)}<div><label class="btn plain">${icon('camera')}Cambiar foto<input type="file" accept="image/*"></label>
        ${me.avatar ? `<button type="button" class="btn plain">${icon('trash')}Quitar foto</button>` : ''}</div></div>
      <label class="field"><span>Nombre</span><input name="name" maxlength="40" autocomplete="given-name" enterkeyhint="done" value="${esc(me.name)}"></label></div>
      <div class="edit-foot"><button class="btn blue wide">Guardar cambios</button></div></form>`);
  const form = $('.edit-form', sheet), ok = $('.edit-foot .btn', form), draft = (x) => ({ ...me, name: form.elements.name.value, ...x });
  form.elements.name.oninput = () => { ok.disabled = !form.elements.name.value.trim(); };
  form.elements.name.oninput();
  const off = $('.me-photo button', form);
  if (off) off.onclick = () => openMe(draft({ avatar: null }));
  $('input[type=file]', form).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    let pic;
    try { pic = await readPhoto(file); } catch { return toast('No se ha podido leer esa foto.'); } finally { e.target.value = ''; }
    const now = draft();
    openCrop(pic, (avatar) => openMe({ ...now, avatar }), () => openMe(now));
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const now = draft();
    if (!now.name.trim() || ok.disabled) return;
    ok.disabled = true;
    try { await cloud.saveProfile(now.name.trim(), now.avatar); toast('Perfil guardado.'); if (ok.isConnected) closeSheet(); }
    catch { ok.disabled = false; toast('No se ha podido guardar. Comprueba la conexión.'); }
  };
}

/* ---------- Viaje ---------- */
const homeDay = (t) => { const n = today(); return n >= t.from && n <= t.to ? n : t.from; };
// Si el destino y los nombres no caben juntos, se quedan solo las fotos. Si aun así no cabe el destino, se corta él.
function fitWho() {
  const el = $('.who span'), h = $('.top-title h1');
  if (!el) return;
  el.hidden = false;
  el.hidden = h.scrollWidth > h.clientWidth;
}
document.fonts?.ready.then(fitWho);
function renderTrip() {
  const t = cur();
  if (!t) { location.replace('#/'); return; }
  document.title = t.name;
  const strip = $('.days');
  const x = strip?.scrollLeft, y = $('.scroll')?.scrollTop;
  destroyMap();
  const loose = stopsOf(t, null);
  if (ui.day === null && !loose.length) ui.day = homeDay(t);
  if (going(t)) return renderGo(t);
  app.innerHTML = `<div class="screen">
    <header class="top">${t.photo ? `<img src="${esc(t.photo)}" alt="">` : ''}
      <div class="top-row"><a class="round" href="#/" aria-label="Volver a mis viajes">${icon('back')}</a>
        <span class="gap"></span><button class="round" data-act="home" aria-label="${t.home ? `Tu casa: ${esc(t.home.name)}` : 'Añadir la casa donde te quedas'}">${icon('house')}${t.home ? '' : `<i>${icon('plus')}</i>`}</button>
        <button class="round" data-act="share" data-id="${t.id}" aria-label="Compartir y ver quiénes vais">${icon('download')}${asking(t).length ? `<i>${asking(t).length}</i>` : ''}</button>
        <button class="round" data-act="trip-menu" aria-label="Opciones del viaje">${icon('more')}</button></div>
      <div class="top-title${goers(t).length > 1 ? ' crowd' : ''}"><h1>${esc(t.name)}</h1><div><p>${fmtRange(t.from, t.to)}</p>
        ${goers(t).length > 1 ? `<button class="who" data-act="share" data-id="${t.id}" aria-label="Vais ${esc(names(goers(t)))}">${goers(t).slice(0, 4).map(face).join('')}<span>${esc(names(goers(t)))}</span></button>` : ''}</div></div>
    </header>
    <nav class="days" aria-label="Días">
      ${daysOf(t).map((d) => ui.day === d
    ? `<button class="day" data-act="day" data-day="${d}" aria-label="${fmtLong(d)}" aria-current="true"><small>${d === today() ? 'Hoy, ' + fmtLong(d).split(',')[0] : cap(fmtLong(d).split(',')[0])}</small><b>${fmtDay(d)}</b></button>`
    : `<button class="day" data-act="day" data-day="${d}" aria-label="${fmtLong(d)}"><small>${d === today() ? 'Hoy' : cap(fmtWeekday(d))}</small><b>${+d.slice(8)}</b></button>`).join('')}
      ${loose.length ? `<button class="day loose" data-act="day" data-day="" aria-label="Por colocar, ${loose.length}" ${ui.day === null ? 'aria-current="true"' : ''}><small>Por colocar</small><b>${loose.length}${ui.day === null ? loose.length === 1 ? ' sitio' : ' sitios' : ''}</b></button>` : ''}
    </nav>
    <main class="body"></main>
    <footer class="bar">
      <div class="seg" role="group" aria-label="Vista">
        <button data-act="view" data-view="list" aria-pressed="${ui.view === 'list'}">${icon('list')}Lista</button>
        <button data-act="view" data-view="map" aria-pressed="${ui.view === 'map'}">${icon('map')}Mapa</button>
      </div>
      <button class="btn yellow" data-act="add">${icon('plus')}Añadir</button>
    </footer>
  </div>`;
  fitWho();
  ui.view === 'map' ? renderMap(t) : renderList(t);
  if (x != null) $('.days').scrollLeft = x;
  $('.day[aria-current]')?.scrollIntoView({ inline: x != null ? 'nearest' : 'center', block: 'nearest' });
  if (y && $('.scroll')) $('.scroll').scrollTop = y;
}

function dayHead(t) {
  if (ui.day === null) return `<div class="day-head"><h2 class="sr">Por colocar</h2><p>Sitios sin día. Ábrelos y elige cuándo vas.</p></div>`;
  const w = t.wx?.[ui.day];
  let wx = '';
  if (w) { const [ic, txt] = api.wxInfo(w.code); wx = `<p class="wx">${icon(ic)}${txt}, ${w.max}° / ${w.min}°${w.rain >= 20 ? `, ${w.rain} % de lluvia` : ''}</p>`; }
  const c = cityOf(t), tz = tzOf(t, ui.day), set = tz && sunset(c, ui.day);
  let sun = '';
  if (set) {
    const left = Math.round((set - Date.now()) / 6e4);
    sun = `<p class="wx sun">${icon('sunset')}El sol se pone a las ${clock(set, tz)}${ui.day === today() && left > 0 && left < 600 ? `, ${left < 60 ? `quedan ${left} min` : `quedan ${Math.floor(left / 60)} h ${left % 60} min`} de luz` : ''}</p>`;
  }
  return `<div class="day-head"><h2 class="sr">${cap(fmtLong(ui.day))}</h2>
    <button class="town" data-act="town">${icon(c === t ? 'pin' : 'car')}<span>${c === t ? esc(t.name) : `Excursión a ${esc(c.name)}`}</span><u>Cambiar</u></button>${sun}${wx}</div>`;
}

const WAY = { walk: 'walk', transit: 'train', car: 'car' };
// Una línea «cómo ir de aquí a allí». Sale al momento con lo que se sabe y se completa al llegar los horarios.
const wayLine = (a, b, label, tag = 'p', cls = 'leg', day = ui.day, mode = '') => {
  const part = [a, b].some((x) => x.day && partOf(x) === 't') ? 't' : 'm', k = ways.keyOf(a, b, day, part), m = dist(a, b), f = fareOf(a) && fareOf(a) === fareOf(b) ? 1 : '';
  return `<${tag} class="${cls}" ${!mode && wayOf(m) === 'transit' ? `data-way="${k}" data-m="${Math.round(m)}" data-label="${label}" data-fare="${f}" data-a="${a.lat},${a.lon}" data-b="${b.lat},${b.lon}" data-to="${esc(b.name)}"` : ''}>${wayHtml(m, label, ways.known(k), f, mode)}</${tag}>`;
};
const legLine = (l, label = l.label, tag, cls) => wayLine(l.a, l.b, label, tag, cls, ui.day, l.mode);
function wayHtml(m, label, r, fare, mode) {
  const say = (x) => (label ? `${label}, ${x}` : cap(x));
  if (mode === 'car') return `${icon('car')}<span>${say('en coche')}: ${fmtDist(m)}</span>`;
  if (wayOf(m) !== 'transit' || !r) return `${icon(WAY[wayOf(m)])}<span>${say(wayText(m))}: ${wayInfo(m)}</span>`;
  if (!r.rides.length) return `${icon('walk')}<span>${say('andando')}: ${fmtDist(m)}, unos ${r.min} min</span>`;
  const c = fare && fareOf(cur().home || cityOf(cur()));
  return `${icon('route')}<span>${label ? label + ': ' : ''}${fmtDist(m)}, unos ${r.min} min${r.rides.map((x) => `<small>${lineTag(x.line)}<span>De ${esc(x.from)} a ${esc(x.to)}</span></small>`).join('')}
    <button class="fare" data-act="bybus">${icon('bus')}En autobús</button>${c ? ` <button class="fare" data-act="fares" aria-label="Billete ${euro(c.one)}. Cómo se paga">${icon('ticket')}Billete ${euro(c.one)}${icon('info')}</button>` : ''}</span>`;
}
// Cada línea con su color, como en los carteles de la estación.
function lineTag(name) {
  const k = name.split(' ')[0], ic = { metro: 'train', bus: 'bus', 'tranvía': 'tram', tren: 'rail', barco: 'boat', autocar: 'bus' }[k] || 'route';
  const color = k === 'metro' ? { azul: 'l-blue', amarillo: 'l-yellow', verde: 'l-green', rojo: 'l-red' }[name.split(' ')[1]] || '' : k === 'tranvía' ? 'l-tram' : '';
  return `<b class="line ${color}">${icon(ic)}${esc(cap(name))}</b>`;
}
// Otras formas de ir a un sitio, desde donde estás y saliendo ya: en autobús o en metro.
let other = null;
function openOther(b, kind = 'bus') {
  const d = b?.closest('[data-way]')?.dataset, xy = (v) => { const [lat, lon] = v.split(','); return { lat: +lat, lon: +lon }; };
  if (d) other = { a: xy(d.a), b: xy(d.b), to: d.to, got: {} };
  if (!other) return;
  other.kind = kind;
  if (!state.geo) { state.geo = true; save(); }
  geo.start();
  openSheet(`<div class="sheet-head"><h2>Ir a ${esc(other.to)}</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <div class="sheet-body fares"><div class="seg wide" role="group" aria-label="Cómo ir">${[['bus', 'Autobús', 'bus'], ['metro', 'Metro', 'train']].map(([k, n, i]) => `<button data-act="byother" data-k="${k}" aria-pressed="${k === kind}">${icon(i)}${n}</button>`).join('')}</div>
      <p class="shops-from" aria-live="polite"></p><div class="shops others"></div></div>`);
  paintOther();
}
function paintOther() {
  const box = $('.others', sheet), o = other;
  if (!sheet.open || !box || !o) return;
  const me = geo.pos(), here = me && dist(me, o.b) < 40000, from = here ? me : o.a, was = o.got[o.kind];
  // Se vuelve a pedir si te has movido o si han pasado dos minutos.
  if (!was || dist(was.from, from) > 150 || Date.now() - was.at > 120000) {
    const g = o.got[o.kind] = { from, at: Date.now(), list: was?.list || null, bad: false };
    ways.options(from, o.b, o.kind).then((l) => { g.list = l; }, () => { g.bad = true; }).finally(paintOther);
  }
  const g = o.got[o.kind], word = o.kind === 'bus' ? 'autobús' : 'metro', tz = tzOf(cur(), ui.day || cur().from) || undefined;
  $('.shops-from', sheet).textContent = (here ? 'Desde donde estás, saliendo ahora.' : me ? 'Desde el punto anterior, saliendo ahora.' : geo.geoStatus() === 'denied' ? 'Sin permiso de ubicación: desde el punto anterior, saliendo ahora.' : 'Buscando tu ubicación. De momento, desde el punto anterior.');
  if (!g.list) { box.innerHTML = `<p>${g.bad ? `No he podido buscar el ${word}. Mira si tienes internet y vuelve a abrirlo.` : `Buscando el ${word} más cercano…`}</p>`; return; }
  box.innerHTML = g.list.map((x) => `<a href="https://maps.apple.com/?daddr=${x.stop.lat},${x.stop.lon}&dirflg=w" target="_blank" rel="noopener"><span>
      <span class="leg"><small>${x.rides.map((v) => lineTag(v.line)).join('')}</small></span>
      <strong>${esc(x.stop.name)}</strong><span>${x.near ? 'La más cercana: a' : 'A'} ${fmtDist(x.m)}, ${x.walk} min andando</span>
      ${x.rides.map((v, i) => `<span>${i ? `Luego, en ${esc(v.from)}, ${esc(v.line)}: sale` : 'Sale'} a las <b>${clock(v.dep, tz)}</b>${v.head ? `, dirección ${esc(v.head)}` : ''}. Baja en ${esc(v.to)}.</span>`).join('')}
      <span>Llegas a las <b>${clock(x.end, tz)}</b>${x.first ? ', la más rápida' : ''}</span></span>${icon('nav')}</a>`).join('') || `<p>Ahora mismo no hay ${word} que te lleve hasta allí.</p>`;
}
function openFares() {
  const t = cur(), c = fareOf(t.home || cityOf(t));
  if (!c) return;
  const n = [...document.querySelectorAll('.body [data-way]')].filter((e) => ways.known(e.dataset.way)?.rides.length !== 0).length, b = best(c, n), two = goers(t).length;
  const item = (h, p) => `<h3>${h}</h3><p>${p}</p>`;
  openSheet(`<div class="sheet-head"><h2>Billetes de transporte</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <div class="sheet-body fares">
      ${n ? `<div class="fare-day"><span>${cap(fmtLong(ui.day).split(',')[0])}, ${n} ${n === 1 ? 'viaje' : 'viajes'} en transporte</span><strong>${euro(b.cost)}</strong><span>por persona${two > 1 ? `, ${euro(b.cost * two)} entre los ${two}` : ''}</span>
        <p>${b.kind === 'day' ? `Compra el de 24 horas. Sueltos te costarían ${euro(n * c.one)}.` : `Compra ${n === 1 ? 'un billete suelto' : `${n} billetes sueltos`}. El de 24 horas cuesta ${euro(c.day)} y compensa a partir de ${Math.floor(c.day / c.one) + 1} viajes.`}</p></div>` : ''}
      ${item(`Paga siempre con la tarjeta ${c.card}`, `Cuesta ${euro(c.cardPrice)}. ${c.what}`)}
      ${item('Dónde comprarla o recargarla', c.where)}
      <button class="btn blue wide" data-act="shops">${icon('pin')}Ver las más cercanas</button>
      ${item('Qué cargar', `<b>${euro(c.one)}</b> ${c.one_}<br><b>${euro(c.day)}</b> ${c.day_}`)}
      ${item('Cómo se usa', c.use)}
      ${item('Si no la llevas', c.alt)}
      <a class="btn plain wide" href="${c.url}" target="_blank" rel="noopener">Ver los precios oficiales</a>
      <p class="hint">Precios comprobados en ${c.checked}.</p>
    </div>`);
}
// Dónde comprar o recargar la tarjeta, de más cerca a más lejos de donde estás.
function openShops() {
  const c = fareOf(cur().home || cityOf(cur()));
  if (!c) return;
  if (!state.geo) { state.geo = true; save(); }
  geo.start();
  openSheet(`<div class="sheet-head"><h2>Comprar o recargar la tarjeta</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <div class="sheet-body fares"><p class="shops-from" aria-live="polite"></p><div class="shops"></div>
      <h3>La primera vez</h3><p>En la máquina, elige comprar una tarjeta nueva (${euro(c.cardPrice)}) y qué billete cargar. Una por persona.</p>
      <h3>Para recargar</h3><p>Pon la tarjeta en el lector de la máquina y elige el mismo tipo de billete que ya llevas. Hasta que no lo gastes, no deja cargar otro distinto.</p>
      <h3>También en tiendas</h3><p>Las que tienen el cartel de Payshop y las oficinas de correos (CTT).</p>
      <a class="btn plain wide shops-pay" target="_blank" rel="noopener">${icon('shop')}Buscar Payshop cerca</a></div>`);
  paintShops();
}
function paintShops() {
  const box = $('.shops:not(.others)', sheet);
  if (!sheet.open || !box) return;
  const t = cur(), me = geo.pos(), city = t.home || cityOf(t), here = me && fareOf(me), from = here ? me : city;
  $('.shops-from', sheet).textContent = here ? 'Desde donde estás ahora. Hay máquinas en todas las estaciones de metro.'
    : `${me ? 'Aún no estás en la ciudad' : geo.geoStatus() === 'denied' ? 'Sin permiso de ubicación' : 'Buscando tu ubicación'}: de momento, desde ${t.home ? 'tu casa' : 'el centro'}.`;
  box.innerHTML = shopsNear(from).map((s) => `<a href="https://maps.apple.com/?daddr=${s.lat},${s.lon}&dirflg=${{ walk: 'w', transit: 'r', car: 'r' }[wayOf(s.m)]}" target="_blank" rel="noopener"><span><strong>${esc(s.name)}</strong><span>${wayInfo(s.m)}</span>${s.train ? '<span>Estación de tren. Aquí carga solo saldo (zapping): vale para metro, bus y tranvía.</span>' : `<span class="leg"><small>${s.lines.map(lineTag).join('')}</small></span>`}</span>${icon('nav')}</a>`).join('');
  $('.shops-pay', sheet).href = `https://maps.apple.com/?q=Payshop&sll=${from.lat},${from.lon}`;
}
function loadWays(t, on = ui.day) {
  const day = on < today() ? today() : on, tz = tzOf(t, on);
  if (!on || !tz) return;
  for (const k of new Set([...document.querySelectorAll('[data-way]')].map((e) => e.dataset.way))) {
    if (ways.known(k)) continue;
    ways.find(k, instant(day, k.endsWith('t') ? '16:00' : '10:00', tz)).then((r) => {
      if (r) document.querySelectorAll(`[data-way="${k}"]`).forEach((e) => { e.innerHTML = wayHtml(+e.dataset.m, e.dataset.label, r, e.dataset.fare); });
    });
  }
}
function geoRow() {
  if (cur().home) return '';
  const s = geo.geoStatus();
  if (s === 'on') return '';
  if (s === 'wait') return `<p class="geo">${icon('nav')}Buscando tu ubicación…</p>`;
  if (s === 'denied') return `<p class="geo">${icon('nav')}<span>El permiso de ubicación está desactivado. Actívalo en Ajustes del iPhone, Privacidad y seguridad, Localización, Sitios web de Safari.</span></p>`;
  if (s === 'error') return `<button class="geo" data-act="geo">${icon('nav')}<span>No encuentro tu ubicación. Toca para reintentar</span></button>`;
  return `<button class="geo" data-act="geo">${icon('nav')}<span>Ver a cuánto estoy de cada sitio</span></button>`;
}

function renderList(t) {
  const list = stopsOf(t, ui.day), body = $('.body');
  if (!list.length) {
    body.innerHTML = `<div class="scroll">${dayHead(t)}<div class="empty">
      <p>${ui.day === null ? 'No tienes nada pendiente de colocar.' : 'Este día está libre.'}</p>
      <button class="btn blue" data-act="add">${icon('search')}Buscar sitios en ${esc(cityOf(t).name)}</button>
      ${ui.day !== null && stopsOf(t, null).length ? `<button class="btn plain" data-act="day" data-day="">Ver los que están por colocar</button>` : ''}
    </div></div>`;
    return;
  }
  if (ui.sorting) return renderSorting(t, list, body);
  const nextId = ui.day === null ? null : list.find((s) => !s.done)?.id;
  const path = ui.day === null ? null : dayPath(t, list), legsOf = (s) => path?.legs.get(s.id) || { into: [], out: [] };
  // Entre la mañana y la tarde, el camino se lee en la franja del almuerzo.
  const firstT = list.find((s) => partOf(s) === 't'), noon = firstT && list.some((s) => partOf(s) === 'm') ? legsOf(firstT).into : [];
  const inPause = noon.length === 1 && !(firstT.id === nextId && t.home) ? noon[0] : null;
  const rowOf = (s) => {
    const i = list.indexOf(s), { into, out } = legsOf(s), inside = s.id === nextId && t.home ? into.at(-1) : null;
    const check = `<button class="check" data-act="toggle" data-id="${s.id}" aria-pressed="${s.done}" aria-label="${esc(s.name)}, visitado">${icon('check')}</button>`;
    const num = ui.day === null ? '' : `<span class="num">${i + 1}</span>`;
    const time = s.time ? `<time>${icon('ticket')}${s.time}</time>` : '';
    const inner = s.id === nextId
      ? `<article class="stop big">
          <button class="open" data-act="open" data-id="${s.id}" aria-label="Ver ${esc(s.name)}"><span class="ph">${photo(s.photo, s.kind)}</span></button>
          ${num}${check}
          <div class="big-in"><h3>${time}${esc(s.name)}</h3>
            <div class="big-row"><p class="far" data-dist="${s.id}" data-fmt="big"></p>
            ${hasPos(s) ? `<a class="btn blue" href="${dirs(s)}" target="_blank" rel="noopener">${icon('nav')}Cómo llegar</a>` : ''}</div>
            ${inside ? legLine(inside, inside.from ? inside.label : '', 'p', 'way') : ''}
          </div></article>`
      : `<article class="stop ${s.done ? 'done' : ''}">
          <button class="open" data-act="open" data-id="${s.id}"><span class="ph">${photo(s.photo, s.kind, true)}${num}</span>
            <span class="txt"><strong>${time}${esc(s.name)}</strong><span data-dist="${s.id}"></span></span></button>
          ${check}</article>`;
    const before = into.filter((l) => l !== inside && l !== inPause);
    return `<li>${before.map((l) => legLine(l)).join('')}${inner}${out.map((l) => legLine(l)).join('')}</li>`;
  };
  const block = (p) => {
    const l = list.filter((s) => partOf(s) === p), name = p === 'm' ? 'Mañana' : 'Tarde';
    return `<section class="part"><header><h3>${name}</h3><button class="btn plain" data-act="add" data-part="${p}" aria-label="Añadir a la ${name.toLowerCase()}">${icon('plus')}Añadir</button></header>
      ${l.length ? `<ol class="stops">${l.map(rowOf).join('')}</ol>` : `<p class="muted">Nada por la ${name.toLowerCase()}.</p>`}</section>`;
  };
  const rows = ui.day === null ? `<ol class="stops">${list.map(rowOf).join('')}</ol>`
    : `${block('m')}<p class="pause">${icon('food')}<span>Almuerzo y descanso</span>${inPause ? legLine(inPause, inPause.label || 'Hasta lo siguiente', 'small', 'way') : ''}</p>${block('t')}`;
  body.innerHTML = `<div class="scroll">${dayHead(t)}${geoRow()}
    ${rows}
    ${list.length > 1 || ui.day !== null ? `<div class="tools"><button class="btn plain" data-act="sort">${icon('sort')}Cambiar el orden</button>
      ${ui.day !== null && list.filter((s) => hasPos(s) && !s.done).length > 2 ? `<button class="btn plain" data-act="nearest">${icon('route')}Ordenar por cercanía</button>` : ''}</div>` : ''}
  </div>`;
  loadWays(t);
  paintDistances();
}
const dirs = (s) => {
  const me = geo.pos(), byCar = s.day && originOf(s).leg?.mode === 'car', from = me || (s === cur()?.home ? null : cur()?.home);
  return `https://maps.apple.com/?daddr=${s.lat},${s.lon}${byCar ? '&dirflg=d' : from ? '&dirflg=' + { walk: 'w', transit: 'r', car: 'd' }[wayOf(dist(from, s))] : ''}`;
};

/* Reordenar arrastrando */
function renderSorting(t, list, body) {
  body.innerHTML = `<div class="scroll">${dayHead(t)}<ol class="sort">${(ui.day === null ? list : [...list.filter((s) => partOf(s) === 'm'), null, ...list.filter((s) => partOf(s) === 't')]).map((s) => !s ? `<li class="cut">${icon('food')}Tarde: arrastra aquí debajo</li>` : `<li data-id="${s.id}">
    <span class="ph">${photo(s.photo, s.kind, true)}</span><strong>${esc(s.name)}</strong>
    <button class="grip" aria-label="Mover ${esc(s.name)}. Usa las flechas arriba y abajo">${icon('grip')}</button></li>`).join('')}</ol>
    <div class="tools"><button class="btn blue" data-act="sort-end">Listo</button></div></div>`;
  const ol = $('.sort', body);
  const commit = () => {
    let part = 'm';
    const ids = [];
    [...ol.children].forEach((li) => {
      if (!li.dataset.id) { part = 't'; return; }
      ids.push(li.dataset.id);
      if (ui.day !== null) place(t, li.dataset.id).part = part;
    });
    reorder(t, ui.day, ids);
  };
  ol.addEventListener('keydown', (e) => {
    const li = e.target.closest('li');
    if (!li || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const o = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
    if (!o) return;
    e.key === 'ArrowUp' ? o.before(li) : o.after(li);
    e.target.focus(); commit();
  });
  ol.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.grip');
    if (!g) return;
    e.preventDefault();
    const li = g.closest('li'), items = [...ol.children], from = items.indexOf(li), h = li.offsetHeight + 8, sc = $('.scroll', body);
    const y0 = upright.point(e).y, s0 = sc.scrollTop;
    let to = from, y = y0, raf;
    g.setPointerCapture(e.pointerId);
    li.classList.add('drag');
    const place = () => {
      const dy = y - y0 + sc.scrollTop - s0;
      li.style.transform = `translateY(${dy}px)`;
      to = Math.max(0, Math.min(items.length - 1, from + Math.round(dy / h)));
      items.forEach((o, i) => { if (o !== li) o.style.transform = `translateY(${i > from && i <= to ? -h : i < from && i >= to ? h : 0}px)`; });
    };
    const auto = () => {
      const r = upright.box(sc);
      const v = y < r.top + 50 ? -6 : y > r.bottom - 50 ? 6 : 0;
      if (v) { sc.scrollTop += v; place(); }
      raf = requestAnimationFrame(auto);
    };
    raf = requestAnimationFrame(auto);
    g.onpointermove = (m) => { y = upright.point(m).y; place(); };
    g.onpointerup = g.onpointercancel = () => {
      cancelAnimationFrame(raf);
      g.onpointermove = g.onpointerup = g.onpointercancel = null;
      items.forEach((o) => { o.style.transition = 'none'; o.style.transform = ''; });
      li.classList.remove('drag');
      if (to !== from) { to > from ? items[to].after(li) : items[to].before(li); commit(); }
      requestAnimationFrame(() => items.forEach((o) => { o.style.transition = ''; }));
    };
  });
}
function reorder(t, day, ids) {
  const sorted = ids.map((id) => place(t, id));
  let k = 0;
  t.stops = t.stops.map((s) => (s.day === day ? sorted[k++] : s));
  save();
}

/* ---------- Mapa ---------- */
let map = null, meDot = null;
function destroyMap() { if (map) { map._animatingZoom = false; map.remove(); } map = null; meDot = null; }
const PIN = 56;
// Cada foto va encima de su punto. Si dos se pisan se separan, y una línea une cada una con su sitio.
function spreadPins(pins) {
  const z = map.getZoom(), l = pins.map((p) => { const o = map.project(p.at, z); return { p, x: o.x, y: o.y - PIN / 2 - 12 }; });
  for (let n = 0, hit = true; hit && n < 80; n++) {
    hit = false;
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      const a = l[i], b = l[j], gap = Math.hypot(a.x - b.x, a.y - b.y), need = PIN + 4;
      if (gap >= need - .5) continue;
      hit = true;
      const t = gap > .5 ? Math.atan2(b.y - a.y, b.x - a.x) : i * 2.4 + j, m = (need - gap) / 2;
      a.x -= Math.cos(t) * m; a.y -= Math.sin(t) * m; b.x += Math.cos(t) * m; b.y += Math.sin(t) * m;
    }
  }
  for (const { p, x, y } of l) {
    const to = map.unproject([x, y], z);
    p.pin.setLatLng(to); p.stem.setLatLngs([p.at, to]);
  }
}
function renderMap(t) {
  $('.body').innerHTML = '<div id="map"></div><p class="map-note" hidden></p><button class="round map-me" data-act="geo" aria-label="Ver dónde estoy">' + icon('nav') + '</button>';
  const list = stopsOf(t, ui.day), pts = list.filter(hasPos);
  upright.fixMap();
  map = L.map('map', { zoomControl: false }).setView([cityOf(t).lat, cityOf(t).lon], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
  map.attributionControl.setPrefix(false);
  const ll = pts.map((s) => [s.lat, s.lon]);
  // Cada día sale de la casa, pasa por los sitios (y por la casa o el coche si toca) y vuelve.
  const xy = (p) => [p.lat, p.lon], path = ui.day === null ? null : dayPath(t, list), home = t.home && (path || dist(t.home, cityOf(t)) < 30000) ? xy(t.home) : null;
  const way = [...(home ? [home] : []), ...ll, ...(path?.car ? [xy(path.car)] : [])];
  const spot = (p, ic, name, cls, run) => L.marker(xy(p), { title: name, alt: name, zIndexOffset: 4000, icon: L.divIcon({ className: 'mk-home ' + cls, html: icon(ic), iconSize: [40, 40] }) }).addTo(map).on('click', run);
  if (home) spot(t.home, 'house', 'Tu casa', '', () => openHome());
  if (path?.car) spot(path.car, 'car', 'El coche', 'mk-car', () => openCar());
  path?.all.forEach((l) => L.polyline([xy(l.a), xy(l.b)], { color: '#1740D6', weight: 4, opacity: .75, lineCap: 'round', ...(l.mode === 'car' ? {} : { dashArray: '1 9' }) }).addTo(map));
  const pins = [];
  list.forEach((s, i) => {
    if (!hasPos(s)) return;
    const mark = s.done ? icon('check') : ui.day === null ? '' : i + 1;
    const at = [s.lat, s.lon], look = { color: '#14203D', interactive: false };
    pins.push({ at, stem: L.polyline([at, at], { ...look, weight: 2 }).addTo(map), dot: L.circleMarker(at, { ...look, radius: 5, weight: 2, color: '#fff', fillColor: '#14203D', fillOpacity: 1 }).addTo(map),
      pin: L.marker(at, { title: s.name, alt: `${ui.day === null ? '' : i + 1 + '. '}${s.name}${s.done ? ', visitado' : ''}`, zIndexOffset: (list.length - i) * 100, icon: L.divIcon({ className: 'mk' + (s.done ? ' done' : ''), html: `<span>${photo(s.photo, s.kind, true)}</span>${mark ? `<b>${mark}</b>` : ''}`, iconSize: [PIN, PIN] }) })
        .addTo(map).on('click', () => openStop(s.id)) });
  });
  const spread = () => spreadPins(pins);
  map.on('zoomend', spread);
  if (way.length) map.fitBounds(way, { paddingTopLeft: [48, 88], paddingBottomRight: [48, path?.all.length && ui.day >= today() ? 104 : 40], maxZoom: 16, animate: false });
  spread();
  if (!pts.length) { const n = $('.map-note'); n.hidden = false; n.textContent = 'Los sitios que añadas aparecerán aquí.'; }
  const path_ = path?.all.length ? path : null;
  if (path_ && ui.day >= today()) $('.body').insertAdjacentHTML('beforeend', `<button class="btn blue go-start" data-act="go">${icon('nav')}Iniciar el día</button>`);
  paintMe();
}
function paintMe() {
  const p = geo.pos(), b = $('.map-me');
  if (b) b.hidden = !!p;
  if (!map || !p) return;
  const who = cloud.user() && state.me;
  if (meDot) meDot.setLatLng([p.lat, p.lon]);
  else meDot = L.marker([p.lat, p.lon], { interactive: false, zIndexOffset: 5000, icon: who ? L.divIcon({ className: 'me-pic', html: `<i></i>${face(who)}`, iconSize: [48, 48] }) : L.divIcon({ className: 'me', html: '<i></i>', iconSize: [20, 20] }) }).addTo(map);
  const arrow = $('i', meDot.getElement());
  arrow.hidden = p.head == null;
  if (p.head != null) arrow.style.transform = `rotate(${p.head}deg)`;
}

/* ---------- Día en marcha: guiado hasta el siguiente sitio ---------- */
const GO = 'viajes-marcha';
let go = null, trip_ = null, lines = [], follow = true, lock = null;
try { go = JSON.parse(localStorage.getItem(GO)); if (go && !(go.day >= today() && Array.isArray(go.passed))) go = null; } catch { /* no había ninguno */ }
const keepGo = () => { try { go ? localStorage.setItem(GO, JSON.stringify(go)) : localStorage.removeItem(GO); } catch { /* sin sitio: solo se pierde al cerrar */ } };
const going = (t) => go?.id === t.id && go.day === ui.day && ui.view === 'map';
// Lo siguiente del recorrido: un sitio, la casa o el coche.
function nextLeg(t) {
  const all = dayPath(t, stopsOf(t, go.day)).all, me = geo.pos();
  const seen = (l) => go.passed.includes(l.key) || (l.to === 'stop' && l.b.done);
  const l = all[all.reduce((n, x, i) => (seen(x) ? i : n), -1) + 1] || null;
  // Si aún estás de viaje hacia la ciudad, lo primero es la casa.
  if (l && me && t.home && !go.passed.includes('llegada') && l === all[0] && dist(me, t.home) > 30000) return { a: me, b: t.home, to: 'home', key: 'llegada', mode: 'car' };
  return l;
}
const legName = (l) => (l.to === 'home' ? 'Tu casa' : l.to === 'car' ? 'El coche' : l.b.name);
const goMode = (l, from) => { const w = wayOf(dist(from, l.b)); return l.mode === 'car' && w !== 'walk' ? 'car' : w; };
const LINE = { 'metro azul': '#2C66B0', 'metro amarillo': '#E0A000', 'metro verde': '#00786A', 'metro rojo': '#C8185A' };
async function awake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } }

function renderGo(t) {
  const l = nextLeg(t);
  if (!l) { endGo('Día terminado.'); return renderTrip(); }
  destroyMap(); lines = [];
  app.innerHTML = `<div class="screen going"><section class="go-top" aria-live="polite"></section>
    <main class="body"><div id="map"></div><button class="round map-me" data-act="go-center" aria-label="Volver a centrar" hidden>${icon('nav')}</button></main>
    <section class="go-card"><div class="go-to"><span class="ph">${l.to === 'stop' ? photo(l.b.photo, l.b.kind, true) : `<span class="nophoto">${icon(l.to === 'home' ? 'house' : 'car')}</span>`}</span>
        <div><strong>${esc(legName(l))}</strong><span class="go-left">Buscando el camino…</span></div>
        <button class="round soft" data-act="go-end" aria-label="Terminar">${icon('close')}</button></div>
      <div class="way go-rides"><span></span></div>
      ${goMode(l, geo.pos() || l.a) === 'transit' ? `<div class="chips"><button data-act="go-bus" aria-pressed="${!!go.bus}">Solo en autobús</button></div>` : ''}
      <div class="row"><button class="btn yellow" data-act="go-next">${icon('check')}He llegado</button><a class="btn plain" target="_blank" rel="noopener">${icon('map')}Abrir en Mapas</a></div></section></div>`;
  upright.fixMap();
  const from = geo.pos() || l.a;
  map = L.map('map', { zoomControl: false }).setView([from.lat, from.lon], 16);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>, rutas <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">FOSSGIS</a>' }).addTo(map);
  map.attributionControl.setPrefix(false);
  L.marker([l.b.lat, l.b.lon], { alt: legName(l), icon: l.to === 'stop' ? L.divIcon({ className: 'mk', html: `<span>${photo(l.b.photo, l.b.kind, true)}</span>`, iconSize: [PIN, PIN] }) : L.divIcon({ className: 'mk-home' + (l.to === 'car' ? ' mk-car' : ''), html: icon(l.to === 'home' ? 'house' : 'car'), iconSize: [40, 40] }) }).addTo(map);
  follow = true;
  map.on('dragstart', () => { follow = false; $('.map-me').hidden = false; });
  if (trip_?.key !== l.key) trip_ = { key: l.key, r: null, at: 0, lost: 0 };
  paintGo(true);
}
function paintGo(fresh) {
  const t = cur();
  if (!t || !going(t) || !map || !$('.going')) return;
  const l = nextLeg(t), me = geo.pos(), from = me || l?.a, w = trip_;
  if (!l || l.key !== w?.key) return renderTrip();
  paintMe();
  if ($('.map-me') && follow) $('.map-me').hidden = true;
  const mode = goMode(l, from), s = w.r && guide.snap(w.r, from), wide = w.r?.mode === 'transit' ? 400 : w.r?.mode === 'car' ? 120 : 60;
  w.lost = s && s.off > wide + Math.min(me?.acc || 0, 100) ? w.lost + 1 : 0;
  $('.go-card a').href = `https://maps.apple.com/?${me ? '' : `saddr=${from.lat},${from.lon}&`}daddr=${l.b.lat},${l.b.lon}&dirflg=${{ walk: 'w', transit: 'r', car: 'd' }[mode]}`;
  // Se pide el camino al empezar y si te sales de él, nunca más de una vez cada 20 segundos.
  // Si el metro o el bus ya ha salido y sigues camino de la parada, se busca el siguiente.
  const n0 = s ? w.r.part[s.i] : 0, bus = s && w.r.parts[n0].kind === 'walk' && w.r.parts.slice(n0).find((x) => x.kind === 'ride'), missed = bus && bus.dep && Date.now() > +new Date(bus.dep) + 60000;
  if ((!w.r || w.lost > 1 || missed || (w.guess && me)) && !w.busy && Date.now() - w.at > 20000) {
    w.busy = true; w.at = Date.now();
    guide.route(from, l.b, mode, go.bus ? ways.ONLY.bus : '').then((r) => { w.r = r; w.lost = 0; w.guess = !me; w.bad = false; }, () => { w.bad = true; }).finally(() => { w.busy = false; if (trip_ === w) paintGo(true); });
  }
  lines.forEach((x) => x.remove()); lines = [];
  const draw = (pts, o) => lines.push(L.polyline(pts, { color: '#fff', weight: 11, opacity: .9, lineCap: 'round', interactive: false }).addTo(map), L.polyline(pts, { color: '#1740D6', weight: 7, lineCap: 'round', interactive: false, ...o }).addTo(map));
  const top = $('.go-top'), left = $('.go-left'), tell = (ic, a, b) => { top.innerHTML = `${icon(ic)}<div><strong>${esc(a)}</strong>${b ? `<span>${esc(b)}</span>` : ''}</div>`; };
  const gps = me ? '' : geo.geoStatus() === 'denied' ? 'Sin permiso de ubicación: te marco el camino desde el punto anterior.' : 'Buscando tu ubicación…';
  if (!w.r) {
    draw([[from.lat, from.lon], [l.b.lat, l.b.lon]], { dashArray: '1 12' });
    left.textContent = w.bad ? `${fmtDist(dist(from, l.b))} en línea recta` : 'Buscando el camino…';
    tell('nav', w.bad ? 'No encuentro el camino por las calles' : `Hacia ${legName(l)}`, w.bad ? 'Lo intento otra vez en unos segundos.' : gps);
  } else {
    guide.rest(w.r, s).forEach((p) => draw(p.pts, p.kind === 'ride' ? { color: LINE[p.line] || '#14203D' } : p.kind === 'walk' && w.r.mode === 'transit' ? { dashArray: '1 12' } : {}));
    const m = w.r.len - s.done, end = w.r.end ? new Date(w.r.end) - Date.now() : 0 /* en transporte manda el horario, con la espera incluida */, min = Math.max(1, Math.round(end > 0 ? end / 6e4 : (w.r.sec * m) / (w.r.len || 1) / 60)), here = dist(from, l.b);
    left.textContent = `${fmtDist(m)}, ${min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`}, a las ${clock(Date.now() + min * 6e4, tzOf(t, go.day) || undefined)}`;
    const p = w.r.parts[w.r.part[s.i]], ride = w.r.parts.slice(w.r.part[s.i]).find((x) => x.kind === 'ride');
    if (me && here < (w.r.mode === 'car' ? 120 : 50)) tell('check', 'Has llegado', legName(l));
    else if (w.r.mode === 'transit') {
      if (p.kind === 'ride') tell('train', `Baja en ${p.to}`, `Vas en ${p.line}`);
      else if (ride) tell('walk', `Ve andando a ${ride.from}`, `Allí coge el ${ride.line}${ride.head ? `, dirección ${ride.head}` : ''}`);
      else tell('walk', `Ve andando a ${legName(l)}`, gps);
    } else {
      const n = w.r.steps.find((x) => x.at > s.done + 8);
      if (n && n.m !== 'arrive') tell(/left/.test(n.m) ? 'left' : /right/.test(n.m) ? 'right' : 'up', `${n.t} en ${fmtDist(n.at - s.done)}`, n.name || gps);
      else tell('up', 'Sigue recto', `${fmtDist(m)} hasta ${legName(l)}`);
    }
    $('.go-rides > span').innerHTML = w.r.parts.filter((x, i) => x.kind === 'ride' && i >= w.r.part[s.i]).map((x) => `<small>${lineTag(x.line)}<span>De ${esc(x.from)} a ${esc(x.to)}${x.dep && tzOf(t, go.day) ? `, sale a las ${clock(new Date(x.dep), tzOf(t, go.day))}` : ''}</span></small>`).join('');
  }
  if (!follow) return;
  if (me) map.setView([me.lat, me.lon], fresh ? (mode === 'car' ? 15 : 17) : map.getZoom(), { animate: !fresh });
  else if (w.r && fresh) map.fitBounds(w.r.pts, { padding: [48, 48], animate: false });
}
setInterval(() => { if ($('.going') && !document.hidden) paintGo(); }, 20000); // aunque estés parado, corre el reloj
function endGo(msg) { go = null; trip_ = null; keepGo(); lock?.release?.().catch(() => {}); lock = null; if (msg) toast(msg); }

/* ---------- Ficha de un sitio ---------- */
function openStop(id) {
  const t = cur(), s = place(t, id);
  if (!s) return;
  // El último sitio del día siempre acaba en casa.
  const ends = s.day && t.home && stopsOf(t, s.day).at(-1) === s ? [['', 'Vuelvo a casa'], ['car', 'Voy a por el coche']] : [['', 'Voy al siguiente'], ['home', 'Vuelvo a casa'], ['car', 'Voy a por el coche']];
  const g = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.name + ' ' + cityOf(t, s.day).name)}`;
  openSheet(`<div class="sheet-body stop-sheet">
    <div class="ph hero">${photo(s.photo, s.kind)}<label class="round photo-btn" aria-label="Cambiar la foto">${icon('camera')}<input type="file" accept="image/*" data-file="photo"></label></div>
    <h2>${esc(s.name)}</h2>
    <p class="far" data-dist="${s.id}" data-fmt="big"></p>
    <div class="row">${hasPos(s) ? `<a class="btn blue" href="${dirs(s)}" target="_blank" rel="noopener">${icon('nav')}Cómo llegar</a>` : ''}
      <button class="btn ${s.done ? 'yellow' : 'plain'}" data-act="toggle-sheet" data-id="${s.id}" aria-pressed="${s.done}">${icon('check')}${s.done ? 'Visitado' : 'Marcar visitado'}</button></div>
    ${hasPos(s) ? '' : `<button class="btn plain wide" data-act="here" data-id="${s.id}">${icon('pin')}Estoy aquí: guardar esta ubicación</button>`}
    <p class="about">${esc(s.about || s.desc)}</p>
    <p class="links"><a href="${esc(g)}" target="_blank" rel="noopener">Horarios y entradas en Google Maps</a>
      ${s.wiki ? `<a href="https://${s.wiki.lang}.wikipedia.org/wiki/${encodeURIComponent(s.wiki.title)}" target="_blank" rel="noopener">Leer más en Wikipedia</a>` : ''}</p>
    <h3>Día</h3>
    <div class="chips">${[...daysOf(t), null].map((d) => `<button data-act="move" data-id="${s.id}" data-day="${d || ''}" aria-pressed="${s.day === d}">${d ? cap(fmtShort(d)) : 'Decidir más tarde'}</button>`).join('')}</div>
    <div class="partpick" ${s.day ? '' : 'hidden'}><h3>Momento del día</h3><div class="chips">${[['m', 'Mañana'], ['t', 'Tarde']].map(([p, n]) => `<button data-act="part" data-id="${s.id}" data-part="${p}" aria-pressed="${partOf(s) === p}">${n}</button>`).join('')}</div></div>
    <div class="partpick after" ${s.day ? '' : 'hidden'}><h3>Al terminar aquí</h3><div class="chips">${ends.map(([k, n]) => `<button data-act="after" data-id="${s.id}" data-k="${k}" aria-pressed="${(s.after === 'home' && ends.length < 3 ? '' : s.after || '') === k}">${n}</button>`).join('')}</div></div>
    <label class="field"><span>Hora de la entrada o reserva</span><input type="time" data-set="time"></label>
    <button class="btn plain wide" data-h="no-time" hidden>${icon('close')}Quitar la hora</button>
    <div class="alarm"></div>
    <label class="field"><span>Notas</span><textarea rows="3" data-set="note" placeholder="Reserva, precio, qué pedir…">${esc(s.note)}</textarea></label>
    <button class="btn plain danger" data-act="remove" data-id="${s.id}">${icon('trash')}Quitar del viaje</button>
  </div>`, true);
  paintDistances();
  // La hora se pone aquí y no en el HTML: «Restablecer» del iPhone vuelve al valor escrito en el HTML, y así la deja vacía.
  const hour = $('[data-set=time]', sheet), off = $('[data-h=no-time]', sheet);
  hour.value = s.time;
  off.hidden = !s.time;
  sheet.querySelectorAll('[data-set]').forEach((el) => {
    el.oninput = el.onchange = () => {
      const k = el.dataset.set;
      if (s[k] === el.value) return;
      s[k] = el.value;
      if (k === 'time') { off.hidden = !s.time; onTime(t, s); paintAlarm(t, s); }
      save();
    };
  });
  off.onclick = () => { hour.value = ''; hour.onchange(); };
  paintAlarm(t, s);
  $('[data-file]', sheet).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { s.photo = await shrink(file); save(); $('.hero img, .hero .nophoto', sheet).outerHTML = photo(s.photo); } catch { toast('No se ha podido leer esa foto.'); }
  };
  if (!s.about && s.wiki) api.about(s.wiki).then((txt) => {
    if (!txt) return;
    s.about = txt; save();
    const p = $('.about', sheet);
    if (p && $(`[data-dist="${s.id}"]`, sheet)) p.textContent = txt;
  }).catch(() => {});
}
// Con hora puesta, el sitio va a su parte del día y detrás de lo que sea más temprano.
function onTime(t, s) {
  if (!s.time) return;
  s.part = s.time >= '15:00' ? 't' : 'm';
  sheet.querySelectorAll('[data-act=part]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.part === s.part));
  const rest = t.stops.filter((o) => o !== s), mine = rest.filter((o) => o.day === s.day && partOf(o) === s.part && o.time);
  const later = mine.find((o) => o.time > s.time), earlier = mine.filter((o) => o.time <= s.time).at(-1);
  const at = t.stops.indexOf(s);
  if ((!later || at < t.stops.indexOf(later)) && (!earlier || at > t.stops.indexOf(earlier))) return;
  rest.splice(later ? rest.indexOf(later) : rest.indexOf(earlier) + 1, 0, s);
  t.stops = rest;
}
const LEADS = [[0, 'A la hora'], [30, '30 min antes'], [60, '1 h antes'], [120, '2 h antes']];
const alarmsOf = (s) => s.alarms || [60, 0];
function paintAlarm(t, s) {
  const el = $('.alarm', sheet);
  if (!el) return;
  if (!s.time) { el.innerHTML = s.alarmAt ? '<p class="hint">Si ya pusiste la alarma, bórrala también en el Calendario del iPhone.</p>' : ''; return; }
  if (!s.day) { el.innerHTML = '<p class="muted">Elige un día para poder ponerle alarma.</p>'; return; }
  const now = `${s.day} ${s.time}`;
  el.innerHTML = `<h3>Avisarme</h3><div class="chips">${LEADS.map(([m, n]) => `<button data-act="lead" data-id="${s.id}" data-min="${m}" aria-pressed="${alarmsOf(s).includes(m)}">${n}</button>`).join('')}</div>
    <button class="btn blue wide" data-act="alarm" data-id="${s.id}" ${alarmsOf(s).length ? '' : 'disabled'}>${icon('bell')}Poner la alarma en el Calendario</button>
    <p class="hint">${s.alarmAt && s.alarmAt !== now ? 'Has cambiado el día o la hora después de poner la alarma. Ponla otra vez y borra la antigua en el Calendario.' : 'Avisa el Calendario del iPhone, así que suena aunque esta app esté cerrada.'}</p>`;
}
async function toCalendar(t, list) {
  const body = ics(list.map((s) => ({ s: { ...s, alarms: alarmsOf(s) }, tz: tzOf(t, s.day), city: cityOf(t, s.day).name })));
  const file = new File([body], list.length === 1 ? 'entrada.ics' : 'entradas.ics', { type: 'text/calendar' });
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (installed && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { return e.name !== 'AbortError' && toast('No se ha podido abrir el Calendario.'); }
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    if (navigator.standalone === undefined) a.download = file.name; // en Safari de iPhone se abre directamente
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  list.forEach((s) => { s.alarmAt = `${s.day} ${s.time}`; });
  save();
}
// Foto de perfil: cuadrada, centrada y pequeña.
// La foto del móvil puede ser enorme: se pasa a un lienzo más pequeño para moverla con soltura.
async function readPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
// Encajar la foto en el círculo: un dedo la mueve, dos la acercan. Nunca deja huecos dentro.
function openCrop(pic, use, back) {
  openSheet(`<div class="sheet-head"><h2>Encaja tu foto</h2><button class="round soft" aria-label="Volver sin cambiar la foto">${icon('close')}</button></div>
    <div class="crop" tabindex="0" role="group" aria-label="Tu foto. Muévela con las flechas."><i></i></div>
    <p class="crop-tip">Muévela con el dedo y pellizca para acercarla.</p>
    <div class="crop-zoom"><button class="round soft" data-step="-12" aria-label="Alejar">${icon('minus')}</button><input type="range" min="0" max="100" step="any" value="0" aria-label="Zoom"><button class="round soft" data-step="12" aria-label="Acercar">${icon('plus')}</button></div>
    <div class="edit-foot"><button class="btn blue wide">Usar esta foto</button></div>`);
  const stage = $('.crop', sheet), bar = $('.crop-zoom input', sheet), ok = $('.edit-foot .btn', sheet);
  stage.prepend(pic);
  const MAX = 5, d = $('i', stage).offsetWidth, min = d / Math.min(pic.width, pic.height);
  let s = min, x = pic.width / 2, y = pic.height / 2; // escala y punto de la foto que cae en el centro del círculo
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const draw = () => {
    const h = d / 2 / s;
    x = clamp(x, h, pic.width - h); y = clamp(y, h, pic.height - h);
    pic.style.transform = `translate(${stage.clientWidth / 2 - x * s}px, ${stage.clientHeight / 2 - y * s}px) scale(${s})`;
    bar.value = Math.log(s / min) / Math.log(MAX) * 100;
  };
  // px, py: desde el centro del círculo hasta el punto que no debe moverse al hacer zoom.
  const zoom = (to, px = 0, py = 0) => {
    const n = clamp(to, min, min * MAX);
    x += px / s - px / n; y += py / s - py / n; s = n; draw();
  };
  const at = (v) => min * MAX ** (v / 100);
  draw();
  bar.oninput = () => zoom(at(+bar.value));
  for (const b of sheet.querySelectorAll('[data-step]')) b.onclick = () => zoom(at(+bar.value + +b.dataset.step));

  const fingers = new Map();
  const look = () => {
    const l = [...fingers.values()].slice(0, 2), [a, b = a] = l;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  const middle = () => { const b = upright.box(stage); return { x: b.left + stage.clientWidth / 2, y: (b.top + b.bottom) / 2 }; };
  stage.onpointerdown = (e) => {
    if (e.button) return;
    try { stage.setPointerCapture(e.pointerId); } catch { /* el dedo ya se ha levantado */ }
    fingers.set(e.pointerId, upright.point(e));
  };
  stage.onpointermove = (e) => {
    if (!fingers.has(e.pointerId)) return;
    const was = look();
    fingers.set(e.pointerId, upright.point(e));
    const now = look(), m = middle();
    x -= (now.x - was.x) / s; y -= (now.y - was.y) / s;
    if (was.gap > 10 && now.gap > 10) zoom(s * now.gap / was.gap, now.x - m.x, now.y - m.y); else draw();
  };
  stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = (e) => fingers.delete(e.pointerId);
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const m = middle(), p = upright.point(e);
    zoom(s * Math.exp(-e.deltaY / 300), p.x - m.x, p.y - m.y);
  }, { passive: false });
  stage.onkeydown = (e) => {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (k) { e.preventDefault(); x -= k[0] * 10 / s; y -= k[1] * 10 / s; draw(); }
  };
  $('.sheet-head .round', sheet).onclick = back;
  ok.onclick = () => {
    const c = document.createElement('canvas'), n = d / s, g = c.getContext('2d');
    c.width = c.height = 288;
    g.imageSmoothingQuality = 'high';
    g.drawImage(pic, x - n / 2, y - n / 2, n, n, 0, 0, 288, 288);
    let src;
    for (let q = 0.85; q > 0.2; q -= 0.1) { src = c.toDataURL('image/jpeg', q); if (src.length < 58000) break; }
    use(src);
  };
}
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    const k = Math.min(1, 1100 / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = im.width * k; c.height = im.height * k;
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- Cuenta ---------- */
let authMode = 'up', afterAuth = null, cloudState = '';
const authForm = () => {
  const up = authMode === 'up';
  return `<form class="auth" novalidate>
    ${up ? '<label class="field"><span>Tu nombre</span><input name="name" autocomplete="given-name" maxlength="40" required></label>' : ''}
    <label class="field"><span>Correo</span><input name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" required></label>
    <label class="field"><span>Contraseña</span><input name="password" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" minlength="8" maxlength="72" required></label>
    ${up ? '<p class="hint">Mínimo 8 caracteres. Guárdala en el móvil: como no enviamos correos, no se puede recuperar.</p>' : ''}
    <p class="auth-error" role="alert"></p>
    <button class="btn blue wide">${up ? 'Crear cuenta' : 'Entrar'}</button>
    <button type="button" class="btn plain" data-act="auth-mode" data-mode="${up ? 'in' : 'up'}">${up ? 'Ya tengo cuenta' : 'Crear una cuenta nueva'}</button>
  </form>`;
};
function renderAuth(intro) {
  document.title = 'Viajes';
  app.innerHTML = `<div class="home gate"><main class="home-list">
    <h1>${intro ? esc(intro.title) : 'Viajes'}</h1><p>${intro ? esc(intro.text) : 'Entra con tu correo y tendrás tus viajes guardados, abras la app desde donde la abras.'}</p>
    <div class="card">${authForm()}</div>
    ${intro ? '' : '<button class="btn plain" data-act="guest">Seguir sin cuenta</button>'}</main></div>`;
  wireAuth();
}
function openAuth(text) {
  openSheet(`<div class="sheet-head"><h2>Tu cuenta</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <div class="sheet-body"><p class="auth-why">${esc(text || 'Tus viajes se guardan en tu cuenta y los tienes en cualquier móvil.')}</p>${authForm()}</div>`);
  wireAuth();
}
const authErrors = { nombre: 'Escribe tu nombre.', correo: 'Ese correo no parece correcto.', clave: 'La contraseña tiene que tener entre 8 y 72 caracteres.', existe: 'Ya hay una cuenta con ese correo. Pulsa «Ya tengo cuenta».', invalid_credentials: 'El correo o la contraseña no coinciden.' };
function wireAuth() {
  const form = $('.auth');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const say = (t) => { $('.auth-error', form).textContent = t; }, up = authMode === 'up', btn = $('.btn.wide', form);
    const name = up ? form.elements.name.value.trim() : '', email = form.elements.email.value.trim().toLowerCase(), pass = form.elements.password.value;
    if (up && !name) return say(authErrors.nombre);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return say(authErrors.correo);
    if (up && pass.length < 8) return say(authErrors.clave);
    if (!pass) return say('Escribe tu contraseña.');
    say(''); btn.disabled = true; btn.textContent = up ? 'Creando la cuenta…' : 'Entrando…';
    try { await (up ? cloud.signUp(name, email, pass) : cloud.signIn(email, pass)); } catch (err) {
      btn.disabled = false; btn.textContent = up ? 'Crear cuenta' : 'Entrar';
      return say(!err.status ? 'No hay conexión. Inténtalo otra vez.' : err.status === 429 ? 'Demasiados intentos. Espera un minuto.' : authErrors[err.message] || 'No ha funcionado. Inténtalo otra vez.');
    }
    document.activeElement?.blur();
    const next = afterAuth; afterAuth = null;
    await cloud.sync(true);
    if (sheet.open && next) next(); else if (sheet.open) closeSheet(); else route();
    if (!next) toast(`Hola, ${cloud.user()?.name || ''}. Ya está todo en tu cuenta.`);
  };
}

/* ---------- Compartir ---------- */
async function refreshPeople(id) {
  await cloud.sync(true);
  // Con la hoja abierta no se trae el viaje, pero la gente sí hace falta.
  await cloud.people(id);
}
async function openShare(id) {
  const t = trip(id);
  if (!cloud.user()) { afterAuth = () => openShare(id); return openAuth('Para compartir un viaje hace falta una cuenta. Así decides quién entra.'); }
  if (!cloud.info(id)) await cloud.sync();
  const s = cloud.info(id);
  if (!s) return toast('No se ha podido subir el viaje. Comprueba la conexión.');
  const row = (p) => `<li class="person">${face(p)}<span><strong>${esc(p.name)}${p.id === cloud.user().id ? ' (tú)' : ''}</strong>${p.status === 'pending' ? `<small>${esc(p.email || '')}</small>` : p.owner ? '<small>Creó el viaje</small>' : p.email ? `<small>${esc(p.email)}</small>` : ''}</span>
    ${p.status === 'pending' ? `<button class="btn plain" data-act="answer" data-id="${id}" data-who="${esc(p.id)}" data-ok="0">No</button><button class="btn blue" data-act="answer" data-id="${id}" data-who="${esc(p.id)}" data-ok="1">Aceptar</button>`
      : s.mine && !p.owner ? `<button class="btn plain" data-act="answer" data-id="${id}" data-who="${esc(p.id)}" data-ok="0">Quitar</button>` : ''}</li>`;
  const wait = asking(t);
  openSheet(`<div class="sheet-head"><h2>${esc(t.name)}: quiénes vais</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <div class="sheet-body people">
      ${wait.length ? `<h3>Quieren entrar</h3><ul>${wait.map(row).join('')}</ul>` : ''}
      <h3>Van al viaje</h3><ul>${goers(t).map(row).join('')}</ul>
      <button class="btn yellow wide" data-act="send-link" data-id="${id}">${icon('download')}Enviar el enlace</button>
      <p class="hint">${s.mine ? 'Quien lo abra solo verá el nombre y las fechas. Entrará cuando tú lo aceptes aquí.' : `Quien lo abra tendrá que esperar a que ${esc(s.people.find((p) => p.owner)?.name || 'quien creó el viaje')} lo acepte.`} Después podrá verlo todo y cambiarlo.</p>
    </div>`);
}
const joinToken = () => location.hash.match(/^#\/u\/([0-9a-f-]{36})$/)?.[1];
async function renderJoin() {
  ui.id = null; destroyMap();
  if (!cloud.user()) return renderAuth({ title: 'Te han invitado a un viaje', text: 'Entra o crea tu cuenta y pide que te dejen entrar.' });
  const page = (h, p, btn = '') => { app.innerHTML = `<div class="home gate"><main class="home-list"><h1>${h}</h1><p>${p}</p>${btn}<a class="btn plain" href="#/">Ir a mis viajes</a></main></div>`; };
  page('Un momento…', 'Buscando el viaje.');
  let v;
  try { v = await cloud.peek(joinToken()); } catch { return page('Sin conexión', 'No he podido mirar el enlace. Ábrelo otra vez en un momento.'); }
  if (!joinToken()) return;
  if (!v) return page('Este enlace no funciona', 'Puede que hayan borrado el viaje. Pide que te lo manden otra vez.');
  if (v.status === 'ok') { await cloud.sync(true); location.hash = '#/v/' + v.id; return; }
  const by = esc(v.by), what = `${esc(v.name)}, ${/^\d{4}-\d\d-\d\d$/.test(v.from) ? fmtRange(v.from, v.to) : ''}`;
  if (v.status === 'pending') return page('Petición enviada', `${what}. Cuando ${by} te acepte, el viaje aparecerá solo en tu lista.`);
  if (v.status === 'no') return page(`${by} no te ha dado acceso`, 'Si crees que es un error, díselo directamente.');
  page(`${by} te invita a ${esc(v.name)}`, `${fmtRange(v.from, v.to)}. Pide acceso y podrás ver el plan y añadir sitios.`, '<button class="btn yellow wide" data-act="ask-in">Pedir acceso</button>');
}

/* ---------- Añadir sitios ---------- */
let results = [], searchCtl, searchTimer;
const same = (a, b) => (a.wiki && b.wiki ? a.wiki.title === b.wiki.title : norm(a.name) === norm(b.name) && (!hasPos(a) || !hasPos(b) || dist(a, b) < 200));
const inTrip = (t, p) => t.stops.find((s) => same(s, p));

function openAdd(b) {
  const t = cur(), c = cityOf(t);
  if (b?.dataset?.part) ui.part = b.dataset.part;
  openSheet(`<div class="sheet-head"><h2>Añadir ${ui.day ? `al ${fmtLong(ui.day)}` : 'sin elegir día'}</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <div class="add-opts">${ui.day ? `<div class="seg">${[['m', 'Mañana'], ['t', 'Tarde']].map(([p, n]) => `<button data-act="add-part" data-part="${p}" aria-pressed="${ui.part === p}">${n}</button>`).join('')}</div>` : ''}
      <button class="town" data-act="town" data-back="1">${icon(c === t ? 'pin' : 'car')}<span>${esc(c.name)}</span><u>Cambiar</u></button></div>
    <form class="search" role="search">${icon('search')}<input type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" placeholder="Monumento, restaurante, pueblo…" aria-label="Buscar un sitio"></form>
    <div class="sheet-body" id="found"></div>`, true);
  const inp = $('.search input', sheet);
  inp.oninput = () => {
    clearTimeout(searchTimer); searchCtl?.abort();
    const q = inp.value.trim();
    if (q.length < 3) return showIdeas(t);
    searchTimer = setTimeout(() => runSearch(q, t), 350);
  };
  $('.search', sheet).onsubmit = (e) => { e.preventDefault(); inp.blur(); const q = inp.value.trim(); if (q) { clearTimeout(searchTimer); searchCtl?.abort(); runMap(q, t); } };
  showIdeas(t);
}
const found = () => $('#found');

async function showIdeas(trip0) {
  const t = cityOf(trip0);
  const paint = (html) => { if (found() && $('.search input', sheet)?.value.trim().length < 3) found().innerHTML = html; };
  if (!t.ideas?.length) {
    paint(`<h3>Lo más conocido de ${esc(t.name)}</h3><p class="muted">Buscando…</p>`);
    try { t.ideas = await api.ideas(t); save(); } catch { return paint('<p class="muted">No hay conexión. Escribe un nombre arriba y podrás añadirlo a mano.</p>'); }
  }
  if (!t.ideas.length) return paint(`<p class="muted">Escribe el nombre de un sitio para buscarlo en ${esc(t.name)}.</p>`);
  results = t.ideas;
  paint(`<h3>Lo más conocido de ${esc(t.name)}</h3><div class="ideas">${results.map((p, i) => `<button class="idea" data-act="pick" data-i="${i}" aria-pressed="${!!inTrip(trip0, p)}">
    ${photo(p.photo, p.kind, true)}<span class="plus">${icon('plus')}${icon('check')}</span><strong>${esc(p.name)}</strong></button>`).join('')}</div>`);
}

const awayTxt = (t, p) => { const c = cityOf(t), m = dist(c, p); return m > 20000 ? `A ${fmtDist(m)} de ${c.name}` : ''; };
const row = (t, p, i) => `<button class="res" data-act="pick" data-i="${i}" aria-pressed="${!!inTrip(t, p)}"><span class="ph">${photo(p.photo, p.kind, true)}</span>
  <span class="txt"><strong>${esc(p.name)}</strong><span>${esc([awayTxt(t, p), cap(p.desc)].filter(Boolean).join('. '))}</span></span><span class="plus">${icon('plus')}${icon('check')}</span></button>`;
const extra = (q, mapBtn) => `${mapBtn ? `<button class="res alt" data-act="map-search"><span class="ph"><span class="nophoto">${icon('food')}</span></span><span class="txt"><strong>Buscar «${esc(q)}» en el mapa</strong><span>Restaurantes, hoteles, tiendas y calles</span></span></button>` : ''}
  <button class="res alt" data-act="manual"><span class="ph"><span class="nophoto">${icon('plus')}</span></span><span class="txt"><strong>Añadir «${esc(q)}» a mano</strong><span>Podrás ponerle foto y ubicación después</span></span></button>`;

async function runSearch(q, t) {
  searchCtl = new AbortController();
  const { signal } = searchCtl;
  found().innerHTML = '<p class="muted">Buscando…</p>';
  let msg = '';
  try { results = await api.searchPlaces(q, cityOf(t), signal); if (!results.length) msg = 'No es un sitio conocido de Wikipedia. Prueba en el mapa.'; } catch { results = []; msg = 'No se ha podido buscar. Comprueba la conexión.'; }
  if (signal.aborted || !found()) return;
  found().innerHTML = (msg ? `<p class="muted">${msg}</p>` : results.map((p, i) => row(t, p, i)).join('')) + extra(q, true);
}
async function runMap(q, t) {
  searchCtl = new AbortController();
  const { signal } = searchCtl;
  found().innerHTML = '<p class="muted">Buscando…</p>';
  const [w, m] = await Promise.allSettled([api.searchPlaces(q, cityOf(t), signal), api.searchMap(q, cityOf(t))]);
  if (signal.aborted || !found()) return;
  const wl = (w.value || []).slice(0, 4), ml = (m.value || []).filter((p) => !wl.some((o) => same(o, p)));
  // Primero lo que se llama como lo que se ha escrito, venga de donde venga.
  const words = norm(q).split(/\s+/), hit = (p) => words.filter((x) => norm(p.name).includes(x)).length;
  results = [...wl, ...ml].sort((a, b) => hit(b) - hit(a));
  const down = m.status === 'rejected';
  found().innerHTML = (results.length ? results.map((p, i) => row(t, p, i)).join('') : `<p class="muted">${down ? '' : `Nada con ese nombre cerca de ${esc(cityOf(t).name)}.`}</p>`)
    + (down ? '<p class="muted">El buscador de restaurantes y calles no responde ahora. Prueba otra vez en un momento o añádelo a mano.</p>' : '') + extra(q, down);
}
const newStop = (p, day) => ({ id: uid(), name: p.name, desc: p.desc || '', about: '', lat: p.lat ?? null, lon: p.lon ?? null, photo: p.photo || null, wiki: p.wiki || null, kind: p.kind || 'pin', day, part: day ? ui.part : undefined, done: false, time: '', note: '' });
const whereTxt = (d) => (d ? `al ${fmtShort(d).replace(',', '')}` : 'por colocar');

/* ---------- Crear y editar viaje ---------- */
function calendar(form) {
  const el = $('.cal', form), { from, to, month } = form.cal;
  const first = month + '-01', lead = (new Date(first + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const next = addDays(first, 32).slice(0, 7), count = diffDays(first, next + '-01');
  el.innerHTML = `<div class="cal-top"><button type="button" class="round soft" data-m="${addDays(first, -1).slice(0, 7)}" aria-label="Mes anterior">${icon('back')}</button>
    <strong>${cap(fmtMonth(first))}</strong><button type="button" class="round soft" data-m="${next}" aria-label="Mes siguiente">${icon('next')}</button></div>
    <div class="cal-grid">${['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => `<small>${d}</small>`).join('')}${'<span></span>'.repeat(lead)}${Array.from({ length: count }, (_, i) => {
      const d = addDays(first, i), end = to || from;
      const c = d === from && d === end ? 'a b' : d === from ? 'a' : d === end ? 'b' : from && d > from && d < end ? 'in' : '';
      return `<button type="button" data-d="${d}" class="${c}${d === today() ? ' now' : ''}" aria-label="${fmtLong(d)}" aria-pressed="${!!c}">${i + 1}</button>`;
    }).join('')}</div>
    <p class="cal-sum">${from ? (to ? `${fmtRange(from, to)}, ${diffDays(from, to) + 1} ${from === to ? 'día' : 'días'}` : 'Ahora toca el día de vuelta') : 'Toca el día de ida'}</p>`;
}
function wireCalendar(form, change) {
  $('.cal', form).onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const c = form.cal;
    if (b.dataset.m) c.month = b.dataset.m;
    else {
      const d = b.dataset.d;
      if (!c.from || c.to || d < c.from) { c.from = d; c.to = null; } else if (diffDays(c.from, d) > 89) toast('Un viaje puede durar hasta 90 días.'); else c.to = d;
    }
    calendar(form); change();
  };
  calendar(form);
}

function openTripForm(t) {
  let first = null, city = t ? { name: t.name, country: t.country, lat: t.lat, lon: t.lon } : null, timer, ctl;
  openSheet(`<div class="sheet-head"><h2>${t ? 'Editar viaje' : 'Nuevo viaje'}</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <form class="edit-form" novalidate><div class="edit-body">
      <label class="field"><span>${t ? 'Nombre' : 'Ciudad'}</span><input name="q" autocomplete="off" autocorrect="off" enterkeyhint="done" placeholder="Lisboa" value="${esc(t?.name)}"></label>
      <div class="cities"></div>
      <div class="cal"></div></div>
      <div class="edit-foot"><button class="btn blue wide" disabled>${t ? 'Guardar cambios' : 'Crear viaje'}</button></div>
    </form>`, !t);
  const form = $('.edit-form', sheet), q = form.q, box = $('.cities', form), ok = $('.btn.wide', form);
  form.cal = { from: t?.from || null, to: t?.to || null, month: (t?.from || today()).slice(0, 7) };
  const change = () => { ok.disabled = !((city || first) && form.cal.from && form.cal.to && q.value.trim()); };
  wireCalendar(form, change); change();
  if (!t) {
    q.oninput = () => {
      city = first = null; change(); clearTimeout(timer); ctl?.abort();
      const v = q.value.trim();
      if (v.length < 2) { box.innerHTML = ''; return; }
      timer = setTimeout(async () => {
        ctl = new AbortController();
        const { signal } = ctl;
        try {
          const list = await api.cities(v, signal);
          if (signal.aborted) return;
          list.splice(4);
          first = list[0] || null; change();
          box.innerHTML = list.length ? list.map((c, i) => `<button type="button" data-i="${i}">${icon('pin')}<span><strong>${esc(c.name)}</strong> ${esc([c.region, c.country].filter((x) => x && x !== c.name).join(', '))}</span></button>`).join('') : '<p class="muted">No encuentro esa ciudad. Prueba con otra forma de escribirla.</p>';
          box.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; city = list[b.dataset.i]; q.value = city.name; q.blur(); box.innerHTML = `<p class="picked">${icon('check')}${esc([city.name, city.country].filter(Boolean).join(', '))}</p>`; change(); };
        } catch { if (!signal.aborted) box.innerHTML = '<p class="muted">No se ha podido buscar. Comprueba la conexión.</p>'; }
      }, 300);
    };
  } else q.oninput = change;
  form.onsubmit = (e) => {
    e.preventDefault();
    if (ok.disabled) { q.blur(); return; }
    const { from, to } = form.cal;
    if (t) {
      Object.assign(t, { name: q.value.trim(), from, to, wx: null, wxAt: 0 });
      let moved = 0;
      t.stops.forEach((s) => { if (s.day && (s.day < from || s.day > to)) { s.day = null; moved++; } });
      if (ui.day && (ui.day < from || ui.day > to)) ui.day = from;
      save(); closeSheet(); loadWeather(t);
      if (moved) toast(`${moved} ${moved === 1 ? 'sitio ha pasado' : 'sitios han pasado'} a «Por colocar».`);
      return;
    }
    city ??= first;
    const n = { id: uid(), name: city.name, country: city.country, lat: city.lat, lon: city.lon, tz: city.tz || null, from, to, photo: null, stops: [] };
    state.trips.push(n); save();
    api.cityPhoto(n).then((src) => { if (src) { n.photo = src; save(); if (!sheet.open) route(); } }).catch(() => {});
    location.hash = '#/v/' + n.id;
    closeSheet();
  };
}

/* ---------- Ciudad del día ---------- */
// La casa o el hotel del viaje: punto de salida de todas las distancias.
function openHome(change) {
  const t = cur(), h = t.home;
  const head = (x) => `<div class="sheet-head"><h2>${x}</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>`;
  const put = (v, msg) => { t.home = v; save(); closeSheet(); toast(msg); };
  if (h && !change) {
    openSheet(`${head('Tu casa en el viaje')}<div class="confirm"><p class="home-at"><strong>${esc(h.name)}</strong>${h.desc ? `<span>${esc(h.desc)}</span>` : ''}</p>
      <a class="btn blue wide" href="${dirs(h)}" target="_blank" rel="noopener">${icon('nav')}Cómo llegar</a>
      ${parkingOf(h) ? `<button class="btn plain wide" data-act="parking">${icon('parking')}Dónde aparcar</button>`
        : `<a class="btn plain wide" href="https://maps.apple.com/?q=aparcamiento&sll=${h.lat},${h.lon}" target="_blank" rel="noopener">${icon('parking')}Aparcamientos cerca</a>`}
      <button class="btn plain wide" data-act="car">${icon('car')}${h && t.car ? 'Dónde está el coche' : 'Guardar dónde está el coche'}</button>
      <button class="btn plain wide" data-h="change">Cambiar la casa</button><button class="btn plain wide danger" data-h="off">Quitar la casa</button></div>`);
    $('[data-h=change]', sheet).onclick = () => openHome(true);
    $('[data-h=off]', sheet).onclick = () => { t.home = null; save(); closeSheet(); toast('Casa quitada.', { label: 'Deshacer', run: () => { t.home = h; save(); route(); } }); };
    return;
  }
  pickSpot({ title: '¿Dónde te quedas?', why: 'Cada día saldrá de aquí, y los demás sitios se miden desde el anterior.', label: 'Dirección o nombre del alojamiento', here: 'Estoy en la casa ahora', name: 'Tu casa', put: (v) => put(v, 'Casa guardada.') });
}
// Dónde está aparcado el coche.
function saveCar(v) { cur().car = { ...v, at: Date.now() }; save(); closeSheet(); toast('Coche guardado.'); }
function openCar(change) {
  const t = cur(), c = t.car, p = t.home && parkingOf(t.home)?.main;
  if (c && !change) {
    const when = c.at ? new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(c.at) : '';
    openSheet(`<div class="sheet-head"><h2>El coche</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div><div class="confirm"><p class="home-at"><strong>${esc(c.name)}</strong>${c.desc ? `<span>${esc(c.desc)}</span>` : ''}${when ? `<span>Guardado el ${when}</span>` : ''}</p>
      <a class="btn blue wide" href="${dirs(c)}" target="_blank" rel="noopener">${icon('nav')}Ir al coche</a>
      <button class="btn plain wide" data-h="change">Lo he movido</button><button class="btn plain wide danger" data-h="off">Quitar</button></div>`);
    $('[data-h=change]', sheet).onclick = () => openCar(true);
    $('[data-h=off]', sheet).onclick = () => { t.car = null; save(); closeSheet(); toast('Coche quitado.', { label: 'Deshacer', run: () => { t.car = c; save(); route(); } }); };
    return;
  }
  pickSpot({ title: '¿Dónde está el coche?', why: p ? `Mientras no lo guardes, cuento con que está en ${esc(p.name.replace('Aparcamiento ', ''))}.` : 'Así te digo cómo volver a por él.', label: 'Calle o nombre del aparcamiento', here: 'Está aquí, donde estoy yo', name: 'Donde lo aparcaste', put: saveCar,
    extra: p ? `<button type="button" class="btn plain" data-act="parked">${icon('parking')}Está en ${esc(p.name.replace('Aparcamiento ', ''))}</button>` : '' });
}
function pickSpot(o) {
  const t = cur(), put = o.put;
  openSheet(`<div class="sheet-head"><h2>${o.title}</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <form class="edit-form" novalidate><div class="edit-body"><p class="muted">${o.why}</p>
      <label class="field"><span>${o.label}</span><input autocomplete="off" autocorrect="off" enterkeyhint="search" placeholder="Rua Augusta 100"></label>
      <button type="button" class="btn plain" data-h="here">${icon('nav')}${o.here}</button>${o.extra || ''}
      <div class="cities"></div></div>
      <div class="edit-foot"><button class="btn blue wide">Buscar</button></div></form>`, true);
  const form = $('.edit-form', sheet), inp = $('input', form), box = $('.cities', form), ok = $('.edit-foot .btn', form);
  let found = [];
  form.onsubmit = async (e) => {
    e.preventDefault();
    const q = inp.value.trim();
    if (q.length < 3) { inp.focus(); return; }
    inp.blur();
    const at = q.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/); // coordenadas o un enlace largo de mapas
    if (at) return put({ name: o.name, desc: '', lat: +at[1], lon: +at[2] });
    ok.disabled = true; box.innerHTML = '<p class="muted">Buscando…</p>';
    try {
      found = await api.searchMap(q, cityOf(t));
      box.innerHTML = found.length ? found.map((p, i) => `<button type="button" data-i="${i}">${icon('house')}<span><strong>${esc(p.name)}</strong> ${esc(p.desc)}</span></button>`).join('')
        : `<p class="muted">No encuentro esa dirección cerca de ${esc(cityOf(t).name)}. Prueba solo con la calle y el número, sin piso ni puerta.</p>`;
    } catch { box.innerHTML = '<p class="muted">No se ha podido buscar. Comprueba la conexión.</p>'; }
    ok.disabled = false;
  };
  box.onclick = (e) => {
    const b = e.target.closest('button'), p = b && found[b.dataset.i];
    if (p) put({ name: p.name, desc: p.desc, lat: p.lat, lon: p.lon });
  };
  $('[data-h=here]', form).onclick = (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    const no = () => { b.disabled = false; toast('No se ha podido leer tu ubicación.'); };
    if (!navigator.geolocation) return no();
    navigator.geolocation.getCurrentPosition((p) => { if (b.isConnected) put({ name: o.name, desc: '', lat: p.coords.latitude, lon: p.coords.longitude }); }, no, { enableHighAccuracy: true, timeout: 15000 });
  };
}
// Dónde dejar el coche: llevarlo desde la casa, volver en transporte y recogerlo al final.
function openParking() {
  const t = cur(), h = t.home, c = h && parkingOf(h);
  if (!c) return;
  const p = c.main, day = ui.day || t.from, days = daysOf(t), pay = payDays(p, days), drive = (x) => `https://maps.apple.com/?daddr=${x.lat},${x.lon}&dirflg=d`;
  // En transporte y con el origen puesto, para que Mapas enseñe la línea, las paradas y lo que se anda.
  const ride = (a, b, txt) => `<a class="btn plain wide" href="https://maps.apple.com/?saddr=${a.lat},${a.lon}&daddr=${b.lat},${b.lon}&dirflg=r" target="_blank" rel="noopener">${icon('nav')}${txt}</a>`;
  openSheet(`<div class="sheet-head"><button class="round soft" data-act="home" aria-label="Volver a tu casa">${icon('back')}</button><h2>Dónde aparcar</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <div class="edit-form"><div class="edit-body park">
      <p class="home-at"><strong>${esc(p.name)}</strong><span>${esc(p.desc)}</span></p>
      <div class="fare-day"><span>${fmtRange(t.from, t.to)}</span><strong>${pay.length ? euro(pay.length * p.max) : 'Gratis'}</strong>
        <p>${pay.length ? `Como mucho ${euro(p.max)} al día. Pagas ${pay.length === 1 ? 'un día' : `${pay.length} días`}: ${pay.map((d) => fmtLong(d).split(',')[0] + ' ' + +d.slice(8)).join(', ').replace(/, ([^,]*)$/, ' y $1')}. ` : ''}${p.hours}</p></div>
      <section><h3>1. Lleva el coche</h3><p class="way">${icon('car')}<span>${fmtDist(dist(h, p) * 1.3)} en coche desde la casa. Deja antes las maletas.</span></p><button class="btn plain wide" data-act="parked">${icon('check')}Ya he aparcado aquí</button></section>
      <section><h3>2. Vuelve a la casa</h3>${wayLine(p, h, '', 'p', 'way', day)}${ride(p, h, 'Volver a la casa')}</section>
      <section><h3>3. El último día, ve a por el coche</h3>${wayLine(h, p, '', 'p', 'way', t.to)}${ride(h, p, 'Ir a por el coche')}</section>
      <section><h3>Si está lleno</h3><p>${esc(c.spare.desc)}</p><a class="btn plain wide" href="${drive(c.spare)}" target="_blank" rel="noopener">${icon('nav')}Ir a Universidade</a></section>
      <p class="hint">No dejes nada a la vista dentro del coche. Precios comprobados en ${c.checked}. <a href="${c.url}" target="_blank" rel="noopener">Ver la web oficial</a></p>
    </div>
    <div class="edit-foot"><a class="btn blue wide" href="${drive(p)}" target="_blank" rel="noopener">${icon('nav')}Llevar el coche</a></div></div>`, true);
  loadWays(t, day);
  if (t.to !== day) loadWays(t, t.to);
}
function openTown(back) {
  const t = cur(), day = ui.day, now = cityOf(t);
  const opts = [t, ...(t.cities || [])];
  let found = [], timer, ctl;
  openSheet(`<div class="sheet-head"><h2>${day ? `¿Dónde pasas el ${fmtLong(day)}?` : '¿En qué ciudad buscas?'}</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
    <div class="sheet-body trip-form">
      <div class="chips towns">${opts.map((c, i) => `<button data-i="${i}" aria-pressed="${c === now}">${esc(c.name)}</button>`).join('')}</div>
      <label class="field"><span>Otra ciudad o pueblo</span><input autocomplete="off" autocorrect="off" enterkeyhint="done" placeholder="Escribe el nombre"></label>
      <div class="cities"></div>
    </div>`, true);
  const choose = (c) => {
    const id = c === t ? null : c.id;
    if (day) { t.base = { ...t.base }; if (id) t.base[day] = id; else delete t.base[day]; if (t.wx) delete t.wx[day]; t.wxAt = 0; } else ui.look = id;
    save();
    if (back) openAdd(); else closeSheet();
    loadWeather(t);
  };
  $('.towns', sheet).onclick = (e) => { const b = e.target.closest('button'); if (b) choose(opts[b.dataset.i]); };
  const inp = $('input', sheet), box = $('.cities', sheet);
  inp.oninput = () => {
    clearTimeout(timer); ctl?.abort();
    const v = inp.value.trim();
    if (v.length < 3) { box.innerHTML = ''; return; }
    timer = setTimeout(async () => {
      ctl = new AbortController();
      const { signal } = ctl;
      try {
        found = await api.citiesNear(v, t, signal);
        if (signal.aborted) return;
        box.innerHTML = found.length ? found.map((c, i) => `<button type="button" data-i="${i}">${icon('car')}<span><strong>${esc(c.name)}</strong> ${esc([c.region, `a ${fmtDist(dist(t, c))} de ${t.name}`].filter(Boolean).join(', '))}</span></button>`).join('') : `<p class="muted">No encuentro ninguna ciudad con ese nombre a menos de 300 km de ${esc(t.name)}.</p>`;
      } catch { if (!signal.aborted) box.innerHTML = '<p class="muted">No se ha podido buscar. Comprueba la conexión.</p>'; }
    }, 300);
  };
  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const c = found[b.dataset.i];
    let mine = dist(c, t) < 3000 ? t : t.cities?.find((o) => dist(o, c) < 3000);
    if (!mine) { mine = { id: uid(), name: c.name, lat: c.lat, lon: c.lon, tz: c.tz }; t.cities = [...(t.cities || []), mine]; }
    choose(mine);
  };
}

// Los viajes creados antes no guardaban la zona horaria.
async function loadZone(t) {
  if (t.tz) return;
  try {
    const c = (await api.cities(t.name)).find((o) => dist(o, t) < 50000);
    if (c?.tz) { t.tz = c.tz; save(); if (ui.id === t.id && !sheet.open && ui.view === 'list' && !ui.sorting) renderTrip(); }
  } catch { /* se reintenta al volver a abrir */ }
}

async function loadWeather(t) {
  const n = today(), from = t.from > n ? t.from : n, max = addDays(n, 15), to = t.to < max ? t.to : max;
  if (from > to || Date.now() - (t.wxAt || 0) < 3 * 36e5) return;
  const days = daysOf(t).filter((d) => d >= from && d <= to);
  try {
    for (const c of new Set(days.map((d) => cityOf(t, d)))) {
      const w = await api.weather(c, from, to), mine = days.filter((d) => cityOf(t, d) === c && w.days[d]);
      t.wx = { ...t.wx, ...Object.fromEntries(mine.map((d) => [d, w.days[d]])) };
      if (!c.tz && w.tz) c.tz = w.tz;
    }
    t.wxAt = Date.now(); save(); if (ui.id === t.id && !sheet.open && ui.view === 'list' && !ui.sorting) renderTrip(); } catch { /* el tiempo es un extra */ }
}

/* ---------- Copias ---------- */
async function backup(trips, name) {
  const data = JSON.stringify({ app: 'viajes', version: 1, trips: trips.map(({ ideas, wx, wxAt, cities, ...t }) => ({ ...t, cities: cities?.map(({ ideas: _, ...c }) => c) })) });
  const file = new File([data], `${name}.json`, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch { /* cancelado */ } return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function restore(file) {
  try {
    const list = parseBackup(await file.text());
    list.forEach((t) => { if (trip(t.id)) t.id = uid(); state.trips.push(t); });
    save(); sheet.open ? closeSheet() : route(); toast(list.length === 1 ? 'Viaje añadido.' : `${list.length} viajes añadidos.`);
  } catch { toast('Ese archivo no es una copia de Viajes.'); }
}

/* ---------- Acciones ---------- */
const acts = {
  account: () => { afterAuth = null; openAuth(); },
  guest: () => { ui.guest = true; route(); },
  'auth-mode': (b) => { authMode = b.dataset.mode; const box = b.closest('.auth'); const v = (n) => box.querySelector(`[name=${n}]`)?.value || ''; const keep = { email: v('email'), password: v('password') }; box.outerHTML = authForm(); wireAuth(); Object.entries(keep).forEach(([k, x]) => { const el = $(`.auth [name=${k}]`); if (el) el.value = x; }); },
  'sign-out': async () => {
    await cloud.sync(true);
    if (cloud.pending()) { toast('Hay cambios sin subir. Conéctate antes de cerrar sesión.'); return; }
    await cloud.signOut(); authMode = 'in'; location.hash = '#/'; toast('Sesión cerrada. Tus viajes siguen en tu cuenta.');
  },
  untrash: () => { state.trash.forEach((t) => { t.id = uid(); state.trips.push(t); }); state.trash = []; save(); sheet.open ? closeSheet() : route(); toast('Viajes recuperados.'); },
  share: (b) => openShare(b.dataset.id),
  'send-link': async (b) => {
    const t = trip(b.dataset.id), url = cloud.linkOf(t.id);
    if (navigator.share) { try { await navigator.share({ title: `Viaje a ${t.name}`, url }); } catch { /* cancelado */ } return; }
    try { await navigator.clipboard.writeText(url); toast('Enlace copiado.'); } catch { toast(url); }
  },
  answer: async (b) => {
    const { id, who, ok } = b.dataset;
    b.closest('.person').querySelectorAll('button').forEach((x) => { x.disabled = true; });
    try { await cloud.answer(id, who, ok === '1'); await refreshPeople(id); } catch { toast('No se ha podido guardar. Comprueba la conexión.'); }
    if ($('.people', sheet)) openShare(id);
  },
  'ask-in': async (b) => {
    b.disabled = true;
    try { const s = await cloud.ask(joinToken()); await cloud.sync(true); if (s === 'ok') { const p = await cloud.peek(joinToken()); location.hash = '#/v/' + p.id; } else renderJoin(); } catch { b.disabled = false; toast('No se ha podido pedir. Comprueba la conexión.'); }
  },
  retry: () => location.reload(),
  close: closeSheet,
  'new-trip': () => openTripForm(),
  'home-menu': () => { openSheet(`<div class="menu"><button data-act="account">${icon('user')}Entrar o crear cuenta</button>${options()}</div>`); wireRestore(); },
  'home-tab': (b) => { ui.past = b.dataset.past === '1'; $('.home-list').scrollTop = 0; renderHome(); },
  invite: () => {
    const n = today(), l = state.trips.filter((t) => t.to >= n);
    if (!l.length) return openTripForm();
    if (l.length === 1) return openShare(l[0].id);
    openSheet(`<div class="sheet-head"><h2>¿A qué viaje?</h2><button class="round soft" data-act="close" aria-label="Cerrar">${icon('close')}</button></div>
      <div class="menu">${l.map((t) => `<button data-act="share" data-id="${t.id}">${icon('pin')}${esc(t.name)}, ${fmtRange(t.from, t.to)}</button>`).join('')}</div>`);
  },
  'edit-me': () => openMe(),
  'backup-all': () => backup(state.trips, 'mis-viajes'),
  'trip-menu': () => openSheet(`<div class="menu">
      <button data-act="edit-trip">${icon('calendar')}Cambiar nombre o fechas</button>
      ${cur().stops.some((s) => s.day && s.time) ? `<button data-act="alarm-all">${icon('bell')}Pasar todas las entradas al Calendario</button>` : ''}
      <button data-act="backup-trip">${icon('download')}Enviar o guardar una copia</button>
      ${fareOf(cur().home || cityOf(cur())) ? `<button data-act="shops">${icon('ticket')}Comprar o recargar la tarjeta</button>` : ''}
      <button class="danger" data-act="ask-del">${icon('trash')}${cloud.info(cur().id)?.mine === false ? 'Salir del viaje' : 'Eliminar viaje'}</button>
      ${goers(cur()).length > 1 && cloud.info(cur().id)?.mine ? '<p>Si lo eliminas, desaparece también para los demás.</p>' : ''}</div>`),
  'edit-trip': () => openTripForm(cur()),
  'backup-trip': () => backup([cur()], 'viaje-' + (norm(cur().name).replace(/[^a-z0-9]+/g, '-') || 'copia')),
  'ask-del': () => {
    const t = cur(), out = cloud.info(t.id)?.mine === false, more = goers(t).length > 1, n = t.stops.length;
    const what = out ? 'Dejarás de verlo. Para volver a entrar, tendrán que aceptarte otra vez.'
      : `Se ${n === 1 ? 'borrará' : 'borrarán'} ${n ? `${n === 1 ? 'su sitio' : `sus ${n} sitios`}, con las notas y las horas` : 'sus fechas'}.${more ? ' También desaparecerá para los demás.' : ''}`;
    openSheet(`<div class="sheet-head"><h2>${out ? `¿Salir de ${esc(t.name)}?` : `¿Eliminar ${esc(t.name)}?`}</h2></div>
      <div class="confirm"><p>${what}</p><button class="btn red wide" data-act="del-trip">${out ? 'Salir del viaje' : 'Eliminar viaje'}</button><button class="btn plain wide" data-act="close">Cancelar</button></div>`);
  },
  'del-trip': () => {
    const t = cur(), i = state.trips.indexOf(t);
    const s = cloud.info(t.id);
    state.trips.splice(i, 1);
    if (s) state.deleted = [...(state.deleted || []), { id: t.id, mine: s.mine, at: Date.now() }];
    save(); closeSheet(); location.hash = '#/';
    toast(s?.mine === false ? `Has salido de ${t.name}.` : `${t.name} eliminado.`, { label: 'Deshacer', run: () => { state.deleted = (state.deleted || []).filter((d) => d.id !== t.id); state.trips.splice(i, 0, t); save(); route(); } });
  },
  town: (b) => openTown(!!b.dataset.back),
  'add-part': (b) => { ui.part = b.dataset.part; b.parentElement.querySelectorAll('button').forEach((o) => o.setAttribute('aria-pressed', o === b)); },
  part: (b) => {
    const t = cur(), s = place(t, b.dataset.id);
    s.part = b.dataset.part;
    t.stops = [...t.stops.filter((o) => o !== s), s];
    save();
    b.parentElement.querySelectorAll('button').forEach((o) => o.setAttribute('aria-pressed', o === b));
  },
  go: () => {
    go = { id: ui.id, day: ui.day, passed: [] }; trip_ = null; keepGo();
    if (!nextLeg(cur())) { endGo(); return toast('Ya has visitado todos los sitios de este día.'); }
    if (!state.geo) { state.geo = true; save(); }
    geo.start(); awake(); renderTrip();
  },
  'go-next': () => {
    const t = cur(), l = nextLeg(t), was = structuredClone(go);
    if (!l) return renderTrip();
    if (l.to === 'stop') { l.b.done = true; save(); } else { go.passed.push(l.key); keepGo(); }
    renderTrip();
    if (go) toast(`${legName(l)}: hecho.`, { label: 'Deshacer', run: () => { if (l.to === 'stop') { l.b.done = false; save(); } go = was; keepGo(); renderTrip(); } });
  },
  'go-end': () => { endGo(); renderTrip(); },
  'go-center': () => { follow = true; geo.pos() ? paintGo(true) : geo.retry(); },
  after: (b) => {
    const t = cur(), s = place(t, b.dataset.id), k = b.dataset.k;
    if (k === 'home' && !t.home) return toast('Pon primero la casa, en el botón de la casa.');
    if (k === 'car' && !carOf(t)) return toast('Guarda primero dónde está el coche, en el botón de la casa.');
    s.after = k || null;
    save();
    b.parentElement.querySelectorAll('button').forEach((o) => o.setAttribute('aria-pressed', o === b));
  },
  car: () => openCar(),
  parked: () => { const p = parkingOf(cur().home).main; saveCar({ name: p.name, desc: p.desc, lat: p.lat, lon: p.lon }); },
  lead: (b) => {
    const t = cur(), s = place(t, b.dataset.id), m = +b.dataset.min, l = alarmsOf(s);
    s.alarms = l.includes(m) ? l.filter((x) => x !== m) : [...l, m];
    save(); paintAlarm(t, s);
  },
  alarm: (b) => toCalendar(cur(), [place(cur(), b.dataset.id)]),
  'alarm-all': () => toCalendar(cur(), cur().stops.filter((s) => s.day && s.time && alarmsOf(s).length)),
  day: (b) => { ui.part = 'm'; ui.day = b.dataset.day || null; ui.sorting = false; const s = $('.scroll'); if (s) s.scrollTop = 0; renderTrip(); },
  view: (b) => { ui.view = b.dataset.view; ui.sorting = false; renderTrip(); },
  add: openAdd,
  open: (b) => openStop(b.dataset.id),
  home: () => openHome(),
  fares: () => openFares(),
  bybus: (b) => openOther(b),
  byother: (b) => openOther(null, b.dataset.k),
  'go-bus': () => { go.bus = !go.bus; keepGo(); trip_ = null; renderTrip(); },
  shops: () => openShops(),
  parking: () => openParking(),
  geo: () => { state.geo = true; save(); geo.retry(); },
  sort: () => { hideToast(); ui.sorting = true; renderTrip(); },
  'sort-end': () => { ui.sorting = false; renderTrip(); },
  nearest: () => {
    const t = cur(), list = stopsOf(t, ui.day), before = list.map((s) => s.id);
    const done = list.filter((s) => s.done), todo = list.filter((s) => !s.done), me = geo.pos();
    // Se empieza por lo más cercano al último visitado, a la casa o a donde estés; si no hay nada de eso, se respeta el primero.
    const start = done.filter(hasPos).at(-1) || t.home || (ui.day === today() && me && dist(me, t) < 40000 ? me : null);
    const day = ui.day;
    const am = nearestOrder(todo.filter((s) => partOf(s) === 'm'), start), pm = todo.filter((s) => partOf(s) === 't');
    const from = am.filter(hasPos).at(-1) || start || done.filter(hasPos).at(-1);
    reorder(t, day, [...done.filter((s) => partOf(s) === 'm'), ...am, ...done.filter((s) => partOf(s) === 't'), ...nearestOrder(pm, from)].map((s) => s.id));
    renderTrip();
    toast('Ordenado para andar menos.', { label: 'Deshacer', run: () => { reorder(t, day, before.filter((id) => place(t, id)?.day === day)); renderTrip(); } });
  },
  toggle: (b) => {
    const s = place(cur(), b.dataset.id);
    s.done = !s.done; save();
    b.setAttribute('aria-pressed', s.done);
    b.classList.add('pop');
    setTimeout(() => { if (!sheet.open) renderTrip(); }, 260);
  },
  'toggle-sheet': (b) => {
    const s = place(cur(), b.dataset.id);
    s.done = !s.done; save();
    b.className = 'btn ' + (s.done ? 'yellow' : 'plain');
    b.setAttribute('aria-pressed', s.done);
    b.innerHTML = icon('check') + (s.done ? 'Visitado' : 'Marcar visitado');
  },
  here: (b) => {
    const s = place(cur(), b.dataset.id);
    b.disabled = true;
    navigator.geolocation?.getCurrentPosition((p) => {
      s.lat = p.coords.latitude; s.lon = p.coords.longitude; save();
      if (b.isConnected) openStop(s.id);
      toast('Ubicación guardada.');
    }, () => { b.disabled = false; toast('No se ha podido leer tu ubicación.'); }, { enableHighAccuracy: true, timeout: 15000 });
  },
  move: (b) => {
    const t = cur(), s = place(t, b.dataset.id);
    s.day = b.dataset.day || null;
    t.stops = [...t.stops.filter((o) => o !== s), s]; // al final de su nuevo día
    save();
    b.parentElement.querySelectorAll('button').forEach((o) => o.setAttribute('aria-pressed', o === b));
    $('.partpick', sheet).hidden = !s.day;
    paintAlarm(t, s);
  },
  remove: (b) => {
    const t = cur(), i = t.stops.findIndex((s) => s.id === b.dataset.id), [s] = t.stops.splice(i, 1);
    save(); closeSheet();
    toast(`${s.name} quitado.`, { label: 'Deshacer', run: () => { t.stops.splice(i, 0, s); save(); renderTrip(); } });
  },
  pick: (b) => {
    const t = cur(), p = results[b.dataset.i], has = inTrip(t, p);
    if (has) {
      // Quitar desde aquí solo si no tiene nada apuntado; si no, se perdería sin avisar.
      if (has.done || has.note || has.time) { toast(`Ya lo tienes ${whereTxt(has.day).replace('al', 'el')}.`); return; }
      t.stops.splice(t.stops.indexOf(has), 1); b.setAttribute('aria-pressed', false); toast('Quitado.');
    } else { t.stops.push(newStop(p, ui.day)); b.setAttribute('aria-pressed', true); toast(`Añadido ${whereTxt(ui.day)}.`); }
    save();
  },
  'map-search': () => { const q = $('.search input', sheet).value.trim(); if (q) runMap(q, cur()); },
  manual: () => { const q = $('.search input', sheet).value.trim(); if (!q) return; cur().stops.push(newStop({ name: q }, ui.day)); save(); closeSheet(); toast(`Añadido ${whereTxt(ui.day)}.`); },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && acts[b.dataset.act]) { e.preventDefault(); acts[b.dataset.act](b); }
});

/* ---------- Arranque ---------- */
upright.start(() => map?.invalidateSize());

function route() {
  const m = location.hash.match(/^#\/v\/([\w-]+)/);
  if (joinToken()) return renderJoin();
  if (location.hash === '#/perfil') {
    if (!cloud.user()) { location.replace('#/'); return; }
    ui.id = null; destroyMap(); return renderProfile();
  }
  if (!m) { ui.id = null; destroyMap(); return renderHome(); }
  const t = trip(m[1]);
  if (!t) { location.replace('#/'); return; }
  if (ui.id !== t.id) {
    Object.assign(ui, { part: 'm', look: null, id: t.id, view: 'list', sorting: false, day: homeDay(t) }, go?.id === t.id ? { day: go.day, view: 'map' } : {});
    app.innerHTML = '';
    if (state.geo) geo.start();
    loadZone(t);
    loadWeather(t);
    if (!t.photo) api.cityPhoto(t).then((src) => { if (src) { t.photo = src; save(); if (ui.id === t.id && !sheet.open && !ui.sorting) renderTrip(); } }).catch(() => {});
  }
  renderTrip();
}
let lastStatus;
geo.onGeo(() => {
  paintShops(); paintOther();
  if ($('.going')) paintGo(); else paintMe();
  paintDistances();
  if (geo.geoStatus() !== lastStatus) {
    lastStatus = geo.geoStatus();
    const el = $('.geo');
    if (el) el.outerHTML = geoRow(); else if (lastStatus !== 'on' && ui.id && ui.view === 'list' && !sheet.open && !ui.sorting) renderTrip();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return geo.stop();
  if (isStale() && !sheet.open) return location.reload();
  if (state.geo && ui.id) geo.start();
  if ($('.going')) { awake(); paintGo(true); }
  if (ui.id && cur()) loadWeather(cur());
  cloud.sync(true);
});
addEventListener('hashchange', () => { if (sheet.open && !sheet.classList.contains('out')) closeSheet(); else if (!sheet.open) route(); });

async function boot() {
  try { await load(); state.trips.forEach((t) => [t, ...(t.cities || []), ...t.stops].forEach((x) => { x.name = api.fixName(x).name; })); } catch {
    app.innerHTML = `<div class="home"><div class="home-list"><div class="home-empty"><h2>No he podido abrir tus viajes</h2>
      <p>Siguen guardados. El móvil no me deja leerlos ahora mismo.</p></div></div>
      <footer class="home-foot"><button class="btn blue" data-act="retry">Volver a intentarlo</button></footer></div>`;
    return;
  }
  onSave(() => cloud.later());
  const seen = new Set();
  const announce = () => {
    for (const t of state.trips) for (const p of asking(t)) {
      if (seen.has(t.id + p.id)) continue;
      seen.add(t.id + p.id);
      if (!sheet.open) toast(`${p.name} quiere entrar en ${t.name}.`, { label: 'Ver', run: () => openShare(t.id) });
    }
  };
  cloud.setHooks({
    busy: () => sheet.open || ui.sorting,
    changed: () => { if (!sheet.open && !ui.sorting && !joinToken() && !$('.auth')) route(); announce(); },
    status: (s) => { if (s === 'fuera' && cloudState !== 'fuera') { toast('Tu sesión ha caducado.', { label: 'Entrar', run: () => { authMode = 'in'; openAuth(); } }); if (!ui.id && !sheet.open) route(); } cloudState = s; },
  });
  route();
  cloud.sync(true).then(announce);
  setInterval(() => { if (!document.hidden) cloud.sync(true); }, 30000);
  addEventListener('online', () => cloud.sync(true));
}

/* ---------- Actualizarse sola ---------- */
// La versión nueva se descarga por detrás y entra en cuanto no estés a mitad de algo: sin avisos ni cerrar la app.
const PLACE = 'viajes-sitio';
const SW = 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') ? navigator.serviceWorker : null;
const idle = () => !$('.going') && !sheet.open && !ui.sorting && !$('.auth') && !document.activeElement?.matches('input, textarea') && !$('#toast.on button');
function swap() {
  if (!document.hidden && !idle()) return setTimeout(swap, 700);
  if (sheet.open || $('.auth')) return setTimeout(swap, 700); // en segundo plano tampoco se pierde lo que estés escribiendo
  try { sessionStorage.setItem(PLACE, JSON.stringify({ id: ui.id, day: ui.day, view: ui.view, y: $('.scroll')?.scrollTop || 0 })); } catch { /* se abre por el día de hoy */ }
  save(true).finally(() => location.reload());
}
// Tras actualizarse, se queda en el mismo día y a la misma altura.
function comeBack() {
  let p = null;
  try { p = JSON.parse(sessionStorage.getItem(PLACE)); sessionStorage.removeItem(PLACE); } catch { /* nada que recuperar */ }
  if (!p?.id || p.id !== ui.id) return;
  ui.day = p.day; ui.view = p.view === 'map' ? 'map' : 'list';
  renderTrip();
  if ($('.scroll')) $('.scroll').scrollTop = p.y;
}
// La primera instalación también cambia el controlador, pero ahí no hay nada que actualizar.
if (SW?.controller) SW.addEventListener('controllerchange', swap, { once: true });
await boot();
comeBack();
SW?.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
  if (!reg) return;
  const look = () => { if (!document.hidden && navigator.onLine) reg.update().catch(() => {}); };
  document.addEventListener('visibilitychange', look);
  addEventListener('pageshow', look);
  setInterval(look, 3e5);
}).catch(() => {});
