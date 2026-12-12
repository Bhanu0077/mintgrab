// ==UserScript==
// @name         MintGrab - Teachmint Bulk Downloader
// @namespace    https://github.com/YOUR_USERNAME/mintgrab
// @version      1.2.0
// @description  Persistent button to search, select, and bulk download PDFs and images from Teachmint
// @match        https://www.teachmint.com/*
// @match        https://app.teachmint.com/*
// @downloadURL  https://raw.githubusercontent.com/YOUR_USERNAME/mintgrab/main/mintgrab.user.js
// @updateURL    https://raw.githubusercontent.com/YOUR_USERNAME/mintgrab/main/mintgrab.user.js
// @run-at       document-start
// @grant        none
// ==/UserScript==

(() => {
  const BTN_ID = 'tm-bulk-download-btn';
  const STYLE_ID = 'tm-dl-custom-styles';

  // Captured live from Teachmint's own API traffic
  const capturedAuth = {
    fetchUser: '',
    classId: ''
  };

  // 1. Intercept fetch() to capture real fetch-user & class_id automatically
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    try {
      const [resource, config] = args;
      const url = typeof resource === 'string' ? resource : (resource?.url || '');

      if (url.includes('teachmint.com') && config?.headers) {
        const h = config.headers;
        const fu = typeof h.get === 'function'
          ? (h.get('fetch-user') || h.get('Fetch-User'))
          : (h['fetch-user'] || h['Fetch-User']);
        if (fu) capturedAuth.fetchUser = fu;
      }

      if (url.includes('teachmint.com') && typeof config?.body === 'string') {
        const m = config.body.match(/"class_id"\s*:\s*"?(\d+)"?/);
        if (m) capturedAuth.classId = m[1];
      }
    } catch (_) {}
    return origFetch.apply(this, args);
  };

  // 2. Intercept XMLHttpRequest as well (in case Teachmint uses Axios/XHR)
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (header, value) {
    if (header && header.toLowerCase() === 'fetch-user' && value) {
      capturedAuth.fetchUser = value;
    }
    return origSetHeader.apply(this, arguments);
  };

  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) {
    try {
      if (typeof body === 'string') {
        const m = body.match(/"class_id"\s*:\s*"?(\d+)"?/);
        if (m) capturedAuth.classId = m[1];
      }
    } catch (_) {}
    return origSend.apply(this, arguments);
  };

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const styleTag = document.createElement('style');
    styleTag.id = STYLE_ID;
    styleTag.textContent = `
      #tm-dl-list-container {
        overflow-y: scroll !important;
        scrollbar-width: auto;
        scrollbar-color: #9ca3af #f3f4f6;
      }
      #tm-dl-list-container::-webkit-scrollbar {
        width: 10px;
        display: block;
      }
      #tm-dl-list-container::-webkit-scrollbar-track {
        background: #f3f4f6;
        border-radius: 6px;
      }
      #tm-dl-list-container::-webkit-scrollbar-thumb {
        background-color: #9ca3af;
        border-radius: 6px;
        border: 2px solid #f3f4f6;
      }
      #tm-dl-list-container::-webkit-scrollbar-thumb:hover {
        background-color: #6b7280;
      }
    `;
    (document.head || document.documentElement).appendChild(styleTag);
  }

  function resolveClassId() {
    // Priority 1: Live intercepted class_id from Teachmint's active classroom API call
    if (capturedAuth.classId) return capturedAuth.classId;

    // Priority 2: Explicit classroom ID in URL path/query
    const urlMatch = window.location.href.match(/(?:classroom|class_id|class)[=/](\d{6,15})/i);
    if (urlMatch) return urlMatch[1];

    // Priority 3: Check storage specifically for class_id key
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const val = store.getItem(store.key(i)) || '';
        const m = val.match(/"class_id"\s*:\s*"?(\d{6,15})"?/);
        if (m) return m[1];
      }
    }
    return null;
  }

  function resolveUserUuid() {
    if (capturedAuth.fetchUser) return capturedAuth.fetchUser;

    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) || '';
        const val = store.getItem(key) || '';
        if (/user|auth|profile|uid/i.test(key) || /"user_id"|"uid"/i.test(val)) {
          const m = val.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
          if (m) return m[0];
        }
      }
    }
    return '';
  }

  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  const MIME_TO_EXT = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/bmp': 'bmp',
    'image/svg+xml': 'svg',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-excel': 'xls',
    'text/plain': 'txt',
    'application/zip': 'zip'
  };

  function detectExtension(url, contentType = '', rawName = '', hintExt = '') {
    const cleanMime = contentType.split(';')[0].trim().toLowerCase();
    if (MIME_TO_EXT[cleanMime]) return MIME_TO_EXT[cleanMime];

    try {
      const parsed = new URL(url);
      const pathMatch = parsed.pathname.match(/\.([a-zA-Z0-9]{2,5})$/);
      if (pathMatch) return pathMatch[1].toLowerCase();

      const rct = parsed.searchParams.get('response-content-type') || '';
      if (MIME_TO_EXT[rct.toLowerCase()]) return MIME_TO_EXT[rct.toLowerCase()];
    } catch (_) {}

    const nameMatch = rawName.match(/\.([a-zA-Z0-9]{2,5})$/);
    if (nameMatch) return nameMatch[1].toLowerCase();

    if (hintExt) return hintExt;
    return 'file';
  }

  function buildCleanFileName(rawName, url, contentType = '', hintExt = '') {
    let baseName = rawName.replace(/[/\\?%*:|"<>]/g, '-').trim();
    const ext = detectExtension(url, contentType, baseName, hintExt);

    if (!/\.[a-zA-Z0-9]{2,5}$/.test(baseName) && ext !== 'file') {
      baseName += `.${ext}`;
    }
    return baseName;
  }

  function extractFilesFromItems(rawItems) {
    const fileEntries = [];

    rawItems.forEach(item => {
      const collected = [];

      const pushSource = (src, hintExt = '') => {
        if (!src) return;
        if (typeof src === 'string' && src.startsWith('http')) {
          collected.push({ url: src, hintExt });
        } else if (typeof src === 'object') {
          const possibleUrl = src.url || src.link || src.file_url || src.image_url || src.src || src.signed_url;
          if (typeof possibleUrl === 'string' && possibleUrl.startsWith('http')) {
            collected.push({ url: possibleUrl, hintExt });
          }
        }
      };

      if (Array.isArray(item.attachments)) item.attachments.forEach(a => pushSource(a, ''));
      if (Array.isArray(item.images)) item.images.forEach(img => pushSource(img, 'jpg'));
      if (Array.isArray(item.files)) item.files.forEach(f => pushSource(f, ''));
      if (Array.isArray(item.media)) item.media.forEach(m => pushSource(m, ''));

      if (collected.length === 0) {
        pushSource(item.image_url, 'jpg');
        pushSource(item.file_url, '');
        pushSource(item.url, '');
        pushSource(item.attachment, '');
      }

      const seenUrls = new Set();
      const uniqueFiles = collected.filter(f => {
        if (seenUrls.has(f.url)) return false;
        seenUrls.add(f.url);
        return true;
      });

      uniqueFiles.forEach((f, idx) => {
        const suffix = uniqueFiles.length > 1 ? ` (${idx + 1})` : '';
        const displayName = `${item.name || 'Untitled'}${suffix}`;
        const ext = detectExtension(f.url, '', item.name || '', f.hintExt);
        fileEntries.push({
          url: f.url,
          displayName,
          ext,
          hintExt: f.hintExt
        });
      });
    });

    return fileEntries;
  }

  function updateRowProgress(rowObj, percent, statusText = null) {
    const clamped = Math.max(0, Math.min(100, percent));
    rowObj.fillBar.style.width = `${clamped}%`;
    rowObj.statusBadge.textContent = statusText !== null ? statusText : `${clamped}%`;

    if (clamped >= 100) {
      rowObj.row.style.borderColor = '#22c55e';
      rowObj.fillBar.style.backgroundColor = '#bbf7d0';
      rowObj.statusBadge.style.color = '#15803d';
    } else if (clamped > 0) {
      rowObj.row.style.borderColor = '#4ade80';
      rowObj.fillBar.style.backgroundColor = '#dcfce7';
      rowObj.statusBadge.style.color = '#16a34a';
    } else {
      rowObj.row.style.borderColor = '#e5e7eb';
      rowObj.fillBar.style.backgroundColor = '#dcfce7';
      rowObj.statusBadge.style.color = '#6b7280';
    }
  }

  async function downloadWithRowProgress(entry, rowObj) {
    updateRowProgress(rowObj, 5, '0%');

    const fileRes = await origFetch(entry.url);
    if (!fileRes.ok) throw new Error(`HTTP ${fileRes.status}`);

    const contentType = fileRes.headers.get('Content-Type') || '';
    const fileName = buildCleanFileName(entry.displayName, entry.url, contentType, entry.hintExt);

    const detectedExt = detectExtension(entry.url, contentType, entry.displayName, entry.hintExt);
    if (detectedExt && detectedExt !== 'file') {
      rowObj.typeBadge.textContent = detectedExt.toUpperCase();
    }

    const contentLength = Number(fileRes.headers.get('Content-Length')) || 0;
    const reader = fileRes.body.getReader();
    const chunks = [];
    let receivedLength = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      chunks.push(value);
      receivedLength += value.length;

      if (contentLength > 0) {
        const pct = Math.round((receivedLength / contentLength) * 100);
        updateRowProgress(rowObj, pct, `${pct}%`);
      } else {
        const fakePct = Math.min(90, Math.round(100 * (1 - Math.exp(-receivedLength / (1024 * 1024)))));
        const mb = (receivedLength / (1024 * 1024)).toFixed(1);
        updateRowProgress(rowObj, fakePct, `${mb} MB`);
      }
    }

    const blob = new Blob(chunks, contentType ? { type: contentType } : undefined);
    const blobUrl = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();

    updateRowProgress(rowObj, 100, '100% ✓');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
  }

  function showSelectionModal(fileEntries, activeClassId) {
    document.getElementById('tm-dl-modal-overlay')?.remove();

    const overlay = document.createElement('div');
    overlay.id = 'tm-dl-modal-overlay';
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      backgroundColor: 'rgba(0, 0, 0, 0.55)',
      zIndex: '2147483647',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontFamily: 'system-ui, -apple-system, sans-serif'
    });

    const modal = document.createElement('div');
    Object.assign(modal.style, {
      backgroundColor: '#ffffff',
      color: '#1f2937',
      width: '540px',
      maxWidth: '92vw',
      maxHeight: '84vh',
      borderRadius: '12px',
      display: 'flex',
      flexDirection: 'column',
      boxShadow: '0 10px 30px rgba(0,0,0,0.3)',
      overflow: 'hidden'
    });

    const header = document.createElement('div');
    Object.assign(header.style, {
      padding: '16px 20px',
      borderBottom: '1px solid #e5e7eb',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center'
    });
    header.innerHTML = `<strong style="font-size:16px;">MintGrab — Select Files (${fileEntries.length})</strong>`;

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕';
    Object.assign(closeBtn.style, {
      border: 'none',
      background: 'transparent',
      fontSize: '18px',
      cursor: 'pointer',
      color: '#6b7280'
    });
    closeBtn.onclick = () => overlay.remove();
    header.appendChild(closeBtn);

    const searchWrapper = document.createElement('div');
    Object.assign(searchWrapper.style, {
      padding: '10px 20px',
      borderBottom: '1px solid #e5e7eb',
      backgroundColor: '#ffffff',
      position: 'relative',
      display: 'flex',
      alignItems: 'center'
    });

    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.placeholder = 'Search files by name or type (e.g. unit 5, pdf, jpg)...';
    Object.assign(searchInput.style, {
      width: '100%',
      padding: '8px 32px 8px 12px',
      border: '1px solid #d1d5db',
      borderRadius: '8px',
      fontSize: '13px',
      outline: 'none',
      color: '#111827',
      backgroundColor: '#f9fafb'
    });

    const clearSearchBtn = document.createElement('button');
    clearSearchBtn.textContent = '✕';
    Object.assign(clearSearchBtn.style, {
      position: 'absolute',
      right: '28px',
      border: 'none',
      background: 'transparent',
      color: '#9ca3af',
      fontSize: '14px',
      cursor: 'pointer',
      display: 'none',
      padding: '4px'
    });

    searchWrapper.append(searchInput, clearSearchBtn);

    const controls = document.createElement('div');
    Object.assign(controls.style, {
      padding: '10px 20px',
      backgroundColor: '#f9fafb',
      borderBottom: '1px solid #e5e7eb',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      fontSize: '13px'
    });

    const selectAllLeft = document.createElement('div');
    Object.assign(selectAllLeft.style, {
      display: 'flex',
      alignItems: 'center',
      gap: '8px'
    });

    const selectAllCb = document.createElement('input');
    selectAllCb.type = 'checkbox';
    selectAllCb.checked = true;
    selectAllCb.id = 'tm-select-all';

    const selectAllLabel = document.createElement('label');
    selectAllLabel.htmlFor = 'tm-select-all';
    selectAllLabel.textContent = 'Select / Deselect All';
    selectAllLabel.style.cursor = 'pointer';
    selectAllLabel.style.fontWeight = '500';

    selectAllLeft.append(selectAllCb, selectAllLabel);

    const matchCountLabel = document.createElement('span');
    matchCountLabel.textContent = `Class ID: ${activeClassId}`;
    matchCountLabel.style.color = '#6b7280';
    matchCountLabel.style.fontSize = '12px';

    controls.append(selectAllLeft, matchCountLabel);

    const listContainer = document.createElement('div');
    listContainer.id = 'tm-dl-list-container';
    Object.assign(listContainer.style, {
      padding: '12px 16px 12px 20px',
      overflowY: 'scroll',
      flex: '1',
      display: 'flex',
      flexDirection: 'column',
      gap: '10px'
    });

    const emptyMsg = document.createElement('div');
    emptyMsg.textContent = 'No matching files found.';
    Object.assign(emptyMsg.style, {
      textAlign: 'center',
      color: '#6b7280',
      fontSize: '14px',
      padding: '24px 0',
      display: 'none'
    });
    listContainer.appendChild(emptyMsg);

    const rowItems = fileEntries.map((entry, idx) => {
      const row = document.createElement('label');
      Object.assign(row.style, {
        position: 'relative',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        cursor: 'pointer',
        fontSize: '14px',
        padding: '10px 12px',
        borderRadius: '8px',
        border: '1px solid #e5e7eb',
        backgroundColor: '#ffffff',
        transition: 'border-color 0.2s ease',
        flexShrink: '0'
      });

      const fillBar = document.createElement('div');
      Object.assign(fillBar.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        bottom: '0',
        width: '0%',
        backgroundColor: '#dcfce7',
        zIndex: '0',
        transition: 'width 0.12s linear, background-color 0.25s ease',
        pointerEvents: 'none'
      });

      const leftSide = document.createElement('div');
      Object.assign(leftSide.style, {
        position: 'relative',
        zIndex: '1',
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        flex: '1',
        minWidth: '0'
      });

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = true;
      cb.dataset.index = idx;
      cb.style.flexShrink = '0';

      const nameSpan = document.createElement('span');
      nameSpan.textContent = entry.displayName;
      nameSpan.style.wordBreak = 'break-word';
      nameSpan.style.fontWeight = '500';

      leftSide.append(cb, nameSpan);

      const rightSide = document.createElement('div');
      Object.assign(rightSide.style, {
        position: 'relative',
        zIndex: '1',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        flexShrink: '0'
      });

      const typeBadge = document.createElement('span');
      typeBadge.textContent = entry.ext.toUpperCase();
      Object.assign(typeBadge.style, {
        fontSize: '10px',
        fontWeight: '700',
        padding: '2px 6px',
        borderRadius: '4px',
        backgroundColor: '#f3f4f6',
        color: '#4b5563'
      });

      const statusBadge = document.createElement('span');
      Object.assign(statusBadge.style, {
        fontSize: '12px',
        fontWeight: '600',
        color: '#6b7280'
      });

      rightSide.append(typeBadge, statusBadge);
      row.append(fillBar, leftSide, rightSide);
      listContainer.appendChild(row);

      return { entry, cb, row, fillBar, statusBadge, typeBadge, visible: true };
    });

    const footer = document.createElement('div');
    Object.assign(footer.style, {
      padding: '14px 20px',
      borderTop: '1px solid #e5e7eb',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: '10px'
    });

    const resetBtn = document.createElement('button');
    resetBtn.textContent = 'Reset Progress';
    Object.assign(resetBtn.style, {
      padding: '9px 14px',
      backgroundColor: '#f3f4f6',
      color: '#374151',
      border: '1px solid #d1d5db',
      borderRadius: '6px',
      fontSize: '13px',
      fontWeight: '600',
      cursor: 'pointer',
      display: 'none'
    });

    const dlBtn = document.createElement('button');
    dlBtn.textContent = `Download Selected (${fileEntries.length})`;
    Object.assign(dlBtn.style, {
      padding: '10px 18px',
      backgroundColor: '#1da1f2',
      color: '#ffffff',
      border: 'none',
      borderRadius: '6px',
      fontSize: '14px',
      fontWeight: '600',
      cursor: 'pointer',
      marginLeft: 'auto'
    });

    let isDownloading = false;

    const updateCount = () => {
      if (isDownloading) return;
      const totalSelected = rowItems.filter(r => r.cb.checked).length;
      const visibleItems = rowItems.filter(r => r.visible);
      const visibleSelected = visibleItems.filter(r => r.cb.checked).length;

      dlBtn.style.backgroundColor = '#1da1f2';
      dlBtn.textContent = `Download Selected (${totalSelected})`;
      dlBtn.disabled = totalSelected === 0;
      dlBtn.style.opacity = totalSelected === 0 ? '0.5' : '1';
      selectAllCb.checked = visibleItems.length > 0 && visibleSelected === visibleItems.length;
    };

    const setControlsLocked = (locked) => {
      isDownloading = locked;
      dlBtn.disabled = locked;
      selectAllCb.disabled = locked;
      searchInput.disabled = locked;
      clearSearchBtn.disabled = locked;
      resetBtn.disabled = locked;
      rowItems.forEach(r => { r.cb.disabled = locked; });
    };

    resetBtn.onclick = () => {
      if (isDownloading) return;
      rowItems.forEach(r => updateRowProgress(r, 0, ''));
      resetBtn.style.display = 'none';
      updateCount();
    };

    const filterRows = () => {
      const query = searchInput.value.trim().toLowerCase();
      clearSearchBtn.style.display = query ? 'block' : 'none';

      let visibleCount = 0;
      rowItems.forEach(r => {
        const matchesName = r.entry.displayName.toLowerCase().includes(query);
        const matchesExt = r.entry.ext.toLowerCase().includes(query);
        r.visible = !query || matchesName || matchesExt;
        r.row.style.display = r.visible ? 'flex' : 'none';
        if (r.visible) visibleCount++;
      });

      emptyMsg.style.display = visibleCount === 0 ? 'block' : 'none';
      matchCountLabel.textContent = query ? `Showing ${visibleCount} of ${rowItems.length}` : `Class ID: ${activeClassId}`;
      updateCount();
    };

    searchInput.addEventListener('input', filterRows);
    clearSearchBtn.onclick = () => {
      searchInput.value = '';
      filterRows();
      searchInput.focus();
    };

    selectAllCb.onchange = () => {
      rowItems.forEach(r => {
        if (r.visible) r.cb.checked = selectAllCb.checked;
      });
      updateCount();
    };
    rowItems.forEach(r => { r.cb.onchange = updateCount; });

    dlBtn.onclick = async () => {
      const selectedRows = rowItems.filter(r => r.cb.checked);
      if (selectedRows.length === 0 || isDownloading) return;

      setControlsLocked(true);
      dlBtn.style.backgroundColor = '#1da1f2';
      dlBtn.textContent = `Downloading (0 / ${selectedRows.length})...`;

      for (let i = 0; i < selectedRows.length; i++) {
        const rowObj = selectedRows[i];
        if (rowObj.visible) {
          rowObj.row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

        try {
          await downloadWithRowProgress(rowObj.entry, rowObj);
        } catch (corsErr) {
          const fallbackName = buildCleanFileName(rowObj.entry.displayName, rowObj.entry.url, '', rowObj.entry.hintExt);
          const a = document.createElement('a');
          a.href = rowObj.entry.url;
          a.download = fallbackName;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          document.body.appendChild(a);
          a.click();
          a.remove();
          updateRowProgress(rowObj, 100, 'Opened ✓');
        }

        dlBtn.textContent = `Downloading (${i + 1} / ${selectedRows.length})...`;
        await sleep(500);
      }

      setControlsLocked(false);
      resetBtn.style.display = 'inline-block';
      dlBtn.textContent = `Done! Download Again (${selectedRows.length})`;
      dlBtn.style.backgroundColor = '#16a34a';
    };

    footer.append(resetBtn, dlBtn);
    modal.append(header, searchWrapper, controls, listContainer, footer);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    setTimeout(() => searchInput.focus(), 50);
  }

  async function fetchClassMaterials(classId, userUuid) {
    const apiUrl = ["https://app", "teachmint", "com/tfile/study/material/list"].join(".");
    const headers = {
      "accept": "application/json, text/plain, */*",
      "content-type": "application/json"
    };
    if (userUuid) headers["fetch-user"] = userUuid;

    const res = await origFetch(apiUrl, {
      headers,
      body: JSON.stringify({
        filetypes: "StudyMaterial%2CFolder",
        class_id: String(classId).trim(),
        return_not_processed: true,
        is_file_count_req: false,
        fetch_signed_urls: false
      }),
      method: "POST",
      mode: "cors",
      credentials: "include"
    });

    const rawText = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${rawText}`);
    return JSON.parse(rawText);
  }

  function injectButton() {
    if (!document.body || document.getElementById(BTN_ID)) return;
    ensureStyles();

    const btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.textContent = 'Select & Download Files';
    Object.assign(btn.style, {
      position: 'fixed',
      bottom: '24px',
      right: '24px',
      zIndex: '2147483646',
      padding: '12px 20px',
      backgroundColor: '#1da1f2',
      color: '#ffffff',
      border: 'none',
      borderRadius: '8px',
      fontSize: '14px',
      fontWeight: '600',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      cursor: 'pointer',
      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.25)'
    });

    btn.addEventListener('click', async () => {
      let classId = resolveClassId();
      if (!classId) {
        classId = prompt('Enter your Teachmint Classroom ID:');
        if (!classId) return;
      }

      const userUuid = resolveUserUuid();
      btn.disabled = true;
      btn.style.backgroundColor = '#6c757d';
      btn.textContent = 'Loading list...';

      try {
        let data = await fetchClassMaterials(classId, userUuid);
        let fileEntries = extractFilesFromItems(data.obj || []);

        // If auto-detected ID was stale/wrong, let user enter the right Classroom ID
        if (fileEntries.length === 0) {
          const manualId = prompt(
            `No files found for detected Class ID (${classId}).\n\nEnter the Classroom ID manually (or click Cancel):`,
            classId
          );
          if (manualId && manualId.trim() !== String(classId)) {
            classId = manualId.trim();
            capturedAuth.classId = classId;
            data = await fetchClassMaterials(classId, userUuid);
            fileEntries = extractFilesFromItems(data.obj || []);
          }
        }

        if (fileEntries.length === 0) {
          alert(`No downloadable files found in class ${classId}. Make sure you are inside the Study Material tab of your classroom first.`);
        } else {
          showSelectionModal(fileEntries, classId);
        }
      } catch (err) {
        console.error('MintGrab error:', err);
        alert(`Failed to load files: ${err.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Select & Download Files';
        btn.style.backgroundColor = '#1da1f2';
      }
    });

    document.body.appendChild(btn);
  }

  injectButton();
  const observer = new MutationObserver(() => {
    if (!document.getElementById(BTN_ID)) {
      injectButton();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
