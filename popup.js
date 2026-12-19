/* ClickShield Popup Blocker — Toolbar Popup UI Controller */

(() => {
  const globalToggleBtn = document.getElementById('global-toggle');
  const globalStatusLabel = document.getElementById('global-status-label');
  const siteHostnameEl = document.getElementById('site-hostname');
  const pauseToggleBtn = document.getElementById('pause-toggle');
  const pauseToggleLabel = document.getElementById('pause-toggle-label');
  const statusMessageEl = document.getElementById('status-message');
  const tempAllowBtn = document.getElementById('temp-allow-btn');
  const clearHistoryBtn = document.getElementById('clear-history-btn');
  const scopeSiteBtn = document.getElementById('scope-site-btn');
  const scopeAllBtn = document.getElementById('scope-all-btn');
  const blockedListEl = document.getElementById('blocked-list');
  const emptyStateEl = document.getElementById('empty-state');
  const emptyTitleEl = document.getElementById('empty-title');

  let state = {
    tabId: null,
    url: '',
    hostname: '',
    isSupported: false,
    globalEnabled: true,
    paused: false,
    tempAllowUntil: 0,
    blockedHistory: [],
    scope: 'site'
  };

  let countdownInterval = null;

  function sendMessage(payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response || null);
      });
    });
  }

  function formatReason(reason) {
    switch (reason) {
      case 'popup-tab':
        return 'Pop-up tab';
      case 'window-open':
        return 'window.open';
      case 'link-hijack':
        return 'Link hijack';
      case 'script-link-hijack':
        return 'Scripted link';
      case 'promo-modal':
        return 'Promo modal';
      default:
        return 'Blocked pop-up';
    }
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return '';
    }
  }

  function isOpenableHttpUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return url.startsWith('http://') || url.startsWith('https://');
  }

  function renderGlobalMasterSwitch() {
    globalToggleBtn.setAttribute('aria-checked', state.globalEnabled ? 'true' : 'false');
    if (state.globalEnabled) {
      globalStatusLabel.textContent = 'Protection ON';
      globalStatusLabel.className = 'master-title master-on';
    } else {
      globalStatusLabel.textContent = 'Protection OFF';
      globalStatusLabel.className = 'master-title master-off';
    }
  }

  function renderStatusBanner() {
    renderGlobalMasterSwitch();

    if (!state.globalEnabled) {
      statusMessageEl.textContent = 'Global protection is OFF — all pop-ups & overlays allowed';
      statusMessageEl.className = 'status-message status-paused';
      tempAllowBtn.textContent = 'Temporarily Allow (30s)';
      tempAllowBtn.disabled = true;
      pauseToggleBtn.disabled = true;
      pauseToggleBtn.setAttribute('aria-checked', state.paused ? 'true' : 'false');
      pauseToggleLabel.textContent = 'Pause on this site';
      return;
    }

    if (!state.isSupported) {
      statusMessageEl.textContent = 'Inactive on browser internal pages';
      statusMessageEl.className = 'status-message status-paused';
      tempAllowBtn.textContent = 'Temporarily Allow (30s)';
      tempAllowBtn.disabled = true;
      pauseToggleBtn.disabled = true;
      pauseToggleBtn.setAttribute('aria-checked', 'false');
      pauseToggleLabel.textContent = 'Pause on this site';
      return;
    }

    pauseToggleBtn.disabled = false;
    pauseToggleBtn.setAttribute('aria-checked', state.paused ? 'true' : 'false');
    pauseToggleLabel.textContent = state.paused ? 'Paused on this site' : 'Pause on this site';

    const remainingMs = Number(state.tempAllowUntil || 0) - Date.now();
    if (state.paused) {
      statusMessageEl.textContent = 'Paused — pop-ups and overlays allowed on this site';
      statusMessageEl.className = 'status-message status-paused';
      tempAllowBtn.textContent = 'Temporarily Allow (30s)';
      tempAllowBtn.disabled = true;
      return;
    }

    if (remainingMs > 0) {
      const secs = Math.ceil(remainingMs / 1000);
      statusMessageEl.textContent = `Temporarily allowing pop-ups (${secs}s remaining)`;
      statusMessageEl.className = 'status-message status-allow';
      tempAllowBtn.textContent = `Allowing Pop-ups (${secs}s)`;
      tempAllowBtn.disabled = false;
      return;
    }

    statusMessageEl.textContent = 'Active — blocking pop-ups & invisible overlays';
    statusMessageEl.className = 'status-message status-active';
    tempAllowBtn.textContent = 'Temporarily Allow (30s)';
    tempAllowBtn.disabled = false;
  }

  function ensureCountdownTimer() {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }

    if (state.globalEnabled && state.tempAllowUntil > Date.now() && !state.paused) {
      countdownInterval = setInterval(() => {
        if (state.tempAllowUntil <= Date.now()) {
          state.tempAllowUntil = 0;
          clearInterval(countdownInterval);
          countdownInterval = null;
          sendMessage({ type: 'SYNC_BADGE', hostname: state.hostname, url: state.url });
        }
        renderStatusBanner();
      }, 250);
    }
  }

  function renderHistoryList() {
    const filtered = state.scope === 'site' && state.hostname
      ? state.blockedHistory.filter((item) => item.sourceDomain === state.hostname)
      : state.blockedHistory;

    clearHistoryBtn.disabled = filtered.length === 0;
    blockedListEl.replaceChildren();

    if (filtered.length === 0) {
      blockedListEl.hidden = true;
      emptyStateEl.hidden = false;
      emptyTitleEl.textContent =
        state.scope === 'site' && state.hostname
          ? `No pop-ups blocked on ${state.hostname} yet.`
          : 'No blocked pop-up URLs recorded yet.';
      return;
    }

    blockedListEl.hidden = false;
    emptyStateEl.hidden = true;

    for (const item of filtered) {
      const card = document.createElement('div');
      card.className = 'blocked-item';

      const urlEl = document.createElement('div');
      urlEl.className = 'blocked-url';
      urlEl.textContent = item.url;
      urlEl.title = item.url;

      const metaRow = document.createElement('div');
      metaRow.className = 'blocked-meta-row';

      const metaText = document.createElement('div');
      metaText.className = 'blocked-meta';
      const parts = [formatReason(item.reason), formatTime(item.timestamp)];
      if (state.scope === 'all' && item.sourceDomain) {
        parts.push(item.sourceDomain);
      }
      metaText.textContent = parts.filter(Boolean).join(' · ');
      metaText.title = metaText.textContent;

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'open-url-btn';
      const canOpen = isOpenableHttpUrl(item.url);
      openBtn.textContent = canOpen ? 'Open Blocked URL' : 'No URL';
      openBtn.disabled = !canOpen;
      if (canOpen) {
        openBtn.addEventListener('click', async () => {
          openBtn.disabled = true;
          await sendMessage({ type: 'OPEN_BLOCKED_URL', url: item.url });
          window.close();
        });
      }

      metaRow.appendChild(metaText);
      metaRow.appendChild(openBtn);
      card.appendChild(urlEl);
      card.appendChild(metaRow);
      blockedListEl.appendChild(card);
    }
  }

  function renderAll() {
    if (state.isSupported) {
      siteHostnameEl.textContent = state.hostname;
      siteHostnameEl.title = state.hostname;
    } else {
      siteHostnameEl.textContent = 'Browser page';
      siteHostnameEl.title = state.url || 'Browser internal page';
      if (state.scope === 'site') {
        state.scope = 'all';
      }
    }

    scopeSiteBtn.disabled = !state.isSupported;
    scopeSiteBtn.classList.toggle('is-active', state.scope === 'site');
    scopeSiteBtn.setAttribute('aria-selected', state.scope === 'site' ? 'true' : 'false');
    scopeAllBtn.classList.toggle('is-active', state.scope === 'all');
    scopeAllBtn.setAttribute('aria-selected', state.scope === 'all' ? 'true' : 'false');

    renderStatusBanner();
    ensureCountdownTimer();
    renderHistoryList();
  }

  async function refreshState() {
    const res = await sendMessage({
      type: 'GET_POPUP_STATE',
      tabId: state.tabId,
      url: state.url
    });
    if (!res) return;

    state.isSupported = Boolean(res.isSupported);
    state.globalEnabled = res.globalEnabled !== false;
    state.hostname = res.hostname || '';
    state.paused = Boolean(res.paused);
    state.tempAllowUntil = Number(res.tempAllowUntil || 0);
    state.blockedHistory = Array.isArray(res.blockedHistory) ? res.blockedHistory : [];
    renderAll();
  }

  globalToggleBtn.addEventListener('click', async () => {
    const nextEnabled = !state.globalEnabled;
    const res = await sendMessage({
      type: 'SET_GLOBAL_ENABLED',
      enabled: nextEnabled,
      url: state.url
    });
    if (res && res.ok) {
      state.globalEnabled = res.globalEnabled !== false;
      state.paused = Boolean(res.paused);
      state.tempAllowUntil = Number(res.tempAllowUntil || 0);
      renderAll();
    }
  });

  pauseToggleBtn.addEventListener('click', async () => {
    if (!state.globalEnabled || !state.isSupported || !state.hostname) return;
    const res = await sendMessage({
      type: 'TOGGLE_PAUSE',
      hostname: state.hostname,
      paused: !state.paused
    });
    if (res && res.ok) {
      state.globalEnabled = res.globalEnabled !== false;
      state.paused = Boolean(res.paused);
      state.tempAllowUntil = Number(res.tempAllowUntil || 0);
      renderAll();
    }
  });

  tempAllowBtn.addEventListener('click', async () => {
    if (!state.globalEnabled || !state.isSupported || !state.hostname || state.paused) return;
    const res = await sendMessage({
      type: 'TEMP_ALLOW_30S',
      hostname: state.hostname
    });
    if (res && res.ok) {
      state.globalEnabled = res.globalEnabled !== false;
      state.paused = Boolean(res.paused);
      state.tempAllowUntil = Number(res.tempAllowUntil || 0);
      renderAll();
    }
  });

  clearHistoryBtn.addEventListener('click', async () => {
    const res = await sendMessage({
      type: 'CLEAR_HISTORY',
      hostname: state.scope === 'site' ? state.hostname : '',
      url: state.url,
      tabId: state.tabId
    });
    if (res && res.ok) {
      state.blockedHistory = Array.isArray(res.blockedHistory) ? res.blockedHistory : [];
      renderHistoryList();
    }
  });

  scopeSiteBtn.addEventListener('click', () => {
    if (!state.isSupported) return;
    state.scope = 'site';
    renderAll();
  });

  scopeAllBtn.addEventListener('click', () => {
    state.scope = 'all';
    renderAll();
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (
        changes.globalEnabled ||
        changes.blockedHistory ||
        changes.pausedDomains ||
        changes.tempAllowUntil
      ) {
        refreshState();
      }
    });
  }

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (chrome.runtime.lastError) {
      renderAll();
      return;
    }
    const activeTab = tabs && tabs[0];
    if (activeTab) {
      state.tabId = activeTab.id;
      state.url = activeTab.url || activeTab.pendingUrl || '';
    }
    refreshState();
  });
})();
