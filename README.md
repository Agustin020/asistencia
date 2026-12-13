# Control de Asistencia · Seguridad (Mendotaku)

Planilla web para controlar la hora de **entrada y salida** del personal de seguridad, con
**plantilla de horarios** (turnos), **login**, **usuarios**, **roles y permisos**.
El personal de seguridad no entra al sistema: lo usan jefes y supervisores.

- **Backend:** Node.js + Express + PostgreSQL (`backend/`)
- **Frontend:** HTML/CSS/JS sin compilación, servido por el mismo backend (`frontend/`)
- **Base de datos:** Postgres. En tu PC funciona sin instalar nada (Postgres embebido, PGlite);
  en internet usa Neon (gratis).

## Qué hace

| Pantalla | Para qué |
|---|---|
| **Asistencia** | Planilla en vivo del día: contadores (ingresaron / faltan / salieron / total), filtro por turno y estado, búsqueda por nombre o DNI. Un toque marca la entrada; el botón **Salida** marca la salida. Avisa *Tarde*, *Demorado*, *Ausente* y *Salió antes*. Se actualiza sola cada 5 s, así varios supervisores pueden trabajar a la vez. **+ Agregar** suma a alguien al turno desde la puerta, **Copiar resumen** arma un texto para WhatsApp y **Exportar CSV** baja la planilla para Excel. |
| **Horarios** | Plantilla de turnos: nombre, fecha, hora de presentación y de fin (puede cruzar medianoche), lugar/puesto, tolerancia y color. Asignación del personal que debe presentarse en cada turno y **duplicar** turnos (por ej. de sábado a domingo con el mismo personal). |
| **Personal** | ABM del padrón (DNI, nombre, apellido, teléfono, observaciones, activo). **Importar lista** pegando desde Excel. |
| **Usuarios** | ABM de usuarios del sistema, con rol, activo/inactivo y reseteo de contraseña. |
| **Roles y permisos** | ABM de roles combinando permisos. Vienen creados *Administrador* (todo), *Jefe* y *Supervisor*. |
| **Actividad** | Registro de quién hizo qué y cuándo (marcas, correcciones, altas, bajas, ingresos). |
| **Clientes** | Para usar el sistema con varios clientes. Cada cliente ve sólo sus datos: personal, horarios, asistencia, eventos, invitados, tipos de entrada, usuarios y actividad. El **administrador general** (rol Administrador, sin cliente) da de alta clientes con su primer usuario (rol Jefe), elige arriba con qué cliente trabajar y puede darlos de baja o eliminarlos. Cada cliente crea sus propios usuarios y puede limitar a alguno a ciertos eventos. Los roles y permisos son comunes y sólo los administra el administrador general. |
| **Invitados** | **Eventos** con QR o en **modo lista simple** (eventos privados: sin QR ni tipos, alcanza con el nombre; se pega la lista y en la puerta se tilda a cada invitado), con sus fechas de validez de los QR, lugar, puertas y mensaje de WhatsApp (se pueden archivar o eliminar). Cada invitado pertenece a un evento: ABM, **carga de listas** (ver abajo), traer invitados de otro evento y mover de evento. Cada uno recibe un **QR único** (token aleatorio de 128 bits, sin datos personales) con enlace personal, botón de WhatsApp, PNG y PDF masivo con una entrada por página. **Etiquetas** opcionales por invitado (Cena, Baile, Prensa, Intendente, CEO…): cada evento tiene su lista con orden y color (al renombrar o quitar una se actualiza en los invitados); en la ficha se eligen tocando o se crea una nueva, y también vienen al pegar la lista (`Pochi +2 #Cena`) o en una columna del Excel (la vista previa avisa las nuevas). Se asignan o quitan a varios a la vez, filtran la lista con cuántos llegaron de cada grupo y se ven grandes en la Puerta. Tipos de entrada con color, panel en vivo, historial de escaneos (incluidos los rechazados) y reportes Excel, todo por evento. Guía de uso en `docs/guia-qr`. |
| **Puerta** | Se elige el evento y la puerta. Escaneo con la cámara del celular o con lectores USB/Bluetooth, y búsqueda manual (también por etiqueta). Verde = válido (entra todo el grupo), rojo = ya utilizado, inválido, de otro evento, anulado o fuera de horario. **Modo sin conexión**: descarga la lista (con el hash del token), registra en el celular y sincroniza al volver la señal; si otra puerta ya lo había dejado pasar, avisa el conflicto. |

### Cargar una lista de invitados

En **Invitados → Importar** (administrador y jefe, permiso `invitados.gestionar`) hay tres maneras, que terminan en la
misma planilla para revisar y corregir antes de guardar:

- **Pegar texto**, como lo mandaron: de WhatsApp, numerado, separado por comas, con secciones (`Cena:`, `Mesa 4`) o copiado
  de Excel. Separa nombre, apellido, DNI, teléfono, mesa, etiquetas y acompañantes (`+2`, `y señora`, `4 personas`). No usa IA.
- **Foto o PDF**, una o varias hojas. Hay dos lectores, que se activan por separado:
  - **Lista impresa:** el servicio de OCR propio (carpeta `ocr/`). Es gratis y la foto no sale de tu servidor.
  - **Escrita a mano (IA):** Claude, de Anthropic. Es pago y la foto se envía a Anthropic. Con la IA activada también
    aparece **Interpretar con IA** para textos muy desordenados.
- **Excel o CSV**, con los encabezados en la primera fila.

La planilla marca en rojo lo que falta (en eventos con QR cada invitado necesita apellido y DNI) y en amarillo lo que
conviene mirar: letras dudosas o nombres que ya están en el evento. Las filas incompletas quedan en pantalla después de cargar.

**Activar la lectura de fotos:**

- **OCR:** desplegá el servicio de la carpeta `ocr/` ([paso 6 de la guía de Coolify](#6-opcional-lectura-de-listas-impresas-ocr)) y cargá en la app `OCR_URL` y `OCR_TOKEN`.
- **IA:** creá una clave en [platform.claude.com](https://platform.claude.com) (se cobra por uso y conviene ponerle un
  límite de gasto) y cargala como `ANTHROPIC_API_KEY`. Hay un tope de 60 lecturas por hora por cliente.

Sin ninguno de los dos, todo lo demás funciona igual. El sistema no guarda las fotos.

### Permisos disponibles

| Código | Permite |
|---|---|
| `asistencia.ver` | Ver la planilla |
| `asistencia.marcar` | Marcar entrada/salida (y deshacer la propia dentro de 5 minutos) |
| `asistencia.corregir` | Corregir horarios a mano y anular marcas de otros |
| `reportes.exportar` | Copiar resumen y exportar CSV |
| `turnos.ver` / `turnos.gestionar` | Ver / editar la plantilla de horarios y asignar personal |
| `personal.ver` / `personal.gestionar` | Ver / ABM del padrón |
| `usuarios.gestionar` | ABM de usuarios |
| `roles.gestionar` | ABM de roles (y asignar el rol Administrador) |
| `auditoria.ver` | Ver el registro de actividad |
| `invitados.ver` / `invitados.gestionar` | Ver el panel de invitados / ABM, importación, QR y ajustes |
| `puerta.escanear` | Escanear QR y registrar ingresos (rol *Operador de puerta*) |

Protecciones: no podés darte de baja ni cambiarte el rol a vos mismo, siempre queda al menos un
Administrador activo, y no se puede borrar a alguien del padrón que ya tiene asistencias (se lo desactiva).

## Probar en tu PC

Requiere Node.js 20.12 o superior.

```bash
npm install
```

```bash
npm start
```

Abrí http://localhost:3000 e ingresá con **admin / admin123** (cambiala desde el menú de usuario).
Los datos quedan en la carpeta `data/`. Para configurar algo, copiá `.env.example` como `.env`.

Orden sugerido: **Personal** (cargar o importar la lista) → **Horarios** (crear turnos y asignar
personal) → **Usuarios** (crear a los supervisores) → **Asistencia** el día del evento.

## Subir a internet gratis (Neon + Render)

### 1. Base de datos en Neon

1. Creá una cuenta en https://neon.tech (plan Free, no pide tarjeta).
2. Creá un proyecto (región *São Paulo* es la más cercana).
3. Copiá la **connection string** (`postgresql://...neon.tech/neondb?sslmode=require`).

Las tablas se crean solas la primera vez que arranca la app.

### 2. Subir el código a GitHub

Creá un repositorio (puede ser privado) y subí esta carpeta. El `.gitignore` ya excluye
`node_modules`, `data` y `.env`.

### 3. Servidor en Render

1. Creá una cuenta en https://render.com y conectá GitHub.
2. **New → Blueprint** y elegí el repositorio (usa `render.yaml`).
   *Alternativa:* **New → Web Service**, Build `npm ci --omit=dev`, Start `npm start`, plan **Free**.
3. Completá las variables:
   - `DATABASE_URL` → la cadena de Neon.
   - `ADMIN_PASSWORD` → la contraseña inicial del usuario `admin`.
   - `JWT_SECRET` se genera solo con el Blueprint (si lo hacés a mano, poné un texto largo cualquiera).
4. Deploy. Te queda una URL tipo `https://mendotaku-asistencia.onrender.com`.

### Tener en cuenta en el plan gratuito

- Render **duerme** el servicio tras 15 minutos sin uso y tarda ~1 minuto en despertar.
  Para el fin de semana, entrá un rato antes del evento o configurá un ping gratuito
  (por ej. https://cron-job.org o UptimeRobot) a `https://TU-APP.onrender.com/api/health` cada 10 minutos.
- Los datos viven en Neon, así que no se pierden aunque Render se reinicie.
- Al terminar el evento: exportá los CSV y, si querés, borrá el servicio y el proyecto de Neon.

## Subir a un VPS propio con Coolify

El repositorio trae un `Dockerfile`: Coolify construye la imagen, la publica con HTTPS en tu dominio y la
vuelve a desplegar en cada push a `main`. La base es un PostgreSQL que crea Coolify en el mismo servidor.

### 1. DNS

En el panel de tu dominio, un registro **A** `asistencia` → IP del VPS (y `coolify` → la misma IP para el panel).

### 2. Base de datos

En Coolify: **+ New → Database → PostgreSQL 17**. Dejala **sin acceso público** y arrancala.
En su pantalla copiá la **Postgres URL (internal)**: algo como `postgres://postgres:CLAVE@abc123xyz:5432/postgres`.

En **Backups** programá uno diario (`0 4 * * *`) hacia un almacenamiento S3 (Cloudflare R2 o Backblaze B2 tienen
capa gratis; se cargan en **Storages**). Así los backups no quedan sólo en el mismo VPS.

### 3. Pasar los datos desde Neon (una sola vez)

Hacelo en un momento sin uso, porque lo que se cargue en la versión vieja después de copiar no pasa. Por SSH en el VPS:

```bash
# 1) Copia de Neon (pegá la cadena de Neon entre comillas)
docker run --rm postgres:17-alpine pg_dump "postgresql://...neon.tech/neondb?sslmode=require" --no-owner --no-acl -Fc > /root/neon.dump

# 2) Nombre del contenedor de la base de Coolify (el que empieza con el ID que muestra Coolify)
docker ps --format '{{.Names}}' | grep -v coolify

# 3) Restaurar en esa base (reemplazá NOMBRE por el del paso 2)
docker exec -i NOMBRE pg_restore -U postgres -d postgres --no-owner --no-acl --clean --if-exists < /root/neon.dump
```

Restaurá **antes** del primer despliegue de la app (paso 4): si la app arranca con la base vacía crea el usuario
`admin`, y `--clean` lo reemplaza igual, pero así es más limpio. Al terminar, borrá `/root/neon.dump`.

### 4. La aplicación

**+ New → Application** → elegí el repositorio de GitHub (si es privado, conectalo con la GitHub App de Coolify) y la rama `main`.

- **Build Pack:** `Dockerfile`. **Puerto:** `3000`.
- **Domains:** `https://asistencia.tudominio.com` (Coolify saca el certificado solo; la cámara del celular necesita HTTPS).
- **Health check:** ruta `/api/health`.
- **Variables de entorno:**

| Variable | Valor |
|---|---|
| `DATABASE_URL` | La URL **interna** de la base del paso 2 (sin SSL: la app lo detecta sola) |
| `JWT_SECRET` | Un texto largo y aleatorio (`openssl rand -base64 48`). Si usás el mismo que en Render, nadie tiene que volver a iniciar sesión |
| `ADMIN_PASSWORD` | Sólo se usa si la base está vacía |
| `EVENT_NAME` | `Mendotaku` |
| `SESSION_HOURS` | `24` |
| `OCR_URL`, `OCR_TOKEN` | Opcional: lectura de listas impresas (paso 6) |
| `ANTHROPIC_API_KEY` | Opcional: lectura con IA, también de listas manuscritas (pago) |

**Deploy.** En los logs tiene que aparecer `Asistencia lista … base de datos: Postgres`.

### 5. Después

- Probá entrar, ver invitados y escanear un QR desde el celular con la dirección nueva.
- Los **QR ya enviados siguen sirviendo**: el código lleva sólo el token (no la dirección), y los tokens pasan con
  la copia de la base. Lo que apunta a la dirección vieja es el **enlace personal** (`…onrender.com/i/…`): si los
  invitados lo usan para mostrar su QR, dejá Render andando hasta el evento o reenviá las invitaciones desde la app nueva.
- Cuando todo funcione, apagá el servicio de Render y, más adelante, el proyecto de Neon.

### 6. Opcional: lectura de listas impresas (OCR)

Es un servicio aparte, en su propio contenedor, que sólo usa la app por la red interna. Reservale 1 GB de memoria
(usa unos 450 MB). Con 2 CPU tarda alrededor de 10 segundos por hoja, y lee de a una por vez.

1. Generá una clave para que la app y el servicio se reconozcan: `openssl rand -hex 32`.
2. **+ New → Application**, el mismo repositorio y la rama `main`, en el **mismo servidor y destino** que la app:
   - **Build Pack:** `Dockerfile`. **Base Directory:** `/ocr`. **Dockerfile Location:** `/Dockerfile`.
   - **Ports Exposes:** `8000`.
   - **Domains:** vacío. Si Coolify completó uno solo, borralo: este servicio no tiene que verse desde internet.
   - **Network Aliases** (en *Network*): `mendotaku-ocr`. Es el nombre fijo con el que lo encuentra la app.
   - Si hay **health check**, la ruta es `/salud`.
   - Variable de entorno `OCR_TOKEN`: la clave del punto 1. Opcional: `OCR_HILOS` (2 si no se indica; poné 1 si el VPS tiene una sola CPU).
3. **Deploy.** En los logs tiene que aparecer `OCR listo en el puerto 8000`.
4. En la app principal agregá estas variables y tocá **Redeploy**:

| Variable | Valor |
|---|---|
| `OCR_URL` | `http://mendotaku-ocr:8000` |
| `OCR_TOKEN` | La misma clave del punto 1 |

Si la app avisa que "el servicio de lectura no responde", revisá que los dos estén en el mismo destino y que el alias sea igual al de `OCR_URL`.

Para probarlo en tu PC: `docker build -t mendotaku-ocr ocr` y
`docker run -p 127.0.0.1:8000:8000 -e OCR_TOKEN=una-clave-de-prueba mendotaku-ocr`, con `OCR_URL=http://localhost:8000` en el `.env`.

Usa [RapidOCR](https://github.com/RapidAI/RapidOCR) con los modelos de PaddleOCR. Los modelos van dentro de la imagen: no descarga nada al arrancar. Las estadísticas de uso que trae el motor están apagadas: el servicio no abre conexiones hacia afuera.
Está pensado para texto impreso; la letra manuscrita no la lee bien.

## Estructura

```
backend/
  server.js     arranque de Express, sirve el frontend
  db.js         conexión (Postgres o PGlite), esquema y datos iniciales
  auth.js       login, sesiones (JWT), verificación de permisos, auditoría
  api.js        endpoints: roles, usuarios, personal, turnos, asistencia, auditoría
  permisos.js   catálogo de permisos y roles iniciales
frontend/
  index.html, styles.css, app.js
render.yaml     despliegue en Render
ocr/            servicio aparte que lee listas impresas (Python, con su propio Dockerfile)
Dockerfile      imagen para Coolify u otro servidor con Docker
```
