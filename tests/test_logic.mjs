// Testes da lógica pura do painel original portado para Firebase.
// node tests/test_logic.mjs  (sem Firebase, sem DOM)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  normalizeTurma, daysBetween, getDeadlineLimit, isOverdue, validateOriginalNote,
  sanitizeSharedSettings, sanitizeFurnaceTypeOverrides, mergeFurnaceTypes, furnaceTypeFor,
  sanitizeLocalSettings, splitEmails, invalidEmailTokens, resolveOverdueRecipients,
  flattenDischargeSeed, FURNACES,
  normalizeCustomLocation, isFixedSlot, isCustomLocationNote, resolveNoteFurnace,
  CUSTOM_LOCATION_VALUE,
} from "../logic.js";

let n = 0;
function t(name, fn) { fn(); n++; console.log(`ok ${n} - ${name}`); }

t("normalizeTurma: 1º turno -> TURMA A", () => assert.equal(normalizeTurma("1º turno"), "TURMA A"));
t("normalizeTurma: TURMA C se mantém", () => assert.equal(normalizeTurma("TURMA C"), "TURMA C"));
t("normalizeTurma: valor inválido cai no padrão", () => assert.equal(normalizeTurma("noite"), "TURMA A"));
t("daysBetween: 6 dias entre 01 e 07/12", () => assert.equal(daysBetween("2026-12-01", "2026-12-07"), 6));
t("daysBetween: data inválida -> 0", () => assert.equal(daysBetween("x", "2026-12-07"), 0));
t("getDeadlineLimit: prazo individual 3 prevalece", () => assert.equal(getDeadlineLimit({ deadlineDays: 3 }, 7), 3));
t("getDeadlineLimit: prazo fora do intervalo usa padrão", () => assert.equal(getDeadlineLimit({ deadlineDays: 999 }, 7), 7));
t("isOverdue: post-it de 01/12, prazo 7d, em 08/12 está vencido", () => assert.equal(isOverdue({ date: "2026-12-01", deadlineDays: 7 }, "2026-12-08"), true));
t("isOverdue: no dia do prazo ainda não venceu", () => assert.equal(isOverdue({ date: "2026-12-01", deadlineDays: 7 }, "2026-12-07"), false));
t("isOverdue: concluído nunca vence", () => assert.equal(isOverdue({ date: "2026-12-01", completed: true }, "2026-12-08"), false));
t("validateOriginalNote: válido", () => assert.equal(validateOriginalNote({ text: "Verificar correia", furnace: "FR 01", version: 1 }), null));
t("validateOriginalNote: texto vazio rejeitado", () => assert.equal(typeof validateOriginalNote({ text: " ", version: 1 }), "string"));
t("validateOriginalNote: local digitado fora dos fornos fixos é válido", () => assert.equal(validateOriginalNote({ text: "x", furnace: "PÁTIO", version: 1 }), null));
t("validateOriginalNote: local com mais de 60 caracteres rejeitado", () => assert.equal(typeof validateOriginalNote({ text: "x", furnace: "A".repeat(61), version: 1 }), "string"));
t("normalizeCustomLocation: aparar, maiúsculas e limitar a 60", () => {
  assert.equal(normalizeCustomLocation("  pátio  da  descarga "), "PÁTIO DA DESCARGA");
  assert.equal(normalizeCustomLocation("x".repeat(70)).length, 60);
  assert.equal(normalizeCustomLocation(""), "");
});
t("isFixedSlot / isCustomLocationNote: FR 01 fixo, PÁTIO digitado", () => {
  assert.equal(isFixedSlot("FR 01"), true);
  assert.equal(isFixedSlot("PÁTIO"), false);
  assert.equal(isCustomLocationNote({ furnace: "PÁTIO" }), true);
  assert.equal(isCustomLocationNote({ furnace: "FR 01" }), false);
  assert.equal(isCustomLocationNote({ furnace: "" }), false);
});
t("resolveNoteFurnace: forno fixo passa direto", () => assert.deepEqual(resolveNoteFurnace("FR 01", ""), { furnace: "FR 01", error: null }));
t("resolveNoteFurnace: Outro sem texto dá erro", () => assert.equal(typeof resolveNoteFurnace(CUSTOM_LOCATION_VALUE, "  ").error, "string"));
t("resolveNoteFurnace: Outro com texto normaliza em maiúsculas", () => assert.deepEqual(resolveNoteFurnace(CUSTOM_LOCATION_VALUE, "galpão 3"), { furnace: "GALPÃO 3", error: null }));
t("validateOriginalNote: prazo fora do intervalo rejeitado", () => assert.equal(typeof validateOriginalNote({ text: "x", deadlineDays: 0, version: 1 }), "string"));
t("validateOriginalNote: sem version rejeitado", () => assert.equal(typeof validateOriginalNote({ text: "x" }), "string"));
t("sanitizeSharedSettings: padrão quando vazio", () => { const s = sanitizeSharedSettings(null); assert.equal(s.deadlineDays, 7); assert.equal(s.dischargeAlert, true); assert.equal(s.areas.length, 11); });
t("sanitizeSharedSettings: prazo 999 volta para 7", () => assert.equal(sanitizeSharedSettings({ deadlineDays: 999 }).deadlineDays, 7));
t("sanitizeSharedSettings: prazo 30 respeitado", () => assert.equal(sanitizeSharedSettings({ deadlineDays: 30 }).deadlineDays, 30));
t("sanitizeFurnaceTypeOverrides: ignora forno inválido e tipo longo", () => {
  const o = sanitizeFurnaceTypeOverrides({ "FR 01": { type: "Forno A" }, "FR 100": { type: "x" }, "QM": "x", "FR 02": { type: "x".repeat(200) } });
  assert.deepEqual(Object.keys(o), ["FR 01"]);
});
t("mergeFurnaceTypes: sobrescrita vence base", () => {
  const merged = mergeFurnaceTypes({ "FR 01": "Linha 1", "FR 02": "Linha 2" }, { "FR 01": { type: "Linha 9" } });
  assert.equal(merged["FR 01"], "Linha 9"); assert.equal(merged["FR 02"], "Linha 2");
});
t("furnaceTypeFor: devolve rótulo efetivo", () => assert.equal(furnaceTypeFor("FR 01", { "FR 01": "A" }, { "FR 01": { type: "B" } }), "B"));
t("sanitizeLocalSettings: webhook nunca é enviado — só limpa", () => {
  const s = sanitizeLocalSettings({ webhookUrl: "  https://x  ", fallbackEmail: "a@b.c", autoSendOnLoad: 1 });
  assert.equal(s.webhookUrl, "https://x"); assert.equal(s.autoSendOnLoad, true);
});
t("splitEmails: separa por ; e , e remove duplicados", () => {
  assert.deepEqual(splitEmails("a@b.c; A@b.c, d@e.f"), ["A@b.c", "d@e.f"]); // dedupe por minúsculo; vence a última ocorrência, como no original
});
t("invalidEmailTokens: aponta e-mail inválido", () => {
  assert.deepEqual(invalidEmailTokens("a@b.c; semarroba"), ["semarroba"]);
});
t("resolveOverdueRecipients: usa e-mail da área do responsável", () => {
  const r = resolveOverdueRecipients({ responsible: "Equipe Elétrica" }, { areas: [{ area: "Elétrica", email: "eletrica@x.c" }], fallbackEmail: "geral@x.c" });
  assert.deepEqual(r.to, ["eletrica@x.c"]);
});
t("resolveOverdueRecipients: sem área, usa fallback", () => {
  const r = resolveOverdueRecipients({ responsible: "Outro" }, { areas: [{ area: "Elétrica", email: "eletrica@x.c" }], fallbackEmail: "geral@x.c" });
  assert.deepEqual(r.to, ["geral@x.c"]);
});
t("flattenDischargeSeed: achata 68 marcações de dez/2026", () => {
  const seed = JSON.parse(readFileSync(new URL("../discharge-seed.json", import.meta.url), "utf-8"));
  const flat = flattenDischargeSeed(seed);
  assert.equal(Object.keys(flat).length, 31);
  assert.equal(Object.values(flat).reduce((a, v) => a + v.length, 0), 68);
});
t("FURNACES: 38 FR + QM + 9 EXT = 48", () => assert.equal(FURNACES.length, 48));

console.log(`\n${n} testes PASS.`);
