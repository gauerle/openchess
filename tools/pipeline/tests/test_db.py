from opening_pipeline.db import connect


def secret_names(con) -> list[str]:
    return [row[0] for row in con.execute("SELECT name FROM duckdb_secrets()").fetchall()]


def test_uses_hf_token_when_set(monkeypatch):
    monkeypatch.setenv("HF_TOKEN", "hf_test_token")
    assert "hugging_face" in secret_names(connect())


def test_anonymous_when_unset_or_empty(monkeypatch):
    monkeypatch.delenv("HF_TOKEN", raising=False)
    assert "hugging_face" not in secret_names(connect())
    monkeypatch.setenv("HF_TOKEN", "")
    assert "hugging_face" not in secret_names(connect())
