/* ===================================================================
   generator.js — gerador de senhas fortes + medidor de força
   Usa crypto.getRandomValues (aleatoriedade segura), sem viés de módulo.
   =================================================================== */

const SETS = {
  lower: "abcdefghijkmnpqrstuvwxyz",     // sem l
  upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",     // sem I, O
  digits: "23456789",                    // sem 0, 1
  symbols: "!@#$%&*?-_+=",
};

/** Escolhe um índice aleatório em [0, max) sem viés (rejection sampling). */
function secureIndex(max) {
  const limit = Math.floor(0xffffffff / max) * max;
  const buf = new Uint32Array(1);
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return x % max;
}

/**
 * Gera uma senha.
 * @param {object} o
 * @param {number} o.length
 * @param {boolean} o.lower @param {boolean} o.upper
 * @param {boolean} o.digits @param {boolean} o.symbols
 */
export function generatePassword(o = {}) {
  const opts = { length: 20, lower: true, upper: true, digits: true, symbols: true, ...o };
  let pool = "";
  const required = [];
  for (const k of ["lower", "upper", "digits", "symbols"]) {
    if (opts[k]) { pool += SETS[k]; required.push(SETS[k]); }
  }
  if (!pool) { pool = SETS.lower; required.push(SETS.lower); }

  const len = Math.max(4, Math.min(128, opts.length | 0));
  const chars = [];

  // garante pelo menos um de cada conjunto selecionado
  for (const set of required) chars.push(set[secureIndex(set.length)]);
  while (chars.length < len) chars.push(pool[secureIndex(pool.length)]);

  // embaralha (Fisher-Yates seguro) para não deixar os "obrigatórios" no início
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/**
 * Estima a força de uma senha (0..4) por entropia aproximada.
 * Leve e sem dependências — bom o bastante para orientar o usuário.
 */
export function estimateStrength(pw) {
  if (!pw) return { score: 0, label: "" };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 24;
  const bits = pw.length * Math.log2(pool || 1);

  // penaliza repetições e sequências óbvias
  const penalty = /(.)\1\1/.test(pw) || /(1234|abcd|qwer|0000|senha|password)/i.test(pw) ? 12 : 0;
  const eff = Math.max(0, bits - penalty);

  let score, label;
  if (eff < 40)      { score = 1; label = "Fraca"; }
  else if (eff < 60) { score = 2; label = "Razoável"; }
  else if (eff < 90) { score = 3; label = "Forte"; }
  else               { score = 4; label = "Excelente"; }
  return { score, label, bits: Math.round(eff) };
}
