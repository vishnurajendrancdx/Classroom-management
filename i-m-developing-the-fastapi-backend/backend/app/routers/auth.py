import hmac
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
from app.core.security import create_access_token, verify_password
from app.database.connection import get_db
from app.dependencies.authentication import CurrentUser, get_current_user

router = APIRouter(prefix="/auth", tags=["Authentication"])
def public_user(row):
    return {"id": row["user_id"], "role": row["role"], "loginId": row["login_id"], "name": row["name"], "department": row["dept_code"], "year": row["study_year"], "section": row["section"], "skills": row["skills"] or [], "buildings": row["buildings"] or []}

@router.post("/login")
def login(payload: dict, db: Session = Depends(get_db)):
    role, login_id, password = str(payload.get("role", "")).lower(), str(payload.get("id", "")).strip(), payload.get("password")
    if role not in {"admin", "teacher", "student", "worker"}: raise HTTPException(400, "Unknown role")
    if role == "worker": row = db.execute(text("SELECT * FROM users WHERE role='worker' AND phone=:id"), {"id": login_id.replace("-", "").replace(" ", "")}).mappings().first()
    else: row = db.execute(text("SELECT * FROM users WHERE role=:role AND upper(login_id)=upper(:id)"), {"role": role, "id": login_id}).mappings().first()
    if not row: raise HTTPException(401, "The ID or password is not correct.")
    stored = row["passcode"] or ""
    valid = role == "worker" or (verify_password(password or "", stored) if stored.startswith("$") else hmac.compare_digest(str(password or ""), stored))
    if not valid: raise HTTPException(401, "The ID or password is not correct.")
    return {"token": create_access_token(row["user_id"], row["role"]), "user": public_user(row)}

@router.get("/me")
def me(user: CurrentUser = Depends(get_current_user)):
    return {"id": user.user_id, "role": user.role, "loginId": user.login_id, "name": user.name, "department": user.dept_code, "year": user.study_year, "section": user.section, "skills": user.skills or [], "buildings": user.buildings or []}
