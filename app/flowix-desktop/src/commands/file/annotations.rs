//! PDF 批注 sidecar：应用私有 `.flowix/pdf-annotations/<hash>.json`。
//!
//! 批注不改写原 PDF，便于同步/撤销。写入路径由授权空间推导，且只接受已
//! 授权的 PDF 路径；外部传入的任意路径不能落到 sidecar 目录。

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};

use crate::app::state::AppState;
use crate::commands::helpers::can_access_scoped_file;
use flowix_core::memo_file::atomic_write_bytes;

const MAX_ANNOTATIONS_BYTES: u64 = 4 * 1024 * 1024;

/// 一个批注。矩形坐标归一化到 0..1（相对页面视口），便于缩放后复用。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfAnnotation {
    pub id: String,
    /// 1 基页码。
    pub page: u32,
    /// `highlight` | `note` | `rect`。
    pub kind: String,
    #[serde(default)]
    pub x: f64,
    #[serde(default)]
    pub y: f64,
    #[serde(default)]
    pub width: f64,
    #[serde(default)]
    pub height: f64,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub created_at: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnnotationFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    annotations: Vec<PdfAnnotation>,
}

fn annotation_path(file_path: &str, space_path: Option<&str>, state: &State<'_, AppState>) -> Result<PathBuf, String> {
    let requested = Path::new(file_path);
    if !requested.is_absolute() {
        return Err("PDF_ANNOTATION_PATH_INVALID".to_string());
    }
    let space = space_path.ok_or_else(|| "PDF_ANNOTATION_FORBIDDEN".to_string())?;
    if !can_access_scoped_file(requested, Some(space), state) {
        return Err("PDF_ANNOTATION_FORBIDDEN".to_string());
    }
    if !requested.extension().and_then(|value| value.to_str())
        .is_some_and(|value| value.eq_ignore_ascii_case("pdf")) {
        return Err("PDF_ANNOTATION_UNSUPPORTED".to_string());
    }
    let root = Path::new(space);
    let flowix_dir = root.join(".flowix");
    match fs::symlink_metadata(&flowix_dir) {
        Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
            return Err("PDF_ANNOTATION_INVALID_CONFIG".to_string());
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err("PDF_ANNOTATION_INVALID_CONFIG".to_string()),
    }
    let digest = format!("{:x}", Sha256::digest(file_path.as_bytes()));
    Ok(flowix_dir.join("pdf-annotations").join(format!("{digest}.json")))
}

fn read_file(path: &Path) -> AnnotationFile {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
        Err(_) => AnnotationFile::default(),
    }
}

/// 读取某个 PDF 的全部批注；文件不存在时返回空数组。
#[tauri::command]
pub fn read_pdf_annotations(
    file_path: String,
    space_path: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<PdfAnnotation>, String> {
    let path = annotation_path(&file_path, space_path.as_deref(), &state)?;
    Ok(read_file(&path).annotations)
}

/// 用完整批注列表覆盖写入（前端做增删改后回传整份）。
#[tauri::command]
pub async fn write_pdf_annotations(
    file_path: String,
    space_path: Option<String>,
    annotations: Vec<PdfAnnotation>,
    app: AppHandle,
) -> Result<Vec<PdfAnnotation>, String> {
    // Annotations live beside the PDF, so every save is a real write.
    crate::document_io::run("write_pdf_annotations", move || {
        let state = app.state::<AppState>();
        write_pdf_annotations_blocking(&file_path, space_path.as_deref(), annotations, &state)
    })
    .await?
}

fn write_pdf_annotations_blocking(
    file_path: &str,
    space_path: Option<&str>,
    annotations: Vec<PdfAnnotation>,
    state: &State<'_, AppState>,
) -> Result<Vec<PdfAnnotation>, String> {
    let path = annotation_path(file_path, space_path, state)?;
    let payload = AnnotationFile { version: 1, annotations: annotations.clone() };
    let bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|error| format!("PDF_ANNOTATION_SERIALIZE_FAILED: {error}"))?;
    if bytes.len() as u64 > MAX_ANNOTATIONS_BYTES {
        return Err("PDF_ANNOTATION_TOO_LARGE".to_string());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("PDF_ANNOTATION_MKDIR_FAILED: {error}"))?;
    }
    atomic_write_bytes(&path, &bytes)
        .map_err(|error| format!("PDF_ANNOTATION_WRITE_FAILED: {error}"))?;
    Ok(annotations)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn annotation_serialization_roundtrip() {
        let annotation = PdfAnnotation {
            id: "a1".to_string(), page: 3, kind: "highlight".to_string(),
            x: 0.1, y: 0.2, width: 0.5, height: 0.05,
            text: "浮力".to_string(), color: "yellow".to_string(), created_at: 123,
        };
        let payload = AnnotationFile { version: 1, annotations: vec![annotation] };
        let bytes = serde_json::to_vec(&payload).unwrap();
        let decoded: AnnotationFile = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(decoded.annotations.len(), 1);
        assert_eq!(decoded.annotations[0].page, 3);
        assert_eq!(decoded.annotations[0].text, "浮力");
    }
}
