// La app se ve siempre en vertical. Android respeta "orientation" del manifiesto, pero el
// iPhone no deja que una web bloquee el giro: aquí se gira todo al revés y se queda quieto.
const root = document.documentElement;
let turn = 0; // 90: el borde superior del móvil queda a la izquierda. -90: a la derecha.

const angle = () => {
  const a = typeof window.orientation === 'number' ? window.orientation : screen.orientation?.angle || 0;
  return a === 270 ? -90 : a;
};
let probe;
const notch = () => {
  if (!probe) { probe = document.createElement('div'); probe.style.cssText = 'position:fixed;top:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden'; document.body.append(probe); }
  return probe.offsetHeight;
};
function fit() {
  const a = angle(), long = Math.max(screen.width, screen.height), short = Math.min(screen.width, screen.height);
  const phone = matchMedia('(pointer: coarse)').matches && short < 500;
  const next = phone && Math.abs(a) === 90 && innerWidth > innerHeight ? a : 0;
  if (next) {
    root.style.setProperty('--h', innerWidth + 'px');
    root.style.setProperty('--w', innerHeight + 'px');
  } else {
    // Si la app se dibuja también bajo la barra de la hora (iconos añadidos antes de diciembre de 2026),
    // 100dvh descuenta esa barra y deja una franja vacía abajo: ahí se usa el alto de la pantalla.
    // Si empieza debajo de la barra, el margen superior es 0 y 100dvh ya es lo que hay.
    const gap = innerHeight > innerWidth ? long - innerHeight : 0;
    if (!(navigator.standalone && gap >= 100 && !turn)) { // con el teclado abierto se mantiene lo que había
      root.style.setProperty('--h', navigator.standalone && gap > 0 && gap < 100 && notch() ? long + 'px' : '100dvh');
    }
  }
  turn = next;
  root.classList.toggle('turn-l', turn === 90);
  root.classList.toggle('turn-r', turn === -90);
}

// De coordenadas de la pantalla a coordenadas de la app en vertical.
export const point = (e) => (turn === 90 ? { x: innerHeight - e.clientY, y: e.clientX } : turn === -90 ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY });
export const box = (el) => {
  const r = el.getBoundingClientRect();
  const a = point({ clientX: r.left, clientY: r.top }), b = point({ clientX: r.right, clientY: r.bottom });
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) };
};

// El mapa calcula el dedo con las coordenadas de la pantalla: se le dan ya giradas.
export function fixMap() {
  if (!window.L || L.uprightDone) return;
  L.uprightDone = true;
  const turned = (e) => {
    const t = e.touches?.length === 1 ? e.touches[0] : e, p = point(t);
    return new Proxy(e, { get: (o, k) => (k === 'clientX' ? p.x : k === 'clientY' ? p.y : k === 'touches' ? (o.touches?.length > 1 ? o.touches : undefined) : typeof o[k] === 'function' ? o[k].bind(o) : o[k]), set: (o, k, v) => { o[k] = v; return true; } });
  };
  for (const name of ['_onDown', '_onMove']) {
    const old = L.Draggable.prototype[name];
    L.Draggable.prototype[name] = function (e) { return old.call(this, turn ? turned(e) : e); };
  }
  const old = L.Map.prototype.mouseEventToContainerPoint;
  L.Map.prototype.mouseEventToContainerPoint = function (e) {
    if (!turn) return old.call(this, e);
    const p = point(e), b = box(this._container);
    return L.point(p.x - b.left, p.y - b.top);
  };
}

export function start(onChange) {
  fit();
  let last = turn;
  const run = () => { fit(); if (turn !== last) { last = turn; onChange(); } };
  addEventListener('resize', run);
  addEventListener('orientationchange', () => { run(); setTimeout(run, 120); setTimeout(run, 400); });
  screen.orientation?.lock?.('portrait').catch?.(() => {});
}
