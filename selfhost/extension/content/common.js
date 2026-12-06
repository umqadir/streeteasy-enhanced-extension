/**
 * SleepEasy content-script helpers shared by the crime panel and the photo bar:
 * SPA navigation events, panels that live in a Shadow DOM and stay attached
 * when StreetEasy re-renders, and the stylesheet both panels use.
 */
(function () {
  'use strict';

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isListingPage() {
    // /media_gallery is the full-screen photo grid, not a listing page.
    return /^\/(building|rental|sale)\//.test(location.pathname) && !/\/media_gallery\/?$/.test(location.pathname);
  }

  // ── SPA navigation ──
  // navigation-hook.js (page world) re-dispatches pushState/replaceState as
  // __sleepEasyNav; popstate covers back/forward.
  const navListeners = [];
  let lastPath = location.pathname;
  function checkNavigation() {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    for (const fn of navListeners) fn();
  }
  window.addEventListener('popstate', checkNavigation);
  window.addEventListener('__sleepEasyNav', checkNavigation);

  // ── Placement ──
  // Walk up from an anchor until the parent lays children out as a normal
  // vertical flow, so a full-width block inserted after it can't land in a
  // flex row or grid cell and squeeze or cover its neighbours.
  function blockFlowAncestor(el) {
    let node = el;
    while (node.parentElement && node.parentElement !== document.body) {
      const cs = getComputedStyle(node.parentElement);
      const rowFlex = cs.display.includes('flex') && !cs.flexDirection.startsWith('column');
      const gridCols = cs.display.includes('grid') && cs.gridTemplateColumns.trim().split(/\s+/).length > 1;
      if (!rowFlex && !gridCols && !cs.display.startsWith('inline')) break;
      node = node.parentElement;
    }
    return node;
  }

  // ── Mounted panels ──
  // React can replace any ancestor of an injected node. One observer puts a
  // detached panel back (same element, same state) once its anchor exists.
  const mounts = new Set();
  let observer = null;
  let scheduled = false;

  function reattach() {
    scheduled = false;
    for (const m of mounts) {
      if (m.host.isConnected) continue;
      const anchor = m.findAnchor();
      if (!anchor) continue;
      if (m.place) m.place(anchor, m.host);
      else blockFlowAncestor(anchor).insertAdjacentElement('afterend', m.host);
      m.anchor = anchor;
      setFont(m);
    }
    fitEdges();
  }

  // The shadow root doesn't inherit page styles; use the page's body-text font.
  function setFont(m) {
    m.host.style.setProperty('--se-font', pageFont(m.anchor));
  }

  // The page's stylesheets can still be loading when the panels first mount;
  // read the font and edges again once they have.
  if (document.readyState !== 'complete') {
    window.addEventListener('load', () => {
      for (const m of mounts) if (m.anchor) setFont(m);
      fitEdges();
    }, { once: true });
  }

  // StreetEasy sets its content font on text elements, not on containers, so
  // read it from the first visible text inside the anchor. Form controls are
  // skipped: they use the browser's own font unless styled.
  function textFont(anchor) {
    const walker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.textContent.trim() || el.closest('button, select, textarea, option')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2 && el.checkVisibility({ visibilityProperty: true })) return getComputedStyle(el).fontFamily;
    }
    return getComputedStyle(anchor).fontFamily;
  }

  // StreetEasy's design system names its body-text font in --ds-font (its
  // --ds-primary-font is the heading face). Fall back to the anchor's text.
  function pageFont(anchor) {
    const ds = getComputedStyle(document.documentElement).getPropertyValue('--ds-font').trim();
    const fallback = textFont(anchor);
    return ds ? `${ds}, ${fallback}` : fallback;
  }

  // Some anchors are full-bleed (the full-width gallery, narrow layouts); give a
  // panel that spans the whole viewport the same side margins as the listing's title.
  function fitEdges() {
    const title = document.querySelector('main h1')?.getBoundingClientRect();
    const maxInset = Math.round(document.documentElement.clientWidth / 4);
    const inset = title && title.width > 0 ? Math.min(maxInset, Math.max(0, Math.round(title.left))) : 16;
    for (const { host } of mounts) {
      if (!host.isConnected) continue;
      const r = host.getBoundingClientRect();
      const edge = r.left <= 1 && r.right >= document.documentElement.clientWidth - 1;
      host.style.setProperty('--se-edge', edge ? `${inset || 16}px` : '0px');
    }
  }
  window.addEventListener('resize', () => requestAnimationFrame(fitEdges));

  /** place(anchor, host), if given, inserts the host; by default it goes after the anchor's block. */
  function mount(host, findAnchor, place) {
    const m = { host, findAnchor, place };
    mounts.add(m);
    if (!observer) {
      observer = new MutationObserver(() => {
        if (scheduled || ![...mounts].some(x => !x.host.isConnected)) return;
        scheduled = true;
        setTimeout(reattach, 50);
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    reattach();
    return () => {
      mounts.delete(m);
      host.remove();
    };
  }

  // ── Panel host + shared styles ──
  const BASE_CSS = `
    :host {
      all: initial;
      display: block;
      container-type: inline-size;
      font-family: var(--se-font, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif);
      font-size: 14px;
      line-height: 1.45;
      color: #1a1f2c;
      -webkit-font-smoothing: antialiased;
    }
    *, *::before, *::after { box-sizing: border-box; }
    h2, h3, p { margin: 0; }
    .panel { border-top: 1px solid #e3e3e3; border-bottom: 1px solid #e3e3e3; padding: 14px 0; margin-inline: var(--se-edge, 0px); }
    .eyebrow { font-size: 12px; font-weight: 700; color: #62646a; }
    .muted { color: #62646a; }
    .small { font-size: 12px; }
    .error { color: #a3261b; }
    button, select, input { font: inherit; color: inherit; margin: 0; }
    .btn {
      appearance: none; border: 1px solid #bdbdbd; border-radius: 4px; background: #fff;
      padding: 6px 12px; font-weight: 600; line-height: 1.2; cursor: pointer; white-space: nowrap;
    }
    .btn:hover { border-color: #6a6a6a; }
    .btn:disabled { cursor: default; color: #8a8a8a; border-color: #e3e3e3; }
    .linkish { appearance: none; border: 0; background: none; padding: 0; color: #1a1f2c; text-decoration: underline; cursor: pointer; }
    select, input[type="text"] {
      border: 1px solid #bdbdbd; border-radius: 4px; background-color: #fff; padding: 5px 9px; max-width: 100%;
    }
    select {
      appearance: none; padding-right: 26px; cursor: pointer;
      background: #fff url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%236a6a6a' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E") no-repeat right 9px center;
    }
    .btn:focus-visible, .linkish:focus-visible, select:focus-visible, input:focus-visible, summary:focus-visible {
      outline: 2px solid #1a1f2c; outline-offset: 2px;
    }
    .skeleton { border-radius: 3px; background: #eeeeee; animation: se-pulse 1.4s ease-in-out infinite; }
    .spinner {
      display: inline-block; width: 12px; height: 12px; border-radius: 50%; vertical-align: -1px;
      border: 2px solid #d6d6d6; border-top-color: #4a4a4a; animation: se-spin 0.7s linear infinite;
    }
    @keyframes se-pulse { 50% { opacity: 0.5; } }
    @keyframes se-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .skeleton, .spinner { animation: none; } }
  `;

  /** A custom-element host with an open shadow root holding the base + panel CSS. */
  function createPanel(tagName, css) {
    const host = document.createElement(tagName);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${BASE_CSS}${css}</style><div class="mount"></div>`;
    return { host, root, mountEl: root.querySelector('.mount') };
  }

  window.SleepEasy = { escapeHtml, isListingPage, onNavigate: fn => navListeners.push(fn), mount, createPanel };
})();
