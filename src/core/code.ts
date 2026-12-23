// Crockford alfabesi: I, L, O, U yok; elle yazarken karışmaz.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 12; // 60 bit

const formatCode = (raw: string) => raw.match(/.{4}/g)!.join('-');

export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(LENGTH));
  return formatCode(Array.from(bytes, (b) => ALPHABET[b & 31]).join(''));
}

/** Yazılan kodu veya yapıştırılan bağlantıyı düzgün koda çevirir; geçersizse null. */
export function parseCode(input: string): string | null {
  const text = input.includes('#k=') ? input.split('#k=')[1]! : input;
  const raw = text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[ILİ]/g, '1');
  return raw.length === LENGTH && [...raw].every((c) => ALPHABET.includes(c)) ? formatCode(raw) : null;
}

export interface Secret {
  /** Aktarıcıda iki tarafın buluştuğu ad. Koda geri çevrilemez. */
  topic: string;
  key: CryptoKey;
}

/** Koddan buluşma adını ve şifreleme anahtarını türetir. Tahmin denemesin diye kasıtlı olarak yavaştır. */
export async function deriveSecret(code: string): Promise<Secret> {
  const encoder = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('farkal/v1'), iterations: 600_000 },
      base,
      512,
    ),
  );
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { key, topic: toHex(bits.slice(32)) };
}

export async function seal(key: CryptoKey, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value)));
  const out = new Uint8Array(12 + data.byteLength);
  out.set(iv);
  out.set(new Uint8Array(data), 12);
  return toBase64(out);
}

export async function unseal(key: CryptoKey, text: string): Promise<unknown> {
  const bytes = fromBase64(text);
  const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  return JSON.parse(new TextDecoder().decode(data));
}

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export const toBase64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));

export const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
