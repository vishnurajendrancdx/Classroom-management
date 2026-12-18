from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session
from app.database.connection import get_db

router = APIRouter(tags=["Frontend integration"])

@router.get("/timetable")
def timetable(department: str, year: int, section: str, db: Session = Depends(get_db)):
    rows = db.execute(text("SELECT day_of_week, slot_id, dept_code, study_year, section, subject_name, room_id, teacher_id FROM timetable_entries WHERE dept_code=:dept AND study_year=:year AND section=:section"), {"dept": department, "year": year, "section": section}).mappings()
    return [{"day": r["day_of_week"], "period": r["slot_id"], "department": r["dept_code"], "year": r["study_year"], "section": r["section"], "subject": r["subject_name"], "roomCode": r["room_id"], "teacherId": r["teacher_id"]} for r in rows]

@router.get("/timetable/teacher/{teacher_id}")
def teacher_timetable(teacher_id: str, db: Session = Depends(get_db)):
    rows = db.execute(text("SELECT day_of_week, slot_id, dept_code, study_year, section, subject_name, room_id, teacher_id FROM timetable_entries WHERE teacher_id=:id"), {"id": teacher_id}).mappings()
    return [{"day": r["day_of_week"], "period": r["slot_id"], "department": r["dept_code"], "year": r["study_year"], "section": r["section"], "subject": r["subject_name"], "roomCode": r["room_id"], "teacherId": r["teacher_id"]} for r in rows]
