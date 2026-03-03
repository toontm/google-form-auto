// ==UserScript==
// @name         Facebook Google Form Watcher
// @namespace    http://tampermonkey.net/
// @version      1.2
// @description  Auto-refresh Facebook page until a new Google Form link appears, then open it
// @match        https://www.facebook.com/*
// @match        https://m.facebook.com/*
// @grant        GM_openInTab
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  // ============================================================
  // CONFIG
  // ============================================================
  const REFRESH_INTERVAL = 3000; // ms between refreshes
  const SCAN_DELAY = 2000;       // ms to wait after load before scanning (let FB render)

  // Domains that are part of Facebook itself — ignore these
  const FB_INTERNAL = [
    'facebook.com',
    'fb.com',
    'fbcdn.net',
    'fbsbx.com',
    'instagram.com',
    'messenger.com',
    'whatsapp.com',
    'meta.com',
    'oculus.com',
  ];

  // Storage key for seen links
  const STORAGE_KEY = 'fb_form_watcher_seen';
  const ACTIVE_KEY = 'fb_form_watcher_active';

  // ============================================================
  // STATE
  // ============================================================

  function getSeenLinks() {
    try {
      const raw = GM_getValue(STORAGE_KEY, '[]');
      return new Set(JSON.parse(raw));
    } catch {
      return new Set();
    }
  }

  function saveSeenLinks(set) {
    GM_setValue(STORAGE_KEY, JSON.stringify([...set]));
  }

  function isWatcherActive() {
    return GM_getValue(ACTIVE_KEY, false);
  }

  function setWatcherActive(active) {
    GM_setValue(ACTIVE_KEY, active);
  }

  // ============================================================
  // LINK EXTRACTION
  // ============================================================

  function isFacebookInternal(href) {
    try {
      const hostname = new URL(href).hostname.toLowerCase();
      return FB_INTERNAL.some((d) => hostname === d || hostname.endsWith('.' + d));
    } catch {
      return true; // malformed URL, skip it
    }
  }

  function unwrapFacebookRedirect(href) {
    // Facebook wraps external links through l.facebook.com/l.php?u=...
    // Also handles other Facebook redirect patterns
    try {
      const url = new URL(href);
      const h = url.hostname.toLowerCase();
      if (h === 'l.facebook.com' || h === 'lm.facebook.com'
        || h === 'l.messenger.com' || h === 'away.vk.com') {
        const target = url.searchParams.get('u') || url.searchParams.get('url');
        if (target) return decodeURIComponent(target);
      }
    } catch { /* ignore */ }
    return href;
  }

  function isGoogleFormUrl(href) {
    try {
      const url = new URL(href);
      const h = url.hostname.toLowerCase();
      return h === 'forms.gle'
        || (h.includes('docs.google.com') && url.pathname.includes('/forms/'));
    } catch {
      return false;
    }
  }

  // Resolve a shortened URL by following redirects via HEAD request
  function resolveUrl(href) {
    return new Promise((resolve) => {
      GM_xmlhttpRequest({
        method: 'HEAD',
        url: href,
        anonymous: true,
        timeout: 5000,
        onload: (res) => {
          // GM_xmlhttpRequest follows redirects; finalUrl is the resolved URL
          resolve(res.finalUrl || href);
        },
        onerror: () => resolve(href),
        ontimeout: () => resolve(href),
      });
    });
  }

  // Strip tracking params that Facebook changes on every page load
  function normalizeUrl(href) {
    try {
      const url = new URL(href);
      url.hash = '';
      ['fbclid', 'fb_action_ids', 'fb_action_types', 'fb_source', 'fb_ref',
       'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
       'ref', 'ref_src', 'ref_url', '__tn__', '__cft__',
       'aem', '__xts__', 'hrc', 'eav',
      ].forEach((p) => url.searchParams.delete(p));
      // Also strip params starting with _aem or __cft
      for (const key of [...url.searchParams.keys()]) {
        if (key.startsWith('__') || key.startsWith('_aem')) {
          url.searchParams.delete(key);
        }
      }
      return url.href;
    } catch {
      return href;
    }
  }

  function collectLinksFrom(root, links) {
    root.querySelectorAll('a[href]').forEach((a) => {
      let href = a.href;
      if (!href || href.startsWith('javascript:') || href === '#') return;
      href = unwrapFacebookRedirect(href);
      if (isFacebookInternal(href)) return;
      links.add(normalizeUrl(href));
    });

    root.querySelectorAll('[data-lynx-uri]').forEach((el) => {
      let href = el.getAttribute('data-lynx-uri');
      if (!href) return;
      href = unwrapFacebookRedirect(href);
      if (isFacebookInternal(href)) return;
      links.add(normalizeUrl(href));
    });
  }

  // Patterns to find Google Form URLs in raw text/HTML
  const FORM_TEXT_PATTERNS = [
    /https?:\/\/forms\.gle\/[A-Za-z0-9_-]+/g,
    /https?:\/\/docs\.google\.com\/forms\/d\/e?\/[A-Za-z0-9_-]+\/viewform[^\s"'<]*/g,
  ];

  function extractExternalLinks() {
    const links = new Set();

    // 1) Scan <a> tags and data-lynx-uri attributes
    collectLinksFrom(document, links);

    // 2) Fallback: scan raw page text for Google Form URLs directly
    //    This catches links even if Facebook doesn't render them as <a> tags
    const pageText = document.body.innerText || '';
    const pageHtml = document.body.innerHTML || '';
    for (const pattern of FORM_TEXT_PATTERNS) {
      for (const source of [pageText, pageHtml]) {
        const matches = source.match(pattern);
        if (matches) {
          matches.forEach((m) => links.add(normalizeUrl(m)));
        }
      }
    }

    console.log(`[FormWatcher] Found ${links.size} external link(s): ${[...links].join(', ') || '(none)'}`);
    return links;
  }

  // ============================================================
  // CORE LOGIC
  // ============================================================

  async function scanAndAct() {
    const seen = getSeenLinks();
    const found = extractExternalLinks();

    // Filter to only new links
    const newLinks = [];
    for (const link of found) {
      if (!seen.has(link)) {
        newLinks.push(link);
      }
    }

    if (newLinks.length === 0) {
      // Mark current links as seen so they don't trigger on next refresh
      for (const link of found) seen.add(link);
      saveSeenLinks(seen);
      return false;
    }

    console.log(`[FormWatcher] Found ${newLinks.length} new link(s), checking...`);
    showStatus(`Found ${newLinks.length} new link(s), checking if Google Form...`, '#2196f3');

    // Check each new link: direct match or resolve shortened URL
    for (const link of newLinks) {
      let formUrl = null;

      if (isGoogleFormUrl(link)) {
        // Direct Google Form link
        formUrl = link;
      } else {
        // Could be a shortener — resolve via HEAD request
        console.log(`[FormWatcher] Resolving: ${link}`);
        const resolved = await resolveUrl(link);
        console.log(`[FormWatcher] Resolved to: ${resolved}`);
        if (isGoogleFormUrl(resolved)) {
          formUrl = resolved;
        }
      }

      if (formUrl) {
        // Mark all found links as seen
        for (const l of found) seen.add(l);
        saveSeenLinks(seen);

        // Stop watching
        setWatcherActive(false);

        showStatus(`Google Form found! Opening...`, '#4caf50');
        console.log(`[FormWatcher] Google Form found: ${formUrl}`);

        GM_openInTab(formUrl, { active: true });
        return true;
      }
    }

    // No form links found — mark all as seen
    for (const link of found) seen.add(link);
    saveSeenLinks(seen);

    console.log(`[FormWatcher] New links checked — none are Google Forms`);
    return false;
  }

  function scheduleRefresh() {
    showStatus(`No new link found. Refreshing in ${REFRESH_INTERVAL / 1000}s...`, '#ff9800');
    console.log(`[FormWatcher] No new external link. Refreshing in ${REFRESH_INTERVAL / 1000}s...`);
    setTimeout(() => {
      location.reload();
    }, REFRESH_INTERVAL);
  }

  // ============================================================
  // UI
  // ============================================================

  function showStatus(msg, color) {
    // Remove old status if exists
    const old = document.getElementById('form-watcher-status');
    if (old) old.remove();

    const el = document.createElement('div');
    el.id = 'form-watcher-status';
    el.textContent = msg;
    el.style.cssText = `
      position: fixed; top: 10px; left: 50%; transform: translateX(-50%);
      z-index: 99999; background: ${color}; color: white;
      padding: 8px 20px; border-radius: 20px; font-size: 13px;
      font-family: sans-serif; box-shadow: 0 2px 8px rgba(0,0,0,0.3);
      pointer-events: none;
    `;
    document.body.appendChild(el);
  }

  function addControlPanel() {
    const panel = document.createElement('div');
    panel.id = 'form-watcher-panel';
    panel.style.cssText = `
      position: fixed; bottom: 20px; left: 20px; z-index: 99999;
      display: flex; gap: 8px; font-family: sans-serif;
    `;

    const active = isWatcherActive();

    // Toggle button
    const toggleBtn = document.createElement('div');
    toggleBtn.textContent = active ? '⏸ Stop Watching' : '▶ Start Watching';
    toggleBtn.style.cssText = `
      background: ${active ? '#f44336' : '#4caf50'}; color: white;
      padding: 10px 18px; border-radius: 24px; cursor: pointer;
      font-size: 14px; box-shadow: 0 2px 8px rgba(0,0,0,0.3);
      transition: background 0.2s; user-select: none;
    `;
    toggleBtn.addEventListener('click', () => {
      if (isWatcherActive()) {
        setWatcherActive(false);
        toggleBtn.textContent = '▶ Start Watching';
        toggleBtn.style.background = '#4caf50';
        showStatus('Watcher stopped', '#757575');
      } else {
        setWatcherActive(true);
        toggleBtn.textContent = '⏸ Stop Watching';
        toggleBtn.style.background = '#f44336';
        // Start scanning
        setTimeout(async () => {
          if (!(await scanAndAct())) {
            scheduleRefresh();
          }
        }, 500);
      }
    });

    // Clear seen links button
    const clearBtn = document.createElement('div');
    clearBtn.textContent = '🗑 Clear Seen';
    clearBtn.style.cssText = `
      background: #757575; color: white;
      padding: 10px 18px; border-radius: 24px; cursor: pointer;
      font-size: 14px; box-shadow: 0 2px 8px rgba(0,0,0,0.3);
      transition: background 0.2s; user-select: none;
    `;
    clearBtn.addEventListener('click', () => {
      saveSeenLinks(new Set());
      showStatus('Seen links cleared!', '#2196f3');
    });

    panel.appendChild(toggleBtn);
    panel.appendChild(clearBtn);
    document.body.appendChild(panel);
  }

  // ============================================================
  // INIT
  // ============================================================

  function init() {
    addControlPanel();

    if (!isWatcherActive()) {
      console.log('[FormWatcher] Watcher is inactive. Click "Start Watching" to begin.');
      return;
    }

    showStatus('Scanning for new links...', '#2196f3');
    console.log('[FormWatcher] Scanning page for new external links...');

    // Wait for Facebook to finish rendering, then scan
    setTimeout(async () => {
      if (!(await scanAndAct())) {
        scheduleRefresh();
      }
    }, SCAN_DELAY);
  }

  // Wait for page to be ready
  if (document.readyState === 'complete') {
    init();
  } else {
    window.addEventListener('load', init);
  }
})();
