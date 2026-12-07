// ============================================================================
// UPE Fazendinha — lógica pura (sem Firebase, sem DOM).
// Testada em tests/test_logic.mjs, sem precisar de projeto Firebase.
// ============================================================================

export const BOARDS = ["main", "daily", "production", "communications"];
export const SECTORS = ["CIVIL", "ELÉTRICA", "MECÂNICA", "OPERAÇÃO", "SEGURANÇA"];
export const SHIFTS = ["TURMA A", "TURMA B", "TURMA C", "TURMA D", "ADMINISTRATIVO"];
export const FURNACES = [
  ...Array.from({ length: 38 }, (_, i) => `FR ${String(i + 1).padStart(2, "0")}`),
  "QM",
  ...Array.from({ length: 9 }, (_, i) => `EXT ${String(i + 1).padStart(2, "0")}`),
];
export const DEADLINE_DEFAULT = 7;

// Áreas padrão da tabela de responsáveis (mesmas do original V5.8.10).
export const DEFAULT_AREAS = [
  "Civil", "Elétrica", "Mecânica", "Operação", "Segurança", "Alvenaria",
  "Caldeiraria", "Manutenção", "Engenharia", "Inspeção", "Coordenação",
];

/** Configurações compartilhadas da equipe (vão para meta/settings no Firebase). */
export function sanitizeSharedSettings(raw) {
  const days = Number(raw && raw.deadlineDays);
  return {
    deadlineDays: Number.isFinite(days) && days >= 1 && days <= 365 ? Math.floor(days) : DEADLINE_DEFAULT,
    dischargeAlert: raw && raw.dischargeAlert === false ? false : true,
  };
}

/** Sobrescritas de tipos de forno (vão para meta/furnaceTypes): { "FR 01": "AM32 ..." }. */
export function sanitizeFurnaceTypeOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [slot, value] of Object.entries(raw)) {
    const v = String(value || "").trim();
    if (/^FR \d{2}$/.test(slot) && v.length >= 1 && v.length <= 120) out[slot] = v;
  }
  return out;
}

/** Tipos efetivos: sobrescritas da equipe por cima do furnace-types.json estático. */
export function mergeFurnaceTypes(base, overrides) {
  return { ...(base || {}), ...sanitizeFurnaceTypeOverrides(overrides) };
}

/** Configurações só deste navegador (NUNCA vão para o Firebase): webhook, e-mails. */
export function sanitizeLocalSettings(raw) {
  const def = {
    webhookUrl: "",
    fallbackEmail: "",
    autoSendOnLoad: false,
    areas: DEFAULT_AREAS.map((area) => ({ area, email: "" })),
  };
  if (!raw || typeof raw !== "object") return def;
  const areas = Array.isArray(raw.areas) && raw.areas.length
    ? raw.areas.map((a) => ({ area: String(a.area || "").trim(), email: String(a.email || "").trim() })).filter((a) => a.area)
    : def.areas;
  return {
    webhookUrl: String(raw.webhookUrl || "").trim(),
    fallbackEmail: String(raw.fallbackEmail || "").trim(),
    autoSendOnLoad: Boolean(raw.autoSendOnLoad),
    areas,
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

/** Destinatários de um post-it vencido: área do responsável, ou o e-mail padrão. */
export function resolveOverdueRecipients(note, localSettings) {
  const cfg = sanitizeLocalSettings(localSettings);
  const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const resp = norm(note && note.responsible);
  let areaConfig = null;
  if (resp) {
    areaConfig = cfg.areas.find((a) => norm(a.area) === resp && splitEmails(a.email).length) || null;
    if (!areaConfig) {
      areaConfig = cfg.areas
        .filter((a) => splitEmails(a.email).length && norm(a.area) && (resp.includes(norm(a.area)) || norm(a.area).includes(resp)))
        .sort((a, b) => norm(b.area).length - norm(a.area).length)[0] || null;
    }
  }
  const fallback = splitEmails(cfg.fallbackEmail);
  const areaTo = areaConfig ? splitEmails(areaConfig.email) : [];
  const to = areaTo.length ? areaTo : fallback;
  const toKeys = new Set(to.map((e) => e.toLowerCase()));
  const cc = areaTo.length ? fallback.filter((e) => !toKeys.has(e.toLowerCase())) : [];
  return { to, cc };
}

export function todayISO(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function daysBetween(a, b) {
  return Math.floor((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / 864e5);
}

export function isOverdue(note, today = todayISO()) {
  if (!note || note.completed) return false;
  if (!note.date) return false;
  return daysBetween(note.date, today) >= (note.deadline_days || DEADLINE_DEFAULT);
}

/** Validação mínima de um post-it antes de gravar. Devolve erro ou null. */
export function validateNote(note) {
  if (!note || typeof note !== "object") return "post-it inválido";
  if (!BOARDS.includes(note.board)) return "painel inválido";
  if (!note.slot || typeof note.slot !== "string") return "local é obrigatório";
  if (!note.text || !String(note.text).trim()) return "texto é obrigatório";
  if (String(note.text).length > 2000) return "texto com mais de 2000 caracteres";
  if (note.deadline_days != null && (note.deadline_days < 1 || note.deadline_days > 365)) {
    return "prazo deve ser de 1 a 365 dias";
  }
  return null;
}

/**
 * Lógica de concorrência otimista — a MESMA função usada pelo callback da
 * transação do Firebase em app.js (updateNote).
 *
 * Recebe o registro atual do banco (ou null) e a edição proposta com a
 * versão que o usuário viu. Devolve:
 *   { ok: true, next: {...} }  — pode gravar; versão incrementada.
 *   { ok: false, reason: "not-found" | "conflict", current } — não gravar.
 *
 * Um registro apagado logicamente (deleted=true) conta como não encontrado.
 */
export function applyUpdateIfVersionMatches(current, proposed, expectedVersion) {
  if (!current || current.deleted) return { ok: false, reason: "not-found", current: null };
  if (expectedVersion != null && Number(expectedVersion) !== Number(current.version || 1)) {
    return { ok: false, reason: "conflict", current };
  }
  const next = {
    ...current,
    ...proposed,
    version: Number(current.version || 1) + 1,
    updated_at: proposed.updated_at || new Date().toISOString(),
  };
  return { ok: true, next };
}

/** KPIs do dashboard, calculados localmente a partir das notas + descarga. */
export function computeDashboard(notes, dischargeByDate, today = todayISO()) {
  const active = notes.filter((n) => !n.deleted && !n.completed);
  const dischargeToday = (dischargeByDate && dischargeByDate[today]) || [];
  // Um forno só conta como ocupado por demanda ATIVA (não concluída):
  // um post-it concluído não deve manter o forno "ocupado".
  const busy = new Set(
    notes.filter((n) => !n.deleted && !n.completed && (n.board === "main" || n.board === "daily")).map((n) => n.slot)
  );
  const freeFurnaces = FURNACES.slice(0, 38).filter((s) => !busy.has(s));
  return {
    active_main: active.filter((n) => n.board === "main").length,
    active_daily: active.filter((n) => n.board === "daily").length,
    active_production: active.filter((n) => n.board === "production").length,
    active_communications: active.filter((n) => n.board === "communications").length,
    overdue: notes.filter((n) => !n.deleted && isOverdue(n, today)).length,
    completed: notes.filter((n) => !n.deleted && n.completed).length,
    total: notes.filter((n) => !n.deleted).length,
    free_furnaces: freeFurnaces.length,
    free_furnace_list: freeFurnaces,
    discharge_today: dischargeToday,
    today,
  };
}

export function dischargeForDate(dischargeByDate, dateISO) {
  return (dischargeByDate && dischargeByDate[dateISO]) || [];
}

/** Achata o seed de descarga {months:{...{plannedByDate:{date:[fornos]}}}}. */
export function flattenDischargeSeed(seed) {
  const out = {};
  if (!seed || !seed.months) return out;
  for (const month of Object.values(seed.months)) {
    for (const [date, furnaces] of Object.entries(month.plannedByDate || {})) {
      out[date] = [...(out[date] || []), ...furnaces];
    }
  }
  return out;
}

function csvCell(value) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function notesToCsv(notes) {
  const header = ["id", "board", "slot", "text", "responsible", "author", "shift", "date", "planned_for", "deadline_days", "completed", "version", "updated_at"];
  const lines = [header.join(",")];
  for (const n of notes.filter((x) => !x.deleted)) {
    lines.push(
      [n.id, n.board, n.slot, n.text, n.responsible, n.author, n.shift, n.date, n.planned_for, n.deadline_days, n.completed ? 1 : 0, n.version, n.updated_at]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\n");
}

/** Chave segura para usar um nome de usuário como chave no Realtime Database. */
export function safeUserKey(name) {
  return String(name || "sem nome").replace(/[.#$[\]/]/g, "_").slice(0, 80);
}
