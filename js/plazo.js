// Plazo de una orden contra la fecha de hoy.
//   verde:    sin atraso (el plazo es hoy o más adelante)
//   amarillo: atrasada de 1 a 5 días
//   rojo:     atrasada más de 5 días
// Las fechas se comparan como día calendario del celular (no en UTC), así a la noche no corre un día.

const UMBRAL_ROJO = 5;

function hoyLocal(ahora = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${ahora.getFullYear()}-${p(ahora.getMonth() + 1)}-${p(ahora.getDate())}`;
}

const aDias = (iso) => {
  const [a, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(a, m - 1, d) / 86400000);
};

// Devuelve null si la orden no tiene fecha límite.
function estadoPlazo(fechaLimite, hoy = hoyLocal()) {
  const limite = String(fechaLimite || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(limite)) return null;
  const dias = aDias(hoy) - aDias(limite); // positivo = días de atraso
  if (dias > UMBRAL_ROJO) return { dias, nivel: "rojo", icono: "🔴", texto: `${dias} días atrasada` };
  if (dias > 0) return { dias, nivel: "amarillo", icono: "🟡", texto: dias === 1 ? "1 día atrasada" : `${dias} días atrasada` };
  if (dias === 0) return { dias, nivel: "verde", icono: "🟢", texto: "vence hoy" };
  return { dias, nivel: "verde", icono: "🟢", texto: "en plazo" };
}

export { estadoPlazo, hoyLocal, UMBRAL_ROJO };
