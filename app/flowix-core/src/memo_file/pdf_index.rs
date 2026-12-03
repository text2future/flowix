//! 可重建的 PDF 全文投影：每个 PDF 的每页文本一行，存于 notebook.db。
//! 文本由前端 PDF.js 抽取后经 IPC 传入 —— Rust 侧不解析 PDF 二进制。
//! 这是纯派生态，可随时丢弃重建，不影响任何用户数据。

use std::collections::HashSet;
use std::io;
use std::path::Path;
use std::time::UNIX_EPOCH;

use rusqlite::{params, Connection, OptionalExtension};

use super::MemoFile;

/// 跨 PDF 搜索命中（页码 1 基）。
#[derive(Debug, Clone)]
pub struct PdfSearchHit {
    pub relative_path: String,
    pub page: u32,
    pub snippet: String,
}

/// 一页的可索引文本。
#[derive(Debug, Clone)]
pub struct PdfPageText {
    pub page: u32,
    pub text: String,
}

/// 索引时记下的源文件指纹（mtime + 字节数）。
///
/// 全文抽取由前端 PDF.js 完成，一个 500 页的 PDF 要跑几十次 `getTextContent`，
/// 每次打开都重抽既白烧 CPU 又会让主线程抖动。索引是纯派生态，指纹只是
/// 「这份索引是不是还对应磁盘上那个文件」的判据：对得上就整段跳过。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PdfSourceFingerprint {
    pub mtime_ms: i64,
    pub size: i64,
}

impl PdfSourceFingerprint {
    /// 读取磁盘指纹。拿不到 mtime（极老的文件系统）时退回 0：永远视为过期，
    /// 宁可重抽一次，也不要因为读不到时间戳把索引永久冻在旧版本上。
    pub fn from_path(path: &Path) -> io::Result<Self> {
        let metadata = std::fs::metadata(path)?;
        let size = metadata.len() as i64;
        let mtime_ms = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|elapsed| elapsed.as_millis() as i64)
            .unwrap_or(0);
        Ok(Self { mtime_ms, size })
    }
}

fn ensure_fts(conn: &Connection) -> io::Result<()> {
    conn.execute_batch(
        "CREATE VIRTUAL TABLE IF NOT EXISTS pdf_search_fts USING fts5(\
            relative_path UNINDEXED, page UNINDEXED, body,\
            tokenize='trigram'\
        );\
        CREATE TABLE IF NOT EXISTS pdf_index_meta(\
            relative_path TEXT PRIMARY KEY,\
            source_mtime_ms INTEGER NOT NULL,\
            source_size INTEGER NOT NULL,\
            page_count INTEGER NOT NULL\
        );",
    )
    .map_err(io::Error::other)
}

fn normalize_relative_path(path: &str) -> String {
    path.replace('\\', "/").trim_start_matches('/').to_string()
}

impl MemoFile {
    fn pdf_index_connection(&self, notebook_id: &str) -> io::Result<Connection> {
        let path = self.notebook_db_path(notebook_id)?;
        let conn = Connection::open(path).map_err(io::Error::other)?;
        conn.busy_timeout(std::time::Duration::from_secs(10))
            .map_err(io::Error::other)?;
        ensure_fts(&conn)?;
        Ok(conn)
    }

    /// 覆盖写入某个 PDF 的全文索引（先删旧页再插入），并记下源文件指纹。
    ///
    /// `pages` 为空同样提交：扫描件（抽不出文字）也要把旧行清掉并落指纹，
    /// 否则每次打开都会重新抽一遍 500 页空白页。
    pub fn index_pdf_pages(
        &self,
        notebook_id: &str,
        relative_path: &str,
        pages: &[PdfPageText],
        source: PdfSourceFingerprint,
    ) -> io::Result<()> {
        let conn = self.pdf_index_connection(notebook_id)?;
        let path = normalize_relative_path(relative_path);
        let tx = conn.unchecked_transaction().map_err(io::Error::other)?;
        tx.execute("DELETE FROM pdf_search_fts WHERE relative_path=?1", params![path])
            .map_err(io::Error::other)?;
        let mut statement = tx
            .prepare("INSERT INTO pdf_search_fts(relative_path, page, body) VALUES (?1, ?2, ?3)")
            .map_err(io::Error::other)?;
        for entry in pages {
            if entry.text.trim().is_empty() || entry.page < 1 {
                continue;
            }
            statement
                .execute(params![path, entry.page as i64, entry.text])
                .map_err(io::Error::other)?;
        }
        drop(statement);
        tx.execute(
            "INSERT INTO pdf_index_meta(relative_path, source_mtime_ms, source_size, page_count) \
             VALUES (?1, ?2, ?3, ?4) \
             ON CONFLICT(relative_path) DO UPDATE SET \
                source_mtime_ms=excluded.source_mtime_ms, \
                source_size=excluded.source_size, \
                page_count=excluded.page_count",
            params![path, source.mtime_ms, source.size, pages.len() as i64],
        )
        .map_err(io::Error::other)?;
        tx.commit().map_err(io::Error::other)
    }

    /// 磁盘上的 PDF 是否已经按当前指纹建过索引。
    ///
    /// 只比指纹，不看 FTS 行数：扫描件抽不出文字，行数天然是 0，
    /// 但这不代表需要重抽。
    pub fn pdf_index_is_fresh(
        &self,
        notebook_id: &str,
        relative_path: &str,
        source: PdfSourceFingerprint,
    ) -> io::Result<bool> {
        let conn = self.pdf_index_connection(notebook_id)?;
        let stored = conn
            .query_row(
                "SELECT source_mtime_ms, source_size FROM pdf_index_meta WHERE relative_path=?1",
                params![normalize_relative_path(relative_path)],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(io::Error::other)?;
        Ok(matches!(
            stored,
            Some((mtime_ms, size)) if mtime_ms == source.mtime_ms && size == source.size
        ))
    }

    /// 删除某个 PDF 的全文索引（含指纹，否则重建同名同尺寸文件会被判为最新）。
    pub fn remove_pdf_index(&self, notebook_id: &str, relative_path: &str) -> io::Result<()> {
        let conn = self.pdf_index_connection(notebook_id)?;
        let path = normalize_relative_path(relative_path);
        conn.execute("DELETE FROM pdf_search_fts WHERE relative_path=?1", params![path])
            .map_err(io::Error::other)?;
        conn.execute("DELETE FROM pdf_index_meta WHERE relative_path=?1", params![path])
            .map_err(io::Error::other)?;
        Ok(())
    }

    /// 跨 PDF 搜索。短查询走 LIKE，长查询走 FTS5 trigram。
    pub fn search_pdfs(
        &self,
        notebook_id: &str,
        query: &str,
        limit: usize,
    ) -> io::Result<Vec<PdfSearchHit>> {
        let conn = self.pdf_index_connection(notebook_id)?;
        let query = query.trim().to_lowercase();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let short = query.chars().count() < 3;
        let (sql, pattern) = if short {
            let escaped = query.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
            (
                "SELECT relative_path, page, body FROM pdf_search_fts \
                 WHERE lower(body) LIKE ?1 ESCAPE '\\' \
                 ORDER BY relative_path ASC, page ASC LIMIT ?2",
                format!("%{escaped}%"),
            )
        } else {
            let quoted = format!("\"{}\"", query.replace('"', "\"\""));
            (
                "SELECT relative_path, page, body FROM pdf_search_fts \
                 WHERE pdf_search_fts MATCH ?1 \
                 ORDER BY relative_path ASC, page ASC LIMIT ?2",
                quoted,
            )
        };
        let mut statement = conn.prepare(sql).map_err(io::Error::other)?;
        let rows = statement
            .query_map(params![pattern, limit as i64], |row| {
                let relative_path: String = row.get(0)?;
                let page: i64 = row.get(1)?;
                let body: String = row.get(2)?;
                let lower = body.to_lowercase();
                let at = lower.find(&query).unwrap_or(0);
                // 窗口与命中区间都要对齐字符边界 —— 中文等多字节内容下按字节切片会 panic。
                let mut start = at.saturating_sub(40);
                while start > 0 && !body.is_char_boundary(start) {
                    start -= 1;
                }
                let mut end = (at + query.len() + 90).min(body.len());
                while end < body.len() && !body.is_char_boundary(end) {
                    end += 1;
                }
                let mut match_start = at.max(start);
                while match_start > start && !body.is_char_boundary(match_start) {
                    match_start -= 1;
                }
                let mut match_end = (at + query.len()).min(end);
                while match_end < end && !body.is_char_boundary(match_end) {
                    match_end += 1;
                }
                // 用 \x01...\x02 包裹命中区间，与笔记搜索的 snippet 前端渲染约定一致。
                let mut snippet = String::with_capacity(end - start + 2);
                snippet.push_str(&body[start..match_start]);
                snippet.push('\u{1}');
                snippet.push_str(&body[match_start..match_end]);
                snippet.push('\u{2}');
                snippet.push_str(&body[match_end..end]);
                let snippet = snippet.replace(['\r', '\n'], " ");
                Ok(PdfSearchHit {
                    relative_path,
                    page: page.max(1) as u32,
                    snippet,
                })
            })
            .map_err(io::Error::other)?;
        let mut seen = HashSet::new();
        let mut hits = Vec::new();
        for hit in rows {
            let hit = hit.map_err(io::Error::other)?;
            let key = (hit.relative_path.clone(), hit.page);
            if seen.insert(key) {
                hits.push(hit);
            }
        }
        Ok(hits)
    }
}

/// 供桌面层做路径校验：把绝对路径转成相对 notebook 根的路径。
pub fn pdf_relative_path(absolute: &Path, notebook_root: &Path) -> Option<String> {
    let absolute = dunce::canonicalize(absolute).ok()?;
    let root = dunce::canonicalize(notebook_root).ok()?;
    absolute.strip_prefix(root).ok().map(|path| normalize_relative_path(&path.to_string_lossy()))
}
