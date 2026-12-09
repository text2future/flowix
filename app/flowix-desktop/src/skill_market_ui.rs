//! Skill Market UI channel: thin spec over [`crate::market_ui_bundle`].
//!
//! The IPC surface is [`crate::commands::skill_market_ui`]; the shared bundle
//! installer lives in [`crate::market_ui_bundle`]. This module only pins the
//! channel's manifest endpoint, product name and required files.
use crate::market_ui_bundle::MarketUiBundleSpec;

pub(crate) const SPEC: MarketUiBundleSpec = MarketUiBundleSpec {
    manifest_path: "/v1/desktop/skill-market-ui/manifest",
    product: "flowix-skill-market-ui",
    required_files: &[
        "index.html",
        "en/index.html",
        "css/skill-market.css",
        "js/skill-market.js",
        "assets/favicon.ico",
    ],
    asset_dirs: &["en", "css", "js", "assets"],
    allows_extra_file: |_| false,
};

/// Kept for the existing IPC signature; both channels share the same payload.
pub use crate::market_ui_bundle::MarketUiPage as SkillMarketUiPage;

pub async fn ensure_entry_path(
    cloud_base: String,
    root: std::path::PathBuf,
    language: &str,
) -> Result<SkillMarketUiPage, String> {
    crate::market_ui_bundle::ensure_entry_path(&cloud_base, &root, language, &SPEC).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cached_page_opens_even_while_an_update_holds_the_install_lock() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().to_path_buf();
        crate::market_ui_bundle::test_support::write_files(&root, "1.0.0", SPEC.required_files);
        crate::market_ui_bundle::test_support::write_version_pointer(&root, "1.0.0");
        let _updating = crate::market_ui_bundle::test_support::lock().await;
        let cached = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            ensure_entry_path("not-a-network-address".into(), root.clone(), "en-US"),
        )
        .await
        .expect("cached pages must not wait for the update lock or network")
        .unwrap();
        assert_eq!(
            cached.entry_path,
            root.join("versions/1.0.0/en/index.html")
                .display()
                .to_string()
        );
        assert!(cached.cached);
    }

    #[tokio::test]
    async fn first_open_reports_download_failure_instead_of_returning_a_missing_page() {
        let directory = tempfile::tempdir().unwrap();
        let result = ensure_entry_path(
            "not-a-network-address".into(),
            directory.path().to_path_buf(),
            "zh-CN",
        )
        .await;
        assert!(result.is_err());
    }
}
