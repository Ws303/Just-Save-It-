"""Pure domain logic for Sherlink MCP OAuth 2.1 (RFC 9728 / 8414 / 7591 / 7636 / 8707 / 7009)."""

from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import ipaddress
import logging
import os
import re
import secrets
from typing import Any, Dict, List, Optional
import urllib.parse

from starlette.requests import Request

logger = logging.getLogger("just_save_it.mcp.oauth")

DEFAULT_APP_URL = "https://just-save-it-web.onrender.com"
DEFAULT_API_URL = "http://localhost:8000"

OAUTH_REQUEST_TTL_SECONDS = 600
OAUTH_CODE_TTL_SECONDS = 60
OAUTH_ACCESS_TTL_SECONDS = 3600
OAUTH_REFRESH_TTL_SECONDS = 30 * 24 * 3600
MAX_OAUTH_STATE_LENGTH = 4096

DEFAULT_SCOPE = "mcp:tools"
ALLOWED_SCOPES = frozenset({"mcp:tools", "offline_access"})
ALLOWED_AUTH_METHODS = frozenset({"none", "client_secret_post", "client_secret_basic"})
ALLOWED_GRANT_TYPES = frozenset({"authorization_code", "refresh_token"})

_PKCE_VERIFIER_RE = re.compile(r"^[A-Za-z0-9\-._~]{43,128}$")
_PKCE_CHALLENGE_RE = re.compile(r"^[A-Za-z0-9\-_]{43,128}$")


def utc_now() -> datetime:
    """Return current UTC datetime."""
    return datetime.now(timezone.utc)


def parse_utc_iso(raw_ts: Any) -> Optional[datetime]:
    """Parse ISO-8601 timestamp into UTC-aware datetime, returning None if invalid."""
    if raw_ts is None:
        return None
    if isinstance(raw_ts, datetime):
        return raw_ts if raw_ts.tzinfo else raw_ts.replace(tzinfo=timezone.utc)
    if not isinstance(raw_ts, str):
        return None
    text = raw_ts.strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def hash_oauth_secret(raw: str) -> str:
    """Return SHA-256 hex digest for OAuth secrets, codes, and tokens."""
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def strip_bearer_prefix(raw_token: str) -> str:
    """Strip case-insensitive 'Bearer ' scheme prefix from an Authorization header value."""
    clean = raw_token.strip()
    if len(clean) >= 7 and clean[:7].lower() == "bearer ":
        return clean[7:].strip()
    return clean


def verify_secret_hash(raw: Optional[str], expected_hash: Optional[str]) -> bool:
    """Constant-time verification of raw secret against stored SHA-256 hex digest."""
    if not raw or not expected_hash:
        return False
    candidate_hash = hash_oauth_secret(raw)
    return hmac.compare_digest(candidate_hash, str(expected_hash).strip())


def resolve_app_url() -> str:
    """Resolve canonical Web SPA origin for browser consent redirect."""
    return (os.getenv("APP_URL", DEFAULT_APP_URL) or DEFAULT_APP_URL).strip().rstrip("/")


def resolve_public_api_origin(request: Optional[Request] = None) -> str:
    """Resolve canonical public HTTPS/HTTP origin for OAuth metadata and resource binding."""
    env_origin = (os.getenv("PUBLIC_API_URL") or "").strip().rstrip("/")
    if env_origin.startswith(("http://", "https://")):
        return env_origin

    if request is not None:
        fwd_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
        fwd_host = (
            request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
        ).split(",")[0].strip()
        scheme = fwd_proto if fwd_proto in ("http", "https") else (request.url.scheme or "http").lower()
        host = fwd_host or request.url.netloc
        if host:
            if host.lower().endswith(".onrender.com"):
                scheme = "https"
            return f"{scheme}://{host}".rstrip("/")

    fallback = (os.getenv("BACKEND_BASE_URL") or DEFAULT_API_URL).strip().rstrip("/")
    return fallback or DEFAULT_API_URL


def _has_disallowed_chars(candidate: str) -> bool:
    return any(
        ord(ch) < 0x20 or ord(ch) == 0x7F or ch in (" ", "<", ">", '"', "'", "\\", "#")
        for ch in candidate
    )


def _is_loopback_hostname(hostname: str) -> bool:
    return hostname in ("localhost", "127.0.0.1", "::1")


def _is_non_loopback_private_ip(hostname: str) -> bool:
    try:
        ip = ipaddress.ip_address(hostname.strip("[]"))
    except ValueError:
        return False

    candidates = [ip]
    mapped = getattr(ip, "ipv4_mapped", None)
    if mapped is not None:
        candidates.append(mapped)

    for addr in candidates:
        if addr.is_loopback:
            continue
        if (
            addr.is_private
            or addr.is_link_local
            or addr.is_reserved
            or addr.is_multicast
            or addr.is_unspecified
        ):
            return True
    return False


def validate_oauth_redirect_uri(uri: str) -> str:
    """Validate an OAuth 2.1 redirect URI (HTTPS or loopback HTTP only, no userinfo/fragment/SSRF)."""
    if not isinstance(uri, str):
        raise ValueError("redirect_uri must be a string.")
    candidate = uri.strip()
    if not candidate or len(candidate) > 2048:
        raise ValueError("redirect_uri must be between 1 and 2048 characters.")
    if _has_disallowed_chars(candidate):
        raise ValueError("redirect_uri contains disallowed characters or URL fragment.")

    try:
        parsed = urllib.parse.urlsplit(candidate)
    except Exception as exc:
        raise ValueError("redirect_uri is malformed.") from exc

    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https"):
        raise ValueError("redirect_uri must use https:// (or loopback http://).")

    if parsed.username or parsed.password or "@" in (parsed.netloc or ""):
        raise ValueError("redirect_uri must not contain userinfo.")

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise ValueError("redirect_uri must contain a valid hostname.")

    if hostname.endswith((".local", ".internal", ".localhost")):
        raise ValueError("redirect_uri hostname is not allowed.")

    if scheme == "http" and not _is_loopback_hostname(hostname):
        raise ValueError("Non-loopback redirect_uri must use https://.")

    if _is_non_loopback_private_ip(hostname):
        raise ValueError("redirect_uri cannot target private, link-local, or reserved IP addresses.")

    return candidate


def validate_redirect_uris_list(uris: Any) -> List[str]:
    """Validate 1..10 OAuth redirect URIs and deduplicate while preserving order."""
    if not isinstance(uris, list) or not (1 <= len(uris) <= 10):
        raise ValueError("redirect_uris must be a list containing 1 to 10 URIs.")
    cleaned: List[str] = []
    seen = set()
    for raw in uris:
        valid = validate_oauth_redirect_uri(raw)
        if valid not in seen:
            seen.add(valid)
            cleaned.append(valid)
    return cleaned


def normalize_scope(raw_scope: Optional[str]) -> str:
    """Validate and normalize requested OAuth scopes."""
    if raw_scope is None or not str(raw_scope).strip():
        return DEFAULT_SCOPE
    tokens = [tok for tok in str(raw_scope).strip().split() if tok]
    if not tokens:
        return DEFAULT_SCOPE
    unknown = [tok for tok in tokens if tok not in ALLOWED_SCOPES]
    if unknown:
        raise ValueError(f"Unsupported OAuth scope: {', '.join(unknown)}")
    return DEFAULT_SCOPE


def is_valid_pkce_challenge(code_challenge: str) -> bool:
    """Return True when code_challenge matches RFC 7636 unpadded base64url S256 syntax."""
    if not isinstance(code_challenge, str):
        return False
    return bool(_PKCE_CHALLENGE_RE.match(code_challenge.strip()))


def verify_pkce_s256(code_verifier: str, code_challenge: str) -> bool:
    """Verify PKCE S256 code_verifier against stored code_challenge in constant time."""
    if not isinstance(code_verifier, str) or not isinstance(code_challenge, str):
        return False
    verifier = code_verifier.strip()
    challenge = code_challenge.strip()
    if not _PKCE_VERIFIER_RE.match(verifier) or not _PKCE_CHALLENGE_RE.match(challenge):
        return False
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    expected = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return hmac.compare_digest(expected, challenge)


def normalize_mcp_resource(resource: Optional[str], api_origin: str) -> str:
    """Validate and canonicalize RFC 8707 MCP resource URI against this server's origin."""
    canonical = f"{api_origin.rstrip('/')}/mcp"
    if resource is None or not str(resource).strip():
        return canonical

    raw = str(resource).strip()
    try:
        raw_parsed = urllib.parse.urlsplit(raw)
        can_parsed = urllib.parse.urlsplit(canonical)
    except Exception as exc:
        raise ValueError("Invalid resource URI.") from exc

    if raw_parsed.query or raw_parsed.fragment or raw_parsed.username or raw_parsed.password:
        raise ValueError("Resource URI must not contain query, fragment, or userinfo.")

    if (raw_parsed.scheme.lower(), raw_parsed.netloc.lower()) != (
        can_parsed.scheme.lower(),
        can_parsed.netloc.lower(),
    ):
        raise ValueError("Resource URI does not match this MCP server origin.")

    path = (raw_parsed.path or "").rstrip("/")
    if path not in ("", "/mcp", "/mcp/sse"):
        raise ValueError("Resource URI path must be /, /mcp, or /mcp/sse.")

    return canonical


def mint_client_credentials(is_confidential: bool = False) -> Dict[str, Any]:
    """Generate OAuth client_id and optional hashed client_secret."""
    client_id = f"jsi_cli_{secrets.token_hex(12)}"
    result: Dict[str, Any] = {
        "client_id": client_id,
        "client_secret": None,
        "client_secret_hash": None,
    }
    if is_confidential:
        raw_secret = f"jsi_cs_{secrets.token_urlsafe(24)}"
        result["client_secret"] = raw_secret
        result["client_secret_hash"] = hash_oauth_secret(raw_secret)
    return result


def mint_oauth_token_pair() -> Dict[str, Any]:
    """Generate OAuth 2.1 access + refresh tokens and their SHA-256 hashes."""
    now = utc_now()
    access_token = f"jsi_oat_{secrets.token_urlsafe(32)}"
    refresh_token = f"jsi_ort_{secrets.token_urlsafe(32)}"
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "access_token_hash": hash_oauth_secret(access_token),
        "refresh_token_hash": hash_oauth_secret(refresh_token),
        "expires_in": OAUTH_ACCESS_TTL_SECONDS,
        "access_expires_at": (now + timedelta(seconds=OAUTH_ACCESS_TTL_SECONDS)).isoformat(),
        "refresh_expires_at": (now + timedelta(seconds=OAUTH_REFRESH_TTL_SECONDS)).isoformat(),
    }


def _resources_match(bound_resource: Optional[str], expected_resource: str) -> bool:
    if not bound_resource:
        return True
    try:
        b_p = urllib.parse.urlsplit(str(bound_resource).strip())
        e_p = urllib.parse.urlsplit(str(expected_resource).strip())
    except Exception:
        return False
    b_path = (b_p.path or "").rstrip("/")
    e_path = (e_p.path or "").rstrip("/")
    if b_path == "/mcp/sse":
        b_path = "/mcp"
    if e_path == "/mcp/sse":
        e_path = "/mcp"
    return (b_p.scheme.lower(), b_p.netloc.lower(), b_path) == (
        e_p.scheme.lower(),
        e_p.netloc.lower(),
        e_path,
    )


def verify_mcp_oauth_access_token(
    raw_token: str,
    db: Any = None,
    expected_resource: Optional[str] = None,
) -> str:
    """Verify an OAuth 2.1 MCP access token (jsi_oat_*) and return bound user_id."""
    if not raw_token or not raw_token.strip():
        raise PermissionError("Missing OAuth access token.")

    clean_token = strip_bearer_prefix(raw_token)
    if not clean_token.startswith("jsi_oat_"):
        raise PermissionError("Invalid OAuth access token format.")

    token_hash = hash_oauth_secret(clean_token)
    if db is None:
        from Ai.mcp_server import get_active_db

        client = get_active_db()
    else:
        client = db

    try:
        res = (
            client.table("mcp_oauth_tokens")
            .select("id, user_id, resource, access_expires_at, rotated_at, revoked_at")
            .eq("access_token_hash", token_hash)
            .limit(1)
            .execute()
        )
        if not res.data:
            raise PermissionError("Invalid OAuth access token.")

        record = res.data[0]
        if record.get("revoked_at") is not None:
            raise PermissionError("OAuth access token has been revoked.")
        if record.get("rotated_at") is not None:
            raise PermissionError("OAuth access token is no longer active.")

        expires_at = parse_utc_iso(record.get("access_expires_at"))
        if expires_at is None or expires_at <= utc_now():
            raise PermissionError("OAuth access token has expired.")

        if expected_resource and not _resources_match(record.get("resource"), expected_resource):
            raise PermissionError("OAuth access token is not valid for this MCP resource.")

        user_id = str(record.get("user_id") or "").strip()
        if not user_id:
            raise PermissionError("OAuth access token is missing user binding.")

        from Login.auth_dep import is_user_deleted

        if is_user_deleted(user_id):
            raise PermissionError("Unauthorized: user account has been deleted.")

        try:
            client.table("mcp_oauth_tokens").update(
                {"last_used_at": utc_now().isoformat()}
            ).eq("id", record["id"]).execute()
        except Exception as exc:
            logger.debug("Failed to update last_used_at for OAuth token: %s", exc)

        return user_id
    except PermissionError:
        raise
    except Exception as exc:
        logger.error("OAuth access token verification error: %s", exc)
        raise PermissionError(f"Authentication failed: {exc}") from exc
