"""Runtime regression tests for Wave 1 security & lifecycle fixes (C1, H1, H2, H3)."""

from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import pytest

from Ai.mcp_server import (
    manage_account_data,
    set_authenticated_user_id,
    set_override_db,
)
from Ai.schemas import AISummaryOutput
from Database.client import set_override_supabase_client
from Database.local_db import LocalDevDatabase
from Database.repository import (
    accept_folder_invite,
    create_folder_for_user,
    create_folder_invite,
    create_or_bump_item,
    remove_folder_member,
)
from Database.schemas import FolderCreateRequest, InviteCreateRequest, ItemCreateRequest
from main import app


@pytest.fixture()
def wave1_db(monkeypatch):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ALLOW_DEV_AUTH_BYPASS", "true")
    db = LocalDevDatabase(persist_path=None)
    set_override_supabase_client(db)
    set_override_db(db)
    yield db
    set_override_supabase_client(None)
    set_override_db(None)


def _setup_shared_folder(db: LocalDevDatabase):
    owner_id = "usr-w1-owner"
    editor_id = "usr-w1-editor"
    viewer_id = "usr-w1-viewer"
    for uid, name in (
        (owner_id, "Owner"),
        (editor_id, "Editor"),
        (viewer_id, "Viewer"),
    ):
        db.tables["profiles"].append(
            {"id": uid, "email": f"{uid}@example.com", "display_name": name, "tier": "free"}
        )

    shared = create_folder_for_user(db, owner_id, FolderCreateRequest(name="Shared Trip"))
    private_folder = create_folder_for_user(db, owner_id, FolderCreateRequest(name="Owner Secret"))

    ed_inv = create_folder_invite(db, owner_id, shared["id"], InviteCreateRequest(role="editor"))
    accept_folder_invite(db, editor_id, ed_inv["token"])

    vw_inv = create_folder_invite(db, owner_id, shared["id"], InviteCreateRequest(role="viewer"))
    accept_folder_invite(db, viewer_id, vw_inv["token"])

    return owner_id, editor_id, viewer_id, shared["id"], private_folder["id"]


def test_c1_viewer_cannot_mutate_or_generate_ai_summary_but_can_read_existing_cache(wave1_db):
    owner_id, _editor_id, viewer_id, shared_id, _private_id = _setup_shared_folder(wave1_db)
    item = create_or_bump_item(
        wave1_db,
        owner_id,
        ItemCreateRequest(url="https://example.com/cafe-w1", title="Original Cafe", note="Owner note", folder_id=shared_id),
    )

    client = TestClient(app)
    viewer_hdr = {"X-User-Id": viewer_id}
    owner_hdr = {"X-User-Id": owner_id}

    # 1. Viewer cannot trigger fresh AI generation on unsummarized item (403)
    with patch("Ai.summarizer_service.extract_text_for_ai", new=AsyncMock(return_value="body")), patch(
        "Ai.summarizer_service.generate_structured_summary",
        new=AsyncMock(return_value=(AISummaryOutput(summary_th="hacked", suggested_tags=["t"], content_type="article"), "built-in")),
    ):
        res_cold = client.post("/api/ai/summarize", json={"item_id": item["id"]}, headers=viewer_hdr)
        assert res_cold.status_code == 403

        # 2. Owner summarizes legitimately (without overwriting note)
        res_owner = client.post(
            "/api/ai/summarize",
            json={"item_id": item["id"], "save_to_note": False},
            headers=owner_hdr,
        )
        assert res_owner.status_code == 200
        assert res_owner.json()["summary_th"] == "hacked"

        # 3. Viewer with default save_to_note=True gets 403, while save_to_note=False reads cached summary (200)
        res_default = client.post("/api/ai/summarize", json={"item_id": item["id"]}, headers=viewer_hdr)
        assert res_default.status_code == 403

        res_read = client.post(
            "/api/ai/summarize",
            json={"item_id": item["id"], "save_to_note": False},
            headers=viewer_hdr,
        )
        assert res_read.status_code == 200
        assert res_read.json()["cached_from_db"] is True

        res_force = client.post(
            "/api/ai/summarize",
            json={"item_id": item["id"], "force_refresh": True},
            headers=viewer_hdr,
        )
        assert res_force.status_code == 403

        res_note = client.post(
            "/api/ai/summarize",
            json={"item_id": item["id"], "save_to_note": True},
            headers=viewer_hdr,
        )
        assert res_note.status_code == 403

    row = wave1_db.table("items").select("*").eq("id", item["id"]).execute().data[0]
    assert row["note"] == "Owner note"


def test_h1_member_removal_private_move_and_owner_moderation_lifecycle(wave1_db):
    owner_id, editor_id, _viewer_id, shared_id, private_id = _setup_shared_folder(wave1_db)
    ed_item_1 = create_or_bump_item(
        wave1_db,
        editor_id,
        ItemCreateRequest(url="https://example.com/ed-1", title="Ed 1", folder_id=shared_id),
    )
    ed_item_2 = create_or_bump_item(
        wave1_db,
        editor_id,
        ItemCreateRequest(url="https://example.com/ed-2", title="Ed 2", folder_id=shared_id),
    )
    ed_item_3 = create_or_bump_item(
        wave1_db,
        editor_id,
        ItemCreateRequest(url="https://example.com/ed-3", title="Ed 3", folder_id=shared_id),
    )

    client = TestClient(app)
    owner_hdr = {"X-User-Id": owner_id}
    editor_hdr = {"X-User-Id": editor_id}

    # 1. Owner moves Editor's item into Owner's private folder -> Editor loses all access immediately
    move_res = client.patch(
        f"/api/items/{ed_item_1['id']}",
        json={"folder_id": private_id},
        headers=owner_hdr,
    )
    assert move_res.status_code == 200
    assert client.get(f"/api/items/{ed_item_1['id']}", headers=editor_hdr).status_code == 403
    assert client.patch(f"/api/items/{ed_item_1['id']}", json={"title": "Sneak"}, headers=editor_hdr).status_code == 403
    assert client.delete(f"/api/items/{ed_item_1['id']}", headers=editor_hdr).status_code == 403
    listed_ed = client.get("/api/items", headers=editor_hdr).json()["items"]
    assert all(it["id"] != ed_item_1["id"] for it in listed_ed)

    # 2. Folder Owner can delete/moderate Editor's item inside their shared folder
    del_res = client.delete(f"/api/items/{ed_item_2['id']}", headers=owner_hdr)
    assert del_res.status_code == 200
    assert client.get(f"/api/items/{ed_item_2['id']}", headers=owner_hdr).status_code == 404

    # 3. Removing Editor transfers their shared folder items to Owner and revokes access
    rem_res = remove_folder_member(wave1_db, owner_id, shared_id, editor_id)
    assert rem_res["removed"] is True
    assert client.get(f"/api/items/{ed_item_3['id']}", headers=editor_hdr).status_code == 403
    assert client.get(f"/api/items/{ed_item_3['id']}/engagement", headers=editor_hdr).status_code == 403
    assert client.get(f"/api/items/{ed_item_3['id']}", headers=owner_hdr).status_code == 200


def test_h2_mcp_feedback_accepts_ux_and_general(wave1_db):
    owner_id = "usr-w1-fb"
    wave1_db.tables["profiles"].append({"id": owner_id, "email": "fb@example.com", "display_name": "FB"})
    set_authenticated_user_id(owner_id)
    try:
        res_ux = manage_account_data(
            action="submit_feedback",
            feedback_category="ux",
            feedback_message="Button spacing feels tight on mobile.",
        )
        assert res_ux["success"] is True
        assert res_ux["feedback"]["category"] == "general"

        res_gen = manage_account_data(
            action="submit_feedback",
            feedback_category="general",
            feedback_message="General feedback check.",
        )
        assert res_gen["success"] is True
        assert res_gen["feedback"]["category"] == "general"
    finally:
        set_authenticated_user_id(None)


def test_h3_delete_account_handles_large_item_collection_via_chunks(wave1_db):
    user_id = "usr-w1-many"
    other_id = "usr-w1-keep"
    wave1_db.tables["profiles"].extend([{"id": user_id}, {"id": other_id}])
    folder = create_folder_for_user(wave1_db, user_id, FolderCreateRequest(name="Big Folder"))
    for idx in range(135):
        it = create_or_bump_item(
            wave1_db,
            user_id,
            ItemCreateRequest(url=f"https://example.com/bulk/{idx}", title=f"Bulk {idx}", folder_id=folder["id"]),
        )
        wave1_db.tables["reminders"].append(
            {"id": f"rem-{idx}", "item_id": it["id"], "user_id": user_id, "status": "pending"}
        )

    keep_it = create_or_bump_item(
        wave1_db,
        other_id,
        ItemCreateRequest(url="https://example.com/keep", title="Keep"),
    )

    client = TestClient(app)
    res = client.delete("/api/auth/me", headers={"X-User-Id": user_id})
    assert res.status_code == 200
    assert res.json()["deleted"] is True
    assert [r for r in wave1_db.tables["items"] if r["owner_id"] == user_id] == []
    assert [r for r in wave1_db.tables["reminders"] if r["user_id"] == user_id] == []
    assert [r for r in wave1_db.tables["items"] if r["id"] == keep_it["id"]]
