/* ===================================================================
   store.js (extensão) — armazenamento e integrações com o navegador
   -------------------------------------------------------------------
   - Como EXTENSÃO: usa chrome.storage.local (envelope cifrado + sessão
     de sync), chrome.storage.session (chave desbloqueada, só memória),
     chrome.tabs (site atual) e chrome.scripting (preencher).
   - Como PÁGINA COMUM (modo de teste): cai para localStorage/
     sessionStorage e um site simulado via ?taburl=…, sem preencher.
   =================================================================== */

const isExt = typeof chrome !== "undefined" && !!(chrome.storage && chrome.storage.local);
export const IS_EXTENSION = isExt;

/* ---------- storage persistente (envelope cifrado, sessão de sync) ---------- */
export async function get(key) {
  if (isExt) {
    const o = await chrome.storage.local.get(key);
    return o[key] ?? null;
  }
  try { return JSON.parse(localStorage.getItem("ext." + key)); } catch { return null; }
}

export async function set(key, value) {
  if (isExt) return chrome.storage.local.set({ [key]: value });
  localStorage.setItem("ext." + key, JSON.stringify(value));
}

export async function del(key) {
  if (isExt) return chrome.storage.local.remove(key);
  localStorage.removeItem("ext." + key);
}

/* ---------- storage de sessão (chave desbloqueada; nunca vai a disco) ---------- */
export async function sget(key) {
  if (isExt && chrome.storage.session) {
    const o = await chrome.storage.session.get(key);
    return o[key] ?? null;
  }
  try { return JSON.parse(sessionStorage.getItem("ext." + key)); } catch { return null; }
}

export async function sset(key, value) {
  if (isExt && chrome.storage.session) return chrome.storage.session.set({ [key]: value });
  sessionStorage.setItem("ext." + key, JSON.stringify(value));
}

export async function sdel(key) {
  if (isExt && chrome.storage.session) return chrome.storage.session.remove(key);
  sessionStorage.removeItem("ext." + key);
}

/* ---------- aba atual ---------- */
export async function getActiveTab() {
  if (isExt) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab || null;
  }
  const url = new URLSearchParams(location.search).get("taburl");
  return url ? { id: -1, url } : null;
}

/* ---------- preencher usuário/senha na página ---------- */
// Esta função roda DENTRO da página do site (injetada pelo Chrome).
function fillInPage(username, password) {
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const setValue = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(proto.prototype, "value").set;
    setter.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const pwFields = [...document.querySelectorAll('input[type="password"]')].filter(visible);
  const pw = pwFields[0] || null;

  let user = null;
  const userSel = 'input[type="email"], input[autocomplete="username"], input[type="text"], input[type="tel"], input:not([type])';
  if (pw && pw.form) {
    const inputs = [...pw.form.querySelectorAll(userSel)].filter(visible);
    user = inputs.filter((i) => i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || inputs[0] || null;
  }
  if (!user) {
    const inputs = [...document.querySelectorAll(userSel)].filter(visible);
    user = inputs[0] || null;
  }

  let did = [];
  if (user && username) { setValue(user, username); did.push("usuário"); }
  if (pw && password) { setValue(pw, password); pw.focus(); did.push("senha"); }
  return did.length ? "ok:" + did.join("+") : "nada";
}

/**
 * Preenche credenciais na aba ativa.
 * @returns {Promise<string>} "ok:usuário+senha" | "nada" | "erro:<msg>"
 */
export async function fillActiveTab(tabId, username, password) {
  if (!isExt) return "erro:fora da extensão (modo teste)";
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: fillInPage,
      args: [username || "", password || ""],
    });
    return (results && results[0] && results[0].result) || "nada";
  } catch (e) {
    return "erro:" + (e.message || "não deu para acessar esta página");
  }
}
