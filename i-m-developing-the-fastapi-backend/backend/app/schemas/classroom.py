from pydantic import BaseModel, ConfigDict


class BuildingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    building_code: str
    building_name: str
    total_floors: int


class RoomOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    room_id: str
    building_code: str
    floor_no: int
    room_type: str
    capacity: int
    working_projectors: int
    working_acs: int
    working_systems: int
    health_status: str
