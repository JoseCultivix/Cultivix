// Estado del cultivo (escala BBCH) con nombres sencillos.
// El agricultor elige el nombre; el cuaderno guarda también el código BBCH de dos cifras.

const LENOSOS = [
  ["00", "Reposo invernal"],
  ["07", "Brotación"],
  ["15", "Desarrollo de brotes y hojas"],
  ["55", "Botones florales"],
  ["61", "Inicio de floración"],
  ["65", "Plena floración"],
  ["69", "Fin de floración / cuajado"],
  ["71", "Fruto recién cuajado"],
  ["75", "Engorde del fruto"],
  ["79", "Fruto casi de tamaño final"],
  ["81", "Envero / inicio de maduración"],
  ["89", "Maduro, para recolectar"],
  ["91", "Postcosecha"],
];

const CEREALES = [
  ["00", "Sembrado, sin nacer"],
  ["10", "Nascencia"],
  ["13", "Tres hojas"],
  ["21", "Inicio del ahijado"],
  ["30", "Inicio del encañado"],
  ["32", "Dos nudos"],
  ["37", "Hoja bandera visible"],
  ["51", "Inicio del espigado"],
  ["61", "Floración"],
  ["71", "Grano lechoso"],
  ["85", "Grano pastoso"],
  ["89", "Madurez"],
];

const HERBACEOS = [
  ["00", "Siembra o plantación"],
  ["10", "Nascencia"],
  ["14", "Desarrollo de hojas"],
  ["30", "Crecimiento del tallo"],
  ["51", "Botones florales"],
  ["61", "Floración"],
  ["71", "Desarrollo del fruto"],
  ["81", "Maduración"],
  ["89", "Recolección"],
];

const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Tipo de escala según el nombre del cultivo: lenosos | cereales | herbaceos | null (barbecho). */
export function grupoFenologico(nombreCultivo) {
  const n = norm(nombreCultivo);
  if (!n || n.includes("barbecho") || n.includes("erial") || n.includes("pasto")) return null;
  if (/(oliv|almend|pistach|vin|vid|frutal|citric|naranj|limon|mandarin|cerez|melocot|albaric|ciruel|manzan|peral|nogal|avellan|castan|higuer|granad|kaki|aguacat|algarrob)/.test(n)) return "lenosos";
  if (/(cereal|trigo|cebada|avena|centeno|triticale|arroz|espelta)/.test(n)) return "cereales";
  return "herbaceos";
}

export function estadosDe(grupo) {
  return grupo === "lenosos" ? LENOSOS : grupo === "cereales" ? CEREALES : grupo === "herbaceos" ? HERBACEOS : [];
}

/** Texto para mostrar: «Plena floración (BBCH 65)». */
export function textoEstado(estado, bbch) {
  if (!estado && !bbch) return "";
  return `${estado || ""}${bbch ? ` (BBCH ${bbch})` : ""}`.trim();
}
