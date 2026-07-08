/* ===================================================================
   app.js — lógica principal do Meu Cofre
   =================================================================== */

import {
  sealVault, openVault, resealWithKey,
  deriveKey, encryptJSON, decryptJSON, b64ToBytes,
} from "./crypto.js";
import * as store from "./storage.js";
import * as sync from "./sync.js";
import { generatePassword, estimateStrength } from "./generator.js";

/* ---------- estado em memória (nada sensível vai pro disco) ---------- */
const state = {
  key: null,        // CryptoKey derivada da senha-mestra
  envelope: null,   // registro cifrado (metadados + texto cifrado)
  vault: null,      // { items: [...] } em texto claro, só em memória
  autolockMs: 300_000,
};

let autolockTimer = null;
let clipboardTimer = null;
let hiddenAt = null;

const $ = (id) => document.getElementById(id);
const nowTs = () => Date.now();

/* ==================================================================
   Navegação entre telas
   ================================================================== */
function showScreen(id) {
  for (const s of document.querySelectorAll(".screen")) s.classList.remove("is-active");
  $(id).classList.add("is-active");
  window.scrollTo(0, 0);
}

/* ==================================================================
   Toast
   ================================================================== */
let toastTimer = null;
function toast(msg, type = "") {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast show" + (type ? ` toast-${type}` : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = "toast"), 2200);
}

/* ==================================================================
   Copiar para a área de transferência (com limpeza automática)
   ================================================================== */
async function copyText(text, { sensitive = false, label = "Copiado" } = {}) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast(sensitive ? `${label} · limpa em 25s` : label, "ok");
    if (sensitive) {
      clearTimeout(clipboardTimer);
      clipboardTimer = setTimeout(() => {
        navigator.clipboard.writeText("").catch(() => {});
      }, 25_000);
    }
  } catch {
    toast("Não consegui copiar automaticamente", "err");
  }
}

/* ==================================================================
   Bloqueio automático
   ================================================================== */
function resetAutolock() {
  clearTimeout(autolockTimer);
  if (state.autolockMs > 0 && state.key) {
    autolockTimer = setTimeout(lock, state.autolockMs);
  }
}

function lock() {
  state.key = null;
  state.vault = null;
  clearTimeout(autolockTimer);
  clearItemForm();
  $("unlock-pass").value = "";
  $("unlock-error").textContent = "";
  showScreen("screen-unlock");
  setTimeout(() => $("unlock-pass").focus(), 50);
}

/* ==================================================================
   Persistir o cofre (recifra em memória e grava)
   ================================================================== */
async function persistNoSync() {
  state.envelope = await resealWithKey(state.key, state.envelope, state.vault);
  state.envelope.updatedAt = nowTs();
  store.saveEnvelope(state.envelope);
}

async function persist() {
  await persistNoSync();
  scheduleSyncPush();
}

/* ==================================================================
   Primeira execução — criar cofre
   ================================================================== */
function wireSetup() {
  const pass = $("setup-pass");
  const strengthEl = $("setup-strength");

  pass.addEventListener("input", () => {
    const { score, label } = estimateStrength(pass.value);
    strengthEl.dataset.score = pass.value ? score : "";
    strengthEl.querySelector(".strength-label").textContent = pass.value ? label : "";
  });

  $("form-setup").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("setup-error");
    err.textContent = "";
    const p1 = pass.value;
    const p2 = $("setup-pass2").value;

    if (p1.length < 8) { err.textContent = "Use pelo menos 8 caracteres (quanto mais, melhor)."; return; }
    if (p1 !== p2) { err.textContent = "As senhas não coincidem."; return; }
    if (!$("setup-ack").checked) { err.textContent = "Confirme que entendeu o aviso acima."; return; }

    try {
      const btn = e.submitter;
      if (btn) { btn.disabled = true; btn.textContent = "Criando…"; }
      const emptyVault = { items: [] };
      const envelope = await sealVault(p1, emptyVault);
      envelope.updatedAt = nowTs();
      store.saveEnvelope(envelope);
      const opened = await openVault(p1, envelope);
      state.key = opened.key;
      state.vault = opened.vault;
      state.envelope = envelope;
      // limpa os campos de senha da memória do DOM
      pass.value = ""; $("setup-pass2").value = "";
      enterVault();
      toast("Cofre criado! 🎉", "ok");
    } catch (ex) {
      err.textContent = "Não consegui criar o cofre: " + ex.message;
    }
  });
}

/* ==================================================================
   Desbloquear
   ================================================================== */
function wireUnlock() {
  $("form-unlock").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("unlock-error");
    err.textContent = "";
    const p = $("unlock-pass").value;
    const btn = e.submitter;
    try {
      if (btn) { btn.disabled = true; btn.textContent = "Abrindo…"; }
      const envelope = store.loadEnvelope();
      const opened = await openVault(p, envelope); // lança se a senha estiver errada
      state.key = opened.key;
      state.vault = opened.vault;
      state.envelope = envelope;
      $("unlock-pass").value = "";
      enterVault();
    } catch {
      err.textContent = "Senha-mestra incorreta. Tente de novo.";
      $("unlock-pass").select();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "Desbloquear"; }
    }
  });

  $("unlock-reset").addEventListener("click", () => {
    if (!confirm("Isso APAGA o cofre deste aparelho e não dá pra desfazer. Continuar?")) return;
    if (!confirm("Tem certeza mesmo? Todas as senhas guardadas aqui serão perdidas.")) return;
    store.deleteVault();
    location.reload();
  });
}

/* ==================================================================
   Entrar no cofre (pós-login)
   ================================================================== */
function enterVault() {
  // normaliza vault antigo, se preciso
  if (!state.vault.items) state.vault.items = [];
  renderVault();
  showScreen("screen-vault");
  resetAutolock();
  if (sync.isEnabled()) syncNow({ silent: true }).catch(() => {});
}

/* ==================================================================
   Lista do cofre
   ================================================================== */
const PALETTE = ["#4f8cff", "#35d0a5", "#ff8f5c", "#c86bfa", "#ff5c6c", "#f5c451", "#33b1e6"];
function colorFor(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function activeItems() {
  return state.vault.items.filter((i) => !i.deletedAt);
}

function renderVault() {
  const list = $("vault-list");
  const q = $("search").value.trim().toLowerCase();
  let items = activeItems();

  if (q) {
    items = items.filter((i) =>
      [i.title, i.username, i.url].filter(Boolean).some((v) => v.toLowerCase().includes(q))
    );
  }
  items.sort((a, b) => (a.title || "").localeCompare(b.title || "", "pt", { sensitivity: "base" }));

  list.innerHTML = "";
  $("vault-empty").hidden = activeItems().length !== 0;

  if (items.length === 0 && q) {
    const p = document.createElement("p");
    p.className = "muted";
    p.style.textAlign = "center";
    p.style.padding = "24px";
    p.textContent = "Nada encontrado para “" + q + "”.";
    list.appendChild(p);
    return;
  }

  for (const item of items) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "vault-item";
    row.addEventListener("click", () => openItem(item.id));

    const av = document.createElement("div");
    av.className = "vault-avatar";
    av.style.background = colorFor(item.title || "?");
    av.textContent = (item.title || "?").trim().charAt(0) || "?";

    const info = document.createElement("div");
    info.className = "vault-info";
    const name = document.createElement("div");
    name.className = "vault-name";
    name.textContent = item.title || "(sem nome)";
    const user = document.createElement("div");
    user.className = "vault-user";
    user.textContent = item.username || item.url || "—";
    info.append(name, user);

    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "vault-copy";
    copy.textContent = "⧉";
    copy.setAttribute("aria-label", "Copiar senha de " + (item.title || ""));
    copy.addEventListener("click", (e) => {
      e.stopPropagation();
      copyText(item.password, { sensitive: true, label: "Senha copiada" });
    });

    row.append(av, info, copy);
    list.appendChild(row);
  }
}

/* ==================================================================
   Tela do item (ver / editar / criar)
   ================================================================== */
function clearItemForm() {
  const f = $("form-item");
  if (f) f.reset();
  $("item-id").value = "";
  $("item-password").type = "password";
}

function openItem(id) {
  clearItemForm();
  const delBtn = $("item-delete");

  if (id) {
    const item = state.vault.items.find((i) => i.id === id);
    if (!item) return;
    $("item-id").value = item.id;
    $("item-title").value = item.title || "";
    $("item-username").value = item.username || "";
    $("item-password").value = item.password || "";
    $("item-url").value = item.url || "";
    $("item-notes").value = item.notes || "";
    $("item-title-bar").textContent = item.title || "Editar";
    delBtn.hidden = false;
  } else {
    $("item-title-bar").textContent = "Nova senha";
    delBtn.hidden = true;
  }
  showScreen("screen-item");
  if (!id) setTimeout(() => $("item-title").focus(), 50);
}

function wireItem() {
  $("item-back").addEventListener("click", () => { renderVault(); showScreen("screen-vault"); });

  $("form-item").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = $("item-id").value;
    const data = {
      title: $("item-title").value.trim(),
      username: $("item-username").value.trim(),
      password: $("item-password").value,
      url: $("item-url").value.trim(),
      notes: $("item-notes").value.trim(),
    };
    if (!data.title) { toast("Dê um nome para esta senha", "err"); return; }

    if (id) {
      const item = state.vault.items.find((i) => i.id === id);
      Object.assign(item, data, { updatedAt: nowTs() });
    } else {
      state.vault.items.push({
        id: crypto.randomUUID(),
        ...data,
        favorite: false,
        createdAt: nowTs(),
        updatedAt: nowTs(),
        deletedAt: null,
      });
    }
    try {
      await persist();
      renderVault();
      showScreen("screen-vault");
      toast("Salvo", "ok");
    } catch (ex) {
      toast("Erro ao salvar: " + ex.message, "err");
    }
  });

  $("item-delete").addEventListener("click", async () => {
    const id = $("item-id").value;
    if (!id) return;
    const item = state.vault.items.find((i) => i.id === id);
    if (!item) return;
    if (!confirm(`Excluir “${item.title}”? Isso não dá pra desfazer.`)) return;
    item.deletedAt = nowTs(); // tombstone (preparado para sincronização futura)
    try {
      await persist();
      renderVault();
      showScreen("screen-vault");
      toast("Excluído", "ok");
    } catch (ex) {
      toast("Erro ao excluir: " + ex.message, "err");
    }
  });

  $("btn-generate").addEventListener("click", openGenerator);
}

/* ==================================================================
   Gerador de senhas (bottom sheet)
   ================================================================== */
function openGenerator() {
  const opts = { length: 20, lower: true, upper: true, digits: true, symbols: true };

  const sheet = buildSheet("Gerar senha forte", `
    <div class="gen-preview" id="gen-preview"></div>
    <label class="gen-len">
      <span>Tamanho: <strong id="gen-len-val">${opts.length}</strong></span>
      <input id="gen-len" type="range" min="8" max="40" value="${opts.length}" />
    </label>
    <div class="gen-toggles">
      <label class="chip"><input type="checkbox" id="gen-upper" checked> ABC</label>
      <label class="chip"><input type="checkbox" id="gen-digits" checked> 123</label>
      <label class="chip"><input type="checkbox" id="gen-symbols" checked> #@!</label>
    </div>
    <div class="gen-actions">
      <button type="button" class="btn btn-ghost" id="gen-again" style="margin:0;flex:1">🎲 De novo</button>
      <button type="button" class="btn btn-primary" id="gen-use" style="flex:1">Usar esta</button>
    </div>
  `);

  const preview = sheet.querySelector("#gen-preview");
  const lenInput = sheet.querySelector("#gen-len");
  const lenVal = sheet.querySelector("#gen-len-val");

  function regen() {
    opts.length = +lenInput.value;
    opts.upper = sheet.querySelector("#gen-upper").checked;
    opts.digits = sheet.querySelector("#gen-digits").checked;
    opts.symbols = sheet.querySelector("#gen-symbols").checked;
    lenVal.textContent = opts.length;
    preview.textContent = generatePassword(opts);
  }
  regen();

  lenInput.addEventListener("input", regen);
  for (const cb of sheet.querySelectorAll(".gen-toggles input")) cb.addEventListener("change", regen);
  sheet.querySelector("#gen-again").addEventListener("click", regen);
  sheet.querySelector("#gen-use").addEventListener("click", () => {
    $("item-password").value = preview.textContent;
    $("item-password").type = "text";
    closeSheet();
    toast("Senha gerada aplicada", "ok");
  });
}

/* ==================================================================
   Bottom sheet genérico
   ================================================================== */
let sheetOverlay = null;
function buildSheet(title, innerHTML) {
  closeSheet();
  sheetOverlay = document.createElement("div");
  sheetOverlay.className = "sheet-overlay";
  sheetOverlay.innerHTML = `
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="sheet-handle"></div>
      <h2 class="sheet-title">${title}</h2>
      <div class="sheet-body"></div>
    </div>`;
  sheetOverlay.querySelector(".sheet-body").innerHTML = innerHTML;
  sheetOverlay.addEventListener("click", (e) => { if (e.target === sheetOverlay) closeSheet(); });
  document.body.appendChild(sheetOverlay);
  requestAnimationFrame(() => sheetOverlay.classList.add("show"));
  return sheetOverlay.querySelector(".sheet-body");
}
function closeSheet() {
  if (sheetOverlay) { sheetOverlay.remove(); sheetOverlay = null; }
}

/* ==================================================================
   Configurações
   ================================================================== */
function wireSettings() {
  $("btn-settings").addEventListener("click", () => {
    $("autolock-select").value = String(state.autolockMs);
    renderSyncSettings();
    showScreen("screen-settings");
  });
  $("settings-back").addEventListener("click", () => showScreen("screen-vault"));
  $("btn-lock").addEventListener("click", lock);

  $("autolock-select").addEventListener("change", (e) => {
    state.autolockMs = +e.target.value;
    const prefs = store.loadPrefs();
    prefs.autolockMs = state.autolockMs;
    store.savePrefs(prefs);
    resetAutolock();
    toast("Preferência salva", "ok");
  });

  // ----- exportar backup -----
  $("btn-export").addEventListener("click", () => {
    try {
      const blob = store.exportBackupBlob();
      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = store.suggestedBackupName(stamp);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast("Backup exportado (continua criptografado)", "ok");
    } catch (ex) {
      toast(ex.message, "err");
    }
  });

  // ----- importar backup -----
  $("btn-import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const env = store.parseBackup(text);
      if (!confirm("Importar este backup vai SUBSTITUIR o cofre atual deste aparelho. Você vai precisar da senha-mestra desse backup. Continuar?")) return;
      store.saveEnvelope(env);
      toast("Backup importado. Desbloqueie com a senha dele.", "ok");
      lock();
    } catch (ex) {
      toast(ex.message, "err");
    }
  });

  // ----- trocar senha-mestra -----
  $("btn-change-master").addEventListener("click", openChangeMaster);
}

function openChangeMaster() {
  const body = buildSheet("Trocar senha-mestra", `
    <label class="field"><span>Senha-mestra atual</span>
      <input id="cm-old" type="password" autocomplete="current-password" /></label>
    <label class="field"><span>Nova senha-mestra</span>
      <input id="cm-new" type="password" autocomplete="new-password" /></label>
    <label class="field"><span>Confirme a nova senha</span>
      <input id="cm-new2" type="password" autocomplete="new-password" /></label>
    <p class="error" id="cm-err"></p>
    <button type="button" class="btn btn-primary btn-block" id="cm-save">Trocar senha</button>
  `);
  body.querySelector("#cm-save").addEventListener("click", async () => {
    const err = body.querySelector("#cm-err");
    err.textContent = "";
    const oldp = body.querySelector("#cm-old").value;
    const np = body.querySelector("#cm-new").value;
    const np2 = body.querySelector("#cm-new2").value;

    // valida a senha atual reabrindo o envelope
    try {
      await openVault(oldp, state.envelope);
    } catch {
      err.textContent = "Senha atual incorreta."; return;
    }
    if (np.length < 8) { err.textContent = "A nova senha precisa de ao menos 8 caracteres."; return; }
    if (np !== np2) { err.textContent = "A confirmação não coincide."; return; }

    try {
      const env = await sealVault(np, state.vault);
      env.updatedAt = nowTs();
      store.saveEnvelope(env);
      const opened = await openVault(np, env);
      state.key = opened.key;
      state.envelope = env;
      closeSheet();
      toast("Senha-mestra trocada", "ok");
    } catch (ex) {
      err.textContent = "Erro: " + ex.message;
    }
  });
}

/* ==================================================================
   Ações globais: mostrar/copiar, atividade, ciclo de vida
   ================================================================== */
function wireGlobal() {
  // botões de "mostrar senha" e "copiar" que apontam para um input por id
  document.addEventListener("click", (e) => {
    const rev = e.target.closest("[data-reveal]");
    if (rev) {
      const inp = $(rev.dataset.reveal);
      if (inp) inp.type = inp.type === "password" ? "text" : "password";
      return;
    }
    const cp = e.target.closest("[data-copy]");
    if (cp) {
      const inp = $(cp.dataset.copy);
      if (inp) copyText(inp.value, { sensitive: cp.dataset.copy.includes("password"), label: "Copiado" });
    }
  });

  // atividade reinicia o cronômetro de bloqueio
  document.addEventListener("pointerdown", resetAutolock, { passive: true });
  document.addEventListener("keydown", resetAutolock);

  // bloqueia ao voltar de segundo plano se passou do tempo
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      hiddenAt = nowTs();
    } else {
      if (state.key && state.autolockMs > 0 && hiddenAt && nowTs() - hiddenAt > state.autolockMs) {
        lock();
      } else {
        resetAutolock();
      }
      hiddenAt = null;
    }
  });

  // busca
  $("search").addEventListener("input", renderVault);
  $("btn-add").addEventListener("click", () => openItem(null));

  // ESC fecha sheets
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
}

/* ==================================================================
   Sincronização na nuvem (criptografia ponta-a-ponta)
   ================================================================== */
let syncing = false;
let syncPushTimer = null;

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

// carga cifrada de um item (tudo, menos os metadados de sincronização)
function itemPayload(i) {
  return {
    title: i.title || "", username: i.username || "", password: i.password || "",
    url: i.url || "", notes: i.notes || "", favorite: !!i.favorite,
    createdAt: i.createdAt || nowTs(),
  };
}

async function encryptItemRow(userId, i) {
  const e = i.deletedAt ? { iv: "", ct: "" } : await encryptJSON(state.key, itemPayload(i));
  return { user_id: userId, id: i.id, iv: e.iv, ct: e.ct, updated_at: i.updatedAt || nowTs(), deleted: !!i.deletedAt };
}

function scheduleSyncPush() {
  if (!sync.isEnabled() || !state.key) return;
  clearTimeout(syncPushTimer);
  syncPushTimer = setTimeout(() => syncNow({ silent: true }).catch(() => {}), 600);
}

// Baixa da nuvem, mescla item a item (o mais recente vence, com tombstones) e envia.
async function syncNow({ silent = false } = {}) {
  if (!sync.isEnabled() || !state.key || syncing) return;
  syncing = true;
  updateSyncBadge(true);
  try {
    const token = await sync.ensureToken();
    const session = sync.loadSession();
    const userId = session.user_id;

    // primeiro envio a partir deste aparelho: publica os metadados (salt/verificador)
    const meta = await sync.pullMeta(token);
    if (!meta) {
      const verifier = await encryptJSON(state.key, { v: "cofre-ok" });
      await sync.pushMeta(token, {
        user_id: userId, salt: state.envelope.salt, iterations: state.envelope.iterations,
        kdf: state.envelope.kdf, verifier_iv: verifier.iv, verifier_ct: verifier.ct, updated_at: nowTs(),
      });
    }

    // baixa e mescla
    const remote = await sync.pullItems(token);
    const remoteById = new Map(remote.map((r) => [r.id, r]));
    let changed = false;

    for (const r of remote) {
      const local = state.vault.items.find((i) => i.id === r.id);
      if (local && (local.updatedAt || 0) >= r.updated_at) continue; // local igual/mais novo
      let payload = {};
      if (!r.deleted) {
        try { payload = await decryptJSON(state.key, { iv: r.iv, ct: r.ct }); }
        catch { continue; } // cifrado com outra chave — ignora
      }
      const merged = {
        id: r.id, favorite: false, notes: "", url: "", username: "", password: "", title: "",
        createdAt: r.updated_at, ...payload,
        updatedAt: r.updated_at, deletedAt: r.deleted ? r.updated_at : null,
      };
      const idx = state.vault.items.findIndex((i) => i.id === r.id);
      if (idx >= 0) state.vault.items[idx] = merged; else state.vault.items.push(merged);
      changed = true;
    }

    // envia locais mais novos ou ausentes na nuvem
    const toPush = [];
    for (const i of state.vault.items) {
      const r = remoteById.get(i.id);
      if (!r || (i.updatedAt || 0) > r.updated_at) toPush.push(await encryptItemRow(userId, i));
    }
    if (toPush.length) await sync.pushItems(token, toPush);

    if (changed) { renderVault(); await persistNoSync(); }

    const s = sync.loadSession();
    if (s) { s.lastSync = nowTs(); sync.saveSession(s); }
    if (!silent) toast(`Sincronizado ✓ (${remote.length} na nuvem)`, "ok");
  } catch (e) {
    if (!silent) toast("Erro ao sincronizar: " + e.message, "err");
    else console.warn("sync silencioso:", e.message);
  } finally {
    syncing = false;
    updateSyncBadge(false);
    renderSyncSettings();
  }
}

function updateSyncBadge(active) {
  const b = document.getElementById("sync-live-badge");
  if (b) b.innerHTML = active ? '<span class="sync-spin">↻</span> sincronizando…' : "";
}

function renderSyncSettings() {
  const el = document.getElementById("sync-body");
  if (!el) return;
  if (!sync.isEnabled()) {
    el.innerHTML = `
      <div class="sync-status"><div class="sync-badge off">○ Desativada — cofre só neste aparelho.</div></div>
      <button id="sync-enable" class="settings-row"><span>Ativar sincronização</span><span class="chev">›</span></button>`;
    el.querySelector("#sync-enable").addEventListener("click", openEnableSync);
  } else {
    const s = sync.loadSession() || {};
    const when = s.lastSync ? "Última vez: " + new Date(s.lastSync).toLocaleString("pt-BR") : "Ainda não sincronizado";
    el.innerHTML = `
      <div class="sync-status">
        <div class="sync-badge on">● Ativada <span id="sync-live-badge"></span></div>
        <div class="sync-email">${esc(s.email)}</div>
        <div class="sync-when">${esc(when)}</div>
      </div>
      <button id="sync-now" class="settings-row"><span>Sincronizar agora</span><span class="chev">↻</span></button>
      <button id="sync-off" class="settings-row"><span>Desativar neste aparelho</span><span class="chev">›</span></button>`;
    el.querySelector("#sync-now").addEventListener("click", () => syncNow({ silent: false }));
    el.querySelector("#sync-off").addEventListener("click", disableSync);
  }
}

function openEnableSync() {
  const body = buildSheet("Ativar sincronização", `
    <p class="muted" style="margin-top:-6px">Escolha um e-mail e confirme sua senha-mestra. Use os <strong>mesmos</strong> nos outros aparelhos para ver as mesmas senhas.</p>
    <label class="field"><span>E-mail</span>
      <input id="sy-email" type="email" inputmode="email" autocapitalize="none" placeholder="voce@email.com" /></label>
    <label class="field"><span>Sua senha-mestra</span>
      <input id="sy-pass" type="password" autocomplete="current-password" placeholder="a mesma que abre o cofre" /></label>
    <p class="error" id="sy-err"></p>
    <button type="button" class="btn btn-primary btn-block" id="sy-go">Ativar</button>
  `);
  const emailInput = body.querySelector("#sy-email");
  const sess = sync.loadSession();
  emailInput.value = (sess && sess.email) || "";
  body.querySelector("#sy-go").addEventListener("click", async () => {
    const err = body.querySelector("#sy-err");
    err.textContent = "";
    const email = emailInput.value.trim();
    const pass = body.querySelector("#sy-pass").value;
    if (!/.+@.+\..+/.test(email)) { err.textContent = "Digite um e-mail válido."; return; }
    if (!pass) { err.textContent = "Digite sua senha-mestra."; return; }
    try { await openVault(pass, state.envelope); }
    catch { err.textContent = "Essa não é a senha-mestra deste cofre."; return; }
    const go = body.querySelector("#sy-go");
    go.disabled = true; go.textContent = "Ativando…";
    try {
      const { session } = await sync.signInOrUp(email, pass);
      sync.saveSession(session);
      closeSheet();
      toast("Sincronização ativada", "ok");
      renderSyncSettings();
      await syncNow({ silent: false });
    } catch (e) {
      go.disabled = false; go.textContent = "Ativar";
      err.textContent = e.message;
    }
  });
}

function disableSync() {
  if (!confirm("Desativar a sincronização neste aparelho? As senhas continuam aqui e na nuvem — só param de sincronizar aqui.")) return;
  sync.clearSession();
  renderSyncSettings();
  toast("Sincronização desativada neste aparelho", "ok");
}

// Recuperar um cofre existente da nuvem (aparelho novo, sem cofre local)
function openRestore() {
  const body = buildSheet("Recuperar cofre da nuvem", `
    <p class="muted" style="margin-top:-6px">Entre com o e-mail e a senha-mestra que você usou para ativar a sincronização no outro aparelho.</p>
    <label class="field"><span>E-mail</span>
      <input id="rs-email" type="email" inputmode="email" autocapitalize="none" placeholder="voce@email.com" /></label>
    <label class="field"><span>Senha-mestra</span>
      <input id="rs-pass" type="password" autocomplete="current-password" placeholder="sua senha-mestra" /></label>
    <p class="error" id="rs-err"></p>
    <button type="button" class="btn btn-primary btn-block" id="rs-go">Recuperar</button>
  `);
  body.querySelector("#rs-go").addEventListener("click", async () => {
    const err = body.querySelector("#rs-err");
    err.textContent = "";
    const email = body.querySelector("#rs-email").value.trim();
    const pass = body.querySelector("#rs-pass").value;
    if (!/.+@.+\..+/.test(email)) { err.textContent = "Digite um e-mail válido."; return; }
    if (!pass) { err.textContent = "Digite a senha-mestra."; return; }
    const go = body.querySelector("#rs-go");
    go.disabled = true; go.textContent = "Recuperando…";
    try {
      await restoreFromCloud(email, pass);
      closeSheet();
      enterVault();
      toast("Cofre recuperado! 🎉", "ok");
    } catch (e) {
      go.disabled = false; go.textContent = "Recuperar";
      err.textContent = e.message;
    }
  });
}

async function restoreFromCloud(email, masterPassword) {
  const { session } = await sync.signInOrUp(email, masterPassword);
  sync.saveSession(session);
  const token = session.access_token;

  const meta = await sync.pullMeta(token);
  if (!meta) throw new Error("Não há cofre na nuvem para esta conta. Se é seu primeiro cofre, use “Criar cofre”.");

  const key = await deriveKey(masterPassword, b64ToBytes(meta.salt), meta.iterations);
  try {
    const v = await decryptJSON(key, { iv: meta.verifier_iv, ct: meta.verifier_ct });
    if (!v || v.v !== "cofre-ok") throw new Error("x");
  } catch { throw new Error("Senha-mestra incorreta para este cofre."); }

  const rows = await sync.pullItems(token);
  const items = [];
  for (const r of rows) {
    if (r.deleted) continue;
    try {
      const p = await decryptJSON(key, { iv: r.iv, ct: r.ct });
      items.push({ id: r.id, ...p, updatedAt: r.updated_at, deletedAt: null });
    } catch { /* item ilegível — ignora */ }
  }

  const vault = { items };
  const { iv, ct } = await encryptJSON(key, vault);
  const envelope = {
    format: "meu-cofre", version: 1, kdf: meta.kdf, iterations: meta.iterations,
    salt: meta.salt, iv, ct, updatedAt: nowTs(),
  };
  store.saveEnvelope(envelope);
  state.key = key; state.vault = vault; state.envelope = envelope;
}

function wireSyncUI() {
  const r = $("setup-restore");
  if (r) r.addEventListener("click", openRestore);
}

/* ==================================================================
   Inicialização
   ================================================================== */
function init() {
  const prefs = store.loadPrefs();
  if (typeof prefs.autolockMs === "number") state.autolockMs = prefs.autolockMs;

  wireSetup();
  wireUnlock();
  wireItem();
  wireSettings();
  wireGlobal();
  wireSyncUI();

  if (store.hasVault()) {
    showScreen("screen-unlock");
    setTimeout(() => $("unlock-pass").focus(), 60);
  } else {
    showScreen("screen-setup");
  }

  // Service worker (funciona offline). Ignora erro em file:// ou sem suporte.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("service-worker.js").catch(() => {});
  }
}

init();
