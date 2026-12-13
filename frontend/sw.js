// Service worker: guarda la app (no los datos) para poder abrirla sin conexión en la puerta.
// Estrategia "red primero": con señal siempre se usa la última versión; sin señal, la guardada.
const CACHE = 'asistencia-v1';
const ARCHIVOS = ['/', '/index.html', '/styles.css', '/app.js', '/invitados.js', '/carga.js', '/vendor/jsQR.js', '/vendor/qrcode.js'];
const ESPERA_RED_MS = 4000; // con señal muy débil, no hacer esperar a la puerta

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // La API nunca se guarda: los datos siempre se validan en el servidor.
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const navegacion = e.request.mode === 'navigate';
  // Sólo la app en sí; el resto (librerías de PDF y Excel) va directo a la red.
  if (!navegacion && !ARCHIVOS.includes(url.pathname)) return;
  const clave = navegacion ? '/index.html' : url.pathname;
  e.respondWith(
    Promise.race([
      fetch(e.request).then((res) => {
        if (res.ok) {
          const copia = res.clone();
          caches.open(CACHE).then((c) => c.put(clave, copia));
        }
        return res;
      }),
      new Promise((_, falla) => setTimeout(() => falla(new Error('lento')), ESPERA_RED_MS)),
    ]).catch(() => caches.match(clave).then((r) => r || (navegacion ? caches.match('/index.html') : Response.error()))),
  );
});
