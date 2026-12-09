// `deepseek_harness_e2e` 集成测试需要真实 Wry AppHandle（主线程）+ 仓内类型,
// 因此这几个模块对外可见。app crate 无外部消费者, 可见性放宽无成本。
pub mod agent_external;
mod agent_external_config;
mod agent_history;
pub mod agent_image_cache;
pub mod agent_lifecycle;
pub mod agent_session;
mod agent_types;
pub mod agent_wire;
mod app;
mod app_update;
mod apple_sign_in;
mod artifact;
mod cli_link;
mod commands;
pub mod config;
mod connection_probe;
mod daily_activity;
mod device_registration;
mod document_io;
mod document_mutation;
mod dsh;
mod events;
mod external_watch;
mod file_watch;
mod frame_interaction;
mod frame_scrollbar;
mod local_html_preview;
mod lock_utils;
mod maintenance;
mod market_ui_bundle;
mod memo_events;
mod native_close_region;
mod notebook_scope;
mod notebook_transition;
mod plugin;
mod plugin_market_ui;
mod process_window;
mod runtime_log;
#[cfg(windows)]
mod runtime_state;
mod skill_market_ui;
mod storage_initialization;
mod system_data;
mod template_store;
mod update_security;
mod watcher;
mod window_chrome;
mod window_material;
mod window_responsiveness;
mod window_shutdown;

pub use app::{get_app_data_path, get_user_config_dir, APP_DATA_DIR_NAME, USER_CONFIG_DIR_NAME};

pub fn run() {
    app::run();
}
