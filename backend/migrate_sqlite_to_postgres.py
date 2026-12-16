import argparse
import os
import secrets
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

import psycopg
from psycopg import sql
from psycopg.rows import dict_row


TABLES = (
    "users",
    "otp_challenges",
    "otp_request_state",
    "rate_limits",
    "revoked_sessions",
    "media_assets",
    "posts",
    "messages",
    "message_hidden_for",
    "user_presence",
    "profiles",
    "follows",
    "post_likes",
    "comments",
    "notifications",
    "push_tokens",
    "stories",
    "story_likes",
    "story_comments",
    "follow_requests",
)
SEQUENCE_TABLES = (
    "users",
    "posts",
    "messages",
    "comments",
    "notifications",
    "stories",
    "story_comments",
    "follow_requests",
)


def migrate(source_path: Path, database_url: str) -> None:
    os.environ.setdefault("APP_ENV", "development")
    os.environ.setdefault("JWT_SECRET", secrets.token_urlsafe(48))
    os.environ.setdefault("AUTH_HASH_SECRET", secrets.token_urlsafe(48))
    os.environ["DATABASE_URL"] = database_url

    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from app.main import _initialize_database

    _initialize_database(str(source_path))

    with closing(sqlite3.connect(source_path)) as source, psycopg.connect(
        database_url, row_factory=dict_row
    ) as target:
        target_tables = set(TABLES)
        with target.cursor() as cursor:
            for table in target_tables:
                cursor.execute(
                    sql.SQL("SELECT COUNT(*) AS count FROM {}").format(sql.Identifier(table))
                )
                if cursor.fetchone()["count"]:
                    raise RuntimeError(
                        f"Target table {table!r} is not empty; refusing to merge SQLite data."
                    )

        source.row_factory = sqlite3.Row
        copied_counts = {}
        with target.cursor() as cursor:
            for table in TABLES:
                source_columns = [
                    row["name"]
                    for row in source.execute(f"PRAGMA table_info({table})").fetchall()
                ]
                if not source_columns:
                    continue
                cursor.execute(
                    sql.SQL("SELECT * FROM {} LIMIT 0").format(sql.Identifier(table))
                )
                target_columns = {column.name for column in cursor.description}
                columns = [column for column in source_columns if column in target_columns]
                if not columns:
                    continue

                insert = sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
                    sql.Identifier(table),
                    sql.SQL(", ").join(map(sql.Identifier, columns)),
                    sql.SQL(", ").join(sql.Placeholder() for _ in columns),
                )
                count = 0
                source_cursor = source.execute(f"SELECT * FROM {table}")
                while rows := source_cursor.fetchmany(500):
                    cursor.executemany(
                        insert,
                        [tuple(row[column] for column in columns) for row in rows],
                    )
                    count += len(rows)
                cursor.execute(
                    sql.SQL("SELECT COUNT(*) AS count FROM {}").format(sql.Identifier(table))
                )
                if cursor.fetchone()["count"] != count:
                    raise RuntimeError(f"Row-count mismatch while copying table {table!r}.")
                copied_counts[table] = count

            for table in SEQUENCE_TABLES:
                cursor.execute(
                    sql.SQL(
                        """
                        SELECT setval(
                            pg_get_serial_sequence(%s, 'id'),
                            COALESCE(MAX(id), 1),
                            MAX(id) IS NOT NULL
                        )
                        FROM {}
                        """
                    ).format(sql.Identifier(table)),
                    (table,),
                )

        target.commit()

    for table, count in copied_counts.items():
        print(f"{table}: {count} rows")
    print("SQLite rows copied. Media files are not included.")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Copy a SQLite database into an empty Neon/PostgreSQL database."
    )
    parser.add_argument("sqlite_file", type=Path, help="Path to the SQLite database file")
    arguments = parser.parse_args()
    database_url = os.getenv("DATABASE_URL", "").strip()
    if not arguments.sqlite_file.is_file():
        parser.error("SQLite database file does not exist")
    if not database_url.startswith(("postgres://", "postgresql://")):
        parser.error("Set DATABASE_URL to the Neon PostgreSQL connection string")
    migrate(arguments.sqlite_file, database_url)


if __name__ == "__main__":
    main()
