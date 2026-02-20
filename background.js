// Background service worker for Element Extractor & User Scripts

const USERSCRIPTS_KEY = 'userscripts_v1';

// --- URL pattern matching ---

function matchPatternToRegExp(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp('^' + escaped + '$');
}

function matchesAny(patterns, url) {
  return patterns.some(p => matchPatternToRegExp(p).test(url));
}

// --- Dynamic user scripts (chrome.userScripts API) ---
// Requires Chrome 120+ and Developer Mode enabled in chrome://extensions

async function syncDynamicScripts() {
  if (!chrome.userScripts) return;

  try {
    const existing = await chrome.userScripts.getScripts();
    if (existing.length > 0) {
      await chrome.userScripts.unregister();
    }

    const { [USERSCRIPTS_KEY]: rules } = await chrome.storage.local.get([USERSCRIPTS_KEY]);
    if (!Array.isArray(rules)) return;

    const toRegister = [];
    for (const rule of rules) {
      if (!rule?.enabled || !rule.code) continue;
      // Only register code-based scripts (file-based are handled by content script)
      if (Array.isArray(rule.files) && rule.files.length > 0) continue;
      if (!Array.isArray(rule.matches) || rule.matches.length === 0) continue;

      toRegister.push({
        id: rule.id,
        matches: rule.matches,
        js: [{ code: rule.code }],
        runAt: rule.runAt || 'document_idle',
        world: 'MAIN'
      });
    }

    if (toRegister.length > 0) {
      await chrome.userScripts.register(toRegister);
    }
  } catch (e) {
    console.warn('chrome.userScripts not available (enable Developer Mode in chrome://extensions):', e.message);
  }
}

// Re-sync dynamic scripts whenever storage changes
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[USERSCRIPTS_KEY]) {
    syncDynamicScripts().catch(console.error);
  }
});

// --- Userscripts defaults bootstrap ---

async function ensureDefaults() {
  const existing = await chrome.storage.local.get([USERSCRIPTS_KEY]);
  if (Array.isArray(existing[USERSCRIPTS_KEY])) return;

  const defaultsUrl = chrome.runtime.getURL('defaults.json');
  const defaults = await (await fetch(defaultsUrl)).json();

  // Preserve file references for CSP-safe injection
  const rules = [];
  for (const rule of defaults) {
    rules.push({
      id: rule.id,
      name: rule.name,
      enabled: !!rule.enabled,
      matches: rule.matches || [],
      runAt: rule.runAt || 'document_idle',
      files: rule.files || [],
      code: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
  }

  await chrome.storage.local.set({ [USERSCRIPTS_KEY]: rules });
  // syncDynamicScripts will be triggered by the storage.onChanged listener
}

// --- Side panel ---

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
});

// --- Message handling ---

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'ELEMENT_SELECTED') {
    chrome.runtime.sendMessage(message);
    return false;
  }

  if (message.type === 'GET_CURRENT_TAB') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      sendResponse({ tab: tabs[0] });
    });
    return true;
  }

  if (message.type === 'GET_SCRIPTS') {
    (async () => {
      const { url, runAt } = message;
      const { [USERSCRIPTS_KEY]: rules } = await chrome.storage.local.get([USERSCRIPTS_KEY]);

      const scripts = [];
      for (const rule of (Array.isArray(rules) ? rules : [])) {
        if (!rule?.enabled) continue;
        if (rule.runAt !== runAt) continue;
        if (!Array.isArray(rule.matches) || !matchesAny(rule.matches, url)) continue;
        // File-based scripts: inject via extension URL (content script handles this)
        if (Array.isArray(rule.files) && rule.files.length > 0) {
          for (const f of rule.files) scripts.push({ file: f });
        }
        // Code-based scripts are handled by chrome.userScripts API (registered separately)
      }

      sendResponse({ scripts });
    })().catch(e => {
      console.error(e);
      sendResponse({ scripts: [] });
    });
    return true;
  }

  return false;
});

// --- Lifecycle ---

chrome.runtime.onInstalled.addListener(() => {
  console.log('Element Extractor & User Scripts installed');
  ensureDefaults().then(() => syncDynamicScripts()).catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  ensureDefaults().then(() => syncDynamicScripts()).catch(console.error);
});
