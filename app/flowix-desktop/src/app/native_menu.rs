//! Application menu (macOS menu bar / Windows menu strip).
//!
//! The menu is a **renderer**: structure, labels and accelerators all arrive
//! from the frontend through `sync_app_menu`. The shortcut registry there is the
//! single source of truth for what an action is called and which chord it owns,
//! so keeping a second copy of the labels in Rust used to drift on every
//! language switch and silently ignored user rebinding.
//!
//! Two kinds of entries still need native handling:
//!
//! * `native_edit` — undo / redo / cut / copy / paste / select-all. Cocoa's
//!   predefined versions run through the responder chain and consume their
//!   accelerators before the WebView sees a keydown, which breaks ProseMirror
//!   transactions (managed paste, async attachments, atom deletion). They stay
//!   regular items forwarded to the focused WebView, where
//!   `features/shortcuts/native-edit-menu-bridge` decides between the native
//!   text field and the editor.
//! * `predefined` — items AppKit must own: services, hide/quit, window
//!   minimize/zoom, full screen.
//!
//! Everything else is an `item` whose id is `flowix.action.<actionId>`; clicking
//! it (or its accelerator) emits `flowix://menu-action` and the frontend runs
//! the same action the keyboard path would.

use serde::Deserialize;
use tauri::menu::{
    AboutMetadata, CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu,
};
use tauri::{Emitter, Manager, Wry};

/// Menu ids for action-backed entries: `flowix.action.<actionId>`.
const ACTION_ID_PREFIX: &str = "flowix.action.";
/// Native edit ids keep their historical values so the clipboard bridge stays
/// untouched.
const SELECT_ALL_MENU_ID: &str = "flowix.select-all";
const UNDO_MENU_ID: &str = "flowix.undo";
const REDO_MENU_ID: &str = "flowix.redo";
const CUT_MENU_ID: &str = "flowix.cut";
const COPY_MENU_ID: &str = "flowix.copy";
const PASTE_MENU_ID: &str = "flowix.paste";
const SELECT_ALL_EVENT: &str = "flowix://editor-select-all";
const UNDO_EVENT: &str = "flowix://editor-undo";
const REDO_EVENT: &str = "flowix://editor-redo";
const CUT_EVENT: &str = "flowix://clipboard-cut";
const COPY_EVENT: &str = "flowix://clipboard-copy";
const PASTE_EVENT: &str = "flowix://clipboard-paste";
/// Emitted with the action id as payload when a model-driven item is chosen.
pub const ACTION_EVENT: &str = "flowix://menu-action";

/// One node of the menu model sent by the frontend.
///
/// Field names are single words, so both sides can share them verbatim.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MenuNode {
    Submenu {
        label: String,
        /// `window` / `help` mark the AppKit roles macOS fills in automatically
        /// (window list, Help search field).
        #[serde(default)]
        role: Option<String>,
        #[serde(default)]
        children: Vec<MenuNode>,
    },
    /// Registered action; the id is forwarded to the frontend verbatim.
    Item {
        action: String,
        label: String,
        #[serde(default)]
        accelerator: Option<String>,
        /// SF Symbol name (`info.circle` …), drawn by the icon pass below.
        #[serde(default)]
        icon: Option<String>,
        /// `false` renders the entry greyed out and unclickable. Defaults to
        /// enabled, so every model written before this field existed keeps
        /// working — only the entries whose reachability actually depends on
        /// state (the Format menu without a document) need to send it.
        #[serde(default = "item_enabled_by_default")]
        enabled: bool,
    },
    /// Same as `item`, rendered with a checkmark.
    Check {
        action: String,
        label: String,
        #[serde(default)]
        accelerator: Option<String>,
        checked: bool,
    },
    /// Undo / redo / cut / copy / paste / selectAll.
    NativeEdit {
        command: String,
        label: String,
        #[serde(default)]
        accelerator: Option<String>,
        /// Same meaning as on `item`: the undo/redo pair only has a target while
        /// an editor exists. Clipboard entries leave it out — they go through the
        /// Cocoa responder chain and stay usable in any focused text field.
        #[serde(default = "item_enabled_by_default")]
        enabled: bool,
    },
    /// AppKit-owned item (`about`, `services`, `hide`, `quit`, `fullscreen`, …).
    Predefined {
        name: String,
        #[serde(default)]
        label: Option<String>,
        /// Same SF Symbol escape hatch as `item` — AppKit's predefined items
        /// accept an image once they are in the menu, just not at construction.
        #[serde(default)]
        icon: Option<String>,
    },
    Separator,
}

/// Serde default for `enabled`: absent means enabled.
fn item_enabled_by_default() -> bool {
    true
}

impl MenuNode {
    /// SF Symbol requested by the frontend for this entry, if any.
    ///
    /// Unused on Windows/Linux: neither platform has an app menu here, so the
    /// icon pass is macOS-only and the field only travels through serde.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn icon(&self) -> Option<&str> {
        match self {
            MenuNode::Item { icon, .. } | MenuNode::Predefined { icon, .. } => icon.as_deref(),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct MenuModel {
    pub items: Vec<MenuNode>,
}

/// Installs the application menu and routes native menu actions.
pub fn configure(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    builder
        .enable_macos_default_menu(false)
        .menu(|app| {
            let name = app.package_info().name.clone();
            build_menu(app, &fallback_model(&name))
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if let Some(action) = id.strip_prefix(ACTION_ID_PREFIX) {
                emit_to_action_host(app, action);
                return;
            }
            if let Some(event_name) = native_edit_event(id) {
                emit_to_focused(app, event_name, ());
            }
        })
}

/// Window that hosts the workspace, and therefore the only WebView with a
/// `flowix://menu-action` listener (`features/shortcuts/app-menu-bridge`).
const WORKSPACE_WINDOW: &str = "main";
/// Settings is its own WebView: no workspace state, no menu-action listener.
const PREFERENCES_WINDOW: &str = "preferences";

/// Should a workspace command go to the workspace window instead of the focused
/// one?
///
/// The menu is application-wide, so with Settings frontmost the focused window
/// has no listener and the command would be dropped silently. Empty focus (no
/// window is key) has the same outcome. Native edit events are *not* routed this
/// way. Find also targets the focused window because its result is local to the
/// document that window is showing.
fn should_route_to_workspace(action: &str, focused_label: Option<&str>) -> bool {
    if action == "editor.find" {
        return false;
    }
    match focused_label {
        None => true,
        Some(label) => label == PREFERENCES_WINDOW,
    }
}

/// Run a workspace command in the window that owns the workspace.
fn emit_to_action_host(app: &tauri::AppHandle, action: &str) {
    let focused = focused_window(app);
    let use_workspace =
        should_route_to_workspace(action, focused.as_ref().map(|window| window.label()));
    let target = if use_workspace {
        app.get_webview_window(WORKSPACE_WINDOW).or(focused)
    } else {
        focused
    };
    if let Some(window) = target {
        let _ = window.emit(ACTION_EVENT, action);
    }
}

/// Send a payload to the WebView the user is looking at.
fn emit_to_focused(app: &tauri::AppHandle, event: &str, payload: impl Clone + serde::Serialize) {
    if let Some(window) = focused_window(app) {
        let _ = window.emit(event, payload);
    }
}

/// The key window, if any. A background window must never run a command.
fn focused_window(app: &tauri::AppHandle) -> Option<tauri::WebviewWindow> {
    app.webview_windows()
        .into_values()
        .find(|window| window.is_focused().unwrap_or(false))
}

fn native_edit_event(id: &str) -> Option<&'static str> {
    match id {
        SELECT_ALL_MENU_ID => Some(SELECT_ALL_EVENT),
        UNDO_MENU_ID => Some(UNDO_EVENT),
        REDO_MENU_ID => Some(REDO_EVENT),
        CUT_MENU_ID => Some(CUT_EVENT),
        COPY_MENU_ID => Some(COPY_EVENT),
        PASTE_MENU_ID => Some(PASTE_EVENT),
        _ => None,
    }
}

/// Replace the whole application menu. Called once the frontend knows the
/// persisted language, the user's shortcut overrides and the toggle states.
pub fn apply(app: &tauri::AppHandle, model: &MenuModel) -> tauri::Result<()> {
    let menu = build_menu(app, model)?;
    app.set_menu(menu)?;
    #[cfg(target_os = "macos")]
    {
        // `set_menu` hands the NSMenu to AppKit asynchronously through the same
        // main-thread queue, so queuing behind it guarantees we decorate the
        // menu that is actually installed.
        let model = model.clone();
        app.run_on_main_thread(move || macos_icons::install(&model))?;
    }
    Ok(())
}

/// SF Symbol pass over the menu that was just installed.
///
/// Why not at construction: tauri's `MenuItem` has no icon API at all, and
/// `IconMenuItem` only takes a bitmap. AppKit's `NSMenuItem` accepts any
/// `NSImage` at any time, and SF Symbols are the images macOS itself uses, so
/// the cheapest correct route is to walk `NSApp.mainMenu` once after install.
///
/// The walk mirrors the model positionally (the builder emits exactly one menu
/// item per node), which keeps this file the only place that knows the shape.
#[cfg(target_os = "macos")]
pub(crate) mod macos_icons {
    use std::cell::RefCell;
    use std::collections::HashMap;

    use objc2::rc::Retained;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApp, NSImage, NSMenu};
    use objc2_foundation::NSString;

    use super::{MenuModel, MenuNode};

    // 共享渠道自己带的图标 (`NSSharingService.image`)。
    //
    // 这些不是 SF Symbol: AirDrop / 邮件 / 信息各有系统画好的彩色图标, 只能从
    // 服务实例上取。命令层在列渠道时把它们塞进来, 图标 pass 按 key 取用 ——
    // 这样菜单模型依旧只是「我要一个图标」, 不必知道谁是共享。
    thread_local! {
        static SERVICE_ICONS: RefCell<HashMap<String, Retained<NSImage>>> =
            RefCell::new(HashMap::new());
    }

    /// 记住某个渠道的图标, 供下一轮图标 pass 使用 (主线程调用)。
    pub(crate) fn remember_service_icon(key: &str, image: Retained<NSImage>) {
        SERVICE_ICONS.with(|icons| {
            icons.borrow_mut().insert(key.to_string(), image);
        });
    }

    /// 渠道换了一批 (换了文档) 就把旧图标清掉, 免得无界增长。
    pub(crate) fn forget_service_icons() {
        SERVICE_ICONS.with(|icons| icons.borrow_mut().clear());
    }

    pub(super) fn install(model: &MenuModel) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let Some(main_menu) = NSApp(mtm).mainMenu() else {
            return;
        };
        decorate(&main_menu, &model.items);
    }

    fn decorate(menu: &NSMenu, nodes: &[MenuNode]) {
        for (index, node) in nodes.iter().enumerate() {
            let Ok(index) = isize::try_from(index) else {
                continue;
            };
            let Some(item) = menu.itemAtIndex(index) else {
                continue;
            };
            if let Some(image) = node.icon().and_then(image_for) {
                item.setImage(Some(&image));
            }
            if let MenuNode::Submenu { children, .. } = node {
                if let Some(submenu) = item.submenu() {
                    decorate(&submenu, children);
                }
            }
        }
    }

    /// `share:<渠道>` 取系统给的图标, 其它按 SF Symbol 名字解析。名字打错或
    /// 系统上不存在时返回 `None`: 该项退回纯文字, 不会留下空图标位。
    fn image_for(icon: &str) -> Option<Retained<NSImage>> {
        if let Some(key) = icon.strip_prefix("share:") {
            return SERVICE_ICONS.with(|icons| icons.borrow().get(key).cloned());
        }
        NSImage::imageWithSystemSymbolName_accessibilityDescription(&NSString::from_str(icon), None)
    }
}

fn build_menu(app: &tauri::AppHandle, model: &MenuModel) -> tauri::Result<Menu<Wry>> {
    let children = build_children(app, &model.items)?;
    let refs: Vec<&dyn IsMenuItem<Wry>> = children.iter().map(|item| item.as_ref()).collect();
    Menu::with_items(app, &refs)
}

fn build_children(
    app: &tauri::AppHandle,
    nodes: &[MenuNode],
) -> tauri::Result<Vec<Box<dyn IsMenuItem<Wry>>>> {
    nodes.iter().map(|node| build_node(app, node)).collect()
}

fn build_node(app: &tauri::AppHandle, node: &MenuNode) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    Ok(match node {
        MenuNode::Submenu {
            label,
            role,
            children,
        } => {
            let children = build_children(app, children)?;
            let refs: Vec<&dyn IsMenuItem<Wry>> =
                children.iter().map(|item| item.as_ref()).collect();
            let submenu = Submenu::with_items(app, label.as_str(), true, &refs)?;
            match role.as_deref() {
                #[cfg(target_os = "macos")]
                Some("window") => submenu.set_as_windows_menu_for_nsapp()?,
                #[cfg(target_os = "macos")]
                Some("help") => submenu.set_as_help_menu_for_nsapp()?,
                _ => {}
            }
            Box::new(submenu)
        }
        MenuNode::Item {
            action,
            label,
            accelerator,
            enabled,
            // icons are applied by the post-install pass, never at construction
            ..
        } => Box::new(MenuItem::with_id(
            app,
            format!("{ACTION_ID_PREFIX}{action}"),
            label.as_str(),
            *enabled,
            accelerator.as_deref(),
        )?),
        MenuNode::Check {
            action,
            label,
            accelerator,
            checked,
        } => Box::new(CheckMenuItem::with_id(
            app,
            format!("{ACTION_ID_PREFIX}{action}"),
            label.as_str(),
            true,
            *checked,
            accelerator.as_deref(),
        )?),
        MenuNode::NativeEdit {
            command,
            label,
            accelerator,
            enabled,
        } => native_edit_item(app, command, label, accelerator.as_deref(), *enabled)?,
        MenuNode::Predefined { name, label, .. } => predefined_item(app, name, label.as_deref())?,
        MenuNode::Separator => Box::new(PredefinedMenuItem::separator(app)?),
    })
}

/// Undo / redo / clipboard entries.
///
/// macOS keeps them as regular items: Cocoa's predefined versions would consume
/// the accelerator through the responder chain and never reach ProseMirror.
/// Other platforms have no such bridge, so predefined items stay in charge.
fn native_edit_item(
    app: &tauri::AppHandle,
    command: &str,
    label: &str,
    accelerator: Option<&str>,
    enabled: bool,
) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    let id = match command {
        "undo" => UNDO_MENU_ID,
        "redo" => REDO_MENU_ID,
        "cut" => CUT_MENU_ID,
        "copy" => COPY_MENU_ID,
        "paste" => PASTE_MENU_ID,
        "selectAll" => SELECT_ALL_MENU_ID,
        // Unknown commands are a frontend bug; dropping the item beats
        // panicking inside menu construction.
        _ => return Ok(Box::new(PredefinedMenuItem::separator(app)?)),
    };
    #[cfg(target_os = "macos")]
    {
        Ok(Box::new(MenuItem::with_id(
            app, id, label, enabled, accelerator,
        )?))
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Windows/Linux keep Cocoa-equivalent predefined items, whose enablement
        // is owned by the native widget layer; the flag only travels through
        // serde there.
        let _ = (id, accelerator, enabled);
        Ok(Box::new(match command {
            "undo" => PredefinedMenuItem::undo(app, Some(label))?,
            "redo" => PredefinedMenuItem::redo(app, Some(label))?,
            "cut" => PredefinedMenuItem::cut(app, Some(label))?,
            "copy" => PredefinedMenuItem::copy(app, Some(label))?,
            "paste" => PredefinedMenuItem::paste(app, Some(label))?,
            _ => PredefinedMenuItem::select_all(app, Some(label))?,
        }))
    }
}

fn predefined_item(
    app: &tauri::AppHandle,
    name: &str,
    label: Option<&str>,
) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    Ok(match name {
        "about" => Box::new(PredefinedMenuItem::about(
            app,
            label,
            Some(about_metadata(app)),
        )?),
        "services" => Box::new(PredefinedMenuItem::services(app, label)?),
        "hide" => Box::new(PredefinedMenuItem::hide(app, label)?),
        "hideOthers" => Box::new(PredefinedMenuItem::hide_others(app, label)?),
        "showAll" => Box::new(PredefinedMenuItem::show_all(app, label)?),
        "quit" => Box::new(PredefinedMenuItem::quit(app, label)?),
        "minimize" => Box::new(PredefinedMenuItem::minimize(app, label)?),
        "zoom" => Box::new(PredefinedMenuItem::maximize(app, label)?),
        "closeWindow" => Box::new(PredefinedMenuItem::close_window(app, label)?),
        "fullscreen" => Box::new(PredefinedMenuItem::fullscreen(app, label)?),
        "bringAllToFront" => Box::new(PredefinedMenuItem::bring_all_to_front(app, label)?),
        _ => Box::new(PredefinedMenuItem::separator(app)?),
    })
}

fn about_metadata(app: &tauri::AppHandle) -> AboutMetadata<'_> {
    let package = app.package_info();
    let config = app.config();
    AboutMetadata {
        name: Some(package.name.clone()),
        version: Some(package.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config
            .bundle
            .publisher
            .clone()
            .map(|publisher| vec![publisher]),
        ..Default::default()
    }
}

/// First-frame menu, used between process start and the frontend's first
/// `sync_app_menu`. Deliberately free of business actions: anything with an
/// accelerator here would shadow the very actions the frontend is about to
/// register.
fn fallback_model(name: &str) -> MenuModel {
    let mut items = Vec::new();
    #[cfg(target_os = "macos")]
    items.push(MenuNode::Submenu {
        label: name.to_string(),
        role: None,
        children: vec![
            MenuNode::Predefined {
                name: "about".into(),
                label: Some(format!("关于 {name}")),
                // The fallback menu is only on screen for a few frames, but the
                // icon keeps it from visibly jumping when the real model lands.
                icon: Some("info.circle".into()),
            },
            MenuNode::Separator,
            MenuNode::Predefined {
                name: "services".into(),
                label: Some("服务".into()),
                icon: None,
            },
            MenuNode::Separator,
            MenuNode::Predefined {
                name: "hide".into(),
                label: Some(format!("隐藏 {name}")),
                icon: None,
            },
            MenuNode::Predefined {
                name: "hideOthers".into(),
                label: Some("隐藏其他".into()),
                icon: None,
            },
            MenuNode::Separator,
            MenuNode::Predefined {
                name: "quit".into(),
                label: Some(format!("退出 {name}")),
                icon: None,
            },
        ],
    });
    items.push(native_edit_submenu());
    items.push(MenuNode::Submenu {
        label: "窗口".into(),
        role: Some("window".into()),
        children: vec![
            MenuNode::Predefined {
                name: "minimize".into(),
                label: Some("最小化".into()),
                icon: None,
            },
            MenuNode::Predefined {
                name: "zoom".into(),
                label: Some("缩放".into()),
                icon: None,
            },
            MenuNode::Separator,
            MenuNode::Predefined {
                name: "closeWindow".into(),
                label: Some("关闭窗口".into()),
                icon: None,
            },
        ],
    });
    MenuModel { items }
}

fn native_edit_submenu() -> MenuNode {
    // Fallback only: no document exists this early, but the whole menu is
    // replaced a few frames later by the frontend model, so keep it enabled
    // instead of shipping a greyed-out Edit menu on first paint.
    let item = |command: &str, label: &str, accelerator: &str| MenuNode::NativeEdit {
        command: command.into(),
        label: label.into(),
        accelerator: Some(accelerator.into()),
        enabled: true,
    };
    MenuNode::Submenu {
        label: "编辑".into(),
        role: None,
        children: vec![
            item("undo", "撤销", "CmdOrCtrl+Z"),
            item("redo", "重做", "CmdOrCtrl+Shift+Z"),
            MenuNode::Separator,
            item("cut", "剪切", "CmdOrCtrl+X"),
            item("copy", "拷贝", "CmdOrCtrl+C"),
            item("paste", "粘贴", "CmdOrCtrl+V"),
            item("selectAll", "全选", "CmdOrCtrl+A"),
        ],
    }
}

/// Preserve the native text/image clipboard pipeline when no app surface claims
/// an edit-menu action. Sending the selector invokes WebKit, not our menu item.
#[tauri::command]
pub fn perform_native_clipboard_action(
    window: tauri::WebviewWindow,
    action: String,
) -> Result<(), String> {
    if !matches!(action.as_str(), "cut" | "copy" | "paste") {
        return Err("INVALID_CLIPBOARD_ACTION".into());
    }
    #[cfg(target_os = "macos")]
    {
        let app = window.app_handle().clone();
        app.run_on_main_thread(move || {
            if !window.is_focused().unwrap_or(false) {
                return;
            }
            let Some(marker) = objc2::MainThreadMarker::new() else {
                return;
            };
            let selector = match action.as_str() {
                "cut" => objc2::sel!(cut:),
                "copy" => objc2::sel!(copy:),
                _ => objc2::sel!(paste:),
            };
            // All selectors are standard NSResponder clipboard commands, with
            // AppKit choosing the currently focused text field or WebView.
            unsafe {
                objc2_app_kit::NSApp(marker).sendAction_to_from(selector, None, None);
            }
        })
        .map_err(|error| error.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    window
        .eval(&format!(
            "document.execCommand({})",
            serde_json::to_string(&action).map_err(|error| error.to_string())?
        ))
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_edit_ids_keep_their_historical_routes() {
        assert_eq!(native_edit_event(UNDO_MENU_ID), Some(UNDO_EVENT));
        assert_eq!(native_edit_event(SELECT_ALL_MENU_ID), Some(SELECT_ALL_EVENT));
        assert_eq!(native_edit_event("flowix.action.memo.create"), None);
    }

    #[test]
    fn model_parses_every_node_kind() {
        let json = r#"{
            "items": [
                {"kind": "submenu", "label": "文件", "role": "window", "children": [
                    {"kind": "item", "action": "memo.create", "label": "新建笔记", "accelerator": "CmdOrCtrl+N"},
                    {"kind": "item", "action": "app.update.check", "label": "检查更新…", "icon": "arrow.triangle.2.circlepath"},
                    {"kind": "check", "action": "panel.memoList.toggle", "label": "显示侧边栏", "checked": true},
                    {"kind": "nativeEdit", "command": "undo", "label": "撤销", "enabled": false},
                    {"kind": "predefined", "name": "closeWindow", "label": "关闭窗口"},
                    {"kind": "separator"},
                    {"kind": "item", "action": "editor.toggleBold", "label": "加粗", "enabled": false}
                ]}
            ]
        }"#;
        let model: MenuModel = serde_json::from_str(json).expect("model should parse");
        let MenuNode::Submenu {
            label,
            role,
            children,
        } = &model.items[0]
        else {
            panic!("expected submenu");
        };
        assert_eq!(label, "文件");
        assert_eq!(role.as_deref(), Some("window"));
        assert_eq!(children.len(), 7);
        assert!(matches!(children[2], MenuNode::Check { checked: true, .. }));
        // `enabled` is opt-out: an entry that omits it stays clickable, an entry
        // that sends `false` is rendered greyed out by `MenuItem::with_id`.
        assert!(matches!(children[0], MenuNode::Item { enabled: true, .. }));
        assert!(matches!(children[6], MenuNode::Item { enabled: false, .. }));
        // Native edit entries carry the same flag (undo / redo without a document).
        assert!(matches!(
            children[3],
            MenuNode::NativeEdit { enabled: false, .. }
        ));
        // Icons are optional metadata: one entry carries an SF Symbol, the rest
        // fall back to plain text.
        assert_eq!(
            children[1].icon(),
            Some("arrow.triangle.2.circlepath"),
            "icon travels through serde and is read by the macOS icon pass"
        );
        assert_eq!(children[3].icon(), None);
    }

    #[test]
    fn action_ids_round_trip_through_the_prefix() {
        let id = format!("{ACTION_ID_PREFIX}memo.create");
        assert_eq!(id.strip_prefix(ACTION_ID_PREFIX), Some("memo.create"));
    }

    #[test]
    fn workspace_commands_skip_the_settings_window() {
        // 设置窗没有 action 订阅者: 焦点在它上面 (或干脆没有焦点) 时必须回落。
        assert!(should_route_to_workspace("memo.create", None));
        assert!(should_route_to_workspace(
            "memo.create",
            Some(PREFERENCES_WINDOW)
        ));
        // 工作区窗口和将来可能出现的其它窗口仍然就近执行。
        assert!(!should_route_to_workspace(
            "memo.create",
            Some(WORKSPACE_WINDOW)
        ));
        assert!(!should_route_to_workspace("memo.create", Some("secondary")));
    }

    #[test]
    fn find_never_falls_back_to_a_background_workspace() {
        assert!(!should_route_to_workspace("editor.find", None));
        assert!(!should_route_to_workspace(
            "editor.find",
            Some(PREFERENCES_WINDOW)
        ));
        assert!(!should_route_to_workspace(
            "editor.find",
            Some(WORKSPACE_WINDOW)
        ));
    }
}
