from datetime import date
from typing import Literal
from pydantic import BaseModel, Field, model_validator

class RoomRequestCreate(BaseModel):
    dept_code: Literal["CSE", "IT", "ECE", "MECH"]
    batch_code: str
    subject_name: str = Field(min_length=1, max_length=80)
    needs_room_type: Literal["CLASSROOM", "LAB"] = "CLASSROOM"
    student_count: int = Field(gt=0)
    pwd_student_count: int | None = Field(default=None, ge=0)
    min_projectors: int = Field(default=1, ge=0)
    needs_ac: bool = False
    booking_date: date
    slot_id: int

    @model_validator(mode="after")
    def valid_counts(self):
        if self.pwd_student_count is not None and self.pwd_student_count > self.student_count:
            raise ValueError("pwd_student_count cannot exceed student_count")
        return self

class AdminResponse(BaseModel):
    admin_response: str | None = Field(default=None, max_length=2000)
