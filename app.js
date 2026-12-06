// ============================================================================
// UPE Fazendinha — GitHub Pages + Firebase Realtime Database (plano Spark)
// ----------------------------------------------------------------------------
// Frontend 100% estático: nenhum dado fica neste arquivo. Os dados vivem no
// Firebase Realtime Database e chegam por listeners em tempo real, então o
// que uma pessoa muda aparece na hora para todas as outras.
//
// Segurança, em duas camadas (ver README.md — nenhuma delas é perfeita
// sozinha, e o README explica o limite):
//   1. Firebase Auth anônimo: o app entra com uma sessão anônima, e as
//      regras (database.rules.json) negam tudo para quem não está
//      autenticado. Isso impede leitura/escrita só com a URL do banco.
//   2. Senha da equipe: trava do aplicativo. Definida no primeiro uso,
//      guardada no banco só como hash PBKDF2 (nunca em texto claro, nunca
//      no código). A sessão destravada fica só em sessionStorage — fechar
//      a aba trava de novo. Excluir, liberar forno e trocar a senha
//      exigem a trava destravada.
// ============================================================================
import { FIREBASE_CONFIG, FIREBASE_CONFIGURED } from "./firebase-config.js";
import {
  BOARDS, SECTORS, SHIFTS, FURNACES, DEADLINE_DEFAULT,
  todayISO, daysBetween, isOverdue, validateNote,
  applyUpdateIfVersionMatches, computeDashboard,
  flattenDischargeSeed, notesToCsv, safeUserKey,
} from "./logic.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtBR = (iso) => { if (!iso) return ""; const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const toast = (m) => { const t = $("#toast"); t.textContent = m; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 3200); };

// --- estado local (só o que está na tela; os dados são do Firebase) --------
let fb = null; // módulos do Firebase, carregados sob demanda (dynamic import)
let db = null;
let notes = [];
let restrictions = [];
let acks = [];
let auditLog = [];
let dischargeByDate = {};
let furnaceTypes = {};
let board = "main";
let filter = "all";
let dash = null;
let user = JSON.parse(localStorage.getItem("upe_user") || '{"name":"","shift":"TURMA A"}');
let gateUnlocked = sessionStorage.getItem("upe_gate_unlocked") === "1";
let adminHash = null; // hash PBKDF2 lido de meta/admin — nunca a senha

// --- senha da equipe: PBKDF2 via WebCrypto (200.000 iterações, SHA-256) -----
const PBKDF2_ITERATIONS = 200000;
function _bufToHex(buf) { return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
function _hexToBuf(hex) { const a = new Uint8Array(hex.length / 2); for (let i = 0; i < a.length; i++) a[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16); return a.buffer; }
async function hashPassword(pw) {
  if (!crypto.subtle) throw new Error("Este navegador não suporta WebCrypto — abra o painel por HTTPS (GitHub Pages) ou em localhost.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const dk = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" }, key, 256);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${_bufToHex(salt)}$${_bufToHex(dk)}`;
}
async function verifyPassword(pw, stored) {
  try {
    const [, iters, saltHex, dkHex] = stored.split("$");
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const dk = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: _hexToBuf(saltHex), iterations: Number(iters), hash: "SHA-256" }, key, 256);
    return _bufToHex(dk) === dkHex;
  } catch { return false; }
}

// --- Firebase: carregado só depois de confirmar que há configuração --------
async function loadFirebase() {
  const appMod = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js");
  const authMod = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js");
  const dbMod = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js");
  const app = appMod.initializeApp(FIREBASE_CONFIG);
  const auth = authMod.getAuth(app);
  await authMod.signInAnonymously(auth);
  fb = { ...appMod, ...authMod, ...dbMod };
  db = dbMod.getDatabase(app);
}

async function audit(action, noteId = "", detail = "") {
  if (!db) return;
  try { await fb.push(fb.ref(db, "audit"), { at: new Date().toISOString(), user: user.name || "sem nome", action, note_id: noteId, detail }); } catch { /* auditoria não pode travar a ação */ }
}

// --- trava da equipe ---------------------------------------------------------
async function checkAdmin() {
  try {
    const snap = await fb.get(fb.ref(db, "meta/admin"));
    adminHash = snap.exists() ? snap.val().passwordHash || null : null;
  } catch { adminHash = null; }
  return adminHash;
}

function openGate() {
  const first = !adminHash;
  $("#gateTitle").textContent = first ? "Definir a senha da equipe" : "Acesso da equipe";
  $("#gateInfo").textContent = first
    ? "Ainda não há senha definida. Defina agora a senha da equipe (ao menos 4 caracteres). Ela fica guardada no Firebase só como hash."
    : "Digite a senha da equipe para abrir o painel.";
  $("#gateMsg").textContent = "";
  $("#gatePw").value = "";
  $("#gateModal").classList.add("open");
  setTimeout(() => $("#gatePw").focus(), 60);
}

async function submitGate() {
  const pw = $("#gatePw").value || "";
  if (pw.length < 4) { $("#gateMsg").textContent = "A senha precisa de ao menos 4 caracteres."; return; }
  try {
    if (!adminHash) {
      const hash = await hashPassword(pw);
      await fb.set(fb.ref(db, "meta/admin"), { passwordHash: hash, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      adminHash = hash;
      await audit("admin_setup", "", "senha de autorização definida (primeiro uso)");
    } else if (!(await verifyPassword(pw, adminHash))) {
      $("#gateMsg").textContent = "Senha incorreta. Tente novamente.";
      return;
    }
    gateUnlocked = true;
    sessionStorage.setItem("upe_gate_unlocked", "1");
    $("#gateModal").classList.remove("open");
    toast("Acesso liberado.");
    await seedDischargeIfNeeded();
    subscribe();
  } catch (e) { $("#gateMsg").textContent = "Não consegui verificar a senha: " + e.message; }
}

// --- seed do cronograma de descarga (dez/2026, 68 marcações) ----------------
async function seedDischargeIfNeeded() {
  try {
    const seedSnap = await fb.get(fb.ref(db, "meta/seed"));
    if (seedSnap.exists() && seedSnap.val().dischargeSeeded) return;
    const res = await fetch("./discharge-seed.json");
    const seed = await res.json();
    const flat = flattenDischargeSeed(seed);
    const updates = {};
    for (const [date, furnaces] of Object.entries(flat)) {
      for (const f of furnaces) updates[`discharge/${date}/${f}`] = true;
    }
    updates["meta/seed"] = { dischargeSeeded: true, version: 1, seededAt: new Date().toISOString(), months: Object.keys(seed.months || {}) };
    await fb.update(fb.ref(db), updates);
    await audit("seed_discharge", "", "cronograma de descarga dez/2026 carregado (68 marcações)");
  } catch (e) { console.warn("Seed de descarga não aplicado:", e); }
}

// --- listeners em tempo real --------------------------------------------------
function subscribe() {
  fb.onValue(fb.ref(db, "notes"), (snap) => {
    const val = snap.val() || {};
    notes = Object.entries(val).map(([id, n]) => ({ id, ...n }));
    render();
  });
  fb.onValue(fb.ref(db, "restrictions"), (snap) => {
    const val = snap.val() || {};
    restrictions = Object.entries(val).map(([slot, r]) => ({ slot, ...r })).filter((r) => r.active);
    render();
  });
  fb.onValue(fb.ref(db, "acks"), (snap) => {
    const val = snap.val() || {};
    acks = Object.entries(val).flatMap(([noteId, users]) => Object.entries(users || {}).map(([u, a]) => ({ note_id: noteId, user: u, at: a.at })));
    render();
  });
  fb.onValue(fb.ref(db, "discharge"), (snap) => {
    const val = snap.val() || {};
    dischargeByDate = {};
    for (const [date, furnaces] of Object.entries(val)) dischargeByDate[date] = Object.keys(furnaces || {});
    render();
  });
  fb.onValue(fb.query(fb.ref(db, "audit"), fb.limitToLast(100)), (snap) => {
    const val = snap.val() || {};
    auditLog = Object.values(val).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  });
}

// --- render (mesma apresentação do protótipo Python/SQLite) -------------------
function visibleNotes() {
  const q = ($("#search").value || "").toLowerCase();
  let list = notes.filter((n) => !n.deleted);
  if (filter === "overdue") list = list.filter((n) => isOverdue(n));
  if (filter === "restricted") list = list.filter((n) => restrictions.some((r) => r.slot === n.slot));
  if (filter === "discharge") list = list.filter((n) => (dash?.discharge_today || []).includes(n.slot));
  if (q) list = list.filter((n) => (n.text + " " + n.slot + " " + (n.responsible || "") + " " + (n.author || "")).toLowerCase().includes(q));
  return list;
}
function noteCard(n) {
  const over = isOverdue(n);
  const a = acks.filter((x) => x.note_id === n.id);
  return `<button class="postit ${n.completed ? "done" : ""}" data-id="${n.id}" title="Clique para editar">
    <span class="tag">${esc(n.board === "main" ? "QUADRO" : n.board.toUpperCase())}</span>
    ${over ? '<span class="tag red">VENCIDO</span>' : ""}
    ${n.completed ? '<span class="tag green">CONCLUÍDO</span>' : ""}
    <b>${esc(n.text)}</b>
    <span class="meta"><span>${esc(n.responsible || "—")}</span><span>${esc(n.author || "")} • ${fmtBR(n.date)}</span></span>
    ${a.length ? `<span class="meta"><span>✓ ${a.length} leitura(s)</span></span>` : ""}
  </button>`;
}
function render() {
  dash = computeDashboard(notes, dischargeByDate);
  const list = visibleNotes();
  $("#cMain").textContent = notes.filter((n) => !n.deleted && n.board === "main" && !n.completed).length;
  $("#cDaily").textContent = notes.filter((n) => !n.deleted && n.board === "daily" && !n.completed).length;
  $("#cProd").textContent = notes.filter((n) => !n.deleted && n.board === "production" && !n.completed).length;
  $("#cComm").textContent = notes.filter((n) => !n.deleted && n.board === "communications" && !n.completed).length;
  $("#nAll").textContent = notes.filter((n) => !n.deleted && !n.completed).length;
  $("#nOver").textContent = dash.overdue;
  $("#nRestr").textContent = restrictions.length;
  $("#nDisch").textContent = dash.discharge_today.length;
  $("#kpis").innerHTML = `
    <span class="kpi">Ativos quadro: <strong>${dash.active_main}</strong></span>
    <span class="kpi">Plano do dia: <strong>${dash.active_daily}</strong></span>
    <span class="kpi alert">⚠️ Vencidos: <strong>${dash.overdue}</strong></span>
    <span class="kpi">Fornos livres: <strong>${dash.free_furnaces}</strong></span>
    <span class="kpi">Acesso proibido: <strong>${restrictions.length}</strong></span>
    <span class="kpi">Descarga hoje: <strong>${dash.discharge_today.join(", ") || "—"}</strong></span>`;
  const over = notes.filter((n) => !n.deleted && isOverdue(n));
  $("#overdueBanner").classList.toggle("show", over.length > 0);
  $("#overdueBanner").textContent = over.length ? `🚨 ALERTA — ${over.length} AÇÃO(ÕES) COM PRAZO VENCIDO: ${over.slice(0, 5).map((n) => n.slot).join(", ")}${over.length > 5 ? "…" : ""}` : "";
  $("#updatedAt").textContent = "Atualizado às " + new Date().toLocaleTimeString("pt-BR");
  const wrap = $("#boardWrap");
  if (board === "main") {
    const disToday = new Set(dash.discharge_today);
    const restr = new Map(restrictions.map((r) => [r.slot, r]));
    wrap.innerHTML = `<div class="board"><div class="board-head"><h1>Gestão Estrutural — UPE Fazendinha</h1><p>Quadro Principal • ${fmtBR(todayISO())} • os dados são do Firebase, não deste arquivo</p></div>
      <div class="grid">${FURNACES.map((slot) => {
        const ns = list.filter((n) => n.board === "main" && n.slot === slot);
        const cls = [disToday.has(slot) ? "discharge" : "", ns.some((n) => isOverdue(n)) ? "overdue" : "", restr.has(slot) ? "restricted" : ""].join(" ");
        return `<div class="cell ${cls}" data-slot="${esc(slot)}">
          <div class="cell-head"><div><div class="cell-type">${esc(furnaceTypes[slot] || "")}</div><div class="cell-code">${esc(slot)}</div></div>
          <div class="cell-tools"><button class="mini" data-add="${esc(slot)}" title="Adicionar post-it">+</button>
          <button class="mini" data-restrict="${esc(slot)}" title="Acesso proibido / liberar">🚫</button></div></div>
          ${restr.has(slot) ? `<div style="font-size:10px;font-weight:800;color:#0369a1">⛔ ACESSO PROIBIDO — ${esc(restr.get(slot).reason)}</div>` : ""}
          <div class="notes">${ns.map(noteCard).join("") || '<span style="font-size:11px;color:#94a3b8">sem demanda ativa</span>'}</div>
        </div>`;}).join("")}</div></div>`;
  } else if (board === "daily") {
    const d = $("#dailyDate").value || todayISO();
    const sh = $("#dailyShift").value || "all";
    wrap.innerHTML = `<div class="board"><div class="board-head"><h1>Plano do Dia</h1><p>${fmtBR(d)} • ${sh === "all" ? "Todas as turmas" : sh}</p></div><div class="daily-grid">${SECTORS.map((sec) => {
      const ns = list.filter((n) => n.board === "daily" && n.slot === sec && n.planned_for === d && (sh === "all" || n.shift === sh));
      return `<div class="col"><h3>${sec}<span>${ns.length}</span></h3><div class="notes">${ns.map(noteCard).join("") || '<span style="font-size:11px;color:#94a3b8">vazio</span>'}</div>
      <button class="btn btn-outline" data-add-daily="${sec}">+ Post-it</button></div>`;
    }).join("")}</div></div>`;
  } else if (board === "production") {
    const byDay = {};
    list.filter((n) => n.board === "production").forEach((n) => { (byDay[n.planned_for || n.date] = byDay[n.planned_for || n.date] || []).push(n); });
    const days = Object.keys(byDay).sort();
    wrap.innerHTML = `<div class="board"><div class="board-head"><h1>Kanban de Produção</h1><p>Semanal • por data planejada</p></div>
      <div class="list">${days.length ? days.map((d) => `<div class="card"><h3>${fmtBR(d)}</h3><div class="notes">${byDay[d].map(noteCard).join("")}</div></div>`).join("") : '<div class="card"><p>Nenhuma demanda de produção.</p></div>'}
      <button class="btn btn-primary" id="btnAddProd">+ Nova demanda de produção</button></div></div>`;
    $("#btnAddProd")?.addEventListener("click", () => openNote({ board: "production", slot: SECTORS[0] }));
  } else {
    const ns = list.filter((n) => n.board === "communications");
    wrap.innerHTML = `<div class="board"><div class="board-head"><h1>Comunicações</h1><p>Mural • confirme a leitura de cada aviso</p></div>
      <div class="list">${ns.length ? ns.map((n) => { const a = acks.filter((x) => x.note_id === n.id); return `<div class="card"><h3>${esc(n.slot)}</h3><p>${esc(n.text)}</p><div class="meta">${esc(n.author)} • ${fmtBR(n.date)} • ${a.length} confirmação(ões): ${esc(a.map((x) => x.user).join(", "))}</div><div style="margin-top:8px;display:flex;gap:8px"><button class="btn btn-outline" data-ack="${n.id}">✓ Confirmo leitura</button><button class="btn btn-outline" data-edit="${n.id}">Editar</button></div></div>`; }).join("") : '<div class="card"><p>Nenhum comunicado.</p></div>'}
      <button class="btn btn-primary" id="btnAddComm">+ Novo comunicado</button></div></div>`;
    $("#btnAddComm")?.addEventListener("click", () => openNote({ board: "communications", slot: "GERAL" }));
  }
  wrap.querySelectorAll(".postit").forEach((el) => el.addEventListener("click", () => openNote(notes.find((n) => n.id === el.dataset.id))));
  wrap.querySelectorAll("[data-add]").forEach((el) => el.addEventListener("click", () => openNote({ board: "main", slot: el.dataset.add })));
  wrap.querySelectorAll("[data-add-daily]").forEach((el) => el.addEventListener("click", () => openNote({ board: "daily", slot: el.dataset.addDaily, planned_for: $("#dailyDate").value || todayISO() })));
  wrap.querySelectorAll("[data-restrict]").forEach((el) => el.addEventListener("click", () => toggleRestrict(el.dataset.restrict)));
  wrap.querySelectorAll("[data-ack]").forEach((el) => el.addEventListener("click", async () => { await fb.set(fb.ref(db, `acks/${el.dataset.ack}/${safeUserKey(user.name)}`), { at: new Date().toISOString() }); await audit("ack", el.dataset.ack, "confirmou leitura"); toast("Leitura confirmada."); }));
  wrap.querySelectorAll("[data-edit]").forEach((el) => el.addEventListener("click", () => openNote(notes.find((n) => n.id === el.dataset.edit))));
}

// --- restrições ---------------------------------------------------------------
async function toggleRestrict(slot) {
  const existing = restrictions.find((r) => r.slot === slot);
  if (existing) {
    if (!gateUnlocked) { toast("Para liberar, digite a senha da equipe primeiro."); openGate(); return; }
    await fb.update(fb.ref(db, `restrictions/${slot}`), { active: false, updated_at: new Date().toISOString() });
    await audit("release", "", `forno ${slot} liberado`);
    toast(`Forno ${slot} liberado.`);
    return;
  }
  const reason = prompt(`Motivo do Acesso Proibido no ${slot}:`);
  if (!reason) return;
  await fb.set(fb.ref(db, `restrictions/${slot}`), { reason, operator: user.name || "sem nome", active: true, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  await audit("restrict", "", `${slot}: ${reason.slice(0, 80)}`);
  toast(`Acesso proibido registrado no ${slot}.`);
}

// --- criar / editar post-it (com transação + versão) ---------------------------
function fillSlots(boardVal, current) {
  const sel = $("#fSlot"); sel.innerHTML = "";
  const opts = boardVal === "main" ? FURNACES : boardVal === "daily" ? SECTORS : boardVal === "production" ? SECTORS : ["GERAL", "SEGURANÇA", "OPERAÇÃO", "MANUTENÇÃO"];
  opts.forEach((o) => { const op = document.createElement("option"); op.value = o; op.textContent = o; sel.appendChild(op); });
  if (current) sel.value = current;
}
function openNote(n) {
  const isNew = !n?.id;
  $("#noteTitle").textContent = isNew ? "Novo post-it" : "Editar post-it";
  $("#fId").value = n?.id || ""; $("#fVersion").value = n?.version || "";
  $("#fBoard").value = n?.board || board;
  fillSlots(n?.board || board, n?.slot);
  $("#fDate").value = n?.date || todayISO();
  $("#fPlanned").value = n?.planned_for || n?.date || todayISO();
  $("#fResp").value = n?.responsible || ""; $("#fText").value = n?.text || "";
  $("#fFollow").value = n?.follow_up || ""; $("#fDeadline").value = n?.deadline_days || DEADLINE_DEFAULT;
  $("#fDone").checked = !!n?.completed;
  $("#fShift").value = n?.shift || user.shift || "TURMA A";
  $("#btnDelete").style.display = isNew ? "none" : "inline-flex";
  $("#conflictBox").style.display = "none";
  $("#noteModal").classList.add("open");
  $("#fText").focus();
}

async function saveNote(ev) {
  ev.preventDefault();
  const id = $("#fId").value;
  const payload = {
    board: $("#fBoard").value, slot: $("#fSlot").value, text: $("#fText").value.trim(),
    responsible: $("#fResp").value.trim(), shift: $("#fShift").value, date: $("#fDate").value,
    planned_for: $("#fPlanned").value || $("#fDate").value, deadline_days: +$("#fDeadline").value || 7,
    follow_up: $("#fFollow").value.trim(), completed: $("#fDone").checked,
  };
  const err = validateNote(payload);
  if (err) { toast(err); return; }
  try {
    if (id) {
      // Transação: só grava se a versão no banco for a que o usuário viu.
      const expected = +$("#fVersion").value;
      let conflict = null;
      const result = await fb.runTransaction(fb.ref(db, `notes/${id}`), (current) => {
        const r = applyUpdateIfVersionMatches(current, { ...payload, updated_at: new Date().toISOString() }, expected);
        if (!r.ok) { conflict = r; return; } // aborta a transação
        return r.next;
      });
      if (!result.committed) {
        const cur = conflict?.current || notes.find((n) => n.id === id);
        const box = $("#conflictBox");
        box.style.display = "block";
        box.innerHTML = `<b>Outra pessoa alterou este post-it enquanto você editava.</b><br>Versão atual (${esc(cur?.author || "")}): “${esc(cur?.text || "")}”.<br>Seu texto não foi sobrescrito. Feche e reabra para editar a versão atual.`;
        if (cur) $("#fVersion").value = cur.version;
        return;
      }
      await audit("update", id, `v${expected} -> v${expected + 1}`);
    } else {
      const ref = fb.push(fb.ref(db, "notes"));
      const now = new Date().toISOString();
      await fb.set(ref, { ...payload, author: user.name || "sem nome", created_at: now, updated_at: now, version: 1, deleted: false });
      await audit("create", ref.key, `${payload.board}/${payload.slot}: ${payload.text.slice(0, 80)}`);
    }
    $("#noteModal").classList.remove("open");
    toast("Post-it salvo. Todos já veem a mudança.");
  } catch (e) { toast("Não consegui salvar: " + e.message); }
}

async function deleteNote() {
  if (!gateUnlocked) { toast("Para excluir, digite a senha da equipe primeiro."); openGate(); return; }
  const id = $("#fId").value;
  if (!id || !confirm("Excluir este post-it? A exclusão fica registrada na auditoria.")) return;
  const current = notes.find((n) => n.id === id);
  await fb.update(fb.ref(db, `notes/${id}`), { deleted: true, updated_at: new Date().toISOString(), version: (current?.version || 1) + 1 });
  await audit("delete", id, `${current?.board}/${current?.slot}: ${(current?.text || "").slice(0, 80)}`);
  $("#noteModal").classList.remove("open");
  toast("Post-it excluído.");
}

// --- exportação CSV (local, sem servidor) --------------------------------------
function exportCsv() {
  const csv = notesToCsv(notes);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "upe-fazendinha.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

// --- inicialização ---------------------------------------------------------------
async function init() {
  $("#userName").value = user.name || "";
  const sh = $("#userShift"), ds = $("#dailyShift");
  SHIFTS.forEach((s) => { sh.add(new Option(s, s)); ds.add(new Option(s === "ADMINISTRATIVO" ? "Administrativo" : s, s)); });
  ds.insertBefore(new Option("Todas as turmas", "all"), ds.firstChild);
  sh.value = user.shift || "TURMA A"; ds.value = "all";
  $("#fShift").innerHTML = sh.innerHTML;
  $("#dailyDate").value = todayISO();
  if (!user.name) {
    user.name = prompt("Seu nome, para identificar quem fez cada mudança:") || "sem nome";
    $("#userName").value = user.name;
    localStorage.setItem("upe_user", JSON.stringify(user));
  }
  const tick = () => { const now = new Date(); $("#liveDate").textContent = now.toLocaleDateString("pt-BR"); $("#liveTime").textContent = now.toLocaleTimeString("pt-BR"); };
  tick(); setInterval(tick, 1000);

  // Sem configuração: mostra a tela de setup e NÃO tenta conectar.
  if (!FIREBASE_CONFIGURED) {
    $("#setupMain").style.display = "flex";
    $("#boardMain").style.display = "none";
    $("#hint").textContent = "Configure o Firebase para conectar — ver README.md.";
    return;
  }

  try {
    await loadFirebase();
  } catch (e) {
    $("#setupMain").style.display = "flex";
    $("#boardMain").style.display = "none";
    $("#setupMain").querySelector("h1").textContent = "Não consegui carregar o Firebase";
    $("#setupMain").querySelector("p").textContent = "Verifique a internet e a configuração em firebase-config.js. Erro: " + e.message;
    return;
  }

  try { furnaceTypes = await (await fetch("./furnace-types.json")).json(); } catch { furnaceTypes = {}; }
  await checkAdmin();
  if (gateUnlocked && adminHash) {
    await seedDischargeIfNeeded();
    subscribe();
  } else {
    openGate();
  }
  render();
}

$("#noteForm").addEventListener("submit", saveNote);
$("#btnDelete").addEventListener("click", deleteNote);
$("#btnGateGo").addEventListener("click", submitGate);
$("#gatePw").addEventListener("keydown", (e) => { if (e.key === "Enter") submitGate(); });
$("#btnAdmin").addEventListener("click", () => { $("#adminMsg").textContent = ""; $("#adminModal").classList.add("open"); });
$("#btnAdminChange").addEventListener("click", async () => {
  const cur = $("#adminPw").value || "";
  const nw = $("#adminNewPw").value || "";
  if (nw.length < 4) { $("#adminMsg").textContent = "A nova senha precisa de ao menos 4 caracteres."; return; }
  if (!adminHash || !(await verifyPassword(cur, adminHash))) { $("#adminMsg").textContent = "Senha atual incorreta."; return; }
  try {
    const hash = await hashPassword(nw);
    await fb.set(fb.ref(db, "meta/admin"), { passwordHash: hash, updatedAt: new Date().toISOString() });
    adminHash = hash;
    await audit("admin_change", "", "senha de autorização trocada");
    toast("Senha trocada e registrada na auditoria.");
    $("#adminModal").classList.remove("open");
  } catch (e) { $("#adminMsg").textContent = "Não consegui trocar a senha: " + e.message; }
});
$("#btnAudit").addEventListener("click", () => {
  $("#auditList").innerHTML = auditLog.map((a) => `<div style="padding:6px 0;border-bottom:1px solid #e2e8f0"><b>${esc(a.at)}</b> — ${esc(a.user)} — ${esc(a.action)} ${esc(a.note_id || "")} <span style="color:#475569">${esc(a.detail || "")}</span></div>`).join("") || "Nenhuma alteração registrada ainda.";
  $("#auditModal").classList.add("open");
});
$("#btnExport").addEventListener("click", exportCsv);
$("#btnRefresh").addEventListener("click", () => render());
$("#btnTv").addEventListener("click", () => { document.body.classList.toggle("tv"); if (document.body.classList.contains("tv")) document.documentElement.requestFullscreen?.().catch(() => {}); });
$$("[data-close]").forEach((b) => b.addEventListener("click", (e) => e.target.closest(".modal-bg").classList.remove("open")));
$$(".tab").forEach((t) => t.addEventListener("click", () => { board = t.dataset.board; $$(".tab").forEach((x) => x.classList.toggle("active", x === t)); $("#dailyFilters").style.display = board === "daily" ? "flex" : "none"; render(); }));
$$("#filters .pill").forEach((p) => p.addEventListener("click", () => { filter = p.dataset.f; $$("#filters .pill").forEach((x) => x.classList.toggle("active", x === p)); render(); }));
$("#search").addEventListener("input", render);
$("#dailyDate").addEventListener("change", render);
$("#dailyShift").addEventListener("change", render);
$("#btnCarry").addEventListener("click", () => toast("Pendências anteriores aparecem no filtro “Vencidos”. A transferência automática entre dias ainda não foi implementada (ver README)."));
$("#userName").addEventListener("change", (e) => { user.name = e.target.value.trim(); localStorage.setItem("upe_user", JSON.stringify(user)); });
$("#userShift").addEventListener("change", (e) => { user.shift = e.target.value; localStorage.setItem("upe_user", JSON.stringify(user)); });

init();
