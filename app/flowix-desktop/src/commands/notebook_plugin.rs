//! IPC surface for notebook plugin pages.
//!
//! A "plugin" is a static single-file HTML page shipped inside the Plugin
//! Market UI bundle (see [`crate::plugin_market_ui`]). Installing copies that
//! bundled page into the selected notebook's `plugins/` directory, where the
//! file watcher publishes it and the local HTML preview can open it with
//! notebook scope. No network is involved: installation works offline.
use crate::app::state::AppState;
use crate::plugin_market_ui;
use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

use super::market_package::MarketInstallError;

#[tauri::command]
pub async fn notebook_plugin_install(
    app: AppHandle,
    state: State<'_, AppState>,
    cwd: String,
    plugin_id: String,
    bundle_version: Option<String>,
) -> Result<Value, MarketInstallError> {
    let root = super::helpers::is_registered_notebook_root(Path::new(&cwd), &state)
        .then(|| PathBuf::from(&cwd))
        .ok_or_else(|| "Notebook plugin install requires a registered notebook".to_string())?;
    if !plugin_market_ui::valid_plugin_id(&plugin_id) {
        return Err(MarketInstallError::new(
            "invalid_package",
            "Notebook plugin ID is invalid",
        ));
    }
    let bundle_root = app
        .path()
        .app_data_dir()
        .map_err(|error| MarketInstallError::new("installation_failed", error.to_string()))?
        .join("plugin-market-ui")
        .join(state.cloud_environment.name());
    let bundle_plugin_id = plugin_id.clone();
    let source = tokio::task::spawn_blocking(move || {
        plugin_market_ui::bundled_plugin_path(&bundle_root, &bundle_plugin_id, bundle_version.as_deref())
    })
    .await
    .map_err(|error| MarketInstallError::new("installation_failed", error.to_string()))?
    .ok_or_else(|| {
        MarketInstallError::new(
            "installation_failed",
            "Plugin page is not available in the local plugin market yet",
        )
    })?;
    let target = root.join("plugins").join(format!("{plugin_id}.html"));
    let result_path = target.display().to_string();
    tokio::task::spawn_blocking(move || install_plugin_file(&source, &target))
        .await
        .map_err(|error| MarketInstallError::new("installation_failed", error.to_string()))??;
    Ok(serde_json::json!({ "path": result_path, "pluginId": plugin_id }))
}

fn install_plugin_file(source: &Path, target: &Path) -> Result<(), String> {
    let directory = target
        .parent()
        .ok_or_else(|| "Notebook plugin install path is invalid".to_string())?;
    fs::create_dir_all(directory)
        .map_err(|error| format!("Create notebook plugin directory failed: {error}"))?;
    if let Ok(metadata) = fs::symlink_metadata(directory) {
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return Err("Notebook plugin directory must be a regular directory".to_string());
        }
    }
    if fs::symlink_metadata(target).is_ok() {
        return Err("Notebook plugin already exists".to_string());
    }
    let source_size = fs::metadata(source)
        .map_err(|error| format!("Read bundled plugin page failed: {error}"))?
        .len();
    if source_size > 16 * 1024 * 1024 {
        return Err("Plugin page exceeds its 16 MiB size limit".to_string());
    }
    let input = fs::File::open(source)
        .map_err(|error| format!("Read bundled plugin page failed: {error}"))?;
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(|error| {
            if error.kind() == io::ErrorKind::AlreadyExists {
                "Notebook plugin already exists".to_string()
            } else {
                format!("Create plugin page in the notebook failed: {error}")
            }
        })?;
    if let Err(error) = io::copy(&mut input.take(16 * 1024 * 1024 + 1), &mut output) {
        drop(output);
        let _ = fs::remove_file(target);
        return Err(format!("Copy plugin page into the notebook failed: {error}"));
    }
    if output
        .metadata()
        .map(|metadata| metadata.len() != source_size)
        .unwrap_or(true)
    {
        drop(output);
        let _ = fs::remove_file(target);
        return Err("Copied plugin page has an invalid size".to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn notebook_plugin_list_installed(
    cwd: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let root = super::helpers::is_registered_notebook_root(Path::new(&cwd), &state)
        .then(|| PathBuf::from(&cwd))
        .ok_or_else(|| "Notebook plugin lookup requires a registered notebook".to_string())?;
    Ok(installed_plugin_ids(&root))
}

#[tauri::command]
pub fn notebook_plugin_is_installed(
    cwd: String,
    plugin_id: String,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    if !plugin_market_ui::valid_plugin_id(&plugin_id) {
        return Err("Notebook plugin ID is invalid".to_string());
    }
    let root = super::helpers::is_registered_notebook_root(Path::new(&cwd), &state)
        .then(|| PathBuf::from(&cwd))
        .ok_or_else(|| "Notebook plugin lookup requires a registered notebook".to_string())?;
    Ok(root
        .join("plugins")
        .join(format!("{plugin_id}.html"))
        .is_file())
}

/// Installed plugin IDs are the stems of the notebook's own `plugins/*.html`;
/// the page passes plugin IDs when installing, so scanning keeps both sides in
/// sync without a separate marker file.
fn installed_plugin_ids(root: &Path) -> Vec<String> {
    let entries = match fs::read_dir(root.join("plugins")) {
        Ok(entries) => entries,
        Err(_) => return Vec::new(),
    };
    let mut ids = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        let Some(stem) = name.strip_suffix(".html") else {
            continue;
        };
        if plugin_market_ui::valid_plugin_id(stem) {
            ids.push(stem.to_string());
        }
    }
    ids.sort();
    ids.dedup();
    ids
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installed_ids_are_scanned_from_valid_html_stems() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().to_path_buf();
        let plugins = root.join("plugins");
        fs::create_dir_all(&plugins).unwrap();
        fs::write(plugins.join("workbench.html"), "<html></html>").unwrap();
        fs::write(plugins.join("Bad Name.html"), "<html></html>").unwrap();
        fs::write(plugins.join("notes.md"), "").unwrap();
        fs::create_dir_all(plugins.join("nested")).unwrap();
        assert_eq!(installed_plugin_ids(&root), vec!["workbench".to_string()]);
        assert_eq!(installed_plugin_ids(&directory.path().join("missing")), Vec::<String>::new());
    }

    #[tokio::test]
    async fn install_refuses_to_overwrite_an_existing_plugin() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source.html");
        fs::write(&source, "<html></html>").unwrap();
        let target = directory.path().join("plugins").join("workbench.html");
        install_plugin_file(&source, &target).unwrap();
        let error = install_plugin_file(&source, &target).unwrap_err();
        assert!(error.contains("already exists"));
    }
}
