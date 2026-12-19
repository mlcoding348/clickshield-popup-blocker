/* ClickShield Popup Blocker — Main-World Click-Hijack & window.open Guard */

(() => {
  if (
    window.location.protocol !== 'http:' &&
    window.location.protocol !== 'https:'
  ) {
    return;
  }

  const SYNC_EVENT = '__clickshield_sync__';
  const READY_EVENT = '__clickshield_ready__';
  const BLOCKED_EVENT = '__clickshield_blocked__';

  let protectionState = {
    globalEnabled: true,
    active: true,
    hostname: window.location.hostname.toLowerCase(),
    paused: false,
    tempAllowUntil: 0
  };

  function isBlockingActive() {
    if (!protectionState.globalEnabled || !protectionState.active || protectionState.paused) {
      return false;
    }
    if (protectionState.tempAllowUntil && protectionState.tempAllowUntil > Date.now()) {
      return false;
    }
    return true;
  }

  function resolveUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return 'about:blank';
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.toLowerCase() === 'about:blank') return 'about:blank';
    try {
      return new URL(trimmed, window.location.href).href;
    } catch {
      return trimmed;
    }
  }

  function notifyBlocked(url, reason) {
    try {
      window.dispatchEvent(
        new CustomEvent(BLOCKED_EVENT, {
          detail: JSON.stringify({
            url: resolveUrl(url),
            reason: reason || 'window-open'
          })
        })
      );
    } catch {
      // Ignore dispatch error
    }
  }

  function createDummyWindowStub(url) {
    const resolved = resolveUrl(url);
    const stub = {
      closed: false,
      opener: null,
      name: '',
      focus() {},
      blur() {},
      close() {
        this.closed = true;
      },
      postMessage() {},
      document: {
        write() {},
        writeln() {},
        open() {},
        close() {}
      },
      location: {
        href: resolved,
        assign(nextUrl) {
          this.href = resolveUrl(nextUrl);
        },
        replace(nextUrl) {
          this.href = resolveUrl(nextUrl);
        }
      }
    };
    return stub;
  }

  /* 1. Guard window.open against click-to-play pop-ups */
  const nativeWindowOpen = window.open ? window.open.bind(window) : null;

  function guardedWindowOpen(url, target, features) {
    if (isBlockingActive()) {
      notifyBlocked(url || 'about:blank', 'window-open');
      return createDummyWindowStub(url);
    }
    if (nativeWindowOpen) {
      return nativeWindowOpen(url, target, features);
    }
    return null;
  }

  try {
    Object.defineProperty(window, 'open', {
      configurable: true,
      enumerable: true,
      get() {
        return guardedWindowOpen;
      },
      set() {
        // Ignore naive script attempts to overwrite window.open
      }
    });
  } catch {
    window.open = guardedWindowOpen;
  }

  /* 2. Guard programmatic anchor.click() popunder bypasses */
  const nativeAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function clickShieldAnchorClick() {
    if (isBlockingActive()) {
      const target = (this.getAttribute('target') || '').toLowerCase();
      const isDetached = !this.isConnected;
      const href = this.getAttribute('href') || '';
      if (target === '_blank' || isDetached) {
        if (href && !href.startsWith('#')) {
          notifyBlocked(this.href || href, 'script-link-hijack');
          return;
        }
      }
    }
    return nativeAnchorClick.apply(this, arguments);
  };

  /* 3. Capture-phase guard for invisible or player-overlapping hijack anchors */
  function isOverlappingPlayer(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const players = document.querySelectorAll('video, iframe');
    for (const p of players) {
      const pr = p.getBoundingClientRect();
      if (pr.width < 150 || pr.height < 100) continue;
      const xOverlap = Math.max(0, Math.min(rect.right, pr.right) - Math.max(rect.left, pr.left));
      const yOverlap = Math.max(0, Math.min(rect.bottom, pr.bottom) - Math.max(rect.top, pr.top));
      if (xOverlap * yOverlap > pr.width * pr.height * 0.25) {
        return true;
      }
    }
    return false;
  }

  document.addEventListener(
    'click',
    (event) => {
      if (!isBlockingActive()) return;
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;
      const anchor = target.closest('a[href]');
      if (!anchor) return;

      const anchorTarget = (anchor.getAttribute('target') || '').toLowerCase();
      const style = window.getComputedStyle(anchor);
      const isInvisible =
        parseFloat(style.opacity) <= 0.08 ||
        ((anchor.innerText || '').trim().length === 0 &&
          anchor.querySelectorAll('img, svg').length === 0 &&
          (style.position === 'fixed' || style.position === 'absolute'));

      if (isInvisible || (anchorTarget === '_blank' && isOverlappingPlayer(anchor))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        notifyBlocked(anchor.href, 'link-hijack');
      }
    },
    true
  );

  /* Sync state from isolated content script */
  window.addEventListener(SYNC_EVENT, (event) => {
    if (!event || !event.detail) return;
    try {
      const parsed = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
      if (parsed && typeof parsed === 'object') {
        protectionState = {
          globalEnabled: parsed.globalEnabled !== false,
          active: Boolean(parsed.active),
          hostname: parsed.hostname || protectionState.hostname,
          paused: Boolean(parsed.paused),
          tempAllowUntil: Number(parsed.tempAllowUntil || 0)
        };
      }
    } catch {
      // Ignore malformed event payload
    }
  });

  try {
    window.dispatchEvent(new CustomEvent(READY_EVENT));
  } catch {
    // Ignore
  }
})();
