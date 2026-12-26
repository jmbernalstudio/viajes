# Viajes

App web para organizar viajes por días: qué ver, en qué orden, qué has visitado ya y a cuánto estás de cada sitio. Se instala en el iPhone desde Safari (Compartir, Añadir a pantalla de inicio) y funciona sin conexión con lo que ya hayas abierto.

HTML, CSS y JavaScript sin compilar: lo que hay en el repositorio es lo que se publica.

## Publicar

En GitHub: Settings, Pages, "Deploy from a branch", rama `main`, carpeta `/ (root)`. Queda en https://jmbernalstudio.github.io/viajes/

Al publicar cambios hay que subir `VERSION` en `sw.js`; si no, los móviles siguen con la versión guardada.

## Probar en local

    python3 -m http.server 8000

y abrir http://localhost:8000

## Archivos

| Archivo | Qué hace |
| --- | --- |
| `js/app.js` | Pantallas y acciones |
| `js/fares.js` | Precios y billetes por ciudad (revisar cada año) |
| `js/ways.js` | Qué transporte coger entre dos sitios |
| `js/route.js` | Recorrido del día: casa, sitios, coche y vuelta |
| `js/guide.js` | Día en marcha: línea por las calles hasta el siguiente sitio |
| `js/shops.js` | Dónde comprar o recargar la tarjeta de transporte |
| `js/parking.js` | Dónde aparcar en cada ciudad |
| `js/api.js` | Wikipedia, OpenStreetMap y Open-Meteo |
| `js/store.js` | Guardado en el móvil, por duplicado, y copias |
| `js/cloud.js` | Cuenta, sincronización y viajes compartidos |
| `js/upright.js` | Mantiene la app en vertical aunque gire el móvil |
| `js/time.js` | Puesta de sol y avisos de calendario |
| `supabase/` | Tablas, permisos y la función de registro |
| `js/geo.js` | Ubicación |
| `js/util.js` | Fechas, distancias y orden por cercanía |
| `sw.js` | Uso sin conexión |

## Datos

- Fotos, textos y coordenadas: Wikipedia y Wikimedia Commons
- Restaurantes, hoteles, direcciones y mapa: © colaboradores de OpenStreetMap
- Metro, bus y tranvía entre sitios: [Transitous](https://transitous.org/sources) (gratis, voluntarios, sin ánimo de lucro)
- Caminos andando y en coche: OSRM de [FOSSGIS](https://routing.openstreetmap.de/about.html) (gratis, uso moderado)
- Ciudades y tiempo: Open-Meteo (gratis para uso no comercial)

Ninguna necesita clave. Si la app crece o se cobra por ella, habrá que contratar mapas, buscador y tiempo, porque estos servicios gratuitos limitan el uso.

## Cuentas

Los viajes se guardan en el móvil y, si hay sesión, en Supabase (proyecto `viajes`). Se entra con correo y contraseña, sin enviar correos. Quien crea un viaje aprueba a quien pide entrar con el enlace. La clave que aparece en `js/cloud.js` es pública a propósito: los permisos están en `supabase/esquema.sql`.

El plan gratuito de Supabase puede pausar el proyecto si pasa días sin uso; se reactiva desde su panel y los viajes siguen en cada móvil mientras tanto.

Los viajes no se suben nunca a este repositorio.

Incluye Leaflet (BSD-2), iconos Phosphor (MIT) y la tipografía Archivo (OFL).
