/* ClickShield Popup Blocker — Isolated-World Content Script & Invisible Overlay Neutralizer */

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
  const NEUTRALIZED_ATTR = 'data-clickshield-neutralized';
  const PREV_PE_ATTR = 'data-clickshield-prev-pe';
  const MODAL_HIDDEN_ATTR = 'data-clickshield-modal-hidden';
  const PREV_MODAL_STYLES_ATTR = 'data-clickshield-prev-modal-styles';
  const SCROLL_UNLOCKED_ATTR = 'data-clickshield-scroll-unlocked';
  const PREV_OVERFLOW_ATTR = 'data-clickshield-prev-overflow';

  const MODAL_BLOCKER_CONFIG = {
    enableTargetedPromoMatch: true,
    enableBroadHighZNonFormMatch: false,
    cooldownMs: 2000,
    minBackdropViewportRatio: 0.6,
    minModalZIndex: 20
  };

  let siteState = {
    globalEnabled: true,
    active: true,
    hostname: window.location.hostname.toLowerCase(),
    paused: false,
    tempAllowUntil: 0
  };

  const recentPromoReports = new Map();

  let scanScheduled = false;
  let observer = null;
  let periodicTimer = null;
  let tempAllowExpiryTimer = null;

  function isProtectionCurrentlyActive() {
    if (!siteState.globalEnabled || !siteState.active || siteState.paused) return false;
    if (siteState.tempAllowUntil && siteState.tempAllowUntil > Date.now()) {
      return false;
    }
    return true;
  }

  function syncToMainWorld() {
    try {
      window.dispatchEvent(
        new CustomEvent(SYNC_EVENT, {
          detail: JSON.stringify({
            ...siteState,
            active: isProtectionCurrentlyActive()
          })
        })
      );
    } catch {
      // Ignore cross-realm dispatch edge cases
    }
  }

  function scheduleTempAllowReengagement() {
    if (tempAllowExpiryTimer) {
      clearTimeout(tempAllowExpiryTimer);
      tempAllowExpiryTimer = null;
    }
    const remaining = Number(siteState.tempAllowUntil || 0) - Date.now();
    if (remaining > 0 && remaining < 60000) {
      tempAllowExpiryTimer = setTimeout(() => {
        siteState.tempAllowUntil = 0;
        siteState.active = siteState.globalEnabled && !siteState.paused;
        syncToMainWorld();
        try {
          chrome.runtime.sendMessage(
            { type: 'SYNC_BADGE', hostname: siteState.hostname, url: window.location.href },
            () => {
              void chrome.runtime.lastError;
            }
          );
        } catch {
          // Ignore if extension context reloaded
        }
        if (isProtectionCurrentlyActive()) {
          scheduleOverlayScan();
        }
      }, remaining + 50);
    }
  }

  function applyUpdatedStatus(nextStatus) {
    if (!nextStatus || typeof nextStatus !== 'object') return;
    const globalEnabled = nextStatus.globalEnabled !== false;
    siteState = {
      globalEnabled,
      active: globalEnabled && Boolean(nextStatus.active),
      hostname: nextStatus.hostname || siteState.hostname,
      paused: Boolean(nextStatus.paused),
      tempAllowUntil: Number(nextStatus.tempAllowUntil || 0)
    };
    scheduleTempAllowReengagement();
    syncToMainWorld();

    if (isProtectionCurrentlyActive()) {
      scheduleOverlayScan();
    } else {
      restoreNeutralizedOverlays();
      restoreHiddenPromoModals();
    }
  }

  function fetchInitialStatus() {
    try {
      chrome.runtime.sendMessage(
        { type: 'GET_SITE_STATUS', url: window.location.href },
        (response) => {
          if (chrome.runtime.lastError || !response) return;
          applyUpdatedStatus(response);
        }
      );
    } catch {
      // Extension context invalidated on reload
    }
  }

  /* Overlay Neutralizer Heuristics */

  const IGNORED_TAGS = new Set([
    'HTML',
    'HEAD',
    'BODY',
    'SCRIPT',
    'STYLE',
    'LINK',
    'META',
    'VIDEO',
    'AUDIO',
    'SOURCE',
    'TRACK',
    'BUTTON',
    'INPUT',
    'SELECT',
    'OPTION',
    'TEXTAREA',
    'LABEL',
    'SVG',
    'PATH',
    'CIRCLE',
    'RECT',
    'POLYGON',
    'CANVAS'
  ]);

  function parseAlpha(colorStr) {
    if (!colorStr || colorStr === 'transparent') return 0;
    const rgbaMatch = colorStr.match(/rgba?\(([^)]+)\)/i);
    if (!rgbaMatch) return 1;
    const parts = rgbaMatch[1].split(/[,\s/]+/).filter(Boolean);
    if (parts.length >= 4) {
      const alpha = parseFloat(parts[3]);
      return Number.isNaN(alpha) ? 1 : alpha;
    }
    return 1;
  }

  function hasVisibleMediaOrControls(el) {
    const mediaNodes = el.querySelectorAll(
      'video, audio, button, input, select, textarea, [role="button"], [role="slider"], img, svg, canvas'
    );
    for (const node of mediaNodes) {
      if (node.tagName === 'VIDEO' || node.tagName === 'AUDIO') return true;
      const rect = node.getBoundingClientRect();
      if (rect.width < 12 || rect.height < 12) continue; // Ignore 1x1 tracking pixels
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (parseFloat(style.opacity) <= 0.08) continue;
      return true;
    }
    return false;
  }

  function hasVisibleTextContent(el, style) {
    const text = (el.innerText || '').trim();
    if (!text) return false;
    if (parseFloat(style.opacity) <= 0.08) return false;
    if (parseFloat(style.fontSize) <= 1) return false;
    if (parseAlpha(style.color) <= 0.08) return false;
    return true;
  }

  function hasVisibleSurface(style) {
    const bgAlpha = parseAlpha(style.backgroundColor);
    if (bgAlpha > 0.08) return true;

    const bgImg = style.backgroundImage;
    if (bgImg && bgImg !== 'none') {
      // Allow ignoring blank 1x1 data-uri gifs
      if (!bgImg.includes('R0lGODlhAQAB')) {
        return true;
      }
    }

    const borderTop = parseFloat(style.borderTopWidth) || 0;
    const borderLeft = parseFloat(style.borderLeftWidth) || 0;
    if (
      (borderTop > 0 && parseAlpha(style.borderTopColor) > 0.08) ||
      (borderLeft > 0 && parseAlpha(style.borderLeftColor) > 0.08)
    ) {
      return true;
    }

    return false;
  }

  function isPlayerIframe(iframe) {
    const rect = iframe.getBoundingClientRect();
    if (rect.width < 200 || rect.height < 140) return false;
    if (iframe.hasAttribute('allowfullscreen')) return true;
    const src = (iframe.getAttribute('src') || '').toLowerCase();
    const idClass = `${iframe.id || ''} ${iframe.className || ''}`.toLowerCase();
    if (/player|embed|video|stream|watch|vimeo|youtube|dailymotion|jwplayer/.test(src + ' ' + idClass)) {
      return true;
    }
    return rect.width >= 300 && rect.height >= 180;
  }

  function collectPlayerTargets() {
    const targets = [];
    const videos = document.querySelectorAll('video');
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      if (r.width >= 100 && r.height >= 70) {
        targets.push({ el: v, rect: r });
      }
    }
    const iframes = document.querySelectorAll('iframe');
    for (const f of iframes) {
      if (isPlayerIframe(f)) {
        targets.push({ el: f, rect: f.getBoundingClientRect() });
      }
    }
    return targets;
  }

  function computeIntersectionArea(a, b) {
    const xOverlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const yOverlap = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return xOverlap * yOverlap;
  }

  function isClickTrapOverlay(el, playerTargets) {
    if (!el || el.nodeType !== 1) return false;
    if (IGNORED_TAGS.has(el.tagName)) return false;
    if (el.getAttribute(NEUTRALIZED_ATTR) === 'true') return false;

    // Never neutralize an ancestor containing a player target
    for (const target of playerTargets) {
      if (el === target.el || el.contains(target.el)) {
        return false;
      }
    }

    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.pointerEvents === 'none'
    ) {
      return false;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < 60 || rect.height < 40) return false;

    const opacity = parseFloat(style.opacity);
    const isTransparentOpacity = !Number.isNaN(opacity) && opacity <= 0.08;
    const isHiddenVis = style.visibility === 'hidden';
    const isVisuallyEmpty =
      !hasVisibleSurface(style) &&
      !hasVisibleTextContent(el, style) &&
      !hasVisibleMediaOrControls(el);

    if (!isTransparentOpacity && !isHiddenVis && !isVisuallyEmpty) {
      return false;
    }

    // Verify if this invisible element sits over a player or blankets the viewport
    const elArea = rect.width * rect.height;
    const vpArea = Math.max(1, window.innerWidth * window.innerHeight);

    const isPositionedOverlay =
      style.position === 'fixed' ||
      style.position === 'absolute' ||
      style.position === 'sticky';

    if (isPositionedOverlay && elArea / vpArea >= 0.55) {
      const zIndex = parseInt(style.zIndex, 10);
      if (!Number.isNaN(zIndex) && zIndex >= 5) {
        return true;
      }
      if (el.tagName === 'A' || style.cursor === 'pointer' || isTransparentOpacity) {
        return true;
      }
    }

    for (const target of playerTargets) {
      const playerArea = Math.max(1, target.rect.width * target.rect.height);
      const overlap = computeIntersectionArea(rect, target.rect);
      if (overlap / playerArea >= 0.25) {
        return true;
      }
    }

    return false;
  }

  function neutralizeElement(el) {
    if (!el || el.getAttribute(NEUTRALIZED_ATTR) === 'true') return;
    const prevPe = el.style.getPropertyValue('pointer-events') || '';
    el.setAttribute(PREV_PE_ATTR, prevPe);
    el.setAttribute(NEUTRALIZED_ATTR, 'true');
    el.style.setProperty('pointer-events', 'none', 'important');
  }

  function restoreNeutralizedOverlays() {
    const nodes = document.querySelectorAll(`[${NEUTRALIZED_ATTR}="true"]`);
    for (const el of nodes) {
      const prevPe = el.getAttribute(PREV_PE_ATTR);
      el.removeAttribute(NEUTRALIZED_ATTR);
      el.removeAttribute(PREV_PE_ATTR);
      if (prevPe) {
        el.style.setProperty('pointer-events', prevPe);
      } else {
        el.style.removeProperty('pointer-events');
      }
    }
  }

  /* Visible Promo Modal, Backdrop & Scroll-Lock Neutralizer */

  const PROMO_LINK_PATTERN =
    /(t\.me\/|telegram\.(me|dog|org)\/|discord\.(gg|com\/invite)|whatsapp\.com\/|linktr\.ee\/)/i;
  const PROMO_STRONG_TEXT_PATTERN =
    /\b(join\s+(our\s+)?(official\s+)?telegram|telegram\s+(channel|group|community)|join\s+us\s+on\s+telegram|follow\s+(us\s+)?on\s+telegram|exclusive\s+(content|updates|streams|links|access)|official\s+telegram|backup\s+(domain|link|site)|mirror\s+site|download\s+(our\s+)?app|install\s+(our\s+)?app)\b/i;
  const PROMO_CTA_TEXT_PATTERN =
    /\b(join|subscribe|telegram|channel|claim|unlock|get\s+access|open\s+app|official\s+channel|vip|bonus)\b/i;
  const PROMO_CONTEXT_PATTERN =
    /\b(telegram|channel|exclusive|promo|promotional|bonus|vip|sponsor|community|mirror|backup|offer|reward)\b/i;
  const COOKIE_CONSENT_PATTERN =
    /\b(cookie(s)?|gdpr|privacy\s+preferences|manage\s+consent|accept\s+all\s+cookies|essential\s+cookies)\b/i;
  const CLOSE_AFFORDANCE_PATTERN = /^(×|✕|✖|x|close|dismiss)$/i;
  const MODAL_STRUCTURAL_SKIP_TAGS = new Set([
    'HTML',
    'HEAD',
    'BODY',
    'MAIN',
    'HEADER',
    'NAV',
    'FOOTER',
    'VIDEO',
    'AUDIO',
    'IFRAME',
    'SCRIPT',
    'STYLE',
    'LINK',
    'META'
  ]);

  function containsPlayerOrProtectedContent(el, playerTargets) {
    if (!el || el.nodeType !== 1) return true;
    for (const target of playerTargets) {
      if (el === target.el || el.contains(target.el)) {
        return true;
      }
    }
    if (el.querySelector('video, audio, main')) {
      return true;
    }
    return false;
  }

  function hasInteractiveUserFormFields(el) {
    const fields = el.querySelectorAll('input, textarea, select');
    for (const field of fields) {
      if (field.tagName === 'INPUT') {
        const type = (field.getAttribute('type') || 'text').toLowerCase();
        if (type === 'hidden' || type === 'button' || type === 'submit' || type === 'reset') {
          continue;
        }
      }
      const r = field.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return true;
      }
    }
    return false;
  }

  function hasModalCloseAffordance(el) {
    const candidates = el.querySelectorAll(
      'button, a, span, div, [role="button"], [aria-label], [class*="close" i], [id*="close" i]'
    );
    for (const node of candidates) {
      const label = (node.getAttribute('aria-label') || '').trim();
      const clsId = `${node.className || ''} ${node.id || ''}`;
      const text = (node.textContent || '').trim();
      if (
        CLOSE_AFFORDANCE_PATTERN.test(text) ||
        /\bclose\b|\bdismiss\b/i.test(label) ||
        /\b(close|dismiss)[-_]?(btn|button|icon|modal)?\b/i.test(clsId)
      ) {
        return true;
      }
    }
    return false;
  }

  function extractPromoRepresentativeUrl(el) {
    const links = el.querySelectorAll('a[href]');
    let fallbackHttpUrl = '';
    for (const link of links) {
      const rawHref = (link.getAttribute('href') || '').trim();
      if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) {
        continue;
      }
      let resolved = '';
      try {
        resolved = new URL(rawHref, window.location.href).href;
      } catch {
        continue;
      }
      if (!resolved.startsWith('http://') && !resolved.startsWith('https://')) {
        continue;
      }
      if (PROMO_LINK_PATTERN.test(resolved)) {
        return resolved;
      }
      if (!fallbackHttpUrl && resolved !== window.location.href) {
        fallbackHttpUrl = resolved;
      }
    }
    if (fallbackHttpUrl) return fallbackHttpUrl;

    const rawText = (el.innerText || '').replace(/\s+/g, ' ').trim();
    const snippet = rawText ? rawText.slice(0, 64) : 'Promotional modal';
    return `Promo modal (${snippet})`;
  }

  function isLikelyPromoModalCard(el, playerTargets) {
    if (!el || el.nodeType !== 1) return false;
    if (MODAL_STRUCTURAL_SKIP_TAGS.has(el.tagName)) return false;
    if (el.getAttribute(MODAL_HIDDEN_ATTR) === 'true') return false;
    if (el.closest('nav, header, footer')) return false;

    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      parseFloat(style.opacity) <= 0.08
    ) {
      return false;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < 180 || rect.height < 110) return false;

    const zIndex = parseInt(style.zIndex, 10);
    const hasHighZ = !Number.isNaN(zIndex) && zIndex >= MODAL_BLOCKER_CONFIG.minModalZIndex;
    const isFloatingPos = style.position === 'fixed' || style.position === 'sticky';
    const isDialogRole =
      el.tagName === 'DIALOG' ||
      el.getAttribute('role') === 'dialog' ||
      el.getAttribute('role') === 'alertdialog' ||
      el.getAttribute('aria-modal') === 'true';

    // Check if positioned as a modal/dialog or inside a fixed overlay wrapper
    let hasFloatingContainer = isFloatingPos || (isDialogRole && (hasHighZ || style.position === 'absolute'));
    if (!hasFloatingContainer && style.position === 'absolute' && hasHighZ) {
      hasFloatingContainer = true;
    }
    if (!hasFloatingContainer && el.parentElement) {
      const parentStyle = window.getComputedStyle(el.parentElement);
      const parentRect = el.parentElement.getBoundingClientRect();
      const vpArea = Math.max(1, window.innerWidth * window.innerHeight);
      if (
        (parentStyle.position === 'fixed' || parentStyle.position === 'sticky') &&
        (parentRect.width * parentRect.height) / vpArea >= MODAL_BLOCKER_CONFIG.minBackdropViewportRatio
      ) {
        hasFloatingContainer = true;
      }
    }
    if (!hasFloatingContainer) return false;

    if (containsPlayerOrProtectedContent(el, playerTargets)) return false;
    if (hasInteractiveUserFormFields(el)) return false;

    const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
    if (text.length > 2200) return false; // Guard against full-page content containers

    // Guard against standard site navbars or pure cookie consent banners
    if (el.querySelector('nav')) return false;
    if (
      COOKIE_CONSENT_PATTERN.test(text) &&
      !PROMO_LINK_PATTERN.test(el.innerHTML) &&
      !PROMO_STRONG_TEXT_PATTERN.test(text)
    ) {
      return false;
    }

    if (MODAL_BLOCKER_CONFIG.enableTargetedPromoMatch) {
      let hasPromoLink = false;
      const links = el.querySelectorAll('a[href]');
      for (const link of links) {
        const href = link.href || link.getAttribute('href') || '';
        if (PROMO_LINK_PATTERN.test(href)) {
          hasPromoLink = true;
          break;
        }
      }

      const hasStrongText = PROMO_STRONG_TEXT_PATTERN.test(text);
      const hasClose = hasModalCloseAffordance(el);
      const hasCtaButton = Array.from(el.querySelectorAll('a, button, [role="button"]')).some(
        (btn) => PROMO_CTA_TEXT_PATTERN.test((btn.textContent || '').trim())
      );

      if (hasPromoLink || hasStrongText) {
        return true;
      }
      if (hasClose && hasCtaButton && PROMO_CONTEXT_PATTERN.test(text)) {
        return true;
      }
    }

    if (
      MODAL_BLOCKER_CONFIG.enableBroadHighZNonFormMatch &&
      hasHighZ &&
      hasModalCloseAffordance(el) &&
      text.length > 0 &&
      text.length < 600
    ) {
      return true;
    }

    return false;
  }

  function isLikelyBackdropElement(el, playerTargets) {
    if (!el || el.nodeType !== 1) return false;
    if (MODAL_STRUCTURAL_SKIP_TAGS.has(el.tagName)) return false;
    if (el.getAttribute(MODAL_HIDDEN_ATTR) === 'true') return false;
    if (containsPlayerOrProtectedContent(el, playerTargets)) return false;
    if (hasInteractiveUserFormFields(el)) return false;

    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      parseFloat(style.opacity) <= 0.02
    ) {
      return false;
    }

    if (style.position !== 'fixed' && style.position !== 'absolute') {
      return false;
    }

    const rect = el.getBoundingClientRect();
    const vpArea = Math.max(1, window.innerWidth * window.innerHeight);
    if ((rect.width * rect.height) / vpArea < MODAL_BLOCKER_CONFIG.minBackdropViewportRatio) {
      return false;
    }

    const bgAlpha = parseAlpha(style.backgroundColor);
    const hasGradientBg = Boolean(style.backgroundImage && /gradient\(/i.test(style.backgroundImage));
    const hasBackdropFilter =
      (style.backdropFilter && style.backdropFilter !== 'none') ||
      (style.webkitBackdropFilter && style.webkitBackdropFilter !== 'none');
    const zIndex = parseInt(style.zIndex, 10);
    const hasBackdropZ = Number.isNaN(zIndex) ? bgAlpha >= 0.2 || hasGradientBg : zIndex >= 5;

    if (!hasBackdropZ && !hasBackdropFilter) return false;

    const textLen = (el.innerText || '').trim().length;
    const isEmptyScrim = textLen === 0 && (bgAlpha >= 0.15 || hasGradientBg || hasBackdropFilter);
    return isEmptyScrim;
  }

  function hidePromoModalElement(el) {
    if (!el || el.getAttribute(MODAL_HIDDEN_ATTR) === 'true') return;
    const prevStyles = {
      display: el.style.getPropertyValue('display') || '',
      displayPriority: el.style.getPropertyPriority('display') || '',
      visibility: el.style.getPropertyValue('visibility') || '',
      visibilityPriority: el.style.getPropertyPriority('visibility') || '',
      pointerEvents: el.style.getPropertyValue('pointer-events') || '',
      pointerEventsPriority: el.style.getPropertyPriority('pointer-events') || ''
    };
    el.setAttribute(PREV_MODAL_STYLES_ATTR, JSON.stringify(prevStyles));
    el.setAttribute(MODAL_HIDDEN_ATTR, 'true');
    el.style.setProperty('display', 'none', 'important');
    el.style.setProperty('visibility', 'hidden', 'important');
    el.style.setProperty('pointer-events', 'none', 'important');
  }

  function unlockScrollOnElement(el) {
    if (!el) return;
    const style = window.getComputedStyle(el);
    const isLocked =
      style.overflow === 'hidden' ||
      style.overflowY === 'hidden' ||
      el.style.overflow === 'hidden' ||
      el.style.overflowY === 'hidden';
    if (!isLocked) return;

    if (el.getAttribute(SCROLL_UNLOCKED_ATTR) !== 'true') {
      const prev = {
        overflow: el.style.getPropertyValue('overflow') || '',
        overflowPriority: el.style.getPropertyPriority('overflow') || '',
        overflowY: el.style.getPropertyValue('overflow-y') || '',
        overflowYPriority: el.style.getPropertyPriority('overflow-y') || ''
      };
      el.setAttribute(PREV_OVERFLOW_ATTR, JSON.stringify(prev));
      el.setAttribute(SCROLL_UNLOCKED_ATTR, 'true');
    }
    el.style.setProperty('overflow', 'auto', 'important');
    el.style.setProperty('overflow-y', 'auto', 'important');
  }

  function recoverScrollLockIfNeeded() {
    const hasHiddenModal = Boolean(document.querySelector(`[${MODAL_HIDDEN_ATTR}="true"]`));
    if (!hasHiddenModal) return;
    if (document.documentElement) unlockScrollOnElement(document.documentElement);
    if (document.body) unlockScrollOnElement(document.body);
  }

  function restoreHiddenPromoModals() {
    const hiddenNodes = document.querySelectorAll(`[${MODAL_HIDDEN_ATTR}="true"]`);
    for (const el of hiddenNodes) {
      let prev = null;
      try {
        prev = JSON.parse(el.getAttribute(PREV_MODAL_STYLES_ATTR) || 'null');
      } catch {
        prev = null;
      }
      el.removeAttribute(MODAL_HIDDEN_ATTR);
      el.removeAttribute(PREV_MODAL_STYLES_ATTR);

      if (prev && prev.display) {
        el.style.setProperty('display', prev.display, prev.displayPriority || '');
      } else {
        el.style.removeProperty('display');
      }
      if (prev && prev.visibility) {
        el.style.setProperty('visibility', prev.visibility, prev.visibilityPriority || '');
      } else {
        el.style.removeProperty('visibility');
      }
      if (prev && prev.pointerEvents) {
        el.style.setProperty(
          'pointer-events',
          prev.pointerEvents,
          prev.pointerEventsPriority || ''
        );
      } else {
        el.style.removeProperty('pointer-events');
      }
    }

    const scrollTargets = [document.documentElement, document.body].filter(Boolean);
    for (const target of scrollTargets) {
      if (target.getAttribute(SCROLL_UNLOCKED_ATTR) !== 'true') continue;
      let prev = null;
      try {
        prev = JSON.parse(target.getAttribute(PREV_OVERFLOW_ATTR) || 'null');
      } catch {
        prev = null;
      }
      target.removeAttribute(SCROLL_UNLOCKED_ATTR);
      target.removeAttribute(PREV_OVERFLOW_ATTR);
      if (prev && prev.overflow) {
        target.style.setProperty('overflow', prev.overflow, prev.overflowPriority || '');
      } else {
        target.style.removeProperty('overflow');
      }
      if (prev && prev.overflowY) {
        target.style.setProperty('overflow-y', prev.overflowY, prev.overflowYPriority || '');
      } else {
        target.style.removeProperty('overflow-y');
      }
    }
  }

  function reportPromoModalBlocked(representativeUrl) {
    const now = Date.now();
    const key = `${siteState.hostname}::${representativeUrl}`;
    const lastReported = recentPromoReports.get(key) || 0;
    if (now - lastReported < MODAL_BLOCKER_CONFIG.cooldownMs) {
      return;
    }
    recentPromoReports.set(key, now);

    // Prune stale cooldown entries
    for (const [entryKey, ts] of recentPromoReports.entries()) {
      if (now - ts > MODAL_BLOCKER_CONFIG.cooldownMs * 4) {
        recentPromoReports.delete(entryKey);
      }
    }

    try {
      chrome.runtime.sendMessage(
        {
          type: 'RECORD_BLOCKED',
          url: representativeUrl,
          reason: 'promo-modal',
          pageUrl: window.location.href
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    } catch {
      // Ignore if extension context reloaded
    }
  }

  function hideModalWrapperBackdropIfEmpty(modalEl, playerTargets) {
    let cur = modalEl.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (containsPlayerOrProtectedContent(cur, playerTargets)) break;
      const curStyle = window.getComputedStyle(cur);
      const curRect = cur.getBoundingClientRect();
      const vpArea = Math.max(1, window.innerWidth * window.innerHeight);
      const coversViewport =
        (curRect.width * curRect.height) / vpArea >= MODAL_BLOCKER_CONFIG.minBackdropViewportRatio;
      const isWrapperOverlay =
        (curStyle.position === 'fixed' || curStyle.position === 'absolute') && coversViewport;

      if (isWrapperOverlay) {
        // Check whether any visible non-hidden sibling content remains inside wrapper
        const remainingVisibleText = (cur.innerText || '').trim().length;
        if (remainingVisibleText === 0) {
          hidePromoModalElement(cur);
        }
      }
      cur = cur.parentElement;
    }
  }

  function scanAndHidePromoModals(playerTargets) {
    const matchedModals = [];
    const candidates = document.querySelectorAll(
      'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], div, section, aside'
    );

    for (const el of candidates) {
      if (matchedModals.some((m) => m.contains(el) || el.contains(m))) {
        continue;
      }
      if (isLikelyPromoModalCard(el, playerTargets)) {
        matchedModals.push(el);
      }
    }

    if (matchedModals.length === 0) {
      recoverScrollLockIfNeeded();
      return;
    }

    for (const modalEl of matchedModals) {
      const representativeUrl = extractPromoRepresentativeUrl(modalEl);
      hidePromoModalElement(modalEl);
      hideModalWrapperBackdropIfEmpty(modalEl, playerTargets);
      reportPromoModalBlocked(representativeUrl);
    }

    // Hide sibling/detached full-screen backdrops covering the viewport
    const backdropCandidates = document.querySelectorAll('div, section, aside');
    for (const bg of backdropCandidates) {
      if (isLikelyBackdropElement(bg, playerTargets)) {
        hidePromoModalElement(bg);
      }
    }

    recoverScrollLockIfNeeded();
  }

  function scanAndNeutralizeOverlays() {
    scanScheduled = false;
    if (!document.body || !isProtectionCurrentlyActive()) return;

    const playerTargets = collectPlayerTargets();

    // 1. Direct hit-test above each video/player iframe using elementsFromPoint
    for (const target of playerTargets) {
      const { rect, el: playerEl } = target;
      if (
        rect.bottom < 0 ||
        rect.right < 0 ||
        rect.top > window.innerHeight ||
        rect.left > window.innerWidth
      ) {
        continue;
      }

      const samplePoints = [
        [rect.left + rect.width * 0.5, rect.top + rect.height * 0.5],
        [rect.left + rect.width * 0.25, rect.top + rect.height * 0.25],
        [rect.left + rect.width * 0.75, rect.top + rect.height * 0.25],
        [rect.left + rect.width * 0.25, rect.top + rect.height * 0.75],
        [rect.left + rect.width * 0.75, rect.top + rect.height * 0.75]
      ];

      for (const [px, py] of samplePoints) {
        if (px < 0 || py < 0 || px > window.innerWidth || py > window.innerHeight) {
          continue;
        }
        const stack = document.elementsFromPoint(px, py);
        for (const topEl of stack) {
          if (topEl === playerEl) break;
          if (isClickTrapOverlay(topEl, playerTargets)) {
            neutralizeElement(topEl);
          }
        }
      }
    }

    // 2. Sweep fixed/absolute click-trap anchors & divs (full-viewport or overlapping players)
    const candidates = document.querySelectorAll('a, div, span, ins');
    for (const el of candidates) {
      const pos = el.style.position;
      const isLikelyOverlay =
        pos === 'fixed' ||
        pos === 'absolute' ||
        el.tagName === 'A' ||
        el.tagName === 'INS';
      if (!isLikelyOverlay && playerTargets.length === 0) continue;
      if (isClickTrapOverlay(el, playerTargets)) {
        neutralizeElement(el);
      }
    }

    // 3. Targeted scan for visible promotional modals, backdrops & scroll-locks
    scanAndHidePromoModals(playerTargets);
  }

  function scheduleOverlayScan() {
    if (scanScheduled || !isProtectionCurrentlyActive()) return;
    scanScheduled = true;
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        scanAndNeutralizeOverlays();
      });
    } else {
      setTimeout(scanAndNeutralizeOverlays, 60);
    }
  }

  function startOverlayMonitors() {
    if (!document.documentElement) return;
    scheduleOverlayScan();

    if (!observer) {
      observer = new MutationObserver(() => {
        if (isProtectionCurrentlyActive()) {
          scheduleOverlayScan();
        }
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden']
      });
    }

    if (!periodicTimer) {
      periodicTimer = setInterval(() => {
        if (!document.hidden && isProtectionCurrentlyActive()) {
          scanAndNeutralizeOverlays();
        }
      }, 1200);
    }
  }

  /* Main-World & Background Event Wiring */

  window.addEventListener(READY_EVENT, () => {
    syncToMainWorld();
  });

  window.addEventListener(BLOCKED_EVENT, (event) => {
    if (!event || !event.detail) return;
    let payload = null;
    try {
      payload = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
    } catch {
      return;
    }
    if (!payload || typeof payload.url !== 'string') return;
    if (!isProtectionCurrentlyActive()) return;

    try {
      chrome.runtime.sendMessage(
        {
          type: 'RECORD_BLOCKED',
          url: payload.url,
          reason: payload.reason || 'window-open',
          pageUrl: window.location.href
        },
        () => {
          void chrome.runtime.lastError;
        }
      );
    } catch {
      // Ignore if extension context reloaded
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== 'SITE_STATUS_UPDATED') return;
    applyUpdatedStatus(message.status);
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.globalEnabled || changes.pausedDomains || changes.tempAllowUntil) {
        fetchInitialStatus();
      }
    });
  }

  fetchInitialStatus();
  syncToMainWorld();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startOverlayMonitors, { once: true });
  } else {
    startOverlayMonitors();
  }
})();
