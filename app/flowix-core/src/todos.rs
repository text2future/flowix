//! Notebook-local SQLite task store and one Markdown document per stable task ID.
//! Each Markdown file is `<id>.md` under `.flowx/todos/`; the path carries the
//! identity, the frontmatter carries editable properties (task name included),
//! and the body is the note (empty by default).

mod document;

use crate::memo_file::{atomic_create_bytes, atomic_write_bytes, rename_file_noclobber};
use rusqlite::TransactionBehavior;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

pub const MAX_TITLE_CHARS: usize = 500;
pub const MAX_NOTE_CHARS: usize = 50_000;
pub const MAX_TAG_NAME_CHARS: usize = 32;

const SCHEMA_VERSION: i64 = 6;
const ID_LENGTH: usize = 12;
const ID_ALPHABET: [char; 36] = [
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i',
    'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
];

/// Task priority. Stored as a small integer; the Markdown frontmatter keeps
/// the localized label (`高` / `中` / `低`, empty when unset) so the property is
/// readable in the document itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TodoPriority {
    None,
    Low,
    Medium,
    High,
}

impl TodoPriority {
    fn as_i64(self) -> i64 {
        match self {
            Self::None => 0,
            Self::Low => 1,
            Self::Medium => 2,
            Self::High => 3,
        }
    }

    fn from_i64(value: i64) -> Self {
        match value {
            1 => Self::Low,
            2 => Self::Medium,
            3 => Self::High,
            _ => Self::None,
        }
    }

    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_lowercase().as_str() {
            "" | "none" | "无" => Ok(Self::None),
            "low" | "低" => Ok(Self::Low),
            "medium" | "mid" | "中" => Ok(Self::Medium),
            "high" | "高" => Ok(Self::High),
            _ => Err("TODO_PRIORITY_INVALID".into()),
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::None => "",
            Self::Low => "低",
            Self::Medium => "中",
            Self::High => "高",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoTag {
    pub id: String,
    pub name: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub title: String,
    pub note: String,
    pub completed: bool,
    pub completed_at: Option<i64>,
    pub archived_at: Option<i64>,
    pub due_date: Option<String>,
    pub priority: TodoPriority,
    pub pinned: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub tag_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodosSnapshot {
    pub todos: Vec<TodoItem>,
    pub tags: Vec<TodoTag>,
}

/// `<notebook>/.flowx/todos/todos.db` — the single source of truth for one notebook's todos.
pub fn database_path(notebook_root: &Path) -> PathBuf {
    notebook_root.join(".flowx").join("todos").join("todos.db")
}

fn file_error(error: std::io::Error) -> String {
    format!("TODO_FILE_FAILED: {error}")
}

fn valid_id(id: &str) -> bool {
    id.len() == ID_LENGTH
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

// Called inside an IMMEDIATE transaction. The primary key and exclusive
// document creation remain the final guards against concurrent writers.
fn allocate_id(root: &Path, conn: &Connection) -> Result<String, String> {
    for _ in 0..32 {
        let id = nanoid::nanoid!(ID_LENGTH, &ID_ALPHABET);
        let path = database_path(root).with_file_name(format!("{id}.md"));
        let taken: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM todos WHERE id=?1)",
                [&id],
                |row| row.get(0),
            )
            .map_err(db_error)?;
        if !taken && !path.is_symlink() && !path.try_exists().map_err(file_error)? {
            return Ok(id);
        }
    }
    Err("TODO_ID_EXHAUSTED".into())
}

fn inspect_document(root: &Path, id: &str) -> Result<(PathBuf, bool), String> {
    if !valid_id(id) {
        return Err("TODO_INVALID_ID".into());
    }
    let path = database_path(root).with_file_name(format!("{id}.md"));
    match fs::symlink_metadata(&path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err("TODO_INVALID_PATH".into()),
        Ok(_) => Ok((path, true)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok((path, false)),
        Err(error) => Err(file_error(error)),
    }
}

fn document_path(root: &Path, id: &str) -> Result<PathBuf, String> {
    inspect_document(root, id).map(|(path, _)| path)
}

fn commit_document(
    root: &Path,
    tx: rusqlite::Transaction<'_>,
    id: &str,
    previous: Option<&TodoItem>,
) -> Result<Option<TodoItem>, String> {
    let path = document_path(root, id)?;
    let item = read_todo(&tx, id)?;
    let old = match fs::read(&path) {
        Ok(bytes) => Some(bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(file_error(e)),
    };
    if old.is_some() && previous.is_none() {
        return Err("TODO_DOCUMENT_EXISTS".into());
    }
    if let Some(todo) = &item {
        let text = old
            .as_deref()
            .map(std::str::from_utf8)
            .transpose()
            .map_err(|e| e.to_string())?;
        let content = document::render(&tx, todo, text)?;
        if old.is_some() {
            atomic_write_bytes(&path, content.as_bytes()).map_err(file_error)?;
        } else {
            atomic_create_bytes(&path, content.as_bytes()).map_err(file_error)?;
        }
        document::record(&tx, id, &path)?;
    } else if old.is_some() {
        fs::remove_file(&path).map_err(file_error)?;
    }
    if let Err(error) = tx.commit() {
        match old {
            Some(bytes) => atomic_write_bytes(&path, &bytes),
            None => fs::remove_file(&path),
        }
        .map_err(file_error)?;
        return Err(db_error(error));
    }
    Ok(item)
}

pub fn list(notebook_root: &Path) -> Result<TodosSnapshot, String> {
    let mut db = open(notebook_root)?;
    snapshot(&mut db, notebook_root, true)
}

fn snapshot(
    db: &mut Connection,
    notebook_root: &Path,
    check_files: bool,
) -> Result<TodosSnapshot, String> {
    // Read the rows and tags in a single snapshot, then release it before
    // touching the filesystem. The healthy path never reserves the writer.
    let conn = db.transaction().map_err(db_error)?;
    let versions = conn
        .prepare("SELECT todo_id,mtime FROM todo_documents")
        .map_err(db_error)?
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
        .map_err(db_error)?
        .collect::<rusqlite::Result<HashMap<_, _>>>()
        .map_err(db_error)?;
    let tags = read_tags(&conn)?;
    let links = read_tag_links(&conn)?;
    let mut stmt = conn
        .prepare(&format!(
            "SELECT {TODO_COLUMNS} FROM todos ORDER BY created_at DESC, rowid DESC"
        ))
        .map_err(db_error)?;
    let todos: Vec<_> = stmt
        .query_map([], map_todo_row)
        .map_err(db_error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_error)?
        .into_iter()
        .map(|mut todo| {
            todo.tag_ids = links.get(&todo.id).cloned().unwrap_or_default();
            todo
        })
        .collect();
    drop(stmt);
    conn.commit().map_err(db_error)?;

    if !check_files {
        return Ok(TodosSnapshot { todos, tags });
    }
    let mut changed = Vec::new();
    let mut missing = Vec::new();
    for todo in &todos {
        let (path, exists) = inspect_document(notebook_root, &todo.id)?;
        if !exists {
            missing.push(todo.id.as_str());
        } else if versions.get(&todo.id) != Some(&document::stamp(&path)?) {
            changed.push(todo.id.as_str());
        }
    }
    if !missing.is_empty() {
        restore_missing_documents(notebook_root, db, &missing)?;
    }
    if !changed.is_empty() {
        let mut tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(db_error)?;
        for id in changed {
            if read_todo(&tx, id)?.is_none() {
                continue;
            }
            // One unfinished frontmatter edit must not prevent other tasks from opening.
            let savepoint = tx.savepoint().map_err(db_error)?;
            match document::sync(notebook_root, &savepoint, id) {
                Ok(_) => savepoint.commit().map_err(db_error)?,
                Err(error)
                    if error.starts_with("TODO_INVALID_")
                        || error.starts_with("TODO_TAG_")
                        || error.starts_with("TODO_TITLE_")
                        || error.starts_with("TODO_DUE_DATE_")
                        || error.starts_with("TODO_PRIORITY_") =>
                {
                    tracing::warn!(%id, "Skipped malformed task document; keeping the last saved task");
                }
                Err(error) => return Err(error),
            }
        }
        tx.commit().map_err(db_error)?;
        return snapshot(db, notebook_root, false);
    }
    Ok(TodosSnapshot { todos, tags })
}

fn restore_missing_documents(
    root: &Path,
    db: &mut Connection,
    missing: &[&str],
) -> Result<(), String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    for id in missing {
        // Recheck both the row and file under the writer lock. An edit or
        // deletion may have committed since the list snapshot was captured.
        if let Some(todo) = read_todo(&tx, id)? {
            let (path, exists) = inspect_document(root, id)?;
            if !exists {
                atomic_create_bytes(&path, document::render(&tx, &todo, None)?.as_bytes())
                    .map_err(file_error)?;
                document::record(&tx, id, &path)?;
            }
        }
    }
    tx.commit().map_err(db_error)
}

pub fn create(notebook_root: &Path, title: &str) -> Result<TodoItem, String> {
    let title = normalize_title(title)?;
    let mut db = open(notebook_root)?;
    let conn = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let now = now_ms();
    let id = allocate_id(notebook_root, &conn)?;
    conn.execute(
        "INSERT INTO todos (id, title, note, completed, completed_at, archived_at, due_date, priority, pinned, created_at, updated_at)
         VALUES (?1, ?2, '', 0, NULL, NULL, NULL, 0, 0, ?3, ?3)",
        params![id, title, now],
    )
    .map_err(db_error)?;
    commit_document(notebook_root, conn, &id, None)?.ok_or_else(|| "TODO_NOT_FOUND".to_string())
}

/// Applies a partial update. `None` leaves a field untouched; an empty
/// `due_date` clears the date.
pub fn update(
    notebook_root: &Path,
    id: &str,
    title: Option<&str>,
    note: Option<&str>,
    due_date: Option<&str>,
) -> Result<TodoItem, String> {
    let title = title.map(normalize_title).transpose()?;
    let note = note.map(normalize_note).transpose()?;
    let (date_requested, date_value) = match due_date {
        Some(raw) => (1_i64, normalize_due_date(Some(raw))?),
        None => (0_i64, None),
    };
    if title.is_none() && note.is_none() && date_requested == 0 {
        let conn = open(notebook_root)?;
        return read_todo(&conn, id)?.ok_or_else(|| "TODO_NOT_FOUND".to_string());
    }
    let mut db = open(notebook_root)?;
    let conn = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let previous = document::sync(notebook_root, &conn, id)?;
    let now = now_ms();
    let changed = conn
        .execute(
            "UPDATE todos
             SET title = COALESCE(?2, title),
                 note = COALESCE(?3, note),
                 due_date = CASE WHEN ?4 = 1 THEN ?5 ELSE due_date END,
                 updated_at = ?6
             WHERE id = ?1",
            params![id, title, note, date_requested, date_value, now],
        )
        .map_err(db_error)?;
    if changed == 0 {
        return Err("TODO_NOT_FOUND".to_string());
    }
    commit_document(notebook_root, conn, id, Some(&previous))?
        .ok_or_else(|| "TODO_NOT_FOUND".to_string())
}

pub fn set_completed(notebook_root: &Path, id: &str, completed: bool) -> Result<TodoItem, String> {
    let mut db = open(notebook_root)?;
    let conn = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let previous = document::sync(notebook_root, &conn, id)?;
    let now = now_ms();
    let changed = if completed {
        conn.execute(
            "UPDATE todos SET completed = 1, completed_at = COALESCE(completed_at, ?2), updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )
    } else {
        conn.execute(
            "UPDATE todos SET completed = 0, completed_at = NULL, updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )
    }
    .map_err(db_error)?;
    if changed == 0 {
        return Err("TODO_NOT_FOUND".to_string());
    }
    commit_document(notebook_root, conn, id, Some(&previous))?
        .ok_or_else(|| "TODO_NOT_FOUND".to_string())
}

pub fn set_archived(notebook_root: &Path, id: &str, archived: bool) -> Result<TodoItem, String> {
    let mut db = open(notebook_root)?;
    let conn = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let previous = document::sync(notebook_root, &conn, id)?;
    let now = now_ms();
    let changed = if archived {
        conn.execute(
            "UPDATE todos SET archived_at = COALESCE(archived_at, ?2), updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )
    } else {
        conn.execute(
            "UPDATE todos SET archived_at = NULL, updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )
    }
    .map_err(db_error)?;
    if changed == 0 {
        return Err("TODO_NOT_FOUND".to_string());
    }
    commit_document(notebook_root, conn, id, Some(&previous))?
        .ok_or_else(|| "TODO_NOT_FOUND".to_string())
}

pub fn set_priority(
    notebook_root: &Path,
    id: &str,
    priority: TodoPriority,
) -> Result<TodoItem, String> {
    let mut db = open(notebook_root)?;
    let conn = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let previous = document::sync(notebook_root, &conn, id)?;
    let now = now_ms();
    let changed = conn
        .execute(
            "UPDATE todos SET priority = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, priority.as_i64(), now],
        )
        .map_err(db_error)?;
    if changed == 0 {
        return Err("TODO_NOT_FOUND".to_string());
    }
    commit_document(notebook_root, conn, id, Some(&previous))?
        .ok_or_else(|| "TODO_NOT_FOUND".to_string())
}

pub fn set_pinned(notebook_root: &Path, id: &str, pinned: bool) -> Result<TodoItem, String> {
    let mut db = open(notebook_root)?;
    let conn = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let previous = document::sync(notebook_root, &conn, id)?;
    let now = now_ms();
    let changed = conn
        .execute(
            "UPDATE todos SET pinned = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, pinned, now],
        )
        .map_err(db_error)?;
    if changed == 0 {
        return Err("TODO_NOT_FOUND".to_string());
    }
    commit_document(notebook_root, conn, id, Some(&previous))?
        .ok_or_else(|| "TODO_NOT_FOUND".to_string())
}

pub fn delete(notebook_root: &Path, id: &str) -> Result<(), String> {
    let mut db = open(notebook_root)?;
    let conn = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let previous = document::sync(notebook_root, &conn, id)?;
    let changed = conn
        .execute("DELETE FROM todos WHERE id = ?1", params![id])
        .map_err(db_error)?;
    if changed == 0 {
        return Err("TODO_NOT_FOUND".to_string());
    }
    commit_document(notebook_root, conn, id, Some(&previous))?;
    Ok(())
}

/// Creates a tag or returns the existing one whose name matches
/// case-insensitively.
pub fn create_tag(notebook_root: &Path, name: &str) -> Result<TodoTag, String> {
    let name = normalize_tag_name(name)?;
    let conn = open(notebook_root)?;
    if let Some(existing) = find_tag_by_name(&conn, &name)? {
        return Ok(existing);
    }
    let tag = TodoTag {
        id: format!("tag_{}", uuid::Uuid::new_v4().simple()),
        name,
        created_at: now_ms(),
    };
    match conn.execute(
        "INSERT INTO tags (id, name, created_at) VALUES (?1, ?2, ?3)",
        params![tag.id, tag.name, tag.created_at],
    ) {
        Ok(_) => Ok(tag),
        // A concurrent window inserted the same name first; reuse it.
        Err(rusqlite::Error::SqliteFailure(error, _))
            if error.code == rusqlite::ErrorCode::ConstraintViolation =>
        {
            find_tag_by_name(&conn, &tag.name)?.ok_or_else(|| "TODO_TAG_CREATE_FAILED".to_string())
        }
        Err(error) => Err(db_error(error)),
    }
}

pub fn delete_tag(notebook_root: &Path, tag_id: &str) -> Result<(), String> {
    let mut db = open(notebook_root)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let ids = tx
        .prepare("SELECT todo_id FROM todo_tags WHERE tag_id=?1")
        .map_err(db_error)?
        .query_map([tag_id], |r| r.get::<_, String>(0))
        .map_err(db_error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_error)?;
    for id in &ids {
        document::sync(notebook_root, &tx, id)?;
    }
    if tx
        .execute("DELETE FROM tags WHERE id=?1", [tag_id])
        .map_err(db_error)?
        == 0
    {
        return Err("TODO_TAG_NOT_FOUND".to_string());
    }
    let mut originals = Vec::new();
    let result = (|| {
        for id in ids {
            let task = read_todo(&tx, &id)?.ok_or("TODO_NOT_FOUND")?;
            let path = document_path(notebook_root, &id)?;
            if !path.exists() {
                continue;
            }
            let text = fs::read_to_string(&path).map_err(file_error)?;
            let content = document::render(&tx, &task, Some(&text))?;
            atomic_write_bytes(&path, content.as_bytes()).map_err(file_error)?;
            originals.push((path.clone(), text));
            document::record(&tx, &id, &path)?;
        }
        tx.commit().map_err(db_error)
    })();
    if result.is_err() {
        for (path, text) in originals {
            atomic_write_bytes(&path, text.as_bytes()).map_err(file_error)?;
        }
    }
    result
}

/// Replaces a todo's tag set. Unknown tag ids are ignored so a tag deleted in
/// another window does not fail the assignment.
pub fn set_tags(
    notebook_root: &Path,
    todo_id: &str,
    tag_ids: &[String],
) -> Result<TodoItem, String> {
    let mut conn = open(notebook_root)?;
    if read_todo(&conn, todo_id)?.is_none() {
        return Err("TODO_NOT_FOUND".to_string());
    }
    let mut unique: Vec<&str> = Vec::new();
    for tag_id in tag_ids {
        let trimmed = tag_id.trim();
        if !trimmed.is_empty() && !unique.contains(&trimmed) {
            unique.push(trimmed);
        }
    }
    let now = now_ms();
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let previous = document::sync(notebook_root, &tx, todo_id)?;
    tx.execute(
        "UPDATE todos SET updated_at=?2 WHERE id=?1",
        params![todo_id, now],
    )
    .map_err(db_error)?;
    tx.execute("DELETE FROM todo_tags WHERE todo_id = ?1", params![todo_id])
        .map_err(db_error)?;
    for (position, tag_id) in unique.into_iter().enumerate() {
        tx.execute(
            "INSERT OR IGNORE INTO todo_tags (todo_id, tag_id, position, created_at)
             SELECT ?1, id, ?4, ?3 FROM tags WHERE id = ?2",
            params![todo_id, tag_id, now, position as i64],
        )
        .map_err(db_error)?;
    }
    commit_document(notebook_root, tx, todo_id, Some(&previous))?
        .ok_or_else(|| "TODO_NOT_FOUND".to_string())
}

const TODO_COLUMNS: &str =
    "id, title, note, completed, completed_at, archived_at, due_date, priority, pinned, created_at, updated_at";

fn open(notebook_root: &Path) -> Result<Connection, String> {
    let path = database_path(notebook_root);
    let directory = notebook_root.join(".flowx");
    if directory.is_symlink() || directory.join("todos").is_symlink() || path.is_symlink() {
        return Err("TODO_INVALID_PATH".into());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("TODO_DB_OPEN_FAILED: {error}"))?;
    }
    let legacy = notebook_root.join(".flowix").join("todos.db");
    if !path.try_exists().map_err(file_error)? && legacy.try_exists().map_err(file_error)? {
        if legacy.is_symlink() || notebook_root.join(".flowix").is_symlink() {
            return Err("TODO_INVALID_PATH".into());
        }
        // Flush any old WAL before moving the closed database. Never replace
        // a destination published by another window.
        let old = Connection::open_with_flags(&legacy, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(db_error)?;
        old.busy_timeout(Duration::from_secs(5)).map_err(db_error)?;
        let mode: String = old
            .query_row("PRAGMA journal_mode=DELETE", [], |r| r.get(0))
            .map_err(db_error)?;
        if mode != "delete" {
            return Err("TODO_MIGRATION_BUSY".into());
        }
        let version: i64 = old
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(db_error)?;
        if version > SCHEMA_VERSION {
            return Err(format!("TODO_DB_VERSION_UNSUPPORTED: {version}"));
        }
        drop(old);
        if let Err(error) = rename_file_noclobber(&legacy, &path) {
            if !path.is_file() {
                return Err(file_error(error));
            }
        }
    }
    let mut conn =
        Connection::open(&path).map_err(|error| format!("TODO_DB_OPEN_FAILED: {error}"))?;
    conn.busy_timeout(Duration::from_millis(5_000))
        .map_err(db_error)?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(db_error)?;
    ensure_schema(notebook_root, &mut conn)?;
    Ok(conn)
}

fn ensure_schema(root: &Path, conn: &mut Connection) -> Result<(), String> {
    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(db_error)?;
    if version > SCHEMA_VERSION {
        return Err(format!("TODO_DB_VERSION_UNSUPPORTED: {version}"));
    }
    if version == SCHEMA_VERSION {
        return Ok(());
    }
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    tx.execute_batch(
        "PRAGMA defer_foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS todos (
             id TEXT PRIMARY KEY NOT NULL,
             title TEXT NOT NULL,
             note TEXT NOT NULL DEFAULT '',
             completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
             completed_at INTEGER,
             archived_at INTEGER,
             due_date TEXT,
             priority INTEGER NOT NULL DEFAULT 0 CHECK (priority IN (0, 1, 2, 3)),
             pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
             created_at INTEGER NOT NULL,
             updated_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS tags (
             id TEXT PRIMARY KEY NOT NULL,
             name TEXT NOT NULL,
             created_at INTEGER NOT NULL
         );
         CREATE UNIQUE INDEX IF NOT EXISTS idx_todos_tags_name_nocase ON tags(name COLLATE NOCASE);
         CREATE TABLE IF NOT EXISTS todo_tags (
             todo_id TEXT NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
             tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
             position INTEGER NOT NULL DEFAULT 0,
             created_at INTEGER NOT NULL,
             PRIMARY KEY (todo_id, tag_id)
         );
         CREATE TABLE IF NOT EXISTS todo_documents (
             todo_id TEXT PRIMARY KEY REFERENCES todos(id) ON DELETE CASCADE,
             mtime INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_todos_archive ON todos(archived_at, completed, created_at);
         CREATE INDEX IF NOT EXISTS idx_todo_tags_tag ON todo_tags(tag_id);
         ",
    )
    .map_err(db_error)?;
    let ids = tx
        .prepare("SELECT id FROM todos")
        .map_err(db_error)?
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(db_error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_error)?;
    for old in ids.into_iter().filter(|id| !valid_id(id)) {
        let new = allocate_id(root, &tx)?;
        tx.execute("UPDATE todos SET id=?1 WHERE id=?2", params![new, old])
            .map_err(db_error)?;
        tx.execute(
            "UPDATE todo_tags SET todo_id=?1 WHERE todo_id=?2",
            params![new, old],
        )
        .map_err(db_error)?;
    }
    // v5 adds priority (0 none / 1 low / 2 medium / 3 high) and pinned to the
    // task row. Older databases get the columns added in place; fresh ones
    // already created them above.
    if version < 5 {
        if !table_has_column(&tx, "todos", "priority")? {
            tx.execute_batch(
                "ALTER TABLE todos ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE todos ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;",
            )
            .map_err(db_error)?;
        }
    }
    // v4 moves the task name out of the body heading and stops storing the id
    // twice (the `<id>.md` path is the identity). Drop cached document stamps so
    // existing task files sync and migrate once even when their mtime is unchanged.
    if version < 4 {
        tx.execute("DELETE FROM todo_documents", [])
            .map_err(db_error)?;
    }
    // v6 stops rendering the system 创建时间 / 更新时间 fields into task YAML.
    // Clear document stamps so existing task files drop those fields once.
    if version < 6 {
        tx.execute("DELETE FROM todo_documents", [])
            .map_err(db_error)?;
    }
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)
        .map_err(db_error)?;
    tx.commit().map_err(db_error)
}

fn table_has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(db_error)?;
    let names = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(db_error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(db_error)?;
    Ok(names.iter().any(|name| name == column))
}

fn map_todo_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<TodoItem> {
    Ok(TodoItem {
        id: row.get(0)?,
        title: row.get(1)?,
        note: row.get(2)?,
        completed: row.get::<_, i64>(3)? != 0,
        completed_at: row.get(4)?,
        archived_at: row.get(5)?,
        due_date: row.get(6)?,
        priority: TodoPriority::from_i64(row.get::<_, i64>(7)?),
        pinned: row.get::<_, i64>(8)? != 0,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        tag_ids: Vec::new(),
    })
}

fn read_tags(conn: &Connection) -> Result<Vec<TodoTag>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, created_at FROM tags ORDER BY created_at ASC, name COLLATE NOCASE ASC")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |row| {
            Ok(TodoTag {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
            })
        })
        .map_err(db_error)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)
}

fn read_tag_links(conn: &Connection) -> Result<HashMap<String, Vec<String>>, String> {
    let mut stmt = conn
        .prepare("SELECT todo_id, tag_id FROM todo_tags ORDER BY position ASC")
        .map_err(db_error)?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(db_error)?;
    let mut links: HashMap<String, Vec<String>> = HashMap::new();
    for row in rows {
        let (todo_id, tag_id) = row.map_err(db_error)?;
        links.entry(todo_id).or_default().push(tag_id);
    }
    Ok(links)
}

fn read_todo(conn: &Connection, id: &str) -> Result<Option<TodoItem>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {TODO_COLUMNS} FROM todos WHERE id = ?1"))
        .map_err(db_error)?;
    let mut todo = stmt
        .query_row(params![id], map_todo_row)
        .optional()
        .map_err(db_error)?;
    if let Some(item) = todo.as_mut() {
        let mut tag_stmt = conn
            .prepare("SELECT tag_id FROM todo_tags WHERE todo_id = ?1 ORDER BY position ASC")
            .map_err(db_error)?;
        item.tag_ids = tag_stmt
            .query_map(params![id], |row| row.get::<_, String>(0))
            .map_err(db_error)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(db_error)?;
    }
    Ok(todo)
}

fn find_tag_by_name(conn: &Connection, name: &str) -> Result<Option<TodoTag>, String> {
    conn.query_row(
        "SELECT id, name, created_at FROM tags WHERE name = ?1 COLLATE NOCASE",
        params![name],
        |row| {
            Ok(TodoTag {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
            })
        },
    )
    .optional()
    .map_err(db_error)
}

fn normalize_title(raw: &str) -> Result<String, String> {
    let title = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        return Err("TODO_TITLE_REQUIRED".to_string());
    }
    if title.chars().count() > MAX_TITLE_CHARS {
        return Err("TODO_TITLE_TOO_LONG".to_string());
    }
    Ok(title)
}

fn normalize_note(raw: &str) -> Result<String, String> {
    let note = raw.replace("\r\n", "\n");
    if note.chars().count() > MAX_NOTE_CHARS {
        return Err("TODO_NOTE_TOO_LONG".to_string());
    }
    Ok(note)
}

fn normalize_due_date(raw: Option<&str>) -> Result<Option<String>, String> {
    let Some(value) = raw else {
        return Ok(None);
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    chrono::NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
        .map(|date| Some(date.format("%Y-%m-%d").to_string()))
        .map_err(|_| "TODO_DUE_DATE_INVALID".to_string())
}

fn normalize_tag_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_start_matches('#').trim();
    let name = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err("TODO_TAG_NAME_REQUIRED".to_string());
    }
    if name.chars().count() > MAX_TAG_NAME_CHARS {
        return Err("TODO_TAG_NAME_TOO_LONG".to_string());
    }
    Ok(name)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn db_error(error: rusqlite::Error) -> String {
    format!("TODO_DB_ERROR: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn notebook() -> tempfile::TempDir {
        tempfile::tempdir().expect("temp notebook")
    }

    #[test]
    fn creates_lists_and_persists_under_flowx_todos_directory() {
        let nb = notebook();
        let root = nb.path();
        let created = create(root, "  写周报  ").unwrap();
        assert_eq!(created.title, "写周报");
        assert_eq!(created.note, "");
        assert!(!created.completed);
        assert!(created.completed_at.is_none());
        assert!(created.archived_at.is_none());
        assert!(created.tag_ids.is_empty());

        let db = database_path(root);
        assert_eq!(db, root.join(".flowx").join("todos").join("todos.db"));
        assert!(db.is_file(), "todos.db must live under .flowx/todos");

        let snapshot = list(root).unwrap();
        assert_eq!(snapshot.todos, vec![created]);
        assert!(snapshot.tags.is_empty());
    }

    #[test]
    fn healthy_list_reads_committed_data_while_a_writer_is_active() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "保存的标题").unwrap();
        let mut db = open(root).unwrap();
        let writer = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .unwrap();
        writer
            .execute("UPDATE todos SET title='未提交' WHERE id=?1", [&item.id])
            .unwrap();

        assert_eq!(list(root).unwrap().todos, vec![item]);
        writer.rollback().unwrap();
    }

    #[test]
    fn repair_uses_the_latest_rows_and_does_not_restore_deleted_tasks() {
        let nb = notebook();
        let root = nb.path();
        let edited = create(root, "旧标题").unwrap();
        let deleted = create(root, "将删除").unwrap();
        let edited_path = document_path(root, &edited.id).unwrap();
        let deleted_path = document_path(root, &deleted.id).unwrap();
        // Both ids were observed missing by a list before these edits landed.
        fs::remove_file(&edited_path).unwrap();
        fs::remove_file(&deleted_path).unwrap();
        update(root, &edited.id, Some("新标题"), None, None).unwrap();
        fs::remove_file(&edited_path).unwrap();
        delete(root, &deleted.id).unwrap();

        let mut db = open(root).unwrap();
        restore_missing_documents(root, &mut db, &[&edited.id, &deleted.id]).unwrap();
        assert_eq!(
            crate::memo_file::extract_body_content(&fs::read_to_string(&edited_path).unwrap()),
            ""
        );
        assert!(!deleted_path.exists());
    }

    #[test]
    fn documents_follow_the_same_short_id_across_edits() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "标题").unwrap();
        assert!(valid_id(&item.id));
        assert_ne!(create(root, "标题").unwrap().id, item.id);
        let path = document_path(root, &item.id).unwrap();
        assert_eq!(
            crate::memo_file::extract_body_content(&fs::read_to_string(&path).unwrap()),
            ""
        );
        update(root, &item.id, Some("改名"), Some("备注"), None).unwrap();
        set_completed(root, &item.id, true).unwrap();
        set_archived(root, &item.id, true).unwrap();
        assert_eq!(
            crate::memo_file::extract_body_content(&fs::read_to_string(&path).unwrap()),
            "备注"
        );
        fs::remove_file(&path).unwrap();
        list(root).unwrap();
        assert_eq!(
            crate::memo_file::extract_body_content(&fs::read_to_string(&path).unwrap()),
            "备注"
        );
        delete(root, &item.id).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn native_yaml_edits_survive_list_mutations() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "初始标题").unwrap();
        let path = document_path(root, &item.id).unwrap();
        let content = fs::read_to_string(&path).unwrap();
        assert!(!content.contains("任务ID"));
        assert!(content.contains("任务名称: 初始标题"));
        assert!(content.contains("已完成: Boolean"));
        let edited = content
            .replace("tags: []", "tags: [项目]\n负责人: 小王")
            .replace("截止日期: ''", "截止日期: 2026-12-31")
            .replace("任务名称: 初始标题", "任务名称: 修改后的标题")
            .replace("已完成: false", "已完成: true");
        let body = "正文\n\n- [ ] 子任务\n\n## 参考\n[链接](https://example.org)\n";
        atomic_write_bytes(&path, format!("{edited}{body}").as_bytes()).unwrap();
        let snapshot = list(root).unwrap();
        let task = &snapshot.todos[0];
        assert_eq!(task.title, "修改后的标题");
        assert_eq!(task.note, body);
        assert!(task.completed);
        assert_eq!(task.due_date.as_deref(), Some("2026-12-31"));
        assert_eq!(snapshot.tags[0].name, "项目");
        set_completed(root, &item.id, false).unwrap();
        set_archived(root, &item.id, true).unwrap();
        delete_tag(root, &snapshot.tags[0].id).unwrap();
        let saved = fs::read_to_string(&path).unwrap();
        assert!(saved.contains("负责人: 小王"));
        assert!(saved.contains("已归档: true"));
        assert!(saved.contains("已完成: false"));
        assert!(saved.contains("tags: []"));
        assert!(saved.ends_with(body));
    }

    #[test]
    fn malformed_yaml_does_not_block_the_list_or_get_overwritten() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "未完成").unwrap();
        let path = document_path(root, &item.id).unwrap();
        let invalid = "---\n未写完: [\n---\n# 草稿";
        atomic_write_bytes(&path, invalid.as_bytes()).unwrap();
        assert_eq!(list(root).unwrap().todos[0], item);
        assert!(set_completed(root, &item.id, true).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), invalid);
    }

    #[test]
    fn migrates_v1_ids_and_links_once() {
        let nb = notebook();
        let root = nb.path();
        let db = open(root).unwrap();
        db.execute_batch("INSERT INTO todos(id,title,note,completed,created_at,updated_at) VALUES('todo_old','迁移','正文',1,10,20);
        INSERT INTO tags VALUES('tag_1','工作',10);
        INSERT INTO todo_tags VALUES('todo_old','tag_1',0,10);
        PRAGMA user_version=1;").unwrap();
        drop(db);
        let old = root.join(".flowix/todos.db");
        fs::create_dir_all(old.parent().unwrap()).unwrap();
        fs::rename(database_path(root), &old).unwrap();
        let snapshot = list(root).unwrap();
        assert!(!old.exists());
        let task = &snapshot.todos[0];
        assert!(valid_id(&task.id));
        assert_eq!(task.tag_ids, ["tag_1"]);
        assert_eq!(
            crate::memo_file::extract_body_content(
                &fs::read_to_string(document_path(root, &task.id).unwrap()).unwrap()
            ),
            "正文"
        );
        assert_eq!(list(root).unwrap(), snapshot);
    }

    #[test]
    fn file_failure_rolls_back_the_database_edit() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "原文").unwrap();
        let path = document_path(root, &item.id).unwrap();
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(update(root, &item.id, Some("新标题"), None, None).is_err());
        fs::remove_dir(&path).unwrap();
        assert_eq!(list(root).unwrap().todos[0], item);
    }

    #[test]
    fn lists_newest_first() {
        let nb = notebook();
        let root = nb.path();
        let first = create(root, "第一条").unwrap();
        std::thread::sleep(Duration::from_millis(2));
        let second = create(root, "第二条").unwrap();
        let ids: Vec<_> = list(root)
            .unwrap()
            .todos
            .into_iter()
            .map(|t| t.id)
            .collect();
        assert_eq!(ids, vec![second.id, first.id]);
    }

    #[test]
    fn rejects_blank_or_oversized_titles() {
        let nb = notebook();
        let root = nb.path();
        assert_eq!(create(root, " \n\t ").unwrap_err(), "TODO_TITLE_REQUIRED");
        let too_long = "字".repeat(MAX_TITLE_CHARS + 1);
        assert_eq!(create(root, &too_long).unwrap_err(), "TODO_TITLE_TOO_LONG");

        let item = create(root, "ok").unwrap();
        assert_eq!(
            update(root, &item.id, Some("   "), None, None).unwrap_err(),
            "TODO_TITLE_REQUIRED"
        );
    }

    #[test]
    fn updates_fields_and_clears_due_date() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "初始").unwrap();

        let updated = update(
            root,
            &item.id,
            Some("改名"),
            Some("第一行\r\n第二行"),
            Some("2026-12-31"),
        )
        .unwrap();
        assert_eq!(updated.title, "改名");
        assert_eq!(updated.note, "第一行\n第二行");
        assert_eq!(updated.due_date.as_deref(), Some("2026-12-31"));

        assert_eq!(
            update(root, &item.id, None, None, Some("2026-13-40")).unwrap_err(),
            "TODO_DUE_DATE_INVALID"
        );
        let untouched = update(root, &item.id, None, Some("只改备注"), None).unwrap();
        assert_eq!(untouched.title, "改名");
        assert_eq!(untouched.due_date.as_deref(), Some("2026-12-31"));

        let cleared = update(root, &item.id, None, None, Some("  ")).unwrap();
        assert_eq!(cleared.due_date, None);
        assert_eq!(cleared.note, "只改备注");

        let upper = update(root, &item.id, None, None, Some("2027-01-05")).unwrap();
        assert_eq!(upper.due_date.as_deref(), Some("2027-01-05"));
    }

    #[test]
    fn toggles_completion_and_archive_with_stable_timestamps() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "任务").unwrap();

        let done = set_completed(root, &item.id, true).unwrap();
        assert!(done.completed);
        let first_completed_at = done.completed_at.expect("completed_at");
        assert!(first_completed_at >= item.created_at);
        let again = set_completed(root, &item.id, true).unwrap();
        assert_eq!(again.completed_at, Some(first_completed_at));

        let reopened = set_completed(root, &item.id, false).unwrap();
        assert!(!reopened.completed);
        assert_eq!(reopened.completed_at, None);

        let archived = set_archived(root, &item.id, true).unwrap();
        let first_archived_at = archived.archived_at.expect("archived_at");
        let again_archived = set_archived(root, &item.id, true).unwrap();
        assert_eq!(again_archived.archived_at, Some(first_archived_at));

        let restored = set_archived(root, &item.id, false).unwrap();
        assert_eq!(restored.archived_at, None);

        assert_eq!(
            set_completed(root, "missing", true).unwrap_err(),
            "TODO_NOT_FOUND"
        );
        assert_eq!(
            set_archived(root, "missing", false).unwrap_err(),
            "TODO_NOT_FOUND"
        );
        assert_eq!(
            update(root, "missing", Some("x"), None, None).unwrap_err(),
            "TODO_NOT_FOUND"
        );
    }

    #[test]
    fn deletes_todo_and_cascades_tag_links() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "要被删除").unwrap();
        let tag = create_tag(root, "工作").unwrap();
        let tagged = set_tags(root, &item.id, &[tag.id.clone()]).unwrap();
        assert_eq!(tagged.tag_ids, vec![tag.id.clone()]);

        delete(root, &item.id).unwrap();
        assert!(list(root).unwrap().todos.is_empty());
        assert_eq!(
            list(root).unwrap().tags.len(),
            1,
            "deleting a todo keeps its tags"
        );
        assert_eq!(delete(root, &item.id).unwrap_err(), "TODO_NOT_FOUND");

        let conn = Connection::open(database_path(root)).unwrap();
        let links: i64 = conn
            .query_row("SELECT COUNT(*) FROM todo_tags", [], |row| row.get(0))
            .unwrap();
        assert_eq!(links, 0, "todo_tags rows must cascade with the todo");
    }

    #[test]
    fn creates_tags_idempotently_and_validates_names() {
        let nb = notebook();
        let root = nb.path();
        let work = create_tag(root, "  #工作  ").unwrap();
        assert_eq!(work.name, "工作");
        let again = create_tag(root, "工作").unwrap();
        assert_eq!(again.id, work.id);
        assert_eq!(list(root).unwrap().tags.len(), 1);

        assert_eq!(
            create_tag(root, "  ").unwrap_err(),
            "TODO_TAG_NAME_REQUIRED"
        );
        assert_eq!(
            create_tag(root, "###").unwrap_err(),
            "TODO_TAG_NAME_REQUIRED"
        );
        let too_long = "标".repeat(MAX_TAG_NAME_CHARS + 1);
        assert_eq!(
            create_tag(root, &too_long).unwrap_err(),
            "TODO_TAG_NAME_TOO_LONG"
        );

        let conn = Connection::open(database_path(root)).unwrap();
        let seeded = TodoTag {
            id: "tag_seed".into(),
            name: "Inbox".into(),
            created_at: 1,
        };
        conn.execute(
            "INSERT INTO tags (id, name, created_at) VALUES (?1, ?2, ?3)",
            params![seeded.id, seeded.name, seeded.created_at],
        )
        .unwrap();
        let existing = create_tag(root, "inbox").unwrap();
        assert_eq!(existing.id, "tag_seed", "name matching is case-insensitive");
    }

    #[test]
    fn assigns_only_existing_tags_and_preserves_order() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "带标签的任务").unwrap();
        let a = create_tag(root, "甲").unwrap();
        let b = create_tag(root, "乙").unwrap();

        let tagged = set_tags(
            root,
            &item.id,
            &[a.id.clone(), "missing".into(), b.id.clone(), a.id.clone()],
        )
        .unwrap();
        assert_eq!(tagged.tag_ids, vec![a.id.clone(), b.id.clone()]);
        assert_eq!(
            list(root).unwrap().todos[0].tag_ids,
            vec![a.id.clone(), b.id.clone()]
        );

        let cleared = set_tags(root, &item.id, &[]).unwrap();
        assert!(cleared.tag_ids.is_empty());
        assert_eq!(
            set_tags(root, "missing", &[a.id.clone()]).unwrap_err(),
            "TODO_NOT_FOUND"
        );
    }

    #[test]
    fn deleting_tag_removes_it_from_todos() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "任务").unwrap();
        let keep = create_tag(root, "保留").unwrap();
        let drop = create_tag(root, "移除").unwrap();
        set_tags(root, &item.id, &[keep.id.clone(), drop.id.clone()]).unwrap();

        delete_tag(root, &drop.id).unwrap();
        assert_eq!(
            delete_tag(root, &drop.id).unwrap_err(),
            "TODO_TAG_NOT_FOUND"
        );

        let snapshot = list(root).unwrap();
        assert_eq!(snapshot.tags, vec![keep.clone()]);
        assert_eq!(snapshot.todos[0].tag_ids, vec![keep.id]);
    }

    #[test]
    fn keeps_notebooks_isolated() {
        let first = notebook();
        let second = notebook();
        create(first.path(), "甲笔记本").unwrap();
        create(second.path(), "乙笔记本").unwrap();

        let first_titles: Vec<_> = list(first.path())
            .unwrap()
            .todos
            .into_iter()
            .map(|t| t.title)
            .collect();
        let second_titles: Vec<_> = list(second.path())
            .unwrap()
            .todos
            .into_iter()
            .map(|t| t.title)
            .collect();
        assert_eq!(first_titles, vec!["甲笔记本"]);
        assert_eq!(second_titles, vec!["乙笔记本"]);

        let item = list(first.path()).unwrap().todos.remove(0);
        assert_eq!(
            delete(second.path(), &item.id).unwrap_err(),
            "TODO_NOT_FOUND"
        );
    }

    #[test]
    fn new_tasks_have_empty_body_and_legacy_heading_documents_migrate() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "新任务").unwrap();
        let path = document_path(root, &item.id).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(!text.contains("任务ID"));
        assert!(text.contains("任务名称: 新任务"));
        assert!(!text.contains("任务ID: Text"));
        assert!(!text.contains("创建时间"));
        assert!(!text.contains("更新时间"));
        assert_eq!(crate::memo_file::extract_body_content(&text), "");

        let legacy = text
            .replace("任务名称: 新任务\n", format!("任务ID: {}\n", item.id).as_str());
        let legacy = format!("{legacy}# 旧标题\n\n旧正文");
        atomic_write_bytes(&path, legacy.as_bytes()).unwrap();
        let migrated = list(root).unwrap().todos.remove(0);
        assert_eq!(migrated.title, "旧标题");
        assert_eq!(migrated.note, "旧正文");
        let saved = fs::read_to_string(&path).unwrap();
        assert!(saved.contains("任务名称: 旧标题"));
        assert!(!saved.contains("任务ID"));
        assert_eq!(crate::memo_file::extract_body_content(&saved), "旧正文");
    }

    #[test]
    fn schema_upgrade_resyncs_cached_legacy_documents_once() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "任务").unwrap();
        let path = document_path(root, &item.id).unwrap();
        let legacy = format!(
            "---\n任务ID: {}\n已完成: false\n创建时间: 2026-01-01 00:00:00\n更新时间: 2026-01-02 00:00:00\n---\n# 旧标题\n\n旧正文",
            item.id
        );
        atomic_write_bytes(&path, legacy.as_bytes()).unwrap();
        let mut db = open(root).unwrap();
        db.execute(
            "UPDATE todo_documents SET mtime=?2 WHERE todo_id=?1",
            params![item.id, document::stamp(&path).unwrap()],
        )
        .unwrap();
        db.pragma_update(None, "user_version", 3).unwrap();
        drop(db);

        let migrated = list(root).unwrap().todos.remove(0);
        assert_eq!(migrated.title, "旧标题");
        assert_eq!(migrated.note, "旧正文");
        let saved = fs::read_to_string(&path).unwrap();
        assert!(!saved.contains("任务ID"));
        assert!(!saved.contains("创建时间"));
        assert!(!saved.contains("更新时间"));
        assert!(saved.contains("任务名称: 旧标题"));
        assert_eq!(crate::memo_file::extract_body_content(&saved), "旧正文");
    }

    #[test]
    fn sets_priority_and_pinned_and_mirrors_them_to_frontmatter() {
        let nb = notebook();
        let root = nb.path();
        let item = create(root, "重点任务").unwrap();
        assert_eq!(item.priority, TodoPriority::None);
        assert!(!item.pinned);
        let saved = set_priority(root, &item.id, TodoPriority::High).unwrap();
        assert_eq!(saved.priority, TodoPriority::High);
        let saved = set_pinned(root, &item.id, true).unwrap();
        assert!(saved.pinned);
        let path = document_path(root, &item.id).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("优先级: 高"));
        assert!(text.contains("置顶: true"));
        let edited = text
            .replace("优先级: 高", "优先级: 中")
            .replace("置顶: true", "置顶: false");
        atomic_write_bytes(&path, edited.as_bytes()).unwrap();
        let reloaded = list(root).unwrap().todos.remove(0);
        assert_eq!(reloaded.priority, TodoPriority::Medium);
        assert!(!reloaded.pinned);
        assert_eq!(set_priority(root, &item.id, TodoPriority::None).unwrap().priority, TodoPriority::None);
        assert_eq!(TodoPriority::parse("高").unwrap(), TodoPriority::High);
        assert_eq!(TodoPriority::parse("medium").unwrap(), TodoPriority::Medium);
        assert!(TodoPriority::parse("urgent").is_err());
    }

    #[test]
    fn upgrades_v4_databases_with_priority_and_pinned_columns() {
        let nb = notebook();
        let root = nb.path();
        let dir = root.join(".flowx").join("todos");
        fs::create_dir_all(&dir).unwrap();
        let conn = Connection::open(dir.join("todos.db")).unwrap();
        conn.execute_batch(
            "CREATE TABLE todos (
                 id TEXT PRIMARY KEY NOT NULL,
                 title TEXT NOT NULL,
                 note TEXT NOT NULL DEFAULT '',
                 completed INTEGER NOT NULL DEFAULT 0,
                 completed_at INTEGER,
                 archived_at INTEGER,
                 due_date TEXT,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             PRAGMA user_version = 4;
             INSERT INTO todos (id, title, note, created_at, updated_at)
             VALUES ('abcdefghijkl', '旧任务', '', 1, 1);",
        )
        .unwrap();
        drop(conn);
        atomic_write_bytes(
            &dir.join("abcdefghijkl.md"),
            "---\n任务名称: 旧任务\n---\n".as_bytes(),
        )
        .unwrap();
        let snapshot = list(root).unwrap();
        assert_eq!(snapshot.todos[0].title, "旧任务");
        assert_eq!(snapshot.todos[0].priority, TodoPriority::None);
        assert!(!snapshot.todos[0].pinned);
        assert_eq!(
            set_priority(root, "abcdefghijkl", TodoPriority::Low).unwrap().priority,
            TodoPriority::Low
        );
    }

    #[test]
    fn rejects_newer_schema_versions() {
        let nb = notebook();
        let root = nb.path();
        create(root, "版本检查").unwrap();
        let conn = Connection::open(database_path(root)).unwrap();
        conn.pragma_update(None, "user_version", 99).unwrap();
        drop(conn);
        assert!(list(root)
            .unwrap_err()
            .starts_with("TODO_DB_VERSION_UNSUPPORTED"));
    }
}
