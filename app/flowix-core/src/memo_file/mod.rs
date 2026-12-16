//! Notebook storage and Markdown file operations.
//!
//! Markdown files own note content. Rebuildable projections address notes by
//! notebook-relative path; note identity is never generated from or parsed
//! out of Markdown frontmatter.
//!
//! - `frontmatter` parses and edits authored YAML metadata.
//! - `note_index` maintains the path-keyed Note projection and path operations;
//!   it discards the old rebuildable `v2_*` projection schema on first use.
//! - `index_store` stores content-derived listing fields.
//! - `ops` contains CRUD and reconciliation operations.
//! - `versions` stores history keyed by notebook-relative path.
//!
//! `MemoIndexEntry::filename` contains the disk filename, including `.md`.
//! Nested notes also carry a notebook-relative path; resolve that path against
//! the notebook root when accessing the file.

use std::path::PathBuf;
use std::{fs::OpenOptions, io};

mod content;
mod database_layout;
mod derivation;
mod file_io;
mod file_management;
mod file_rules;
mod folder_index;
pub(crate) mod frontmatter;
mod index_store;
mod internal_migration;
mod local_migrations;
mod media_resource;
mod migration;
pub mod pdf_index;
mod note_index;
mod note_links;
mod notebook;
mod notebook_registry;
mod notebook_scan;
mod onboarding;
mod operation_locks;
mod ops;
mod pinned_entry;
mod registration;
pub mod rename_probe;
pub mod save_probe;
mod storage_repair;
pub(crate) mod time;
mod tree_display;
pub mod types;
mod versions;

pub(crate) use note_index::NoteWriteResult;
pub use note_index::{
    NoteEntry, NoteIndexReconcileReport, NoteSearchHit, NoteSummary, NoteTitleCondition,
    NoteTitleFilter, NoteTreeMetadata, NoteWriteOutcome,
};
pub use note_links::{NoteLink, NoteLinkBatch, NoteLinkPage, NoteLinkStatus};
pub use notebook_scan::{
    is_syncable_notebook_directory_path, is_syncable_notebook_file_path,
    scan_syncable_notebook_files, scan_syncable_notebook_tree, NotebookDirectoryMetadata,
    NotebookFileMetadata,
};
pub use operation_locks::{FileLockIntent, FileWriteGuard, OperationLocks};

// 公开 API re-export — 跟旧 `memo_file.rs` 的 pub use 边界一致。
pub use database_layout::{prepare_database_directory, DATABASE_DIRECTORY_NAME};
pub use derivation::{
    apply_derived_memo_fields, extract_agent_threads_from_body, extract_title_and_preview,
    extract_todos_from_body, normalize_search_tag_filter, normalize_tag_path,
    tag_path_matches_filter,
};
pub use file_io::{
    atomic_create_bytes, atomic_write_bytes, filesystem_identity, rename_file_noclobber,
    FileWriteOutcome, MergedFileWriteOutcome,
};
pub use file_management::{
    default_create_folder_for_notebook, is_notebook_resource_path,
    rebase_default_create_folder_path, resource_folder_for_notebook, validate_resource_folder,
    FileManagementPolicy, DEFAULT_RESOURCE_FOLDER,
};
pub use file_rules::EXCLUDED_DIRECTORY_NAMES;
pub use folder_index::{
    delete_folder_index_for_path, rebase_folder_index_for_move, FolderIndexEntry,
};
pub use frontmatter::{
    extract_body_content, extract_document_metadata, extract_frontmatter_properties,
    merge_frontmatter, normalize_document_tags, normalize_markdown_encoding_boundaries,
    replace_frontmatter_tags, DocumentMetadata, FrontmatterMetadataError, MergeOverrides,
};
pub use index_store::{NoteContentCommit, NoteContentRevision};
pub use internal_migration::{NotebookInternalMigrationReport, NOTEBOOK_INTERNAL_MIGRATION_KEY};
pub use local_migrations::{initialize_local_migration_table, NotebookInitializationJob};
pub use media_resource::{
    media_kind_for_path, media_resource_id, resource_catalog_id, resource_kind_for_path,
    IndexedResource, IndexedResourcePage, MediaResource, MediaResourceKind, MediaResourcePage,
    ResourceKind,
};
pub use migration::{DataMigrationReport, NotebookMigrationReport, LATEST_DATA_MIGRATION_VERSION};
pub use ops::{
    base_filename, filename_from_notebook_relative_path, notebook_path_from_relative,
    notebook_relative_path, resolve_filename_conflict, resolve_relative_filename_conflict,
    sanitize_filename_component, IsMd,
};
pub use pinned_entry::{PinnedEntry, PinnedEntryPage};
pub use storage_repair::{
    backup_database, backup_storage_file, database_file_is_corrupt, discard_database_for_runtime,
    ensure_storage_directory, is_rebuildable_storage_error, read_or_create_json,
    with_corrupt_database_rebuild, with_database_rebuild,
};
pub use tree_display::TreeVisibility;
pub use types::{
    AgentThreadItem, DeleteTagReport, Memo, MemoIndexEntry, MemoIndexFile, MemoLocation, MemoTag,
    MoveTagReport, NoteColor, Notebook, NotebookConfig, NotebookManifest, ReconcileReport,
    TodoItem,
};
pub use versions::{
    MemoVersionSource, PathArchiveSummary, PathVersionMeta, MEMO_AUTO_VERSION_INTERVAL_MS,
    MEMO_VERSION_LIMIT,
};

/// Storage façade over notebook registry, note and resource catalogs, and revisions.
/// Domain implementations live in separate modules; `NotebookRegistry` owns
/// the device-local registry path and cache.
///
/// 字段:
/// - `registry`: 用户配置目录 (`~/.flowix/`) 下的设备级笔记本注册表。
/// - Note 投影、通用资源索引和媒体属性位于
///   `<notebook>/.flowix/notebook.db`。
/// - `current_notebook_id`: 当前活跃 notebook id, `None` 表示走默认。
/// - `index_cache`: 当前 notebook 相对路径索引的内存缓存。读路径先查询 SQLite
///   `memo_index_state.last_updated`，只有版本一致才复用，保证其他进程写入可见。
///   写路径 ([`MemoFile::write_index`] / `_locked` 系列) 在 DB 写入成功后回填。
///   切 notebook 时由 [`Self::set_current_notebook`] 失效。
///   `std::sync::RwLock` 而非裸 `Option`, 因为读路径常在 `&self` 调用栈上
///   (写路径持外层 `RwLock<MemoFile>` 写锁, 读路径持外层读锁; 都需要绕过
///   借用检查写入 cache 字段)。
pub struct MemoFile {
    registry: notebook_registry::NotebookRegistry,
    current_notebook_id: Option<String>,
    /// memo index / todo metadata 跨线程 RMW 互斥锁。
    ///
    /// 写路径 (创建/改名/写 body/删除/注册/对账) 持此锁跨
    /// "rename 物理文件 + 写 memo index" 全过程, 串行化 RMW。
    /// `std::sync::Mutex` 不可重入, 内部 _locked 变体跳过自拿锁。
    current_index_io: std::sync::Mutex<()>,
    /// Memo index 内存缓存。`None` = 未加载 / 已失效；命中前会校验 DB 版本。
    index_cache: std::sync::RwLock<Option<MemoIndexFile>>,
}

pub struct CrossProcessWriteGuard {
    file: std::fs::File,
}

impl Drop for CrossProcessWriteGuard {
    fn drop(&mut self) {
        let _ = fs2::FileExt::unlock(&self.file);
    }
}

impl Default for MemoFile {
    fn default() -> Self {
        Self {
            registry: notebook_registry::NotebookRegistry::new(PathBuf::new()),
            current_notebook_id: None,
            current_index_io: std::sync::Mutex::new(()),
            index_cache: std::sync::RwLock::new(None),
        }
    }
}

impl MemoFile {
    pub fn new(config_dir: PathBuf) -> Self {
        Self {
            registry: notebook_registry::NotebookRegistry::new(config_dir),
            current_notebook_id: None,
            current_index_io: std::sync::Mutex::new(()),
            index_cache: std::sync::RwLock::new(None),
        }
    }

    pub fn file_management_policy(&self, notebook_id: &str) -> FileManagementPolicy {
        self.get_notebook_config_by_id(notebook_id)
            .map(|notebook| {
                FileManagementPolicy::from_notebook_root(std::path::Path::new(&notebook.path))
            })
            .unwrap_or_default()
    }

    pub fn operation_locks(&self) -> OperationLocks {
        OperationLocks::new(self.registry.config_dir.clone())
    }

    /// Resolve the registered notebooks touched by a filesystem path operation.
    /// Missing targets are compared through their existing parent directory.
    pub fn notebook_ids_for_paths(&self, paths: &[&std::path::Path]) -> io::Result<Vec<String>> {
        let mut resolved = Vec::with_capacity(paths.len());
        for path in paths {
            let absolute = match std::fs::canonicalize(path) {
                Ok(path) => path,
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    let parent = path.parent().ok_or_else(|| {
                        io::Error::new(io::ErrorKind::InvalidInput, "path has no parent")
                    })?;
                    let name = path.file_name().ok_or_else(|| {
                        io::Error::new(io::ErrorKind::InvalidInput, "path has no name")
                    })?;
                    std::fs::canonicalize(parent)?.join(name)
                }
                Err(error) => return Err(error),
            };
            resolved.push(absolute);
        }
        let mut ids = Vec::new();
        for notebook in self.read_notebook_configs()? {
            let Ok(root) = std::fs::canonicalize(&notebook.path) else {
                continue;
            };
            if resolved.iter().any(|path| path.starts_with(&root)) {
                ids.push(notebook.id);
            }
        }
        ids.sort();
        ids.dedup();
        Ok(ids)
    }

    pub fn with_file_write<T>(
        &self,
        notebook_id: &str,
        path: &std::path::Path,
        intent: FileLockIntent,
        operation: &str,
        write: impl FnOnce(&std::path::Path) -> io::Result<T>,
    ) -> io::Result<T> {
        let notebook = self
            .get_notebook_config_by_id(notebook_id)
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "notebook not found"))?;
        let guard = self.operation_locks().file_write(
            notebook_id,
            std::path::Path::new(&notebook.path),
            path,
            intent,
            operation,
        )?;
        let current = self.get_notebook_config_by_id(notebook_id).ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "notebook removed while waiting for file lock",
            )
        })?;
        if std::fs::canonicalize(&current.path)? != std::fs::canonicalize(&notebook.path)? {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "notebook root changed while waiting for file lock",
            ));
        }
        write(guard.path())
    }

    pub fn with_notebook_change<T>(
        &self,
        notebook_ids: &[&str],
        operation: &str,
        change: impl FnOnce() -> io::Result<T>,
    ) -> io::Result<T> {
        let _guard = self
            .operation_locks()
            .notebook_change(notebook_ids, operation)?;
        change()
    }

    /// For a path covered by multiple registered notebooks, pause mutations
    /// in all of them and verify that the registration still names the same
    /// scopes after the wait.
    pub fn with_registered_path_change<T>(
        &self,
        paths: &[&std::path::Path],
        operation: &str,
        change: impl FnOnce() -> io::Result<T>,
    ) -> io::Result<T> {
        let ids = self.notebook_ids_for_paths(paths)?;
        if ids.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "path is outside registered notebooks",
            ));
        }
        let borrowed: Vec<&str> = ids.iter().map(String::as_str).collect();
        self.with_notebook_change(&borrowed, operation, || {
            if self.notebook_ids_for_paths(paths)? != ids {
                return Err(io::Error::new(
                    io::ErrorKind::NotFound,
                    "notebook registration changed",
                ));
            }
            change()
        })
    }

    pub fn acquire_cross_process_write_lock(&self) -> io::Result<CrossProcessWriteGuard> {
        std::fs::create_dir_all(&self.registry.config_dir)?;
        const LOCK_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
        const RETRY_INTERVAL: std::time::Duration = std::time::Duration::from_millis(50);
        let file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .open(self.registry.config_dir.join(".memo-write.lock"))?;
        let started = std::time::Instant::now();
        loop {
            match fs2::FileExt::try_lock_exclusive(&file) {
                Ok(()) => break,
                // Windows reports ERROR_LOCK_VIOLATION rather than WouldBlock.
                // Compare fs2's platform-specific contention code before failing.
                Err(error)
                    if error.kind() == io::ErrorKind::WouldBlock
                        || error.raw_os_error() == fs2::lock_contended_error().raw_os_error() =>
                {
                    if started.elapsed() >= LOCK_TIMEOUT {
                        return Err(io::Error::new(
                            io::ErrorKind::TimedOut,
                            format!(
                                "timed out waiting for memo write lock after {} ms",
                                LOCK_TIMEOUT.as_millis()
                            ),
                        ));
                    }
                    std::thread::sleep(RETRY_INTERVAL);
                }
                Err(error) => return Err(error),
            }
        }
        Ok(CrossProcessWriteGuard { file })
    }

    pub fn set_current_notebook(&mut self, id: Option<String>) {
        // 切 notebook 时 DB 查询上下文会变, 旧 cache
        // 不再有效, 必须失效。 同 id 重复设置 (steady state) 时
        // cache 仍然有效, 这里用 `get_mut` 拿到独占访问再判断, 避免无谓清空。
        if self.current_notebook_id != id {
            *self.index_cache.get_mut().expect("index_cache poisoned") = None;
        }
        self.current_notebook_id = id;
    }

    /// 强制清空所有内存缓存。下次 `read_index` / `read_notebook_configs` 走
    /// 磁盘重新加载。 主要用于测试 (e.g. 外部直接 `fs::write` 改 disk 后
    /// 模拟"应用外编辑"); 生产路径不应该需要这个 ── 进程内所有
    /// memo index / notebook registry 写都过 [`Self::write_index`] /
    /// [`Self::write_notebook_configs`], cache 自动同步。
    pub fn invalidate_caches(&self) {
        if let Ok(mut g) = self.index_cache.write() {
            *g = None;
        }
        if let Ok(mut g) = self.registry.configs_cache.write() {
            *g = None;
        }
    }

    /// 返回当前 notebook id (不读磁盘, 不解析 config).
    pub fn current_notebook_id_value(&self) -> Option<String> {
        self.current_notebook_id.clone()
    }

    /// 解析当前 notebook 目录 — 优先用 `current_notebook_id` 对应的 config,
    /// 否则走 `get_default_notebook_path`。
    pub fn get_memo_base(&self) -> PathBuf {
        if let Some(ref notebook_id) = self.current_notebook_id {
            if let Some(config) = self.get_notebook_config_by_id(notebook_id) {
                return PathBuf::from(&config.path);
            }
        }
        self.get_default_notebook_path()
    }

    /// Notebook-local Flowix data root: `<notebook>/.flowix/`.
    pub fn get_flowix_dir(&self) -> PathBuf {
        self.get_memo_base().join(".flowix")
    }
}

#[cfg(test)]
mod tests;

mod workspace;
pub use workspace::{NotebookAddDir, NotebookWorkspaceConfig, NotebookWorkspaceSnapshot};
