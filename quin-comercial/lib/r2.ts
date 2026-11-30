import crypto from 'crypto';

/**
 * Subida a Cloudflare R2 por API S3, con firma SigV4 propia (sin dependencias
 * externas). Se usa para que las fotos NUEVAS de embudos y catálogos queden en
 * R2 (egress gratis) en vez de Supabase Storage. Si faltan variables de entorno,
 * `r2Configurado()` devuelve false y el que llama cae a Supabase (respaldo).
 *
 * Variables de entorno necesarias (en Vercel):
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_PUBLIC_BASE
 */
const ACCOUNT = process.env.R2_ACCOUNT_ID || '';
const BUCKET = process.env.R2_BUCKET || '';
const AKID = process.env.R2_ACCESS_KEY_ID || '';
const SECRET = process.env.R2_SECRET_ACCESS_KEY || '';
const PUBLIC_BASE = (process.env.R2_PUBLIC_BASE || '').replace(/\/+$/, '');
const HOST = ACCOUNT ? `${ACCOUNT}.r2.cloudflarestorage.com` : '';

export function r2Configurado(): boolean {
  return !!(ACCOUNT && BUCKET && AKID && SECRET && PUBLIC_BASE);
}

const sha256hex = (d: Buffer | string) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (key: Buffer | string, data: string) => crypto.createHmac('sha256', key).update(data).digest();

// Codifica cada segmento de la ruta (conserva las barras '/').
function encodeKey(key: string): string {
  return key
    .split('/')
    .map(seg => encodeURIComponent(seg).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()))
    .join('/');
}

/** Sube `body` a R2 en `ruta` y devuelve la URL pública. */
export async function subirR2(
  ruta: string,
  body: Buffer,
  contentType: string,
  cacheControl = 'public, max-age=31536000, immutable',
): Promise<string> {
  if (!r2Configurado()) throw new Error('R2 no está configurado (faltan variables de entorno).');

  const key = ruta.replace(/^\/+/, '');
  const canonicalUri = '/' + encodeKey(BUCKET) + '/' + encodeKey(key);

  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''); // YYYYMMDDTHHMMSSZ
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256hex(body);

  const headers: Record<string, string> = {
    'cache-control': cacheControl,
    'content-type': contentType,
    host: HOST,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const keysOrden = Object.keys(headers).sort();
  const signedHeaders = keysOrden.join(';');
  const canonicalHeaders = keysOrden.map(k => `${k}:${headers[k]}\n`).join('');

  const canonicalRequest = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n');

  const kSigning = hmac(hmac(hmac(hmac('AWS4' + SECRET, dateStamp), 'auto'), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${AKID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${HOST}${canonicalUri}`, {
    method: 'PUT',
    headers: {
      Authorization: authorization,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      'content-type': contentType,
      'cache-control': cacheControl,
    },
    body: new Uint8Array(body),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`R2 subida falló (${res.status}): ${txt.slice(0, 300)}`);
  }
  return `${PUBLIC_BASE}/${key}`;
}
