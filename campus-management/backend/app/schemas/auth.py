from pydantic import BaseModel, ConfigDict, Field


class LoginRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=30)
    passcode: str = Field(min_length=1)


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    user_id: str
    name: str
    role: str
    dept_code: str | None = None
    batch_code: str | None = None
