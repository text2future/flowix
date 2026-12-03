//! 跨 PDF 全文检索命令。文本由前端 PDF.js 抽取后传入，Rust 只负责索引与查询。

use tauri::{AppHandle, Manager};

use crate::app::state::AppState;
use crate::lock_utils::read_lock;
use flowix_core::memo_file::pdf_index::{PdfPageText as CorePdfPageText, PdfSourceFingerprint, pdf_relative_path};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfPageTextInput {
    pub page: u32,
    pub text: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSearchHit {
    pub notebook_id: String,
    pub relative_path: String,
    pub page: u32,
    pub snippet: String,
}

/// 覆盖写入某个 PDF 的全文索引。filePath 必须是 notebook 内的绝对路径。
#[tauri::command]
pub async fn index_pdf_pages(
    notebook_id: String,
    notebook_path: String,
    file_path: String,
    pages: Vec<PdfPageTextInput>,
    app: AppHandle,
) -> Result<usize, String> {
    let relative = pdf_relative_path(
        std::path::Path::new(&file_path),
        std::path::Path::new(&notebook_path),
    ).ok_or_else(|| "PDF_INDEX_PATH_INVALID: file is outside its notebook".to_string())?;
    let memo_file = app.state::<AppState>().memo_file.clone();
    let page_count = pages.len();
    tauri::async_runtime::spawn_blocking(move || {
        // 指纹在索引写入的同一时刻读，保证「这份文本」与「这个版本的文件」一一对应。
        let source = PdfSourceFingerprint::from_path(std::path::Path::new(&file_path))
            .map_err(|error| error.to_string())?;
        let memo_file = read_lock(&memo_file, "memo_file");
        let pages: Vec<CorePdfPageText> = pages
            .into_iter()
            .map(|page| CorePdfPageText { page: page.page, text: page.text })
            .collect();
        memo_file.index_pdf_pages(&notebook_id, &relative, &pages, source)
            .map_err(|error| error.to_string())?;
        Ok(page_count)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 磁盘上的 PDF 是否已经按当前版本建过索引；false 时前端才需要抽全文。
#[tauri::command]
pub async fn pdf_index_is_fresh(
    notebook_id: String,
    notebook_path: String,
    file_path: String,
    app: AppHandle,
) -> Result<bool, String> {
    let relative = pdf_relative_path(
        std::path::Path::new(&file_path),
        std::path::Path::new(&notebook_path),
    ).ok_or_else(|| "PDF_INDEX_PATH_INVALID: file is outside its notebook".to_string())?;
    let memo_file = app.state::<AppState>().memo_file.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let source = PdfSourceFingerprint::from_path(std::path::Path::new(&file_path))
            .map_err(|error| error.to_string())?;
        let memo_file = read_lock(&memo_file, "memo_file");
        memo_file.pdf_index_is_fresh(&notebook_id, &relative, source)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 删除某个 PDF 的全文索引。
#[tauri::command]
pub async fn remove_pdf_index(
    notebook_id: String,
    notebook_path: String,
    file_path: String,
    app: AppHandle,
) -> Result<(), String> {
    let relative = pdf_relative_path(
        std::path::Path::new(&file_path),
        std::path::Path::new(&notebook_path),
    ).ok_or_else(|| "PDF_INDEX_PATH_INVALID: file is outside its notebook".to_string())?;
    let memo_file = app.state::<AppState>().memo_file.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let memo_file = read_lock(&memo_file, "memo_file");
        memo_file.remove_pdf_index(&notebook_id, &relative)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 跨 PDF 搜索。
#[tauri::command]
pub async fn search_pdfs(
    notebook_id: String,
    query: String,
    limit: Option<usize>,
    app: AppHandle,
) -> Result<Vec<PdfSearchHit>, String> {
    let memo_file = app.state::<AppState>().memo_file.clone();
    let limit = limit.unwrap_or(30).clamp(1, 100);
    tauri::async_runtime::spawn_blocking(move || {
        let memo_file = read_lock(&memo_file, "memo_file");
        memo_file.search_pdfs(&notebook_id, &query, limit)
            .map_err(|error| error.to_string())
            .map(|hits| {
                hits.into_iter()
                    .map(|hit| PdfSearchHit {
                        notebook_id: notebook_id.clone(),
                        relative_path: hit.relative_path,
                        page: hit.page,
                        snippet: hit.snippet,
                    })
                    .collect()
            })
    })
    .await
    .map_err(|error| error.to_string())?
}
