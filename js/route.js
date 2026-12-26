// El recorrido de un día: sale de la casa, pasa por los sitios y vuelve.
// Después de un sitio se puede volver a casa o ir a por el coche (s.after = 'home' | 'car').
import { dist, hasPos, wayOf } from './util.js';
import { parkingOf } from './parking.js';

const SAME = 150; // metros: el coche está en la puerta
const lot = (t) => (t.home && parkingOf(t.home)?.main) || null;
// Dónde está el coche: donde lo hayas guardado; si no, en el aparcamiento recomendado de la ciudad.
export const carOf = (t) => (t.car && (!t.home || dist(t.car, t.home) < 30000) ? t.car : lot(t) || t.car || null);

export function dayPath(t, list) {
  const home = t.home, car = carOf(t), stops = list.filter(hasPos), legs = new Map(), all = [];
  let at = home || null, kind = home ? 'home' : '', driving = false, car_ = false;
  const FROM = { home: 'Desde casa', car: 'Desde el coche' };
  let last_ = 'inicio';
  const leg = (to, k, label) => {
    const byCar = driving && wayOf(dist(at, to)) !== 'walk', l = { a: at, b: to, from: kind, mode: byCar ? 'car' : '', label: label || FROM[kind] || '', to: k || 'stop', key: k ? `${k}:${last_}` : to.id };
    if (!k) last_ = to.id;
    all.push(l); at = to; kind = k;
    return l;
  };
  const toCar = () => { const l = dist(at, car) < SAME ? [] : [leg(car, 'car', 'Hasta el coche')]; at = car; kind = 'car'; driving = car_ = true; return l; };
  const toHome = () => {
    const l = [], end = lot(t) || car;
    if (driving) {
      if (end && dist(end, home) > SAME) l.push(leg(end, 'car', 'Vuelta a aparcar'));
      else { l.push(leg(home, 'home', 'Vuelta a casa')); driving = false; return l; }
      driving = false;
    }
    l.push(leg(home, 'home', 'Vuelta a casa'));
    return l;
  };
  stops.forEach((s, i) => {
    const into = [], out = [];
    // De casa a un sitio lejano se va en coche, así que primero hay que ir a por él.
    if (at && kind === 'home' && car && wayOf(dist(at, s)) === 'car') into.push(...toCar());
    if (at) into.push(leg(s, '')); else { at = s; kind = ''; }
    const last = i === stops.length - 1;
    if (s.after === 'car' && car) {
      out.push(...toCar());
      // El último sitio acaba en casa, menos el día en que te vas del viaje.
      if (last && home && s.day !== t.to) { const l = leg(home, 'home', 'Vuelta a casa'); l.mode = 'car'; out.push(l); driving = false; }
    }
    else if (home && (last || s.after === 'home')) out.push(...toHome());
    legs.set(s.id, { into, out });
  });
  return { legs, all, car: car_ ? car : null };
}
