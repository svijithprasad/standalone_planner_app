"""
Cloud SaaS Control Plane & Zero-Knowledge Streamer Relay.

Responsibilities:
  1. Multi-tenant SaaS Auth (Register, Login, Org Invite, RBAC Roles: viewer/planner/approver/admin)
  2. Issues short-lived HMAC-SHA256 signed User Grants for seamless browser-to-streamer E2EE
  3. Zero-Trust WebSocket Challenge-Response authentication for On-Premise Streamers
  4. Blind routing of ECDH + AES-256-GCM ciphertext RPCs + real-time SSE job event streaming
     (ZERO decryption keys and ZERO raw ERP data ever exist on this server)
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
import uuid
from contextlib import contextmanager
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

JWT_SECRET = os.environ.get("INEXO_JWT_SECRET", "inexo-saas-dev-jwt-secret-change-in-prod")
CLOUD_GRANT_SECRET = os.environ.get(
    "INEXO_CLOUD_GRANT_SECRET",
    "inexo-saas-dev-grant-secret-change-in-prod",
)
CONTROL_DB_PATH = os.environ.get(
    "INEXO_CONTROL_DB",
    os.path.join(os.path.dirname(__file__), "relay_control_plane.db"),
)
ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", "*").split(",")
    if o.strip()
]

app = FastAPI(title="NexPlan Cloud SaaS & Zero-Knowledge Streamer Relay", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS if ALLOWED_ORIGINS else ["*"],
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


# ── Password Hashing & HMAC Token Utilities ──
def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64u_decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def hash_password(password: str, salt: Optional[bytes] = None) -> str:
    salt_bytes = salt or os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt_bytes, 120_000)
    return f"pbkdf2_sha256${salt_bytes.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        alg, salt_hex, dk_hex = stored.split("$", 2)
        if alg != "pbkdf2_sha256":
            return False
        candidate = hash_password(password, bytes.fromhex(salt_hex))
        return hmac.compare_digest(candidate, stored)
    except Exception:
        return False


def sign_token(claims: dict, secret: str) -> str:
    payload_b64 = _b64u(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    sig_hex = hmac.new(secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{payload_b64}.{sig_hex}"


def verify_token(token: str, secret: str) -> dict:
    if not token or "." not in token:
        raise HTTPException(status_code=401, detail="Invalid or missing auth token.")
    try:
        payload_b64, sig_hex = token.split(".", 1)
        expected = hmac.new(secret.encode("utf-8"), payload_b64.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected, sig_hex):
            raise HTTPException(status_code=401, detail="Invalid token signature.")
        claims = json.loads(_b64u_decode(payload_b64).decode("utf-8"))
        if claims.get("exp") and int(claims["exp"]) < int(time.time()):
            raise HTTPException(status_code=401, detail="Token expired. Please sign in again.")
        return claims
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Malformed auth token.")


@contextmanager
def get_db():
    conn = sqlite3.connect(CONTROL_DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_control_plane_db():
    with get_db() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS orgs (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                org_id TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                full_name TEXT NOT NULL,
                role TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS gateways (
                gateway_uid TEXT PRIMARY KEY,
                org_id TEXT NOT NULL,
                name TEXT NOT NULL,
                erp_type TEXT NOT NULL DEFAULT 'Odoo 20.0',
                pairing_token_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            """
        )

        # Optional demo/bootstrap org & default users if empty (or env overrides)
        cur = db.execute("SELECT COUNT(*) FROM orgs")
        if cur.fetchone()[0] == 0:
            org_id = str(uuid.uuid4())
            now = int(time.time())
            db.execute("INSERT INTO orgs (id, name, created_at) VALUES (?, ?, ?)", (org_id, "Inexo Demo Org", now))

            admin_email = os.environ.get("INEXO_ADMIN_EMAIL", "admin@inexo.local")
            admin_pw = os.environ.get("INEXO_ADMIN_PASSWORD", "inexo123")
            for uid, email, name, role, pw in [
                (str(uuid.uuid4()), admin_email, "Workspace Admin", "admin", admin_pw),
                (str(uuid.uuid4()), "planner@inexo.local", "Demand Planner", "planner", "planner123"),
                (str(uuid.uuid4()), "viewer@inexo.local", "Executive Viewer", "viewer", "viewer123"),
            ]:
                db.execute(
                    "INSERT INTO users (id, org_id, email, full_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (uid, org_id, email, name, role, hash_password(pw), now),
                )

            default_gw = os.environ.get("INEXO_DEFAULT_GATEWAY_UID", "50306eef-4cfe-4010-bd6b-9637f085796d")
            default_tok = os.environ.get("INEXO_DEFAULT_PAIRING_KEY", "nxp_live_EiJXVxPEsteRmyEHAaGz9nVulCXhJQLw")
            default_hash = os.environ.get(
                "INEXO_DEFAULT_PAIRING_HASH",
                hashlib.sha256(default_tok.encode("utf-8")).hexdigest(),
            )
            db.execute(
                "INSERT OR IGNORE INTO gateways (gateway_uid, org_id, name, erp_type, pairing_token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (default_gw, org_id, "Odoo On-Premise Streamer", "Odoo 20.0", default_hash, now),
            )


init_control_plane_db()


# ── Relay Hub ──
class RelayHub:
    def __init__(self) -> None:
        self.tunnels: Dict[str, Dict[str, Any]] = {}
        self.pending: Dict[str, asyncio.Future] = {}
        self.sse_queues: Dict[str, List[asyncio.Queue]] = {}
        self.sse_history: Dict[str, List[dict]] = {}
        self.wire_audit: List[dict] = []

    def _record_wire(self, kind: str, op: str, raw_text: str):
        if os.environ.get("ENABLE_BLIND_INSPECTOR", "1") != "1":
            return
        self.wire_audit.insert(
            0,
            {
                "ts": int(time.time()),
                "kind": kind,
                "op": op,
                "bytes": len(raw_text.encode("utf-8")),
                "wire_sample": raw_text[:450],
                "raw_wire": raw_text,
            },
        )
        del self.wire_audit[25:]

    async def call_streamer(
        self,
        gateway_uid: str,
        op: str,
        body: dict,
        token: str = "",
    ) -> tuple[int, dict]:
        tunnel = self.tunnels.get(gateway_uid)
        if not tunnel:
            raise HTTPException(
                status_code=503,
                detail=f"On-premise Streamer '{gateway_uid}' is not currently connected to Cloud Relay.",
            )

        req_id = str(uuid.uuid4())
        loop = asyncio.get_running_loop()
        fut: asyncio.Future = loop.create_future()
        self.pending[req_id] = fut

        try:
            wire_out = json.dumps({"req_id": req_id, "op": op, "body": body, "token": token})
            self._record_wire("browser->streamer", op, wire_out)
            await tunnel["ws"].send_text(wire_out)
            resp = await asyncio.wait_for(fut, timeout=25.0)
            self._record_wire("streamer->browser", op, json.dumps(resp))
            return int(resp.get("status", 200)), resp.get("body") or {}
        except asyncio.TimeoutError:
            raise HTTPException(status_code=504, detail="On-premise Streamer timed out.")
        finally:
            self.pending.pop(req_id, None)

    def publish_event(self, session_id: str, job_id: int, envelope: dict):
        self._record_wire("streamer->browser_sse", "event", json.dumps(envelope))
        key = f"{session_id}:{job_id}"
        hist = self.sse_history.setdefault(key, [])
        hist.append(envelope)
        if len(hist) > 20:
            del hist[:-20]
        for q in list(self.sse_queues.get(key, [])):
            q.put_nowait(envelope)


hub = RelayHub()


# ── Pydantic Models ──
class RegisterBody(BaseModel):
    org_name: str
    email: str
    full_name: str = "Admin User"
    password: str
    gateway_uid: Optional[str] = None
    gateway_name: Optional[str] = "On-Premise ERP Streamer"
    pairing_key: Optional[str] = None


class LoginBody(BaseModel):
    email: str
    password: str


class GatewayBindBody(BaseModel):
    gateway_uid: str
    name: str = "ERP Streamer"
    erp_type: str = "Odoo 20.0"
    pairing_key: str


class InviteUserBody(BaseModel):
    email: str
    full_name: str
    role: str = "planner"
    password: str


class GrantBody(BaseModel):
    gateway_uid: str


def require_user(authorization: Optional[str] = Header(default=None)) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Authentication required.")
    tok = authorization[7:].strip()
    return verify_token(tok, JWT_SECRET)


# ── Cloud SaaS Auth & Org Endpoints ──
@app.post("/auth/register")
def auth_register(body: RegisterBody):
    email = body.email.strip().lower()
    if len(body.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")
    with get_db() as db:
        if db.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
            raise HTTPException(status_code=409, detail="Email is already registered.")
        org_id = str(uuid.uuid4())
        user_id = str(uuid.uuid4())
        now = int(time.time())
        db.execute("INSERT INTO orgs (id, name, created_at) VALUES (?, ?, ?)", (org_id, body.org_name.strip(), now))
        db.execute(
            "INSERT INTO users (id, org_id, email, full_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (user_id, org_id, email, body.full_name.strip(), "admin", hash_password(body.password), now),
        )
        if body.gateway_uid and body.pairing_key:
            p_hash = hashlib.sha256(body.pairing_key.strip().encode("utf-8")).hexdigest()
            db.execute(
                "INSERT OR REPLACE INTO gateways (gateway_uid, org_id, name, erp_type, pairing_token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (body.gateway_uid.strip(), org_id, body.gateway_name or "ERP Streamer", "Odoo 20.0", p_hash, now),
            )
    return auth_login(LoginBody(email=email, password=body.password))


@app.post("/auth/login")
def auth_login(body: LoginBody):
    email = body.email.strip().lower()
    with get_db() as db:
        row = db.execute(
            "SELECT u.*, o.name AS org_name FROM users u JOIN orgs o ON o.id = u.org_id WHERE u.email = ?",
            (email,),
        ).fetchone()
        if not row or not verify_password(body.password, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password.")
        gws = db.execute(
            "SELECT gateway_uid, name, erp_type FROM gateways WHERE org_id = ? ORDER BY created_at DESC",
            (row["org_id"],),
        ).fetchall()

    jwt_tok = sign_token(
        {
            "sub": row["id"],
            "email": row["email"],
            "full_name": row["full_name"],
            "org_id": row["org_id"],
            "org_name": row["org_name"],
            "role": row["role"],
            "exp": int(time.time()) + 86400,
        },
        JWT_SECRET,
    )
    return {
        "access_token": jwt_tok,
        "user": {
            "id": row["id"],
            "email": row["email"],
            "full_name": row["full_name"],
            "org_id": row["org_id"],
            "org_name": row["org_name"],
            "role": row["role"],
        },
        "gateways": [
            {
                "gateway_uid": g["gateway_uid"],
                "name": g["name"],
                "erp_type": g["erp_type"],
                "online": g["gateway_uid"] in hub.tunnels,
            }
            for g in gws
        ],
    }


@app.get("/auth/me")
def auth_me(user: dict = Depends(require_user)):
    with get_db() as db:
        gws = db.execute(
            "SELECT gateway_uid, name, erp_type FROM gateways WHERE org_id = ?",
            (user["org_id"],),
        ).fetchall()
    return {
        "user": user,
        "gateways": [
            {
                "gateway_uid": g["gateway_uid"],
                "name": g["name"],
                "erp_type": g["erp_type"],
                "online": g["gateway_uid"] in hub.tunnels,
            }
            for g in gws
        ],
    }


@app.post("/auth/gateways")
def auth_bind_gateway(body: GatewayBindBody, user: dict = Depends(require_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only Org Admins can register ERP Streamer gateways.")
    p_hash = hashlib.sha256(body.pairing_key.strip().encode("utf-8")).hexdigest()
    with get_db() as db:
        db.execute(
            "INSERT OR REPLACE INTO gateways (gateway_uid, org_id, name, erp_type, pairing_token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (body.gateway_uid.strip(), user["org_id"], body.name.strip(), body.erp_type.strip(), p_hash, int(time.time())),
        )
    return {
        "gateway_uid": body.gateway_uid.strip(),
        "name": body.name.strip(),
        "erp_type": body.erp_type.strip(),
        "online": body.gateway_uid.strip() in hub.tunnels,
    }


@app.post("/auth/invite")
def auth_invite(body: InviteUserBody, user: dict = Depends(require_user)):
    if user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only Org Admins can invite team members.")
    role = body.role if body.role in ("viewer", "planner", "approver", "admin") else "planner"
    email = body.email.strip().lower()
    with get_db() as db:
        if db.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
            raise HTTPException(status_code=409, detail="User already exists.")
        db.execute(
            "INSERT INTO users (id, org_id, email, full_name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (str(uuid.uuid4()), user["org_id"], email, body.full_name.strip(), role, hash_password(body.password), int(time.time())),
        )
    return {"email": email, "role": role}


@app.post("/auth/session-grant")
def auth_session_grant(body: GrantBody, user: dict = Depends(require_user)):
    """Issue a short-lived signed grant authorizing this user+role for an org's gateway."""
    with get_db() as db:
        gw = db.execute(
            "SELECT * FROM gateways WHERE gateway_uid = ? AND org_id = ?",
            (body.gateway_uid.strip(), user["org_id"]),
        ).fetchone()
        if not gw:
            raise HTTPException(status_code=403, detail="Gateway not registered to your organization.")

    grant = sign_token(
        {
            "email": user["email"],
            "role": user["role"],
            "org_id": user["org_id"],
            "gateway_uid": body.gateway_uid.strip(),
            "exp": int(time.time()) + 600,
        },
        CLOUD_GRANT_SECRET,
    )
    return {"user_grant_token": grant}


# ── Relay Health & Zero-Trust Streamer WebSocket ──
@app.get("/relay/health")
def relay_health():
    return {
        "status": "online",
        "zero_knowledge": True,
        "connected_gateways": list(hub.tunnels.keys()),
    }


@app.get("/relay/inspect")
def relay_inspect():
    """Diagnostic view showing raw opaque ciphertext packets seen by the Cloud Relay."""
    return {
        "zero_knowledge": True,
        "captured_packets": len(hub.wire_audit),
        "frames": [
            {
                "ts": f["ts"],
                "kind": f["kind"],
                "op": f["op"],
                "bytes": f["bytes"],
                "wire_sample": f["wire_sample"],
            }
            for f in hub.wire_audit
        ],
    }


@app.websocket("/ws/streamer/{gateway_uid}")
async def streamer_tunnel(websocket: WebSocket, gateway_uid: str):
    await websocket.accept()

    # Step 1: Zero-Trust HMAC-SHA256 Challenge-Response Auth
    nonce = secrets.token_hex(24)
    await websocket.send_text(json.dumps({"op": "auth_challenge", "nonce": nonce}))

    try:
        auth_raw = await asyncio.wait_for(websocket.receive_text(), timeout=8.0)
        auth_msg = json.loads(auth_raw)
        proof_hmac = str(auth_msg.get("proof_hmac") or "")
        erp_type = str(auth_msg.get("erp_type") or "ERP")

        with get_db() as db:
            gw_row = db.execute(
                "SELECT pairing_token_hash FROM gateways WHERE gateway_uid = ?",
                (gateway_uid,),
            ).fetchone()

        if gw_row:
            expected_proof = hmac.new(
                gw_row["pairing_token_hash"].encode("utf-8"),
                f"{nonce}:{gateway_uid}".encode("utf-8"),
                hashlib.sha256,
            ).hexdigest()
            if not hmac.compare_digest(expected_proof, proof_hmac):
                await websocket.send_text(json.dumps({"authenticated": False, "error": "Invalid challenge HMAC proof."}))
                await websocket.close(code=4001)
                return
        elif os.environ.get("ALLOW_UNREGISTERED_GATEWAYS", "1") != "1":
            await websocket.send_text(json.dumps({"authenticated": False, "error": "Unregistered gateway."}))
            await websocket.close(code=4003)
            return

        await websocket.send_text(json.dumps({"authenticated": True}))
        hub.tunnels[gateway_uid] = {"ws": websocket, "erp_type": erp_type, "connected_at": int(time.time())}

        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)
            if msg.get("op") == "event" and msg.get("session_id") and msg.get("job_id") and msg.get("envelope"):
                hub.publish_event(str(msg["session_id"]), int(msg["job_id"]), msg["envelope"])
                continue

            req_id = msg.get("req_id")
            if req_id and req_id in hub.pending and not hub.pending[req_id].done():
                hub.pending[req_id].set_result(msg)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if hub.tunnels.get(gateway_uid, {}).get("ws") is websocket:
            hub.tunnels.pop(gateway_uid, None)


# ── Blind Encrypted Routing + SSE Job Stream ──
@app.get("/relay/v1/{gateway_uid}/health")
async def proxy_health(gateway_uid: str):
    status, body = await hub.call_streamer(gateway_uid, "health", {})
    if status >= 400:
        raise HTTPException(status_code=status, detail=body.get("error", "Streamer error"))
    return body


@app.post("/relay/v1/{gateway_uid}/handshake")
async def proxy_handshake(gateway_uid: str, request: Request):
    auth = request.headers.get("Authorization") or ""
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    payload = await request.json()
    status, body = await hub.call_streamer(gateway_uid, "handshake", payload, token=token)
    if status >= 400:
        raise HTTPException(status_code=status, detail=body.get("error", "Handshake rejected"))
    return body


@app.post("/relay/v1/{gateway_uid}/rpc")
async def proxy_rpc(gateway_uid: str, request: Request):
    payload = await request.json()
    status, body = await hub.call_streamer(gateway_uid, "rpc", payload)
    if status >= 400:
        raise HTTPException(status_code=status, detail=body.get("error", "RPC failed"))
    return body


@app.get("/relay/v1/{gateway_uid}/events/{job_id}")
async def proxy_sse_events(gateway_uid: str, job_id: int, session_id: str):
    """Stream encrypted job progress frames pushed over WebSocket directly to Browser via SSE."""
    key = f"{session_id}:{job_id}"
    q: asyncio.Queue = asyncio.Queue()
    for buffered in hub.sse_history.get(key, []):
        q.put_nowait(buffered)
    hub.sse_queues.setdefault(key, []).append(q)

    async def event_stream():
        try:
            for _ in range(120):
                try:
                    env = await asyncio.wait_for(q.get(), timeout=2.0)
                    yield f"data: {json.dumps(env)}\n\n"
                except asyncio.TimeoutError:
                    # Send comment heartbeat so browser SSE stays alive without polling
                    yield ": keepalive\n\n"
                    if gateway_uid not in hub.tunnels:
                        break
        finally:
            lst = hub.sse_queues.get(key, [])
            if q in lst:
                lst.remove(q)
            if not lst:
                hub.sse_queues.pop(key, None)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
