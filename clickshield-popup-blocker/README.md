# ClickShield Popup Blocker

A lightweight, zero-build-step **Manifest V3** Chrome extension designed to run alongside **uBlock Origin**. It stops aggressive click-to-play streaming pop-ups—both unwanted new tabs/windows and invisible click-hijacking overlays over `<video>` and player `<iframe>` elements—while keeping per-site pause and quick recovery controls one click away.

## File Structure

- `manifest.json` — Manifest V3 configuration (`tabs`, `storage`, `scripting`, `<all_urls>`).
- `background.js` — Service worker managing the global **ON/OFF** master switch (`globalEnabled`), monitoring `chrome.tabs.onCreated` and `chrome.tabs.onUpdated` to auto-close pop-up tabs/windows, capturing destination URLs after `about:blank` redirects, managing per-site pause & 30-second temporary allow windows in `chrome.storage.local`, and updating tab badges.
- `content.js` — Isolated-world content script running the **Automatic Invisible Overlay Neutralizer** (`MutationObserver`, `elementsFromPoint` hit-testing, and periodic sweeps over `<video>` and player `<iframe>` regions) plus targeted **Promotional Modal & Backdrop Blocking** (hiding Telegram/social promo modals and full-screen scrims and restoring scroll-lock) while respecting global ON/OFF, per-site pause, and 30s allow state.
- `injected.js` — Main-world (`world: "MAIN"`) script guarding `window.open`, programmatic `HTMLAnchorElement.prototype.click()`, and invisible/player-overlapping hijack anchors while respecting global ON/OFF, per-site pause, and 30s allow state.
- `popup.html`, `popup.css`, `popup.js` — Dark-mode toolbar popup UI with a **Protection ON / OFF** master switch, **Pause on this site**, **Temporarily Allow (30s)** live countdown, **Blocked URLs** history, **Open Blocked URL**, and **Clear History**.
- `icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png` — Extension icons.

## How to Load Unpacked in Chrome

1. Save all files from this folder (or extract the downloaded ZIP) into a single directory on your computer, keeping the `icons/` subfolder intact.
2. Open Google Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** using the toggle in the top-right corner.
4. Click **Load unpacked** and select the folder containing `manifest.json`.
5. Pin **ClickShield Popup Blocker** to your Chrome toolbar for instant access to the global ON/OFF switch, per-site pause, and blocked URL recovery.

## Usage & Controls

- **Global ON/OFF Switch:** Defaults to **Protection ON** across all `http://` and `https://` pages. Toggle it **OFF** anytime to disable all pop-up tab closing, `window.open`/click-hijack blocking, overlay neutralization, and promo modal hiding globally across every site.
- **Pause on this site:** When global protection is ON, toggles protection off/on for the active tab's hostname. When paused, ClickShield restores any neutralized overlays, hidden promo modals, backdrops, and scroll locks, and stops blocking new tabs or `window.open` calls on that site.
- **Temporarily Allow (30s):** Grants a 30-second bypass window for the active site so legitimate pop-ups (such as OAuth login windows or external player links) can open normally.
- **Open Blocked URL:** Re-opens any recently blocked URL in a new tab without triggering ClickShield's own auto-close guard (safely disabled when a blocked modal had no external HTTP/HTTPS link).
- **Clear History:** Clears the recorded blocked URL list and resets the extension badge counter on the active tab.

## Testing Checklist

1. **Global ON/OFF Master Switch Test:** Toggle **Protection OFF** in the toolbar popup and verify overlays and promo modals immediately restore (`pointer-events` / visibility / scroll lock) and pop-ups are left alone across all tabs; toggle **Protection ON** to immediately resume protection.
2. **Visible Promo Modal & Backdrop Test:** Trigger a fixed/high-`z-index` Telegram or promotional modal (`Join our Telegram` / `t.me/...`) with a full-screen dimmed backdrop, `overflow: hidden` scroll lock, and an unclickable `×` button. ClickShield marks it `data-clickshield-modal-hidden="true"`, hides the backdrop, unlocks page scrolling, and logs a single `Promo modal` entry with cooldown deduplication.
3. **Invisible Overlay Test:** Place an `opacity: 0` `<div>` or transparent `<a target="_blank">` over a `<video>` element. ClickShield marks it `data-clickshield-neutralized="true"` with `pointer-events: none` so clicks pass directly to Play/Pause/Fullscreen.
4. **Scripted `window.open` Test:** Trigger `window.open('https://example.com/ad', '_blank')` on click. `injected.js` intercepts it, returns a safe window stub so playback continues uninterrupted, increments the badge, and logs the URL in the popup.
5. **Pop-up Tab (`about:blank` -> Redirect) Test:** Open a tab at `about:blank` via an opener tab and redirect it. `background.js` captures the destination URL via `chrome.tabs.onUpdated`, closes the pop-up tab, and logs the final URL.
6. **Recovery & Pause Test:** Click **Open Blocked URL** in the popup to confirm it opens normally; toggle **Pause on this site** or click **Temporarily Allow (30s)** to confirm pop-ups and modals restore when intentionally allowed.
