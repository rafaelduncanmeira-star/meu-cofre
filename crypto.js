/* ===================================================================
   crypto.js — criptografia do cofre
   -------------------------------------------------------------------
   Modelo de segurança:
   - A senha-mestra NUNCA é salva em lugar nenhum.
   - Dela derivamos uma chave AES-256 via PBKDF2-SHA256 (600k iterações).
   - O cofre inteiro é cifrado com AES-GCM (que também garante integridade:
     se a senha estiver errada, a decifragem falha em vez de devolver lixo).
   - Só guardamos: salt, iv e o texto cifrado. Nada reversível sem a senha.
   =================================================================== */

const subtle = globalThis.crypto?.subtle;
if (!subtle) {
  throw new Error("Este navegador não suporta Web Crypto (precisa de HTTPS ou localhost).");
}

export const KDF = {
  name: "PBKDF2-SHA256",
  iterations: 600_000, // recomendação OWASP para PBKDF2-HMAC-SHA256
  saltBytes: 16,
  ivBytes: 12,
};

const enc = new TextEncoder();
const dec = new TextDecoder();

/* ---------- utilidades base64 <-> bytes ---------- */
export function bytesToB64(bytes) {
  let bin = "";
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

export function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

/* ---------- derivação de chave a partir da senha-mestra ---------- */
export async function deriveKey(masterPassword, saltBytes, iterations = KDF.iterations) {
  const baseKey = await subtle.importKey(
    "raw",
    enc.encode(masterPassword),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,          // a chave não é exportável
    ["encrypt", "decrypt"]
  );
}

/* ---------- cifrar / decifrar um objeto JS ---------- */
export async function encryptJSON(key, obj) {
  const iv = randomBytes(KDF.ivBytes);
  const data = enc.encode(JSON.stringify(obj));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return { iv: bytesToB64(iv), ct: bytesToB64(ct) };
}

export async function decryptJSON(key, { iv, ct }) {
  const plain = await subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(iv) },
    key,
    b64ToBytes(ct)
  );
  return JSON.parse(dec.decode(plain));
}

/* ---------- derivação da "chave de login" (para o Supabase) ----------
   Derivada da senha-mestra + e-mail, com salt próprio. É o que o servidor
   recebe como "senha". Não decifra o cofre: para isso é preciso a chave de
   criptografia (outro salt). Mesmo desenho do Bitwarden. */
export async function deriveAuthHash(masterPassword, email, iterations = KDF.iterations) {
  const salt = enc.encode("cofre-auth-v1|" + String(email).trim().toLowerCase());
  const baseKey = await subtle.importKey(
    "raw", enc.encode(masterPassword), { name: "PBKDF2" }, false, ["deriveBits"]
  );
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" }, baseKey, 256
  );
  return bytesToB64(new Uint8Array(bits));
}

/* ---------- envelope completo do cofre (o que vai pro disco) ---------- */
/**
 * Monta o registro cifrado que será persistido.
 * @param {string} masterPassword
 * @param {object} vaultObj  conteúdo em texto claro { items: [...] }
 * @returns {Promise<object>} envelope pronto para salvar
 */
export async function sealVault(masterPassword, vaultObj) {
  const salt = randomBytes(KDF.saltBytes);
  const key = await deriveKey(masterPassword, salt, KDF.iterations);
  const { iv, ct } = await encryptJSON(key, vaultObj);
  return {
    format: "meu-cofre",
    version: 1,
    kdf: KDF.name,
    iterations: KDF.iterations,
    salt: bytesToB64(salt),
    iv,
    ct,
    updatedAt: null, // preenchido por quem chama (evita depender de relógio aqui)
  };
}

/**
 * Abre um envelope cifrado. Lança erro se a senha estiver errada.
 * Retorna { key, vault } — a chave fica em memória para regravar depois.
 */
export async function openVault(masterPassword, envelope) {
  const salt = b64ToBytes(envelope.salt);
  const iterations = envelope.iterations || KDF.iterations;
  const key = await deriveKey(masterPassword, salt, iterations);
  const vault = await decryptJSON(key, { iv: envelope.iv, ct: envelope.ct }); // lança se senha errada
  return { key, vault };
}

/**
 * Regrava o cofre reutilizando a MESMA chave/salt já em memória
 * (rápido: não roda PBKDF2 de novo). Use ao salvar alterações.
 */
export async function resealWithKey(key, envelope, vaultObj) {
  const { iv, ct } = await encryptJSON(key, vaultObj);
  return { ...envelope, iv, ct };
}
