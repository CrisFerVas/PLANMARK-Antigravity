// Lo último que se abrió en este dispositivo (nº 271): el inicio enseña primero ese proyecto y ofrece seguir en su último plano.
// Es de cada dispositivo: no se sincroniza ni va en las copias.
const KEY = 'obraplan.recent'; // { <proyecto>: { at, sheets: [ids, el último primero] } }
const SHEETS = 4;
const PROJECTS = 30;

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {}; // sin almacenamiento o valor dañado
  }
}

/** { at, sheets } de un proyecto; `at` = 0 si nunca se ha abierto aquí. */
export function recentOf(projectId) {
  const r = read()[projectId];
  return { at: Number(r?.at) || 0, sheets: Array.isArray(r?.sheets) ? r.sheets : [] };
}

/** Anota que se abre un proyecto y, si se indica, uno de sus planos. */
export function markOpened(projectId, sheetId) {
  const { sheets } = recentOf(projectId);
  const next = { at: Date.now(), sheets: sheetId ? [sheetId, ...sheets.filter((id) => id !== sheetId)].slice(0, SHEETS) : sheets };
  const others = Object.entries(read()).filter(([id]) => id !== projectId).sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, PROJECTS - 1);
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([[projectId, next], ...others])));
  } catch {
    /* sin almacenamiento */
  }
}
