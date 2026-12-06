/**
 * SleepEasy side panel: the list of estimated photos per listing, settings,
 * and the in-browser estimator (MoGe-2 + SegFormer via onnxruntime-web).
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const listingsEl = $('listings');
  const noticeEl = $('notice');

  let summaries = [];                 // listings with counts, newest first
  const photosByListing = new Map();  // listingId -> photos
  const openIds = new Set();
  const running = new Map();          // photoId -> progress text
  let activeListingId = null;
  let windowId = null;
  let noticeTimer = null;

  const send = (message) => chrome.runtime.sendMessage(message).catch(err => ({ success: false, error: err?.message || String(err) }));

  // What an estimate covers (see lib/sqft/pipeline.js).
  const BASIS_LABELS = { room: 'whole room', 'room-low': 'whole room, low confidence', visible: 'visible floor only' };

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function showNotice(text) {
    clearTimeout(noticeTimer);
    noticeEl.textContent = text;
    noticeEl.hidden = false;
    noticeTimer = setTimeout(() => { noticeEl.hidden = true; }, 8000);
  }

  // ── Data ──

  async function activeListingContext() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return null;
    try {
      const ctx = await chrome.tabs.sendMessage(tab.id, { type: 'GET_LISTING_CONTEXT', target: 'content' });
      return ctx?.listingId ? ctx : null;
    } catch {
      return null; // not a StreetEasy listing tab
    }
  }

  async function refresh({ openActive = false } = {}) {
    const ctx = await activeListingContext();
    activeListingId = ctx?.listingId || null;
    const res = await send({ type: 'GET_HISTORY' });
    summaries = res?.success ? res.history : [];
    if (activeListingId && !summaries.some(l => l.id === activeListingId)) {
      summaries.unshift({ id: activeListingId, url: ctx.listingUrl, address: ctx.address, photoCount: 0, analyzedPhotoCount: 0 });
    }
    if (openActive && (activeListingId || summaries[0])) openIds.add(activeListingId || summaries[0].id);
    await Promise.all([...openIds].map(loadPhotos));
    render();
  }

  async function loadPhotos(listingId) {
    const res = await send({ type: 'GET_LISTING_STATE', listingId });
    photosByListing.set(listingId, res?.success ? res.photos : []);
  }

  // ── Rendering ──

  function render() {
    if (!summaries.length) {
      listingsEl.innerHTML = `<div class="empty"><strong>No photos yet</strong>Open a StreetEasy listing and use “Estimate floor area” under the photos.</div>`;
      return;
    }
    listingsEl.innerHTML = summaries.map(renderListing).join('');
  }

  function renderListing(listing) {
    const photos = photosByListing.get(listing.id);
    const sub = [];
    if (listing.photoCount) sub.push(`${listing.photoCount} photo${listing.photoCount === 1 ? '' : 's'}`);
    if (listing.analyzedPhotoCount) sub.push(`${listing.analyzedPhotoCount} estimated`);
    if (listing.id === activeListingId) sub.push('this tab');

    let body = '';
    if (openIds.has(listing.id)) {
      if (!photos) body = '<p class="muted">Loading…</p>';
      else if (!photos.length) body = '<p class="muted">No photos yet. Use “Estimate floor area” under the listing photos.</p>';
      else body = [...photos].sort((a, b) => (a.position || 1e9) - (b.position || 1e9)).map(p => renderPhoto(listing.id, p)).join('');
    }

    return `
      <details class="listing" data-listing-id="${escapeHtml(listing.id)}"${openIds.has(listing.id) ? ' open' : ''}>
        <summary>
          <svg class="chevron" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3l5 5-5 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <span class="listing-info">
            <span class="listing-title">${escapeHtml(listing.address || listing.id)}</span>
            ${sub.length ? `<span class="listing-sub">${escapeHtml(sub.join(' · '))}</span>` : ''}
          </span>
          ${listing.url ? `<button class="link-btn" type="button" data-action="open" data-url="${escapeHtml(listing.url)}" title="Open listing" aria-label="Open listing">↗</button>` : ''}
        </summary>
        <div class="listing-body">${body}</div>
      </details>`;
  }

  function renderPhoto(listingId, photo) {
    const ids = `data-listing-id="${escapeHtml(listingId)}" data-photo-id="${escapeHtml(photo.id)}"`;
    let sqft;
    if (running.has(photo.id)) {
      sqft = `<span class="muted"><span class="spinner"></span> ${escapeHtml(running.get(photo.id))}</span>`;
    } else if (photo.estimatedSqft != null) {
      const basis = BASIS_LABELS[photo.basis];
      sqft = `<strong>${photo.estimatedSqft.toLocaleString('en-US')}</strong> sq ft${basis ? ` <span class="basis">${escapeHtml(basis)}</span>` : ''}`;
    } else {
      sqft = `<button class="btn" type="button" data-action="estimate" ${ids}>Estimate</button>`;
    }
    return `
      <div class="photo-row">
        <span class="photo-pos">${photo.position ? `Photo ${photo.position}` : 'Photo'}</span>
        <input class="photo-label" type="text" value="${escapeHtml(photo.label || '')}" placeholder="Room label" aria-label="Room label" data-action="label" ${ids} />
        <span class="sqft">${sqft}</span>
        <button class="remove" type="button" data-action="remove" ${ids} title="Remove photo" aria-label="Remove photo">×</button>
        ${photo.error && photo.estimatedSqft == null && !running.has(photo.id) ? `<span class="photo-error">${escapeHtml(photo.error)}</span>` : ''}
      </div>`;
  }

  // ── In-browser estimate ──

  async function fetchImage(url) {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) throw new Error(`Photo download failed (${res.status}).`);
    const img = new Image();
    img.src = URL.createObjectURL(await res.blob());
    try {
      await img.decode();
    } catch {
      throw new Error('Photo could not be decoded.');
    } finally {
      setTimeout(() => URL.revokeObjectURL(img.src), 30000);
    }
    return img;
  }

  async function runEstimate(listingId, photoId) {
    if (running.has(photoId)) return;
    const setProgress = (text) => { running.set(photoId, text); render(); };
    setProgress('Starting…');
    try {
      // Reload: the photo bar saves a photo just before asking for its estimate.
      await loadPhotos(listingId);
      const photo = photosByListing.get(listingId)?.find(p => p.id === photoId);
      if (!photo) throw new Error('Photo is not saved.');

      const { ensureReady, estimate } = await import('../lib/sqft/pipeline.js');
      await ensureReady((stage) => setProgress(stage === 'loading-depth' ? 'Loading depth model…' : 'Loading floor model…'));
      setProgress('Estimating…');
      const result = await estimate(await fetchImage(photo.photoUrl), { tokens: 1200 });
      if (!result?.ok || !Number.isFinite(result.sqft) || result.sqft <= 0) throw new Error('No floor found in this photo.');
      running.delete(photoId);
      // Whole room when the walls could be fitted, otherwise only the floor the photo shows.
      const basis = result.wallToWallSqft == null ? 'visible' : result.status === 'completed' ? 'room' : 'room-low';
      await send({ type: 'SET_PHOTO_ESTIMATE', listingId, photoId, sqft: result.sqft, basis });
    } catch (err) {
      running.delete(photoId);
      await send({ type: 'SET_PHOTO_ERROR', listingId, photoId, error: err?.message || String(err) });
    }
    render();
  }

  // ── Events ──

  listingsEl.addEventListener('toggle', (e) => {
    const details = e.target.closest?.('details.listing');
    if (!details) return;
    const id = details.dataset.listingId;
    if (details.open) {
      openIds.add(id);
      if (!photosByListing.has(id)) loadPhotos(id).then(render);
    } else {
      openIds.delete(id);
    }
  }, true);

  listingsEl.addEventListener('click', async (e) => {
    const el = e.target.closest?.('[data-action]');
    if (!el) return;
    const { action, listingId, photoId } = el.dataset;
    if (action === 'open') {
      e.preventDefault();
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) chrome.tabs.update(tab.id, { url: el.dataset.url });
    } else if (action === 'estimate') {
      const res = await send({ type: 'ANALYZE_PHOTO', listingId, photoId, windowId });
      if (!res?.success) showNotice(res?.error || 'Estimate failed.');
    } else if (action === 'remove') {
      await send({ type: 'DELETE_PHOTO', listingId, photoId });
    }
  });

  listingsEl.addEventListener('change', (e) => {
    const input = e.target.closest?.('[data-action="label"]');
    if (input) send({ type: 'LABEL_PHOTO', listingId: input.dataset.listingId, photoId: input.dataset.photoId, label: input.value });
  });

  listingsEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches?.('.photo-label')) e.target.blur();
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.target !== 'sidepanel') return;
    if (msg.type === 'RUN_INBROWSER_PHOTO') {
      if (msg.windowId != null && windowId != null && msg.windowId !== windowId) return; // another window's panel
      sendResponse({ accepted: true });
      runEstimate(msg.listingId, msg.photoId);
    } else if (msg.type === 'STATE_CHANGED') {
      photosByListing.set(msg.listingId, msg.photos || []);
      refresh();
    }
  });

  chrome.tabs.onActivated.addListener(() => refresh({ openActive: true }));
  chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (tab.active && change.status === 'complete') refresh({ openActive: true }); });

  // ── Settings (optional local backend) ──

  const settingsEl = $('settings');
  const statusEl = $('backend-status');

  function setStatus(text, level = '') {
    statusEl.textContent = text;
    statusEl.className = `status ${level}`;
  }

  function showHealth(health) {
    if (!health) setStatus('');
    else if (health.ok) setStatus(`Backend connected${health.device?.policy ? ` (${health.device.policy})` : ''}`, 'ok');
    else setStatus('Backend not running', '');
  }

  function fillSettings(config) {
    $('analysis-backend').value = config.analysisBackend || 'inbrowser';
    $('backend-url').value = config.baseUrl || '';
    $('backend-device').value = config.devicePolicy || 'auto';
  }

  $('settings-toggle').addEventListener('click', async (e) => {
    const open = settingsEl.hidden;
    settingsEl.hidden = !open;
    e.currentTarget.setAttribute('aria-expanded', String(open));
    if (!open) return;
    setStatus('Checking…');
    const res = await send({ type: 'GET_BACKEND_CONFIG' });
    if (res?.success) { fillSettings(res.config); showHealth(res.health); } else setStatus(res?.error || 'Failed', 'error');
  });

  $('backend-save').addEventListener('click', async () => {
    setStatus('Saving…');
    const res = await send({ type: 'SET_BACKEND_CONFIG', config: {
      analysisBackend: $('analysis-backend').value, baseUrl: $('backend-url').value.trim(), devicePolicy: $('backend-device').value,
    } });
    if (res?.success) { fillSettings(res.config); showHealth(res.health); } else setStatus(res?.error || 'Failed', 'error');
  });

  $('backend-check').addEventListener('click', async () => {
    setStatus('Checking…');
    const res = await send({ type: 'GET_BACKEND_HEALTH' });
    if (res?.success) showHealth(res.health); else setStatus(res?.error || 'Failed', 'error');
  });

  chrome.windows.getCurrent().then(w => { windowId = w.id; });
  refresh({ openActive: true });
})();
