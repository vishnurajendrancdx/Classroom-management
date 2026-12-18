from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import create_access_token, verify_password
from app.database.connection import get_db
from app.database.models import User
from app.dependencies.authentication import get_current_user
from app.schemas.auth import LoginRequest, UserOut
from app.utils.responses import success

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.get(User, payload.user_id)
    if not user or not verify_password(payload.passcode, user.passcode):
        raise HTTPException(status_code=401, detail="Invalid user ID or passcode")
    return success("Login successful", {"access_token": create_access_token(user.user_id, user.role), "token_type": "bearer", "user": UserOut.model_validate(user).model_dump(mode="json")})


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return success("Authenticated user retrieved", UserOut.model_validate(user).model_dump(mode="json"))
