// Cuánto cuesta y dónde se compra el transporte, por ciudad. Precios comprobados en la web oficial.
const CITIES = [{
  lat: 38.7223, lon: -9.1393, km: 25,
  one: 1.9, day: 7.25, card: 'Navegante Ocasional', cardPrice: 0.5, checked: 'diciembre de 2026',
  url: 'https://www.metrolisboa.pt/comprar/',
  what: 'Una por persona. Vale para el metro, los autobuses y los tranvías, y la recargas las veces que quieras.',
  where: 'En las máquinas y las taquillas de cualquier estación de metro. Cómprala en la primera que uses y ya tienes para todo el viaje.',
  use: 'En el metro, acércala al lector al entrar y al salir. En el autobús y el tranvía, solo al subir.',
  one_: 'Billete suelto. Durante 60 minutos puedes combinar metro, autobús y tranvía.',
  day_: 'Billete de 24 horas. Viajes sin límite en metro, autobús y tranvía desde que lo usas por primera vez.',
  alt: 'Al metro puedes entrar con la tarjeta del banco: 1,92 € cada viaje. En el autobús, pagando al subir, son 2,30 €.',
  modes: 'SUBWAY,TRAM,BUS,FUNICULAR', // lo que cubre esa tarjeta: así se paga siempre igual
}];
const near = (c, p) => Math.hypot((p.lat - c.lat) * 111, (p.lon - c.lon) * 111 * Math.cos(c.lat * Math.PI / 180)) < c.km;
export const fareOf = (p) => CITIES.find((c) => near(c, p)) || null;
export const euro = (n) => n.toFixed(2).replace('.', ',') + ' €';
// Con n viajes en un día, qué sale mejor.
export const best = (c, n) => (n * c.one > c.day ? { kind: 'day', cost: c.day } : { kind: 'one', cost: n * c.one });
