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
    },
    /// AppKit-owned item (`about`, `services`, `hide`, `quit`, `fullscreen`, …).
    Predefined {
        name: String,
        #[serde(default)]
        label: Option<String>,
    },
    Separator,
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
                emit_to_action_host(app, ACTION_EVENT, action.to_string());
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
/// way — Settings has its own text fields to undo/copy in.
fn should_route_to_workspace(focused_label: Option<&str>) -> bool {
    match focused_label {
        None => true,
        Some(label) => label == PREFERENCES_WINDOW,
    }
}

/// Run a workspace command in the window that owns the workspace.
fn emit_to_action_host(
    app: &tauri::AppHandle,
    event: &str,
    payload: impl Clone + serde::Serialize,
) {
    let focused = focused_window(app);
    let use_workspace = should_route_to_workspace(focused.as_ref().map(|window| window.label()));
    let target = if use_workspace {
        app.get_webview_window(WORKSPACE_WINDOW).or(focused)
    } else {
        focused
    };
    if let Some(window) = target {
        let _ = window.emit(event, payload);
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
    Ok(())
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
        } => Box::new(MenuItem::with_id(
            app,
            format!("{ACTION_ID_PREFIX}{action}"),
            label.as_str(),
            true,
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
        } => native_edit_item(app, command, label, accelerator.as_deref())?,
        MenuNode::Predefined { name, label } => predefined_item(app, name, label.as_deref())?,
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
            app, id, label, true, accelerator,
        )?))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, accelerator);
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
            },
            MenuNode::Separator,
            MenuNode::Predefined {
                name: "services".into(),
                label: Some("服务".into()),
            },
            MenuNode::Separator,
            MenuNode::Predefined {
                name: "hide".into(),
                label: Some(format!("隐藏 {name}")),
            },
            MenuNode::Predefined {
                name: "hideOthers".into(),
                label: Some("隐藏其他".into()),
            },
            MenuNode::Separator,
            MenuNode::Predefined {
                name: "quit".into(),
                label: Some(format!("退出 {name}")),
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
            },
            MenuNode::Predefined {
                name: "zoom".into(),
                label: Some("缩放".into()),
            },
            MenuNode::Separator,
            MenuNode::Predefined {
                name: "closeWindow".into(),
                label: Some("关闭窗口".into()),
            },
        ],
    });
    MenuModel { items }
}

fn native_edit_submenu() -> MenuNode {
    MenuNode::Submenu {
        label: "编辑".into(),
        role: None,
        children: vec![
            MenuNode::NativeEdit {
                command: "undo".into(),
                label: "撤销".into(),
                accelerator: Some("CmdOrCtrl+Z".into()),
            },
            MenuNode::NativeEdit {
                command: "redo".into(),
                label: "重做".into(),
                accelerator: Some("CmdOrCtrl+Shift+Z".into()),
            },
            MenuNode::Separator,
            MenuNode::NativeEdit {
                command: "cut".into(),
                label: "剪切".into(),
                accelerator: Some("CmdOrCtrl+X".into()),
            },
            MenuNode::NativeEdit {
                command: "copy".into(),
                label: "拷贝".into(),
                accelerator: Some("CmdOrCtrl+C".into()),
            },
            MenuNode::NativeEdit {
                command: "paste".into(),
                label: "粘贴".into(),
                accelerator: Some("CmdOrCtrl+V".into()),
            },
            MenuNode::NativeEdit {
                command: "selectAll".into(),
                label: "全选".into(),
                accelerator: Some("CmdOrCtrl+A".into()),
            },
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
                    {"kind": "check", "action": "panel.memoList.toggle", "label": "显示侧边栏", "checked": true},
                    {"kind": "nativeEdit", "command": "undo", "label": "撤销"},
                    {"kind": "predefined", "name": "closeWindow", "label": "关闭窗口"},
                    {"kind": "separator"}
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
        assert_eq!(children.len(), 5);
        assert!(matches!(children[1], MenuNode::Check { checked: true, .. }));
    }

    #[test]
    fn action_ids_round_trip_through_the_prefix() {
        let id = format!("{ACTION_ID_PREFIX}memo.create");
        assert_eq!(id.strip_prefix(ACTION_ID_PREFIX), Some("memo.create"));
    }

    #[test]
    fn workspace_commands_skip_the_settings_window() {
        // 设置窗没有 action 订阅者: 焦点在它上面 (或干脆没有焦点) 时必须回落。
        assert!(should_route_to_workspace(None));
        assert!(should_route_to_workspace(Some(PREFERENCES_WINDOW)));
        // 工作区窗口和将来可能出现的其它窗口仍然就近执行。
        assert!(!should_route_to_workspace(Some(WORKSPACE_WINDOW)));
        assert!(!should_route_to_workspace(Some("secondary")));
    }
}
