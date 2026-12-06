"""Clean local launcher for PetroFlow AI v2 backend (excludes var/ and SQLite from reloader)."""

from __future__ import annotations

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "petroflow.api.app:app",
        host="127.0.0.1",
        port=8000,
        reload=True,
        reload_dirs=["petroflow"],
    )
