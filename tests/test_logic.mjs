// Testes da lógica pura (logic.js) — sem Firebase, sem navegador.
// Rodar:  node tests/test_logic.mjs
// Saída esperada: todas as verificações PASS, nenhuma FAIL.
import { createHash, pbkdf2Sync, randomBytes } from "node:crypto";
import {
  isOverdue, validateNote, applyUpdateIfVersionMatches,
  computeDashboard, flattenDischargeSeed, notesToCsv, safeUserKey, FURNACES,
} from "../logic.js";
import seed from "../discharge-seed.json" with { type: "json" };
import furnaceTypes from "../furnace-types.json" with { type: "json" };

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}`); }
}

// --- vencimento ---
check("vencido: nota de 10 dias atrás, prazo 7", isOverdue({ date: "2026-11-26", deadline_days: 7 }, "2026-12-06"));
check("não vencido: nota de hoje", !isOverdue({ date: "2026-12-06", deadline_days: 7 }, "2026-12-06"));
check("concluído nunca é vencido", !isOverdue({ date: "2026-11-01", deadline_days: 7, completed: true }, "2026-12-06"));

// --- validação ---
check("validação aceita post-it válido", validateNote({ board: "main", slot: "FR 01", text: "Revisar vedação" }) === null);
check("validação rejeita texto vazio", validateNote({ board: "main", slot: "FR 01", text: "  " }) !== null);
check("validação rejeita painel inválido", validateNote({ board: "outro", slot: "FR 01", text: "x" }) !== null);

// --- conflito de edição simultânea (a mesma função usada na transação Firebase) ---
const current = { id: "a1", board: "main", slot: "FR 01", text: "Texto da Alice", version: 3, author: "Alice" };
// Bob edita com a versão que viu (3) -> ok, vira v4
const bob = applyUpdateIfVersionMatches(current, { text: "Texto do Bob" }, 3);
check("edição com versão correta grava e incrementa", bob.ok && bob.next.version === 4 && bob.next.text === "Texto do Bob");
// Alice tenta editar a versão velha (3) depois que o Bob gravou v4 -> conflito, texto do Bob preservado
const alice = applyUpdateIfVersionMatches({ ...current, version: 4, text: "Texto do Bob" }, { text: "Texto da Alice" }, 3);
check("edição com versão velha dá conflito", !alice.ok && alice.reason === "conflict" && alice.current.text === "Texto do Bob");
check("nota apagada conta como não encontrada", applyUpdateIfVersionMatches({ ...current, deleted: true }, { text: "x" }, 3).reason === "not-found");

// --- seed de descarga dez/2026 ---
const flat = flattenDischargeSeed(seed);
const markers = Object.values(flat).flat().length;
check("seed de descarga tem 68 marcações", markers === 68);
check("seed cobre 38 fornos", new Set(Object.values(flat).flat()).size === 38);
check("seed tem 2026-12-07 com FR 19 e FR 30", JSON.stringify(flat["2026-12-07"]) === JSON.stringify(["FR 19", "FR 30"]));
check("tipos de forno: 38 entradas", Object.keys(furnaceTypes).length === 38);
check("fornos: FR 01..FR 38 + QM + EXT 01..09", FURNACES.length === 48 && FURNACES[0] === "FR 01" && FURNACES[37] === "FR 38" && FURNACES[38] === "QM");

// --- dashboard ---
const notes = [
  { board: "main", slot: "FR 01", date: "2026-12-06", deadline_days: 7 },
  { board: "main", slot: "FR 02", date: "2026-11-20", deadline_days: 7 },
  { board: "daily", slot: "CIVIL", date: "2026-12-06", deadline_days: 7 },
  { board: "main", slot: "FR 03", date: "2026-12-06", deadline_days: 7, completed: true },
];
const dash = computeDashboard(notes, { "2026-12-06": ["FR 02", "FR 21"] }, "2026-12-06");
check("dashboard: ativos quadro = 2", dash.active_main === 2);
check("dashboard: vencidos = 1", dash.overdue === 1);
check("dashboard: descarga hoje = FR 02, FR 21", dash.discharge_today.join(",") === "FR 02,FR 21");
check("dashboard: fornos livres = 36 (38 - FR 01 - FR 02)", dash.free_furnaces === 36);

// --- CSV (escapa vírgula/aspas) ---
const csv = notesToCsv([{ id: "1", board: "main", slot: "FR 01", text: 'Revisar "vedação", urgente', responsible: "Manutenção", author: "Juarez", shift: "TURMA A", date: "2026-12-06", planned_for: "2026-12-06", deadline_days: 7, completed: false, version: 1, updated_at: "2026-12-06T00:00:00Z" }]);
check("CSV escapa aspas e vírgula", csv.includes('"Revisar ""vedação"", urgente"'));
check("CSV tem cabeçalho + 1 linha", csv.split("\n").length === 2);

// --- chave de usuário segura para o Realtime Database ---
check("safeUserKey remove caracteres proibidos", safeUserKey("João Silva/teste#1") === "João Silva_teste_1");

// --- hash PBKDF2 no mesmo formato do protótipo (pbkdf2$200000$salt$hex) ---
// O app usa WebCrypto no navegador; aqui conferimos o formato com node:crypto.
function hashNode(pw) {
  const salt = randomBytes(16).toString("hex");
  const dk = pbkdf2Sync(pw, Buffer.from(salt, "hex"), 200000, 32, "sha256").toString("hex");
  return `pbkdf2$200000$${salt}$${dk}`;
}
function checkNode(pw, stored) {
  const [, iters, salt, hexdk] = stored.split("$");
  const dk = pbkdf2Sync(pw, Buffer.from(salt, "hex"), Number(iters), 32, "sha256").toString("hex");
  return dk === hexdk;
}
const stored = hashNode("senha-da-equipe");
check("hash PBKDF2 verifica a senha certa", checkNode("senha-da-equipe", stored));
check("hash PBKDF2 rejeita a senha errada", !checkNode("outra-senha", stored));
check("hash nunca é a senha em texto claro", !stored.includes("senha-da-equipe"));

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
