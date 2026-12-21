// Aplicación por tanques: cuentas (sin pantalla ni base de datos).
//
// El aplicador carga un tanque a la vez: las has que cubre y los productos que
// le puso. Al marcar "última carga" se suman todos los tanques del lote y se
// arma la aplicación de siempre (has totales y producto total), con la que se
// hace la cuenta contra la orden: dosis real contra dosis sugerida.

const redondear = (n, decimales = 2) => {
  const f = 10 ** decimales;
  return Math.round((Number(n) || 0) * f) / f;
};

// Lo que corresponde poner en el tanque para esas hectáreas, según la dosis de la orden.
function cantidadSugerida(dosisPorHa, has) {
  return has > 0 ? redondear(dosisPorHa * has) : 0;
}

// Tanques de una orden y un lote, del primero al último cargado.
function tanquesDelLote(tanques, ordenId, loteId) {
  return tanques
    .filter((t) => t.ordenTrabajoId === ordenId && t.loteId === loteId)
    .sort((a, b) => String(a.fechaCreacionRegistro || "").localeCompare(String(b.fechaCreacionRegistro || "")));
}

// Suma de los tanques: has totales y cantidad total de cada producto.
function resumirTanques(tanques) {
  const productos = new Map();
  for (const t of tanques) {
    for (const p of t.productos || []) {
      if (!productos.has(p.productoId)) {
        productos.set(p.productoId, { productoId: p.productoId, productoNombre: p.productoNombre, unidad: p.unidad || "", cantidad: 0 });
      }
      productos.get(p.productoId).cantidad += p.cantidad || 0;
    }
  }
  return {
    tanques: tanques.length,
    hectareas: redondear(tanques.reduce((s, t) => s + (t.hectareas || 0), 0)),
    productos: [...productos.values()].map((p) => ({ ...p, cantidad: redondear(p.cantidad) })),
  };
}

// La cuenta de siempre: por producto, cuánto se puso, la dosis real (total ÷ has) y la sugerida.
function compararConOrden(resumen, orden) {
  const plan = new Map(((orden && orden.comparacionProductos) || []).map((p) => [p.productoId, p]));
  return resumen.productos.map((p) => {
    const sugerida = plan.get(p.productoId);
    return {
      ...p,
      dosisReal: resumen.hectareas > 0 ? redondear(p.cantidad / resumen.hectareas) : null,
      dosisSugerida: sugerida ? sugerida.dosisPorHa : null,
      enLaOrden: !!sugerida,
    };
  });
}

// La aplicación que se guarda al cerrar el lote (los datos de siempre, sin id ni estado de sincronización).
function armarAplicacion(tanques) {
  const ultimo = tanques[tanques.length - 1];
  const resumen = resumirTanques(tanques);
  const comentarios = [...new Set(tanques.map((t) => String(t.comentarios || "").trim()).filter(Boolean))];
  return {
    fecha: ultimo.fecha,
    contratistaId: ultimo.contratistaId,
    contratistaNombre: ultimo.contratistaNombre,
    loteId: ultimo.loteId,
    loteNombre: ultimo.loteNombre,
    ordenTrabajoId: ultimo.ordenTrabajoId,
    ordenTrabajoNombre: ultimo.ordenTrabajoNombre,
    hectareas: resumen.hectareas,
    productos: resumen.productos,
    comentarios: [`Por tanques (${resumen.tanques})`, ...comentarios].join(" · "),
  };
}

export { redondear, cantidadSugerida, tanquesDelLote, resumirTanques, compararConOrden, armarAplicacion };
