"""Phase 0 strictly read-only SQLite connectivity & schema verification spike."""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path
from typing import Any, Dict, List
from urllib.parse import quote


def run_readonly_db_check(db_path: Path | None = None) -> Dict[str, Any]:
    target = (db_path or (Path.cwd() / os.environ.get("DATABASE_PATH", "./data/khoj.sqlite"))).resolve()
    if not target.exists():
        return {"ok": False, "mode": "read_only", "error": "DATABASE_FILE_NOT_FOUND"}

    uri = f"file:{quote(str(target))}?mode=ro"
    conn = sqlite3.connect(uri, uri=True, timeout=5.0)
    try:
        journal_mode = str(conn.execute("PRAGMA journal_mode").fetchone()[0]).lower()
        busy_timeout = int(conn.execute("PRAGMA busy_timeout").fetchone()[0])
        fk_default = int(conn.execute("PRAGMA foreign_keys").fetchone()[0])
        conn.execute("PRAGMA foreign_keys = ON")
        fk_after_enable = int(conn.execute("PRAGMA foreign_keys").fetchone()[0])

        tables: List[str] = [
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
            ).fetchall()
        ]

        migrations: List[str] = []
        if "schema_migrations" in tables:
            cols = [row[1] for row in conn.execute("PRAGMA table_info(schema_migrations)").fetchall()]
            id_col = "id" if "id" in cols else cols[0]
            migrations = [
                str(row[0])
                for row in conn.execute(f"SELECT {id_col} FROM schema_migrations ORDER BY {id_col}").fetchall()
            ]

        row_counts: Dict[str, int] = {}
        for tbl in tables:
            row_counts[tbl] = int(conn.execute(f'SELECT COUNT(*) FROM "{tbl}"').fetchone()[0])

        write_blocked = False
        write_error_type = None
        try:
            conn.execute("CREATE TABLE _phase0_should_fail (id INTEGER)")
        except sqlite3.OperationalError as exc:
            write_blocked = "readonly" in str(exc).lower() or "read-only" in str(exc).lower()
            write_error_type = f"{exc.__class__.__name__}: {exc}"

        return {
            "ok": True,
            "mode": "read_only",
            "write_blocked": write_blocked,
            "write_error": write_error_type,
            "journal_mode": journal_mode,
            "busy_timeout": busy_timeout,
            "foreign_keys_default": fk_default,
            "foreign_keys_after_enable": fk_after_enable,
            "table_count": len(tables),
            "migration_count": len(migrations),
            "migrations": migrations,
            "tables": tables,
            "non_empty_tables": {k: v for k, v in row_counts.items() if v > 0},
        }
    finally:
        conn.close()


if __name__ == "__main__":
    print(json.dumps(run_readonly_db_check(), indent=2))
