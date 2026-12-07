// ============================================================================
// UPE Fazendinha — lógica pura (sem Firebase, sem DOM).
// Espelha os helpers do app.js original V5.8.10 portado para Firebase.
// Testada em tests/test_logic.mjs, sem precisar de projeto Firebase.
// ============================================================================

export const SHIFTS = ["TURMA A", "TURMA B", "TURMA C", "TURMA D", "ADMINISTRATIVO"];
export const SECTORS = ["CIVIL", "ELÉTRICA", "MECÂNICA", "OPERAÇÃO", "SEGURANÇA"];
export const FURNACES = [
  ...Array.from({ length: 38 }, (_, i) => `FR ${String(i + 1).padStart(2, "0")}`),
  "QM",
  ...Array.from({ length: 9 }, (_, i) => `EXT ${String(i + 1).padStart(2, "0")}`),
];
export const DEADLINE_DEFAULT = 7;

/** Valor do select de forno/local que abre o campo de texto livre. */
export const CUSTOM_LOCATION_VALUE = "__OTHER__";
/** Tamanho máximo de um local digitado (forno fixo ou área extra). */
export const CUSTOM_LOCATION_MAX = 60;

/** Normaliza um local digitado: sem espaços extras, em maiúsculas, até 60 caracteres. */
export function normalizeCustomLocation(value) {
  const v = String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
  return v.length > CUSTOM_LOCATION_MAX ? v.slice(0, CUSTOM_LOCATION_MAX) : v;
}

/** O local é um dos 48 fixos do quadro (FR 01–FR 38, QM, EXT 01–09)? */
export function isFixedSlot(furnace) {
  return FURNACES.includes(String(furnace || "").trim());
}

/** O post-it está num local digitado (fora dos 48 fixos)? */
export function isCustomLocationNote(note) {
  const f = String(note?.furnace || "").trim();
  return Boolean(f) && !isFixedSlot(f);
}

/**
 * Resolve o forno/local escolhido no modal do post-it.
 * Retorna { furnace, error } — error é null quando válido.
 */
export function resolveNoteFurnace(selected, typed) {
  if (selected === CUSTOM_LOCATION_VALUE) {
    const loc = normalizeCustomLocation(typed);
    return loc
      ? { furnace: loc, error: null }
      : { furnace: "", error: "Digite o local do post-it (ex.: Pátio, Galpão 3)." };
  }
  return { furnace: String(selected || "").trim(), error: null };
}

export const DEFAULT_AREAS = [
  "Civil", "Elétrica", "Mecânica", "Operação", "Segurança", "Alvenaria",
  "Caldeiraria", "Manutenção", "Engenharia", "Inspeção", "Coordenação",
];

/** Normaliza "TURMA A" etc. (mesma regra do original). */
export function normalizeTurma(value, fallback = "TURMA A") {
  const v = String(value || "").trim().toUpperCase().replace(/\s+/g, " ");
  const legacy = {
    "1º TURNO": "TURMA A", "1° TURNO": "TURMA A", "1 TURNO": "TURMA A", "TURNO 1": "TURMA A",
    "A": "TURMA A", "TURNO A": "TURMA A",
    "2º TURNO": "TURMA B", "2° TURNO": "TURMA B", "2 TURNO": "TURMA B", "TURNO 2": "TURMA B",
    "B": "TURMA B", "TURNO B": "TURMA B",
    "3º TURNO": "TURMA C", "3° TURNO": "TURMA C", "3 TURNO": "TURMA C", "TURNO 3": "TURMA C",
    "C": "TURMA C", "TURNO C": "TURMA C",
    "4º TURNO": "TURMA D", "4° TURNO": "TURMA D", "4 TURNO": "TURMA D", "TURNO 4": "TURMA D",
    "D": "TURMA D", "TURNO D": "TURMA D",
    "ADMINISTRATIVO": "ADMINISTRATIVO",
  };
  if (legacy[v]) return legacy[v];
  if (SHIFTS.includes(v)) return v;
  return fallback;
}

/** Dias entre duas datas ISO (UTC, sem fuso local). */
export function daysBetween(startISO, endISO) {
  const a = Date.parse(String(startISO || "").slice(0, 10) + "T00:00:00Z");
  const b = Date.parse(String(endISO || "").slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.floor((b - a) / 86400000);
}

/** Prazo individual do post-it (1–365) ou o padrão da equipe. */
export function getDeadlineLimit(note, defaultDays = DEADLINE_DEFAULT) {
  const d = Number(note && note.deadlineDays);
  return Number.isFinite(d) && d >= 1 && d <= 365 ? Math.floor(d) : defaultDays;
}

/** Post-it vencido? (não concluído e dias desde a data >= prazo). */
export function isOverdue(note, todayISO, defaultDays = DEADLINE_DEFAULT) {
  if (!note || note.completed || note.archived) return false;
  return daysBetween(note.date, todayISO) >= getDeadlineLimit(note, defaultDays);
}

/** Validação mínima de um post-it do modelo original (antes de escrever). */
export function validateOriginalNote(n) {
  if (!n || typeof n !== "object") return "post-it inválido";
  if (!String(n.text || "").trim()) return "texto obrigatório";
  if (String(n.text).length > 2000) return "texto com mais de 2000 caracteres";
  if (n.furnace && String(n.furnace).length > CUSTOM_LOCATION_MAX) return "local inválido (máx. 60 caracteres)";
  if (n.deadlineDays != null) {
    const d = Number(n.deadlineDays);
    if (!Number.isFinite(d) || d < 1 || d > 365) return "prazo inválido (1–365)";
  }
  if (typeof n.version !== "number" || n.version < 1) return "versão inválida";
  return null;
}

/** Configurações compartilhadas da equipe (panel/settings). */
export function sanitizeSharedSettings(raw) {
  const def = {
    deadlineDays: DEADLINE_DEFAULT,
    dischargeAlert: true,
    areas: DEFAULT_AREAS.map((area) => ({ area, email: "" })),
    defaultShift: "TURMA A",
  };
  if (!raw || typeof raw !== "object") return def;
  const days = Number(raw.deadlineDays);
  const areas = Array.isArray(raw.areas) && raw.areas.length
    ? raw.areas.map((a) => ({ area: String(a.area || "").trim(), email: String(a.email || "").trim() })).filter((a) => a.area)
    : def.areas;
  return {
    deadlineDays: Number.isFinite(days) && days >= 1 && days <= 365 ? Math.floor(days) : DEADLINE_DEFAULT,
    dischargeAlert: raw.dischargeAlert === false ? false : true,
    areas,
    defaultShift: normalizeTurma(raw.defaultShift, "TURMA A"),
  };
}

/** Sobrescritas de tipos de forno (panel/furnaceTypes): { "FR 01": { type, ... } }. */
export function sanitizeFurnaceTypeOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [slot, value] of Object.entries(raw)) {
    if (!/^FR \d{2}$/.test(slot)) continue;
    const type = typeof value === "string" ? value : String(value?.type || "");
    const v = type.trim();
    if (v.length >= 1 && v.length <= 120) {
      out[slot] = typeof value === "object" && value
        ? { type: v, updatedAt: String(value.updatedAt || ""), updatedBy: String(value.updatedBy || "") }
        : { type: v, updatedAt: "", updatedBy: "" };
    }
  }
  return out;
}

/** Tipos efetivos: sobrescritas da equipe por cima do furnace-types.json. */
export function mergeFurnaceTypes(base, overrides) {
  const clean = sanitizeFurnaceTypeOverrides(overrides);
  const out = { ...(base || {}) };
  for (const [slot, value] of Object.entries(clean)) out[slot] = value.type;
  // base pode vir como { FR: "label" } ou { FR: { type } }
  for (const [slot, value] of Object.entries(out)) {
    if (value && typeof value === "object") out[slot] = value.type || "";
  }
  return out;
}

/** Rótulo efetivo de um forno. */
export function furnaceTypeFor(slot, base, overrides) {
  return mergeFurnaceTypes(base, overrides)[slot] || "";
}

/** Configurações só deste navegador (NUNCA vão para o Firebase). */
export function sanitizeLocalSettings(raw) {
  const def = { webhookUrl: "", fallbackEmail: "", autoSendOnLoad: false };
  if (!raw || typeof raw !== "object") return def;
  return {
    webhookUrl: String(raw.webhookUrl || "").trim(),
    fallbackEmail: String(raw.fallbackEmail || "").trim(),
    autoSendOnLoad: Boolean(raw.autoSendOnLoad),
  };
}

/** Divide "a@b; c@d, e@f" em e-mails únicos e válidos. */
export function splitEmails(raw) {
  const pattern = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
  const unique = new Map();
  String(raw || "").split(/[;,\n]+/).map((v) => v.trim()).forEach((email) => {
    if (pattern.test(email)) unique.set(email.toLowerCase(), email);
  });
  return [...unique.values()];
}

export function invalidEmailTokens(raw) {
  const pattern = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
  return String(raw || "").split(/[;,\n]+/).map((v) => v.trim()).filter((t) => t && !pattern.test(t));
}

/** Destinatários de vencidos de um post-it: e-mail da área ou o fallback. */
export function resolveOverdueRecipients(note, settings) {
  const areas = (settings && settings.areas) || [];
  const hit = areas.find((a) => a.area && note && note.responsible && String(note.responsible).toLowerCase().includes(String(a.area).toLowerCase()));
  const to = splitEmails(hit && hit.email ? hit.email : settings?.fallbackEmail || "");
  return { to, cc: splitEmails(settings?.fallbackEmail || "") };
}

/** Achata o seed de descarga { months: { "2026-12": { plannedByDate } } } em { data: [fornos] }. */
export function flattenDischargeSeed(seed) {
  const out = {};
  const months = (seed && seed.months) || {};
  for (const month of Object.values(months)) {
    for (const [date, furnaces] of Object.entries(month.plannedByDate || {})) {
      out[date] = [...new Set(furnaces)];
    }
  }
  return out;
}
