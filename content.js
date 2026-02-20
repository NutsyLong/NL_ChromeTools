// Content script for element selection and highlighting
(function() {
  'use strict';

  let isSelectionMode = false;
  let hoveredElement = null;
  let selectedElements = [];
  let overlay = null;

  // Create overlay for highlighting
  function createOverlay() {
    if (overlay) return overlay;
    
    overlay = document.createElement('div');
    overlay.id = 'element-extractor-overlay';
    overlay.style.cssText = `
      position: absolute;
      border: 2px solid #4CAF50;
      background-color: rgba(76, 175, 80, 0.1);
      pointer-events: none;
      z-index: 2147483647;
      display: none;
    `;
    document.body.appendChild(overlay);
    return overlay;
  }

  // Create label for showing element info
  function createLabel() {
    let label = document.getElementById('element-extractor-label');
    if (label) return label;
    
    label = document.createElement('div');
    label.id = 'element-extractor-label';
    label.style.cssText = `
      position: absolute;
      background-color: #4CAF50;
      color: white;
      padding: 4px 8px;
      font-size: 12px;
      font-family: monospace;
      border-radius: 3px;
      pointer-events: none;
      z-index: 2147483648;
      display: none;
      white-space: nowrap;
    `;
    document.body.appendChild(label);
    return label;
  }

  // Get element position and size
  function getElementBounds(element) {
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top + window.scrollY,
      left: rect.left + window.scrollX,
      width: rect.width,
      height: rect.height
    };
  }

  // Generate XPath for an element
  function getXPath(element) {
    if (element.id !== '') {
      return `//*[@id="${element.id}"]`;
    }
    
    if (element === document.body) {
      return '/html/body';
    }

    let ix = 0;
    const siblings = element.parentNode ? element.parentNode.childNodes : [];
    
    for (let i = 0; i < siblings.length; i++) {
      const sibling = siblings[i];
      if (sibling === element) {
        const parentPath = element.parentNode ? getXPath(element.parentNode) : '';
        return `${parentPath}/${element.tagName.toLowerCase()}[${ix + 1}]`;
      }
      if (sibling.nodeType === 1 && sibling.tagName === element.tagName) {
        ix++;
      }
    }
  }

  // Generate CSS selector for an element
  function getCSSSelector(element) {
    if (element.id) {
      return `#${element.id}`;
    }
    
    if (element.className) {
      const classes = element.className.split(' ').filter(c => c).join('.');
      if (classes) {
        return `${element.tagName.toLowerCase()}.${classes}`;
      }
    }
    
    return element.tagName.toLowerCase();
  }

  // Get element details
  function getElementDetails(element) {
    return {
      tagName: element.tagName.toLowerCase(),
      id: element.id,
      className: element.className,
      innerText: element.innerText?.substring(0, 100) || '',
      innerHTML: element.innerHTML?.substring(0, 200) || '',
      xpath: getXPath(element),
      cssSelector: getCSSSelector(element),
      attributes: Array.from(element.attributes).reduce((acc, attr) => {
        acc[attr.name] = attr.value;
        return acc;
      }, {})
    };
  }

  // Highlight element on hover
  function highlightElement(element) {
    if (!overlay) createOverlay();
    if (!element || element === document.body || element === document.documentElement) {
      overlay.style.display = 'none';
      return;
    }

    const bounds = getElementBounds(element);
    overlay.style.top = bounds.top + 'px';
    overlay.style.left = bounds.left + 'px';
    overlay.style.width = bounds.width + 'px';
    overlay.style.height = bounds.height + 'px';
    overlay.style.display = 'block';

    // Show label with element info
    const label = createLabel();
    const info = `${element.tagName.toLowerCase()}${element.id ? '#' + element.id : ''}${element.className ? '.' + element.className.split(' ').join('.') : ''}`;
    label.textContent = info;
    label.style.top = (bounds.top - 25) + 'px';
    label.style.left = bounds.left + 'px';
    label.style.display = 'block';
  }

  // Mouse move handler
  function handleMouseMove(e) {
    if (!isSelectionMode) return;
    
    hoveredElement = e.target;
    highlightElement(hoveredElement);
  }

  // Click handler for element selection
  function handleClick(e) {
    if (!isSelectionMode) return;
    
    e.preventDefault();
    e.stopPropagation();

    if (hoveredElement) {
      const details = getElementDetails(hoveredElement);
      
      // Send to side panel
      chrome.runtime.sendMessage({
        type: 'ELEMENT_SELECTED',
        element: details
      });

      // Add visual indicator for selected element
      hoveredElement.style.outline = '2px solid #2196F3';
      selectedElements.push(hoveredElement);
    }
  }

  // Escape key handler
  function handleKeyDown(e) {
    if (e.key === 'Escape' && isSelectionMode) {
      stopSelectionMode();
    }
  }

  // Start selection mode
  function startSelectionMode() {
    isSelectionMode = true;
    document.body.style.cursor = 'crosshair';
    createOverlay();
    createLabel();
    
    document.addEventListener('mousemove', handleMouseMove, true);
    document.addEventListener('click', handleClick, true);
    document.addEventListener('keydown', handleKeyDown, true);
  }

  // Stop selection mode
  function stopSelectionMode() {
    isSelectionMode = false;
    document.body.style.cursor = '';
    
    if (overlay) {
      overlay.style.display = 'none';
    }
    
    const label = document.getElementById('element-extractor-label');
    if (label) {
      label.style.display = 'none';
    }
    
    document.removeEventListener('mousemove', handleMouseMove, true);
    document.removeEventListener('click', handleClick, true);
    document.removeEventListener('keydown', handleKeyDown, true);
  }

  // Clear selections
  function clearSelections() {
    selectedElements.forEach(el => {
      if (el && el.style) {
        el.style.outline = '';
      }
    });
    selectedElements = [];
  }

  // Extract data from elements using XPath or CSS selector
  function extractData(selector, selectorType, extractOptions) {
    let elements = [];
    
    try {
      if (selectorType === 'xpath') {
        const result = document.evaluate(
          selector,
          document,
          null,
          XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
          null
        );
        
        for (let i = 0; i < result.snapshotLength; i++) {
          elements.push(result.snapshotItem(i));
        }
      } else if (selectorType === 'css') {
        elements = Array.from(document.querySelectorAll(selector));
      }
      
      // Extract data based on options
      const data = elements.map(el => {
        const item = {};
        
        if (extractOptions.innerText) {
          item.innerText = el.innerText || el.textContent || '';
        }
        if (extractOptions.innerHTML) {
          item.innerHTML = el.innerHTML;
        }
        if (extractOptions.outerHTML) {
          item.outerHTML = el.outerHTML;
        }
        if (extractOptions.attributes && extractOptions.attributeList) {
          extractOptions.attributeList.forEach(attr => {
            item[attr] = el.getAttribute(attr);
          });
        }
        
        return item;
      });
      
      return { success: true, data, count: elements.length };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  // Listen for messages from side panel
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    switch (message.type) {
      case 'START_SELECTION':
        startSelectionMode();
        sendResponse({ success: true });
        break;
        
      case 'STOP_SELECTION':
        stopSelectionMode();
        sendResponse({ success: true });
        break;
        
      case 'CLEAR_SELECTIONS':
        clearSelections();
        sendResponse({ success: true });
        break;
        
      case 'EXTRACT_DATA':
        const result = extractData(
          message.selector,
          message.selectorType,
          message.extractOptions
        );
        sendResponse(result);
        break;
        
      case 'HIGHLIGHT_ELEMENTS':
        // Highlight elements matching selector
        try {
          clearSelections();
          let elements = [];
          
          if (message.selectorType === 'xpath') {
            const result = document.evaluate(
              message.selector,
              document,
              null,
              XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
              null
            );
            for (let i = 0; i < result.snapshotLength; i++) {
              elements.push(result.snapshotItem(i));
            }
          } else {
            elements = Array.from(document.querySelectorAll(message.selector));
          }
          
          elements.forEach(el => {
            el.style.outline = '2px solid #FF9800';
            selectedElements.push(el);
          });
          
          sendResponse({ success: true, count: elements.length });
        } catch (error) {
          sendResponse({ success: false, error: error.message });
        }
        break;
    }
    
    return true; // Keep channel open for async response
  });

})();
