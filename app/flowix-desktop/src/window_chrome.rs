//! 窗口原生�?chrome: Windows 边�?�?+ 跨平台主题背�?���?//!
//! 主�?背景色走 Tauri �?`set_background_color` (同时设原生窗口层 + webview �?,
//! 主�?用于消除冷启�?/ webview 重载时的白闪, 让窗口底色与前�?主�?
//! (`styles/theme/*.css` �?`--background`) 对齐。可见背�?���?webview CSS 主�?,
//! 这里�?���?webview �?��制时段�?//!
//! 另按产品主�?�?"os-theme" (dark / light) �?`set_theme` 设原生窗口主�? 让标题栏 /
//! 顶部分隔�?/ 红绿�?��原生 chrome �?webview 内�?明暗一�?(否则深色内�? + 浅色原生
//! chrome 会在窗口顶部露白�?── 原生 chrome 默�?跟随系统外�?, 系统浅色时即使产品主�?//! �?dark 也会画浅色分隔线)�?//!
//! 骞冲彴娉ㄦ剰 (鏉ヨ嚜 Tauri 鏂囨。):
//! - Windows: 窗口�?alpha �?���? 故全部用 alpha=0xFF (不透明)�?//! - macOS:   需�?�� `macos-private-api` (Cargo feature + `tauri.conf.json` �?//!            `app.macOSPrivateApi`), 否则 wry �?`set_background_color` �?WKWebView
//!            �?no-op -- webview 保持默�?不透明白色 (`drawsBackground=YES`), 盖住
//!            NSWindow 背景�?resize 时边缘露白。启用后 wry 会关�?`drawsBackground`
//!            并�? `underPageBackgroundColor`, webview 层即随主题变�?(resize/冷启�?//!            均不露白)。Flowix �?App Store 分发, 私有 API 不影响公证�?//! - Linux:   `window.theme()` �?��不支�?-> `Theme::System` 回退�?light (�?��受降�?�?
use tauri::Manager;

use crate::config::Theme;

#[cfg(target_os = "windows")]
const DARK_BORDER_COLOR: u32 = 0x00463D39; // COLORREF for #393D46
#[cfg(target_os = "windows")]
const LIGHT_BORDER_COLOR: u32 = 0x00BCBCBC; // COLORREF for #BCBCBC

#[cfg(target_os = "windows")]
fn border_color_for_theme(theme: Theme, system: Option<tauri::Theme>) -> u32 {
    let is_dark = match theme {
        Theme::Dark | Theme::AyuMirage | Theme::Mist => true,
        Theme::System => system == Some(tauri::Theme::Dark),
        Theme::WhaleBlue
        | Theme::Light
        | Theme::Everforest
        | Theme::RosePineDawn
        | Theme::Ember
        | Theme::Ulysses
        | Theme::Tokyo => false,
    };
    if is_dark {
        DARK_BORDER_COLOR
    } else {
        LIGHT_BORDER_COLOR
    }
}

#[cfg(target_os = "windows")]
fn apply_window_border_color<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
    theme: Theme,
    system: Option<tauri::Theme>,
) {
    use std::ffi::c_void;
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_BORDER_COLOR};

    let Ok(hwnd) = window.hwnd() else {
        return;
    };

    let border_color = border_color_for_theme(theme, system);

    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border_color as *const _ as *const c_void,
            std::mem::size_of_val(&border_color) as u32,
        );
    }
}

#[cfg(not(target_os = "windows"))]
fn apply_window_border_color<R: tauri::Runtime>(
    _window: &tauri::WebviewWindow<R>,
    _theme: Theme,
    _system: Option<tauri::Theme>,
) {
}

/// Flowix 涓婚 -> Tauri 绐楀彛鑳屾櫙鑹层€?///
/// 色值由前�? `styles/theme/*.css` �?`--background` (oklch) 精��?���?sRGB,
/// 与前�?��色�?齐避免闪色。`Theme::System` �?`system` (当前解析的系统明�?
/// �?`window.theme()` 给出) 落到 light/dark; 取不到系统值时兜底 light�?
pub fn theme_background_color(
    theme: Theme,
    system: Option<tauri::Theme>,
) -> tauri::utils::config::Color {
    const A: u8 = 0xFF;
    match theme {
        // whale-blue oklch(0.968 0.006 255) -> #F2F5F8
        Theme::WhaleBlue => tauri::utils::config::Color(0xF2, 0xF5, 0xF8, A),
        // dark   oklch(0.153 0.009 265) -> #0A0C10
        Theme::Dark => tauri::utils::config::Color(0x0A, 0x0C, 0x10, A),
        // Ayu Mirage --background #1a1f2b
        Theme::AyuMirage => tauri::utils::config::Color(0x1A, 0x1F, 0x2B, A),
        // light and mist --frame-bg #EDECEA
        Theme::Mist => tauri::utils::config::Color(0xED, 0xEC, 0xEA, A),
        Theme::Light => tauri::utils::config::Color(0xED, 0xEC, 0xEA, A),
        // everforest --frame-bg #e5e1d2
        Theme::Everforest => tauri::utils::config::Color(0xE5, 0xE1, 0xD2, A),
        // Rose Pine Dawn --frame-bg #f3ede6
        Theme::RosePineDawn => tauri::utils::config::Color(0xF3, 0xED, 0xE6, A),
        // Ulysses Light --background-primary-alt #eeeff1
        Theme::Ulysses => tauri::utils::config::Color(0xEE, 0xEF, 0xF1, A),
        // Tokyo Night Light sidebar surface #d0d2d8
        Theme::Tokyo => tauri::utils::config::Color(0xD0, 0xD2, 0xD8, A),
        // ember  oklch(0.965 0.005 50)  -> #F6F2F0
        Theme::Ember => tauri::utils::config::Color(0xF6, 0xF2, 0xF0, A),
        Theme::System => match system {
            Some(tauri::Theme::Dark) => tauri::utils::config::Color(0x0A, 0x0C, 0x10, A),
            _ => tauri::utils::config::Color(0xF2, 0xF5, 0xF8, A),
        },
    }
}

/// Flowix 产品主�? -> 对应�?"os-theme" (原生窗口主�?)�?///
/// 决定标�?�?/ 顶部分隔�?/ 红绿�?���?��原生 chrome 的明�? �?webview 内�?主�?
/// 对齐。原�?chrome 默�?跟随系统外�?, 不显式�?�?��: 系统浅色 + 产品 dark 主�? ->
/// 顶部画浅色分隔线 (表现为深色模式下顶部白线)�?///
/// 分类 (按各主�? `--background` 明暗, �?`theme_background_color`):
/// - `Dark` -> `Dark`
/// - `Light` / `WhaleBlue` / other light palettes -> `Light`
/// - `System` -> `None` (璺熼殢 OS 澶栬, 淇濈暀 `ThemeChanged` 瀹炴椂璺熼殢)
///
/// 注意: macOS �?`set_theme` �?app-wide (非单窗口), 任一窗口设置即全局生效�?
pub fn os_theme_for(theme: Theme) -> Option<tauri::Theme> {
    match theme {
        Theme::Dark | Theme::AyuMirage | Theme::Mist => Some(tauri::Theme::Dark),
        Theme::WhaleBlue
        | Theme::Light
        | Theme::Everforest
        | Theme::RosePineDawn
        | Theme::Ember
        | Theme::Ulysses
        | Theme::Tokyo => Some(tauri::Theme::Light),
        Theme::System => None,
    }
}

/// 把主题应用到单个窗口的原�?chrome:
/// 1. `set_theme` - 原生窗口主�? (标�?�?/ 分隔线等 chrome 明暗), �?os-theme�?/// 2. `set_background_color` - 原生窗口�?+ webview 层背�?��, 兜底防闪�?///
/// 两者都�?AppKit / 原生 UI 调用, 必须在主线程执�?。但调用方常�?IPC 命令 /
/// 事件回调线程 (非主线程: Tauri 2 命令�?async runtime, `app.emit` 又在调用线程
/// 同�?触发 `app.listen` 回调), 直接调用会静默失�?—�?典型表现: �?���?(setup
/// 在主线程) 主�?生效, 运�?时切�?��题原�?chrome 不更新。故统一�?/// `run_on_main_thread` dispatch 到主线程, 并在主线程内�?`system` (避免离主线程
/// �?NSApp appearance 拿到旧�?�?
pub fn apply_window_chrome_theme(window: &tauri::WebviewWindow, theme: Theme) {
    let win = window.clone();
    if let Err(e) = window.run_on_main_thread(move || {
        apply_window_chrome_theme_on_main_thread(&win, theme);
    }) {
        tracing::warn!("[window_chrome] run_on_main_thread failed: {e}");
    }
}

/// UI-thread implementation shared by startup dispatch and the awaited theme IPC.
pub(crate) fn apply_window_chrome_theme_on_main_thread(win: &tauri::WebviewWindow, theme: Theme) {
    let os_theme = os_theme_for(theme);
    if let Err(e) = win.set_theme(os_theme) {
        tracing::warn!("[window_chrome] set_theme failed: {e}");
    }
    // Resolve System after clearing any explicit per-window theme override.
    let system = win.theme().ok();
    let is_main_window = win.label() == "main";
    if is_main_window {
        crate::window_material::apply_main_window_material(win, theme);
    }
    let color = theme_background_color(theme, system);
    apply_window_border_color(win, theme, system);
    if is_main_window && theme == Theme::Mist && crate::window_material::is_active() {
        if let Err(e) = win.set_background_color(Some(tauri::utils::config::Color(0, 0, 0, 0))) {
            tracing::warn!("[window_chrome] clear material window background failed: {e}");
        }
    } else {
        if let Err(e) = win.set_background_color(Some(color)) {
            tracing::warn!("[window_chrome] set_background_color failed: {e}");
        }
    }
}

/// 把主题背�?��应用到当前所有窗�?(main / preferences / 动�?tab 窗口)�?
pub fn apply_window_chrome_theme_all(app: &tauri::AppHandle, theme: Theme) {
    for window in app.webview_windows().values() {
        apply_window_chrome_theme(window, theme);
    }
}
