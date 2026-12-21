import json
from contextlib import contextmanager
from pathlib import Path

from pgvector.psycopg import register_vector
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import get_settings

_pool: ConnectionPool | None = None


def _configure(conn):
    register_vector(conn)


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            get_settings().database_url,
            min_size=1,
            max_size=10,
            kwargs={"row_factory": dict_row, "autocommit": True},
            configure=_configure,
            open=True,
        )
    return _pool


@contextmanager
def conn():
    with pool().connection() as c:
        yield c


def init_schema():
    sql = (Path(__file__).parent / "schema.sql").read_text()
    # register_vector needs the extension to exist, so create it on a plain connection first.
    import psycopg

    with psycopg.connect(get_settings().database_url, autocommit=True) as c:
        c.execute("CREATE EXTENSION IF NOT EXISTS vector")
        c.execute(sql)


def to_json(v) -> str:
    return json.dumps(v)


def close():
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


import atexit  # noqa: E402

atexit.register(close)
