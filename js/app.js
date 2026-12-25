import { icon } from './icons.js';
import * as api from './api.js';
import * as geo from './geo.js';
import { sunset, clock, ics } from './time.js';
import { state, load, save, trip, parseBackup, onSaveError, isStale } from './store.js';
import { uid, esc, norm, today, addDays, daysOf, diffDays, fmtLong, fmtShort, fmtWeekday, fmtMonth, fmtRange, cap, dist, hasPos, fmtDist, fmtWalk, nearestOrder } from './util.js';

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
}
function closeSheet() {
  if (!sheet.open || sheet.classList.contains('out')) return;
  sheet.classList.add('out');
  const end = () => { sheet.classList.remove('out'); sheet.close(); };
  matchMedia('(prefers-reduced-motion: reduce)').matches ? end() : setTimeout(end, 200);
}
sheet.addEventListener('close', () => { sheet.innerHTML = ''; sheet.style.transform = ''; route(); });
sheet.addEventListener('cancel', (e) => { if (e.target === sheet) { e.preventDefault(); closeSheet(); } });
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
sheet.addEventListener('pointerdown', (e) => {
  const g = e.target.closest('[data-grab]');
  if (!g) return;
  const y0 = e.clientY, t0 = e.timeStamp;
  let dy = 0;
  g.setPointerCapture(e.pointerId);
  sheet.classList.add('dragging');
  g.onpointermove = (m) => { dy = Math.max(0, m.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; };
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
  if (e.target.tagName === 'IMG' && !e.target.closest('.leaflet-container')) {
    const s = document.createElement('span'); s.className = 'nophoto'; s.innerHTML = icon('pin'); e.target.replaceWith(s);
  }
}, true);

const distText = (p) => {
  const me = geo.pos();
  if (!hasPos(p)) return { d: '', w: 'Sin ubicación' };
  if (!me) return { d: '', w: '' };
  const m = dist(me, p);
  return { d: fmtDist(m), w: fmtWalk(m) };
};
// Las distancias se refrescan solas sin volver a pintar la pantalla.
function paintDistances() {
  const t = cur();
  if (!t) return;
  document.querySelectorAll('[data-dist]').forEach((el) => {
    const s = place(t, el.dataset.dist);
    if (!s) return;
    const { d, w } = distText(s);
    el.innerHTML = el.dataset.fmt === 'big'
      ? (d ? `<b>${d}</b><span>${w || 'en línea recta'}</span>` : `<span>${w}</span>`)
      : esc([d && `a ${d}`, w].filter(Boolean).join(', ') || cap(s.desc));
  });
}

/* ---------- Inicio ---------- */
const when = (t) => {
  const n = today();
  if (t.to < n) return 'Terminado';
  if (t.from <= n) return `Día ${diffDays(t.from, n) + 1} de ${diffDays(t.from, t.to) + 1}`;
  const d = diffDays(n, t.from);
  return d === 1 ? 'Mañana' : `Faltan ${d} días`;
};
function renderHome() {
  document.title = 'Viajes';
  const n = today();
  const list = [...state.trips].sort((a, b) => (a.to < n) - (b.to < n) || (a.to < n ? b.from.localeCompare(a.from) : a.from.localeCompare(b.from)));
  app.innerHTML = `<div class="home">
    <header class="home-top"><h1>Viajes</h1>
      <button class="round" data-act="home-menu" aria-label="Opciones">${icon('more')}</button></header>
    <main class="home-list">
      ${list.length ? list.map((t) => {
        const done = t.stops.filter((s) => s.done).length;
        return `<a class="trip" href="#/v/${t.id}">${photo(t.photo)}<span class="trip-in">
          <span class="trip-when">${when(t)}</span>
          <strong>${esc(t.name)}</strong>
          <span>${fmtRange(t.from, t.to)}</span>
          <span>${t.stops.length ? `${done} de ${t.stops.length} ${t.stops.length === 1 ? 'sitio visitado' : 'sitios visitados'}` : 'Sin sitios todavía'}</span>
        </span></a>`;
      }).join('') : `<div class="home-empty"><h2>¿A dónde vas?</h2>
        <p>Pon la ciudad y las fechas. Luego añades lo que quieres ver y lo repartes por días.</p>
        <p class="home-note">${navigator.standalone ? '¿Lo creaste en Safari? Ábrelo allí: el icono y Safari guardan por separado.' : navigator.standalone === false ? '¿Lo creaste desde el icono de la pantalla de inicio? Ábrelo desde ahí: el icono y Safari guardan por separado.' : ''}</p></div>`}
    </main>
    <footer class="home-foot"><button class="btn yellow" data-act="new-trip">${icon('plus')}Crear viaje</button></footer>
  </div>`;
}

/* ---------- Viaje ---------- */
const homeDay = (t) => { const n = today(); return n >= t.from && n <= t.to ? n : t.from; };
function renderTrip() {
  const t = cur();
  if (!t) { location.replace('#/'); return; }
  document.title = t.name;
  const strip = $('.days');
  const x = strip?.scrollLeft, y = $('.scroll')?.scrollTop;
  destroyMap();
  const loose = stopsOf(t, null);
  if (ui.day === null && !loose.length) ui.day = homeDay(t);
  app.innerHTML = `<div class="screen">
    <header class="top">${t.photo ? `<img src="${esc(t.photo)}" alt="">` : ''}
      <div class="top-row"><a class="round" href="#/" aria-label="Volver a mis viajes">${icon('back')}</a>
        <button class="round" data-act="trip-menu" aria-label="Opciones del viaje">${icon('more')}</button></div>
      <div class="top-title"><h1>${esc(t.name)}</h1><p>${fmtRange(t.from, t.to)}</p></div>
      <nav class="days" aria-label="Días">
        ${daysOf(t).map((d) => `<button class="day" data-act="day" data-day="${d}" aria-label="${fmtLong(d)}" ${ui.day === d ? 'aria-current="true"' : ''}><small>${d === today() ? 'hoy' : fmtWeekday(d)}</small><b>${+d.slice(8)}</b></button>`).join('')}
        ${loose.length ? `<button class="day loose" data-act="day" data-day="" aria-label="Por colocar, ${loose.length}" ${ui.day === null ? 'aria-current="true"' : ''}><small>Por colocar</small><b>${loose.length}</b></button>` : ''}
      </nav>
    </header>
    <main class="body"></main>
    <footer class="bar">
      <div class="seg" role="group" aria-label="Vista">
        <button data-act="view" data-view="list" aria-pressed="${ui.view === 'list'}">${icon('list')}Lista</button>
        <button data-act="view" data-view="map" aria-pressed="${ui.view === 'map'}">${icon('map')}Mapa</button>
      </div>
      <button class="btn yellow" data-act="add">${icon('plus')}Añadir</button>
    </footer>
  </div>`;
  ui.view === 'map' ? renderMap(t) : renderList(t);
  if (x != null) $('.days').scrollLeft = x;
  else $('.day[aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  if (y && $('.scroll')) $('.scroll').scrollTop = y;
}

function dayHead(t) {
  if (ui.day === null) return `<div class="day-head"><h2>Por colocar</h2><p>Sitios sin día. Ábrelos y elige cuándo vas.</p></div>`;
  const w = t.wx?.[ui.day];
  let wx = '';
  if (w) { const [ic, txt] = api.wxInfo(w.code); wx = `<p class="wx">${icon(ic)}${txt}, ${w.max}° / ${w.min}°${w.rain >= 20 ? `, ${w.rain} % de lluvia` : ''}</p>`; }
  const c = cityOf(t), tz = tzOf(t, ui.day), set = tz && sunset(c, ui.day);
  let sun = '';
  if (set) {
    const left = Math.round((set - Date.now()) / 6e4);
    sun = `<p class="wx sun">${icon('sunset')}El sol se pone a las ${clock(set, tz)}${ui.day === today() && left > 0 && left < 600 ? `, ${left < 60 ? `quedan ${left} min` : `quedan ${Math.floor(left / 60)} h ${left % 60} min`} de luz` : ''}</p>`;
  }
  return `<div class="day-head"><h2>${cap(fmtLong(ui.day))}</h2>
    <button class="town" data-act="town">${icon(c === t ? 'pin' : 'car')}<span>${c === t ? esc(t.name) : `Excursión a ${esc(c.name)}`}</span><u>Cambiar</u></button>${sun}${wx}</div>`;
}

function geoRow() {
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
  const rowOf = (s) => {
    const i = list.indexOf(s), nx = list[i + 1];
    const leg = ui.day !== null && nx && hasPos(s) && hasPos(nx) ? dist(s, nx) : null;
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
          </div></article>`
      : `<article class="stop ${s.done ? 'done' : ''}">
          <button class="open" data-act="open" data-id="${s.id}"><span class="ph">${photo(s.photo, s.kind, true)}${num}</span>
            <span class="txt"><strong>${time}${esc(s.name)}</strong><span data-dist="${s.id}"></span></span></button>
          ${check}</article>`;
    const cut = nx && ui.day !== null && partOf(s) !== partOf(nx);
    return `<li>${inner}${cut ? '' : leg !== null ? `<p class="leg">${icon(fmtWalk(leg) ? 'walk' : 'route')}${[fmtDist(leg), fmtWalk(leg)].filter(Boolean).join(', ')}</p>` : ''}</li>`;
  };
  const block = (p) => {
    const l = list.filter((s) => partOf(s) === p), name = p === 'm' ? 'Mañana' : 'Tarde';
    return `<section class="part"><header><h3>${name}</h3><button data-act="add" data-part="${p}" aria-label="Añadir a la ${name.toLowerCase()}">${icon('plus')}Añadir</button></header>
      ${l.length ? `<ol class="stops">${l.map(rowOf).join('')}</ol>` : `<p class="muted">Nada por la ${name.toLowerCase()}.</p>`}</section>`;
  };
  const lastM = list.filter((s) => partOf(s) === 'm').at(-1), firstT = list.find((s) => partOf(s) === 't');
  const gap = lastM && firstT && hasPos(lastM) && hasPos(firstT) ? dist(lastM, firstT) : null;
  const rows = ui.day === null ? `<ol class="stops">${list.map(rowOf).join('')}</ol>`
    : `${block('m')}<p class="pause">${icon('food')}<span>Almuerzo y descanso</span>${gap !== null ? `<small>Lo siguiente está a ${fmtDist(gap)}</small>` : ''}</p>${block('t')}`;
  body.innerHTML = `<div class="scroll">${dayHead(t)}${geoRow()}
    ${rows}
    ${list.length > 1 || ui.day !== null ? `<div class="tools"><button class="btn plain" data-act="sort">${icon('sort')}Cambiar el orden</button>
      ${ui.day !== null && list.filter((s) => hasPos(s) && !s.done).length > 2 ? `<button class="btn plain" data-act="nearest">${icon('route')}Ordenar por cercanía</button>` : ''}</div>` : ''}
  </div>`;
  paintDistances();
}
const dirs = (s) => `https://maps.apple.com/?daddr=${s.lat},${s.lon}${geo.pos() && dist(geo.pos(), s) < 3000 ? '&dirflg=w' : ''}`;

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
    const y0 = e.clientY, s0 = sc.scrollTop;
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
      const r = sc.getBoundingClientRect();
      const v = y < r.top + 50 ? -6 : y > r.bottom - 50 ? 6 : 0;
      if (v) { sc.scrollTop += v; place(); }
      raf = requestAnimationFrame(auto);
    };
    raf = requestAnimationFrame(auto);
    g.onpointermove = (m) => { y = m.clientY; place(); };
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
function destroyMap() { map?.remove(); map = null; meDot = null; }
function renderMap(t) {
  $('.body').innerHTML = '<div id="map"></div><p class="map-note" hidden></p>';
  const list = stopsOf(t, ui.day), pts = list.filter(hasPos);
  map = L.map('map', { zoomControl: false }).setView([cityOf(t).lat, cityOf(t).lon], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
  map.attributionControl.setPrefix(false);
  const ll = pts.map((s) => [s.lat, s.lon]);
  if (ui.day !== null && ll.length > 1) L.polyline(ll, { color: '#1740D6', weight: 4, opacity: .75, dashArray: '1 9', lineCap: 'round' }).addTo(map);
  list.forEach((s, i) => {
    if (!hasPos(s)) return;
    const html = s.done ? icon('check') : ui.day === null ? icon('pin') : i + 1;
    L.marker([s.lat, s.lon], { title: s.name, alt: s.name, icon: L.divIcon({ className: 'mk' + (s.done ? ' done' : ''), html: `<span>${html}</span>`, iconSize: [36, 36] }) })
      .addTo(map).on('click', () => openStop(s.id));
  });
  if (ll.length) map.fitBounds(ll, { padding: [50, 50], maxZoom: 16 });
  if (!pts.length) { const n = $('.map-note'); n.hidden = false; n.textContent = 'Los sitios que añadas aparecerán aquí.'; }
  paintMe();
}
function paintMe() {
  const p = geo.pos();
  if (!map || !p) return;
  if (meDot) meDot.setLatLng([p.lat, p.lon]);
  else meDot = L.marker([p.lat, p.lon], { interactive: false, zIndexOffset: 1000, icon: L.divIcon({ className: 'me', iconSize: [20, 20] }) }).addTo(map);
}

/* ---------- Ficha de un sitio ---------- */
function openStop(id) {
  const t = cur(), s = place(t, id);
  if (!s) return;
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
    <label class="field"><span>Hora de la entrada o reserva</span><input type="time" data-set="time" value="${esc(s.time)}"></label>
    <div class="alarm"></div>
    <label class="field"><span>Notas</span><textarea rows="3" data-set="note" placeholder="Reserva, precio, qué pedir…">${esc(s.note)}</textarea></label>
    <button class="btn danger" data-act="remove" data-id="${s.id}">${icon('trash')}Quitar del viaje</button>
  </div>`, true);
  paintDistances();
  sheet.querySelectorAll('[data-set]').forEach((el) => { el.oninput = () => { s[el.dataset.set] = el.value; if (el.dataset.set === 'time') { onTime(t, s); paintAlarm(t, s); } save(); }; });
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
  if (!s.time) { el.innerHTML = ''; return; }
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
    <form class="sheet-body trip-form" novalidate>
      <label class="field"><span>${t ? 'Nombre' : 'Ciudad'}</span><input name="q" autocomplete="off" autocorrect="off" enterkeyhint="done" placeholder="Lisboa" value="${esc(t?.name)}"></label>
      <div class="cities"></div>
      <div class="cal"></div>
      <button class="btn blue wide" disabled>${t ? 'Guardar cambios' : 'Crear viaje'}</button>
    </form>`, true);
  const form = $('.trip-form', sheet), q = form.q, box = $('.cities', form), ok = $('.btn.wide', form);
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
    save(); closeSheet(); toast(list.length === 1 ? 'Viaje añadido.' : `${list.length} viajes añadidos.`);
  } catch { toast('Ese archivo no es una copia de Viajes.'); }
}

/* ---------- Acciones ---------- */
const acts = {
  retry: () => location.reload(),
  close: closeSheet,
  'new-trip': () => openTripForm(),
  'home-menu': () => {
    openSheet(`<div class="menu">
      ${state.trips.length ? `<button data-act="backup-all">${icon('download')}Guardar una copia de mis viajes</button>` : ''}
      <label>${icon('upload')}Abrir una copia<input type="file" accept=".json,application/json"></label>
      <p>Tus viajes se guardan solo en este móvil. Si borras la app, se borran con ella.</p>
      <p>Datos de Wikipedia, OpenStreetMap y Open-Meteo.</p></div>`);
    $('input', sheet).onchange = (e) => e.target.files[0] && restore(e.target.files[0]);
  },
  'backup-all': () => backup(state.trips, 'mis-viajes'),
  'trip-menu': () => openSheet(`<div class="menu">
      <button data-act="edit-trip">${icon('calendar')}Cambiar nombre o fechas</button>
      ${cur().stops.some((s) => s.day && s.time) ? `<button data-act="alarm-all">${icon('bell')}Pasar todas las entradas al Calendario</button>` : ''}
      <button data-act="backup-trip">${icon('download')}Enviar o guardar una copia</button>
      <button class="danger" data-act="del-trip">${icon('trash')}Eliminar viaje</button></div>`),
  'edit-trip': () => openTripForm(cur()),
  'backup-trip': () => backup([cur()], 'viaje-' + (norm(cur().name).replace(/[^a-z0-9]+/g, '-') || 'copia')),
  'del-trip': () => {
    const t = cur(), i = state.trips.indexOf(t);
    state.trips.splice(i, 1); save(); closeSheet(); location.hash = '#/';
    toast(`${t.name} eliminado.`, { label: 'Deshacer', run: () => { state.trips.splice(i, 0, t); save(); route(); } });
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
  geo: () => { state.geo = true; save(); geo.retry(); },
  sort: () => { hideToast(); ui.sorting = true; renderTrip(); },
  'sort-end': () => { ui.sorting = false; renderTrip(); },
  nearest: () => {
    const t = cur(), list = stopsOf(t, ui.day), before = list.map((s) => s.id);
    const done = list.filter((s) => s.done), todo = list.filter((s) => !s.done), me = geo.pos();
    // Si ya estás en la ciudad se empieza por lo que tienes más cerca; si no, se respeta el primero de la lista.
    const start = ui.day === today() && me && dist(me, t) < 40000 ? me : null;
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
// Instalada en el iPhone, 100dvh descuenta la barra de estado y deja una franja vacía abajo.
// Ahí la app siempre ocupa la pantalla entera, así que se usa el alto de la pantalla.
function fitHeight() {
  const portrait = matchMedia('(orientation: portrait)').matches;
  const h = portrait ? Math.max(screen.width, screen.height) : 0;
  const gap = h - innerHeight;
  if (navigator.standalone && gap >= 100) return; // teclado abierto: se mantiene lo que había
  document.documentElement.style.setProperty('--h', navigator.standalone && gap > 0 && gap < 100 ? h + 'px' : '100dvh');
}
fitHeight();
addEventListener('resize', fitHeight);

function route() {
  const m = location.hash.match(/^#\/v\/([\w-]+)/);
  if (!m) { ui.id = null; destroyMap(); return renderHome(); }
  const t = trip(m[1]);
  if (!t) { location.replace('#/'); return; }
  if (ui.id !== t.id) {
    Object.assign(ui, { part: 'm', look: null, id: t.id, view: 'list', sorting: false, day: homeDay(t) });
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
  paintMe(); paintDistances();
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
  if (ui.id && cur()) loadWeather(cur());
});
addEventListener('hashchange', () => { if (sheet.open && !sheet.classList.contains('out')) closeSheet(); else if (!sheet.open) route(); });

async function boot() {
  try { await load(); } catch {
    app.innerHTML = `<div class="home"><div class="home-list"><div class="home-empty"><h2>No he podido abrir tus viajes</h2>
      <p>Siguen guardados. El móvil no me deja leerlos ahora mismo.</p></div></div>
      <footer class="home-foot"><button class="btn yellow" data-act="retry">Volver a intentarlo</button></footer></div>`;
    return;
  }
  route();
}
await boot();
if (navigator.serviceWorker?.controller) {
  // Al publicar una versión nueva se ofrece en el momento, sin interrumpir.
  navigator.serviceWorker.addEventListener('controllerchange', () => toast('Hay una versión nueva.', { label: 'Actualizar', run: () => location.reload() }), { once: true });
}
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker?.register('sw.js').catch(() => {});
