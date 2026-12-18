import traceback

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import get_settings
from app.routers import auth, availability, buildings, classrooms, frontend, issues, maintenance, reservations
from app.utils.responses import error, success

app = FastAPI(title="Campus Classroom & Maintenance API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_: Request, exc: RequestValidationError):
    message = exc.errors()[0].get("msg", "Invalid request") if exc.errors() else "Invalid request"
    return JSONResponse(status_code=422, content=error(message))


@app.exception_handler(HTTPException)
async def http_exception_handler(_: Request, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


@app.exception_handler(Exception)
async def unhandled_exception_handler(_: Request, exc: Exception):
    traceback.print_exc()
    return JSONResponse(status_code=500, content=error(f"Unexpected server error: {exc}"))


@app.get("/api/health", tags=["Health"])
def health():
    return success("Service is healthy", {"status": "ok"})


app.include_router(auth.router, prefix="/api")
app.include_router(maintenance.router, prefix="/api")
app.include_router(frontend.router, prefix="/api")
app.include_router(buildings.router, prefix="/api")
app.include_router(classrooms.router, prefix="/api")
app.include_router(availability.router, prefix="/api")
app.include_router(reservations.router, prefix="/api")
app.include_router(issues.router, prefix="/api")