// Content script for user script injection (runs at document_start)
// File-based scripts are injected here via extension URLs (CSP-safe).
// Code-based scripts (from UI) are handled by chrome.userScripts API in background.js.
(function () {
  'use strict';

  const pageUrl = location.href;

  // Inject a bundled extension file into the page context (bypasses CSP)
  function injectFile(file) {
    const s = document.createElement('script');
    s.src = chrome.runtime.getURL(file);
    s.onload = () => s.remove();
    (document.head || document.documentElement).appendChild(s);
  }

  async function runStage(runAt) {
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'GET_SCRIPTS',
        url: pageUrl,
        runAt
      });

      for (const script of (res?.scripts || [])) {
        if (script.file) {
          injectFile(script.file);
        }
      }
    } catch (e) {
      // Extension context may not be ready yet, silently ignore
    }
  }

  // Run document_start scripts immediately
  runStage('document_start');

  document.addEventListener(
    'DOMContentLoaded',
    () => runStage('document_end'),
    { once: true }
  );

  window.addEventListener(
    'load',
    () => runStage('document_idle'),
    { once: true }
  );

  // Bridge: allow injected page scripts to communicate back to extension
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__LSR__ !== true) return;

    if (data.type === 'log') {
      console.log('[UserScript]', data.payload);
    }
  });
})();
