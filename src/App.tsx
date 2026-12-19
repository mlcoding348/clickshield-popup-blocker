import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2
} from 'lucide-react';

import manifestRaw from '../manifest.json?raw';
import backgroundRaw from '../background.js?raw';
import contentRaw from '../content.js?raw';
import injectedRaw from '../injected.js?raw';
import popupHtmlRaw from '../popup.html?raw';
import popupCssRaw from '../popup.css?raw';
import popupJsRaw from '../popup.js?raw';
import readmeRaw from '../README.md?raw';

import icon16Url from '../icons/icon16.png';
import icon48Url from '../icons/icon48.png';
import icon128Url from '../icons/icon128.png';

import { buildZipBlob, encodeUtf8 } from './zipBuilder';

interface BlockedRecord {
  id: string;
  url: string;
  sourceDomain: string;
  timestamp: number;
  reason: 'popup-tab' | 'window-open' | 'link-hijack' | 'script-link-hijack' | 'promo-modal';
}

interface ExtensionTextFile {
  path: string;
  role: string;
  content: string;
}

const EXTENSION_FILES: ExtensionTextFile[] = [
  { path: 'manifest.json', role: 'Manifest V3 config', content: manifestRaw },
  { path: 'background.js', role: 'Service worker', content: backgroundRaw },
  { path: 'content.js', role: 'Overlay neutralizer', content: contentRaw },
  { path: 'injected.js', role: 'Main-world guard', content: injectedRaw },
  { path: 'popup.html', role: 'Toolbar popup markup', content: popupHtmlRaw },
  { path: 'popup.css', role: 'Popup dark styling', content: popupCssRaw },
  { path: 'popup.js', role: 'Popup controller', content: popupJsRaw },
  { path: 'README.md', role: 'Install & test guide', content: readmeRaw }
];

const DEMO_DOMAIN = 'stream-demo.example';

const INITIAL_HISTORY: BlockedRecord[] = [
  {
    id: 'seed-1',
    url: 'https://ad-redirect.example/click-to-play?offer=991',
    sourceDomain: DEMO_DOMAIN,
    timestamp: Date.now() - 48000,
    reason: 'popup-tab'
  },
  {
    id: 'seed-2',
    url: 'https://promo-tracker.example/popunder/v2',
    sourceDomain: 'watch-mirror.example',
    timestamp: Date.now() - 180000,
    reason: 'window-open'
  }
];

function formatReasonLabel(reason: BlockedRecord['reason']): string {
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
  }
}

function isOpenableHttpUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://');
}

function formatClockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

export default function App() {
  const [globalEnabled, setGlobalEnabled] = useState(true);
  const [pausedOnSite, setPausedOnSite] = useState(false);
  const [tempAllowUntil, setTempAllowUntil] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [blockedHistory, setBlockedHistory] = useState<BlockedRecord[]>(INITIAL_HISTORY);
  const [tabBadgeCount, setTabBadgeCount] = useState(1);
  const [popupScope, setPopupScope] = useState<'site' | 'all'>('site');

  const [isPlaying, setIsPlaying] = useState(false);
  const [isFullscreenSim, setIsFullscreenSim] = useState(false);
  const [showOverlayFootprint, setShowOverlayFootprint] = useState(true);
  const [armDivShield, setArmDivShield] = useState(true);
  const [armAnchorTrap, setArmAnchorTrap] = useState(true);
  const [armWindowOpenHijack, setArmWindowOpenHijack] = useState(true);
  const [armPromoModal, setArmPromoModal] = useState(false);
  const lastPromoSimRef = useRef(0);
  const [testNotice, setTestNotice] = useState<{
    kind: 'blocked' | 'allowed' | 'opened';
    title: string;
    detail: string;
  } | null>(null);

  const [selectedFilePath, setSelectedFilePath] = useState(EXTENSION_FILES[0].path);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [downloadingZip, setDownloadingZip] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const tempAllowRemainingSec = useMemo(() => {
    const diff = tempAllowUntil - nowMs;
    return diff > 0 ? Math.ceil(diff / 1000) : 0;
  }, [tempAllowUntil, nowMs]);

  const protectionActive = globalEnabled && !pausedOnSite && tempAllowRemainingSec === 0;
  const bypassReason = !globalEnabled
    ? 'turned OFF globally'
    : pausedOnSite
      ? 'paused on this site'
      : 'temporarily allowing pop-ups';

  useEffect(() => {
    if (tempAllowUntil <= Date.now()) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= tempAllowUntil) {
        setTempAllowUntil(0);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [tempAllowUntil]);

  // Smooth animated canvas stream inside the simulated HTML5 <video> stage
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;

    const renderFrame = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#070b12';
      ctx.fillRect(0, 0, w, h);

      // Subtle cinematic grid & kinetic wave representing active video playback
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 48) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      for (let band = 0; band < 3; band++) {
        ctx.beginPath();
        const baseY = h * (0.42 + band * 0.11);
        for (let x = 0; x <= w; x += 12) {
          const y =
            baseY +
            Math.sin(x * 0.014 + phase + band * 1.1) * 20 +
            Math.cos(x * 0.007 - phase * 0.6) * 10;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle =
          band === 0
            ? 'rgba(59, 130, 246, 0.55)'
            : band === 1
              ? 'rgba(96, 165, 250, 0.3)'
              : 'rgba(148, 163, 184, 0.2)';
        ctx.lineWidth = band === 0 ? 2.5 : 1.5;
        ctx.stroke();
      }

      if (isPlaying) {
        phase += 0.035;
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying]);

  function recordSimulatedBlock(url: string, reason: BlockedRecord['reason']) {
    const entry: BlockedRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url,
      sourceDomain: DEMO_DOMAIN,
      timestamp: Date.now(),
      reason
    };
    setBlockedHistory((prev) => [entry, ...prev].slice(0, 25));
    setTabBadgeCount((c) => c + 1);
  }

  function handleOverlayLayerClick(layerType: 'div-shield' | 'anchor-trap') {
    if (protectionActive) {
      // Neutralized overlays have pointer-events: none in real DOM; clicks pass straight through
      handlePlayerAction('play-toggle');
      return;
    }

    const trapUrl =
      layerType === 'div-shield'
        ? 'https://ad-redirect.example/overlay-shield?src=player'
        : 'https://stream-promo.example/vip-redirect';
    setTestNotice({
      kind: 'allowed',
      title: 'Pop-up overlay captured click (protection bypassed)',
      detail: `Because ClickShield is ${bypassReason}, the invisible overlay intercepted your click and attempted to open ${trapUrl}.`
    });
  }

  function handlePlayerAction(action: 'play-toggle' | 'fullscreen') {
    if (armWindowOpenHijack) {
      const hijackUrl =
        action === 'fullscreen'
          ? 'https://popunder-tracker.example/fullscreen-hijack'
          : 'https://promo-redirect.example/click-to-play-offer';

      if (protectionActive) {
        recordSimulatedBlock(hijackUrl, 'window-open');
        setTestNotice({
          kind: 'blocked',
          title: 'Click-hijack pop-up blocked & video action preserved',
          detail: `Intercepted window.open("${hijackUrl}") with a safe window stub so playback continues uninterrupted.`
        });
      } else {
        setTestNotice({
          kind: 'allowed',
          title: 'Pop-up opened (protection bypassed)',
          detail: `ClickShield is ${bypassReason}, so window.open("${hijackUrl}") was permitted.`
        });
      }
    }

    if (action === 'play-toggle') {
      setIsPlaying((prev) => !prev);
    } else if (action === 'fullscreen') {
      setIsFullscreenSim((prev) => !prev);
    }
  }

  function simulateAboutBlankTabPopup() {
    const finalUrl = 'https://redirect-chain.example/landing?campaign=clickplay';
    if (protectionActive) {
      recordSimulatedBlock(finalUrl, 'popup-tab');
      setTestNotice({
        kind: 'blocked',
        title: 'Pop-up tab auto-closed after about:blank redirect',
        detail: `background.js tracked the newly created tab from about:blank -> ${finalUrl}, closed it immediately, and logged the destination URL.`
      });
    } else {
      setTestNotice({
        kind: 'allowed',
        title: 'New pop-up tab permitted',
        detail: `Tab opened to ${finalUrl} because ClickShield is currently ${bypassReason}.`
      });
    }
  }

  function triggerPromoModalDemo() {
    setArmPromoModal(true);
    const promoUrl = 'https://t.me/stream_community_vip';
    if (protectionActive) {
      const now = Date.now();
      if (now - lastPromoSimRef.current >= 2000) {
        lastPromoSimRef.current = now;
        recordSimulatedBlock(promoUrl, 'promo-modal');
      }
      setTestNotice({
        kind: 'blocked',
        title: 'Visible promo modal & backdrop automatically hidden',
        detail: `Detected Telegram promo modal + full-screen backdrop (${promoUrl}), marked data-clickshield-modal-hidden="true", and cleared scroll-lock.`
      });
    } else {
      setTestNotice({
        kind: 'allowed',
        title: 'Promo modal & backdrop visible (protection bypassed)',
        detail: `Because ClickShield is ${bypassReason}, the Telegram promo modal and dark backdrop remain visible with an unclickable close button.`
      });
    }
  }

  function handleOpenBlockedUrl(url: string) {
    setTestNotice({
      kind: 'opened',
      title: 'Explicitly opened blocked URL',
      detail: `Marked ${url} in explicitOpenUrls so background.js opens it in a new tab without re-blocking.`
    });
  }

  function handleCopyFile(file: ExtensionTextFile) {
    navigator.clipboard?.writeText(file.content).then(() => {
      setCopiedPath(file.path);
      window.setTimeout(() => {
        setCopiedPath((cur) => (cur === file.path ? null : cur));
      }, 1800);
    });
  }

  async function handleDownloadZip() {
    if (downloadingZip) return;
    setDownloadingZip(true);
    try {
      const iconAssets = [
        { path: 'icons/icon16.png', url: icon16Url },
        { path: 'icons/icon48.png', url: icon48Url },
        { path: 'icons/icon128.png', url: icon128Url }
      ];

      const fetchedIcons = await Promise.all(
        iconAssets.map(async (item) => {
          const res = await fetch(item.url);
          const buf = await res.arrayBuffer();
          return { path: item.path, data: new Uint8Array(buf) };
        })
      );

      const entries = [
        ...EXTENSION_FILES.map((f) => ({
          path: f.path,
          data: encodeUtf8(f.content)
        })),
        ...fetchedIcons
      ];

      const blob = buildZipBlob(entries);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'clickshield-popup-blocker.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingZip(false);
    }
  }

  const filteredPopupHistory =
    popupScope === 'site'
      ? blockedHistory.filter((item) => item.sourceDomain === DEMO_DOMAIN)
      : blockedHistory;

  const activeFile =
    EXTENSION_FILES.find((f) => f.path === selectedFilePath) || EXTENSION_FILES[0];

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-white/10 bg-[#0b101b]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-8 px-6 py-4">
          <a
            href="#testbed"
            className="flex shrink-0 items-center gap-2.5 text-lg font-bold tracking-tight text-slate-50 whitespace-nowrap"
          >
            <img
              src={icon48Url}
              alt="ClickShield"
              width={24}
              height={24}
              className="rounded"
            />
            <span>ClickShield</span>
          </a>

          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-400 md:flex">
            <a
              href="#testbed"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-100"
            >
              Testbed
            </a>
            <a
              href="#popup-replica"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-100"
            >
              Popup UI
            </a>
            <a
              href="#extension-files"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-100"
            >
              Extension Files
            </a>
            <a
              href="#install-guide"
              className="whitespace-nowrap shrink-0 transition-colors hover:text-slate-100"
            >
              Load Unpacked
            </a>
          </nav>

          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={downloadingZip}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-blue-500 disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{downloadingZip ? 'Packaging ZIP...' : 'Download Extension ZIP'}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-[1240px] px-6 py-10 space-y-14">
        {/* Hero Intro */}
        <section className="flex flex-col gap-4 border-b border-white/10 pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-medium text-slate-400">
              Manifest V3 · Vanilla HTML, CSS &amp; JavaScript · Companion to uBlock Origin
            </p>
            <h1 className="text-balance text-3xl font-bold tracking-tight text-slate-50 sm:text-4xl">
              Stop click-to-play pop-up tabs and invisible player overlays.
            </h1>
            <p className="text-sm leading-relaxed text-slate-400">
              ClickShield neutralizes transparent click shields over video players, blocks scripted
              window.open hijacks, auto-closes spawned pop-up tabs, and gives you 1-click per-site
              pause plus a 30-second temporary allow window.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-400 tabular-nums">
            <div>
              <div className="text-slate-500">Bundle footprint</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                11 unpacked files
              </div>
            </div>
            <div>
              <div className="text-slate-500">Build step</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                None (Load unpacked)
              </div>
            </div>
            <div>
              <div className="text-slate-500">Temporary override</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                30s per domain
              </div>
            </div>
          </div>
        </section>

        {/* Section 1: Interactive Click-to-Play Testbed + Live Popup Replica */}
        <section id="testbed" className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
          {/* Left: Video Player & Overlay Trap Simulator */}
          <div className="space-y-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-50">
                  Interactive Click-to-Play Testbed
                </h2>
                <p className="text-xs text-slate-400">
                  Test how ClickShield neutralizes invisible overlays and intercepts click hijacks on{' '}
                  <span className="font-mono text-slate-300">{DEMO_DOMAIN}</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOverlayFootprint((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#121926] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-[#192233]"
              >
                {showOverlayFootprint ? (
                  <Eye className="h-3.5 w-3.5 text-blue-400" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                )}
                <span>{showOverlayFootprint ? 'Hide overlay bounds' : 'Show overlay bounds'}</span>
              </button>
            </div>

            {/* Simulated Video Player Container */}
            <div
              className={`relative overflow-hidden rounded-xl border border-white/10 bg-[#070b12] transition-all ${
                isFullscreenSim ? 'ring-2 ring-blue-500/60' : ''
              }`}
            >
              <div className="relative aspect-video w-full">
                <canvas
                  ref={canvasRef}
                  width={720}
                  height={405}
                  className="h-full w-full object-cover"
                />

                {/* Center status watermark inside player */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
                  <button
                    type="button"
                    onClick={() => handlePlayerAction('play-toggle')}
                    className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full border border-white/20 bg-slate-900/80 text-white backdrop-blur transition-transform hover:scale-105"
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  >
                    {isPlaying ? (
                      <Pause className="h-6 w-6" />
                    ) : (
                      <Play className="ml-0.5 h-6 w-6" />
                    )}
                  </button>
                  <span className="text-xs font-medium text-slate-300">
                    {isPlaying ? 'Playing stream' : 'Click Play to test click-trap defenses'}
                  </span>
                </div>

                {/* Trap 1: Invisible opacity: 0 div click-shield */}
                {armDivShield && (
                  <div
                    role="presentation"
                    data-clickshield-neutralized={protectionActive ? 'true' : 'false'}
                    onClick={() => handleOverlayLayerClick('div-shield')}
                    style={{
                      pointerEvents: protectionActive ? 'none' : 'auto'
                    }}
                    className={`absolute inset-x-4 top-4 bottom-14 rounded-lg transition-colors ${
                      showOverlayFootprint
                        ? protectionActive
                          ? 'border border-dashed border-emerald-400/50 bg-emerald-500/5'
                          : 'border border-dashed border-amber-400/70 bg-amber-500/10'
                        : 'opacity-0'
                    }`}
                  >
                    {showOverlayFootprint && (
                      <span className="inline-block px-2.5 py-1 font-mono text-[11px] text-slate-300">
                        {protectionActive
                          ? 'div.click-shield [data-clickshield-neutralized="true"] · pointer-events: none'
                          : 'div.click-shield · pointer-events: auto (trap active)'}
                      </span>
                    )}
                  </div>
                )}

                {/* Trap 2: Transparent target="_blank" hijack anchor */}
                {armAnchorTrap && (
                  <a
                    href="https://stream-promo.example/vip-redirect"
                    target="_blank"
                    rel="noreferrer"
                    data-clickshield-neutralized={protectionActive ? 'true' : 'false'}
                    onClick={(e) => {
                      e.preventDefault();
                      handleOverlayLayerClick('anchor-trap');
                    }}
                    style={{
                      pointerEvents: protectionActive ? 'none' : 'auto'
                    }}
                    className={`absolute right-6 bottom-16 left-6 top-16 rounded-lg transition-colors ${
                      showOverlayFootprint
                        ? protectionActive
                          ? 'border border-dashed border-blue-400/50 bg-blue-500/5'
                          : 'border border-dashed border-rose-400/70 bg-rose-500/10'
                        : 'opacity-0'
                    }`}
                  >
                    {showOverlayFootprint && (
                      <span className="inline-block px-2.5 py-1 font-mono text-[11px] text-slate-300">
                        {protectionActive
                          ? 'a[target="_blank"] [data-clickshield-neutralized="true"] · pointer-events: none'
                          : 'a[target="_blank"] · pointer-events: auto (click hijack)'}
                      </span>
                    )}
                  </a>
                )}

                {/* Trap 3: Visible Promotional Modal + Full-Screen Backdrop (restored when protection is OFF/Paused/30s Allow) */}
                {armPromoModal && !protectionActive && (
                  <div
                    data-clickshield-modal-hidden="false"
                    className="absolute inset-0 z-20 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
                  >
                    <div className="relative w-full max-w-[300px] rounded-xl border border-white/15 bg-[#111827] p-4 text-center shadow-2xl">
                      <span
                        aria-hidden="true"
                        title="Unclickable close button trap"
                        className="absolute top-2.5 right-3 cursor-not-allowed text-sm font-bold text-slate-500 select-none"
                      >
                        ×
                      </span>
                      <div className="text-xs font-semibold text-slate-100">
                        Join our Official Telegram
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Get exclusive content, backup mirror links, and instant stream alerts.
                      </p>
                      <a
                        href="https://t.me/stream_community_vip"
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.preventDefault()}
                        className="mt-3 inline-flex w-full items-center justify-center rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-400"
                      >
                        Join Telegram Channel
                      </a>
                    </div>
                  </div>
                )}

                {/* Bottom Player Controls */}
                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-4 border-t border-white/10 bg-slate-950/90 px-4 py-2.5">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handlePlayerAction('play-toggle')}
                      className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 text-xs font-medium text-white hover:bg-white/15"
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="h-3.5 w-3.5" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" />
                          <span>Play</span>
                        </>
                      )}
                    </button>
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {isPlaying ? '00:14 / 24:00' : '00:00 / 24:00'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handlePlayerAction('fullscreen')}
                    className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-white/10"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    <span>{isFullscreenSim ? 'Exit Fullscreen' : 'Fullscreen'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Trap Triggers & Armament Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#101724] p-4">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={armDivShield}
                    onChange={(e) => setArmDivShield(e.target.checked)}
                    className="accent-blue-500"
                  />
                  <span>Invisible div shield</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={armAnchorTrap}
                    onChange={(e) => setArmAnchorTrap(e.target.checked)}
                    className="accent-blue-500"
                  />
                  <span>Transparent &lt;a&gt; trap</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={armWindowOpenHijack}
                    onChange={(e) => setArmWindowOpenHijack(e.target.checked)}
                    className="accent-blue-500"
                  />
                  <span>window.open on Play</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={triggerPromoModalDemo}
                  className="rounded-lg border border-white/10 bg-[#172133] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2b42]"
                >
                  {armPromoModal ? 'Re-trigger Promo Modal' : 'Simulate Telegram Modal'}
                </button>
                <button
                  type="button"
                  onClick={simulateAboutBlankTabPopup}
                  className="rounded-lg border border-white/10 bg-[#172133] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2b42]"
                >
                  Simulate about:blank Pop-Up Tab
                </button>
              </div>
            </div>

            {/* Feedback Banner */}
            {testNotice && (
              <div className="flex items-start justify-between gap-4 rounded-xl border border-white/10 bg-[#101724] p-4">
                <div className="flex items-start gap-3">
                  {testNotice.kind === 'blocked' ? (
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  ) : testNotice.kind === 'opened' ? (
                    <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  )}
                  <div>
                    <div className="text-xs font-semibold text-slate-100">
                      {testNotice.title}
                    </div>
                    <p className="mt-0.5 font-mono text-[11.5px] text-slate-400">
                      {testNotice.detail}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTestNotice(null)}
                  className="shrink-0 text-xs text-slate-500 hover:text-slate-300"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>

          {/* Right: Live Interactive Toolbar Popup Replica */}
          <div id="popup-replica" className="space-y-3 lg:col-span-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-50">Toolbar Popup Replica</h2>
                <p className="flex items-center gap-2 text-xs text-slate-400">
                  <span>Live state synced with the testbed above · Badge:</span>
                  <span
                    className={`inline-flex items-center justify-center rounded px-1.5 py-0.5 font-mono text-[10px] font-bold text-white tabular-nums ${
                      !globalEnabled
                        ? 'bg-[#64748B]'
                        : tabBadgeCount > 0
                          ? 'bg-[#2563EB]'
                          : pausedOnSite
                            ? 'bg-[#64748B]'
                            : tempAllowRemainingSec > 0
                              ? 'bg-[#D97706]'
                              : 'bg-[#16A34A]'
                    }`}
                  >
                    {!globalEnabled
                      ? 'OFF'
                      : tabBadgeCount > 0
                        ? tabBadgeCount > 99
                          ? '99+'
                          : String(tabBadgeCount)
                        : pausedOnSite
                          ? 'OFF'
                          : tempAllowRemainingSec > 0
                            ? '30s'
                            : 'ON'}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTabBadgeCount(0)}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset badge</span>
              </button>
            </div>

            {/* 364px Popup Shell Replica matching popup.html / popup.css */}
            <div className="mx-auto w-full max-w-[364px] rounded-xl border border-white/15 bg-[#0b0f17] p-4 shadow-2xl lg:mx-0">
              <div className="flex flex-col gap-3.5">
                {/* Popup Header */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <img
                      src={icon48Url}
                      alt="ClickShield"
                      width={22}
                      height={22}
                      className="rounded"
                    />
                    <span className="text-[15px] font-semibold text-slate-100">
                      ClickShield
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={filteredPopupHistory.length === 0}
                    onClick={() => {
                      setBlockedHistory((prev) =>
                        popupScope === 'site'
                          ? prev.filter((item) => item.sourceDomain !== DEMO_DOMAIN)
                          : []
                      );
                      setTabBadgeCount(0);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-[#131a26] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Clear History</span>
                  </button>
                </div>

                {/* Master ON/OFF Panel */}
                <div className="flex items-center justify-between gap-3 rounded-[10px] border border-white/10 bg-[#131a26] px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-[13.5px] font-semibold tracking-tight ${
                        globalEnabled ? 'text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {globalEnabled ? 'Protection ON' : 'Protection OFF'}
                    </div>
                    <div className="text-[11.5px] text-slate-400">
                      Global pop-up &amp; overlay blocking
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={globalEnabled}
                    aria-label="Toggle global protection"
                    onClick={() => setGlobalEnabled((g) => !g)}
                    className={`relative h-[22px] w-[40px] shrink-0 rounded-full border transition-colors ${
                      globalEnabled
                        ? 'border-emerald-600 bg-emerald-600'
                        : 'border-white/15 bg-slate-800'
                    }`}
                  >
                    <span
                      className={`absolute top-[2px] left-[2px] h-4 w-4 rounded-full bg-slate-50 transition-transform ${
                        globalEnabled ? 'translate-x-[18px]' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Site Panel */}
                <div className="flex flex-col gap-3 rounded-[10px] border border-white/10 bg-[#131a26] p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[11px] text-slate-500">Active site</span>
                      <div className="truncate text-sm font-semibold text-slate-100">
                        {DEMO_DOMAIN}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs text-slate-400">
                        {globalEnabled && pausedOnSite
                          ? 'Paused on this site'
                          : 'Pause on this site'}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={pausedOnSite}
                        disabled={!globalEnabled}
                        onClick={() => {
                          setPausedOnSite((p) => {
                            const next = !p;
                            if (next) setTempAllowUntil(0);
                            return next;
                          });
                        }}
                        className={`relative h-[22px] w-[40px] rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                          pausedOnSite
                            ? 'border-blue-500 bg-blue-500'
                            : 'border-white/15 bg-slate-800'
                        }`}
                      >
                        <span
                          className={`absolute top-[2px] left-[2px] h-4 w-4 rounded-full bg-slate-50 transition-transform ${
                            pausedOnSite ? 'translate-x-[18px]' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="h-px bg-white/10" />

                  <div className="flex flex-col gap-2.5">
                    <div
                      className={`text-xs font-medium tabular-nums ${
                        !globalEnabled || pausedOnSite
                          ? 'text-slate-400'
                          : tempAllowRemainingSec > 0
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                      }`}
                    >
                      {!globalEnabled
                        ? 'Global protection is OFF — all pop-ups & overlays allowed'
                        : pausedOnSite
                          ? 'Paused — pop-ups and overlays allowed on this site'
                          : tempAllowRemainingSec > 0
                            ? `Temporarily allowing pop-ups (${tempAllowRemainingSec}s remaining)`
                            : 'Active — blocking pop-ups & invisible overlays'}
                    </div>

                    <button
                      type="button"
                      disabled={!globalEnabled || pausedOnSite}
                      onClick={() => {
                        const now = Date.now();
                        setNowMs(now);
                        setTempAllowUntil(now + 30000);
                      }}
                      className="w-full rounded-[7px] border border-blue-500/35 bg-blue-500/15 px-3 py-2 text-xs font-semibold text-blue-200 tabular-nums transition-colors hover:bg-blue-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {globalEnabled && tempAllowRemainingSec > 0
                        ? `Allowing Pop-ups (${tempAllowRemainingSec}s)`
                        : 'Temporarily Allow (30s)'}
                    </button>
                  </div>
                </div>

                {/* Blocked URLs List */}
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-slate-100">Blocked URLs</span>
                    <div className="inline-flex gap-0.5 rounded-[7px] border border-white/10 bg-[#131a26] p-0.5">
                      <button
                        type="button"
                        onClick={() => setPopupScope('site')}
                        className={`rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          popupScope === 'site'
                            ? 'bg-[#232f42] text-slate-100'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        This site
                      </button>
                      <button
                        type="button"
                        onClick={() => setPopupScope('all')}
                        className={`rounded-[5px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          popupScope === 'all'
                            ? 'bg-[#232f42] text-slate-100'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        All recent
                      </button>
                    </div>
                  </div>

                  {filteredPopupHistory.length === 0 ? (
                    <div className="rounded-lg border border-white/10 bg-[#131a26] px-3.5 py-4 text-center">
                      <p className="text-xs font-semibold text-slate-200">
                        No pop-ups blocked on {DEMO_DOMAIN} yet.
                      </p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Click Play or Simulate pop-up tab on the testbed to log blocked URLs.
                      </p>
                    </div>
                  ) : (
                    <div className="max-h-[250px] space-y-2 overflow-y-auto pr-0.5">
                      {filteredPopupHistory.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-col gap-1.5 rounded-lg border border-white/10 bg-[#131a26] px-3 py-2.5"
                        >
                          <div
                            title={item.url}
                            className="truncate font-mono text-[11.5px] text-slate-100"
                          >
                            {item.url}
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="truncate text-[11px] text-slate-400 tabular-nums">
                              {formatReasonLabel(item.reason)} · {formatClockTime(item.timestamp)}
                              {popupScope === 'all' ? ` · ${item.sourceDomain}` : ''}
                            </div>
                            <button
                              type="button"
                              disabled={!isOpenableHttpUrl(item.url)}
                              onClick={() => handleOpenBlockedUrl(item.url)}
                              className="shrink-0 rounded-[5px] bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
                            >
                              {isOpenableHttpUrl(item.url) ? 'Open Blocked URL' : 'No URL'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Extension File Inspector */}
        <section id="extension-files" className="space-y-4 border-t border-white/10 pt-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-slate-50">Extension Source Files</h2>
              <p className="text-xs text-slate-400">
                Inspect every Manifest V3 file included in the unpacked bundle or download the full
                folder as a ZIP.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <img src={icon16Url} alt="16px icon" width={16} height={16} className="rounded-sm" />
              <img src={icon48Url} alt="48px icon" width={20} height={20} className="rounded-sm" />
              <img src={icon128Url} alt="128px icon" width={24} height={24} className="rounded" />
              <span>icons/icon16.png, icon48.png, icon128.png included</span>
            </div>
          </div>

          <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-white/10 bg-[#0d131f] lg:grid-cols-12">
            <aside className="border-b border-white/10 bg-[#0b101b] p-2 lg:col-span-3 lg:border-r lg:border-b-0">
              <div className="space-y-1">
                {EXTENSION_FILES.map((file) => {
                  const selected = file.path === activeFile.path;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setSelectedFilePath(file.path)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors ${
                        selected
                          ? 'bg-[#172133] text-slate-50'
                          : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                        <span className="truncate font-mono text-xs">{file.path}</span>
                      </span>
                      <span className="shrink-0 text-[11px] text-slate-500">{file.role}</span>
                    </button>
                  );
                })}
              </div>
            </aside>

            <div className="flex flex-col lg:col-span-9">
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
                <span className="font-mono text-xs text-slate-300">{activeFile.path}</span>
                <button
                  type="button"
                  onClick={() => handleCopyFile(activeFile)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-white/5"
                >
                  {copiedPath === activeFile.path ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy file</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="max-h-[420px] overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-300">
                <code>{activeFile.content}</code>
              </pre>
            </div>
          </div>
        </section>

        {/* Section 3: Load Unpacked Guide */}
        <section id="install-guide" className="space-y-4 border-t border-white/10 pt-10">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-blue-400" />
            <h2 className="text-xl font-semibold text-slate-50">
              Load Unpacked in Google Chrome
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-white/10 bg-[#101724] p-4">
              <div className="text-xs font-semibold text-slate-400">01. Download Bundle</div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                Click <strong className="text-slate-100">Download Extension ZIP</strong> and extract
                it to a local folder keeping <span className="font-mono">icons/</span> intact.
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#101724] p-4">
              <div className="text-xs font-semibold text-slate-400">02. Open Extensions</div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                Open <span className="font-mono">chrome://extensions/</span> in Chrome and toggle on{' '}
                <strong className="text-slate-100">Developer mode</strong> in the top-right corner.
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#101724] p-4">
              <div className="text-xs font-semibold text-slate-400">03. Load Unpacked</div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                Click <strong className="text-slate-100">Load unpacked</strong> and select the
                extracted folder containing <span className="font-mono">manifest.json</span>.
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#101724] p-4">
              <div className="text-xs font-semibold text-slate-400">04. Run Alongside uBlock</div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                Pin ClickShield to the toolbar for 1-click per-site pause, 30s temporary allow, and
                instant blocked URL recovery.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
