"""Comprehensive tests for Sherlink MCP OAuth 2.1 (RFC 9728 / 8414 / 7591 / 7636 / 8707 / 7009) & 0017 parity."""

from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import urllib.parse

from fastapi.testclient import TestClient
import pytest

from Ai.mcp_oauth_brain import (
    hash_oauth_secret,
    normalize_mcp_resource,
    validate_oauth_redirect_uri,
    verify_pkce_s256,
)
from Ai.mcp_oauth_router import dcr_rate_limiter
from Ai.mcp_server import set_authenticated_user_id, set_override_db
from Database.client import set_override_supabase_client
from Database.local_db import ALL_TABLES, LocalDevDatabase
from Login.auth_dep import get_current_user_id
from main import app


BACKEND_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = BACKEND_DIR.parent
MIGRATION_0017 = ROOT_DIR / "supabase" / "migrations" / "0017_mcp_oauth21.sql"
SCHEMA_SQL = BACKEND_DIR / "Database" / "schema.sql"


def _pkce_pair(verifier: str = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk_extra_len") -> tuple[str, str]:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def _parse_mcp_body(resp) -> dict:
    text = resp.text.strip()
    if text.startswith("{"):
        return json.loads(text)
    for line in text.splitlines():
        if line.startswith("data:"):
            payload = line[5:].strip()
            if payload:
                return json.loads(payload)
    raise AssertionError(f"Unexpected MCP response payload: {text[:240]}")


def _mcp_headers(token: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json, text/event-stream",
    }


@pytest.fixture()
def oauth_db(monkeypatch):
    monkeypatch.setenv("ENV", "production")
    monkeypatch.setenv("ALLOW_DEV_AUTH_BYPASS", "false")
    monkeypatch.setenv("APP_URL", "https://just-save-it-web.onrender.com")
    monkeypatch.delenv("PUBLIC_API_URL", raising=False)
    dcr_rate_limiter.reset()

    db = LocalDevDatabase(persist_path=None)
    set_override_supabase_client(db)
    set_override_db(db)
    yield db
    app.dependency_overrides.pop(get_current_user_id, None)
    set_authenticated_user_id(None)
    set_override_db(None)
    set_override_supabase_client(None)
    dcr_rate_limiter.reset()


# =====================================================================
# 1. Discovery (RFC 9728 / 8414) & 401 WWW-Authenticate Challenge
# =====================================================================


def test_mcp_401_www_authenticate_and_options_preflight(oauth_db):
    with TestClient(app) as client:
        for method in ("GET", "POST"):
            resp = client.request(method, "/mcp")
            assert resp.status_code == 401
            www_auth = resp.headers.get("www-authenticate", "")
            assert "Bearer" in www_auth
            assert "resource_metadata=" in www_auth
            assert "/.well-known/oauth-protected-resource" in www_auth

        opt_resp = client.options("/mcp")
        assert opt_resp.status_code != 401


def test_well_known_discovery_respects_proxy_https_and_public_api_url(oauth_db, monkeypatch):
    with TestClient(app) as client:
        hdrs = {
            "X-Forwarded-Proto": "https",
            "Host": "just-save-it-api.onrender.com",
        }
        pr = client.get("/.well-known/oauth-protected-resource", headers=hdrs)
        assert pr.status_code == 200
        pr_json = pr.json()
        assert pr_json["resource"] == "https://just-save-it-api.onrender.com/mcp"
        assert pr_json["authorization_servers"] == ["https://just-save-it-api.onrender.com"]
        assert "mcp:tools" in pr_json["scopes_supported"]

        pr_sub = client.get("/.well-known/oauth-protected-resource/mcp", headers=hdrs)
        assert pr_sub.status_code == 200
        assert pr_sub.json() == pr_json

        as_meta = client.get("/.well-known/oauth-authorization-server", headers=hdrs)
        assert as_meta.status_code == 200
        as_json = as_meta.json()
        assert as_json["issuer"] == "https://just-save-it-api.onrender.com"
        assert as_json["authorization_endpoint"] == "https://just-save-it-api.onrender.com/oauth/authorize"
        assert as_json["token_endpoint"] == "https://just-save-it-api.onrender.com/oauth/token"
        assert as_json["registration_endpoint"] == "https://just-save-it-api.onrender.com/oauth/register"
        assert as_json["revocation_endpoint"] == "https://just-save-it-api.onrender.com/oauth/revoke"
        assert as_json["code_challenge_methods_supported"] == ["S256"]

        oidc = client.get("/.well-known/openid-configuration", headers=hdrs)
        assert oidc.status_code == 200
        assert oidc.json()["token_endpoint"] == as_json["token_endpoint"]

        monkeypatch.setenv("PUBLIC_API_URL", "https://custom-mcp.sherlink.app")
        forced = client.get("/.well-known/oauth-protected-resource")
        assert forced.status_code == 200
        assert forced.json()["resource"] == "https://custom-mcp.sherlink.app/mcp"


# =====================================================================
# 2. Dynamic Client Registration (RFC 7591) + SSRF / Rate-Limit Guards
# =====================================================================


def test_dcr_registration_redirect_validation_and_rate_limit(oauth_db):
    with TestClient(app) as client:
        # Public PKCE client with loopback redirect
        pub_resp = client.post(
            "/oauth/register",
            json={
                "client_name": "Gemini Web",
                "redirect_uris": ["https://gemini.google.com/oauth/callback", "http://127.0.0.1:3000/cb"],
                "token_endpoint_auth_method": "none",
            },
        )
        assert pub_resp.status_code == 201
        pub_data = pub_resp.json()
        assert pub_data["client_id"].startswith("jsi_cli_")
        assert "client_secret" not in pub_data

        # Confidential client hashes client_secret in DB
        conf_resp = client.post(
            "/oauth/register",
            json={
                "client_name": "Confidential AI",
                "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"],
                "token_endpoint_auth_method": "client_secret_post",
            },
        )
        assert conf_resp.status_code == 201
        conf_data = conf_resp.json()
        assert conf_data["client_secret"].startswith("jsi_cs_")
        stored_client = next(
            c for c in oauth_db.tables["mcp_oauth_clients"] if c["client_id"] == conf_data["client_id"]
        )
        assert stored_client["client_secret_hash"] == hash_oauth_secret(conf_data["client_secret"])
        assert conf_data["client_secret"] not in json.dumps(stored_client)

        # Bad redirect URIs rejected cleanly with 400
        bad_uris = [
            "http://evil.com/cb",
            "javascript:alert(1)",
            "data:text/html,hi",
            "https://user:pass@evil.com/cb",
            "https://169.254.169.254/cb",
            "https://10.0.0.1/cb",
            "https://192.168.1.50/cb",
            "https://evil.com/cb#fragment",
            "https://internal.local/cb",
        ]
        for bad_uri in bad_uris:
            bad_resp = client.post(
                "/oauth/register",
                json={"client_name": "Bad", "redirect_uris": [bad_uri]},
            )
            assert bad_resp.status_code == 400, f"Expected 400 for {bad_uri}, got {bad_resp.status_code}"
            assert bad_resp.json()["error"] == "invalid_redirect_uri"

        # Rate limit enforcement (20 requests/hr per IP)
        dcr_rate_limiter.reset()
        for idx in range(20):
            ok_rl = client.post(
                "/oauth/register",
                json={"client_name": f"RL {idx}", "redirect_uris": ["https://example.com/cb"]},
            )
            assert ok_rl.status_code == 201
        over_rl = client.post(
            "/oauth/register",
            json={"client_name": "Over RL", "redirect_uris": ["https://example.com/cb"]},
        )
        assert over_rl.status_code == 429


# =====================================================================
# 3. Full End-to-End OAuth 2.1 PKCE S256 Handshake & Tenant Isolation
# =====================================================================


def test_full_pkce_s256_oauth_flow_mcp_tool_call_and_tenant_isolation(oauth_db):
    user_a = "11111111-1111-4111-8111-111111111101"
    user_b = "11111111-1111-4111-8111-111111111102"
    oauth_db.tables["profiles"].extend([{"id": user_a}, {"id": user_b}])
    oauth_db.tables["items"].extend(
        [
            {
                "id": "it-oauth-a",
                "owner_id": user_a,
                "url": "https://example.com/a",
                "title": "User A Secret Link",
                "status": "inbox",
                "saved_at": "2026-12-12T00:00:00Z",
            },
            {
                "id": "it-oauth-b",
                "owner_id": user_b,
                "url": "https://example.com/b",
                "title": "User B Private Link",
                "status": "inbox",
                "saved_at": "2026-12-12T00:00:00Z",
            },
        ]
    )

    verifier, challenge = _pkce_pair()
    redirect_uri = "https://gemini.google.com/oauth/callback"

    with TestClient(app) as client:
        reg = client.post(
            "/oauth/register",
            json={"client_name": "Gemini Web", "redirect_uris": [redirect_uri]},
        ).json()
        client_id = reg["client_id"]

        auth_resp = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "state": "state_xyz_123",
                "scope": "mcp:tools",
                "resource": "http://testserver/mcp",
            },
            follow_redirects=False,
        )
        assert auth_resp.status_code == 302
        loc = auth_resp.headers["location"]
        assert loc.startswith("https://just-save-it-web.onrender.com/?mcp_oauth=")
        req_id = urllib.parse.parse_qs(urllib.parse.urlsplit(loc).query)["mcp_oauth"][0]

        # Preview contains sanitized metadata and no PII
        preview = client.get(f"/oauth/requests/{req_id}")
        assert preview.status_code == 200
        preview_json = preview.json()
        assert preview_json["client_name"] == "Gemini Web"
        assert preview_json["redirect_host"] == "gemini.google.com"
        assert preview_json["scope"] == "mcp:tools"
        assert "user_id" not in preview_json

        # Authenticated User A approves consent
        app.dependency_overrides[get_current_user_id] = lambda: user_a
        decision = client.post(
            "/oauth/authorize/decision",
            json={"request_id": req_id, "approved": True},
        )
        assert decision.status_code == 200
        cb_url = decision.json()["redirect_url"]
        cb_qs = urllib.parse.parse_qs(urllib.parse.urlsplit(cb_url).query)
        assert cb_qs["state"] == ["state_xyz_123"]
        raw_code = cb_qs["code"][0]
        assert raw_code.startswith("jsi_oc_")

        # Code is stored hashed only
        assert len(oauth_db.tables["mcp_oauth_codes"]) == 1
        assert oauth_db.tables["mcp_oauth_codes"][0]["code_hash"] == hash_oauth_secret(raw_code)

        # Exchange code via standard x-www-form-urlencoded
        token_resp = client.post(
            "/oauth/token",
            data={
                "grant_type": "authorization_code",
                "client_id": client_id,
                "code": raw_code,
                "redirect_uri": redirect_uri,
                "code_verifier": verifier,
            },
        )
        assert token_resp.status_code == 200
        tok_json = token_resp.json()
        access_token = tok_json["access_token"]
        refresh_token = tok_json["refresh_token"]
        assert access_token.startswith("jsi_oat_")
        assert refresh_token.startswith("jsi_ort_")
        assert tok_json["token_type"] == "Bearer"
        assert tok_json["expires_in"] == 3600

        # Tokens stored hashed only
        tok_row = oauth_db.tables["mcp_oauth_tokens"][0]
        assert tok_row["access_token_hash"] == hash_oauth_secret(access_token)
        assert tok_row["refresh_token_hash"] == hash_oauth_secret(refresh_token)

        # Call /mcp with OAuth access token -> tenant isolated to User A
        call_resp = client.post(
            "/mcp",
            headers=_mcp_headers(access_token),
            json={
                "jsonrpc": "2.0",
                "id": 10,
                "method": "tools/call",
                "params": {"name": "search_and_list_items", "arguments": {}},
            },
        )
        assert call_resp.status_code == 200
        rpc_body = _parse_mcp_body(call_resp)
        serialized = json.dumps(rpc_body)
        assert "User A Secret Link" in serialized
        assert "User B Private Link" not in serialized


# =====================================================================
# 4. Negative Security Tests (PKCE, Open-Redirect, Code Reuse, Expiry)
# =====================================================================


def test_oauth_negative_security_guards(oauth_db):
    user_id = "11111111-1111-4111-8111-111111111103"
    oauth_db.tables["profiles"].append({"id": user_id})
    verifier, challenge = _pkce_pair()
    redirect_uri = "https://claude.ai/api/mcp/auth_callback"

    with TestClient(app) as client:
        client_id = client.post(
            "/oauth/register",
            json={"client_name": "Claude", "redirect_uris": [redirect_uri]},
        ).json()["client_id"]

        # plain PKCE rejected
        plain_resp = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": redirect_uri,
                "code_challenge": verifier,
                "code_challenge_method": "plain",
            },
            follow_redirects=False,
        )
        assert plain_resp.status_code == 400

        # Unregistered redirect_uri returns 400 directly (never 302 open redirect)
        bad_redir = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": "https://attacker.example/steal",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            },
            follow_redirects=False,
        )
        assert bad_redir.status_code == 400
        assert "location" not in bad_redir.headers

        # User denies consent -> access_denied
        auth_deny = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "state": "deny_state",
            },
            follow_redirects=False,
        )
        req_deny = urllib.parse.parse_qs(urllib.parse.urlsplit(auth_deny.headers["location"]).query)["mcp_oauth"][0]
        app.dependency_overrides[get_current_user_id] = lambda: user_id
        deny_dec = client.post("/oauth/authorize/decision", json={"request_id": req_deny, "approved": False})
        assert deny_dec.status_code == 200
        assert "error=access_denied" in deny_dec.json()["redirect_url"]
        assert "state=deny_state" in deny_dec.json()["redirect_url"]

        # Wrong code_verifier rejected
        auth_ok = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            },
            follow_redirects=False,
        )
        req_ok = urllib.parse.parse_qs(urllib.parse.urlsplit(auth_ok.headers["location"]).query)["mcp_oauth"][0]
        raw_code = urllib.parse.parse_qs(
            urllib.parse.urlsplit(
                client.post("/oauth/authorize/decision", json={"request_id": req_ok, "approved": True}).json()[
                    "redirect_url"
                ]
            ).query
        )["code"][0]

        wrong_pkce = client.post(
            "/oauth/token",
            data={
                "grant_type": "authorization_code",
                "client_id": client_id,
                "code": raw_code,
                "redirect_uri": redirect_uri,
                "code_verifier": "wrong_verifier_0123456789012345678901234567890123456789",
            },
        )
        assert wrong_pkce.status_code == 400
        assert wrong_pkce.json()["error"] == "invalid_grant"

        # Replaying same code with valid verifier ALSO rejected (single-use code)
        replay_code = client.post(
            "/oauth/token",
            data={
                "grant_type": "authorization_code",
                "client_id": client_id,
                "code": raw_code,
                "redirect_uri": redirect_uri,
                "code_verifier": verifier,
            },
        )
        assert replay_code.status_code == 400
        assert replay_code.json()["error"] == "invalid_grant"

        # Expired access token rejected 401 on /mcp
        exp_token = "jsi_oat_expired_test_token_12345"
        oauth_db.tables["mcp_oauth_tokens"].append(
            {
                "family_id": "fam-exp",
                "client_id": client_id,
                "client_name": "Claude",
                "user_id": user_id,
                "access_token_hash": hash_oauth_secret(exp_token),
                "refresh_token_hash": hash_oauth_secret("jsi_ort_expired_test_12345"),
                "scope": "mcp:tools",
                "resource": "http://testserver/mcp",
                "access_expires_at": (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat(),
                "refresh_expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
            }
        )
        exp_resp = client.post("/mcp", headers=_mcp_headers(exp_token), json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert exp_resp.status_code == 401

        # Resource mismatch rejected 401 on /mcp
        other_res_token = "jsi_oat_other_resource_12345"
        oauth_db.tables["mcp_oauth_tokens"].append(
            {
                "family_id": "fam-res",
                "client_id": client_id,
                "client_name": "Claude",
                "user_id": user_id,
                "access_token_hash": hash_oauth_secret(other_res_token),
                "refresh_token_hash": hash_oauth_secret("jsi_ort_other_res_12345"),
                "scope": "mcp:tools",
                "resource": "https://other-host.example/mcp",
                "access_expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                "refresh_expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
            }
        )
        res_mismatch = client.post(
            "/mcp",
            headers=_mcp_headers(other_res_token),
            json={"jsonrpc": "2.0", "id": 2, "method": "initialize"},
        )
        assert res_mismatch.status_code == 401


# =====================================================================
# 5. Refresh Token Rotation, Replay Family Revocation & PAT Compatibility
# =====================================================================


def test_refresh_rotation_replay_revokes_family_and_pat_stays_compatible(oauth_db):
    user_id = "11111111-1111-4111-8111-111111111104"
    oauth_db.tables["profiles"].append({"id": user_id})
    verifier, challenge = _pkce_pair()
    redirect_uri = "https://chatgpt.com/connector_platform_oauth_redirect"

    with TestClient(app) as client:
        client_id = client.post(
            "/oauth/register",
            json={"client_name": "ChatGPT", "redirect_uris": [redirect_uri]},
        ).json()["client_id"]

        auth_res = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": client_id,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            },
            follow_redirects=False,
        )
        req_id = urllib.parse.parse_qs(urllib.parse.urlsplit(auth_res.headers["location"]).query)["mcp_oauth"][0]
        app.dependency_overrides[get_current_user_id] = lambda: user_id
        raw_code = urllib.parse.parse_qs(
            urllib.parse.urlsplit(
                client.post("/oauth/authorize/decision", json={"request_id": req_id, "approved": True}).json()[
                    "redirect_url"
                ]
            ).query
        )["code"][0]

        t1 = client.post(
            "/oauth/token",
            data={
                "grant_type": "authorization_code",
                "client_id": client_id,
                "code": raw_code,
                "redirect_uri": redirect_uri,
                "code_verifier": verifier,
            },
        ).json()

        # Rotate refresh token
        t2_resp = client.post(
            "/oauth/token",
            data={
                "grant_type": "refresh_token",
                "client_id": client_id,
                "refresh_token": t1["refresh_token"],
            },
        )
        assert t2_resp.status_code == 200
        t2 = t2_resp.json()
        assert t2["access_token"] != t1["access_token"]
        assert t2["refresh_token"] != t1["refresh_token"]

        # Old access token is immediately inactive
        old_mcp = client.post(
            "/mcp",
            headers=_mcp_headers(t1["access_token"]),
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize"},
        )
        assert old_mcp.status_code == 401

        # New access token works
        new_mcp = client.post(
            "/mcp",
            headers=_mcp_headers(t2["access_token"]),
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "initialize",
                "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}},
            },
        )
        assert new_mcp.status_code == 200

        # Replay old refresh_token -> 400 invalid_grant AND entire family revoked (t2 becomes 401!)
        replay = client.post(
            "/oauth/token",
            data={
                "grant_type": "refresh_token",
                "client_id": client_id,
                "refresh_token": t1["refresh_token"],
            },
        )
        assert replay.status_code == 400
        assert replay.json()["error"] == "invalid_grant"

        revoked_mcp = client.post(
            "/mcp",
            headers=_mcp_headers(t2["access_token"]),
            json={"jsonrpc": "2.0", "id": 3, "method": "initialize"},
        )
        assert revoked_mcp.status_code == 401

        # Backward compatibility: jsi_live_ PAT in api_tokens still works on /mcp
        pat = "jsi_live_backward_compat_token_999"
        oauth_db.tables["api_tokens"].append(
            {
                "id": "pat-1",
                "user_id": user_id,
                "token_hash": hash_oauth_secret(pat),
                "token_prefix": pat[:16],
                "name": "Cursor",
            }
        )
        pat_mcp = client.post(
            "/mcp",
            headers=_mcp_headers(pat),
            json={
                "jsonrpc": "2.0",
                "id": 4,
                "method": "initialize",
                "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "cursor", "version": "1"}},
            },
        )
        assert pat_mcp.status_code == 200


# =====================================================================
# 6. Management APIs, Revoke, Account Deletion & 0017 Schema Parity
# =====================================================================


def test_mcp_management_endpoints_revoke_and_delete_account_cleanup(oauth_db):
    user_a = "11111111-1111-4111-8111-111111111105"
    user_b = "11111111-1111-4111-8111-111111111106"
    oauth_db.tables["profiles"].extend([{"id": user_a}, {"id": user_b}])
    verifier, challenge = _pkce_pair()
    manual_redirect = "https://gemini.google.com/manual/redirect"

    with TestClient(app) as client:
        # User A creates manual OAuth client
        app.dependency_overrides[get_current_user_id] = lambda: user_a
        manual_resp = client.post(
            "/api/mcp/oauth-clients",
            json={"name": "Gemini Manual", "redirect_uri": manual_redirect},
        )
        assert manual_resp.status_code == 201
        manual = manual_resp.json()
        assert manual["client_id"].startswith("jsi_cli_")
        assert manual["client_secret"].startswith("jsi_cs_")

        # Complete PKCE + confidential client_secret_post handshake
        auth_res = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": manual["client_id"],
                "redirect_uri": manual_redirect,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            },
            follow_redirects=False,
        )
        req_id = urllib.parse.parse_qs(urllib.parse.urlsplit(auth_res.headers["location"]).query)["mcp_oauth"][0]
        raw_code = urllib.parse.parse_qs(
            urllib.parse.urlsplit(
                client.post("/oauth/authorize/decision", json={"request_id": req_id, "approved": True}).json()[
                    "redirect_url"
                ]
            ).query
        )["code"][0]

        tok = client.post(
            "/oauth/token",
            data={
                "grant_type": "authorization_code",
                "client_id": manual["client_id"],
                "client_secret": manual["client_secret"],
                "code": raw_code,
                "redirect_uri": manual_redirect,
                "code_verifier": verifier,
            },
        )
        assert tok.status_code == 200
        tok_data = tok.json()

        # GET /api/mcp/connections lists connection & manual client without secret hashes
        conns = client.get("/api/mcp/connections")
        assert conns.status_code == 200
        conns_json = conns.json()
        assert len(conns_json["connections"]) == 1
        assert len(conns_json["oauth_clients"]) == 1
        assert "client_secret_hash" not in json.dumps(conns_json)
        family_id = conns_json["connections"][0]["family_id"]

        # User B cannot revoke User A's connection or manual client
        app.dependency_overrides[get_current_user_id] = lambda: user_b
        assert client.delete(f"/api/mcp/connections/{family_id}").status_code == 404
        assert client.delete(f"/api/mcp/oauth-clients/{manual['client_id']}").status_code == 404

        # RFC 7009 /oauth/revoke revokes grant family and returns 200
        rev_resp = client.post("/oauth/revoke", data={"token": tok_data["refresh_token"]})
        assert rev_resp.status_code == 200
        assert (
            client.post(
                "/mcp",
                headers=_mcp_headers(tok_data["access_token"]),
                json={"jsonrpc": "2.0", "id": 1, "method": "initialize"},
            ).status_code
            == 401
        )

        # User A revokes manual client
        app.dependency_overrides[get_current_user_id] = lambda: user_a
        del_cli = client.delete(f"/api/mcp/oauth-clients/{manual['client_id']}")
        assert del_cli.status_code == 200
        assert client.get("/api/mcp/connections").json()["oauth_clients"] == []

        # Seed User A + User B rows across all OAuth tables and verify DELETE /api/auth/me isolation
        oauth_db.tables["mcp_oauth_codes"].extend(
            [
                {"code_hash": "h_a", "client_id": manual["client_id"], "user_id": user_a, "redirect_uri": manual_redirect, "code_challenge": challenge},
                {"code_hash": "h_b", "client_id": manual["client_id"], "user_id": user_b, "redirect_uri": manual_redirect, "code_challenge": challenge},
            ]
        )
        oauth_db.tables["mcp_oauth_tokens"].append(
            {
                "family_id": "fam-b",
                "client_id": manual["client_id"],
                "client_name": "B Client",
                "user_id": user_b,
                "access_token_hash": "oat_b",
                "refresh_token_hash": "ort_b",
                "access_expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
            }
        )
        oauth_db.tables["mcp_oauth_clients"].append(
            {
                "client_id": "jsi_cli_b_manual",
                "client_name": "B Manual",
                "redirect_uris": ["https://example.com/b"],
                "owner_user_id": user_b,
            }
        )

        del_me = client.delete("/api/auth/me")
        assert del_me.status_code == 200
        assert [r for r in oauth_db.tables["mcp_oauth_codes"] if r["user_id"] == user_a] == []
        assert [r for r in oauth_db.tables["mcp_oauth_tokens"] if r["user_id"] == user_a] == []
        assert [r for r in oauth_db.tables["mcp_oauth_clients"] if r.get("owner_user_id") == user_a] == []
        assert len([r for r in oauth_db.tables["mcp_oauth_codes"] if r["user_id"] == user_b]) == 1
        assert len([r for r in oauth_db.tables["mcp_oauth_tokens"] if r["user_id"] == user_b]) == 1
        assert len([r for r in oauth_db.tables["mcp_oauth_clients"] if r.get("owner_user_id") == user_b]) == 1


def test_migration_0017_schema_sql_and_local_db_parity():
    mig_sql = MIGRATION_0017.read_text(encoding="utf-8")
    schema_sql = SCHEMA_SQL.read_text(encoding="utf-8")

    for table_name in ("mcp_oauth_clients", "mcp_oauth_requests", "mcp_oauth_codes", "mcp_oauth_tokens"):
        assert table_name in ALL_TABLES
        assert f"create table if not exists public.{table_name}" in mig_sql.lower()
        assert f"create table if not exists public.{table_name}" in schema_sql.lower()
        assert f"alter table public.{table_name} enable row level security;" in mig_sql.lower()
        assert f"alter table public.{table_name} enable row level security;" in schema_sql.lower()

    assert "delete from public.mcp_oauth_codes where user_id = p_user_id;" in mig_sql.lower()
    assert "delete from public.mcp_oauth_tokens where user_id = p_user_id;" in mig_sql.lower()
    assert "delete from public.mcp_oauth_clients where owner_user_id = p_user_id;" in mig_sql.lower()
    assert "delete from public.mcp_oauth_codes where user_id = p_user_id;" in schema_sql.lower()
    assert "delete from public.mcp_oauth_tokens where user_id = p_user_id;" in schema_sql.lower()
    assert "delete from public.mcp_oauth_clients where owner_user_id = p_user_id;" in schema_sql.lower()

    # Zero bare auth.uid() in 0017 RLS policies (InitPlan optimization)
    bare_uid = re.findall(r"(?<!\(select\s)auth\.uid\(\)", mig_sql)
    assert bare_uid == []

    # Brain unit sanity checks
    assert validate_oauth_redirect_uri("http://localhost:3000/cb") == "http://localhost:3000/cb"
    assert validate_oauth_redirect_uri("http://[::1]:8080/cb") == "http://[::1]:8080/cb"
    verifier, challenge = _pkce_pair()
    assert verify_pkce_s256(verifier, challenge) is True
    assert normalize_mcp_resource("https://api.example.com/mcp/sse", "https://api.example.com") == "https://api.example.com/mcp"


def test_oauth_basic_auth_json_body_expiry_deleted_user_and_uuid_guards(oauth_db):
    from Ai.mcp_oauth_router import _extract_client_ip
    from Login.auth_dep import _DELETED_USER_IDS, mark_user_deleted
    from starlette.requests import Request as StarletteRequest

    user_id = "11111111-1111-4111-8111-111111111107"
    deleted_uid = "11111111-1111-4111-8111-111111111999"
    oauth_db.tables["profiles"].extend([{"id": user_id}, {"id": deleted_uid}])
    verifier, challenge = _pkce_pair()
    redirect_uri = "https://claude.ai/api/mcp/auth_callback"

    # Rightmost X-Forwarded-For IP prevents client spoofing
    fake_scope = {
        "type": "http",
        "headers": [(b"x-forwarded-for", b"1.2.3.4, 198.51.100.42")],
        "client": ("127.0.0.1", 12345),
    }
    assert _extract_client_ip(StarletteRequest(fake_scope)) == "198.51.100.42"

    with TestClient(app) as client:
        # 1. Non-UUID request_id & family_id return 404 (never 500 / 22P02)
        assert client.get("/oauth/requests/not-a-uuid").status_code == 404
        app.dependency_overrides[get_current_user_id] = lambda: user_id
        assert (
            client.post(
                "/oauth/authorize/decision",
                json={"request_id": "not-a-uuid", "approved": True},
            ).status_code
            == 404
        )
        assert client.delete("/api/mcp/connections/not-a-uuid").status_code == 404

        # 2. client_secret_basic + application/json token exchange
        reg = client.post(
            "/oauth/register",
            json={
                "client_name": "Basic Client",
                "redirect_uris": [redirect_uri],
                "token_endpoint_auth_method": "client_secret_basic",
            },
        ).json()
        cid = reg["client_id"]
        csec = reg["client_secret"]

        # Reject invalid PKCE chars and oversized state on /oauth/authorize
        bad_chal = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": cid,
                "redirect_uri": redirect_uri,
                "code_challenge": "+" * 43,
                "code_challenge_method": "S256",
            },
            follow_redirects=False,
        )
        assert bad_chal.status_code == 400

        bad_state = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": cid,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "state": "x" * 4097,
            },
            follow_redirects=False,
        )
        assert bad_state.status_code == 400

        auth_res = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": cid,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
            },
            follow_redirects=False,
        )
        req_id = urllib.parse.parse_qs(urllib.parse.urlsplit(auth_res.headers["location"]).query)["mcp_oauth"][0]
        raw_code = urllib.parse.parse_qs(
            urllib.parse.urlsplit(
                client.post("/oauth/authorize/decision", json={"request_id": req_id, "approved": True}).json()[
                    "redirect_url"
                ]
            ).query
        )["code"][0]

        # Wrong Basic secret rejected 401
        bad_basic = base64.b64encode(f"{cid}:wrong_secret".encode("utf-8")).decode("ascii")
        assert (
            client.post(
                "/oauth/token",
                headers={"Authorization": f"Basic {bad_basic}"},
                json={
                    "grant_type": "authorization_code",
                    "code": raw_code,
                    "redirect_uri": redirect_uri,
                    "code_verifier": verifier,
                },
            ).status_code
            == 401
        )

        # Valid Basic + JSON body succeeds
        good_basic = base64.b64encode(f"{cid}:{csec}".encode("utf-8")).decode("ascii")
        tok_resp = client.post(
            "/oauth/token",
            headers={"Authorization": f"Basic {good_basic}"},
            json={
                "grant_type": "authorization_code",
                "code": raw_code,
                "redirect_uri": redirect_uri,
                "code_verifier": verifier,
            },
        )
        assert tok_resp.status_code == 200
        oat = tok_resp.json()["access_token"]

        # Case-insensitive "bearer " scheme works on /mcp
        case_mcp = client.post(
            "/mcp",
            headers={
                "Authorization": f"bearer {oat}",
                "Accept": "application/json, text/event-stream",
            },
            json={
                "jsonrpc": "2.0",
                "id": 11,
                "method": "initialize",
                "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "b", "version": "1"}},
            },
        )
        assert case_mcp.status_code == 200

        # 3. Expired mcp_oauth_requests (410), expired mcp_oauth_codes (400), expired refresh_token (400)
        exp_req_id = "22222222-2222-4222-8222-222222222201"
        oauth_db.tables["mcp_oauth_requests"].append(
            {
                "id": exp_req_id,
                "client_id": cid,
                "redirect_uri": redirect_uri,
                "scope": "mcp:tools",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "expires_at": (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat(),
                "consumed_at": None,
            }
        )
        assert client.get(f"/oauth/requests/{exp_req_id}").status_code == 410
        assert (
            client.post("/oauth/authorize/decision", json={"request_id": exp_req_id, "approved": True}).status_code
            == 410
        )

        exp_code = "jsi_oc_expired_code_test"
        oauth_db.tables["mcp_oauth_codes"].append(
            {
                "code_hash": hash_oauth_secret(exp_code),
                "client_id": cid,
                "user_id": user_id,
                "redirect_uri": redirect_uri,
                "scope": "mcp:tools",
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "expires_at": (datetime.now(timezone.utc) - timedelta(seconds=5)).isoformat(),
                "used_at": None,
            }
        )
        exp_code_resp = client.post(
            "/oauth/token",
            headers={"Authorization": f"Basic {good_basic}"},
            data={
                "grant_type": "authorization_code",
                "code": exp_code,
                "redirect_uri": redirect_uri,
                "code_verifier": verifier,
            },
        )
        assert exp_code_resp.status_code == 400
        assert exp_code_resp.json()["error"] == "invalid_grant"

        exp_rt = "jsi_ort_expired_refresh_test"
        oauth_db.tables["mcp_oauth_tokens"].append(
            {
                "family_id": "33333333-3333-4333-8333-333333333301",
                "client_id": cid,
                "client_name": "Basic Client",
                "user_id": user_id,
                "access_token_hash": hash_oauth_secret("jsi_oat_exp_rt_test"),
                "refresh_token_hash": hash_oauth_secret(exp_rt),
                "scope": "mcp:tools",
                "resource": "http://testserver/mcp",
                "access_expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                "refresh_expires_at": (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat(),
                "rotated_at": None,
                "revoked_at": None,
            }
        )
        exp_rt_resp = client.post(
            "/oauth/token",
            headers={"Authorization": f"Basic {good_basic}"},
            data={"grant_type": "refresh_token", "refresh_token": exp_rt},
        )
        assert exp_rt_resp.status_code == 400
        assert exp_rt_resp.json()["error"] == "invalid_grant"

        # 4. Deleted user rejected on /mcp (401) and /oauth/token (400)
        del_oat = "jsi_oat_deleted_user_tok"
        del_ort = "jsi_ort_deleted_user_rt"
        oauth_db.tables["mcp_oauth_tokens"].append(
            {
                "family_id": "44444444-4444-4444-8444-444444444401",
                "client_id": cid,
                "client_name": "Basic Client",
                "user_id": deleted_uid,
                "access_token_hash": hash_oauth_secret(del_oat),
                "refresh_token_hash": hash_oauth_secret(del_ort),
                "scope": "mcp:tools",
                "resource": "http://testserver/mcp",
                "access_expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                "refresh_expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
                "rotated_at": None,
                "revoked_at": None,
            }
        )
        mark_user_deleted(deleted_uid)
        try:
            assert (
                client.post(
                    "/mcp",
                    headers=_mcp_headers(del_oat),
                    json={"jsonrpc": "2.0", "id": 12, "method": "initialize"},
                ).status_code
                == 401
            )
            del_rt_resp = client.post(
                "/oauth/token",
                headers={"Authorization": f"Basic {good_basic}"},
                data={"grant_type": "refresh_token", "refresh_token": del_ort},
            )
            assert del_rt_resp.status_code == 400
            assert del_rt_resp.json()["error"] == "invalid_grant"
        finally:
            _DELETED_USER_IDS.discard(deleted_uid)

        # 5. Concurrent refresh-vs-replay guard: if family already has a revoked row, refresh revokes new token & fails 400
        race_fam = "55555555-5555-4555-8555-555555555501"
        race_rt = "jsi_ort_race_active_row"
        oauth_db.tables["mcp_oauth_tokens"].extend(
            [
                {
                    "family_id": race_fam,
                    "client_id": cid,
                    "client_name": "Basic Client",
                    "user_id": user_id,
                    "access_token_hash": hash_oauth_secret("jsi_oat_race_prior_revoked"),
                    "refresh_token_hash": hash_oauth_secret("jsi_ort_race_prior_revoked"),
                    "scope": "mcp:tools",
                    "resource": "http://testserver/mcp",
                    "access_expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                    "refresh_expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
                    "rotated_at": datetime.now(timezone.utc).isoformat(),
                    "revoked_at": datetime.now(timezone.utc).isoformat(),
                },
                {
                    "family_id": race_fam,
                    "client_id": cid,
                    "client_name": "Basic Client",
                    "user_id": user_id,
                    "access_token_hash": hash_oauth_secret("jsi_oat_race_active"),
                    "refresh_token_hash": hash_oauth_secret(race_rt),
                    "scope": "mcp:tools",
                    "resource": "http://testserver/mcp",
                    "access_expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
                    "refresh_expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
                    "rotated_at": None,
                    "revoked_at": None,
                },
            ]
        )
        race_resp = client.post(
            "/oauth/token",
            headers={"Authorization": f"Basic {good_basic}"},
            data={"grant_type": "refresh_token", "refresh_token": race_rt},
        )
        assert race_resp.status_code == 400
        assert race_resp.json()["error"] == "invalid_grant"
        assert all(
            row.get("revoked_at") is not None
            for row in oauth_db.tables["mcp_oauth_tokens"]
            if row.get("family_id") == race_fam
        )


def test_mcp_root_endpoint_avoids_redirect_behind_render_host(oauth_db):
    user_id = "11111111-1111-4111-8111-111111111108"
    oauth_db.tables["profiles"].append({"id": user_id})
    pat = "jsi_live_render_no_redirect_token"
    oauth_db.tables["api_tokens"].append(
        {
            "id": "pat-no-redir",
            "user_id": user_id,
            "token_hash": hash_oauth_secret(pat),
            "token_prefix": pat[:16],
            "name": "Gemini Web",
        }
    )

    render_headers = {
        "Host": "just-save-it-api.onrender.com",
        "X-Forwarded-Proto": "https",
        "Accept": "application/json, text/event-stream",
    }
    with TestClient(app) as client:
        unauth_resp = client.post(
            "/mcp",
            follow_redirects=False,
            headers=render_headers,
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize"},
        )
        assert unauth_resp.status_code == 401
        assert "resource_metadata=" in (unauth_resp.headers.get("www-authenticate") or "")

        auth_resp = client.post(
            "/mcp",
            follow_redirects=False,
            headers={**render_headers, "Authorization": f"Bearer {pat}"},
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "gemini", "version": "1.0"},
                },
            },
        )
        assert auth_resp.status_code == 200
        assert auth_resp.json()["result"]["serverInfo"]["name"] == "Sherlink MCP Server"


def test_oauth_authorize_accepts_long_gemini_state_and_rejects_oversized(oauth_db):
    user_id = "11111111-1111-4111-8111-111111111109"
    oauth_db.tables["profiles"].append({"id": user_id})

    redirect_uri = "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-test"
    _, challenge = _pkce_pair()
    long_state = "g_" + ("A" * 1600)
    max_state = "m_" + ("B" * 4094)
    too_long_state = "x" * 4097

    with TestClient(app) as client:
        reg = client.post(
            "/oauth/register",
            json={
                "client_name": "Google",
                "redirect_uris": [redirect_uri],
                "token_endpoint_auth_method": "client_secret_post",
                "grant_types": ["authorization_code", "refresh_token"],
            },
        )
        assert reg.status_code == 201
        cid = reg.json()["client_id"]

        # 1. Long Google/Gemini-style state (1602 chars) + root-origin resource succeeds
        auth_ok = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": cid,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "state": long_state,
                "resource": "http://testserver",
            },
            follow_redirects=False,
        )
        assert auth_ok.status_code == 302
        consent_loc = auth_ok.headers["location"]
        req_id = urllib.parse.parse_qs(urllib.parse.urlsplit(consent_loc).query)["mcp_oauth"][0]

        app.dependency_overrides[get_current_user_id] = lambda: user_id
        try:
            dec = client.post(
                "/oauth/authorize/decision",
                json={"request_id": req_id, "approved": True},
            )
            assert dec.status_code == 200
            cb_qs = urllib.parse.parse_qs(urllib.parse.urlsplit(dec.json()["redirect_url"]).query)
            assert cb_qs["state"][0] == long_state
            assert cb_qs["code"][0].startswith("jsi_oc_")
        finally:
            app.dependency_overrides.pop(get_current_user_id, None)

        # 2. Exact 4096-char boundary succeeds
        auth_boundary = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": cid,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "state": max_state,
            },
            follow_redirects=False,
        )
        assert auth_boundary.status_code == 302

        # 3. 4097 chars (> MAX_OAUTH_STATE_LENGTH) is rejected cleanly
        auth_too_long = client.get(
            "/oauth/authorize",
            params={
                "response_type": "code",
                "client_id": cid,
                "redirect_uri": redirect_uri,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "state": too_long_state,
            },
            follow_redirects=False,
        )
        assert auth_too_long.status_code == 400
        assert auth_too_long.json()["error"] == "invalid_request"
        assert "state" in auth_too_long.json()["error_description"].lower()
