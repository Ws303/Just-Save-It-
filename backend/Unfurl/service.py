"""Rich Unfurl service orchestration: 7-day cross-user cache, DB update, preview, and retry cron."""

import asyncio
from datetime import datetime, timedelta, timezone
import logging
from typing import Any, Dict, List, Optional, Tuple
import urllib.parse

from fastapi import HTTPException, status

from Ai.content_extractor import validate_safe_url
from Database.repository import _parse_iso, can_access_item
from Database.text_hygiene import canonicalize_url, clean_text_field, compute_url_hash
from .extractors import (
    MAX_MEDIA_ITEMS,
    _VALID_CONTENT_TYPES,
    _image_asset_dedup_key,
    _is_cropped_meta_image_url,
    extract_instagram_playable_video_url,
    extract_unfurl_metadata,
    filter_and_cap_images,
    is_generic_or_noisy_title,
    is_junk_image_url,
    is_profile_or_page_url,
)
from .security import (
    SlidingWindowRateLimiter,
    redact_secrets_in_text,
    sanitize_external_url,
    validate_embed_url,
)
from .webp_storage import (
    StorageUploaderFn,
    _is_already_stored_slide,
    build_cover_storage_path,
    process_and_upload_cover,
    process_and_upload_media_gallery,
)

logger = logging.getLogger("just_save_it.unfurl.service")

UNFURL_CACHE_TTL_DAYS = 7
MAX_ENRICH_RETRY_ATTEMPTS = 3


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def find_recent_unfurl_cache(
    db: Any,
    url_hash: str,
    exclude_item_id: Optional[str] = None,
    ttl_days: int = UNFURL_CACHE_TTL_DAYS,
    now_utc: Optional[datetime] = None,
    user_id: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Return freshest unfurled item with matching url_hash within ttl_days (isolating private/social rows per user)."""
    query = db.table("items").select("*").eq("url_hash", url_hash)
    if callable(getattr(query, "in_", None)):
        query = query.in_("enrich_status", ["unfurled", "done"])
    if callable(getattr(query, "order", None)):
        query = query.order("unfurled_at", desc=True)
        if callable(getattr(query, "limit", None)):
            query = query.limit(5)
    res = query.execute()
    rows = res.data or []
    if not rows:
        return None

    now_ref = now_utc or _now_utc()
    cutoff = now_ref - timedelta(days=ttl_days)
    best_row: Optional[Dict[str, Any]] = None
    best_ts: Optional[datetime] = None

    for row in rows:
        if exclude_item_id and row.get("id") == exclude_item_id:
            continue
        if row.get("enrich_status") not in ("unfurled", "done"):
            continue
        if row.get("enrich_error"):
            continue
        row_plat = str(row.get("platform") or "").lower()
        row_url = str(row.get("canonical_url") or row.get("url") or "").lower()
        is_meta_social = (
            row_plat in ("instagram", "facebook")
            or "instagram.com" in row_url
            or "facebook.com" in row_url
            or "fb.watch" in row_url
        )
        if is_meta_social:
            row_owner = str(row.get("owner_id") or "").strip()
            if not user_id or not row_owner or row_owner != str(user_id).strip():
                continue
        row_desc = str(row.get("description") or "").strip()
        if (row_plat == "youtube" or "youtube.com" in row_url or "youtu.be" in row_url) and (
            not row_desc or row_desc.startswith(("By ", "วิดีโอ YouTube"))
        ):
            continue
        if "/photo/" in row_url and "tiktok.com" in row_url and (
            not row_desc or row_desc.startswith("@") or row.get("embed_url")
        ):
            continue
        if is_generic_or_noisy_title(row.get("title"), row_plat, row_url):
            continue
        row_media = row.get("media_items") or []
        row_img_str = str(row.get("image_url") or "").strip()
        if is_meta_social and "lookaside.fbsbx.com" in row_img_str.lower():
            continue
        if is_meta_social and any(isinstance(u, str) and _is_cropped_meta_image_url(u) for u in row_media[1:]):
            continue
        unfurled_dt = _parse_iso(row.get("unfurled_at"))
        if unfurled_dt is None or unfurled_dt < cutoff:
            continue
        if best_ts is None or unfurled_dt > best_ts:
            best_ts = unfurled_dt
            best_row = dict(row)

    return best_row


def _extract_clean_media(
    row: Dict[str, Any],
    base_url: str,
    *,
    allow_profile_avatars: Optional[bool] = None,
) -> Tuple[Optional[str], List[str]]:
    raw_media = row.get("media_items") or []
    if not isinstance(raw_media, list):
        raw_media = []
    norm_media: List[str] = []
    for entry in raw_media:
        if isinstance(entry, str):
            norm_media.append(entry)
        elif isinstance(entry, dict):
            cand = entry.get("media_url") or entry.get("url") or entry.get("thumbnail_url")
            if isinstance(cand, str):
                norm_media.append(cand)

    allow_avatars = (
        is_profile_or_page_url(base_url)
        if allow_profile_avatars is None
        else allow_profile_avatars
    )
    capped_media = filter_and_cap_images(
        norm_media,
        base_url=base_url,
        max_images=MAX_MEDIA_ITEMS,
        allow_profile_avatars=allow_avatars,
    )
    raw_cover = row.get("image_url")
    cover_candidate = sanitize_external_url(raw_cover) if isinstance(raw_cover, str) else None
    if cover_candidate and not is_junk_image_url(cover_candidate, allow_profile_avatars=allow_avatars):
        cover_clean: Optional[str] = cover_candidate
        if not capped_media or capped_media[0] != cover_clean:
            capped_media = [cover_clean, *[u for u in capped_media if u != cover_clean]][:MAX_MEDIA_ITEMS]
    else:
        cover_clean = capped_media[0] if capped_media else None
    return cover_clean, capped_media


def _is_already_stored_cover(image_url: Optional[str], url_hash: str) -> bool:
    return _is_already_stored_slide(image_url, url_hash)


def _resolve_media_with_existing(
    candidate_cover: Optional[str],
    candidate_media: List[str],
    existing_cover: Optional[str],
    existing_media: List[str],
    platform: str,
    *,
    force_refresh: bool = False,
) -> Tuple[Optional[str], List[str], bool]:
    """Preserve existing non-junk images when unfurl finds none, or keep Meta multi-image DOM galleries."""
    if not candidate_cover and not candidate_media and (existing_cover or existing_media):
        return existing_cover, list(existing_media), True
    if (
        platform in ("instagram", "facebook")
        and existing_media
        and (not force_refresh or (len(candidate_media) <= 1 and len(existing_media) > 1))
    ):
        stored_existing_lead = (
            existing_cover
            if existing_cover and "/storage/v1/object/" in existing_cover
            else next((u for u in existing_media if u and "/storage/v1/object/" in u), None)
        )
        lead = (stored_existing_lead if force_refresh else None) or candidate_cover or existing_cover
        candidate_asset_keys = {_image_asset_dedup_key(u) for u in candidate_media if u}
        if candidate_cover:
            candidate_asset_keys.add(_image_asset_dedup_key(candidate_cover))
        if lead:
            candidate_asset_keys.add(_image_asset_dedup_key(lead))
        extras: List[str] = []
        seen_extra_keys = set()
        for u in existing_media[1:]:
            if not u or u == lead:
                continue
            key = _image_asset_dedup_key(u)
            if key in candidate_asset_keys and not (force_refresh and "/storage/v1/object/" in u):
                continue
            if _is_cropped_meta_image_url(u) or "lookaside.fbsbx.com" in u.lower():
                continue
            if key in seen_extra_keys:
                continue
            seen_extra_keys.add(key)
            extras.append(u)
        candidate_total = ([lead, *extras] if lead else extras)[:MAX_MEDIA_ITEMS]
        if len(candidate_total) > len(candidate_media):
            return lead, candidate_total, False
    return candidate_cover, list(candidate_media), False


def _sanitize_cached_payload(donor: Dict[str, Any], base_url: str) -> Dict[str, Any]:
    effective_base = str(donor.get("canonical_url") or base_url)
    allow_avatars = is_profile_or_page_url(effective_base)
    cover_clean, capped_media = _extract_clean_media(
        donor,
        base_url=effective_base,
        allow_profile_avatars=allow_avatars,
    )

    embed_type = str(donor.get("embed_type") or "none")
    embed_url = validate_embed_url(embed_type, donor.get("embed_url"))
    if not embed_url:
        embed_type = "none"

    raw_favicon = donor.get("favicon_url")
    safe_favicon = sanitize_external_url(raw_favicon) if isinstance(raw_favicon, str) else None
    raw_content_type = donor.get("content_type")
    safe_content_type = raw_content_type if raw_content_type in _VALID_CONTENT_TYPES else None

    return {
        "title": clean_text_field(donor.get("title"), unescape_html=True),
        "description": clean_text_field(donor.get("description"), unescape_html=True),
        "image_url": cover_clean,
        "media_items": capped_media,
        "embed_type": embed_type,
        "embed_url": embed_url,
        "site_name": clean_text_field(donor.get("site_name"), unescape_html=True),
        "favicon_url": safe_favicon,
        "content_type": safe_content_type,
        "platform": clean_text_field(donor.get("platform"), unescape_html=False),
        "unfurled_at": donor.get("unfurled_at"),
    }


async def preview_url_readonly(
    db: Any,
    raw_url: str,
    force_refresh: bool = False,
    user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Return read-only preview for a URL (30/min rate-limited at router) with 0 DB/Storage writes."""
    canon_url = canonicalize_url(raw_url)
    try:
        await asyncio.to_thread(validate_safe_url, canon_url)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    url_hash = compute_url_hash(canon_url)

    if not force_refresh and db is not None:
        donor = find_recent_unfurl_cache(db, url_hash, user_id=user_id)
        if donor is not None:
            cached_data = _sanitize_cached_payload(donor, base_url=canon_url)
            canon_lower = canon_url.lower()
            is_youtube_url = "youtube.com" in canon_lower or "youtu.be" in canon_lower
            cached_desc = str(cached_data.get("description") or "").strip()
            stale_yt_donor = is_youtube_url and (not cached_desc or cached_desc.startswith(("By ", "วิดีโอ YouTube")))
            cached_plat = str(cached_data.get("platform") or "").lower()
            is_meta_donor = cached_plat in ("facebook", "instagram") or any(
                h in canon_lower for h in ("facebook.com", "fb.watch", "instagram.com")
            )
            stale_meta_donor = is_meta_donor and not cached_data["image_url"] and not cached_data["media_items"]
            if not stale_yt_donor and not stale_meta_donor:
                return {
                    "url": raw_url.strip(),
                    "canonical_url": canon_url,
                    "url_hash": url_hash,
                    "title": cached_data["title"] or canon_url,
                    "description": cached_data["description"],
                    "image_url": cached_data["image_url"],
                    "media_items": cached_data["media_items"],
                    "embed_type": cached_data["embed_type"],
                    "embed_url": cached_data["embed_url"],
                    "site_name": cached_data["site_name"],
                    "favicon_url": cached_data["favicon_url"],
                    "content_type": cached_data["content_type"] or "link",
                    "platform": cached_data["platform"] or "web",
                    "preview_status": "ok",
                    "cached": True,
                }

    try:
        result = await extract_unfurl_metadata(canon_url, fetch_full_description=True)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=redact_secrets_in_text(str(exc)),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to extract preview: {redact_secrets_in_text(str(exc))}",
        ) from exc

    return {
        "url": raw_url.strip(),
        "canonical_url": result.canonical_url,
        "url_hash": result.url_hash,
        "title": result.title or result.canonical_url,
        "description": result.description,
        "image_url": result.image_url,
        "media_items": result.media_items,
        "embed_type": result.embed_type,
        "embed_url": result.embed_url,
        "site_name": result.site_name,
        "favicon_url": result.favicon_url,
        "content_type": result.content_type or "link",
        "platform": result.platform,
        "preview_status": result.preview_status,
        "cached": False,
    }


def _should_replace_title(
    item: Dict[str, Any],
    force_refresh: bool,
    *,
    candidate_title: Optional[str] = None,
    platform: str = "",
    canon_url: str = "",
    preserve_title: bool = False,
) -> bool:
    if force_refresh and not preserve_title:
        return True
    current_title = (item.get("title") or "").strip()
    if not current_title:
        return True
    eff_plat = (platform or str(item.get("platform") or "")).lower()
    eff_url = canon_url or str(item.get("canonical_url") or item.get("url") or "")
    if is_generic_or_noisy_title(current_title, eff_plat, eff_url):
        return True
    if current_title in (
        (item.get("url") or "").strip(),
        (item.get("canonical_url") or "").strip(),
        canonicalize_url(item.get("url") or ""),
    ):
        return True
    if candidate_title and eff_plat in ("instagram", "facebook", "tiktok"):
        if not is_generic_or_noisy_title(candidate_title, eff_plat, eff_url) and (
            "\n" in current_title
            or "\r" in current_title
            or "บน Instagram:" in current_title
            or "on Instagram:" in current_title
            or current_title.endswith("| Facebook")
            or current_title.endswith("| TikTok")
            or "ความรู้สึก" in current_title
            or "ยอดดู" in current_title
        ):
            return True
    return False


def _should_replace_description(
    old_desc: str,
    candidate_desc: Optional[str],
    platform: str,
    *,
    force_refresh: bool = False,
    is_initial_enrich: bool = False,
) -> bool:
    candidate = str(candidate_desc or "").strip()
    if not candidate:
        return False
    if force_refresh or not old_desc:
        return True
    if is_initial_enrich:
        is_placeholder = (
            candidate.startswith(("By ", "วิดีโอ YouTube", "YouTube video", "@", "ช่อง TikTok ", "TikTok channel ", "โพสต์จาก ", "Post by "))
            or candidate.lower()
            in (
                "instagram",
                "facebook",
                "tiktok",
                "youtube",
                "log in to facebook",
                "log in • instagram",
            )
        )
        if not is_placeholder:
            return True
    if (
        platform == "youtube"
        and old_desc.startswith(("By ", "วิดีโอ YouTube", "YouTube video"))
        and not candidate.startswith(("By ", "วิดีโอ YouTube", "YouTube video"))
    ):
        return True
    if platform in ("instagram", "facebook", "tiktok"):
        if (
            old_desc.startswith(("@", "ช่อง TikTok ", "TikTok channel ", "โพสต์จาก ", "Post by "))
            and not candidate.startswith(("@", "ช่อง TikTok ", "TikTok channel ", "โพสต์จาก ", "Post by "))
        ):
            return True
        if old_desc.endswith(("...", "…", '".', "”.")) and len(candidate) >= len(old_desc) - 2:
            return True
        if len(candidate) > len(old_desc) + 20:
            return True
    return False


async def enrich_item(
    db: Any,
    item_id: str,
    force_refresh: bool = False,
    storage_uploader: Optional[StorageUploaderFn] = None,
    preloaded_item: Optional[Dict[str, Any]] = None,
    preserve_title: bool = False,
) -> Dict[str, Any]:
    """Enrich an item row with 0-token metadata, 7-day cross-user cache, and Cover #1 WebP."""
    if preloaded_item is not None:
        item = dict(preloaded_item)
    else:
        res = db.table("items").select("*").eq("id", item_id).execute()
        if not res.data:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
        item = dict(res.data[0])
    raw_url = item.get("canonical_url") or item.get("url") or ""
    canon_url = canonicalize_url(raw_url)
    lookup_hash = compute_url_hash(canon_url)
    dedup_hash = str(item.get("url_hash") or "").strip() or compute_url_hash(str(item.get("url") or canon_url))
    now_iso = _now_utc().isoformat()
    next_enrich_status = "done" if item.get("ai_summary") else "unfurled"

    old_desc = str(item.get("description") or "").strip()
    old_plat = str(item.get("platform") or "").lower()
    existing_cover, existing_media = _extract_clean_media(item, base_url=canon_url)
    canon_lower = canon_url.lower()
    needs_yt_full_desc = (
        old_plat == "youtube" or "youtube.com" in canon_lower or "youtu.be" in canon_lower
    ) and (not old_desc or old_desc.startswith(("By ", "วิดีโอ YouTube", "YouTube video")))

    # 1. Cross-user 7-day cache check (same-user isolated for social platforms)
    owner_id = str(item.get("owner_id") or "").strip() or None
    if not force_refresh:
        donor = find_recent_unfurl_cache(db, lookup_hash, exclude_item_id=item_id, user_id=owner_id)
        if donor is None and dedup_hash != lookup_hash:
            donor = find_recent_unfurl_cache(db, dedup_hash, exclude_item_id=item_id, user_id=owner_id)
        if donor is not None:
            cached_data = _sanitize_cached_payload(donor, base_url=canon_url)
            cached_plat = str(cached_data.get("platform") or old_plat or "").lower()
            cached_desc = str(cached_data.get("description") or "").strip()
            if needs_yt_full_desc and (not cached_desc or cached_desc.startswith(("By ", "วิดีโอ YouTube", "YouTube video"))):
                donor = None
            is_meta_donor = cached_plat in ("facebook", "instagram") or any(
                h in canon_lower for h in ("facebook.com", "fb.watch", "instagram.com")
            )
            if (
                donor is not None
                and is_meta_donor
                and not existing_cover
                and not existing_media
                and not cached_data["image_url"]
                and not cached_data["media_items"]
            ):
                donor = None
        if donor is not None:
            cached_cover, cached_media, _ = _resolve_media_with_existing(
                cached_data["image_url"],
                cached_data["media_items"],
                existing_cover,
                existing_media,
                cached_plat,
                force_refresh=False,
            )
            cache_storage_uploaded = False
            has_external_cache_slide2 = (
                cached_plat in ("instagram", "facebook")
                and len(cached_media) > 1
                and any(u and not _is_already_stored_cover(u, dedup_hash) for u in cached_media[1:])
            )
            if (
                has_external_cache_slide2
                and (storage_uploader is not None or hasattr(db, "storage"))
            ):
                cached_media, cache_storage_uploaded = await process_and_upload_media_gallery(
                    cached_media,
                    url_hash=dedup_hash,
                    db=db,
                    storage_uploader=storage_uploader,
                    max_items=MAX_MEDIA_ITEMS,
                )
                if cached_media:
                    cached_cover = cached_media[0]
            updates: Dict[str, Any] = {
                "canonical_url": str(donor.get("canonical_url") or canon_url),
                "url_hash": dedup_hash,
                "image_url": cached_cover,
                "media_items": cached_media,
                "embed_type": cached_data["embed_type"],
                "embed_url": cached_data["embed_url"],
                "site_name": cached_data["site_name"],
                "favicon_url": cached_data["favicon_url"],
                "content_type": cached_data["content_type"] or item.get("content_type"),
                "platform": cached_data["platform"] or item.get("platform"),
                "enrich_status": next_enrich_status,
                "enrich_error": None,
                "unfurled_at": cached_data["unfurled_at"] or now_iso,
                "updated_at": now_iso,
            }
            if (
                _should_replace_title(
                    item,
                    force_refresh=False,
                    candidate_title=cached_data["title"],
                    platform=cached_plat,
                    canon_url=canon_url,
                )
                and cached_data["title"]
            ):
                updates["title"] = cached_data["title"]
            is_initial_cache_enrich = bool(item.get("enrich_status") == "pending" and not item.get("unfurled_at"))
            if _should_replace_description(
                old_desc,
                cached_data["description"],
                cached_plat,
                is_initial_enrich=is_initial_cache_enrich,
            ):
                updates["description"] = cached_data["description"]

            upd_res = db.table("items").update(updates).eq("id", item_id).execute()
            updated_item = dict(upd_res.data[0]) if upd_res.data else {**item, **updates}
            return {
                "status": "ok",
                "cached": True,
                "storage_uploaded": cache_storage_uploaded,
                "item": updated_item,
            }

    # 2. Live 0-token extraction + Cover #1 WebP upload
    try:
        needs_tiktok_full_desc = (old_plat == "tiktok" or "tiktok.com" in canon_lower) and (
            not old_desc or old_desc.startswith(("@", "ช่อง TikTok ", "TikTok channel ")) or "/photo/" in canon_lower
        )
        result = await extract_unfurl_metadata(
            canon_url,
            fetch_full_description=bool(force_refresh or needs_yt_full_desc or needs_tiktok_full_desc),
        )
        cover_source, media_source, preserved_from_existing = _resolve_media_with_existing(
            result.image_url,
            result.media_items,
            existing_cover,
            existing_media,
            str(result.platform or old_plat or "").lower(),
            force_refresh=force_refresh,
        )

        candidate_gallery: List[str] = []
        seen_urls = set()
        seen_asset_keys = set()
        for raw_u in ([cover_source] if cover_source else []) + list(media_source or []):
            if not raw_u or raw_u in seen_urls:
                continue
            asset_key = _image_asset_dedup_key(raw_u)
            if asset_key[0] != "exact" and asset_key in seen_asset_keys:
                continue
            seen_urls.add(raw_u)
            if asset_key[0] != "exact":
                seen_asset_keys.add(asset_key)
            candidate_gallery.append(raw_u)
            if len(candidate_gallery) >= MAX_MEDIA_ITEMS:
                break

        if preserved_from_existing and candidate_gallery and all(
            _is_already_stored_cover(u, dedup_hash) for u in candidate_gallery
        ):
            final_media = candidate_gallery
            uploaded_to_storage = False
        elif candidate_gallery:
            final_media, uploaded_to_storage = await process_and_upload_media_gallery(
                candidate_gallery,
                url_hash=dedup_hash,
                db=db,
                storage_uploader=storage_uploader,
                max_items=MAX_MEDIA_ITEMS,
            )
        else:
            final_media = []
            uploaded_to_storage = False

        final_cover = final_media[0] if final_media else None

        safe_embed_url = validate_embed_url(result.embed_type, result.embed_url)
        safe_embed_type = result.embed_type if safe_embed_url else "none"
        has_media = bool(final_cover or final_media)

        updates = {
            "canonical_url": result.canonical_url,
            "url_hash": dedup_hash,
            "image_url": final_cover,
            "media_items": final_media,
            "embed_type": safe_embed_type,
            "embed_url": safe_embed_url,
            "site_name": result.site_name,
            "favicon_url": result.favicon_url,
            "content_type": result.content_type or item.get("content_type"),
            "platform": result.platform or item.get("platform"),
            "enrich_status": next_enrich_status,
            "enrich_error": "private_or_restricted"
            if result.preview_status == "private_or_restricted" and not has_media
            else None,
            "unfurled_at": now_iso,
            "updated_at": now_iso,
        }
        effective_plat = str(result.platform or old_plat or "").lower()
        if (
            _should_replace_title(
                item,
                force_refresh=force_refresh,
                candidate_title=result.title,
                platform=effective_plat,
                canon_url=result.canonical_url or canon_url,
                preserve_title=preserve_title,
            )
            and result.title
        ):
            updates["title"] = result.title
        is_initial_enrich = item.get("enrich_status") == "pending" and not item.get("unfurled_at")
        if _should_replace_description(
            old_desc,
            result.description,
            effective_plat,
            force_refresh=force_refresh,
            is_initial_enrich=is_initial_enrich,
        ):
            updates["description"] = result.description

        upd_res = db.table("items").update(updates).eq("id", item_id).execute()
        updated_item = dict(upd_res.data[0]) if upd_res.data else {**item, **updates}
        return {
            "status": "ok",
            "cached": False,
            "storage_uploaded": uploaded_to_storage,
            "item": updated_item,
        }
    except Exception as exc:
        attempts = int(item.get("enrich_attempts") or 0) + 1
        safe_err = redact_secrets_in_text(exc)[:500]
        fail_updates = {
            "canonical_url": canon_url,
            "url_hash": dedup_hash,
            "enrich_status": "failed",
            "enrich_attempts": attempts,
            "enrich_error": safe_err,
            "updated_at": now_iso,
        }
        upd_res = db.table("items").update(fail_updates).eq("id", item_id).execute()
        updated_item = dict(upd_res.data[0]) if upd_res.data else {**item, **fail_updates}
        logger.warning("Enrich failed for item %s (attempt %d): %s", item_id, attempts, safe_err)
        return {
            "status": "failed",
            "cached": False,
            "storage_uploaded": False,
            "error": safe_err,
            "item": updated_item,
        }


async def refresh_item_preview_for_user(
    db: Any,
    user_id: str,
    item_id: str,
    storage_uploader: Optional[StorageUploaderFn] = None,
    rate_limiter: Optional[SlidingWindowRateLimiter] = None,
    preserve_title: bool = False,
) -> Dict[str, Any]:
    """Verify editor access, optionally enforce rate limit, and force-refresh item preview."""
    res = db.table("items").select("*").eq("id", item_id).execute()
    if not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    item = dict(res.data[0])
    if not can_access_item(db, user_id, item, require_editor=True):
        can_read = can_access_item(db, user_id, item, require_editor=False)
        canon_url = canonicalize_url(item.get("canonical_url") or item.get("url") or "")
        dedup_hash = str(item.get("url_hash") or "").strip() or compute_url_hash(str(item.get("url") or canon_url))
        existing_cover, existing_media = _extract_clean_media(item, base_url=canon_url)
        existing_all = ([existing_cover] if existing_cover else []) + list(existing_media)
        has_external_media = any(u and not _is_already_stored_cover(u, dedup_hash) for u in existing_all)
        if not (can_read and preserve_title and has_external_media):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Editor permission required.")
        if rate_limiter is not None:
            rate_limiter.enforce(user_id)
        plat = str(item.get("platform") or "").lower()
        fresh_cover, fresh_media = existing_cover, list(existing_media)
        try:
            live_meta = await extract_unfurl_metadata(canon_url, fetch_full_description=False)
            fresh_cover, fresh_media, _ = _resolve_media_with_existing(
                live_meta.image_url,
                live_meta.media_items,
                existing_cover,
                existing_media,
                str(live_meta.platform or plat).lower(),
                force_refresh=True,
            )
        except Exception as exc:
            logger.debug("Viewer media heal metadata fetch degraded for %s: %s", item_id, redact_secrets_in_text(exc))
        gallery_input: List[str] = []
        for u in ([fresh_cover] if fresh_cover else []) + list(fresh_media or []):
            if u and u not in gallery_input:
                gallery_input.append(u)
                if len(gallery_input) >= MAX_MEDIA_ITEMS:
                    break
        healed_media, uploaded_heal = await process_and_upload_media_gallery(
            gallery_input,
            url_hash=dedup_hash,
            db=db,
            storage_uploader=storage_uploader,
            max_items=MAX_MEDIA_ITEMS,
        )
        healed_cover = healed_media[0] if healed_media else existing_cover
        media_updates = {
            "image_url": healed_cover,
            "media_items": healed_media,
            "updated_at": _now_utc().isoformat(),
        }
        upd_res = db.table("items").update(media_updates).eq("id", item_id).execute()
        updated_item = dict(upd_res.data[0]) if upd_res.data else {**item, **media_updates}
        return {
            "status": "ok",
            "cached": False,
            "storage_uploaded": uploaded_heal,
            "item": updated_item,
        }
    if rate_limiter is not None:
        rate_limiter.enforce(user_id)
    return await enrich_item(
        db,
        item_id,
        force_refresh=True,
        storage_uploader=storage_uploader,
        preloaded_item=item,
        preserve_title=preserve_title,
    )


async def resolve_item_playable_video(
    db: Any,
    user_id: str,
    item_id: str,
    rate_limiter: Optional[SlidingWindowRateLimiter] = None,
) -> Dict[str, Any]:
    """Resolve a fresh direct `.mp4` video URL for playable IG items, or None to fall back to iframe."""
    res = db.table("items").select("*").eq("id", item_id).execute()
    if not res.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found.")
    item = dict(res.data[0])
    if not can_access_item(db, user_id, item, require_editor=False):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    if rate_limiter is not None:
        rate_limiter.enforce(user_id)

    target_url = str(item.get("url") or item.get("embed_url") or "").strip()
    video_url: Optional[str] = None
    if target_url:
        try:
            video_url = await extract_instagram_playable_video_url(target_url)
        except Exception as exc:
            logger.debug("Playable video resolve fallback for %s: %s", item_id, redact_secrets_in_text(exc))
            video_url = None

    safe_embed = validate_embed_url(item.get("embed_type"), item.get("embed_url"))
    return {
        "item_id": item_id,
        "video_url": video_url,
        "embed_url": safe_embed,
    }


def _fetch_retryable_failed_items(db: Any, batch_limit: int, max_attempts: int) -> List[Dict[str, Any]]:
    query = db.table("items").select("*").eq("enrich_status", "failed")
    if callable(getattr(query, "lt", None)):
        query = query.lt("enrich_attempts", max_attempts)
    if callable(getattr(query, "order", None)):
        query = query.order("enrich_attempts", desc=False)
        if callable(getattr(query, "limit", None)):
            query = query.limit(batch_limit)
    res = query.execute()
    rows = [
        dict(row)
        for row in (res.data or [])
        if int(row.get("enrich_attempts") or 0) < max_attempts
    ]
    rows.sort(key=lambda r: (int(r.get("enrich_attempts") or 0), str(r.get("updated_at") or "")))
    return rows[:batch_limit]


async def retry_failed_enrichments(
    db: Any,
    batch_limit: int = 20,
    max_attempts: int = MAX_ENRICH_RETRY_ATTEMPTS,
    storage_uploader: Optional[StorageUploaderFn] = None,
) -> Dict[str, Any]:
    """Retry items with enrich_status='failed' and enrich_attempts < max_attempts."""
    candidates = _fetch_retryable_failed_items(db, batch_limit=batch_limit, max_attempts=max_attempts)
    succeeded = 0
    failed = 0
    results: List[Dict[str, Any]] = []

    for row in candidates:
        outcome = await enrich_item(
            db,
            row["id"],
            force_refresh=False,
            storage_uploader=storage_uploader,
        )
        if outcome.get("status") == "ok":
            succeeded += 1
        else:
            failed += 1
        results.append(
            {
                "item_id": row["id"],
                "status": outcome.get("status"),
                "enrich_attempts": outcome.get("item", {}).get("enrich_attempts"),
                "enrich_error": outcome.get("item", {}).get("enrich_error"),
            }
        )

    return {
        "processed": len(candidates),
        "succeeded": succeeded,
        "failed": failed,
        "results": results,
    }
