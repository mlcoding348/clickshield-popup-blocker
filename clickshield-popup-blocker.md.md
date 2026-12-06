# MASTER_PROJECT_RECORD.md

## Project Identity
- **Project Name:** ClickShield Popup Blocker
- **Purpose:** Zero-build-step Manifest V3 Chrome extension running alongside uBlock Origin to block unwanted pop-up tabs/windows, `window.open`/anchor hijacks, invisible click-hijacking player overlays, and (newly added) visible promotional modals + backdrops.
- **Current Status:** Requirements discovery complete; ready for implementation handoff to Google AI Studio.
- **Intended Destination:** Google AI Studio (direct multi-file update of existing extension files).
- **Current Operating Mode:** STANDARD discovery (Option A selected for initial rollout; Option B deferred pending use-case need).

## Objectives
- **Primary Objective:** Eliminate disruptive pop-ups and modals—including visible promo modals like Telegram "Join Telegram for Exclusive Content" dialogs whose `×` button cannot be clicked—without breaking legitimate site interactions or video player controls.
- **Secondary Objectives:** Keep per-site pause, 30-second temporary allow, global ON/OFF, blocked history, and `Open Blocked URL` recovery consistent and reversible.
- **Definition of Success:** Matching promo modals and backdrops are automatically hidden with scroll lock restored when protection is active, logged in blocked history/badge without burst spam, and restored when paused, temporarily allowed, or turned off, with zero regressions to existing ClickShield features.

## Confirmed Requirements
- **Targeted Promo + Backdrop Detection (Option A — CONFIRMED, P1):** Detect visible promotional modals/dialogs (including Telegram/social/CTA promo modals) and associated full-screen backdrops when protection is active, while avoiding `<video>`/`<iframe>` player containers and standard form inputs.
- **Automatic Hide & Scroll Restoration (CONFIRMED, P1):** Automatically hide/neutralize matched promo modals and backdrops and restore `body`/`html` scroll if locked by the modal/overlay.
- **Reversible State & Restoration (CONFIRMED, P1):** Restore hidden modals/backdrops and scroll styles when protection is disabled globally, paused on the site, or in a 30s temporary allow window; re-apply when protection is active.
- **History & Badge Logging (CONFIRMED, P2):** Record blocked promo modals in `blockedHistory` and increment the tab badge (with deduplication to prevent scan/mutation spam).
- **Preserve Existing Architecture (CONFIRMED, P0):** Maintain MV3 compatibility, `chrome.storage.local` state, pop-up tab/window closing, `window.open` and anchor click guards, and invisible overlay neutralization.

## Decisions
- **Detection Mode:** Selected **Option A** (Targeted Promo + Backdrop Matching) first; **Option B** (Broader High-Z-Index Non-Form Modal/Backdrop Sweep) is recorded as a future/fallback option if a specific use case requires it.
- **History & Restoration:** Confirmed **yes** to recording in history/badge and **yes** to reversible restoration on pause/30s allow/global OFF.

## Architecture & File Manifest
- `manifest.json` — **PRESERVE** (unless minor metadata/description updates are desired).
- `background.js` — **MODIFY** (support `'promo-modal'` reason and deduplicated recording cleanly).
- `content.js` — **MODIFY** (add targeted promo modal + backdrop detector, scroll-lock restoration, reversible attribute/style tracking, and status sync).
- `injected.js` — **PRESERVE** (existing main-world `window.open` and anchor click guards).
- `popup.html` / `popup.css` — **PRESERVE** (unless minor label/badge styling is needed).
- `popup.js` — **MODIFY** (format `'promo-modal'` reason cleanly and handle non-HTTP modal labels safely).
- `README.md` — **MODIFY** (document visible promo modal/backdrop blocking and updated test steps).

## Risks and Limitations
- **False Positives on Legitimate Modals:** Overly broad text or high-`z-index` rules could hide legitimate dialogs or break page layout; mitigated by starting with Option A promo/backdrop signals, excluding `<video>`/`<iframe>` ancestors, and supporting pause/30s allow/global OFF.
- **Dynamic DOM Re-insertion:** Sites that re-inject promo modals dynamically require `MutationObserver` + periodic sweep + deduplication cooldowns.

## Open Questions & Change History
- **Open Questions:** None blocking initial implementation; monitor real-world sites to decide if Option B (broader high-`z-index` non-form modal matching) is needed for non-promo blocking modals.
- **Change History:**
  - `2026-12-06`: Diagnosed Telegram promo modal with unclickable `×` button; inspected existing ClickShield files; confirmed Option A detection, history/badge recording, and reversible restoration; generated Google AI Studio master prompt.