/* ===================================================================
   storage.js — persistência local do envelope cifrado
   -------------------------------------------------------------------
   Guardamos APENAS o envelope já criptografado (salt + iv + texto
   cifrado). O conteúdo em texto claro nunca toca o disco.
   Usa localStorage: simples, confiável e mais que suficiente para
   centenas de senhas. (A sincronização da Fase 2 vai empurrar este
   mesmo envelope para a nuvem.)
   =================================================================== */

const VAULT_KEY = "meucofre.vault.v1";
const PREFS_KEY = "meucofre.prefs.v1";

/* ---------- envelope do cofre ---------- */
export function hasVault() {
  return localStorage.getItem(VAULT_KEY) !== null;
}

export function loadEnvelope() {
  const raw = localStorage.getItem(VAULT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("O cofre salvo está corrompido.");
  }
}

export function saveEnvelope(envelope) {
  localStorage.setItem(VAULT_KEY, JSON.stringify(envelope));
}

export function deleteVault() {
  localStorage.removeItem(VAULT_KEY);
}

/* ---------- preferências (não sensíveis) ---------- */
export function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
  } catch {
    return {};
  }
}

export function savePrefs(prefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

/* ---------- exportar / importar backup ----------
   O backup é o próprio envelope cifrado — continua protegido pela
   senha-mestra mesmo fora do app. */
export function exportBackupBlob() {
  const env = loadEnvelope();
  if (!env) throw new Error("Não há cofre para exportar.");
  return new Blob([JSON.stringify(env, null, 2)], { type: "application/json" });
}

export function suggestedBackupName(dateStr) {
  return `meu-cofre-backup-${dateStr}.json`;
}

/** Valida que o arquivo importado parece um envelope válido. */
export function parseBackup(text) {
  let env;
  try {
    env = JSON.parse(text);
  } catch {
    throw new Error("Arquivo inválido: não é um backup do Meu Cofre.");
  }
  const ok = env && env.format === "meu-cofre" && env.salt && env.iv && env.ct;
  if (!ok) throw new Error("Arquivo inválido: não é um backup do Meu Cofre.");
  return env;
}
