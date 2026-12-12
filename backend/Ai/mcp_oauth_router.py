"""FastAPI controllers for Sherlink MCP OAuth 2.1 Discovery, DCR, PKCE Flow, and Management."""

from __future__ import annotations

import base64
from datetime import timedelta
import json
import logging
import secrets
from typing import Any, Dict, List, Optional, Tuple
import urllib.parse
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, Field

from Database.client import get_db
from Database.text_hygiene import clean_text_field
from Login.auth_dep import get_current_user_id, is_user_deleted
from Unfurl.security import SlidingWindowRateLimiter
from .mcp_oauth_brain import (
    ALLOWED_AUTH_METHODS,
    ALLOWED_GRANT_TYPES,
    DEFAULT_SCOPE,
    MAX_OAUTH_STATE_LENGTH,
    OAUTH_CODE_TTL_SECONDS,
    OAUTH_REQUEST_TTL_SECONDS,
    hash_oauth_secret,
    is_valid_pkce_challenge,
    mint_client_credentials,
    mint_oauth_token_pair,
    normalize_mcp_resource,
    normalize_scope,
    parse_utc_iso,
    resolve_app_url,
    resolve_public_api_origin,
    utc_now,
    validate_oauth_redirect_uri,
    validate_redirect_uris_list,
    verify_pkce_s256,
    verify_secret_hash,
)

logger = logging.getLogger("just_save_it.mcp.oauth_router")

well_known_router = APIRouter(tags=["MCP OAuth 2.1 Discovery"])
oauth_router = APIRouter(prefix="/oauth", tags=["MCP OAuth 2.1"])
mcp_management_router = APIRouter(prefix="/api/mcp", tags=["MCP Connections"])

dcr_rate_limiter = SlidingWindowRateLimiter(
    max_requests=20,
    window_seconds=3600,
    name="mcp_oauth_dcr",
)


class OAuthDecisionRequest(BaseModel):
    request_id: str = Field(..., min_length=1, max_length=128)
    approved: bool


class ManualOAuthClientCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    redirect_uri: str = Field(..., min_length=1, max_length=2048)


def _oauth_error_response(
    status_code: int,
    error: str,
    description: str,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"error": error, "error_description": description},
        headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
    )


def _extract_client_ip(request: Request) -> str:
    raw_xff = request.headers.get("x-forwarded-for") or ""
    xff_parts = [part.strip() for part in raw_xff.split(",") if part.strip()]
    if xff_parts:
        return xff_parts[-1]
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _validate_uuid_or_404(value: str, detail: str) -> str:
    clean = str(value or "").strip()
    try:
        return str(uuid.UUID(clean))
    except (ValueError, AttributeError, TypeError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail) from exc


def _append_query_params(base_url: str, params: Dict[str, str]) -> str:
    parsed = urllib.parse.urlsplit(base_url)
    existing = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    merged = existing + [(k, v) for k, v in params.items() if v is not None]
    encoded = urllib.parse.urlencode(merged)
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, encoded, ""))


async def _parse_oauth_form_or_json(request: Request) -> Dict[str, Any]:
    raw_body = await request.body()
    if not raw_body:
        return {}
    content_type = (request.headers.get("content-type") or "").lower()
    text = raw_body.decode("utf-8", errors="replace").strip()
    if "application/json" in content_type or text.startswith("{"):
        try:
            parsed = json.loads(text)
            return parsed if isinstance(parsed, dict) else {}
        except ValueError:
            return {}
    pairs = urllib.parse.parse_qs(text, keep_blank_values=True)
    return {k: vals[0] if vals else "" for k, vals in pairs.items()}


def _extract_basic_credentials(auth_header: Optional[str]) -> Tuple[Optional[str], Optional[str]]:
    if not auth_header or not auth_header.strip().lower().startswith("basic "):
        return None, None
    encoded = auth_header.strip().split(" ", 1)[1].strip()
    try:
        decoded = base64.b64decode(encoded, validate=True).decode("utf-8")
    except Exception:
        return None, None
    if ":" not in decoded:
        return None, None
    raw_id, raw_secret = decoded.split(":", 1)
    return urllib.parse.unquote_plus(raw_id), urllib.parse.unquote_plus(raw_secret)


def _fetch_active_client(db: Any, client_id: str) -> Optional[Dict[str, Any]]:
    if not client_id:
        return None
    res = (
        db.table("mcp_oauth_clients")
        .select("*")
        .eq("client_id", client_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        return None
    row = res.data[0]
    if row.get("revoked_at") is not None:
        return None
    return row


def _revoke_token_family(db: Any, family_id: str, now_iso: str) -> None:
    if not family_id:
        return
    db.table("mcp_oauth_tokens").update({"revoked_at": now_iso}).eq("family_id", family_id).is_(
        "revoked_at", "null"
    ).execute()


def _protected_resource_payload(api_origin: str) -> Dict[str, Any]:
    return {
        "resource": f"{api_origin}/mcp",
        "authorization_servers": [api_origin],
        "scopes_supported": [DEFAULT_SCOPE],
        "bearer_methods_supported": ["header"],
        "resource_name": "Sherlink MCP Server",
    }


def _authorization_server_payload(api_origin: str) -> Dict[str, Any]:
    return {
        "issuer": api_origin,
        "authorization_endpoint": f"{api_origin}/oauth/authorize",
        "token_endpoint": f"{api_origin}/oauth/token",
        "registration_endpoint": f"{api_origin}/oauth/register",
        "revocation_endpoint": f"{api_origin}/oauth/revoke",
        "scopes_supported": [DEFAULT_SCOPE],
        "response_types_supported": ["code"],
        "response_modes_supported": ["query"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "token_endpoint_auth_methods_supported": [
            "none",
            "client_secret_post",
            "client_secret_basic",
        ],
        "code_challenge_methods_supported": ["S256"],
        "client_id_metadata_document_supported": False,
    }


# ==================== RFC 9728 & RFC 8414 Well-Known Metadata ====================


@well_known_router.get("/.well-known/oauth-protected-resource")
@well_known_router.get("/.well-known/oauth-protected-resource/mcp")
def oauth_protected_resource_metadata(request: Request) -> Dict[str, Any]:
    """RFC 9728 Protected Resource Metadata pointing AI clients to this OAuth 2.1 AS."""
    return _protected_resource_payload(resolve_public_api_origin(request))


@well_known_router.get("/.well-known/oauth-authorization-server")
@well_known_router.get("/.well-known/openid-configuration")
def oauth_authorization_server_metadata(request: Request) -> Dict[str, Any]:
    """RFC 8414 OAuth 2.1 Authorization Server Metadata."""
    return _authorization_server_payload(resolve_public_api_origin(request))


# ==================== RFC 7591 Dynamic Client Registration ====================


@oauth_router.post("/register", status_code=status.HTTP_201_CREATED)
async def register_oauth_client(
    request: Request,
    db: Any = Depends(get_db),
) -> JSONResponse:
    """RFC 7591 Dynamic Client Registration for MCP OAuth 2.1 clients."""
    dcr_rate_limiter.enforce(_extract_client_ip(request))

    try:
        body = await request.json()
    except Exception:
        return _oauth_error_response(400, "invalid_client_metadata", "Request body must be valid JSON.")
    if not isinstance(body, dict):
        return _oauth_error_response(400, "invalid_client_metadata", "Request body must be a JSON object.")

    try:
        redirect_uris = validate_redirect_uris_list(body.get("redirect_uris"))
    except ValueError as exc:
        return _oauth_error_response(400, "invalid_redirect_uri", str(exc))

    auth_method = str(body.get("token_endpoint_auth_method") or "none").strip()
    if auth_method not in ALLOWED_AUTH_METHODS:
        return _oauth_error_response(
            400,
            "invalid_client_metadata",
            "token_endpoint_auth_method must be none, client_secret_post, or client_secret_basic.",
        )

    raw_grants = body.get("grant_types")
    if raw_grants is None:
        grant_types = ["authorization_code", "refresh_token"]
    elif (
        isinstance(raw_grants, list)
        and raw_grants
        and all(isinstance(g, str) and g in ALLOWED_GRANT_TYPES for g in raw_grants)
        and "authorization_code" in raw_grants
    ):
        grant_types = list(dict.fromkeys(raw_grants))
    else:
        return _oauth_error_response(
            400,
            "invalid_client_metadata",
            "grant_types must include authorization_code and only supported grants.",
        )

    raw_resp_types = body.get("response_types")
    if raw_resp_types is not None and (
        not isinstance(raw_resp_types, list) or "code" not in raw_resp_types
    ):
        return _oauth_error_response(
            400,
            "invalid_client_metadata",
            "response_types must include code.",
        )

    try:
        scope = normalize_scope(body.get("scope"))
    except ValueError as exc:
        return _oauth_error_response(400, "invalid_client_metadata", str(exc))

    raw_name = body.get("client_name")
    clean_name = clean_text_field(str(raw_name), unescape_html=False) if raw_name else ""
    client_name = (clean_name or "MCP Client")[:80]

    is_confidential = auth_method in ("client_secret_post", "client_secret_basic")
    creds = mint_client_credentials(is_confidential=is_confidential)
    now = utc_now()

    db.table("mcp_oauth_clients").insert(
        {
            "client_id": creds["client_id"],
            "client_secret_hash": creds["client_secret_hash"],
            "client_name": client_name,
            "redirect_uris": redirect_uris,
            "token_endpoint_auth_method": auth_method,
            "grant_types": grant_types,
            "scope": scope,
            "is_dynamic": True,
            "owner_user_id": None,
            "created_at": now.isoformat(),
        }
    ).execute()

    payload: Dict[str, Any] = {
        "client_id": creds["client_id"],
        "client_name": client_name,
        "redirect_uris": redirect_uris,
        "token_endpoint_auth_method": auth_method,
        "grant_types": grant_types,
        "response_types": ["code"],
        "scope": scope,
        "client_id_issued_at": int(now.timestamp()),
    }
    if creds["client_secret"] is not None:
        payload["client_secret"] = creds["client_secret"]
        payload["client_secret_expires_at"] = 0

    return JSONResponse(
        status_code=status.HTTP_201_CREATED,
        content=payload,
        headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
    )


# ==================== OAuth 2.1 Authorization & Consent Handoff ====================


@oauth_router.get("/authorize")
def authorize_oauth_start(
    request: Request,
    response_type: str = "",
    client_id: str = "",
    redirect_uri: str = "",
    code_challenge: str = "",
    code_challenge_method: str = "",
    state: Optional[str] = None,
    scope: Optional[str] = None,
    resource: Optional[str] = None,
    db: Any = Depends(get_db),
):
    """Validate OAuth 2.1 PKCE request and redirect browser to Sherlink Web Consent Card."""
    client = _fetch_active_client(db, client_id.strip())
    if client is None:
        return _oauth_error_response(400, "invalid_client", "Unknown or revoked client_id.")

    registered_uris = client.get("redirect_uris") or []
    clean_redirect = redirect_uri.strip()
    if not clean_redirect or clean_redirect not in registered_uris:
        return _oauth_error_response(
            400,
            "invalid_redirect_uri",
            "redirect_uri does not match registered client redirect_uris.",
        )
    try:
        validate_oauth_redirect_uri(clean_redirect)
    except ValueError as exc:
        return _oauth_error_response(400, "invalid_redirect_uri", str(exc))

    if response_type != "code":
        return _oauth_error_response(400, "unsupported_response_type", "response_type must be code.")

    if code_challenge_method != "S256" or not is_valid_pkce_challenge(code_challenge):
        return _oauth_error_response(
            400,
            "invalid_request",
            "PKCE S256 code_challenge and code_challenge_method=S256 are required.",
        )

    if state is not None and len(state) > MAX_OAUTH_STATE_LENGTH:
        return _oauth_error_response(400, "invalid_request", "state exceeds maximum allowed length.")

    try:
        clean_scope = normalize_scope(scope)
        api_origin = resolve_public_api_origin(request)
        clean_resource = normalize_mcp_resource(resource, api_origin)
    except ValueError as exc:
        return _oauth_error_response(400, "invalid_request", str(exc))

    now = utc_now()
    request_id = str(uuid.uuid4())
    expires_at = (now + timedelta(seconds=OAUTH_REQUEST_TTL_SECONDS)).isoformat()

    db.table("mcp_oauth_requests").insert(
        {
            "id": request_id,
            "client_id": client["client_id"],
            "redirect_uri": clean_redirect,
            "scope": clean_scope,
            "state": state,
            "code_challenge": code_challenge.strip(),
            "code_challenge_method": "S256",
            "resource": clean_resource,
            "expires_at": expires_at,
            "consumed_at": None,
            "created_at": now.isoformat(),
        }
    ).execute()

    consent_url = f"{resolve_app_url()}/?{urllib.parse.urlencode({'mcp_oauth': request_id})}"
    return RedirectResponse(url=consent_url, status_code=status.HTTP_302_FOUND)


@oauth_router.get("/requests/{request_id}")
def get_oauth_request_preview(
    request_id: str,
    db: Any = Depends(get_db),
) -> Dict[str, Any]:
    """Return sanitized metadata for a pending OAuth consent request (no PII)."""
    clean_request_id = _validate_uuid_or_404(request_id, "OAuth request not found.")
    res = (
        db.table("mcp_oauth_requests")
        .select("id, client_id, redirect_uri, scope, expires_at, consumed_at")
        .eq("id", clean_request_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="OAuth request not found.")

    req_row = res.data[0]
    if req_row.get("consumed_at") is not None:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="OAuth request has already been used.")

    expires_at = parse_utc_iso(req_row.get("expires_at"))
    if expires_at is None or expires_at <= utc_now():
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="OAuth request has expired.")

    client = _fetch_active_client(db, str(req_row.get("client_id") or ""))
    if client is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="OAuth client is no longer active.")

    redirect_host = urllib.parse.urlsplit(str(req_row.get("redirect_uri") or "")).netloc
    return {
        "request_id": str(req_row["id"]),
        "client_name": str(client.get("client_name") or "MCP Client"),
        "redirect_host": redirect_host,
        "scope": str(req_row.get("scope") or DEFAULT_SCOPE),
        "expires_at": req_row.get("expires_at"),
    }


@oauth_router.post("/authorize/decision")
def decide_oauth_consent(
    body: OAuthDecisionRequest,
    user_id: str = Depends(get_current_user_id),
    db: Any = Depends(get_db),
) -> Dict[str, str]:
    """Consume pending OAuth request and issue single-use authorization code or access_denied."""
    clean_request_id = _validate_uuid_or_404(body.request_id, "OAuth request not found or already consumed.")
    now = utc_now()
    now_iso = now.isoformat()

    consumed_res = (
        db.table("mcp_oauth_requests")
        .update({"consumed_at": now_iso})
        .eq("id", clean_request_id)
        .is_("consumed_at", "null")
        .execute()
    )
    if not consumed_res.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="OAuth request not found or already consumed.",
        )

    req_row = consumed_res.data[0]
    expires_at = parse_utc_iso(req_row.get("expires_at"))
    if expires_at is None or expires_at <= now:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="OAuth request has expired.")

    client = _fetch_active_client(db, str(req_row.get("client_id") or ""))
    if client is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth client has been revoked.")

    redirect_uri = str(req_row.get("redirect_uri") or "")
    if redirect_uri not in (client.get("redirect_uris") or []):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid OAuth redirect_uri.")

    state = req_row.get("state")
    if not body.approved:
        deny_params: Dict[str, str] = {
            "error": "access_denied",
            "error_description": "User denied the authorization request.",
        }
        if state:
            deny_params["state"] = str(state)
        return {"redirect_url": _append_query_params(redirect_uri, deny_params)}

    raw_code = f"jsi_oc_{secrets.token_urlsafe(32)}"
    code_hash = hash_oauth_secret(raw_code)
    code_expires_at = (now + timedelta(seconds=OAUTH_CODE_TTL_SECONDS)).isoformat()

    db.table("mcp_oauth_codes").insert(
        {
            "code_hash": code_hash,
            "client_id": client["client_id"],
            "user_id": user_id,
            "redirect_uri": redirect_uri,
            "scope": str(req_row.get("scope") or DEFAULT_SCOPE),
            "code_challenge": str(req_row.get("code_challenge") or ""),
            "code_challenge_method": "S256",
            "resource": req_row.get("resource"),
            "expires_at": code_expires_at,
            "used_at": None,
            "created_at": now_iso,
        }
    ).execute()

    ok_params: Dict[str, str] = {"code": raw_code}
    if state:
        ok_params["state"] = str(state)
    return {"redirect_url": _append_query_params(redirect_uri, ok_params)}


# ==================== OAuth 2.1 Token & Revocation Endpoints ====================


def _authenticate_token_client(
    db: Any,
    request: Request,
    params: Dict[str, Any],
) -> Tuple[Optional[Dict[str, Any]], Optional[JSONResponse]]:
    basic_id, basic_secret = _extract_basic_credentials(request.headers.get("authorization"))
    body_id = str(params.get("client_id") or "").strip() or None
    body_secret = str(params.get("client_secret") or "").strip() or None

    if basic_id and body_id and basic_id != body_id:
        return None, _oauth_error_response(401, "invalid_client", "Conflicting client_id credentials.")

    client_id = basic_id or body_id or ""
    client = _fetch_active_client(db, client_id)
    if client is None:
        return None, _oauth_error_response(401, "invalid_client", "Unknown or revoked OAuth client.")

    auth_method = str(client.get("token_endpoint_auth_method") or "none")
    if auth_method == "none":
        return client, None

    supplied_secret = basic_secret if auth_method == "client_secret_basic" else (body_secret or basic_secret)
    if not verify_secret_hash(supplied_secret, client.get("client_secret_hash")):
        return None, _oauth_error_response(401, "invalid_client", "Invalid client credentials.")

    return client, None


@oauth_router.post("/token")
async def exchange_oauth_token(
    request: Request,
    db: Any = Depends(get_db),
) -> JSONResponse:
    """Exchange authorization_code (PKCE S256) or refresh_token with rotation replay protection."""
    params = await _parse_oauth_form_or_json(request)
    grant_type = str(params.get("grant_type") or "").strip()

    client, err_resp = _authenticate_token_client(db, request, params)
    if err_resp is not None or client is None:
        return err_resp or _oauth_error_response(401, "invalid_client", "Client authentication failed.")

    now = utc_now()
    now_iso = now.isoformat()
    api_origin = resolve_public_api_origin(request)

    if grant_type == "authorization_code":
        raw_code = str(params.get("code") or "").strip()
        redirect_uri = str(params.get("redirect_uri") or "").strip()
        code_verifier = str(params.get("code_verifier") or "").strip()
        if not raw_code or not redirect_uri or not code_verifier:
            return _oauth_error_response(
                400,
                "invalid_request",
                "code, redirect_uri, and code_verifier are required.",
            )

        code_hash = hash_oauth_secret(raw_code)
        used_res = (
            db.table("mcp_oauth_codes")
            .update({"used_at": now_iso})
            .eq("code_hash", code_hash)
            .is_("used_at", "null")
            .execute()
        )
        if not used_res.data:
            return _oauth_error_response(
                400,
                "invalid_grant",
                "Authorization code is invalid or has already been used.",
            )

        code_row = used_res.data[0]
        if code_row.get("client_id") != client["client_id"]:
            return _oauth_error_response(400, "invalid_grant", "Authorization code client mismatch.")
        if code_row.get("redirect_uri") != redirect_uri:
            return _oauth_error_response(400, "invalid_grant", "Authorization code redirect_uri mismatch.")

        expires_at = parse_utc_iso(code_row.get("expires_at"))
        if expires_at is None or expires_at <= now:
            return _oauth_error_response(400, "invalid_grant", "Authorization code has expired.")

        if not verify_pkce_s256(code_verifier, str(code_row.get("code_challenge") or "")):
            return _oauth_error_response(400, "invalid_grant", "PKCE code_verifier verification failed.")

        req_resource = params.get("resource")
        if req_resource:
            try:
                norm_req_res = normalize_mcp_resource(str(req_resource), api_origin)
            except ValueError as exc:
                return _oauth_error_response(400, "invalid_target", str(exc))
            if code_row.get("resource") and norm_req_res != code_row.get("resource"):
                return _oauth_error_response(400, "invalid_target", "Resource parameter mismatch.")

        user_id = str(code_row.get("user_id") or "")
        if not user_id or is_user_deleted(user_id):
            return _oauth_error_response(400, "invalid_grant", "User account is no longer active.")

        pair = mint_oauth_token_pair()
        family_id = str(uuid.uuid4())
        scope = str(code_row.get("scope") or DEFAULT_SCOPE)
        db.table("mcp_oauth_tokens").insert(
            {
                "family_id": family_id,
                "client_id": client["client_id"],
                "client_name": client.get("client_name") or "MCP Client",
                "user_id": user_id,
                "access_token_hash": pair["access_token_hash"],
                "refresh_token_hash": pair["refresh_token_hash"],
                "scope": scope,
                "resource": code_row.get("resource") or f"{api_origin}/mcp",
                "access_expires_at": pair["access_expires_at"],
                "refresh_expires_at": pair["refresh_expires_at"],
                "last_used_at": None,
                "rotated_at": None,
                "revoked_at": None,
                "created_at": now_iso,
            }
        ).execute()

        return JSONResponse(
            status_code=200,
            content={
                "access_token": pair["access_token"],
                "token_type": "Bearer",
                "expires_in": pair["expires_in"],
                "refresh_token": pair["refresh_token"],
                "scope": scope,
            },
            headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
        )

    if grant_type == "refresh_token":
        raw_refresh = str(params.get("refresh_token") or "").strip()
        if not raw_refresh:
            return _oauth_error_response(400, "invalid_request", "refresh_token is required.")

        refresh_hash = hash_oauth_secret(raw_refresh)
        rotated_res = (
            db.table("mcp_oauth_tokens")
            .update({"rotated_at": now_iso})
            .eq("refresh_token_hash", refresh_hash)
            .is_("rotated_at", "null")
            .is_("revoked_at", "null")
            .execute()
        )
        if not rotated_res.data:
            existing_res = (
                db.table("mcp_oauth_tokens")
                .select("id, family_id, rotated_at, revoked_at")
                .eq("refresh_token_hash", refresh_hash)
                .limit(1)
                .execute()
            )
            if existing_res.data:
                existing = existing_res.data[0]
                if existing.get("rotated_at") is not None or existing.get("revoked_at") is not None:
                    _revoke_token_family(db, str(existing.get("family_id") or ""), now_iso)
            return _oauth_error_response(
                400,
                "invalid_grant",
                "Refresh token is invalid, rotated, or revoked.",
            )

        old_row = rotated_res.data[0]
        family_id = str(old_row.get("family_id") or "")

        if old_row.get("client_id") != client["client_id"]:
            _revoke_token_family(db, family_id, now_iso)
            return _oauth_error_response(400, "invalid_grant", "Refresh token client mismatch.")

        refresh_exp = parse_utc_iso(old_row.get("refresh_expires_at"))
        if refresh_exp is None or refresh_exp <= now:
            _revoke_token_family(db, family_id, now_iso)
            return _oauth_error_response(400, "invalid_grant", "Refresh token has expired.")

        user_id = str(old_row.get("user_id") or "")
        if not user_id or is_user_deleted(user_id):
            _revoke_token_family(db, family_id, now_iso)
            return _oauth_error_response(400, "invalid_grant", "User account is no longer active.")

        pair = mint_oauth_token_pair()
        scope = str(old_row.get("scope") or DEFAULT_SCOPE)
        db.table("mcp_oauth_tokens").insert(
            {
                "family_id": family_id,
                "client_id": client["client_id"],
                "client_name": old_row.get("client_name") or client.get("client_name") or "MCP Client",
                "user_id": user_id,
                "access_token_hash": pair["access_token_hash"],
                "refresh_token_hash": pair["refresh_token_hash"],
                "scope": scope,
                "resource": old_row.get("resource") or f"{api_origin}/mcp",
                "access_expires_at": pair["access_expires_at"],
                "refresh_expires_at": pair["refresh_expires_at"],
                "last_used_at": None,
                "rotated_at": None,
                "revoked_at": None,
                "created_at": now_iso,
            }
        ).execute()

        # Guard against concurrent refresh-vs-replay race where another thread revoked the family mid-flight
        compromised = (
            db.table("mcp_oauth_tokens")
            .select("id")
            .eq("family_id", family_id)
            .not_.is_("revoked_at", "null")
            .limit(1)
            .execute()
        )
        if compromised.data:
            _revoke_token_family(db, family_id, now_iso)
            return _oauth_error_response(
                400,
                "invalid_grant",
                "Refresh token family was revoked due to concurrent replay.",
            )

        return JSONResponse(
            status_code=200,
            content={
                "access_token": pair["access_token"],
                "token_type": "Bearer",
                "expires_in": pair["expires_in"],
                "refresh_token": pair["refresh_token"],
                "scope": scope,
            },
            headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
        )

    return _oauth_error_response(
        400,
        "unsupported_grant_type",
        "Supported grant_type values are authorization_code and refresh_token.",
    )


@oauth_router.post("/revoke")
async def revoke_oauth_token(
    request: Request,
    db: Any = Depends(get_db),
) -> JSONResponse:
    """RFC 7009 token revocation (revokes the full grant family; always returns 200)."""
    params = await _parse_oauth_form_or_json(request)
    raw_token = str(params.get("token") or "").strip()
    if raw_token:
        token_hash = hash_oauth_secret(raw_token)
        now_iso = utc_now().isoformat()
        for col in ("refresh_token_hash", "access_token_hash"):
            res = (
                db.table("mcp_oauth_tokens")
                .select("family_id")
                .eq(col, token_hash)
                .limit(1)
                .execute()
            )
            if res.data:
                _revoke_token_family(db, str(res.data[0].get("family_id") or ""), now_iso)
                break

    return JSONResponse(
        status_code=200,
        content={"revoked": True},
        headers={"Cache-Control": "no-store", "Pragma": "no-cache"},
    )


# ==================== Authenticated MCP Connection & Manual Client Management ====================


@mcp_management_router.get("/connections")
def list_mcp_connections(
    request: Request,
    user_id: str = Depends(get_current_user_id),
    db: Any = Depends(get_db),
) -> Dict[str, Any]:
    """List active OAuth 2.1 AI app grants and manual OAuth clients for the authenticated user."""
    now = utc_now()
    tok_res = (
        db.table("mcp_oauth_tokens")
        .select("family_id, client_id, client_name, scope, created_at, last_used_at, access_expires_at, refresh_expires_at, rotated_at, revoked_at")
        .eq("user_id", user_id)
        .execute()
    )

    by_family: Dict[str, Dict[str, Any]] = {}
    for row in tok_res.data or []:
        if row.get("revoked_at") is not None or row.get("rotated_at") is not None:
            continue
        refresh_exp = parse_utc_iso(row.get("refresh_expires_at"))
        if refresh_exp is not None and refresh_exp <= now:
            continue
        fid = str(row.get("family_id") or "")
        if not fid:
            continue
        existing = by_family.get(fid)
        candidate = {
            "family_id": fid,
            "client_id": row.get("client_id"),
            "client_name": row.get("client_name") or "MCP Client",
            "scope": row.get("scope") or DEFAULT_SCOPE,
            "created_at": row.get("created_at"),
            "last_used_at": row.get("last_used_at"),
            "access_expires_at": row.get("access_expires_at"),
            "refresh_expires_at": row.get("refresh_expires_at"),
        }
        if existing is None or str(candidate.get("created_at") or "") > str(existing.get("created_at") or ""):
            by_family[fid] = candidate

    connections = sorted(
        by_family.values(),
        key=lambda item: str(item.get("created_at") or ""),
        reverse=True,
    )

    cli_res = (
        db.table("mcp_oauth_clients")
        .select("client_id, client_name, redirect_uris, token_endpoint_auth_method, scope, created_at, revoked_at")
        .eq("owner_user_id", user_id)
        .execute()
    )
    oauth_clients = sorted(
        [
            {
                "client_id": row.get("client_id"),
                "client_name": row.get("client_name"),
                "redirect_uris": row.get("redirect_uris") or [],
                "token_endpoint_auth_method": row.get("token_endpoint_auth_method") or "client_secret_post",
                "scope": row.get("scope") or DEFAULT_SCOPE,
                "created_at": row.get("created_at"),
            }
            for row in (cli_res.data or [])
            if row.get("revoked_at") is None
        ],
        key=lambda item: str(item.get("created_at") or ""),
        reverse=True,
    )

    return {
        "connections": connections,
        "oauth_clients": oauth_clients,
        "mcp_url": f"{resolve_public_api_origin(request)}/mcp",
    }


@mcp_management_router.delete("/connections/{family_id}")
def revoke_mcp_connection(
    family_id: str,
    user_id: str = Depends(get_current_user_id),
    db: Any = Depends(get_db),
) -> Dict[str, Any]:
    """Revoke all OAuth 2.1 tokens in a grant family owned by the current user."""
    clean_family_id = _validate_uuid_or_404(family_id, "MCP connection not found.")
    existing = (
        db.table("mcp_oauth_tokens")
        .select("id, user_id, revoked_at")
        .eq("family_id", clean_family_id)
        .eq("user_id", user_id)
        .execute()
    )
    if not existing.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP connection not found.")

    now_iso = utc_now().isoformat()
    db.table("mcp_oauth_tokens").update({"revoked_at": now_iso}).eq("family_id", clean_family_id).eq(
        "user_id", user_id
    ).is_("revoked_at", "null").execute()
    return {"revoked": True, "family_id": clean_family_id, "revoked_at": now_iso}


@mcp_management_router.post("/oauth-clients", status_code=status.HTTP_201_CREATED)
def create_manual_oauth_client(
    body: ManualOAuthClientCreateRequest,
    user_id: str = Depends(get_current_user_id),
    db: Any = Depends(get_db),
) -> Dict[str, Any]:
    """Create a manual confidential OAuth 2.1 client for clients requiring Client ID & Secret."""
    clean_name = clean_text_field(body.name, unescape_html=False)
    if not clean_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Client name cannot be blank.")

    try:
        clean_uri = validate_oauth_redirect_uri(body.redirect_uri)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    creds = mint_client_credentials(is_confidential=True)
    created_at = utc_now().isoformat()
    db.table("mcp_oauth_clients").insert(
        {
            "client_id": creds["client_id"],
            "client_secret_hash": creds["client_secret_hash"],
            "client_name": clean_name[:80],
            "redirect_uris": [clean_uri],
            "token_endpoint_auth_method": "client_secret_post",
            "grant_types": ["authorization_code", "refresh_token"],
            "scope": DEFAULT_SCOPE,
            "is_dynamic": False,
            "owner_user_id": user_id,
            "created_at": created_at,
        }
    ).execute()

    return {
        "client_id": creds["client_id"],
        "client_secret": creds["client_secret"],
        "name": clean_name[:80],
        "client_name": clean_name[:80],
        "redirect_uris": [clean_uri],
        "token_endpoint_auth_method": "client_secret_post",
        "created_at": created_at,
    }


@mcp_management_router.delete("/oauth-clients/{client_id}")
def revoke_manual_oauth_client(
    client_id: str,
    user_id: str = Depends(get_current_user_id),
    db: Any = Depends(get_db),
) -> Dict[str, Any]:
    """Revoke a user-created manual OAuth client and all of its issued tokens."""
    existing = (
        db.table("mcp_oauth_clients")
        .select("client_id, owner_user_id, revoked_at")
        .eq("client_id", client_id)
        .limit(1)
        .execute()
    )
    if not existing.data or existing.data[0].get("owner_user_id") != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="OAuth client not found.")

    now_iso = utc_now().isoformat()
    db.table("mcp_oauth_clients").update({"revoked_at": now_iso}).eq("client_id", client_id).eq(
        "owner_user_id", user_id
    ).execute()
    db.table("mcp_oauth_tokens").update({"revoked_at": now_iso}).eq("client_id", client_id).eq(
        "user_id", user_id
    ).is_("revoked_at", "null").execute()
    return {"revoked": True, "client_id": client_id, "revoked_at": now_iso}
