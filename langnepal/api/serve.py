"""Run the FastAPI app with uvicorn: python -m langnepal serve [--host 0.0.0.0] [--port 8000] [--reload]"""

from __future__ import annotations

import uvicorn


def main(argv: list[str]) -> int:
    opt = lambda key, default: argv[argv.index(key) + 1] if key in argv else default  # noqa: E731
    uvicorn.run("langnepal.api.app:app", host=opt("--host", "127.0.0.1"), port=int(opt("--port", "8000")),
                reload="--reload" in argv, proxy_headers=True, forwarded_allow_ips="*")
    return 0
