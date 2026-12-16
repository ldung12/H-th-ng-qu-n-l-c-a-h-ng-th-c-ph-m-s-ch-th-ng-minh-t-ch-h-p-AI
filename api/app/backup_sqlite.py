"""Create a consistent SQLite backup while the API may still be running."""

from __future__ import annotations

import argparse
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from .database import db_url


def sqlite_path(database_url: str) -> Path:
    if not database_url.startswith("sqlite:///"):
        raise ValueError("This backup command supports SQLite only; use pg_dump for PostgreSQL.")
    return Path(database_url.removeprefix("sqlite:///")).resolve()


def create_backup(source_path: Path, output_dir: Path) -> Path:
    if not source_path.is_file():
        raise FileNotFoundError(f"Database file not found: {source_path}")
    output_dir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_path = output_dir / f"greenmart-{timestamp}.sqlite3"

    with sqlite3.connect(source_path) as source, sqlite3.connect(backup_path) as destination:
        source.backup(destination)
        result = destination.execute("PRAGMA integrity_check").fetchone()
        if not result or result[0] != "ok":
            raise sqlite3.DatabaseError("Backup integrity check failed")
    return backup_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Create an online SQLite backup.")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "backups",
        help="Directory where timestamped backups are stored.",
    )
    args = parser.parse_args()
    backup = create_backup(sqlite_path(db_url), args.output_dir.resolve())
    print(f"Backup created and verified: {backup}")


if __name__ == "__main__":
    main()
