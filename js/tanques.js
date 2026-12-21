// Fitosanitarios → "Por tanques": el aplicador va cargando cada tanque (las has
// que cubre y los productos que le puso) y, en el último, marca "última carga":
// ahí se suman todos los tanques y se guarda la aplicación de siempre.
//
// Cada tanque se guarda y sincroniza solo (pestaña "Tanques" de la planilla). La
// aplicación (pestaña "Fitosanitarios") recién se crea al cerrar el lote, así que
// hasta entonces la orden sigue pendiente. Si se borra esa aplicación, el lote
// vuelve a quedar abierto con sus tanques.
import { dbGetAll, dbPut, uid } from "./db.js";
import { guardarEdicion, eliminarRegistro } from "./cambios.js";
import { getOrdenesConEstado } from "./stockUtils.js";
import { toast, parseNumero } from "./ui.js";
import { APP_CONFIG } from "./config.js";
import { cantidadSugerida, tanquesDelLote, resumirTanques, compararConOrden, armarAplicacion, redondear } from "./tanquesCalculo.js";

const STORE = "tanquesAplicacion";
const STORE_APLICACIONES = "aplicacionesFitosanitarios";
const MAX_PRODUCTOS = APP_CONFIG.maxProductos || 6;
const PREFERENCIA_KEY = "appcampo_fito_modo_" + APP_CONFIG.empresaId;

// Orden y lote elegidos, y el tanque que se está corrigiendo (null = tanque nuevo).
let seleccion = { ordenId: "", loteId: "" };
let editando = null;

const numeroTxt = (n) => (n === null || n === undefined ? "–" : Number(n).toLocaleString("es-AR", { maximumFractionDigits: 2 }));
const escapar = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hoy = () => new Date().toISOString().slice(0, 10);
const horaDe = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
};

// Qué forma de cargar se usó la última vez: la pestaña Fitosanitarios abre directo en esa.
function modoPreferido() {
  return localStorage.getItem(PREFERENCIA_KEY) === "tanques" ? "tanques" : "completa";
}
function recordarModo(modo) {
  localStorage.setItem(PREFERENCIA_KEY, modo);
}

function selectorModo(activo) {
  const link = (modo, texto) => `<a href="#fitosanitarios/${modo}" class="${activo === modo ? "active" : ""}">${texto}</a>`;
  return `<div class="subtabs">${link("completa", "Aplicación completa")}${link("tanques", "Por tanques")}${link("tarjetas", "Tarjetas")}</div>`;
}

function opcionesProductos(insumos, excluidos) {
  return (
    '<option value="">Elegí el producto...</option>' +
    insumos
      .filter((i) => !excluidos.has(i.id))
      .sort((a, b) => a.nombre.localeCompare(b.nombre))
      .map((i) => `<option value="${i.id}">${escapar(i.nombre)}</option>`)
      .join("")
  );
}

const tanquesView = {
  async render(container) {
    recordarModo("tanques");
    const [ordenes, insumos, todosLosTanques] = await Promise.all([getOrdenesConEstado(), dbGetAll("insumos"), dbGetAll(STORE)]);
    const pendientes = ordenes.filter((o) => o.estado !== "completada");

    // Si lo elegido ya no está pendiente (se cerró el lote, se completó la orden), se limpia.
    const ordenElegida = pendientes.find((o) => o.id === seleccion.ordenId) || null;
    if (!ordenElegida) seleccion = { ordenId: "", loteId: "" };
    else if (!ordenElegida.lotesFaltantes.some((l) => l.loteId === seleccion.loteId)) {
      seleccion.loteId = ordenElegida.lotesFaltantes.length === 1 ? ordenElegida.lotesFaltantes[0].loteId : "";
    }

    container.innerHTML = `
      <h2>Aplicación de Fitosanitarios</h2>
      ${selectorModo("tanques")}
      ${
        pendientes.length === 0
          ? `<div class="card empty-state">No hay órdenes pendientes. Para una aplicación sin orden, usá "Aplicación completa".</div>`
          : `<div id="enCurso"></div>
      <div class="card">
        <div class="field">
          <label>Orden de Trabajo</label>
          <select id="tOrden">
            <option value="">Elegí la orden...</option>
            ${pendientes
              .map(
                (o) =>
                  `<option value="${o.id}" ${o.id === seleccion.ordenId ? "selected" : ""}>${escapar(o.nombre)} — ${escapar(o.contratistaNombre || "")}</option>`
              )
              .join("")}
          </select>
        </div>
        <div class="field hidden" id="tLoteField">
          <label>Lote</label>
          <select id="tLote"></select>
        </div>
      </div>
      <div id="panelTanque"></div>`
      }`;

    if (pendientes.length === 0) return;

    const tOrden = container.querySelector("#tOrden");
    const tLote = container.querySelector("#tLote");
    const tLoteField = container.querySelector("#tLoteField");
    const panel = container.querySelector("#panelTanque");
    const ordenActual = () => pendientes.find((o) => o.id === seleccion.ordenId) || null;

    // Lotes con tanques ya cargados que todavía no se cerraron: se retoman con un toque.
    const enCurso = [];
    for (const o of pendientes) {
      for (const l of o.lotesFaltantes) {
        const t = tanquesDelLote(todosLosTanques, o.id, l.loteId);
        if (t.length) enCurso.push({ orden: o, lote: l, resumen: resumirTanques(t) });
      }
    }
    const enCursoEl = container.querySelector("#enCurso");
    if (enCurso.length) {
      enCursoEl.innerHTML = `<div class="card"><strong>Lotes en curso</strong>${enCurso
        .map(
          (e, i) => `<div class="list-item">
          <div><div><strong>${escapar(e.lote.loteNombre)}</strong> · ${escapar(e.orden.nombre)}</div>
          <div class="muted">${e.resumen.tanques} ${e.resumen.tanques === 1 ? "tanque" : "tanques"} · ${numeroTxt(e.resumen.hectareas)} ha</div></div>
          <button type="button" class="secondary" data-seguir="${i}">Seguir</button>
        </div>`
        )
        .join("")}</div>`;
      enCursoEl.querySelectorAll("[data-seguir]").forEach((b) =>
        b.addEventListener("click", () => {
          const e = enCurso[Number(b.dataset.seguir)];
          seleccion = { ordenId: e.orden.id, loteId: e.lote.loteId };
          editando = null;
          this.render(container);
          window.scrollTo(0, 0);
        })
      );
    }

    const poblarLotes = () => {
      const orden = ordenActual();
      if (!orden) {
        tLoteField.classList.add("hidden");
        return;
      }
      tLoteField.classList.remove("hidden");
      tLote.innerHTML =
        (orden.lotesFaltantes.length > 1 ? '<option value="">Elegí el lote...</option>' : "") +
        orden.lotesFaltantes
          .slice()
          .sort((a, b) => a.loteNombre.localeCompare(b.loteNombre))
          .map((l) => `<option value="${l.loteId}" ${l.loteId === seleccion.loteId ? "selected" : ""}>${escapar(l.loteNombre)}</option>`)
          .join("");
    };

    const dibujarPanel = () => {
      const orden = ordenActual();
      const lote = orden ? orden.lotesFaltantes.find((l) => l.loteId === seleccion.loteId) : null;
      if (!orden || !lote) {
        panel.innerHTML = "";
        return;
      }
      this.dibujarPanel(container, panel, { orden, lote, insumos, tanques: todosLosTanques });
    };

    tOrden.addEventListener("change", () => {
      seleccion = { ordenId: tOrden.value, loteId: "" };
      editando = null;
      const orden = ordenActual();
      if (orden && orden.lotesFaltantes.length === 1) seleccion.loteId = orden.lotesFaltantes[0].loteId;
      poblarLotes();
      dibujarPanel();
    });
    tLote.addEventListener("change", () => {
      seleccion.loteId = tLote.value;
      editando = null;
      dibujarPanel();
    });

    poblarLotes();
    dibujarPanel();
  },

  // Lo de abajo: avance del lote, formulario del tanque y tanques ya cargados.
  dibujarPanel(container, panel, { orden, lote, insumos, tanques }) {
    const delLote = tanquesDelLote(tanques, orden.id, lote.loteId);
    const resumen = resumirTanques(delLote);
    const cuenta = compararConOrden(resumen, orden);
    const hasPlan = orden.lotes.length === 1 && orden.has ? orden.has : null;
    const contratistaNombre = orden.contratistaNombre || "";

    const progreso = delLote.length
      ? `<div class="tanque-progreso">
          <div><strong>${numeroTxt(resumen.hectareas)} ha</strong> en ${resumen.tanques} ${resumen.tanques === 1 ? "tanque" : "tanques"}${
            hasPlan ? ` · de ${numeroTxt(hasPlan)} ha de la orden${resumen.hectareas < hasPlan ? ` (faltan ${numeroTxt(redondear(hasPlan - resumen.hectareas))})` : ""}` : ""
          }</div>
          ${cuenta
            .map(
              (p) =>
                `<div class="muted">${escapar(p.productoNombre)}: ${numeroTxt(p.cantidad)} ${escapar(p.unidad)} · dosis real ${numeroTxt(p.dosisReal)} ${escapar(p.unidad)}/ha${
                  p.dosisSugerida !== null ? ` (sugerida ${numeroTxt(p.dosisSugerida)})` : " (fuera de la orden)"
                }</div>`
            )
            .join("")}
        </div>`
      : `<div class="muted">Todavía no cargaste ningún tanque de este lote.${hasPlan ? ` La orden es de ${numeroTxt(hasPlan)} ha.` : ""}</div>`;

    panel.innerHTML = `
      <div class="card">
        <h2 style="margin-top:0;">${escapar(lote.loteNombre)}</h2>
        ${progreso}
      </div>
      ${
        editando
          ? `<div class="card" style="border:2px solid var(--color-primario);"><strong>Estás corrigiendo un tanque</strong>
          <div class="muted">Cambiá lo que esté mal y tocá "Guardar cambios".</div>
          <button type="button" class="secondary" id="btnCancelarTanque" style="margin-top:8px;">Cancelar corrección</button></div>`
          : ""
      }
      <div class="card">
        <form id="formTanque">
          <h3 style="margin-top:0;">${editando ? "Corregir tanque" : `Tanque ${delLote.length + 1}`}</h3>
          <div class="field">
            <label>Has de este tanque</label>
            <input type="text" inputmode="decimal" id="tHas" class="tanque-has" placeholder="0" autocomplete="off" required />
          </div>
          <div id="tProductos"></div>
          <button type="button" class="secondary" id="btnOtroProducto" style="margin-bottom:12px;">+ Otro producto</button>
          <div class="field">
            <label>Comentarios (opcional)</label>
            <input type="text" id="tComentarios" />
          </div>
          <div class="field">
            <label>Fecha</label>
            <input type="date" id="tFecha" value="${hoy()}" required />
          </div>
          ${
            editando
              ? ""
              : `<label class="check-ultima"><input type="checkbox" id="tUltima" /> <span>Última carga del lote</span></label>`
          }
          <button type="submit" id="btnGuardarTanque">${editando ? "Guardar cambios" : "Guardar tanque"}</button>
        </form>
      </div>
      <div class="card" id="listaTanques"></div>`;

    const tHas = panel.querySelector("#tHas");
    const filasEl = panel.querySelector("#tProductos");
    const btnOtro = panel.querySelector("#btnOtroProducto");
    const btnGuardar = panel.querySelector("#btnGuardarTanque");
    const tUltima = panel.querySelector("#tUltima");

    // Una fila por producto de la orden: viene la cantidad que corresponde para las has del tanque.
    const filaHtml = (p, esExtra) => `
      <div class="field fila-tanque" ${esExtra ? 'data-extra="1"' : `data-producto-id="${p.productoId}" data-dosis="${p.dosisPorHa}" data-unidad="${escapar(p.unidad || "")}"`}>
        ${
          esExtra
            ? `<select class="tProductoExtra">${opcionesProductos(insumos, new Set())}</select>`
            : `<label class="tanque-prod-nombre">${escapar(p.productoNombre)}</label>`
        }
        <div class="row producto-row">
          <input type="text" inputmode="decimal" class="tCantidad" placeholder="Cantidad" autocomplete="off" />
          <span class="tanque-unidad">${escapar(p.unidad || "")}</span>
          ${esExtra ? '<button type="button" class="secondary tQuitar">Quitar</button>' : ""}
        </div>
        <div class="muted dosisTanque"></div>
      </div>`;
    filasEl.innerHTML = orden.comparacionProductos.map((p) => filaHtml(p, false)).join("");

    const filas = () => [...filasEl.querySelectorAll(".fila-tanque")];

    // Lo sugerido y lo real, en vivo, al lado de cada producto.
    const actualizarNota = (fila) => {
      const has = parseNumero(tHas.value);
      const cantidad = parseNumero(fila.querySelector(".tCantidad").value);
      const nota = fila.querySelector(".dosisTanque");
      const real = has > 0 && cantidad > 0 ? `${numeroTxt(redondear(cantidad / has))} ${fila.dataset.unidad || ""}/ha` : "—";
      nota.textContent = fila.dataset.extra ? `Fuera de la orden · Dosis real: ${real}` : `Sugerida: ${numeroTxt(Number(fila.dataset.dosis))} ${fila.dataset.unidad || ""}/ha · Dosis real: ${real}`;
    };
    const enlazarFila = (fila) => {
      fila.querySelector(".tCantidad").addEventListener("input", (e) => {
        // Lo que se escribe a mano deja de recalcularse al cambiar las has; vaciarlo lo devuelve a lo sugerido.
        fila.dataset.manual = e.target.value.trim() === "" ? "" : "1";
        if (!fila.dataset.manual) recalcularSugeridas();
        actualizarNota(fila);
      });
      const sel = fila.querySelector(".tProductoExtra");
      if (sel) {
        sel.addEventListener("change", () => {
          const ins = insumos.find((i) => i.id === sel.value);
          fila.dataset.productoId = sel.value;
          fila.dataset.unidad = ins ? ins.unidad || "" : "";
          fila.querySelector(".tanque-unidad").textContent = fila.dataset.unidad;
          actualizarNota(fila);
        });
        fila.querySelector(".tQuitar").addEventListener("click", () => fila.remove());
      }
      actualizarNota(fila);
    };
    function recalcularSugeridas() {
      const has = parseNumero(tHas.value);
      for (const fila of filas()) {
        if (fila.dataset.extra || fila.dataset.manual) continue;
        const sugerida = cantidadSugerida(Number(fila.dataset.dosis), has);
        fila.querySelector(".tCantidad").value = sugerida > 0 ? String(sugerida) : "";
      }
      filas().forEach(actualizarNota);
    }
    filas().forEach(enlazarFila);
    tHas.addEventListener("input", recalcularSugeridas);

    const agregarExtra = (presel) => {
      if (filas().length >= MAX_PRODUCTOS) {
        alert(`Se pueden cargar hasta ${MAX_PRODUCTOS} productos por tanque.`);
        return null;
      }
      const wrap = document.createElement("div");
      wrap.innerHTML = filaHtml({ unidad: "" }, true);
      const fila = wrap.firstElementChild;
      const usados = new Set(filas().map((f) => f.dataset.productoId).filter(Boolean));
      fila.querySelector(".tProductoExtra").innerHTML = opcionesProductos(insumos, usados);
      filasEl.appendChild(fila);
      enlazarFila(fila);
      if (presel) {
        const sel = fila.querySelector(".tProductoExtra");
        if (![...sel.options].some((o) => o.value === presel.productoId)) {
          sel.insertAdjacentHTML("beforeend", `<option value="${presel.productoId}">${escapar(presel.productoNombre)}</option>`);
        }
        sel.value = presel.productoId;
        sel.dispatchEvent(new Event("change"));
      }
      return fila;
    };
    btnOtro.addEventListener("click", () => agregarExtra());

    // Corrección: se precarga el tanque elegido.
    if (editando) {
      tHas.value = String(editando.hectareas ?? "");
      panel.querySelector("#tComentarios").value = editando.comentarios || "";
      panel.querySelector("#tFecha").value = String(editando.fecha || hoy()).slice(0, 10);
      for (const p of editando.productos || []) {
        let fila = filas().find((f) => f.dataset.productoId === p.productoId);
        if (!fila) fila = agregarExtra(p);
        if (!fila) continue;
        fila.querySelector(".tCantidad").value = String(p.cantidad);
        fila.dataset.manual = "1";
        actualizarNota(fila);
      }
      panel.querySelector("#btnCancelarTanque").addEventListener("click", () => {
        editando = null;
        this.render(container);
      });
      panel.scrollIntoView({ block: "start" });
    }

    if (tUltima) {
      tUltima.addEventListener("change", () => {
        btnGuardar.textContent = tUltima.checked ? "Guardar y cerrar el lote" : "Guardar tanque";
      });
    }

    panel.querySelector("#formTanque").addEventListener("submit", async (e) => {
      e.preventDefault();
      const has = parseNumero(tHas.value);
      if (has <= 0) {
        alert("Cargá las has de este tanque.");
        return;
      }
      const productos = [];
      const idsVistos = new Set();
      for (const fila of filas()) {
        const productoId = fila.dataset.productoId;
        const cantidad = parseNumero(fila.querySelector(".tCantidad").value);
        if (!productoId || cantidad <= 0) continue;
        if (idsVistos.has(productoId)) {
          alert("Elegiste el mismo producto en más de una fila. Sumalo en una sola.");
          return;
        }
        idsVistos.add(productoId);
        const ins = insumos.find((i) => i.id === productoId);
        const delPlan = orden.comparacionProductos.find((p) => p.productoId === productoId);
        productos.push({
          productoId,
          productoNombre: delPlan ? delPlan.productoNombre : ins ? ins.nombre : "",
          unidad: delPlan ? delPlan.unidad || "" : ins ? ins.unidad || "" : "",
          cantidad,
        });
      }
      if (productos.length === 0) {
        alert("Cargá al menos un producto con cantidad.");
        return;
      }

      const otros = delLote.filter((t) => !editando || t.id !== editando.id);
      const hasPrevias = resumirTanques(otros).hectareas;
      if (hasPlan && hasPrevias + has > hasPlan * 1.01) {
        const sigue = confirm(`Con este tanque sumás ${numeroTxt(redondear(hasPrevias + has))} ha y la orden es de ${numeroTxt(hasPlan)} ha.\n¿Seguir igual?`);
        if (!sigue) return;
      }

      const datos = {
        fecha: panel.querySelector("#tFecha").value,
        contratistaId: orden.contratistaId || "",
        contratistaNombre,
        loteId: lote.loteId,
        loteNombre: lote.loteNombre,
        ordenTrabajoId: orden.id,
        ordenTrabajoNombre: orden.nombre,
        hectareas: has,
        productos,
        comentarios: panel.querySelector("#tComentarios").value.trim(),
      };
      const ultima = !!(tUltima && tUltima.checked);
      const nuevo = editando ? { ...editando, ...datos } : { id: uid(), ...datos, sincronizado: false, fechaCreacionRegistro: new Date().toISOString() };

      // Última carga: antes de cerrar se muestra la cuenta de siempre y se pide confirmar.
      let aplicacion = null;
      if (ultima) {
        const todos = [...otros, nuevo].sort((a, b) => String(a.fechaCreacionRegistro).localeCompare(String(b.fechaCreacionRegistro)));
        aplicacion = armarAplicacion(todos);
        const lineas = compararConOrden(resumirTanques(todos), orden).map(
          (p) =>
            `• ${p.productoNombre}: ${numeroTxt(p.cantidad)} ${p.unidad} → ${numeroTxt(p.dosisReal)} ${p.unidad}/ha` +
            (p.dosisSugerida !== null ? ` (sugerida ${numeroTxt(p.dosisSugerida)})` : " (fuera de la orden)")
        );
        const ok = confirm(
          `Vas a cerrar el lote ${lote.loteNombre}: ${todos.length} ${todos.length === 1 ? "tanque" : "tanques"}, ${numeroTxt(aplicacion.hectareas)} ha.\n\n${lineas.join("\n")}\n\n` +
            `Se guarda como una sola aplicación y el lote queda aplicado en la orden. ¿Confirmás?`
        );
        if (!ok) return;
      }

      if (editando) await guardarEdicion(STORE, "tanqueAplicacion", nuevo);
      else await dbPut(STORE, nuevo);
      if (aplicacion) {
        await dbPut(STORE_APLICACIONES, { id: uid(), ...aplicacion, sincronizado: false, fechaCreacionRegistro: new Date().toISOString() });
      }
      window.dispatchEvent(new Event("appcampo-sync-now"));
      editando = null;
      if (aplicacion) {
        seleccion.loteId = "";
        toast(`Lote ${lote.loteNombre} cerrado: ${numeroTxt(aplicacion.hectareas)} ha.`, 3500);
      } else {
        toast("Tanque guardado.");
      }
      this.render(container);
      window.scrollTo(0, 0);
    });

    // Tanques ya cargados de este lote.
    const lista = panel.querySelector("#listaTanques");
    if (delLote.length === 0) {
      lista.classList.add("hidden");
      return;
    }
    lista.innerHTML = `<h3 style="margin-top:0;">Tanques cargados</h3>`;
    delLote.forEach((t, i) => {
      const row = document.createElement("div");
      row.className = "list-item";
      row.innerHTML = `
        <div>
          <div><strong>Tanque ${i + 1}</strong> · ${horaDe(t.fechaCreacionRegistro)} · ${numeroTxt(t.hectareas)} ha</div>
          <div class="muted">${(t.productos || []).map((p) => `${escapar(p.productoNombre)}: ${numeroTxt(p.cantidad)} ${escapar(p.unidad || "")}`).join(", ")}${t.comentarios ? " · " + escapar(t.comentarios) : ""}</div>
        </div>
        <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
          <span class="pill ${t.sincronizado ? "sincronizado" : "pendiente"}">${t.sincronizado ? "Sincronizado" : "Pendiente"}</span>
          <button type="button" class="secondary" data-accion="editar">Editar</button>
          <button type="button" class="danger" data-accion="eliminar">Eliminar</button>
        </div>`;
      row.querySelector('[data-accion="editar"]').addEventListener("click", () => {
        editando = t;
        this.render(container);
      });
      row.querySelector('[data-accion="eliminar"]').addEventListener("click", async () => {
        if (!confirm(`¿Eliminar el tanque ${i + 1} (${numeroTxt(t.hectareas)} ha)?`)) return;
        await eliminarRegistro(STORE, "tanqueAplicacion", t.id);
        if (editando && editando.id === t.id) editando = null;
        window.dispatchEvent(new Event("appcampo-sync-now"));
        this.render(container);
      });
      lista.appendChild(row);
    });
  },
};

export { tanquesView, selectorModo, modoPreferido, recordarModo };
