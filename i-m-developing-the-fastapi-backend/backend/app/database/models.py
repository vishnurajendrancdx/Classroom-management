from datetime import date, datetime, time
from typing import Optional

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, Text, Time, func
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.database.connection import Base


class User(Base):
    __tablename__ = "users"
    user_id: Mapped[str] = mapped_column(String(30), primary_key=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    passcode: Mapped[str] = mapped_column(Text, nullable=False)
    role: Mapped[str] = mapped_column(String(15), nullable=False)
    dept_code: Mapped[Optional[str]] = mapped_column(String(10))
    batch_code: Mapped[Optional[str]] = mapped_column(String(20))
    assigned_building: Mapped[Optional[str]] = mapped_column(String(10))
    assigned_floor: Mapped[Optional[int]] = mapped_column(Integer)
    specialty: Mapped[Optional[str]] = mapped_column(String(30))


class ClassBatch(Base):
    __tablename__ = "class_batches"
    batch_code: Mapped[str] = mapped_column(String(20), primary_key=True)
    dept_code: Mapped[str] = mapped_column(String(10), nullable=False)
    default_students: Mapped[int] = mapped_column(Integer, nullable=False)
    default_pwd_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class Building(Base):
    __tablename__ = "buildings"
    building_code: Mapped[str] = mapped_column(String(10), primary_key=True)
    building_name: Mapped[str] = mapped_column(String(60), nullable=False)
    total_floors: Mapped[int] = mapped_column(Integer, nullable=False, default=3)


class Room(Base):
    __tablename__ = "rooms"
    room_id: Mapped[str] = mapped_column(String(20), primary_key=True)
    building_code: Mapped[str] = mapped_column(ForeignKey("buildings.building_code"), nullable=False, index=True)
    floor_no: Mapped[int] = mapped_column(Integer, nullable=False)
    room_type: Mapped[str] = mapped_column(String(15), nullable=False)
    capacity: Mapped[int] = mapped_column(Integer, nullable=False)
    total_projectors: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    working_projectors: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    total_acs: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    working_acs: Mapped[int] = mapped_column(Integer, nullable=False, default=2)
    total_systems: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    working_systems: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    health_status: Mapped[str] = mapped_column(String(20), nullable=False, default="AVAILABLE")


class TimeSlot(Base):
    __tablename__ = "time_slots"
    slot_id: Mapped[int] = mapped_column(primary_key=True)
    slot_name: Mapped[str] = mapped_column(String(20), nullable=False)
    start_time: Mapped[time] = mapped_column(Time, nullable=False)
    end_time: Mapped[time] = mapped_column(Time, nullable=False)


class RoomRequest(Base):
    __tablename__ = "room_requests"
    request_id: Mapped[int] = mapped_column(primary_key=True)
    teacher_id: Mapped[str] = mapped_column(ForeignKey("users.user_id"), nullable=False, index=True)
    dept_code: Mapped[str] = mapped_column(String(10), nullable=False)
    batch_code: Mapped[str] = mapped_column(ForeignKey("class_batches.batch_code"), nullable=False)
    subject_name: Mapped[str] = mapped_column(String(80), nullable=False)
    needs_room_type: Mapped[str] = mapped_column(String(15), nullable=False, default="CLASSROOM")
    student_count: Mapped[int] = mapped_column(Integer, nullable=False)
    pwd_student_count: Mapped[Optional[int]] = mapped_column(Integer)
    min_projectors: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    needs_ac: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    booking_date: Mapped[date] = mapped_column(Date, nullable=False)
    slot_id: Mapped[int] = mapped_column(ForeignKey("time_slots.slot_id"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="PENDING")
    allocated_room_id: Mapped[Optional[str]] = mapped_column(ForeignKey("rooms.room_id"))
    admin_response: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    room: Mapped[Optional[Room]] = relationship(foreign_keys=[allocated_room_id])


class Booking(Base):
    __tablename__ = "bookings"
    booking_id: Mapped[int] = mapped_column(primary_key=True)
    request_id: Mapped[int] = mapped_column(ForeignKey("room_requests.request_id"), unique=True)
    room_id: Mapped[str] = mapped_column(ForeignKey("rooms.room_id"), nullable=False)
    teacher_id: Mapped[str] = mapped_column(ForeignKey("users.user_id"), nullable=False)
    dept_code: Mapped[str] = mapped_column(String(10), nullable=False)
    batch_code: Mapped[str] = mapped_column(String(20), nullable=False)
    subject_name: Mapped[str] = mapped_column(String(80), nullable=False)
    student_count: Mapped[int] = mapped_column(Integer, nullable=False)
    pwd_student_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    booking_date: Mapped[date] = mapped_column(Date, nullable=False)
    slot_id: Mapped[int] = mapped_column(ForeignKey("time_slots.slot_id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class MaintenanceIssue(Base):
    __tablename__ = "maintenance_issues"
    issue_id: Mapped[int] = mapped_column(primary_key=True)
    building_code: Mapped[str] = mapped_column(ForeignKey("buildings.building_code"), nullable=False)
    floor_no: Mapped[int] = mapped_column(Integer, nullable=False)
    room_id: Mapped[Optional[str]] = mapped_column(ForeignKey("rooms.room_id"))
    location: Mapped[str] = mapped_column(Text, nullable=False)
    reported_by: Mapped[str] = mapped_column(ForeignKey("users.user_id"), nullable=False)
    asset_type: Mapped[str] = mapped_column(String(20), nullable=False, default="OTHER")
    faulty_units: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    severity: Mapped[str] = mapped_column(String(15), nullable=False, default="MEDIUM")
    description: Mapped[str] = mapped_column(Text, nullable=False)
    before_image_url: Mapped[str] = mapped_column(Text, nullable=False)
    after_image_url: Mapped[Optional[str]] = mapped_column(Text)
    priority_score: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="OPEN")
    status_message: Mapped[str] = mapped_column(Text, nullable=False)
    assigned_worker_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.user_id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
