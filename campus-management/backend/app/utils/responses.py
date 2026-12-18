from typing import Any


def success(message: str, data: Any = None) -> dict:
    return {"success": True, "message": message, "data": data if data is not None else {}}


def error(message: str) -> dict:
    return {"success": False, "message": message, "data": None}
