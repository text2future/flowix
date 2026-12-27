//! Todo IPC commands backed by `<notebook>/.flowx/todos/todos.db`.
//!
//! The store lives in [`flowix_core::todos`]; this module resolves the
//! notebook root from the registry and moves every SQLite call off the event
//! loop. Commands stay thin so the core module can be tested without Tauri.

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use flowix_core::memo_file::MemoFile;
use flowix_core::todos::{TodoItem, TodoPriority, TodoTag, TodosSnapshot};
use tauri::State;

use crate::app::state::AppState;
use crate::lock_utils::read_lock;

fn resolve_notebook_root(
    memo: &Arc<RwLock<MemoFile>>,
    notebook_id: &str,
) -> Result<PathBuf, String> {
    let memo = read_lock(memo, "memo_file");
    memo.get_notebook_config_by_id(notebook_id)
        .map(|config| PathBuf::from(config.path))
        .ok_or_else(|| "NOTEBOOK_NOT_FOUND".to_string())
}

async fn run_blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| format!("TODO_TASK_FAILED: {error}"))?
}

#[tauri::command]
pub async fn todos_list(
    notebook_id: String,
    state: State<'_, AppState>,
) -> Result<TodosSnapshot, String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::list(&root)
    })
    .await
}

#[tauri::command]
pub async fn todos_create(
    notebook_id: String,
    title: String,
    state: State<'_, AppState>,
) -> Result<TodoItem, String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::create(&root, &title)
    })
    .await
}

/// `None` leaves a field untouched; `dueDate: ""` clears the due date.
#[tauri::command]
pub async fn todos_update(
    notebook_id: String,
    id: String,
    title: Option<String>,
    note: Option<String>,
    due_date: Option<String>,
    state: State<'_, AppState>,
) -> Result<TodoItem, String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::update(
            &root,
            &id,
            title.as_deref(),
            note.as_deref(),
            due_date.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn todos_set_completed(
    notebook_id: String,
    id: String,
    completed: bool,
    state: State<'_, AppState>,
) -> Result<TodoItem, String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::set_completed(&root, &id, completed)
    })
    .await
}

#[tauri::command]
pub async fn todos_set_archived(
    notebook_id: String,
    id: String,
    archived: bool,
    state: State<'_, AppState>,
) -> Result<TodoItem, String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::set_archived(&root, &id, archived)
    })
    .await
}

#[tauri::command]
pub async fn todos_set_priority(
    notebook_id: String,
    id: String,
    priority: String,
    state: State<'_, AppState>,
) -> Result<TodoItem, String> {
    let priority = TodoPriority::parse(&priority)?;
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::set_priority(&root, &id, priority)
    })
    .await
}

#[tauri::command]
pub async fn todos_set_pinned(
    notebook_id: String,
    id: String,
    pinned: bool,
    state: State<'_, AppState>,
) -> Result<TodoItem, String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::set_pinned(&root, &id, pinned)
    })
    .await
}

#[tauri::command]
pub async fn todos_delete(
    notebook_id: String,
    id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::delete(&root, &id)
    })
    .await
}

#[tauri::command]
pub async fn todos_tags_create(
    notebook_id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<TodoTag, String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::create_tag(&root, &name)
    })
    .await
}

#[tauri::command]
pub async fn todos_tags_delete(
    notebook_id: String,
    tag_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::delete_tag(&root, &tag_id)
    })
    .await
}

#[tauri::command]
pub async fn todos_set_tags(
    notebook_id: String,
    id: String,
    tag_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<TodoItem, String> {
    let memo = state.memo_file.clone();
    run_blocking(move || {
        let root = resolve_notebook_root(&memo, &notebook_id)?;
        flowix_core::todos::set_tags(&root, &id, &tag_ids)
    })
    .await
}
