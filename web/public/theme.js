/*
 * Sets the colour scheme before the first paint. Loaded as a blocking script
 * from <head>: the server's Content-Security-Policy (script-src 'self') does
 * not allow an inline one. Plain script, no imports. Mirrors state/prefs.ts:
 * the same key, the same shape, the same default.
 */
(function () {
  var theme = 'system';
  try {
    var stored = JSON.parse(localStorage.getItem('atrium.prefs') || 'null');
    if (stored && (stored.theme === 'light' || stored.theme === 'dark' || stored.theme === 'system')) theme = stored.theme;
  } catch (error) {
    // Blocked or unreadable storage: follow the system, as prefs.ts does.
  }
  if (theme === 'system') {
    theme = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', theme);
})();
