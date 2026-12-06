/**
 * SleepEasy photo bar: a row under the listing's photo gallery that estimates
 * the floor area of the photo currently shown. Each photo is estimated on its
 * own; the room label only organizes photos in the side panel.
 *
 * The estimate itself runs in the side panel (an extension page with WebGPU),
 * or in the optional local backend; see background/service-worker.js.
 */
(function () {
  'use strict';

  const { escapeHtml, isListingPage, onNavigate, mount, createPanel } = window.SleepEasy;

  // Listing photos are served from Zillow's image CDN.
  const PHOTO_HOST = 'photos.zillowstatic.com';

  // What an estimate covers: the floor completed out to the walls, or only the floor the photo shows.
  const BASIS_LABELS = { room: 'whole room', 'room-low': 'whole room, low confidence', visible: 'visible floor only' };

  const CSS = `
    :host { margin: 12px 0 4px; flex: 1 1 100%; min-width: 0; }
    .panel { border-top: 0; padding: 10px 0 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
    .which { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
    .photo { font-weight: 600; white-space: nowrap; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
    .label { width: 150px; }
    .result { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .result strong { font-size: 16px; font-weight: 600; }
    .result .basis { font-size: 12px; color: #62646a; }
    .status { flex-basis: 100%; font-size: 12px; }
    .status:empty { display: none; }
    @container (max-width: 520px) {
      .actions { margin-left: 0; width: 100%; }
      .label { flex: 1 1 120px; width: auto; }
    }
  `;

  let panel = null;
  let unmount = null;
  let observer = null;
  let listingId = null;
  let annotations = [];          // photo records for this listing, from the service worker
  let current = null;            // { url, position, total }
  const pending = new Map();     // photoUrl -> time the estimate was requested
  let notice = '';
  let navToken = 0;
  let renderedUrl = null;
  let renderSkipped = false;

  // StreetEasy has two listing galleries: a full-width fading carousel above the
  // details ("premium-carousel") and an older one inside the left column
  // ("media-carousel-component"). Later carousels on the page (e.g. property
  // history) hold older photos, so take the first match.
  function heroCarousel() {
    return document.querySelector('[data-testid="premium-carousel"], [data-testid="media-carousel-component"]');
  }

  // The full-width carousel sits in its own wrapper above the details grid; the
  // row goes right after that wrapper. The older carousel sits in a hero cell at
  // the top of the left column; the row goes at the end of that cell. (With the
  // full-width carousel that cell is empty and overlaps the title, so it is not used.)
  function findAnchor() {
    const carousel = heroCarousel();
    if (!carousel) return null;
    if (carousel.matches('[data-testid="premium-carousel"]')) return carousel.parentElement;
    return document.querySelector('[class*="heroCarouselContainer"]') || carousel.closest('section') || carousel.parentElement;
  }

  function place(anchor, host) {
    if (/heroCarouselContainer/.test(anchor.className)) anchor.append(host);
    else anchor.insertAdjacentElement('afterend', host);
  }

  function normalizePhotoUrl(src) {
    try {
      const u = new URL(src);
      if (u.hostname !== PHOTO_HOST) return null;
      u.search = '';
      u.hash = '';
      return u.toString();
    } catch {
      return null;
    }
  }

  /** The gallery photo currently in view: the marked active slide, else the most visible one. */
  function currentPhoto() {
    const carousel = heroCarousel();
    if (!carousel) return null;
    const imgs = [...carousel.querySelectorAll('img')].filter(img => normalizePhotoUrl(img.currentSrc || img.src));
    if (!imgs.length) return null;

    let img = carousel.querySelector('[data-testid="active-slide"] img, .swiper-slide-active img');
    if (!img || !imgs.includes(img)) {
      const box = carousel.getBoundingClientRect();
      let best = -1;
      for (const candidate of imgs) {
        const r = candidate.getBoundingClientRect();
        const visible = Math.max(0, Math.min(r.right, box.right) - Math.max(r.left, box.left));
        if (visible > best) { best = visible; img = candidate; }
      }
    }
    const altNumber = (el) => parseInt((el.getAttribute('alt') || '').match(/(\d+)/)?.[1], 10) || null;
    const total = Math.max(imgs.length, ...imgs.map(i => altNumber(i) || 0));
    return { url: normalizePhotoUrl(img.currentSrc || img.src), position: altNumber(img) || imgs.indexOf(img) + 1, total };
  }

  function listingIdFromPath() {
    const m = location.pathname.match(/^\/(building|rental|sale)\/(.+?)\/?$/);
    return m ? `${m[1]}:${m[2].replace(/\//g, ':')}` : null;
  }

  function listingAddress() {
    const h1 = document.querySelector('[data-testid="address"], main h1');
    const text = h1?.textContent.trim().replace(/\s+/g, ' ');
    return text || document.title.split(/\s+\|\s+/)[0] || null;
  }

  function send(message) {
    return chrome.runtime.sendMessage(message).catch(err => ({ success: false, error: err?.message || String(err) }));
  }

  function render() {
    if (!panel || !current) return;
    // Don't replace the label field while someone is typing in it.
    const typing = panel.root.activeElement?.classList.contains('label');
    if (typing && renderedUrl === current.url) { renderSkipped = true; return; }
    renderedUrl = current.url;
    renderSkipped = false;
    const ann = annotations.find(a => a.photoUrl === current.url) || null;
    const isPending = pending.has(current.url);
    const labels = [...new Set(annotations.map(a => a.label).filter(Boolean))].sort();
    const estimated = annotations.filter(a => a.sqft != null).length;

    let result;
    if (isPending) {
      result = '<span class="result muted"><span class="spinner"></span> Estimating…</span>';
    } else if (ann?.sqft != null) {
      const basis = BASIS_LABELS[ann.basis];
      result = `<span class="result"><strong>${ann.sqft.toLocaleString('en-US')}</strong> sq ft${basis ? ` <span class="basis">${escapeHtml(basis)}</span>` : ''}</span>
        <button class="btn estimate" type="button">Re-estimate</button>`;
    } else {
      result = '<button class="btn estimate" type="button">Estimate floor area</button>';
    }

    let status = notice;
    if (!status && !isPending && ann?.error) status = `<span class="error">${escapeHtml(ann.error)}</span>`;
    if (!status && estimated) {
      status = `<span class="muted">${estimated} photo${estimated === 1 ? '' : 's'} estimated on this listing. </span><button class="linkish open-panel" type="button">Show all</button>`;
    }

    panel.mountEl.innerHTML = `
      <section class="panel" aria-label="Room size from photos">
        <div class="which">
          <span class="eyebrow">Room size</span>
          <span class="photo">Photo ${current.position} of ${current.total}</span>
        </div>
        <div class="actions">
          <input class="label" type="text" list="se-labels" placeholder="Room label (optional)" aria-label="Room label"
                 value="${escapeHtml(ann?.label || '')}" autocomplete="off" />
          <datalist id="se-labels">${labels.map(l => `<option value="${escapeHtml(l)}"></option>`).join('')}</datalist>
          ${result}
        </div>
        <p class="status" role="status">${status}</p>
      </section>`;

    const photo = current;
    panel.root.querySelector('.estimate')?.addEventListener('click', () => estimate(photo));
    panel.root.querySelector('.open-panel')?.addEventListener('click', () => send({ type: 'OPEN_SIDE_PANEL' }));
    const input = panel.root.querySelector('.label');
    input.addEventListener('change', () => saveLabel(photo, input.value));
    input.addEventListener('blur', () => { if (renderSkipped) setTimeout(render, 0); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  }

  function photoMessage(photo, extra = {}) {
    return { listingId, listingUrl: location.origin + location.pathname, address: listingAddress(),
      photoUrl: photo.url, position: photo.position, ...extra };
  }

  async function estimate(photo) {
    pending.set(photo.url, Date.now());
    notice = '';
    render();
    const res = await send({ type: 'ANALYZE_PHOTO', ...photoMessage(photo) });
    if (!res?.success) {
      pending.delete(photo.url);
      notice = `<span class="error">${escapeHtml(res?.error || 'Estimate failed.')}</span>`;
      render();
    } else if (res.deferred) {
      notice = '<span class="muted">Running in the SleepEasy side panel. The first run downloads the models (about 156 MB) from Hugging Face.</span>';
      render();
    }
  }

  async function saveLabel(photo, label) {
    const ann = annotations.find(a => a.photoUrl === photo.url);
    const res = ann
      ? await send({ type: 'LABEL_PHOTO', listingId, photoId: ann.photoId, label })
      : await send({ type: 'SAVE_PHOTO', ...photoMessage(photo, { label }) });
    if (!res?.success) {
      notice = `<span class="error">${escapeHtml(res?.error || 'Could not save the label.')}</span>`;
      render();
    }
  }

  function applyAnnotations(next) {
    annotations = next || [];
    for (const [url, requestedAt] of pending) {
      const ann = annotations.find(a => a.photoUrl === url);
      const done = Math.max(ann?.analyzedAt || 0, ann?.errorAt || 0);
      if (done >= requestedAt) {
        pending.delete(url);
        notice = '';
      }
    }
    render();
  }

  function onCarouselChange() {
    const next = currentPhoto();
    if (!next || (current && next.url === current.url && next.total === current.total)) return;
    current = next;
    if (!pending.size) notice = '';
    render();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.target !== 'content') return;
    if (msg.type === 'GET_LISTING_CONTEXT') {
      sendResponse(listingId ? { listingId, address: listingAddress(), listingUrl: location.origin + location.pathname } : null);
    } else if (msg.type === 'UPDATE_ANNOTATIONS' && msg.listingId === listingId) {
      applyAnnotations(msg.annotations);
    }
  });

  async function start() {
    if (!isListingPage()) return;
    listingId = listingIdFromPath();
    panel = createPanel('sleepeasy-photos', CSS);
    unmount = mount(panel.host, findAnchor, place);

    let timer = null;
    observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(onCarouselChange, 150);
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'src', 'data-testid'] });
    onCarouselChange();

    const res = await send({ type: 'GET_ANNOTATIONS', listingId });
    if (res?.success) applyAnnotations(res.annotations);
  }

  function stop() {
    observer?.disconnect();
    observer = null;
    unmount?.();
    unmount = null;
    panel = null;
    current = null;
    annotations = [];
    pending.clear();
    notice = '';
  }

  onNavigate(() => {
    stop();
    const token = ++navToken;
    // Let the new route's content commit before reading it.
    setTimeout(() => { if (token === navToken) start(); }, 300);
  });
  start();
})();
