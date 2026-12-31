import { constants, createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, privateDecrypt, publicEncrypt } from 'node:crypto';
import { invalid, ServiceError } from './storage.js';

type Options = Record<string, unknown>;
const RSA = 'RSA/None/OAEPWithSHA256AndMGF1Padding', AES = 'AES/CBC/PKCS5Padding';

function text(o: Options, name: string, fallback?: string): string {
  const v = o[name] ?? fallback;
  if (typeof v !== 'string' || v === '') throw invalid();
  return v;
}

/** @system.cipher: tekst jawny w UTF-8, szyfrogram i klucze w Base64. */
export function cipher(method: string, o: Options): { text: string } {
  const action = text(o, 'action'), source = text(o, 'text'), key = text(o, 'key');
  if (action !== 'encrypt' && action !== 'decrypt') throw invalid();
  const encrypt = action === 'encrypt', input = Buffer.from(source, encrypt ? 'utf8' : 'base64');
  let run: (() => Buffer);
  if (method === 'rsa') {
    if (text(o, 'transformation', RSA) !== RSA) throw invalid();
    const der = Buffer.from(key.replace(/-----[^-]+-----/g, ''), 'base64');
    const options = { padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
    run = encrypt ? () => publicEncrypt({ key: createPublicKey({ key: der, format: 'der', type: 'spki' }), ...options }, input)
      : () => privateDecrypt({ key: createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }), ...options }, input);
  } else {
    if (text(o, 'transformation', AES) !== AES) throw invalid();
    const secret = Buffer.from(key, 'base64');
    const offset = Number(o.ivOffset ?? 0), length = Number(o.ivLen ?? 16);
    const iv = Buffer.from(text(o, 'iv', key), 'base64').subarray(offset, offset + length);
    if (![16, 24, 32].includes(secret.length) || iv.length !== 16) throw invalid();
    const cipher = encrypt ? createCipheriv(`aes-${secret.length * 8}-cbc`, secret, iv) : createDecipheriv(`aes-${secret.length * 8}-cbc`, secret, iv);
    run = () => Buffer.concat([cipher.update(input), cipher.final()]);
  }
  try {
    return { text: run().toString(encrypt ? 'base64' : 'utf8') };
  } catch (e) {
    throw new ServiceError(200, `${method} ${action} failed: ${(e as Error).message}`);
  }
}
