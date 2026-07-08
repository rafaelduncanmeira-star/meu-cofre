/* ===================================================================
   sync.js (extensão) — mesmo backend do app Meu Cofre
   O servidor só guarda texto cifrado; a "senha" de login é derivada
   (deriveAuthHash) e não decifra nada.
   =================================================================== */

import { deriveAuthHash } from "./crypto.js";
import * as store from "./store.js";

export const SUPABASE_URL = "https://ogwepzrwmywnubfgndpn.supabase.co";
export const SUPABASE_ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9nd2VwenJ3bXl3bnViZmduZHBuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkwNDMyMjIsImV4cCI6MjA5NDYxOTIyMn0.5jXtBs-SSoDjoI5Cg06nF4czgNv-dFDkpgVLMxhqwHk";

const SESSION_KEY = "session";

async function api(method, path, { token, body, prefer } = {}) {
  const headers = { apikey: SUPABASE_ANON, "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (prefer) headers.Prefer = prefer;
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, {
      method, headers, body: body != null ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Sem conexão com a internet.");
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg = (data && (data.msg || data.message || data.error_description || data.error)) || "Erro " + res.status;
    throw new Error(typeof msg === "string" ? msg : "Erro " + res.status);
  }
  return data;
}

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

export const loadSession = () => store.get(SESSION_KEY);
export const saveSession = (s) => store.set(SESSION_KEY, s);
export const clearSession = () => store.del(SESSION_KEY);

export async function signIn(email, masterPassword) {
  email = String(email).trim().toLowerCase();
  const password = await deriveAuthHash(masterPassword, email);
  const r = await api("POST", "/auth/v1/token?grant_type=password", { body: { email, password } });
  const s = sessionFromAuth(r);
  await saveSession(s);
  return s;
}

export async function ensureToken() {
  const s = await loadSession();
  if (!s || !s.refresh_token) throw new Error("Extensão não conectada.");
  if (Date.now() < s.expires_at && s.access_token) return s.access_token;
  const r = await api("POST", "/auth/v1/token?grant_type=refresh_token", {
    body: { refresh_token: s.refresh_token },
  });
  const ns = sessionFromAuth(r, s);
  await saveSession(ns);
  return ns.access_token;
}

export const pullMeta = async (token) =>
  ((await api("GET", "/rest/v1/cofre_meta?select=*", { token })) || [])[0] || null;

export const pullItems = (token) =>
  api("GET", "/rest/v1/cofre_items?select=*", { token });
