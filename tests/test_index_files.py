from storesearch import config, indexer


def test_model_files_are_kept_apart_per_database(monkeypatch, tmp_path):
    paths = []
    for db in ("storesearch", "storesearch_test"):
        monkeypatch.setenv("STORESEARCH_DATABASE_URL", f"postgresql://u:p@localhost:5432/{db}")
        monkeypatch.setenv("STORESEARCH_DATA_DIR", str(tmp_path))
        config.get_settings.cache_clear()
        paths.append(indexer._state_path(2))
    config.get_settings.cache_clear()
    assert paths[0] != paths[1]
    assert paths[0].name == paths[1].name == "index_2.pkl"
