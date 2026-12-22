import {
  decryptResponseEnvelope,
  deriveSessionKeys,
  encryptRequestEnvelope,
  generateBrowserEcdhKeypair,
  type EncryptedEnvelope,
  type StreamerCryptoKeys,
} from "./streamer-crypto";

export type ConnectionMode = "direct" | "relay";

export interface StreamerConnectionConfig {
  mode: ConnectionMode;
  baseUrl: string;
  pairingKey?: string;
  userGrantToken?: string;
  gatewayUid?: string;
}

export interface StreamerSessionInfo {
  sessionId: string;
  gatewayUid: string;
  gatewayName: string;
  erpType: string;
  cipher: string;
  actorEmail: string;
  actorRole: string;
  fingerprintSha256: string;
  expiresAt: string;
}

export interface PacketTelemetryEntry {
  id: string;
  ts: string;
  direction: "E2EE RPC" | "E2EE SSE";
  action: string;
  seq: number;
  ciphertextBytes: number;
  plaintextBytes: number;
  hmacVerified: boolean;
  payloadSha256: string;
  cipherPreview: string;
}

export class InexoStreamerClient {
  private config: StreamerConnectionConfig;
  private keys: StreamerCryptoKeys | null = null;
  private session: StreamerSessionInfo | null = null;
  private clientSeq = 0;
  private listeners = new Set<() => void>();
  public packetLogs: PacketTelemetryEntry[] = [];

  constructor(config: StreamerConnectionConfig) {
    this.config = config;
  }

  private buildEndpoint(op: "health" | "handshake" | "rpc" | "events", extra = ""): string {
    const cleanBase = this.config.baseUrl.replace(/\/+$/, "");
    if (this.config.mode === "relay") {
      const uid = (this.config.gatewayUid || this.session?.gatewayUid || "").trim();
      if (!uid) throw new Error("Gateway ID is required in Cloud Relay mode.");
      return `${cleanBase}/relay/v1/${uid}/${op}${extra}`;
    }
    if (op === "health") return `${cleanBase}/inexo_streamer/v1/health`;
    if (op === "handshake") return `${cleanBase}/inexo_streamer/v1/handshake`;
    if (op === "rpc") return `${cleanBase}/inexo_streamer/v1/stream/rpc`;
    return `${cleanBase}/inexo_streamer/v1/stream/events${extra}`;
  }

  private baseHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (this.config.gatewayUid?.trim()) {
      h["X-Inexo-Gateway-Id"] = this.config.gatewayUid.trim();
    }
    return h;
  }

  subscribeLogs(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private pushLog(entry: PacketTelemetryEntry) {
    this.packetLogs = [entry, ...this.packetLogs].slice(0, 40);
    this.listeners.forEach((cb) => cb());
  }

  getSession(): StreamerSessionInfo | null {
    return this.session;
  }

  getConfig(): StreamerConnectionConfig {
    return this.config;
  }

  async connect(): Promise<StreamerSessionInfo> {
    const { keyPair, pubSpkiB64, clientSaltB64 } = await generateBrowserEcdhKeypair();

    const headers: Record<string, string> = { ...this.baseHeaders() };
    if (this.config.pairingKey?.trim()) {
      headers.Authorization = `Bearer ${this.config.pairingKey.trim()}`;
    }

    const resp = await fetch(this.buildEndpoint("handshake"), {
      method: "POST",
      headers,
      body: JSON.stringify({
        client_pub_spki_b64: pubSpkiB64,
        client_salt_b64: clientSaltB64,
        user_grant_token: this.config.userGrantToken || "",
      }),
    });

    const body = await resp.json();
    if (!resp.ok || body.error || body.detail) {
      throw new Error(body.error || body.detail || `Handshake failed (HTTP ${resp.status})`);
    }

    this.keys = await deriveSessionKeys(
      keyPair.privateKey,
      body.server_pub_spki_b64,
      clientSaltB64,
      body.server_salt_b64,
    );

    this.clientSeq = 0;
    this.session = {
      sessionId: body.session_id,
      gatewayUid: body.gateway_uid,
      gatewayName: body.gateway_name,
      erpType: body.erp_type || "odoo_20",
      cipher: body.cipher,
      actorEmail: body.actor_email || "admin",
      actorRole: body.actor_role || "admin",
      fingerprintSha256: body.fingerprint_sha256,
      expiresAt: body.expires_at,
    };

    return this.session;
  }

  async rpc<T = any>(action: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.keys || !this.session) {
      throw new Error("Streamer session is not connected.");
    }

    this.clientSeq += 1;
    const envelope = await encryptRequestEnvelope(this.keys, this.session.sessionId, this.clientSeq, {
      action,
      params,
    });

    const resp = await fetch(this.buildEndpoint("rpc"), {
      method: "POST",
      headers: this.baseHeaders(),
      body: JSON.stringify({
        session_id: this.session.sessionId,
        envelope,
      }),
    });

    const body = await resp.json();
    if (!resp.ok || body.error || body.detail) {
      throw new Error(body.error || body.detail || `Streamer RPC failed (HTTP ${resp.status})`);
    }

    const respEnv = body.envelope as EncryptedEnvelope;
    const { data, actualSha256 } = await decryptResponseEnvelope<T>(
      this.keys,
      this.session.sessionId,
      respEnv,
    );

    this.pushLog({
      id: `${Date.now()}-${respEnv.seq}`,
      ts: new Date().toLocaleTimeString(),
      direction: "E2EE RPC",
      action,
      seq: respEnv.seq,
      ciphertextBytes: respEnv.ciphertext_bytes || respEnv.ct.length,
      plaintextBytes: respEnv.plaintext_bytes || 0,
      hmacVerified: true,
      payloadSha256: actualSha256,
      cipherPreview: `${respEnv.ct.slice(0, 26)}…`,
    });

    return data;
  }

  subscribeJobEvents(
    jobId: number,
    onFrame: (payload: any) => void,
    onError: (err: Error) => void,
  ): () => void {
    if (!this.keys || !this.session) {
      onError(new Error("Session not initialized."));
      return () => {};
    }

    // Both Direct Streamer & Cloud Relay now stream encrypted AES-256-GCM frames via native SSE!
    const url = `${this.buildEndpoint("events", `/${jobId}`)}?session_id=${encodeURIComponent(
      this.session.sessionId,
    )}`;
    const es = new EventSource(url);
    let closed = false;

    es.onmessage = async (ev) => {
      if (closed || !this.keys || !this.session) return;
      try {
        const env = JSON.parse(ev.data) as EncryptedEnvelope;
        const { data, actualSha256 } = await decryptResponseEnvelope<any>(
          this.keys,
          this.session.sessionId,
          env,
        );
        this.pushLog({
          id: `sse-${Date.now()}-${env.seq}`,
          ts: new Date().toLocaleTimeString(),
          direction: "E2EE SSE",
          action: `job:${jobId}`,
          seq: env.seq,
          ciphertextBytes: env.ciphertext_bytes || env.ct.length,
          plaintextBytes: env.plaintext_bytes || 0,
          hmacVerified: true,
          payloadSha256: actualSha256,
          cipherPreview: `${env.ct.slice(0, 26)}…`,
        });
        onFrame(data);
        if (data?.job?.state === "done" || data?.job?.state === "failed") {
          closed = true;
          es.close();
        }
      } catch (err: any) {
        closed = true;
        es.close();
        onError(err);
      }
    };

    es.onerror = () => {
      if (!closed) {
        closed = true;
        es.close();
        onError(new Error("Encrypted SSE stream disconnected."));
      }
    };

    return () => {
      closed = true;
      es.close();
    };
  }
}
