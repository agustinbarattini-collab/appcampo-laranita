// Fitosanitarios → "Tarjetas": el aplicador saca una foto de la tarjeta hidrosensible
// y queda guardada con la orden y el lote. Al sincronizar, la foto va a Drive
// (carpeta "Tarjetas hidrosensibles") y el link queda en la pestaña "Tarjetas".
// Se pueden cargar varias tarjetas por lote.
import { dbGetAll, dbPut, uid } from "./db.js";
import { eliminarRegistro } from "./cambios.js";
import { getOrdenesConEstado } from "./stockUtils.js";
import { toast } from "./ui.js";
import { selectorModo } from "./tanques.js";

const STORE = "tarjetasHidrosensibles";

// Lo último elegido: al sacar varias tarjetas seguidas no hay que volver a elegir orden y lote.
let seleccion = { ordenId: "", loteId: "" };

const escapar = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hoy = () => new Date().toISOString().slice(0, 10);
const horaDe = (iso) => {
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
};
const fechaTxt = (f) => String(f || "").slice(0, 10).split("-").reverse().join("/");

// Las miniaturas se arman con la foto guardada en el celular; hay que liberarlas al redibujar.
let urlsActivas = [];
function liberarUrls() {
  urlsActivas.forEach((u) => URL.revokeObjectURL(u));
  urlsActivas = [];
}

const tarjetasView = {
  async render(container) {
    liberarUrls();
    const [ordenesTodas, tarjetas] = await Promise.all([getOrdenesConEstado(), dbGetAll(STORE)]);
    // Primero las pendientes, pero también se pueden elegir las ya completadas: la tarjeta
    // muchas veces se sube al terminar.
    const ordenes = [...ordenesTodas.filter((o) => o.estado !== "completada"), ...ordenesTodas.filter((o) => o.estado === "completada")];
    const orden = ordenes.find((o) => o.id === seleccion.ordenId) || null;
    if (!orden) seleccion = { ordenId: "", loteId: "" };
    else if (!orden.lotes.some((l) => l.loteId === seleccion.loteId)) {
      seleccion.loteId = orden.lotes.length === 1 ? orden.lotes[0].loteId : "";
    }

    container.innerHTML = `
      <h2>Aplicación de Fitosanitarios</h2>
      ${selectorModo("tarjetas")}
      ${
        ordenes.length === 0
          ? `<div class="card empty-state">No hay órdenes de trabajo cargadas.</div>`
          : `<div class="card">
        <h3 style="margin-top:0;">Tarjeta hidrosensible</h3>
        <div class="field">
          <label>Orden de Trabajo</label>
          <select id="kOrden">
            <option value="">Elegí la orden...</option>
            ${ordenes
              .map((o) => `<option value="${o.id}" ${o.id === seleccion.ordenId ? "selected" : ""}>${escapar(o.nombre)} — ${escapar(o.contratistaNombre || "")}${o.estado === "completada" ? " (completada)" : ""}</option>`)
              .join("")}
          </select>
        </div>
        <div class="field hidden" id="kLoteField">
          <label>Lote</label>
          <select id="kLote"></select>
        </div>
        <div id="kForm"></div>
      </div>
      <div class="card hidden" id="kLista"></div>`
      }`;
    if (ordenes.length === 0) return;

    const kOrden = container.querySelector("#kOrden");
    const kLote = container.querySelector("#kLote");
    const kLoteField = container.querySelector("#kLoteField");
    const kForm = container.querySelector("#kForm");
    const kLista = container.querySelector("#kLista");
    const ordenActual = () => ordenes.find((o) => o.id === seleccion.ordenId) || null;

    const poblarLotes = () => {
      const o = ordenActual();
      if (!o) {
        kLoteField.classList.add("hidden");
        return;
      }
      kLoteField.classList.remove("hidden");
      kLote.innerHTML =
        (o.lotes.length > 1 ? '<option value="">Elegí el lote...</option>' : "") +
        o.lotes
          .slice()
          .sort((a, b) => a.loteNombre.localeCompare(b.loteNombre))
          .map((l) => `<option value="${l.loteId}" ${l.loteId === seleccion.loteId ? "selected" : ""}>${escapar(l.loteNombre)}</option>`)
          .join("");
    };

    const dibujar = () => {
      liberarUrls();
      const o = ordenActual();
      const lote = o ? o.lotes.find((l) => l.loteId === seleccion.loteId) : null;
      if (!o || !lote) {
        kForm.innerHTML = "";
        kLista.classList.add("hidden");
        return;
      }
      this.dibujarFormulario(container, kForm, kLista, { orden: o, lote, tarjetas });
    };

    kOrden.addEventListener("change", () => {
      seleccion = { ordenId: kOrden.value, loteId: "" };
      const o = ordenActual();
      if (o && o.lotes.length === 1) seleccion.loteId = o.lotes[0].loteId;
      poblarLotes();
      dibujar();
    });
    kLote.addEventListener("change", () => {
      seleccion.loteId = kLote.value;
      dibujar();
    });

    poblarLotes();
    dibujar();
  },

  dibujarFormulario(container, kForm, kLista, { orden, lote, tarjetas }) {
    let archivo = null;
    let urlPrevia = null;

    kForm.innerHTML = `
      <div class="field">
        <label>Foto de la tarjeta</label>
        <div class="row" style="gap:8px;">
          <button type="button" id="kSacar">Sacar foto</button>
          <button type="button" class="secondary" id="kGaleria">Elegir de la galería</button>
        </div>
        <input type="file" accept="image/*" capture="environment" id="kFotoCamara" class="hidden" />
        <input type="file" accept="image/*" id="kFotoGaleria" class="hidden" />
        <div id="kPrevia" style="margin-top:10px;"></div>
        <div class="muted">Tarjeta sola, de frente, con luz pareja y sin flash. Se sube a Google Drive al sincronizar.</div>
      </div>
      <div class="field">
        <label>Dónde estaba (opcional)</label>
        <input type="text" id="kObs" placeholder="Ej: borde norte, tarjeta 2, a 30 cm del suelo" />
      </div>
      <div class="field">
        <label>Fecha</label>
        <input type="date" id="kFecha" value="${hoy()}" />
      </div>
      <button type="button" id="kGuardar">Guardar tarjeta</button>`;

    const previa = kForm.querySelector("#kPrevia");
    const tomar = (input) => {
      const f = input.files && input.files[0];
      if (!f) return;
      archivo = f;
      if (urlPrevia) URL.revokeObjectURL(urlPrevia);
      urlPrevia = URL.createObjectURL(f);
      previa.innerHTML = `<img src="${urlPrevia}" alt="Tarjeta" style="max-width:100%; max-height:260px; border-radius:8px;" />`;
    };
    kForm.querySelector("#kSacar").addEventListener("click", () => kForm.querySelector("#kFotoCamara").click());
    kForm.querySelector("#kGaleria").addEventListener("click", () => kForm.querySelector("#kFotoGaleria").click());
    kForm.querySelector("#kFotoCamara").addEventListener("change", (e) => tomar(e.target));
    kForm.querySelector("#kFotoGaleria").addEventListener("change", (e) => tomar(e.target));

    kForm.querySelector("#kGuardar").addEventListener("click", async () => {
      if (!archivo) {
        alert("Sacá o elegí la foto de la tarjeta.");
        return;
      }
      const registro = {
        id: uid(),
        fecha: kForm.querySelector("#kFecha").value || hoy(),
        contratistaId: orden.contratistaId || "",
        contratistaNombre: orden.contratistaNombre || "",
        ordenTrabajoId: orden.id,
        ordenTrabajoNombre: orden.nombre,
        loteId: lote.loteId,
        loteNombre: lote.loteNombre,
        observaciones: kForm.querySelector("#kObs").value.trim(),
        foto: archivo,
        sincronizado: false,
        fechaCreacionRegistro: new Date().toISOString(),
      };
      await dbPut(STORE, registro);
      window.dispatchEvent(new Event("appcampo-sync-now"));
      toast("Tarjeta guardada.");
      if (urlPrevia) URL.revokeObjectURL(urlPrevia);
      this.render(container);
    });

    // Tarjetas ya cargadas de este lote.
    const delLote = tarjetas
      .filter((t) => t.ordenTrabajoId === orden.id && t.loteId === lote.loteId)
      .sort((a, b) => String(a.fechaCreacionRegistro).localeCompare(String(b.fechaCreacionRegistro)));
    if (delLote.length === 0) {
      kLista.classList.add("hidden");
      return;
    }
    kLista.classList.remove("hidden");
    kLista.innerHTML = `<h3 style="margin-top:0;">Tarjetas de ${escapar(lote.loteNombre)} (${delLote.length})</h3>`;
    delLote.forEach((t, i) => {
      let miniatura = "";
      if (t.foto) {
        const u = URL.createObjectURL(t.foto);
        urlsActivas.push(u);
        miniatura = `<img src="${u}" alt="Tarjeta ${i + 1}" style="width:64px; height:64px; object-fit:cover; border-radius:6px; flex:0 0 auto;" />`;
      }
      const verFoto = t.fotoUrl ? ` · <a href="${t.fotoUrl}" target="_blank" rel="noopener">Ver foto</a>` : "";
      const row = document.createElement("div");
      row.className = "list-item";
      row.innerHTML = `
        <div style="display:flex; gap:10px; align-items:center;">
          ${miniatura}
          <div>
            <div><strong>Tarjeta ${i + 1}</strong> · ${fechaTxt(t.fecha)} ${horaDe(t.fechaCreacionRegistro)}${verFoto}</div>
            ${t.observaciones ? `<div class="muted">${escapar(t.observaciones)}</div>` : ""}
          </div>
        </div>
        <div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px;">
          <span class="pill ${t.sincronizado ? "sincronizado" : "pendiente"}">${t.sincronizado ? "Subida" : "Pendiente"}</span>
          <button type="button" class="danger" data-accion="eliminar">Eliminar</button>
        </div>`;
      row.querySelector('[data-accion="eliminar"]').addEventListener("click", async () => {
        if (!confirm(`¿Eliminar la tarjeta ${i + 1}?${t.sincronizado ? "\nSe saca también de la planilla (la foto queda en Drive)." : ""}`)) return;
        await eliminarRegistro(STORE, "tarjetaHidrosensible", t.id);
        window.dispatchEvent(new Event("appcampo-sync-now"));
        this.render(container);
      });
      kLista.appendChild(row);
    });
  },
};

export { tarjetasView };
