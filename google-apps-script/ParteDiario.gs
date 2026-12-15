/**
 * Parte diario de la balanza (La Ranita): la hoja de carga de granos, armada sola.
 *
 * Va como archivo NUEVO dentro del Apps Script de la planilla de la app
 * (Extensiones → Apps Script → + → Secuencia de comandos → "ParteDiario"). No toca el
 * Code.gs ni hace falta crear una nueva versión de la implementación. Después, UNA vez:
 *   correr instalarParteDiario() (▶) y aceptar los permisos (mail y documentos).
 *
 * Qué hace:
 *   - Todos los días a las PARTE_HORA hs toma las cargas de "Carga de Granos" con la fecha
 *     de ese día y arma un PDF apaisado (A4) con el mismo formato que el parte de papel,
 *     con 25 cargas por hoja (si hay más, sigue en otra hoja; si hay menos, quedan renglones
 *     en blanco para completar a mano).
 *   - Lo manda por mail. Si ese día no hubo cargas, no manda nada.
 *   - También a mano: menú "Parte diario → Enviar el de hoy / Enviar el de otra fecha…".
 *
 * Todo sale de lo que ya se carga en la app (incluidos bruto y tara). En las cargas hechas antes
 * de que la app pidiera bruto y tara, esos dos casilleros quedan en blanco.
 */

// A quién se manda. Vacío = al dueño de la planilla. Varios: "a@x.com, b@y.com".
const PARTE_EMAIL = "";
const PARTE_HORA = 21; // hora del envío automático (0 a 23)
const PARTE_FILAS = 25; // cargas por hoja
const PARTE_EMPRESA = "La Ranita";
const PARTE_ZONA = "America/Argentina/Buenos_Aires";

// Columnas de la hoja. El ancho suma 800 pt (A4 apaisado menos márgenes).
// "campo" = de dónde sale en la planilla; sin campo = queda en blanco para escribir a mano.
const PARTE_COLUMNAS = [
  { titulo: "N°", ancho: 30, alinear: "C" },
  { titulo: "Cultivo", ancho: 50, alinear: "L" },
  { titulo: "Fecha", ancho: 40, alinear: "C" },
  { titulo: "Lote / origen", ancho: 90, alinear: "L" },
  { titulo: "Contratista", ancho: 75, alinear: "L" },
  { titulo: "Chofer", ancho: 115, alinear: "L" },
  { titulo: "Patente", ancho: 55, alinear: "L" },
  { titulo: "Bruto", ancho: 50, alinear: "R" },
  { titulo: "Tara", ancho: 50, alinear: "R" },
  { titulo: "Neto", ancho: 55, alinear: "R" },
  { titulo: "Hum %", ancho: 35, alinear: "C" },
  { titulo: "Destino", ancho: 70, alinear: "L" },
  { titulo: "Carta de porte / CTG", ancho: 85, alinear: "L" },
];
const PARTE_COL_NETO = PARTE_COLUMNAS.findIndex((c) => c.titulo === "Neto");
const PARTE_COL_CHOFER = PARTE_COLUMNAS.findIndex((c) => c.titulo === "Chofer");

function parteRelleno_(n, ancho) {
  let s = String(n);
  while (s.length < ancho) s = "0" + s;
  return s;
}

/** "2026-12-08" a partir de una fecha de la planilla (Date, texto ISO o dd/mm/aaaa). "" si no se entiende. */
function parteDia_(v) {
  if (Object.prototype.toString.call(v) === "[object Date]") return isNaN(v.getTime()) ? "" : Utilities.formatDate(v, PARTE_ZONA, "yyyy-MM-dd");
  const s = String(v === undefined || v === null ? "" : v).trim();
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    return isNaN(d.getTime()) ? s.slice(0, 10) : Utilities.formatDate(d, PARTE_ZONA, "yyyy-MM-dd");
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const ar = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (ar) return ar[3] + "-" + parteRelleno_(ar[2], 2) + "-" + parteRelleno_(ar[1], 2);
  return "";
}

function parteHoy_() {
  return Utilities.formatDate(new Date(), PARTE_ZONA, "yyyy-MM-dd");
}

function parteFechaLarga_(dia) {
  return dia.slice(8, 10) + "/" + dia.slice(5, 7) + "/" + dia.slice(0, 4);
}

/** 28440 → "28.440" */
function parteNumero_(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function parteTexto_(v) {
  return v === undefined || v === null ? "" : String(v).trim();
}

/** Las cargas de un día, en el orden en que se cargaron (por N° de carga). */
function parteCargasDelDia(todas, dia) {
  const num = (c) => {
    const n = parseInt(c.nCarga, 10);
    return isNaN(n) ? Infinity : n;
  };
  return todas
    .filter((c) => parteDia_(c.fecha) === dia)
    .sort((a, b) => {
      const d = num(a) - num(b);
      if (d !== 0 && !isNaN(d)) return d;
      return parteTexto_(a.fechaCreacionRegistro).localeCompare(parteTexto_(b.fechaCreacionRegistro));
    });
}

/** Una carga → una fila de la hoja (texto en el mismo orden que PARTE_COLUMNAS). */
function parteFilaCarga_(c, dia) {
  const origenes = [c.origenNombre, c.origen2Nombre, c.origen3Nombre].map(parteTexto_).filter(Boolean).join(" + ");
  const kg = parseFloat(c.kgNeto) || 0;
  const bruto = parseFloat(c.kgBrutos) || 0;
  const tara = parseFloat(c.tara) || 0;
  return [
    parteTexto_(c.nCarga),
    parteTexto_(c.cultivo),
    dia.slice(8, 10) + "/" + dia.slice(5, 7),
    origenes,
    parteTexto_(c.transportista),
    parteTexto_(c.chofer),
    parteTexto_(c.patente),
    bruto ? parteNumero_(bruto) : "",
    tara ? parteNumero_(tara) : "",
    kg ? parteNumero_(kg) : "",
    parteTexto_(c.humedad).replace(".", ","),
    parteTexto_(c.corredorNombre),
    parteTexto_(c.ctg),
  ];
}

/** Reparte las cargas en hojas de PARTE_FILAS renglones (la última se completa con renglones en blanco). */
function parteArmarHojas(cargas, dia) {
  const hojas = [];
  const cantidad = Math.max(1, Math.ceil(cargas.length / PARTE_FILAS));
  for (let h = 0; h < cantidad; h++) {
    const trozo = cargas.slice(h * PARTE_FILAS, (h + 1) * PARTE_FILAS);
    const filas = trozo.map((c) => parteFilaCarga_(c, dia));
    while (filas.length < PARTE_FILAS) filas.push(PARTE_COLUMNAS.map(() => ""));
    const kg = trozo.reduce((s, c) => s + (parseFloat(c.kgNeto) || 0), 0);
    hojas.push({ filas: filas, camiones: trozo.length, kg: kg });
  }
  return hojas;
}

function parteResumen_(cargas) {
  const porCultivo = {};
  let kg = 0;
  cargas.forEach((c) => {
    const k = parseFloat(c.kgNeto) || 0;
    kg += k;
    const cult = parteTexto_(c.cultivo) || "Sin cultivo";
    porCultivo[cult] = porCultivo[cult] || { camiones: 0, kg: 0 };
    porCultivo[cult].camiones++;
    porCultivo[cult].kg += k;
  });
  return { camiones: cargas.length, kg: kg, porCultivo: porCultivo };
}

function parteLineasResumen_(resumen) {
  return Object.keys(resumen.porCultivo).map((cult) => {
    const r = resumen.porCultivo[cult];
    return cult + ": " + r.camiones + (r.camiones === 1 ? " camión" : " camiones") + ", " + parteNumero_(r.kg) + " kg netos";
  });
}

function parteTituloHoja_(dia, i, total) {
  return "PARTE DIARIO DE LA BALANZA — " + PARTE_EMPRESA + "        Fecha: " + parteFechaLarga_(dia) + "        Hoja " + (i + 1) + " de " + total;
}

function parteEstilo_(objeto) {
  const A = DocumentApp.Attribute;
  const e = {};
  if (objeto.tam !== undefined) e[A.FONT_SIZE] = objeto.tam;
  if (objeto.negrita !== undefined) e[A.BOLD] = objeto.negrita;
  e[A.FONT_FAMILY] = "Arial";
  e[A.FOREGROUND_COLOR] = "#000000";
  return e;
}

/** Arma el PDF apaisado en un documento temporal (se manda a la papelera al terminar). */
function parteCrearPdf_(dia, hojas, resumen) {
  const doc = DocumentApp.create("Parte diario " + dia + " (temporal)");
  const id = doc.getId();
  try {
    const body = doc.getBody();
    body.clear();
    body.setPageWidth(842);
    body.setPageHeight(595);
    body.setMarginTop(28);
    body.setMarginBottom(28);
    body.setMarginLeft(21);
    body.setMarginRight(21);
    const alinear = { L: DocumentApp.HorizontalAlignment.LEFT, C: DocumentApp.HorizontalAlignment.CENTER, R: DocumentApp.HorizontalAlignment.RIGHT };

    hojas.forEach((hoja, i) => {
      const titulo = parteTituloHoja_(dia, i, hojas.length);
      // El primer título va en el párrafo vacío que deja body.clear(); setText() no devuelve nada.
      let p;
      if (i === 0) {
        p = body.getChild(0).asParagraph();
        p.setText(titulo);
      } else {
        p = body.appendParagraph(titulo);
      }
      p.setHeading(DocumentApp.ParagraphHeading.NORMAL);
      p.setSpacingBefore(0);
      p.setSpacingAfter(4);
      p.setAttributes(parteEstilo_({ tam: 11, negrita: true }));

      const filaTotal = PARTE_COLUMNAS.map(() => "");
      filaTotal[PARTE_COL_CHOFER] = "TOTAL DE LA HOJA";
      filaTotal[PARTE_COL_NETO] = hoja.kg ? parteNumero_(hoja.kg) : "";
      const datos = [PARTE_COLUMNAS.map((c) => c.titulo)].concat(hoja.filas).concat([filaTotal]);
      const tabla = body.appendTable(datos);
      tabla.setBorderWidth(0.5);
      tabla.setAttributes(parteEstilo_({ tam: 8, negrita: false }));
      PARTE_COLUMNAS.forEach((c, j) => tabla.setColumnWidth(j, c.ancho));

      for (let r = 0; r < datos.length; r++) {
        const fila = tabla.getRow(r);
        const esCabecera = r === 0;
        const esTotal = r === datos.length - 1;
        fila.setMinimumHeight(esCabecera ? 20 : 17);
        for (let j = 0; j < PARTE_COLUMNAS.length; j++) {
          const celda = fila.getCell(j);
          celda.setPaddingTop(2);
          celda.setPaddingBottom(2);
          celda.setPaddingLeft(3);
          celda.setPaddingRight(3);
          celda.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
          if (esCabecera) celda.setBackgroundColor("#e6e6e6");
          if (esTotal) celda.setBackgroundColor("#f2f2f2");
          const parrafo = celda.getChild(0).asParagraph();
          parrafo.setSpacingBefore(0);
          parrafo.setSpacingAfter(0);
          parrafo.setLineSpacing(1);
          parrafo.setAlignment(esCabecera ? alinear.C : esTotal && j === PARTE_COL_CHOFER ? alinear.R : alinear[PARTE_COLUMNAS[j].alinear]);
          if (esCabecera || esTotal) parrafo.setAttributes(parteEstilo_({ negrita: true }));
        }
      }
      if (i < hojas.length - 1) body.appendPageBreak();
    });

    const pie = body.appendParagraph(
      "Total del día: " + resumen.camiones + (resumen.camiones === 1 ? " camión" : " camiones") + " — " + parteNumero_(resumen.kg) + " kg netos"
    );
    pie.setSpacingBefore(4);
    pie.setAttributes(parteEstilo_({ tam: 9, negrita: true }));
    doc.saveAndClose();
    const pdf = doc.getAs("application/pdf");
    pdf.setName("Parte diario " + PARTE_EMPRESA + " " + dia + ".pdf");
    return pdf;
  } finally {
    try {
      DriveApp.getFileById(id).setTrashed(true);
    } catch (e) {}
  }
}

function parteLeerCargas_() {
  const cfg = SHEETS.cargaGranos;
  const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(cfg.name);
  return hoja ? leerPestana(hoja, cfg.headers) : [];
}

function parteDestino_() {
  const configurado = String(PARTE_EMAIL || "").trim();
  return configurado || Session.getEffectiveUser().getEmail();
}

/** Arma y manda el parte de un día. Devuelve el texto para avisar qué pasó. */
function parteEnviarDia_(dia) {
  const cargas = parteCargasDelDia(parteLeerCargas_(), dia);
  if (!cargas.length) return { enviado: false, mensaje: "No hay cargas con fecha " + parteFechaLarga_(dia) + ": no se mandó nada." };
  if (MailApp.getRemainingDailyQuota() < 1) throw new Error("Se agotó el límite diario de mails de Google. Probá mañana.");
  const resumen = parteResumen_(cargas);
  const hojas = parteArmarHojas(cargas, dia);
  const pdf = parteCrearPdf_(dia, hojas, resumen);
  const destino = parteDestino_();
  const lineas = parteLineasResumen_(resumen);
  const cuerpo = [
    "Parte diario de la balanza — " + PARTE_EMPRESA + " — " + parteFechaLarga_(dia),
    "",
    resumen.camiones + (resumen.camiones === 1 ? " camión" : " camiones") + ", " + parteNumero_(resumen.kg) + " kg netos.",
  ]
    .concat(lineas.length > 1 ? [""].concat(lineas.map((l) => "  • " + l)) : [])
    .concat(["", "Va adjunto el parte (" + hojas.length + (hojas.length === 1 ? " hoja" : " hojas") + ", " + PARTE_FILAS + " cargas por hoja), listo para imprimir."])
    .join("\n");
  MailApp.sendEmail({
    to: destino,
    subject: "Parte de balanza " + PARTE_EMPRESA + " — " + parteFechaLarga_(dia) + " (" + resumen.camiones + (resumen.camiones === 1 ? " camión, " : " camiones, ") + parteNumero_(resumen.kg) + " kg)",
    body: cuerpo,
    attachments: [pdf],
    name: "App de Campo — " + PARTE_EMPRESA,
  });
  return { enviado: true, mensaje: "Parte del " + parteFechaLarga_(dia) + " enviado a " + destino + " (" + resumen.camiones + " cargas, " + hojas.length + (hojas.length === 1 ? " hoja" : " hojas") + ")." };
}

/** La que corre sola todos los días. */
function enviarParteDiario() {
  Logger.log(parteEnviarDia_(parteHoy_()).mensaje);
}

/** Menú: manda el parte de hoy. */
function parteDiarioEnviarHoy() {
  const ui = SpreadsheetApp.getUi();
  try {
    ui.alert("Parte diario", parteEnviarDia_(parteHoy_()).mensaje, ui.ButtonSet.OK);
  } catch (e) {
    ui.alert("Parte diario", "No se pudo enviar: " + (e.message || e), ui.ButtonSet.OK);
  }
}

/** Menú: pide una fecha y manda el parte de ese día. */
function parteDiarioEnviarFecha() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt("Parte diario", "¿De qué fecha? (dd/mm/aaaa)", ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const dia = parteDia_(r.getResponseText());
  if (!dia) {
    ui.alert("Parte diario", "No entendí la fecha. Escribila así: 08/12/2026", ui.ButtonSet.OK);
    return;
  }
  try {
    ui.alert("Parte diario", parteEnviarDia_(dia).mensaje, ui.ButtonSet.OK);
  } catch (e) {
    ui.alert("Parte diario", "No se pudo enviar: " + (e.message || e), ui.ButtonSet.OK);
  }
}

function parteDiarioMenu() {
  SpreadsheetApp.getUi()
    .createMenu("Parte diario")
    .addItem("Enviar el de hoy", "parteDiarioEnviarHoy")
    .addItem("Enviar el de otra fecha…", "parteDiarioEnviarFecha")
    .addToUi();
}

/** Correr UNA vez (▶): deja el envío diario y el menú. Repetirlo no duplica nada. */
function instalarParteDiario() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const propias = ["enviarParteDiario", "parteDiarioMenu"];
  ScriptApp.getProjectTriggers()
    .filter((t) => propias.indexOf(t.getHandlerFunction()) >= 0)
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("enviarParteDiario").timeBased().everyDays(1).atHour(PARTE_HORA).create();
  ScriptApp.newTrigger("parteDiarioMenu").forSpreadsheet(ss).onOpen().create();
  try {
    parteDiarioMenu();
    ss.toast('Listo: se manda solo todos los días a las ' + PARTE_HORA + ' hs. Para probar: menú "Parte diario → Enviar el de otra fecha…".', "Parte diario", 10);
  } catch (err) {}
}

if (typeof module !== "undefined") {
  module.exports = { parteDia_, parteNumero_, parteCargasDelDia, parteFilaCarga_, parteArmarHojas, parteResumen_, parteLineasResumen_, parteEnviarDia_, parteCrearPdf_, PARTE_COLUMNAS, PARTE_FILAS };
}
