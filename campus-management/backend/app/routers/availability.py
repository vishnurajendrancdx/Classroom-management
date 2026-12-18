from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from app.database.connection import get_db
from app.schemas.reservation import RoomRequestCreate
from app.services.allocation_service import available_rooms
from app.utils.responses import success

router = APIRouter(prefix="/availability", tags=["Availability"])
@router.get("")
def availability(dept_code: str, batch_code: str, subject_name: str, booking_date: date, slot_id: int, student_count: int = Query(gt=0), pwd_student_count: int | None = Query(default=None, ge=0), needs_room_type: str = "CLASSROOM", min_projectors: int = Query(default=1, ge=0), needs_ac: bool = False, db: Session = Depends(get_db)):
    data = RoomRequestCreate(dept_code=dept_code, batch_code=batch_code, subject_name=subject_name, booking_date=booking_date, slot_id=slot_id, student_count=student_count, pwd_student_count=pwd_student_count, needs_room_type=needs_room_type.upper(), min_projectors=min_projectors, needs_ac=needs_ac)
    rooms = available_rooms(db, data, pwd_student_count or 0)
    if not rooms: return success("No suitable room is available", {"available": False, "reason_code": "NO_SUITABLE_ROOM", "rooms": []})
    return success("Room availability retrieved", {"available": True, "accessibility_priority_applied": (pwd_student_count or 0) > 0, "recommended_room_id": rooms[0].room_id, "accessibility_policy": "GROUND_FLOOR_FIRST", "rooms": [{"room_id": r.room_id, "building_code": r.building_code, "floor_no": r.floor_no, "capacity": r.capacity, "working_projectors": r.working_projectors, "working_acs": r.working_acs, "health_status": r.health_status} for r in rooms]})
