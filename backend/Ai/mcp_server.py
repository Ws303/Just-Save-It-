"""Full-Featured Remote MCP Server for Just-Save-It.

Enforces:
1. Tenant Isolation Invariant: user_id is derived strictly from SHA-256 hash of API token (jsi_live_xxx)
   and never accepted as a parameter from AI clients.
2. 22 Production MCP Tools (Full User Data Parity, Auth/Token/Delete-Account Excluded):
   - Items & Notes: search_and_list_items, get_item_detail, create_item, update_item, delete_item, summarize_item_to_note
   - Rich Preview: preview_url, refresh_item_preview
   - Shared Folder Engagement (F20): get_item_engagement, manage_item_comment, toggle_item_reaction
   - Tags: list_tags, manage_item_tags, rename_or_delete_tag
   - Folders & Sharing: list_folders, manage_folder, share_folder_link, manage_folder_members, handle_folder_invite
   - Reminders: list_reminders, set_or_cancel_reminder
   - Profile & Data: manage_account_data
"""

import asyncio
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
import hashlib
import logging
import os
import secrets
import threading
from typing import Any, Callable, Dict, List, Literal, NoReturn, Optional, TypeVar

from fastapi import HTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

try:
    from mcp.server.mcpserver import MCPServer as FastMCP
except ImportError:
    try:
        from mcp.server.fastmcp import FastMCP
    except ImportError:
        FastMCP = Any  # type: ignore

from Database.repository import (
    _attach_engagement_summary_batch,
    _attach_folder_member_counts,
    _attach_tags_to_item,
    _get_accessible_folder_ids,
    _sync_folder_is_shared,
    accept_folder_invite,
    can_access_item,
    create_beta_feedback,
    create_item_comment_for_user,
    create_tag_for_user,
    delete_item_comment_for_user,
    delete_item_for_user,
    export_user_data,
    get_folder_role,
    get_item_engagement_for_user,
    list_and_search_items,
    list_folder_members,
    list_user_beta_feedback,
    preview_folder_invite,
    remove_folder_member,
    revoke_folder_invite,
    toggle_item_reaction_for_user,
    update_folder_member_role,
    update_item_comment_for_user,
    update_item_for_user,
    upsert_item_reminder,
)
from Database.schemas import (
    FeedbackCreateRequest,
    InviteCreateRequest,
    ItemCommentCreateRequest,
    ItemCommentUpdateRequest,
    ItemReactionToggleRequest,
    ItemUpdateRequest,
    ReminderConfig,
    TagCreateRequest,
    _validate_folder_cover_optional,
)
from Database.text_hygiene import (
    canonicalize_url,
    clean_text_field,
    compute_url_hash,
    normalize_unicode_text,
)
from Reminders.schemas import SnoozeReminderRequest
from Reminders.service import list_reminders_for_user, snooze_reminder_for_user
from .content_extractor import validate_safe_url
from .schemas import SummarizeRequest
from .summarizer_service import (
    check_item_access_permission,
    get_supabase_client,
    summarize_item_once,
)

dt_tz_utc = timezone.utc
logger = logging.getLogger("just_save_it.mcp")
DEFAULT_APP_URL = "https://just-save-it-web.onrender.com"
_T = TypeVar("_T")

# Context variable for storing the authenticated user_id during request lifecycle
_current_user_id_ctx: ContextVar[Optional[str]] = ContextVar("current_user_id", default=None)
_override_db_ctx: ContextVar[Optional[Any]] = ContextVar("override_db", default=None)


def set_authenticated_user_id(user_id: Optional[str]) -> None:
    """Manually set authenticated user_id in the current context (used by middleware & unit tests)."""
    _current_user_id_ctx.set(user_id)


def set_override_db(db: Optional[Any]) -> None:
    """Manually set mock database in context for testing."""
    _override_db_ctx.set(db)


def get_active_db() -> Any:
    """Get active database client (override if set, else Supabase client)."""
    override = _override_db_ctx.get()
    if override is not None:
        return override
    return get_supabase_client()


def get_authenticated_user_id() -> str:
    """Retrieve verified user_id from context. Enforces Tenant Isolation."""
    uid = _current_user_id_ctx.get()
    if not uid:
        raise PermissionError(
            "Tenant Isolation Error: Unauthorized request. A valid Personal Access Token (jsi_live_xxx) is required."
        )
    return uid


def _translate_http_error(exc: HTTPException) -> NoReturn:
    """Convert FastAPI HTTPException into standard MCP PermissionError / ValueError."""
    detail = str(exc.detail or "Operation failed.")
    if exc.status_code in (401, 403):
        raise PermissionError(detail) from exc
    raise ValueError(detail) from exc


def _call_repo(fn: Callable[..., _T], *args: Any, **kwargs: Any) -> _T:
    """Invoke synchronous repository/service helper and translate HTTPException cleanly."""
    try:
        return fn(*args, **kwargs)
    except HTTPException as exc:
        _translate_http_error(exc)


def _enforce_rate_limiter(limiter_attr: str, module_path: str, user_id: str) -> None:
    """Lazily resolve and enforce shared SlidingWindowRateLimiter without circular imports."""
    mod = __import__(module_path, fromlist=[limiter_attr])
    limiter = getattr(mod, limiter_attr)
    try:
        limiter.enforce(user_id)
    except HTTPException as exc:
        _translate_http_error(exc)


def verify_mcp_token(raw_token: str, db: Any = None) -> str:
    """Verify and hash Personal Access Token via SHA-256 and fetch corresponding user_id.

    Enforces Tenant Isolation Invariant (B0).
    """
    if not raw_token or not raw_token.strip():
        raise PermissionError("Missing API token.")

    clean_token = raw_token.strip()
    if clean_token.startswith("Bearer "):
        clean_token = clean_token.split("Bearer ", 1)[1].strip()

    token_hash = hashlib.sha256(clean_token.encode("utf-8")).hexdigest()
    client = db if db is not None else get_active_db()

    try:
        res = (
            client.table("api_tokens")
            .select("id, user_id, revoked_at")
            .eq("token_hash", token_hash)
            .execute()
        )
        if not res.data:
            raise PermissionError("Invalid API token: Token not recognized.")

        record = res.data[0]
        if record.get("revoked_at") is not None:
            raise PermissionError("API token has been revoked.")

        try:
            client.table("api_tokens").update(
                {"last_used_at": datetime.now(timezone.utc).isoformat()}
            ).eq("id", record["id"]).execute()
        except Exception as e:
            logger.debug("Failed to update last_used_at for token: %s", e)

        return str(record["user_id"])
    except PermissionError:
        raise
    except Exception as e:
        logger.error("Token resolution error: %s", e)
        raise PermissionError(f"Authentication failed: {e}")


# Alias for backwards compatibility
resolve_user_id_from_token = verify_mcp_token


mcp = FastMCP("Sherlink MCP Server") if FastMCP is not Any else None


# =====================================================================
# 🗂️ Category 1: Items, Notes & Rich Previews
# =====================================================================

def search_and_list_items(
    query: Optional[str] = None,
    folder_id: Optional[str] = None,
    tag_name: Optional[str] = None,
    status: Optional[str] = None,
    platform: Optional[str] = None,
    content_type: Optional[str] = None,
    limit: int = 20,
    offset: int = 0,
    cursor: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Search and list saved items (owned + shared folders) with full filter, pinned sort, and engagement counts."""
    user_id = get_authenticated_user_id()
    db = get_active_db()
    safe_limit = max(1, min(int(limit or 20), 100))
    safe_offset = max(0, int(offset or 0))
    return _call_repo(
        list_and_search_items,
        db=db,
        user_id=user_id,
        q=query,
        status_filter=status,
        folder_id=folder_id,
        tag=tag_name,
        platform=platform,
        content_type=content_type,
        limit=safe_limit,
        offset=safe_offset,
        cursor=cursor,
    )


def get_item_detail(item_id: str) -> Dict[str, Any]:
    """Retrieve full item details including metadata, notes, AI summary, tags, reminders, and shared engagement."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    res = db.table("items").select("*").eq("id", item_id).execute()
    if not res.data:
        raise ValueError(f"Item not found: {item_id}")

    item = dict(res.data[0])
    if not check_item_access_permission(db, user_id, item):
        raise PermissionError("Access denied: You do not have permission to view this item.")

    tags: List[str] = []
    try:
        links = db.table("item_tags").select("tag_id").eq("item_id", item_id).execute()
        if links.data:
            t_ids = [lnk["tag_id"] for lnk in links.data]
            t_res = db.table("tags").select("name").in_("id", t_ids).execute()
            tags = [t["name"] for t in (t_res.data or [])]
    except Exception as e:
        logger.debug("Failed to fetch tags for item %s: %s", item_id, e)

    reminders: List[Dict[str, Any]] = []
    try:
        rem_res = db.table("reminders").select("*").eq("item_id", item_id).eq("user_id", user_id).execute()
        reminders = rem_res.data or []
    except Exception as e:
        logger.debug("Failed to fetch reminders for item %s: %s", item_id, e)

    try:
        _attach_engagement_summary_batch(db, [item])
    except Exception as e:
        logger.debug("Engagement summary batch skipped for item %s: %s", item_id, e)

    engagement: Optional[Dict[str, Any]] = None
    try:
        engagement = get_item_engagement_for_user(db, user_id, item_id)
    except Exception as e:
        logger.debug("Full engagement lookup skipped for item %s: %s", item_id, e)

    item["tags"] = tags
    item["reminders"] = reminders
    item.setdefault("comment_count", 0)
    if not isinstance(item.get("reaction_summary"), list):
        item["reaction_summary"] = []
    if engagement is not None:
        item["engagement"] = engagement
    return item


def _schedule_background_enrich(db: Any, item_id: str) -> None:
    """Schedule async Rich Unfurl enrichment on running loop or background daemon thread."""
    if os.getenv("PYTEST_CURRENT_TEST"):
        return
    if os.getenv("DISABLE_LOCAL_BG_ENRICH", "").strip().lower() == "true":
        return
    if os.getenv("AUTO_ENRICH_ON_CREATE", "true").strip().lower() == "false":
        return

    async def _run() -> None:
        try:
            from Unfurl.service import enrich_item

            await enrich_item(db, item_id)
        except Exception as exc:
            logger.warning("MCP background enrichment failed for %s: %s", item_id, exc)

    try:
        loop = asyncio.get_running_loop()
        loop.create_task(_run())
    except RuntimeError:
        threading.Thread(
            target=lambda: asyncio.run(_run()),
            name=f"mcp-enrich-{item_id[:8]}",
            daemon=True,
        ).start()


def create_item(
    url: str,
    title: Optional[str] = None,
    note: Optional[str] = None,
    folder_id: Optional[str] = None,
    tags: Optional[List[str]] = None,
    status: str = "inbox",
    is_favorite: Optional[bool] = None,
    is_pinned: Optional[bool] = None,
    enrich: bool = True,
) -> Dict[str, Any]:
    """Create and save a new item into the library with canonical URL dedup, note, folder, tags, pin/favorite, and auto-unfurl."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    raw_url = (url or "").strip()
    if not raw_url or not (raw_url.lower().startswith("http://") or raw_url.lower().startswith("https://")):
        raise ValueError("URL must start with http:// or https://")
    raw_url = validate_safe_url(raw_url)
    if status not in ("inbox", "todo", "done", "archived"):
        raise ValueError(f"Invalid status '{status}'. Must be one of inbox, todo, done, archived.")
    if folder_id is not None and folder_id.strip():
        role = get_folder_role(db, user_id, folder_id.strip())
        if role not in ("owner", "editor"):
            raise PermissionError("Access denied: You need owner or editor permission in the target folder.")
        folder_id = folder_id.strip()
    else:
        folder_id = None

    canon_url = canonicalize_url(raw_url)
    url_hash = compute_url_hash(raw_url)
    clean_title = clean_text_field(title, unescape_html=True)
    clean_note = clean_text_field(note, unescape_html=False)
    now_iso = datetime.now(timezone.utc).isoformat()

    existing = db.table("items").select("*").eq("owner_id", user_id).eq("url_hash", url_hash).execute()
    deduplicated = bool(existing.data)
    if existing.data:
        created_item = dict(existing.data[0])
        item_id = created_item.get("id")
        bump_updates: Dict[str, Any] = {"saved_at": now_iso, "updated_at": now_iso}
        if clean_title:
            bump_updates["title"] = clean_title
        if clean_note is not None:
            bump_updates["note"] = clean_note
        if is_favorite is not None:
            bump_updates["is_favorite"] = bool(is_favorite)
        if folder_id is not None and folder_id != created_item.get("folder_id"):
            bump_updates["folder_id"] = folder_id
            if is_pinned is None:
                bump_updates["is_pinned"] = False
                bump_updates["pinned_at"] = None
        eff_folder_id = bump_updates.get("folder_id", created_item.get("folder_id"))
        if is_pinned is not None:
            if is_pinned and not eff_folder_id:
                raise ValueError("Cannot pin an uncategorized item.")
            bump_updates["is_pinned"] = bool(is_pinned)
            bump_updates["pinned_at"] = now_iso if is_pinned else None
        upd_res = db.table("items").update(bump_updates).eq("id", item_id).execute()
        if upd_res.data:
            created_item = dict(upd_res.data[0])
    else:
        if is_pinned and not folder_id:
            raise ValueError("Cannot pin an uncategorized item.")
        item_payload: Dict[str, Any] = {
            "owner_id": user_id,
            "url": raw_url,
            "canonical_url": canon_url,
            "url_hash": url_hash,
            "title": clean_title or canon_url,
            "note": clean_note,
            "folder_id": folder_id,
            "status": status,
            "enrich_status": "pending",
            "saved_at": now_iso,
            "updated_at": now_iso,
        }
        if is_favorite is not None:
            item_payload["is_favorite"] = bool(is_favorite)
        if is_pinned is not None:
            item_payload["is_pinned"] = bool(is_pinned)
            item_payload["pinned_at"] = now_iso if is_pinned else None
        res = db.table("items").insert(item_payload).execute()
        created_item = dict(res.data[0]) if res.data else item_payload
        item_id = created_item.get("id")

    if tags and item_id:
        _attach_tags_to_item(db, user_id, str(item_id), tags)

    if enrich and item_id and created_item.get("enrich_status") == "pending":
        _schedule_background_enrich(db, str(item_id))

    created_item["deduplicated"] = deduplicated
    try:
        _attach_engagement_summary_batch(db, [created_item])
    except Exception as exc:
        logger.debug("Skipping engagement attach on create_item: %s", exc)
    return created_item


def update_item(
    item_id: str,
    title: Optional[str] = None,
    note: Optional[str] = None,
    description: Optional[str] = None,
    folder_id: Optional[str] = None,
    status: Optional[str] = None,
    is_favorite: Optional[bool] = None,
    is_pinned: Optional[bool] = None,
) -> Dict[str, Any]:
    """Update item properties (title, note, description, folder, status, favorite, or folder pin)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    patch_kwargs: Dict[str, Any] = {}
    if title is not None:
        patch_kwargs["title"] = title
    if note is not None:
        patch_kwargs["note"] = note
    if description is not None:
        patch_kwargs["description"] = description
    if folder_id is not None:
        patch_kwargs["folder_id"] = folder_id.strip() if folder_id.strip() else None
    if status is not None:
        if status not in ("inbox", "todo", "done", "archived"):
            raise ValueError(f"Invalid status '{status}'. Must be one of inbox, todo, done, archived.")
        patch_kwargs["status"] = status
    if is_favorite is not None:
        patch_kwargs["is_favorite"] = bool(is_favorite)
    if is_pinned is not None:
        patch_kwargs["is_pinned"] = bool(is_pinned)

    try:
        req = ItemUpdateRequest(**patch_kwargs)
    except Exception as exc:
        raise ValueError(str(exc)) from exc
    return _call_repo(update_item_for_user, db, user_id, item_id, req)


def delete_item(item_id: str) -> Dict[str, Any]:
    """Delete an item permanently from the user library."""
    user_id = get_authenticated_user_id()
    db = get_active_db()
    _call_repo(delete_item_for_user, db, user_id, item_id)
    return {"success": True, "deleted_item_id": item_id}


async def summarize_item_to_note(
    item_id: str,
    force_refresh: bool = False,
    save_to_note: bool = False,
    language: Optional[Literal["th", "en", "auto"]] = None,
) -> Dict[str, Any]:
    """Summarize an item with AI into ai_summary (and optionally append to note when save_to_note=True)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    req = SummarizeRequest(
        item_id=item_id,
        force_refresh=force_refresh,
        save_to_note=bool(save_to_note),
        summary_language=language,
    )
    try:
        resp = await summarize_item_once(db=db, user_id=user_id, req=req)
    except HTTPException as exc:
        _translate_http_error(exc)
    return resp.model_dump()


async def preview_url(url: str, force_refresh: bool = False) -> Dict[str, Any]:
    """Fetch read-only Rich Unfurl preview metadata for a public HTTP(S) URL without saving it."""
    user_id = get_authenticated_user_id()
    db = get_active_db()
    raw_url = (url or "").strip()
    if not raw_url or not raw_url.lower().startswith(("http://", "https://")):
        raise ValueError("url must start with http:// or https://")
    _enforce_rate_limiter("preview_rate_limiter", "Unfurl.router", user_id)
    from Unfurl.service import preview_url_readonly

    try:
        return await preview_url_readonly(db, raw_url=raw_url, force_refresh=force_refresh, user_id=user_id)
    except HTTPException as exc:
        _translate_http_error(exc)


async def refresh_item_preview(item_id: str) -> Dict[str, Any]:
    """Force-refresh Rich Unfurl preview metadata and cover thumbnail for an accessible item (editor+)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()
    from Unfurl.router import refresh_rate_limiter
    from Unfurl.service import refresh_item_preview_for_user

    try:
        return await refresh_item_preview_for_user(
            db,
            user_id=user_id,
            item_id=item_id,
            rate_limiter=refresh_rate_limiter,
        )
    except HTTPException as exc:
        _translate_http_error(exc)


# =====================================================================
# 💬 Category 2: Shared Folder Comments & IG-Style Reactions (F20)
# =====================================================================

def get_item_engagement(item_id: str) -> Dict[str, Any]:
    """Read comments, reaction counts, reactors, and caller permissions for any accessible item (inbox, private folder, or shared folder)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()
    return _call_repo(get_item_engagement_for_user, db, user_id, item_id)


def manage_item_comment(
    item_id: str,
    action: Literal["create", "edit", "delete"],
    body: Optional[str] = None,
    comment_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Create, edit, or delete a comment on any accessible item (inbox, private folder, or shared folder; view-only collaborators remain read-only)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    if action == "create":
        _enforce_rate_limiter("comment_rate_limiter", "Database.router", user_id)
        try:
            req = ItemCommentCreateRequest(body=body or "")
        except Exception as exc:
            raise ValueError(str(exc)) from exc
        return _call_repo(create_item_comment_for_user, db, user_id, item_id, req)

    if not comment_id or not comment_id.strip():
        raise ValueError("comment_id is required for edit or delete.")
    clean_cid = comment_id.strip()

    if action == "edit":
        try:
            req = ItemCommentUpdateRequest(body=body or "")
        except Exception as exc:
            raise ValueError(str(exc)) from exc
        return _call_repo(update_item_comment_for_user, db, user_id, item_id, clean_cid, req)

    if action == "delete":
        return _call_repo(delete_item_comment_for_user, db, user_id, item_id, clean_cid)

    raise ValueError(f"Invalid comment action: {action}")


def toggle_item_reaction(item_id: str, emoji: str) -> Dict[str, Any]:
    """Toggle a standard Unicode emoji reaction (e.g. '❤️', '🔥', '🧋') on any accessible item (inbox, private folder, or shared folder; view-only collaborators remain read-only)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()
    _enforce_rate_limiter("reaction_rate_limiter", "Database.router", user_id)
    try:
        req = ItemReactionToggleRequest(emoji=emoji)
    except Exception as exc:
        raise ValueError(str(exc)) from exc
    return _call_repo(toggle_item_reaction_for_user, db, user_id, item_id, req)


# =====================================================================
# 🏷️ Category 3: Tags Management
# =====================================================================

def list_tags() -> List[Dict[str, Any]]:
    """List all tags in the user account with item counts."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    tags_res = db.table("tags").select("*").eq("owner_id", user_id).execute()
    tags = tags_res.data or []
    tag_ids = [t["id"] for t in tags if t.get("id")]
    counts_by_tag: Dict[Any, int] = {}
    if tag_ids:
        try:
            links_res = db.table("item_tags").select("tag_id").in_("tag_id", tag_ids).execute()
            for row in links_res.data or []:
                tid = row.get("tag_id")
                if tid:
                    counts_by_tag[tid] = counts_by_tag.get(tid, 0) + 1
        except Exception:
            counts_by_tag = {}

    for t in tags:
        t["item_count"] = counts_by_tag.get(t.get("id"), 0)

    return tags


def manage_item_tags(
    item_id: str,
    add_tags: Optional[List[str]] = None,
    remove_tags: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Add or remove tags on an item."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    item_res = db.table("items").select("*").eq("id", item_id).execute()
    if not item_res.data:
        raise ValueError(f"Item not found: {item_id}")

    item = item_res.data[0]
    if not can_access_item(db, user_id, item, require_editor=True):
        raise PermissionError("Access denied: You do not have permission to manage tags on this item.")
    tag_owner_id = str(item.get("owner_id") or user_id)

    if add_tags:
        clean_add = [
            t
            for t in (
                (clean_text_field(t_name, unescape_html=False) or "")[:60].strip()
                for t_name in add_tags
            )
            if t
        ]
        if clean_add:
            _attach_tags_to_item(db, tag_owner_id, item_id, clean_add)

    if remove_tags:
        clean_rem_set = {
            t
            for t in (
                (clean_text_field(t_name, unescape_html=False) or "")[:60].strip()
                for t_name in remove_tags
            )
            if t
        }
        if clean_rem_set:
            linked_res = db.table("item_tags").select("tag_id").eq("item_id", item_id).execute()
            linked_ids = [row["tag_id"] for row in (getattr(linked_res, "data", None) or []) if row.get("tag_id")]
            if linked_ids:
                tags_meta = db.table("tags").select("id, name").in_("id", linked_ids).execute()
                rem_ids = [
                    row["id"]
                    for row in (getattr(tags_meta, "data", None) or [])
                    if row.get("id") and str(row.get("name") or "") in clean_rem_set
                ]
                if rem_ids:
                    db.table("item_tags").delete().eq("item_id", item_id).in_("tag_id", rem_ids).execute()

    return {"success": True, "item_id": item_id, "updated": True}


def rename_or_delete_tag(
    tag_name: str,
    new_name: Optional[str] = None,
    delete: bool = False,
    color: Optional[str] = None,
    create: bool = False,
) -> Dict[str, Any]:
    """Create, rename, recolor, or delete a user tag."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    clean_tag_name = (clean_text_field(tag_name, unescape_html=False) or "")[:60].strip()
    if not clean_tag_name:
        raise ValueError("Tag name cannot be empty.")

    if create:
        try:
            req = TagCreateRequest(name=clean_tag_name, color=color)
        except Exception as exc:
            raise ValueError(str(exc)) from exc
        created = _call_repo(create_tag_for_user, db, user_id, req)
        return {"success": True, "action": "created", "tag": created}

    tag_res = db.table("tags").select("id, color").eq("owner_id", user_id).eq("name", clean_tag_name).execute()
    if not tag_res.data:
        raise ValueError(f"Tag not found: {tag_name}")

    tag_id = tag_res.data[0]["id"]

    if delete:
        db.table("item_tags").delete().eq("tag_id", tag_id).execute()
        db.table("tags").delete().eq("id", tag_id).execute()
        return {"success": True, "action": "deleted", "tag_name": clean_tag_name}

    clean_new_name = (clean_text_field(new_name, unescape_html=False) or "")[:60].strip() if new_name else ""
    if not clean_new_name and color is None:
        raise ValueError("new_name or color is required when updating a tag.")

    updates: Dict[str, Any] = {}
    if clean_new_name:
        if clean_new_name != clean_tag_name:
            dup_res = db.table("tags").select("id").eq("owner_id", user_id).eq("name", clean_new_name).execute()
            if any(row.get("id") != tag_id for row in (dup_res.data or [])):
                raise ValueError(f"Tag '{clean_new_name}' already exists.")
        updates["name"] = clean_new_name
    if color is not None:
        clean_color = color.strip() if color.strip() else None
        if clean_color and len(clean_color) > 32:
            raise ValueError("Tag color must be 32 characters or fewer.")
        updates["color"] = clean_color

    db.table("tags").update(updates).eq("id", tag_id).execute()
    return {
        "success": True,
        "action": "renamed" if clean_new_name else "updated",
        "old_name": clean_tag_name,
        "new_name": clean_new_name or clean_tag_name,
        "color": updates.get("color", tag_res.data[0].get("color")),
    }


# =====================================================================
# 📁 Category 4: Folders, Shared Members & Invites
# =====================================================================

def list_folders() -> List[Dict[str, Any]]:
    """List all folders owned by the user or shared with the user (including collaborator counts)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    owned_res = db.table("folders").select("*").eq("owner_id", user_id).execute()
    folders = [dict(f, role="owner") for f in (owned_res.data or [])]
    seen_ids = {f.get("id") for f in folders if f.get("id")}

    try:
        shared_res = db.table("folder_members").select("folder_id, role").eq("user_id", user_id).execute()
        role_by_fid: Dict[str, Any] = {}
        shared_ids: List[str] = []
        for sm in shared_res.data or []:
            fid = sm.get("folder_id")
            if not fid or fid in seen_ids or fid in role_by_fid:
                continue
            role_by_fid[fid] = sm.get("role")
            shared_ids.append(fid)
        if shared_ids:
            f_res = db.table("folders").select("*").in_("id", shared_ids).execute()
            by_id = {row["id"]: row for row in (f_res.data or []) if row.get("id")}
            for fid in shared_ids:
                row = by_id.get(fid)
                if row:
                    sf = dict(row)
                    sf["role"] = role_by_fid[fid]
                    folders.append(sf)
    except Exception as e:
        logger.debug("Failed to list shared folders: %s", e)

    _attach_folder_member_counts(db, folders)
    return folders


def manage_folder(
    action: Literal["create", "rename", "delete"],
    name: Optional[str] = None,
    folder_id: Optional[str] = None,
    emoji: Optional[str] = None,
    cover_url: Optional[str] = None,
) -> Dict[str, Any]:
    """Create, rename, or delete a folder (with optional emoji and cover_url)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    validated_cover: Optional[str] = None
    if cover_url is not None:
        try:
            validated_cover = _validate_folder_cover_optional(cover_url)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc

    if action == "create":
        clean_name = clean_text_field(name, unescape_html=False)
        if not clean_name or len(clean_name) > 80:
            raise ValueError("Folder name must be between 1 and 80 characters.")
        payload: Dict[str, Any] = {
            "owner_id": user_id,
            "name": clean_name,
            "emoji": emoji,
            "is_shared": False,
        }
        if validated_cover is not None:
            payload["cover_url"] = validated_cover
        res = db.table("folders").insert(payload).execute()
        return res.data[0] if res.data else payload

    if not folder_id:
        raise ValueError("folder_id is required for rename or delete.")

    folder_res = db.table("folders").select("*").eq("id", folder_id).execute()
    if not folder_res.data:
        raise ValueError(f"Folder not found: {folder_id}")

    if folder_res.data[0].get("owner_id") != user_id:
        raise PermissionError("Access denied: Only the folder owner can rename or delete it.")

    if action == "rename":
        updates: Dict[str, Any] = {}
        if name is not None:
            clean_name = clean_text_field(name, unescape_html=False)
            if not clean_name or len(clean_name) > 80:
                raise ValueError("Folder name must be between 1 and 80 characters.")
            updates["name"] = clean_name
        if emoji is not None:
            updates["emoji"] = emoji
        if cover_url is not None:
            updates["cover_url"] = validated_cover
        if not updates:
            raise ValueError("At least one of name, emoji, or cover_url is required for rename.")
        res = db.table("folders").update(updates).eq("id", folder_id).execute()
        return res.data[0] if res.data else updates

    if action == "delete":
        from Database.repository import delete_folder_for_user

        delete_folder_for_user(db, user_id, folder_id)
        return {"success": True, "action": "deleted", "folder_id": folder_id}

    raise ValueError(f"Invalid action: {action}")


def share_folder_link(
    folder_id: str,
    role: Literal["viewer", "editor"] = "editor",
    expires_in_days: int = 7,
    expires_in_minutes: Optional[int] = None,
    never_expires: bool = False,
    max_uses: Optional[int] = None,
    revoke_all: bool = False,
    revoke_token: Optional[str] = None,
) -> Dict[str, Any]:
    """Generate or revoke shareable invite link(s) for a folder (supports never_expires & max_uses)."""
    if role == "owner":
        raise ValueError("Role 'owner' is strictly forbidden for invite links. Only 'viewer' or 'editor' is allowed.")
    if role not in ("viewer", "editor"):
        raise ValueError(f"Invalid role '{role}'. Allowed roles are 'viewer' or 'editor'.")

    user_id = get_authenticated_user_id()
    db = get_active_db()

    if revoke_token and revoke_token.strip():
        res = _call_repo(revoke_folder_invite, db, user_id, folder_id, revoke_token.strip())
        return {"success": True, **res}

    folder_res = db.table("folders").select("*").eq("id", folder_id).execute()
    if not folder_res.data:
        raise ValueError(f"Folder not found: {folder_id}")

    if folder_res.data[0].get("owner_id") != user_id:
        raise PermissionError("Access denied: Only the folder owner can create or revoke share links.")

    if revoke_all:
        now_iso = datetime.now(timezone.utc).isoformat()
        invites_res = db.table("folder_invites").select("token, revoked_at").eq("folder_id", folder_id).execute()
        for inv in (invites_res.data or []):
            if inv.get("revoked_at") is None:
                tok = inv.get("token")
                if tok:
                    db.table("folder_invites").update({"revoked_at": now_iso}).eq("token", tok).execute()
                else:
                    db.table("folder_invites").update({"revoked_at": now_iso}).eq("folder_id", folder_id).execute()

        _sync_folder_is_shared(db, folder_id, user_id)
        return {"success": True, "message": f"All invite links revoked for folder {folder_id}."}

    try:
        validated_invite = InviteCreateRequest(
            role=role,
            expires_in_days=expires_in_days,
            expires_in_minutes=expires_in_minutes,
            never_expires=never_expires,
            max_uses=max_uses,
        )
    except Exception as exc:
        raise ValueError(str(exc)) from exc

    now_utc = datetime.now(timezone.utc)
    is_never_expires = bool(
        validated_invite.never_expires
        or validated_invite.expires_in_minutes == 0
        or validated_invite.expires_in_days == 0
    )
    expires_at_iso: Optional[str] = None
    if not is_never_expires:
        if validated_invite.expires_in_minutes is not None:
            expires_at_iso = (now_utc + timedelta(minutes=validated_invite.expires_in_minutes)).isoformat()
        else:
            days = validated_invite.expires_in_days if validated_invite.expires_in_days is not None else 7
            expires_at_iso = (now_utc + timedelta(days=days)).isoformat()

    token = secrets.token_hex(16)
    invite_payload: Dict[str, Any] = {
        "token": token,
        "folder_id": folder_id,
        "role": validated_invite.role,
        "created_by": user_id,
        "max_uses": validated_invite.max_uses,
        "use_count": 0,
        "revoked_at": None,
        "expires_at": expires_at_iso,
    }
    try:
        db.table("folder_invites").insert(invite_payload).execute()
    except Exception as exc:
        err_lower = str(exc).lower()
        if expires_at_iso is None and ("expires_at" in err_lower or "23502" in err_lower or "not-null" in err_lower):
            invite_payload["expires_at"] = (now_utc + timedelta(days=36500)).isoformat()
            db.table("folder_invites").insert(invite_payload).execute()
        else:
            raise

    db.table("folders").update({"is_shared": True}).eq("id", folder_id).execute()

    app_url = os.getenv("APP_URL", DEFAULT_APP_URL).rstrip("/")
    invite_url = f"{app_url}/invite/{token}"

    return {
        "success": True,
        "invite_url": invite_url,
        "token": token,
        "role": role,
        "max_uses": invite_payload["max_uses"],
        "never_expires": is_never_expires,
        "expires_at": None if is_never_expires else expires_at_iso,
    }


def manage_folder_members(
    folder_id: str,
    action: Literal["list", "update_role", "remove"],
    member_user_id: Optional[str] = None,
    role: Optional[Literal["viewer", "editor"]] = None,
) -> Dict[str, Any]:
    """List collaborators/active invites, change a member's role, remove a member, or leave a shared folder."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    if action == "list":
        return _call_repo(list_folder_members, db, user_id, folder_id)

    if not member_user_id or not member_user_id.strip():
        raise ValueError("member_user_id is required for update_role or remove.")
    target_uid = member_user_id.strip()

    if action == "update_role":
        if role not in ("viewer", "editor"):
            raise ValueError("role must be 'viewer' or 'editor'.")
        return _call_repo(update_folder_member_role, db, user_id, folder_id, target_uid, role)

    if action == "remove":
        return _call_repo(remove_folder_member, db, user_id, folder_id, target_uid)

    raise ValueError(f"Invalid member action: {action}")


def handle_folder_invite(
    token: str,
    action: Literal["preview", "accept"] = "preview",
) -> Dict[str, Any]:
    """Preview a folder invite link or accept it to join a shared folder."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    clean_tok = (token or "").strip()
    if not clean_tok:
        raise ValueError("Invite token is required.")

    if action == "preview":
        return _call_repo(preview_folder_invite, db, clean_tok)
    if action == "accept":
        return _call_repo(accept_folder_invite, db, user_id, clean_tok)
    raise ValueError(f"Invalid invite action: {action}")


# =====================================================================
# ⏰ Category 5: Reminders (List, Set, Snooze, Cancel)
# =====================================================================

def list_reminders(
    status: Optional[Literal["pending", "sent", "cancelled"]] = None,
    include_cancelled: bool = False,
) -> Dict[str, Any]:
    """List personal reminders owned by the authenticated user."""
    user_id = get_authenticated_user_id()
    db = get_active_db()
    resp = _call_repo(
        list_reminders_for_user,
        db,
        user_id,
        status_filter=status,
        include_cancelled=include_cancelled,
    )
    return resp.model_dump()


def set_or_cancel_reminder(
    item_id: str,
    remind_at_iso: Optional[str] = None,
    cancel: bool = False,
    snooze_minutes: Optional[int] = None,
    schedule_type: Optional[Literal["once", "every_n_days"]] = None,
    repeat_every_days: Optional[int] = None,
    remind_time: Optional[str] = None,
    timezone: str = "Asia/Bangkok",
) -> Dict[str, Any]:
    """Set (one-time or recurring every_n_days), snooze, or cancel a reminder for a saved item."""
    user_id = get_authenticated_user_id()
    db = get_active_db()

    if snooze_minutes is not None:
        try:
            snooze_req = SnoozeReminderRequest(minutes=int(snooze_minutes))
        except Exception as exc:
            raise ValueError(str(exc)) from exc
        snoozed = _call_repo(snooze_reminder_for_user, db, user_id, item_id, snooze_req)
        return {
            "success": True,
            "action": "snoozed",
            **snoozed.model_dump(),
        }

    item_res = db.table("items").select("*").eq("id", item_id).execute()
    if not item_res.data:
        raise ValueError(f"Item not found: {item_id}")

    item = item_res.data[0]
    if not check_item_access_permission(db, user_id, item):
        raise PermissionError("Access denied: You do not have permission to set reminders for this item.")

    if cancel:
        db.table("reminders").update(
            {"status": "cancelled", "updated_at": datetime.now(dt_tz_utc).isoformat()}
        ).eq("item_id", item_id).eq("user_id", user_id).execute()
        return {"success": True, "action": "cancelled", "item_id": item_id}

    if item.get("status") in ("done", "archived"):
        raise ValueError("Cannot set a reminder on a done or archived item.")

    resolved_schedule: Literal["once", "every_n_days"] = (
        schedule_type
        if schedule_type is not None
        else ("every_n_days" if repeat_every_days is not None else "once")
    )

    parsed_dt: Optional[datetime] = None
    if remind_at_iso and remind_at_iso.strip():
        raw_iso = remind_at_iso.strip()
        if raw_iso.endswith("Z"):
            raw_iso = raw_iso[:-1] + "+00:00"
        parsed_dt = datetime.fromisoformat(raw_iso)
    elif resolved_schedule == "once":
        raise ValueError("remind_at_iso is required when setting a one-time reminder.")

    cfg = ReminderConfig(
        schedule_type=resolved_schedule,
        remind_at=parsed_dt,
        repeat_every_days=repeat_every_days,
        remind_time=remind_time,
        timezone=timezone,
        title_snapshot=item.get("title"),
    )
    saved = upsert_item_reminder(db, user_id, item_id, item.get("title"), cfg)
    return {
        "success": True,
        "action": "set",
        "item_id": item_id,
        "remind_at": saved.get("remind_at"),
        "schedule_type": saved.get("schedule_type"),
        "repeat_every_days": saved.get("repeat_every_days"),
        "remind_time": saved.get("remind_time"),
        "timezone": saved.get("timezone"),
    }


# =====================================================================
# 👤 Category 6: Profile, Quota, Feedback & Export (No Auth/Token/Delete)
# =====================================================================

def manage_account_data(
    action: Literal["get_profile", "update_profile", "export_json", "submit_feedback", "list_feedback"],
    display_name: Optional[str] = None,
    preferred_summary_language: Optional[Literal["th", "en", "auto"]] = None,
    default_timezone: Optional[str] = None,
    feedback_category: Optional[Literal["bug", "feature", "general", "ux", "waitlist", "other"]] = None,
    feedback_message: Optional[str] = None,
) -> Dict[str, Any]:
    """Read/update profile settings & AI quota, export portable JSON data, or submit/list feedback (excludes auth/tokens/account deletion)."""
    user_id = get_authenticated_user_id()
    db = get_active_db()
    from Login.router import DEFAULT_FREE_MONTHLY_AI_LIMIT, DEFAULT_PRO_MONTHLY_AI_LIMIT, ProfileUpdateRequest, _default_profile

    if action == "get_profile":
        prof_res = db.table("profiles").select("*").eq("id", user_id).execute()
        profile = dict(prof_res.data[0]) if prof_res.data else _default_profile(user_id)
        profile.setdefault("preferred_summary_language", "th")
        profile.setdefault("default_timezone", "Asia/Bangkok")
        tier = str(profile.get("tier") or "free")
        current_month = datetime.now(timezone.utc).strftime("%Y-%m")
        usage_res = (
            db.table("daily_ai_usage")
            .select("request_count")
            .eq("user_id", user_id)
            .eq("usage_month", current_month)
            .execute()
        )
        used = int(usage_res.data[0].get("request_count", 0)) if usage_res.data else 0
        free_limit = int(os.getenv("FREE_TIER_MONTHLY_AI_LIMIT", str(DEFAULT_FREE_MONTHLY_AI_LIMIT)))
        limit = DEFAULT_PRO_MONTHLY_AI_LIMIT if tier == "pro" else free_limit
        return {
            "user_id": user_id,
            "profile": profile,
            "ai_quota": {
                "usage_month": current_month,
                "used": used,
                "limit": limit,
                "remaining": max(0, limit - used),
            },
        }

    if action == "update_profile":
        try:
            req = ProfileUpdateRequest(
                display_name=display_name,
                preferred_summary_language=preferred_summary_language,
                default_timezone=default_timezone,
            )
        except Exception as exc:
            raise ValueError(str(exc)) from exc
        updates: Dict[str, Any] = {}
        if req.display_name is not None:
            updates["display_name"] = clean_text_field(req.display_name, unescape_html=False)
        if req.preferred_summary_language is not None:
            updates["preferred_summary_language"] = req.preferred_summary_language
        if req.default_timezone is not None:
            updates["default_timezone"] = req.default_timezone
        if not updates:
            raise ValueError("No valid profile fields provided for update.")

        existing = db.table("profiles").select("*").eq("id", user_id).execute()
        if existing.data:
            res = db.table("profiles").update(updates).eq("id", user_id).execute()
            profile = dict(res.data[0]) if res.data else {**existing.data[0], **updates}
        else:
            payload = {**_default_profile(user_id), **updates}
            res = db.table("profiles").insert(payload).execute()
            profile = dict(res.data[0]) if res.data else payload
        return {"success": True, "profile": profile}

    if action == "export_json":
        return _call_repo(export_user_data, db, user_id)

    if action == "submit_feedback":
        try:
            normalized_cat = "general" if feedback_category in ("ux", "other", None) else feedback_category
            req = FeedbackCreateRequest(
                category=normalized_cat,
                message=feedback_message or "",
                page_context="mcp",
            )
        except Exception as exc:
            raise ValueError(str(exc)) from exc
        row = _call_repo(create_beta_feedback, db, user_id, req)
        return {"success": True, "feedback": row}

    if action == "list_feedback":
        return {"feedback": _call_repo(list_user_beta_feedback, db, user_id)}

    raise ValueError(f"Invalid account data action: {action}")


# Register all 22 tools with FastMCP if available
if mcp is not None:
    mcp.tool()(search_and_list_items)
    mcp.tool()(get_item_detail)
    mcp.tool()(create_item)
    mcp.tool()(update_item)
    mcp.tool()(delete_item)
    mcp.tool()(summarize_item_to_note)
    mcp.tool()(preview_url)
    mcp.tool()(refresh_item_preview)
    mcp.tool()(get_item_engagement)
    mcp.tool()(manage_item_comment)
    mcp.tool()(toggle_item_reaction)
    mcp.tool()(list_tags)
    mcp.tool()(manage_item_tags)
    mcp.tool()(rename_or_delete_tag)
    mcp.tool()(list_folders)
    mcp.tool()(manage_folder)
    mcp.tool()(share_folder_link)
    mcp.tool()(manage_folder_members)
    mcp.tool()(handle_folder_invite)
    mcp.tool()(list_reminders)
    mcp.tool()(set_or_cancel_reminder)
    mcp.tool()(manage_account_data)


class MCPAuthMiddleware(BaseHTTPMiddleware):
    """Middleware enforcing Tenant Isolation for Remote MCP requests."""

    async def dispatch(self, request: Request, call_next):
        auth_header = request.headers.get("Authorization") or request.headers.get("X-API-Token")
        raw_token = auth_header

        if not raw_token:
            return Response(
                content="Unauthorized: Provide your MCP token via Authorization: Bearer <token> header.",
                status_code=401,
            )

        try:
            user_id = await asyncio.to_thread(resolve_user_id_from_token, raw_token)
            token_reset = _current_user_id_ctx.set(user_id)
            try:
                return await call_next(request)
            finally:
                _current_user_id_ctx.reset(token_reset)
        except PermissionError as pe:
            return Response(content=str(pe), status_code=401)
