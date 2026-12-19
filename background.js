/* ClickShield Popup Blocker — Manifest V3 Background Service Worker */

const MAX_HISTORY_ITEMS = 25;
const TEMP_ALLOW_DURATION_MS = 30000;
const EXPLICIT_OPEN_TTL_MS = 10000;
const PENDING_POPUP_TIMEOUT_MS = 450;

const STORAGE_KEYS = {
  GLOBAL_ENABLED: 'globalEnabled',
  PAUSED_DOMAINS: 'pausedDomains',
  TEMP_ALLOW_UNTIL: 'tempAllowUntil',
  BLOCKED_HISTORY: 'blockedHistory',
  TAB_COUNTS: 'tabCounts',
  LAST_ACTIVE_TAB: 'lastActiveTab',
  PENDING_POPUPS: 'pendingPopups',
  EXPLICIT_OPEN_URLS: 'explicitOpenUrls'
};

const BADGE_COLORS = {
  ON: '#16A34A',
  OFF: '#64748B',
  TEMP_ALLOW: '#D97706',
  COUNT: '#2563EB'
};

const tempAllowBadgeTimers = new Map();
let storageQueue = Promise.resolve();

function enqueueStorage(fn) {
  const next = storageQueue.then(fn, fn);
  storageQueue = next.catch(() => {});
  return next;
}

function getStorage(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (result) => {
      if (chrome.runtime.lastError) {
        resolve({});
        return;
      }
      resolve(result || {});
    });
  });
}

function setStorage(data) {
  return new Promise((resolve) => {
    chrome.storage.local.set(data, () => {
      resolve();
    });
  });
}

function isProtectedWebUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function extractHostname(url) {
  if (!isProtectedWebUrl(url)) return '';
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isInternalOrNewTabUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const lower = url.trim().toLowerCase();
  return (
    lower.startsWith('chrome://') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('edge://') ||
    lower.startsWith('devtools://') ||
    lower.startsWith('view-source:') ||
    lower.startsWith('file://') ||
    lower === 'about:newtab' ||
    lower === 'about:home' ||
    lower === 'about:settings'
  );
}

function isBlankCandidateUrl(url) {
  if (!url || typeof url !== 'string') return true;
  const lower = url.trim().toLowerCase();
  return lower === '' || lower === 'about:blank' || lower === 'about:srcdoc';
}

function safeRemoveTab(tabId) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  chrome.tabs.remove(tabId, () => {
    void chrome.runtime.lastError;
  });
}

function safeGetTab(tabId) {
  return new Promise((resolve) => {
    if (typeof tabId !== 'number' || tabId < 0) {
      resolve(null);
      return;
    }
    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError || !tab) {
        resolve(null);
        return;
      }
      resolve(tab);
    });
  });
}

function safeGetWindow(windowId) {
  return new Promise((resolve) => {
    if (typeof windowId !== 'number' || windowId < 0) {
      resolve(null);
      return;
    }
    chrome.windows.get(windowId, (win) => {
      if (chrome.runtime.lastError || !win) {
        resolve(null);
        return;
      }
      resolve(win);
    });
  });
}

function normalizeHostname(urlOrHost) {
  if (!urlOrHost || typeof urlOrHost !== 'string') return '';
  const trimmed = urlOrHost.trim();
  if (!trimmed) return '';
  if (trimmed.includes('://')) {
    return extractHostname(trimmed);
  }
  if (trimmed.includes('/') || trimmed.includes(':')) {
    return '';
  }
  return trimmed.toLowerCase();
}

function isGlobalEnabledFlag(data) {
  return data[STORAGE_KEYS.GLOBAL_ENABLED] !== false;
}

function computeBadgeState({ globalEnabled, paused = false, tempAllowRemainingMs = 0, count = 0 }) {
  if (!globalEnabled) {
    return {
      text: 'OFF',
      color: BADGE_COLORS.OFF,
      title: 'ClickShield Popup Blocker (OFF)'
    };
  }
  if (count > 0) {
    return {
      text: count > 99 ? '99+' : String(count),
      color: BADGE_COLORS.COUNT,
      title: `ClickShield Popup Blocker (ON — ${count} blocked)`
    };
  }
  if (paused) {
    return {
      text: 'OFF',
      color: BADGE_COLORS.OFF,
      title: 'ClickShield Popup Blocker (Paused on this site)'
    };
  }
  if (tempAllowRemainingMs > 0) {
    return {
      text: '30s',
      color: BADGE_COLORS.TEMP_ALLOW,
      title: 'ClickShield Popup Blocker (Temporarily allowing pop-ups)'
    };
  }
  return {
    text: 'ON',
    color: BADGE_COLORS.ON,
    title: 'ClickShield Popup Blocker (ON)'
  };
}

function applyBadgeVisual(tabId, badge) {
  const target = typeof tabId === 'number' && tabId >= 0 ? { tabId } : {};
  chrome.action.setBadgeBackgroundColor({ color: badge.color, ...target }, () => {
    void chrome.runtime.lastError;
  });
  if (typeof chrome.action.setBadgeTextColor === 'function') {
    chrome.action.setBadgeTextColor({ color: '#FFFFFF', ...target }, () => {
      void chrome.runtime.lastError;
    });
  }
  chrome.action.setBadgeText({ text: badge.text, ...target }, () => {
    void chrome.runtime.lastError;
  });
  chrome.action.setTitle({ title: badge.title, ...target }, () => {
    void chrome.runtime.lastError;
  });
}

function updateActionTitle(globalEnabled) {
  applyBadgeVisual(
    undefined,
    computeBadgeState({ globalEnabled, paused: false, tempAllowRemainingMs: 0, count: 0 })
  );
}

function updateBadge(tabId, count, globalEnabled = true) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  applyBadgeVisual(
    tabId,
    computeBadgeState({
      globalEnabled,
      paused: false,
      tempAllowRemainingMs: 0,
      count: Number(count || 0)
    })
  );
}

async function syncTabBadge(tabId, urlOrHost = '', preloadedData = null) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  const data =
    preloadedData ||
    (await getStorage([
      STORAGE_KEYS.GLOBAL_ENABLED,
      STORAGE_KEYS.PAUSED_DOMAINS,
      STORAGE_KEYS.TEMP_ALLOW_UNTIL,
      STORAGE_KEYS.TAB_COUNTS
    ]));

  const globalEnabled = isGlobalEnabledFlag(data);
  const tabCounts = data[STORAGE_KEYS.TAB_COUNTS] || {};
  const count = Number(tabCounts[String(tabId)] || 0);

  let hostname = normalizeHostname(urlOrHost);
  if (!hostname && globalEnabled && count === 0) {
    const tab = await safeGetTab(tabId);
    if (tab) {
      hostname = extractHostname(tab.url || tab.pendingUrl || '');
    }
  }

  const pausedDomains = data[STORAGE_KEYS.PAUSED_DOMAINS] || {};
  const tempAllowUntil = data[STORAGE_KEYS.TEMP_ALLOW_UNTIL] || {};
  const paused = Boolean(hostname && pausedDomains[hostname]);
  const rawAllowUntil = hostname ? Number(tempAllowUntil[hostname] || 0) : 0;
  const tempAllowRemainingMs = Math.max(0, rawAllowUntil - Date.now());

  applyBadgeVisual(
    tabId,
    computeBadgeState({ globalEnabled, paused, tempAllowRemainingMs, count })
  );
}

function clearTempAllowBadgeTimer(hostname) {
  if (!hostname) return;
  const existing = tempAllowBadgeTimers.get(hostname);
  if (existing) {
    clearTimeout(existing);
    tempAllowBadgeTimers.delete(hostname);
  }
}

function scheduleTempAllowBadgeRefresh(hostname, expiryMs) {
  if (!hostname) return;
  clearTempAllowBadgeTimer(hostname);
  const delay = Math.max(0, Number(expiryMs || 0) - Date.now());
  if (delay === 0) return;

  const timer = setTimeout(() => {
    tempAllowBadgeTimers.delete(hostname);
    refreshBadgesForDomain(hostname);
  }, delay + 80);
  tempAllowBadgeTimers.set(hostname, timer);
}

async function refreshBadgesForDomain(hostname) {
  if (!hostname) return;
  const data = await getStorage([
    STORAGE_KEYS.GLOBAL_ENABLED,
    STORAGE_KEYS.PAUSED_DOMAINS,
    STORAGE_KEYS.TEMP_ALLOW_UNTIL,
    STORAGE_KEYS.TAB_COUNTS
  ]);
  chrome.tabs.query({}, (tabs) => {
    if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      const tabHost = extractHostname(tab.url || tab.pendingUrl || '');
      if (tabHost === hostname) {
        syncTabBadge(tab.id, tabHost, data);
      }
    }
  });
}

async function refreshAllTabBadges() {
  const data = await getStorage([
    STORAGE_KEYS.GLOBAL_ENABLED,
    STORAGE_KEYS.PAUSED_DOMAINS,
    STORAGE_KEYS.TEMP_ALLOW_UNTIL,
    STORAGE_KEYS.TAB_COUNTS
  ]);
  updateActionTitle(isGlobalEnabledFlag(data));
  chrome.tabs.query({}, (tabs) => {
    if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      const tabHost = extractHostname(tab.url || tab.pendingUrl || '');
      syncTabBadge(tab.id, tabHost, data);
    }
  });
}

async function isDomainProtected(hostname) {
  if (!hostname) return false;
  const data = await getStorage([
    STORAGE_KEYS.GLOBAL_ENABLED,
    STORAGE_KEYS.PAUSED_DOMAINS,
    STORAGE_KEYS.TEMP_ALLOW_UNTIL
  ]);
  if (!isGlobalEnabledFlag(data)) return false;
  const pausedDomains = data[STORAGE_KEYS.PAUSED_DOMAINS] || {};
  const tempAllowUntil = data[STORAGE_KEYS.TEMP_ALLOW_UNTIL] || {};
  if (pausedDomains[hostname]) return false;
  const allowExpiry = Number(tempAllowUntil[hostname] || 0);
  if (allowExpiry > Date.now()) return false;
  return true;
}

async function getSiteStatusForHostname(hostname) {
  const data = await getStorage([
    STORAGE_KEYS.GLOBAL_ENABLED,
    STORAGE_KEYS.PAUSED_DOMAINS,
    STORAGE_KEYS.TEMP_ALLOW_UNTIL
  ]);
  const globalEnabled = isGlobalEnabledFlag(data);

  if (!hostname) {
    return {
      globalEnabled,
      active: false,
      hostname: '',
      paused: false,
      tempAllowUntil: 0,
      now: Date.now()
    };
  }

  const pausedDomains = data[STORAGE_KEYS.PAUSED_DOMAINS] || {};
  const tempAllowUntil = data[STORAGE_KEYS.TEMP_ALLOW_UNTIL] || {};
  const paused = Boolean(pausedDomains[hostname]);
  const rawAllowUntil = Number(tempAllowUntil[hostname] || 0);
  const now = Date.now();
  const validAllowUntil = rawAllowUntil > now ? rawAllowUntil : 0;

  return {
    globalEnabled,
    active: globalEnabled && !paused && validAllowUntil <= now,
    hostname,
    paused,
    tempAllowUntil: validAllowUntil,
    now
  };
}

function recordBlockedEntry({ url, sourceDomain, reason, sourceTabId }) {
  return enqueueStorage(async () => {
    const data = await getStorage([
      STORAGE_KEYS.BLOCKED_HISTORY,
      STORAGE_KEYS.TAB_COUNTS
    ]);
    const history = Array.isArray(data[STORAGE_KEYS.BLOCKED_HISTORY])
      ? data[STORAGE_KEYS.BLOCKED_HISTORY]
      : [];
    const tabCounts = data[STORAGE_KEYS.TAB_COUNTS] || {};

    const cleanUrl = (url && String(url).trim()) || 'about:blank (scripted pop-up)';
    const entryReason = reason || 'popup-tab';
    const now = Date.now();
    const dedupWindowMs = entryReason === 'promo-modal' ? 2000 : 600;

    // Avoid duplicate burst entries (and duplicate badge increments for promo modals)
    const recentDup = history.some(
      (item) =>
        item &&
        item.url === cleanUrl &&
        item.sourceDomain === sourceDomain &&
        (entryReason !== 'promo-modal' || item.reason === 'promo-modal') &&
        now - item.timestamp < dedupWindowMs
    );

    if (recentDup && entryReason === 'promo-modal') {
      return;
    }

    let nextHistory = history;
    if (!recentDup) {
      const entry = {
        id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
        url: cleanUrl,
        sourceDomain: sourceDomain || 'unknown',
        timestamp: now,
        reason: entryReason,
        tabId: typeof sourceTabId === 'number' ? sourceTabId : null
      };
      nextHistory = [entry, ...history].slice(0, MAX_HISTORY_ITEMS);
    }

    let nextCount = 0;
    if (typeof sourceTabId === 'number' && sourceTabId >= 0) {
      nextCount = Number(tabCounts[String(sourceTabId)] || 0) + 1;
      tabCounts[String(sourceTabId)] = nextCount;
    }

    await setStorage({
      [STORAGE_KEYS.BLOCKED_HISTORY]: nextHistory,
      [STORAGE_KEYS.TAB_COUNTS]: tabCounts
    });

    if (typeof sourceTabId === 'number' && sourceTabId >= 0) {
      updateBadge(sourceTabId, nextCount, true);
    }
  });
}

async function consumeExplicitOpenUrl(candidateUrl) {
  if (!candidateUrl) return false;
  return enqueueStorage(async () => {
    const data = await getStorage([STORAGE_KEYS.EXPLICIT_OPEN_URLS]);
    const map = data[STORAGE_KEYS.EXPLICIT_OPEN_URLS] || {};
    const now = Date.now();
    let matched = false;
    const cleaned = {};

    for (const [key, exp] of Object.entries(map)) {
      if (Number(exp) > now) {
        if (!matched && key === candidateUrl) {
          matched = true;
        } else {
          cleaned[key] = exp;
        }
      }
    }

    if (matched || Object.keys(cleaned).length !== Object.keys(map).length) {
      await setStorage({ [STORAGE_KEYS.EXPLICIT_OPEN_URLS]: cleaned });
    }
    return matched;
  });
}

async function markExplicitOpenUrl(url) {
  if (!url) return;
  return enqueueStorage(async () => {
    const data = await getStorage([STORAGE_KEYS.EXPLICIT_OPEN_URLS]);
    const map = data[STORAGE_KEYS.EXPLICIT_OPEN_URLS] || {};
    const now = Date.now();
    const cleaned = {};
    for (const [key, exp] of Object.entries(map)) {
      if (Number(exp) > now) {
        cleaned[key] = exp;
      }
    }
    cleaned[url] = now + EXPLICIT_OPEN_TTL_MS;
    await setStorage({ [STORAGE_KEYS.EXPLICIT_OPEN_URLS]: cleaned });
  });
}

async function updateLastActiveTabContext(tab) {
  if (!tab || typeof tab.id !== 'number') return;
  const candidateUrl = tab.url || tab.pendingUrl || '';
  if (!isProtectedWebUrl(candidateUrl)) return;
  const hostname = extractHostname(candidateUrl);
  if (!hostname) return;

  await enqueueStorage(async () => {
    await setStorage({
      [STORAGE_KEYS.LAST_ACTIVE_TAB]: {
        tabId: tab.id,
        url: candidateUrl,
        hostname,
        windowId: tab.windowId,
        updatedAt: Date.now()
      }
    });
  });
}

async function broadcastStatusToDomain(hostname) {
  const status = await getSiteStatusForHostname(hostname);
  chrome.tabs.query({}, (tabs) => {
    if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
    for (const tab of tabs) {
      const tabHost = extractHostname(tab.url || tab.pendingUrl || '');
      if (tabHost === hostname && typeof tab.id === 'number') {
        chrome.tabs.sendMessage(
          tab.id,
          { type: 'SITE_STATUS_UPDATED', status },
          () => {
            void chrome.runtime.lastError;
          }
        );
      }
    }
  });
}

async function broadcastStatusToAllTabs() {
  chrome.tabs.query({}, async (tabs) => {
    if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue;
      const tabHost = extractHostname(tab.url || tab.pendingUrl || '');
      if (!tabHost) continue;
      const status = await getSiteStatusForHostname(tabHost);
      chrome.tabs.sendMessage(
        tab.id,
        { type: 'SITE_STATUS_UPDATED', status },
        () => {
          void chrome.runtime.lastError;
        }
      );
    }
  });
}

async function setPendingPopup(tabId, info) {
  return enqueueStorage(async () => {
    const data = await getStorage([STORAGE_KEYS.PENDING_POPUPS]);
    const pending = data[STORAGE_KEYS.PENDING_POPUPS] || {};
    const now = Date.now();
    const cleaned = {};
    for (const [id, entry] of Object.entries(pending)) {
      if (entry && now - entry.createdAt < 5000) {
        cleaned[id] = entry;
      }
    }
    cleaned[String(tabId)] = info;
    await setStorage({ [STORAGE_KEYS.PENDING_POPUPS]: cleaned });
  });
}

async function takePendingPopup(tabId) {
  return enqueueStorage(async () => {
    const data = await getStorage([STORAGE_KEYS.PENDING_POPUPS]);
    const pending = data[STORAGE_KEYS.PENDING_POPUPS] || {};
    const key = String(tabId);
    const found = pending[key] || null;
    if (found) {
      delete pending[key];
      await setStorage({ [STORAGE_KEYS.PENDING_POPUPS]: pending });
    }
    return found;
  });
}

async function resolveSourceContextForCreatedTab(tab) {
  if (typeof tab.openerTabId === 'number') {
    const openerTab = await safeGetTab(tab.openerTabId);
    if (openerTab) {
      const openerUrl = openerTab.url || openerTab.pendingUrl || '';
      const openerHost = extractHostname(openerUrl);
      if (openerHost) {
        return { sourceTabId: openerTab.id, sourceDomain: openerHost };
      }
    }
  }

  // Fallback for detached popup windows opened by scripts without openerTabId
  const win = await safeGetWindow(tab.windowId);
  if (win && win.type === 'popup') {
    const data = await getStorage([STORAGE_KEYS.LAST_ACTIVE_TAB]);
    const lastActive = data[STORAGE_KEYS.LAST_ACTIVE_TAB];
    if (lastActive && lastActive.hostname && Date.now() - lastActive.updatedAt < 10000) {
      return {
        sourceTabId: lastActive.tabId,
        sourceDomain: lastActive.hostname
      };
    }
  }

  return null;
}

/* Synchronous Top-Level Event Listeners (MV3 Compliance) */

chrome.runtime.onInstalled.addListener(() => {
  enqueueStorage(async () => {
    const existing = await getStorage([
      STORAGE_KEYS.GLOBAL_ENABLED,
      STORAGE_KEYS.PAUSED_DOMAINS,
      STORAGE_KEYS.TEMP_ALLOW_UNTIL,
      STORAGE_KEYS.BLOCKED_HISTORY,
      STORAGE_KEYS.TAB_COUNTS
    ]);
    const globalEnabled =
      existing[STORAGE_KEYS.GLOBAL_ENABLED] !== undefined
        ? Boolean(existing[STORAGE_KEYS.GLOBAL_ENABLED])
        : true;
    await setStorage({
      [STORAGE_KEYS.GLOBAL_ENABLED]: globalEnabled,
      [STORAGE_KEYS.PAUSED_DOMAINS]: existing[STORAGE_KEYS.PAUSED_DOMAINS] || {},
      [STORAGE_KEYS.TEMP_ALLOW_UNTIL]: existing[STORAGE_KEYS.TEMP_ALLOW_UNTIL] || {},
      [STORAGE_KEYS.BLOCKED_HISTORY]: Array.isArray(existing[STORAGE_KEYS.BLOCKED_HISTORY])
        ? existing[STORAGE_KEYS.BLOCKED_HISTORY]
        : [],
      [STORAGE_KEYS.TAB_COUNTS]: existing[STORAGE_KEYS.TAB_COUNTS] || {},
      [STORAGE_KEYS.PENDING_POPUPS]: {},
      [STORAGE_KEYS.EXPLICIT_OPEN_URLS]: {}
    });
    await refreshAllTabBadges();
  });
});

chrome.runtime.onStartup.addListener(() => {
  refreshAllTabBadges();
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  safeGetTab(activeInfo.tabId).then((tab) => {
    if (tab) {
      updateLastActiveTabContext(tab);
      syncTabBadge(tab.id, tab.url || tab.pendingUrl || '');
    }
  });
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  chrome.tabs.query({ active: true, windowId }, (tabs) => {
    if (chrome.runtime.lastError || !tabs || !tabs[0]) return;
    updateLastActiveTabContext(tabs[0]);
  });
});

chrome.tabs.onCreated.addListener((tab) => {
  if (!tab || typeof tab.id !== 'number') return;

  const candidateUrl = tab.pendingUrl || tab.url || '';
  if (isInternalOrNewTabUrl(candidateUrl)) {
    return;
  }

  (async () => {
    if (candidateUrl && (await consumeExplicitOpenUrl(candidateUrl))) {
      return;
    }

    const source = await resolveSourceContextForCreatedTab(tab);
    if (!source || !source.sourceDomain) {
      return;
    }

    const protectedSite = await isDomainProtected(source.sourceDomain);
    if (!protectedSite) {
      return;
    }

    if (!isBlankCandidateUrl(candidateUrl)) {
      if (isInternalOrNewTabUrl(candidateUrl)) return;
      safeRemoveTab(tab.id);
      await recordBlockedEntry({
        url: candidateUrl,
        sourceDomain: source.sourceDomain,
        reason: 'popup-tab',
        sourceTabId: source.sourceTabId
      });
      return;
    }

    // Tab started at about:blank or empty URL — wait briefly for target URL via onUpdated
    await setPendingPopup(tab.id, {
      tabId: tab.id,
      sourceTabId: source.sourceTabId,
      sourceDomain: source.sourceDomain,
      createdAt: Date.now(),
      reason: 'popup-tab'
    });

    setTimeout(async () => {
      const pending = await takePendingPopup(tab.id);
      if (!pending) return;

      const currentTab = await safeGetTab(tab.id);
      if (!currentTab) return;

      const resolvedUrl = currentTab.pendingUrl || currentTab.url || '';
      if (isInternalOrNewTabUrl(resolvedUrl)) return;
      if (resolvedUrl && (await consumeExplicitOpenUrl(resolvedUrl))) return;

      const stillProtected = await isDomainProtected(pending.sourceDomain);
      if (!stillProtected) return;

      safeRemoveTab(tab.id);
      await recordBlockedEntry({
        url: isBlankCandidateUrl(resolvedUrl)
          ? 'about:blank (scripted pop-up)'
          : resolvedUrl,
        sourceDomain: pending.sourceDomain,
        reason: 'popup-tab',
        sourceTabId: pending.sourceTabId
      });
    }, PENDING_POPUP_TIMEOUT_MS);
  })();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const nextUrl = changeInfo.url || (tab && (tab.pendingUrl || tab.url)) || '';

  (async () => {
    const data = await getStorage([STORAGE_KEYS.PENDING_POPUPS]);
    const pendingMap = data[STORAGE_KEYS.PENDING_POPUPS] || {};
    const pending = pendingMap[String(tabId)];

    if (pending) {
      if (isInternalOrNewTabUrl(nextUrl)) {
        await takePendingPopup(tabId);
        return;
      }

      if (!isBlankCandidateUrl(nextUrl)) {
        const consumedPending = await takePendingPopup(tabId);
        if (!consumedPending) return;

        if (await consumeExplicitOpenUrl(nextUrl)) {
          return;
        }

        const stillProtected = await isDomainProtected(consumedPending.sourceDomain);
        if (!stillProtected) return;

        safeRemoveTab(tabId);
        await recordBlockedEntry({
          url: nextUrl,
          sourceDomain: consumedPending.sourceDomain,
          reason: 'popup-tab',
          sourceTabId: consumedPending.sourceTabId
        });
        return;
      }
    }

    if (tab && tab.active) {
      updateLastActiveTabContext(tab);
    }

    if (changeInfo.url) {
      await enqueueStorage(async () => {
        const countData = await getStorage([STORAGE_KEYS.TAB_COUNTS]);
        const tabCounts = countData[STORAGE_KEYS.TAB_COUNTS] || {};
        if (tabCounts[String(tabId)]) {
          delete tabCounts[String(tabId)];
          await setStorage({ [STORAGE_KEYS.TAB_COUNTS]: tabCounts });
        }
      });
      await syncTabBadge(tabId, nextUrl);
    } else if (changeInfo.status === 'complete') {
      await syncTabBadge(tabId, nextUrl);
    }
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueueStorage(async () => {
    const data = await getStorage([
      STORAGE_KEYS.TAB_COUNTS,
      STORAGE_KEYS.PENDING_POPUPS
    ]);
    const tabCounts = data[STORAGE_KEYS.TAB_COUNTS] || {};
    const pending = data[STORAGE_KEYS.PENDING_POPUPS] || {};
    let changed = false;

    if (tabCounts[String(tabId)] !== undefined) {
      delete tabCounts[String(tabId)];
      changed = true;
    }
    if (pending[String(tabId)] !== undefined) {
      delete pending[String(tabId)];
      changed = true;
    }
    if (changed) {
      await setStorage({
        [STORAGE_KEYS.TAB_COUNTS]: tabCounts,
        [STORAGE_KEYS.PENDING_POPUPS]: pending
      });
    }
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return false;
  }

  switch (message.type) {
    case 'GET_SITE_STATUS': {
      const tabUrl = (sender.tab && sender.tab.url) || message.url || '';
      const hostname = extractHostname(tabUrl);
      const senderTabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : -1;
      getSiteStatusForHostname(hostname).then((status) => {
        if (senderTabId >= 0) {
          syncTabBadge(senderTabId, hostname);
        }
        sendResponse(status);
      });
      return true;
    }

    case 'SYNC_BADGE': {
      const tabUrl = (sender.tab && sender.tab.url) || message.url || '';
      const hostname = normalizeHostname(message.hostname || tabUrl);
      const senderTabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : message.tabId;
      if (hostname) {
        refreshBadgesForDomain(hostname).then(() => sendResponse({ ok: true }));
      } else if (typeof senderTabId === 'number' && senderTabId >= 0) {
        syncTabBadge(senderTabId, tabUrl).then(() => sendResponse({ ok: true }));
      } else {
        refreshAllTabBadges().then(() => sendResponse({ ok: true }));
      }
      return true;
    }

    case 'RECORD_BLOCKED': {
      const tabUrl = (sender.tab && sender.tab.url) || '';
      const sourceDomain = extractHostname(tabUrl) || extractHostname(message.pageUrl || '');
      const sourceTabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : undefined;

      (async () => {
        if (!sourceDomain) {
          sendResponse({ recorded: false });
          return;
        }
        const protectedSite = await isDomainProtected(sourceDomain);
        if (!protectedSite) {
          sendResponse({ recorded: false });
          return;
        }
        await recordBlockedEntry({
          url: message.url,
          sourceDomain,
          reason: message.reason || 'window-open',
          sourceTabId
        });
        sendResponse({ recorded: true });
      })();
      return true;
    }

    case 'GET_POPUP_STATE': {
      const tabId = message.tabId;
      const hostname = extractHostname(message.url || '');

      (async () => {
        if (typeof tabId === 'number' && tabId >= 0) {
          await enqueueStorage(async () => {
            const countData = await getStorage([STORAGE_KEYS.TAB_COUNTS]);
            const tabCounts = countData[STORAGE_KEYS.TAB_COUNTS] || {};
            if (tabCounts[String(tabId)]) {
              delete tabCounts[String(tabId)];
              await setStorage({ [STORAGE_KEYS.TAB_COUNTS]: tabCounts });
            }
          });
          await syncTabBadge(tabId, message.url || hostname);
        }

        const status = await getSiteStatusForHostname(hostname);
        const histData = await getStorage([STORAGE_KEYS.BLOCKED_HISTORY]);
        const blockedHistory = Array.isArray(histData[STORAGE_KEYS.BLOCKED_HISTORY])
          ? histData[STORAGE_KEYS.BLOCKED_HISTORY]
          : [];

        sendResponse({
          isSupported: Boolean(hostname),
          ...status,
          blockedHistory
        });
      })();
      return true;
    }

    case 'SET_GLOBAL_ENABLED': {
      const nextGlobal = Boolean(message.enabled);
      const hostname = extractHostname(message.url || '');

      enqueueStorage(async () => {
        await setStorage({ [STORAGE_KEYS.GLOBAL_ENABLED]: nextGlobal });
        await refreshAllTabBadges();
        await broadcastStatusToAllTabs();
        const status = await getSiteStatusForHostname(hostname);
        sendResponse({ ok: true, ...status });
      });
      return true;
    }

    case 'TOGGLE_PAUSE': {
      const hostname = (message.hostname || '').toLowerCase();
      if (!hostname) {
        sendResponse({ ok: false });
        return false;
      }

      enqueueStorage(async () => {
        const data = await getStorage([
          STORAGE_KEYS.PAUSED_DOMAINS,
          STORAGE_KEYS.TEMP_ALLOW_UNTIL
        ]);
        const pausedDomains = data[STORAGE_KEYS.PAUSED_DOMAINS] || {};
        const tempAllowUntil = data[STORAGE_KEYS.TEMP_ALLOW_UNTIL] || {};

        const nextPaused = typeof message.paused === 'boolean'
          ? message.paused
          : !pausedDomains[hostname];

        if (nextPaused) {
          pausedDomains[hostname] = true;
          delete tempAllowUntil[hostname];
        } else {
          delete pausedDomains[hostname];
        }

        await setStorage({
          [STORAGE_KEYS.PAUSED_DOMAINS]: pausedDomains,
          [STORAGE_KEYS.TEMP_ALLOW_UNTIL]: tempAllowUntil
        });

        clearTempAllowBadgeTimer(hostname);
        await refreshBadgesForDomain(hostname);
        await broadcastStatusToDomain(hostname);
        const status = await getSiteStatusForHostname(hostname);
        sendResponse({ ok: true, ...status });
      });
      return true;
    }

    case 'TEMP_ALLOW_30S': {
      const hostname = (message.hostname || '').toLowerCase();
      if (!hostname) {
        sendResponse({ ok: false });
        return false;
      }

      enqueueStorage(async () => {
        const data = await getStorage([
          STORAGE_KEYS.PAUSED_DOMAINS,
          STORAGE_KEYS.TEMP_ALLOW_UNTIL
        ]);
        const pausedDomains = data[STORAGE_KEYS.PAUSED_DOMAINS] || {};
        const tempAllowUntil = data[STORAGE_KEYS.TEMP_ALLOW_UNTIL] || {};

        delete pausedDomains[hostname];
        const allowUntil = Date.now() + TEMP_ALLOW_DURATION_MS;
        tempAllowUntil[hostname] = allowUntil;

        await setStorage({
          [STORAGE_KEYS.PAUSED_DOMAINS]: pausedDomains,
          [STORAGE_KEYS.TEMP_ALLOW_UNTIL]: tempAllowUntil
        });

        scheduleTempAllowBadgeRefresh(hostname, allowUntil);
        await refreshBadgesForDomain(hostname);
        await broadcastStatusToDomain(hostname);
        const status = await getSiteStatusForHostname(hostname);
        sendResponse({ ok: true, ...status });
      });
      return true;
    }

    case 'OPEN_BLOCKED_URL': {
      const targetUrl = message.url;
      if (!isProtectedWebUrl(targetUrl)) {
        sendResponse({ ok: false, error: 'Unsupported URL scheme' });
        return false;
      }

      (async () => {
        await markExplicitOpenUrl(targetUrl);
        chrome.tabs.create({ url: targetUrl, active: true }, () => {
          if (chrome.runtime.lastError) {
            sendResponse({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          sendResponse({ ok: true });
        });
      })();
      return true;
    }

    case 'CLEAR_HISTORY': {
      const scopeHostname = message.hostname ? String(message.hostname).toLowerCase() : '';
      const tabId = message.tabId;

      enqueueStorage(async () => {
        const data = await getStorage([
          STORAGE_KEYS.BLOCKED_HISTORY,
          STORAGE_KEYS.TAB_COUNTS
        ]);
        const history = Array.isArray(data[STORAGE_KEYS.BLOCKED_HISTORY])
          ? data[STORAGE_KEYS.BLOCKED_HISTORY]
          : [];
        const nextHistory = scopeHostname
          ? history.filter((item) => item.sourceDomain !== scopeHostname)
          : [];

        const tabCounts = data[STORAGE_KEYS.TAB_COUNTS] || {};
        if (typeof tabId === 'number' && tabId >= 0) {
          delete tabCounts[String(tabId)];
        }

        await setStorage({
          [STORAGE_KEYS.BLOCKED_HISTORY]: nextHistory,
          [STORAGE_KEYS.TAB_COUNTS]: tabCounts
        });

        if (typeof tabId === 'number' && tabId >= 0) {
          await syncTabBadge(tabId, scopeHostname || message.url || '');
        }

        sendResponse({ ok: true, blockedHistory: nextHistory });
      });
      return true;
    }

    default:
      return false;
  }
});
