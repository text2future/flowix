use std::path::{Component, Path};

use super::file_rules::{
    is_internal_directory_name, matches_hidden_file_pattern, EXCLUDED_DIRECTORY_NAMES,
};

/// The built-in access rules: what may be read, written, indexed and watched.
///
/// 这是**访问口径**，不是展示口径。「访问空间」里画不画某一行由
/// [`super::tree_display::TreeVisibility`] 决定，两者刻意分开：
/// `.index.yaml` 在这里必须放行（集合的读写、重命名与恢复都靠它），在展示
/// 口径里则作为文件夹元数据被隐藏。
///
#[derive(Debug, Clone, Default)]
pub struct FileManagementPolicy {
    resource_folders: Vec<String>,
}

pub const DEFAULT_RESOURCE_FOLDER: &str = "attachments";

/// A portable, single directory name at the root of the notebook.
pub fn validate_resource_folder(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && name.trim() == name
        && !name.starts_with('.')
        && !name.ends_with('.')
        && !name
            .chars()
            .any(|c| c.is_control() || "/\\<>:\"|?*".contains(c))
        && !EXCLUDED_DIRECTORY_NAMES.iter().any(|reserved| {
            *reserved != DEFAULT_RESOURCE_FOLDER && reserved.eq_ignore_ascii_case(name)
        })
        && !matches!(
            name.split('.')
                .next()
                .unwrap_or_default()
                .to_ascii_uppercase()
                .as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
}

fn resource_preferences(root: &Path) -> Option<serde_json::Value> {
    let path = root.join(".flowix/view-preferences.json");
    if std::fs::symlink_metadata(root.join(".flowix"))
        .ok()?
        .is_symlink()
        || !std::fs::symlink_metadata(&path).ok()?.is_file()
    {
        return None;
    }
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

pub fn resource_folder_for_notebook(root: &Path) -> String {
    resource_preferences(root)
        .and_then(|value| {
            value
                .get("resourceFolder")?
                .as_str()
                .filter(|name| validate_resource_folder(name))
                .map(str::to_owned)
        })
        .unwrap_or_else(|| DEFAULT_RESOURCE_FOLDER.to_owned())
}

pub fn is_notebook_resource_path(root: &Path, relative: &Path) -> bool {
    FileManagementPolicy::from_notebook_root(root).is_resource_path(relative)
}

impl FileManagementPolicy {
    /// Directory names skipped by every index and by the watcher: app
    /// internals, all dot-prefixed folders and [`EXCLUDED_DIRECTORY_NAMES`].
    /// This is the strict scope only; the tree's own row filter lives in
    /// [`super::tree_display`].
    fn is_excluded_directory_name(name: &str) -> bool {
        is_internal_directory_name(name)
            || name.starts_with('.')
            || EXCLUDED_DIRECTORY_NAMES.contains(&name)
    }

    pub fn from_notebook_root(root: &Path) -> Self {
        let Some(preferences) = resource_preferences(root) else {
            return Self::default();
        };
        let resource_folders = preferences
            .get("resourceFolder")
            .into_iter()
            .chain(
                preferences
                    .get("previousResourceFolders")
                    .and_then(serde_json::Value::as_array)
                    .into_iter()
                    .flatten(),
            )
            .filter_map(serde_json::Value::as_str)
            .filter(|name| validate_resource_folder(name))
            .map(str::to_owned)
            .collect();
        Self { resource_folders }
    }

    pub fn is_resource_path(&self, relative: &Path) -> bool {
        let Some(Component::Normal(name)) = relative.components().next() else {
            return false;
        };
        name == DEFAULT_RESOURCE_FOLDER
            || self
                .resource_folders
                .iter()
                .any(|folder| name == folder.as_str())
    }

    /// Lenient access scope: only app internals and file noise are hidden, so
    /// every folder that exists on disk stays browsable and every collection
    /// file stays readable. **Not** the tree's display filter — that one is
    /// [`super::tree_display::TreeVisibility::hides_entry`], which additionally
    /// drops `.index.yaml`.
    pub fn is_tree_hidden_at(&self, root: &Path, relative: &Path) -> bool {
        self.is_hidden_for(root, Self::scope_anchor(relative), false)
    }

    /// Lenient access scope for a directory that may already be gone from disk.
    pub fn is_tree_hidden_directory(&self, relative: &Path) -> bool {
        Self::is_hidden_directory_for(relative, false)
    }

    /// Index and watcher scope for a path resolved against `root`. Every index
    /// and the watcher share this entry point, so they cannot disagree about
    /// what is monitorable.
    pub fn is_index_hidden_at(&self, root: &Path, relative: &Path) -> bool {
        let anchor = Self::scope_anchor(relative);
        self.is_resource_path(anchor) || self.is_hidden_for(root, anchor, true)
    }

    /// Index and watcher scope for a path already known to be a directory,
    /// including directories that no longer exist on disk.
    pub fn is_index_hidden_directory(&self, relative: &Path) -> bool {
        self.is_resource_path(relative) || Self::is_hidden_directory_for(relative, true)
    }

    /// Traversal must enter the internal root to discover its database subtree.
    pub fn can_traverse_index_directory(&self, relative: &Path) -> bool {
        relative == Path::new(".flowix") || !self.is_index_hidden_directory(relative)
    }

    /// Notebook-relative user data under the otherwise private `.flowix` root.
    /// Callers must separately validate path components and symlinks.
    pub fn is_user_data_path(relative: &Path) -> bool {
        relative.starts_with(Path::new(".flowix/database"))
    }

    /// `.index.yaml` describes the folder that contains it, so access checks
    /// resolve to that folder instead of the dot-file noise rule. A root-level
    /// `.index.yaml` resolves to the notebook root, which is always visible.
    /// Callers must not special-case this file name again.
    ///
    /// 注意这个豁免只属于访问口径。展示口径（[`super::tree_display`]）不走
    /// 这里，`.index.yaml` 在树里由文件通配 `.*` 隐藏。
    fn scope_anchor(relative: &Path) -> &Path {
        let is_folder_descriptor = relative
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case(".index.yaml"));
        match (is_folder_descriptor, relative.parent()) {
            (true, Some(parent)) => parent,
            _ => relative,
        }
    }

    fn is_hidden_for(&self, root: &Path, relative: &Path, for_index: bool) -> bool {
        if Self::is_user_data_path(relative) {
            let mut ancestor = root.to_path_buf();
            for component in relative.components() {
                ancestor.push(component.as_os_str());
                if std::fs::symlink_metadata(&ancestor)
                    .is_ok_and(|metadata| metadata.file_type().is_symlink())
                {
                    return true;
                }
            }
        }
        let mut current = root.to_path_buf();
        current.push(relative);
        if std::fs::symlink_metadata(&current).is_ok_and(|metadata| metadata.is_dir()) {
            return Self::is_hidden_directory_for(relative, for_index);
        }
        self.is_hidden_path_for(relative, for_index)
    }

    fn is_hidden_path_for(&self, relative: &Path, for_index: bool) -> bool {
        let components: Vec<_> = relative.components().collect();
        for (index, component) in components.iter().enumerate() {
            let Component::Normal(name) = component else {
                return true;
            };
            if index + 1 == components.len() {
                break;
            }
            if index == 0 && Self::is_user_data_path(relative) {
                continue;
            }
            if Self::skips_directory_name(&name.to_string_lossy(), for_index) {
                return true;
            }
        }

        let Some(name) = relative.file_name() else {
            return true;
        };
        matches_hidden_file_pattern(&name.to_string_lossy())
    }

    fn is_hidden_directory_for(relative: &Path, for_index: bool) -> bool {
        for (index, component) in relative.components().enumerate() {
            let Component::Normal(name) = component else {
                return true;
            };
            if index == 0 && Self::is_user_data_path(relative) {
                continue;
            }
            if Self::skips_directory_name(&name.to_string_lossy(), for_index) {
                return true;
            }
        }
        false
    }

    /// `for_index` selects the strict rule; the lenient access scope only drops
    /// app internals.
    fn skips_directory_name(name: &str, for_index: bool) -> bool {
        if for_index {
            Self::is_excluded_directory_name(name)
        } else {
            is_internal_directory_name(name)
        }
    }
}

/// Read and validate the notebook-local default parent folder used when a
/// note creation command does not specify a destination. An empty preference
/// means the notebook root.
pub fn default_create_folder_for_notebook(root: &Path) -> Result<Option<String>, String> {
    let preferences_path = root.join(".flowix/view-preferences.json");
    let bytes = match std::fs::read(&preferences_path) {
        Ok(bytes) => Some(bytes),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            std::fs::read(root.join(".flowix/notebook.json")).ok()
        }
        Err(_) => None,
    };
    let folder = bytes
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|value| {
            value
                .get("defaultCreateFolder")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        });
    let Some(folder) = folder else {
        return Ok(None);
    };
    let trimmed = folder.trim_matches('/');
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.contains('\\') || trimmed.contains('\0') {
        return Err("INVALID_NOTEBOOK_FOLDER_PREFERENCE".to_string());
    }
    let path = Path::new(trimmed);
    if path
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err("INVALID_NOTEBOOK_FOLDER_PREFERENCE".to_string());
    }
    if is_notebook_resource_path(root, path) {
        return Ok(None);
    }
    match std::fs::metadata(root.join(path)) {
        Ok(metadata) if !metadata.is_dir() => return Ok(None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("inspect default create folder failed: {error}")),
        Ok(_) => {}
    }
    Ok(Some(path.to_string_lossy().replace('\\', "/")))
}

#[cfg(test)]
mod default_create_folder_tests {
    use super::default_create_folder_for_notebook;
    use std::fs;

    #[test]
    fn missing_default_folder_falls_back_to_root_without_creating_it() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join(".flowix")).unwrap();
        fs::write(
            root.path().join(".flowix/view-preferences.json"),
            r#"{"defaultCreateFolder":"missing/nested"}"#,
        )
        .unwrap();
        assert_eq!(
            default_create_folder_for_notebook(root.path()).unwrap(),
            None
        );
        assert!(!root.path().join("missing").exists());
        fs::create_dir_all(root.path().join("missing/nested")).unwrap();
        assert_eq!(
            default_create_folder_for_notebook(root.path())
                .unwrap()
                .as_deref(),
            Some("missing/nested")
        );
    }
}

/// Rebase the notebook-relative default create folder after the directory it
/// points at was renamed or moved.
///
/// The preference is stored as a notebook-relative path, so a rename leaves it
/// dangling and note creation silently falls back to the notebook root. A
/// rename of an ancestor directory moves the whole subtree, so the suffix below
/// the moved directory has to be preserved. Returns `None` when the preference
/// is unaffected, which keeps unrelated renames from rewriting the file.
pub fn rebase_default_create_folder_path(
    current: &str,
    previous_relative: &str,
    next_relative: &str,
) -> Option<String> {
    let current = current.trim_matches('/');
    let previous = previous_relative.trim_matches('/');
    let next = next_relative.trim_matches('/');
    if current.is_empty() || previous.is_empty() || next.is_empty() {
        return None;
    }
    if current == previous {
        return Some(next.to_string());
    }
    let suffix = current.strip_prefix(previous)?.strip_prefix('/')?;
    if suffix.is_empty() {
        return None;
    }
    Some(format!("{next}/{suffix}"))
}

#[cfg(test)]
mod rebase_default_create_folder_path_tests {
    use super::rebase_default_create_folder_path as rebase;

    #[test]
    fn rebases_the_default_folder_itself() {
        assert_eq!(rebase("笔记", "笔记", "Notes").as_deref(), Some("Notes"));
    }

    #[test]
    fn rebases_descendants_of_a_renamed_ancestor() {
        assert_eq!(
            rebase("笔记/子目录", "笔记", "Notes").as_deref(),
            Some("Notes/子目录")
        );
        assert_eq!(
            rebase("笔记/子/孙", "笔记/子", "笔记/苗").as_deref(),
            Some("笔记/苗/孙")
        );
    }

    #[test]
    fn ignores_unrelated_or_sibling_paths() {
        assert_eq!(rebase("笔记/子", "笔记/子/孙", "x"), None);
        assert_eq!(rebase("笔记2", "笔记", "Notes"), None);
        assert_eq!(rebase("其他", "笔记", "Notes"), None);
        assert_eq!(rebase("", "笔记", "Notes"), None);
        assert_eq!(rebase("笔记", "笔记", ""), None);
    }
}
