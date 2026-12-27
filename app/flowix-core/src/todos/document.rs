//! Native Markdown document for a task. The filename is its immutable identity.
//! Import editor changes before applying a list mutation, preserving custom YAML.
use super::*;
use crate::memo_file::frontmatter::FRONTMATTER_RE;
use serde_yaml::{Mapping, Value};

fn timestamp(ms: Option<i64>) -> String {
    ms.and_then(chrono::DateTime::from_timestamp_millis)
        .map(|v| {
            v.with_timezone(&chrono::Local)
                .format("%Y-%m-%d %H:%M:%S")
                .to_string()
        })
        .unwrap_or_default()
}

fn split(text: &str) -> Result<(Mapping, &str), String> {
    if let Some(parts) = FRONTMATTER_RE.captures(text) {
        let yaml = parts.get(1).unwrap().as_str();
        let fields = serde_yaml::from_str::<Option<Mapping>>(yaml)
            .map_err(|e| format!("TODO_INVALID_YAML: {e}"))?
            .unwrap_or_default();
        return Ok((fields, parts.get(2).unwrap().as_str()));
    }
    if text.starts_with("---\n") {
        return Err("TODO_INVALID_YAML".into());
    }
    Ok((Mapping::new(), text))
}

/// Task name property. The note body stays free of the duplicated heading so a
/// freshly created task opens with an empty body.
const TITLE_KEY: &str = "任务名称";
/// Legacy identity property. The stable id lives in the `<id>.md` filename, so
/// renders drop this field instead of persisting the same id twice.
const LEGACY_ID_KEY: &str = "任务ID";
/// System timestamps tracked in SQLite; kept out of the rendered YAML header.
const CREATED_AT_KEY: &str = "创建时间";
const UPDATED_AT_KEY: &str = "更新时间";

fn body_parts(body: &str) -> (Option<&str>, &str) {
    let body = body.trim_start_matches(['\n', '\r']);
    let (line, rest) = body.split_once('\n').unwrap_or((body, ""));
    let title = ["# ", "- [ ] ", "- [x] ", "- [X] "]
        .iter()
        .find_map(|prefix| line.strip_prefix(prefix))
        .map(str::trim)
        .filter(|v| !v.is_empty());
    if title.is_none() {
        return (None, body);
    }
    (
        title,
        rest.strip_prefix("\r\n")
            .or_else(|| rest.strip_prefix('\n'))
            .unwrap_or(rest),
    )
}

/// Reads the task name and note body. Documents that already carry the
/// `任务名称` property keep the whole body as the note; older documents still
/// store the title as the leading heading and are migrated on sync.
fn document_parts<'a>(props: &Mapping, body: &'a str) -> Result<(Option<String>, &'a str), String> {
    match props.get(TITLE_KEY) {
        Some(Value::String(raw)) => {
            let title = raw.trim();
            if title.is_empty() {
                return Err("TODO_TITLE_REQUIRED".into());
            }
            Ok((Some(title.to_owned()), body))
        }
        Some(_) => Err("TODO_TITLE_REQUIRED".into()),
        None => {
            let (title, note) = body_parts(body);
            Ok((title.map(str::to_owned), note))
        }
    }
}

pub(super) fn render(
    conn: &Connection,
    task: &TodoItem,
    old: Option<&str>,
) -> Result<String, String> {
    let (mut fields, body) = split(old.unwrap_or_default())?;
    let kept_body = match fields.get(TITLE_KEY).and_then(Value::as_str) {
        Some(title) if title.trim() == task.title && body == task.note => body.to_owned(),
        _ => task.note.clone(),
    };
    let names = read_tags(conn)?
        .into_iter()
        .map(|t| (t.id, t.name))
        .collect::<HashMap<_, _>>();
    let tags = task
        .tag_ids
        .iter()
        .filter_map(|id| names.get(id).cloned())
        .map(Value::String)
        .collect();
    fields.remove(&Value::String(LEGACY_ID_KEY.into()));
    // 创建 / 更新时间由数据库维护，不在任务文档的 YAML 头部展示。
    fields.remove(&Value::String(CREATED_AT_KEY.into()));
    fields.remove(&Value::String(UPDATED_AT_KEY.into()));
    for (key, value) in [
        (TITLE_KEY, Value::String(task.title.clone())),
        ("已完成", Value::Bool(task.completed)),
        (
            "截止日期",
            Value::String(task.due_date.clone().unwrap_or_default()),
        ),
        (
            "优先级",
            Value::String(task.priority.label().to_owned()),
        ),
        ("置顶", Value::Bool(task.pinned)),
        ("tags", Value::Sequence(tags)),
        ("已归档", Value::Bool(task.archived_at.is_some())),
        ("完成时间", Value::String(timestamp(task.completed_at))),
    ] {
        fields.insert(key.into(), value);
    }
    let kinds = fields
        .entry(Value::String("flowix_property_types".into()))
        .or_insert(Value::Mapping(Mapping::new()));
    if let Some(types) = kinds.as_mapping_mut() {
        types.remove(&Value::String(LEGACY_ID_KEY.into()));
        types.remove(&Value::String(CREATED_AT_KEY.into()));
        types.remove(&Value::String(UPDATED_AT_KEY.into()));
        for (key, kind) in [
            (TITLE_KEY, "Text"),
            ("已完成", "Boolean"),
            ("截止日期", "Date"),
            ("优先级", "Text"),
            ("置顶", "Boolean"),
            ("已归档", "Boolean"),
        ] {
            types.insert(key.into(), kind.into());
        }
    }
    let yaml = serde_yaml::to_string(&fields).map_err(|e| e.to_string())?;
    Ok(format!("---\n{yaml}---\n{kept_body}"))
}

pub(super) fn stamp(path: &Path) -> Result<i64, String> {
    let meta = fs::symlink_metadata(path).map_err(file_error)?;
    if !meta.is_file() {
        return Err("TODO_INVALID_PATH".into());
    }
    Ok(meta
        .modified()
        .map_err(file_error)?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as i64)
}

pub(super) fn record(conn: &Connection, id: &str, path: &Path) -> Result<(), String> {
    conn.execute(
        "INSERT OR REPLACE INTO todo_documents(todo_id,mtime) VALUES(?1,?2)",
        params![id, stamp(path)?],
    )
    .map_err(db_error)?;
    Ok(())
}

fn import_tags(conn: &Connection, id: &str, values: &[Value]) -> Result<(), String> {
    conn.execute("DELETE FROM todo_tags WHERE todo_id=?1", [id])
        .map_err(db_error)?;
    for (index, value) in values.iter().enumerate() {
        let name = normalize_tag_name(value.as_str().ok_or("TODO_INVALID_TAG")?)?;
        let tag_id = match find_tag_by_name(conn, &name)? {
            Some(tag) => tag.id,
            None => {
                let tag_id = format!("tag_{}", uuid::Uuid::new_v4().simple());
                conn.execute(
                    "INSERT INTO tags(id,name,created_at) VALUES(?1,?2,?3)",
                    params![tag_id, name, now_ms()],
                )
                .map_err(db_error)?;
                tag_id
            }
        };
        conn.execute("INSERT OR IGNORE INTO todo_tags(todo_id,tag_id,position,created_at) VALUES(?1,?2,?3,?4)",params![id,tag_id,index as i64,now_ms()]).map_err(db_error)?;
    }
    Ok(())
}

pub(super) fn sync(root: &Path, conn: &Connection, id: &str) -> Result<TodoItem, String> {
    let mut task = read_todo(conn, id)?.ok_or("TODO_NOT_FOUND")?;
    let (path, exists) = inspect_document(root, id)?;
    if !exists {
        return Ok(task);
    }
    let version = stamp(&path)?;
    let cached: Option<i64> = conn
        .query_row(
            "SELECT mtime FROM todo_documents WHERE todo_id=?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map_err(db_error)?;
    if cached == Some(version) {
        return Ok(task);
    }
    let text = fs::read_to_string(&path).map_err(file_error)?;
    let (props, body) = split(&text)?;
    let (title, note) = document_parts(&props, body)?;
    if let Some(title) = title {
        task.title = normalize_title(&title)?;
    }
    task.note = note.to_owned();
    if let Some(done) = props.get("已完成").and_then(Value::as_bool) {
        task.completed = done;
        task.completed_at = done.then(|| task.completed_at.unwrap_or_else(now_ms));
    }
    if let Some(archived) = props.get("已归档").and_then(Value::as_bool) {
        task.archived_at = archived.then(|| task.archived_at.unwrap_or_else(now_ms));
    }
    if let Some(date) = props.get("截止日期") {
        task.due_date = normalize_due_date(date.as_str())?;
    }
    if let Some(priority) = props.get("优先级") {
        let raw = priority.as_str().ok_or("TODO_PRIORITY_INVALID")?;
        task.priority = TodoPriority::parse(raw)?;
    }
    if let Some(pinned) = props.get("置顶") {
        task.pinned = pinned.as_bool().ok_or("TODO_PINNED_INVALID")?;
    }
    if let Some(tags) = props.get("tags").and_then(Value::as_sequence) {
        import_tags(conn, id, tags)?;
    }
    if cached.is_some() {
        task.updated_at = now_ms();
    }
    conn.execute("UPDATE todos SET title=?2,note=?3,completed=?4,completed_at=?5,archived_at=?6,due_date=?7,priority=?8,pinned=?9,updated_at=?10 WHERE id=?1",
        params![id,task.title,task.note,task.completed,task.completed_at,task.archived_at,task.due_date,task.priority.as_i64(),task.pinned,task.updated_at]).map_err(db_error)?;
    let task = read_todo(conn, id)?.ok_or("TODO_NOT_FOUND")?;
    if version != stamp(&path)? {
        return Err("TODO_DOCUMENT_CHANGED".into());
    }
    let legacy = !props.contains_key(TITLE_KEY) || props.contains_key(LEGACY_ID_KEY);
    if legacy {
        atomic_write_bytes(&path, render(conn, &task, Some(&text))?.as_bytes())
            .map_err(file_error)?;
    }
    record(conn, id, &path)?;
    Ok(task)
}
