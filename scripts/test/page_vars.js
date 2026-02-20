// Example: page-context access (runs at document_start)
(function () {
  console.log("[UserScript] page_vars.js - location:", location.href);
  window.postMessage({ __LSR__: true, type: "log", payload: "page_vars ran" }, "*");
})();
