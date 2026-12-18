from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.database.connection import get_db
from app.database.models import RoomRequest, User
from app.dependencies.authentication import get_current_user, require_roles
from app.schemas.reservation import AdminResponse, RoomRequestCreate
from app.services.reservation_service import approve_request, submit_request
from app.utils.responses import success

router = APIRouter(prefix="/reservations", tags=["Room requests"])

def request_data(item: RoomRequest):
    return {"request_id": item.request_id, "teacher_id": item.teacher_id, "dept_code": item.dept_code, "batch_code": item.batch_code, "subject_name": item.subject_name, "needs_room_type": item.needs_room_type, "student_count": item.student_count, "pwd_student_count": item.pwd_student_count, "booking_date": item.booking_date.isoformat(), "slot_id": item.slot_id, "allocated_room_id": item.allocated_room_id, "status": item.status, "admin_response": item.admin_response}

@router.post("", status_code=201)
def submit(payload: RoomRequestCreate, db: Session = Depends(get_db), user: User = Depends(require_roles("TEACHER", "ADMIN"))):
    request = submit_request(db, payload, user)
    return success("Room request submitted", {**request_data(request), "accessibility_priority_applied": (request.pwd_student_count or 0) > 0, "accessibility_policy": "GROUND_FLOOR_FIRST"})

@router.get("/my")
def mine(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    query = select(RoomRequest)
    if user.role != "ADMIN": query = query.where(RoomRequest.teacher_id == user.user_id)
    return success("Room requests retrieved", [request_data(item) for item in db.scalars(query.order_by(RoomRequest.created_at.desc())).all()])

@router.get("")
def all_requests(db: Session = Depends(get_db), _: User = Depends(require_roles("ADMIN"))):
    return success("Room requests retrieved", [request_data(item) for item in db.scalars(select(RoomRequest).order_by(RoomRequest.created_at.desc())).all()])

@router.patch("/{request_id}/approve")
def approve(request_id: int, db: Session = Depends(get_db), _: User = Depends(require_roles("ADMIN"))):
    request = db.get(RoomRequest, request_id)
    if not request: raise HTTPException(status_code=404, detail="Room request not found")
    return success("Room request approved", request_data(approve_request(db, request)))

@router.patch("/{request_id}/reject")
def reject(request_id: int, payload: AdminResponse, db: Session = Depends(get_db), _: User = Depends(require_roles("ADMIN"))):
    request = db.get(RoomRequest, request_id)
    if not request: raise HTTPException(status_code=404, detail="Room request not found")
    if request.status != "PENDING": raise HTTPException(status_code=400, detail="Only pending requests can be rejected")
    request.status = "REJECTED"; request.admin_response = payload.admin_response; db.commit(); db.refresh(request)
    return success("Room request rejected", request_data(request))
