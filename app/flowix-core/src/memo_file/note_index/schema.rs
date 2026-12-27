//! Opening, validating and upgrading the rebuildable SQLite note projection.

use std::collections::HashMap;
use std::io;

use rusqlite::{params, Connection, OptionalExtension};

use super::super::{note_links, with_database_rebuild, MemoFile};

const SCHEMA_VERSION: i64 = 4;

impl MemoFile {
    pub(crate) fn open_note_index_connection(&self, notebook_id: &str) -> io::Result<Connection> {
        self.open_note_index_connection_inner(notebook_id, false)
    }

    /// Upgrade an existing note index only from the version-initialization worker.
    pub fn initialize_note_index_schema(&self, notebook_id: &str) -> io::Result<()> {
        self.open_note_index_connection_inner(notebook_id, true)?;
        Ok(())
    }

    fn open_note_index_connection_inner(
        &self,
        notebook_id: &str,
        run_legacy_migrations: bool,
    ) -> io::Result<Connection> {
        let path = self.notebook_db_path(notebook_id)?;
        if run_legacy_migrations {
            with_database_rebuild(&path, || {
                self.open_note_index_connection_unchecked(notebook_id, true)
            })
        } else {
            self.open_note_index_connection_unchecked(notebook_id, false)
        }
    }

    pub(super) fn open_note_index_connection_unchecked(
        &self,
        notebook_id: &str,
        run_legacy_migrations: bool,
    ) -> io::Result<Connection> {
        let path = self.notebook_db_path(notebook_id)?;
        let mut conn = Connection::open(path).map_err(io::Error::other)?;
        conn.busy_timeout(std::time::Duration::from_secs(10))
            .map_err(io::Error::other)?;
        // `synchronous` is per-connection, so it has to be set on every open.
        // This database is a rebuildable projection (see module docs): note
        // bytes always come from Markdown, and the index is discarded and
        // rebuilt when unreadable. Under WAL, NORMAL cannot corrupt the file;
        // a power loss can only roll back the last few transactions, which the
        // next reconcile scan repairs. FULL costs one device barrier per
        // commit (measured ~4-6ms on a real barrier vs ~0.06ms for NORMAL),
        // and a note save commits once per autosave.
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;",
        )
        .map_err(io::Error::other)?;
        if !run_legacy_migrations && note_schema_is_current(&conn, notebook_id)? {
            return Ok(conn);
        }
        if run_legacy_migrations {
            discard_legacy_v2_note_projection(&mut conn)?;
        }
        conn.execute_batch("CREATE TABLE IF NOT EXISTS note_index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); \
            CREATE TABLE IF NOT EXISTS notes (relative_path TEXT PRIMARY KEY, \
              size_bytes INTEGER NOT NULL, modified_ns INTEGER, content_hash TEXT NOT NULL, \
              title TEXT NOT NULL, preview TEXT NOT NULL, thumbnail TEXT, properties_json TEXT NOT NULL, indexed_at INTEGER NOT NULL, \
              created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, \
              favorited INTEGER NOT NULL DEFAULT 0, icon TEXT, colors_json TEXT NOT NULL DEFAULT '[]', \
              filename TEXT NOT NULL DEFAULT '', filename_lower TEXT NOT NULL DEFAULT '', \
              tags TEXT NOT NULL DEFAULT '[]', todos TEXT NOT NULL DEFAULT '[]', agents TEXT NOT NULL DEFAULT '[]'); \
            CREATE TABLE IF NOT EXISTS note_content_revisions (notebook_id TEXT NOT NULL, \
              relative_path TEXT NOT NULL, content_hash TEXT NOT NULL, local_revision INTEGER NOT NULL, \
              change_id TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(notebook_id, relative_path));")
            .map_err(io::Error::other)?;
        conn.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS note_search_fts USING fts5(\
                relative_path UNINDEXED, title, body, tags, updated_at UNINDEXED,\
                tokenize='trigram'\
            );
            CREATE TABLE IF NOT EXISTS note_search_rowids (
                relative_path TEXT PRIMARY KEY NOT NULL REFERENCES notes(relative_path)
                    ON UPDATE CASCADE ON DELETE CASCADE,
                fts_rowid INTEGER NOT NULL
            ) WITHOUT ROWID;",
        )
        .map_err(io::Error::other)?;
        if run_legacy_migrations {
            for (column, definition) in [
                ("thumbnail", "TEXT"),
                ("created_at", "INTEGER NOT NULL DEFAULT 0"),
                ("updated_at", "INTEGER NOT NULL DEFAULT 0"),
                ("favorited", "INTEGER NOT NULL DEFAULT 0"),
                ("icon", "TEXT"),
                ("colors_json", "TEXT NOT NULL DEFAULT '[]'"),
                ("filename", "TEXT NOT NULL DEFAULT ''"),
                ("filename_lower", "TEXT NOT NULL DEFAULT ''"),
                ("tags", "TEXT NOT NULL DEFAULT '[]'"),
                ("todos", "TEXT NOT NULL DEFAULT '[]'"),
                ("agents", "TEXT NOT NULL DEFAULT '[]'"),
            ] {
                let mut statement = conn
                    .prepare("PRAGMA table_info(notes)")
                    .map_err(io::Error::other)?;
                let names = statement
                    .query_map([], |row| row.get::<_, String>(1))
                    .map_err(io::Error::other)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(io::Error::other)?;
                if !names.iter().any(|name| name == column) {
                    conn.execute_batch(&format!(
                        "ALTER TABLE notes ADD COLUMN {column} {definition}"
                    ))
                    .map_err(io::Error::other)?;
                }
            }
            // Older path projections stored derived values in child tables.
            // Markdown is authoritative, so do not copy these rows into the
            // new projection. Force a full parser pass before any query can
            // rely on the replacement columns, then discard the old tables.
            let has_table = |name: &str| -> io::Result<bool> {
                conn.query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
                    [name],
                    |row| row.get(0),
                )
                .map_err(io::Error::other)
            };
            let has_legacy_derived_tables = ["note_tags", "note_todos", "note_agents"]
                .into_iter()
                .try_fold(false, |found, table| {
                    Ok::<_, io::Error>(found || has_table(table)?)
                })?;
            if has_legacy_derived_tables {
                conn.execute("DELETE FROM note_index_meta WHERE key='parser_version'", [])
                    .map_err(io::Error::other)?;
            }
            conn.execute_batch("DROP TABLE IF EXISTS note_tags; DROP TABLE IF EXISTS note_todos; DROP TABLE IF EXISTS note_agents;")
                .map_err(io::Error::other)?;
        }
        note_links::initialize_schema(&mut conn)?;
        conn.execute_batch("CREATE INDEX IF NOT EXISTS idx_notes_created_page ON notes(favorited DESC, created_at DESC, relative_path DESC); \
            CREATE INDEX IF NOT EXISTS idx_notes_updated_page ON notes(favorited DESC, updated_at DESC, relative_path DESC); \
            CREATE INDEX IF NOT EXISTS idx_notes_filename_page ON notes(favorited DESC, filename_lower ASC, filename ASC, relative_path ASC);")
            .map_err(io::Error::other)?;
        conn.execute(
            "INSERT INTO note_index_meta (key, value) VALUES ('schema_version', ?1) \
                      ON CONFLICT(key) DO NOTHING",
            params![SCHEMA_VERSION.to_string()],
        )
        .map_err(io::Error::other)?;
        let stored_version: String = conn
            .query_row(
                "SELECT value FROM note_index_meta WHERE key='schema_version'",
                [],
                |row| row.get(0),
            )
            .map_err(io::Error::other)?;
        if stored_version != SCHEMA_VERSION.to_string() {
            let legacy_version = stored_version.parse::<i64>().unwrap_or(i64::MAX);
            if !run_legacy_migrations || legacy_version > SCHEMA_VERSION {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("unsupported Note index schema version: {stored_version}"),
                ));
            }
            conn.execute(
                "UPDATE note_index_meta SET value = ?1 WHERE key = 'schema_version'",
                params![SCHEMA_VERSION.to_string()],
            )
            .map_err(io::Error::other)?;
        }
        let stored_notebook: Option<String> = conn
            .query_row(
                "SELECT value FROM note_index_meta WHERE key='notebook_id'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(io::Error::other)?;
        if stored_notebook.is_some_and(|stored| stored != notebook_id) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Note index belongs to a different notebook",
            ));
        }
        conn.execute(
            "INSERT INTO note_index_meta (key, value) VALUES ('notebook_id', ?1) \
             ON CONFLICT(key) DO NOTHING",
            params![notebook_id],
        )
        .map_err(io::Error::other)?;
        Ok(conn)
    }
}

/// Inspect the database itself on every open, rather than caching a path:
/// another process may replace/rebuild the file while this process stays alive.
pub(super) fn note_schema_is_current(conn: &Connection, notebook_id: &str) -> io::Result<bool> {
    let objects: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE \
         (type='table' AND name IN ('note_index_meta', 'notes', 'note_content_revisions', 'note_search_fts', 'note_search_rowids', 'note_links', 'note_link_state')) \
         OR (type='index' AND name IN ('idx_notes_created_page', 'idx_notes_updated_page', 'idx_notes_filename_page', 'idx_note_links_target', 'idx_note_links_pending', 'idx_notes_link_filename')) \
         OR (type='trigger' AND name IN ('note_links_insert','note_links_content','note_links_move'))",
        [], |row| row.get(0),
    ).map_err(io::Error::other)?;
    if objects != 16 {
        return Ok(false);
    }
    #[cfg(windows)]
    if !conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_notes_link_path_nocase')", [], |r| r.get::<_, bool>(0)).map_err(io::Error::other)? {
        return Ok(false);
    }
    let mut statement = conn.prepare(
        "SELECT key, value FROM note_index_meta WHERE key IN ('schema_version', 'notebook_id', 'links_schema_version', 'links_parser_version')"
    ).map_err(io::Error::other)?;
    let values = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(io::Error::other)?
        .collect::<Result<HashMap<_, _>, _>>()
        .map_err(io::Error::other)?;
    let Some(version) = values.get("schema_version") else {
        return Ok(false);
    };
    if version != &SCHEMA_VERSION.to_string() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("unsupported Note index schema version: {version}"),
        ));
    }
    if values.get("links_schema_version").map(String::as_str) != Some(note_links::SCHEMA_VERSION)
        || values.get("links_parser_version") != Some(&note_links::PARSER_VERSION.to_string())
    {
        return Ok(false);
    }
    match values.get("notebook_id") {
        Some(stored) if stored == notebook_id => Ok(true),
        Some(_) => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Note index belongs to a different notebook",
        )),
        None => Ok(false),
    }
}

/// The V2 path projection is derived from Markdown. Drop its tables on first
/// use, leaving the current Note projection and unrelated notebook data intact.
fn discard_legacy_v2_note_projection(conn: &mut Connection) -> io::Result<()> {
    // Nearly every Note operation opens a connection. Keep the common path
    // read-only; take a writer reservation only while clearing legacy tables.
    let has_legacy_tables: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name IN \
             ('v2_index_meta', 'v2_notes', 'v2_note_tags', 'v2_note_todos', \
              'v2_note_agents', 'v2_note_search', 'v2_note_search_fts'))",
            [],
            |row| row.get(0),
        )
        .map_err(io::Error::other)?;
    if !has_legacy_tables {
        return Ok(());
    }

    // A concurrent opener may have already removed these tables. IF EXISTS
    // makes the transaction safe in either case. Drop FTS virtual tables by
    // their parent name so SQLite also removes their shadow tables.
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(io::Error::other)?;
    tx.execute_batch(
        "DROP TABLE IF EXISTS v2_note_search;
         DROP TABLE IF EXISTS v2_note_search_fts;
         DROP TABLE IF EXISTS v2_note_tags;
         DROP TABLE IF EXISTS v2_note_todos;
         DROP TABLE IF EXISTS v2_note_agents;
         DROP TABLE IF EXISTS v2_notes;
         DROP TABLE IF EXISTS v2_index_meta;",
    )
    .map_err(io::Error::other)?;
    tx.commit().map_err(io::Error::other)
}
