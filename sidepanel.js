// Side panel JavaScript for Element Extractor & User Scripts

// ============================================================
// Shared state
// ============================================================

let currentTab = null;
let currentDomain = '';

async function loadCurrentTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tabs[0]) {
    currentTab = tabs[0];
    try {
      const url = new URL(currentTab.url);
      currentDomain = url.hostname;
      document.getElementById('currentUrl').textContent = currentDomain;
    } catch (e) {
      document.getElementById('currentUrl').textContent = 'Invalid URL';
    }
  }
  checkTabMismatch();
}

async function checkTabMismatch() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const urlEl = document.getElementById('currentUrl');
  if (tabs[0] && currentTab) {
    try {
      const activeHostname = new URL(tabs[0].url).hostname;
      if (activeHostname !== currentDomain) {
        urlEl.classList.add('is-mismatched');
        urlEl.title = `Target: ${currentDomain}\nActive tab: ${activeHostname}\nClick 🔄 to update`;
      } else {
        urlEl.classList.remove('is-mismatched');
        urlEl.title = '';
      }
    } catch (e) {
      // ignore invalid URLs
    }
  }
}

function showToast(message, { error = false } = {}) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = 'toast';
  if (error) toast.classList.add('is-error');
  toast.textContent = message;
  document.body.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('is-fading');
    toast.addEventListener('transitionend', () => toast.remove());
  }, error ? 5000 : 4000);
}

// ============================================================
// Tab switching
// ============================================================

function setupTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('is-active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('is-active'));
      btn.classList.add('is-active');
      document.getElementById(btn.dataset.tab).classList.add('is-active');
    });
  });
}

// ============================================================
// Element Extractor
// ============================================================

class ElementExtractor {
  constructor() {
    this.extractedData = null;
    this.templates = [];
    this.isSelectionMode = false;
    this.liveTestTimer = null;
  }

  async init() {
    await this.loadTemplates();
    this.setupEventListeners();
    this.updateTemplatesList();
  }

  async loadTemplates() {
    const result = await chrome.storage.local.get(['templates']);
    this.templates = result.templates || [];
    this.updateTemplatesList();
  }

  async saveTemplates() {
    await chrome.storage.local.set({ templates: this.templates });
  }

  setupEventListeners() {
    // Selection controls
    document.getElementById('startSelection').addEventListener('click', () => this.startSelection());
    document.getElementById('stopSelection').addEventListener('click', () => this.stopSelection());
    document.getElementById('clearAll').addEventListener('click', () => this.clearAll());

    // Selector testing
    document.getElementById('testSelector').addEventListener('click', () => this.testSelector());
    document.getElementById('selectorInput').addEventListener('input', () => {
      document.getElementById('selectorResult').textContent = '';
      document.getElementById('selectorResult').className = 'status-message';
      if (document.getElementById('liveTest').checked) {
        clearTimeout(this.liveTestTimer);
        this.liveTestTimer = setTimeout(() => this.testSelector(), 300);
      }
    });

    // Result format toggle
    document.querySelectorAll('input[name="resultFormat"]').forEach(radio => {
      radio.addEventListener('change', () => this.updateResultsDisplay());
    });

    // Extraction options
    document.getElementById('extractAttributes').addEventListener('change', (e) => {
      document.getElementById('attributeInputSection').classList.toggle('is-visible', e.target.checked);
    });

    // Data extraction
    document.getElementById('extractData').addEventListener('click', () => this.extractData());

    // Results actions
    document.getElementById('copyResults').addEventListener('click', () => this.copyResults());
    document.getElementById('downloadJSON').addEventListener('click', () => this.downloadJSON());
    document.getElementById('downloadTXT').addEventListener('click', () => this.downloadTXT());
    document.getElementById('downloadCSV').addEventListener('click', () => this.downloadCSV());

    // Template actions
    document.getElementById('saveTemplate').addEventListener('click', () => this.showSaveTemplateModal());
    document.getElementById('manageTemplates').addEventListener('click', () => this.showManageTemplatesModal());

    // Template modal actions
    document.getElementById('confirmSaveTemplate').addEventListener('click', () => this.saveCurrentTemplate());
    document.getElementById('cancelSaveTemplate').addEventListener('click', () => this.hideSaveTemplateModal());
    document.getElementById('closeManageTemplates').addEventListener('click', () => this.hideManageTemplatesModal());

    // Template search/filter
    document.getElementById('templateSearchInput').addEventListener('input', () => this.updateAllTemplatesList());
    document.getElementById('templateFilterSite').addEventListener('change', () => this.updateAllTemplatesList());

    // Listen for messages from content script
    chrome.runtime.onMessage.addListener((message) => {
      if (message.type === 'ELEMENT_SELECTED') {
        this.handleElementSelected(message.element);
      }
    });
  }

  async startSelection() {
    if (!currentTab) {
      showToast('No active tab found', { error: true });
      return;
    }

    try {
      await chrome.tabs.sendMessage(currentTab.id, { type: 'START_SELECTION' });
      this.isSelectionMode = true;
      document.getElementById('startSelection').disabled = true;
      document.getElementById('stopSelection').disabled = false;
    } catch (error) {
      console.error('Error starting selection:', error);
      showToast('Could not start selection. Try refreshing the page.', { error: true });
    }
  }

  async stopSelection() {
    if (!currentTab) return;

    try {
      await chrome.tabs.sendMessage(currentTab.id, { type: 'STOP_SELECTION' });
      this.isSelectionMode = false;
      document.getElementById('startSelection').disabled = false;
      document.getElementById('stopSelection').disabled = true;
    } catch (error) {
      console.error('Error stopping selection:', error);
    }
  }

  async clearAll() {
    if (!currentTab) return;

    try {
      await chrome.tabs.sendMessage(currentTab.id, { type: 'CLEAR_SELECTIONS' });
      document.getElementById('selectorInput').value = '';
      document.getElementById('selectorResult').textContent = '';
      document.getElementById('selectorResult').className = 'status-message';
      this.extractedData = null;
      this.updateResultsDisplay();
    } catch (error) {
      console.error('Error clearing selections:', error);
    }
  }

  handleElementSelected(element) {
    const selectorType = document.querySelector('input[name="selectorType"]:checked').value;
    const selector = selectorType === 'xpath' ? element.xpath : element.cssSelector;

    document.getElementById('selectorInput').value = selector;
    this.testSelector();
  }

  async testSelector() {
    const selector = document.getElementById('selectorInput').value.trim();
    const selectorType = document.querySelector('input[name="selectorType"]:checked').value;

    if (!selector) {
      this.showSelectorResult('Please enter a selector', 'error');
      return;
    }

    if (!currentTab) {
      this.showSelectorResult('No active tab', 'error');
      return;
    }

    try {
      const response = await chrome.tabs.sendMessage(currentTab.id, {
        type: 'HIGHLIGHT_ELEMENTS',
        selector: selector,
        selectorType: selectorType
      });

      if (response.success) {
        this.showSelectorResult(`✓ Found ${response.count} element(s)`, 'success');
      } else {
        this.showSelectorResult(`✗ Error: ${response.error}`, 'error');
      }
    } catch (error) {
      this.showSelectorResult(`✗ Error: ${error.message}`, 'error');
    }
  }

  showSelectorResult(message, type) {
    const resultDiv = document.getElementById('selectorResult');
    resultDiv.textContent = message;
    resultDiv.className = `status-message is-${type}`;
  }

  async extractData() {
    const selector = document.getElementById('selectorInput').value.trim();
    const selectorType = document.querySelector('input[name="selectorType"]:checked').value;

    if (!selector) {
      showToast('Please enter a selector', { error: true });
      return;
    }

    if (!currentTab) {
      showToast('No active tab', { error: true });
      return;
    }

    const extractOptions = {
      innerText: document.getElementById('extractInnerText').checked,
      innerHTML: document.getElementById('extractInnerHTML').checked,
      outerHTML: document.getElementById('extractOuterHTML').checked,
      attributes: document.getElementById('extractAttributes').checked,
      attributeList: []
    };

    if (extractOptions.attributes) {
      const attrInput = document.getElementById('attributeList').value.trim();
      if (attrInput) {
        extractOptions.attributeList = attrInput.split(',').map(a => a.trim()).filter(a => a);
      }
    }

    try {
      const response = await chrome.tabs.sendMessage(currentTab.id, {
        type: 'EXTRACT_DATA',
        selector: selector,
        selectorType: selectorType,
        extractOptions: extractOptions
      });

      if (response.success) {
        this.extractedData = response.data;
        this.updateResultsDisplay();
        this.showSelectorResult(`✓ Extracted ${response.count} items`, 'success');
      } else {
        this.showSelectorResult(`✗ Error: ${response.error}`, 'error');
      }
    } catch (error) {
      this.showSelectorResult(`✗ Error: ${error.message}`, 'error');
    }
  }

  getResultFormat() {
    return document.querySelector('input[name="resultFormat"]:checked').value;
  }

  getPlainText() {
    return this.extractedData.map(item => {
      const values = Object.values(item);
      return values.join('\t');
    }).join('\n');
  }

  updateResultsDisplay() {
    const container = document.getElementById('resultsContainer');
    const countSpan = document.getElementById('resultCount');

    if (!this.extractedData || this.extractedData.length === 0) {
      container.innerHTML = '<div class="empty-state">No data extracted yet</div>';
      countSpan.textContent = '';
      return;
    }

    countSpan.textContent = `(${this.extractedData.length} items)`;

    const pre = document.createElement('pre');
    if (this.getResultFormat() === 'plain') {
      pre.textContent = this.getPlainText();
    } else {
      pre.textContent = JSON.stringify(this.extractedData, null, 2);
    }
    container.innerHTML = '';
    container.appendChild(pre);
  }

  async copyResults() {
    if (!this.extractedData || this.extractedData.length === 0) {
      showToast('No data to copy', { error: true });
      return;
    }

    try {
      const text = this.getResultFormat() === 'plain'
        ? this.getPlainText()
        : JSON.stringify(this.extractedData, null, 2);
      await navigator.clipboard.writeText(text);
      showToast('Copied to clipboard!');
    } catch (error) {
      showToast('Failed to copy to clipboard', { error: true });
    }
  }

  downloadJSON() {
    if (!this.extractedData || this.extractedData.length === 0) {
      showToast('No data to download', { error: true });
      return;
    }

    const dataStr = JSON.stringify(this.extractedData, null, 2);
    this.downloadFile(dataStr, `extraction-${Date.now()}.json`, 'application/json');
  }

  downloadTXT() {
    if (!this.extractedData || this.extractedData.length === 0) {
      showToast('No data to download', { error: true });
      return;
    }

    let text = '';
    this.extractedData.forEach((item, index) => {
      text += `Item ${index + 1}:\n`;
      for (const [key, value] of Object.entries(item)) {
        text += `  ${key}: ${value}\n`;
      }
      text += '\n';
    });

    this.downloadFile(text, `extraction-${Date.now()}.txt`, 'text/plain');
  }

  downloadCSV() {
    if (!this.extractedData || this.extractedData.length === 0) {
      showToast('No data to download', { error: true });
      return;
    }

    const allKeys = new Set();
    this.extractedData.forEach(item => {
      Object.keys(item).forEach(key => allKeys.add(key));
    });

    const keys = Array.from(allKeys);
    let csv = keys.map(k => `"${k}"`).join(',') + '\n';

    this.extractedData.forEach(item => {
      const row = keys.map(key => {
        const value = item[key] || '';
        return `"${String(value).replace(/"/g, '""')}"`;
      }).join(',');
      csv += row + '\n';
    });

    this.downloadFile(csv, `extraction-${Date.now()}.csv`, 'text/csv');
  }

  downloadFile(content, filename, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }

  showSaveTemplateModal() {
    const selector = document.getElementById('selectorInput').value.trim();
    if (!selector) {
      showToast('Please configure a selector first', { error: true });
      return;
    }

    document.getElementById('templateName').value = '';
    document.getElementById('templateGlobal').checked = false;
    document.getElementById('saveTemplateModal').classList.add('is-active');
  }

  hideSaveTemplateModal() {
    document.getElementById('saveTemplateModal').classList.remove('is-active');
  }

  async saveCurrentTemplate() {
    const name = document.getElementById('templateName').value.trim();
    if (!name) {
      showToast('Please enter a template name', { error: true });
      return;
    }

    const selector = document.getElementById('selectorInput').value.trim();
    const selectorType = document.querySelector('input[name="selectorType"]:checked').value;
    const isGlobal = document.getElementById('templateGlobal').checked;
    const domain = isGlobal ? '*' : currentDomain;

    const existingIndex = this.templates.findIndex(t => t.name === name && t.domain === domain);
    if (existingIndex !== -1) {
      if (!confirm(`A template named "${name}" already exists for ${domain === '*' ? 'global' : domain}. Overwrite it?`)) {
        return;
      }
    }

    const template = {
      id: existingIndex !== -1 ? this.templates[existingIndex].id : Date.now().toString(),
      name: name,
      domain: domain,
      selector: selector,
      selectorType: selectorType,
      extractOptions: {
        innerText: document.getElementById('extractInnerText').checked,
        innerHTML: document.getElementById('extractInnerHTML').checked,
        outerHTML: document.getElementById('extractOuterHTML').checked,
        attributes: document.getElementById('extractAttributes').checked,
        attributeList: document.getElementById('attributeList').value.split(',').map(a => a.trim()).filter(a => a)
      },
      createdAt: existingIndex !== -1 ? this.templates[existingIndex].createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    if (existingIndex !== -1) {
      this.templates[existingIndex] = template;
    } else {
      this.templates.push(template);
    }

    await this.saveTemplates();
    this.updateTemplatesList();
    this.hideSaveTemplateModal();
    showToast(existingIndex !== -1 ? 'Template updated!' : 'Template saved!');
  }

  updateTemplatesList() {
    const container = document.getElementById('templatesForSite');
    const siteTemplates = this.templates.filter(t =>
      t.domain === currentDomain || t.domain === '*'
    );

    if (siteTemplates.length === 0) {
      container.innerHTML = '<div class="empty-state">No templates for this site</div>';
      return;
    }

    container.innerHTML = '';
    siteTemplates.forEach(template => {
      const item = this.createTemplateItem(template);
      container.appendChild(item);
    });
  }

  createTemplateItem(template, showActions = true) {
    const div = document.createElement('div');
    div.className = 'template-item';

    const nameDiv = document.createElement('div');
    nameDiv.className = 'template-name';
    nameDiv.textContent = template.name;

    const detailsDiv = document.createElement('div');
    detailsDiv.className = 'template-details';
    detailsDiv.textContent = `${template.selectorType.toUpperCase()} • ${template.domain === '*' ? 'Global' : template.domain}`;

    div.appendChild(nameDiv);
    div.appendChild(detailsDiv);

    if (showActions) {
      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'template-item-actions';

      const loadBtn = document.createElement('button');
      loadBtn.className = 'btn btn-small btn-primary';
      loadBtn.textContent = 'Load';
      loadBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.loadTemplate(template);
      });

      const duplicateBtn = document.createElement('button');
      duplicateBtn.className = 'btn btn-small btn-secondary';
      duplicateBtn.textContent = 'Duplicate';
      duplicateBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.duplicateTemplate(template);
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'btn btn-small btn-secondary';
      deleteBtn.textContent = 'Delete';
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.deleteTemplate(template.id);
      });

      actionsDiv.appendChild(loadBtn);
      actionsDiv.appendChild(duplicateBtn);
      actionsDiv.appendChild(deleteBtn);
      div.appendChild(actionsDiv);
    }

    return div;
  }

  loadTemplate(template) {
    document.getElementById('selectorInput').value = template.selector;
    document.querySelector(`input[name="selectorType"][value="${template.selectorType}"]`).checked = true;

    document.getElementById('extractInnerText').checked = template.extractOptions.innerText || false;
    document.getElementById('extractInnerHTML').checked = template.extractOptions.innerHTML || false;
    document.getElementById('extractOuterHTML').checked = template.extractOptions.outerHTML || false;
    const hasAttributes = template.extractOptions.attributes || false;
    document.getElementById('extractAttributes').checked = hasAttributes;
    document.getElementById('attributeList').value =
      hasAttributes && template.extractOptions.attributeList?.length
        ? template.extractOptions.attributeList.join(', ')
        : '';
    document.getElementById('attributeInputSection').classList.toggle('is-visible', hasAttributes);

    showToast(`Loaded template: ${template.name}`);
    setTimeout(() => this.testSelector(), 100);
  }

  async duplicateTemplate(template) {
    const newTemplate = {
      ...template,
      id: Date.now().toString(),
      name: `${template.name} (copy)`,
      createdAt: new Date().toISOString()
    };

    this.templates.push(newTemplate);
    await this.saveTemplates();
    this.updateTemplatesList();
    this.updateAllTemplatesList();
    showToast('Template duplicated!');
  }

  async deleteTemplate(id) {
    if (!confirm('Are you sure you want to delete this template?')) {
      return;
    }

    this.templates = this.templates.filter(t => t.id !== id);
    await this.saveTemplates();
    this.updateTemplatesList();
    this.updateAllTemplatesList();
    showToast('Template deleted');
  }

  showManageTemplatesModal() {
    document.getElementById('templateSearchInput').value = '';
    document.getElementById('templateFilterSite').value = 'all';
    this.updateAllTemplatesList();
    document.getElementById('manageTemplatesModal').classList.add('is-active');
  }

  hideManageTemplatesModal() {
    document.getElementById('manageTemplatesModal').classList.remove('is-active');
  }

  updateAllTemplatesList() {
    const container = document.getElementById('allTemplatesList');
    const filterSite = document.getElementById('templateFilterSite').value;
    const searchTerm = document.getElementById('templateSearchInput').value.toLowerCase();

    let filtered = this.templates;

    if (filterSite === 'current') {
      filtered = filtered.filter(t => t.domain === currentDomain || t.domain === '*');
    }

    if (searchTerm) {
      filtered = filtered.filter(t =>
        t.name.toLowerCase().includes(searchTerm) ||
        t.domain.toLowerCase().includes(searchTerm) ||
        t.selector.toLowerCase().includes(searchTerm)
      );
    }

    if (filtered.length === 0) {
      container.innerHTML = '<div class="empty-state">No templates found</div>';
      return;
    }

    container.innerHTML = '';
    filtered.forEach(template => {
      const item = this.createTemplateItem(template, true);
      container.appendChild(item);
    });
  }
}

// ============================================================
// User Scripts Manager
// ============================================================

const USERSCRIPTS_KEY = 'userscripts_v1';

class UserScriptsManager {
  constructor() {
    this.rules = [];
    this.editingRuleId = null;
  }

  async init() {
    await this.loadRules();
    this.setupEventListeners();
    this.renderList();
  }

  async loadRules() {
    const result = await chrome.storage.local.get([USERSCRIPTS_KEY]);
    this.rules = Array.isArray(result[USERSCRIPTS_KEY]) ? result[USERSCRIPTS_KEY] : [];
  }

  async saveRules() {
    await chrome.storage.local.set({ [USERSCRIPTS_KEY]: this.rules });
  }

  setupEventListeners() {
    // Filter toggle
    document.querySelectorAll('input[name="scriptsFilter"]').forEach(radio => {
      radio.addEventListener('change', () => this.renderList());
    });

    // Add script button
    document.getElementById('addScript').addEventListener('click', () => this.showEditModal());

    // Reload defaults
    document.getElementById('reloadDefaults').addEventListener('click', () => this.reloadDefaults());

    // Modal actions
    document.getElementById('saveScript').addEventListener('click', () => this.saveFromModal());
    document.getElementById('cancelScript').addEventListener('click', () => this.hideEditModal());
  }

  getFilter() {
    return document.querySelector('input[name="scriptsFilter"]:checked').value;
  }

  matchesCurrentSite(rule) {
    if (!currentDomain || !Array.isArray(rule.matches)) return false;
    const currentUrl = currentTab?.url || '';
    return rule.matches.some(pattern => {
      try {
        const escaped = pattern
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replace(/\*/g, '.*');
        return new RegExp('^' + escaped + '$').test(currentUrl);
      } catch {
        return false;
      }
    });
  }

  renderList() {
    const container = document.getElementById('scriptsList');
    const filter = this.getFilter();

    let filtered = this.rules;
    if (filter === 'site') {
      filtered = this.rules.filter(r => this.matchesCurrentSite(r));
    }

    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">${filter === 'site' ? 'No scripts match this site' : 'No scripts yet'}</div>`;
      return;
    }

    container.innerHTML = '';
    filtered.forEach(rule => {
      container.appendChild(this.createScriptItem(rule));
    });
  }

  createScriptItem(rule) {
    const div = document.createElement('div');
    div.className = 'script-item';

    // Header row: toggle + info
    const header = document.createElement('div');
    header.className = 'script-item-header';

    // Toggle switch
    const toggleLabel = document.createElement('label');
    toggleLabel.className = 'toggle-switch script-item-toggle';
    const toggleInput = document.createElement('input');
    toggleInput.type = 'checkbox';
    toggleInput.checked = !!rule.enabled;
    toggleInput.addEventListener('change', () => this.toggleRule(rule.id, toggleInput.checked));
    const toggleSlider = document.createElement('span');
    toggleSlider.className = 'toggle-slider';
    toggleLabel.appendChild(toggleInput);
    toggleLabel.appendChild(toggleSlider);

    // Info
    const info = document.createElement('div');
    info.className = 'script-item-info';
    const name = document.createElement('div');
    name.className = 'script-item-name';
    name.textContent = rule.name || rule.id;
    const meta = document.createElement('div');
    meta.className = 'script-item-meta';
    meta.textContent = `${rule.runAt} • ${(rule.matches || []).join(', ')}`;
    info.appendChild(name);
    info.appendChild(meta);

    header.appendChild(toggleLabel);
    header.appendChild(info);
    div.appendChild(header);

    // Actions row
    const actions = document.createElement('div');
    actions.className = 'script-item-actions';

    const isFileBased = Array.isArray(rule.files) && rule.files.length > 0;

    const editBtn = document.createElement('button');
    editBtn.className = 'btn btn-small btn-secondary';
    editBtn.textContent = 'Edit';
    if (isFileBased) {
      editBtn.disabled = true;
      editBtn.title = 'File-based scripts cannot be edited here';
    } else {
      editBtn.addEventListener('click', () => this.showEditModal(rule));
    }

    const duplicateBtn = document.createElement('button');
    duplicateBtn.className = 'btn btn-small btn-secondary';
    duplicateBtn.textContent = 'Duplicate';
    duplicateBtn.addEventListener('click', () => this.duplicateRule(rule));

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'btn btn-small btn-danger';
    deleteBtn.textContent = 'Delete';
    if (isFileBased) {
      deleteBtn.disabled = true;
      deleteBtn.title = 'File-based scripts cannot be deleted here';
    } else {
      deleteBtn.addEventListener('click', () => this.deleteRule(rule.id));
    }

    const exportBtn = document.createElement('button');
    exportBtn.className = 'btn btn-small btn-secondary';
    exportBtn.textContent = 'Export';
    exportBtn.addEventListener('click', () => this.showExportModal(rule));

    actions.appendChild(editBtn);
    actions.appendChild(duplicateBtn);
    actions.appendChild(exportBtn);
    actions.appendChild(deleteBtn);
    div.appendChild(actions);

    return div;
  }

  async toggleRule(id, enabled) {
    const rule = this.rules.find(r => r.id === id);
    if (rule) {
      rule.enabled = enabled;
      rule.updatedAt = new Date().toISOString();
      await this.saveRules();
    }
  }

  async showEditModal(rule = null) {
    this.editingRuleId = rule ? rule.id : null;
    document.getElementById('scriptEditTitle').textContent = rule ? 'Edit Script' : 'New Script';
    document.getElementById('scriptName').value = rule ? rule.name : '';
    document.getElementById('scriptMatches').value = rule ? (rule.matches || []).join(', ') : '';
    document.getElementById('scriptRunAt').value = rule ? rule.runAt : 'document_idle';

    // For file-based scripts, load the file contents for display
    let code = rule ? rule.code : '';
    if (rule && Array.isArray(rule.files) && rule.files.length > 0 && !code) {
      const parts = [];
      for (const file of rule.files) {
        try {
          const content = await (await fetch(chrome.runtime.getURL(file))).text();
          parts.push(content);
        } catch (e) { /* ignore */ }
      }
      code = parts.join('\n');
    }
    document.getElementById('scriptCode').value = code;
    document.getElementById('scriptEditModal').classList.add('is-active');
  }

  hideEditModal() {
    document.getElementById('scriptEditModal').classList.remove('is-active');
    this.editingRuleId = null;
  }

  async showExportModal(rule) {
    // Build a safe filename from the script name
    const safeName = (rule.name || rule.id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const filePath = `scripts/${safeName}.js`;

    // Get the code (from files if file-based, otherwise from code property)
    let code = rule.code || '';
    if (Array.isArray(rule.files) && rule.files.length > 0 && !code) {
      const parts = [];
      for (const file of rule.files) {
        try {
          const content = await (await fetch(chrome.runtime.getURL(file))).text();
          parts.push(content);
        } catch (e) { /* ignore */ }
      }
      code = parts.join('\n');
    }

    // Build defaults.json entry
    const jsonEntry = JSON.stringify({
      id: safeName,
      name: rule.name,
      enabled: !!rule.enabled,
      matches: rule.matches || [],
      runAt: rule.runAt || 'document_idle',
      files: [filePath]
    }, null, 2);

    // Populate modal
    document.getElementById('exportFilePath').textContent = filePath;
    document.getElementById('exportJsonSnippet').textContent = jsonEntry;

    // Download button
    const downloadBtn = document.getElementById('exportDownloadBtn');
    const newDownloadBtn = downloadBtn.cloneNode(true);
    downloadBtn.parentNode.replaceChild(newDownloadBtn, downloadBtn);
    newDownloadBtn.addEventListener('click', () => {
      const blob = new Blob([code], { type: 'text/javascript' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.js`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Script file downloaded!');
    });

    // Copy JSON button
    const copyBtn = document.getElementById('exportCopyJson');
    const newCopyBtn = copyBtn.cloneNode(true);
    copyBtn.parentNode.replaceChild(newCopyBtn, copyBtn);
    newCopyBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(jsonEntry).then(() => {
        showToast('defaults.json entry copied!');
      });
    });

    // Close button
    const closeBtn = document.getElementById('closeExportModal');
    const newCloseBtn = closeBtn.cloneNode(true);
    closeBtn.parentNode.replaceChild(newCloseBtn, closeBtn);
    newCloseBtn.addEventListener('click', () => {
      document.getElementById('scriptExportModal').classList.remove('is-active');
    });

    document.getElementById('scriptExportModal').classList.add('is-active');
  }

  async saveFromModal() {
    const name = document.getElementById('scriptName').value.trim();
    const matchesStr = document.getElementById('scriptMatches').value.trim();
    const runAt = document.getElementById('scriptRunAt').value;
    const code = document.getElementById('scriptCode').value;

    if (!name) {
      showToast('Please enter a script name', { error: true });
      return;
    }
    if (!matchesStr) {
      showToast('Please enter at least one URL match pattern', { error: true });
      return;
    }

    const matches = matchesStr.split(',').map(m => m.trim()).filter(m => m);

    if (this.editingRuleId) {
      // Update existing
      const rule = this.rules.find(r => r.id === this.editingRuleId);
      if (rule) {
        rule.name = name;
        rule.matches = matches;
        rule.runAt = runAt;
        rule.code = code;
        rule.files = []; // User edited code, no longer file-based
        rule.updatedAt = new Date().toISOString();
      }
    } else {
      // Create new
      this.rules.push({
        id: Date.now().toString(),
        name,
        enabled: true,
        matches,
        runAt,
        code,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    }

    await this.saveRules();
    this.renderList();
    this.hideEditModal();
    showToast(this.editingRuleId ? 'Script updated!' : 'Script created!');
  }

  async duplicateRule(rule) {
    this.rules.push({
      ...rule,
      id: Date.now().toString(),
      name: `${rule.name} (copy)`,
      files: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
    await this.saveRules();
    this.renderList();
    showToast('Script duplicated!');
  }

  async deleteRule(id) {
    if (!confirm('Are you sure you want to delete this script?')) return;
    this.rules = this.rules.filter(r => r.id !== id);
    await this.saveRules();
    this.renderList();
    showToast('Script deleted');
  }

  async reloadDefaults() {
    if (!confirm('This will replace ALL your scripts with the defaults. Continue?')) return;

    try {
      const defaultsUrl = chrome.runtime.getURL('defaults.json');
      const defaults = await (await fetch(defaultsUrl)).json();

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

      this.rules = rules;
      await this.saveRules();
      this.renderList();
      showToast('Defaults reloaded!');
    } catch (error) {
      console.error('Error reloading defaults:', error);
      showToast('Failed to reload defaults', { error: true });
    }
  }
}

// ============================================================
// Initialize
// ============================================================

document.addEventListener('DOMContentLoaded', async () => {
  setupTabs();
  await loadCurrentTab();

  const extractor = new ElementExtractor();
  await extractor.init();

  const userScripts = new UserScriptsManager();
  await userScripts.init();

  // Refresh tab target
  document.getElementById('refreshTab').addEventListener('click', async () => {
    await loadCurrentTab();
    extractor.updateTemplatesList();
    userScripts.renderList();
  });

  // Periodically check for tab mismatch
  setInterval(() => checkTabMismatch(), 2000);
});
