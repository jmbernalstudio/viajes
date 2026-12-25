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
    fix = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy };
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
