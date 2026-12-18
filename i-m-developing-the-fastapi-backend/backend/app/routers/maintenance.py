import uuid
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.database.connection import get_db
from app.dependencies.authentication import CurrentUser, get_current_user, require_roles

router = APIRouter(tags=["Maintenance & Storage"])
BUCKET = "maintenance-images"


def upload_to_storage(folder: str, file: UploadFile | None) -> str | None:
    if not file or not file.filename:
        return None
    settings = get_settings()
    if not settings.supabase_url or not settings.supabase_secret_key:
        raise HTTPException(500, "SUPABASE_URL or SUPABASE_SECRET_KEY is missing in .env")
    ext = Path(file.filename).suffix.lower() or ".jpg"
    object_path = f"{folder}/{uuid.uuid4().hex}{ext}"
    base = settings.supabase_url.rstrip("/")
    content = file.file.read()
    resp = httpx.post(
        f"{base}/storage/v1/object/{BUCKET}/{object_path}",
        headers={
            "apikey": settings.supabase_secret_key,
            "Authorization": f"Bearer {settings.supabase_secret_key}",
            "Content-Type": file.content_type or "image/jpeg",
            "x-upsert": "true",
        },
        content=content,
        timeout=25.0,
    )
    if resp.status_code >= 400:
        raise HTTPException(500, f"Storage upload failed: {resp.text}")
    return f"{base}/storage/v1/object/public/{BUCKET}/{object_path}"


def present_issue(db: Session, row: dict) -> dict:
    updates = db.execute(
        text("SELECT text, created_at FROM issue_updates WHERE issue_id = :id ORDER BY created_at ASC"),
        {"id": row["issue_id"]},
    ).mappings().all()
    upd_list = [{"at": u["created_at"].isoformat(), "text": u["text"]} for u in updates]
    return {
        "id": row["issue_code"],
        "building": row["building_code"],
        "floor": row["floor_no"],
        "locationType": row["location_type"],
        "roomCode": row["room_id"],
        "locationKey": row["location_key"],
        "locationLabel": row["location"],
        "category": row["category"],
        "description": row["description"],
        "priority": row["priority"],
        "status": row["status"],
        "statusMessage": row["status_message"],
        "reporterId": row["reported_by"],
        "reporterName": row["reporter_name"],
        "reporterRole": row["reporter_role"],
        "reporterContact": row["reporter_contact"],
        "image": row["before_image_url"],
        "completionImage": row["after_image_url"],
        "requiredSkills": row["required_skills"] or [],
        "claimedBy": row["claimed_by"],
        "claimedByName": row["claimed_by_name"],
        "claimedAt": row["claimed_at"].isoformat() if row["claimed_at"] else None,
        "startedAt": row["started_at"].isoformat() if row["started_at"] else None,
        "finishedAt": row["finished_at"].isoformat() if row["finished_at"] else None,
        "workNote": row["work_note"] or "",
        "adminCleared": bool(row["admin_cleared"]),
        "roomBlocked": bool(row["room_blocked"]),
        "createdAt": row["created_at"].isoformat() if row["created_at"] else None,
        "updates": upd_list,
        "latestUpdate": upd_list[-1] if upd_list else None,
    }


@router.get("/maintenance/issues")
def list_issues(
    reporterId: str | None = None,
    priority: str | None = None,
    category: str | None = None,
    building: str | None = None,
    floor: int | None = None,
    status: str | None = None,
    active: bool | None = None,
    db: Session = Depends(get_db),
    _: CurrentUser = Depends(get_current_user),
):
    clauses, params = [], {}
    if reporterId:
        clauses.append("reported_by = :reporterId")
        params["reporterId"] = reporterId
    if priority:
        clauses.append("priority = :priority")
        params["priority"] = priority
    if category:
        clauses.append("category = :category")
        params["category"] = category
    if building:
        clauses.append("building_code = :building")
        params["building"] = building
    if floor is not None:
        clauses.append("floor_no = :floor")
        params["floor"] = floor
    if status:
        clauses.append("status = :status")
        params["status"] = status
    if active:
        clauses.append("status != 'Finished'")
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    rows = db.execute(
        text(f"SELECT * FROM maintenance_issues {where} ORDER BY created_at DESC"),
        params,
    ).mappings().all()
    return [present_issue(db, dict(r)) for r in rows]


@router.post("/maintenance/issues", status_code=201)
def create_issue(
    building: str = Form(...),
    floor: int = Form(...),
    locationType: str = Form(...),
    roomCode: str | None = Form(default=None),
    category: str = Form(...),
    description: str = Form(...),
    priority: str = Form(default="Medium"),
    image: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles("student", "teacher", "admin")),
):
    if len(description.strip()) < 10:
        raise HTTPException(422, "Please describe the problem in at least 10 characters.")
    room_id = roomCode.strip() if (locationType == "room" and roomCode) else None
    location_key = f"{building}-F{floor}-WASHROOM" if locationType == "washroom" else room_id
    dup = db.execute(
        text("SELECT * FROM maintenance_issues WHERE location_key = :k AND category = :c AND status != 'Finished'"),
        {"k": location_key, "c": category},
    ).mappings().first()
    if dup:
        raise HTTPException(
            409,
            {"message": "This issue has already been reported.", "existing": present_issue(db, dict(dup))},
        )

    before_url = upload_to_storage("before", image)
    contact = f"{'Register ID' if user.role == 'student' else 'ID'} {user.login_id}"
    try:
        row = db.execute(
            text("""
                INSERT INTO maintenance_issues
                (building_code, floor_no, location_type, room_id, location, reported_by,
                 reporter_name, reporter_role, reporter_contact, category, priority,
                 description, before_image_url)
                VALUES (:b, :f, :lt, :r, '', :uid, :uname, :urole, :ucontact, :cat, :prio, :desc, :img)
                RETURNING *
            """),
            {
                "b": building, "f": floor, "lt": locationType, "r": room_id,
                "uid": user.user_id, "uname": user.name, "urole": user.role,
                "ucontact": contact, "cat": category, "prio": priority,
                "desc": description.strip(), "img": before_url,
            },
        ).mappings().first()
        db.execute(
            text("INSERT INTO issue_updates (issue_id, text) VALUES (:id, :txt)"),
            {"id": row["issue_id"], "txt": f"Reported by {user.name}"},
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Could not save complaint (duplicate or invalid room/building).") from exc
    return present_issue(db, dict(row))


@router.get("/workers/me/jobs")
def worker_jobs(db: Session = Depends(get_db), user: CurrentUser = Depends(require_roles("worker"))):
    avail = db.execute(
        text("""
            SELECT * FROM maintenance_issues
            WHERE status = 'Reported' AND claimed_by IS NULL
              AND required_skills && :skills
              AND building_code = ANY(:buildings)
            ORDER BY priority_score DESC, created_at ASC
        """),
        {"skills": user.skills or [], "buildings": user.buildings or []},
    ).mappings().all()
    mine = db.execute(
        text("SELECT * FROM maintenance_issues WHERE claimed_by = :uid ORDER BY created_at DESC"),
        {"uid": user.user_id},
    ).mappings().all()
    return {
        "available": [present_issue(db, dict(r)) for r in avail],
        "active": [present_issue(db, dict(r)) for r in mine if r["status"] != "Finished"],
        "completed": [present_issue(db, dict(r)) for r in mine if r["status"] == "Finished"],
    }


@router.post("/maintenance/issues/{issue_code}/claim")
def claim_issue(issue_code: str, db: Session = Depends(get_db), user: CurrentUser = Depends(require_roles("worker"))):
    busy = db.execute(
        text("SELECT issue_code FROM maintenance_issues WHERE claimed_by = :uid AND status IN ('Accepted', 'In Progress')"),
        {"uid": user.user_id},
    ).mappings().first()
    if busy:
        raise HTTPException(409, f"Finish your current job ({busy['issue_code']}) before accepting a new one.")
    row = db.execute(
        text("""
            UPDATE maintenance_issues
            SET status = 'Accepted', claimed_by = :uid, claimed_by_name = :uname, claimed_at = NOW()
            WHERE issue_code = :code AND status = 'Reported' AND claimed_by IS NULL
            RETURNING *
        """),
        {"uid": user.user_id, "uname": user.name, "code": issue_code},
    ).mappings().first()
    if not row:
        raise HTTPException(409, "Another worker has already accepted this job or it was not found.")
    db.execute(
        text("INSERT INTO issue_updates (issue_id, text) VALUES (:id, :txt)"),
        {"id": row["issue_id"], "txt": f"Accepted by {user.name}"},
    )
    db.commit()
    return present_issue(db, dict(row))


@router.patch("/maintenance/issues/{issue_code}/status")
def update_issue_status(
    issue_code: str,
    status: str = Form(...),
    note: str = Form(default=""),
    photo: UploadFile | None = File(default=None),
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_roles("worker")),
):
    current = db.execute(
        text("SELECT * FROM maintenance_issues WHERE issue_code = :code"),
        {"code": issue_code},
    ).mappings().first()
    if not current:
        raise HTTPException(404, f"Job {issue_code} was not found.")
    if current["claimed_by"] != user.user_id:
        raise HTTPException(403, "Only the worker who accepted this job can update it.")
    if {"Accepted": "In Progress", "In Progress": "Finished"}.get(current["status"]) != status:
        raise HTTPException(409, "A job goes from Accepted to In Progress to Finished.")

    after_url = upload_to_storage("after", photo) if status == "Finished" else None
    row = db.execute(
        text("""
            UPDATE maintenance_issues
            SET status = :st,
                work_note = COALESCE(NULLIF(:note, ''), work_note),
                after_image_url = COALESCE(:img, after_image_url)
            WHERE issue_id = :id
            RETURNING *
        """),
        {"st": status, "note": note.strip(), "img": after_url, "id": current["issue_id"]},
    ).mappings().first()
    msg = (
        "Work in progress" if status == "In Progress" else f"Marked Finished by {user.name}"
    ) + (f": {note.strip()}" if note.strip() else "")
    db.execute(
        text("INSERT INTO issue_updates (issue_id, text) VALUES (:id, :txt)"),
        {"id": row["issue_id"], "txt": msg},
    )
    db.commit()
    return present_issue(db, dict(row))