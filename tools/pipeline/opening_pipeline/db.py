"""DuckDB connections; authenticated to Hugging Face when HF_TOKEN is set (avoids anonymous rate limits)."""

import os

import duckdb


def connect() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    token = os.environ.get("HF_TOKEN", "")
    if token:
        escaped = token.replace("'", "''")
        con.execute(f"CREATE SECRET hugging_face (TYPE huggingface, TOKEN '{escaped}')")
    return con
