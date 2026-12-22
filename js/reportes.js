// Pestaña "Reporte": rindes por lote. Solo lectura, no guarda ni cambia nada.
// En La Ranita no hay datos de recibo (ni mermas): todo sale de los kg de campo.
import { dbGetAll } from "./db.js";
import { getSilosBolsaConStock } from "./stockUtils.js";
import { calcularReporte, opcionesReporte } from "./reporteCalculo.js";

let seleccion = "";

const miles = (n) => Math.round(n).toLocaleString("es-AR");
const kgOGuion = (n) => (Math.round(n) ? miles(n) : "–");
const escapar = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function tarjeta(titulo, valor, unidad = "kg") {
  return `<div class="rep-total"><span>${titulo}</span><strong>${valor}</strong><em>${unidad}</em></div>`;
}

const rinde = (v) => (v === null ? "–" : miles(v));

// hayMarca: la app ya permite marcar la última carga del lote.
function filaLote(f, hayMarca) {
  const marca = !hayMarca || f.finalizado ? "" : '<span class="rep-pendiente" title="El lote todavía no se marcó como finalizado">rinde parcial</span>';
  return `<tr>
    <th scope="row">${escapar(f.nombre)}${marca}</th>
    <td>${f.ha ? f.ha.toLocaleString("es-AR") : "–"}</td>
    <td>${f.haCosechada ? f.haCosechada.toLocaleString("es-AR") : "–"}</td>
    <td>${miles(f.campo)}</td>
    <td class="rep-rinde">${rinde(f.rindeCampo)}</td>
    <td class="rep-rinde rep-cos">${rinde(f.rindeCampoCos)}</td>
    <td>${kgOGuion(f.silo)}</td>
  </tr>`;
}

function cuerpoReporte(r, hayMarca) {
  const avisos = [];
  if (hayMarca && r.sinFinalizar.length) {
    avisos.push(`Lotes sin finalizar: ${r.sinFinalizar.map(escapar).join(", ")}. Su rinde es parcial hasta que se marque la última carga del lote.`);
  }
  if (r.sinHa.length) avisos.push(`Sin hectáreas en Plan de Siembra: ${r.sinHa.map(escapar).join(", ")}. No entran en el rinde total.`);
  if (r.sinOrigen.length) {
    const nombres = r.sinOrigen.slice(0, 8).map(escapar).join(", ") + (r.sinOrigen.length > 8 ? "…" : "");
    avisos.push(`${r.sinOrigen.length} bolsas sin lote de origen (${nombres}): no entran en el rinde por lote. Se completa en la columna loteOrigen de Maestros - Silos Bolsa.`);
  }
  if (r.ambiguas.length) {
    avisos.push(`Bolsas con varios lotes sin los kg de cada uno: ${r.ambiguas.map(escapar).join(", ")}. Escribilo así: 6m1: 120000; 6m3: 80000.`);
  }
  return `
    <div class="rep-totales">
      ${tarjeta("Kg campo (desde lote)", miles(r.total.campo))}
      ${tarjeta("En silo bolsa", miles(r.saldoSilos))}
    </div>
    ${avisos.map((a) => `<div class="rep-aviso">${a}</div>`).join("")}
    <div class="card">
      <h2 style="margin-top:0;">Kilos por lote</h2>
      <div class="rep-scroll">
        <table class="rep-tabla">
          <thead><tr>
            <th>Lote</th><th>Ha sembradas</th><th>Ha cosechadas</th><th>Kg campo</th><th>Rinde campo s/ sembrada kg/ha</th><th class="rep-cos">Rinde campo s/ cosechada kg/ha</th><th>Kg en silo bolsa</th>
          </tr></thead>
          <tbody>${r.filas.map((f) => filaLote(f, hayMarca)).join("")}</tbody>
          <tfoot>${filaLote(r.total, hayMarca)}</tfoot>
        </table>
      </div>
      <p class="muted">Kg campo = lo que fue del lote a camión más lo que fue a silo bolsa. Rinde = kg campo / hectáreas, sobre la superficie sembrada y sobre la cosechada. Las hectáreas cosechadas se cargan en la columna superficieCosechada de Maestros - Plan Siembra.</p>
    </div>
    <div class="card">
      <h2 style="margin-top:0;">Silo bolsa</h2>
      ${
        r.bolsas.length === 0
          ? '<div class="empty-state">No queda stock en silos bolsa.</div>'
          : `<table class="rep-tabla rep-bolsas">
              <thead><tr><th>Bolsa</th><th>Lote</th><th>Saldo (kg)</th></tr></thead>
              <tbody>${r.bolsas
                .map((b) => `<tr><th scope="row">${escapar(b.nombre)}</th><td>${b.lotes.map(escapar).join(", ") || "–"}</td><td>${miles(b.saldo)}</td></tr>`)
                .join("")}</tbody>
              <tfoot><tr><th scope="row">TOTAL</th><td></td><td>${miles(r.saldoSilos)}</td></tr></tfoot>
            </table>`
      }
    </div>`;
}

async function dibujar(container) {
  const [cargas, planes, silos] = await Promise.all([dbGetAll("cargasGranos"), dbGetAll("planSiembra"), getSilosBolsaConStock()]);
  const el = container.querySelector("#reporte");
  if (!el) return; // el usuario ya cambió de pestaña
  const opciones = opcionesReporte(cargas, silos);
  if (opciones.length === 0) {
    el.innerHTML = '<div class="card"><div class="empty-state">Todavía no hay cargas de granos ni bolsas con stock.</div></div>';
    return;
  }
  const elegida = opciones.find((o) => o.clave === seleccion) || opciones[0];
  const reporte = calcularReporte({ cargas, silos, planes, campaniaId: elegida.campaniaId, grano: elegida.grano });
  el.innerHTML = `
    <div class="card">
      <div class="field" style="margin-bottom:0;">
        <label for="repCampania">Campaña y cultivo</label>
        <select id="repCampania">${opciones
          .map((o) => `<option value="${o.clave}"${o === elegida ? " selected" : ""}>${escapar(o.cultivo)}${o.campaniaNombre ? " · " + escapar(o.campaniaNombre) : ""}</option>`)
          .join("")}</select>
      </div>
    </div>
    ${cuerpoReporte(reporte, cargas.some((c) => c.lotesFinalizados !== undefined))}`;
  el.querySelector("#repCampania").addEventListener("change", (e) => {
    seleccion = e.target.value;
    dibujar(container);
  });
}

const reportesView = {
  async render(container) {
    container.innerHTML = '<div id="reporte"></div>';
    await dibujar(container);
  },
};

export { reportesView };
