import os
import tempfile
import time

import psycopg
import pytest

BASE = os.environ.get("STORESEARCH_TEST_ADMIN_URL", "postgresql://search:search@localhost:5432/postgres")
TEST_DB = "storesearch_test"


def pytest_configure(config):
    with psycopg.connect(BASE, autocommit=True) as c:
        c.execute(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)")
        c.execute(f"CREATE DATABASE {TEST_DB}")
    os.environ["STORESEARCH_DATABASE_URL"] = BASE.rsplit("/", 1)[0] + "/" + TEST_DB
    os.environ["STORESEARCH_ADMIN_TOKEN"] = "test-token"
    os.environ["STORESEARCH_DATA_DIR"] = os.path.join(tempfile.gettempdir(), "storesearch-test")  # never share files with a real data folder


@pytest.fixture(scope="session")
def client():
    from fastapi.testclient import TestClient

    from storesearch.api import app

    with TestClient(app) as c:
        yield c


ADMIN = {"X-Admin-Token": "test-token"}


def wait_jobs(timeout=120):
    """Wait until background jobs (index builds, embedding uploaded products, quality runs) are finished."""
    from storesearch.api import pending_jobs
    from storesearch.db import conn

    end = time.time() + timeout
    while time.time() < end:
        if pending_jobs():
            time.sleep(0.3)
            continue
        with conn() as c:
            busy = c.execute(
                "SELECT (SELECT count(*) FROM embedding_indexes WHERE status IN ('queued','building')) + "
                "(SELECT count(*) FROM eval_runs WHERE status IN ('queued','running')) AS n").fetchone()["n"]
        if not busy:
            return
        time.sleep(0.3)
    raise TimeoutError("background jobs did not finish")
