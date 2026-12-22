// Reporte de rindes por lote (solo cálculo, sin pantalla ni base de datos).
// En La Ranita no hay datos de recibo ni mermas: todo son kg de campo.
//
// - Kg campo: lo cargado desde el lote a camión, más lo que fue a silo bolsa. El origen
//   de cada bolsa se escribe en la columna "loteOrigen" de Maestros - Silos Bolsa.
// - Silo bolsa: solo el saldo que queda, repartido entre los lotes que la llenaron.
// - Rinde = kg campo / ha, sobre la superficie sembrada y sobre la cosechada.
import { claveGrano, nombreGrano, nombresFinalizados } from "./stockUtils.js";

const clave = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

// Los (hasta 3) orígenes de una carga con los kg de cada uno.
function origenes(c) {
  const kg2 = c.kgOrigen2 || 0;
  const kg3 = c.kgOrigen3 || 0;
  return [
    { tipo: c.origenTipo, id: c.origenId, nombre: c.origenNombre, kg: (c.kgNeto || 0) - kg2 - kg3 },
    { tipo: c.origen2Tipo, id: c.origen2Id, nombre: c.origen2Nombre, kg: kg2 },
    { tipo: c.origen3Tipo, id: c.origen3Id, nombre: c.origen3Nombre, kg: kg3 },
  ].filter((o) => o.nombre && o.kg);
}

// Columna "loteOrigen": "6m1", o si la llenaron varios lotes, "6m1: 120000; 6m3: 80000".
function lotesDeOrigen(texto) {
  return String(texto || "")
    .replace(/(\d)[.,](?=\d{3}(?![\da-z]))/gi, "$1") // separador de miles: 120.000
    .split(/[;\/+,\n]|\s+y\s+/i)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const m = t.match(/^(.*?)\s*[:=]\s*(\d+)\s*(?:kg)?$/i);
      return m ? { nombre: m[1].trim(), kg: Number(m[2]) } : { nombre: t, kg: null };
    });
}

// Qué parte de la bolsa puso cada lote. null = no se puede saber (varios lotes sin kg).
function repartoDeOrigen(silo) {
  const items = lotesDeOrigen(silo.loteOrigen);
  if (items.length === 1 && items[0].kg === null) return [[items[0].nombre, 1]];
  if (items.some((i) => i.kg === null)) return null;
  const suma = items.reduce((t, i) => t + i.kg, 0);
  const base = Math.max(suma, silo.kgTotalInicial || 0);
  return base ? items.map((i) => [i.nombre, i.kg / base]) : [];
}

// Combinaciones campaña + grano que tienen cargas (la de la carga más nueva primero) o
// bolsas con stock cargadas a mano, aunque todavía no haya salido ningún camión.
function opcionesReporte(cargas, silos = []) {
  const mapa = new Map();
  for (const c of cargas) {
    if (!c.cultivo) continue;
    const k = (c.campaniaId || "") + "|" + claveGrano(c.cultivo);
    const previa = mapa.get(k);
    const fecha = String(c.fecha || "");
    if (!previa) {
      mapa.set(k, {
        clave: k,
        campaniaId: c.campaniaId || null,
        campaniaNombre: c.campaniaNombre || "",
        grano: claveGrano(c.cultivo),
        cultivo: nombreGrano(c.cultivo),
        ultima: fecha,
      });
    } else if (fecha > previa.ultima) previa.ultima = fecha;
  }
  for (const s of silos) {
    if (!s.cultivo || !(s.kgResidual > 0 || s.loteOrigen)) continue;
    const k = (s.campaniaId || "") + "|" + claveGrano(s.cultivo);
    if (mapa.has(k)) continue;
    mapa.set(k, {
      clave: k,
      campaniaId: s.campaniaId || null,
      campaniaNombre: s.campaniaNombre || "",
      grano: claveGrano(s.cultivo),
      cultivo: nombreGrano(s.cultivo),
      ultima: "",
    });
  }
  return [...mapa.values()].sort((a, b) => b.ultima.localeCompare(a.ultima));
}

// silos: lo que devuelve getSilosBolsaConStock().
function calcularReporte({ cargas, silos, planes, campaniaId, grano }) {
  const delReporte = (x) => (x.campaniaId || null) === campaniaId && claveGrano(x.cultivo) === grano;
  const cargasGrano = cargas.filter(delReporte);

  const lotes = new Map();
  const lote = (nombre) => {
    const k = clave(nombre);
    if (!lotes.has(k)) {
      lotes.set(k, { nombre: String(nombre).trim(), ha: 0, haCosechada: 0, finalizado: false, campo: 0, silo: 0 });
    }
    return lotes.get(k);
  };

  // 1. Lo que salió de cada lote y lo que entró a cada silo bolsa.
  const siloDeId = new Map();
  for (const s of silos) for (const id of s.ids) siloDeId.set(id, s);
  const entradas = new Map(); // silo → Map(lote → kg)
  for (const c of cargasGrano) {
    const silo = c.destinoTipo === "silo" ? siloDeId.get(c.destinoId) : null;
    for (const o of origenes(c)) {
      if (o.tipo === "silo") continue;
      const l = lote(o.nombre);
      l.campo += o.kg;
      if (!silo) continue;
      if (!entradas.has(silo)) entradas.set(silo, new Map());
      const porLote = entradas.get(silo);
      porLote.set(l, (porLote.get(l) || 0) + o.kg);
    }
  }

  // Bolsas cargadas a mano con su lote de origen. Lo que puso el lote: lo que se
  // cargó en la bolsa o, si ya se vació o salió de más, lo que realmente salió.
  const manuales = new Map(); // silo → [[lote, parte]]
  const sinOrigen = [];
  const ambiguas = [];
  for (const s of silos) {
    if (!s.loteOrigen || entradas.has(s)) continue;
    const reparto = repartoDeOrigen(s);
    if (!reparto) {
      if (delReporte(s)) ambiguas.push(s.nombre);
      continue;
    }
    const usado = s.kgUsado || 0;
    const puesto = s.finalizado && usado ? usado : Math.max(s.kgTotalInicial || 0, usado);
    manuales.set(s, reparto.map(([nombre, parte]) => {
      // Solo se abre la fila del lote si la bolsa es de este grano y campaña.
      if (!delReporte(s)) return [null, parte];
      const l = lote(nombre);
      l.campo += puesto * parte;
      return [l, parte];
    }));
  }
  for (const s of silos) {
    if (delReporte(s) && !s.loteOrigen && !entradas.has(s) && (s.kgTotalInicial || s.kgUsado)) sinOrigen.push(s.nombre);
  }

  // Parte de cada bolsa que corresponde a cada lote (sin origen no es de ninguno).
  const partes = (silo) => {
    if (silo && manuales.has(silo)) return manuales.get(silo).filter(([l]) => l);
    const porLote = silo && entradas.get(silo);
    if (!porLote || !silo.kgTotalInicial) return [];
    return [...porLote].map(([l, kg]) => [l, kg / silo.kgTotalInicial]);
  };

  // 2. Saldo que queda en las bolsas.
  const bolsas = [];
  for (const s of silos) {
    if (!delReporte(s) || !(s.kgResidual > 0)) continue;
    const porLote = partes(s);
    for (const [l, parte] of porLote) l.silo += s.kgResidual * parte;
    bolsas.push({ nombre: s.nombre, lotes: porLote.map(([l]) => l.nombre), saldo: s.kgResidual });
  }

  // 3. Hectáreas sembradas y cosechadas del Plan de Siembra.
  for (const p of planes) {
    if (!delReporte(p)) continue;
    const l = lotes.get(clave(p.loteNombre));
    if (!l) continue;
    l.ha += p.superficieTeorica || 0;
    l.haCosechada += p.superficieCosechada || 0;
  }

  // 4. Lote finalizado: alguna carga de este cultivo y campaña lo marcó como terminado.
  // Sin finalizar, el rinde es parcial (el lote se sigue cosechando).
  for (const c of cargasGrano) {
    for (const nombre of nombresFinalizados(c)) {
      const l = lotes.get(clave(nombre));
      if (l) l.finalizado = true;
    }
  }

  const completar = (f) => {
    f.rindeCampo = f.ha && f.campo ? f.campo / f.ha : null;
    f.rindeCampoCos = f.haCosechada && f.campo ? f.campo / f.haCosechada : null;
    return f;
  };
  const filas = [...lotes.values()]
    .map(completar)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));

  const suma = (lista, campo) => lista.reduce((t, f) => t + f[campo], 0);
  const total = completar({
    nombre: "TOTAL",
    ha: suma(filas, "ha"),
    haCosechada: suma(filas, "haCosechada"),
    finalizado: filas.every((f) => f.finalizado),
    campo: suma(filas, "campo"),
    silo: suma(filas, "silo"),
  });
  // El rinde total solo cuenta los lotes con hectáreas: sumar kg de un lote sin
  // hectáreas lo inflaría.
  total.rindeCampo = total.ha ? suma(filas.filter((f) => f.ha), "campo") / total.ha : null;
  total.rindeCampoCos = total.haCosechada ? suma(filas.filter((f) => f.haCosechada), "campo") / total.haCosechada : null;

  return {
    filas,
    total,
    bolsas: bolsas.sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true })),
    saldoSilos: bolsas.reduce((t, b) => t + b.saldo, 0),
    sinHa: filas.filter((f) => !f.ha).map((f) => f.nombre),
    sinFinalizar: filas.filter((f) => !f.finalizado).map((f) => f.nombre),
    sinOrigen: sinOrigen.sort((a, b) => a.localeCompare(b, "es", { numeric: true })),
    ambiguas,
  };
}

export { calcularReporte, opcionesReporte };
