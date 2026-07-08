/* ===================================================================
   sync.js — sincronização com o Supabase (criptografia ponta-a-ponta)
   -------------------------------------------------------------------
   O servidor guarda apenas texto cifrado. A "senha" enviada ao Supabase
   é a chave de login derivada (deriveAuthHash), que NÃO decifra o cofre.
   Comunicação por fetch direto (Auth GoTrue + PostgREST), sem SDK.
   =================================================================== */

import { deriveAuthHash } from "./crypto.js";

export const SUPABASE_URL = "https://ogwepzrwmywnubfgndpn.supabase.co";
export const SUPABASE_ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9nd2VwenJ3bXl3bnViZmduZHBuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwNDMyMjIsImV4cCI6MjA5NDYxOTIyMn0.5jXtBs-SSoDjoI5Cg06nF4czgNv-dFDkpgVLMxhqwHk";

const SESSION_KEY = "meucofre.session.v1";

/* ---------- HTTP ---------- */
async function api(method, path, { token, body, prefer } = {}) {
  const headers = { apikey: SUPABASE_ANON, "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (prefer) headers.Prefer = prefer;
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, {
      method,
      headers,
      body: body != null ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Sem conexão com a internet.");
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg =
      (data && (data.msg || data.message || data.error_description || data.error)) ||
      ("Erro " + res.status);
    const err = new Error(typeof msg === "string" ? msg : "Erro " + res.status);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ---------- sessão (tokens de login; não decifram nada) ---------- */
export function loadSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; }
}
export function saveSession(s) { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); }
export function clearSession() { localStorage.removeItem(SESSION_KEY); }
export function isEnabled() { return !!(loadSession() && loadSession().refresh_token); }

function sessionFromAuth(r, prev = {}) {
  return {
    access_token: r.access_token,
    refresh_token: r.refresh_token || prev.refresh_token,
    expires_at: Date.now() + (r.expires_in ? r.expires_in * 1000 : 3600_000) - 60_000,
    user_id: (r.user && r.user.id) || prev.user_id,
    email: (r.user && r.user.email) || prev.email || null,
    lastSync: prev.lastSync || null,
  };
}

/* ---------- autenticação ---------- */
/**
 * Entra na conta de sincronização; cria se ainda não existir.
 * A "senha" é derivada da senha-mestra + e-mail.
 * @returns {Promise<{session:object, created:boolean}>}
 */
export async function signInOrUp(email, masterPassword) {
  email = String(email).trim().toLowerCase();
  const password = await deriveAuthHash(masterPassword, email);

  // 1) tenta entrar
  try {
    const r = await api("POST", "/auth/v1/token?grant_type=password", {
      body: { email, password },
    });
    return { session: sessionFromAuth(r), created: false };
  } catch (signInErr) {
    // 2) não entrou — tenta criar a conta
    try {
      const r = await api("POST", "/auth/v1/signup", { body: { email, password } });
      if (r && r.access_token) return { session: sessionFromAuth(r), created: true };
      // conta criada mas sem sessão (confirmação de e-mail ligada): tenta entrar
      const r2 = await api("POST", "/auth/v1/token?grant_type=password", {
        body: { email, password },
      });
      return { session: sessionFromAuth(r2), created: true };
    } catch (signUpErr) {
      const already = /registered|already/i.test(signUpErr.message || "");
      if (already) {
        throw new Error("Este e-mail já tem um cofre, mas a senha-mestra não confere. Use a mesma senha-mestra do outro aparelho.");
      }
      throw signInErr;
    }
  }
}

export async function ensureToken() {
  const s = loadSession();
  if (!s || !s.refresh_token) throw new Error("Sincronização não está ativada.");
  if (Date.now() < s.expires_at && s.access_token) return s.access_token;
  const r = await api("POST", "/auth/v1/token?grant_type=refresh_token", {
    body: { refresh_token: s.refresh_token },
  });
  const ns = sessionFromAuth(r, s);
  saveSession(ns);
  return ns.access_token;
}

/* ---------- dados (metadados + itens cifrados) ---------- */
export async function pullMeta(token) {
  const rows = await api("GET", "/rest/v1/cofre_meta?select=*", { token });
  return (rows && rows[0]) || null;
}
export async function pushMeta(token, meta) {
  await api("POST", "/rest/v1/cofre_meta", {
    token, prefer: "resolution=merge-duplicates", body: meta,
  });
}
export async function pullItems(token) {
  return (await api("GET", "/rest/v1/cofre_items?select=*", { token })) || [];
}
export async function pushItems(token, rows) {
  if (!rows.length) return;
  await api("POST", "/rest/v1/cofre_items", {
    token, prefer: "resolution=merge-duplicates", body: rows,
  });
}
