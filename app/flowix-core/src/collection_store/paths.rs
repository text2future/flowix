use super::{CollectionPlacement, CollectionType, FileManagementPolicy};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

pub fn collection_type_for_path(path: &Path) -> Option<CollectionType> {
    let name = path.file_name()?.to_str()?.to_lowercase();
    if name == ".index.yaml" || name.ends_with(".index.yaml") {
        // The v2 collection type is declared in the file envelope.
        Some(CollectionType::Table)
    } else if name.ends_with(".table.yml") || name.ends_with(".table.yaml") {
        Some(CollectionType::Table)
    } else if name.ends_with(".lib.yaml") || name.ends_with(".lib.yml") {
        Some(CollectionType::MediaLibrary)
    } else if name.ends_with(".workdocs.yaml") || name.ends_with(".workdocs.yml") {
        Some(CollectionType::WorkDocuments)
    } else {
        None
    }
}
pub(super) fn discover_collection_paths(root: &Path) -> Result<HashSet<PathBuf>, String> {
    let policy = FileManagementPolicy::from_notebook_root(root);
    let mut pending = vec![root.to_owned()];
    let mut paths = HashSet::new();
    // A failed directory read aborts before deleting any trusted catalog row.
    while let Some(folder) = pending.pop() {
        for entry in fs::read_dir(&folder).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            let kind = entry.file_type().map_err(|e| e.to_string())?;
            let relative = path.strip_prefix(root).map_err(|e| e.to_string())?;
            if kind.is_symlink() || policy.is_index_hidden_at(root, relative) {
                continue;
            }
            if kind.is_dir() {
                pending.push(path);
            } else if collection_type_for_path(&path).is_some() {
                paths.insert(path);
            }
        }
    }
    Ok(paths)
}

pub(super) fn collection_path_matches_placement(
    path: &Path,
    kind: CollectionType,
    placement: CollectionPlacement,
) -> bool {
    let filename = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_lowercase();
    let has_nonempty_stem = |suffix: &str| {
        filename
            .strip_suffix(suffix)
            .is_some_and(|stem| !stem.is_empty())
    };
    match placement {
        CollectionPlacement::Folder => filename == ".index.yaml",
        CollectionPlacement::Standalone => {
            has_nonempty_stem(".index.yaml")
                || match kind {
                    CollectionType::Table => {
                        has_nonempty_stem(".table.yaml") || has_nonempty_stem(".table.yml")
                    }
                    CollectionType::MediaLibrary => {
                        has_nonempty_stem(".lib.yaml") || has_nonempty_stem(".lib.yml")
                    }
                    CollectionType::WorkDocuments => {
                        has_nonempty_stem(".workdocs.yaml") || has_nonempty_stem(".workdocs.yml")
                    }
                    // Standalone hybrid collections have no filename convention yet;
                    // folder-placement hybrids live in `.index.yaml` and match above.
                    CollectionType::Hybrid => false,
                }
        }
    }
}
pub(super) fn exact_path_exists(path: &Path) -> bool {
    path.parent()
        .and_then(|parent| fs::read_dir(parent).ok())
        .is_some_and(|entries| {
            entries
                .filter_map(Result::ok)
                .any(|entry| Some(entry.file_name().as_os_str()) == path.file_name())
        })
}
pub(super) fn exact_path_exists_checked(path: &Path) -> Result<bool, String> {
    let parent = path.parent().ok_or("INVALID_COLLECTION_PATH")?;
    let entries = match fs::read_dir(parent) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.to_string()),
    };
    for entry in entries {
        let entry = entry.map_err(|error| error.to_string())?;
        if Some(entry.file_name().as_os_str()) == path.file_name() {
            return Ok(true);
        }
    }
    Ok(false)
}
