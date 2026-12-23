"""M0 worker process: dependency readiness only; reconstruction starts in M1."""

from __future__ import annotations

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import boto3
from botocore.config import Config

from .db import connect

# This service is deliberately incapable of processing captures until M1 is accepted.


def readiness() -> dict:
    checks = {}
    connection = None
    try:
        connection = connect(os.environ["DATABASE_URL"])
        cursor = connection.cursor()
        cursor.execute("SELECT count(*) FROM public.jobs WHERE false")
        checks["database"] = cursor.fetchone()[0] == 0
    except Exception:
        checks["database"] = False
    finally:
        if connection:
            connection.close()
    try:
        s3 = boto3.client(
            "s3",
            endpoint_url=os.environ["S3_ENDPOINT_URL"],
            region_name="us-east-1",
            config=Config(connect_timeout=3, read_timeout=3, retries={"max_attempts": 0}),
        )
        for bucket in ("dyedrop-private", "dyedrop-public"):
            s3.head_bucket(Bucket=bucket)
        checks["storage"] = True
    except Exception:
        checks["storage"] = False
    return {"ready": all(checks.values()), "checks": checks, "capabilities": ["foundations"]}


class HealthHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path not in {"/health", "/ready"}:
            self.send_error(404)
            return
        result = {"alive": True} if self.path == "/health" else readiness()
        body = json.dumps(result).encode()
        self.send_response(200 if result.get("ready", True) else 503)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        return


def serve() -> None:
    ThreadingHTTPServer(("0.0.0.0", 8090), HealthHandler).serve_forever()
