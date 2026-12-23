"""Live driver/transaction test for profile filtering and SKIP LOCKED claims."""

import os

from dyedrop_worker.db import claim_job, connect

first = connect(os.environ["DATABASE_URL"])
second = connect(os.environ["DATABASE_URL"])
try:
    a = claim_job(first, "m0-probe-a", ["batch"], ["draft"])
    b = claim_job(second, "m0-probe-b", ["batch"], ["draft"])
    assert a is not None and b is not None and a[0] != b[0]
    assert a[2] == b[2] == "draft"
    first.commit()
    second.commit()
    print(
        "PASS live: Python driver claims distinct compatible jobs while locks overlap"
    )
finally:
    first.close()
    second.close()
