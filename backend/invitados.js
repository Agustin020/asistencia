import crypto from 'node:crypto';
import { Router } from 'express';
import { query, one, tx } from './db.js';
import { auth, can, log, clienteActual } from './auth.js';
import { leerConOCR, leerLista, lectorDisponible, ocrDisponible } from './lector.js';

const bad = (res, error, status = 400) => res.status(status).json({ error });
const txt = (s, max = 200) => String(s ?? '').trim().slice(0, max);
const soloDigitos = (s) => String(s ?? '').replace(/\D/g, '');
const nuevoToken = () => crypto.randomBytes(16).toString('base64url'); // 128 bits, 22 caracteres
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const nombreInv = (i) => `${i.apellido}, ${i.nombre} (DNI ${i.dni})`;
// El servidor corre en UTC; los textos que se guardan usan la hora del evento.
const ZONA = process.env.TZ_EVENTO || 'America/Argentina/Mendoza';
const fmtLocal = (d) =>
  new Date(d).toLocaleString('es-AR', { timeZone: ZONA, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const lista = (s) => String(s || '').split(/\r?\n|,/).map((x) => x.trim()).filter(Boolean);

const MENSAJE_DEF = '¡Hola {nombre}! Esta es tu entrada para {evento}. Mostrá el QR en la puerta: {enlace}';

// Tipos de entrada del cliente en el orden definido; el primero es el que se usa si no se indica uno.
const leerTipos = (c) => query('SELECT id, nombre, color, orden FROM tipos_entrada WHERE cliente_id = $1 ORDER BY orden, nombre', [c]);
const coloresTipos = async (c) => Object.fromEntries((await leerTipos(c)).map((t) => [t.nombre, t.color]));

// ───────────────────────── Eventos ─────────────────────────

const leerEvento = (id) => one('SELECT * FROM eventos WHERE id = $1', [Number(id) || 0]);

// Lo que el frontend necesita de un evento (el mensaje vacío se completa con el de siempre).
const eventoPublico = (e) =>
  e && {
    id: e.id,
    nombre: e.nombre,
    desde: e.desde,
    hasta: e.hasta,
    lugar: e.lugar,
    puertas: lista(e.puertas),
    mensaje: e.mensaje || MENSAJE_DEF,
    archivado: e.archivado,
    modo: e.modo === 'simple' ? 'simple' : 'qr',
    etiquetas: catalogoDe(e.etiquetas).map(({ nombre, color }) => ({ nombre, color })),
  };

const ventanaDe = (e) => ({ desde: e?.desde || null, hasta: e?.hasta || null });

function fueraDeVentana(e, momento) {
  if (e.desde && momento < new Date(e.desde)) return 'antes';
  if (e.hasta && momento > new Date(e.hasta)) return 'despues';
  return null;
}

// Un evento es accesible si es del cliente del request y, si el usuario está limitado a algunos eventos, es uno de ellos.
const eventoPermitido = (req, ev) => !!ev && ev.cliente_id === req.clienteId && (!req.user.eventos.length || req.user.eventos.includes(ev.id));

async function eventoAccesible(req, id) {
  const ev = await leerEvento(id);
  return eventoPermitido(req, ev) ? ev : null;
}

// Las rutas de invitados trabajan siempre sobre un evento: ?evento= en las consultas, evento_id en el cuerpo.
async function eventoPedido(req, res) {
  if (!clienteActual(req, res)) return null;
  const ev = await eventoAccesible(req, req.query.evento ?? req.body.evento_id);
  if (!ev) bad(res, 'Elegí un evento');
  return ev;
}

// Invitado por id, sólo si su evento es accesible.
async function invitadoAccesible(req, id) {
  const inv = await one('SELECT * FROM invitados WHERE id = $1', [Number(id) || 0]);
  return inv && (await eventoAccesible(req, inv.evento_id)) ? inv : null;
}

// ───────────────────────── Ingreso (núcleo del control en la puerta) ─────────────────────────

// Lo que se muestra en la puerta. Nunca incluye el token.
const publico = (i, colores = {}) =>
  i && {
    id: i.id,
    nombre: i.nombre,
    apellido: i.apellido,
    dni: i.dni,
    tipo: i.tipo,
    tipo_color: colores[i.tipo] || '#64748b',
    mesa: i.mesa,
    acompanantes: i.acompanantes,
    observaciones: i.observaciones,
    etiquetas: i.etiquetas || [],
  };

async function datosIngreso(inv) {
  if (!inv?.ingreso) return null;
  const u = inv.ingreso_por ? await one('SELECT nombre FROM usuarios WHERE id = $1', [inv.ingreso_por]) : null;
  return { momento: inv.ingreso, puerta: inv.ingreso_puerta, por: u?.nombre || '', offline: inv.ingreso_offline };
}

// El QR lleva sólo el token; si alguien escanea un enlace /i/<token>, también se acepta.
const extraerToken = (s) => {
  const t = String(s ?? '').trim().split('/').pop().split('?')[0];
  return /^[A-Za-z0-9_-]{16,64}$/.test(t) ? t : null;
};

/**
 * Valida y registra un ingreso en la puerta de un evento. La validación es siempre en el servidor y el
 * UPDATE es atómico: si dos puertas escanean el mismo QR a la vez, sólo una lo marca y la otra recibe "usado".
 * Una entrada de otro evento se rechaza. Con `offline`, `momento` es la hora en que se escaneó sin conexión
 * y un "usado" se registra como conflicto.
 */
async function registrarIngreso(req, { ev, token, id, codigo = '', puerta, metodo, momento = null, offline = false, localId = null }) {
  const cuando = momento ? new Date(momento) : new Date();
  let inv = token ? await one('SELECT * FROM invitados WHERE token = $1', [token]) : id ? await one('SELECT * FROM invitados WHERE id = $1', [id]) : null;

  let resultado;
  let detalle = '';
  const otro = inv && inv.evento_id !== ev.id ? await leerEvento(inv.evento_id) : null;
  if (otro && otro.cliente_id !== ev.cliente_id) inv = null; // de otro cliente: como si no existiera
  if (!inv) resultado = 'invalido';
  else if (otro) {
    resultado = 'otro_evento';
    detalle = `Es una entrada de “${otro.nombre}”`;
  } else if (inv.anulado) resultado = 'anulado';
  else if (fueraDeVentana(ev, cuando)) {
    resultado = 'fuera_horario';
    detalle = fueraDeVentana(ev, cuando) === 'antes' ? 'Todavía no está habilitado' : 'La entrada venció';
  } else {
    const marcado = await one(
      `UPDATE invitados SET ingreso = COALESCE($2::timestamptz, now()), ingreso_puerta = $3, ingreso_por = $4,
         ingreso_offline = $5, actualizado = now()
       WHERE id = $1 AND ingreso IS NULL AND NOT anulado RETURNING *`,
      [inv.id, momento ? cuando : null, puerta, req.user.id, offline],
    );
    if (marcado) {
      inv = marcado;
      resultado = 'valido';
    } else {
      inv = await one('SELECT * FROM invitados WHERE id = $1', [inv.id]);
      resultado = inv.anulado ? 'anulado' : offline ? 'conflicto' : 'usado';
      if (resultado === 'conflicto') {
        detalle = `Ya había ingresado el ${fmtLocal(inv.ingreso)} por ${inv.ingreso_puerta || '—'}; se volvió a escanear sin conexión`;
      }
    }
  }

  await query(
    `INSERT INTO escaneos (evento_id, invitado_id, resultado, detalle, codigo, puerta, metodo, offline, usuario_id, local_id, momento)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [ev.id, inv?.id ?? null, resultado, detalle, txt(codigo, 8), puerta, metodo, offline, req.user.id, localId, cuando],
  );
  // De otro evento no se muestran los datos de la persona: sólo el aviso.
  const visible = resultado === 'otro_evento' ? null : inv;
  return {
    resultado,
    detalle,
    invitado: publico(visible, visible ? await coloresTipos(ev.cliente_id) : {}),
    ingreso: await datosIngreso(visible),
    ventana: ventanaDe(ev),
  };
}

// ───────────────────────── Rutas públicas (enlace personal del invitado) ─────────────────────────

export const publicoRouter = Router();

publicoRouter.get('/invitacion/:token', async (req, res) => {
  const token = extraerToken(req.params.token);
  const inv = token ? await one('SELECT * FROM invitados WHERE token = $1', [token]) : null;
  if (!inv || inv.anulado) return bad(res, 'Esta invitación no es válida o fue anulada', 404);
  const ev = await leerEvento(inv.evento_id);
  res.set('Cache-Control', 'no-store');
  res.json({
    evento: ev?.nombre || process.env.EVENT_NAME || 'Mendotaku',
    lugar: ev?.lugar || '',
    nombre: inv.nombre,
    apellido: inv.apellido,
    tipo: inv.tipo,
    tipo_color: (await coloresTipos(ev?.cliente_id))[inv.tipo] || '#64748b',
    mesa: inv.mesa,
    acompanantes: inv.acompanantes,
    token: inv.token,
    usado: !!inv.ingreso,
    ventana: ventanaDe(ev),
  });
});

// ───────────────────────── Rutas internas ─────────────────────────

const r = Router();
// Se monta en /api junto al router de asistencia: sólo atiende sus rutas, el resto lo deja pasar sin autenticar dos veces.
r.use((req, res, next) =>
  /^\/(eventos|invitados|puerta|escaneos|ajustes|tipos)(\/|$)/.test(req.path) ? auth(req, res, next) : next('router'),
);
r.param('id', (req, res, next, v) => (/^\d{1,9}$/.test(v) ? next() : bad(res, 'ID inválido')));

const SEL_INV = `
  SELECT i.id, i.evento_id, i.nombre, i.apellido, i.dni, i.tipo, i.mesa, i.acompanantes, i.email, i.telefono, i.observaciones,
         i.anulado, i.ingreso, i.ingreso_puerta, i.ingreso_offline, i.creado, i.etiquetas, u.nombre AS ingreso_por
  FROM invitados i LEFT JOIN usuarios u ON u.id = i.ingreso_por`;

r.get('/ajustes', can('invitados.ver', 'puerta.escanear'), async (req, res) => {
  const c = clienteActual(req, res);
  if (!c) return;
  const tipos = await leerTipos(c);
  res.json({ tipos, tipos_lista: tipos.map((t) => t.nombre), mensaje_def: MENSAJE_DEF, lector_ia: lectorDisponible(), lector_ocr: ocrDisponible() });
});

// ───────── Eventos (ABM) ─────────

r.get('/eventos', can('invitados.ver', 'puerta.escanear'), async (req, res) => {
  const c = clienteActual(req, res);
  if (!c) return;
  const filas = await query(
    `
    SELECT e.*,
           COUNT(i.id)::int AS total,
           COUNT(i.id) FILTER (WHERE NOT i.anulado)::int AS activos,
           COUNT(i.id) FILTER (WHERE i.ingreso IS NOT NULL)::int AS ingresaron,
           COALESCE(SUM(1 + i.acompanantes) FILTER (WHERE NOT i.anulado), 0)::int AS personas
    FROM eventos e LEFT JOIN invitados i ON i.evento_id = e.id
    WHERE e.cliente_id = $1
    GROUP BY e.id
    ORDER BY e.archivado, COALESCE(e.desde, e.creado) DESC`,
    [c],
  );
  res.json(filas.filter((e) => eventoPermitido(req, e)).map((e) => ({ ...eventoPublico(e), total: e.total, activos: e.activos, ingresaron: e.ingresaron, personas: e.personas })));
});

function datosEvento(b) {
  const fecha = (v) => (v ? (Number.isNaN(Date.parse(v)) ? undefined : new Date(v).toISOString()) : null);
  const e = {
    nombre: txt(b.nombre, 80),
    desde: fecha(b.desde),
    hasta: fecha(b.hasta),
    lugar: txt(b.lugar, 120),
    puertas: lista(b.puertas).map((p) => p.slice(0, 60)).join('\n') || 'Puerta principal',
    mensaje: txt(b.mensaje, 600),
    modo: b.modo === 'simple' ? 'simple' : 'qr',
    etiquetas: catalogoDe(b.etiquetas),
  };
  if (!e.nombre) return { error: 'El nombre del evento es obligatorio' };
  if (e.desde === undefined || e.hasta === undefined) return { error: 'Fecha inválida' };
  if (e.desde && e.hasta && e.hasta < e.desde) return { error: 'El “hasta” no puede ser anterior al “desde”' };
  if (e.mensaje === MENSAJE_DEF) e.mensaje = '';
  return { e };
}

r.post('/eventos', can('invitados.gestionar'), async (req, res) => {
  const c = clienteActual(req, res);
  if (!c) return;
  if (req.user.eventos.length) return bad(res, 'Tu usuario está limitado a algunos eventos: no puede crear eventos nuevos', 403);
  const { e, error } = datosEvento(req.body);
  if (error) return bad(res, error);
  const row = await one(
    'INSERT INTO eventos (cliente_id, nombre, desde, hasta, lugar, puertas, mensaje, modo, etiquetas) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING *',
    [c, e.nombre, e.desde, e.hasta, e.lugar, e.puertas, e.mensaje, e.modo, JSON.stringify(e.etiquetas.map(({ nombre, color }) => ({ nombre, color })))],
  );
  await log(req, 'evento.crear', e.nombre);
  res.status(201).json(eventoPublico(row));
});

r.put('/eventos/:id', can('invitados.gestionar'), async (req, res) => {
  const previo = await eventoAccesible(req, req.params.id);
  if (!previo) return bad(res, 'Evento inexistente', 404);
  const { e, error } = datosEvento(req.body);
  if (error) return bad(res, error);
  // Sin `etiquetas` en el pedido (una versión vieja de la app) se conserva la lista.
  const conEtiquetas = Array.isArray(req.body.etiquetas);
  const lista = conEtiquetas ? e.etiquetas : catalogoDe(previo.etiquetas);
  const { row, cambios } = await tx(async (t) => {
    const [row] = await t.query(
      'UPDATE eventos SET nombre = $1, desde = $2, hasta = $3, lugar = $4, puertas = $5, mensaje = $6, modo = $7, etiquetas = $8::jsonb WHERE id = $9 RETURNING *',
      [e.nombre, e.desde, e.hasta, e.lugar, e.puertas, e.mensaje, e.modo, JSON.stringify(lista.map(({ nombre, color }) => ({ nombre, color }))), previo.id],
    );
    if (!conEtiquetas) return { row, cambios: 0 };
    // Cada etiqueta anterior: renombrada (por `antes`), igual (por nombre) o borrada (se quita de los invitados).
    const destino = new Map();
    for (const v of catalogoDe(previo.etiquetas)) {
      const lo = v.nombre.toLowerCase();
      const item = lista.find((n) => n.antes && n.antes.toLowerCase() === lo) || lista.find((n) => n.nombre.toLowerCase() === lo);
      destino.set(lo, item ? item.nombre : null);
    }
    let cambios = 0;
    for (const i of await t.query("SELECT id, etiquetas FROM invitados WHERE evento_id = $1 AND etiquetas <> '[]'::jsonb", [previo.id])) {
      const antes = i.etiquetas || [];
      const despues = etiquetasDe(antes.map((x) => (destino.has(x.toLowerCase()) ? destino.get(x.toLowerCase()) : x)).filter(Boolean));
      if (JSON.stringify(antes) === JSON.stringify(despues)) continue;
      await t.query('UPDATE invitados SET etiquetas = $2::jsonb, actualizado = now() WHERE id = $1', [i.id, JSON.stringify(despues)]);
      cambios++;
    }
    return { row, cambios };
  });
  await log(req, 'evento.editar', `${e.nombre}${cambios ? ` (etiquetas actualizadas en ${cambios} invitados)` : ''}`);
  res.json(eventoPublico(row));
});

// Archivado: deja de ofrecerse en la puerta, pero conserva invitados e historial para consultar o exportar.
r.post('/eventos/:id/archivar', can('invitados.gestionar'), async (req, res) => {
  if (!(await eventoAccesible(req, req.params.id))) return bad(res, 'Evento inexistente', 404);
  const archivar = req.body.archivar !== false;
  const row = await one('UPDATE eventos SET archivado = $2 WHERE id = $1 RETURNING *', [req.params.id, archivar]);
  if (!row) return bad(res, 'Evento inexistente', 404);
  await log(req, archivar ? 'evento.archivar' : 'evento.desarchivar', row.nombre);
  res.json(eventoPublico(row));
});

// Trae invitados de otro evento (por ejemplo, la misma lista para el segundo día). Cada copia tiene su propio QR.
r.post('/eventos/:id/copiar', can('invitados.gestionar'), async (req, res) => {
  const destino = await eventoAccesible(req, req.params.id);
  const origen = await eventoAccesible(req, req.body.desde_id);
  if (!destino || !origen) return bad(res, 'Evento inexistente', 404);
  if (origen.id === destino.id) return bad(res, 'Elegí otro evento como origen');
  const resultado = await tx(async (t) => {
    // Sin DNI se compara por nombre y apellido.
    const clave = (i) => i.dni || `${i.nombre}|${i.apellido}`.toLowerCase();
    const yaEstan = new Set((await t.query('SELECT dni, nombre, apellido FROM invitados WHERE evento_id = $1', [destino.id])).map(clave));
    const fuente = await t.query('SELECT * FROM invitados WHERE evento_id = $1 AND NOT anulado ORDER BY apellido, nombre', [origen.id]);
    const colores = Object.fromEntries(catalogoDe(origen.etiquetas).map((c) => [c.nombre, c.color]));
    const usadas = etiquetasDe(fuente.filter((i) => !yaEstan.has(clave(i))).flatMap((i) => i.etiquetas || []));
    const orden = catalogoDe(origen.etiquetas).map((c) => c.nombre).filter((n) => usadas.includes(n));
    const cat = await asegurarCatalogo(destino.id, [...orden, ...usadas.filter((n) => !orden.includes(n))], { q: t.query, colores });
    let copiados = 0;
    for (const i of fuente) {
      if (yaEstan.has(clave(i))) continue;
      await t.query(
        `INSERT INTO invitados (evento_id, nombre, apellido, dni, tipo, mesa, acompanantes, email, telefono, observaciones, token, etiquetas)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
        [destino.id, i.nombre, i.apellido, i.dni, i.tipo, i.mesa, i.acompanantes, i.email, i.telefono, i.observaciones, nuevoToken(), JSON.stringify(cat.unificar(i.etiquetas || []))],
      );
      copiados++;
    }
    return { copiados, salteados: fuente.length - copiados };
  });
  await log(req, 'evento.copiar_invitados', `${resultado.copiados} de ${origen.nombre} a ${destino.nombre}`);
  res.json(resultado);
});

// Eliminar un evento borra sus invitados y su historial (privacidad al terminar). Con invitados, se confirma con el nombre.
r.delete('/eventos/:id', can('invitados.gestionar'), async (req, res) => {
  const ev = await eventoAccesible(req, req.params.id);
  if (!ev) return bad(res, 'Evento inexistente', 404);
  const { n } = await one('SELECT COUNT(*)::int AS n FROM invitados WHERE evento_id = $1', [ev.id]);
  if (n && txt(req.body.confirmar).toLowerCase() !== ev.nombre.trim().toLowerCase()) {
    return bad(res, `Escribí el nombre del evento (“${ev.nombre}”) para confirmar`);
  }
  await query('DELETE FROM eventos WHERE id = $1', [ev.id]);
  await log(req, 'evento.eliminar', `${ev.nombre}: ${n} invitados y su historial`);
  res.json({ borrados: n });
});

// ───────── Invitados ─────────

// Liviano: el panel lo consulta seguido y sólo baja la lista completa si cambió la firma.
r.get('/invitados/resumen', can('invitados.ver'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  res.json(
    await one(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE NOT anulado)::int AS activos,
              COUNT(*) FILTER (WHERE ingreso IS NOT NULL)::int AS ingresaron,
              COUNT(*) FILTER (WHERE ingreso IS NULL AND NOT anulado)::int AS pendientes,
              COUNT(*) FILTER (WHERE anulado)::int AS anulados,
              COALESCE(SUM(1 + acompanantes) FILTER (WHERE NOT anulado), 0)::int AS personas,
              COALESCE(SUM(1 + acompanantes) FILTER (WHERE ingreso IS NOT NULL), 0)::int AS personas_ingresaron,
              COALESCE(MAX(actualizado)::text, '') || ':' || COUNT(*) AS firma
       FROM invitados WHERE evento_id = $1`,
      [ev.id],
    ),
  );
});

r.get('/invitados', can('invitados.ver'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  res.json(await query(`${SEL_INV} WHERE i.evento_id = $1 ORDER BY i.apellido, i.nombre`, [ev.id]));
});

r.get('/invitados/:id/qr', can('invitados.gestionar'), async (req, res) => {
  const inv = await invitadoAccesible(req, req.params.id);
  if (!inv) return bad(res, 'Invitado inexistente', 404);
  const ev = await leerEvento(inv.evento_id);
  const { id, evento_id, token, nombre, apellido, telefono, email, tipo, mesa, acompanantes, dni, anulado, etiquetas } = inv;
  res.json({
    ...{ id, evento_id, token, nombre, apellido, telefono, email, tipo, mesa, acompanantes, dni, anulado, etiquetas },
    tipo_color: (await coloresTipos(ev.cliente_id))[inv.tipo] || '#64748b',
    evento: eventoPublico(ev),
  });
});

// Para el PDF masivo de entradas: tokens de los invitados pedidos (o de todos los activos del evento).
r.post('/invitados/qr-lote', can('invitados.gestionar'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  const ids = new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger));
  const filas = await query(
    `SELECT i.id, i.token, i.nombre, i.apellido, i.dni, i.tipo, i.mesa, i.acompanantes, COALESCE(t.color, '#64748b') AS tipo_color
     FROM invitados i LEFT JOIN tipos_entrada t ON t.nombre = i.tipo AND t.cliente_id = $2
     WHERE i.evento_id = $1 AND NOT i.anulado ORDER BY i.apellido, i.nombre`,
    [ev.id, ev.cliente_id],
  );
  res.json(ids.size ? filas.filter((f) => ids.has(f.id)) : filas);
});

// Etiquetas: texto libre, hasta 10 por invitado, sin repetir (sin importar mayúsculas). Acepta lista o texto separado por comas.
function etiquetasDe(v) {
  const partes = Array.isArray(v) ? v : String(v ?? '').split(/[,;|\n]/);
  const unicas = new Map();
  for (const p of partes) {
    const t = String(p ?? '').replace(/^\s*#/, '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (t && !unicas.has(t.toLowerCase())) unicas.set(t.toLowerCase(), t);
  }
  return [...unicas.values()].slice(0, 10);
}

// Lista de etiquetas del evento: [{ nombre, color }] en el orden elegido, sin repetir (sin importar mayúsculas).
// Al editar, cada una puede traer `antes` (su nombre anterior) para renombrarla en los invitados.
const PALETA_ETQ = ['#2563eb', '#db2777', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#65a30d', '#c026d3', '#0d9488'];
const colorValido = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? String(c).toLowerCase() : null);
function catalogoDe(v) {
  const salida = [];
  const vistos = new Set();
  for (const x of Array.isArray(v) ? v : []) {
    const [nombre] = etiquetasDe([typeof x === 'string' ? x : x?.nombre]);
    if (!nombre || vistos.has(nombre.toLowerCase())) continue;
    vistos.add(nombre.toLowerCase());
    const antes = typeof x === 'object' && x?.antes ? txt(x.antes, 30) : '';
    salida.push({ nombre, color: colorValido(x?.color) || PALETA_ETQ[salida.length % PALETA_ETQ.length], ...(antes ? { antes } : {}) });
  }
  return salida.slice(0, 40);
}

// Las etiquetas que no están en la lista del evento se agregan al final (salvo con guardar = false, para la vista previa).
// Devuelve las nuevas y una función que escribe cada etiqueta como figura en la lista ("cena" → "Cena").
async function asegurarCatalogo(eventoId, nombres, { q = query, guardar = true, colores = {} } = {}) {
  const [fila] = await q('SELECT etiquetas FROM eventos WHERE id = $1', [eventoId]);
  const actual = catalogoDe(fila?.etiquetas);
  const mapa = new Map(actual.map((c) => [c.nombre.toLowerCase(), c.nombre]));
  const nuevas = [];
  for (const n of nombres) {
    if (mapa.has(n.toLowerCase())) continue;
    mapa.set(n.toLowerCase(), n);
    nuevas.push(n);
  }
  if (guardar && nuevas.length) {
    const agregar = nuevas.map((nombre, k) => ({ nombre, color: colorValido(colores[nombre]) || PALETA_ETQ[(actual.length + k) % PALETA_ETQ.length] }));
    // Se suman con || para no pisar las que otro usuario haya agregado al mismo tiempo (los repetidos los descarta catalogoDe).
    await q('UPDATE eventos SET etiquetas = etiquetas || $2::jsonb WHERE id = $1', [eventoId, JSON.stringify(agregar)]);
  }
  return { nuevas, unificar: (lista) => etiquetasDe(lista.map((t) => mapa.get(t.toLowerCase()) || t)) };
}

// En un evento de lista simple sólo el nombre es obligatorio (apellido y DNI, si vienen, se validan igual).
function datosInvitado(b, tipos, simple = false) {
  const i = {
    nombre: txt(b.nombre, 60),
    apellido: txt(b.apellido, 60),
    dni: soloDigitos(b.dni),
    tipo: txt(b.tipo, 40) || tipos[0] || 'General',
    mesa: txt(b.mesa, 40),
    acompanantes: Math.max(0, Math.min(50, parseInt(b.acompanantes, 10) || 0)),
    email: txt(b.email, 120),
    telefono: txt(b.telefono, 40),
    observaciones: txt(b.observaciones, 300),
    etiquetas: etiquetasDe(b.etiquetas),
  };
  if (!i.nombre || (!simple && !i.apellido)) return { error: simple ? 'El nombre es obligatorio' : 'Nombre y apellido son obligatorios' };
  if ((!simple || i.dni) && (i.dni.length < 6 || i.dni.length > 9)) return { error: 'DNI inválido (6 a 9 dígitos)' };
  if (i.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(i.email)) return { error: 'Email inválido' };
  // El tipo tiene que existir en el ABM (sin importar mayúsculas); se guarda con el nombre exacto del ABM.
  const igual = tipos.find((t) => t.toLowerCase() === i.tipo.toLowerCase());
  if (!igual) return { error: `El tipo de entrada "${i.tipo}" no existe (tipos: ${tipos.join(', ')})` };
  i.tipo = igual;
  return { i };
}

const quien = (i) => (i.apellido ? `${i.apellido}, ${i.nombre}` : i.nombre);
const dniOcupado = async (eventoId, dni, exceptoId = 0) =>
  dni &&
  one('SELECT apellido, nombre FROM invitados WHERE evento_id = $1 AND dni = $2 AND id <> $3', [eventoId, dni, exceptoId]);

r.post('/invitados', can('invitados.gestionar'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  const { i, error } = datosInvitado(req.body, (await leerTipos(ev.cliente_id)).map((t) => t.nombre), ev.modo === 'simple');
  if (error) return bad(res, error);
  const otro = await dniOcupado(ev.id, i.dni);
  if (otro) return bad(res, `En este evento ya está ${quien(otro)} con el DNI ${i.dni}`, 409);
  i.etiquetas = (await asegurarCatalogo(ev.id, i.etiquetas)).unificar(i.etiquetas);
  const row = await one(
    `INSERT INTO invitados (evento_id, nombre, apellido, dni, tipo, mesa, acompanantes, email, telefono, observaciones, token, etiquetas)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb) RETURNING id`,
    [ev.id, i.nombre, i.apellido, i.dni, i.tipo, i.mesa, i.acompanantes, i.email, i.telefono, i.observaciones, nuevoToken(), JSON.stringify(i.etiquetas)],
  );
  await log(req, 'invitado.crear', `${nombreInv(i)} – ${ev.nombre}`);
  res.status(201).json(row);
});

// Edición; con evento_id distinto, mueve al invitado a otro evento (si todavía no ingresó).
r.put('/invitados/:id', can('invitados.gestionar'), async (req, res) => {
  const actual = await invitadoAccesible(req, req.params.id);
  if (!actual) return bad(res, 'Invitado inexistente', 404);
  let destino = await leerEvento(actual.evento_id);
  if (req.body.evento_id && Number(req.body.evento_id) !== actual.evento_id) {
    destino = await eventoAccesible(req, req.body.evento_id);
    if (!destino) return bad(res, 'Evento inexistente', 404);
    if (actual.ingreso) return bad(res, 'Ya ingresó a su evento: no se puede mover a otro');
  }
  const eventoId = destino.id;
  const { i, error } = datosInvitado(req.body, (await leerTipos(req.clienteId)).map((t) => t.nombre), destino.modo === 'simple');
  if (error) return bad(res, error);
  const otro = await dniOcupado(eventoId, i.dni, actual.id);
  if (otro) return bad(res, `En ese evento ya está ${quien(otro)} con el DNI ${i.dni}`, 409);
  // Si el formulario no manda etiquetas (por ejemplo, una versión vieja de la app), se conservan las que tenía.
  const etqs = 'etiquetas' in req.body ? i.etiquetas : actual.etiquetas || [];
  i.etiquetas = (await asegurarCatalogo(eventoId, etqs)).unificar(etqs);
  await query(
    `UPDATE invitados SET evento_id = $1, nombre = $2, apellido = $3, dni = $4, tipo = $5, mesa = $6, acompanantes = $7,
       email = $8, telefono = $9, observaciones = $10, etiquetas = $11::jsonb, actualizado = now() WHERE id = $12`,
    [eventoId, i.nombre, i.apellido, i.dni, i.tipo, i.mesa, i.acompanantes, i.email, i.telefono, i.observaciones, JSON.stringify(i.etiquetas), actual.id],
  );
  const movido = eventoId !== actual.evento_id ? ` (movido a ${(await leerEvento(eventoId)).nombre})` : '';
  await log(req, 'invitado.editar', nombreInv(i) + movido);
  res.json({ ok: true, movido: !!movido });
});

// Etiquetado masivo: agrega y/o quita etiquetas a varios invitados del evento a la vez.
r.post('/invitados/etiquetar', can('invitados.gestionar'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  const ids = new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger));
  const pedidas = etiquetasDe(req.body.agregar);
  const quitar = new Set(etiquetasDe(req.body.quitar).map((t) => t.toLowerCase()));
  if (!ids.size || (!pedidas.length && !quitar.size)) return bad(res, 'Elegí invitados y al menos una etiqueta');
  const agregar = (await asegurarCatalogo(ev.id, pedidas)).unificar(pedidas);
  const filas = (await query('SELECT id, etiquetas FROM invitados WHERE evento_id = $1', [ev.id])).filter((f) => ids.has(f.id));
  let cambiados = 0;
  await tx(async (t) => {
    for (const f of filas) {
      const antes = f.etiquetas || [];
      const despues = etiquetasDe([...antes.filter((x) => !quitar.has(x.toLowerCase())), ...agregar]);
      if (JSON.stringify(antes) === JSON.stringify(despues)) continue;
      await t.query('UPDATE invitados SET etiquetas = $2::jsonb, actualizado = now() WHERE id = $1', [f.id, JSON.stringify(despues)]);
      cambiados++;
    }
  });
  await log(req, 'invitados.etiquetar', `${ev.nombre}: ${cambiados} invitados${agregar.length ? ` +${agregar.join(', ')}` : ''}${quitar.size ? ` −${[...quitar].join(', ')}` : ''}`);
  res.json({ cambiados });
});

// Baja: anula la entrada (el QR deja de servir) pero conserva el historial. También permite reactivar.
r.post('/invitados/:id/anular', can('invitados.gestionar'), async (req, res) => {
  if (!(await invitadoAccesible(req, req.params.id))) return bad(res, 'Invitado inexistente', 404);
  const anular = req.body.anular !== false;
  const row = await one('UPDATE invitados SET anulado = $2, actualizado = now() WHERE id = $1 RETURNING *', [req.params.id, anular]);
  if (!row) return bad(res, 'Invitado inexistente', 404);
  await log(req, anular ? 'invitado.anular' : 'invitado.reactivar', nombreInv(row));
  res.json({ ok: true });
});

r.post('/invitados/:id/regenerar', can('invitados.gestionar'), async (req, res) => {
  if (!(await invitadoAccesible(req, req.params.id))) return bad(res, 'Invitado inexistente', 404);
  const row = await one('UPDATE invitados SET token = $2, actualizado = now() WHERE id = $1 RETURNING *', [req.params.id, nuevoToken()]);
  if (!row) return bad(res, 'Invitado inexistente', 404);
  await log(req, 'invitado.regenerar_qr', `${nombreInv(row)}: el QR anterior quedó inválido`);
  res.json({ ok: true });
});

r.post('/invitados/:id/revertir', can('invitados.gestionar'), async (req, res) => {
  if (!(await invitadoAccesible(req, req.params.id))) return bad(res, 'Invitado inexistente', 404);
  const row = await one(
    `UPDATE invitados SET ingreso = NULL, ingreso_puerta = '', ingreso_por = NULL, ingreso_offline = FALSE, actualizado = now()
     WHERE id = $1 RETURNING *`,
    [req.params.id],
  );
  if (!row) return bad(res, 'Invitado inexistente', 404);
  await log(req, 'invitado.revertir_ingreso', nombreInv(row));
  res.json({ ok: true });
});

r.delete('/invitados/:id', can('invitados.gestionar'), async (req, res) => {
  const row = await invitadoAccesible(req, req.params.id);
  if (!row) return bad(res, 'Invitado inexistente', 404);
  if (row.ingreso) return bad(res, 'Ya ingresó: anulalo en lugar de eliminarlo para conservar el registro');
  await query('DELETE FROM invitados WHERE id = $1', [row.id]);
  await log(req, 'invitado.eliminar', nombreInv(row));
  res.json({ ok: true });
});

// Lee una lista con IA (foto, PDF o texto) y devuelve las filas para revisar. No guarda nada.
r.post('/invitados/leer', can('invitados.gestionar'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  try {
    if (req.body.con === 'ocr') {
      const paginas = await leerConOCR(req.body.archivo);
      await log(req, 'invitados.leer', `${ev.nombre}: ${paginas.length === 1 ? '1 hoja leída' : `${paginas.length} hojas leídas`} con OCR`);
      return res.json({ paginas });
    }
    const invitados = await leerLista({ archivo: req.body.archivo, texto: req.body.texto }, ev.cliente_id);
    await log(req, 'invitados.leer', `${ev.nombre}: ${invitados.length} leídos con IA de ${req.body.archivo ? 'una foto o PDF' : 'un texto'}`);
    res.json({ invitados });
  } catch (e) {
    if (!e.aviso) throw e;
    bad(res, e.message, e.status);
  }
});

// Importación masiva al evento elegido: el navegador lee el Excel/CSV y manda las filas ya separadas en columnas.
// Valida obligatorios y duplicados (contra el evento y dentro del mismo archivo). Con `probar`, no guarda nada.
r.post('/invitados/importar', can('invitados.gestionar'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  const filas = (Array.isArray(req.body.filas) ? req.body.filas : []).slice(0, 5000);
  const probar = req.body.probar === true;
  const tipos = (await leerTipos(ev.cliente_id)).map((t) => t.nombre);
  const existentes = new Set((await query('SELECT dni FROM invitados WHERE evento_id = $1', [ev.id])).map((f) => f.dni));
  const vistos = new Set();
  const validos = [];
  const errores = [];
  const duplicados = [];
  filas.forEach((f, n) => {
    const linea = Number(f._linea) || n + 2;
    const { i, error } = datosInvitado(f, tipos, ev.modo === 'simple');
    if (error) return errores.push(`Fila ${linea}: ${error}`);
    if (i.dni && existentes.has(i.dni)) return duplicados.push(`Fila ${linea}: DNI ${i.dni} (${i.apellido}, ${i.nombre}) ya está en este evento`);
    if (i.dni && vistos.has(i.dni)) return duplicados.push(`Fila ${linea}: DNI ${i.dni} repetido en esta lista`);
    if (i.dni) vistos.add(i.dni);
    validos.push(i);
  });
  const todas = etiquetasDe(validos.flatMap((i) => i.etiquetas));
  const cat = await asegurarCatalogo(ev.id, todas, { guardar: !probar && validos.length > 0 });
  if (!probar && validos.length) {
    await tx(async (t) => {
      for (const i of validos) {
        await t.query(
          `INSERT INTO invitados (evento_id, nombre, apellido, dni, tipo, mesa, acompanantes, email, telefono, observaciones, token, etiquetas)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)`,
          [ev.id, i.nombre, i.apellido, i.dni, i.tipo, i.mesa, i.acompanantes, i.email, i.telefono, i.observaciones, nuevoToken(), JSON.stringify(cat.unificar(i.etiquetas))],
        );
      }
    });
    await log(req, 'invitados.importar', `${ev.nombre}: ${validos.length} nuevos, ${duplicados.length} duplicados, ${errores.length} con error`);
  }
  res.json({ validos: validos.length, importados: probar ? 0 : validos.length, errores, duplicados, etiquetas_nuevas: cat.nuevas });
});

// ───────── Tipos de entrada (ABM de cada cliente, comunes a todos sus eventos) ─────────

// Invitados de los eventos del cliente (para contar y renombrar tipos sin tocar otros clientes).
const INV_DEL_CLIENTE = 'evento_id IN (SELECT id FROM eventos WHERE cliente_id = $CLI)';

r.get('/tipos', can('invitados.ver'), async (req, res) => {
  const c = clienteActual(req, res);
  if (!c) return;
  res.json(
    await query(
      `SELECT t.id, t.nombre, t.color, t.orden,
              COUNT(i.id)::int AS total,
              COUNT(i.id) FILTER (WHERE i.ingreso IS NOT NULL)::int AS ingresaron,
              COUNT(i.id) FILTER (WHERE i.ingreso IS NULL AND NOT i.anulado)::int AS pendientes,
              COUNT(i.id) FILTER (WHERE i.anulado)::int AS anulados
       FROM tipos_entrada t LEFT JOIN invitados i ON i.tipo = t.nombre AND i.${INV_DEL_CLIENTE.replace('$CLI', '$1')}
       WHERE t.cliente_id = $1
       GROUP BY t.id ORDER BY t.orden, t.nombre`,
      [c],
    ),
  );
});

const tipoDe = (id, c) => one('SELECT * FROM tipos_entrada WHERE id = $1 AND cliente_id = $2', [Number(id) || 0, c]);

function datosTipo(b) {
  const t = {
    nombre: txt(b.nombre, 40).replace(/[,\n]/g, ' ').trim(),
    color: /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#64748b',
    orden: Math.max(0, Math.min(999, parseInt(b.orden, 10) || 0)),
  };
  if (!t.nombre) return { error: 'El nombre del tipo es obligatorio' };
  return { t };
}

// Evita "VIP" y "vip" como tipos distintos dentro del cliente.
const nombreTipoOcupado = async (c, nombre, exceptoId = 0) =>
  !!(await one('SELECT 1 FROM tipos_entrada WHERE cliente_id = $1 AND lower(nombre) = lower($2) AND id <> $3', [c, nombre, exceptoId]));

r.post('/tipos', can('invitados.gestionar'), async (req, res) => {
  const c = clienteActual(req, res);
  if (!c) return;
  const { t, error } = datosTipo(req.body);
  if (error) return bad(res, error);
  if (await nombreTipoOcupado(c, t.nombre)) return bad(res, `Ya existe el tipo "${t.nombre}"`, 409);
  const row = await one('INSERT INTO tipos_entrada (cliente_id, nombre, color, orden) VALUES ($1, $2, $3, $4) RETURNING *', [
    c,
    t.nombre,
    t.color,
    t.orden,
  ]);
  await log(req, 'tipo_entrada.crear', t.nombre);
  res.status(201).json(row);
});

// Al renombrar, los invitados de ese tipo pasan al nombre nuevo en la misma transacción.
r.put('/tipos/:id', can('invitados.gestionar'), async (req, res) => {
  const c = clienteActual(req, res);
  if (!c) return;
  const actual = await tipoDe(req.params.id, c);
  if (!actual) return bad(res, 'Tipo inexistente', 404);
  const { t, error } = datosTipo(req.body);
  if (error) return bad(res, error);
  if (await nombreTipoOcupado(c, t.nombre, actual.id)) return bad(res, `Ya existe el tipo "${t.nombre}"`, 409);
  const movidos = await tx(async (q) => {
    await q.query('UPDATE tipos_entrada SET nombre = $1, color = $2, orden = $3 WHERE id = $4', [t.nombre, t.color, t.orden, actual.id]);
    if (t.nombre === actual.nombre) return 0;
    return (
      await q.query(`UPDATE invitados SET tipo = $1, actualizado = now() WHERE tipo = $2 AND ${INV_DEL_CLIENTE.replace('$CLI', '$3')} RETURNING id`, [
        t.nombre,
        actual.nombre,
        c,
      ])
    ).length;
  });
  await log(req, 'tipo_entrada.editar', t.nombre === actual.nombre ? t.nombre : `${actual.nombre} → ${t.nombre} (${movidos} invitados actualizados)`);
  res.json({ ok: true, movidos });
});

// Pasa todos los invitados de un tipo a otro (por ejemplo, antes de eliminarlo).
r.post('/tipos/:id/reasignar', can('invitados.gestionar'), async (req, res) => {
  const c = clienteActual(req, res);
  if (!c) return;
  const origen = await tipoDe(req.params.id, c);
  const destino = await tipoDe(req.body.destino_id, c);
  if (!origen || !destino) return bad(res, 'Tipo inexistente', 404);
  if (origen.id === destino.id) return bad(res, 'Elegí un tipo distinto');
  const movidos = (
    await query(`UPDATE invitados SET tipo = $1, actualizado = now() WHERE tipo = $2 AND ${INV_DEL_CLIENTE.replace('$CLI', '$3')} RETURNING id`, [
      destino.nombre,
      origen.nombre,
      c,
    ])
  ).length;
  await log(req, 'tipo_entrada.reasignar', `${movidos} invitados de ${origen.nombre} a ${destino.nombre}`);
  res.json({ movidos });
});

r.delete('/tipos/:id', can('invitados.gestionar'), async (req, res) => {
  const c = clienteActual(req, res);
  if (!c) return;
  const tipo = await tipoDe(req.params.id, c);
  if (!tipo) return bad(res, 'Tipo inexistente', 404);
  const { n } = await one(`SELECT COUNT(*)::int AS n FROM invitados WHERE tipo = $1 AND ${INV_DEL_CLIENTE.replace('$CLI', '$2')}`, [tipo.nombre, c]);
  if (n) return bad(res, `Tiene ${n} invitado(s) asignados: reasignalos a otro tipo antes de eliminarlo`, 409);
  const { quedan } = await one('SELECT COUNT(*)::int AS quedan FROM tipos_entrada WHERE cliente_id = $1', [c]);
  if (quedan <= 1) return bad(res, 'Tiene que quedar al menos un tipo de entrada');
  await query('DELETE FROM tipos_entrada WHERE id = $1', [tipo.id]);
  await log(req, 'tipo_entrada.eliminar', tipo.nombre);
  res.json({ ok: true });
});

r.get('/escaneos', can('invitados.ver'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  res.json(
    await query(
      `SELECT e.id, e.resultado, e.detalle, e.codigo, e.puerta, e.metodo, e.offline, e.momento,
              u.nombre AS usuario, i.apellido, i.nombre, i.dni, i.tipo
       FROM escaneos e
       LEFT JOIN usuarios u ON u.id = e.usuario_id
       LEFT JOIN invitados i ON i.id = e.invitado_id
       WHERE e.evento_id = $1
       ORDER BY e.momento DESC, e.id DESC LIMIT 3000`,
      [ev.id],
    ),
  );
});

// ───────── Puerta (siempre dentro de un evento) ─────────

const metodoValido = (m) => (['camara', 'lector', 'manual'].includes(m) ? m : 'camara');

r.post('/puerta/escanear', can('puerta.escanear'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  const puerta = txt(req.body.puerta, 60) || 'Sin puerta';
  if (req.body.id) {
    return res.json(await registrarIngreso(req, { ev, id: Number(req.body.id) || 0, puerta, metodo: 'manual' }));
  }
  const leido = String(req.body.token ?? '');
  res.json(await registrarIngreso(req, { ev, token: extraerToken(leido), codigo: leido, puerta, metodo: metodoValido(req.body.metodo) }));
});

// Búsqueda manual en la puerta (si el QR no se puede leer), sólo entre los invitados del evento.
r.get('/puerta/buscar', can('puerta.escanear'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  const q = txt(req.query.q, 60);
  if (q.length < 2) return res.json([]);
  const dni = soloDigitos(q);
  // Sin acentos de ambos lados: "lopez" encuentra "López".
  const sinAcentos = q.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const filas = await query(
    `${SEL_INV}
     WHERE i.evento_id = $1
       AND (translate(lower(i.apellido || ' ' || i.nombre || ' ' || i.nombre || ' ' || i.apellido || ' ' || i.etiquetas::text),
                      'áàäâéèëêíìïîóòöôúùüûñç', 'aaaaeeeeiiiioooouuuunc') LIKE $2
            ${dni.length >= 3 ? 'OR i.dni LIKE $3' : ''})
     ORDER BY i.apellido, i.nombre LIMIT 20`,
    dni.length >= 3 ? [ev.id, `%${sinAcentos}%`, `%${dni}%`] : [ev.id, `%${sinAcentos}%`],
  );
  const colores = await coloresTipos(ev.cliente_id);
  res.json(filas.map(({ email, telefono, ...f }) => ({ ...f, tipo_color: colores[f.tipo] || '#64748b' })));
});

// Lista del evento para trabajar sin conexión. En lugar del token va su hash SHA-256: alcanza para validar
// lo que lee la cámara, pero si el celular se pierde no permite fabricar entradas.
r.get('/puerta/offline', can('puerta.escanear'), async (req, res) => {
  const ev = await eventoPedido(req, res);
  if (!ev) return;
  const filas = await query('SELECT * FROM invitados WHERE evento_id = $1', [ev.id]);
  const colores = await coloresTipos(ev.cliente_id);
  res.set('Cache-Control', 'no-store');
  res.json({
    evento_id: ev.id,
    generado: new Date().toISOString(),
    ventana: ventanaDe(ev),
    invitados: filas.map((i) => ({
      h: hashToken(i.token),
      ...publico(i, colores),
      anulado: i.anulado,
      ingreso: i.ingreso,
      ingreso_puerta: i.ingreso_puerta,
    })),
  });
});

// Sube los ingresos registrados sin conexión. Cada uno pasa por la misma validación atómica;
// si otra puerta ya lo había dejado pasar, queda como "conflicto" en el historial.
r.post('/puerta/sincronizar', can('puerta.escanear'), async (req, res) => {
  const registros = (Array.isArray(req.body.registros) ? req.body.registros : []).slice(0, 1000);
  const resultados = [];
  const eventos = {};
  for (const it of registros) {
    const localId = txt(it.local_id, 64);
    if (!localId) continue;
    const previo = await one('SELECT resultado, detalle FROM escaneos WHERE local_id = $1', [localId]);
    if (previo) {
      resultados.push({ local_id: localId, ...previo, repetido: true });
      continue;
    }
    const ev = (eventos[it.evento_id] ??= await eventoAccesible(req, it.evento_id));
    if (!ev) {
      resultados.push({ local_id: localId, resultado: 'invalido', detalle: 'El evento ya no existe' });
      continue;
    }
    // La hora la pone el celular: se acota a las últimas 72 h y nunca en el futuro.
    const t = Date.parse(it.momento);
    const momento = Number.isNaN(t) ? new Date() : new Date(Math.min(Date.now(), Math.max(t, Date.now() - 72 * 36e5)));
    const r2 = await registrarIngreso(req, {
      ev,
      token: it.token ? extraerToken(it.token) : null,
      id: it.token ? null : Number(it.id) || 0,
      codigo: it.token || '',
      puerta: txt(it.puerta, 60) || 'Sin puerta',
      metodo: metodoValido(it.metodo),
      momento,
      offline: true,
      localId,
    });
    resultados.push({ local_id: localId, resultado: r2.resultado, detalle: r2.detalle, invitado: r2.invitado, ingreso: r2.ingreso });
  }
  res.json({ resultados });
});

export default r;
