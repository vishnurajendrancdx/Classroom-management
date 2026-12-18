from datetime import date
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.database.models import Booking, Room, RoomRequest
from app.schemas.reservation import RoomRequestCreate

def available_rooms(db: Session, data: RoomRequestCreate, pwd_count: int) -> list[Room]:
    booked_rooms = select(Booking.room_id).where(Booking.booking_date == data.booking_date, Booking.slot_id == data.slot_id)
    pending_rooms = select(RoomRequest.allocated_room_id).where(RoomRequest.booking_date == data.booking_date, RoomRequest.slot_id == data.slot_id, RoomRequest.status == "PENDING", RoomRequest.allocated_room_id.is_not(None))
    query = select(Room).where(
        Room.room_type == data.needs_room_type,
        Room.capacity >= data.student_count,
        Room.working_projectors >= data.min_projectors,
        Room.health_status != "BLOCKED",
        Room.room_id.not_in(booked_rooms),
        Room.room_id.not_in(pending_rooms),
    )
    if data.needs_ac:
        query = query.where(Room.working_acs > 0)
    rooms = db.scalars(query).all()
    # Schema has no wheelchair/lift/route columns: all PwD requests use a ground-floor-first policy.
    return sorted(rooms, key=lambda room: (0 if pwd_count > 0 and room.floor_no == 0 else 1, room.capacity - data.student_count, room.room_id))

def request_room_is_still_eligible(db: Session, request: RoomRequest, room: Room) -> bool:
    data = RoomRequestCreate(dept_code=request.dept_code, batch_code=request.batch_code, subject_name=request.subject_name, needs_room_type=request.needs_room_type, student_count=request.student_count, pwd_student_count=request.pwd_student_count, min_projectors=request.min_projectors, needs_ac=request.needs_ac, booking_date=request.booking_date, slot_id=request.slot_id)
    return room.room_id in {candidate.room_id for candidate in available_rooms(db, data, request.pwd_student_count or 0)}
