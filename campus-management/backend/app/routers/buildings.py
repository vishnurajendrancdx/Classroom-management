from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.connection import get_db
from app.database.models import Building
from app.schemas.classroom import BuildingOut
from app.utils.responses import success

router = APIRouter(prefix="/buildings", tags=["Buildings"])


@router.get("")
def list_buildings(db: Session = Depends(get_db)):
    buildings = db.scalars(select(Building).order_by(Building.building_code)).all()
    return success("Buildings retrieved", [BuildingOut.model_validate(item).model_dump() for item in buildings])
