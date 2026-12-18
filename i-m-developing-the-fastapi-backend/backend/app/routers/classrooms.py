from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.database.connection import get_db
from app.database.models import Room
from app.schemas.classroom import RoomOut
from app.utils.responses import success

router = APIRouter(prefix="/classrooms", tags=["Rooms"])

@router.get("")
def list_rooms(building_code: str | None = None, floor_no: int | None = None, room_type: str | None = None, db: Session = Depends(get_db)):
    query = select(Room)
    if building_code: query = query.where(Room.building_code == building_code)
    if floor_no is not None: query = query.where(Room.floor_no == floor_no)
    if room_type: query = query.where(Room.room_type == room_type.upper())
    rooms = db.scalars(query.order_by(Room.building_code, Room.floor_no, Room.room_id)).all()
    return success("Rooms retrieved", [RoomOut.model_validate(room).model_dump() for room in rooms])

@router.get("/{room_id}")
def get_room(room_id: str, db: Session = Depends(get_db)):
    room = db.get(Room, room_id)
    if not room: raise HTTPException(status_code=404, detail="Room not found")
    return success("Room retrieved", RoomOut.model_validate(room).model_dump())
