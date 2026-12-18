"""Fast checks for the agreed Supabase table mappings.

Full API tests require a disposable PostgreSQL database because the production
schema relies on PostgreSQL triggers, partial indexes and booking constraints.
"""
from app.database.models import Booking, Building, MaintenanceIssue, Room, RoomRequest, TimeSlot, User


def test_actual_supabase_table_names_are_mapped():
    assert User.__tablename__ == "users"
    assert Building.__tablename__ == "buildings"
    assert Room.__tablename__ == "rooms"
    assert TimeSlot.__tablename__ == "time_slots"
    assert RoomRequest.__tablename__ == "room_requests"
    assert Booking.__tablename__ == "bookings"
    assert MaintenanceIssue.__tablename__ == "maintenance_issues"


def test_booking_schema_preserves_database_identity_columns():
    columns = Booking.__table__.c
    assert {"request_id", "room_id", "teacher_id", "booking_date", "slot_id"}.issubset(columns.keys())
