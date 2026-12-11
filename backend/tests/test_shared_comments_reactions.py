"""Tests for F20 Shared Folder Comments & IG-Style Standard Emoji Reactions."""

from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from Database.client import set_override_supabase_client
from Database.local_db import LocalDevDatabase
from Database.repository import (
    accept_folder_invite,
    create_folder_for_user,
    create_folder_invite,
    create_or_bump_item,
    update_item_for_user,
)
from Database.router import comment_rate_limiter, reaction_rate_limiter
from Database.schemas import (
    FolderCreateRequest,
    InviteCreateRequest,
    ItemCreateRequest,
    ItemUpdateRequest,
)
from Database.text_hygiene import normalize_and_validate_reaction_emoji
from main import app


@pytest.fixture()
def shared_db(monkeypatch):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ALLOW_DEV_AUTH_BYPASS", "true")
    comment_rate_limiter.reset()
    reaction_rate_limiter.reset()
    db = LocalDevDatabase(persist_path=None)
    set_override_supabase_client(db)
    yield db
    set_override_supabase_client(None)


def _seed_shared_workspace(db: LocalDevDatabase):
    owner_id = "usr-f20-owner"
    editor_id = "usr-f20-editor"
    viewer_id = "usr-f20-viewer"
    outsider_id = "usr-f20-outsider"
    for uid, name in (
        (owner_id, "เจ้าของทริป"),
        (editor_id, "เพื่อนสายลุย"),
        (viewer_id, "เพื่อนสายดู"),
        (outsider_id, "คนนอก"),
    ):
        db.tables["profiles"].append(
            {
                "id": uid,
                "email": f"{uid}@example.com",
                "display_name": name,
                "avatar_url": None,
                "tier": "free",
            }
        )

    shared_folder = create_folder_for_user(db, owner_id, FolderCreateRequest(name="ทริปเชียงใหม่"))
    private_folder = create_folder_for_user(db, owner_id, FolderCreateRequest(name="โฟลเดอร์ลับ"))

    ed_inv = create_folder_invite(db, owner_id, shared_folder["id"], InviteCreateRequest(role="editor"))
    accept_folder_invite(db, editor_id, ed_inv["token"])

    vw_inv = create_folder_invite(db, owner_id, shared_folder["id"], InviteCreateRequest(role="viewer"))
    accept_folder_invite(db, viewer_id, vw_inv["token"])

    shared_item = create_or_bump_item(
        db,
        owner_id,
        ItemCreateRequest(url="https://example.com/cafe-cnx", title="คาเฟ่นิมมาน", folder_id=shared_folder["id"]),
    )
    private_item = create_or_bump_item(
        db,
        owner_id,
        ItemCreateRequest(url="https://example.com/private-note", title="ลับเฉพาะ", folder_id=private_folder["id"]),
    )
    uncat_item = create_or_bump_item(
        db,
        owner_id,
        ItemCreateRequest(url="https://example.com/inbox-only", title="ยังไม่ได้จัดหมวด"),
    )
    return {
        "owner_id": owner_id,
        "editor_id": editor_id,
        "viewer_id": viewer_id,
        "outsider_id": outsider_id,
        "shared_folder": shared_folder,
        "private_folder": private_folder,
        "shared_item": shared_item,
        "private_item": private_item,
        "uncat_item": uncat_item,
    }


def test_emoji_validator_accepts_standard_unicode_and_rejects_invalid():
    assert normalize_and_validate_reaction_emoji("❤️") == "❤️"
    assert normalize_and_validate_reaction_emoji("❤") == "❤️"  # bare heart normalized
    assert normalize_and_validate_reaction_emoji("👍🏽") == "👍🏽"
    assert normalize_and_validate_reaction_emoji("🔥") == "🔥"
    assert normalize_and_validate_reaction_emoji("🇹🇭") == "🇹🇭"
    assert normalize_and_validate_reaction_emoji("❤️‍🔥") == "❤️‍🔥"
    assert normalize_and_validate_reaction_emoji("1️⃣") == "1️⃣"
    assert normalize_and_validate_reaction_emoji("👨‍👩‍👧") == "👨‍👩‍👧"

    for bad in ("", "   ", "abc", "<script>", "🔥🔥", "❤️👍", "ไทย", "123", ":fire:"):
        with pytest.raises(ValueError):
            normalize_and_validate_reaction_emoji(bad)


def test_shared_folder_comments_permission_matrix(shared_db):
    ctx = _seed_shared_workspace(shared_db)
    client = TestClient(app)
    iid = ctx["shared_item"]["id"]

    # Editor can create comment; blank or too long rejected with 422
    blank_res = client.post(
        f"/api/items/{iid}/comments",
        json={"body": "   "},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert blank_res.status_code == 422

    ed_comment = client.post(
        f"/api/items/{iid}/comments",
        json={"body": "ร้านนี้กาแฟดีมาก ☕"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert ed_comment.status_code == 201
    ed_c = ed_comment.json()
    assert ed_c["author_name"] == "เพื่อนสายลุย"
    assert ed_c["can_edit"] is True
    assert ed_c["can_delete"] is True
    assert ed_c["edited_at"] is None

    # Viewer can READ comments, but CANNOT create/edit/delete
    vw_read = client.get(f"/api/items/{iid}/engagement", headers={"X-User-Id": ctx["viewer_id"]})
    assert vw_read.status_code == 200
    vw_payload = vw_read.json()
    assert vw_payload["is_shared_folder"] is True
    assert vw_payload["role"] == "viewer"
    assert vw_payload["can_comment"] is False
    assert vw_payload["can_react"] is False
    assert len(vw_payload["comments"]) == 1
    assert vw_payload["comments"][0]["body"] == "ร้านนี้กาแฟดีมาก ☕"
    assert vw_payload["comments"][0]["can_edit"] is False
    assert vw_payload["comments"][0]["can_delete"] is False

    vw_post = client.post(
        f"/api/items/{iid}/comments",
        json={"body": "viewer แอบพิมพ์"},
        headers={"X-User-Id": ctx["viewer_id"]},
    )
    assert vw_post.status_code == 403

    vw_patch = client.patch(
        f"/api/items/{iid}/comments/{ed_c['id']}",
        json={"body": "viewer แอบแก้"},
        headers={"X-User-Id": ctx["viewer_id"]},
    )
    assert vw_patch.status_code == 403

    vw_del = client.delete(
        f"/api/items/{iid}/comments/{ed_c['id']}",
        headers={"X-User-Id": ctx["viewer_id"]},
    )
    assert vw_del.status_code == 403

    # Outsider gets 403 on read and write
    out_read = client.get(f"/api/items/{iid}/engagement", headers={"X-User-Id": ctx["outsider_id"]})
    assert out_read.status_code == 403
    out_post = client.post(
        f"/api/items/{iid}/comments",
        json={"body": "คนนอก"},
        headers={"X-User-Id": ctx["outsider_id"]},
    )
    assert out_post.status_code == 403

    # Owner cannot edit editor's comment, but CAN create own & delete editor's comment (moderation)
    own_edit_other = client.patch(
        f"/api/items/{iid}/comments/{ed_c['id']}",
        json={"body": "แก้ของเพื่อน"},
        headers={"X-User-Id": ctx["owner_id"]},
    )
    assert own_edit_other.status_code == 403

    # Editor edits own comment -> edited_at set
    ed_edit_own = client.patch(
        f"/api/items/{iid}/comments/{ed_c['id']}",
        json={"body": "ร้านนี้กาแฟดีมาก (แก้เวลาเปิด 08:00)"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert ed_edit_own.status_code == 200
    assert ed_edit_own.json()["edited_at"] is not None

    # Owner creates a comment, editor cannot delete owner's comment
    own_comment = client.post(
        f"/api/items/{iid}/comments",
        json={"body": "เจอกัน 9 โมง"},
        headers={"X-User-Id": ctx["owner_id"]},
    ).json()
    ed_del_owner = client.delete(
        f"/api/items/{iid}/comments/{own_comment['id']}",
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert ed_del_owner.status_code == 403

    # Owner moderates & deletes editor's comment
    own_del_ed = client.delete(
        f"/api/items/{iid}/comments/{ed_c['id']}",
        headers={"X-User-Id": ctx["owner_id"]},
    )
    assert own_del_ed.status_code == 200
    assert own_del_ed.json()["deleted"] is True


def test_ig_style_reactions_and_batched_item_summaries(shared_db):
    ctx = _seed_shared_workspace(shared_db)
    client = TestClient(app)
    iid = ctx["shared_item"]["id"]

    # Viewer cannot react
    vw_react = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "❤️"},
        headers={"X-User-Id": ctx["viewer_id"]},
    )
    assert vw_react.status_code == 403

    # Owner reacts with custom standard emoji (normalized) + editor reacts with same & extra emoji
    r1 = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "❤"},
        headers={"X-User-Id": ctx["owner_id"]},
    )
    assert r1.status_code == 200
    assert r1.json()["emoji"] == "❤️"
    assert r1.json()["active"] is True

    r2 = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "❤️"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert r2.status_code == 200
    assert r2.json()["reactions"][0]["count"] == 2
    assert r2.json()["reactions"][0]["reacted_by_me"] is True

    # Editor adds a custom standard emoji not in Quick 6
    r3 = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "🧋"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert r3.status_code == 200
    assert [x["emoji"] for x in r3.json()["reactions"]] == ["❤️", "🧋"]

    # Editor also posts 1 comment
    client.post(
        f"/api/items/{iid}/comments",
        json={"body": "ชานมไข่มุกน่าลอง"},
        headers={"X-User-Id": ctx["editor_id"]},
    )

    # Batched item list & workspace include comment_count + reaction_summary for shared items only
    list_res = client.get(
        f"/api/items?folder_id={ctx['shared_folder']['id']}",
        headers={"X-User-Id": ctx["viewer_id"]},
    )
    assert list_res.status_code == 200
    listed_item = list_res.json()["items"][0]
    assert listed_item["comment_count"] == 1
    assert listed_item["reaction_summary"] == [
        {"emoji": "❤️", "count": 2},
        {"emoji": "🧋", "count": 1},
    ]

    ws_res = client.get("/api/workspace", headers={"X-User-Id": ctx["owner_id"]})
    assert ws_res.status_code == 200
    ws_items = {it["id"]: it for it in ws_res.json()["items"]}
    assert ws_items[iid]["comment_count"] == 1
    assert ws_items[ctx["private_item"]["id"]]["comment_count"] == 0
    assert ws_items[ctx["private_item"]["id"]]["reaction_summary"] == []

    # PATCH /api/items/{id} and deduplicated POST /api/items must preserve engagement summaries
    patch_res = client.patch(
        f"/api/items/{iid}",
        json={"title": "คาเฟ่นิมมาน (อัปเดต)"},
        headers={"X-User-Id": ctx["owner_id"]},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["comment_count"] == 1
    assert patch_res.json()["reaction_summary"] == [
        {"emoji": "❤️", "count": 2},
        {"emoji": "🧋", "count": 1},
    ]

    dup_res = client.post(
        "/api/items",
        json={"url": "https://example.com/cafe-cnx?utm_source=ig", "folder_id": ctx["shared_folder"]["id"]},
        headers={"X-User-Id": ctx["owner_id"]},
    )
    assert dup_res.status_code == 201
    assert dup_res.json()["id"] != iid
    assert dup_res.json()["deduplicated"] is False
    assert dup_res.json()["is_duplicate"] is True
    assert dup_res.json()["comment_count"] == 0
    assert dup_res.json()["reaction_summary"] == []

    orig_get = client.get(f"/api/items/{iid}", headers={"X-User-Id": ctx["owner_id"]})
    assert orig_get.status_code == 200
    assert orig_get.json()["comment_count"] == 1
    assert orig_get.json()["reaction_summary"] == [
        {"emoji": "❤️", "count": 2},
        {"emoji": "🧋", "count": 1},
    ]

    # Toggle off removes editor's reaction
    r_off = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "❤️"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert r_off.status_code == 200
    assert r_off.json()["active"] is False
    heart_entry = next(x for x in r_off.json()["reactions"] if x["emoji"] == "❤️")
    assert heart_entry["count"] == 1
    assert heart_entry["reacted_by_me"] is False


def test_private_inbox_engagement_allowed_and_moved_item_blocks_collaborators(shared_db):
    ctx = _seed_shared_workspace(shared_db)
    client = TestClient(app)

    for target_id in (ctx["private_item"]["id"], ctx["uncat_item"]["id"]):
        get_res = client.get(f"/api/items/{target_id}/engagement", headers={"X-User-Id": ctx["owner_id"]})
        assert get_res.status_code == 200
        assert get_res.json()["is_shared_folder"] is False
        assert get_res.json()["role"] == "owner"
        assert get_res.json()["can_comment"] is True
        assert get_res.json()["can_react"] is True

        post_res = client.post(
            f"/api/items/{target_id}/comments",
            json={"body": "โน้ตส่วนตัวในโพสต์นี้ 📝"},
            headers={"X-User-Id": ctx["owner_id"]},
        )
        assert post_res.status_code == 201
        cid = post_res.json()["id"]

        react_res = client.post(
            f"/api/items/{target_id}/reactions/toggle",
            json={"emoji": "❤️"},
            headers={"X-User-Id": ctx["owner_id"]},
        )
        assert react_res.status_code == 200
        assert react_res.json()["active"] is True

        item_res = client.get(f"/api/items/{target_id}", headers={"X-User-Id": ctx["owner_id"]})
        assert item_res.status_code == 200
        assert item_res.json()["comment_count"] == 1
        assert item_res.json()["reaction_summary"] == [{"emoji": "❤️", "count": 1}]

        patch_res = client.patch(
            f"/api/items/{target_id}",
            json={"title": "อัปเดตชื่อโน้ต"},
            headers={"X-User-Id": ctx["owner_id"]},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["comment_count"] == 1
        assert patch_res.json()["reaction_summary"] == [{"emoji": "❤️", "count": 1}]

        dup_res = client.post(
            "/api/items",
            json={"url": item_res.json()["url"], "folder_id": ctx["private_folder"]["id"] if target_id == ctx["private_item"]["id"] else None},
            headers={"X-User-Id": ctx["owner_id"]},
        )
        assert dup_res.status_code == 201
        assert dup_res.json()["id"] != target_id
        assert dup_res.json()["deduplicated"] is False
        assert dup_res.json()["is_duplicate"] is True
        assert dup_res.json()["comment_count"] == 0

        orig_item_res = client.get(f"/api/items/{target_id}", headers={"X-User-Id": ctx["owner_id"]})
        assert orig_item_res.status_code == 200
        assert orig_item_res.json()["comment_count"] == 1
        assert orig_item_res.json()["reaction_summary"] == [{"emoji": "❤️", "count": 1}]

        # Clean up comment & reaction
        del_res = client.delete(
            f"/api/items/{target_id}/comments/{cid}",
            headers={"X-User-Id": ctx["owner_id"]},
        )
        assert del_res.status_code == 200
        client.post(
            f"/api/items/{target_id}/reactions/toggle",
            json={"emoji": "❤️"},
            headers={"X-User-Id": ctx["owner_id"]},
        )

    # Moving shared item back to private folder blocks former collaborator immediately
    update_item_for_user(
        shared_db,
        ctx["owner_id"],
        ctx["shared_item"]["id"],
        ItemUpdateRequest(folder_id=ctx["private_folder"]["id"]),
    )
    ed_after_move = client.get(
        f"/api/items/{ctx['shared_item']['id']}/engagement",
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert ed_after_move.status_code == 403
    ed_post_after_move = client.post(
        f"/api/items/{ctx['shared_item']['id']}/comments",
        json={"body": "should be 403"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert ed_post_after_move.status_code == 403
    ed_react_after_move = client.post(
        f"/api/items/{ctx['shared_item']['id']}/reactions/toggle",
        json={"emoji": "🔥"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert ed_react_after_move.status_code == 403


def test_reaction_per_user_cap_enforced(shared_db):
    ctx = _seed_shared_workspace(shared_db)
    client = TestClient(app)
    iid = ctx["shared_item"]["id"]
    emojis = ["❤️", "👍", "🔥", "😂", "👀", "🎉", "☕", "🧋", "🍜", "✈️"]
    for em in emojis:
        res = client.post(
            f"/api/items/{iid}/reactions/toggle",
            json={"emoji": em},
            headers={"X-User-Id": ctx["editor_id"]},
        )
        assert res.status_code == 200

    over_cap = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "🏖️"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert over_cap.status_code == 400


def test_schema_sql_parity_with_migrations_0012_and_0013():
    root = Path(__file__).resolve().parents[2]
    schema_sql = (root / "backend" / "Database" / "schema.sql").read_text(encoding="utf-8")
    mig_0012 = (root / "supabase" / "migrations" / "0012_shared_folder_comments_reactions.sql").read_text(
        encoding="utf-8"
    )
    mig_0013 = (root / "supabase" / "migrations" / "0013_universal_item_comments_reactions.sql").read_text(
        encoding="utf-8"
    )
    for token in (
        "public.item_comments",
        "public.item_reactions",
        "item_comments_insert",
        "item_reactions_insert",
        "replica identity full",
        "public.get_items_engagement_summary",
        "public.toggle_item_reaction_atomic",
    ):
        assert token in schema_sql
        assert token in mig_0012
    for token in (
        "i.folder_id is null and i.owner_id = (select auth.uid())",
        "private.can_access_folder(i.folder_id, 'viewer')",
        "private.can_access_folder(i.folder_id, 'editor')",
    ):
        assert token in schema_sql
        assert token in mig_0013


def test_comment_and_reaction_rate_limits_return_429(shared_db):
    ctx = _seed_shared_workspace(shared_db)
    client = TestClient(app)
    iid = ctx["shared_item"]["id"]

    for idx in range(30):
        res = client.post(
            f"/api/items/{iid}/comments",
            json={"body": f"คอมเมนต์ที่ {idx + 1}"},
            headers={"X-User-Id": ctx["editor_id"]},
        )
        assert res.status_code == 201

    limited_comment = client.post(
        f"/api/items/{iid}/comments",
        json={"body": "เกินโควต้า 30 ครั้งต่อนาที"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert limited_comment.status_code == 429
    assert "Retry-After" in limited_comment.headers

    for _ in range(60):
        res = client.post(
            f"/api/items/{iid}/reactions/toggle",
            json={"emoji": "❤️"},
            headers={"X-User-Id": ctx["editor_id"]},
        )
        assert res.status_code == 200

    limited_reaction = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "❤️"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert limited_reaction.status_code == 429
    assert "Retry-After" in limited_reaction.headers


def test_keycap_emoji_canonicalization(shared_db):
    ctx = _seed_shared_workspace(shared_db)
    client = TestClient(app)
    iid = ctx["shared_item"]["id"]

    assert normalize_and_validate_reaction_emoji("1\u20e3") == "1\ufe0f\u20e3"
    assert normalize_and_validate_reaction_emoji("1\ufe0f\u20e3") == "1\ufe0f\u20e3"
    assert normalize_and_validate_reaction_emoji("👍\ufe0f") == "👍"

    on_res = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "1\u20e3"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert on_res.status_code == 200
    assert on_res.json()["emoji"] == "1\ufe0f\u20e3"
    assert on_res.json()["active"] is True

    off_res = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "1\ufe0f\u20e3"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert off_res.status_code == 200
    assert off_res.json()["active"] is False
    assert off_res.json()["reactions"] == []


def test_engagement_returns_latest_500_comments_with_has_more_flag(shared_db):
    ctx = _seed_shared_workspace(shared_db)
    client = TestClient(app)
    iid = ctx["shared_item"]["id"]

    for i in range(505):
        shared_db.tables["item_comments"].append(
            {
                "id": f"c-{i:04d}",
                "item_id": iid,
                "user_id": ctx["editor_id"],
                "body": f"msg-{i}",
                "edited_at": None,
                "created_at": f"2026-12-10T00:{i // 60:02d}:{i % 60:02d}+00:00",
                "updated_at": f"2026-12-10T00:{i // 60:02d}:{i % 60:02d}+00:00",
            }
        )

    res = client.get(f"/api/items/{iid}/engagement", headers={"X-User-Id": ctx["viewer_id"]})
    assert res.status_code == 200
    data = res.json()
    assert data["has_more_comments"] is True
    assert data["comment_count"] == 505
    assert len(data["comments"]) == 500
    assert data["comments"][0]["body"] == "msg-5"
    assert data["comments"][-1]["body"] == "msg-504"


def test_delete_account_cleans_local_comments_and_reactions(shared_db):
    ctx = _seed_shared_workspace(shared_db)
    client = TestClient(app)
    iid = ctx["shared_item"]["id"]

    c_res = client.post(
        f"/api/items/{iid}/comments",
        json={"body": "comment from editor"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert c_res.status_code == 201
    r_res = client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "🔥"},
        headers={"X-User-Id": ctx["editor_id"]},
    )
    assert r_res.status_code == 200

    del_ed = client.delete("/api/auth/me", headers={"X-User-Id": ctx["editor_id"]})
    assert del_ed.status_code == 200
    assert not any(c["user_id"] == ctx["editor_id"] for c in shared_db.tables["item_comments"])
    assert not any(r["user_id"] == ctx["editor_id"] for r in shared_db.tables["item_reactions"])

    # Owner still has item; add owner comment & reaction, then delete owner account -> item rows gone too
    client.post(
        f"/api/items/{iid}/comments",
        json={"body": "comment from owner"},
        headers={"X-User-Id": ctx["owner_id"]},
    )
    client.post(
        f"/api/items/{iid}/reactions/toggle",
        json={"emoji": "👍"},
        headers={"X-User-Id": ctx["owner_id"]},
    )
    del_owner = client.delete("/api/auth/me", headers={"X-User-Id": ctx["owner_id"]})
    assert del_owner.status_code == 200
    assert not any(c["item_id"] == iid for c in shared_db.tables["item_comments"])
    assert not any(r["item_id"] == iid for r in shared_db.tables["item_reactions"])
