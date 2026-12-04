//! IPC surface of [`flowix_core::notebook_template`].
//!
//! Each command resolves the registered notebook root and delegates; the
//! extraction rules and the install lock live in the core crate.
use flowix_core::notebook_template::{
    install_template_zip, installed_template_ids, installed_template_marker,
    validate_template_archive_request, validate_template_id, NotebookTemplateArchive,
};
use serde_json::Value;
use std::path::{Path, PathBuf};
use tauri::State;

// Must match `flowix_core::notebook_template`'s package ceiling, otherwise a
// knowledge base with a full record set is rejected while downloading.
const MAX_TEMPLATE_PACKAGE_BYTES: usize = 48 * 1024 * 1024;

#[tauri::command]
pub async fn notebook_template_install_zip(
    cwd: String,
    template_id: String,
    archive: NotebookTemplateArchive,
    state: State<'_, crate::app::state::AppState>,
) -> Result<Value, crate::commands::market_package::MarketInstallError> {
    let root = super::helpers::is_registered_notebook_root(Path::new(&cwd), &state)
        .then(|| PathBuf::from(&cwd))
        .ok_or_else(|| "Notebook template install requires a registered notebook".to_string())?;
    let url = validate_template_archive_request(&template_id, &archive)?;
    let bytes =
        crate::commands::market_package::download_market_zip(url, MAX_TEMPLATE_PACKAGE_BYTES)
            .await?;
    let index_root = root.clone();
    let requested_id = template_id.clone();
    let installed_path = tokio::task::spawn_blocking(move || {
        install_template_zip(&root, &template_id, &bytes, &archive)
    })
    .await
    .map_err(|error| format!("Notebook template installation failed: {error}"))??;
    refresh_notebook_after_install(&state, &index_root).await;
    Ok(serde_json::json!({ "path": installed_path, "templateId": requested_id }))
}

/// 模板直接往磁盘写文件（含 `.flowix/database/<集合 id>/` 里的记录笔记），而文件
/// 监听跳过 `.flowix`。装完不主动重建一次，记录要等到下次启动才被索引到。
async fn refresh_notebook_after_install(
    state: &State<'_, crate::app::state::AppState>,
    root: &Path,
) {
    let memo = state.memo_file.clone();
    let root = root.to_path_buf();
    let _ = tokio::task::spawn_blocking(move || {
        let memo = memo.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let canonical = dunce::canonicalize(&root).unwrap_or(root);
        let Some(notebook) = memo
            .read_notebook_configs()
            .unwrap_or_default()
            .into_iter()
            .find(|config| {
                dunce::canonicalize(&config.path)
                    .unwrap_or_else(|_| PathBuf::from(&config.path))
                    == canonical
            })
        else {
            return;
        };
        if let Err(error) = memo.reconcile_note_index(&notebook.id) {
            tracing::warn!(
                notebook_id = %notebook.id,
                "note index refresh after template install failed: {error}"
            );
        }
        flowix_core::collection_store::refresh_catalog_best_effort(&memo, &notebook.id);
    })
    .await;
}

#[tauri::command]
pub fn notebook_template_is_installed(
    cwd: String,
    template_id: String,
    state: State<'_, crate::app::state::AppState>,
) -> Result<bool, String> {
    validate_template_id(&template_id)?;
    let root = super::helpers::is_registered_notebook_root(Path::new(&cwd), &state)
        .then(|| PathBuf::from(&cwd))
        .ok_or_else(|| "Notebook template lookup requires a registered notebook".to_string())?;
    installed_template_marker(&root, &template_id)
}

#[tauri::command]
pub fn notebook_template_list_installed(
    cwd: String,
    state: State<'_, crate::app::state::AppState>,
) -> Result<Vec<String>, String> {
    let root = super::helpers::is_registered_notebook_root(Path::new(&cwd), &state)
        .then(|| PathBuf::from(&cwd))
        .ok_or_else(|| "Notebook template lookup requires a registered notebook".to_string())?;
    installed_template_ids(&root)
}
