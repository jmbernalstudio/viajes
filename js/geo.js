import { dist } from './util.js';
import { bearing } from './guide.js';
// Ubicación en vivo. El navegador solo la da con permiso y con la app abierta.
let id = null;
let fix = null;
let status = 'off'; // off | wait | on | denied | error
const subs = new Set();
const tell = () => subs.forEach((f) => f());

export const pos = () => fix;
export const geoStatus = () => status;
export const onGeo = (f) => subs.add(f);

export function start() {
  if (id !== null) return;
  if (!navigator.geolocation) { status = 'error'; tell(); return; }
  if (!fix) status = 'wait';
  id = navigator.geolocation.watchPosition((p) => {
    const h = p.coords.heading, was = fix, now = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy };
    // Hacia dónde vas: lo dice el móvil al moverte; si no, se saca de los dos últimos puntos.
    now.head = Number.isFinite(h) && h !== null && p.coords.speed > 0.3 ? h : was && dist(was, now) > 8 ? bearing(was, now) : was?.head ?? null;
    fix = now;
    status = 'on';
    tell();
  }, (e) => {
    if (e.code === 1) { status = 'denied'; fix = null; stop(); } else if (!fix) status = 'error';
    tell();
  }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
  tell();
}
export function stop() { if (id !== null) navigator.geolocation.clearWatch(id); id = null; }
export function retry() { stop(); start(); }
