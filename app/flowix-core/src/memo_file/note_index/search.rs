//! Full-text queries and maintenance for the notebook-local FTS projection.

use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use std::{collections::HashMap, fs, io};

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};

use super::{notebook_path_from_relative, pending_note_index_refreshes, MemoFile};

const NOTE_SEARCH_FTS_VERSION: i64 = 2;

/// Search result from the rebuildable notebook-local full-text projection.
#[derive(Debug, Clone)]
pub struct NoteSearchHit {
    pub relative_path: String,
    pub title: String,
    pub snippet: String,
    pub matched_in: String,
}

/// Minimum gap between two pending-refresh repairs of the same notebook.
///
/// Search is issued per keystroke; a repair scan per keystroke is worse than
/// serving the projection that is already indexed for a few more seconds.
const NOTE_INDEX_REPAIR_WINDOW: Duration = Duration::from_secs(10);

/// Claim the repair slot for this notebook. The slot is taken even when the
/// repair is later skipped for being busy, so a saturated notebook cannot make
/// every following query attempt another scan.
fn note_index_repair_due(notebook_id: &str) -> bool {
    static LAST_REPAIR: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
    let attempts = LAST_REPAIR.get_or_init(|| Mutex::new(HashMap::new()));
    let Ok(mut last) = attempts.lock() else {
        return true;
    };
    let now = Instant::now();
    match last.get(notebook_id) {
        Some(previous) if now.duration_since(*previous) < NOTE_INDEX_REPAIR_WINDOW => false,
        _ => {
            last.insert(notebook_id.to_owned(), now);
            true
        }
    }
}

// A pass visits each relative path once. FTS5 cannot index equality on its
// UNINDEXED path column. Resolve rowids lazily, only when a pass needs FTS.
// Other connections (including a concurrent save) invalidate this snapshot.
#[derive(Default)]
pub(super) struct SearchRows {
    version: Option<i64>,
    paths: HashMap<String, SearchRow>,
}

#[derive(Clone, Copy)]
enum SearchRow {
    Unique(i64),
    Duplicate,
}

impl SearchRows {
    fn lookup(
        &mut self,
        tx: &rusqlite::Transaction<'_>,
        path: &str,
    ) -> io::Result<Option<SearchRow>> {
        let version = tx
            .query_row("PRAGMA data_version", [], |row| row.get(0))
            .map_err(io::Error::other)?;
        if self.version != Some(version) {
            self.version = None;
            self.paths.clear();
            let mut stmt = tx
                .prepare("SELECT relative_path, rowid FROM note_search_fts")
                .map_err(io::Error::other)?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
                })
                .map_err(io::Error::other)?;
            for row in rows {
                let (path, rowid) = row.map_err(io::Error::other)?;
                // Duplicate legacy entries require deletion by path.
                self.paths
                    .entry(path)
                    .and_modify(|id| *id = SearchRow::Duplicate)
                    .or_insert(SearchRow::Unique(rowid));
            }
            self.version = Some(version);
        }
        Ok(self.paths.get(path).copied())
    }
}

pub(super) fn delete_search_row(
    tx: &rusqlite::Transaction<'_>,
    path: &str,
    rows: Option<&mut SearchRows>,
) -> io::Result<()> {
    if let Some(rows) = rows {
        match rows.lookup(tx, path)? {
            None => return Ok(()),
            Some(SearchRow::Unique(id)) => {
                tx.execute(
                    "DELETE FROM note_search_fts WHERE rowid=?1 AND relative_path=?2",
                    params![id, path],
                )
                .map_err(io::Error::other)?;
                return Ok(());
            }
            Some(SearchRow::Duplicate) => {}
        }
    } else {
        // The relative path check also protects against a stale hint after a
        // downgrade, index repair, or reuse of a deleted FTS rowid.
        let deleted = tx
            .execute(
                "DELETE FROM note_search_fts
             WHERE rowid=(SELECT fts_rowid FROM note_search_rowids WHERE relative_path=?1)
             AND relative_path=?1",
                [path],
            )
            .map_err(io::Error::other)?;
        if deleted > 0 {
            return Ok(());
        }
    }
    tx.execute("DELETE FROM note_search_fts WHERE relative_path=?1", [path])
        .map_err(io::Error::other)?;
    Ok(())
}

// Save the hint in the same transaction as the FTS row. Existing databases
// populate hints as notes change; they need no upfront FTS backfill.
pub(super) fn insert_search_row(
    tx: &rusqlite::Transaction<'_>,
    path: &str,
    title: &str,
    body: &str,
    tags: &str,
    updated_at: i64,
) -> io::Result<()> {
    tx.execute(
        "INSERT INTO note_search_fts(relative_path, title, body, tags, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![path, title, body, tags, updated_at],
    )
    .map_err(io::Error::other)?;
    tx.execute(
        "INSERT INTO note_search_rowids(relative_path, fts_rowid) VALUES (?1, ?2)
         ON CONFLICT(relative_path) DO UPDATE SET fts_rowid=excluded.fts_rowid",
        params![path, tx.last_insert_rowid()],
    )
    .map_err(io::Error::other)?;
    Ok(())
}

impl MemoFile {
    pub fn search_notes(
        &self,
        notebook_id: &str,
        query: &str,
        limit: usize,
    ) -> io::Result<Vec<NoteSearchHit>> {
        self.search_notes_with_tag_filter(notebook_id, query, None, limit)
    }

    pub fn search_notes_with_tag_filter(
        &self,
        notebook_id: &str,
        query: &str,
        tag_filter: Option<&str>,
        limit: usize,
    ) -> io::Result<Vec<NoteSearchHit>> {
        let query = query.trim().to_lowercase();
        if query.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let tag_filter = tag_filter.map(str::trim).filter(|tag| !tag.is_empty());
        let conn = self.ensure_note_search_index(notebook_id)?;
        let root = self.notebook_root_for_note(notebook_id)?;
        // A pending marker means some earlier write's index update did not land.
        // Repair it before serving results, but never more than once per window:
        // search runs on every debounced keystroke, and hashing every file per
        // keystroke costs the user far more than one stale snippet. The routine
        // reconcile only re-hashes files whose size or mtime moved.
        if !pending_note_index_refreshes(&root)?.is_empty() && note_index_repair_due(notebook_id) {
            self.reconcile_note_index(notebook_id)?;
        }
        let short_query = query.chars().count() < 3;
        // SQLite LIKE already folds ASCII case, as lower() does. Leave
        // the stored text untouched to avoid copying each value in a scan.
        let (sql, query_pattern) = if short_query {
            let escaped = query
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_");
            let pattern = format!("%{escaped}%");
            (
                "SELECT relative_path, title, body, tags,
                        CASE WHEN instr(lower(title), ?2) > 0 THEN 'title'
                             WHEN instr(lower(tags), ?2) > 0 THEN 'tag'
                             ELSE 'body' END AS matched_in
                 FROM note_search_fts
                 WHERE (title LIKE ?1 ESCAPE '\\'
                    OR body LIKE ?1 ESCAPE '\\'
                    OR tags LIKE ?1 ESCAPE '\\')
                   AND (?4 IS NULL OR EXISTS (
                       SELECT 1 FROM notes n, json_each(n.tags) t
                       WHERE n.relative_path=note_search_fts.relative_path
                         AND (t.value=?4 OR substr(t.value, 1, length(?4)+1)=?4 || '/')
                   ))
                 ORDER BY updated_at DESC, relative_path ASC LIMIT ?3",
                pattern,
            )
        } else {
            let quoted = format!("\"{}\"", query.replace('"', "\"\""));
            (
                "SELECT relative_path, title, body, tags,
                        CASE WHEN instr(lower(title), ?2) > 0 THEN 'title'
                             WHEN instr(lower(tags), ?2) > 0 THEN 'tag'
                             ELSE 'body' END AS matched_in
                 FROM note_search_fts
                 WHERE note_search_fts MATCH ?1
                   AND (?4 IS NULL OR EXISTS (
                       SELECT 1 FROM notes n, json_each(n.tags) t
                       WHERE n.relative_path=note_search_fts.relative_path
                         AND (t.value=?4 OR substr(t.value, 1, length(?4)+1)=?4 || '/')
                   ))
                 ORDER BY updated_at DESC, relative_path ASC LIMIT ?3",
                quoted,
            )
        };
        let mut statement = conn.prepare(sql).map_err(io::Error::other)?;
        let rows = statement
            .query_map(
                params![query_pattern, query, limit as i64, tag_filter],
                |row| {
                    let relative_path: String = row.get(0)?;
                    let title: String = row.get(1)?;
                    let body: String = row.get(2)?;
                    let matched_in: String = row.get(4)?;
                    let snippet = body
                        .chars()
                        .take(130)
                        .collect::<String>()
                        .replace(['\r', '\n'], " ");
                    Ok(NoteSearchHit {
                        relative_path,
                        title,
                        snippet,
                        matched_in,
                    })
                },
            )
            .map_err(io::Error::other)?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(io::Error::other)
    }

    fn ensure_note_search_index(&self, notebook_id: &str) -> io::Result<Connection> {
        let root = self
            .get_notebook_config_by_id(notebook_id)
            .map(|config| std::path::PathBuf::from(config.path))
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "notebook not found"))?;
        let mut conn = self.open_note_index_connection(notebook_id)?;
        let version: Option<i64> = conn
            .query_row(
                "SELECT value FROM note_index_meta WHERE key='note_search_fts_version'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(io::Error::other)?
            .and_then(|value| value.parse().ok());
        if version == Some(NOTE_SEARCH_FTS_VERSION) {
            return Ok(conn);
        }

        // Read files outside SQLite write transactions. Each row is checked
        // against its current hash before a short, atomic FTS update.
        let notes: Vec<String> = conn
            .prepare("SELECT relative_path FROM notes ORDER BY relative_path")
            .map_err(io::Error::other)?
            .query_map([], |row| row.get(0))
            .map_err(io::Error::other)?
            .collect::<Result<_, _>>()
            .map_err(io::Error::other)?;
        let mut search_rows = SearchRows::default();
        for relative_path in notes {
            let path =
                notebook_path_from_relative(&root, &relative_path).map_err(io::Error::other)?;
            let bytes = match fs::read(&path) {
                Ok(bytes) => bytes,
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    self.refresh_note_path(notebook_id, &relative_path)?;
                    continue;
                }
                Err(error) => return Err(error),
            };
            let hash = format!("{:x}", Sha256::digest(&bytes));
            let content = String::from_utf8(bytes)
                .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(io::Error::other)?;
            let current: Option<(String, String, i64)> = tx
                .query_row(
                    "SELECT content_hash, title, updated_at FROM notes WHERE relative_path=?1",
                    params![relative_path],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .optional()
                .map_err(io::Error::other)?;
            let Some((current_hash, title, updated_at)) = current else {
                tx.commit().map_err(io::Error::other)?;
                continue;
            };
            if current_hash != hash {
                tx.commit().map_err(io::Error::other)?;
                self.refresh_note_path(notebook_id, &relative_path)?;
                continue;
            }
            if search_rows.lookup(&tx, &relative_path)?.is_some() {
                tx.commit().map_err(io::Error::other)?;
                continue;
            }
            let tags: String = tx.query_row(
                "SELECT COALESCE(group_concat(value, ' '), '') FROM notes n, json_each(n.tags) WHERE n.relative_path=?1",
                params![relative_path], |row| row.get(0),
            ).map_err(io::Error::other)?;
            insert_search_row(
                &tx,
                &relative_path,
                &title,
                &super::super::extract_body_content(&content),
                &tags,
                updated_at,
            )?;
            tx.commit().map_err(io::Error::other)?;
        }
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(io::Error::other)?;
        tx.execute("DELETE FROM note_search_fts WHERE relative_path NOT IN (SELECT relative_path FROM notes)", []).map_err(io::Error::other)?;
        tx.execute(
            "INSERT INTO note_index_meta (key, value) VALUES ('note_search_fts_version', ?1)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![NOTE_SEARCH_FTS_VERSION.to_string()],
        )
        .map_err(io::Error::other)?;
        tx.commit().map_err(io::Error::other)?;
        Ok(conn)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "manual comparison of the FTS path lookup portion of a backfill"]
    fn compare_backfill_lookups() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE VIRTUAL TABLE note_search_fts USING fts5(relative_path UNINDEXED, title, body, tags, updated_at UNINDEXED, tokenize='trigram');").unwrap();
        let tx = conn.transaction().unwrap();
        let body = "这是一些日常记录。项目开发测试文本。".repeat(38);
        for i in 0..5000 {
            tx.execute(
                "INSERT INTO note_search_fts VALUES (?1,'随记',?2,'',?3)",
                params![format!("{i}.md"), body, i],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        for batched in [false, true] {
            let start = std::time::Instant::now();
            let mut rows = SearchRows::default();
            for i in 0..5000 {
                let tx = conn
                    .transaction_with_behavior(TransactionBehavior::Immediate)
                    .unwrap();
                let path = format!("{i}.md");
                let found: bool = if batched {
                    rows.lookup(&tx, &path).unwrap().is_some()
                } else {
                    tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM note_search_fts WHERE relative_path=?1)",
                        [path],
                        |row| row.get(0),
                    )
                    .unwrap()
                };
                assert!(found);
                tx.commit().unwrap();
            }
            println!("5000 FTS lookups batched={batched}: {:?}", start.elapsed());
        }
    }

    #[test]
    fn concurrent_write_invalidates_path_lookup_and_duplicate_rows_are_removed() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("index.db");
        let mut conn = Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE VIRTUAL TABLE note_search_fts USING fts5(relative_path UNINDEXED, body);
            INSERT INTO note_search_fts VALUES ('a.md', 'first');",
        )
        .unwrap();
        let mut rows = SearchRows::default();
        let tx = conn.transaction().unwrap();
        assert!(rows.lookup(&tx, "b.md").unwrap().is_none());
        tx.commit().unwrap();

        Connection::open(&db)
            .unwrap()
            .execute_batch(
                "UPDATE note_search_fts SET relative_path='b.md' WHERE rowid=1;
             INSERT INTO note_search_fts VALUES ('a.md', 'second');
             INSERT INTO note_search_fts VALUES ('a.md', 'third');",
            )
            .unwrap();
        let tx = conn.transaction().unwrap();
        delete_search_row(&tx, "a.md", Some(&mut rows)).unwrap();
        assert_eq!(
            tx.query_row(
                "SELECT group_concat(relative_path) FROM note_search_fts",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            "b.md"
        );
        delete_search_row(&tx, "b.md", Some(&mut rows)).unwrap();
        assert_eq!(
            tx.query_row("SELECT count(*) FROM note_search_fts", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}
