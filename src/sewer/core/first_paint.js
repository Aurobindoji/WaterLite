/* The chosen theme and mode, before anything is painted: a dark screen must not start out light and fade. */
(function () {
  'use strict';
  try {
    var p = JSON.parse(localStorage.getItem('wl3_prefs_v1') || '{}') || {};
    if (p.theme === 'dark') [document.documentElement, document.body].forEach(function (el) { el.setAttribute('data-theme', 'dark'); });
    if (p.uiMode === 'simple') document.body.classList.add('mode-simple');
  } catch (_) { /* no stored choice: the light theme stays */ }
})();
