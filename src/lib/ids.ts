// Room codes skip look-alike characters (0/O, 1/I/L) so they are easy to type.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function pick(alphabet: string, len: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

export const randomCode = (len = 6) => pick(CODE_ALPHABET, len);
export const randomId = (len = 12) => pick(ID_ALPHABET, len);

/** A short numeric password that is easy to say out loud in a room. */
export const randomPassword = () => pick('0123456789', 4);

export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, '');
}

export function formatCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

export const isValidCode = (code: string) => /^[0-9A-Z]{6}$/.test(code);
