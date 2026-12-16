//! Plugin Market UI channel: thin spec over [`crate::market_ui_bundle`].
//!
//! The plugin market lists static single-file pages ("plugins") that organize
//! notebook content, mirroring the Skill Market channel: the page bundle is
//! downloaded from the official release and cached, never blocking on network
//! once a valid version exists. Plugin pages ship inside the bundle under
//! `plugins/<plugin-id>.html` so installing one works offline.
use crate::market_ui_bundle::MarketUiBundleSpec;
use std::path::{Path, PathBuf};

pub use crate::market_ui_bundle::MarketUiPage;

pub(crate) const SPEC: MarketUiBundleSpec = MarketUiBundleSpec {
    manifest_path: "/v1/desktop/plugin-market-ui/manifest",
    product: "flowix-plugin-market-ui",
    required_files: &[
        "index.html",
        "en/index.html",
        "css/plugin-market.css",
        "js/plugin-market.js",
        "assets/favicon.ico",
    ],
    asset_dirs: &["en", "css", "js", "assets", "plugins"],
    allows_extra_file: is_plugin_page_path,
};

pub async fn ensure_entry_path(
    cloud_base: String,
    root: std::path::PathBuf,
    language: &str,
) -> Result<MarketUiPage, String> {
    crate::market_ui_bundle::ensure_entry_path(&cloud_base, &root, language, &SPEC).await
}

/// `plugins/<plugin-id>.html` is the only extra file shape a bundle may carry.
fn is_plugin_page_path(path: &str) -> bool {
    path.strip_prefix("plugins/")
        .and_then(|rest| rest.strip_suffix(".html"))
        .is_some_and(valid_plugin_id)
}

/// Same shape as template IDs: lowercase slug segments joined by hyphens.
pub fn valid_plugin_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|character| character.is_ascii_lowercase() || character.is_ascii_digit())
        })
}

/// Local copy of an official plugin page, ready to be installed into a notebook.
pub fn bundled_plugin_path(
    bundle_root: &Path,
    plugin_id: &str,
    bundle_version: Option<&str>,
) -> Option<PathBuf> {
    if !valid_plugin_id(plugin_id) {
        return None;
    }
    let directory =
        crate::market_ui_bundle::installed_version_dir(bundle_root, &SPEC, bundle_version)?;
    let path = directory.join("plugins").join(format!("{plugin_id}.html"));
    path.is_file().then_some(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugin_page_paths_are_the_only_extra_files() {
        assert!(is_plugin_page_path("plugins/workbench.html"));
        assert!(!is_plugin_page_path("plugins/Workbench.html"));
        assert!(!is_plugin_page_path("plugins/workbench.css"));
        assert!(!is_plugin_page_path("plugins/nested/workbench.html"));
        assert!(!is_plugin_page_path("js/plugin-market.js"));
    }

    #[test]
    fn plugin_ids_follow_the_template_slug_shape() {
        assert!(valid_plugin_id("workbench"));
        assert!(valid_plugin_id("karpathy-knowledge"));
        assert!(!valid_plugin_id(""));
        assert!(!valid_plugin_id("Workbench"));
        assert!(!valid_plugin_id("-leading"));
        assert!(!valid_plugin_id("trail-"));
    }

    #[test]
    fn bundled_plugin_requires_an_installed_version() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().to_path_buf();
        assert!(bundled_plugin_path(&root, "workbench", None).is_none());
        let mut files: Vec<&'static str> = SPEC.required_files.to_vec();
        files.push("plugins/workbench.html");
        crate::market_ui_bundle::test_support::write_files(&root, "1.0.0", &files);
        crate::market_ui_bundle::test_support::write_version_pointer(&root, "1.0.0");
        let path = bundled_plugin_path(&root, "workbench", None).unwrap();
        assert_eq!(path.file_name().unwrap(), "workbench.html");
        crate::market_ui_bundle::test_support::write_files(&root, "2.0.0", &files);
        crate::market_ui_bundle::test_support::write_version_pointer(&root, "2.0.0");
        assert_eq!(
            bundled_plugin_path(&root, "workbench", Some("1.0.0")),
            Some(path)
        );
        assert!(bundled_plugin_path(&root, "workbench", Some("../escape")).is_none());
        assert!(bundled_plugin_path(&root, "missing", None).is_none());
        assert!(bundled_plugin_path(&root, "../escape", None).is_none());
    }
}
