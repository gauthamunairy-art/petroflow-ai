"""Compatibility entrypoint — forwards `uvicorn app.main:app` to the rebuilt PetroFlow AI v2 API."""

from petroflow.api.app import app

__all__ = ["app"]
