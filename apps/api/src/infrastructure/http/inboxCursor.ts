import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const VERSION = 'v1.';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const PAYLOAD_BYTES = 16;
const TOKEN_BYTES = NONCE_BYTES + TAG_BYTES + PAYLOAD_BYTES;
const TTL_MS = 24 * 60 * 60 * 1000;

/** Une clé dédiée à la boîte de réception, dérivée du secret de l'API. */
export function createInboxCursor(secret: string) {
  const key = createHmac('sha256', secret).update('stride-quest:inbox-cursor:v1').digest();

  return {
    encode(playerId: string, position: string): string {
      const payload = Buffer.alloc(PAYLOAD_BYTES);
      payload.writeBigInt64BE(BigInt(position), 0);
      payload.writeBigInt64BE(BigInt(Date.now() + TTL_MS), 8);

      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(playerId));
      const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
      return VERSION + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
    },

    decode(playerId: string, cursor: string): string | null {
      if (!cursor.startsWith(VERSION)) return null;
      const encoded = cursor.slice(VERSION.length);
      const token = Buffer.from(encoded, 'base64url');
      if (token.length !== TOKEN_BYTES || token.toString('base64url') !== encoded) return null;

      const nonce = token.subarray(0, NONCE_BYTES);
      const tag = token.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
      const encrypted = token.subarray(NONCE_BYTES + TAG_BYTES);
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(playerId));
        decipher.setAuthTag(tag);
        const payload = Buffer.concat([decipher.update(encrypted), decipher.final()]);
        if (payload.readBigInt64BE(8) <= BigInt(Date.now())) return null;
        return payload.readBigInt64BE(0).toString();
      } catch {
        return null;
      }
    },
  };
}
