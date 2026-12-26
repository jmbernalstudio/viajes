// Dónde comprar o recargar la tarjeta de transporte: todas las estaciones de metro tienen máquina.
// Estaciones y coordenadas: Wikipedia. Líneas: a azul, y amarilla, v verde, r roja.
import { dist } from './util.js';
const METRO = `Reboleira,38.75222,-9.22472,a;Amadora Este,38.75778,-9.21806,a;Alfornelos,38.76056,-9.205,a;Pontinha,38.76167,-9.19667,a;Carnide,38.75861,-9.19278,a;Colégio Militar/Luz,38.7525,-9.18889,a;Alto dos Moinhos,38.74944,-9.17972,a;Laranjeiras,38.74806,-9.17194,a;Jardim Zoológico,38.74194,-9.16861,a;Praça de Espanha,38.7375,-9.15944,a;São Sebastião,38.73444,-9.15444,ar;Parque,38.72944,-9.15028,a;Marquês de Pombal,38.72472,-9.15056,ay;Avenida,38.72,-9.14583,a;Restauradores,38.715,-9.14139,a;Baixa-Chiado,38.71056,-9.14,av;Terreiro do Paço,38.70667,-9.13528,a;Santa Apolónia,38.71278,-9.12361,a;Odivelas,38.79306,-9.17278,y;Senhor Roubado,38.78556,-9.17111,y;Lumiar,38.77278,-9.15972,y;Quinta das Conchas,38.76722,-9.15556,y;Campo Grande,38.76028,-9.15778,yv;Cidade Universitária,38.75167,-9.15889,y;Entre Campos,38.74806,-9.14861,y;Campo Pequeno,38.74167,-9.14667,y;Saldanha,38.735,-9.14528,yr;Picoas,38.73111,-9.14694,y;Rato,38.72,-9.15583,y;Telheiras,38.76028,-9.16611,v;Alvalade,38.75333,-9.14417,v;Roma,38.74889,-9.14167,v;Areeiro,38.74278,-9.13361,v;Alameda,38.73667,-9.13389,vr;Arroios,38.7335,-9.1345,v;Anjos,38.7264,-9.135,v;Intendente,38.7221,-9.1352,v;Martim Moniz,38.7168,-9.1357,v;Rossio,38.7138,-9.139,v;Cais do Sodré,38.70583,-9.14472,v;Olaias,38.73917,-9.12417,r;Bela Vista,38.74694,-9.11694,r;Chelas,38.75444,-9.11639,r;Olivais,38.76,-9.1125,r;Cabo Ruivo,38.76278,-9.10389,r;Oriente,38.76778,-9.09917,r;Moscavide,38.775,-9.1025,r;Encarnação,38.77472,-9.11528,r;Aeroporto,38.769,-9.129,r`;
// Donde no llega el metro, la estación de tren.
const TRAIN = 'Belém,38.69615,-9.19804;Algés,38.69842,-9.2295;Alcântara-Mar,38.70239,-9.17413;Santos,38.70621,-9.15536';
const LINE = { a: 'metro azul', y: 'metro amarillo', v: 'metro verde', r: 'metro rojo' };
const read = (txt) => txt.split(';').map((x) => { const [name, lat, lon, l = ''] = x.split(','); return { name, lat: +lat, lon: +lon, lines: [...l].map((k) => LINE[k]) }; });
const metro = read(METRO), train = read(TRAIN);
const sort = (l, p) => l.map((s) => ({ ...s, m: dist(p, s) })).sort((a, b) => a.m - b.m);
// Las cuatro de metro más cercanas y, si queda más a mano, la de tren.
export function shopsNear(p) {
  const m = sort(metro, p).slice(0, 4), t = sort(train, p)[0];
  return t.m < m[0].m ? [{ ...t, train: true }, ...m] : m;
}
