//! macOS 系统共享。
//!
//! 网页层知道「用户在看哪一份文档」, AppKit 知道「这份文件能发给谁」
//! (AirDrop / 邮件 / 信息 …)。这一层是两者之间的边界: 先确认窗口有权读取
//! 该路径, 再把文件 URL 交给系统 —— 要么弹 `NSSharingServicePicker` 让用户选,
//! 要么用菜单里已经选定的那个渠道直接发。
//!
//! 不做的事: 不复制文件、不改名、不生成临时副本 —— 共享的是用户正在看的
//! 那一份。云端分享链接是另一条产品能力, 不在这里。

use std::path::Path;

use tauri::{Manager, WebviewWindow};

use crate::app::state::AppState;
use crate::commands::helpers::can_access_document_path;

/// 文件菜单「共享」二级菜单里的一个渠道。
///
/// `NSSharingService` 没有公开的稳定标识符, 而菜单列表和点击之间只隔一次
/// 交互、同一个进程同一种系统语言 —— 用系统给自己看的标题当 key 足够稳定,
/// 也省掉一份本地映射表 (它在换语言时会立刻失真)。
#[derive(Debug, Clone, serde::Serialize)]
pub struct ShareServiceInfo {
    pub key: String,
    pub label: String,
}

#[tauri::command]
pub async fn share_file(window: WebviewWindow, file_path: String) -> Result<(), String> {
    let path = Path::new(&file_path);
    if !path.is_file() {
        return Err("SHARE_TARGET_NOT_A_FILE".to_string());
    }

    // 与「能读这个文件」同一个判定: 笔记本内的路径由注册表放行, 其它路径要
    // 用户亲自选过 / 拖进来过。共享面板等于把文件外发, 门槛不能比读取更低。
    if !can_access_document_path(path, window.label(), &window.state::<AppState>()) {
        return Err("SHARE_TARGET_NOT_AUTHORIZED".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        platform::present(window, path.to_path_buf()).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Err("SHARE_SHEET_UNAVAILABLE".to_string())
    }
}

/// 列出「这份文件能发到哪些渠道」。
///
/// 菜单要在建的时候就拿到标题 (AppKit 只渲染模型), 所以由网页侧带着当前
/// 文档路径来问一次。没有文档 / 路径不可读时返回空列表 —— 网页侧会退回一个
/// 普通的「共享…」入口, 而不是留一个点开什么都没有的子菜单。
#[tauri::command]
pub async fn list_share_services(
    window: WebviewWindow,
    file_path: String,
) -> Result<Vec<ShareServiceInfo>, String> {
    let path = Path::new(&file_path);
    if !path.is_file() {
        return Ok(Vec::new());
    }

    #[cfg(target_os = "macos")]
    {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let target = file_path.clone();
        window
            .run_on_main_thread(move || {
                // AppKit 的服务查询与真正的菜单构建都在主线程。
                let _ = sender.send(platform::services_for(&target));
            })
            .map_err(|error| error.to_string())?;
        receiver
            .await
            .map_err(|_| "SHARE_SERVICES_UNAVAILABLE".to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, file_path);
        Ok(Vec::new())
    }
}

/// 用菜单里选定的那个渠道分享文件 (不再弹 picker)。
#[tauri::command]
pub async fn share_file_with_service(
    window: WebviewWindow,
    file_path: String,
    service_key: String,
) -> Result<(), String> {
    let path = Path::new(&file_path);
    if !path.is_file() {
        return Err("SHARE_TARGET_NOT_A_FILE".to_string());
    }
    if !can_access_document_path(path, window.label(), &window.state::<AppState>()) {
        return Err("SHARE_TARGET_NOT_AUTHORIZED".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        window
            .run_on_main_thread(move || {
                let _ = sender.send(platform::perform_with_service(&file_path, &service_key));
            })
            .map_err(|error| error.to_string())?;
        receiver
            .await
            .map_err(|_| "SHARE_SERVICE_UNAVAILABLE".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, file_path, service_key);
        Err("SHARE_SHEET_UNAVAILABLE".to_string())
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::cell::RefCell;
    use std::path::PathBuf;

    use objc2::rc::Retained;
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSImage, NSSharingService, NSSharingServicePicker, NSView};
    use objc2_foundation::{
        NSArray, NSPoint, NSRect, NSRectEdge, NSSize, NSString, NSURL,
    };
    use tauri::WebviewWindow;
    use tokio::sync::oneshot;

    use super::ShareServiceInfo;

    /// 共享项永远是「一个文件 URL」。文件夹 / 文本不走这条路径。
    fn share_items(file_path: &str) -> Option<Retained<NSArray<NSURL>>> {
        if !std::path::Path::new(file_path).is_file() {
            return None;
        }
        let file_url = NSURL::fileURLWithPath(&NSString::from_str(file_path));
        Some(NSArray::from_retained_slice(&[file_url]))
    }

    /// `NSSharingService` 只收未定元素的 NSArray; 元素类型是编译期注解,
    /// 内存布局与带类型的数组一致。
    fn untyped_items(items: &Retained<NSArray<NSURL>>) -> &NSArray {
        unsafe { &*(Retained::as_ptr(items) as *const NSArray) }
    }

    /// 系统给出的、能一起分享这些 items 的服务。macOS 13 起标记为 deprecated
    /// (推荐改用 picker 的 standardShareMenuItem), 但那正是我们要绕开的：
    /// 菜单要的是逐个渠道, 不是一个「共享…」面板入口。
    #[allow(deprecated)]
    fn sharing_services(items: &NSArray) -> Retained<NSArray<NSSharingService>> {
        unsafe { NSSharingService::sharingServicesForItems(items) }
    }

    /// 当前文档可用的渠道, 保持系统给的顺序 (AirDrop 通常在最前)。
    ///
    /// 顺手把每个渠道的图标交给菜单层: 系统给 `NSSharingService` 配好了
    /// `menuItem` (标题 + 彩色图标), 菜单里直接用同一张图才和系统自己的共享
    /// 子菜单长得一样。图标是 `NSImage`, 没法塞进 JSON, 所以走进程内缓存,
    /// 由图标 pass 按 `share:<title>` 取。
    pub fn services_for(file_path: &str) -> Vec<ShareServiceInfo> {
        let Some(items) = share_items(file_path) else {
            return Vec::new();
        };
        let items = untyped_items(&items);

        crate::app::native_menu::macos_icons::forget_service_icons();
        let mut services: Vec<ShareServiceInfo> = Vec::new();
        for service in sharing_services(items).iter() {
            if !unsafe { service.canPerformWithItems(Some(items)) } {
                continue;
            }
            let title = service.title().to_string();
            // 同一个标题出现两次只留一个: key 是标题, 重复会让菜单项互相覆盖。
            if title.trim().is_empty() || services.iter().any(|entry| entry.key == title) {
                continue;
            }
            crate::app::native_menu::macos_icons::remember_service_icon(
                &title,
                service_image(&service),
            );
            services.push(ShareServiceInfo {
                key: title.clone(),
                label: title,
            });
        }
        services
    }

    /// 系统为这个服务准备好的菜单项图标 (AirDrop / 邮件 / 信息 …)。
    ///
    /// `NSSharingService.image` 就是共享菜单里显示的那一张, 直接拿它比自己画
    /// 图标更贴近系统 (也不需要跟着 Apple 换设计)。
    fn service_image(service: &NSSharingService) -> Retained<NSImage> {
        service.image()
    }

    /// 用指定渠道直接分享。服务可能在菜单建好之后消失 (用户卸载了 App),
    /// 所以每次点击都重新问一遍系统, 而不是缓存实例。
    pub fn perform_with_service(file_path: &str, service_key: &str) -> Result<(), String> {
        let Some(items) = share_items(file_path) else {
            return Err("SHARE_TARGET_NOT_A_FILE".to_string());
        };
        let items = untyped_items(&items);

        for service in sharing_services(items).iter() {
            if service.title().to_string() != service_key {
                continue;
            }
            if !unsafe { service.canPerformWithItems(Some(items)) } {
                return Err("SHARE_SERVICE_CANNOT_PERFORM".to_string());
            }
            unsafe { service.performWithItems(items) };
            return Ok(());
        }
        Err("SHARE_SERVICE_NOT_FOUND".to_string())
    }

    thread_local! {
        /// 面板显示期间必须有人持有 picker, 否则 AppKit 拿到的是已释放的对象。
        /// 下一次共享直接替换旧的 picker: 同一时刻只会有一个面板。
        static ACTIVE_PICKER: RefCell<Option<Retained<NSSharingServicePicker>>> =
            const { RefCell::new(None) };
    }

    pub async fn present(window: WebviewWindow, path: PathBuf) -> Result<(), String> {
        let (sender, receiver) = oneshot::channel::<Result<(), String>>();

        window
            .with_webview(move |webview| {
                let result = (|| {
                    if MainThreadMarker::new().is_none() {
                        return Err("Share sheet must run on the main thread".to_string());
                    }

                    let raw = webview.inner();
                    // 同一个 WKWebView 指针也是 NSView: 共享面板需要一块视图
                    // 作为弹出的锚点 (菜单项本身没有可锚的矩形)。
                    let Some(view) = (unsafe { (raw as *const NSView).as_ref() }) else {
                        return Err("WKWebView is unavailable".to_string());
                    };

                    let file_url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
                    let items: Retained<NSArray<NSURL>> = NSArray::from_retained_slice(&[file_url]);
                    // `initWithItems:` 收的是未定元素的 NSArray; 元素类型只是
                    // 编译期注解, 两种实例的内存布局完全一致。
                    let untyped = unsafe { &*(Retained::as_ptr(&items) as *const NSArray) };

                    let picker = unsafe {
                        NSSharingServicePicker::initWithItems(
                            NSSharingServicePicker::alloc(),
                            untyped,
                        )
                    };

                    // 锚在内容区顶部中央, 让面板从标题栏下方展开。
                    let bounds = view.bounds();
                    let anchor = NSRect::new(
                        NSPoint::new(bounds.size.width / 2.0, bounds.size.height - 4.0),
                        NSSize::new(1.0, 1.0),
                    );
                    picker.showRelativeToRect_ofView_preferredEdge(
                        anchor,
                        view,
                        NSRectEdge::MinY,
                    );

                    ACTIVE_PICKER.with(|slot| {
                        slot.replace(Some(picker));
                    });
                    Ok(())
                })();
                let _ = sender.send(result);
            })
            .map_err(|error| error.to_string())?;

        receiver
            .await
            .map_err(|_| "Share sheet was cancelled".to_string())?
    }
}
