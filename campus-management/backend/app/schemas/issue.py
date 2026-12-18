from typing import Literal
from pydantic import BaseModel, Field, HttpUrl

class IssueCreate(BaseModel):
    building_code: str
    floor_no: int = Field(ge=0, le=2)
    room_id: str | None = None
    location: str = Field(min_length=1)
    asset_type: Literal["PROJECTOR", "AC", "SYSTEM", "OTHER"] = "OTHER"
    faulty_units: int = Field(default=1, gt=0)
    severity: Literal["LOW", "MEDIUM", "CRITICAL"] = "MEDIUM"
    description: str = Field(min_length=1)
    before_image_url: HttpUrl

class AssignWorkerRequest(BaseModel):
    worker_id: str

class IssueProgressRequest(BaseModel):
    status: Literal["IN_PROGRESS", "RESOLVED"]
    after_image_url: HttpUrl | None = None
