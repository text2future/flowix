/*
 * First-paint theme boot.
 *
 * React reads ~/.flowix/boot/preference.json through async Tauri IPC, which is
 * too late for the first frame of a new WebView. This script runs before CSS
 * paint and uses, in order:
 *   1. one-shot ?bootTheme= injected by the desktop window command;
 *   2. localStorage cache written by applyTheme();
 *   3. the default Light theme.
 *
 * Keep VALID_RESOLVED_THEMES aligned with the non-gated resolved themes in
 * app/flowix-web/lib/theme/palette.ts. Member themes are applied later,
 * after Cloud verifies the current account entitlement.
 */
(function () {
  try {
    // Member themes are applied after Cloud confirms the current account
    // entitlement in the React theme provider.
    var VALID_RESOLVED_THEMES = ['dark', 'light', 'whale-blue', 'ember'];
    var params = new URLSearchParams(window.location.search || '');
    var bootTheme = params.get('bootTheme');
    var cached = bootTheme || localStorage.getItem('flowix-theme-v2');
    if (!cached) {
      // The original cache used "light" for Whale Blue.
      var legacy = localStorage.getItem('flowix-theme');
      cached = legacy === 'light' ? 'whale-blue' : legacy === 'rock' ? 'light' : legacy;
    }
    var resolved;

    if (VALID_RESOLVED_THEMES.indexOf(cached) !== -1) {
      resolved = cached;
    } else {
      resolved = 'light';
    }

    var root = document.documentElement;
    root.setAttribute('data-theme', resolved);
    root.style.colorScheme = resolved === 'dark' || resolved === 'mist' || resolved === 'ayu-mirage' ? 'dark' : 'light';

    // Restore the last confirmed native material before CSS paints. React
    // refreshes this value through IPC; browser previews never enable it.
    if (('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
        && !window.location.hash.startsWith('#preferences')) {
      var material = localStorage.getItem('flowix-window-material');
      if (material === 'mica' || material === 'vibrancy') {
        root.dataset.windowMaterial = material;
      }
    }

    if (bootTheme && window.history && window.history.replaceState) {
      params.delete('bootTheme');
      var query = params.toString();
      var nextUrl = window.location.pathname + (query ? '?' + query : '') + window.location.hash;
      window.history.replaceState(null, document.title, nextUrl);
    }
  } catch (_) {
    // Invalid cache / storage read errors should still resolve to the default.
    try {
      var root = document.documentElement;
      root.setAttribute('data-theme', 'light');
      root.style.colorScheme = 'light';
    } catch (_) {}
  }
})();
