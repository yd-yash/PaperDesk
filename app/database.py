import sqlite3

from flask import current_app, g


def get_db():
    """
    Get a database connection for the current application context.

    Reuses an existing connection if one is already available.
    """

    if "db" not in g:

        database_path = current_app.config["DATABASE"]

        g.db = sqlite3.connect(database_path)

        # Return rows as dictionary-like objects.
        g.db.row_factory = sqlite3.Row

        # Enable foreign key constraints.
        g.db.execute("PRAGMA foreign_keys = ON")

    return g.db


def close_db(error=None):
    """
    Close the database connection at the end of the request.
    """

    db = g.pop("db", None)

    if db is not None:
        db.close()



def init_db():
    """
    Initialize the PaperDesk database schema.
    """

    db = get_db()

    # Documents table.
    db.execute("""
        CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY,
            filename TEXT NOT NULL,
            storage_path TEXT NOT NULL,
            file_size INTEGER NOT NULL,
            uploaded_at TEXT NOT NULL
        )
    """)

    # Add display_name to existing databases if it does not exist.
    columns = db.execute(
        "PRAGMA table_info(documents)"
    ).fetchall()

    column_names = [column["name"] for column in columns]

    if "display_name" not in column_names:
        db.execute("""
            ALTER TABLE documents
            ADD COLUMN display_name TEXT NOT NULL DEFAULT ''
        """)

    # Initialize display names for existing documents.
    db.execute("""
        UPDATE documents
        SET display_name = filename
        WHERE display_name = ''
    """)

    # Notes table.
    db.execute("""
        CREATE TABLE IF NOT EXISTS notes (
            document_id TEXT PRIMARY KEY,
            content TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL,

            FOREIGN KEY (document_id)
                REFERENCES documents(id)
                ON DELETE CASCADE
        )
    """)

    # Bookmarks table.
    db.execute("""
        CREATE TABLE IF NOT EXISTS bookmarks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            document_id TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            label TEXT NOT NULL,
            created_at TEXT NOT NULL,

            FOREIGN KEY (document_id)
                REFERENCES documents(id)
                ON DELETE CASCADE,

            UNIQUE (document_id, page_number),

            CHECK (page_number >= 1)
        )
    """)


    db.commit()

