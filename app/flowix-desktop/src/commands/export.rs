//! Native document exporters.
//!
//! The web layer owns the printable DOM. This module only asks the platform
//! WebView to turn that DOM into PDF bytes, then commits the result through the
//! existing export authorization and atomic-write path.

use std::fs::{self, File};
use std::path::{Path, PathBuf};

use tauri::{State, WebviewWindow};

use crate::app::state::AppState;
use crate::lock_utils::read_lock;

fn temporary_pdf_path(target: &Path) -> Result<PathBuf, String> {
    let parent = target
        .parent()
        .ok_or_else(|| "PDF target has no parent directory".to_string())?;
    let temporary = tempfile::Builder::new()
        .prefix(".flowix-pdf-")
        .suffix(".pdf")
        .tempfile_in(parent)
        .map_err(|error| error.to_string())?;
    let path = temporary.path().to_path_buf();
    drop(temporary);
    Ok(path)
}

#[cfg(target_os = "macos")]
fn pdf_file_is_complete(path: &Path) -> bool {
    use std::io::{Read, Seek, SeekFrom};

    let Ok(metadata) = fs::metadata(path) else {
        return false;
    };
    if metadata.len() < 5 {
        return false;
    }

    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let tail_start = metadata.len().saturating_sub(128);
    if file.seek(SeekFrom::Start(tail_start)).is_err() {
        return false;
    }

    let mut tail = Vec::with_capacity((metadata.len() - tail_start) as usize);
    if file.read_to_end(&mut tail).is_err() {
        return false;
    }

    tail.windows(5).any(|window| window == b"%%EOF")
}

#[tauri::command]
pub async fn export_pdf(
    window: WebviewWindow,
    file_path: String,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let requested = Path::new(&file_path);
    let target = state
        .export_access
        .authorized_target(window.label(), requested)
        .map_err(|error| error.to_string())?;
    let temporary = temporary_pdf_path(&target)?;

    let native_result = export_pdf_native(window.clone(), temporary.clone()).await;
    let result = match native_result {
        Ok(()) => {
            let mut reader = File::open(&temporary).map_err(|error| error.to_string())?;
            state
                .export_access
                .save(
                    window.label(),
                    &target,
                    &mut reader,
                    &read_lock(&state.memo_file, "memo_file"),
                )
                .map(|()| true)
                .map_err(|error| error.to_string())
        }
        Err(error) => Err(error),
    };

    let _ = fs::remove_file(&temporary);
    result
}

/// 把当前 WebView 的可打印 DOM 交给系统打印面板。
///
/// 与 `export_pdf` 是同一条打印管线, 只差一个 job disposition: 导出把结果
/// 写进文件, 打印把结果送进用户在面板里选的打印机。网页侧同样先铺好 print
/// stylesheet (`preparePdfPrint`), 所以这里不再做任何 DOM 处理。
///
/// 这个命令返回的时机很关键: 网页侧收到结果就会撤掉打印样式, 所以它必须等到
/// 打印面板关闭 —— 详见 `print_native`。
#[tauri::command]
pub async fn print_document(window: WebviewWindow) -> Result<(), String> {
    print_native(window).await
}

/// 打印面板的结束信号。
///
/// `runOperationModalForWindow:` 对 `showsPrintPanel = true` 的 operation 不是
/// 阻塞调用: 面板以 sheet 形式挂到窗口上之后它就返回了 (实测 ~0.5s, sheet 仍
/// 在)。真正结束要等 `printOperationDidRun:success:contextInfo:`。没有这个
/// 信号, IPC 会提前返回、网页侧立刻撤掉打印样式, 面板预览随即按屏幕布局重排
/// —— 固定高 + overflow 隐藏的外壳只留下当前视口那一截, 预览看起来就"内容
/// 不全"。
#[cfg(target_os = "macos")]
mod print_run {
    use std::cell::{Cell, RefCell};

    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{define_class, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::NSPrintOperation;
    use objc2_foundation::{NSObject, NSObjectProtocol};
    use tokio::sync::oneshot;

    pub(super) struct PrintRunIvars {
        sender: RefCell<Option<oneshot::Sender<Result<(), String>>>>,
        finished: Cell<bool>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = PrintRunIvars]
        pub(super) struct PrintRunObserver;

        unsafe impl NSObjectProtocol for PrintRunObserver {}

        impl PrintRunObserver {
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn did_run(
                &self,
                _operation: &NSPrintOperation,
                _success: bool,
                _context_info: *mut std::ffi::c_void,
            ) {
                self.finish();
            }
        }
    );

    impl PrintRunObserver {
        fn new(
            mtm: MainThreadMarker,
            sender: oneshot::Sender<Result<(), String>>,
        ) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(PrintRunIvars {
                sender: RefCell::new(Some(sender)),
                finished: Cell::new(false),
            });
            unsafe { msg_send![super(this), init] }
        }

        fn finish(&self) {
            self.ivars().finished.set(true);
            if let Some(sender) = self.ivars().sender.borrow_mut().take() {
                // 打印成功和用户取消都算「面板结束了」: 网页侧只需要知道什么
                // 时候可以撤样式, 不需要区分结果, 取消也不该弹错误。
                let _ = sender.send(Ok(()));
            }
        }

        pub(super) fn as_delegate(&self) -> &AnyObject {
            // SAFETY: Self 是 NSObject 子类, 实例本身就是合法的 Objective-C 对象。
            unsafe { &*(std::ptr::from_ref(self).cast::<AnyObject>()) }
        }
    }

    thread_local! {
        static ACTIVE_OBSERVER: RefCell<Option<Retained<PrintRunObserver>>> =
            const { RefCell::new(None) };
    }

    /// 建立 observer 并把它挂到主线程上活到回调之后。
    ///
    /// `NSPrintOperation` 不持有 delegate, 而 `runOperationModal...` 会在面板还
    /// 开着时返回, 所以这里必须自己留一份强引用。
    pub(super) fn install(
        mtm: MainThreadMarker,
        sender: oneshot::Sender<Result<(), String>>,
    ) -> Retained<PrintRunObserver> {
        let observer = PrintRunObserver::new(mtm, sender);
        ACTIVE_OBSERVER.with(|slot| {
            *slot.borrow_mut() = Some(observer.clone());
        });
        observer
    }

    /// 摘掉 observer。只在 delegate 已经回调后生效 —— 面板还开着时 drop 会留下
    /// 悬空 delegate。
    pub(super) fn release() {
        ACTIVE_OBSERVER.with(|slot| {
            let finished = slot
                .borrow()
                .as_ref()
                .is_some_and(|observer| observer.ivars().finished.get());
            if !finished {
                return;
            }
            let taken = slot.borrow_mut().take();
            drop(taken);
        });
    }
}

#[cfg(target_os = "macos")]
async fn print_native(window: WebviewWindow) -> Result<(), String> {
    use std::time::Duration;

    use objc2::sel;
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSPrintInfo;
    use objc2_web_kit::WKWebView;
    use tokio::sync::oneshot;
    use tokio::time::timeout;

    // 面板可以开很久 (用户去翻纸张 / 换打印机), 但一次 IPC 不该永远挂着。
    const PRINT_PANEL_TIMEOUT: Duration = Duration::from_secs(60 * 60);

    let (sender, receiver) = oneshot::channel::<Result<(), String>>();
    let window_for_release = window.clone();

    window
        .with_webview(move |webview| {
            let raw = webview.inner();
            let Some(mtm) = MainThreadMarker::new() else {
                let _ = sender.send(Err("Printing must run on the main thread".to_string()));
                return;
            };

            let Some(webview) = (unsafe { (raw as *const WKWebView).as_ref() }) else {
                let _ = sender.send(Err("WKWebView is unavailable".to_string()));
                return;
            };

            // 默认 NSPrintInfo 就是「系统打印面板 + 默认打印机」, 与导出时
            // 唯一的差别是 job disposition (这里不设置 NSPrintSaveJob)。
            let print_info = NSPrintInfo::new();
            let print_operation = unsafe { webview.printOperationWithPrintInfo(&print_info) };
            print_operation.setShowsPrintPanel(true);
            print_operation.setShowsProgressPanel(true);
            // 与导出同样允许 WebKit 用独立打印线程: 不允许时它会等主线程
            // 的 run loop, 而主线程正卡在模态面板里。
            print_operation.setCanSpawnSeparateThread(true);

            let Some(doc_window) = webview.window() else {
                let _ = sender.send(Err("WKWebView has no host window".to_string()));
                return;
            };

            // 面板是 sheet: 这个调用在面板仍可见时就会返回, delegate 才是
            // 「打印结束」的唯一信号。网页侧靠它决定何时撤掉打印样式。
            let observer = print_run::install(mtm, sender);
            unsafe {
                print_operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                    &doc_window,
                    Some(observer.as_delegate()),
                    Some(sel!(printOperationDidRun:success:contextInfo:)),
                    std::ptr::null_mut(),
                );
            }
        })
        .map_err(|error| error.to_string())?;

    let result = timeout(PRINT_PANEL_TIMEOUT, receiver).await;

    match result {
        Ok(Ok(Ok(()))) => {
            // delegate 已经回调, 面板结束, 可以安全摘掉 observer。
            let _ = window_for_release.run_on_main_thread(print_run::release);
            Ok(())
        }
        Ok(Ok(Err(error))) => Err(error),
        // sender 被提前丢弃 (窗口没了 / 主线程不可用), 面板不会再来回调。
        Ok(Err(_)) => Err("WKWebView print operation was cancelled".to_string()),
        // 超时说明面板可能还开着: observer 必须继续持有 delegate, 不能 drop。
        Err(_) => Err("Print panel did not close".to_string()),
    }
}

// 平台无关的兜底: 网页侧在非 macOS 上退回 `window.print()`, 不会走到这里。
#[cfg(not(target_os = "macos"))]
async fn print_native(_window: WebviewWindow) -> Result<(), String> {
    Err("Native printing is only wired for macOS".to_string())
}

#[cfg(target_os = "macos")]
async fn export_pdf_native(window: WebviewWindow, output: PathBuf) -> Result<(), String> {
    use std::time::Duration;

    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSPrintInfo, NSPrintSaveJob};
    use objc2_foundation::{NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use tokio::sync::oneshot;
    use tokio::time::{sleep, timeout};

    const PRINT_TIMEOUT: Duration = Duration::from_secs(30);
    // The path is reserved by `tempfile`, but AppKit's save job should create
    // the PDF itself instead of treating the empty reservation as a finished
    // export.
    let _ = fs::remove_file(&output);
    let (sender, receiver) = oneshot::channel::<Result<(), String>>();
    let output_for_print = output.clone();

    window
        .with_webview(move |webview| {
            let result = (|| {
                let raw = webview.inner();
                let Some(marker) = MainThreadMarker::new() else {
                    return Err("PDF export must run on the main thread".to_string());
                };

                let Some(webview) = (unsafe { (raw as *const WKWebView).as_ref() }) else {
                    return Err("WKWebView is unavailable".to_string());
                };

                // `createPDFWithConfiguration` is a content snapshot API. On
                // some WebKit versions it keeps screen media and the current
                // viewport, which can put the application shell into the PDF.
                // The native print operation is the same WebView, but uses the
                // print layout/pagination pipeline and runs without a print UI.
                // It therefore honors the existing DOM's @media print rules
                // without changing the screen layout or mounting a print copy.
                let print_info = NSPrintInfo::new();
                let output_path = NSString::from_str(&output_for_print.to_string_lossy());
                let output_url = NSURL::fileURLWithPath(&output_path);
                let settings = unsafe { print_info.dictionary() };
                unsafe {
                    settings.insert(objc2_app_kit::NSPrintJobSavingURL, &output_url);
                    print_info.setJobDisposition(NSPrintSaveJob);
                }

                let print_operation = unsafe { webview.printOperationWithPrintInfo(&print_info) };
                print_operation.setShowsPrintPanel(false);
                print_operation.setShowsProgressPanel(false);
                // WebKit needs the AppKit main run loop while laying out pages.
                // Disallowing a separate print thread can leave `runOperation`
                // waiting on that same run loop forever.
                print_operation.setCanSpawnSeparateThread(true);

                let Some(doc_window) = webview.window() else {
                    return Err("WKWebView has no host window".to_string());
                };

                // This is the same native WebView and the same DOM the user is
                // viewing. No print UI is shown, but the modal API keeps AppKit's
                // run loop alive until WebKit has completed the PDF job.
                let _ = marker;
                unsafe {
                    print_operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                        &doc_window,
                        None,
                        None,
                        std::ptr::null_mut(),
                    );
                }

                Ok(())
            })();
            let _ = sender.send(result);
        })
        .map_err(|error| error.to_string())?;

    timeout(PRINT_TIMEOUT, async {
        receiver
            .await
            .map_err(|_| "WKWebView PDF operation was cancelled".to_string())??;

        // `runOperationModal...` may return as soon as AppKit has handed the
        // job to its print worker. Wait for the actual PDF trailer instead of
        // accepting a partially-written file.
        loop {
            if pdf_file_is_complete(&output) {
                return Ok(());
            }
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .map_err(|_| "WKWebView PDF export timed out after 30 seconds".to_string())?
}

#[cfg(target_os = "windows")]
async fn export_pdf_native(window: WebviewWindow, output: PathBuf) -> Result<(), String> {
    use std::sync::mpsc;
    use std::time::Duration;

    use tokio::task::spawn_blocking;
    use tokio::time::timeout;
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, PrintToPdfCompletedHandler};
    use windows::core::{Interface, PCWSTR};

    let (sender, receiver) = mpsc::channel::<Result<(), String>>();
    let output = output
        .to_string_lossy()
        .encode_utf16()
        .chain(Some(0))
        .collect::<Vec<_>>();

    window
        .with_webview(move |webview| {
            let controller = webview.controller();
            let environment = webview.environment();
            let result = (|| -> windows::core::Result<()> {
                let core = unsafe { controller.CoreWebView2()? };
                let printable = core.cast::<ICoreWebView2_7>()?;
                let environment = environment.cast::<ICoreWebView2Environment6>()?;
                let settings = unsafe { environment.CreatePrintSettings()? };
                // PDF output is a document representation, not a screenshot of
                // the themed app surface. Keep page/background painting off;
                // the print stylesheet also deliberately uses transparent
                // backgrounds.
                unsafe { settings.SetShouldPrintBackgrounds(false)? };
                let output = PCWSTR(output.as_ptr());
                let callback_sender = sender.clone();
                let callback =
                    PrintToPdfCompletedHandler::create(Box::new(move |status, success| {
                        let result = match status {
                            Ok(()) if success => Ok(()),
                            Ok(()) => Err("WebView2 did not create the PDF".to_string()),
                            Err(error) => Err(error.to_string()),
                        };
                        let _ = callback_sender.send(result);
                        Ok(())
                    }));
                unsafe { printable.PrintToPdf(output, &settings, &callback)? };
                Ok(())
            })();

            if let Err(error) = result {
                let _ = sender.send(Err(error.to_string()));
            }
        })
        .map_err(|error| error.to_string())?;

    timeout(
        Duration::from_secs(30),
        spawn_blocking(move || {
            receiver
                .recv()
                .map_err(|_| "WebView2 PDF callback was cancelled".to_string())?
        }),
    )
    .await
    .map_err(|_| "WebView2 PDF export timed out after 30 seconds".to_string())?
    .map_err(|error| error.to_string())?
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
async fn export_pdf_native(_window: WebviewWindow, _output: PathBuf) -> Result<(), String> {
    Err("Native PDF export is not supported on this platform yet".to_string())
}
