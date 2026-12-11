'use strict';
// Módulo de invitados con QR: gestión e importación, entradas (QR, PDF, WhatsApp),
// control en la puerta con cámara o lector (con modo sin conexión) y enlace personal del invitado.
// Usa las utilidades globales de app.js ($, api, modal, formModal, toast, cargarScript, etc.).

NAV.splice(1, 0, ['invitados', 'Invitados', 'invitados.ver'], ['puerta', 'Puerta', 'puerta.escanear']);
Object.assign(VISTAS, { invitados: vistaInvitados, puerta: vistaPuerta });

// ═════════════════════════ QR y entradas ═════════════════════════

async function crearQR(texto) {
  await cargarScript('/vendor/qrcode.js');
  const qr = qrcode(0, 'M');
  qr.addData(texto);
  qr.make();
  return qr;
}

async function qrCanvas(texto, px = 600) {
  const qr = await crearQR(texto);
  const n = qr.getModuleCount();
  const total = n + 8; // 4 módulos de margen por lado, como pide el estándar
  const celda = Math.max(1, Math.floor(px / total));
  const c = document.createElement('canvas');
  c.width = c.height = celda * total;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + 4) * celda, (y + 4) * celda, celda, celda);
  return c;
}

const qrSvg = async (texto) => (await crearQR(texto)).createSvgTag({ cellSize: 8, margin: 4, scalable: true });

const enlaceInvitacion = (token) => `${location.origin}/i/${token}`;

const textoVentana = (v) => {
  const f = (iso) => fmtFechaHora(iso);
  if (v?.desde && v?.hasta) return `Válida del ${f(v.desde)} al ${f(v.hasta)}`;
  if (v?.desde) return `Válida desde el ${f(v.desde)}`;
  if (v?.hasta) return `Válida hasta el ${f(v.hasta)}`;
  return '';
};

function mensajeWhatsApp(plantilla, inv, evento) {
  const datos = {
    nombre: inv.nombre,
    apellido: inv.apellido,
    evento: evento?.nombre || S.evento,
    enlace: enlaceInvitacion(inv.token),
    tipo: inv.tipo,
    mesa: inv.mesa || '-',
    acompanantes: inv.acompanantes,
  };
  return plantilla.replace(/\{(\w+)\}/g, (m, k) => (k in datos ? String(datos[k]) : m));
}

// Teléfonos argentinos al formato de wa.me (549 + característica + número, sin 0 ni 15).
function telefonoWhatsApp(tel) {
  let d = String(tel || '').replace(/\D/g, '').replace(/^00/, '');
  if (!d) return '';
  if (d.startsWith('54')) return d;
  d = d.replace(/^0/, '');
  if (d.length === 12) {
    for (const largo of [2, 3, 4]) {
      if (d.substr(largo, 2) === '15') {
        d = d.slice(0, largo) + d.slice(largo + 2);
        break;
      }
    }
  }
  return d.length === 10 ? `549${d}` : d;
}

const urlWhatsApp = (inv, evento) =>
  `https://wa.me/${telefonoWhatsApp(inv.telefono)}?text=${encodeURIComponent(mensajeWhatsApp(evento.mensaje, inv, evento))}`;

// Color legible (blanco o casi negro) sobre un fondo del color del tipo.
function textoSobre(hex) {
  const n = parseInt(String(hex || '#0f172a').slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#111827' : '#ffffff';
}

const colorTipo = (nombre) => S.inv?.ajustes?.tipos?.find((t) => t.nombre === nombre)?.color || '#64748b';

// Etiqueta del tipo de entrada con su color; `solida` para la puerta, donde tiene que verse de lejos.
const etiquetaTipo = (nombre, color = colorTipo(nombre), solida = false) =>
  solida
    ? `<span class="tipo-solido" style="background:${esc(color)};color:${textoSobre(color)}">${esc(nombre)}</span>`
    : `<span class="tag" style="--c:${esc(color)}">${esc(nombre)}</span>`;

// Etiquetas: la lista del evento define el orden y el color. Si alguna no está en la lista, color fijo según el texto.
const PALETA_ETQ = ['#2563eb', '#db2777', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#dc2626', '#65a30d', '#c026d3', '#0d9488'];
let ETQ_CAT = new Map(); // nombre en minúsculas → { nombre, color, orden }
function usarCatalogo(ev) {
  ETQ_CAT = new Map((ev?.etiquetas || []).map((x, orden) => [x.nombre.toLowerCase(), { ...x, orden }]));
}
const catalogo = () => [...ETQ_CAT.values()].map((x) => x.nombre);
function colorEtiqueta(t) {
  const enLista = ETQ_CAT.get(String(t).toLowerCase());
  if (enLista) return enLista.color;
  let h = 0;
  for (const ch of norm(t)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETA_ETQ[h % PALETA_ETQ.length];
}
const posEtq = (t) => ETQ_CAT.get(String(t).toLowerCase())?.orden ?? 999;
const ordenEtq = (a, b) => posEtq(a) - posEtq(b) || a.localeCompare(b, 'es');
const chipsEtiquetas = (lista = [], grande = false) =>
  [...(lista || [])]
    .sort(ordenEtq)
    .map((t) =>
      grande
        ? `<span class="etq-solida" style="background:${colorEtiqueta(t)}">${esc(t)}</span>`
        : `<span class="etq" style="--c:${colorEtiqueta(t)}">${esc(t)}</span>`,
    )
    .join(' ');
const etiquetasDeLista = (lista) => [...new Set(lista.flatMap((i) => i.etiquetas || []))].sort(ordenEtq);
const botonEtq = (t) => `<button type="button" class="etq-btn" data-etq="${esc(t)}" style="--c:${colorEtiqueta(t)}">${esc(t)}</button>`;
const limpiarEtq = (t) => t.replace(/^\s*#/, '').replace(/\s+/g, ' ').trim().slice(0, 30);

// Campo de etiquetas: se eligen tocando las de la lista del evento; "+ Nueva" suma otra (y queda en la lista del evento).
function campoEtiquetas(valor, opciones, { hint = '', titulo = 'Etiquetas (opcional)', nueva = true } = {}) {
  const elegidas = valor || [];
  const todas = [...new Set([...opciones, ...elegidas])].sort(ordenEtq);
  return `<div class="field etq-campo"><span>${titulo}</span>
    <input type="hidden" id="fEtq" value="${esc(elegidas.join(', '))}">
    <div class="etq-sug" id="fEtqSug">${todas.map(botonEtq).join('')}${todas.length ? '' : '<small class="etq-vacia">Este evento todavía no tiene etiquetas.</small>'}${nueva ? '<button type="button" class="etq-btn etq-mas" id="fEtqMas">+ Nueva</button>' : ''}</div>
    ${nueva ? '<div class="etq-nueva" id="fEtqNueva" hidden><input id="fEtqTxt" maxlength="30" placeholder="Ej: Cena, Prensa, Intendente" autocomplete="off"><button type="button" class="btn sm" id="fEtqOk">Agregar</button></div>' : ''}
    <small>${hint || 'Tocá para marcar o desmarcar. El orden y los colores se definen en Eventos → Editar.'}</small></div>`;
}
function activarCampoEtiquetas(form) {
  const inp = $('#fEtq', form);
  const sug = $('#fEtqSug', form);
  if (!inp || !sug) return;
  const actuales = () => inp.value.split(',').map((x) => x.trim()).filter(Boolean);
  const tiene = (t) => actuales().some((x) => x.toLowerCase() === t.toLowerCase());
  const marcar = () => $$('[data-etq]', sug).forEach((b) => b.classList.toggle('on', tiene(b.dataset.etq)));
  const agregarNueva = () => {
    const caja = $('#fEtqTxt', form);
    for (const t of caja.value.split(',').map(limpiarEtq).filter(Boolean)) {
      const existente = $$('[data-etq]', sug).find((b) => b.dataset.etq.toLowerCase() === t.toLowerCase());
      if (!existente) {
        $('#fEtqMas', form).insertAdjacentHTML('beforebegin', botonEtq(t));
        $('.etq-vacia', sug)?.remove();
      }
      const nombre = existente ? existente.dataset.etq : t;
      if (!tiene(nombre)) inp.value = [...actuales(), nombre].join(', ');
    }
    caja.value = '';
    marcar();
    caja.focus();
  };
  sug.onclick = (e) => {
    if (e.target.closest('#fEtqMas')) {
      $('#fEtqNueva', form).hidden = false;
      $('#fEtqTxt', form).focus();
      return;
    }
    const b = e.target.closest('[data-etq]');
    if (!b) return;
    const t = b.dataset.etq;
    inp.value = (tiene(t) ? actuales().filter((x) => x.toLowerCase() !== t.toLowerCase()) : [...actuales(), t]).join(', ');
    marcar();
  };
  if ($('#fEtqOk', form)) {
    $('#fEtqOk', form).onclick = agregarNueva;
    $('#fEtqTxt', form).onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        agregarNueva();
      }
    };
  }
  marcar();
}
// Lo elegido más lo que haya quedado escrito en "+ Nueva" sin tocar "Agregar".
const valorEtiquetas = (form) => [$('#fEtq', form).value, $('#fEtqTxt', form)?.value.trim()].filter(Boolean).join(', ');

// Tras guardar invitados, la lista del evento puede tener etiquetas nuevas.
async function refrescarCatalogo() {
  try {
    S.inv.eventos = await api('/eventos');
    usarCatalogo(eventoActual());
  } catch { /* se actualiza en la próxima carga */ }
}

// Editor de la lista de etiquetas del evento: nombre, color y orden. Renombrar o quitar se aplica a los invitados.
const filaEtq = (x, k) => `<div class="etq-fila" data-antes="${esc(x?.nombre || '')}">
    <input type="color" value="${esc(x?.color || PALETA_ETQ[k % PALETA_ETQ.length])}" aria-label="Color">
    <input type="text" value="${esc(x?.nombre || '')}" maxlength="30" placeholder="Nombre de la etiqueta" aria-label="Nombre de la etiqueta">
    <button type="button" class="btn sm ghost" data-mov="arriba" title="Subir" aria-label="Subir">↑</button>
    <button type="button" class="btn sm ghost" data-mov="abajo" title="Bajar" aria-label="Bajar">↓</button>
    <button type="button" class="btn sm ghost" data-quitar title="Quitar" aria-label="Quitar">✕</button>
  </div>`;
const editorEtiquetas = (lista = []) => `<div class="field"><span>Etiquetas de los invitados (opcional)</span>
    <div class="etq-editor" id="evEtq">${lista.map(filaEtq).join('')}</div>
    <div><button type="button" class="btn sm" id="evEtqMas">+ Agregar etiqueta</button></div>
    <small>Para agrupar y reconocer rápido a los invitados: por ejemplo <b>Cena</b> y <b>Baile</b> en un cumpleaños, o <b>Intendente</b>, <b>Prensa</b> y <b>CEO</b> en un evento privado. En la ficha del invitado se eligen tocando, y este orden es el que se ve en las listas y en la puerta. Si renombrás o quitás una, se actualiza en los invitados que la tengan.</small></div>`;
function activarEditorEtiquetas(form) {
  const caja = $('#evEtq', form);
  const nueva = () => {
    caja.insertAdjacentHTML('beforeend', filaEtq(null, caja.children.length));
    $('input[type=text]', caja.lastElementChild).focus();
  };
  $('#evEtqMas', form).onclick = nueva;
  caja.onclick = (e) => {
    const fila = e.target.closest('.etq-fila');
    if (!fila) return;
    if (e.target.closest('[data-quitar]')) return fila.remove();
    const mov = e.target.closest('[data-mov]')?.dataset.mov;
    if (mov === 'arriba') fila.previousElementSibling?.before(fila);
    if (mov === 'abajo') fila.nextElementSibling?.after(fila);
  };
  // Enter en un nombre agrega otra fila en lugar de guardar el formulario.
  caja.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.matches('input[type=text]')) {
      e.preventDefault();
      nueva();
    }
  };
}
function leerEditorEtiquetas(form) {
  const lista = $$('.etq-fila', form)
    .map((fila) => ({ nombre: limpiarEtq($('input[type=text]', fila).value), color: $('input[type=color]', fila).value, antes: fila.dataset.antes }))
    .filter((x) => x.nombre);
  const vistos = new Set();
  for (const x of lista) {
    if (vistos.has(x.nombre.toLowerCase())) throw new Error(`La etiqueta “${x.nombre}” está repetida`);
    vistos.add(x.nombre.toLowerCase());
  }
  return lista;
}

const txtPdf = (s) => String(s ?? '').replace(/[–—]/g, '-').replace(/[^\u0000-ÿ]/g, '');

// PDF con una entrada por página (A6), listo para imprimir o mandar.
async function pdfEntradas(lista, archivo, evento) {
  await cargarScript('/vendor/jspdf.umd.min.js');
  const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a6', orientation: 'portrait' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const vigencia = textoVentana(evento);
  for (const [n, inv] of lista.entries()) {
    if (n) doc.addPage();
    doc.setFillColor(inv.tipo_color || '#0f172a').rect(0, 0, W, 22, 'F');
    doc.setTextColor(textoSobre(inv.tipo_color || '#0f172a')).setFont('helvetica', 'bold').setFontSize(15).text(txtPdf(evento.nombre), W / 2, 10, { align: 'center', maxWidth: W - 8 });
    doc.setFont('helvetica', 'normal').setFontSize(10).text(txtPdf(`ENTRADA ${inv.tipo.toUpperCase()}`), W / 2, 17, { align: 'center' });
    const c = await qrCanvas(inv.token, 480);
    doc.addImage(c.toDataURL('image/png'), 'PNG', (W - 64) / 2, 26, 64, 64);
    doc.setTextColor(17, 24, 39).setFont('helvetica', 'bold').setFontSize(13);
    doc.text(txtPdf(`${inv.apellido}, ${inv.nombre}`), W / 2, 98, { align: 'center', maxWidth: W - 10 });
    doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(71, 85, 105);
    const lineas = [`DNI ${inv.dni}`];
    if (inv.mesa) lineas.push(`Mesa / sector: ${inv.mesa}`);
    lineas.push(inv.acompanantes ? `Válida para ${1 + inv.acompanantes} personas (ingresan juntas)` : 'Válida para 1 persona');
    lineas.forEach((l, i) => doc.text(txtPdf(l), W / 2, 106 + i * 5.5, { align: 'center' }));
    doc.setFontSize(7.5).setTextColor(100, 116, 139);
    if (evento.lugar) doc.text(txtPdf(evento.lugar), W / 2, H - 18, { align: 'center' });
    if (vigencia) doc.text(txtPdf(vigencia), W / 2, H - 13, { align: 'center' });
    doc.text('Presentá este QR en la puerta. Es personal y de un solo uso.', W / 2, H - 8, { align: 'center' });
  }
  doc.save(`${archivo}.pdf`);
}

// Excel de una hoja con título, encabezado oscuro, filtros y color opcional por fila.
async function excelSimple({ archivo, hoja, titulo, subtitulo, columnas, filas, colorFila }) {
  await cargarScript('/vendor/exceljs.min.js');
  const wb = new ExcelJS.Workbook();
  wb.creator = S.user.nombre;
  const ws = wb.addWorksheet(hoja, { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.columns = columnas.map(([, width]) => ({ width }));
  ws.mergeCells(1, 1, 1, columnas.length);
  ws.mergeCells(2, 1, 2, columnas.length);
  Object.assign(ws.getCell(1, 1), { value: titulo || `${hoja} · ${S.evento}`, font: { bold: true, size: 16 } });
  Object.assign(ws.getCell(2, 1), { value: subtitulo, font: { color: { argb: 'FF6B7280' } } });
  const borde = { style: 'thin', color: { argb: 'FFE5E7EB' } };
  const bordes = { top: borde, left: borde, bottom: borde, right: borde };
  const cab = ws.getRow(4);
  cab.values = columnas.map(([h]) => h);
  cab.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  cab.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    c.border = bordes;
  });
  filas.forEach((f, i) => {
    const row = ws.addRow(f);
    const color = colorFila?.(i);
    row.eachCell({ includeEmpty: true }, (c, col) => {
      c.border = bordes;
      if (color) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      if (columnas[col - 1]?.[2]) c.numFmt = columnas[col - 1][2];
    });
  });
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: columnas.length } };
  const buf = await wb.xlsx.writeBuffer();
  descargarBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${archivo}.xlsx`);
}

// Excel no maneja zonas horarias: se guarda la hora local tal cual se ve en la app.
const fechaExcelLocal = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000);
};

const subtituloReporte = (filtro) =>
  `${filtro} · Generado el ${new Date().toLocaleString('es-AR', { hour12: false })} por ${S.user.nombre}`;

// ═════════════════════════ Gestión de invitados ═════════════════════════

const estadoInv = (i) => (i.anulado ? 'anulado' : i.ingreso ? 'ingreso' : 'pend');
const ESTADOS_INV = { todos: 'Todos', pend: 'Pendientes', ingreso: 'Ingresaron', anulado: 'Anulados' };
const RESULTADOS = {
  valido: ['Válido', 'ok'],
  usado: ['Ya utilizado', 'bad'],
  invalido: ['Inválido', 'bad'],
  anulado: ['Anulado', 'bad'],
  fuera_horario: ['Fuera de horario', 'warn'],
  otro_evento: ['De otro evento', 'bad'],
  conflicto: ['Conflicto (sin conexión)', 'warn'],
};

// ───────── Eventos: utilidades comunes a la gestión y a la puerta ─────────

const ms = (iso) => (iso ? Date.parse(iso) : null);

function estadoEvento(e) {
  const ahora = Date.now();
  if (e.archivado) return { txt: 'Archivado', cls: 'gray' };
  if (ms(e.hasta) && ahora > ms(e.hasta)) return { txt: 'Finalizado', cls: 'gray' };
  if (ms(e.desde) && ahora < ms(e.desde)) return { txt: 'Próximo', cls: 'warn' };
  return { txt: e.desde || e.hasta ? 'En curso' : 'Sin fechas', cls: e.desde || e.hasta ? 'ok' : 'gray' };
}

// Evento a mostrar por defecto: el que está en curso (o empieza en 12 h), si no el próximo, si no el primero.
function eventoPorDefecto(eventos) {
  const activos = eventos.filter((e) => !e.archivado);
  const lista = activos.length ? activos : eventos;
  const ahora = Date.now();
  return (
    lista.find((e) => (e.desde || e.hasta) && (!ms(e.desde) || ms(e.desde) - 12 * 36e5 <= ahora) && (!ms(e.hasta) || ahora <= ms(e.hasta))) ||
    lista.filter((e) => ms(e.desde) > ahora).sort((a, b) => ms(a.desde) - ms(b.desde))[0] ||
    lista[0]
  );
}

const fechaCortaEv = (iso) => fmtFechaCorta(new Date(iso).toLocaleDateString('sv-SE'));
const etiquetaEvento = (e) => `${e.nombre}${e.desde ? ` · ${fechaCortaEv(e.desde)}` : ''}`;
const slugEvento = (e) => norm(e.nombre).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'evento';

// <option> de eventos: los vigentes primero y los archivados aparte.
const opcionesEventos = (eventos, actual) => {
  const opt = (e) => `<option value="${e.id}" ${e.id === actual ? 'selected' : ''}>${esc(etiquetaEvento(e))}</option>`;
  const archivados = eventos.filter((e) => e.archivado);
  return eventos.filter((e) => !e.archivado).map(opt).join('') + (archivados.length ? `<optgroup label="Archivados">${archivados.map(opt).join('')}</optgroup>` : '');
};

function infoEvento(e) {
  const est = estadoEvento(e);
  const partes = [`<span class="b ${est.cls}">${est.txt}</span>`];
  const vig = textoVentana(e).replace(/^Válida /, 'Válido ');
  if (vig) partes.push(esc(vig));
  if (e.modo === 'simple') partes.push('<b>Lista simple</b> (sin QR: en la puerta se tilda a cada invitado)');
  if (e.lugar) partes.push(`📍 ${esc(e.lugar)}`);
  partes.push(`Puertas: ${esc(e.puertas.join(', '))}`);
  return partes.join(' · ');
}

const eventoActual = () => S.inv?.eventos?.find((e) => e.id === S.inv.eventoId);
const esSimple = () => eventoActual()?.modo === 'simple';
// En una lista simple el nombre se muestra como lo cargaron (“Juan”, “Héctor Pizarro”); con QR, “Apellido, Nombre”.
const nombreVisible = (i, simple = esSimple()) => (simple ? [i.nombre, i.apellido].filter(Boolean).join(' ') : `${i.apellido}, ${i.nombre}`);

async function vistaInvitados() {
  const v = $('#view');
  S.inv ??= { tab: 'lista', estado: 'todos', tipo: '', mesa: '', puerta: '', etiqueta: '', q: '', lista: [], sel: new Set(), firma: '', resumen: null, eventoId: Number(store.get('inv_evento')) || null };
  const I = S.inv;
  I.sel ??= new Set();
  I.etiqueta ??= '';
  const gestionar = can('invitados.gestionar');
  [I.eventos, I.ajustes] = await Promise.all([api('/eventos'), api('/ajustes')]);
  if (!I.eventos.some((e) => e.id === I.eventoId)) I.eventoId = eventoPorDefecto(I.eventos)?.id ?? null;
  const ev = eventoActual();
  usarCatalogo(ev);
  if (!ev && I.tab !== 'tipos') I.tab = 'eventos';
  const TABS = [['lista', 'Invitados'], ['eventos', 'Eventos'], ['tipos', 'Tipos de entrada'], ['escaneos', 'Historial de escaneos']];
  v.innerHTML = `<div class="page">
    <div class="page-head"><h1>Invitados</h1>
      ${ev ? `<select class="filtro sel-evento" id="iEvento" aria-label="Evento">${opcionesEventos(I.eventos, I.eventoId)}</select>` : ''}
      ${gestionar && ev ? '<button class="btn" id="iImportar">Importar</button><button class="btn primary" id="iNuevo">+ Nuevo invitado</button>' : ''}</div>
    ${ev ? `<p class="ev-info">${infoEvento(ev)}</p>` : ''}
    <div class="subtabs">${TABS.map(([k, l]) => `<button class="subtab ${I.tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
    <div id="iCont"><div class="cargando">Cargando…</div></div></div>`;
  $$('.subtab', v).forEach((b) => (b.onclick = () => { I.tab = b.dataset.tab; vistaInvitados(); }));
  if (ev) {
    $('#iEvento').onchange = (e) => cambiarEvento(Number(e.target.value));
    if (gestionar) {
      $('#iNuevo').onclick = () => modalInvitado();
      $('#iImportar').onclick = modalImportarInvitados;
    }
  }
  if (I.tab === 'eventos') return tabEventos();
  if (I.tab === 'tipos') return tabTipos();
  if (I.tab === 'escaneos') return tabEscaneos();
  return tabListaInvitados();
}

function cambiarEvento(id, tab) {
  const I = S.inv;
  I.eventoId = id;
  store.set('inv_evento', String(id));
  Object.assign(I, { firma: '', lista: [], tipo: '', mesa: '', puerta: '', etiqueta: '', sel: new Set() });
  if (S.esc) Object.assign(S.esc, { filas: [], puerta: '' });
  if (tab) I.tab = tab;
  vistaInvitados();
}

async function recargarInvitados(forzar = false) {
  const I = S.inv;
  const r = await api(`/invitados/resumen?evento=${I.eventoId}`);
  if (forzar || r.firma !== I.firma) {
    I.lista = await api(`/invitados?evento=${I.eventoId}`);
    I.firma = r.firma;
  }
  I.resumen = r;
}

function invitadosFiltrados() {
  const I = S.inv;
  const q = norm(I.q).trim();
  const dni = q.replace(/\D/g, '');
  return I.lista.filter(
    (i) =>
      (I.estado === 'todos' || estadoInv(i) === I.estado) &&
      (!I.tipo || i.tipo === I.tipo) &&
      (!I.mesa || i.mesa === I.mesa) &&
      (!I.puerta || i.ingreso_puerta === I.puerta) &&
      (!I.etiqueta || (I.etiqueta === '__sin' ? !(i.etiquetas || []).length : (i.etiquetas || []).includes(I.etiqueta))) &&
      (!q || norm(`${i.apellido} ${i.nombre} ${i.nombre} ${i.apellido} ${i.email} ${(i.etiquetas || []).join(' ')}`).includes(q) || (dni.length >= 3 && i.dni.includes(dni))),
  );
}

function descripcionFiltroInv() {
  const I = S.inv;
  const p = [I.estado !== 'todos' ? ESTADOS_INV[I.estado] : 'Todos los invitados'];
  if (I.tipo) p.push(`Tipo ${I.tipo}`);
  if (I.mesa) p.push(`Mesa ${I.mesa}`);
  if (I.puerta) p.push(I.puerta);
  if (I.etiqueta) p.push(I.etiqueta === '__sin' ? 'Sin etiqueta' : `Etiqueta ${I.etiqueta}`);
  if (I.q.trim()) p.push(`Búsqueda “${I.q.trim()}”`);
  return p.join(' · ');
}

async function tabListaInvitados() {
  const I = S.inv;
  const gestionar = can('invitados.gestionar');
  const simple = esSimple();
  const cont = $('#iCont');
  cont.innerHTML = `
    <div class="kpis" id="iKpis"></div>
    <div class="pills small inv-estados" id="iEstados"></div>
    <div class="etq-filtros" id="iEtiquetas" hidden></div>
    <div class="toolbar">
      <input class="search" type="search" id="iQ" placeholder="${simple ? 'Buscar por nombre…' : 'Buscar por nombre, DNI o email…'}" value="${esc(I.q)}">
      <select class="filtro" id="iTipo" ${simple ? 'hidden' : ''}></select><select class="filtro" id="iMesa"></select><select class="filtro" id="iPuerta"></select>
    </div>
    <div class="toolbar barra-acciones">
      <span class="contador" id="iCuenta"></span>
      ${gestionar ? '<button class="btn sm" id="iSelTodos" type="button">Seleccionar visibles</button>' : ''}
      ${gestionar && !simple ? '<button class="btn sm" id="iPdf">📄 Entradas PDF</button>' : ''}
      <button class="btn sm" id="iExcel">📊 Excel</button>
    </div>
    <div class="sel-barra" id="iSel" hidden></div>
    <div class="cards" id="iLista"></div>`;
  await recargarInvitados(true);
  pintarInvitados();
  $('#iQ').oninput = (e) => { I.q = e.target.value; pintarInvitados(); };
  for (const [id, k] of [['#iTipo', 'tipo'], ['#iMesa', 'mesa'], ['#iPuerta', 'puerta']]) {
    $(id).onchange = (e) => { I[k] = e.target.value; pintarInvitados(); };
  }
  $('#iEstados').onclick = (e) => {
    const b = e.target.closest('[data-estado]');
    if (b) { I.estado = b.dataset.estado; pintarInvitados(); }
  };
  $('#iLista').onclick = onClickInvitado;
  // Selección para etiquetar a varios a la vez.
  $('#iLista').onchange = (e) => {
    if (!e.target.matches('.inv-sel')) return;
    const id = Number(e.target.dataset.sel);
    e.target.checked ? I.sel.add(id) : I.sel.delete(id);
    pintarSeleccion();
  };
  $('#iEtiquetas').onclick = (e) => {
    const b = e.target.closest('[data-etq]');
    if (b) { I.etiqueta = I.etiqueta === b.dataset.etq ? '' : b.dataset.etq; pintarInvitados(); }
  };
  if (gestionar) {
    $('#iSelTodos').onclick = () => { invitadosFiltrados().forEach((i) => I.sel.add(i.id)); pintarInvitados(); };
    $('#iSel').onclick = (e) => {
      const b = e.target.closest('[data-sel-act]');
      if (!b) return;
      if (b.dataset.selAct === 'limpiar') { I.sel.clear(); return pintarInvitados(); }
      modalEtiquetar(b.dataset.selAct === 'quitar');
    };
  }
  $('#iExcel').onclick = () => exportarInvitadosExcel().catch(toastError);
  if (gestionar && !simple) $('#iPdf').onclick = () => exportarEntradasPdf().catch(toastError);
  S.timer = setInterval(async () => {
    if (document.hidden || document.querySelector('.overlay')) return;
    try {
      const antes = I.firma;
      await recargarInvitados();
      if (I.firma !== antes) pintarInvitados();
      else pintarKpis();
    } catch { /* se reintenta en el próximo ciclo */ }
  }, 5000);
}

function pintarKpis() {
  const r = S.inv.resumen;
  if (!r || !$('#iKpis')) return;
  $('#iKpis').innerHTML = `
    <div class="kpi"><b>${r.activos}</b><span>Invitados</span><small>${r.personas} personas con acompañantes</small></div>
    <div class="kpi ok"><b>${r.ingresaron}</b><span>Ingresaron</span><small>${r.personas_ingresaron} personas</small></div>
    <div class="kpi falta"><b>${r.pendientes}</b><span>Pendientes</span><small>${r.personas - r.personas_ingresaron} personas</small></div>
    <div class="kpi"><b>${r.anulados}</b><span>Anulados</span></div>`;
}

function pintarInvitados() {
  const I = S.inv;
  if (!$('#iLista')) return;
  pintarKpis();
  $('#iEstados').innerHTML = Object.entries(ESTADOS_INV)
    .map(([k, l]) => `<button class="pill ${I.estado === k ? 'on' : ''}" data-estado="${k}">${l}</button>`)
    .join('');
  const opciones = (sel, todos, valores, actual) => {
    const vals = [...new Set(valores.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
    $(sel).innerHTML = `<option value="">${todos}</option>${vals
      .map((x) => `<option ${x === actual ? 'selected' : ''}>${esc(x)}</option>`)
      .join('')}`;
  };
  opciones('#iTipo', 'Todos los tipos', I.lista.map((i) => i.tipo), I.tipo);
  opciones('#iMesa', 'Todas las mesas', I.lista.map((i) => i.mesa), I.mesa);
  opciones('#iPuerta', 'Todas las puertas', I.lista.map((i) => i.ingreso_puerta), I.puerta);
  const simple = esSimple();
  const vis = invitadosFiltrados();
  if (simple) vis.sort((a, b) => nombreVisible(a, true).localeCompare(nombreVisible(b, true), 'es'));
  $('#iCuenta').textContent = `${vis.length} de ${I.lista.length} invitados`;
  const gestionar = can('invitados.gestionar');
  const marcar = simple && can('puerta.escanear');
  // Grupos por etiqueta: cuántos llegaron de cuántos (sin contar anulados). Tocar uno filtra la lista.
  const activos = I.lista.filter((i) => !i.anulado);
  const etqs = etiquetasDeLista(I.lista);
  const sinEtq = activos.filter((i) => !(i.etiquetas || []).length).length;
  const conteo = (t) => {
    const g = activos.filter((i) => (i.etiquetas || []).includes(t));
    return `${g.filter((i) => i.ingreso).length}/${g.length}`;
  };
  $('#iEtiquetas').hidden = !etqs.length;
  $('#iEtiquetas').innerHTML = etqs.length
    ? `<span class="contador">Etiquetas:</span>${etqs
        .map((t) => `<button type="button" class="etq-btn ${I.etiqueta === t ? 'on' : ''}" data-etq="${esc(t)}" style="--c:${colorEtiqueta(t)}">${esc(t)} <small>${conteo(t)}</small></button>`)
        .join('')}${sinEtq ? `<button type="button" class="etq-btn ${I.etiqueta === '__sin' ? 'on' : ''}" data-etq="__sin" style="--c:#64748b">Sin etiqueta <small>${sinEtq}</small></button>` : ''}`
    : '';
  pintarSeleccion();
  $('#iLista').innerHTML =
    vis
      .map((i) => {
        const est = estadoInv(i);
        const badge =
          est === 'ingreso'
            ? `<span class="b ok">Ingresó ${fmtFechaHora(i.ingreso)} · ${esc(i.ingreso_puerta)}${i.ingreso_offline ? ' · sin conexión' : ''}</span>`
            : est === 'anulado'
              ? '<span class="b bad">Anulado</span>'
              : '<span class="b gray">Pendiente</span>';
        const extra = [i.dni && `DNI ${esc(i.dni)}`, i.telefono && esc(i.telefono), i.email && esc(i.email), i.ingreso_por && `Registró ${esc(i.ingreso_por)}`]
          .filter(Boolean)
          .join(' · ');
        return `<div class="card inv-${est} ${I.sel.has(i.id) ? 'sel' : ''}" data-id="${i.id}">
          ${gestionar ? `<input type="checkbox" class="inv-sel" data-sel="${i.id}" ${I.sel.has(i.id) ? 'checked' : ''} aria-label="Seleccionar">` : ''}
          <div class="main">
            <div class="t">${esc(nombreVisible(i, simple))} ${simple ? '' : etiquetaTipo(i.tipo)}
              ${i.mesa ? `<span class="b gray">Mesa ${esc(i.mesa)}</span>` : ''}
              ${i.acompanantes ? `<span class="b gray">+${i.acompanantes} acomp.</span>` : ''} ${chipsEtiquetas(i.etiquetas)} ${badge}</div>
            <div class="d">${extra}</div>
            ${i.observaciones ? `<div class="obs">📝 ${esc(i.observaciones)}</div>` : ''}
          </div>
          ${gestionar || marcar ? `<div class="acts">
            ${marcar && est === 'pend' ? '<button class="btn sm green" data-act="llego">✓ Llegó</button>' : ''}
            ${gestionar && !simple ? '<button class="btn sm primary" data-act="qr">QR</button>' : ''}
            ${gestionar ? '<button class="btn sm" data-act="editar">Editar</button>' : ''}
            ${gestionar && est === 'ingreso' ? '<button class="btn sm" data-act="revertir">Revertir ingreso</button>' : ''}
            ${gestionar ? `<button class="btn sm ghost" data-act="${i.anulado ? 'reactivar' : 'anular'}">${i.anulado ? 'Reactivar' : 'Anular'}</button>` : ''}
            ${gestionar && est !== 'ingreso' ? '<button class="btn sm ghost" data-act="borrar">Eliminar</button>' : ''}
          </div>` : ''}
        </div>`;
      })
      .join('') ||
    `<div class="vacio">${I.lista.length ? 'No hay invitados con esos filtros.' : '<h3>Todavía no hay invitados</h3>Cargalos con “+ Nuevo invitado” o “Importar”.'}</div>`;
}

function pintarSeleccion() {
  const I = S.inv;
  const barra = $('#iSel');
  if (!barra) return;
  // Se descartan seleccionados que ya no están en la lista (por ejemplo, eliminados).
  for (const id of [...I.sel]) if (!I.lista.some((i) => i.id === id)) I.sel.delete(id);
  barra.hidden = !I.sel.size;
  barra.innerHTML = I.sel.size
    ? `<b>${I.sel.size} seleccionado(s)</b>
       <button class="btn sm primary" type="button" data-sel-act="agregar">🏷 Agregar etiqueta</button>
       <button class="btn sm" type="button" data-sel-act="quitar">Quitar etiqueta</button>
       <button class="btn sm ghost" type="button" data-sel-act="limpiar">Deseleccionar</button>`
    : '';
}

function modalEtiquetar(quitar) {
  const I = S.inv;
  const elegidos = I.lista.filter((i) => I.sel.has(i.id));
  const opciones = quitar ? etiquetasDeLista(elegidos) : catalogo();
  if (quitar && !opciones.length) return toast('Los seleccionados no tienen etiquetas');
  formModal({
    title: `${quitar ? 'Quitar etiqueta a' : 'Etiquetar a'} ${elegidos.length} invitado(s)`,
    submit: quitar ? 'Quitar' : 'Agregar',
    fields: [],
    extra: campoEtiquetas([], opciones, { titulo: 'Etiquetas', nueva: !quitar, hint: quitar ? 'Tocá las etiquetas que querés quitar.' : 'Tocá las que querés agregar, o creá una nueva.' }),
    onMount: (form) => activarCampoEtiquetas(form),
    onSubmit: async (v, close, form) => {
      const lista = valorEtiquetas(form);
      if (!lista.trim()) throw new Error('Elegí al menos una etiqueta');
      const r = await api('/invitados/etiquetar', {
        method: 'POST',
        body: { evento_id: I.eventoId, ids: [...I.sel], [quitar ? 'quitar' : 'agregar']: lista },
      });
      close();
      toast(`Listo: ${r.cambiados} invitado(s) actualizados`, { tipo: 'ok' });
      I.sel.clear();
      await refrescarCatalogo();
      await recargarInvitados(true);
      pintarInvitados();
    },
  });
}

async function onClickInvitado(e) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const inv = S.inv.lista.find((x) => x.id === Number(b.closest('.card').dataset.id));
  const nombre = nombreVisible(inv);
  const accion = async (ruta, body, msg) => {
    try {
      await api(ruta, { method: 'POST', body });
      toast(msg, { tipo: 'ok' });
      await recargarInvitados(true);
      pintarInvitados();
    } catch (ex) {
      toastError(ex);
    }
  };
  switch (b.dataset.act) {
    case 'llego':
      // Lista simple: también se puede tildar desde acá (queda registrado como ingreso manual por la primera puerta).
      b.disabled = true;
      try {
        const r = await api('/puerta/escanear', { method: 'POST', body: { evento_id: S.inv.eventoId, id: inv.id, puerta: eventoActual().puertas[0], metodo: 'manual' } });
        toast(r.resultado === 'valido' ? `✓ Llegó ${nombre}${inv.acompanantes ? ` (+${inv.acompanantes})` : ''}` : `No se pudo: ${r.detalle || r.resultado}`, { tipo: r.resultado === 'valido' ? 'ok' : 'error' });
        await recargarInvitados(true);
        pintarInvitados();
      } catch (ex) {
        toastError(ex);
        b.disabled = false;
      }
      return;
    case 'qr':
      return modalQR(inv.id);
    case 'editar':
      return modalInvitado(inv);
    case 'anular':
      if (await confirmar(`¿Anular la entrada de ${nombre}? Su QR deja de servir en la puerta.`, { ok: 'Anular', peligro: true })) {
        accion(`/invitados/${inv.id}/anular`, { anular: true }, 'Entrada anulada');
      }
      return;
    case 'reactivar':
      return accion(`/invitados/${inv.id}/anular`, { anular: false }, 'Entrada reactivada');
    case 'revertir':
      if (await confirmar(`¿Revertir el ingreso de ${nombre}? Va a quedar pendiente${esSimple() ? '' : ' y su QR vuelve a servir'}.`, { ok: 'Revertir' })) {
        accion(`/invitados/${inv.id}/revertir`, undefined, 'Ingreso revertido');
      }
      return;
    case 'borrar':
      if (!(await confirmar(`¿Eliminar a ${nombre}? No se puede deshacer.`, { ok: 'Eliminar', peligro: true }))) return;
      try {
        await api(`/invitados/${inv.id}`, { method: 'DELETE' });
        toast('Invitado eliminado');
        await recargarInvitados(true);
        pintarInvitados();
      } catch (ex) {
        toastError(ex);
      }
  }
}

function modalInvitado(inv) {
  const tipos = S.inv.ajustes.tipos_lista;
  const opcTipos = [...new Set([...tipos, ...(inv && !tipos.includes(inv.tipo) ? [inv.tipo] : [])])].map((t) => ({ value: t, label: t }));
  // Sólo se puede mover de evento a quien todavía no ingresó.
  const mover = inv && !inv.ingreso && S.inv.eventos.length > 1;
  const simple = esSimple();
  formModal({
    title: inv ? 'Editar invitado' : `Nuevo invitado · ${eventoActual().nombre}`,
    fields: [
      { name: 'nombre', label: simple ? 'Nombre (o apodo)' : 'Nombre', value: inv?.nombre, required: true, half: true },
      { name: 'apellido', label: simple ? 'Apellido (opcional)' : 'Apellido', value: inv?.apellido, required: !simple, half: true },
      { name: 'dni', label: simple ? 'DNI (opcional)' : 'DNI', value: inv?.dni, required: !simple, half: true, attrs: 'inputmode="numeric"' },
      ...(simple ? [] : [{ name: 'tipo', label: 'Tipo de entrada', type: 'select', value: inv?.tipo || tipos[0], options: opcTipos, half: true }]),
      { name: 'mesa', label: 'Mesa o sector', value: inv?.mesa, half: true },
      { name: 'acompanantes', label: 'Acompañantes', type: 'number', value: inv?.acompanantes ?? 0, half: true, attrs: 'min="0" max="50"', hint: simple ? 'Entran todos juntos.' : 'Entran todos juntos con el mismo QR.' },
      { name: 'telefono', label: simple ? 'Teléfono (opcional)' : 'Teléfono (WhatsApp)', value: inv?.telefono, half: true, attrs: 'inputmode="tel"', hint: simple ? '' : 'Con característica, ej: 2614445566' },
      ...(simple ? [] : [{ name: 'email', label: 'Email', type: 'email', value: inv?.email, half: true }]),
      { name: 'observaciones', label: 'Observaciones', type: 'textarea', value: inv?.observaciones, rows: 2, hint: 'Se muestran en la puerta.' },
      ...(mover
        ? [{ name: 'evento_id', label: 'Evento', type: 'select', value: inv.evento_id, options: S.inv.eventos.filter((e) => !e.archivado || e.id === inv.evento_id).map((e) => ({ value: e.id, label: etiquetaEvento(e) })), hint: 'Cambialo para mover al invitado a otro evento. Su QR no cambia.' }]
        : []),
    ],
    extra: campoEtiquetas(inv?.etiquetas, catalogo()),
    onMount: (form) => activarCampoEtiquetas(form),
    onSubmit: async (v, close, form) => {
      const body = { ...v, etiquetas: valorEtiquetas(form), evento_id: inv ? Number(v.evento_id || inv.evento_id) : S.inv.eventoId };
      const r = await api(inv ? `/invitados/${inv.id}` : '/invitados', { method: inv ? 'PUT' : 'POST', body });
      close();
      toast(r.movido ? 'Invitado movido de evento' : inv ? 'Invitado guardado' : simple ? 'Invitado agregado' : 'Invitado creado con su QR', { tipo: 'ok' });
      await refrescarCatalogo();
      await recargarInvitados(true);
      pintarInvitados();
      if (!inv && !simple) modalQR(r.id);
    },
  });
}

async function modalQR(id) {
  let inv;
  try {
    inv = await api(`/invitados/${id}/qr`);
  } catch (e) {
    return toastError(e);
  }
  const enlace = enlaceInvitacion(inv.token);
  const m = modal({
    title: `Entrada de ${inv.apellido}, ${inv.nombre}`,
    body: `
      ${inv.anulado ? '<p class="err">Esta entrada está anulada: el QR no sirve en la puerta.</p>' : ''}
      <div class="qr-box">${await qrSvg(inv.token)}</div>
      <p class="qr-datos"><b>${esc(inv.evento.nombre)}</b><br>${etiquetaTipo(inv.tipo, inv.tipo_color)}${inv.mesa ? ` · Mesa ${esc(inv.mesa)}` : ''} · ${1 + inv.acompanantes} persona(s) · DNI ${esc(inv.dni)}${inv.etiquetas?.length ? `<br>${chipsEtiquetas(inv.etiquetas)}` : ''}</p>
      <label class="field"><span>Enlace personal</span>
        <div class="enlace-fila"><input readonly value="${esc(enlace)}" id="qrEnlace"><button class="btn sm" type="button" id="qrCopiar">Copiar</button></div>
        <small>Quien tenga el enlace puede mostrar el QR. Mandalo sólo al invitado.</small></label>
      <div class="qr-acciones">
        <a class="btn green" href="${esc(urlWhatsApp(inv, inv.evento))}" target="_blank" rel="noopener">WhatsApp</a>
        <button class="btn" type="button" id="qrPng">Descargar PNG</button>
        <button class="btn" type="button" id="qrPdf">Descargar PDF</button>
        <a class="btn outline" href="${esc(enlace)}" target="_blank" rel="noopener">Abrir enlace</a>
      </div>
      ${inv.telefono ? '' : '<p class="hint">Sin teléfono cargado: WhatsApp se abre para que elijas el contacto.</p>'}`,
    actions: [
      { label: 'Regenerar QR', cls: 'outline', onClick: async (close) => {
        if (!(await confirmar('Se genera un QR nuevo y el anterior deja de servir (también el enlace que ya mandaste). ¿Seguir?', { ok: 'Regenerar', peligro: true }))) return;
        try {
          await api(`/invitados/${id}/regenerar`, { method: 'POST' });
          close();
          toast('QR regenerado: el anterior ya no sirve', { tipo: 'ok' });
          modalQR(id);
        } catch (e) {
          toastError(e);
        }
      } },
      { label: 'Cerrar', cls: 'primary', onClick: (c) => c() },
    ],
  });
  const archivo = `entrada-${norm(`${inv.apellido}-${inv.nombre}`).replace(/[^a-z0-9]+/g, '-')}`;
  $('#qrCopiar', m.el).onclick = async () => { await copiar(enlace); toast('Enlace copiado', { tipo: 'ok' }); };
  $('#qrPng', m.el).onclick = async () => {
    const c = await qrCanvas(inv.token, 800);
    c.toBlob((b) => descargarBlob(b, `${archivo}.png`), 'image/png');
  };
  $('#qrPdf', m.el).onclick = () => pdfEntradas([inv], archivo, inv.evento).catch(toastError);
}

async function exportarEntradasPdf() {
  const vis = invitadosFiltrados().filter((i) => !i.anulado);
  if (!vis.length) return toast('No hay entradas activas con esos filtros');
  if (vis.length > 300 && !(await confirmar(`Se van a generar ${vis.length} entradas; puede tardar un minuto. ¿Seguir?`, { ok: 'Generar' }))) return;
  toast(`Generando ${vis.length} entradas…`, { ms: 2500 });
  const ev = eventoActual();
  const lote = await api('/invitados/qr-lote', { method: 'POST', body: { evento_id: ev.id, ids: vis.map((i) => i.id) } });
  await pdfEntradas(lote, `entradas-${slugEvento(ev)}`, ev);
}

async function exportarInvitadosExcel() {
  const vis = invitadosFiltrados();
  if (!vis.length) return toast('No hay invitados con esos filtros');
  const COLOR = { ingreso: 'FFECFDF3', anulado: 'FFFEE2E2', pend: null };
  await excelSimple({
    archivo: `invitados-${slugEvento(eventoActual())}`,
    hoja: 'Invitados',
    titulo: `Invitados · ${eventoActual().nombre}`,
    subtitulo: subtituloReporte(descripcionFiltroInv()),
    columnas: [
      ['Apellido', 18], ['Nombre', 18], ['DNI', 12], ['Tipo', 11], ['Mesa / sector', 13], ['Acompañantes', 13], ['Personas', 10],
      ['Estado', 11], ['Ingreso', 17, 'dd/mm/yyyy hh:mm'], ['Puerta', 16], ['Registró', 18], ['Sin conexión', 12],
      ['Etiquetas', 22], ['Teléfono', 15], ['Email', 24], ['Observaciones', 30],
    ],
    filas: vis.map((i) => [
      i.apellido, i.nombre, i.dni, i.tipo, i.mesa, i.acompanantes, 1 + i.acompanantes,
      { ingreso: 'Ingresó', anulado: 'Anulado', pend: 'Pendiente' }[estadoInv(i)], fechaExcelLocal(i.ingreso), i.ingreso_puerta,
      i.ingreso_por || '', i.ingreso_offline ? 'Sí' : '', (i.etiquetas || []).join(', '), i.telefono, i.email, i.observaciones,
    ]),
    colorFila: (n) => COLOR[estadoInv(vis[n])],
  });
}

// ───────── Importación ─────────

const COLUMNAS_INV = {
  nombre: ['nombre', 'nombres'],
  apellido: ['apellido', 'apellidos'],
  dni: ['dni', 'documento', 'doc', 'nro de documento', 'numero de documento', 'n de documento', 'nro documento'],
  tipo: ['tipo', 'tipo de entrada', 'entrada', 'categoria'],
  mesa: ['mesa', 'sector', 'mesa o sector', 'mesa/sector', 'ubicacion'],
  acompanantes: ['acompanantes', 'acompanante', 'acomp', 'invitados adicionales'],
  email: ['email', 'e-mail', 'mail', 'correo', 'correo electronico'],
  telefono: ['telefono', 'tel', 'celular', 'whatsapp', 'movil'],
  observaciones: ['observaciones', 'obs', 'notas', 'comentarios'],
  etiquetas: ['etiquetas', 'etiqueta', 'grupo', 'grupos', 'invitado a', 'invitada a'],
};

function parsearCSV(texto) {
  const primera = texto.split(/\r?\n/)[0];
  const sep = [';', '\t', ','].sort((a, b) => primera.split(b).length - primera.split(a).length)[0];
  const filas = [];
  let fila = [];
  let celda = '';
  let comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i];
    if (comillas) {
      if (ch !== '"') celda += ch;
      else if (texto[i + 1] === '"') { celda += '"'; i++; }
      else comillas = false;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(celda); celda = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      fila.push(celda);
      filas.push(fila);
      fila = [];
      celda = '';
    } else celda += ch;
  }
  if (celda || fila.length) { fila.push(celda); filas.push(fila); }
  return filas;
}

const celdaTexto = (v) => {
  if (v == null) return '';
  if (v instanceof Date) return v.toLocaleDateString('es-AR');
  if (typeof v === 'object') return String(v.text ?? v.result ?? v.richText?.map((t) => t.text).join('') ?? v.hyperlink ?? '');
  return String(v);
};

// Lee un .xlsx o .csv y devuelve filas con las columnas reconocidas.
async function leerArchivoInvitados(file, simple = false) {
  const buf = await file.arrayBuffer();
  let tabla;
  if (/\.xlsx$/i.test(file.name)) {
    await cargarScript('/vendor/exceljs.min.js');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.worksheets[0];
    tabla = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => { tabla[n - 1] = Array.from(row.values).slice(1).map(celdaTexto); });
    tabla = Array.from(tabla, (f) => f || []);
  } else {
    let texto;
    try { texto = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { texto = new TextDecoder('windows-1252').decode(buf); }
    tabla = parsearCSV(texto.replace(/^﻿/, ''));
  }
  const iCab = tabla.findIndex((f) => f.some((c) => String(c).trim()));
  if (iCab < 0) throw new Error('El archivo está vacío');
  const claveCol = (h) => norm(h).replace(/[^a-z0-9/ ]/g, ' ').replace(/\s+/g, ' ').trim();
  const mapa = {};
  tabla[iCab].forEach((h, col) => {
    const k = claveCol(h);
    const campo = Object.keys(COLUMNAS_INV).find((c) => COLUMNAS_INV[c].includes(k));
    if (campo && !(campo in mapa)) mapa[campo] = col;
  });
  const faltan = (simple ? ['nombre'] : ['nombre', 'apellido', 'dni']).filter((c) => !(c in mapa));
  if (faltan.length) {
    throw new Error(`Faltan columnas obligatorias: ${faltan.join(', ')}. Encabezados encontrados: ${tabla[iCab].filter(Boolean).join(', ') || '(ninguno)'}`);
  }
  return tabla
    .slice(iCab + 1)
    .map((f, n) => ({ f, linea: iCab + n + 2 }))
    .filter(({ f }) => f.some((c) => String(c).trim()))
    .map(({ f, linea }) => {
      const fila = { _linea: linea };
      for (const [campo, col] of Object.entries(mapa)) fila[campo] = String(f[col] ?? '').trim();
      return fila;
    });
}

async function descargarPlantillaInvitados() {
  await cargarScript('/vendor/exceljs.min.js');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Invitados');
  ws.columns = ['Nombre', 'Apellido', 'DNI', 'Tipo', 'Mesa', 'Acompañantes', 'Email', 'Teléfono', 'Observaciones'].map((h) => ({ header: h, width: 16 }));
  ws.getRow(1).font = { bold: true };
  ws.addRow(['Ana', 'López', '30111222', 'VIP', '5', 2, 'ana@mail.com', '2614445566', '']);
  ws.addRow(['Juan', 'Pérez', '30222333', 'General', '', 0, '', '', 'Silla de ruedas']);
  const tipos = S.inv.ajustes.tipos_lista.join(',').replace(/"/g, '');
  for (let fila = 2; fila <= 2000; fila++) {
    ws.getCell(fila, 4).dataValidation = { type: 'list', allowBlank: true, formulae: [`"${tipos}"`] };
  }
  const buf = await wb.xlsx.writeBuffer();
  descargarBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'plantilla-invitados.xlsx');
}

// Lista pegada: un invitado por línea. Se ignoran viñetas y numeración; "+N" son acompañantes y "#Algo" etiquetas
// (por ejemplo "Pochi +2 #Cena #Baile").
function filasDesdeTexto(texto) {
  return String(texto || '')
    .split(/\r?\n/)
    .map((l, n) => ({ l: l.replace(/^\s*(?:[-*•·]|\d+\s*[.)-])\s*/, '').trim(), linea: n + 1 }))
    .filter(({ l }) => l)
    .map(({ l, linea }) => {
      const acomp = l.match(/\+\s*(\d{1,2})(?=\s|#|$)/);
      const sinAcomp = acomp ? l.slice(0, acomp.index) + ' ' + l.slice(acomp.index + acomp[0].length) : l;
      const [antes, ...etiquetas] = sinAcomp.split('#');
      const nombre = antes.trim().replace(/\s+/g, ' ');
      const [primero, ...resto] = nombre.split(' ');
      return {
        _linea: linea,
        nombre: primero,
        apellido: resto.join(' '),
        acompanantes: acomp ? Number(acomp[1]) : 0,
        etiquetas: etiquetas.map((t) => t.trim()).filter(Boolean),
      };
    });
}

function modalImportarInvitados() {
  const simple = esSimple();
  let filas = null;
  const m = modal({
    title: `${simple ? 'Cargar lista' : 'Importar invitados'} · ${eventoActual().nombre}`,
    wide: true,
    body: simple
      ? `
      <label class="field"><span>Pegá la lista: un invitado por línea</span>
        <textarea id="impTexto" rows="10" placeholder="Juan&#10;Pochi +2&#10;Héctor Pizarro"></textarea>
        <small>Alcanza con el nombre o apodo. Para sumar acompañantes, agregá “+N” (por ejemplo “Pochi +2”) y para etiquetas, “#” (por ejemplo “Pochi +2 #Cena #Baile”). Se ignoran las líneas vacías y las viñetas o números del principio.</small></label>
      <p class="hint" style="margin-top:12px">O subí un Excel/CSV con al menos la columna <b>Nombre</b> (Apellido, DNI, Mesa, Acompañantes, Etiquetas, Teléfono y Observaciones son opcionales).</p>
      <div class="toolbar" style="margin-top:6px"><input type="file" id="impArchivo" accept=".xlsx,.csv,text/csv"></div>
      <div id="impRes"></div>`
      : `
      <p class="hint">Excel (.xlsx) o CSV con una fila por invitado. Columnas obligatorias: <b>Nombre, Apellido y DNI</b>.
        Opcionales: Tipo, Mesa, Acompañantes, Etiquetas (separadas por coma), Email, Teléfono y Observaciones. Cada invitado nuevo recibe su QR automáticamente.</p>
      <div class="toolbar" style="margin-top:10px">
        <input type="file" id="impArchivo" accept=".xlsx,.csv,text/csv">
        <button class="btn sm" type="button" id="impPlantilla">Descargar plantilla</button>
      </div>
      <div id="impRes"></div>`,
    actions: [
      { label: 'Cancelar', cls: 'ghost', onClick: (c) => c() },
      {
        label: 'Importar',
        cls: 'primary',
        onClick: async (close, b) => {
          if (!filas) return;
          b.disabled = true;
          try {
            const r = await api('/invitados/importar', { method: 'POST', body: { evento_id: S.inv.eventoId, filas } });
            close();
            const salteadas = r.duplicados.length + r.errores.length;
            toast(`${r.importados} invitados ${simple ? 'cargados' : 'importados con su QR'}${salteadas ? ` · ${salteadas} filas salteadas` : ''}`, { tipo: 'ok' });
            await refrescarCatalogo();
            await recargarInvitados(true);
            pintarInvitados();
          } catch (e) {
            toastError(e);
            b.disabled = false;
          }
        },
      },
    ],
  });
  const boton = $('footer .primary', m.el);
  boton.disabled = true;
  const res = $('#impRes', m.el);
  // Prueba la carga en el servidor (sin guardar) y muestra cuántos entran, duplicados y errores.
  const revisar = async (leidas, origen) => {
    filas = null;
    boton.disabled = true;
    if (!leidas.length) return (res.innerHTML = '');
    res.innerHTML = '<p class="hint">Revisando…</p>';
    const r = await api('/invitados/importar', { method: 'POST', body: { evento_id: S.inv.eventoId, filas: leidas, probar: true } });
    const lista = (titulo, items, cls) =>
      items.length
        ? `<details class="imp-det" ${items.length <= 8 ? 'open' : ''}><summary class="${cls}">${titulo} (${items.length})</summary><ul>${items
            .slice(0, 200)
            .map((x) => `<li>${esc(x)}</li>`)
            .join('')}${items.length > 200 ? `<li>… y ${items.length - 200} más</li>` : ''}</ul></details>`
        : '';
    const personas = leidas.reduce((s, x) => s + 1 + (Number(x.acompanantes) || 0), 0);
    res.innerHTML = `
      <p class="imp-ok">${r.validos ? `✔ ${r.validos} invitados listos para cargar` : 'No hay filas válidas para cargar'} <small>(de ${leidas.length} ${origen}${simple ? ` · ${personas} personas con acompañantes` : ''})</small></p>
      ${r.validos && r.etiquetas_nuevas?.length ? `<p class="hint">🏷 Etiquetas nuevas que se van a agregar a la lista del evento: ${chipsEtiquetas(r.etiquetas_nuevas)}</p>` : ''}
      ${lista('Duplicados que se van a saltear', r.duplicados, 'imp-warn')}
      ${lista('Filas con errores que se van a saltear', r.errores, 'imp-bad')}`;
    if (r.validos) {
      filas = leidas;
      boton.disabled = false;
      boton.textContent = `${simple ? 'Cargar' : 'Importar'} ${r.validos}`;
    }
  };
  $('#impPlantilla', m.el) && ($('#impPlantilla', m.el).onclick = () => descargarPlantillaInvitados().catch(toastError));
  if (simple) {
    let espera;
    $('#impTexto', m.el).oninput = (e) => {
      clearTimeout(espera);
      espera = setTimeout(() => revisar(filasDesdeTexto(e.target.value), 'líneas').catch((ex) => (res.innerHTML = `<p class="err">${esc(ex.message)}</p>`)), 400);
    };
    setTimeout(() => $('#impTexto', m.el)?.focus(), 30);
  }
  $('#impArchivo', m.el).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return revisar([], 'filas');
    res.innerHTML = '<p class="hint">Revisando el archivo…</p>';
    try {
      await revisar(await leerArchivoInvitados(file, simple), 'filas');
    } catch (ex) {
      res.innerHTML = `<p class="err">${esc(ex.message)}</p>`;
    }
  };
}

// ───────── Tipos de entrada (ABM) ─────────

async function tabTipos() {
  const gestionar = can('invitados.gestionar');
  const tipos = await api('/tipos');
  $('#iCont').innerHTML = `
    <div class="toolbar barra-acciones">
      <span class="contador">${tipos.length} tipos · el primero según el orden es el que se usa si no se indica uno</span>
      ${gestionar ? '<button class="btn primary sm" id="tNuevo">+ Nuevo tipo</button>' : ''}
    </div>
    <div class="cards" id="tLista">${tipos
      .map(
        (t) => `<div class="card" data-id="${t.id}">
          <div class="colorbar" style="background:${esc(t.color)}"></div>
          <div class="main">
            <div class="t">${etiquetaTipo(t.nombre, t.color)} <span class="contador">orden ${t.orden}</span></div>
            <div class="d"><b>${t.total}</b> invitado(s) · ${t.ingresaron} ingresaron · ${t.pendientes} pendientes${t.anulados ? ` · ${t.anulados} anulados` : ''}</div>
          </div>
          ${gestionar ? `<div class="acts">
            <button class="btn sm" data-act="editar">Editar</button>
            ${t.total ? '<button class="btn sm" data-act="reasignar">Reasignar invitados</button>' : ''}
            <button class="btn sm ghost" data-act="borrar">Eliminar</button>
          </div>` : ''}
        </div>`,
      )
      .join('')}</div>`;
  if (!gestionar) return;
  const refrescar = async () => {
    S.inv.ajustes = await api('/ajustes');
    S.inv.firma = ''; // la lista de invitados se vuelve a bajar con los nombres nuevos
    tabTipos();
  };
  $('#tNuevo').onclick = () => modalTipo(null, tipos, refrescar);
  $('#tLista').onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const t = tipos.find((x) => x.id === Number(b.closest('.card').dataset.id));
    if (b.dataset.act === 'editar') return modalTipo(t, tipos, refrescar);
    if (b.dataset.act === 'reasignar') return modalReasignar(t, tipos, false, refrescar);
    // Con invitados asignados no se puede borrar: se ofrece reasignarlos y borrar en un paso.
    if (t.total) return modalReasignar(t, tipos, true, refrescar);
    if (!(await confirmar(`¿Eliminar el tipo “${t.nombre}”?`, { ok: 'Eliminar', peligro: true }))) return;
    try {
      await api(`/tipos/${t.id}`, { method: 'DELETE' });
      toast('Tipo eliminado');
      refrescar();
    } catch (ex) {
      toastError(ex);
    }
  };
}

function modalTipo(t, tipos, listo) {
  const siguiente = Math.max(0, ...tipos.map((x) => x.orden)) + 1;
  formModal({
    title: t ? `Editar tipo “${t.nombre}”` : 'Nuevo tipo de entrada',
    fields: [
      {
        name: 'nombre',
        label: 'Nombre',
        value: t?.nombre,
        required: true,
        placeholder: 'Ej: VIP, Platea, Prensa',
        hint: t?.total ? `Si lo renombrás, se actualizan sus ${t.total} invitado(s).` : '',
      },
      { name: 'color', label: 'Color', type: 'color', value: t?.color || '#16a34a', half: true, hint: 'Se ve en la lista, en la puerta y en la entrada.' },
      { name: 'orden', label: 'Orden', type: 'number', value: t?.orden ?? siguiente, half: true, attrs: 'min="0" max="999"' },
    ],
    onSubmit: async (v, close) => {
      const r = await api(t ? `/tipos/${t.id}` : '/tipos', { method: t ? 'PUT' : 'POST', body: v });
      close();
      toast(r.movidos ? `Tipo guardado · ${r.movidos} invitado(s) actualizados` : 'Tipo guardado', { tipo: 'ok' });
      listo();
    },
  });
}

function modalReasignar(t, tipos, eliminar, listo) {
  const otros = tipos.filter((x) => x.id !== t.id);
  if (!otros.length) return toast('Creá otro tipo para poder reasignar los invitados');
  formModal({
    title: `Reasignar invitados de “${t.nombre}”`,
    submit: eliminar ? 'Reasignar y eliminar' : 'Reasignar',
    fields: [
      { name: 'destino_id', label: `Pasar sus ${t.total} invitado(s) a`, type: 'select', value: otros[0].id, options: otros.map((x) => ({ value: x.id, label: x.nombre })) },
      { name: 'eliminar', label: `Eliminar “${t.nombre}” después de reasignar`, type: 'checkbox', value: eliminar },
    ],
    extra: '<p class="hint">Los QR no cambian: sólo se actualiza el tipo de entrada de cada invitado.</p>',
    onSubmit: async (v, close) => {
      const r = await api(`/tipos/${t.id}/reasignar`, { method: 'POST', body: { destino_id: Number(v.destino_id) } });
      if (v.eliminar) await api(`/tipos/${t.id}`, { method: 'DELETE' });
      close();
      toast(`${r.movidos} invitado(s) reasignados${v.eliminar ? ` y “${t.nombre}” eliminado` : ''}`, { tipo: 'ok' });
      listo();
    },
  });
}

// ───────── Historial de escaneos ─────────

async function tabEscaneos() {
  const cont = $('#iCont');
  const F = (S.esc ??= { q: '', resultado: '', puerta: '', filas: [] });
  cont.innerHTML = `
    <div class="toolbar">
      <input class="search" type="search" id="eQ" placeholder="Buscar por invitado, DNI o usuario…" value="${esc(F.q)}">
      <select class="filtro" id="eRes"></select><select class="filtro" id="ePuerta"></select>
    </div>
    <div class="toolbar barra-acciones"><span class="contador" id="eCuenta"></span><button class="btn sm" id="eExcel">📊 Excel</button></div>
    <div class="tabla-wrap"><table class="tabla"><thead><tr><th>Hora</th><th>Resultado</th><th>Invitado</th><th>Puerta</th><th>Usuario</th><th>Detalle</th></tr></thead><tbody id="eTb"></tbody></table></div>`;
  const filtradas = () => {
    const q = norm(F.q);
    return F.filas.filter(
      (f) =>
        (!F.resultado || f.resultado === F.resultado) &&
        (!F.puerta || f.puerta === F.puerta) &&
        (!q || norm(`${f.apellido} ${f.nombre} ${f.dni} ${f.usuario} ${f.codigo}`).includes(q)),
    );
  };
  const pintar = () => {
    $('#eRes').innerHTML = `<option value="">Todos los resultados</option>${Object.entries(RESULTADOS)
      .map(([k, [l]]) => `<option value="${k}" ${F.resultado === k ? 'selected' : ''}>${l}</option>`)
      .join('')}`;
    const puertas = [...new Set(F.filas.map((f) => f.puerta).filter(Boolean))].sort();
    $('#ePuerta').innerHTML = `<option value="">Todas las puertas</option>${puertas
      .map((p) => `<option ${F.puerta === p ? 'selected' : ''}>${esc(p)}</option>`)
      .join('')}`;
    const vis = filtradas();
    $('#eCuenta').textContent = `${vis.length} escaneos${F.filas.length >= 3000 ? ' (últimos 3000)' : ''}`;
    $('#eTb').innerHTML =
      vis
        .slice(0, 500)
        .map((f) => {
          const [l, cls] = RESULTADOS[f.resultado] || [f.resultado, 'gray'];
          const quien = f.apellido ? `${esc(f.apellido)}, ${esc(f.nombre)} <small class="contador">DNI ${esc(f.dni)} · ${esc(f.tipo)}</small>` : `<small class="contador">Código ${esc(f.codigo || '—')}…</small>`;
          return `<tr><td class="nw">${fmtFechaHora(f.momento)}</td><td class="nw"><span class="b ${cls}">${l}</span>${f.offline ? ' <span class="b gray">sin conexión</span>' : ''}</td>
            <td>${quien}</td><td class="nw">${esc(f.puerta)} <small class="contador">${esc(f.metodo)}</small></td><td class="nw">${esc(f.usuario || '—')}</td><td>${esc(f.detalle)}</td></tr>`;
        })
        .join('') || '<tr><td colspan="6" class="contador">Sin escaneos para mostrar.</td></tr>';
  };
  const cargar = async () => {
    F.filas = await api(`/escaneos?evento=${S.inv.eventoId}`);
    pintar();
  };
  await cargar();
  $('#eQ').oninput = (e) => { F.q = e.target.value; pintar(); };
  $('#eRes').onchange = (e) => { F.resultado = e.target.value; pintar(); };
  $('#ePuerta').onchange = (e) => { F.puerta = e.target.value; pintar(); };
  $('#eExcel').onclick = () => {
    const vis = filtradas();
    if (!vis.length) return toast('No hay escaneos con esos filtros');
    const filtro = [F.resultado ? RESULTADOS[F.resultado][0] : 'Todos los resultados', F.puerta, F.q && `Búsqueda “${F.q}”`].filter(Boolean).join(' · ');
    excelSimple({
      archivo: `escaneos-${slugEvento(eventoActual())}`,
      hoja: 'Historial de escaneos',
      titulo: `Historial de escaneos · ${eventoActual().nombre}`,
      subtitulo: subtituloReporte(filtro),
      columnas: [['Hora', 17, 'dd/mm/yyyy hh:mm:ss'], ['Resultado', 18], ['Sin conexión', 12], ['Apellido', 18], ['Nombre', 18], ['DNI', 12], ['Tipo', 11], ['Puerta', 16], ['Método', 10], ['Usuario', 18], ['Código leído', 14], ['Detalle', 40]],
      filas: vis.map((f) => [fechaExcelLocal(f.momento), RESULTADOS[f.resultado]?.[0] || f.resultado, f.offline ? 'Sí' : '', f.apellido || '', f.nombre || '', f.dni || '', f.tipo || '', f.puerta, f.metodo, f.usuario || '', f.codigo, f.detalle]),
      colorFila: (n) => (vis[n].resultado === 'valido' ? 'FFECFDF3' : 'FFFEE2E2'),
    }).catch(toastError);
  };
  S.timer = setInterval(() => !document.hidden && cargar().catch(() => {}), 10000);
}

// ───────── Eventos (ABM) ─────────

async function tabEventos() {
  const I = S.inv;
  const gestionar = can('invitados.gestionar');
  const eventos = I.eventos;
  $('#iCont').innerHTML = `
    <div class="toolbar barra-acciones">
      <span class="contador">${eventos.length ? `${eventos.length} evento(s). Cada uno tiene sus invitados, fechas de validez, puertas y mensaje.` : ''}</span>
      ${gestionar ? '<button class="btn primary sm" id="evNuevo">+ Nuevo evento</button>' : ''}
    </div>
    ${eventos.length ? '' : `<div class="vacio"><h3>Todavía no hay eventos</h3>${gestionar ? 'Creá el primero con “+ Nuevo evento” y después cargá sus invitados.' : 'Pedile a un jefe que cree el evento.'}</div>`}
    <div class="cards" id="evLista">${eventos
      .map((e) => {
        const est = estadoEvento(e);
        return `<div class="card ${e.archivado ? 'inactivo' : ''} ${e.id === I.eventoId ? 'ev-actual' : ''}" data-id="${e.id}">
          <div class="main">
            <div class="t">${esc(e.nombre)} <span class="b ${est.cls}">${est.txt}</span>${e.modo === 'simple' ? ' <span class="b gray">Lista simple</span>' : ''}${e.id === I.eventoId ? ' <span class="b ok">Seleccionado</span>' : ''}</div>
            <div class="d">${esc(textoVentana(e).replace(/^Válida /, 'Válido ') || 'Sin fechas de validez')}${e.lugar ? ` · 📍 ${esc(e.lugar)}` : ''} · Puertas: ${esc(e.puertas.join(', '))}</div>
            <div class="d"><b>${e.activos}</b> invitado(s) · ${e.personas} personas · ${e.ingresaron} ingresaron</div>
            ${e.etiquetas?.length ? `<div class="d">🏷 ${e.etiquetas.map((x) => `<span class="etq" style="--c:${esc(x.color)}">${esc(x.nombre)}</span>`).join(' ')}</div>` : ''}
          </div>
          <div class="acts">
            <button class="btn sm primary" data-act="ver">Ver invitados</button>
            ${gestionar ? `<button class="btn sm" data-act="editar">Editar</button>
              ${eventos.length > 1 ? '<button class="btn sm" data-act="copiar">Traer invitados de…</button>' : ''}
              <button class="btn sm ghost" data-act="archivar">${e.archivado ? 'Desarchivar' : 'Archivar'}</button>
              <button class="btn sm ghost" data-act="borrar">Eliminar</button>` : ''}
          </div>
        </div>`;
      })
      .join('')}</div>`;
  const recargar = async (id) => {
    I.eventos = await api('/eventos');
    if (id) cambiarEvento(id, 'eventos');
    else vistaInvitados();
  };
  if (gestionar) $('#evNuevo').onclick = () => modalEvento(null, (e) => recargar(e.id));
  $('#evLista').onclick = async (ev) => {
    const b = ev.target.closest('[data-act]');
    if (!b) return;
    const e = eventos.find((x) => x.id === Number(b.closest('.card').dataset.id));
    switch (b.dataset.act) {
      case 'ver':
        return cambiarEvento(e.id, 'lista');
      case 'editar':
        return modalEvento(e, () => recargar());
      case 'copiar':
        return modalCopiarInvitados(e, eventos, () => recargar(e.id));
      case 'archivar':
        try {
          await api(`/eventos/${e.id}/archivar`, { method: 'POST', body: { archivar: !e.archivado } });
          toast(e.archivado ? 'Evento desarchivado' : 'Evento archivado: ya no aparece en la puerta', { tipo: 'ok' });
          recargar();
        } catch (ex) {
          toastError(ex);
        }
        return;
      case 'borrar':
        return modalBorrarEvento(e, () => {
          if (I.eventoId === e.id) I.eventoId = null;
          recargar();
        });
    }
  };
}

function modalEvento(e, listo) {
  formModal({
    title: e ? `Editar “${e.nombre}”` : 'Nuevo evento',
    wide: true,
    fields: [
      { name: 'nombre', label: 'Nombre del evento', value: e?.nombre, required: true, placeholder: 'Ej: Mendotaku 2026 · Sábado' },
      {
        name: 'modo',
        label: 'Cómo se controla el ingreso',
        type: 'select',
        value: e?.modo || 'qr',
        options: [
          { value: 'qr', label: 'Con QR: entradas personales, tipos de entrada y escaneo' },
          { value: 'simple', label: 'Lista simple: sin QR, en la puerta se tilda a cada invitado' },
        ],
        hint: 'La lista simple es ideal para eventos privados: alcanza con el nombre de cada invitado (DNI y apellido opcionales).',
      },
      { name: 'desde', label: 'QR válidos desde', type: 'datetime-local', value: aInputLocal(e?.desde), half: true },
      { name: 'hasta', label: 'QR válidos hasta', type: 'datetime-local', value: aInputLocal(e?.hasta), half: true, hint: 'Fuera de este rango la puerta da “Fuera de horario”. Vacío = sin límite.' },
      { name: 'lugar', label: 'Lugar', value: e?.lugar, placeholder: 'Ej: Nave Cultural, Mendoza' },
      { name: 'puertas', label: 'Puertas (una por línea)', type: 'textarea', value: e ? e.puertas.join('\n') : 'Puerta principal', rows: 3, half: true },
      {
        name: 'mensaje',
        label: 'Mensaje de WhatsApp',
        type: 'textarea',
        value: e?.mensaje || S.inv.ajustes.mensaje_def,
        rows: 3,
        half: true,
        hint: 'Podés usar {nombre}, {apellido}, {evento}, {enlace}, {tipo}, {mesa} y {acompanantes}.',
      },
    ],
    extra: editorEtiquetas(e?.etiquetas),
    onMount: (form) => activarEditorEtiquetas(form),
    onSubmit: async (v, close, form) => {
      const etiquetas = leerEditorEtiquetas(form);
      // Quitar una etiqueta la borra de los invitados que la tengan: se confirma.
      const quedan = new Set(etiquetas.flatMap((x) => [x.antes, x.nombre].filter(Boolean).map((n) => n.toLowerCase())));
      const quitadas = (e?.etiquetas || []).map((x) => x.nombre).filter((n) => !quedan.has(n.toLowerCase()));
      if (quitadas.length && !(await confirmar(`Vas a quitar ${quitadas.map((n) => `“${n}”`).join(', ')}: se borra${quitadas.length > 1 ? 'n' : ''} de los invitados que la tengan. ¿Seguir?`, { ok: 'Quitar y guardar', peligro: true }))) return;
      const body = { ...v, etiquetas, desde: desdeInputLocal(v.desde), hasta: desdeInputLocal(v.hasta) };
      const r = await api(e ? `/eventos/${e.id}` : '/eventos', { method: e ? 'PUT' : 'POST', body });
      close();
      toast(e ? 'Evento guardado' : 'Evento creado: ya podés cargar sus invitados', { tipo: 'ok' });
      listo(r);
    },
  });
}

function modalCopiarInvitados(destino, eventos, listo) {
  const otros = eventos.filter((x) => x.id !== destino.id && x.total);
  if (!otros.length) return toast('No hay otro evento con invitados para traer');
  formModal({
    title: `Traer invitados a “${destino.nombre}”`,
    submit: 'Traer invitados',
    fields: [{ name: 'desde_id', label: 'Desde el evento', type: 'select', value: otros[0].id, options: otros.map((x) => ({ value: x.id, label: `${etiquetaEvento(x)} (${x.activos} invitados)` })) }],
    extra: '<p class="hint">Se copian los invitados no anulados con todos sus datos. Cada copia recibe un QR nuevo, distinto del del otro evento. Los DNI que ya estén en este evento se saltean.</p>',
    onSubmit: async (v, close) => {
      const r = await api(`/eventos/${destino.id}/copiar`, { method: 'POST', body: { desde_id: Number(v.desde_id) } });
      close();
      toast(`${r.copiados} invitado(s) agregados${r.salteados ? ` · ${r.salteados} ya estaban` : ''}. Acordate de enviarles su QR nuevo.`, { tipo: 'ok', ms: 6000 });
      listo();
    },
  });
}

function modalBorrarEvento(e, listo) {
  formModal({
    title: `Eliminar “${e.nombre}”`,
    submit: 'Eliminar evento',
    fields: e.total ? [{ name: 'confirmar', label: `Escribí el nombre del evento para confirmar`, required: true, attrs: 'autocomplete="off"' }] : [],
    extra: e.total
      ? `<p class="hint">Se eliminan sus <b>${e.total} invitados</b>, sus QR y el historial de escaneos. No se puede deshacer: exportá antes lo que necesites. Si sólo querés sacarlo de la puerta, usá <b>Archivar</b>.</p>`
      : '<p class="hint">El evento no tiene invitados.</p>',
    onSubmit: async (v, close) => {
      const r = await api(`/eventos/${e.id}`, { method: 'DELETE', body: v });
      close();
      toast(`Evento eliminado${r.borrados ? ` con ${r.borrados} invitados` : ''}`, { tipo: 'ok' });
      listo();
    },
  });
}

// ═════════════════════════ Puerta (escaneo) ═════════════════════════
// Con señal, cada lectura se valida en el servidor. Si la red falla, se valida contra la lista
// descargada (hash del token) y el ingreso queda en una cola que se sincroniza al volver la señal.

const P = {};
const leerJSON = (k, def) => {
  try { return JSON.parse(store.get(k)) ?? def; } catch { return def; }
};
function guardarJSON(k, v) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch {
    toast('El celular no tiene espacio para guardar la lista sin conexión', { tipo: 'error' });
    return false;
  }
}

async function apiPuerta(ruta, body, ms = 4000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch('/api' + ruta, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + S.token, ...encabezadoCliente() },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) { salir(); throw new Error('Sesión vencida: volvé a ingresar'); }
    if (!res.ok) throw Object.assign(new Error(data?.error || `Error ${res.status}`), { status: res.status });
    marcarRed(true);
    return data;
  } catch (e) {
    if (e.name === 'AbortError' || e instanceof TypeError) {
      marcarRed(false);
      throw Object.assign(new Error('Sin conexión'), { offline: true });
    }
    throw e;
  } finally {
    clearTimeout(t);
  }
}

const claveCache = () => `puerta_cache_${P.eventoId}`;

async function sha256(texto) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const tokenDe = (s) => {
  const t = String(s ?? '').trim().split('/').pop().split('?')[0];
  return /^[A-Za-z0-9_-]{16,64}$/.test(t) ? t : null;
};

function marcarRed(online) {
  if (P.online === online) return;
  P.online = online;
  pintarEstadoPuerta();
  if (online) sincronizarCola();
}

async function vistaPuerta() {
  const v = $('#view');
  Object.keys(P).forEach((k) => delete P[k]);
  P.online = navigator.onLine;
  // Eventos guardados por cliente, por si un administrador general alterna entre clientes en el mismo celular.
  const claveEventos = `puerta_eventos_${S.user.cliente_id || S.clienteId}`;
  let eventos = leerJSON(claveEventos, []);
  try {
    eventos = (await apiPuerta('/eventos')).filter((e) => !e.archivado);
    guardarJSON(claveEventos, eventos);
  } catch { /* sin conexión: se usan los últimos eventos guardados */ }
  if (!eventos.length) {
    v.innerHTML = `<div class="pt"><div class="pt-res espera"><div class="pt-tit">No hay eventos activos</div>
      <small>${navigator.onLine ? 'Pedile a un jefe que cree el evento en Invitados → Eventos.' : 'Sin conexión y sin eventos guardados en este celular.'}</small></div></div>`;
    return;
  }
  P.eventoId = Number(store.get('puerta_evento'));
  if (!eventos.some((e) => e.id === P.eventoId)) P.eventoId = eventoPorDefecto(eventos).id;
  const evento = eventos.find((e) => e.id === P.eventoId);
  usarCatalogo(evento);
  const puertas = evento.puertas.length ? evento.puertas : ['Puerta principal'];
  P.puerta = puertas.includes(store.get('puerta_sel')) ? store.get('puerta_sel') : puertas[0];
  if (evento.modo === 'simple') return vistaPuertaSimple(v, eventos, puertas);

  v.innerHTML = `
    <div class="pt">
      <select id="ptEvento" class="pt-evento" aria-label="Evento">${eventos.map((e) => `<option value="${e.id}" ${e.id === P.eventoId ? 'selected' : ''}>${esc(etiquetaEvento(e))}</option>`).join('')}</select>
      <div class="pt-barra">
        <select id="ptPuerta" aria-label="Puerta">${puertas.map((p) => `<option ${p === P.puerta ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
        <span id="ptRed" class="pt-red"></span>
      </div>
      <div class="pt-cont" id="ptCont"></div>
      <div class="pt-cam">
        <video id="ptVideo" playsinline muted></video>
        <div class="pt-marco" aria-hidden="true"></div>
        <div class="pt-cam-msg" id="ptCamMsg">
          <button class="btn primary big" id="ptIniciar" type="button">📷 Activar cámara</button>
          <small>También funciona con lectores QR USB o Bluetooth: escaneá y listo.</small>
        </div>
        <div class="pt-cam-acts" id="ptCamActs" hidden>
          <button type="button" id="ptLinterna" hidden aria-label="Linterna">🔦</button>
          <button type="button" id="ptPausa" aria-label="Apagar cámara">✕</button>
        </div>
      </div>
      <div id="ptRes" class="pt-res espera" aria-live="assertive"></div>
      <div class="pt-manual">
        <input id="ptBuscar" class="search" type="search" placeholder="¿No se puede leer? Buscá por DNI o apellido…" autocomplete="off">
        <div id="ptResultados"></div>
      </div>
      <div class="pt-sync" id="ptSync"></div>
    </div>`;
  mostrarEspera();

  $('#ptPuerta').onchange = (e) => { P.puerta = e.target.value; store.set('puerta_sel', P.puerta); };
  // Cambiar de evento recarga la pantalla con sus puertas y su lista sin conexión.
  $('#ptEvento').onchange = (e) => { store.set('puerta_evento', e.target.value); render(); };
  $('#ptIniciar').onclick = iniciarCamara;
  $('#ptPausa').onclick = detenerCamara;
  $('#ptLinterna').onclick = alternarLinterna;
  $('#ptBuscar').oninput = (e) => { clearTimeout(P.tBuscar); P.tBuscar = setTimeout(() => buscarManual(e.target.value), 250); };
  // Un lector USB escribe el código y Enter: si cae en el buscador, igual se procesa.
  $('#ptBuscar').onkeydown = (e) => {
    if (e.key === 'Enter' && tokenDe(e.target.value) && !/^\d+$/.test(e.target.value.trim())) {
      procesarLectura(e.target.value, 'lector');
      e.target.value = '';
      $('#ptResultados').innerHTML = '';
    }
  };
  $('#ptSync').onclick = (e) => {
    const b = e.target.closest('[data-sync]');
    if (!b) return;
    if (b.dataset.sync === 'lista') actualizarListaOffline(true);
    if (b.dataset.sync === 'cola') sincronizarCola(true);
    if (b.dataset.sync === 'limpiar') { guardarJSON('puerta_conflictos', []); pintarEstadoPuerta(); }
  };

  // Lector USB/Bluetooth como teclado: teclas muy seguidas y Enter al final.
  let buffer = '';
  let ultima = 0;
  const onKey = (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const t = performance.now();
    if (t - ultima > 80) buffer = '';
    ultima = t;
    if (e.key === 'Enter') {
      if (buffer.length >= 16) procesarLectura(buffer, 'lector');
      buffer = '';
    } else if (e.key.length === 1) buffer += e.key;
  };
  const onRed = () => marcarRed(navigator.onLine);
  document.addEventListener('keydown', onKey);
  window.addEventListener('online', onRed);
  window.addEventListener('offline', onRed);
  P.intSync = setInterval(() => sincronizarCola(), 8000);
  P.intLista = setInterval(() => !document.hidden && actualizarListaOffline(), 60000);
  S.limpiar = () => {
    detenerCamara();
    clearInterval(P.intSync);
    clearInterval(P.intLista);
    clearTimeout(P.tRes);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('online', onRed);
    window.removeEventListener('offline', onRed);
  };
  pintarEstadoPuerta();
  await actualizarListaOffline();
  sincronizarCola();
}

// ───────── Puerta en modo lista simple: la lista completa para tildar a cada invitado ─────────
// Usa la misma lista sin conexión y el mismo registro que la puerta con QR (ingreso manual por id),
// así funciona igual sin señal y los ingresos quedan en el historial.

async function vistaPuertaSimple(v, eventos, puertas) {
  P.modoSimple = true;
  P.filtro = 'pend';
  P.q = '';
  P.etq = '';
  v.innerHTML = `
    <div class="pt">
      <select id="ptEvento" class="pt-evento" aria-label="Evento">${eventos.map((e) => `<option value="${e.id}" ${e.id === P.eventoId ? 'selected' : ''}>${esc(etiquetaEvento(e))}</option>`).join('')}</select>
      <div class="pt-barra">
        <select id="ptPuerta" aria-label="Puerta">${puertas.map((p) => `<option ${p === P.puerta ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
        <span id="ptRed" class="pt-red"></span>
      </div>
      <div class="pt-cont" id="ptCont"></div>
      <div id="ptRes" class="pt-res espera pt-res-chica" aria-live="assertive"></div>
      <input id="psBuscar" class="search pt-buscar" type="search" placeholder="Buscar invitado…" autocomplete="off">
      <div class="pills small ps-filtros" id="psFiltros"></div>
      <div class="etq-filtros pt-etqs" id="psEtq" hidden></div>
      <div id="psLista" class="ps-lista"></div>
      <div class="pt-sync" id="ptSync"></div>
    </div>`;
  mostrarEspera();
  $('#ptPuerta').onchange = (e) => { P.puerta = e.target.value; store.set('puerta_sel', P.puerta); };
  $('#ptEvento').onchange = (e) => { store.set('puerta_evento', e.target.value); render(); };
  $('#psBuscar').oninput = (e) => {
    P.q = e.target.value;
    // Al buscar se muestran todos (también los que ya llegaron), para encontrar a cualquiera.
    if (P.q.trim() && P.filtro !== 'todos') P.filtro = 'todos';
    pintarListaSimple();
  };
  $('#psEtq').onclick = (e) => {
    const b = e.target.closest('[data-etq]');
    if (b) { P.etq = P.etq === b.dataset.etq ? '' : b.dataset.etq; pintarListaSimple(); }
  };
  $('#psFiltros').onclick = (e) => {
    const b = e.target.closest('[data-f]');
    if (b) { P.filtro = b.dataset.f; pintarListaSimple(); }
  };
  $('#psLista').onclick = async (e) => {
    const b = e.target.closest('[data-id]');
    if (!b || b.disabled) return;
    b.disabled = true;
    await registrarManual(Number(b.dataset.id));
    pintarListaSimple();
  };
  $('#ptSync').onclick = (e) => {
    const b = e.target.closest('[data-sync]');
    if (!b) return;
    if (b.dataset.sync === 'lista') actualizarListaOffline(true).then(pintarListaSimple);
    if (b.dataset.sync === 'cola') sincronizarCola(true);
    if (b.dataset.sync === 'limpiar') { guardarJSON('puerta_conflictos', []); pintarEstadoPuerta(); }
  };
  const onRed = () => marcarRed(navigator.onLine);
  window.addEventListener('online', onRed);
  window.addEventListener('offline', onRed);
  P.intSync = setInterval(() => sincronizarCola(), 8000);
  // Con varias personas en la puerta, la lista se refresca seguido para ver lo que marcan los demás.
  P.intLista = setInterval(() => !document.hidden && !P.ocupado && actualizarListaOffline().then(pintarListaSimple), 10000);
  S.limpiar = () => {
    clearInterval(P.intSync);
    clearInterval(P.intLista);
    clearTimeout(P.tRes);
    window.removeEventListener('online', onRed);
    window.removeEventListener('offline', onRed);
  };
  pintarEstadoPuerta();
  pintarListaSimple();
  await actualizarListaOffline();
  pintarListaSimple();
  sincronizarCola();
}

function pintarListaSimple() {
  const caja = $('#psLista');
  if (!caja) return;
  const cache = leerJSON(claveCache(), null);
  const activos = (cache?.invitados || []).filter((i) => !i.anulado).sort((a, b) => nombreVisible(a, true).localeCompare(nombreVisible(b, true), 'es'));
  // Grupos por etiqueta con cuántos llegaron; elegir uno deja la lista (y los contadores) sólo con ese grupo.
  const etqs = etiquetasDeLista(activos);
  if (P.etq && !etqs.includes(P.etq)) P.etq = '';
  $('#psEtq').hidden = !etqs.length;
  $('#psEtq').innerHTML = etqs
    .map((t) => {
      const g = activos.filter((i) => (i.etiquetas || []).includes(t));
      return `<button type="button" class="etq-btn ${P.etq === t ? 'on' : ''}" data-etq="${esc(t)}" style="--c:${colorEtiqueta(t)}">${esc(t)} <small>${g.filter((i) => i.ingreso).length}/${g.length}</small></button>`;
    })
    .join('');
  const todos = P.etq ? activos.filter((i) => (i.etiquetas || []).includes(P.etq)) : activos;
  const llegaron = todos.filter((i) => i.ingreso);
  const FILTROS = [['pend', `Faltan (${todos.length - llegaron.length})`], ['ok', `Llegaron (${llegaron.length})`], ['todos', `Todos (${todos.length})`]];
  $('#psFiltros').innerHTML = FILTROS.map(([k, l]) => `<button class="pill ${P.filtro === k ? 'on' : ''}" data-f="${k}" type="button">${l}</button>`).join('');
  const q = norm(P.q).trim();
  const vis = todos.filter(
    (i) =>
      (P.filtro === 'todos' || (P.filtro === 'ok' ? i.ingreso : !i.ingreso)) &&
      (!q || norm(`${i.nombre} ${i.apellido} ${i.apellido} ${i.nombre} ${(i.etiquetas || []).join(' ')}`).includes(q) || (i.dni && i.dni.includes(q.replace(/\D/g, '') || '§'))),
  );
  caja.innerHTML = cache
    ? vis
        .map((i) => {
          const detalle = i.ingreso ? `Llegó ${fmtHora(i.ingreso)}` : [i.mesa && `Mesa ${esc(i.mesa)}`, i.observaciones && `📝 ${esc(i.observaciones)}`].filter(Boolean).join(' · ');
          return `<button class="ps-fila ${i.ingreso ? 'ok' : ''}" type="button" data-id="${i.id}" ${i.ingreso ? 'disabled' : ''}>
            <span class="ps-check" aria-hidden="true">${i.ingreso ? '✓' : ''}</span>
            <span class="ps-nom"><span>${esc(nombreVisible(i, true))}${i.acompanantes ? ` <b class="ps-acomp">+${i.acompanantes}</b>` : ''} ${chipsEtiquetas(i.etiquetas)}</span>${detalle ? `<small>${detalle}</small>` : ''}</span>
          </button>`;
        })
        .join('') ||
      `<p class="hint ps-vacio">${q ? 'Nadie coincide con la búsqueda.' : P.filtro === 'pend' ? '¡Llegaron todos!' : 'Todavía no llegó nadie.'}</p>`
    : '<p class="hint ps-vacio">Cargando la lista…</p>';
}

async function actualizarListaOffline(avisar = false) {
  try {
    const data = await apiPuerta(`/puerta/offline?evento=${P.eventoId}`, null, 20000);
    // Lo que está en la cola todavía no llegó al servidor: se conserva marcado como ingresado.
    const cola = leerJSON('puerta_cola', []);
    for (const it of cola.filter((x) => x.evento_id === P.eventoId)) {
      const inv = data.invitados.find((i) => i.id === it.inv_id);
      if (inv && !inv.ingreso) Object.assign(inv, { ingreso: it.momento, ingreso_puerta: it.puerta });
    }
    guardarJSON(claveCache(), data);
    if (avisar) toast(`Lista actualizada: ${data.invitados.length} invitados`, { tipo: 'ok' });
  } catch (e) {
    if (avisar) toastError(e);
  }
  pintarEstadoPuerta();
}

function pintarEstadoPuerta() {
  if (!$('#ptRed')) return;
  const cache = leerJSON(claveCache(), null);
  const cola = leerJSON('puerta_cola', []);
  const conflictos = leerJSON('puerta_conflictos', []);
  $('#ptRed').className = `pt-red ${P.online ? 'on' : 'off'}`;
  $('#ptRed').textContent = P.online ? '● En línea' : '● Sin conexión';
  if (cache) {
    const activos = cache.invitados.filter((i) => !i.anulado);
    const ing = activos.filter((i) => i.ingreso);
    const personas = (l) => l.reduce((s, i) => s + 1 + i.acompanantes, 0);
    $('#ptCont').innerHTML = `Ingresaron <b>${ing.length}</b> de ${activos.length} invitados · <b>${personas(ing)}</b> de ${personas(activos)} personas`;
  }
  $('#ptSync').innerHTML = `
    <div>${cache
      ? `Lista para trabajar sin conexión: ${cache.invitados.length} invitados · actualizada ${fmtHora(cache.generado)}`
      : '⚠ Todavía no se descargó la lista para trabajar sin conexión.'}
      <button class="btn sm" type="button" data-sync="lista">Actualizar</button></div>
    ${cola.length ? `<div class="pt-pend">⏳ ${cola.length} ingreso(s) sin conexión pendientes de subir <button class="btn sm" type="button" data-sync="cola">Sincronizar ahora</button></div>` : ''}
    ${conflictos.length ? `<div class="pt-conf"><b>⚠ ${conflictos.length} ingreso(s) sin conexión con conflicto</b> (otra puerta ya los había registrado):
      <ul>${conflictos.slice(-10).reverse().map((c) => `<li>${esc(c.nombre)} — ${esc(c.detalle)}</li>`).join('')}</ul>
      <button class="btn sm" type="button" data-sync="limpiar">Entendido, ocultar</button></div>` : ''}`;
}

async function sincronizarCola(avisar = false) {
  const cola = leerJSON('puerta_cola', []);
  if (!cola.length || P.sincronizando) return;
  P.sincronizando = true;
  try {
    const lote = cola.slice(0, 200);
    const { resultados } = await apiPuerta('/puerta/sincronizar', { registros: lote }, 20000);
    const hechos = new Set(resultados.map((r) => r.local_id));
    guardarJSON('puerta_cola', leerJSON('puerta_cola', []).filter((it) => !hechos.has(it.local_id)));
    const problemas = resultados.filter((r) => r.resultado !== 'valido' && !r.repetido);
    if (problemas.length) {
      const conf = leerJSON('puerta_conflictos', []);
      for (const r of problemas) {
        const nombre = r.invitado ? `${r.invitado.apellido}, ${r.invitado.nombre}` : 'Código desconocido';
        conf.push({ nombre, detalle: r.detalle || RESULTADOS[r.resultado]?.[0] || r.resultado });
      }
      guardarJSON('puerta_conflictos', conf.slice(-100));
      toast(`${problemas.length} ingreso(s) sin conexión con conflicto: revisá el aviso abajo`, { tipo: 'error', ms: 7000 });
    } else if (avisar || resultados.length) {
      toast(`Sincronizados ${resultados.length} ingreso(s) sin conexión`, { tipo: 'ok' });
    }
    if (cola.length > lote.length) setTimeout(() => sincronizarCola(), 500);
  } catch (e) {
    if (avisar) toastError(e);
  } finally {
    P.sincronizando = false;
    pintarEstadoPuerta();
  }
}

// Actualiza la lista local con lo que respondió el servidor, así el contador y el modo sin conexión están al día.
function actualizarCache(r) {
  const cache = leerJSON(claveCache(), null);
  const inv = r.invitado && cache?.invitados.find((i) => i.id === r.invitado.id);
  if (!inv) return;
  if (r.ingreso) Object.assign(inv, { ingreso: r.ingreso.momento, ingreso_puerta: r.ingreso.puerta });
  if (r.resultado === 'anulado') inv.anulado = true;
  guardarJSON(claveCache(), cache);
}

async function validarSinConexion({ texto, id, metodo }) {
  const cache = leerJSON(claveCache(), null);
  if (!cache) return { resultado: 'error', detalle: 'Sin conexión y sin lista descargada. Conectate un momento para bajarla.' };
  let inv;
  let token = null;
  if (id) inv = cache.invitados.find((i) => i.id === id);
  else {
    token = tokenDe(texto);
    if (token) {
      const h = await sha256(token);
      inv = cache.invitados.find((i) => i.h === h);
    }
  }
  const base = { offline: true, invitado: inv, ventana: cache.ventana };
  if (!inv) return { ...base, resultado: 'invalido' };
  if (inv.anulado) return { ...base, resultado: 'anulado' };
  const ahora = Date.now();
  if (cache.ventana?.desde && ahora < Date.parse(cache.ventana.desde)) return { ...base, resultado: 'fuera_horario', detalle: 'Todavía no está habilitado' };
  if (cache.ventana?.hasta && ahora > Date.parse(cache.ventana.hasta)) return { ...base, resultado: 'fuera_horario', detalle: 'La entrada venció' };
  if (inv.ingreso) return { ...base, resultado: 'usado', ingreso: { momento: inv.ingreso, puerta: inv.ingreso_puerta } };
  const it = { local_id: crypto.randomUUID(), evento_id: P.eventoId, token, id: token ? null : inv.id, inv_id: inv.id, momento: new Date().toISOString(), puerta: P.puerta, metodo };
  const cola = leerJSON('puerta_cola', []);
  cola.push(it);
  if (!guardarJSON('puerta_cola', cola)) return { ...base, resultado: 'error', detalle: 'No se pudo guardar el ingreso en el celular' };
  Object.assign(inv, { ingreso: it.momento, ingreso_puerta: P.puerta });
  guardarJSON(claveCache(), cache);
  return { ...base, resultado: 'valido' };
}

async function procesarLectura(texto, metodo) {
  texto = String(texto || '').trim();
  if (!texto) return;
  // La cámara lee el mismo QR muchas veces por segundo: se ignora la repetición inmediata.
  const ahora = Date.now();
  if (texto === P.ultimo && ahora - P.ultimoT < 4000) return;
  if (P.ocupado) return;
  P.ultimo = texto;
  P.ultimoT = ahora;
  P.ocupado = true;
  try {
    let r;
    try {
      r = await apiPuerta('/puerta/escanear', { evento_id: P.eventoId, token: texto, puerta: P.puerta, metodo });
      actualizarCache(r);
    } catch (e) {
      if (!e.offline) throw e;
      r = await validarSinConexion({ texto, metodo });
    }
    mostrarResultado(r);
  } catch (e) {
    mostrarResultado({ resultado: 'error', detalle: e.message });
  } finally {
    P.ocupado = false;
    pintarEstadoPuerta();
  }
}

async function registrarManual(id) {
  if (P.ocupado) return;
  P.ocupado = true;
  try {
    let r;
    try {
      r = await apiPuerta('/puerta/escanear', { evento_id: P.eventoId, id, puerta: P.puerta, metodo: 'manual' });
      actualizarCache(r);
    } catch (e) {
      if (!e.offline) throw e;
      r = await validarSinConexion({ id, metodo: 'manual' });
    }
    mostrarResultado(r);
    if ($('#ptBuscar')) $('#ptBuscar').value = '';
    if ($('#ptResultados')) $('#ptResultados').innerHTML = '';
  } catch (e) {
    mostrarResultado({ resultado: 'error', detalle: e.message });
  } finally {
    P.ocupado = false;
    pintarEstadoPuerta();
  }
}

async function buscarManual(q) {
  const caja = $('#ptResultados');
  if (!caja) return;
  q = q.trim();
  if (q.length < 2) return (caja.innerHTML = '');
  let filas;
  try {
    filas = await apiPuerta(`/puerta/buscar?evento=${P.eventoId}&q=${encodeURIComponent(q)}`);
  } catch (e) {
    if (!e.offline) return (caja.innerHTML = `<p class="err">${esc(e.message)}</p>`);
    const cache = leerJSON(claveCache(), null);
    const n = norm(q);
    const dni = q.replace(/\D/g, '');
    filas = (cache?.invitados || [])
      .filter((i) => norm(`${i.apellido} ${i.nombre} ${i.nombre} ${i.apellido} ${(i.etiquetas || []).join(' ')}`).includes(n) || (dni.length >= 3 && i.dni.includes(dni)))
      .slice(0, 20);
  }
  caja.innerHTML =
    filas
      .map((i) => {
        const est = i.anulado ? '<span class="b bad">Anulado</span>' : i.ingreso ? `<span class="b ok">Ingresó ${fmtHora(i.ingreso)}</span>` : '';
        return `<div class="pt-fila"><div><b>${esc(i.apellido)}, ${esc(i.nombre)}</b> ${est}
          <small>DNI ${esc(i.dni)} · ${etiquetaTipo(i.tipo, i.tipo_color)}${i.mesa ? ` · Mesa ${esc(i.mesa)}` : ''}${i.acompanantes ? ` · +${i.acompanantes}` : ''} ${chipsEtiquetas(i.etiquetas)}</small></div>
          <button class="btn green" type="button" data-id="${i.id}" ${i.anulado || i.ingreso ? 'disabled' : ''}>Registrar ingreso</button></div>`;
      })
      .join('') || '<p class="hint">Sin coincidencias.</p>';
  caja.onclick = (e) => {
    const b = e.target.closest('[data-id]');
    if (b && !b.disabled) registrarManual(Number(b.dataset.id));
  };
}

function mostrarEspera() {
  const res = $('#ptRes');
  if (!res) return;
  res.className = `pt-res espera${P.modoSimple ? ' pt-res-chica' : ''}`;
  res.innerHTML = P.modoSimple
    ? '<div class="pt-tit">Tocá a cada invitado cuando llega</div>'
    : '<div class="pt-tit">Listo para escanear</div><small>Apuntá la cámara al QR o usá el lector.</small>';
}

function mostrarResultado(r) {
  const res = $('#ptRes');
  if (!res) return;
  const i = r.invitado;
  const ok = r.resultado === 'valido';
  const TITULOS = {
    valido: '✔ INGRESO VÁLIDO',
    usado: '✖ YA UTILIZADO',
    invalido: '✖ CÓDIGO INVÁLIDO',
    anulado: '✖ ENTRADA ANULADA',
    fuera_horario: '✖ FUERA DE HORARIO',
    otro_evento: '✖ ENTRADA DE OTRO EVENTO',
    error: '⚠ NO SE PUDO VALIDAR',
  };
  let detalle = '';
  if (r.resultado === 'usado' && r.ingreso) {
    detalle = `Ingresó el ${fmtFechaHora(r.ingreso.momento)} por ${esc(r.ingreso.puerta || '—')}${r.ingreso.por ? ` (registró ${esc(r.ingreso.por)})` : ''}`;
  } else if (r.resultado === 'invalido') detalle = 'El código no existe o fue reemplazado por uno nuevo.';
  else if (r.resultado === 'anulado') detalle = 'La entrada fue dada de baja.';
  else if (r.resultado === 'otro_evento') detalle = `${esc(r.detalle)}. No vale para este evento.`;
  else if (r.resultado === 'fuera_horario') detalle = `${esc(r.detalle)}. ${esc(textoVentana(r.ventana))}`;
  else if (r.resultado === 'error') detalle = esc(r.detalle);
  const grupo = i?.acompanantes ? `<div class="pt-grupo">Ingresa el grupo: <b>${1 + i.acompanantes} personas</b> (titular + ${i.acompanantes})</div>` : '';
  // Siempre booleano: con undefined, nombreVisible usaría su valor por defecto, que mira la pantalla de Invitados.
  const simple = !!P.modoSimple;
  if (simple && r.resultado === 'usado') TITULOS.usado = '✖ YA HABÍA LLEGADO';
  if (simple && ok) TITULOS.valido = '✔ LLEGÓ';
  res.className = `pt-res ${ok ? 'verde' : 'rojo'}${simple ? ' pt-res-chica' : ''}`;
  res.innerHTML = `
    <div class="pt-tit">${TITULOS[r.resultado] || r.resultado}</div>
    ${i ? `<div class="pt-nombre">${esc(nombreVisible(i, simple))}</div>
      ${simple ? (i.mesa ? `<div class="pt-datos">Mesa ${esc(i.mesa)}</div>` : '') : `<div class="pt-datos">DNI ${esc(i.dni)} · ${etiquetaTipo(i.tipo, i.tipo_color, true)}${i.mesa ? ` · Mesa ${esc(i.mesa)}` : ''}</div>`}
      ${i.etiquetas?.length ? `<div class="pt-etq">${chipsEtiquetas(i.etiquetas, true)}</div>` : ''}
      ${ok ? grupo : ''}
      ${i.observaciones ? `<div class="pt-obs">📝 ${esc(i.observaciones)}</div>` : ''}` : ''}
    ${detalle ? `<div class="pt-det">${detalle}</div>` : ''}
    ${r.offline ? `<div class="pt-off">Validado sin conexión${ok ? ' · se sube al volver la señal' : ''}</div>` : ''}`;
  sonar(ok);
  clearTimeout(P.tRes);
  P.tRes = setTimeout(mostrarEspera, ok ? (simple ? 4000 : 6000) : 9000);
}

function sonar(ok) {
  try {
    P.audio ??= new AudioContext();
    const ctx = P.audio;
    const tonos = ok ? [[880, 0, 0.15]] : [[220, 0, 0.18], [220, 0.25, 0.18]];
    for (const [f, t0, d] of tonos) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'square';
      o.frequency.value = f;
      g.gain.value = 0.08;
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t0);
      o.stop(ctx.currentTime + t0 + d);
    }
  } catch { /* sin audio */ }
  navigator.vibrate?.(ok ? 120 : [90, 60, 90]);
}

async function iniciarCamara() {
  if (!navigator.mediaDevices?.getUserMedia) {
    return toast('Este navegador no permite usar la cámara (hace falta HTTPS y Chrome o Safari actualizados).', { tipo: 'error', ms: 6000 });
  }
  try {
    P.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (e) {
    return toast(
      e.name === 'NotAllowedError' ? 'Permiso de cámara denegado: habilitalo desde el candado de la barra de direcciones.' : `No se pudo abrir la cámara: ${e.message}`,
      { tipo: 'error', ms: 7000 },
    );
  }
  const video = $('#ptVideo');
  if (!video) return detenerCamara();
  video.srcObject = P.stream;
  await video.play().catch(() => {});
  $('#ptCamMsg').hidden = true;
  $('#ptCamActs').hidden = false;
  // Lector nativo si existe (Chrome en Android); si no, jsQR (Safari/iPhone).
  P.detector = null;
  if ('BarcodeDetector' in window) {
    try {
      if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) P.detector = new BarcodeDetector({ formats: ['qr_code'] });
    } catch { /* se usa jsQR */ }
  }
  if (!P.detector) await cargarScript('/vendor/jsQR.js');
  const track = P.stream.getVideoTracks()[0];
  if (track.getCapabilities?.().torch) $('#ptLinterna').hidden = false;
  P.camActiva = true;
  bucleCamara();
}

async function bucleCamara() {
  if (!P.camActiva) return;
  const video = $('#ptVideo');
  if (video?.readyState >= 2 && !P.ocupado) {
    try {
      let texto = null;
      if (P.detector) {
        texto = (await P.detector.detect(video))[0]?.rawValue;
      } else {
        const w = Math.min(720, video.videoWidth);
        const h = Math.round((video.videoHeight * w) / video.videoWidth);
        P.canvas ??= document.createElement('canvas');
        P.canvas.width = w;
        P.canvas.height = h;
        const g = P.canvas.getContext('2d', { willReadFrequently: true });
        g.drawImage(video, 0, 0, w, h);
        texto = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })?.data;
      }
      if (texto) await procesarLectura(texto, 'camara');
    } catch { /* cuadro ilegible: se sigue con el próximo */ }
  }
  P.loop = setTimeout(bucleCamara, 150);
}

function detenerCamara() {
  P.camActiva = false;
  clearTimeout(P.loop);
  P.stream?.getTracks().forEach((t) => t.stop());
  P.stream = null;
  P.linterna = false;
  if ($('#ptCamMsg')) {
    $('#ptCamMsg').hidden = false;
    $('#ptCamActs').hidden = true;
  }
}

async function alternarLinterna() {
  const track = P.stream?.getVideoTracks()[0];
  if (!track) return;
  P.linterna = !P.linterna;
  try {
    await track.applyConstraints({ advanced: [{ torch: P.linterna }] });
  } catch {
    toast('Esta cámara no permite usar la linterna');
  }
}

// ═════════════════════════ Enlace personal del invitado (público) ═════════════════════════

async function vistaInvitacion(token) {
  const app = $('#app');
  app.innerHTML = '<div class="inv-pub"><div class="cargando">Cargando tu entrada…</div></div>';
  try {
    const res = await fetch(`/api/publico/invitacion/${encodeURIComponent(token)}`);
    const d = await res.json();
    if (!res.ok) throw new Error(d.error);
    document.title = `Entrada · ${d.evento}`;
    const vigencia = textoVentana(d.ventana);
    app.innerHTML = `
      <div class="inv-pub">
        <div class="inv-ticket">
          <div class="inv-cab" style="background:${esc(d.tipo_color)};color:${textoSobre(d.tipo_color)}"><div class="inv-evento">${esc(d.evento)}</div><div class="inv-tipo">Entrada ${esc(d.tipo)}</div></div>
          <div class="inv-qr">${await qrSvg(d.token)}</div>
          <div class="inv-nombre">${esc(d.nombre)} ${esc(d.apellido)}</div>
          ${d.lugar ? `<div class="inv-info">📍 ${esc(d.lugar)}</div>` : ''}
          <div class="inv-info">${d.mesa ? `Mesa / sector: <b>${esc(d.mesa)}</b><br>` : ''}${d.acompanantes ? `Válida para <b>${1 + d.acompanantes} personas</b> (ingresan juntas)` : 'Válida para 1 persona'}</div>
          ${d.usado ? '<div class="inv-usado">Esta entrada ya fue utilizada</div>' : ''}
          ${vigencia ? `<div class="inv-vig">${esc(vigencia)}</div>` : ''}
          <div class="inv-pie">Mostrá este QR en la puerta. Subí el brillo de la pantalla. Es personal: no lo compartas.</div>
          <button class="btn outline" id="invPng" type="button">Guardar imagen</button>
        </div>
      </div>`;
    $('#invPng').onclick = async () => {
      const c = await qrCanvas(d.token, 800);
      c.toBlob((b) => descargarBlob(b, `entrada-${norm(d.apellido).replace(/[^a-z0-9]+/g, '-')}.png`), 'image/png');
    };
  } catch (e) {
    app.innerHTML = `<div class="inv-pub"><div class="inv-ticket"><div class="inv-cab"><div class="inv-evento">${esc(S.evento)}</div></div>
      <p class="inv-error">${esc(e.message || 'No se pudo cargar la entrada')}</p></div></div>`;
  }
}
