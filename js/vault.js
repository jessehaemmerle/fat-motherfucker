// Tresor: Inhalte liegen nur verschlüsselt im Repo.
// Schlüssel: PBKDF2-HMAC-SHA-256 aus Benutzername und Passwort.
// Verschlüsselung: AES-256-GCM (erkennt falsche Zugangsdaten und Manipulation).
// Läuft im Browser und in Node (beide bieten WebCrypto als globalThis.crypto).

export const KDF_ITERATIONS = 600000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text) {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

// Benutzername: ohne Groß/Klein und Leerraum. Passwort: nur Rand-Leerraum weg,
// weil Handy-Tastaturen gern ein Leerzeichen anhängen.
function credentialBytes(user, pass) {
  const u = String(user ?? '').normalize('NFKC').trim().toLowerCase();
  const p = String(pass ?? '').normalize('NFKC').trim();
  return encoder.encode(`${u}\n${p}`);
}

export async function deriveKey(user, pass, salt, iterations = KDF_ITERATIONS) {
  const material = await crypto.subtle.importKey('raw', credentialBytes(user, pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64(salt), iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false, // nicht exportierbar: Der Schlüssel lässt sich speichern, aber nicht auslesen.
    ['encrypt', 'decrypt'],
  );
}

export async function encryptJson(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(value)));
  return { iv: toBase64(iv), ct: toBase64(ct) };
}

export async function decryptJson(key, box) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(box.iv) }, key, fromBase64(box.ct));
  return JSON.parse(decoder.decode(plain));
}

export async function sealContent(user, pass, content, iterations = KDF_ITERATIONS) {
  const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(user, pass, salt, iterations);
  const box = await encryptJson(key, content);
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: iterations, salt, ...box };
}

// Wirft, wenn Benutzername oder Passwort nicht stimmen.
export async function openContent(user, pass, sealed) {
  const key = await deriveKey(user, pass, sealed.salt, sealed.iter);
  return { key, content: await decryptJson(key, sealed) };
}
