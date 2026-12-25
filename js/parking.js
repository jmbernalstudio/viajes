// Dónde dejar el coche en cada ciudad, con precio y horario comprobados en la web oficial.
// free: días de la semana en los que no se paga (0 domingo, 6 sábado).
const CITIES = [{
  lat: 38.7223, lon: -9.1393, km: 25,
  main: { name: 'Aparcamiento Campo Grande', desc: 'Enfrente del Caleidoscópio, al aire libre, 196 plazas', lat: 38.757586, lon: -9.155495, max: 2.6, free: [0, 6],
    hours: 'Sábado y domingo es gratis. De lunes a viernes abre de 7:00 a 24:00.' },
  spare: { name: 'Aparcamiento Universidade', desc: 'Está muy cerca y cuesta lo mismo. El domingo es gratis; el sábado se paga de 8:00 a 14:00.', lat: 38.750671, lon: -9.158464 },
  url: 'https://www.emel.pt/pt/parques/campo-grande/', checked: 'diciembre de 2026',
}];
const near = (c, p) => Math.hypot((p.lat - c.lat) * 111, (p.lon - c.lon) * 111 * Math.cos(c.lat * Math.PI / 180)) < c.km;
export const parkingOf = (p) => CITIES.find((c) => near(c, p)) || null;
// Lo máximo que se paga dejando el coche todos esos días.
export const payDays = (park, days) => days.filter((d) => !park.free.includes(new Date(d + 'T12:00:00Z').getUTCDay()));
