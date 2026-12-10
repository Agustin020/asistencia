import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { TODOS, ROLES_INICIALES } from './permisos.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SCHEMA = `
-- Clientes: cada uno ve sólo sus datos (personal, horarios, eventos, invitados, usuarios).
CREATE TABLE IF NOT EXISTS clientes (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  nombre TEXT UNIQUE NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  sistema BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS rol_permisos (
  rol_id INT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permiso TEXT NOT NULL,
  PRIMARY KEY (rol_id, permiso)
);
CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  usuario TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  rol_id INT NOT NULL REFERENCES roles(id),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS personal (
  id SERIAL PRIMARY KEY,
  dni TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL,
  apellido TEXT NOT NULL,
  telefono TEXT NOT NULL DEFAULT '',
  observaciones TEXT NOT NULL DEFAULT '',
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS turnos (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  fecha TEXT NOT NULL,          -- YYYY-MM-DD (día en que arranca el turno)
  hora_inicio TEXT NOT NULL,    -- HH:MM
  hora_fin TEXT NOT NULL,       -- HH:MM (si es menor al inicio, termina al día siguiente)
  puesto TEXT NOT NULL DEFAULT '',
  tolerancia INT NOT NULL DEFAULT 10,
  color TEXT NOT NULL DEFAULT '#6366f1',
  creado TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS turnos_fecha_idx ON turnos(fecha);
-- Cada asignación es una fila de la planilla: quién debe presentarse en qué turno y cuándo marcó.
CREATE TABLE IF NOT EXISTS asignaciones (
  id SERIAL PRIMARY KEY,
  turno_id INT NOT NULL REFERENCES turnos(id) ON DELETE CASCADE,
  personal_id INT NOT NULL REFERENCES personal(id) ON DELETE CASCADE,
  puesto TEXT NOT NULL DEFAULT '',
  entrada TIMESTAMPTZ,
  salida TIMESTAMPTZ,
  entrada_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
  salida_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
  observaciones TEXT NOT NULL DEFAULT '',
  UNIQUE (turno_id, personal_id)
);
CREATE TABLE IF NOT EXISTS auditoria (
  id SERIAL PRIMARY KEY,
  usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
  accion TEXT NOT NULL,
  detalle TEXT NOT NULL DEFAULT '',
  fecha TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Configuración clave/valor (por ahora, sólo las migraciones aplicadas).
CREATE TABLE IF NOT EXISTS ajustes (
  clave TEXT PRIMARY KEY,
  valor TEXT NOT NULL DEFAULT ''
);
-- Tipos de entrada (General, VIP, Staff…). El invitado guarda el nombre; al renombrar un tipo se actualizan sus invitados.
CREATE TABLE IF NOT EXISTS tipos_entrada (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#64748b',
  orden INT NOT NULL DEFAULT 0
);
-- Eventos: cada uno tiene sus invitados, sus fechas de validez de los QR, sus puertas y su mensaje.
CREATE TABLE IF NOT EXISTS eventos (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  desde TIMESTAMPTZ,              -- desde cuándo valen los QR (vacío = sin límite)
  hasta TIMESTAMPTZ,
  lugar TEXT NOT NULL DEFAULT '',
  puertas TEXT NOT NULL DEFAULT 'Puerta principal', -- una por línea
  mensaje TEXT NOT NULL DEFAULT '',
  archivado BOOLEAN NOT NULL DEFAULT FALSE,
  creado TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Invitados con entrada QR. El token es aleatorio (128 bits) y es lo único que lleva el QR.
-- El DNI se repite entre eventos (la misma persona puede ir a varios), pero no dentro de uno.
CREATE TABLE IF NOT EXISTS invitados (
  id SERIAL PRIMARY KEY,
  evento_id INT REFERENCES eventos(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  apellido TEXT NOT NULL,
  dni TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'General',
  mesa TEXT NOT NULL DEFAULT '',
  acompanantes INT NOT NULL DEFAULT 0,
  email TEXT NOT NULL DEFAULT '',
  telefono TEXT NOT NULL DEFAULT '',
  observaciones TEXT NOT NULL DEFAULT '',
  token TEXT NOT NULL UNIQUE,
  anulado BOOLEAN NOT NULL DEFAULT FALSE,
  ingreso TIMESTAMPTZ,
  ingreso_puerta TEXT NOT NULL DEFAULT '',
  ingreso_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
  ingreso_offline BOOLEAN NOT NULL DEFAULT FALSE,
  creado TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Historial de cada lectura en la puerta, incluidas las rechazadas.
CREATE TABLE IF NOT EXISTS escaneos (
  id SERIAL PRIMARY KEY,
  evento_id INT REFERENCES eventos(id) ON DELETE CASCADE,
  invitado_id INT REFERENCES invitados(id) ON DELETE SET NULL,
  resultado TEXT NOT NULL,         -- valido | usado | invalido | anulado | fuera_horario | otro_evento | conflicto
  detalle TEXT NOT NULL DEFAULT '',
  codigo TEXT NOT NULL DEFAULT '', -- primeros caracteres de lo leído, para rastrear códigos inválidos
  puerta TEXT NOT NULL DEFAULT '',
  metodo TEXT NOT NULL DEFAULT '', -- camara | lector | manual
  offline BOOLEAN NOT NULL DEFAULT FALSE,
  usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
  local_id TEXT UNIQUE,            -- id generado en el celular, evita duplicar al re-sincronizar
  momento TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS escaneos_momento_idx ON escaneos(momento DESC);
-- Bases creadas antes de que existieran los eventos.
ALTER TABLE invitados ADD COLUMN IF NOT EXISTS evento_id INT REFERENCES eventos(id) ON DELETE CASCADE;
ALTER TABLE escaneos ADD COLUMN IF NOT EXISTS evento_id INT REFERENCES eventos(id) ON DELETE CASCADE;
-- En una lista simple el DNI es opcional: sólo se controla que no se repita cuando está cargado.
CREATE UNIQUE INDEX IF NOT EXISTS invitados_evento_dni_parcial_uq ON invitados(evento_id, dni) WHERE dni <> '';
-- Modo del evento: 'qr' (entradas con QR, tipos y escaneo) o 'simple' (lista para tildar en la puerta).
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS modo TEXT NOT NULL DEFAULT 'qr';
-- Etiquetas libres por invitado para agruparlos (Cena, Baile, Prensa, Intendente…). Opcionales.
ALTER TABLE invitados ADD COLUMN IF NOT EXISTS etiquetas JSONB NOT NULL DEFAULT '[]'::jsonb;
-- Lista de etiquetas de cada evento, en orden y con color: [{ "nombre": "Cena", "color": "#2563eb" }, …]
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS etiquetas JSONB NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS escaneos_evento_idx ON escaneos(evento_id);
-- Cliente de cada dato. Los usuarios sin cliente son administradores generales (ven todos).
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cliente_id INT REFERENCES clientes(id) ON DELETE CASCADE;
ALTER TABLE personal ADD COLUMN IF NOT EXISTS cliente_id INT REFERENCES clientes(id) ON DELETE CASCADE;
ALTER TABLE turnos ADD COLUMN IF NOT EXISTS cliente_id INT REFERENCES clientes(id) ON DELETE CASCADE;
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS cliente_id INT REFERENCES clientes(id) ON DELETE CASCADE;
ALTER TABLE tipos_entrada ADD COLUMN IF NOT EXISTS cliente_id INT REFERENCES clientes(id) ON DELETE CASCADE;
ALTER TABLE auditoria ADD COLUMN IF NOT EXISTS cliente_id INT REFERENCES clientes(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS personal_cliente_dni_uq ON personal(cliente_id, dni);
CREATE UNIQUE INDEX IF NOT EXISTS tipos_cliente_nombre_uq ON tipos_entrada(cliente_id, nombre);
CREATE INDEX IF NOT EXISTS turnos_cliente_idx ON turnos(cliente_id, fecha);
CREATE INDEX IF NOT EXISTS eventos_cliente_idx ON eventos(cliente_id);
CREATE INDEX IF NOT EXISTS auditoria_cliente_idx ON auditoria(cliente_id, id);
-- Usuarios limitados a algunos eventos de su cliente (sin filas = ven todos los eventos del cliente).
CREATE TABLE IF NOT EXISTS usuario_eventos (
  usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  evento_id INT NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
  PRIMARY KEY (usuario_id, evento_id)
);
`;

let impl;

// SSL sí para bases en internet (Neon) y no para las locales o internas de Docker/Coolify (host sin puntos, ej. "postgres-abc123").
// Se puede forzar con PGSSL=true/false o con ?sslmode= en la cadena.
function usarSsl(url) {
  if (process.env.PGSSL === 'false') return false;
  if (process.env.PGSSL === 'true') return true;
  try {
    const u = new URL(url);
    const modo = u.searchParams.get('sslmode');
    if (modo) return modo !== 'disable';
    const host = u.hostname.replace(/^\[|\]$/g, '');
    return !(host === 'localhost' || host === '127.0.0.1' || host === '::1' || !host.includes('.'));
  } catch {
    return true;
  }
}

export async function initDb() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const pool = new pg.Pool({
      connectionString: url,
      ssl: usarSsl(url) ? { rejectUnauthorized: false } : false,
      max: 5,
    });
    pool.on('error', (e) => console.error('Error en conexión inactiva de Postgres:', e.message));
    impl = {
      kind: 'Postgres',
      query: (sql, params) => pool.query(sql, params),
      exec: (sql) => pool.query(sql),
      async transaction(fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const r = await fn({ query: (s, p) => c.query(s, p) });
          await c.query('COMMIT');
          return r;
        } catch (e) {
          await c.query('ROLLBACK');
          throw e;
        } finally {
          c.release();
        }
      },
    };
  } else {
    // Sin DATABASE_URL: Postgres embebido (PGlite) guardado en ./data. Ideal para probar en la PC.
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = process.env.PGLITE_DIR || path.join(__dirname, '..', 'data', 'pglite');
    fs.mkdirSync(dir, { recursive: true });
    const db = new PGlite(dir);
    await db.waitReady;
    // Cerrar la base antes de salir (Ctrl+C): cortarla de golpe puede dejar ./data dañada.
    const cerrar = () => db.close().catch(() => {}).finally(() => process.exit(0));
    process.once('SIGINT', cerrar);
    process.once('SIGTERM', cerrar);
    impl = {
      kind: `PGlite local (${dir})`,
      query: (sql, params) => db.query(sql, params),
      exec: (sql) => db.exec(sql),
      transaction: (fn) => db.transaction((t) => fn({ query: (s, p) => t.query(s, p) })),
    };
  }
  await impl.exec(SCHEMA);
  await seed();
  return impl.kind;
}

export const query = async (sql, params = []) => (await impl.query(sql, params)).rows;
export const one = async (sql, params = []) => (await query(sql, params))[0] || null;
export const tx = (fn) =>
  impl.transaction((t) => fn({ query: async (s, p = []) => (await t.query(s, p)).rows }));

// Cambios de datos que se aplican una sola vez sobre bases ya existentes (por ejemplo, la de producción).
const MIGRACIONES = {
  // Las etiquetas que ya tenían los invitados pasan a la lista de su evento (en orden alfabético).
  async etiquetas_v1() {
    const PALETA = ['#2563eb', '#db2777', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#65a30d', '#c026d3', '#0d9488'];
    const filas = await query('SELECT evento_id, jsonb_array_elements_text(etiquetas) AS e FROM invitados');
    const porEvento = new Map();
    for (const f of filas) {
      const m = porEvento.get(f.evento_id) || new Map();
      if (!m.has(f.e.toLowerCase())) m.set(f.e.toLowerCase(), f.e);
      porEvento.set(f.evento_id, m);
    }
    for (const [id, m] of porEvento) {
      const lista = [...m.values()].sort((a, b) => a.localeCompare(b, 'es')).map((nombre, i) => ({ nombre, color: PALETA[i % PALETA.length] }));
      await query("UPDATE eventos SET etiquetas = $2::jsonb WHERE id = $1 AND etiquetas = '[]'::jsonb", [id, JSON.stringify(lista)]);
    }
  },
  async qr_v1() {
    const op = await one(
      `INSERT INTO roles (nombre, descripcion) VALUES ('Operador de puerta', 'Escanea los QR de los invitados en la puerta')
       ON CONFLICT (nombre) DO NOTHING RETURNING id`,
    );
    if (op) await query("INSERT INTO rol_permisos VALUES ($1, 'puerta.escanear') ON CONFLICT DO NOTHING", [op.id]);
    const jefe = await one("SELECT id FROM roles WHERE nombre = 'Jefe'");
    if (jefe) {
      for (const p of ['invitados.ver', 'invitados.gestionar', 'puerta.escanear']) {
        await query('INSERT INTO rol_permisos VALUES ($1, $2) ON CONFLICT DO NOTHING', [jefe.id, p]);
      }
    }
  },
  // Los tipos pasan de una lista de texto en Ajustes a su propia tabla (ABM).
  async tipos_v1() {
    const guardados = await one("SELECT valor FROM ajustes WHERE clave = 'tipos'");
    const enUso = (await query('SELECT DISTINCT tipo FROM invitados ORDER BY tipo')).map((f) => f.tipo);
    const desdeAjustes = (guardados?.valor ?? 'General\nVIP\nStaff').split(/\r?\n|,/).map((t) => t.trim()).filter(Boolean);
    const COLORES = { general: '#64748b', vip: '#d97706', staff: '#2563eb' };
    const PALETA = ['#16a34a', '#db2777', '#7c3aed', '#0891b2', '#dc2626', '#65a30d'];
    const nombres = [...new Set([...desdeAjustes, ...enUso])];
    for (const [i, nombre] of nombres.entries()) {
      const color = COLORES[nombre.toLowerCase()] || PALETA[i % PALETA.length];
      await query('INSERT INTO tipos_entrada (nombre, color, orden) VALUES ($1, $2, $3) ON CONFLICT (nombre) DO NOTHING', [nombre, color, i]);
    }
    await query("DELETE FROM ajustes WHERE clave = 'tipos'");
  },
  // Los invitados pasan a pertenecer a un evento. Los que ya existían quedan en uno creado con
  // las fechas, puertas y mensaje que estaban en Ajustes.
  async eventos_v1() {
    const a = Object.fromEntries((await query('SELECT clave, valor FROM ajustes')).map((f) => [f.clave, f.valor]));
    let ev = await one('SELECT id FROM eventos ORDER BY id LIMIT 1');
    if (!ev) {
      ev = await one(
        'INSERT INTO eventos (nombre, desde, hasta, puertas, mensaje) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [process.env.EVENT_NAME || 'Evento principal', a.qr_desde || null, a.qr_hasta || null, a.puertas || 'Puerta principal', a.mensaje || ''],
      );
    }
    await query('UPDATE invitados SET evento_id = $1 WHERE evento_id IS NULL', [ev.id]);
    await query(
      'UPDATE escaneos SET evento_id = COALESCE((SELECT i.evento_id FROM invitados i WHERE i.id = escaneos.invitado_id), $1) WHERE evento_id IS NULL',
      [ev.id],
    );
    await query('ALTER TABLE invitados DROP CONSTRAINT IF EXISTS invitados_dni_key');
    await query("DELETE FROM ajustes WHERE clave IN ('qr_desde', 'qr_hasta', 'puertas', 'mensaje')");
  },
  // Varios clientes: todo lo que existía pasa a un cliente inicial. Los administradores (rol de sistema)
  // quedan como administradores generales, sin cliente; el resto de los usuarios, en ese cliente.
  async clientes_v1() {
    let cli = await one('SELECT id FROM clientes ORDER BY id LIMIT 1');
    if (!cli) cli = await one('INSERT INTO clientes (nombre) VALUES ($1) RETURNING id', [process.env.EVENT_NAME || 'Cliente principal']);
    for (const tabla of ['personal', 'turnos', 'eventos', 'tipos_entrada', 'auditoria']) {
      await query(`UPDATE ${tabla} SET cliente_id = $1 WHERE cliente_id IS NULL`, [cli.id]);
    }
    await query('UPDATE usuarios SET cliente_id = $1 WHERE cliente_id IS NULL AND rol_id NOT IN (SELECT id FROM roles WHERE sistema)', [cli.id]);
    // El DNI y el nombre de tipo pasan a ser únicos dentro de cada cliente.
    await query('ALTER TABLE personal DROP CONSTRAINT IF EXISTS personal_dni_key');
    await query('ALTER TABLE tipos_entrada DROP CONSTRAINT IF EXISTS tipos_entrada_nombre_key');
  },
  // Listas simples: el índice de DNI único pasa a ignorar los DNI vacíos.
  async lista_simple_v1() {
    await query('DROP INDEX IF EXISTS invitados_evento_dni_uq');
  },
};

async function migraciones() {
  for (const [nombre, aplicar] of Object.entries(MIGRACIONES)) {
    const clave = `migracion_${nombre}`;
    if (await one('SELECT 1 FROM ajustes WHERE clave = $1', [clave])) continue;
    await aplicar();
    await query('INSERT INTO ajustes (clave, valor) VALUES ($1, $2)', [clave, new Date().toISOString()]);
  }
}

async function seed() {
  let admin = await one('SELECT id FROM roles WHERE sistema');
  if (!admin) {
    admin = await one(
      `INSERT INTO roles (nombre, descripcion, sistema) VALUES ('Administrador', 'Acceso total al sistema', TRUE) RETURNING id`,
    );
    for (const r of ROLES_INICIALES) {
      const rol = await one(
        'INSERT INTO roles (nombre, descripcion) VALUES ($1, $2) ON CONFLICT (nombre) DO NOTHING RETURNING id',
        [r.nombre, r.descripcion],
      );
      if (!rol) continue;
      for (const p of r.permisos) await query('INSERT INTO rol_permisos VALUES ($1, $2)', [rol.id, p]);
    }
  }
  // El rol de sistema siempre tiene todos los permisos (incluso los que se agreguen en el futuro).
  for (const p of TODOS) {
    await query('INSERT INTO rol_permisos VALUES ($1, $2) ON CONFLICT DO NOTHING', [admin.id, p]);
  }

  await migraciones();

  const { n } = await one('SELECT COUNT(*)::int AS n FROM usuarios');
  if (!n) {
    const usuario = (process.env.ADMIN_USER || 'admin').toLowerCase();
    const password = process.env.ADMIN_PASSWORD || 'admin123';
    await query('INSERT INTO usuarios (usuario, nombre, password_hash, rol_id) VALUES ($1, $2, $3, $4)', [
      usuario,
      'Administrador',
      await bcrypt.hash(password, 10),
      admin.id,
    ]);
    console.log(`Usuario inicial creado: "${usuario}"${process.env.ADMIN_PASSWORD ? '' : ' / contraseña "admin123" (¡cambiala!)'}`);
  }
}
