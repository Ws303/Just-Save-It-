"""Comprehensive parity tests for all 22 Sherlink Remote MCP Tools (including F20 & full user data parity)."""

import asyncio
import hashlib
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import pytest

from Ai.mcp_server import (
    create_item,
    delete_item,
    get_item_detail,
    get_item_engagement,
    handle_folder_invite,
    list_folders,
    list_reminders,
    list_tags,
    manage_account_data,
    manage_folder,
    manage_folder_members,
    manage_item_comment,
    manage_item_tags,
    mcp,
    preview_url,
    refresh_item_preview,
    rename_or_delete_tag,
    search_and_list_items,
    set_authenticated_user_id,
    set_or_cancel_reminder,
    set_override_db,
    share_folder_link,
    summarize_item_to_note,
    toggle_item_reaction,
    update_item,
)
from Ai.schemas import SummarizeResponse
from Database.local_db import LocalDevDatabase
from Database.router import comment_rate_limiter, reaction_rate_limiter
from Unfurl.router import preview_rate_limiter, refresh_rate_limiter


@pytest.fixture()
def mcp_db(monkeypatch):
    monkeypatch.setenv("ENV", "development")
    comment_rate_limiter.reset()
    reaction_rate_limiter.reset()
    preview_rate_limiter.reset()
    refresh_rate_limiter.reset()
    db = LocalDevDatabase(persist_path=None)
    set_override_db(db)
    yield db
    set_authenticated_user_id(None)
    set_override_db(None)


def _seed_users_and_shared_folder(db: LocalDevDatabase):
    owner_id = "usr-mcp-owner"
    editor_id = "usr-mcp-editor"
    viewer_id = "usr-mcp-viewer"
    outsider_id = "usr-mcp-outsider"
    for uid, name in (
        (owner_id, "เมย์"),
        (editor_id, "บอม"),
        (viewer_id, "ฟ้า"),
        (outsider_id, "คนนอก"),
    ):
        db.tables["profiles"].append(
            {
                "id": uid,
                "email": f"{uid}@example.com",
                "display_name": name,
                "tier": "free",
                "preferred_summary_language": "th",
                "default_timezone": "Asia/Bangkok",
            }
        )

    set_authenticated_user_id(owner_id)
    folder = manage_folder("create", name="ทริปโตเกียว", emoji="🗼")
    ed_inv = share_folder_link(folder["id"], role="editor", never_expires=True, max_uses=5)
    vw_inv = share_folder_link(folder["id"], role="viewer", expires_in_days=7)

    set_authenticated_user_id(editor_id)
    handle_folder_invite(ed_inv["token"], action="accept")
    set_authenticated_user_id(viewer_id)
    handle_folder_invite(vw_inv["token"], action="accept")
    set_authenticated_user_id(owner_id)

    with patch("Ai.mcp_server.validate_safe_url", side_effect=lambda u: u):
        it_shared = create_item(
            url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            title="Tokyo Cafe Guide",
            folder_id=folder["id"],
            tags=["Tokyo"],
        )
        db.table("items").update({"platform": "youtube", "content_type": "video"}).eq("id", it_shared["id"]).execute()

        it_private_folder = manage_folder("create", name="Private Vault")
        it_private = create_item(
            url="https://example.com/private-article",
            title="Secret Notes",
            folder_id=it_private_folder["id"],
        )
        db.table("items").update({"platform": "web", "content_type": "article"}).eq("id", it_private["id"]).execute()

    return {
        "owner_id": owner_id,
        "editor_id": editor_id,
        "viewer_id": viewer_id,
        "outsider_id": outsider_id,
        "shared_folder": folder,
        "private_folder": it_private_folder,
        "shared_item": it_shared,
        "private_item": it_private,
        "ed_inv": ed_inv,
        "vw_inv": vw_inv,
    }


def test_mcp_tool_registry_has_22_tools_and_excludes_auth_tokens():
    assert mcp is not None
    raw_tools = asyncio.run(mcp.list_tools())
    tool_names = {t.name for t in raw_tools}
    expected = {
        "search_and_list_items",
        "get_item_detail",
        "create_item",
        "update_item",
        "delete_item",
        "summarize_item_to_note",
        "preview_url",
        "refresh_item_preview",
        "get_item_engagement",
        "manage_item_comment",
        "toggle_item_reaction",
        "list_tags",
        "manage_item_tags",
        "rename_or_delete_tag",
        "list_folders",
        "manage_folder",
        "share_folder_link",
        "manage_folder_members",
        "handle_folder_invite",
        "list_reminders",
        "set_or_cancel_reminder",
        "manage_account_data",
    }
    assert tool_names == expected
    assert not any("token" in name or "delete_account" in name or "login" in name for name in tool_names)


def test_mcp_f20_comments_and_reactions_full_parity(mcp_db):
    ctx = _seed_users_and_shared_folder(mcp_db)
    iid = ctx["shared_item"]["id"]

    # Editor creates comment & toggles custom emoji + keycap canonicalization
    set_authenticated_user_id(ctx["editor_id"])
    created_c = manage_item_comment(iid, action="create", body="ร้านนี้น่าไปมาก 🧋")
    assert created_c["body"] == "ร้านนี้น่าไปมาก 🧋"
    assert created_c["can_edit"] is True

    edited_c = manage_item_comment(iid, action="edit", comment_id=created_c["id"], body="ร้านนี้น่าไปมาก (เปิด 10 โมง)")
    assert edited_c["edited_at"] is not None

    r1 = toggle_item_reaction(iid, "1\u20e3")
    assert r1["emoji"] == "1\ufe0f\u20e3"
    assert r1["active"] is True

    r2 = toggle_item_reaction(iid, "❤")
    assert r2["emoji"] == "❤️"
    assert r2["active"] is True

    # Viewer can read engagement & item detail, CANNOT write comment/react
    set_authenticated_user_id(ctx["viewer_id"])
    eng = get_item_engagement(iid)
    assert eng["is_shared_folder"] is True
    assert eng["role"] == "viewer"
    assert eng["can_comment"] is False
    assert eng["can_react"] is False
    assert len(eng["comments"]) == 1
    assert [r["emoji"] for r in eng["reactions"]] == ["1️⃣", "❤️"]

    detail = get_item_detail(iid)
    assert detail["comment_count"] == 1
    assert detail["engagement"]["role"] == "viewer"

    with pytest.raises(PermissionError):
        manage_item_comment(iid, action="create", body="viewer forbidden")
    with pytest.raises(PermissionError):
        toggle_item_reaction(iid, "🔥")

    # Outsider blocked
    set_authenticated_user_id(ctx["outsider_id"])
    with pytest.raises(PermissionError):
        get_item_engagement(iid)

    # Private & Inbox items support owner engagement in MCP get_item_detail + comments + reactions
    set_authenticated_user_id(ctx["owner_id"])
    priv_c = manage_item_comment(ctx["private_item"]["id"], action="create", body="คอมเมนต์ในโฟลเดอร์ส่วนตัว")
    assert priv_c["can_edit"] is True
    assert manage_item_comment(ctx["private_item"]["id"], action="delete", comment_id=priv_c["id"])["deleted"] is True

    with patch("Ai.mcp_server.validate_safe_url", side_effect=lambda u: u):
        it_uncat = create_item(
            url="https://example.com/inbox-note",
            title="Inbox Article",
            folder_id=None,
        )
    uncat_detail = get_item_detail(it_uncat["id"])
    assert uncat_detail["engagement"]["is_shared_folder"] is False
    assert uncat_detail["engagement"]["can_comment"] is True

    # Owner can moderate (delete editor's comment)
    mod_del = manage_item_comment(iid, action="delete", comment_id=created_c["id"])
    assert mod_del["deleted"] is True

    # Invalid reaction rejected
    with pytest.raises(ValueError):
        toggle_item_reaction(iid, "not-an-emoji")

    # Rate limit triggers ValueError (translated from 429)
    comment_rate_limiter.reset()
    for idx in range(30):
        manage_item_comment(iid, action="create", body=f"spam-{idx}")
    with pytest.raises(ValueError, match="Rate limit"):
        manage_item_comment(iid, action="create", body="spam-31")

    reaction_rate_limiter.reset()
    for _ in range(60):
        toggle_item_reaction(iid, "🔥")
    with pytest.raises(ValueError, match="Rate limit"):
        toggle_item_reaction(iid, "🔥")


def test_mcp_items_pin_favorite_filter_and_summarize_default(mcp_db):
    ctx = _seed_users_and_shared_folder(mcp_db)
    iid = ctx["shared_item"]["id"]

    # Create item with is_pinned on uncategorized fails
    set_authenticated_user_id(ctx["owner_id"])
    with patch("Ai.mcp_server.validate_safe_url", side_effect=lambda u: u):
        with pytest.raises(ValueError, match="uncategorized"):
            create_item(url="https://example.com/uncat-pin", is_pinned=True)

        second_shared = create_item(
            url="https://example.com/second",
            title="Second Shared",
            folder_id=ctx["shared_folder"]["id"],
        )

    # Pin first shared item & favorite it
    pinned = update_item(iid, is_pinned=True, is_favorite=True)
    assert pinned["is_pinned"] is True
    assert pinned["is_favorite"] is True

    # Pinned item sorts first in folder listing + platform/content_type filters work
    folder_items = search_and_list_items(folder_id=ctx["shared_folder"]["id"])
    assert [it["id"] for it in folder_items] == [iid, second_shared["id"]]
    yt_items = search_and_list_items(platform="youtube", content_type="video")
    assert [it["id"] for it in yt_items] == [iid]

    # Summarize defaults to save_to_note=False
    mock_resp = SummarizeResponse(
        item_id=iid,
        url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        summary_th="• สรุป",
        suggested_tags=["Tokyo"],
        cached_from_db=False,
        engine_used="built-in:gemini-flash",
    )
    with patch("Ai.mcp_server.summarize_item_once", new=AsyncMock(return_value=mock_resp)) as mock_sum:
        asyncio.run(summarize_item_to_note(iid))
        assert mock_sum.call_args.kwargs["req"].save_to_note is False
        asyncio.run(summarize_item_to_note(iid, save_to_note=True, language="en"))
        assert mock_sum.call_args.kwargs["req"].save_to_note is True
        assert mock_sum.call_args.kwargs["req"].summary_language == "en"


def test_mcp_folders_members_invites_tags_reminders_preview_and_account_data(mcp_db, monkeypatch):
    monkeypatch.delenv("APP_URL", raising=False)
    ctx = _seed_users_and_shared_folder(mcp_db)
    fid = ctx["shared_folder"]["id"]
    iid = ctx["shared_item"]["id"]

    # Default APP_URL fixed
    assert "https://just-save-it-web.onrender.com/invite/" in ctx["ed_inv"]["invite_url"]
    assert ctx["ed_inv"]["never_expires"] is True
    assert ctx["ed_inv"]["max_uses"] == 5

    # Invite preview + list_folders member_count + manage_folder_members
    preview = handle_folder_invite(ctx["vw_inv"]["token"], action="preview")
    assert preview["valid"] is True
    assert preview["folder_name"] == "ทริปโตเกียว"

    folders = list_folders()
    shared_f = next(f for f in folders if f["id"] == fid)
    assert shared_f["member_count"] == 2

    members = manage_folder_members(fid, action="list")
    assert len(members["members"]) == 2
    manage_folder_members(fid, action="update_role", member_user_id=ctx["viewer_id"], role="editor")
    set_authenticated_user_id(ctx["viewer_id"])
    assert get_item_engagement(iid)["can_comment"] is True

    # Non-owner cannot change member roles
    with pytest.raises(PermissionError):
        manage_folder_members(fid, action="update_role", member_user_id=ctx["editor_id"], role="viewer")

    # Owner revokes single invite token & removes member
    set_authenticated_user_id(ctx["owner_id"])
    rev_one = share_folder_link(fid, revoke_token=ctx["vw_inv"]["token"])
    assert rev_one["revoked"] is True
    rem = manage_folder_members(fid, action="remove", member_user_id=ctx["viewer_id"])
    assert rem["removed"] is True

    # Tag create + color update
    created_tag = rename_or_delete_tag("Cafes", color="#C72D2D", create=True)
    assert created_tag["action"] == "created"
    recolored = rename_or_delete_tag("Cafes", color="#2563EB")
    assert recolored["color"] == "#2563EB"
    assert any(t["name"] == "Cafes" and t["color"] == "#2563EB" for t in list_tags())

    # Reminders: default Asia/Bangkok + list_reminders + snooze_minutes
    rem_set = set_or_cancel_reminder(iid, remind_at_iso="2027-01-01T10:00:00Z")
    assert rem_set["timezone"] == "Asia/Bangkok"
    rem_list = list_reminders()
    assert rem_list["total"] == 1
    snoozed = set_or_cancel_reminder(iid, snooze_minutes=30)
    assert snoozed["action"] == "snoozed"

    # Preview & refresh_item_preview
    with patch(
        "Unfurl.service.preview_url_readonly",
        new=AsyncMock(return_value={"url": "https://example.com", "title": "Preview OK"}),
    ):
        prev_res = asyncio.run(preview_url("https://example.com"))
        assert prev_res["title"] == "Preview OK"
    with patch(
        "Unfurl.service.refresh_item_preview_for_user",
        new=AsyncMock(return_value={"id": iid, "enrich_status": "unfurled"}),
    ):
        ref_res = asyncio.run(refresh_item_preview(iid))
        assert ref_res["enrich_status"] == "unfurled"

    # Account data: profile, quota, update_profile, feedback, export_json
    prof = manage_account_data("get_profile")
    assert prof["ai_quota"]["limit"] == 50
    upd_prof = manage_account_data("update_profile", display_name="เมย์ ทดสอบ", default_timezone="Asia/Tokyo")
    assert upd_prof["profile"]["default_timezone"] == "Asia/Tokyo"
    fb = manage_account_data("submit_feedback", feedback_category="feature", feedback_message="MCP parity works!")
    assert fb["success"] is True
    assert len(manage_account_data("list_feedback")["feedback"]) == 1
    exported = manage_account_data("export_json")
    assert exported["schema_version"] == "1.0"
    assert len(exported["items"]) == 2


def test_mcp_unauthenticated_rejected_across_new_tools(mcp_db):
    set_authenticated_user_id(None)
    with pytest.raises(PermissionError):
        get_item_engagement("any")
    with pytest.raises(PermissionError):
        manage_item_comment("any", action="create", body="hi")
    with pytest.raises(PermissionError):
        toggle_item_reaction("any", "❤️")
    with pytest.raises(PermissionError):
        list_reminders()
    with pytest.raises(PermissionError):
        manage_folder_members("any", action="list")
    with pytest.raises(PermissionError):
        handle_folder_invite("tok", action="preview")
    with pytest.raises(PermissionError):
        manage_account_data("get_profile")
    with pytest.raises(PermissionError):
        asyncio.run(preview_url("https://example.com"))
    with pytest.raises(PermissionError):
        asyncio.run(refresh_item_preview("any"))


def test_mcp_error_translation_and_dedup_pin_and_update_guards(mcp_db):
    ctx = _seed_users_and_shared_folder(mcp_db)
    iid = ctx["shared_item"]["id"]
    set_authenticated_user_id(ctx["owner_id"])

    # HIGH-1 / S4: uncategorized pin is rejected; saving same URL into a shared folder creates a separate pinned copy
    with patch("Ai.mcp_server.validate_safe_url", side_effect=lambda u: u):
        uncat = create_item(url="https://example.com/uncat-dedup", title="Uncat")
        with pytest.raises(ValueError, match="uncategorized"):
            create_item(url="https://example.com/uncat-dedup", is_pinned=True)
        moved_and_pinned = create_item(
            url="https://example.com/uncat-dedup",
            folder_id=ctx["shared_folder"]["id"],
            is_pinned=True,
        )
        assert moved_and_pinned["id"] != uncat["id"]
        assert moved_and_pinned["deduplicated"] is False
        assert moved_and_pinned["is_duplicate"] is True
        assert moved_and_pinned["total_copies"] == 2
        assert moved_and_pinned["folder_id"] == ctx["shared_folder"]["id"]
        assert moved_and_pinned["is_pinned"] is True
        assert uncat["folder_id"] is None

    # LOW-4: update_item done -> inbox clears done_at
    done_res = update_item(iid, status="done")
    assert done_res["done_at"] is not None
    reopened = update_item(iid, status="inbox")
    assert reopened["done_at"] is None

    # LOW-1: share_folder_link enforces InviteCreateRequest expiry bounds
    with pytest.raises(ValueError):
        share_folder_link(ctx["shared_folder"]["id"], expires_in_days=-1)

    # MEDIUM-1: summarize_item_to_note translates HTTPException (404 -> ValueError, 403 -> PermissionError)
    with pytest.raises(ValueError, match="not found"):
        asyncio.run(summarize_item_to_note("00000000-0000-4000-8000-000000000999"))
    set_authenticated_user_id(ctx["outsider_id"])
    with pytest.raises(PermissionError):
        asyncio.run(summarize_item_to_note(iid))

    # MEDIUM-3: real unmocked preview_url SSRF + rate-limit and refresh_item_preview viewer block
    set_authenticated_user_id(ctx["viewer_id"])
    with pytest.raises(PermissionError):
        asyncio.run(refresh_item_preview(iid))

    set_authenticated_user_id(ctx["owner_id"])
    with pytest.raises(ValueError):
        asyncio.run(preview_url("http://127.0.0.1/secret"))

    preview_rate_limiter.reset()
    fake_unfurl = SimpleNamespace(
        canonical_url="https://example.com/p/0",
        url_hash="abc123",
        title="Live Extract",
        description=None,
        image_url=None,
        media_items=[],
        embed_type="none",
        embed_url=None,
        site_name=None,
        favicon_url=None,
        content_type="link",
        platform="web",
        preview_status="ok",
    )
    with patch(
        "Unfurl.service.extract_unfurl_metadata",
        new=AsyncMock(return_value=fake_unfurl),
    ), patch("Unfurl.service.validate_safe_url", side_effect=lambda u: u):
        for idx in range(30):
            res = asyncio.run(preview_url(f"https://example.com/p/{idx}", force_refresh=True))
            assert res["title"] == "Live Extract"
        with pytest.raises(ValueError, match="Rate limit"):
            asyncio.run(preview_url("https://example.com/p/31", force_refresh=True))


def test_mcp_streamable_http_lists_and_calls_22_tools(mcp_db):
    import json
    from main import app as main_app

    raw_tok = "jsi_live_parity_22_tools_tok"
    tok_hash = hashlib.sha256(raw_tok.encode("utf-8")).hexdigest()
    mcp_db.tables["api_tokens"].append({"id": "t-p22", "user_id": "usr-p22", "token_hash": tok_hash})

    def _parse_mcp_body(resp):
        text = resp.text.strip()
        if text.startswith("{"):
            return json.loads(text)
        for line in text.splitlines():
            if line.startswith("data:"):
                payload = line[5:].strip()
                if payload:
                    return json.loads(payload)
        raise AssertionError(f"Unexpected MCP response format: {text[:200]}")

    with TestClient(main_app) as client:
        headers = {
            "Authorization": f"Bearer {raw_tok}",
            "Accept": "application/json, text/event-stream",
        }
        init_resp = client.post(
            "/mcp",
            headers=headers,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "pytest", "version": "1.0"},
                },
            },
        )
        assert init_resp.status_code == 200
        session_id = init_resp.headers.get("mcp-session-id")
        if session_id:
            headers["mcp-session-id"] = session_id

        notif_resp = client.post(
            "/mcp",
            headers=headers,
            json={"jsonrpc": "2.0", "method": "notifications/initialized"},
        )
        assert notif_resp.status_code in (200, 202, 204)

        list_resp = client.post(
            "/mcp",
            headers=headers,
            json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
        )
        assert list_resp.status_code == 200
        tools_payload = _parse_mcp_body(list_resp)
        tool_names = {t["name"] for t in tools_payload["result"]["tools"]}
        assert len(tool_names) == 22
        assert "manage_item_comment" in tool_names
        assert "toggle_item_reaction" in tool_names

        call_resp = client.post(
            "/mcp",
            headers=headers,
            json={
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "manage_folder",
                    "arguments": {"action": "create", "name": "HTTP Parity Folder", "emoji": "📁"},
                },
            },
        )
        assert call_resp.status_code == 200
        call_payload = _parse_mcp_body(call_resp)
        assert call_payload["result"].get("isError") is not True
        assert any(f["name"] == "HTTP Parity Folder" for f in mcp_db.tables["folders"])
