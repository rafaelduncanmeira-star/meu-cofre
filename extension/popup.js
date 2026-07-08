/* ===================================================================
   popup.js — lógica da extensão Meu Cofre
   -------------------------------------------------------------------
   Fluxo: conectar (1ª vez, e-mail + senha-mestra) -> baixar cofre
   cifrado -> decifrar localmente -> listar; itens do site atual no
   topo, botão "Preencher" injeta usuário/senha na página.
   A chave desbloqueada fica em chrome.storage.session (memória, some
   ao fechar o Chrome) por até 15 minutos.
   =================================================================== */

import {
  deriveKeyRaw, importVaultKey, encryptJSON, decryptJSON,
  bytesToB64, b64ToBytes,
} from "./lib/crypto.js";
import * as store from "./lib/store.js";
import * as sync from "./lib/sync.js";

const AUTOLOCK_MS = 15 * 60 * 1000;
const $ = (id) => document.getElementById(id);

const state = { key: null, meta: null, items: [], tab: null, tabHost: null };

/* ---------- util ---------- */
let toastTimer = null;
function toast(msg, cls = "") {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast show " + cls;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = "toast"), 2000);
}

function show(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("on"));
  $(id).classList.add("on");
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); }
  catch { return null; }
}

function hostMatches(itemUrl, tabHost) {
  if (!itemUrl || !tabHost) return false;
  const h = hostOf(itemUrl.includes("://") ? itemUrl : "https://" + itemUrl);
  if (!h) return false;
  return tabHost === h || tabHost.endsWith("." + h) || h.endsWith("." + tabHost);
}

const PALETTE = ["#4f8cff", "#35d0a5", "#ff8f5c", "#c86bfa", "#ff5c6c", "#f5c451", "#33b1e6"];
function colorFor(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

async function copyText(text, label) {
  try { await navigator.clipboard.writeText(text); toast(label + " copiado", "ok"); }
  catch { toast("Não consegui copiar", "err"); }
}

/* ---------- cofre: baixar e decifrar ---------- */
async function pullVault(token) {
  const meta = await sync.pullMeta(token);
  if (!meta) throw new Error("Não há cofre na nuvem para esta conta. Crie e sincronize no app primeiro.");
  state.meta = meta;
  await store.set("meta", meta);
  const rows = await sync.pullItems(token);
  await store.set("rows", rows);
  return rows;
}

async function decryptRows(rows) {
  const items = [];
  for (const r of rows || []) {
    if (r.deleted) continue;
    try {
      const p = await decryptJSON(state.key, { iv: r.iv, ct: r.ct });
      items.push({ id: r.id, ...p, updatedAt: r.updated_at });
    } catch { /* item de outra chave — ignora */ }
  }
  items.sort((a, b) => (a.title || "").localeCompare(b.title || "", "pt", { sensitivity: "base" }));
  state.items = items;
}

async function unlockWithMaster(masterPassword) {
  const meta = state.meta || (await store.get("meta"));
  if (!meta) throw new Error("Extensão ainda não conectada.");
  state.meta = meta;
  const raw = await deriveKeyRaw(masterPassword, b64ToBytes(meta.salt), meta.iterations);
  const key = await importVaultKey(raw);
  try {
    const v = await decryptJSON(key, { iv: meta.verifier_iv, ct: meta.verifier_ct });
    if (!v || v.v !== "cofre-ok") throw new Error("x");
  } catch { throw new Error("Senha-mestra incorreta."); }
  state.key = key;
  await store.sset("ukey", { k: bytesToB64(raw), at: Date.now() });
}

async function tryRestoreSession() {
  const s = await store.sget("ukey");
  if (!s || Date.now() - s.at > AUTOLOCK_MS) { await store.sdel("ukey"); return false; }
  state.meta = await store.get("meta");
  if (!state.meta) return false;
  state.key = await importVaultKey(b64ToBytes(s.k));
  return true;
}

async function lock() {
  state.key = null;
  await store.sdel("ukey");
  $("u-pass").value = "";
  $("u-err").textContent = "";
  const sess = await sync.loadSession();
  $("u-email").textContent = (sess && sess.email) || "";
  show("s-unlock");
  $("u-pass").focus();
}

/* ---------- render ---------- */
function render() {
  const q = $("l-search").value.trim().toLowerCase();
  const box = $("l-items");
  box.innerHTML = "";

  let items = state.items;
  if (q) {
    items = items.filter((i) =>
      [i.title, i.username, i.url].filter(Boolean).some((v) => v.toLowerCase().includes(q)));
  }

  const matches = state.tabHost ? items.filter((i) => hostMatches(i.url, state.tabHost)) : [];
  const rest = items.filter((i) => !matches.includes(i));
  const ordered = [...matches, ...rest];

  $("l-site").textContent = state.tabHost
    ? (matches.length
        ? `${matches.length} senha(s) para ${state.tabHost}`
        : `Nenhuma senha salva para ${state.tabHost}`)
    : "";

  if (!ordered.length) {
    box.innerHTML = `<div class="empty">${q ? "Nada encontrado." : "Cofre vazio — adicione senhas pelo app."}</div>`;
    return;
  }

  for (const item of ordered) {
    const isMatch = matches.includes(item);
    const row = document.createElement("div");
    row.className = "row" + (isMatch ? " match" : "");

    const av = document.createElement("div");
    av.className = "avatar";
    av.style.background = colorFor(item.title || "?");
    av.textContent = (item.title || "?").trim().charAt(0) || "?";

    const info = document.createElement("div");
    info.className = "info";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = item.title || "(sem nome)";
    const user = document.createElement("div");
    user.className = "user";
    user.textContent = item.username || "—";
    info.append(name, user);

    const acts = document.createElement("div");
    acts.className = "acts";

    if (store.IS_EXTENSION && state.tab && state.tab.id >= 0) {
      const fill = document.createElement("button");
      fill.className = "fill";
      fill.textContent = "Preencher";
      fill.title = "Preencher usuário e senha nesta página";
      fill.addEventListener("click", async () => {
        const res = await store.fillActiveTab(state.tab.id, item.username, item.password);
        if (res.startsWith("ok:")) { toast("Preenchido ✓", "ok"); setTimeout(() => window.close(), 600); }
        else if (res === "nada") {
          await copyText(item.password, "Campo não encontrado — senha");
        } else toast(res.replace("erro:", ""), "err");
      });
      acts.appendChild(fill);
    }

    const cu = document.createElement("button");
    cu.textContent = "👤";
    cu.title = "Copiar usuário";
    cu.addEventListener("click", () => copyText(item.username, "Usuário"));
    const cp = document.createElement("button");
    cp.textContent = "🔑";
    cp.title = "Copiar senha";
    cp.addEventListener("click", () => copyText(item.password, "Senha"));
    acts.append(cu, cp);

    row.append(av, info, acts);
    box.appendChild(row);
  }
}

async function enterList({ refresh } = {}) {
  show("s-list");
  const cached = await store.get("rows");
  if (cached) await decryptRows(cached);
  render();
  if (refresh) {
    try {
      const token = await sync.ensureToken();
      const rows = await pullVault(token);
      await decryptRows(rows);
      render();
    } catch { /* offline: usa cache */ }
  }
}

/* ---------- ações ---------- */
$("c-go").addEventListener("click", async () => {
  const err = $("c-err");
  err.textContent = "";
  const email = $("c-email").value.trim();
  const pass = $("c-pass").value;
  if (!/.+@.+\..+/.test(email)) { err.textContent = "Digite um e-mail válido."; return; }
  if (!pass) { err.textContent = "Digite a senha-mestra."; return; }
  const b = $("c-go");
  b.disabled = true; b.textContent = "Conectando…";
  try {
    const token = (await sync.signIn(email, pass)).access_token;
    await pullVault(token);
    await unlockWithMaster(pass);
    await decryptRows(await store.get("rows"));
    await enterList();
    toast("Conectado ✓", "ok");
  } catch (e) {
    err.textContent = /credentials|Invalid/i.test(e.message)
      ? "E-mail ou senha-mestra incorretos."
      : e.message;
  } finally {
    b.disabled = false; b.textContent = "Conectar";
  }
});

$("u-go").addEventListener("click", async () => {
  const err = $("u-err");
  err.textContent = "";
  const b = $("u-go");
  b.disabled = true; b.textContent = "Abrindo…";
  try {
    await unlockWithMaster($("u-pass").value);
    await enterList({ refresh: true });
  } catch (e) {
    err.textContent = e.message;
  } finally {
    b.disabled = false; b.textContent = "Desbloquear";
  }
});

for (const [input, btn] of [["c-pass", "c-go"], ["u-pass", "u-go"]]) {
  $(input).addEventListener("keydown", (e) => { if (e.key === "Enter") $(btn).click(); });
}

$("l-search").addEventListener("input", render);
$("l-lock").addEventListener("click", lock);
$("l-sync").addEventListener("click", async () => {
  try {
    const token = await sync.ensureToken();
    const rows = await pullVault(token);
    await decryptRows(rows);
    render();
    toast("Sincronizado ✓", "ok");
  } catch (e) { toast(e.message, "err"); }
});

/* ---------- inicialização ---------- */
(async function init() {
  state.tab = await store.getActiveTab();
  state.tabHost = state.tab ? hostOf(state.tab.url) : null;

  const connected = !!(await sync.loadSession()) && !!(await store.get("meta"));
  if (!connected) { show("s-connect"); $("c-email").focus(); return; }

  if (await tryRestoreSession()) {
    await enterList({ refresh: true });
  } else {
    await lock();
  }
})();
