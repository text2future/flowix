//! IPC surface of [`crate::external_watch`].

use crate::app::state::AppState;
use crate::commands::external_document::exact_existing_external_path;
use crate::external_watch::ExternalDocumentWatchState;
use tauri::Manager;

/**
 * Registering a watch resolves the path through the same authorization chain as
 * a read (stat + registry lookups + canonicalize). As a synchronous command that
 * ran on the window's main thread, so it blocked input while a document opened.
 * It now rides the bounded blocking pool like the read commands.
 */
#[tauri::command]
pub async fn watch_external_document(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    file_path: String,
    #[allow(non_snake_case)] scopePath: Option<String>,
) -> Result<String, String> {
    crate::document_io::run("watch_external", move || {
        let app_state = app.state::<AppState>();
        let watches = app.state::<ExternalDocumentWatchState>();
        let path = exact_existing_external_path(
            &file_path,
            scopePath.as_deref(),
            window.label(),
            &app_state,
        )?;
        watches.watch(window.label(), path)
    })
    .await?
}

#[tauri::command]
pub fn unwatch_external_document(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, ExternalDocumentWatchState>,
    lease_id: String,
) -> Result<(), String> {
    state.unwatch(window.label(), &lease_id)
}
