import hashlib
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.database.models import Booking, ClassBatch, Room, RoomRequest, User
from app.schemas.reservation import RoomRequestCreate
from app.services.allocation_service import available_rooms, request_room_is_still_eligible

def _lock_key(date_value, slot_id, room_id):
    return int.from_bytes(hashlib.sha256(f"{date_value}:{slot_id}:{room_id}".encode()).digest()[:8], "big", signed=True)

def submit_request(db: Session, data: RoomRequestCreate, teacher: User) -> RoomRequest:
    batch = db.get(ClassBatch, data.batch_code)
    if not batch or batch.dept_code != data.dept_code: raise HTTPException(status_code=400, detail="Invalid batch_code for department")
    if not db.get(__import__('app.database.models', fromlist=['TimeSlot']).TimeSlot, data.slot_id): raise HTTPException(status_code=404, detail="Time slot not found")
    pwd_count = batch.default_pwd_count if data.pwd_student_count is None else data.pwd_student_count
    rooms = available_rooms(db, data, pwd_count)
    if not rooms: raise HTTPException(status_code=409, detail="NO_SUITABLE_ROOM")
    room = rooms[0]
    if db.bind and db.bind.dialect.name == "postgresql": db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _lock_key(data.booking_date, data.slot_id, room.room_id)})
    if room.room_id not in {candidate.room_id for candidate in available_rooms(db, data, pwd_count)}: raise HTTPException(status_code=409, detail="Selected room is no longer available")
    request = RoomRequest(teacher_id=teacher.user_id, allocated_room_id=room.room_id, pwd_student_count=data.pwd_student_count, **data.model_dump(exclude={"pwd_student_count"}))
    db.add(request); db.commit(); db.refresh(request)
    return request

def approve_request(db: Session, request: RoomRequest) -> RoomRequest:
    if request.status != "PENDING" or not request.allocated_room_id: raise HTTPException(status_code=400, detail="Only allocated pending requests can be approved")
    room = db.scalar(select(Room).where(Room.room_id == request.allocated_room_id).with_for_update())
    if not room or not request_room_is_still_eligible(db, request, room): raise HTTPException(status_code=409, detail="Allocated room is no longer eligible")
    booking = Booking(request_id=request.request_id, room_id=room.room_id, teacher_id=request.teacher_id, dept_code=request.dept_code, batch_code=request.batch_code, subject_name=request.subject_name, student_count=request.student_count, pwd_student_count=request.pwd_student_count or 0, booking_date=request.booking_date, slot_id=request.slot_id)
    request.status = "APPROVED"; db.add(booking)
    try: db.commit()
    except IntegrityError:
        db.rollback(); raise HTTPException(status_code=409, detail="Room or class batch is already booked for this slot")
    db.refresh(request); return request
