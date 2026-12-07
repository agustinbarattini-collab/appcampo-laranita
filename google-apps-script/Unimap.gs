/**
 * Hectáreas reales de la pulverizadora (Unimap) al lado de las que carga el contratista.
 *
 * Va como archivo NUEVO dentro del Apps Script de la planilla de la app
 * (Extensiones → Apps Script → + → Secuencia de comandos → "Unimap"). No toca el Code.gs
 * ni hace falta crear una nueva versión de la implementación. Después:
 *   1) correr instalarUnimap() UNA vez (▶) y aceptar los permisos;
 *   2) en la planilla, menú "Unimap → Conectar Unimap" (usuario y clave de Unimap).
 *
 * Qué hace (todos los días a las 20 hs y cuando quieras desde el menú "Unimap → Actualizar ahora"):
 *   - Baja de Unimap los trabajos de la máquina "La Ranita - Caiman SP 3850" y los deja en
 *     la pestaña "Unimap" (se crea sola; queda el historial).
 *   - En cada fila de "Fitosanitarios" completa, DESPUÉS de las columnas de la app, dos
 *     columnas: "Has Unimap" (suma de los trabajos de ese lote) y "Detalle Unimap".
 *     La columna "hectareas" que carga el contratista no se toca.
 *   - Arma la pestaña "Fitosanitarios + Unimap" (solo para mirar: se rehace cada vez) con
 *     fecha, lote, contratista, has del contratista y has de Unimap lado a lado.
 *
 * Cómo se emparejan: a cada aplicación cargada le corresponden los trabajos de Unimap del
 * MISMO LOTE hechos hasta el día de la aplicación (y hasta DIAS_ANTES días antes), que no
 * pertenezcan a una aplicación anterior del mismo lote. Si dos cargas del mismo lote caen el
 * mismo día, comparten el total de Unimap. Se usa "Has Superficie" de Unimap (sin contar
 * solapes). Si Unimap y el contratista difieren más de UMBRAL_DIFERENCIA, se pinta de naranja.
 *
 * Las columnas nuevas van pegadas al final de lo que define el Code.gs: si algún día el
 * Code.gs agrega columnas a Fitosanitarios, hay que correrlas hacia la derecha.
 */

const UNIMAP_URL = "https://unimap.acronex.com";
const UNIMAP_MOVILES = [4128]; // La Ranita - Caiman SP 3850 (el número al final de la dirección de "Trabajos")
const UNIMAP_DIAS = 90; // cuántos días hacia atrás se traen
const UNIMAP_ZONA = "America/Argentina/Buenos_Aires"; // Unimap entrega las horas en UTC
const UNIMAP_HORA = 20; // actualización automática diaria (hora de la zona del proyecto de Apps Script)
const UNIMAP_DIAS_ANTES = 4; // un trabajo cuenta para una aplicación cargada hasta 4 días después
const UNIMAP_UMBRAL = 0.25; // diferencia (en %) a partir de la cual se pinta de naranja
const UNIMAP_HOJA_TRABAJOS = "Unimap";
const UNIMAP_HOJA_APLICACIONES = "Fitosanitarios";
const UNIMAP_HOJA_VISTA = "Fitosanitarios + Unimap";
const UNIMAP_COL_HAS = "Has Unimap";
const UNIMAP_COL_DETALLE = "Detalle Unimap";
const UNIMAP_COLUMNA_MINIMA = 31; // Fitosanitarios llega hasta la columna 30 (producto7Unidad) en el Code.gs
const UNIMAP_COLOR_DIFERENCIA = "#fce5cd";
const UNIMAP_ENCABEZADO_TRABAJOS = ["Inicio", "Campo", "Lote", "Has Superficie", "Has totales", "Usada en (no tocar)", "id Unimap (no tocar)"];
const UNIMAP_ENCABEZADO_VISTA = ["Fecha", "Lote", "Contratista", "Orden", "Has contratista", "Has Unimap", "Diferencia", "Detalle"];

// ----------------------------------------------------------------------
// Cálculo (sin dependencias de Google: se puede probar fuera de Sheets)
// ----------------------------------------------------------------------

function unimapNormalizar_(t) {
  return String(t == null ? "" : t)
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

// "2a2" = "2A2" = "2 A 2": se comparan sin mayúsculas, espacios ni guiones.
function unimapClaveLote_(t) {
  return unimapNormalizar_(t).replace(/[\s\-_.]+/g, "");
}

function unimapNumero_(v) {
  if (typeof v === "number") return v;
  const n = parseFloat(String(v == null ? "" : v).trim().replace(",", "."));
  return isNaN(n) ? 0 : n;
}

function unimapNumeroDeDia_(dia) {
  return Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10)) / 86400000;
}

function unimapFmt_(n) {
  return String(Math.round(n * 10) / 10).replace(".", ",");
}

function unimapDiaCorto_(dia) {
  return dia.slice(8, 10) + "/" + dia.slice(5, 7);
}

/**
 * Pasa los trabajos que devuelve Unimap a filas de la pestaña "Unimap".
 * formatear(fecha, patron) = Utilities.formatDate con la zona argentina.
 */
function unimapMezclar(valores, trabajos, formatear) {
  const porId = {};
  for (let r = 1; r < valores.length; r++) {
    const id = String(valores[r][6] || "").trim();
    if (id) porId[id] = r;
  }
  const nuevas = [];
  const cambios = [];
  trabajos
    .slice()
    .sort((a, b) => (String(a.diahora) < String(b.diahora) ? 1 : -1))
    .forEach((t) => {
      const inicio = formatear(new Date(String(t.diahora).slice(0, 19) + "Z"), "dd/MM/yyyy HH:mm");
      const lote = String(t.poligonoStr || "").trim();
      const campo = String(t.campoStr || "").trim();
      const has = Math.round((Number(t.hectareasSuperficie) || 0) * 100) / 100;
      const hasTot = Math.round((Number(t.hectareas) || 0) * 100) / 100;
      const r = porId[String(t.id)];
      if (r === undefined) {
        nuevas.push([inicio, campo, lote, has, hasTot, "", String(t.id)]);
      } else if (
        String(valores[r][0]).trim() !== inicio ||
        String(valores[r][2]).trim() !== lote ||
        Math.abs(unimapNumero_(valores[r][3]) - has) > 0.001 ||
        Math.abs(unimapNumero_(valores[r][4]) - hasTot) > 0.001
      ) {
        cambios.push({ fila: r + 1, valores: [inicio, campo, lote, has, hasTot] });
      }
    });
  return { nuevas, cambios };
}

/** Trabajos de la pestaña "Unimap" → [{ fila, dia, minuto, lote, campo, has }]. */
function unimapLeerTrabajos(valores) {
  const out = [];
  for (let r = 1; r < valores.length; r++) {
    const f = valores[r];
    const m = String(f[0] || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (!m) continue;
    const dia = m[3] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[1]).slice(-2);
    const has = unimapNumero_(f[3]);
    if (has <= 0 || !String(f[2] || "").trim()) continue;
    out.push({
      fila: r + 1,
      dia,
      minuto: unimapNumeroDeDia_(dia) * 1440 + (m[4] ? +m[4] * 60 + +m[5] : 0),
      campo: String(f[1] || "").trim(),
      lote: String(f[2]).trim(),
      has,
    });
  }
  return out;
}

/**
 * Reparte los trabajos de Unimap entre las aplicaciones cargadas.
 *   apps:     [{ fila, dia "aaaa-mm-dd", lote, has (del contratista), contratista, orden }]
 *   trabajos: lo que devuelve unimapLeerTrabajos
 * Devuelve { porFila: { filaApp: { has, detalle, alerta } }, usada: { filaTrabajo: texto } }.
 */
function unimapCalcular(apps, trabajos) {
  const porLote = {};
  apps.forEach((a) => {
    if (!a.dia || !a.lote) return;
    (porLote[unimapClaveLote_(a.lote)] = porLote[unimapClaveLote_(a.lote)] || []).push(a);
  });

  const asignados = {}; // fila de app → trabajos
  const usada = {};
  trabajos.forEach((t) => {
    const lista = porLote[unimapClaveLote_(t.lote)] || [];
    const dT = unimapNumeroDeDia_(t.dia);
    // La primera aplicación del lote cuya fecha sea la del trabajo o posterior (y no más de DIAS_ANTES después).
    let dia = "";
    lista.forEach((a) => {
      const d = unimapNumeroDeDia_(a.dia);
      if (d >= dT && d - dT <= UNIMAP_DIAS_ANTES && (!dia || a.dia < dia)) dia = a.dia;
    });
    if (!dia) return;
    // Las cargas de ese mismo lote y día comparten el total.
    lista.filter((a) => a.dia === dia).forEach((a) => (asignados[a.fila] = asignados[a.fila] || []).push(t));
    const nombres = lista.filter((a) => a.dia === dia).map((a) => unimapDiaCorto_(a.dia) + " " + a.lote);
    usada[t.fila] = nombres[0];
  });

  const porFila = {};
  apps.forEach((a) => {
    const ts = asignados[a.fila] || [];
    if (!ts.length) {
      porFila[a.fila] = { has: 0, detalle: "Sin trabajos de Unimap para ese lote (hasta " + UNIMAP_DIAS_ANTES + " días antes)", alerta: false };
      return;
    }
    const suma = Math.round(ts.reduce((s, t) => s + t.has, 0) * 100) / 100;
    const porDia = {};
    ts.forEach((t) => (porDia[t.dia] = (porDia[t.dia] || 0) + t.has));
    const dias = Object.keys(porDia)
      .sort()
      .map((d) => unimapDiaCorto_(d) + " " + unimapFmt_(porDia[d]))
      .join(" + ");
    const compartida = apps.filter((x) => x.dia === a.dia && unimapClaveLote_(x.lote) === unimapClaveLote_(a.lote)).length > 1;
    const dif = a.has > 0 ? (suma - a.has) / a.has : 0;
    const alerta = a.has > 0 && Math.abs(dif) > UNIMAP_UMBRAL;
    let detalle = "Unimap " + unimapFmt_(suma) + " (" + dias + ")";
    if (a.has > 0) detalle += " · contratista " + unimapFmt_(a.has) + " (" + (dif >= 0 ? "+" : "") + Math.round(dif * 100) + "%)";
    if (compartida) detalle += " · hay otra carga de este lote el mismo día: comparten el total";
    porFila[a.fila] = { has: suma, detalle, alerta };
  });
  return { porFila, usada };
}

// ----------------------------------------------------------------------
// Traer los trabajos directo de Unimap
// ----------------------------------------------------------------------

// Inicia sesión como lo hace la página de Unimap y devuelve la cookie de la sesión.
function unimapSesion(usuario, clave) {
  const r = UrlFetchApp.fetch(UNIMAP_URL + "/api/session_auth", {
    method: "post",
    payload: { username: usuario, password: clave, remember: "false" },
    muteHttpExceptions: true,
    followRedirects: false,
  });
  const codigo = r.getResponseCode();
  if (codigo !== 200) {
    let detalle = "";
    try {
      const j = JSON.parse(r.getContentText());
      detalle = j.detail || j.code || "";
    } catch (e) {}
    throw new Error("Unimap no aceptó el inicio de sesión (código " + codigo + (detalle ? ": " + detalle : "") + ")");
  }
  const cabeceras = r.getAllHeaders();
  const nombre = Object.keys(cabeceras).filter((k) => k.toLowerCase() === "set-cookie")[0];
  const cookies = nombre ? [].concat(cabeceras[nombre]) : [];
  if (!cookies.length) throw new Error("Unimap aceptó el usuario pero no devolvió la sesión");
  return cookies.map((c) => String(c).split(";")[0]).join("; ");
}

// Trabajos de las máquinas desde "desdeDia" (aaaa-mm-dd). Unimap los entrega del más nuevo al más viejo.
function unimapPedirTrabajos(cookie, desdeDia) {
  const out = [];
  UNIMAP_MOVILES.forEach((movil) => {
    for (let pagina = 1; pagina <= 40; pagina++) {
      const r = UrlFetchApp.fetch(UNIMAP_URL + "/api/estadistica_trabajo?movil=" + movil + "&page=" + pagina + "&paginate=1&from=&to=", {
        headers: { Cookie: cookie },
        muteHttpExceptions: true,
      });
      if (r.getResponseCode() !== 200) throw new Error("Unimap no entregó los trabajos (código " + r.getResponseCode() + ")");
      const j = JSON.parse(r.getContentText());
      if (!j.results) throw new Error("Unimap respondió con un formato que no conozco");
      j.results.forEach((t) => out.push(t));
      const ultimo = j.results[j.results.length - 1];
      if (!j.next || !ultimo || String(ultimo.diahora).slice(0, 10) < desdeDia) break;
    }
  });
  return out.filter((t) => String(t.diahora).slice(0, 10) >= desdeDia);
}

function unimapCredenciales_() {
  const p = PropertiesService.getUserProperties();
  const usuario = p.getProperty("UNIMAP_USUARIO");
  const clave = p.getProperty("UNIMAP_CLAVE");
  return usuario && clave ? { usuario, clave } : null;
}

// Crea la pestaña "Unimap" si no existe y completa los encabezados que falten.
function unimapHojaTrabajos_(ss) {
  const n = UNIMAP_ENCABEZADO_TRABAJOS.length;
  let h = ss.getSheetByName(UNIMAP_HOJA_TRABAJOS);
  if (h) return h;
  h = ss.insertSheet(UNIMAP_HOJA_TRABAJOS);
  h.getRange(1, 1, 1, n).setValues([UNIMAP_ENCABEZADO_TRABAJOS]).setFontWeight("bold").setBackground("#d9ead3");
  h.getRange("A:A").setNumberFormat("@"); // texto: "30/11/2026 07:47" queda tal cual
  h.setFrozenRows(1);
  h.setColumnWidth(1, 130);
  h.setColumnWidth(6, 200);
  return h;
}

// Baja los trabajos y los vuelca en la pestaña "Unimap". Devuelve un texto con el resultado.
function unimapBajarTrabajos_(ss, cred) {
  const desde = Utilities.formatDate(new Date(Date.now() - UNIMAP_DIAS * 86400000), UNIMAP_ZONA, "yyyy-MM-dd");
  const trabajos = unimapPedirTrabajos(unimapSesion(cred.usuario, cred.clave), desde);
  const h = unimapHojaTrabajos_(ss);
  const res = unimapMezclar(h.getDataRange().getValues(), trabajos, (d, p) => Utilities.formatDate(d, UNIMAP_ZONA, p));
  res.cambios.forEach((c) => h.getRange(c.fila, 1, 1, 5).setValues([c.valores]));
  if (res.nuevas.length) {
    h.insertRowsBefore(2, res.nuevas.length);
    const rango = h.getRange(2, 1, res.nuevas.length, UNIMAP_ENCABEZADO_TRABAJOS.length);
    rango.setFontWeight("normal").setBackground(null);
    h.getRange(2, 1, res.nuevas.length, 1).setNumberFormat("@");
    h.getRange(2, 4, res.nuevas.length, 2).setNumberFormat("0.00");
    rango.setValues(res.nuevas);
  }
  return "Unimap: " + res.nuevas.length + " trabajos nuevos, " + res.cambios.length + " corregidos.";
}

// ----------------------------------------------------------------------
// Escribir en la planilla
// ----------------------------------------------------------------------

// "aaaa-mm-dd" de una celda de fecha (fecha real o texto), con la zona de ESTA planilla.
function unimapDia_(valor, tz) {
  if (valor instanceof Date) return Utilities.formatDate(valor, tz, "yyyy-MM-dd");
  const t = String(valor || "").trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + "-" + m[2] + "-" + m[3];
  m = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (m) return (m[3].length === 2 ? "20" + m[3] : m[3]) + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[1]).slice(-2);
  return "";
}

// Columna (1-based) con ese encabezado en la fila 1; si no existe, la crea al final.
function unimapColumna_(hoja, titulo) {
  const ultima = Math.max(hoja.getLastColumn(), 1);
  const enc = hoja.getRange(1, 1, 1, ultima).getValues()[0].map((x) => String(x).trim());
  const i = enc.indexOf(titulo);
  if (i !== -1) return i + 1;
  const col = Math.max(ultima + 1, UNIMAP_COLUMNA_MINIMA);
  if (hoja.getMaxColumns() < col) hoja.insertColumnsAfter(hoja.getMaxColumns(), col - hoja.getMaxColumns());
  hoja.getRange(1, col).setValue(titulo).setFontWeight("bold").setBackground("#d9ead3");
  return col;
}

/**
 * Baja Unimap y completa "Fitosanitarios". Se corre solo todos los días a las 20 hs (disparador de
 * instalarUnimap) o desde el menú. Devuelve un texto con el resultado.
 */
function actualizarUnimap() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const hojaA = ss.getSheetByName(UNIMAP_HOJA_APLICACIONES);
  if (!hojaA) throw new Error('No encuentro la pestaña "' + UNIMAP_HOJA_APLICACIONES + '".');

  // Primero los trabajos de Unimap; si falla, se sigue con los que ya estén guardados.
  let nota = "";
  const cred = unimapCredenciales_();
  if (!cred) nota = "\n\nUnimap no está conectado (menú Unimap → Conectar Unimap): se usan los trabajos ya guardados.";
  else {
    try {
      unimapBajarTrabajos_(ss, cred);
    } catch (e) {
      nota = "\n\nNo pude traer los trabajos de Unimap: " + (e.message || e);
    }
  }
  const hojaT = unimapHojaTrabajos_(ss);
  const trabajos = unimapLeerTrabajos(hojaT.getDataRange().getValues());

  // Mismo candado que usa la app al guardar: así no se corre ninguna fila mientras se escribe.
  const candado = LockService.getScriptLock();
  if (!candado.tryLock(30000)) throw new Error("La planilla está ocupada, probá de nuevo en un minuto.");
  let resumen;
  try {
    const ultima = hojaA.getLastRow();
    const colHas = unimapColumna_(hojaA, UNIMAP_COL_HAS);
    const colDetalle = unimapColumna_(hojaA, UNIMAP_COL_DETALLE);
    if (ultima < 2) return "Todavía no hay aplicaciones cargadas." + nota;
    const enc = hojaA.getRange(1, 1, 1, Math.max(hojaA.getLastColumn(), 1)).getValues()[0].map((x) => String(x).trim());
    const c = (n) => enc.indexOf(n);
    ["fecha", "loteNombre", "hectareas"].forEach((n) => {
      if (c(n) === -1) throw new Error('En "' + UNIMAP_HOJA_APLICACIONES + '" no encuentro la columna "' + n + '".');
    });
    const valores = hojaA.getRange(2, 1, ultima - 1, hojaA.getLastColumn()).getValues();
    const apps = [];
    valores.forEach((f, i) => {
      if (String(f[c("id")] || "").trim() === "") return;
      apps.push({
        fila: i + 2,
        dia: unimapDia_(f[c("fecha")], tz),
        lote: String(f[c("loteNombre")] || "").trim(),
        has: unimapNumero_(f[c("hectareas")]),
        contratista: c("contratistaNombre") === -1 ? "" : String(f[c("contratistaNombre")] || "").trim(),
        orden: c("ordenTrabajoNombre") === -1 ? "" : String(f[c("ordenTrabajoNombre")] || "").trim(),
      });
    });
    const res = unimapCalcular(apps, trabajos);

    // Solo las dos columnas nuevas; todo lo demás de la fila queda como está.
    const celdasHas = [];
    const celdasDetalle = [];
    const fondos = [];
    for (let i = 0; i < valores.length; i++) {
      const r = res.porFila[i + 2];
      celdasHas.push([r && r.has > 0 ? r.has : ""]);
      celdasDetalle.push([r ? r.detalle : ""]);
      fondos.push([r && r.alerta ? UNIMAP_COLOR_DIFERENCIA : null]);
    }
    hojaA.getRange(2, colHas, valores.length, 1).setValues(celdasHas).setNumberFormat("0.00").setBackgrounds(fondos);
    hojaA.getRange(2, colDetalle, valores.length, 1).setValues(celdasDetalle);

    // Pestaña de trabajos: a qué aplicación se asignó cada uno.
    if (trabajos.length) {
      const usadaCol = hojaT.getRange(2, 6, hojaT.getLastRow() - 1, 1);
      const marcas = hojaT.getRange(2, 1, hojaT.getLastRow() - 1, 1).getValues().map((_, i) => [res.usada[i + 2] || ""]);
      usadaCol.setValues(marcas);
    }

    unimapEscribirVista_(ss, apps, res, tz);
    SpreadsheetApp.flush();
    const conHas = apps.filter((a) => res.porFila[a.fila] && res.porFila[a.fila].has > 0).length;
    const conAlerta = apps.filter((a) => res.porFila[a.fila] && res.porFila[a.fila].alerta).length;
    resumen = conHas + " de " + apps.length + " aplicaciones con has de Unimap" + (conAlerta ? " (" + conAlerta + " con diferencia mayor al " + Math.round(UNIMAP_UMBRAL * 100) + "%)" : "") + ".";
  } finally {
    candado.releaseLock();
  }
  return resumen + nota;
}

// Pestaña "Fitosanitarios + Unimap": solo para mirar, se rehace entera cada vez.
function unimapEscribirVista_(ss, apps, res, tz) {
  let h = ss.getSheetByName(UNIMAP_HOJA_VISTA);
  const n = UNIMAP_ENCABEZADO_VISTA.length;
  if (!h) {
    h = ss.insertSheet(UNIMAP_HOJA_VISTA);
    h.getRange(1, 1, 1, n).setValues([UNIMAP_ENCABEZADO_VISTA]).setFontWeight("bold").setBackground("#d9ead3");
    h.setFrozenRows(1);
    [90, 60, 130, 220, 110, 100, 90, 520].forEach((w, i) => h.setColumnWidth(i + 1, w));
    h.getRange("A1").setNote("Solo para mirar: se rehace sola. Los cambios se hacen en 'Fitosanitarios' (desde la app).");
  }
  const orden = apps
    .slice()
    .sort((a, b) => (a.dia === b.dia ? b.fila - a.fila : a.dia < b.dia ? 1 : -1));
  const filas = orden.map((a) => {
    const r = res.porFila[a.fila] || { has: 0, detalle: "", alerta: false };
    const dif = r.has > 0 && a.has > 0 ? Math.round((r.has - a.has) * 100) / 100 : "";
    const f = a.dia ? Utilities.parseDate(a.dia, tz, "yyyy-MM-dd") : "";
    return [f, a.lote, a.contratista, a.orden, a.has || "", r.has > 0 ? r.has : "", dif, r.detalle];
  });
  const viejas = Math.max(h.getLastRow() - 1, 0);
  if (viejas) h.getRange(2, 1, viejas, n).clearContent().setBackground(null);
  if (!filas.length) return;
  if (h.getMaxRows() < filas.length + 1) h.insertRowsAfter(h.getMaxRows(), filas.length + 1 - h.getMaxRows());
  h.getRange(2, 1, filas.length, n).setValues(filas);
  h.getRange(2, 1, filas.length, 1).setNumberFormat("dd/mm/yyyy");
  h.getRange(2, 5, filas.length, 3).setNumberFormat("0.00");
  h.getRange(2, 6, filas.length, 1).setBackgrounds(orden.map((a) => [res.porFila[a.fila] && res.porFila[a.fila].alerta ? UNIMAP_COLOR_DIFERENCIA : null]));
}

// ----------------------------------------------------------------------
// Menú y disparadores
// ----------------------------------------------------------------------

/** Menú: pide usuario y clave, prueba la conexión y recién si funciona los guarda. */
function unimapConectar() {
  const ui = SpreadsheetApp.getUi();
  const u = ui.prompt("Conectar Unimap", "Usuario de Unimap:", ui.ButtonSet.OK_CANCEL);
  if (u.getSelectedButton() !== ui.Button.OK || !u.getResponseText().trim()) return;
  const c = ui.prompt("Conectar Unimap", "Clave de Unimap (se guarda en tu cuenta de Google, no en la planilla):", ui.ButtonSet.OK_CANCEL);
  if (c.getSelectedButton() !== ui.Button.OK || !c.getResponseText()) return;
  const cred = { usuario: u.getResponseText().trim(), clave: c.getResponseText() };
  let msg;
  try {
    msg = unimapBajarTrabajos_(SpreadsheetApp.getActiveSpreadsheet(), cred);
  } catch (e) {
    ui.alert("No se pudo conectar", String(e.message || e) + "\n\nNo se guardó nada.", ui.ButtonSet.OK);
    return;
  }
  PropertiesService.getUserProperties().setProperties({ UNIMAP_USUARIO: cred.usuario, UNIMAP_CLAVE: cred.clave });
  let fin = "";
  try {
    fin = "\n" + actualizarUnimap();
  } catch (e) {
    fin = "\n" + (e.message || e);
  }
  ui.alert("Unimap conectado", msg + fin + "\nDesde ahora se actualiza solo todos los días a las " + UNIMAP_HORA + " hs (o a mano: Unimap → Actualizar ahora).", ui.ButtonSet.OK);
}

/** Menú: borra el usuario y la clave guardados. */
function unimapDesconectar() {
  const p = PropertiesService.getUserProperties();
  p.deleteProperty("UNIMAP_USUARIO");
  p.deleteProperty("UNIMAP_CLAVE");
  SpreadsheetApp.getUi().alert("Listo: se borraron el usuario y la clave de Unimap.");
}

/** Menú: actualiza ahora y muestra el resultado. */
function unimapActualizarAhora() {
  let msg;
  try {
    msg = actualizarUnimap();
  } catch (e) {
    msg = "No se pudo actualizar: " + (e.message || e);
  }
  SpreadsheetApp.getUi().alert("Unimap", msg, SpreadsheetApp.getUi().ButtonSet.OK);
}

function unimapMenu() {
  SpreadsheetApp.getUi()
    .createMenu("Unimap")
    .addItem("Actualizar ahora", "unimapActualizarAhora")
    .addItem("Conectar Unimap", "unimapConectar")
    .addItem("Desconectar Unimap", "unimapDesconectar")
    .addToUi();
}

/** Correr UNA vez (▶): crea las pestañas y los disparadores. Repetirlo no duplica nada. */
function instalarUnimap() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const propias = ["actualizarUnimap", "unimapMenu"];
  ScriptApp.getProjectTriggers()
    .filter((t) => propias.indexOf(t.getHandlerFunction()) >= 0)
    .forEach((t) => ScriptApp.deleteTrigger(t));
  unimapHojaTrabajos_(ss);
  ScriptApp.newTrigger("actualizarUnimap").timeBased().everyDays(1).atHour(UNIMAP_HORA).create();
  ScriptApp.newTrigger("unimapMenu").forSpreadsheet(ss).onOpen().create();
  try {
    unimapMenu();
    ss.toast('Listo. Ahora: menú "Unimap → Conectar Unimap".', "Unimap", 8);
  } catch (err) {}
}

if (typeof module !== "undefined") {
  module.exports = { unimapCalcular, unimapLeerTrabajos, unimapMezclar, unimapPedirTrabajos, unimapSesion, actualizarUnimap, instalarUnimap, unimapDia_ };
}
