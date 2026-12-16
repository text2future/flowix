// ==================== Deletes ====================

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use tauri::{AppHandle, State};

use crate::lock_utils::read_lock;

use crate::app::state::AppState;
use crate::watcher::runtime::mark_self_write_for;
use flowix_core::NoteService;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DeleteMemoOutcome {
    Deleted,
    MissingCleaned,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PruneMissingMemoOutcome {
    Present,
    MissingCleaned,
}

struct DeletedNote {
    notebook_id: String,
    relative_path: String,
    artifact_path: Option<PathBuf>,
    outcome: DeleteMemoOutcome,
}

fn delete_note_path_internal(
    file_path: &Path,
    state: &AppState,
    app: &AppHandle,
    prune_only: bool,
    expected_notebook: Option<&str>,
) -> Result<Option<DeletedNote>, String> {
    if !file_path.is_absolute() {
        return Err("absolute note path required".into());
    }
    let (notebook_id, relative_path) = super::helpers::notebook_note_address(
        &read_lock(&state.memo_file, "memo_file"),
        file_path,
    )?
    .ok_or_else(|| "note path is outside a notebook or is not Markdown".to_string())?;
    if expected_notebook.is_some_and(|expected| expected != notebook_id) {
        return Err("note belongs to a different notebook".into());
    }
    let artifact_path =
        match crate::artifact::path_for_note(&notebook_id, &relative_path, &state.memo_file) {
            Ok(path) => path,
            Err(error) => {
                tracing::warn!(
                    notebook_id,
                    relative_path,
                    "skip plugin artifact cleanup while deleting pointer note: {error}"
                );
                None
            }
        };
    let memo_file = read_lock(&state.memo_file, "memo_file");
    let deleted = if prune_only {
        if !memo_file
            .prune_missing_note_by_path(&notebook_id, &relative_path)
            .map_err(|error| error.to_string())?
        {
            return Ok(None);
        }
        false
    } else {
        mark_self_write_for(app, file_path);
        NoteService::new(&memo_file)
            .delete(&notebook_id, &relative_path)
            .map_err(|error| error.to_string())?
    };
    drop(memo_file);
    let outcome = if deleted {
        DeleteMemoOutcome::Deleted
    } else {
        DeleteMemoOutcome::MissingCleaned
    };

    Ok(Some(DeletedNote {
        notebook_id,
        relative_path,
        artifact_path,
        outcome,
    }))
}

fn finish_note_deletion(
    deleted: DeletedNote,
    app: &AppHandle,
    in_batch: bool,
) -> DeleteMemoOutcome {
    if let Some(artifact_path) = deleted.artifact_path {
        if let Err(error) = crate::artifact::remove_path(&artifact_path) {
            tracing::warn!(path = %artifact_path.display(), "plugin artifact cleanup failed: {error}");
        }
    }
    let event = crate::events::path_change::NotebookPathDeleted::new(
        deleted.notebook_id,
        deleted.relative_path,
    );
    if in_batch {
        event.emit_in_batch(app);
    } else {
        event.emit(app);
    }
    deleted.outcome
}

fn finish_single_note_deletion(
    deleted: DeletedNote,
    state: &AppState,
    app: &AppHandle,
) -> DeleteMemoOutcome {
    crate::commands::document_list::remove_table_note_records(
        &read_lock(&state.memo_file, "memo_file"),
        &deleted.notebook_id,
        &deleted.relative_path,
    );
    finish_note_deletion(deleted, app, false)
}

#[tauri::command]
pub fn delete_memo(
    file_path: String,
    state: State<AppState>,
    app: AppHandle,
) -> Result<DeleteMemoOutcome, String> {
    let deleted =
        delete_note_path_internal(Path::new(&file_path), state.inner(), &app, false, None)?
            .ok_or_else(|| "note deletion did not complete".to_string())?;
    Ok(finish_single_note_deletion(deleted, state.inner(), &app))
}

#[tauri::command]
pub fn prune_missing_memo(
    file_path: String,
    state: State<AppState>,
    app: AppHandle,
) -> Result<PruneMissingMemoOutcome, String> {
    if let Some(deleted) =
        delete_note_path_internal(Path::new(&file_path), state.inner(), &app, true, None)?
    {
        finish_single_note_deletion(deleted, state.inner(), &app);
        Ok(PruneMissingMemoOutcome::MissingCleaned)
    } else {
        Ok(PruneMissingMemoOutcome::Present)
    }
}

/// Delete files individually, then reconcile their references with one pass over the notebook.
#[tauri::command]
pub async fn delete_memos(
    notebook_id: String,
    file_paths: Vec<PathBuf>,
    app: AppHandle,
) -> Result<usize, String> {
    use tauri::Manager;
    crate::document_io::run("delete_memos", move || {
        let state = app.state::<AppState>();
        let mut failed = 0;
        let mut unique = HashSet::new();
        let mut deleted = Vec::new();
        for path in file_paths {
            if !unique.insert(path.clone()) {
                continue;
            }
            match delete_note_path_internal(&path, state.inner(), &app, false, Some(&notebook_id)) {
                Ok(Some(note)) => deleted.push(note),
                Ok(None) => failed += 1,
                Err(error) => {
                    tracing::warn!(%error, "note deletion failed in batch");
                    failed += 1;
                }
            }
        }

        if !deleted.is_empty() {
            let paths = deleted
                .iter()
                .map(|note| note.relative_path.as_str())
                .collect();
            crate::commands::document_list::remove_table_note_records_batch(
                &read_lock(&state.memo_file, "memo_file"),
                &notebook_id,
                &paths,
            );
            for note in deleted {
                finish_note_deletion(note, &app, true);
            }
            crate::events::path_change::NotebookPathInvalidated::new(notebook_id, String::new())
                .emit(&app);
        }
        failed
    })
    .await
}
