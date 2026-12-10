"""Runtime regression tests for Wave 3 backend & companion hygiene fixes (M1, M2, M3)."""

from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import httpx
import pytest

from Ai.mcp_server import (
    MCPAuthMiddleware,
    set_override_db,
)
from Ai.router import ai_summarize_rate_limiter, ai_test_rate_limiter
from Ai.schemas import AISummaryOutput
from Database.client import set_override_supabase_client
from Database.local_db import LocalDevDatabase
from Database.repository import (
    accept_folder_invite,
    create_folder_for_user,
    create_folder_invite,
    create_or_bump_item,
    delete_folder_for_user,
)
from Database.router import export_rate_limiter, invite_rate_limiter
from Database.schemas import FolderCreateRequest, InviteCreateRequest, ItemCreateRequest
from Database.text_hygiene import compute_url_hash
from main import app


@pytest.fixture()
def wave3_db(monkeypatch):
    monkeypatch.setenv("ENV", "development")
    monkeypatch.setenv("ALLOW_DEV_AUTH_BYPASS", "true")
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-wave3")
    db = LocalDevDatabase(persist_path=None)
    set_override_supabase_client(db)
    set_override_db(db)
    yield db
    for lim in (ai_summarize_rate_limiter, ai_test_rate_limiter, invite_rate_limiter, export_rate_limiter):
        lim.reset()
    set_override_supabase_client(None)
    set_override_db(None)


def test_m1_rate_limiters_enforce_429_cleanly(wave3_db):
    client = TestClient(app)
    hdr = {"X-User-Id": "usr-m1-rl"}

    # 1. /api/ai/test limited to 20/min
    for _ in range(20):
        res = client.post("/api/ai/test", json={}, headers=hdr)
        assert res.status_code == 200
    assert client.post("/api/ai/test", json={}, headers=hdr).status_code == 429

    # 2. /api/export limited to 10/min
    for _ in range(10):
        res = client.get("/api/export", headers=hdr)
        assert res.status_code == 200
    assert client.get("/api/export", headers=hdr).status_code == 429

    # 3. Invite creation limited to 10/min
    folder = create_folder_for_user(wave3_db, "usr-m1-rl", FolderCreateRequest(name="RL Folder"))
    for _ in range(10):
        res = client.post(
            f"/api/folders/{folder['id']}/invites",
            json={"role": "viewer"},
            headers=hdr,
        )
        assert res.status_code == 201
    assert (
        client.post(
            f"/api/folders/{folder['id']}/invites",
            json={"role": "viewer"},
            headers=hdr,
        ).status_code
        == 429
    )


def test_m2_refresh_preview_preserve_title_contract(wave3_db, monkeypatch):
    owner_id = "usr-m2-owner"
    item = create_or_bump_item(
        wave3_db,
        owner_id,
        ItemCreateRequest(url="https://article.example.com/custom-title", title="My Custom Bookmark"),
    )

    fake_html = "<html><head><title>Upstream Site Title</title><meta name='description' content='Fresh desc'></head></html>"

    async def _fake_stream_fetch(url: str, **_kwargs):
        return 200, "text/html; charset=utf-8", fake_html.encode("utf-8"), url

    monkeypatch.setattr("Unfurl.extractors.stream_fetch_limited", _fake_stream_fetch)
    monkeypatch.setattr("Unfurl.service.validate_safe_url", lambda url, **_k: url)
    monkeypatch.setattr("Unfurl.extractors.validate_safe_url", lambda url, **_k: url)
    monkeypatch.setattr("Unfurl.security.validate_safe_url", lambda url, **_k: url)
    monkeypatch.setattr("Ai.content_extractor.validate_safe_url", lambda url, **_k: url)
    client = TestClient(app)

    # Background auto-enrich passes preserve_title=true -> custom user title preserved, description refreshed
    res_preserve = client.post(
        f"/api/items/{item['id']}/refresh-preview?preserve_title=true",
        headers={"X-User-Id": owner_id},
    )
    assert res_preserve.status_code == 200
    assert res_preserve.json()["item"]["title"] == "My Custom Bookmark"
    assert res_preserve.json()["item"]["description"] == "Fresh desc"

    # Explicit user refresh passes default preserve_title=false -> upstream title applied
    res_force = client.post(
        f"/api/items/{item['id']}/refresh-preview",
        headers={"X-User-Id": owner_id},
    )
    assert res_force.status_code == 200
    assert res_force.json()["item"]["title"] == "Upstream Site Title"


def test_m3_backend_hygiene_invariants(wave3_db):
    owner_id = "usr-m3-owner"
    collab_id = "usr-m3-collab"
    client = TestClient(app)
    owner_hdr = {"X-User-Id": owner_id}

    # 1. list_tokens supports ?active_only=true while preserving default ?revoked_at visibility
    created = client.post("/api/auth/tokens", json={"name": "Wave3 Token"}, headers=owner_hdr).json()
    client.delete(f"/api/auth/tokens/{created['id']}", headers=owner_hdr)

    default_tokens = client.get("/api/auth/tokens", headers=owner_hdr).json()["tokens"]
    assert any(t["id"] == created["id"] and t.get("revoked_at") is not None for t in default_tokens)

    active_tokens = client.get("/api/auth/tokens?active_only=true", headers=owner_hdr).json()["tokens"]
    assert all(t["id"] != created["id"] for t in active_tokens)

    # 2. MCPAuthMiddleware rejects query ?token= when no Authorization/X-API-Token header is set
    active_tok = client.post("/api/auth/tokens", json={"name": "Header Only"}, headers=owner_hdr).json()["token"]
    res_q = client.get(f"/mcp/sse?token={active_tok}")
    assert res_q.status_code == 401
    assert "Authorization" in res_q.text

    # 3. delete_folder_for_user detaches items, clears pins, and cleans up members/invites in LocalDev
    folder = create_folder_for_user(wave3_db, owner_id, FolderCreateRequest(name="Temp Shared"))
    inv = create_folder_invite(wave3_db, owner_id, folder["id"], InviteCreateRequest(role="editor"))
    accept_folder_invite(wave3_db, collab_id, inv["token"])
    pinned_item = create_or_bump_item(
        wave3_db,
        owner_id,
        ItemCreateRequest(
            url="https://example.com/pinned-in-temp",
            title="Pinned Item",
            folder_id=folder["id"],
            is_pinned=True,
        ),
    )
    assert pinned_item["is_pinned"] is True

    delete_folder_for_user(wave3_db, owner_id, folder["id"])
    refetched = wave3_db.table("items").select("*").eq("id", pinned_item["id"]).execute().data[0]
    assert refetched["folder_id"] is None
    assert refetched["is_pinned"] is False
    assert refetched["pinned_at"] is None
    assert wave3_db.table("folder_members").select("*").eq("folder_id", folder["id"]).execute().data == []
    assert wave3_db.table("folder_invites").select("*").eq("folder_id", folder["id"]).execute().data == []

    # 4. local_db descending sort keeps None values LAST (NULLS LAST)
    unpinned_item = create_or_bump_item(
        wave3_db,
        owner_id,
        ItemCreateRequest(url="https://example.com/unpinned", title="Unpinned", is_pinned=False),
    )
    kept_pin_folder = create_folder_for_user(wave3_db, owner_id, FolderCreateRequest(name="Keep Pin"))
    still_pinned = create_or_bump_item(
        wave3_db,
        owner_id,
        ItemCreateRequest(
            url="https://example.com/still-pinned",
            title="Still Pinned",
            folder_id=kept_pin_folder["id"],
            is_pinned=True,
        ),
    )
    ordered = (
        wave3_db.table("items")
        .select("*")
        .eq("owner_id", owner_id)
        .order("pinned_at", desc=True)
        .execute()
        .data
    )
    assert ordered[0]["id"] == still_pinned["id"]
    assert ordered[-1]["pinned_at"] is None
    assert any(r["id"] == unpinned_item["id"] for r in ordered[1:])

    # 5. summarizer_service cross-item hash cache filters by language and skips BYOK tier
    shared_url = "https://example.com/bilingual-cache-post"
    donor = create_or_bump_item(
        wave3_db,
        "usr-donor",
        ItemCreateRequest(url=shared_url, title="Donor"),
    )
    wave3_db.table("items").update(
        {"ai_summary": "• สรุปไทยจาก donor", "ai_summary_language": "th"}
    ).eq("id", donor["id"]).execute()

    target = create_or_bump_item(
        wave3_db,
        owner_id,
        ItemCreateRequest(url=shared_url, title="Target"),
    )

    # Requesting English on Built-in must NOT hit Thai cache
    with patch("Ai.summarizer_service.extract_text_for_ai", new=AsyncMock(return_value="body")), patch(
        "Ai.summarizer_service.generate_structured_summary",
        new=AsyncMock(
            return_value=(
                AISummaryOutput(summary_th="• Fresh EN summary", suggested_tags=["en"], content_type="article"),
                "built-in",
            )
        ),
    ):
        res_en = client.post(
            "/api/ai/summarize",
            json={"item_id": target["id"], "summary_language": "en", "save_to_note": False},
            headers=owner_hdr,
        )
        assert res_en.status_code == 200
        assert res_en.json()["cached_from_db"] is False
        assert res_en.json()["summary_th"] == "• Fresh EN summary"

    # Requesting BYOK on fresh item must skip shared Built-in cache
    target2 = create_or_bump_item(
        wave3_db,
        owner_id,
        ItemCreateRequest(url=f"{shared_url}?v=2", title="Target 2"),
    )
    wave3_db.table("items").update(
        {"url_hash": compute_url_hash(shared_url)}
    ).eq("id", target2["id"]).execute()
    with patch("Ai.summarizer_service.extract_text_for_ai", new=AsyncMock(return_value="body")), patch(
        "Ai.summarizer_service.generate_structured_summary",
        new=AsyncMock(
            return_value=(
                AISummaryOutput(summary_th="• Private BYOK", suggested_tags=["byok"], content_type="article"),
                "byok:openai",
            )
        ),
    ):
        res_byok = client.post(
            "/api/ai/summarize",
            json={"item_id": target2["id"], "summary_language": "th", "save_to_note": False},
            headers={**owner_hdr, "X-AI-Provider": "byok", "X-AI-Key": "sk-test-byok-only"},
        )
        assert res_byok.status_code == 200
        assert res_byok.json()["cached_from_db"] is False
        assert res_byok.json()["summary_th"] == "• Private BYOK"
