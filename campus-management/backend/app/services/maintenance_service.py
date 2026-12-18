from fastapi import HTTPException
from sqlalchemy.orm import Session
from app.database.models import MaintenanceIssue, User

def assign_worker(db: Session, issue: MaintenanceIssue, worker: User):
    if worker.role != "WORKER": raise HTTPException(status_code=400, detail="Assigned user must have WORKER role")
    if issue.status == "RESOLVED": raise HTTPException(status_code=400, detail="Resolved issues cannot be assigned")
    issue.assigned_worker_id = worker.user_id; db.commit(); db.refresh(issue); return issue

def update_progress(db: Session, issue: MaintenanceIssue, status: str, after_image_url: str | None, actor: User):
    if actor.role == "WORKER" and issue.assigned_worker_id != actor.user_id: raise HTTPException(status_code=403, detail="Workers may update only assigned issues")
    if status == "IN_PROGRESS" and not issue.assigned_worker_id: raise HTTPException(status_code=400, detail="Issue must be assigned before progress starts")
    if status == "RESOLVED" and not after_image_url: raise HTTPException(status_code=400, detail="Resolved issue requires after_image_url")
    issue.status = status
    if after_image_url: issue.after_image_url = after_image_url
    db.commit(); db.refresh(issue); return issue
