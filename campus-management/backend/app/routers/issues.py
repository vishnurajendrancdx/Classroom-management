from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.database.connection import get_db
from app.database.models import Building, MaintenanceIssue, Room, User
from app.dependencies.authentication import get_current_user, require_roles
from app.schemas.issue import AssignWorkerRequest, IssueCreate, IssueProgressRequest
from app.services.maintenance_service import assign_worker, update_progress
from app.utils.responses import success

router = APIRouter(prefix="/issues", tags=["Maintenance"])
def issue_data(issue, admin=False):
    data = {"issue_id": issue.issue_id, "building_code": issue.building_code, "floor_no": issue.floor_no, "room_id": issue.room_id, "location": issue.location, "asset_type": issue.asset_type, "faulty_units": issue.faulty_units, "severity": issue.severity, "description": issue.description, "before_image_url": issue.before_image_url, "after_image_url": issue.after_image_url, "status": issue.status, "status_message": issue.status_message, "priority_score": issue.priority_score, "assigned_worker_id": issue.assigned_worker_id, "created_at": issue.created_at.isoformat() if issue.created_at else None}
    if admin: data["reported_by"] = issue.reported_by
    return data

@router.post("", status_code=201)
def report(payload: IssueCreate, db: Session = Depends(get_db), user: User = Depends(require_roles("STUDENT", "TEACHER", "ADMIN"))):
    if not db.get(Building, payload.building_code): raise HTTPException(status_code=404, detail="Building not found")
    if payload.room_id:
        room = db.get(Room, payload.room_id)
        if not room or room.building_code != payload.building_code or room.floor_no != payload.floor_no: raise HTTPException(status_code=400, detail="Room does not match building and floor")
    issue = MaintenanceIssue(**payload.model_dump(mode="json"), reported_by=user.user_id, status="OPEN", status_message="Reported - Pending worker repair")
    db.add(issue); db.commit(); db.refresh(issue)
    return success("Issue reported successfully", issue_data(issue))

@router.get("")
def list_issues(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    query = select(MaintenanceIssue).order_by(MaintenanceIssue.priority_score.desc(), MaintenanceIssue.created_at.asc())
    if user.role == "WORKER": query = query.where(MaintenanceIssue.assigned_worker_id == user.user_id)
    return success("Issues retrieved", [issue_data(item, user.role == "ADMIN") for item in db.scalars(query).all()])

@router.get("/{issue_id}")
def get_issue(issue_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    issue = db.get(MaintenanceIssue, issue_id)
    if not issue: raise HTTPException(status_code=404, detail="Issue not found")
    if user.role == "WORKER" and issue.assigned_worker_id != user.user_id: raise HTTPException(status_code=403, detail="Issue is not assigned to you")
    return success("Issue retrieved", issue_data(issue, user.role == "ADMIN"))

@router.patch("/{issue_id}/assign")
def assign(issue_id: int, payload: AssignWorkerRequest, db: Session = Depends(get_db), _: User = Depends(require_roles("ADMIN"))):
    issue = db.get(MaintenanceIssue, issue_id); worker = db.get(User, payload.worker_id)
    if not issue or not worker: raise HTTPException(status_code=404, detail="Issue or worker not found")
    return success("Worker assigned", issue_data(assign_worker(db, issue, worker), True))

@router.patch("/{issue_id}/status")
def status(issue_id: int, payload: IssueProgressRequest, db: Session = Depends(get_db), user: User = Depends(require_roles("WORKER", "ADMIN"))):
    issue = db.get(MaintenanceIssue, issue_id)
    if not issue: raise HTTPException(status_code=404, detail="Issue not found")
    return success("Issue status updated", issue_data(update_progress(db, issue, payload.status, str(payload.after_image_url) if payload.after_image_url else None, user), user.role == "ADMIN"))
