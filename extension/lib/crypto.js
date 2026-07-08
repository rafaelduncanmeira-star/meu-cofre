/* ===================================================================
   crypto.js (extensão) — mesma criptografia do app Meu Cofre
   PBKDF2-SHA256 (600k) -> AES-GCM 256. Diferença: aqui a chave pode
   ser exportada em bytes para viver na memória da sessão do Chrome
   (chrome.storage.session), que NUNCA é gravada em disco e some ao
   fechar o navegador — assim você não redigita a senha-mestra a cada
   clique no ícone.
   =================================================================== */

const subtle = globalThis.crypto.subtle;

export const KDF = {
  name: "PBKDF2-SHA256",
  iterations: 600_000,
  ivBytes: 12,
};

const enc = new TextEncoder();
const dec = new TextDecoder();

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

/* ---------- derivações ---------- */
export async function deriveKeyRaw(masterPassword, saltBytes, iterations = KDF.iterations) {
  const baseKey = await subtle.importKey(
    "raw", enc.encode(masterPassword), { name: "PBKDF2" }, false, ["deriveBits"]
  );
  const bits = await subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" }, baseKey, 256
  );
  return new Uint8Array(bits);
}

export async function importVaultKey(rawBytes) {
  return subtle.importKey("raw", rawBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** Chave de login enviada ao Supabase (não decifra o cofre). Igual ao app. */
export async function deriveAuthHash(masterPassword, email, iterations = KDF.iterations) {
  const salt = enc.encode("cofre-auth-v1|" + String(email).trim().toLowerCase());
  const bits = await deriveKeyRaw(masterPassword, salt, iterations);
  return bytesToB64(bits);
}

/* ---------- cifrar / decifrar ---------- */
export async function encryptJSON(key, obj) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(KDF.ivBytes));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj)));
  return { iv: bytesToB64(iv), ct: bytesToB64(ct) };
}

export async function decryptJSON(key, { iv, ct }) {
  const plain = await subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(iv) }, key, b64ToBytes(ct)
  );
  return JSON.parse(dec.decode(plain));
}
