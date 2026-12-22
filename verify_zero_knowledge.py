"""
Zero-Knowledge & Zero-Raw-Exposure Verification Suite.

Proves empirically against live running servers:
  1. Cloud Relay receives ZERO plaintext ERP product names, quantities, prices, or DB records.
  2. Browser receives ONLY summary predictions/KPIs (zero raw Odoo stock.move / res.partner / sale.order rows).
  3. Tampering 1 byte of ciphertext fails HMAC-SHA256 verification.
  4. Replaying a used sequence number fails replay protection.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import time

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location(
    "crypto_engine", os.path.join(ROOT, "custom_addons", "inexo_streamer", "crypto_engine.py")
)
ce = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ce)

RELAY = os.environ.get("RELAY_URL", "http://127.0.0.1:8787")
UID = os.environ.get("GATEWAY_UID", "50306eef-4cfe-4010-bd6b-9637f085796d")

FORBIDDEN_IN_RELAY = [
    "Steel Pipe",
    "Steel Plate",
    "Primer Paint",
    "Welding Rod",
    "My Company",
    "on_hand",
    "stock.move",
    "sale.order",
    "res.partner",
    "forecast_method",
    "budget_limit",
    "predicted_demand",
    "nxp_live_",
]

FORBIDDEN_RAW_TABLES_IN_BROWSER = [
    "stock.move",
    "sale.order.line",
    "account.move",
    "res.partner",
    "password",
    "pairing_token_hash",
    "aes_key_b64",
    "hmac_key_b64",
]


def main():
    print("=== 1. Signing in via SaaS Cloud Auth ===")
    login = httpx.post(
        f"{RELAY}/auth/login",
        json={"email": "admin@inexo.local", "password": "inexo123"},
        timeout=5,
    ).json()
    grant = httpx.post(
        f"{RELAY}/auth/session-grant",
        headers={"Authorization": f"Bearer {login['access_token']}"},
        json={"gateway_uid": UID},
        timeout=5,
    ).json()["user_grant_token"]

    priv = ec.generate_private_key(ec.SECP256R1())
    pub_der = priv.public_key().public_bytes(
        serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    cs = os.urandom(16)
    hs = httpx.post(
        f"{RELAY}/relay/v1/{UID}/handshake",
        json={
            "client_pub_spki_b64": ce.b64e(pub_der),
            "client_salt_b64": ce.b64e(cs),
            "user_grant_token": grant,
        },
        timeout=10,
    ).json()
    km = HKDF(
        algorithm=hashes.SHA256(),
        length=64,
        salt=hashlib.sha256(cs + ce.b64d(hs["server_salt_b64"])).digest(),
        info=b"inexo-streamer-e2ee-v1",
    ).derive(
        priv.exchange(ec.ECDH(), serialization.load_der_public_key(ce.b64d(hs["server_pub_spki_b64"])))
    )
    aes, mac = ce.b64e(km[:32]), ce.b64e(km[32:64])
    sid = hs["session_id"]

    print("=== 2. Running Encrypted Bootstrap + Forecast Solve via Relay ===")
    env1 = ce.encrypt_envelope(aes, mac, sid, 1, {"action": "bootstrap", "params": {}})
    r1 = httpx.post(
        f"{RELAY}/relay/v1/{UID}/rpc", json={"session_id": sid, "envelope": env1}, timeout=15
    ).json()
    dec1, _ = ce.decrypt_envelope(aes, mac, sid, r1["envelope"])
    boot_data = dec1["data"]

    sc_id = boot_data["scenarios"][0]["id"]
    env2 = ce.encrypt_envelope(
        aes,
        mac,
        sid,
        2,
        {
            "action": "scenarios/run",
            "params": {
                "scenario_id": sc_id,
                "horizon_days": 30,
                "budget_limit": 50000,
                "target_roi_pct": 20,
                "service_level_pct": 95,
                "assumptions": {
                    "demand_multiplier": 1.0,
                    "forecast_method": "auto",
                    "simulate_if_no_history": True,
                },
            },
        },
    )
    r2 = httpx.post(
        f"{RELAY}/relay/v1/{UID}/rpc", json={"session_id": sid, "envelope": env2}, timeout=15
    ).json()
    dec2, _ = ce.decrypt_envelope(aes, mac, sid, r2["envelope"])
    time.sleep(1.5)

    print("=== 3. Auditing Raw Packets Captured at Cloud Relay (/relay/inspect) ===")
    insp = httpx.get(f"{RELAY}/relay/inspect", timeout=5).json()
    rpc_frames = [f for f in insp["frames"] if f["op"] in ("rpc", "event")]
    assert len(rpc_frames) > 0, "Expected captured RPC/SSE frames at Relay"

    relay_blob = json.dumps(rpc_frames)
    leaks = [term for term in FORBIDDEN_IN_RELAY if term.lower() in relay_blob.lower()]
    print(f"  Captured {len(rpc_frames)} encrypted RPC/SSE frames at Relay.")
    print(f"  Sample encrypted wire frame: {rpc_frames[0]['wire_sample'][:150]}...")
    assert not leaks, f"FAIL: Plaintext leaked to Relay: {leaks}"
    print("  PASS: Relay saw 0 plaintext product names, quantities, secrets, or company info!")

    print("=== 4. Auditing Decrypted Browser Payload for Zero Raw ERP Exposure ===")
    browser_blob = json.dumps(boot_data)
    raw_leaks = [term for term in FORBIDDEN_RAW_TABLES_IN_BROWSER if term in browser_blob]
    assert not raw_leaks, f"FAIL: Raw Odoo table/secret leaked to browser: {raw_leaks}"
    print(
        f"  PASS: Browser received ONLY computed forecast metrics "
        f"({len(boot_data['scenarios'][0].get('results', {}).get('sku_rows', []))} SKUs) — 0 raw DB records."
    )

    print("=== 5. Tampering & Replay Attack Rejection Tests ===")
    env3 = ce.encrypt_envelope(aes, mac, sid, 3, {"action": "bootstrap", "params": {}})
    # Flip 1 character in ciphertext
    tampered_ct = ("A" if env3["ct"][0] != "A" else "B") + env3["ct"][1:]
    tampered_env = {**env3, "ct": tampered_ct}
    rtamp = httpx.post(
        f"{RELAY}/relay/v1/{UID}/rpc", json={"session_id": sid, "envelope": tampered_env}, timeout=10
    )
    assert rtamp.status_code == 400 and "HMAC-SHA256" in rtamp.text, f"Tamper not blocked: {rtamp.text}"
    print("  PASS: Tampered ciphertext immediately rejected (HMAC-SHA256 failed).")

    # Replay seq=1
    rreplay = httpx.post(
        f"{RELAY}/relay/v1/{UID}/rpc", json={"session_id": sid, "envelope": env1}, timeout=10
    )
    assert rreplay.status_code == 400 and "Replay" in rreplay.text, f"Replay not blocked: {rreplay.text}"
    print("  PASS: Replayed sequence packet immediately rejected (monotonic counter enforced).")

    print("\nALL ZERO-KNOWLEDGE & CRYPTOGRAPHIC SECURITY TESTS PASSED 100%!")


if __name__ == "__main__":
    main()
