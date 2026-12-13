// Carga de invitados: pegar texto en cualquier formato, leer una foto/PDF con IA o importar un Excel.
// Las tres opciones terminan en la misma planilla, donde se revisa y corrige antes de guardar.
// Usa las funciones de app.js e invitados.js, que se cargan antes.

// ───────── Interpretar texto (sin IA, en el navegador) ─────────

const NUMEROS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8 };
const aNumero = (s) => Number(s) || NUMEROS[norm(s)] || 0;
const RE_CANT = '(\\d{1,2}|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho)';
const RE_FIN = '(?![\\p{L}\\d])';
const DNI_CON_PUNTOS = /(?<!\d[. ]?)\d{1,2}[. ]\d{3}[. ]\d{3}(?![. ]?\d)/; // "30.111.222" o "30 111 222"
// Segundos nombres frecuentes: "Juan Carlos Pérez" es Juan Carlos / Pérez y "Juan Pérez García" es Juan / Pérez García.
const SEGUNDOS_NOMBRES = new Set(
  (
    'carlos jose luis maria alberto antonio manuel pablo martin daniel eduardo ignacio agustin cruz angel ramon roberto miguel francisco javier andres ' +
    'alejandro fernando gabriel ezequiel nicolas sebastian matias oscar hugo raul jorge ricardo enrique ana laura elena beatriz cristina ines isabel ' +
    'lucia paula sol belen victoria florencia soledad eugenia fernanda alejandra gabriela andrea silvia susana rosa carolina cecilia emilia paz pia luz'
  ).split(' '),
);
// Los de arriba más otros frecuentes: sirven para darse cuenta de si la lista está como "Apellido Nombre".
const NOMBRES = new Set([
  ...SEGUNDOS_NOMBRES,
  ...(
    'juan pedro santiago tomas lucas mateo joaquin facundo gonzalo rodrigo diego hector ruben walter marcelo marcos emiliano emanuel franco bruno julian ' +
    'mariano gustavo guillermo hernan leandro maximiliano federico esteban adrian cristian dario nestor omar sergio hugo benjamin valentin lautaro thiago ' +
    'sofia camila micaela martina valentina julieta agustina rocio noelia natalia carla romina marta norma mirta monica patricia veronica viviana graciela ' +
    'stella teresa lidia ester nora alicia adriana lorena yanina daniela florencia pilar catalina delfina milagros antonella abril candela brenda melina'
  ).split(' '),
]);
const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'di', 'da', 'dos', 'van', 'von', 'y']);

// "JUAN PEREZ" o "juan perez" → "Juan Perez"; si ya mezcla mayúsculas y minúsculas se respeta.
function capitalizar(s) {
  if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s;
  return s
    .toLowerCase()
    .split(' ')
    .map((p, k) => (k && PARTICULAS.has(p) ? p : p.replace(/(^|['’-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())))
    .join(' ');
}

function separarNombre(completo, apellidoPrimero = false) {
  const p = completo.split(' ').filter(Boolean);
  const corte = (n) => ({ nombre: p.slice(0, n).join(' '), apellido: p.slice(n).join(' ') });
  if (p.length < 2) return corte(1);
  if (apellidoPrimero) {
    let n = 1;
    while (n < p.length - 1 && PARTICULAS.has(norm(p[n - 1]))) n++;
    return { apellido: p.slice(0, n).join(' '), nombre: p.slice(n).join(' ') };
  }
  if (p.length === 2) return corte(1);
  if (/^maria del /.test(norm(completo)) && p.length > 3) return corte(3);
  if (PARTICULAS.has(norm(p[1]))) return corte(1);
  if (PARTICULAS.has(norm(p[2])) || SEGUNDOS_NOMBRES.has(norm(p[1])) || p.length > 3) return corte(2);
  return corte(1);
}

// Una línea (o un trozo de ella) → una o más filas. `ctx` trae lo que se dedujo mirando la lista entera.
function interpretarLinea(original, ctx) {
  let l = ` ${original} `;
  const d = {
    nombre: '', apellido: '', dni: '', acompanantes: 0, mesa: ctx.mesa, telefono: '', email: '',
    etiquetas: ctx.etiqueta ? [ctx.etiqueta] : [], observaciones: '', duda: '',
  };
  const dudas = [];
  const notas = [];
  // Busca un dato, lo saca de la línea y avisa si estaba.
  const sacar = (re, fn) => {
    const m = l.match(re);
    if (!m) return false;
    l = `${l.slice(0, m.index)} ${l.slice(m.index + m[0].length)}`;
    fn(m);
    return true;
  };
  sacar(/[^\s,;<>()]+@[^\s,;<>()]+\.[^\s,;<>()]+/, (m) => (d.email = m[0]));
  sacar(/(?<!\p{L})mesa\s*(?:n(?:ro|[°º])?\.?\s*)?:?\s*(\d{1,3}|[a-z])(?![\p{L}\d])/iu, (m) => (d.mesa = m[1].toUpperCase()));

  // Cuántos son: "+2", "y 2 más", "2 acompañantes" van además del titular; "x4", "4 personas" son el total.
  const ademas = (m) => (d.acompanantes = aNumero(m[1]));
  const total = (m) => (d.acompanantes = Math.max(0, aNumero(m[1]) - 1));
  sacar(/\+\s*(?!54\s*9?\s*\d)(\d{1,2})(?!\d)(?:\s*(?:acomp[\p{L}.]*|personas?|invitad[oa]s?))?/iu, ademas) ||
    sacar(new RegExp(`(?:\\s(?:y|con|m[aá]s))?\\s\\(?${RE_CANT}\\s*acomp[\\p{L}.]*\\)?`, 'iu'), ademas) ||
    sacar(new RegExp(`\\s(?:y|con)\\s+${RE_CANT}\\s+(?:m[aá]s|personas?|invitad[oa]s?|hij[oa]s?|menor(?:es)?)${RE_FIN}`, 'iu'), ademas) ||
    sacar(new RegExp(`\\s\\(?${RE_CANT}\\s*(?:personas|pers|pax|lugares|entradas)${RE_FIN}\\.?\\)?`, 'iu'), total) ||
    sacar(/\s[x×]\s*(\d{1,2})(?!\d)/i, total) ||
    sacar(/\((\d{1,2})\)/, (m) => {
      total(m);
      dudas.push(`tomé “${m[0]}” como ${m[1]} personas en total`);
    }) ||
    sacar(/\s(?:y|con|e)\s+(?:su\s+)?(?:sra|señora|esposa|esposo|marido|mujer|novia|novio|pareja|acompañante|hij[oa])(?!\p{L})\.?/iu, () => (d.acompanantes = 1)) ||
    sacar(/\s(?:y|con|e)\s+(?:su\s+)?(?:familia|flia|hij[oa]s)(?!\p{L})\.?/iu, (m) => dudas.push(`dice “${m[0].trim()}”: indicá cuántos acompañantes`));

  // DNI y teléfono
  const dni = (m) => (d.dni = (m[1] ?? m[0]).replace(/\D/g, ''));
  const tel = (m) => (d.telefono = (m[1] ?? m[0]).trim());
  sacar(/(?<!\p{L})(?:d\.?n\.?i|doc(?:umento)?)\.?\s*(?:n(?:ro|[°º])?\.?)?\s*:?\s*(\d{1,2}[. ]?\d{3}[. ]?\d{3}|\d{6,9})(?!\d)/iu, dni) ||
    sacar(DNI_CON_PUNTOS, dni);
  sacar(/(?<!\p{L})(?:tel(?:[ée]fono)?|cel(?:ular)?|whatsapp|wsp)\.?\s*:?\s*(\+?[\d(][\d\s()-]{5,18}\d)/iu, tel) ||
    sacar(/(?<!\d)\+?\d{10,13}(?!\d)/, tel) ||
    sacar(/(?<!\d)(?:\+?54[\s-]*)?(?:9[\s-]+)?\(?0?\d{2,4}\)?[\s-]+(?:15[\s-]*)?\d{3,4}[\s-]?\d{4}(?!\d)/, tel);
  if (!d.dni) sacar(/(?<!\d)\d{7,8}(?!\d)/, dni) || sacar(DNI_CON_PUNTOS, dni); // de nuevo, ya sin el teléfono al lado

  // Etiquetas "#Cena #Baile" (hasta el próximo # o el fin de línea), notas entre paréntesis y números sueltos
  const [antes, ...tags] = l.split('#');
  d.etiquetas.push(...tags.map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean));
  l = antes.replace(/\(([^)]*)\)/g, (_, t) => {
    if (t.trim()) notas.push(t.trim());
    return ' ';
  });
  l = l.replace(/(?<!\p{L})(?:dni|tel|cel|doc)(?!\p{L})\.?:?/giu, ' ');
  const sueltos = l.match(/\d[\d.-]*/g);
  if (sueltos) {
    dudas.push(`no entendí “${sueltos.join(' ')}”`);
    l = l.replace(/\d[\d.-]*/g, ' ');
  }

  // "PÉREZ, JUAN ⇥ 30111222": la coma separa dentro de la primera columna
  const primera = l.includes('\t') && l.split('\t').find((p) => /\p{L}/u.test(p));
  const comaEnColumna = !!primera && /^[^,]*\p{L}[^,]*,[^,]*\p{L}[^,]*$/u.test(primera);
  const columnas = !comaEnColumna && (ctx.columnasComa || /[\t;|]/.test(l));
  const coma = !columnas && l.includes(',');
  const partes = l
    .split(/[\t;|,/:]|\s[-–—]+\s/)
    .map((p) => p.replace(/\s+/g, ' ').replace(/^[\s.\-–—_]+|[\s\-–—_]+$/g, ''))
    .filter((p) => /\p{L}/u.test(p))
    // Si una parte es una etiqueta del evento o un tipo de entrada, no es un nombre.
    .filter((p) => {
      const k = norm(p);
      if (ctx.etiquetas.has(k)) d.etiquetas.push(ctx.etiquetas.get(k));
      else if (ctx.tipos.has(k)) d.tipo = ctx.tipos.get(k);
      else return true;
      return false;
    });
  if (partes.length) {
    // "Juan Pérez VIP" y "Dr. Juan Pérez"
    const palabras = partes[0].split(' ');
    const ultima = norm(palabras.at(-1));
    if (palabras.length > 2 && ctx.tipos.has(ultima)) {
      d.tipo = ctx.tipos.get(ultima);
      partes[0] = palabras.slice(0, -1).join(' ');
    }
    partes[0] = partes[0].replace(/^(?:dr|dra|ing|lic|sr|sra|prof|arq|cdor|cdora|esc)\.\s*(?=\p{L})/iu, (t) => {
      notas.push(t.trim());
      return '';
    });
  }

  const cerrar = (f) => ({
    ...f,
    nombre: capitalizar(f.nombre),
    apellido: capitalizar(f.apellido),
    etiquetas: [...f.etiquetas],
    observaciones: notas.join(' · '),
    duda: dudas.join('; '),
  });
  if (!partes.length) {
    if (!d.dni && !d.telefono && !d.email) return [];
    dudas.push('falta el nombre');
    return [cerrar(d)];
  }
  const SEPARADOS = 'había dos nombres en el renglón: los separé';
  if (partes.length > 1 && coma) {
    if (!d.dni && !ctx.apellidoComa && partes[0].includes(' ') && partes[1].includes(' ')) {
      dudas.push(SEPARADOS);
      return partes.map((p, k) => cerrar({ ...d, ...separarNombre(p), acompanantes: k ? 0 : d.acompanantes }));
    }
    if (!d.dni && !ctx.apellidoComa && !comaEnColumna) dudas.push('lo tomé como “Apellido, Nombre”');
    notas.push(...partes.slice(2));
    return [cerrar({ ...d, apellido: partes[0], nombre: partes[1] })];
  }
  // Columnas "Nombre | Apellido": la primera es sólo el nombre si tiene una palabra o un segundo nombre conocido.
  const soloNombre = ctx.apellidoPrimero || partes[0].split(' ').slice(1).every((p) => SEGUNDOS_NOMBRES.has(norm(p)));
  if (partes.length > 1 && soloNombre && (columnas || !partes[0].includes(' '))) {
    notas.push(...partes.slice(2));
    const [nombre, apellido] = ctx.apellidoPrimero ? [partes[1], partes[0]] : partes;
    return [cerrar({ ...d, nombre, apellido })];
  }
  notas.push(...partes.slice(1));
  // "Juan y María Pérez" son dos invitados
  const dos = partes[0].match(/^(.+?)\s+(?:y|e|&)\s+(.+)$/i);
  if (dos && !d.dni) {
    const a = separarNombre(dos[1], ctx.apellidoPrimero);
    const b = separarNombre(dos[2]);
    a.apellido ||= b.apellido;
    dudas.push(SEPARADOS);
    return [cerrar({ ...d, ...a }), cerrar({ ...d, ...b, acompanantes: 0 })];
  }
  if (dos) dudas.push('parecen dos personas con un solo DNI');
  return [cerrar({ ...d, ...separarNombre(partes[0], ctx.apellidoPrimero) })];
}

// Lista completa, como venga → filas para la planilla. `etiquetas` y `tipos` son los que ya existen, para reconocerlos.
function interpretarLista(texto, conocidos = {}) {
  const filas = leerRenglones(texto, conocidos, false);
  // Si los nombres conocidos aparecen casi siempre en el lugar del apellido, la lista está como "Apellido Nombre".
  const conApellido = filas.filter((f) => f.nombre && f.apellido);
  const empieza = (s) => NOMBRES.has(norm(s).split(' ')[0]);
  const bien = conApellido.filter((f) => empieza(f.nombre)).length;
  const alReves = conApellido.filter((f) => !empieza(f.nombre) && norm(`${f.nombre} ${f.apellido}`).split(' ').slice(1).some((p) => NOMBRES.has(p))).length;
  return alReves > 2 && alReves > bien * 3 && alReves > conApellido.length * 0.4 ? leerRenglones(texto, conocidos, true) : filas;
}

function leerRenglones(texto, { etiquetas = [], tipos = [] }, apellidoPrimero) {
  const lineas = String(texto || '')
    .replace(/[​-‏‪-‮﻿]/g, '')
    .replace(/ /g, ' ')
    .split(/\r?\n/)
    // Encabezado de cada mensaje de WhatsApp: "[12/12/26, 14:03] Juan: …" o "12/12/2026, 14:03 - Juan: …"
    .map((l) => l.replace(/^\s*\[?\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?\s?m\.?)?\]?\s*(?:-\s*)?[^:]{1,40}:\s*/i, ''))
    .filter((l) => l.trim());
  if (!lineas.length) return [];

  // Pegado de una planilla con encabezados (arriba puede tener un título)
  const iCab = lineas.slice(0, 15).findIndex(esEncabezado);
  if (iCab >= 0) return filasDeTabla(parsearCSV(lineas.slice(iCab).join('\n').replace(/\|/g, '\t')), true);

  // Mirando la lista entera: si casi todas tienen una coma, es "Apellido, Nombre"; si todas tienen las mismas, son columnas.
  const comas = lineas.map((l) => l.split(',').length - 1);
  const ctx = {
    apellidoPrimero,
    mesa: '',
    etiqueta: '',
    etiquetas: new Map(etiquetas.map((t) => [norm(t), t])),
    tipos: new Map(tipos.map((t) => [norm(t), t])),
    apellidoComa: lineas.length > 2 && comas.filter((c) => c === 1).length > lineas.length / 2,
    columnasComa: lineas.length > 2 && comas[0] > 1 && comas.every((c) => c === comas[0]),
  };
  const filas = [];
  let orden = 0;
  for (const cruda of lineas) {
    let l = cruda.replace(/[*_~]/g, ' ').trim().replace(/^(?:[-–—•·▪◦●✓✔✅☐□>]\s*)+/u, '');
    // Numeración: "1)", "2.-", "3º", o "4 Juan" si sigue la cuenta. Un DNI "30.111.222" no es numeración.
    const num = l.match(/^(\d{1,3})(\s*[.)°º-]+\s*(?=[^\d\s]|\d{2}[\d.])|\s+(?=\S))/);
    const sigue = num && (Number(num[1]) === orden + 1 || num[1] === '1') && !/^\d+\s+(?:personas|pax)/i.test(l);
    if (num && (num[2].trim() ? !/^\d{1,2}\.\d{3}\.\d{3}/.test(l) : sigue)) {
      orden = Number(num[1]);
      l = l.slice(num[0].length).trim();
    }
    if (!l) continue;

    // Títulos: "Mesa 4", "Cena:", "Lista de invitados"
    const mesa = l.match(/^mesa\s*(?:n(?:ro|[°º])?\.?\s*)?(\d{1,3}|[a-z])\s*(?:[:-]\s*(.*))?$/i);
    if (mesa && !mesa[2]) {
      ctx.mesa = mesa[1].toUpperCase();
      continue;
    }
    if (/^(?:lista(?:do)?|invitad[oa]s|confirmad[oa]s|total|nombres?)(?!\p{L})[^,]*$/iu.test(l) && !/\d{6}/.test(l)) continue;
    const titulo = l.match(/^([^:\d,]{2,30}):$/);
    if (titulo || ctx.etiquetas.has(norm(l))) {
      const t = titulo ? titulo[1].replace(/^#/, '').trim() : l;
      ctx.etiqueta = ctx.etiquetas.get(norm(t)) || capitalizar(t);
      ctx.mesa = '';
      continue;
    }

    // "Mesa 4: Juan, Pedro" o "Cena: Juan, Pedro, Ana"
    let local = ctx;
    const grupo = l.match(/^([^:\d,]{2,30}):\s*(.+,.+)$/);
    if (mesa) {
      local = { ...ctx, mesa: mesa[1].toUpperCase() };
      l = mesa[2];
    } else if (grupo && !/\d{6}/.test(l)) {
      const t = grupo[1].trim();
      local = /^(?:invitad|confirmad|lista)/i.test(t) ? { ...ctx } : { ...ctx, etiqueta: ctx.etiquetas.get(norm(t)) || capitalizar(t) };
      l = grupo[2];
    }
    // "Juan, Pedro +2, Ana": varios invitados en un renglón
    const trozos = l.split(',').map((t) => t.trim()).filter(Boolean);
    const varios =
      !ctx.columnasComa &&
      (trozos.length > 2 || (trozos.length === 2 && local !== ctx)) &&
      !/\d{6}|\d\.\d{3}|@/.test(l) &&
      trozos.every((t) => /^\p{L}/u.test(t) && !ctx.etiquetas.has(norm(t)) && !ctx.tipos.has(norm(t)) && !/^mesa\b/i.test(t));
    for (const t of varios ? trozos : [l]) filas.push(...interpretarLinea(t, local));
  }
  return filas;
}

function esEncabezado(linea) {
  const cab = linea.split(/[\t;,|]/).map((c) => norm(c).replace(/[^a-z0-9/ ]/g, ' ').replace(/\s+/g, ' ').trim());
  const conocidas = cab.filter((c) => Object.values(COLUMNAS_INV).some((v) => v.includes(c)));
  return conocidas.length > 1 && cab.some((c) => COLUMNAS_INV.nombre.includes(c) || COLUMNAS_INV.completo.includes(c));
}

// Hojas leídas por el OCR → filas. `memoria` recuerda los encabezados para las hojas siguientes, que no suelen repetirlos.
function interpretarHojas(paginas, conocidos, memoria = {}) {
  const filas = [];
  for (const p of paginas) {
    let renglones = p.renglones.map((r) =>
      r
        .replace(/(?<![\p{L}\d])D\.?\s?N\.?\s?[1Il|](?![\p{L}\d])/gu, 'DNI')
        // Letras confundidas con números dentro de un DNI, y espacios alrededor de los puntos
        .replace(/(?<![\p{L}\d])[\dOoIl|][\dOoIl|.,]{6,10}(?![\p{L}\d])/gu, (t) => (t.replace(/\D/g, '').length < 5 ? t : t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1')))
        .replace(/(?<!\d)(\d{1,2})\s?[.,]\s?(\d{3})\s?[.,]\s?(\d{3})(?!\d)/g, '$1.$2.$3'),
    );
    // Si la hoja está como "Apellido, Nombre", un punto entre dos palabras es una coma mal leída
    if (renglones.filter((r) => /\p{L}\s?,\s?\p{L}/u.test(r)).length > renglones.length / 2) {
      renglones = renglones.map((r) => (r.includes(',') ? r : r.replace(/(\p{L}{3,})\s?\.\s?(?=\p{L}{3,})/u, '$1, ')));
    }
    if (p.columnas > 1) renglones = ordenarTabla(renglones, memoria);
    filas.push(...interpretarLista(renglones.join('\n'), conocidos));
  }
  // Qué conviene comparar con la foto: lo que el OCR leyó con poca seguridad y los DNI más cortos que el resto
  const dudosos = paginas.flatMap((p) => p.dudosos).map((t) => ({ t, palabras: norm(t).match(/[a-z]{3,}|\d{5,}/g) || [] }));
  const cifras = (f) => String(f.dni || '').replace(/\D/g, '').length;
  const casiTodosDe8 = filas.filter((f) => cifras(f) === 8).length > filas.length / 2;
  for (const f of filas) {
    const leido = new Set(norm(`${f.nombre} ${f.apellido || ''} ${String(f.dni || '').replace(/\D/g, '')}`).split(' '));
    const d = dudosos.find(({ palabras }) => palabras.length && palabras.every((x) => leido.has(x)));
    const avisos = [f.duda, d && `se leyó con poca claridad “${d.t}”`, casiTodosDe8 && cifras(f) && cifras(f) < 8 && `el DNI tiene ${cifras(f)} cifras: fijate si falta una`];
    f.duda = avisos.filter(Boolean).join('; ');
  }
  return filas;
}

// Saca la numeración y las columnas vacías, y repone los encabezados de la hoja anterior si esta no los trae.
function ordenarTabla(renglones, memoria) {
  let tabla = renglones.map((r) => r.split('\t').map((c) => c.trim()));
  const primera = (f) => f.findIndex(Boolean);
  const numero = (f) => Number((f[primera(f)] || '').match(/^(\d{1,3})\s*[.)°º-]*(?:\s|$)/)?.[1]) || 0;
  const n = tabla.map(numero);
  const seguidos = n.filter((x, k) => x && n.slice(Math.max(0, k - 3), k).some((y) => y && x > y && x - y <= 3)).length;
  if (seguidos > 2 && seguidos >= tabla.length * 0.5) {
    tabla = tabla.map((f) => {
      const k = primera(f);
      const sinNumero = numero(f) ? /^\d{1,3}\s*[.)°º-]*\s*/ : /^(?:n\s?[°ºo.]*|nro\.?|num\.?|orden|#)(?:\s+|$)/i;
      return f.map((c, j) => (j === k ? c.replace(sinNumero, '') : c));
    });
  }
  const ancho = Math.max(...tabla.map((f) => f.length));
  // Encabezado del DNI mal leído: se reconoce por lo que tiene abajo
  const iCab = tabla.findIndex((f, k) => k < 15 && esEncabezado(f.join('\t')));
  if (iCab >= 0 && !tabla[iCab].some((c) => COLUMNAS_INV.dni.includes(norm(c)))) {
    const datos = tabla.slice(iCab + 1);
    const esDni = (c) => /^\d{7,8}$/.test(String(c || '').replace(/[.\s]/g, ''));
    const col = [...Array(ancho).keys()].find((j) => datos.filter((f) => esDni(f[j])).length > datos.length * 0.6);
    if (col !== undefined) tabla[iCab][col] = 'DNI';
  }
  const usadas = [...Array(ancho).keys()].filter((j) => tabla.filter((f) => f.length > 1 && f[j]).length > 1);
  const lineas = tabla.map((f) => (f.length > 1 ? usadas.map((j) => f[j] || '').join('\t') : f[0]));
  const cab = lineas.slice(0, 15).find(esEncabezado);
  if (cab) Object.assign(memoria, { cab, columnas: usadas.length });
  else if (memoria.cab && memoria.columnas === usadas.length) lineas.unshift(memoria.cab);
  return lineas;
}

// ───────── Foto o PDF ─────────

const aBase64 = (blob) =>
  new Promise((ok, falla) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] || '');
    r.onerror = () => falla(new Error('No se pudo leer el archivo'));
    r.readAsDataURL(blob);
  });

// Achica la foto para subirla rápido sin perder la letra chica. Los PDF van como están.
async function prepararArchivo(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > 3.5e6) throw new Error(`${file.name}: el PDF pesa más de 3,5 MB. Sacale una foto o dividilo.`);
    return { tipo: 'application/pdf', datos: await aBase64(file) };
  }
  let img;
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`${file.name}: este navegador no puede abrir ese formato. Usá una foto JPG o PNG.`);
  }
  const escala = Math.min(1, 2400 / Math.max(img.width, img.height));
  const lienzo = document.createElement('canvas');
  lienzo.width = Math.max(1, Math.round(img.width * escala));
  lienzo.height = Math.max(1, Math.round(img.height * escala));
  const c = lienzo.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, lienzo.width, lienzo.height);
  c.drawImage(img, 0, 0, lienzo.width, lienzo.height);
  img.close?.();
  let blob;
  for (const calidad of [0.88, 0.7, 0.5]) {
    blob = await new Promise((ok) => lienzo.toBlob(ok, 'image/jpeg', calidad));
    if (blob && blob.size < 3.4e6) break;
  }
  if (!blob) throw new Error(`${file.name}: no se pudo preparar la foto`);
  return { tipo: 'image/jpeg', datos: await aBase64(blob), vista: URL.createObjectURL(blob) };
}

// ───────── Ventana de carga ─────────

const MAX_PLANILLA = 400; // con más filas no se edita en pantalla: se corrige en el Excel

function modalImportarInvitados() {
  const simple = esSimple();
  const ia = !!S.inv.ajustes.lector_ia;
  const ocr = !!S.inv.ajustes.lector_ocr;
  const conocidos = { etiquetas: catalogo(), tipos: simple ? [] : S.inv.ajustes.tipos_lista };
  const memoria = {}; // encabezados de la tabla, para las hojas siguientes
  let filas = [];
  let origen = '';
  let editada = false; // se corrigió algo a mano: el texto no la pisa sin avisar
  let leyendo = false;
  let pedido = 0; // para descartar respuestas de revisiones viejas
  let conError = new Set();
  let espera;
  let esperaTexto;
  const vistas = [];

  const m = modal({
    title: `Cargar invitados · ${eventoActual().nombre}`,
    wide: true,
    body: `
      <div class="pills small carga-op">
        <button type="button" class="pill on" data-op="texto">📋 Pegar texto</button>
        <button type="button" class="pill" data-op="foto">📷 Foto o PDF</button>
        <button type="button" class="pill" data-op="excel">📊 Excel</button>
      </div>
      <div data-panel="texto">
        <label class="field"><span>Pegá la lista como te la mandaron</span>
          <textarea id="impTexto" rows="7" placeholder="${simple ? 'Juan&#10;Pochi +2 #Cena&#10;Héctor Pizarro' : '1) Juan Pérez 30.111.222 +2&#10;Gómez, Ana - DNI 28999111 - Mesa 4&#10;Marcos Díaz 33444555 #Prensa'}"></textarea>
          <small>Uno por renglón o separados por comas. Reconoce DNI, teléfono, mesa, acompañantes (“+2”, “y señora”, “4 personas”), etiquetas (“#Cena” o un título como “Cena:”) y listas copiadas de WhatsApp o Excel.</small></label>
        <div class="toolbar">
          <button type="button" class="btn sm" id="impReinterpretar" hidden>Volver a interpretar el texto</button>
          ${ia ? '<button type="button" class="btn sm" id="impTextoIA">✨ Interpretar con IA</button>' : ''}
        </div>
      </div>
      <div data-panel="foto" hidden>
        ${
          ia || ocr
            ? `${
                ia && ocr
                  ? `<div class="pills small carga-con">
                      <label class="pill on"><input type="radio" name="impCon" value="ocr" checked> Lista impresa</label>
                      <label class="pill"><input type="radio" name="impCon" value="ia"> Escrita a mano (IA)</label></div>`
                  : ''
              }
               <p class="hint">Sacá una foto de la lista${ia ? '' : ' <b>impresa</b>'} o subí una fotocopia escaneada. Si tiene varias hojas, elegí todas juntas, en orden. Que se vea derecha, completa y con buena luz.${ia ? '' : ' Las listas escritas a mano no se leen bien: conviene pasarlas a texto.'}</p>
               <div class="toolbar"><input type="file" id="impFoto" accept="image/*,application/pdf" multiple></div>
               <p class="hint" id="impPrivado"></p>
               <div id="impVistas" class="carga-vistas"></div>`
            : `<p class="hint">La lectura de fotos todavía no está activada en este servidor. ${S.user.plataforma ? 'Para activarla, instalá el servicio de OCR o cargá una clave de IA (está explicado en el README).' : 'Pedile al administrador que la active.'}</p>`
        }
      </div>
      <div data-panel="excel" hidden>
        <p class="hint">Excel (.xlsx) o CSV con una fila por invitado. Columnas obligatorias: <b>${simple ? 'Nombre' : 'Nombre, Apellido y DNI'}</b>; el nombre y el apellido pueden venir juntos en “Nombre y apellido”.
          Opcionales: ${simple ? 'Apellido, DNI, ' : 'Tipo, '}Mesa, Acompañantes, Etiquetas (separadas por coma), Email, Teléfono y Observaciones.</p>
        <div class="toolbar">
          <input type="file" id="impArchivo" accept=".xlsx,.csv,text/csv">
          <button class="btn sm" type="button" id="impPlantilla">Descargar plantilla</button>
        </div>
      </div>
      <p id="impEstado" class="hint" aria-live="polite"></p>
      <div id="impRes"></div>
      <div id="impTabla"></div>`,
    actions: [
      { label: 'Cancelar', cls: 'ghost', onClick: (c) => c() },
      { label: 'Cargar', cls: 'primary', onClick: guardar },
    ],
  });
  const el = (sel) => $(sel, m.el);
  const boton = el('footer .primary');
  boton.disabled = true;
  // Un toque afuera o Escape no tienen que tirar una lista ya leída: para salir está "Cancelar".
  const ocupada = () => filas.length > 0 || leyendo;
  m.el.addEventListener('mousedown', (e) => e.target === m.el && ocupada() && e.stopImmediatePropagation(), true);
  m.el.addEventListener('keydown', (e) => e.key === 'Escape' && ocupada() && e.stopPropagation());

  const estado = (txt, error = false) => {
    el('#impEstado').textContent = txt;
    el('#impEstado').className = error ? 'err' : 'hint';
  };
  const editable = () => filas.length <= MAX_PLANILLA;
  const enviar = (probar) =>
    api('/invitados/importar', {
      method: 'POST',
      body: { evento_id: S.inv.eventoId, probar, filas: filas.map((f, k) => ({ ...f, duda: undefined, _linea: editable() ? k + 1 : f._linea || k + 1 })) },
    });

  // Nombres que ya están en el evento, para avisar repetidos aunque no tengan DNI.
  const claveNombre = (f) => norm(`${f.nombre || ''} ${f.apellido || ''}`).split(/\s+/).filter(Boolean).sort().join(' ');
  const soloNum = (s) => String(s || '').replace(/\D/g, '');
  const cargados = new Map();
  const anotarCargados = () => S.inv.lista.forEach((i) => cargados.set(claveNombre(i), soloNum(i.dni)));
  anotarCargados();

  function ponerFilas(nuevas, de, { agregar = false } = {}) {
    const listas = nuevas.map((f) => ({ ...f, etiquetas: Array.isArray(f.etiquetas) ? f.etiquetas.join(', ') : f.etiquetas || '' }));
    filas = agregar ? [...filas, ...listas] : listas;
    origen = de;
    editada = false;
    el('#impReinterpretar').hidden = true;
    pintarTabla();
    return revisar();
  }

  function pintarTabla() {
    const t = el('#impTabla');
    if (!filas.length || !editable()) return (t.innerHTML = '');
    const celda = (f, campo, rotulo, extra = '') =>
      `<input data-c="${campo}" value="${esc(f[campo] || '')}" aria-label="${rotulo}" placeholder="${campo === 'acompanantes' ? '+0' : rotulo}" ${extra}>`;
    t.innerHTML = `
      <div class="toolbar carga-acc"><b>Revisá y corregí</b>
        <button type="button" class="btn sm" data-acc="invertir">⇄ Invertir nombre y apellido</button>
        <button type="button" class="btn sm" data-acc="agregar">+ Agregar fila</button></div>
      <div class="carga-fila carga-cab" aria-hidden="true"><span></span><span>Nombre</span><span>Apellido</span><span>DNI</span><span>Acomp.</span><span>Mesa</span><span>Etiquetas</span><span></span></div>
      ${filas
        .map((f, k) => {
          const mas = [f.tipo && `Tipo: ${f.tipo}`, f.telefono && `📞 ${f.telefono}`, f.email && `✉ ${f.email}`, f.observaciones && `📝 ${f.observaciones}`]
            .filter(Boolean)
            .join(' · ');
          return `<div class="carga-fila" data-k="${k}"><span class="carga-n">${k + 1}</span>
            ${celda(f, 'nombre', 'Nombre')}${celda(f, 'apellido', 'Apellido')}${celda(f, 'dni', 'DNI', 'inputmode="numeric"')}
            ${celda(f, 'acompanantes', 'Acompañantes', 'type="number" min="0" max="50"')}${celda(f, 'mesa', 'Mesa')}${celda(f, 'etiquetas', 'Etiquetas')}
            <button type="button" class="carga-x" data-acc="quitar" aria-label="Quitar fila ${k + 1}">✕</button>
            ${mas ? `<small class="carga-mas">${esc(mas)}</small>` : ''}<small class="carga-msj"></small></div>`;
        })
        .join('')}`;
  }

  // Lo que hay que mirar en cada fila: errores y DNI repetidos (los informa el servidor), dudas de lectura y nombres repetidos.
  function marcarFilas(r) {
    const msj = new Map();
    const delServidor = (lista, cls) => {
      for (const x of lista) {
        const [, n, t] = x.match(/^Fila (\d+): ([^]*)$/) || [];
        if (n) msj.set(n - 1, { cls, t });
      }
    };
    delServidor(r.errores, 'mal');
    delServidor(r.duplicados, 'dup');
    const enLista = new Map();
    const coincide = (mapa, clave, dni) => mapa.has(clave) && (!dni || !mapa.get(clave) || mapa.get(clave) === dni);
    let dudas = 0;
    filas.forEach((f, k) => {
      const clave = claveNombre(f);
      const dni = soloNum(f.dni);
      if (!simple && !dni && f.nombre && f.apellido) msj.set(k, { cls: 'mal', t: 'Falta el DNI' });
      const avisos = [];
      if (f.duda) avisos.push(`Revisá: ${f.duda}`);
      if (clave && coincide(cargados, clave, dni)) avisos.push('Ya hay un invitado con ese nombre en el evento');
      else if (clave && coincide(enLista, clave, dni)) avisos.push('Nombre repetido en esta lista');
      if (clave) enLista.set(clave, dni);
      if (avisos.length && !msj.has(k)) {
        dudas++;
        msj.set(k, { cls: 'ojo', t: avisos.join(' · ') });
      } else if (avisos.length) msj.get(k).t += ` · ${avisos.join(' · ')}`;
      const fila = el(`.carga-fila[data-k="${k}"]`);
      if (!fila) return;
      fila.classList.remove('mal', 'dup', 'ojo');
      if (msj.has(k)) fila.classList.add(msj.get(k).cls);
      $('.carga-msj', fila).textContent = msj.get(k)?.t || '';
    });
    return dudas;
  }

  // Prueba la carga en el servidor (sin guardar) y muestra el resultado.
  async function revisar() {
    const turno = ++pedido;
    const res = el('#impRes');
    boton.disabled = true;
    if (!filas.length) {
      boton.textContent = 'Cargar';
      res.innerHTML = '';
      return;
    }
    const r = await enviar(true);
    if (turno !== pedido) return;
    conError = new Set(r.errores.map((x) => Number(x.match(/^Fila (\d+)/)?.[1]) - 1));
    const dudas = editable() ? marcarFilas(r) : 0;
    const detalle = (titulo, items, cls) =>
      items.length && !editable()
        ? `<details class="imp-det"><summary class="${cls}">${titulo} (${items.length})</summary><ul>${items
            .slice(0, 200)
            .map((x) => `<li>${esc(x)}</li>`)
            .join('')}${items.length > 200 ? `<li>… y ${items.length - 200} más</li>` : ''}</ul></details>`
        : '';
    const pendientes = [
      editable() && r.errores.length && `<b class="imp-bad">${r.errores.length} con datos para completar</b>`,
      editable() && r.duplicados.length && `<b class="imp-warn">${r.duplicados.length} con DNI repetido (no se cargan)</b>`,
      dudas && `<b class="imp-warn">${dudas} para revisar</b>`,
    ].filter(Boolean);
    res.innerHTML = `
      <p class="imp-ok">${r.validos ? `✔ ${r.validos} invitados listos para cargar` : 'Todavía no hay invitados listos para cargar'} <small>(de ${filas.length} ${origen})</small></p>
      ${pendientes.length ? `<p class="hint">${pendientes.join(' · ')}${!simple && r.errores.length ? '. En un evento con QR cada invitado necesita nombre, apellido y DNI.' : ''}</p>` : ''}
      ${r.validos && r.etiquetas_nuevas?.length ? `<p class="hint">🏷 Etiquetas nuevas que se van a agregar a la lista del evento: ${chipsEtiquetas(r.etiquetas_nuevas)}</p>` : ''}
      ${detalle('Duplicados que se van a saltear', r.duplicados, 'imp-warn')}
      ${detalle('Filas con errores que se van a saltear', r.errores, 'imp-bad')}`;
    boton.disabled = !r.validos || leyendo;
    boton.textContent = r.validos ? `Cargar ${r.validos}` : 'Cargar';
  }
  const avisarError = (e) => estado(e.message, true);
  const revisarPronto = () => {
    boton.disabled = true; // hasta volver a validar, para no cargar algo distinto de lo que se ve
    clearTimeout(espera);
    espera = setTimeout(() => revisar().catch(avisarError), 450);
  };

  async function guardar(close, b) {
    if (!filas.length || leyendo) return;
    b.disabled = true;
    try {
      const pendientes = editable() ? filas.filter((_, k) => conError.has(k)) : [];
      const r = await enviar(false);
      const salteadas = r.duplicados.length + (pendientes.length ? 0 : r.errores.length);
      toast(`${r.importados} invitados cargados${simple ? '' : ' con su QR'}${salteadas ? ` · ${salteadas} filas salteadas` : ''}`, { tipo: 'ok' });
      // Las filas que no se pudieron cargar quedan en pantalla para completarlas.
      filas = pendientes;
      if (!pendientes.length) close();
      await refrescarCatalogo();
      await recargarInvitados(true);
      pintarInvitados();
      if (pendientes.length) {
        anotarCargados();
        await ponerFilas(pendientes, 'pendientes');
        estado(`Se cargaron ${r.importados}. Estos quedaron pendientes: completá lo que falta y volvé a cargar.`);
      }
    } catch (e) {
      toastError(e);
      b.disabled = false;
    }
  }

  // ── Planilla ──
  el('#impTabla').oninput = (e) => {
    const fila = e.target.closest('[data-k]');
    if (!fila || !e.target.dataset.c) return;
    const f = filas[Number(fila.dataset.k)];
    f[e.target.dataset.c] = e.target.value;
    f.duda = '';
    editada = true;
    revisarPronto();
  };
  el('#impTabla').onclick = (e) => {
    const acc = e.target.closest('[data-acc]')?.dataset.acc;
    if (!acc) return;
    if (acc === 'quitar') filas.splice(Number(e.target.closest('[data-k]').dataset.k), 1);
    if (acc === 'invertir') for (const f of filas) if (f.apellido) [f.nombre, f.apellido] = [f.apellido, f.nombre];
    if (acc === 'agregar') filas.push({ nombre: '', apellido: '', dni: '', acompanantes: 0, mesa: '', etiquetas: '' });
    editada = true;
    pintarTabla();
    if (acc === 'agregar') el(`[data-k="${filas.length - 1}"] input`)?.focus();
    revisarPronto();
  };

  // ── De dónde viene la lista ──
  el('.carga-op').onclick = (e) => {
    const op = e.target.closest('[data-op]')?.dataset.op;
    if (!op) return;
    for (const b of m.el.querySelectorAll('[data-op]')) b.classList.toggle('on', b.dataset.op === op);
    for (const p of m.el.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== op;
  };

  const desdeTexto = () => {
    estado('');
    return ponerFilas(interpretarLista(el('#impTexto').value, conocidos), 'en el texto').catch(avisarError);
  };
  el('#impTexto').oninput = () => {
    clearTimeout(esperaTexto);
    if (filas.length && (editada || origen !== 'en el texto')) return (el('#impReinterpretar').hidden = false);
    esperaTexto = setTimeout(desdeTexto, 400);
  };
  el('#impReinterpretar').onclick = desdeTexto;
  setTimeout(() => el('#impTexto')?.focus(), 30);

  // Bloquea la ventana mientras se lee.
  async function leer(tarea) {
    clearTimeout(esperaTexto);
    leyendo = true;
    boton.disabled = true;
    const controles = [...m.el.querySelectorAll('[data-panel] input, [data-panel] button, [data-panel] textarea, [data-op]')];
    controles.forEach((c) => (c.disabled = true));
    m.el.classList.add('leyendo');
    try {
      await tarea();
    } catch (e) {
      avisarError(e);
    } finally {
      leyendo = false;
      controles.forEach((c) => (c.disabled = false));
      m.el.classList.remove('leyendo');
    }
    await revisar().catch(avisarError);
  }
  const pedirLectura = async (cuerpo) => {
    const r = await api('/invitados/leer', { method: 'POST', body: { evento_id: S.inv.eventoId, ...cuerpo } });
    return r.paginas ? interpretarHojas(r.paginas, conocidos, memoria) : r.invitados;
  };

  if (ia) {
    el('#impTextoIA').onclick = () => {
      const texto = el('#impTexto').value.trim();
      if (!texto) return estado('Pegá primero la lista', true);
      return leer(async () => {
        estado('Interpretando el texto… puede tardar hasta un minuto.');
        const leidos = await pedirLectura({ texto });
        if (leidos.length) await ponerFilas(leidos, 'en el texto');
        estado(leidos.length ? '' : 'No se encontraron invitados en el texto', !leidos.length);
      });
    };
  }
  if (ia || ocr) {
    let con = ocr ? 'ocr' : 'ia';
    const pintarPrivado = () =>
      (el('#impPrivado').textContent =
        con === 'ocr' ? 'La foto se lee en el propio servidor: no se envía a terceros ni se guarda.' : 'La foto se envía a un servicio de IA (Anthropic) sólo para leerla. Este sistema no la guarda.');
    pintarPrivado();
    for (const r of m.el.querySelectorAll('[name=impCon]')) {
      r.onchange = () => {
        con = r.value;
        for (const x of m.el.querySelectorAll('[name=impCon]')) x.parentElement.classList.toggle('on', x.checked);
        pintarPrivado();
      };
    }
    el('#impFoto').onchange = (e) => {
      const archivos = [...e.target.files].slice(0, 10);
      e.target.value = '';
      if (!archivos.length) return;
      leer(async () => {
        let total = 0;
        const fallas = [];
        for (const [k, file] of archivos.entries()) {
          if (!m.el.isConnected) return; // se canceló mientras leía
          estado(`Leyendo ${archivos.length > 1 ? `${k + 1} de ${archivos.length}` : 'la lista'}… puede tardar hasta un minuto.`);
          try {
            const { vista, ...archivo } = await prepararArchivo(file);
            if (vista) {
              vistas.push(vista);
              el('#impVistas').insertAdjacentHTML(
                'beforeend',
                `<a href="${vista}" target="_blank" rel="noopener" title="Ver ${esc(file.name)} en grande"><img src="${vista}" alt="${esc(file.name)}"></a>`,
              );
            }
            const leidos = await pedirLectura({ archivo, con });
            total += leidos.length;
            if (leidos.length) {
              await ponerFilas(leidos, 'leídos', { agregar: true }); // se suman a lo que ya estaba en la planilla
            } else fallas.push(`${file.name}: no se encontraron invitados`);
          } catch (ex) {
            fallas.push(ex.message);
          }
        }
        if (fallas.length) estado(`${total ? `Se leyeron ${total} invitados, pero hubo problemas:\n` : ''}${fallas.join('\n')}`, true);
        else estado(`Se leyeron ${total} invitados. Comparalos con la foto antes de cargar, sobre todo los DNI.`);
      });
    };
  }

  el('#impPlantilla').onclick = () => descargarPlantillaInvitados().catch(toastError);
  el('#impArchivo').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    estado('Revisando el archivo…');
    try {
      await ponerFilas(await leerArchivoInvitados(file, simple), 'en el archivo');
      estado('');
    } catch (ex) {
      avisarError(ex);
    }
  };

  // Al cerrar, libera la memoria de las fotos.
  new MutationObserver((_, obs) => {
    if (m.el.isConnected) return;
    obs.disconnect();
    clearTimeout(espera);
    clearTimeout(esperaTexto);
    vistas.forEach((v) => URL.revokeObjectURL(v));
  }).observe(document.body, { childList: true });
}
