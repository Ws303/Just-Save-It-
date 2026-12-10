"""Live Supabase Cloud RLS & RPC verification for migrations 0010-0014.

Tests:
  - Group A (0010): Never-expiring invites, role join (editor/viewer), service-only RPC lock
  - Group B (0011): Folder pinning order, cross-folder keyset cursor isolation, service-only search RPC
  - Group C (0014): Strict items RLS matrix across Owner / Editor / Viewer / Outsider + Owner moderation
  - Group D (0012+0013): Universal comments & reactions RLS (Inbox, Private, Shared) + atomic RPCs
  - Group E (0014): Permission revocation lifecycle (moved-to-private & member removal)
  - Group F (0014): Atomic delete_user_account_data RPC & full ephemeral cleanup verification

Usage (from backend/):
  python scripts/verify_supabase_rls_0010_0014.py
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import sys
import uuid
from typing import Any, Callable

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

load_dotenv(dotenv_path=BACKEND_DIR / ".env", override=False)

from supabase import create_client  # noqa: E402
from Database.supabase_client import (  # noqa: E402
    get_supabase_anon_key,
    get_supabase_service_client,
    get_supabase_url,
    get_user_scoped_client,
    is_supabase_configured,
)


def _assert(condition: bool, label: str) -> None:
    if not condition:
        raise AssertionError(label)
    print(f"  [PASS] {label}")


def _assert_raises(fn: Callable[[], Any], label: str) -> None:
    try:
        fn()
    except Exception:
        print(f"  [PASS] {label}")
        return
    raise AssertionError(f"Expected failure but succeeded: {label}")


def _create_confirmed_test_user(
    service_client: Any,
    url: str,
    anon_key: str,
    role_label: str,
) -> tuple[str, str]:
    suffix = uuid.uuid4().hex[:10]
    email = f"rls-smoke-{role_label}-{suffix}@rls-test.justsaveit.app"
    password = f"RlsSmoke!{suffix}99"
    created = service_client.auth.admin.create_user(
        {
            "email": email,
            "password": password,
            "email_confirm": True,
            "user_metadata": {"display_name": f"Smoke {role_label.upper()}"},
        }
    )
    user_id = str(created.user.id)
    fresh_anon = create_client(url, anon_key)
    session_resp = fresh_anon.auth.sign_in_with_password({"email": email, "password": password})
    if not session_resp.session or not session_resp.session.access_token:
        raise RuntimeError(f"Could not obtain JWT access token for {role_label} test user.")
    return user_id, session_resp.session.access_token


def _insert_item(
    client: Any,
    owner_id: str,
    title: str,
    folder_id: str | None = None,
    *,
    is_pinned: bool = False,
    pinned_at: str | None = None,
    saved_at: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "owner_id": owner_id,
        "url": f"https://example.com/{uuid.uuid4().hex[:10]}",
        "title": title,
    }
    if folder_id is not None:
        payload["folder_id"] = folder_id
    if is_pinned:
        payload["is_pinned"] = True
    if pinned_at is not None:
        payload["pinned_at"] = pinned_at
    if saved_at is not None:
        payload["saved_at"] = saved_at
    res = client.table("items").insert(payload).execute()
    if not res.data:
        raise RuntimeError(f"Failed to insert test item: {title}")
    return res.data[0]


def _run_suite(service_client: Any, url: str, anon_key: str) -> None:
    user_ids: dict[str, str] = {}

    try:
        print("\n0. Creating 4 ephemeral confirmed test users (owner, editor, viewer, outsider)...")
        clients: dict[str, Any] = {}
        for role in ("owner", "editor", "viewer", "outsider"):
            uid, token = _create_confirmed_test_user(service_client, url, anon_key, role)
            user_ids[role] = uid
            clients[role] = get_user_scoped_client(token)
        _assert(len(user_ids) == 4, "Created 4 ephemeral test users with fresh JWTs")

        owner_id = user_ids["owner"]
        editor_id = user_ids["editor"]
        viewer_id = user_ids["viewer"]
        outsider_id = user_ids["outsider"]
        c_owner = clients["owner"]
        c_editor = clients["editor"]
        c_viewer = clients["viewer"]
        c_outsider = clients["outsider"]

        # Create shared & private folders owned by owner
        shared_folder = (
            c_owner.table("folders")
            .insert({"owner_id": owner_id, "name": f"Smoke Shared {uuid.uuid4().hex[:6]}", "is_shared": True})
            .execute()
            .data[0]
        )
        shared_folder_id = shared_folder["id"]

        private_folder = (
            c_owner.table("folders")
            .insert({"owner_id": owner_id, "name": f"Smoke Private {uuid.uuid4().hex[:6]}", "is_shared": False})
            .execute()
            .data[0]
        )
        private_folder_id = private_folder["id"]

        # ------------------------------------------------------------------
        # Group A — 0010 Never-Expiring Invites & Role Join
        # ------------------------------------------------------------------
        print("\n[Group A] 0010 Never-Expiring Invites & Role Join")
        ed_inv = (
            c_owner.table("folder_invites")
            .insert({"folder_id": shared_folder_id, "role": "editor", "created_by": owner_id, "expires_at": None})
            .execute()
            .data[0]
        )
        _assert(ed_inv["expires_at"] is None, "Owner inserts never-expiring editor invite (expires_at=None)")
        ed_token = ed_inv["token"]

        vw_inv = (
            c_owner.table("folder_invites")
            .insert({"folder_id": shared_folder_id, "role": "viewer", "created_by": owner_id, "expires_at": None})
            .execute()
            .data[0]
        )
        _assert(vw_inv["expires_at"] is None, "Owner inserts never-expiring viewer invite (expires_at=None)")
        vw_token = vw_inv["token"]

        acc_ed = c_editor.rpc("accept_invite", {"invite_token": ed_token}).execute().data
        _assert(isinstance(acc_ed, dict) and acc_ed.get("role") == "editor", "Editor accepted invite (role=editor)")

        acc_vw = c_viewer.rpc("accept_invite", {"invite_token": vw_token}).execute().data
        _assert(isinstance(acc_vw, dict) and acc_vw.get("role") == "viewer", "Viewer accepted invite (role=viewer)")

        _assert_raises(
            lambda: c_viewer.rpc("accept_invite_for_user", {"p_user_id": viewer_id, "invite_token": ed_token}).execute(),
            "Viewer blocked from calling accept_invite_for_user (service_role only)",
        )

        # ------------------------------------------------------------------
        # Group B — 0011 Folder Pinning & Keyset Cursor Isolation
        # ------------------------------------------------------------------
        print("\n[Group B] 0011 Folder Pinning & Keyset Cursor Isolation")
        now = datetime.now(timezone.utc)
        shared_item_old = _insert_item(
            c_owner,
            owner_id,
            "Shared Old Unpinned",
            folder_id=shared_folder_id,
            is_pinned=False,
            saved_at=(now - timedelta(minutes=10)).isoformat(),
        )
        shared_item_pinned = _insert_item(
            c_owner,
            owner_id,
            "Shared Pinned Item",
            folder_id=shared_folder_id,
            is_pinned=True,
            pinned_at=(now - timedelta(minutes=5)).isoformat(),
            saved_at=(now - timedelta(minutes=20)).isoformat(),
        )
        inbox_item = _insert_item(
            c_owner,
            owner_id,
            "Owner Inbox Item",
            folder_id=None,
            saved_at=(now - timedelta(minutes=2)).isoformat(),
        )
        private_item = _insert_item(
            c_owner,
            owner_id,
            "Owner Private Item",
            folder_id=private_folder_id,
            is_pinned=True,
            pinned_at=(now + timedelta(minutes=5)).isoformat(),
            saved_at=now.isoformat(),
        )

        shared_item_old_id = shared_item_old["id"]
        shared_item_pinned_id = shared_item_pinned["id"]
        inbox_item_id = inbox_item["id"]
        private_item_id = private_item["id"]

        listed = (
            service_client.rpc(
                "search_user_items_for_user",
                {"p_user_id": owner_id, "p_folder_id": shared_folder_id},
            )
            .execute()
            .data
            or []
        )
        listed_ids = [row["id"] for row in listed]
        _assert(
            len(listed_ids) >= 2 and listed_ids.index(shared_item_pinned_id) < listed_ids.index(shared_item_old_id),
            "search_user_items_for_user orders pinned item before newer unpinned item",
        )

        # Cross-folder cursor isolation: using private_item as cursor on shared_folder must NOT leak private_item
        # and must NOT read private_item.is_pinned=True (so shared_item_pinned is not returned below cursor).
        cursor_rows = (
            service_client.rpc(
                "search_user_items_for_user",
                {
                    "p_user_id": owner_id,
                    "p_folder_id": shared_folder_id,
                    "p_cursor_saved_at": private_item["saved_at"],
                    "p_cursor_id": private_item_id,
                },
            )
            .execute()
            .data
            or []
        )
        cursor_ids = [row["id"] for row in cursor_rows]
        _assert(
            private_item_id not in cursor_ids and shared_item_pinned_id not in cursor_ids,
            "Cross-folder keyset cursor isolated from foreign pinned item",
        )

        _assert_raises(
            lambda: c_viewer.rpc("search_user_items_for_user", {"p_user_id": owner_id}).execute(),
            "Viewer blocked from calling search_user_items_for_user (service_role only)",
        )

        # ------------------------------------------------------------------
        # Group C — 0014 Strict items RLS Matrix
        # ------------------------------------------------------------------
        print("\n[Group C] 0014 Strict items RLS Matrix")
        # 1) Owner Inbox item
        inbox_item_del = _insert_item(c_owner, owner_id, "Owner Inbox Deletable", folder_id=None)
        _assert(len(c_owner.table("items").select("id").eq("id", inbox_item_id).execute().data or []) == 1,
                "Inbox item: Owner SELECT == 1")
        _assert(len(c_owner.table("items").update({"title": "Owner Inbox Updated"}).eq("id", inbox_item_id).execute().data or []) == 1,
                "Inbox item: Owner UPDATE == 1")
        _assert(len(c_owner.table("items").delete().eq("id", inbox_item_del["id"]).execute().data or []) == 1,
                "Inbox item: Owner DELETE == 1")
        for role_name, client in (("Editor", c_editor), ("Viewer", c_viewer), ("Outsider", c_outsider)):
            _assert(len(client.table("items").select("id").eq("id", inbox_item_id).execute().data or []) == 0,
                    f"Inbox item: {role_name} SELECT == 0")
            _assert(len(client.table("items").update({"title": "X"}).eq("id", inbox_item_id).execute().data or []) == 0,
                    f"Inbox item: {role_name} UPDATE == 0")
            _assert(len(client.table("items").delete().eq("id", inbox_item_id).execute().data or []) == 0,
                    f"Inbox item: {role_name} DELETE == 0")

        # 2) Owner Private folder item
        private_item_del = _insert_item(c_owner, owner_id, "Owner Private Deletable", folder_id=private_folder_id)
        _assert(len(c_owner.table("items").select("id").eq("id", private_item_id).execute().data or []) == 1,
                "Private item: Owner SELECT == 1")
        _assert(len(c_owner.table("items").update({"title": "Owner Private Updated"}).eq("id", private_item_id).execute().data or []) == 1,
                "Private item: Owner UPDATE == 1")
        _assert(len(c_owner.table("items").delete().eq("id", private_item_del["id"]).execute().data or []) == 1,
                "Private item: Owner DELETE == 1")
        for role_name, uid, client in (
            ("Editor", editor_id, c_editor),
            ("Viewer", viewer_id, c_viewer),
            ("Outsider", outsider_id, c_outsider),
        ):
            _assert(len(client.table("items").select("id").eq("id", private_item_id).execute().data or []) == 0,
                    f"Private item: {role_name} SELECT == 0")
            _assert_raises(
                lambda c=client, u=uid: c.table("items").insert(
                    {"owner_id": u, "folder_id": private_folder_id, "url": f"https://example.com/{uuid.uuid4().hex[:8]}"}
                ).execute(),
                f"Private folder: {role_name} INSERT fails",
            )
            _assert(len(client.table("items").update({"title": "X"}).eq("id", private_item_id).execute().data or []) == 0,
                    f"Private item: {role_name} UPDATE == 0")
            _assert(len(client.table("items").delete().eq("id", private_item_id).execute().data or []) == 0,
                    f"Private item: {role_name} DELETE == 0")

        # 3) Shared folder: Owner's item
        owner_shared_del = _insert_item(c_owner, owner_id, "Owner Shared Deletable", folder_id=shared_folder_id)
        _assert(len(c_owner.table("items").delete().eq("id", owner_shared_del["id"]).execute().data or []) == 1,
                "Shared Owner item: Owner DELETE == 1")
        _assert(len(c_editor.table("items").select("id").eq("id", shared_item_old_id).execute().data or []) == 1,
                "Shared Owner item: Editor SELECT == 1")
        _assert(len(c_editor.table("items").update({"title": "Editor Edited Owner Item"}).eq("id", shared_item_old_id).execute().data or []) == 1,
                "Shared Owner item: Editor UPDATE title == 1")
        _assert_raises(
            lambda: c_editor.table("items").update({"folder_id": None}).eq("id", shared_item_old_id).execute(),
            "Shared Owner item: Editor move folder blocked by guard_item_ownership trigger",
        )
        _assert_raises(
            lambda: c_editor.table("items").update({"owner_id": editor_id}).eq("id", shared_item_old_id).execute(),
            "Shared Owner item: Editor change owner_id blocked by guard_item_ownership trigger",
        )
        _assert(len(c_editor.table("items").delete().eq("id", shared_item_old_id).execute().data or []) == 0,
                "Shared Owner item: Editor DELETE == 0")

        _assert(len(c_viewer.table("items").select("id").eq("id", shared_item_old_id).execute().data or []) == 1,
                "Shared Owner item: Viewer SELECT == 1")
        _assert_raises(
            lambda: c_viewer.table("items").insert(
                {"owner_id": viewer_id, "folder_id": shared_folder_id, "url": f"https://example.com/{uuid.uuid4().hex[:8]}"}
            ).execute(),
            "Shared folder: Viewer INSERT fails",
        )
        _assert(len(c_viewer.table("items").update({"title": "V"}).eq("id", shared_item_old_id).execute().data or []) == 0,
                "Shared Owner item: Viewer UPDATE == 0")
        _assert(len(c_viewer.table("items").delete().eq("id", shared_item_old_id).execute().data or []) == 0,
                "Shared Owner item: Viewer DELETE == 0")

        _assert(len(c_outsider.table("items").select("id").eq("id", shared_item_old_id).execute().data or []) == 0,
                "Shared Owner item: Outsider SELECT == 0")
        _assert_raises(
            lambda: c_outsider.table("items").insert(
                {"owner_id": outsider_id, "folder_id": shared_folder_id, "url": f"https://example.com/{uuid.uuid4().hex[:8]}"}
            ).execute(),
            "Shared folder: Outsider INSERT fails",
        )
        _assert(len(c_outsider.table("items").update({"title": "O"}).eq("id", shared_item_old_id).execute().data or []) == 0,
                "Shared Owner item: Outsider UPDATE == 0")
        _assert(len(c_outsider.table("items").delete().eq("id", shared_item_old_id).execute().data or []) == 0,
                "Shared Owner item: Outsider DELETE == 0")

        # 4) Shared folder: Editor's items
        ed_self_del = _insert_item(c_editor, editor_id, "Editor Self Deletable", folder_id=shared_folder_id)
        ed_owner_mod = _insert_item(c_editor, editor_id, "Editor Owner Mod", folder_id=shared_folder_id)
        ed_priv_move = _insert_item(c_editor, editor_id, "Editor Private Move", folder_id=shared_folder_id)
        ed_member_kick = _insert_item(c_editor, editor_id, "Editor Member Kick", folder_id=shared_folder_id)

        _assert(len(c_editor.table("items").select("id").eq("id", ed_self_del["id"]).execute().data or []) == 1,
                "Shared Editor item: Editor SELECT == 1")
        _assert(len(c_editor.table("items").update({"title": "Editor Updated Own"}).eq("id", ed_self_del["id"]).execute().data or []) == 1,
                "Shared Editor item: Editor UPDATE == 1")
        _assert(len(c_viewer.table("items").select("id").eq("id", ed_self_del["id"]).execute().data or []) == 1,
                "Shared Editor item: Viewer SELECT == 1")
        _assert(len(c_viewer.table("items").update({"title": "V"}).eq("id", ed_self_del["id"]).execute().data or []) == 0,
                "Shared Editor item: Viewer UPDATE == 0")
        _assert(len(c_viewer.table("items").delete().eq("id", ed_self_del["id"]).execute().data or []) == 0,
                "Shared Editor item: Viewer DELETE == 0")
        _assert(len(c_outsider.table("items").select("id").eq("id", ed_self_del["id"]).execute().data or []) == 0,
                "Shared Editor item: Outsider SELECT == 0")
        _assert(len(c_editor.table("items").delete().eq("id", ed_self_del["id"]).execute().data or []) == 1,
                "Shared Editor item: Editor DELETE own item == 1")

        _assert(len(c_owner.table("items").select("id").eq("id", ed_owner_mod["id"]).execute().data or []) == 1,
                "Shared Editor item: Owner SELECT == 1")
        _assert(len(c_owner.table("items").update({"title": "Owner Moderated Title"}).eq("id", ed_owner_mod["id"]).execute().data or []) == 1,
                "Shared Editor item: Owner UPDATE == 1")
        _assert(len(c_owner.table("items").delete().eq("id", ed_owner_mod["id"]).execute().data or []) == 1,
                "Shared Editor item: Owner DELETE (moderation 0014) == 1")

        # ------------------------------------------------------------------
        # Group D — 0012 + 0013 Universal Comments & Reactions + Atomic RPCs
        # ------------------------------------------------------------------
        print("\n[Group D] 0012 + 0013 Universal Comments & Reactions + Atomic RPCs")
        # 1) Inbox item engagement
        inb_c = c_owner.table("item_comments").insert({"item_id": inbox_item_id, "user_id": owner_id, "body": "Inbox comment"}).execute().data[0]
        _assert(len(c_owner.table("item_comments").select("id").eq("id", inb_c["id"]).execute().data or []) == 1,
                "Inbox comment: Owner INSERT & SELECT == 1 (0013)")
        _assert(len(c_owner.table("item_comments").update({"body": "Inbox edited"}).eq("id", inb_c["id"]).execute().data or []) == 1,
                "Inbox comment: Owner UPDATE == 1")
        inb_r = c_owner.table("item_reactions").insert({"item_id": inbox_item_id, "user_id": owner_id, "emoji": "❤️"}).execute().data[0]
        _assert(len(c_owner.table("item_reactions").select("id").eq("id", inb_r["id"]).execute().data or []) == 1,
                "Inbox reaction: Owner INSERT & SELECT == 1 (0013)")
        for role_name, uid, client in (
            ("Editor", editor_id, c_editor),
            ("Viewer", viewer_id, c_viewer),
            ("Outsider", outsider_id, c_outsider),
        ):
            _assert(len(client.table("item_comments").select("id").eq("item_id", inbox_item_id).execute().data or []) == 0,
                    f"Inbox comment: {role_name} SELECT == 0")
            _assert(len(client.table("item_reactions").select("id").eq("item_id", inbox_item_id).execute().data or []) == 0,
                    f"Inbox reaction: {role_name} SELECT == 0")
            _assert_raises(
                lambda c=client, u=uid: c.table("item_comments").insert({"item_id": inbox_item_id, "user_id": u, "body": "X"}).execute(),
                f"Inbox comment: {role_name} INSERT fails",
            )
            _assert_raises(
                lambda c=client, u=uid: c.table("item_reactions").insert({"item_id": inbox_item_id, "user_id": u, "emoji": "👍"}).execute(),
                f"Inbox reaction: {role_name} INSERT fails",
            )
        _assert(len(c_owner.table("item_comments").delete().eq("id", inb_c["id"]).execute().data or []) == 1,
                "Inbox comment: Owner DELETE == 1")
        _assert(len(c_owner.table("item_reactions").delete().eq("id", inb_r["id"]).execute().data or []) == 1,
                "Inbox reaction: Owner DELETE == 1")

        # 2) Private folder item engagement
        prv_c = c_owner.table("item_comments").insert({"item_id": private_item_id, "user_id": owner_id, "body": "Private comment"}).execute().data[0]
        _assert(len(c_owner.table("item_comments").select("id").eq("id", prv_c["id"]).execute().data or []) == 1,
                "Private comment: Owner INSERT & SELECT == 1")
        _assert(len(c_owner.table("item_comments").update({"body": "Private edited"}).eq("id", prv_c["id"]).execute().data or []) == 1,
                "Private comment: Owner UPDATE == 1")
        prv_r = c_owner.table("item_reactions").insert({"item_id": private_item_id, "user_id": owner_id, "emoji": "🔖"}).execute().data[0]
        _assert(len(c_owner.table("item_reactions").select("id").eq("id", prv_r["id"]).execute().data or []) == 1,
                "Private reaction: Owner INSERT & SELECT == 1")
        for role_name, uid, client in (
            ("Editor", editor_id, c_editor),
            ("Viewer", viewer_id, c_viewer),
            ("Outsider", outsider_id, c_outsider),
        ):
            _assert(len(client.table("item_comments").select("id").eq("item_id", private_item_id).execute().data or []) == 0,
                    f"Private comment: {role_name} SELECT == 0")
            _assert(len(client.table("item_reactions").select("id").eq("item_id", private_item_id).execute().data or []) == 0,
                    f"Private reaction: {role_name} SELECT == 0")
            _assert_raises(
                lambda c=client, u=uid: c.table("item_comments").insert({"item_id": private_item_id, "user_id": u, "body": "X"}).execute(),
                f"Private comment: {role_name} INSERT fails",
            )
            _assert_raises(
                lambda c=client, u=uid: c.table("item_reactions").insert({"item_id": private_item_id, "user_id": u, "emoji": "👍"}).execute(),
                f"Private reaction: {role_name} INSERT fails",
            )
        _assert(len(c_owner.table("item_comments").delete().eq("id", prv_c["id"]).execute().data or []) == 1,
                "Private comment: Owner DELETE == 1")
        _assert(len(c_owner.table("item_reactions").delete().eq("id", prv_r["id"]).execute().data or []) == 1,
                "Private reaction: Owner DELETE == 1")

        # 3) Shared folder item engagement
        own_c_keep = c_owner.table("item_comments").insert({"item_id": shared_item_old_id, "user_id": owner_id, "body": "Owner persistent comment"}).execute().data[0]
        own_c_del = c_owner.table("item_comments").insert({"item_id": shared_item_old_id, "user_id": owner_id, "body": "Owner temp"}).execute().data[0]
        _assert(len(c_owner.table("item_comments").update({"body": "Owner persistent edited"}).eq("id", own_c_keep["id"]).execute().data or []) == 1,
                "Shared comment: Owner UPDATE own == 1")
        _assert(len(c_owner.table("item_comments").delete().eq("id", own_c_del["id"]).execute().data or []) == 1,
                "Shared comment: Owner DELETE own == 1")
        own_r_keep = c_owner.table("item_reactions").insert({"item_id": shared_item_old_id, "user_id": owner_id, "emoji": "❤️"}).execute().data[0]
        own_r_del = c_owner.table("item_reactions").insert({"item_id": shared_item_old_id, "user_id": owner_id, "emoji": "👍"}).execute().data[0]
        _assert(len(c_owner.table("item_reactions").delete().eq("id", own_r_del["id"]).execute().data or []) == 1,
                "Shared reaction: Owner DELETE own == 1")

        ed_c_self = c_editor.table("item_comments").insert({"item_id": shared_item_old_id, "user_id": editor_id, "body": "Editor comment"}).execute().data[0]
        _assert(len(c_editor.table("item_comments").select("id").eq("item_id", shared_item_old_id).execute().data or []) == 2,
                "Shared comment: Editor SELECT == 2")
        _assert(len(c_editor.table("item_comments").update({"body": "Editor edited"}).eq("id", ed_c_self["id"]).execute().data or []) == 1,
                "Shared comment: Editor UPDATE own == 1")
        _assert(len(c_editor.table("item_comments").delete().eq("id", ed_c_self["id"]).execute().data or []) == 1,
                "Shared comment: Editor DELETE own == 1")

        ed_r_self = c_editor.table("item_reactions").insert({"item_id": shared_item_old_id, "user_id": editor_id, "emoji": "🎉"}).execute().data[0]
        _assert(len(c_editor.table("item_reactions").select("id").eq("item_id", shared_item_old_id).execute().data or []) == 2,
                "Shared reaction: Editor SELECT == 2")
        _assert(len(c_editor.table("item_reactions").delete().eq("id", ed_r_self["id"]).execute().data or []) == 1,
                "Shared reaction: Editor DELETE own == 1")

        _assert(len(c_editor.table("item_comments").update({"body": "Hijack"}).eq("id", own_c_keep["id"]).execute().data or []) == 0,
                "Shared comment: Editor UPDATE Owner's comment == 0")
        _assert(len(c_editor.table("item_comments").delete().eq("id", own_c_keep["id"]).execute().data or []) == 0,
                "Shared comment: Editor DELETE Owner's comment == 0")
        _assert_raises(
            lambda: c_editor.table("item_comments").insert({"item_id": shared_item_old_id, "user_id": owner_id, "body": "Spoof"}).execute(),
            "Shared comment: Editor spoof user_id=owner_id fails",
        )
        _assert_raises(
            lambda: c_editor.table("item_reactions").insert({"item_id": shared_item_old_id, "user_id": owner_id, "emoji": "😈"}).execute(),
            "Shared reaction: Editor spoof user_id=owner_id fails",
        )

        # Owner moderation of Editor's comment
        ed_c_mod = c_editor.table("item_comments").insert({"item_id": shared_item_old_id, "user_id": editor_id, "body": "Moderate me"}).execute().data[0]
        _assert(len(c_owner.table("item_comments").delete().eq("id", ed_c_mod["id"]).execute().data or []) == 1,
                "Shared comment: Owner DELETE Editor's comment (moderation) == 1")

        # Viewer read-only enforcement
        _assert(len(c_viewer.table("item_comments").select("id").eq("item_id", shared_item_old_id).execute().data or []) == 1,
                "Shared comment: Viewer SELECT == 1")
        _assert(len(c_viewer.table("item_reactions").select("id").eq("item_id", shared_item_old_id).execute().data or []) == 1,
                "Shared reaction: Viewer SELECT == 1")
        _assert_raises(
            lambda: c_viewer.table("item_comments").insert({"item_id": shared_item_old_id, "user_id": viewer_id, "body": "V"}).execute(),
            "Shared comment: Viewer INSERT fails",
        )
        _assert(len(c_viewer.table("item_comments").update({"body": "V"}).eq("id", own_c_keep["id"]).execute().data or []) == 0,
                "Shared comment: Viewer UPDATE == 0")
        _assert(len(c_viewer.table("item_comments").delete().eq("id", own_c_keep["id"]).execute().data or []) == 0,
                "Shared comment: Viewer DELETE == 0")
        _assert_raises(
            lambda: c_viewer.table("item_reactions").insert({"item_id": shared_item_old_id, "user_id": viewer_id, "emoji": "👍"}).execute(),
            "Shared reaction: Viewer INSERT fails",
        )
        _assert(len(c_viewer.table("item_reactions").delete().eq("id", own_r_keep["id"]).execute().data or []) == 0,
                "Shared reaction: Viewer DELETE == 0")

        # Outsider blocked completely
        _assert(len(c_outsider.table("item_comments").select("id").eq("item_id", shared_item_old_id).execute().data or []) == 0,
                "Shared comment: Outsider SELECT == 0")
        _assert(len(c_outsider.table("item_reactions").select("id").eq("item_id", shared_item_old_id).execute().data or []) == 0,
                "Shared reaction: Outsider SELECT == 0")
        _assert_raises(
            lambda: c_outsider.table("item_comments").insert({"item_id": shared_item_old_id, "user_id": outsider_id, "body": "O"}).execute(),
            "Shared comment: Outsider INSERT fails",
        )
        _assert_raises(
            lambda: c_outsider.table("item_reactions").insert({"item_id": shared_item_old_id, "user_id": outsider_id, "emoji": "👍"}).execute(),
            "Shared reaction: Outsider INSERT fails",
        )

        # 4) Atomic Engagement RPCs (0012)
        t1 = service_client.rpc(
            "toggle_item_reaction_atomic",
            {"p_item_id": shared_item_old_id, "p_user_id": editor_id, "p_emoji": "🔥"},
        ).execute().data
        _assert(isinstance(t1, dict) and t1.get("active") is True, "toggle_item_reaction_atomic (1st) -> active=True")
        t2 = service_client.rpc(
            "toggle_item_reaction_atomic",
            {"p_item_id": shared_item_old_id, "p_user_id": editor_id, "p_emoji": "🔥"},
        ).execute().data
        _assert(isinstance(t2, dict) and t2.get("active") is False, "toggle_item_reaction_atomic (2nd) -> active=False")

        summary = (
            service_client.rpc("get_items_engagement_summary", {"p_item_ids": [shared_item_old_id]})
            .execute()
            .data
            or []
        )
        _assert(
            len(summary) == 1
            and summary[0].get("comment_count") == 1
            and summary[0].get("reaction_summary") == [{"emoji": "❤️", "count": 1}],
            "get_items_engagement_summary returns exact comment_count=1 and reaction_summary",
        )
        for role_name, uid, client in (
            ("Owner", owner_id, c_owner),
            ("Editor", editor_id, c_editor),
            ("Viewer", viewer_id, c_viewer),
        ):
            _assert_raises(
                lambda c=client, u=uid: c.rpc(
                    "toggle_item_reaction_atomic",
                    {"p_item_id": shared_item_old_id, "p_user_id": u, "p_emoji": "🔥"},
                ).execute(),
                f"{role_name} blocked from toggle_item_reaction_atomic (service_role only)",
            )
            _assert_raises(
                lambda c=client: c.rpc("get_items_engagement_summary", {"p_item_ids": [shared_item_old_id]}).execute(),
                f"{role_name} blocked from get_items_engagement_summary (service_role only)",
            )

        # ------------------------------------------------------------------
        # Group E — 0014 Permission Revocation Lifecycle
        # ------------------------------------------------------------------
        print("\n[Group E] 0014 Permission Revocation Lifecycle")
        ed_priv_move_id = ed_priv_move["id"]
        c_editor.table("item_comments").insert({"item_id": ed_priv_move_id, "user_id": editor_id, "body": "Before move"}).execute()
        c_editor.table("item_reactions").insert({"item_id": ed_priv_move_id, "user_id": editor_id, "emoji": "🔥"}).execute()

        # Simulate backend move to owner's private folder while intentionally keeping owner_id=editor_id
        service_client.table("items").update({"folder_id": private_folder_id}).eq("id", ed_priv_move_id).execute()

        _assert(len(c_editor.table("items").select("id").eq("id", ed_priv_move_id).execute().data or []) == 0,
                "Private-move revocation: Editor items SELECT == 0")
        _assert(len(c_editor.table("items").update({"title": "Leak"}).eq("id", ed_priv_move_id).execute().data or []) == 0,
                "Private-move revocation: Editor items UPDATE == 0")
        _assert(len(c_editor.table("items").delete().eq("id", ed_priv_move_id).execute().data or []) == 0,
                "Private-move revocation: Editor items DELETE == 0")
        _assert(len(c_editor.table("item_comments").select("id").eq("item_id", ed_priv_move_id).execute().data or []) == 0,
                "Private-move revocation: Editor item_comments SELECT == 0")
        _assert_raises(
            lambda: c_editor.table("item_comments").insert({"item_id": ed_priv_move_id, "user_id": editor_id, "body": "After"}).execute(),
            "Private-move revocation: Editor item_comments INSERT fails",
        )
        _assert(len(c_editor.table("item_reactions").select("id").eq("item_id", ed_priv_move_id).execute().data or []) == 0,
                "Private-move revocation: Editor item_reactions SELECT == 0")
        _assert_raises(
            lambda: c_editor.table("item_reactions").insert({"item_id": ed_priv_move_id, "user_id": editor_id, "emoji": "👍"}).execute(),
            "Private-move revocation: Editor item_reactions INSERT fails",
        )
        ed_search_after_move = service_client.rpc("search_user_items_for_user", {"p_user_id": editor_id}).execute().data or []
        _assert(ed_priv_move_id not in {r["id"] for r in ed_search_after_move},
                "Private-move revocation: search_user_items_for_user excludes moved item for Editor")
        _assert(len(c_owner.table("items").select("id").eq("id", ed_priv_move_id).execute().data or []) == 1,
                "Private-move revocation: Owner still SELECTs moved item == 1")

        # 2) Owner removes Editor & Viewer from folder_members
        ed_kick_id = ed_member_kick["id"]
        c_editor.table("item_comments").insert({"item_id": ed_kick_id, "user_id": editor_id, "body": "Before kick"}).execute()
        c_editor.table("item_reactions").insert({"item_id": ed_kick_id, "user_id": editor_id, "emoji": "✨"}).execute()

        c_owner.table("folder_members").delete().eq("folder_id", shared_folder_id).eq("user_id", editor_id).execute()
        c_owner.table("folder_members").delete().eq("folder_id", shared_folder_id).eq("user_id", viewer_id).execute()

        _assert(len(c_editor.table("items").select("id").eq("id", ed_kick_id).execute().data or []) == 0,
                "Member-kick revocation: Editor items SELECT == 0")
        _assert(len(c_editor.table("items").update({"title": "Kick"}).eq("id", ed_kick_id).execute().data or []) == 0,
                "Member-kick revocation: Editor items UPDATE == 0")
        _assert(len(c_editor.table("items").delete().eq("id", ed_kick_id).execute().data or []) == 0,
                "Member-kick revocation: Editor items DELETE == 0")
        _assert(len(c_editor.table("item_comments").select("id").eq("item_id", ed_kick_id).execute().data or []) == 0,
                "Member-kick revocation: Editor item_comments SELECT == 0")
        _assert_raises(
            lambda: c_editor.table("item_comments").insert({"item_id": ed_kick_id, "user_id": editor_id, "body": "After"}).execute(),
            "Member-kick revocation: Editor item_comments INSERT fails",
        )
        _assert(len(c_editor.table("item_reactions").select("id").eq("item_id", ed_kick_id).execute().data or []) == 0,
                "Member-kick revocation: Editor item_reactions SELECT == 0")
        _assert_raises(
            lambda: c_editor.table("item_reactions").insert({"item_id": ed_kick_id, "user_id": editor_id, "emoji": "👍"}).execute(),
            "Member-kick revocation: Editor item_reactions INSERT fails",
        )
        ed_search_after_kick = service_client.rpc("search_user_items_for_user", {"p_user_id": editor_id}).execute().data or []
        _assert(ed_kick_id not in {r["id"] for r in ed_search_after_kick},
                "Member-kick revocation: search_user_items_for_user excludes kicked folder item for Editor")

        _assert(len(c_viewer.table("items").select("id").eq("folder_id", shared_folder_id).execute().data or []) == 0,
                "Member-kick revocation: Viewer items SELECT == 0")
        _assert(len(c_viewer.table("item_comments").select("id").eq("item_id", shared_item_old_id).execute().data or []) == 0,
                "Member-kick revocation: Viewer item_comments SELECT == 0")
        _assert(len(c_viewer.table("item_reactions").select("id").eq("item_id", shared_item_old_id).execute().data or []) == 0,
                "Member-kick revocation: Viewer item_reactions SELECT == 0")
        vw_search_after_kick = service_client.rpc("search_user_items_for_user", {"p_user_id": viewer_id}).execute().data or []
        _assert(
            shared_item_old_id not in {r["id"] for r in vw_search_after_kick}
            and ed_kick_id not in {r["id"] for r in vw_search_after_kick},
            "Member-kick revocation: search_user_items_for_user excludes shared folder items for Viewer",
        )
        _assert(len(c_owner.table("items").select("id").eq("id", ed_kick_id).execute().data or []) == 1,
                "Member-kick revocation: Owner still SELECTs kicked Editor's shared item == 1")

        # ------------------------------------------------------------------
        # Group F — 0014 Atomic delete_user_account_data RPC & Cleanup
        # ------------------------------------------------------------------
        print("\n[Group F] 0014 Atomic delete_user_account_data RPC")
        _assert_raises(
            lambda: c_outsider.rpc("delete_user_account_data", {"p_user_id": outsider_id}).execute(),
            "Outsider blocked from calling delete_user_account_data (service_role only)",
        )

        c_outsider.table("folders").insert({"owner_id": outsider_id, "name": "Outsider Temp Folder"}).execute()
        out_item = _insert_item(c_outsider, outsider_id, "Outsider Inbox Item", folder_id=None)
        c_outsider.table("item_comments").insert({"item_id": out_item["id"], "user_id": outsider_id, "body": "Out comment"}).execute()
        c_outsider.table("item_reactions").insert({"item_id": out_item["id"], "user_id": outsider_id, "emoji": "👋"}).execute()

        del_res = service_client.rpc("delete_user_account_data", {"p_user_id": outsider_id}).execute().data
        _assert(del_res is True, "service_client.rpc('delete_user_account_data') returned True")

        for tbl, col in (
            ("profiles", "id"),
            ("folders", "owner_id"),
            ("items", "owner_id"),
            ("item_comments", "user_id"),
            ("item_reactions", "user_id"),
        ):
            rem = service_client.table(tbl).select("id").eq(col, outsider_id).execute().data or []
            _assert(len(rem) == 0, f"Outsider {tbl} rows == 0 after delete_user_account_data")

        _assert(len(c_owner.table("items").select("id").eq("id", shared_item_old_id).execute().data or []) == 1,
                "Owner data remains intact after Outsider account deletion")

    finally:
        print("\n[Cleanup] Deleting all 4 ephemeral test users and verifying 0 leftover rows...")
        cleanup_errors: list[str] = []
        for role, uid in user_ids.items():
            try:
                service_client.rpc("delete_user_account_data", {"p_user_id": uid}).execute()
            except Exception as exc:
                cleanup_errors.append(f"{role} data cleanup failed: {exc}")
            try:
                service_client.auth.admin.delete_user(uid)
            except Exception as exc:
                cleanup_errors.append(f"{role} auth.admin.delete_user failed: {exc}")

        if user_ids:
            uid_list = list(user_ids.values())
            for tbl, col in (
                ("profiles", "id"),
                ("folders", "owner_id"),
                ("items", "owner_id"),
                ("item_comments", "user_id"),
                ("item_reactions", "user_id"),
            ):
                leftover = service_client.table(tbl).select("id").in_(col, uid_list).execute().data or []
                if leftover:
                    cleanup_errors.append(f"Leftover {len(leftover)} row(s) in {tbl}")

        if cleanup_errors:
            raise RuntimeError("Cleanup errors: " + "; ".join(cleanup_errors))
        print("  [PASS] All 4 ephemeral test users cleaned up")


def main() -> int:
    if not is_supabase_configured():
        print("[ERROR] Supabase credentials are not configured in backend/.env.", file=sys.stderr)
        return 1

    url = get_supabase_url()
    anon_key = get_supabase_anon_key()
    service_role_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not service_role_key or service_role_key.startswith("your_supabase_"):
        print("[ERROR] SUPABASE_SERVICE_ROLE_KEY is required.", file=sys.stderr)
        return 1

    service_client = get_supabase_service_client()
    try:
        _run_suite(service_client, url, anon_key)
    except Exception as exc:
        print(f"\n[FAIL] Live RLS 0010-0014 verification failed: {exc}", file=sys.stderr)
        return 1

    print("\nALL LIVE RLS 0010-0014 SMOKE TESTS PASSED (Groups A-F + Clean Teardown)!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
