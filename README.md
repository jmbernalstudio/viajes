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
| `js/api.js` | Wikipedia, OpenStreetMap y Open-Meteo |
| `js/store.js` | Guardado en el móvil (IndexedDB) y copias |
| `js/geo.js` | Ubicación |
| `js/util.js` | Fechas, distancias y orden por cercanía |
| `sw.js` | Uso sin conexión |

## Datos

- Fotos, textos y coordenadas: Wikipedia y Wikimedia Commons
- Restaurantes, hoteles, direcciones y mapa: © colaboradores de OpenStreetMap
- Ciudades y tiempo: Open-Meteo (gratis para uso no comercial)

Ninguna necesita clave. Si la app crece o se cobra por ella, habrá que contratar mapas, buscador y tiempo, porque estos servicios gratuitos limitan el uso.

Los viajes se guardan solo en el móvil de cada persona; no se suben a este repositorio.

Incluye Leaflet (BSD-2), iconos Phosphor (MIT) y la tipografía Archivo (OFL).
