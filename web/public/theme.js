/*
 * Sets the colour scheme and the look before the first paint. Loaded as a blocking script
 * from <head>: the server's Content-Security-Policy (script-src 'self') does
 * not allow an inline one. Plain script, no imports. Mirrors state/prefs.ts:
 * the same key, the same shape, the same default.
 */
(function () {
  var theme = 'system';
  var look = 'graphite';
  try {
    // Preferences saved while Simul was called Atrium move to their new keys, once.
    Object.keys(localStorage).forEach(function (key) {
      if (key.indexOf('atrium.') !== 0) return;
      var now = 'simul.' + key.slice('atrium.'.length);
      if (localStorage.getItem(now) === null) localStorage.setItem(now, localStorage.getItem(key));
      localStorage.removeItem(key);
    });
    var stored = JSON.parse(localStorage.getItem('simul.prefs') || 'null');
    if (stored && (stored.theme === 'light' || stored.theme === 'dark' || stored.theme === 'system')) theme = stored.theme;
    if (stored && (stored.look === 'graphite' || stored.look === 'transit')) look = stored.look;
  } catch (error) {
    // Blocked or unreadable storage: follow the system, as prefs.ts does.
  }
  if (theme === 'system') {
    theme = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-look', look);
})();
