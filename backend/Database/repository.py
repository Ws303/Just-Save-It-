"""Repository functions for Items, Folders, Invites, Tags, Devices, Reminders, and JSON Export."""

import base64
from datetime import datetime, timedelta, timezone
import logging
import os
import re
import secrets
import threading
from typing import Any, Dict, List, Optional, Set, Tuple
import urllib.parse
import uuid
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status

from .schemas import (
    DeviceRegisterRequest,
    FeedbackCreateRequest,
    FolderCoverUploadRequest,
    FolderCreateRequest,
    FolderUpdateRequest,
    InviteCreateRequest,
    ItemCommentCreateRequest,
    ItemCommentUpdateRequest,
    ItemCreateRequest,
    ItemReactionToggleRequest,
    ItemUpdateRequest,
    ReminderConfig,
    TagCreateRequest,
    TagUpdateRequest,
)
from .text_hygiene import canonicalize_url, clean_text_field, compute_url_hash, normalize_unicode_text

logger = logging.getLogger("just_save_it.repository")

_OPTIONAL_ITEM_COLUMNS = ("is_favorite", "is_pinned", "pinned_at")


def _log_db_warning(table: str, action: str, exc: Exception) -> None:
    from Unfurl.security import redact_secrets_in_text

    code = getattr(exc, "code", None) or getattr(exc, "pgcode", None) or ""
    msg = redact_secrets_in_text(str(exc))
    logger.warning("DB error on %s (%s) [code=%s]: %s", table, action, code, msg)


def _is_unique_violation(exc: Exception) -> bool:
    err = str(exc).lower()
    return "23505" in err or "uniq_owner_url" in err or "duplicate key" in err


def _is_fk_violation(exc: Exception) -> bool:
    err = str(exc).lower()
    return "23503" in err or "foreign key" in err


def _execute_item_write_with_column_fallback(op_fn: Any, payload: Dict[str, Any]) -> Any:
    """Execute an items insert/update, stripping missing optional columns on PGRST204."""
    for _ in range(len(_OPTIONAL_ITEM_COLUMNS) + 1):
        try:
            return op_fn(payload)
        except Exception as exc:
            err_str = str(exc)
            matched_cols = [col for col in _OPTIONAL_ITEM_COLUMNS if col in payload and col in err_str]
            if matched_cols:
                _log_db_warning("items", "column_fallback", exc)
                for col in matched_cols:
                    payload.pop(col, None)
                    if col == "is_pinned":
                        payload.pop("pinned_at", None)
                continue
            if "PGRST204" in err_str:
                present_cols = [col for col in _OPTIONAL_ITEM_COLUMNS if col in payload]
                if present_cols:
                    _log_db_warning("items", "pgrst204_fallback", exc)
                    col = present_cols[-1]
                    payload.pop(col, None)
                    if col == "pinned_at":
                        payload.pop("is_pinned", None)
                    elif col == "is_pinned":
                        payload.pop("pinned_at", None)
                    continue
            raise
    return op_fn(payload)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    normalized = value.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    dt = datetime.fromisoformat(normalized)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def compute_next_occurrence_utc(remind_time_str: str, tz_name: str, now_utc: Optional[datetime] = None) -> datetime:
    """Compute next upcoming occurrence in UTC from local HH:MM:SS and IANA timezone."""
    now_ref = now_utc or datetime.now(timezone.utc)
    tz = ZoneInfo(tz_name)
    local_now = now_ref.astimezone(tz)
    hh, mm, ss = (int(part) for part in remind_time_str.split(":"))
    candidate_local = local_now.replace(hour=hh, minute=mm, second=ss, microsecond=0)
    if candidate_local <= local_now:
        candidate_local = candidate_local + timedelta(days=1)
    return candidate_local.astimezone(timezone.utc)


def get_folder_role(db: Any, user_id: str, folder_id: str) -> Optional[str]:
    """Return 'owner', 'editor', 'viewer', or None if user has no access to folder."""
    f_res = db.table("folders").select("id, owner_id").eq("id", folder_id).execute()
    if not f_res.data:
        return None
    if f_res.data[0].get("owner_id") == user_id:
        return "owner"

    m_res = (
        db.table("folder_members")
        .select("role")
        .eq("folder_id", folder_id)
        .eq("user_id", user_id)
        .execute()
    )
    if m_res.data:
        return str(m_res.data[0].get("role"))
    return None


def can_access_item(db: Any, user_id: str, item: Dict[str, Any], require_editor: bool = False) -> bool:
    """Check whether user owns uncategorized item or holds sufficient folder membership."""
    folder_id = item.get("folder_id")
    if not folder_id:
        return item.get("owner_id") == user_id
    role = get_folder_role(db, user_id, folder_id)
    if role is None:
        return False
    if require_editor:
        return role in ("owner", "editor")
    return role in ("owner", "editor", "viewer")


def _get_accessible_folder_ids(db: Any, user_id: str) -> List[str]:
    folder_ids: List[str] = []
    owned = db.table("folders").select("id").eq("owner_id", user_id).execute()
    for row in owned.data or []:
        if row.get("id"):
            folder_ids.append(row["id"])
    shared = db.table("folder_members").select("folder_id").eq("user_id", user_id).execute()
    for row in shared.data or []:
        fid = row.get("folder_id")
        if fid and fid not in folder_ids:
            folder_ids.append(fid)
    return folder_ids


def _bulk_insert_rows(db: Any, table_name: str, rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Insert multiple rows in 1 batch query when supported, falling back to single-dict inserts for test mocks."""
    if not rows:
        return []
    if len(rows) == 1:
        res = db.table(table_name).insert(rows[0]).execute()
        return [dict(r) for r in (getattr(res, "data", None) or [])]
    res = db.table(table_name).insert(rows).execute()
    data = getattr(res, "data", None) or []
    if len(data) == len(rows):
        return [dict(r) for r in data]
    inserted: List[Dict[str, Any]] = [dict(r) for r in data]
    for entry in rows[len(inserted) :]:
        single_res = db.table(table_name).insert(entry).execute()
        if getattr(single_res, "data", None):
            inserted.append(dict(single_res.data[0]))
    return inserted


def _attach_tags_to_item(
    db: Any,
    user_id: str,
    item_id: str,
    tag_names: List[str],
    *,
    links_cleared: bool = False,
) -> List[str]:
    """Attach normalized tags to an item using <=3 batched queries."""
    clean_names: List[str] = []
    seen_names: Set[str] = set()
    for raw_name in tag_names:
        tag_name = clean_text_field(raw_name, unescape_html=False)
        if tag_name and tag_name not in seen_names:
            seen_names.add(tag_name)
            clean_names.append(tag_name)
    if not clean_names:
        return []

    existing = (
        db.table("tags")
        .select("id, name")
        .eq("owner_id", user_id)
        .in_("name", clean_names)
        .execute()
    )
    tag_id_by_name: Dict[str, Any] = {
        str(row["name"]): row["id"]
        for row in (getattr(existing, "data", None) or [])
        if row.get("name") and row.get("id")
    }

    missing_names = [name for name in clean_names if name not in tag_id_by_name]
    if missing_names:
        missing_payloads = [{"owner_id": user_id, "name": name} for name in missing_names]
        try:
            created_rows = _bulk_insert_rows(db, "tags", missing_payloads)
        except Exception as exc:
            err_msg = str(exc).lower()
            if "23505" in err_msg or "duplicate" in err_msg or "unique" in err_msg:
                refetch = (
                    db.table("tags")
                    .select("id, name")
                    .eq("owner_id", user_id)
                    .in_("name", missing_names)
                    .execute()
                )
                created_rows = [dict(r) for r in (getattr(refetch, "data", None) or [])]
                found_names = {str(r.get("name") or "") for r in created_rows}
                for single_name in [n for n in missing_names if n not in found_names]:
                    try:
                        sres = db.table("tags").insert({"owner_id": user_id, "name": single_name}).execute()
                        if getattr(sres, "data", None):
                            created_rows.append(dict(sres.data[0]))
                    except Exception as inner_exc:
                        inner_msg = str(inner_exc).lower()
                        if "23505" in inner_msg or "duplicate" in inner_msg or "unique" in inner_msg:
                            one = (
                                db.table("tags")
                                .select("id, name")
                                .eq("owner_id", user_id)
                                .eq("name", single_name)
                                .limit(1)
                                .execute()
                            )
                            if getattr(one, "data", None):
                                created_rows.append(dict(one.data[0]))
                        else:
                            raise
            else:
                raise
        for row in created_rows:
            if row.get("name") and row.get("id"):
                tag_id_by_name[str(row["name"])] = row["id"]

    attached: List[str] = []
    ordered_tag_ids: List[Any] = []
    for name in clean_names:
        tid = tag_id_by_name.get(name)
        if tid:
            attached.append(name)
            ordered_tag_ids.append(tid)
    if not ordered_tag_ids:
        return []

    link_rows = [{"item_id": item_id, "tag_id": tid} for tid in ordered_tag_ids]
    if links_cleared:
        _bulk_insert_rows(db, "item_tags", link_rows)
        return attached

    item_tags_tbl = db.table("item_tags")
    upsert_fn = getattr(item_tags_tbl, "upsert", None)
    if callable(upsert_fn):
        try:
            upsert_fn(link_rows, on_conflict="item_id,tag_id", ignore_duplicates=True).execute()
            return attached
        except Exception as exc:
            logger.debug("Batch upsert on item_tags fell back to diff insert: %s", exc)

    existing_links = (
        db.table("item_tags")
        .select("tag_id")
        .eq("item_id", item_id)
        .in_("tag_id", ordered_tag_ids)
        .execute()
    )
    linked_ids = {row.get("tag_id") for row in (getattr(existing_links, "data", None) or []) if row.get("tag_id")}
    missing_links = [row for row in link_rows if row["tag_id"] not in linked_ids]
    if missing_links:
        _bulk_insert_rows(db, "item_tags", missing_links)
    return attached


def _fetch_item_tags(db: Any, item_id: str) -> List[str]:
    links = db.table("item_tags").select("tag_id").eq("item_id", item_id).execute()
    tag_ids = [row["tag_id"] for row in (links.data or []) if row.get("tag_id")]
    if not tag_ids:
        return []
    tags_res = db.table("tags").select("id, name").in_("id", tag_ids).execute()
    return [row["name"] for row in (tags_res.data or []) if row.get("name")]


def _attach_tags_batch(db: Any, rows: List[Dict[str, Any]]) -> None:
    """Batch-load tags across a list of items in <=2 queries to prevent N+1 roundtrips."""
    target_ids = [str(r["id"]) for r in rows if r.get("id") and "tags" not in r]
    if not target_ids:
        return
    links_res = db.table("item_tags").select("item_id, tag_id").in_("item_id", target_ids).execute()
    link_rows = links_res.data or []
    tag_ids = list({row["tag_id"] for row in link_rows if row.get("tag_id")})
    tag_name_by_id: Dict[str, str] = {}
    if tag_ids:
        tags_res = db.table("tags").select("id, name").in_("id", tag_ids).execute()
        for t in tags_res.data or []:
            if t.get("id") and t.get("name"):
                tag_name_by_id[str(t["id"])] = str(t["name"])
    tags_by_item: Dict[str, List[str]] = {iid: [] for iid in target_ids}
    for lr in link_rows:
        iid = str(lr.get("item_id") or "")
        tid = str(lr.get("tag_id") or "")
        name = tag_name_by_id.get(tid)
        if iid in tags_by_item and name and name not in tags_by_item[iid]:
            tags_by_item[iid].append(name)
    for r in rows:
        iid = str(r.get("id") or "")
        if "tags" not in r and iid:
            r["tags"] = tags_by_item.get(iid, [])


def upsert_item_reminder(
    db: Any,
    user_id: str,
    item_id: str,
    title_snapshot: Optional[str],
    reminder: ReminderConfig,
) -> Dict[str, Any]:
    """Upsert a single reminder rule (once or every_n_days) for (item_id, user_id)."""
    if reminder.remind_at is not None:
        remind_at_dt = reminder.remind_at
        if remind_at_dt.tzinfo is None:
            remind_at_dt = remind_at_dt.replace(tzinfo=timezone.utc)
        else:
            remind_at_dt = remind_at_dt.astimezone(timezone.utc)
    else:
        assert reminder.remind_time is not None
        remind_at_dt = compute_next_occurrence_utc(reminder.remind_time, reminder.timezone)

    now_iso = _now_iso()
    payload: Dict[str, Any] = {
        "item_id": item_id,
        "user_id": user_id,
        "schedule_type": reminder.schedule_type,
        "remind_at": remind_at_dt.isoformat(),
        "repeat_every_days": reminder.repeat_every_days,
        "remind_time": reminder.remind_time,
        "timezone": reminder.timezone,
        "status": "cancelled" if reminder.is_enabled is False else "pending",
        "sent_at": None,
        "title_snapshot": clean_text_field(reminder.title_snapshot or title_snapshot, unescape_html=False),
        "updated_at": now_iso,
    }

    existing = db.table("reminders").select("id").eq("item_id", item_id).eq("user_id", user_id).execute()
    if existing.data:
        res = (
            db.table("reminders")
            .update(payload)
            .eq("id", existing.data[0]["id"])
            .execute()
        )
        return res.data[0] if res.data else payload

    payload["created_at"] = now_iso
    try:
        res = db.table("reminders").insert(payload).execute()
        return res.data[0] if res.data else payload
    except Exception as exc:
        if _is_unique_violation(exc):
            _log_db_warning("reminders", "insert_conflict", exc)
            existing_retry = db.table("reminders").select("id").eq("item_id", item_id).eq("user_id", user_id).execute()
            if existing_retry.data:
                update_payload = {k: v for k, v in payload.items() if k != "created_at"}
                upd_res = (
                    db.table("reminders")
                    .update(update_payload)
                    .eq("id", existing_retry.data[0]["id"])
                    .execute()
                )
                return upd_res.data[0] if upd_res.data else update_payload
        _log_db_warning("reminders", "insert", exc)
        raise


def _with_item_compat_fields(item: Dict[str, Any]) -> Dict[str, Any]:
    """Ensure API compatibility aliases (thumbnail_url, user_note, tag_names, is_favorite) exist alongside SQL columns."""
    media = item.get("media_items") or []
    first_media = None
    if isinstance(media, list) and media:
        head = media[0]
        if isinstance(head, str):
            first_media = head
        elif isinstance(head, dict):
            first_media = head.get("thumbnail_url") or head.get("media_url") or head.get("url")
    item.setdefault("thumbnail_url", item.get("image_url") or first_media)
    item.setdefault("user_note", item.get("note"))
    if "tags" in item:
        item.setdefault("tag_names", item["tags"])
    item.setdefault("is_favorite", bool(item.get("is_favorite", False)))
    item.setdefault("is_pinned", bool(item.get("is_pinned", False)))
    item.setdefault("pinned_at", item.get("pinned_at") or None)
    item.setdefault("comment_count", int(item.get("comment_count") or 0))
    if not isinstance(item.get("reaction_summary"), list):
        item["reaction_summary"] = []
    return item


def _attach_engagement_summary_batch(db: Any, items: List[Dict[str, Any]]) -> None:
    """Attach comment_count and top reaction_summary onto accessible items without N+1 queries."""
    if not items:
        return
    for row in items:
        row.setdefault("comment_count", 0)
        row.setdefault("reaction_summary", [])

    target_item_ids = [str(row["id"]) for row in items if row.get("id")]
    if not target_item_ids:
        return

    if (
        hasattr(db, "rpc")
        and callable(getattr(db, "rpc", None))
        and all(_is_valid_uuid(iid) for iid in target_item_ids)
    ):
        try:
            rpc_res = db.rpc("get_items_engagement_summary", {"p_item_ids": target_item_ids}).execute()
            rpc_rows = getattr(rpc_res, "data", None)
            if isinstance(rpc_rows, list):
                summary_by_id = {str(r.get("item_id") or ""): r for r in rpc_rows if r.get("item_id")}
                for row in items:
                    iid = str(row.get("id") or "")
                    if iid in summary_by_id:
                        entry = summary_by_id[iid]
                        row["comment_count"] = int(entry.get("comment_count") or 0)
                        raw_sum = entry.get("reaction_summary")
                        row["reaction_summary"] = raw_sum if isinstance(raw_sum, list) else []
                return
        except Exception as exc:
            logger.debug("get_items_engagement_summary RPC fallback to Python batch: %s", exc)

    comment_counts: Dict[str, int] = {}
    reaction_counts: Dict[str, Dict[str, int]] = {}
    try:
        c_res = db.table("item_comments").select("item_id").in_("item_id", target_item_ids).limit(10000).execute()
        for crow in c_res.data or []:
            iid = str(crow.get("item_id") or "")
            if iid:
                comment_counts[iid] = comment_counts.get(iid, 0) + 1
    except Exception as exc:
        logger.debug("Skipping engagement comment count lookup: %s", exc)

    try:
        r_res = db.table("item_reactions").select("item_id, emoji").in_("item_id", target_item_ids).limit(10000).execute()
        for rrow in r_res.data or []:
            iid = str(rrow.get("item_id") or "")
            emoji = str(rrow.get("emoji") or "")
            if iid and emoji:
                bucket = reaction_counts.setdefault(iid, {})
                bucket[emoji] = bucket.get(emoji, 0) + 1
    except Exception as exc:
        logger.debug("Skipping engagement reaction count lookup: %s", exc)

    for row in items:
        iid = str(row.get("id") or "")
        if not iid:
            continue
        row["comment_count"] = comment_counts.get(iid, 0)
        emojis_map = reaction_counts.get(iid, {})
        sorted_emojis = sorted(emojis_map.items(), key=lambda kv: (-kv[1], kv[0]))[:6]
        row["reaction_summary"] = [{"emoji": em, "count": cnt} for em, cnt in sorted_emojis]


def _auto_provision_profile(db: Any, user_id: str) -> None:
    """Ensure a minimal public.profiles row exists for user_id before retrying item insert."""
    try:
        existing = db.table("profiles").select("id").eq("id", user_id).execute()
        if existing.data:
            return
    except Exception as exc:
        _log_db_warning("profiles", "select", exc)
    try:
        db.table("profiles").insert({"id": user_id}).execute()
    except Exception as exc:
        if not _is_unique_violation(exc):
            _log_db_warning("profiles", "auto_provision", exc)


def _find_existing_item_for_user(
    db: Any,
    user_id: str,
    url_hash: str,
    canon_url: str,
    raw_url: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    res = db.table("items").select("*").eq("owner_id", user_id).eq("url_hash", url_hash).execute()
    if res.data:
        return dict(res.data[0])
    res_canon = db.table("items").select("*").eq("owner_id", user_id).eq("canonical_url", canon_url).execute()
    if res_canon.data:
        return dict(res_canon.data[0])
    if raw_url:
        res_raw = db.table("items").select("*").eq("owner_id", user_id).eq("url", raw_url).execute()
        if res_raw.data:
            return dict(res_raw.data[0])
    return None


def _bump_existing_item(
    db: Any,
    existing_item: Dict[str, Any],
    req: ItemCreateRequest,
    canon_url: str,
    clean_title: Optional[str],
    clean_desc: Optional[str],
    clean_note: Optional[str],
    clean_image: Optional[str],
    clean_embed_url: Optional[str],
    now_iso: str,
) -> Dict[str, Any]:
    item_id = existing_item["id"]
    if existing_item.get("status") in ("done", "archived") and req.reminder is not None and req.status in ("done", "archived"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot set a reminder on a done or archived item.",
        )
    bump_updates: Dict[str, Any] = {"saved_at": now_iso, "updated_at": now_iso}
    if clean_title is not None:
        bump_updates["title"] = clean_title
    if clean_desc is not None:
        bump_updates["description"] = clean_desc
    if clean_note is not None:
        bump_updates["note"] = clean_note
    if req.folder_id is not None:
        bump_updates["folder_id"] = req.folder_id
    if clean_image is not None:
        bump_updates["image_url"] = clean_image
    if clean_embed_url is not None:
        bump_updates["embed_url"] = clean_embed_url
    if req.media_items:
        bump_updates["media_items"] = req.media_items
    if req.embed_type and req.embed_type != "none":
        bump_updates["embed_type"] = req.embed_type
    if req.platform:
        bump_updates["platform"] = req.platform
    if req.content_type:
        bump_updates["content_type"] = req.content_type
    if req.is_favorite is not None:
        bump_updates["is_favorite"] = bool(req.is_favorite)
    if req.is_pinned is not None:
        eff_folder_id = req.folder_id if req.folder_id is not None else existing_item.get("folder_id")
        if req.is_pinned and not eff_folder_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Cannot pin an uncategorized item.",
            )
        bump_updates["is_pinned"] = bool(req.is_pinned)
        bump_updates["pinned_at"] = now_iso if req.is_pinned else None
    elif req.folder_id is not None and req.folder_id != existing_item.get("folder_id"):
        bump_updates["is_pinned"] = False
        bump_updates["pinned_at"] = None
    if existing_item.get("status") in ("done", "archived") and (
        req.reminder is not None or "status" in req.model_fields_set
    ):
        bump_updates["status"] = req.status
        if req.status != "done":
            bump_updates["done_at"] = None
    elif "status" in req.model_fields_set:
        bump_updates["status"] = req.status
        if req.status != "done":
            bump_updates["done_at"] = None

    merged_after_bump = {**existing_item, **bump_updates}
    merged_desc = str(merged_after_bump.get("description") or "").strip()
    merged_title = str(merged_after_bump.get("title") or "").strip()
    merged_title_clean = re.sub(r"^\(\d+\+?\)\s+", "", merged_title).strip().lower()
    merged_plat = str(merged_after_bump.get("platform") or "").lower()
    canon_lower = canon_url.lower()
    canon_path = urllib.parse.urlparse(canon_lower).path or "/"
    is_yt = merged_plat == "youtube" or "youtube.com" in canon_lower or "youtu.be" in canon_lower
    needs_re_enrich = (
        not merged_after_bump.get("image_url")
        or not merged_desc
        or merged_desc.endswith(("...", "…", '".', "”."))
        or merged_title_clean
        in (
            "",
            "instagram",
            "log in • instagram",
            "login • instagram",
            "เข้าสู่ระบบ • instagram",
            "facebook",
            "facebook - log in or sign up",
            "log into facebook",
            "tiktok",
            "tiktok - make your day",
            "watch trending videos for you | tiktok",
            "youtube",
            "- youtube",
            "x",
            "twitter",
            "home / x",
            "reddit",
        )
        or (is_yt and merged_desc.startswith(("By ", "วิดีโอ YouTube")))
        or (
            is_yt
            and "/post/" in canon_path
            and (
                not merged_desc
                or not merged_after_bump.get("image_url")
                or merged_after_bump.get("content_type") not in ("post", "video")
            )
        )
        or ("tiktok.com" in canon_lower and "/photo/" in canon_path and (not merged_desc or merged_desc.startswith("@")))
        or (
            (
                (is_yt and "/post/" not in canon_path and not re.search(r"/(?:@|channel/|c/|user/)", canon_path))
                or (merged_plat == "tiktok" and "/photo/" not in canon_path and not re.match(r"^/@[^/]+/?$", canon_path))
                or merged_plat == "vimeo"
            )
            and not merged_after_bump.get("embed_url")
        )
    )
    if needs_re_enrich:
        bump_updates["enrich_status"] = "pending"
        bump_updates["enrich_attempts"] = 0

    try:
        upd_res = _execute_item_write_with_column_fallback(
            lambda data: db.table("items").update(data).eq("id", item_id).execute(),
            bump_updates,
        )
    except Exception as exc:
        _log_db_warning("items", "update_bump", exc)
        raise
    return dict(upd_res.data[0]) if upd_res.data else {**existing_item, **bump_updates}


def create_or_bump_item(db: Any, user_id: str, req: ItemCreateRequest) -> Dict[str, Any]:
    """Persist item immediately with enrich_status='pending' without waiting on live unfurling."""
    if req.folder_id:
        role = get_folder_role(db, user_id, req.folder_id)
        if role not in ("owner", "editor"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have editor permission in the target folder.",
            )

    canon_url = canonicalize_url(req.url)
    url_hash = compute_url_hash(req.url)
    clean_title = clean_text_field(req.title, unescape_html=True)
    clean_desc = clean_text_field(req.description, unescape_html=True)
    clean_note = clean_text_field(req.note, unescape_html=False)
    clean_image = req.image_url.strip() if isinstance(req.image_url, str) and req.image_url.strip() else None
    clean_embed_url = req.embed_url.strip() if isinstance(req.embed_url, str) and req.embed_url.strip() else None
    now_iso = _now_iso()

    existing_item = _find_existing_item_for_user(db, user_id, url_hash, canon_url)

    if existing_item:
        item = _bump_existing_item(
            db,
            existing_item,
            req,
            canon_url,
            clean_title,
            clean_desc,
            clean_note,
            clean_image,
            clean_embed_url,
            now_iso,
        )
        item_id = item.get("id", "")
        deduplicated = True
    else:
        if req.reminder is not None and req.status in ("done", "archived"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot set a reminder on a done or archived item.",
            )
        payload: Dict[str, Any] = {
            "owner_id": user_id,
            "folder_id": req.folder_id,
            "url": req.url.strip(),
            "canonical_url": canon_url,
            "url_hash": url_hash,
            "title": clean_title if clean_title is not None else canon_url,
            "description": clean_desc,
            "image_url": clean_image,
            "media_items": req.media_items or [],
            "embed_type": req.embed_type or "none",
            "embed_url": clean_embed_url,
            "content_type": req.content_type,
            "platform": req.platform,
            "note": clean_note,
            "status": req.status,
            "enrich_status": "pending",
            "enrich_attempts": 0,
            "saved_at": now_iso,
            "updated_at": now_iso,
        }
        if req.is_favorite is not None:
            payload["is_favorite"] = bool(req.is_favorite)
        if req.is_pinned is not None:
            if req.is_pinned and not req.folder_id:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail="Cannot pin an uncategorized item.",
                )
            payload["is_pinned"] = bool(req.is_pinned)
            payload["pinned_at"] = now_iso if req.is_pinned else None

        deduplicated = False
        try:
            ins_res = _execute_item_write_with_column_fallback(
                lambda data: db.table("items").insert(data).execute(),
                payload,
            )
            item = dict(ins_res.data[0]) if ins_res.data else payload
            item_id = item.get("id", "")
        except Exception as exc:
            if _is_unique_violation(exc):
                _log_db_warning("items", "insert_unique_conflict", exc)
                conflict_item = _find_existing_item_for_user(db, user_id, url_hash, canon_url, req.url.strip())
                if not conflict_item:
                    raise
                item = _bump_existing_item(
                    db,
                    conflict_item,
                    req,
                    canon_url,
                    clean_title,
                    clean_desc,
                    clean_note,
                    clean_image,
                    clean_embed_url,
                    now_iso,
                )
                item_id = item.get("id", "")
                deduplicated = True
            elif _is_fk_violation(exc):
                _log_db_warning("items", "insert_fk_violation", exc)
                err_lower = str(exc).lower()
                if "items_folder_id_fkey" in err_lower or "folder_id" in err_lower:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Target folder not found.",
                    ) from exc
                _auto_provision_profile(db, user_id)
                try:
                    ins_res = _execute_item_write_with_column_fallback(
                        lambda data: db.table("items").insert(data).execute(),
                        payload,
                    )
                    item = dict(ins_res.data[0]) if ins_res.data else payload
                    item_id = item.get("id", "")
                except Exception as retry_exc:
                    if _is_unique_violation(retry_exc):
                        _log_db_warning("items", "insert_retry_unique_conflict", retry_exc)
                        conflict_item = _find_existing_item_for_user(db, user_id, url_hash, canon_url, req.url.strip())
                        if not conflict_item:
                            raise
                        item = _bump_existing_item(
                            db,
                            conflict_item,
                            req,
                            canon_url,
                            clean_title,
                            clean_desc,
                            clean_note,
                            clean_image,
                            clean_embed_url,
                            now_iso,
                        )
                        item_id = item.get("id", "")
                        deduplicated = True
                    else:
                        _log_db_warning("items", "insert_retry", retry_exc)
                        raise
            else:
                _log_db_warning("items", "insert", exc)
                raise

    attached_tags: Optional[List[str]] = None
    if req.tags and item_id:
        attached_tags = _attach_tags_to_item(
            db,
            user_id,
            item_id,
            req.tags,
            links_cleared=(not deduplicated),
        )

    if req.reminder and item_id:
        rem = upsert_item_reminder(db, user_id, item_id, item.get("title"), req.reminder)
        item["reminder"] = rem

    if not deduplicated:
        item["tags"] = attached_tags if attached_tags is not None else []
    else:
        item["tags"] = _fetch_item_tags(db, item_id) if item_id else []
    item["deduplicated"] = deduplicated
    _attach_engagement_summary_batch(db, [item])
    return _with_item_compat_fields(item)


_CURSOR_ID_RE = re.compile(r"^[A-Za-z0-9_\-]{1,64}$")
_DECODED_TZ_PLUS_RE = re.compile(r"(\d) (\d{2}:?\d{2})$")


def _normalize_iso_timestamp(raw_ts: str) -> str:
    """Validate and normalize an ISO-8601 timestamp string to UTC ISO format."""
    cleaned = _DECODED_TZ_PLUS_RE.sub(r"\1+\2", raw_ts.strip())
    if "T" not in cleaned and " " not in cleaned:
        raise ValueError("Missing time component")
    dt = datetime.fromisoformat(cleaned.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def _safe_sort_ts(raw_ts: Any) -> str:
    """Normalize saved_at timestamps to UTC ISO strings for consistent keyset sorting."""
    text = str(raw_ts or "").strip()
    if not text:
        return ""
    try:
        return _normalize_iso_timestamp(text)
    except ValueError:
        return text


def _is_valid_uuid(val: str) -> bool:
    """Return True if val is a syntactically valid UUID."""
    try:
        uuid.UUID(val)
        return True
    except (ValueError, TypeError, AttributeError):
        return False


def _parse_keyset_cursor(cursor: Optional[str]) -> Optional[Tuple[str, str]]:
    """Parse and strictly validate keyset cursor encoded as '{saved_at}|{item_id}'."""
    if cursor is None or not cursor.strip():
        return None
    parts = cursor.strip().split("|", 1)
    if len(parts) != 2 or not parts[0].strip() or not parts[1].strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid pagination cursor format.",
        )
    raw_ts, raw_id = parts[0].strip(), parts[1].strip()
    if not _CURSOR_ID_RE.match(raw_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid pagination cursor format.",
        )
    try:
        normalized_ts = _normalize_iso_timestamp(raw_ts)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid pagination cursor format.",
        ) from None
    return normalized_ts, raw_id


def list_and_search_items(
    db: Any,
    user_id: str,
    q: Optional[str] = None,
    status_filter: Optional[str] = None,
    folder_id: Optional[str] = None,
    tag: Optional[str] = None,
    platform: Optional[str] = None,
    content_type: Optional[str] = None,
    limit: int = 20,
    offset: int = 0,
    cursor: Optional[str] = None,
    accessible_folders: Optional[Set[str]] = None,
) -> List[Dict[str, Any]]:
    """List and search accessible items across all 4 text fields + url with optional keyset cursor."""
    cursor_tuple = _parse_keyset_cursor(cursor)

    if accessible_folders is None:
        accessible_folders = set(_get_accessible_folder_ids(db, user_id))
    if folder_id and folder_id not in accessible_folders:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to folder.")

    if (
        hasattr(db, "rpc")
        and callable(getattr(db, "rpc", None))
        and (cursor_tuple is None or _is_valid_uuid(cursor_tuple[1]))
    ):
        try:
            rpc_res = db.rpc(
                "search_user_items_for_user",
                {
                    "p_user_id": user_id,
                    "p_query": q.strip() if q and q.strip() else None,
                    "p_folder_id": folder_id,
                    "p_tag_name": tag.strip() if tag and tag.strip() else None,
                    "p_status": status_filter,
                    "p_platform": platform,
                    "p_content_type": content_type,
                    "p_cursor_saved_at": cursor_tuple[0] if cursor_tuple else None,
                    "p_cursor_id": cursor_tuple[1] if cursor_tuple else None,
                    "p_limit": limit,
                    "p_offset": 0 if cursor_tuple else offset,
                },
            ).execute()
            rpc_rows = getattr(rpc_res, "data", None)
            if isinstance(rpc_rows, list):
                results: List[Dict[str, Any]] = [dict(row) for row in rpc_rows]
                if folder_id:
                    results.sort(
                        key=lambda row: (
                            1 if row.get("is_pinned") else 0,
                            _safe_sort_ts(row.get("pinned_at")),
                            _safe_sort_ts(row.get("saved_at")),
                            str(row.get("id") or ""),
                        ),
                        reverse=True,
                    )
                _attach_tags_batch(db, results)
                _attach_engagement_summary_batch(db, results)
                for item_dict in results:
                    _with_item_compat_fields(item_dict)
                return results
        except Exception as rpc_exc:
            logger.debug("search_user_items_for_user RPC fallback to Python filter: %s", rpc_exc)

    owned_res = db.table("items").select("*").eq("owner_id", user_id).execute()
    seen_ids = set()
    candidates: List[Dict[str, Any]] = []
    for row in owned_res.data or []:
        row_folder_id = row.get("folder_id")
        if row_folder_id is not None and row_folder_id not in accessible_folders:
            continue
        if row.get("id") not in seen_ids:
            seen_ids.add(row.get("id"))
            candidates.append(dict(row))

    if accessible_folders:
        shared_res = db.table("items").select("*").in_("folder_id", list(accessible_folders)).execute()
        for row in shared_res.data or []:
            if row.get("id") not in seen_ids:
                seen_ids.add(row.get("id"))
                candidates.append(dict(row))

    if status_filter:
        candidates = [item for item in candidates if item.get("status") == status_filter]
    if folder_id:
        candidates = [item for item in candidates if item.get("folder_id") == folder_id]
    if platform:
        candidates = [item for item in candidates if item.get("platform") == platform]
    if content_type:
        candidates = [item for item in candidates if item.get("content_type") == content_type]

    if tag and tag.strip() and candidates:
        tag_norm = normalize_unicode_text(tag.strip()).lower()
        candidate_ids = [item["id"] for item in candidates if item.get("id")]
        links_res = db.table("item_tags").select("item_id, tag_id").in_("item_id", candidate_ids).execute()
        candidate_tag_ids = list({row["tag_id"] for row in (links_res.data or []) if row.get("tag_id")})
        if not candidate_tag_ids:
            return []
        tag_rows = db.table("tags").select("id, name").in_("id", candidate_tag_ids).execute()
        matching_tag_ids = {
            row["id"]
            for row in (tag_rows.data or [])
            if normalize_unicode_text(row.get("name", "")).lower() == tag_norm
        }
        if not matching_tag_ids:
            return []
        valid_ids = {row["item_id"] for row in (links_res.data or []) if row.get("tag_id") in matching_tag_ids}
        candidates = [item for item in candidates if item.get("id") in valid_ids]
    elif tag and tag.strip():
        return []

    if q and q.strip():
        needle = normalize_unicode_text(q.strip()).lower()
        filtered: List[Dict[str, Any]] = []
        for item in candidates:
            haystack = " ".join(
                normalize_unicode_text(item.get(field) or "")
                for field in ("title", "description", "note", "ai_summary", "url")
            ).lower()
            if needle in haystack:
                filtered.append(item)
        candidates = filtered

    if folder_id:
        def _folder_sort_key(row: Dict[str, Any]) -> Tuple[int, str, str, str]:
            return (
                1 if row.get("is_pinned") else 0,
                _safe_sort_ts(row.get("pinned_at")),
                _safe_sort_ts(row.get("saved_at")),
                str(row.get("id") or ""),
            )

        candidates.sort(key=_folder_sort_key, reverse=True)
        if cursor_tuple is not None:
            cursor_row = next((row for row in candidates if str(row.get("id") or "") == cursor_tuple[1]), None)
            if cursor_row is None and (not hasattr(db, "rpc") or _is_valid_uuid(cursor_tuple[1])):
                c_res = (
                    db.table("items")
                    .select("id, is_pinned, pinned_at, saved_at")
                    .eq("id", cursor_tuple[1])
                    .eq("folder_id", folder_id)
                    .execute()
                )
                cursor_row = c_res.data[0] if getattr(c_res, "data", None) else None
            cursor_key = (
                _folder_sort_key(cursor_row)
                if cursor_row is not None
                else (0, "", cursor_tuple[0], cursor_tuple[1])
            )
            candidates = [item for item in candidates if _folder_sort_key(item) < cursor_key]
            sliced = candidates[:limit]
        else:
            sliced = candidates[offset : offset + limit]
    else:
        candidates.sort(
            key=lambda row: (_safe_sort_ts(row.get("saved_at")), str(row.get("id") or "")),
            reverse=True,
        )
        if cursor_tuple is not None:
            candidates = [
                item
                for item in candidates
                if (_safe_sort_ts(item.get("saved_at")), str(item.get("id") or "")) < cursor_tuple
            ]
            sliced = candidates[:limit]
        else:
            sliced = candidates[offset : offset + limit]

    _attach_tags_batch(db, sliced)
    _attach_engagement_summary_batch(db, sliced)
    for row in sliced:
        _with_item_compat_fields(row)
    return sliced


def get_item_for_user(db: Any, user_id: str, item_id: str) -> Dict[str, Any]:
    res = db.table("items").select("*").eq("id", item_id).execute()
    if not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    item = dict(res.data[0])
    if not can_access_item(db, user_id, item, require_editor=False):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    item["tags"] = _fetch_item_tags(db, item_id)
    _attach_engagement_summary_batch(db, [item])
    rem_res = db.table("reminders").select("*").eq("item_id", item_id).eq("user_id", user_id).execute()
    item["reminders"] = rem_res.data or []
    return _with_item_compat_fields(item)


def update_item_for_user(db: Any, user_id: str, item_id: str, req: ItemUpdateRequest) -> Dict[str, Any]:
    res = db.table("items").select("*").eq("id", item_id).execute()
    if not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    item = dict(res.data[0])
    if not can_access_item(db, user_id, item, require_editor=True):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Editor permission required.")

    updates: Dict[str, Any] = {}
    fields_set = req.model_fields_set
    if "title" in fields_set:
        updates["title"] = clean_text_field(req.title, unescape_html=True)
    if "description" in fields_set:
        updates["description"] = clean_text_field(req.description, unescape_html=True)
    if "note" in fields_set:
        updates["note"] = clean_text_field(req.note, unescape_html=False)
    if "folder_id" in fields_set:
        old_folder_id = item.get("folder_id")
        if req.folder_id != old_folder_id:
            old_folder_role = get_folder_role(db, user_id, old_folder_id) if old_folder_id else None
            if item.get("owner_id") != user_id and old_folder_role != "owner":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only the item owner or folder owner can move an item across folders.",
                )
            if req.folder_id is not None:
                role = get_folder_role(db, user_id, req.folder_id)
                if role not in ("owner", "editor"):
                    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Target folder access denied.")
            old_owner_id = str(item.get("owner_id") or "")
            if old_owner_id and old_owner_id != user_id:
                contributor_keeps_access = (
                    req.folder_id is not None
                    and get_folder_role(db, old_owner_id, req.folder_id) in ("owner", "editor")
                )
                if not contributor_keeps_access:
                    updates["owner_id"] = user_id
        updates["folder_id"] = req.folder_id
        if req.folder_id != old_folder_id and ("is_pinned" not in fields_set or req.is_pinned is None):
            updates["is_pinned"] = False
            updates["pinned_at"] = None
    if "platform" in fields_set:
        updates["platform"] = req.platform
    if "content_type" in fields_set:
        updates["content_type"] = req.content_type
    if "image_url" in fields_set:
        updates["image_url"] = req.image_url
    if "embed_url" in fields_set:
        updates["embed_url"] = req.embed_url
    if "embed_type" in fields_set and req.embed_type is not None:
        updates["embed_type"] = req.embed_type
    if "media_items" in fields_set:
        updates["media_items"] = req.media_items or []
    if "is_favorite" in fields_set and req.is_favorite is not None:
        updates["is_favorite"] = bool(req.is_favorite)
    if "is_pinned" in fields_set and req.is_pinned is not None:
        next_pinned = bool(req.is_pinned)
        eff_folder_id = updates["folder_id"] if "folder_id" in updates else item.get("folder_id")
        if next_pinned and not eff_folder_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Cannot pin an uncategorized item.",
            )
        updates["is_pinned"] = next_pinned
        updates["pinned_at"] = _now_iso() if next_pinned else None
    if "status" in fields_set and req.status is not None:
        updates["status"] = req.status
        if req.status == "done":
            updates["done_at"] = _now_iso()
        else:
            updates["done_at"] = None
        if req.status in ("done", "archived") and item.get("status") != req.status:
            db.table("reminders").update({"status": "cancelled", "updated_at": _now_iso()}).eq(
                "item_id", item_id
            ).eq("status", "pending").execute()

    if updates:
        updates["updated_at"] = _now_iso()
        try:
            upd_res = db.table("items").update(updates).eq("id", item_id).execute()
        except Exception as exc:
            if "is_favorite" in updates and ("is_favorite" in str(exc) or "PGRST204" in str(exc)):
                updates.pop("is_favorite", None)
                upd_res = db.table("items").update(updates).eq("id", item_id).execute()
            else:
                raise
        item = dict(upd_res.data[0]) if upd_res.data else {**item, **updates}

    if "tags" in fields_set and req.tags is not None:
        db.table("item_tags").delete().eq("item_id", item_id).execute()
        tag_owner_id = str(item.get("owner_id") or user_id)
        item["tags"] = _attach_tags_to_item(
            db,
            tag_owner_id,
            item_id,
            req.tags,
            links_cleared=True,
        )
    else:
        item["tags"] = _fetch_item_tags(db, item_id)
    _attach_engagement_summary_batch(db, [item])
    return _with_item_compat_fields(item)


def delete_item_for_user(db: Any, user_id: str, item_id: str) -> Dict[str, Any]:
    res = db.table("items").select("id, owner_id, folder_id").eq("id", item_id).execute()
    if not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    row = res.data[0]
    folder_id = row.get("folder_id")
    item_owner_id = row.get("owner_id")
    if not folder_id:
        allowed = item_owner_id == user_id
    else:
        role = get_folder_role(db, user_id, folder_id)
        allowed = role == "owner" or (item_owner_id == user_id and role == "editor")
    if not allowed:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only owner can delete item.")
    if getattr(db, "is_local_dev", False):
        db.table("item_tags").delete().eq("item_id", item_id).execute()
        db.table("reminders").delete().eq("item_id", item_id).execute()
        db.table("item_comments").delete().eq("item_id", item_id).execute()
        db.table("item_reactions").delete().eq("item_id", item_id).execute()
    db.table("items").delete().eq("id", item_id).execute()
    return {"deleted": True, "item_id": item_id}


def _attach_folder_member_counts(db: Any, folders: List[Dict[str, Any]]) -> None:
    """Attach accurate non-owner collaborator counts onto folder dicts without N+1 queries."""
    folder_ids = [f.get("id") for f in folders if f.get("id")]
    if not folder_ids:
        return
    try:
        mem_res = db.table("folder_members").select("folder_id, user_id, role").in_("folder_id", folder_ids).execute()
    except Exception:
        return
    counts: Dict[str, int] = {}
    for row in mem_res.data or []:
        fid = row.get("folder_id")
        if fid and row.get("role") != "owner":
            counts[fid] = counts.get(fid, 0) + 1
    for f in folders:
        fid = f.get("id")
        f["member_count"] = counts.get(fid, 0) if fid else 0


def list_folders_for_user(db: Any, user_id: str) -> List[Dict[str, Any]]:
    owned = db.table("folders").select("*").eq("owner_id", user_id).execute()
    folders: List[Dict[str, Any]] = []
    seen = set()
    for row in owned.data or []:
        f = dict(row)
        f["role"] = "owner"
        folders.append(f)
        seen.add(f["id"])

    memberships = db.table("folder_members").select("folder_id, role").eq("user_id", user_id).execute()
    role_by_fid: Dict[str, Any] = {}
    shared_ids: List[str] = []
    for m in memberships.data or []:
        fid = m.get("folder_id")
        if not fid or fid in seen or fid in role_by_fid:
            continue
        role_by_fid[fid] = m.get("role")
        shared_ids.append(fid)

    if shared_ids:
        shared_res = db.table("folders").select("*").in_("id", shared_ids).execute()
        shared_by_id = {row["id"]: row for row in (getattr(shared_res, "data", None) or []) if row.get("id")}
        for fid in shared_ids:
            row = shared_by_id.get(fid)
            if row:
                f = dict(row)
                f["role"] = role_by_fid[fid]
                folders.append(f)
                seen.add(fid)
    _attach_folder_member_counts(db, folders)
    return folders


def create_folder_for_user(db: Any, user_id: str, req: FolderCreateRequest) -> Dict[str, Any]:
    clean_name = clean_text_field(req.name, unescape_html=False)
    if not clean_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder name cannot be blank.")
    now_iso = _now_iso()
    payload: Dict[str, Any] = {
        "owner_id": user_id,
        "name": clean_name,
        "emoji": req.emoji,
        "is_shared": False,
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    if req.cover_url:
        payload["cover_url"] = req.cover_url
    try:
        res = db.table("folders").insert(payload).execute()
    except Exception as exc:
        if "cover_url" in payload and ("cover_url" in str(exc) or "PGRST204" in str(exc)):
            payload.pop("cover_url", None)
            res = db.table("folders").insert(payload).execute()
        else:
            raise
    row = dict(res.data[0]) if res.data else payload
    row["role"] = "owner"
    row.setdefault("member_count", 0)
    return row


def update_folder_for_user(db: Any, user_id: str, folder_id: str, req: FolderUpdateRequest) -> Dict[str, Any]:
    f_res = db.table("folders").select("*").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
    if f_res.data[0].get("owner_id") != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only folder owner can update folder.")

    updates: Dict[str, Any] = {}
    if req.name is not None:
        clean_name = clean_text_field(req.name, unescape_html=False)
        if not clean_name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder name cannot be blank.")
        updates["name"] = clean_name
    if "emoji" in req.model_fields_set:
        updates["emoji"] = req.emoji
    if "cover_url" in req.model_fields_set:
        updates["cover_url"] = req.cover_url
    if not updates:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No folder fields to update.")

    updates["updated_at"] = _now_iso()
    try:
        res = db.table("folders").update(updates).eq("id", folder_id).execute()
    except Exception as exc:
        if "cover_url" in updates and ("cover_url" in str(exc) or "PGRST204" in str(exc)):
            updates.pop("cover_url", None)
            if len(updates) <= 1:
                return dict(f_res.data[0])
            res = db.table("folders").update(updates).eq("id", folder_id).execute()
        else:
            raise
    return dict(res.data[0]) if res.data else {**f_res.data[0], **updates}


def delete_folder_for_user(db: Any, user_id: str, folder_id: str) -> Dict[str, Any]:
    f_res = db.table("folders").select("id, owner_id").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
    if f_res.data[0].get("owner_id") != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only folder owner can delete folder.")
    # Detach items and clean up membership/invite rows cleanly in both LocalDev and Supabase.
    db.table("items").update(
        {"folder_id": None, "is_pinned": False, "pinned_at": None, "updated_at": _now_iso()}
    ).eq("folder_id", folder_id).execute()
    for rel_table in ("folder_members", "folder_invites"):
        db.table(rel_table).delete().eq("folder_id", folder_id).execute()
    db.table("folders").delete().eq("id", folder_id).execute()
    return {"deleted": True, "folder_id": folder_id}


def upload_folder_cover_for_user(
    db: Any,
    user_id: str,
    req: FolderCoverUploadRequest,
) -> Dict[str, Any]:
    """Decode base64 raster image, compress to WebP, upload to Storage, and optionally update folder."""
    if req.folder_id:
        f_res = db.table("folders").select("id, owner_id").eq("id", req.folder_id).execute()
        if not f_res.data:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
        if f_res.data[0].get("owner_id") != user_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only folder owner can update folder cover.")

    raw_str = (req.image_base64 or "").strip()
    if raw_str.lower().startswith("data:"):
        comma_idx = raw_str.find(",")
        if comma_idx == -1:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid data URI image payload.")
        header = raw_str[:comma_idx].lower()
        if ";base64" not in header or "image/svg" in header or not header.startswith("data:image/"):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported image data URI format.")
        raw_str = raw_str[comma_idx + 1 :].strip()

    try:
        raw_bytes = base64.b64decode(raw_str, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid base64 image payload.") from exc

    from Unfurl.webp_storage import MAX_RAW_IMAGE_BYTES, upload_custom_folder_cover

    if len(raw_bytes) > MAX_RAW_IMAGE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Image size exceeds {MAX_RAW_IMAGE_BYTES // (1024 * 1024)} MB limit.",
        )

    try:
        uploaded = upload_custom_folder_cover(raw_bytes, user_id=user_id, db=db)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc

    cover_url = uploaded["cover_url"]
    if req.folder_id:
        try:
            db.table("folders").update({"cover_url": cover_url, "updated_at": _now_iso()}).eq(
                "id", req.folder_id
            ).execute()
        except Exception as exc:
            if "cover_url" not in str(exc) and "PGRST204" not in str(exc):
                raise

    return {
        "cover_url": cover_url,
        "folder_id": req.folder_id,
        "size_bytes": uploaded["size_bytes"],
        "content_type": uploaded["content_type"],
    }


def create_folder_invite(db: Any, user_id: str, folder_id: str, req: InviteCreateRequest) -> Dict[str, Any]:
    f_res = db.table("folders").select("id, owner_id").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
    if f_res.data[0].get("owner_id") != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only folder owner can create invites.")

    token = secrets.token_hex(16)
    now_utc = datetime.now(timezone.utc)
    is_never_expires = bool(req.never_expires or req.expires_in_minutes == 0 or req.expires_in_days == 0)
    expires_at_iso: Optional[str] = None
    if not is_never_expires:
        if req.expires_in_minutes is not None:
            expires_at_iso = (now_utc + timedelta(minutes=req.expires_in_minutes)).isoformat()
        else:
            days = req.expires_in_days if req.expires_in_days is not None else 7
            expires_at_iso = (now_utc + timedelta(days=days)).isoformat()

    payload: Dict[str, Any] = {
        "token": token,
        "folder_id": folder_id,
        "role": req.role,
        "created_by": user_id,
        "max_uses": req.max_uses,
        "use_count": 0,
        "revoked_at": None,
        "expires_at": expires_at_iso,
        "created_at": _now_iso(),
    }
    try:
        db.table("folder_invites").insert(payload).execute()
    except Exception as exc:
        err_lower = str(exc).lower()
        if expires_at_iso is None and ("expires_at" in err_lower or "23502" in err_lower or "not-null" in err_lower):
            payload["expires_at"] = (now_utc + timedelta(days=36500)).isoformat()
            db.table("folder_invites").insert(payload).execute()
        else:
            raise
    db.table("folders").update({"is_shared": True, "updated_at": _now_iso()}).eq("id", folder_id).execute()

    app_url = os.getenv("APP_URL", "https://just-save-it-web.onrender.com").rstrip("/")
    return {
        "token": token,
        "folder_id": folder_id,
        "role": req.role,
        "max_uses": req.max_uses,
        "use_count": 0,
        "expires_at": None if is_never_expires else expires_at_iso,
        "never_expires": is_never_expires,
        "invite_url": f"{app_url}/invite/{token}",
    }


def preview_folder_invite(db: Any, invite_token: str) -> Dict[str, Any]:
    """Return safe, non-PII folder metadata & validity status for an invite token landing page."""
    clean_tok = (invite_token or "").strip()
    if len(clean_tok) < 8 or len(clean_tok) > 128:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found.")

    inv_res = db.table("folder_invites").select("*").eq("token", clean_tok).execute()
    if not inv_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found.")

    inv = inv_res.data[0]
    valid = True
    reason: Optional[str] = None
    if inv.get("revoked_at") is not None:
        valid = False
        reason = "revoked"
    else:
        expires_dt = _parse_iso(inv.get("expires_at"))
        if expires_dt is not None and expires_dt <= datetime.now(timezone.utc):
            valid = False
            reason = "expired"
        else:
            max_uses = inv.get("max_uses")
            use_count = int(inv.get("use_count") or 0)
            if max_uses is not None and use_count >= int(max_uses):
                valid = False
                reason = "max_uses_reached"

    folder_id = inv.get("folder_id")
    f_res = db.table("folders").select("*").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target folder not found.")
    folder = f_res.data[0]

    owner_id = folder.get("owner_id")
    inviter_name = "สมาชิก Sherlink"
    if owner_id:
        try:
            prof_res = db.table("profiles").select("display_name").eq("id", owner_id).execute()
            if prof_res.data and prof_res.data[0].get("display_name"):
                inviter_name = str(prof_res.data[0]["display_name"]).strip()
        except Exception as exc:
            logger.debug("Invite preview profile lookup skipped for %s: %s", owner_id, exc)

    item_count = 0
    try:
        items_res = db.table("items").select("id").eq("folder_id", folder_id).execute()
        item_count = len(items_res.data or [])
    except Exception as exc:
        logger.debug("Invite preview item count lookup skipped for %s: %s", folder_id, exc)
        item_count = 0

    member_count = 0
    try:
        mem_res = db.table("folder_members").select("user_id, role").eq("folder_id", folder_id).execute()
        member_count = sum(1 for row in (mem_res.data or []) if row.get("role") != "owner")
    except Exception as exc:
        logger.debug("Invite preview member count lookup skipped for %s: %s", folder_id, exc)
        member_count = 0

    return {
        "token": clean_tok,
        "valid": valid,
        "reason": reason,
        "folder_id": folder_id,
        "folder_name": folder.get("name") or "โฟลเดอร์ที่แชร์",
        "folder_emoji": folder.get("emoji") or "📁",
        "folder_cover_url": folder.get("cover_url"),
        "role": inv.get("role") or "viewer",
        "inviter_name": inviter_name,
        "item_count": item_count,
        "member_count": member_count,
        "expires_at": inv.get("expires_at"),
        "never_expires": inv.get("expires_at") is None,
        "max_uses": inv.get("max_uses"),
        "use_count": int(inv.get("use_count") or 0),
    }


def accept_folder_invite(db: Any, user_id: str, invite_token: str) -> Dict[str, Any]:
    """Validate expiry/revocation/max_uses and atomically add user to folder_members."""
    if hasattr(db, "rpc"):
        try:
            rpc_res = db.rpc(
                "accept_invite_for_user",
                {"p_user_id": user_id, "invite_token": invite_token},
            ).execute()
            if isinstance(rpc_res.data, dict):
                return rpc_res.data
            if isinstance(rpc_res.data, list) and rpc_res.data and isinstance(rpc_res.data[0], dict):
                return rpc_res.data[0]
        except Exception as exc:
            msg = str(exc).lower()
            if "not found" in msg:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found.") from exc
            if "revoked" in msg or "expired" in msg or "max uses" in msg:
                raise HTTPException(status_code=status.HTTP_410_GONE, detail=str(exc)) from exc
            if "owner" in msg:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
            raise

    inv_res = db.table("folder_invites").select("*").eq("token", invite_token).execute()
    if not inv_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found.")

    inv = inv_res.data[0]
    if inv.get("revoked_at") is not None:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Invite has been revoked.")

    expires_dt = _parse_iso(inv.get("expires_at"))
    if expires_dt is not None and expires_dt <= datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Invite has expired.")

    max_uses = inv.get("max_uses")
    use_count = int(inv.get("use_count") or 0)
    if max_uses is not None and use_count >= int(max_uses):
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="Invite usage limit reached.")

    role = inv.get("role")
    if role == "owner":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Owner role cannot be granted via invite.")

    folder_id = inv["folder_id"]
    f_res = db.table("folders").select("owner_id").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target folder not found.")

    # Optimistic CAS increment on use_count to prevent concurrent max_uses bypass
    cas_res = (
        db.table("folder_invites")
        .update({"use_count": use_count + 1})
        .eq("token", invite_token)
        .eq("use_count", use_count)
        .execute()
    )
    if hasattr(cas_res, "data") and not cas_res.data:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Concurrent invite acceptance; retry.")

    if f_res.data[0].get("owner_id") != user_id:
        existing_mem = (
            db.table("folder_members")
            .select("role")
            .eq("folder_id", folder_id)
            .eq("user_id", user_id)
            .execute()
        )
        if existing_mem.data:
            if existing_mem.data[0].get("role") != "owner":
                db.table("folder_members").update({"role": role}).eq("folder_id", folder_id).eq(
                    "user_id", user_id
                ).execute()
        else:
            db.table("folder_members").insert(
                {"folder_id": folder_id, "user_id": user_id, "role": role, "joined_at": _now_iso()}
            ).execute()

    final_role = "owner" if f_res.data[0].get("owner_id") == user_id else role
    return {"status": "accepted", "folder_id": folder_id, "role": final_role}


def list_tags_for_user(db: Any, user_id: str) -> List[Dict[str, Any]]:
    res = db.table("tags").select("*").eq("owner_id", user_id).execute()
    return [dict(row) for row in (res.data or [])]


def create_tag_for_user(db: Any, user_id: str, req: TagCreateRequest) -> Dict[str, Any]:
    clean_name = clean_text_field(req.name, unescape_html=False)
    if not clean_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Tag name cannot be blank.")
    existing = db.table("tags").select("*").eq("owner_id", user_id).eq("name", clean_name).execute()
    if existing.data:
        return dict(existing.data[0])
    payload = {"owner_id": user_id, "name": clean_name, "color": req.color, "created_at": _now_iso()}
    res = db.table("tags").insert(payload).execute()
    return dict(res.data[0]) if res.data else payload


def update_tag_for_user(db: Any, user_id: str, tag_id: str, req: TagUpdateRequest) -> Dict[str, Any]:
    existing = db.table("tags").select("*").eq("id", tag_id).execute()
    if not existing.data or existing.data[0].get("owner_id") != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found.")
    updates: Dict[str, Any] = {}
    if req.name is not None:
        clean_name = clean_text_field(req.name, unescape_html=False)
        if not clean_name:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Tag name cannot be blank.")
        dup = db.table("tags").select("id").eq("owner_id", user_id).eq("name", clean_name).execute()
        if any(str(row.get("id")) != str(tag_id) for row in (dup.data or [])):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Tag with this name already exists.",
            )
        updates["name"] = clean_name
    if "color" in req.model_fields_set:
        updates["color"] = req.color
    if not updates:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No tag fields to update.")
    res = db.table("tags").update(updates).eq("id", tag_id).execute()
    return dict(res.data[0]) if res.data else {**existing.data[0], **updates}


def delete_tag_for_user(db: Any, user_id: str, tag_id: str) -> Dict[str, Any]:
    existing = db.table("tags").select("id, owner_id").eq("id", tag_id).execute()
    if not existing.data or existing.data[0].get("owner_id") != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tag not found.")
    db.table("item_tags").delete().eq("tag_id", tag_id).execute()
    db.table("tags").delete().eq("id", tag_id).execute()
    return {"deleted": True, "tag_id": tag_id}


def register_device_for_user(db: Any, user_id: str, req: DeviceRegisterRequest) -> Dict[str, Any]:
    """Register or refresh a user device for remote push or iOS local_sync."""
    now_iso = _now_iso()
    web_endpoint = (
        str(req.web_push_sub.get("endpoint") or "").strip()
        if isinstance(req.web_push_sub, dict)
        else ""
    )
    if req.platform == "web" or web_endpoint:
        target_endpoint = web_endpoint or (req.push_token or "").strip()
        if not target_endpoint and req.delivery_mode == "remote":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="web_push_sub.endpoint is required for web remote push delivery.",
            )
        if target_endpoint:
            from Reminders.push_adapters import validate_web_push_endpoint

            try:
                safe_endpoint = validate_web_push_endpoint(target_endpoint)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"Invalid web push endpoint: {exc}",
                ) from exc
            if isinstance(req.web_push_sub, dict):
                req.web_push_sub["endpoint"] = safe_endpoint
            web_endpoint = safe_endpoint
    effective_push_token = (req.push_token or "").strip() or (web_endpoint or None)

    if effective_push_token:
        existing = db.table("devices").select("*").eq("push_token", effective_push_token).execute()
        if existing.data:
            if existing.data[0].get("user_id") != user_id:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Push token is already bound to another account.",
                )
            dev_id = existing.data[0]["id"]
            updates = {
                "platform": req.platform,
                "delivery_mode": req.delivery_mode,
                "push_token": effective_push_token,
                "web_push_sub": req.web_push_sub,
                "is_active": req.is_active,
                "last_seen": now_iso,
            }
            res = db.table("devices").update(updates).eq("id", dev_id).eq("user_id", user_id).execute()
            return dict(res.data[0]) if res.data else {**existing.data[0], **updates}

    if req.delivery_mode == "local_sync":
        existing_local = (
            db.table("devices")
            .select("*")
            .eq("user_id", user_id)
            .eq("platform", req.platform)
            .eq("delivery_mode", "local_sync")
            .execute()
        )
        if existing_local.data:
            dev_id = existing_local.data[0]["id"]
            updates = {"is_active": req.is_active, "last_seen": now_iso}
            res = db.table("devices").update(updates).eq("id", dev_id).execute()
            return dict(res.data[0]) if res.data else {**existing_local.data[0], **updates}

    payload = {
        "user_id": user_id,
        "platform": req.platform,
        "delivery_mode": req.delivery_mode,
        "push_token": effective_push_token,
        "web_push_sub": req.web_push_sub,
        "is_active": req.is_active,
        "last_seen": now_iso,
        "created_at": now_iso,
    }
    res = db.table("devices").insert(payload).execute()
    return dict(res.data[0]) if res.data else payload


def deactivate_device_for_user(
    db: Any,
    user_id: str,
    *,
    push_token: Optional[str] = None,
    endpoint: Optional[str] = None,
    platform: Optional[str] = "web",
) -> Dict[str, Any]:
    """Deactivate matching active push device(s) scoped strictly to the caller user."""
    now_iso = _now_iso()
    target = (push_token or endpoint or "").strip()
    dev_res = db.table("devices").select("*").eq("user_id", user_id).eq("is_active", True).execute()
    deactivated = 0
    for row in dev_res.data or []:
        row_sub = row.get("web_push_sub") if isinstance(row.get("web_push_sub"), dict) else {}
        row_endpoint = str(row_sub.get("endpoint") or "").strip()
        row_token = str(row.get("push_token") or "").strip()
        if target:
            if row_token != target and row_endpoint != target:
                continue
        elif platform and str(row.get("platform") or "").lower() != platform:
            continue
        db.table("devices").update({"is_active": False, "last_seen": now_iso}).eq("id", row["id"]).eq("user_id", user_id).execute()
        deactivated += 1
    return {"deactivated": deactivated}


def export_user_data(db: Any, user_id: str) -> Dict[str, Any]:
    """Export all user-owned data cleanly as portable JSON (no secret hashes)."""
    prof_res = db.table("profiles").select("*").eq("id", user_id).execute()
    profile = dict(prof_res.data[0]) if prof_res.data else {"id": user_id}

    folders = [f for f in list_folders_for_user(db, user_id) if f.get("owner_id") == user_id]
    tags = list_tags_for_user(db, user_id)
    items: List[Dict[str, Any]] = []
    page_size = 500
    offset = 0
    while True:
        query = db.table("items").select("*").eq("owner_id", user_id)
        if hasattr(query, "order") and callable(getattr(query, "order", None)):
            query = query.order("saved_at", desc=True)
            if hasattr(query, "order") and callable(getattr(query, "order", None)):
                query = query.order("id", desc=True)
        if hasattr(query, "range") and callable(getattr(query, "range", None)):
            batch = [dict(r) for r in (query.range(offset, offset + page_size - 1).execute().data or [])]
        else:
            all_owned = [dict(r) for r in (query.execute().data or [])]
            batch = all_owned[offset : offset + page_size]
        items.extend(batch)
        if len(batch) < page_size:
            break
        offset += page_size

    for idx in range(0, len(items), 200):
        _attach_tags_batch(db, items[idx : idx + 200])
    for item in items:
        _with_item_compat_fields(item)

    reminders_res = db.table("reminders").select("*").eq("user_id", user_id).execute()
    devices_res = db.table("devices").select("*").eq("user_id", user_id).execute()
    tokens_res = (
        db.table("api_tokens")
        .select("id, name, token_prefix, last_used_at, revoked_at, created_at")
        .eq("user_id", user_id)
        .execute()
    )
    sanitized_tokens = [
        {
            "id": t.get("id"),
            "name": t.get("name"),
            "token_prefix": t.get("token_prefix"),
            "last_used_at": t.get("last_used_at"),
            "revoked_at": t.get("revoked_at"),
            "created_at": t.get("created_at"),
        }
        for t in (tokens_res.data or [])
    ]

    return {
        "schema_version": "1.0",
        "exported_at": _now_iso(),
        "user_id": user_id,
        "profile": profile,
        "folders": folders,
        "tags": tags,
        "items": items,
        "reminders": reminders_res.data or [],
        "devices": devices_res.data or [],
        "api_tokens": sanitized_tokens,
    }


def _sync_folder_is_shared(db: Any, folder_id: str, owner_id: str) -> bool:
    """Set folders.is_shared=True iff non-owner members or active invites remain."""
    members_res = db.table("folder_members").select("user_id").eq("folder_id", folder_id).execute()
    has_members = any(m.get("user_id") != owner_id for m in (members_res.data or []))

    invites_res = (
        db.table("folder_invites")
        .select("revoked_at, expires_at, max_uses, use_count")
        .eq("folder_id", folder_id)
        .execute()
    )
    now_utc = datetime.now(timezone.utc)
    has_active_invites = False
    for inv in invites_res.data or []:
        if inv.get("revoked_at") is not None:
            continue
        exp = _parse_iso(inv.get("expires_at"))
        if exp is not None and exp <= now_utc:
            continue
        max_uses = inv.get("max_uses")
        use_count = int(inv.get("use_count") or 0)
        if max_uses is not None and use_count >= int(max_uses):
            continue
        has_active_invites = True
        break

    is_shared = bool(has_members or has_active_invites)
    db.table("folders").update({"is_shared": is_shared, "updated_at": _now_iso()}).eq("id", folder_id).execute()
    return is_shared


def list_folder_members(db: Any, user_id: str, folder_id: str) -> Dict[str, Any]:
    """List folder owner, members, and (for owners) valid active Discord-style invites."""
    role = get_folder_role(db, user_id, folder_id)
    if role is None:
        f_exists = db.table("folders").select("id").eq("id", folder_id).execute()
        if not f_exists.data:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to folder.")

    f_res = db.table("folders").select("*").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
    folder = f_res.data[0]

    mem_res = db.table("folder_members").select("*").eq("folder_id", folder_id).execute()
    members = [dict(m) for m in (mem_res.data or [])]
    member_user_ids = [str(m["user_id"]) for m in members if m.get("user_id")]
    if member_user_ids:
        try:
            prof_res = db.table("profiles").select("id, display_name").in_("id", member_user_ids).execute()
            name_by_uid = {
                str(p["id"]): str(p.get("display_name") or "").strip()
                for p in (prof_res.data or [])
                if p.get("id")
            }
            for m in members:
                uid = str(m.get("user_id") or "")
                if uid and name_by_uid.get(uid) and not m.get("display_name"):
                    m["display_name"] = name_by_uid[uid]
        except Exception as exc:
            logger.debug("Folder members display_name enrichment skipped for %s: %s", folder_id, exc)

    active_invites: List[Dict[str, Any]] = []
    if role == "owner":
        now_utc = datetime.now(timezone.utc)
        app_url = os.getenv("APP_URL", "https://just-save-it-web.onrender.com").rstrip("/")
        inv_res = db.table("folder_invites").select("*").eq("folder_id", folder_id).execute()
        for raw_inv in inv_res.data or []:
            if raw_inv.get("revoked_at") is not None:
                continue
            exp_dt = _parse_iso(raw_inv.get("expires_at"))
            if exp_dt is not None and exp_dt <= now_utc:
                continue
            max_uses = raw_inv.get("max_uses")
            use_count = int(raw_inv.get("use_count") or 0)
            if max_uses is not None and use_count >= int(max_uses):
                continue
            inv_dict = dict(raw_inv)
            tok = str(inv_dict.get("token") or "")
            if tok and not inv_dict.get("invite_url"):
                inv_dict["invite_url"] = f"{app_url}/invite/{tok}"
            inv_dict["never_expires"] = inv_dict.get("expires_at") is None
            active_invites.append(inv_dict)

    return {
        "folder_id": folder_id,
        "owner_id": folder.get("owner_id"),
        "caller_role": role,
        "is_shared": bool(folder.get("is_shared")),
        "members": members,
        "active_invites": active_invites,
    }


def update_folder_member_role(
    db: Any,
    user_id: str,
    folder_id: str,
    member_user_id: str,
    new_role: str,
) -> Dict[str, Any]:
    """Update an existing shared folder member's role (owner only)."""
    f_res = db.table("folders").select("id, owner_id").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
    if f_res.data[0].get("owner_id") != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only folder owner can update member roles.")
    if member_user_id == f_res.data[0].get("owner_id"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot change folder owner's role.")

    mem_res = (
        db.table("folder_members")
        .select("*")
        .eq("folder_id", folder_id)
        .eq("user_id", member_user_id)
        .execute()
    )
    if not mem_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder member not found.")

    upd = (
        db.table("folder_members")
        .update({"role": new_role})
        .eq("folder_id", folder_id)
        .eq("user_id", member_user_id)
        .execute()
    )
    return dict(upd.data[0]) if upd.data else {**mem_res.data[0], "role": new_role}


def remove_folder_member(db: Any, user_id: str, folder_id: str, member_user_id: str) -> Dict[str, Any]:
    """Remove a member from a shared folder (owner removes any member; member may leave)."""
    f_res = db.table("folders").select("id, owner_id").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
    owner_id = f_res.data[0].get("owner_id", "")

    if user_id != owner_id and user_id != member_user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the folder owner or the member themselves can remove this membership.",
        )
    if member_user_id == owner_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Folder owner cannot be removed.")

    mem_res = (
        db.table("folder_members")
        .select("*")
        .eq("folder_id", folder_id)
        .eq("user_id", member_user_id)
        .execute()
    )
    if not mem_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder member not found.")

    # Transfer ownership of items contributed by the departing member to the folder owner
    # so the shared collection stays intact and the removed user immediately loses all access.
    contributed = (
        db.table("items")
        .select("id, url_hash")
        .eq("folder_id", folder_id)
        .eq("owner_id", member_user_id)
        .execute()
    )
    contributed_rows = [dict(r) for r in (getattr(contributed, "data", None) or [])]
    owner_hashes: set = set()
    hashes = [r["url_hash"] for r in contributed_rows if r.get("url_hash")]
    if hashes:
        owned = db.table("items").select("url_hash").eq("owner_id", owner_id).in_("url_hash", hashes).execute()
        owner_hashes = {r.get("url_hash") for r in (getattr(owned, "data", None) or [])}
    for row in contributed_rows:
        if row.get("url_hash") in owner_hashes:
            # Owner already saved this URL: detach the contributor's copy instead of violating uniq_owner_url.
            db.table("items").update(
                {"folder_id": None, "is_pinned": False, "pinned_at": None, "updated_at": _now_iso()}
            ).eq("id", row["id"]).execute()
        else:
            db.table("items").update({"owner_id": owner_id, "updated_at": _now_iso()}).eq("id", row["id"]).execute()

    db.table("folder_members").delete().eq("folder_id", folder_id).eq("user_id", member_user_id).execute()
    is_shared = _sync_folder_is_shared(db, folder_id, owner_id)
    return {
        "removed": True,
        "folder_id": folder_id,
        "member_user_id": member_user_id,
        "is_shared": is_shared,
    }


def revoke_folder_invite(db: Any, user_id: str, folder_id: str, token: str) -> Dict[str, Any]:
    """Soft-revoke a folder invite token by setting revoked_at (owner only)."""
    f_res = db.table("folders").select("id, owner_id").eq("id", folder_id).execute()
    if not f_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found.")
    owner_id = f_res.data[0].get("owner_id", "")
    if owner_id != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only folder owner can revoke invites.")

    inv_res = (
        db.table("folder_invites")
        .select("*")
        .eq("folder_id", folder_id)
        .eq("token", token)
        .execute()
    )
    if not inv_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found.")

    revoked_at = _now_iso()
    db.table("folder_invites").update({"revoked_at": revoked_at}).eq("folder_id", folder_id).eq("token", token).execute()
    is_shared = _sync_folder_is_shared(db, folder_id, owner_id)
    return {"revoked": True, "folder_id": folder_id, "token": token, "revoked_at": revoked_at, "is_shared": is_shared}


def create_beta_feedback(db: Any, user_id: str, req: FeedbackCreateRequest) -> Dict[str, Any]:
    """Persist user waitlist/beta feedback submission for REQ-005."""
    payload: Dict[str, Any] = {
        "user_id": user_id,
        "category": req.category,
        "message": req.message,
        "contact_email": req.contact_email,
        "allow_contact": req.allow_contact,
        "created_at": _now_iso(),
    }
    if req.page_context and bool(getattr(db, "is_local_dev", False)):
        payload["page_context"] = req.page_context.strip()
    res = db.table("beta_feedback").insert(payload).execute()
    row = dict(res.data[0]) if res.data else payload
    if req.page_context:
        row.setdefault("page_context", req.page_context.strip())
    return row


def list_user_beta_feedback(db: Any, user_id: str) -> List[Dict[str, Any]]:
    """List authenticated user's own beta feedback submissions ordered newest-first."""
    res = db.table("beta_feedback").select("*").eq("user_id", user_id).execute()
    rows = [dict(r) for r in (res.data or [])]
    rows.sort(key=lambda r: str(r.get("created_at") or ""), reverse=True)
    return rows


# -----------------------------------------------------------------------------
# Shared Folder Item Comments & IG-Style Standard Emoji Reactions (F20)
# -----------------------------------------------------------------------------

_MAX_USER_REACTIONS_PER_ITEM = 10
_MAX_TOTAL_EMOJI_TYPES_PER_ITEM = 24
_reaction_toggle_lock = threading.Lock()


def _resolve_item_engagement_context(
    db: Any,
    user_id: str,
    item_id: str,
    *,
    require_editor: bool = False,
) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]], str, bool]:
    """Fetch item + folder + caller role across inbox, private folders, and shared folders."""
    item_res = db.table("items").select("*").eq("id", item_id).execute()
    if not item_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    item = dict(item_res.data[0])

    folder_id = item.get("folder_id")
    if not folder_id:
        if item.get("owner_id") != user_id:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
        return item, None, "owner", False

    f_res = db.table("folders").select("id, owner_id, name, is_shared").eq("id", folder_id).execute()
    folder = dict(f_res.data[0]) if f_res.data else None
    is_shared = bool(folder and folder.get("is_shared"))

    # Derive role strictly from folder ownership/membership so moved-to-private items revoke collaborators.
    role = get_folder_role(db, user_id, folder_id)
    if role is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    if require_editor and role not in ("owner", "editor"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="View-only members cannot comment or react.",
        )
    return item, folder, role, is_shared


def _fetch_profile_map(db: Any, user_ids: List[str]) -> Dict[str, Dict[str, Any]]:
    """Batch-fetch non-sensitive profile display info (display_name, avatar_url) without N+1."""
    clean_ids = list({str(uid) for uid in user_ids if uid})
    if not clean_ids:
        return {}
    profile_map: Dict[str, Dict[str, Any]] = {}
    try:
        prof_res = db.table("profiles").select("id, display_name, avatar_url").in_("id", clean_ids).execute()
        for row in prof_res.data or []:
            uid = str(row.get("id") or "")
            if uid:
                profile_map[uid] = {
                    "display_name": row.get("display_name") or "สมาชิก",
                    "avatar_url": row.get("avatar_url"),
                }
    except Exception as exc:
        logger.debug("Profile batch fetch fallback for engagement: %s", exc)
    return profile_map


def _build_reaction_summary(
    raw_rows: List[Dict[str, Any]],
    user_id: str,
    profile_map: Dict[str, Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Aggregate item_reactions rows into sorted reaction pills with reactor names."""
    grouped: Dict[str, Dict[str, Any]] = {}
    for row in raw_rows:
        emoji = str(row.get("emoji") or "")
        uid = str(row.get("user_id") or "")
        if not emoji or not uid:
            continue
        bucket = grouped.get(emoji)
        created_at = str(row.get("created_at") or "")
        if bucket is None:
            bucket = {
                "emoji": emoji,
                "count": 0,
                "reacted_by_me": False,
                "reactors": [],
                "_seen_users": set(),
                "_first_at": created_at,
            }
            grouped[emoji] = bucket
        if uid in bucket["_seen_users"]:
            continue
        bucket["_seen_users"].add(uid)
        bucket["count"] += 1
        if uid == user_id:
            bucket["reacted_by_me"] = True
        prof = profile_map.get(uid) or {}
        bucket["reactors"].append(
            {
                "user_id": uid,
                "display_name": prof.get("display_name") or "สมาชิก",
            }
        )
        if created_at and (not bucket["_first_at"] or created_at < bucket["_first_at"]):
            bucket["_first_at"] = created_at

    items_list = sorted(
        grouped.values(),
        key=lambda b: (-b["count"], b["_first_at"], b["emoji"]),
    )
    return [
        {
            "emoji": b["emoji"],
            "count": b["count"],
            "reacted_by_me": b["reacted_by_me"],
            "reactors": b["reactors"],
        }
        for b in items_list
    ]


def _hydrate_comment_row(
    row: Dict[str, Any],
    *,
    current_user_id: str,
    role: str,
    profile_map: Dict[str, Dict[str, Any]],
) -> Dict[str, Any]:
    uid = str(row.get("user_id") or "")
    prof = profile_map.get(uid) or {}
    is_author = uid == current_user_id
    can_write = role in ("owner", "editor")
    return {
        "id": row.get("id"),
        "item_id": row.get("item_id"),
        "user_id": uid,
        "author_name": prof.get("display_name") or "สมาชิก",
        "author_avatar_url": prof.get("avatar_url"),
        "body": row.get("body") or "",
        "created_at": row.get("created_at"),
        "updated_at": row.get("updated_at"),
        "edited_at": row.get("edited_at"),
        "can_edit": bool(is_author and can_write),
        "can_delete": bool((is_author and can_write) or role == "owner"),
    }


def get_item_engagement_for_user(db: Any, user_id: str, item_id: str) -> Dict[str, Any]:
    """Return item comments, IG-style reaction aggregates, and caller capabilities."""
    item, _folder, role, is_shared = _resolve_item_engagement_context(
        db, user_id, item_id, require_editor=False
    )

    c_query = db.table("item_comments").select("*").eq("item_id", item_id)
    if hasattr(c_query, "order") and callable(getattr(c_query, "order", None)):
        c_res = c_query.order("created_at", desc=True).order("id", desc=True).limit(501).execute()
        raw_comment_rows = [dict(r) for r in (c_res.data or [])]
    else:
        c_res = c_query.execute()
        raw_comment_rows = [dict(r) for r in (c_res.data or [])]
        raw_comment_rows.sort(
            key=lambda r: (str(r.get("created_at") or ""), str(r.get("id") or "")),
            reverse=True,
        )
    has_more_comments = len(raw_comment_rows) > 500
    comment_rows = raw_comment_rows[:500]
    comment_rows.sort(key=lambda r: (str(r.get("created_at") or ""), str(r.get("id") or "")))

    total_comment_count = len(comment_rows)
    if has_more_comments:
        if hasattr(c_query, "order") and callable(getattr(c_query, "order", None)):
            try:
                cnt_res = (
                    db.table("item_comments")
                    .select("id", count="exact")
                    .eq("item_id", item_id)
                    .limit(1)
                    .execute()
                )
                exact_cnt = getattr(cnt_res, "count", None)
                total_comment_count = int(exact_cnt) if isinstance(exact_cnt, int) and exact_cnt >= len(comment_rows) else len(raw_comment_rows)
            except Exception:
                total_comment_count = len(raw_comment_rows)
        else:
            total_comment_count = len(raw_comment_rows)

    r_res = db.table("item_reactions").select("*").eq("item_id", item_id).limit(1000).execute()
    reaction_rows = [dict(r) for r in (r_res.data or [])]

    all_uids = [str(r.get("user_id") or "") for r in comment_rows] + [
        str(r.get("user_id") or "") for r in reaction_rows
    ]
    profile_map = _fetch_profile_map(db, all_uids)

    hydrated_comments = [
        _hydrate_comment_row(r, current_user_id=user_id, role=role, profile_map=profile_map)
        for r in comment_rows
    ]
    reactions = _build_reaction_summary(reaction_rows, user_id, profile_map)
    can_write = role in ("owner", "editor")
    return {
        "item_id": item_id,
        "folder_id": item.get("folder_id"),
        "is_shared_folder": is_shared,
        "role": role,
        "can_comment": can_write,
        "can_react": can_write,
        "has_more_comments": has_more_comments,
        "comment_count": total_comment_count,
        "comments": hydrated_comments,
        "reactions": reactions,
    }


def create_item_comment_for_user(
    db: Any,
    user_id: str,
    item_id: str,
    req: ItemCommentCreateRequest,
) -> Dict[str, Any]:
    """Create a comment on an accessible item (owner/editor only)."""
    _item, _folder, role, _is_shared = _resolve_item_engagement_context(
        db, user_id, item_id, require_editor=True
    )
    now_iso = _now_iso()
    payload = {
        "id": str(uuid.uuid4()),
        "item_id": item_id,
        "user_id": user_id,
        "body": req.body,
        "edited_at": None,
        "created_at": now_iso,
        "updated_at": now_iso,
    }
    res = db.table("item_comments").insert(payload).execute()
    row = dict(res.data[0]) if res.data else payload
    profile_map = _fetch_profile_map(db, [user_id])
    return _hydrate_comment_row(row, current_user_id=user_id, role=role or "editor", profile_map=profile_map)


def update_item_comment_for_user(
    db: Any,
    user_id: str,
    item_id: str,
    comment_id: str,
    req: ItemCommentUpdateRequest,
) -> Dict[str, Any]:
    """Edit own comment on an accessible item while retaining owner/editor role."""
    _item, _folder, role, _is_shared = _resolve_item_engagement_context(
        db, user_id, item_id, require_editor=True
    )
    c_res = (
        db.table("item_comments")
        .select("*")
        .eq("id", comment_id)
        .eq("item_id", item_id)
        .execute()
    )
    if not c_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")
    existing = dict(c_res.data[0])
    if existing.get("user_id") != user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only edit your own comments.",
        )

    now_iso = _now_iso()
    upd_res = (
        db.table("item_comments")
        .update({"body": req.body, "edited_at": now_iso, "updated_at": now_iso})
        .eq("id", comment_id)
        .eq("item_id", item_id)
        .execute()
    )
    row = dict(upd_res.data[0]) if upd_res.data else {**existing, "body": req.body, "edited_at": now_iso, "updated_at": now_iso}
    profile_map = _fetch_profile_map(db, [user_id])
    return _hydrate_comment_row(row, current_user_id=user_id, role=role or "editor", profile_map=profile_map)


def delete_item_comment_for_user(
    db: Any,
    user_id: str,
    item_id: str,
    comment_id: str,
) -> Dict[str, Any]:
    """Delete a comment (author while owner/editor, or folder/item owner)."""
    _item, _folder, role, _is_shared = _resolve_item_engagement_context(
        db, user_id, item_id, require_editor=False
    )
    if role not in ("owner", "editor"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="View-only members cannot delete comments.",
        )
    c_res = (
        db.table("item_comments")
        .select("*")
        .eq("id", comment_id)
        .eq("item_id", item_id)
        .execute()
    )
    if not c_res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Comment not found.")
    existing = dict(c_res.data[0])
    if existing.get("user_id") != user_id and role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only comment author or folder owner can delete this comment.",
        )
    db.table("item_comments").delete().eq("id", comment_id).eq("item_id", item_id).execute()
    return {"deleted": True, "item_id": item_id, "comment_id": comment_id}


def toggle_item_reaction_for_user(
    db: Any,
    user_id: str,
    item_id: str,
    req: ItemReactionToggleRequest,
) -> Dict[str, Any]:
    """Toggle a standard Unicode emoji reaction on an accessible item (owner/editor only)."""
    _resolve_item_engagement_context(
        db, user_id, item_id, require_editor=True
    )
    emoji = req.emoji

    if (
        hasattr(db, "rpc")
        and callable(getattr(db, "rpc", None))
        and _is_valid_uuid(item_id)
        and _is_valid_uuid(user_id)
    ):
        try:
            rpc_res = db.rpc(
                "toggle_item_reaction_atomic",
                {
                    "p_item_id": item_id,
                    "p_user_id": user_id,
                    "p_emoji": emoji,
                    "p_max_per_user": _MAX_USER_REACTIONS_PER_ITEM,
                    "p_max_types_per_item": _MAX_TOTAL_EMOJI_TYPES_PER_ITEM,
                },
            ).execute()
            rpc_data = getattr(rpc_res, "data", None)
            if isinstance(rpc_data, list):
                rpc_data = rpc_data[0] if rpc_data else None
            if isinstance(rpc_data, dict):
                err_code = rpc_data.get("error_code")
                if err_code == "user_cap":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"You can add up to {_MAX_USER_REACTIONS_PER_ITEM} reactions per item.",
                    )
                if err_code == "item_cap":
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Maximum {_MAX_TOTAL_EMOJI_TYPES_PER_ITEM} unique emoji types allowed per item.",
                    )
                active = bool(rpc_data.get("active"))
                r_res = db.table("item_reactions").select("*").eq("item_id", item_id).limit(1000).execute()
                remaining = [dict(r) for r in (r_res.data or [])]
                profile_map = _fetch_profile_map(db, [str(r.get("user_id") or "") for r in remaining])
                return {
                    "item_id": item_id,
                    "emoji": emoji,
                    "active": active,
                    "reactions": _build_reaction_summary(remaining, user_id, profile_map),
                }
        except HTTPException:
            raise
        except Exception as exc:
            logger.debug("toggle_item_reaction_atomic RPC fallback to Python lock: %s", exc)

    with _reaction_toggle_lock:
        r_res = db.table("item_reactions").select("*").eq("item_id", item_id).limit(1000).execute()
        all_rows = [dict(r) for r in (r_res.data or [])]

        existing = next(
            (r for r in all_rows if r.get("user_id") == user_id and r.get("emoji") == emoji),
            None,
        )
        if existing is not None:
            db.table("item_reactions").delete().eq("item_id", item_id).eq("user_id", user_id).eq("emoji", emoji).execute()
            active = False
            remaining = [r for r in all_rows if not (r.get("user_id") == user_id and r.get("emoji") == emoji)]
        else:
            user_distinct = {r.get("emoji") for r in all_rows if r.get("user_id") == user_id and r.get("emoji")}
            if len(user_distinct) >= _MAX_USER_REACTIONS_PER_ITEM:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"You can add up to {_MAX_USER_REACTIONS_PER_ITEM} reactions per item.",
                )
            total_distinct = {r.get("emoji") for r in all_rows if r.get("emoji")}
            if emoji not in total_distinct and len(total_distinct) >= _MAX_TOTAL_EMOJI_TYPES_PER_ITEM:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Maximum {_MAX_TOTAL_EMOJI_TYPES_PER_ITEM} unique emoji types allowed per item.",
                )
            new_row = {
                "id": str(uuid.uuid4()),
                "item_id": item_id,
                "user_id": user_id,
                "emoji": emoji,
                "created_at": _now_iso(),
            }
            try:
                db.table("item_reactions").insert(new_row).execute()
                active = True
                remaining = all_rows + [new_row]
            except Exception as exc:
                err_str = str(exc).lower()
                if "23505" in err_str or "duplicate key" in err_str or "unique" in err_str:
                    fresh = db.table("item_reactions").select("*").eq("item_id", item_id).limit(1000).execute()
                    remaining = [dict(r) for r in (fresh.data or [])]
                    active = True
                else:
                    raise

    profile_map = _fetch_profile_map(db, [str(r.get("user_id") or "") for r in remaining])
    return {
        "item_id": item_id,
        "emoji": emoji,
        "active": active,
        "reactions": _build_reaction_summary(remaining, user_id, profile_map),
    }
