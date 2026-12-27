//! 图片 / 视频 / 文档缩略图：解码、落缓存盘、可取消。
//!
//! 三条约束决定了这里的形状：
//! 1. 解码是最贵的一步，全局并发 1（`MEDIA_PREVIEW_CONCURRENCY`），避免大图
//!    的内存峰值叠加；
//! 2. 前端切换视图会放弃请求，所以每个请求带 `request_id`，排队与解码两段都能
//!    被 `cancel_media_thumbnail` 打断；
//! 3. 命中返回缓存文件路径而不是 base64 —— 字节走 asset protocol，不过 IPC。
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};
use tokio::sync::{Notify, Semaphore};

use crate::app::state::AppState;
use crate::commands::helpers::{
    can_access_document_path, can_access_scoped_file, is_internal_notebook_path,
};
use flowix_core::memo_file::{media_kind_for_path, MediaResourceKind};

fn image_mime_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        "svg" => Some("image/svg+xml"),
        "avif" => Some("image/avif"),
        "ico" => Some("image/x-icon"),
        "tif" | "tiff" => Some("image/tiff"),
        "heic" => Some("image/heic"),
        "heif" => Some("image/heif"),
        _ => None,
    }
}

fn can_preview_image_path(
    path: &Path,
    space_path: Option<&str>,
    window_label: &str,
    state: &State<'_, AppState>,
) -> bool {
    can_access_scoped_file(path, space_path, state)
        || (can_access_document_path(path, window_label, state)
            && !is_internal_notebook_path(path, state))
}

#[derive(serde::Serialize)]
pub struct ImageAsset {
    path: PathBuf,
    revision: String,
}

/// Authorize the original image before the webview loads it through the asset protocol.
#[tauri::command]
pub async fn get_image_asset(
    file_path: String,
    space_path: Option<String>,
    window: tauri::WebviewWindow,
    app: AppHandle,
) -> Option<ImageAsset> {
    crate::document_io::run("get_image_asset", move || {
        let state = app.state::<AppState>();
        image_mime_type(Path::new(&file_path))?;
        let path = dunce::canonicalize(&file_path).ok()?;
        if !can_preview_image_path(&path, space_path.as_deref(), window.label(), &state) {
            return None;
        }
        let metadata = fs::metadata(&path).ok()?;
        if !metadata.is_file() {
            return None;
        }
        let modified_ns = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |duration| duration.as_nanos());
        let revision = format!("{modified_ns}-{}", metadata.len());
        Some(ImageAsset { path, revision })
    })
    .await
    .ok()?
}

/// Read an in-scope image as a data URL so the webview can preview arbitrary
/// user files without widening the Tauri asset-protocol scope.
///
/// The scope check, the read and the base64 encode run on the blocking pool.
/// Synchronous commands run on the IPC thread, so encoding a multi-megabyte
/// photo into a data URL there stalls the window for the whole encode. Callers
/// fire one of these per visible card or table image cell.
#[tauri::command]
pub async fn read_image_file(
    file_path: String,
    space_path: Option<String>,
    window: tauri::WebviewWindow,
    app: AppHandle,
) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = Path::new(&file_path);
        let mime = image_mime_type(path)?;
        if !can_preview_image_path(path, space_path.as_deref(), window.label(), &state)
            || !path.is_file()
        {
            eprintln!("[read_image_file] refused file: {}", file_path);
            return None;
        }
        let bytes = fs::read(path).ok()?;
        Some(format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    })
    .await
    .ok()?
}

// Both callers validate the file scope and acquire a preview slot first.
fn authorized_image_preview(
    path: &Path,
    max_dimension: u32,
    allow_original_avif: bool,
) -> Option<String> {
    // The bundled image crate has no AVIF decoder. Let the WebView decode a
    // bounded AVIF payload, never arbitrary files renamed with an .avif suffix.
    if allow_original_avif && image_mime_type(path) == Some("image/avif") {
        use std::io::Read;
        const MAX_AVIF_BYTES: u64 = 8 * 1024 * 1024;
        let file = fs::File::open(path).ok()?;
        if file.metadata().ok()?.len() > MAX_AVIF_BYTES {
            return None;
        }
        let mut bytes = Vec::new();
        file.take(MAX_AVIF_BYTES + 1).read_to_end(&mut bytes).ok()?;
        if bytes.len() as u64 > MAX_AVIF_BYTES
            || image::guess_format(&bytes).ok()? != image::ImageFormat::Avif
        {
            return None;
        }
        return Some(format!(
            "data:image/avif;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ));
    }
    let preview = decode_image_preview(path, max_dimension).ok()?;
    let mut png = std::io::Cursor::new(Vec::new());
    preview.write_to(&mut png, image::ImageFormat::Png).ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png.into_inner())
    ))
}

/// Read an in-scope PNG preview or a bounded AVIF for WebView decoding.
/// Callers choose a bounded maximum dimension appropriate for its display size.
#[tauri::command]
pub async fn read_image_preview(
    file_path: String,
    space_path: Option<String>,
    max_dimension: Option<u32>,
    allow_original_avif: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let path = Path::new(&file_path);
    if !can_access_scoped_file(path, space_path.as_deref(), &state) || !path.is_file() {
        return Ok(None);
    }
    let path = path.to_path_buf();
    let max_dimension = preview_max_dimension(max_dimension);
    let slots = MEDIA_PREVIEW_SLOTS
        .get_or_init(|| Arc::new(Semaphore::new(MEDIA_PREVIEW_CONCURRENCY)))
        .clone();
    let permit = slots
        .acquire_owned()
        .await
        .map_err(|error| error.to_string())?;
    let preview = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        authorized_image_preview(&path, max_dimension, allow_original_avif.unwrap_or(false))
    })
    .await
    .map_err(|error| error.to_string())?;
    Ok(preview)
}

fn preview_max_dimension(requested: Option<u32>) -> u32 {
    requested.unwrap_or(640).clamp(128, 4096)
}

/// Resolve an image only from Codex's generated image directory.
/// Codex imageGeneration results sit outside the agent workspace roots.
fn codex_generated_image_path(file_path: String) -> Option<PathBuf> {
    let codex_home = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".codex")))?;
    let generated_root = fs::canonicalize(codex_home.join("generated_images")).ok()?;
    let path = fs::canonicalize(file_path).ok()?;
    if !path.starts_with(&generated_root) || !path.is_file() {
        return None;
    }
    image_mime_type(&path)?;
    Some(path)
}

/// Read a preview from Codex's generated image directory.
#[tauri::command]
pub async fn read_codex_generated_image_preview(
    file_path: String,
    max_dimension: Option<u32>,
) -> Option<String> {
    let path = codex_generated_image_path(file_path)?;
    let max_dimension = preview_max_dimension(max_dimension);
    let slots = MEDIA_PREVIEW_SLOTS
        .get_or_init(|| Arc::new(Semaphore::new(MEDIA_PREVIEW_CONCURRENCY)))
        .clone();
    let permit = slots.acquire_owned().await.ok()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        authorized_image_preview(&path, max_dimension, true)
    })
    .await
    .ok()?
}

// Decode previews sequentially to keep large-image memory peaks from overlapping.
const MEDIA_PREVIEW_CONCURRENCY: usize = 1;
const MEDIA_PREVIEW_CACHE_LIMIT_BYTES: u64 = 512 * 1024 * 1024;
/// 图墙卡片按 `MEDIA_CARD_MIN_WIDTH`（160px）分列，宽度通常落在 160–200 CSS px。
/// 384 覆盖 2 倍屏下最常见的一列宽度，再往上放大分辨率只增加解码内存与传输量。
/// 图片（HEIC 回落）与视频首帧继续沿用原来的 Quick Look 源图尺寸。
const MEDIA_THUMBNAIL_QL_SIZE: u32 = 480;
const MEDIA_THUMBNAIL_DIMENSION: u32 = 384;
/// 文档卡片（HTML/PDF/Office）与图片不同：Quick Look 输出的是整页缩小的画面，
/// 384px 下正文只剩五六个像素高，再被 2 倍屏卡片放大就糊成一团。`-s` 越大输出源图越大，
/// 所以先按 1024 取源图，再下采样到 768 作为最终尺寸（2 倍屏 224 CSS px 卡片够用；
/// 竖版页面按高度 768 收口后宽度约 543px，3 倍屏下仍会略微放大）。
const DOCUMENT_THUMBNAIL_QL_SIZE: u32 = 1024;
const DOCUMENT_THUMBNAIL_DIMENSION: u32 = 768;
/// 缓存里每 N 次写入才扫一次目录做裁剪：裁剪要 read_dir + 逐文件 metadata，
/// 大图墙场景下缓存条目上万，频率过高会让单张缩略图的写入成本翻倍。
const MEDIA_PREVIEW_PRUNE_INTERVAL: usize = 256;
/// 已经足够小的图片直接交给 asset 协议，不必生成缩略图。
/// 双阈值：只看体积会放过高压缩率的大图（解码后按百 MB 计），只看尺寸会让大 PNG 走完整传输。
const SMALL_IMAGE_MAX_BYTES: u64 = 512 * 1024;
const SMALL_IMAGE_MAX_PIXELS: u64 = 1024 * 768;
static MEDIA_PREVIEW_SLOTS: OnceLock<Arc<Semaphore>> = OnceLock::new();
static MEDIA_PREVIEW_CACHE_WRITES: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
static MEDIA_PREVIEW_TEMP_SEQUENCE: std::sync::atomic::AtomicUsize =
    std::sync::atomic::AtomicUsize::new(0);
static MEDIA_PREVIEW_PRUNE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static MEDIA_PREVIEW_REQUESTS: OnceLock<Mutex<HashMap<String, Arc<MediaPreviewCancellation>>>> =
    OnceLock::new();

struct MediaPreviewCancellation {
    cancelled: AtomicBool,
    notify: Notify,
}

impl MediaPreviewCancellation {
    fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
            notify: Notify::new(),
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        self.notify.notify_one();
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }
}

/// Generate or reuse a small thumbnail for an image, video first frame, or document
/// preview on a bounded blocking pool.
/// The command returns a cache file path so the WebView loads the bytes through
/// the asset protocol instead of transferring base64 data over IPC.
#[tauri::command]
pub async fn get_media_thumbnail(
    file_path: String,
    space_path: Option<String>,
    kind: String,
    request_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    if request_id.is_empty() || request_id.len() > 128 {
        return Err("invalid media preview request id".to_string());
    }
    let path = dunce::canonicalize(&file_path).map_err(|error| error.to_string())?;
    if !can_access_scoped_file(&path, space_path.as_deref(), &state) || !path.is_file() {
        return Err("media path is outside the permitted scope".to_string());
    }
    let actual_kind = media_kind_for_path(&path);
    let is_image = kind == "image" && actual_kind == Some(MediaResourceKind::Image);
    let is_video = kind == "video" && actual_kind == Some(MediaResourceKind::Video);
    let is_document = kind == "document" && is_document_preview_path(&path);
    if !is_image && !is_video && !is_document {
        return Err("unsupported media thumbnail kind".to_string());
    }

    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    // 小图直接用原图：生成缩略图要付解码 + 重编码 + 写盘三步，而这类图本身已经比
    // 缩略图更小。图墙按需加载成千上万张时，这三步就是主要瓶颈。
    if is_image {
        if let Some(original) = small_image_asset_path(&path, metadata.len()) {
            return Ok(Some(original));
        }
    }
    let modified_ns = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    // v6：文档缩略图改为 768px 无损 WebP（旧缓存是 384px JPEG 72），旧条目不可复用。
    // 图片与视频的缓存格式没变，继续用 v5，升级后不用整墙重生成。
    let version = thumbnail_cache_version(is_document);
    let identity = format!(
        "{version}:{}:{}:{}:{}",
        path.display(),
        metadata.len(),
        modified_ns,
        kind
    );
    let digest = format!("{:x}", Sha256::digest(identity.as_bytes()));
    let cache_root = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("media-thumbnails");
    // 扩展名必须跟随真实编码器：图片与文档预览走无损 WebP（文档以文字为主，
    // 有损 JPEG 会把细字边缘抹平）；只有视频首帧保持 JPEG（照片类画面无损 WebP 体积过大）。
    let cache_extension = thumbnail_cache_extension(is_video);
    let cache_path = cache_root.join(format!("{digest}.{cache_extension}"));
    if cache_path.is_file() {
        return Ok(Some(cache_path.to_string_lossy().into_owned()));
    }

    let cancellation = Arc::new(MediaPreviewCancellation::new());
    MEDIA_PREVIEW_REQUESTS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .map_err(|_| "media preview request registry poisoned".to_string())?
        .insert(request_id.clone(), cancellation.clone());

    let slots = MEDIA_PREVIEW_SLOTS
        .get_or_init(|| Arc::new(Semaphore::new(MEDIA_PREVIEW_CONCURRENCY)))
        .clone();
    let acquire = slots.acquire_owned();
    tokio::pin!(acquire);
    let notified = cancellation.notify.notified();
    tokio::pin!(notified);
    let permit = tokio::select! {
        result = &mut acquire => result.map_err(|error| format!("media preview queue closed: {error}"))?,
        _ = &mut notified => {
            remove_media_preview_request(&request_id, &cancellation);
            return Ok(None);
        }
    };
    if cancellation.is_cancelled() {
        remove_media_preview_request(&request_id, &cancellation);
        return Ok(None);
    }
    let output = cache_path.clone();
    let worker_cancellation = cancellation.clone();
    let join_result = tauri::async_runtime::spawn_blocking(move || -> Result<bool, String> {
        let _permit = permit;
        if worker_cancellation.is_cancelled() {
            return Ok(false);
        }
        if output.is_file() {
            return Ok(true);
        }
        fs::create_dir_all(&cache_root).map_err(|error| error.to_string())?;
        let generated = if is_image {
            write_image_thumbnail(&path, &output, &worker_cancellation)
        } else if is_video {
            write_video_thumbnail(&path, &output, &worker_cancellation)
        } else {
            // 文档预览（pdf/html/office…）走系统 Quick Look；失败返回 false，前端回落文件图标。
            write_document_thumbnail(&path, &output, &worker_cancellation)
        }?;
        if generated {
            let writes = MEDIA_PREVIEW_CACHE_WRITES.fetch_add(1, Ordering::Relaxed) + 1;
            if writes % MEDIA_PREVIEW_PRUNE_INTERVAL == 0 {
                prune_media_thumbnail_cache(&cache_root);
            }
        }
        Ok(generated)
    })
    .await;
    remove_media_preview_request(&request_id, &cancellation);
    let result = join_result.map_err(|error| format!("media preview task failed: {error}"))??;

    Ok(result.then(|| cache_path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn cancel_media_thumbnail(request_id: String) {
    let Some(requests) = MEDIA_PREVIEW_REQUESTS.get() else {
        return;
    };
    if let Ok(requests) = requests.lock() {
        if let Some(request) = requests.get(&request_id) {
            request.cancel();
        }
    }
}

fn thumbnail_cache_extension(is_video: bool) -> &'static str {
    if is_video {
        "jpg"
    } else {
        "webp"
    }
}

fn thumbnail_cache_version(is_document: bool) -> &'static str {
    if is_document {
        "v6"
    } else {
        "v5"
    }
}

fn remove_media_preview_request(request_id: &str, expected: &Arc<MediaPreviewCancellation>) {
    let Some(requests) = MEDIA_PREVIEW_REQUESTS.get() else {
        return;
    };
    if let Ok(mut requests) = requests.lock() {
        if requests
            .get(request_id)
            .is_some_and(|current| Arc::ptr_eq(current, expected))
        {
            requests.remove(request_id);
        }
    }
}

fn image_preview_error(error: image::ImageError) -> String {
    let category = match &error {
        image::ImageError::Unsupported(_) => "MEDIA_PREVIEW_UNSUPPORTED",
        image::ImageError::Limits(_) => "MEDIA_PREVIEW_LIMIT",
        _ => "MEDIA_PREVIEW_DECODE_FAILED",
    };
    format!("{category}: {error}")
}

/// Decode from a buffered file instead of retaining the entire encoded original.
/// Apply metadata orientation before computing the photo-wall aspect ratio.
fn decode_image_preview(source: &Path, size: u32) -> Result<image::DynamicImage, String> {
    use image::ImageDecoder;
    let mut reader = image::ImageReader::open(source)
        .map_err(|error| error.to_string())?
        .with_guessed_format()
        .map_err(|error| error.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_alloc = Some(256 * 1024 * 1024);
    limits.max_image_width = Some(32768);
    limits.max_image_height = Some(32768);
    reader.limits(limits.clone());
    let mut decoder = reader.into_decoder().map_err(image_preview_error)?;
    // into_decoder does not reserve the DynamicImage output buffer as decode does.
    // Reserve a second buffer too: EXIF rotation can temporarily duplicate it.
    let output_bytes = decoder.total_bytes();
    limits.reserve(output_bytes).map_err(image_preview_error)?;
    limits.reserve(output_bytes).map_err(image_preview_error)?;
    decoder.set_limits(limits).map_err(image_preview_error)?;
    let orientation = decoder.orientation().map_err(image_preview_error)?;
    let mut image = image::DynamicImage::from_decoder(decoder).map_err(image_preview_error)?;
    image.apply_orientation(orientation);
    Ok(image.thumbnail(size, size))
}

/// 已经足够小的图片不必生成缩略图，直接返回原图路径交给 asset 协议。
///
/// 只解析文件头取尺寸（不解码像素），单次开销在微秒级。任一步失败都返回 `None`，
/// 由调用方回落到常规缩略图路径——这是纯优化，不能成为新的失败点。
fn small_image_asset_path(path: &Path, size_bytes: u64) -> Option<String> {
    if size_bytes > SMALL_IMAGE_MAX_BYTES {
        return None;
    }
    let (width, height) = image::ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?
        .into_dimensions()
        .ok()?;
    let pixels = u64::from(width) * u64::from(height);
    (pixels > 0 && pixels <= SMALL_IMAGE_MAX_PIXELS).then(|| path.to_string_lossy().into_owned())
}

fn write_image_thumbnail(
    source: &Path,
    output: &Path,
    cancellation: &MediaPreviewCancellation,
) -> Result<bool, String> {
    if cancellation.is_cancelled() {
        return Ok(false);
    }
    match decode_image_preview(source, MEDIA_THUMBNAIL_DIMENSION) {
        Ok(preview) => write_thumbnail_webp(output, &preview, cancellation),
        Err(error) => {
            let extension = source
                .extension()
                .and_then(|value| value.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if error.starts_with("MEDIA_PREVIEW_UNSUPPORTED:")
                && matches!(extension.as_str(), "heic" | "heif" | "avif")
            {
                write_system_thumbnail(
                    source,
                    output,
                    cancellation,
                    MEDIA_THUMBNAIL_QL_SIZE,
                    MEDIA_THUMBNAIL_DIMENSION,
                    ThumbnailEncoding::LosslessWebp,
                )
            } else {
                Err(error)
            }
        }
    }
}

fn write_video_thumbnail(
    source: &Path,
    output: &Path,
    cancellation: &MediaPreviewCancellation,
) -> Result<bool, String> {
    write_system_thumbnail(
        source,
        output,
        cancellation,
        MEDIA_THUMBNAIL_QL_SIZE,
        MEDIA_THUMBNAIL_DIMENSION,
        ThumbnailEncoding::Jpeg(72),
    )
}

/// 文档缩略图：整页比例缩小后的文字只能靠更高分辨率和无损编码保住可读性，
/// 见 `DOCUMENT_THUMBNAIL_QL_SIZE` / `DOCUMENT_THUMBNAIL_DIMENSION`。
fn write_document_thumbnail(
    source: &Path,
    output: &Path,
    cancellation: &MediaPreviewCancellation,
) -> Result<bool, String> {
    write_system_thumbnail(
        source,
        output,
        cancellation,
        DOCUMENT_THUMBNAIL_QL_SIZE,
        DOCUMENT_THUMBNAIL_DIMENSION,
        ThumbnailEncoding::LosslessWebp,
    )
}

/// Extensions that Quick Look can reasonably turn into a document preview thumbnail.
/// Unsupported platforms (no `qlmanage`) or failures simply yield no preview.
fn is_document_preview_path(path: &Path) -> bool {
    let Some(extension) = path.extension().and_then(|value| value.to_str()) else {
        return false;
    };
    matches!(
        extension.to_ascii_lowercase().as_str(),
        "pdf"
            | "html"
            | "htm"
            | "rtf"
            | "epub"
            | "doc"
            | "docx"
            | "ppt"
            | "pptx"
            | "pps"
            | "ppsx"
            | "xls"
            | "xlsx"
            | "key"
            | "pages"
            | "numbers"
            | "odt"
            | "ods"
            | "odp"
    )
}

#[derive(Clone, Copy)]
enum ThumbnailEncoding {
    LosslessWebp,
    Jpeg(u8),
}

fn write_system_thumbnail(
    source: &Path,
    output: &Path,
    cancellation: &MediaPreviewCancellation,
    ql_size: u32,
    max_dimension: u32,
    encoding: ThumbnailEncoding,
) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let size = ql_size.to_string();
        let directory = tempfile::tempdir().map_err(|error| error.to_string())?;
        let mut child = std::process::Command::new("/usr/bin/qlmanage")
            .args(["-t", "-s", size.as_str(), "-o"])
            .arg(directory.path())
            .arg(source)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| error.to_string())?;
        let started = std::time::Instant::now();
        let status = loop {
            if cancellation.is_cancelled() {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(false);
            }
            if started.elapsed() >= Duration::from_secs(8) {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(false);
            }
            if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
                break status;
            }
            std::thread::sleep(Duration::from_millis(60));
        };
        if !status.success() || cancellation.is_cancelled() {
            return Ok(false);
        }
        let thumbnail = fs::read_dir(directory.path())
            .map_err(|error| error.to_string())?
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .find(|candidate| {
                candidate
                    .extension()
                    .is_some_and(|extension| extension == "png")
            });
        let Some(thumbnail) = thumbnail else {
            return Ok(false);
        };
        if cancellation.is_cancelled() {
            return Ok(false);
        }
        let preview = decode_image_preview(&thumbnail, max_dimension)?;
        match encoding {
            ThumbnailEncoding::LosslessWebp => write_thumbnail_webp(output, &preview, cancellation),
            ThumbnailEncoding::Jpeg(quality) => {
                write_thumbnail_jpeg(output, &preview.to_rgb8(), quality, cancellation)
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (
            source,
            output,
            cancellation,
            ql_size,
            max_dimension,
            encoding,
        );
        Ok(false)
    }
}

fn write_thumbnail_jpeg(
    output: &Path,
    image: &image::RgbImage,
    quality: u8,
    cancellation: &MediaPreviewCancellation,
) -> Result<bool, String> {
    if cancellation.is_cancelled() {
        return Ok(false);
    }
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, quality)
        .encode_image(image)
        .map_err(|error| error.to_string())?;
    write_thumbnail_bytes(output, jpeg, cancellation)
}

/// 缩略图统一写**无损** WebP：同为无损，同图实测体积约为 PNG 的 77%，且完整保留
/// alpha，对截图/图标类素材没有可见损失。（image crate 的 WebP 编码器只支持 lossless，
/// 想要有损压缩得再引一个编码器依赖，这里不引入。）
fn write_thumbnail_webp(
    output: &Path,
    image: &image::DynamicImage,
    cancellation: &MediaPreviewCancellation,
) -> Result<bool, String> {
    if cancellation.is_cancelled() {
        return Ok(false);
    }
    let mut webp = std::io::Cursor::new(Vec::new());
    image
        .write_to(&mut webp, image::ImageFormat::WebP)
        .map_err(|error| error.to_string())?;
    write_thumbnail_bytes(output, webp.into_inner(), cancellation)
}

fn write_thumbnail_bytes(
    output: &Path,
    bytes: Vec<u8>,
    cancellation: &MediaPreviewCancellation,
) -> Result<bool, String> {
    if cancellation.is_cancelled() {
        return Ok(false);
    }
    let nonce = MEDIA_PREVIEW_TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temporary = output.with_extension(format!("{nonce}.tmp"));
    fs::write(&temporary, bytes).map_err(|error| error.to_string())?;
    match fs::rename(&temporary, output) {
        Ok(()) => Ok(true),
        Err(_error) if output.is_file() => {
            let _ = fs::remove_file(temporary);
            Ok(true)
        }
        Err(error) => {
            let _ = fs::remove_file(temporary);
            Err(error.to_string())
        }
    }
}

fn prune_media_thumbnail_cache(cache_root: &Path) {
    let lock = MEDIA_PREVIEW_PRUNE_LOCK.get_or_init(|| Mutex::new(()));
    let Ok(_guard) = lock.lock() else {
        return;
    };
    let Ok(entries) = fs::read_dir(cache_root) else {
        return;
    };
    let mut files: Vec<(SystemTime, u64, PathBuf)> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let metadata = entry.metadata().ok()?;
            metadata.is_file().then(|| {
                (
                    metadata.modified().unwrap_or(UNIX_EPOCH),
                    metadata.len(),
                    entry.path(),
                )
            })
        })
        .collect();
    let total = files.iter().map(|(_, size, _)| *size).sum::<u64>();
    if total <= MEDIA_PREVIEW_CACHE_LIMIT_BYTES {
        return;
    }
    files.sort_by_key(|(modified, _, _)| *modified);
    let mut retained = total;
    for (_, size, path) in files {
        if retained <= MEDIA_PREVIEW_CACHE_LIMIT_BYTES {
            break;
        }
        if fs::remove_file(path).is_ok() {
            retained = retained.saturating_sub(size);
        }
    }
}

/// Read a temporary Quick Look thumbnail for an in-scope video file.
///
/// Quick Look spawns a helper process and the result is then decoded and
/// re-encoded, so the whole command runs on the blocking pool rather than on
/// the IPC thread.
#[tauri::command]
pub async fn read_video_preview(
    file_path: String,
    space_path: Option<String>,
    app: AppHandle,
) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let path = Path::new(&file_path);
        if !can_access_scoped_file(path, space_path.as_deref(), &state) || !path.is_file() {
            eprintln!("[read_video_preview] refused file: {}", file_path);
            return None;
        }

        #[cfg(target_os = "macos")]
        {
            let directory = tempfile::tempdir().ok()?;
            let output = std::process::Command::new("/usr/bin/qlmanage")
                .args(["-t", "-s", "480", "-o"])
                .arg(directory.path())
                .arg(path)
                .output()
                .ok()?;
            if !output.status.success() {
                return None;
            }
            let thumbnail = fs::read_dir(directory.path())
                .ok()?
                .filter_map(Result::ok)
                .map(|entry| entry.path())
                .find(|candidate| {
                    candidate
                        .extension()
                        .is_some_and(|extension| extension == "png")
                })?;
            let bytes = fs::read(thumbnail).ok()?;
            let preview = image::load_from_memory(&bytes)
                .ok()?
                .thumbnail(480, 480)
                .to_rgb8();
            let mut jpeg = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 72)
                .encode_image(&preview)
                .ok()?;
            Some(format!(
                "data:image/jpeg;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(jpeg)
            ))
        }

        #[cfg(not(target_os = "macos"))]
        {
            None
        }
    })
    .await
    .ok()?
}

#[cfg(test)]
mod conversation_preview_tests {
    use super::*;

    #[test]
    fn document_and_image_thumbnails_keep_lossless_cache_extension() {
        // 文档缩略图按无损 WebP 写盘，缓存扩展名必须与编码器一致，否则前端会按 JPEG 解码。
        assert_eq!(thumbnail_cache_extension(false), "webp");
        assert_eq!(thumbnail_cache_extension(true), "jpg");
        assert!(DOCUMENT_THUMBNAIL_DIMENSION > MEDIA_THUMBNAIL_DIMENSION);
        assert!(DOCUMENT_THUMBNAIL_QL_SIZE >= DOCUMENT_THUMBNAIL_DIMENSION);
        // 只有文档换了编码与尺寸，缓存版本也只应让文档旧条目失效。
        assert_eq!(thumbnail_cache_version(true), "v6");
        assert_eq!(thumbnail_cache_version(false), "v5");
    }

    #[test]
    fn document_thumbnail_is_written_as_lossless_webp() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("thumb.webp");
        let cancel = MediaPreviewCancellation::new();
        let image = image::DynamicImage::new_rgb8(256, 256);
        assert!(write_thumbnail_webp(&output, &image, &cancel).unwrap());
        let bytes = fs::read(&output).unwrap();
        assert_eq!(&bytes[..4], b"RIFF");
        assert_eq!(&bytes[8..12], b"WEBP");
        // VP8L 是 WebP 无损码流；有损码流会是 VP8。
        assert!(bytes.windows(4).any(|chunk| chunk == b"VP8L"));
    }

    #[test]
    fn avif_passthrough_requires_opt_in_signature_and_size_limit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("image.avif");
        fs::write(&path, b"not an image").unwrap();
        assert!(authorized_image_preview(&path, 128, true).is_none());
        let header = b"\0\0\0\x18ftypavif\0\0\0\0avifmif1";
        fs::write(&path, header).unwrap();
        assert!(authorized_image_preview(&path, 128, false).is_none());
        let data = authorized_image_preview(&path, 128, true).unwrap();
        assert!(data.starts_with("data:image/avif;base64,"));
        fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(8 * 1024 * 1024 + 1)
            .unwrap();
        assert!(authorized_image_preview(&path, 128, true).is_none());
    }

    #[test]
    fn ico_is_downscaled_to_png() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("image.ico");
        image::DynamicImage::new_rgba8(64, 64).save(&path).unwrap();
        let data = authorized_image_preview(&path, 32, false).unwrap();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 32);
    }
}
