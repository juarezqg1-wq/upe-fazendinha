// ============================================================================
// UPE Fazendinha — ponte Firebase (módulo ES, carregado antes de app.js).
// ----------------------------------------------------------------------------
// - Importa a configuração real de ./firebase-config.js (nunca inventada).
// - Firebase JS SDK v10.14.1 via CDN + Auth anônimo.
// - Lê o hash PBKDF2 da senha da equipe em meta/admin (o mesmo nó da versão
//   anterior, para a senha que o Juarez já definiu continuar valendo).
// - Assina o nó "panel" (fonte única de verdade) e entrega cada snapshot a
//   window.__applyCloudSnapshot (app.js). Semeia panel/discharge a partir de
//   discharge-seed.json na primeira vez que o nó está vazio.
// - Expõe window.FB com as operações de escrita/leitura usadas por app.js.
// - window.FBReady é criada no index.html (Promise) e resolvida aqui após o
//   primeiro snapshot — ou rejeitada se o Firebase não estiver configurado.
// ============================================================================
import { FIREBASE_CONFIG, FIREBASE_CONFIGURED } from "./firebase-config.js";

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
    const [, iters, saltHex, dkHex] = String(stored || "").split("$");
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const dk = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: _hexToBuf(saltHex), iterations: Number(iters), hash: "SHA-256" }, key, 256);
    return _bufToHex(dk) === dkHex;
  } catch { return false; }
}

function rejectReady(err) {
  if (window.__fbReject) window.__fbReject(err);
  else if (window.__fbResolve) window.__fbResolve(null);
}

if (!FIREBASE_CONFIGURED) {
  rejectReady(new Error("Firebase não configurado (firebase-config.js ainda com valores de exemplo)."));
} else {
  boot().catch((e) => { console.warn("Falha ao conectar ao Firebase:", e); rejectReady(e); });
}

async function boot() {
  const appMod = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js");
  const authMod = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js");
  const dbMod = await import("https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js");
  const app = appMod.initializeApp(FIREBASE_CONFIG);
  const auth = authMod.getAuth(app);
  await authMod.signInAnonymously(auth);
  const db = dbMod.getDatabase(app);
  const fb = { ...appMod, ...authMod, ...dbMod };
  const ref = (path) => dbMod.ref(db, path);

  // --- senha da equipe (meta/admin, mesmo nó da versão anterior) ------------
  let adminHash = null;
  try {
    const snap = await dbMod.get(ref("meta/admin"));
    adminHash = snap.exists() ? (snap.val().passwordHash || null) : null;
  } catch { adminHash = null; }

  async function verifyOrDefine(pw) {
    const value = String(pw || "").trim();
    if (value.length < 4) return { ok: false, error: "A senha precisa de ao menos 4 caracteres." };
    if (!adminHash) {
      const hash = await hashPassword(value);
      await dbMod.set(ref("meta/admin"), { passwordHash: hash, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      adminHash = hash;
      try { await dbMod.push(ref("panel/audit"), { id: `audit-${Date.now()}`, at: new Date().toISOString(), operator: "Sistema", deviceId: "firebase", action: "SENHA DE AUTORIZAÇÃO DEFINIDA", entity: "Sistema", entityId: "", description: "Senha da equipe definida no primeiro uso (guardada só como hash).", details: {} }); } catch { /* auditoria não trava a definição */ }
      return { ok: true, defined: true };
    }
    if (!(await verifyPassword(value, adminHash))) return { ok: false, error: "Senha incorreta." };
    return { ok: true, defined: false };
  }

  async function changePassword(currentPw, newPw) {
    const next = String(newPw || "").trim();
    if (next.length < 4) return { ok: false, error: "A nova senha precisa de ao menos 4 caracteres." };
    if (adminHash) {
      if (!(await verifyPassword(String(currentPw || "").trim(), adminHash))) {
        return { ok: false, error: "Senha atual incorreta." };
      }
    }
    const hash = await hashPassword(next);
    await dbMod.set(ref("meta/admin"), { passwordHash: hash, updatedAt: new Date().toISOString() });
    adminHash = hash;
    try { await dbMod.push(ref("panel/audit"), { id: `audit-${Date.now()}`, at: new Date().toISOString(), operator: "Sistema", deviceId: "firebase", action: "SENHA DE AUTORIZAÇÃO ALTERADA", entity: "Sistema", entityId: "", description: "Senha da equipe alterada em Configurações.", details: {} }); } catch { /* auditoria não trava a troca */ }
    return { ok: true };
  }

  // --- seed do cronograma de descarga (dez/2026, 68 marcações) --------------
  async function seedDischargeIfNeeded() {
    try {
      const snap = await dbMod.get(ref("panel/discharge"));
      if (snap.exists() && snap.val() && Object.keys(snap.val().months || {}).length) return;
      const res = await fetch("./discharge-seed.json");
      const seed = await res.json();
      await dbMod.set(ref("panel/discharge"), seed);
    } catch (e) { console.warn("Seed de descarga não aplicado:", e); }
  }
  await seedDischargeIfNeeded();

  // --- API exposta para app.js ------------------------------------------------
  window.FB = {
    configured: true,
    hasAdmin: () => Boolean(adminHash),
    verifyOrDefine,
    changePassword,
    write: (path, value) => dbMod.set(ref(path), value),
    update: (updates) => dbMod.update(ref(""), updates),
    push: (path, value) => dbMod.push(ref(path), value),
    remove: (path) => dbMod.remove(ref(path)),
    get: async (path) => { const s = await dbMod.get(ref(path)); return s.exists() ? s.val() : null; },
  };

  // --- listeners em tempo real (nó "panel" + auditoria) -----------------------
  let firstSnapshot = true;
  dbMod.onValue(ref("panel"), (snap) => {
    const val = snap.val() || {};
    const cloud = {
      notes: val.notes ? Object.values(val.notes) : [],
      production: val.boards && val.boards.production ? Object.values(val.boards.production) : [],
      communications: val.boards && val.boards.communications ? Object.values(val.boards.communications) : [],
      restrictions: val.restrictions || {},
      furnaceTypes: val.furnaceTypes || {},
      discharge: val.discharge || null,
      settings: val.settings || {},
      emailConfig: val.emailConfig || {},
      audit: null, // auditoria chega pelo listener abaixo
    };
    window.__cloud = { ...(window.__cloud || {}), ...cloud };
    if (window.__applyCloudSnapshot) window.__applyCloudSnapshot(window.__cloud);
    if (firstSnapshot) {
      firstSnapshot = false;
      if (window.__fbResolve) window.__fbResolve(window.__cloud);
    }
  });
  dbMod.onValue(dbMod.query(ref("panel/audit"), dbMod.limitToLast(200)), (snap) => {
    const val = snap.val() || {};
    const list = Object.values(val).sort((a, b) => String(a.at).localeCompare(String(b.at)));
    window.__cloud = { ...(window.__cloud || {}), audit: list };
    if (window.__applyCloudSnapshot) window.__applyCloudSnapshot(window.__cloud);
  });
}
