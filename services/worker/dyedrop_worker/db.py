"""Small database boundary; profile compatibility is explicit in the claim query."""

from __future__ import annotations

from urllib.parse import unquote, urlsplit

import pg8000.dbapi

CLAIM_SQL = """
UPDATE public.jobs SET status = 'running', locked_by = %s, locked_at = now(),
    heartbeat_at = now(), attempts = attempts + 1
WHERE id = (
    SELECT id FROM public.jobs
    WHERE status = 'queued' AND queue = ANY(%s)
      AND required_profile = ANY(%s::public.quality_profile[])
      AND NOT EXISTS (SELECT 1 FROM public.usage_ledger l
          WHERE l.job_id = jobs.id AND l.reason = 'refund')
    ORDER BY priority DESC, created_at, id
    FOR UPDATE SKIP LOCKED LIMIT 1
) RETURNING id, type, required_profile, payload
"""


def connect(url: str):
    parsed = urlsplit(url)
    if parsed.scheme not in {"postgres", "postgresql"} or not parsed.hostname:
        raise ValueError("DATABASE_URL must be a PostgreSQL URL")
    return pg8000.dbapi.connect(
        user=unquote(parsed.username or ""),
        password=unquote(parsed.password or ""),
        host=parsed.hostname,
        port=parsed.port or 5432,
        database=parsed.path.lstrip("/"),
        timeout=5,
    )


def claim_job(connection, worker_id: str, queues: list[str], profiles: list[str]):
    """Transaction owner must commit before execution; no unsupported job execution in M0."""
    if not queues or not profiles:
        raise ValueError("Worker queues and profiles must be nonempty")
    if not set(profiles) <= {"draft", "standard", "high"}:
        raise ValueError("Unknown worker profile")
    cursor = connection.cursor()
    cursor.execute(CLAIM_SQL, (worker_id, queues, profiles))
    return cursor.fetchone()
