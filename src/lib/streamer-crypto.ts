/**
 * Native Browser WebCrypto E2EE Module:
 *   - ECDH P-256 ephemeral keypair exchange
 *   - HKDF-SHA256 deriving distinct 256-bit AES-GCM & HMAC-SHA256 session keys
 *   - AES-256-GCM authenticated encryption + AAD binding
 *   - HMAC-SHA256 outer envelope MAC + SHA-256 payload digest verification
 */

const textEnc = new TextEncoder();
const textDec = new TextDecoder();
const HKDF_INFO = textEnc.encode("inexo-streamer-e2ee-v1");

export interface EncryptedEnvelope {
  v: number;
  alg: string;
  session_id: string;
  seq: number;
  iv: string;
  ct: string;
  hmac_sha256: string;
  payload_sha256: string;
  plaintext_bytes?: number;
  ciphertext_bytes?: number;
}

export interface StreamerCryptoKeys {
  aesKey: CryptoKey;
  hmacKey: CryptoKey;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const buf = typeof data === "string" ? textEnc.encode(data) : data;
  const hash = await crypto.subtle.digest("SHA-256", buf as BufferSource);
  return toHex(new Uint8Array(hash));
}

export async function generateBrowserEcdhKeypair(): Promise<{
  keyPair: CryptoKeyPair;
  pubSpkiB64: string;
  clientSaltB64: string;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"],
  );
  const spki = await crypto.subtle.exportKey("spki", keyPair.publicKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return {
    keyPair,
    pubSpkiB64: bytesToBase64(new Uint8Array(spki)),
    clientSaltB64: bytesToBase64(salt),
  };
}

export async function deriveSessionKeys(
  browserPrivateKey: CryptoKey,
  serverPubSpkiB64: string,
  clientSaltB64: string,
  serverSaltB64: string,
): Promise<StreamerCryptoKeys> {
  const serverSpkiBytes = base64ToBytes(serverPubSpkiB64);
  const serverPubKey = await crypto.subtle.importKey(
    "spki",
    serverSpkiBytes as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: serverPubKey },
    browserPrivateKey,
    256,
  );

  const cSalt = base64ToBytes(clientSaltB64);
  const sSalt = base64ToBytes(serverSaltB64);
  const saltInput = new Uint8Array(cSalt.length + sSalt.length);
  saltInput.set(cSalt, 0);
  saltInput.set(sSalt, cSalt.length);
  const combinedSalt = await crypto.subtle.digest("SHA-256", saltInput);

  const hkdfBase = await crypto.subtle.importKey("raw", sharedBits, "HKDF", false, [
    "deriveBits",
  ]);
  const derived = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: combinedSalt,
      info: HKDF_INFO,
    },
    hkdfBase,
    512, // 64 bytes -> 32B AES-256-GCM + 32B HMAC-SHA256
  );

  const derivedBytes = new Uint8Array(derived);
  const aesRaw = derivedBytes.slice(0, 32);
  const hmacRaw = derivedBytes.slice(32, 64);

  const aesKey = await crypto.subtle.importKey("raw", aesRaw, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    hmacRaw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

  return { aesKey, hmacKey };
}

export async function encryptRequestEnvelope(
  keys: StreamerCryptoKeys,
  sessionId: string,
  seq: number,
  payload: unknown,
): Promise<EncryptedEnvelope> {
  const plaintext = textEnc.encode(JSON.stringify(payload));
  const payloadSha256 = await sha256Hex(plaintext);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = textEnc.encode(`${sessionId}:${seq}`);

  const ctBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource },
    keys.aesKey,
    plaintext as BufferSource,
  );
  const ct = new Uint8Array(ctBuffer);

  const macInput = new Uint8Array(iv.length + ct.length + aad.length);
  macInput.set(iv, 0);
  macInput.set(ct, iv.length);
  macInput.set(aad, iv.length + ct.length);
  const macBuf = await crypto.subtle.sign("HMAC", keys.hmacKey, macInput as BufferSource);

  return {
    v: 1,
    alg: "ECDH-P256+HKDF-SHA256+AES-256-GCM+HMAC-SHA256",
    session_id: sessionId,
    seq,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ct),
    hmac_sha256: toHex(new Uint8Array(macBuf)),
    payload_sha256: payloadSha256,
    plaintext_bytes: plaintext.length,
    ciphertext_bytes: ct.length,
  };
}

export async function decryptResponseEnvelope<T = any>(
  keys: StreamerCryptoKeys,
  sessionId: string,
  envelope: EncryptedEnvelope,
): Promise<{ data: T; actualSha256: string }> {
  if (envelope.session_id !== sessionId) {
    throw new Error("E2EE Session ID mismatch in Streamer response.");
  }

  const iv = base64ToBytes(envelope.iv);
  const ct = base64ToBytes(envelope.ct);
  const aad = textEnc.encode(`${sessionId}:${envelope.seq}`);

  const macInput = new Uint8Array(iv.length + ct.length + aad.length);
  macInput.set(iv, 0);
  macInput.set(ct, iv.length);
  macInput.set(aad, iv.length + ct.length);

  // Verify HMAC-SHA256 before decrypting
  const expectedMacBytes = new Uint8Array(
    envelope.hmac_sha256.match(/.{1,2}/g)?.map((h) => parseInt(h, 16)) || [],
  );
  const hmacValid = await crypto.subtle.verify(
    "HMAC",
    keys.hmacKey,
    expectedMacBytes as BufferSource,
    macInput as BufferSource,
  );
  if (!hmacValid) {
    throw new Error("HMAC-SHA256 signature verification failed.");
  }

  const ptBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource },
    keys.aesKey,
    ct as BufferSource,
  );
  const plaintext = new Uint8Array(ptBuffer);
  const actualSha256 = await sha256Hex(plaintext);
  if (envelope.payload_sha256 && envelope.payload_sha256 !== actualSha256) {
    throw new Error("SHA-256 payload integrity checksum mismatch.");
  }

  const decoded = JSON.parse(textDec.decode(plaintext));
  return { data: decoded.data as T, actualSha256 };
}
