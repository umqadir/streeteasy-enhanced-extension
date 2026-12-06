/**
 * SleepEasy service worker.
 *
 * Stores photos and estimates, relays state between the listing page and the
 * side panel, and routes each estimate to where it runs:
 *   - the side panel, which runs the in-browser model (WebGPU/WASM); the default;
 *   - the optional local backend (http://127.0.0.1:8787 by default) when it is
 *     selected in settings, or in "auto" mode when it is reachable.
 */

import { ListingStorage } from './storage.js';
import { SqftEstimationAPI } from './backend-api.js';

const storage = new ListingStorage();
const api = new SqftEstimationAPI();

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

async function broadcastState(listingId) {
  const photos = await storage.getPhotos(listingId);
  chrome.runtime.sendMessage({ target: 'sidepanel', type: 'STATE_CHANGED', listingId, photos }).catch(() => {});

  const annotations = await storage.getAnnotations(listingId);
  for (const tab of await chrome.tabs.query({})) {
    chrome.tabs.sendMessage(tab.id, { target: 'content', type: 'UPDATE_ANNOTATIONS', listingId, annotations }).catch(() => {});
  }
}

/** Open the side panel. Chrome only allows this in response to a user action. */
function openSidePanel(sender) {
  if (!sender.tab) return Promise.resolve(false);
  return chrome.sidePanel.open({ tabId: sender.tab.id }).then(() => true, () => false);
}

/** Hand the estimate to the side panel in the tab's window; retry while a just-opened panel loads. */
async function runInSidePanel(listingId, photoId, windowId) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const reply = await chrome.runtime.sendMessage({ target: 'sidepanel', type: 'RUN_INBROWSER_PHOTO', listingId, photoId, windowId })
      .catch(() => null);
    if (reply?.accepted) return true;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return false;
}

async function useBackend() {
  const { analysisBackend } = await api.getConfig();
  if (analysisBackend !== 'auto') return analysisBackend === 'local';
  return !!(await api.checkHealth())?.ok;
}

async function analyze(listingId, photo, windowId, panelOpening) {
  if (await useBackend()) {
    try {
      const estimate = await api.estimateSinglePhoto(photo.photoUrl);
      const sqft = Number(estimate?.estimatedSqft ?? estimate?.estimatedSqftFloat);
      if (!Number.isFinite(sqft)) throw new Error('The local backend returned no estimate.');
      await storage.updatePhoto(listingId, photo.id, {
        estimatedSqft: Math.max(0, Math.round(sqft)), pipeline: estimate?.pipeline || 'local-backend',
        basis: null, analyzedAt: Date.now(), error: null, errorAt: null,
      });
    } catch (err) {
      await storage.updatePhoto(listingId, photo.id, { error: err?.message || String(err), errorAt: Date.now() });
    }
    await broadcastState(listingId);
    return { success: true };
  }

  await panelOpening;
  if (!(await runInSidePanel(listingId, photo.id, windowId))) {
    return { success: false, error: 'Open the SleepEasy side panel (toolbar icon) to run estimates, then try again.' };
  }
  return { success: true, deferred: true };
}

const handlers = {
  async SAVE_PHOTO(msg) {
    const photo = await storage.savePhoto(msg.listingId, msg);
    await broadcastState(msg.listingId);
    return { success: true, photo };
  },

  async ANALYZE_PHOTO(msg, sender) {
    const panelOpening = openSidePanel(sender); // before any await, while the click still counts as a user action
    const photo = msg.photoId
      ? await storage.getPhoto(msg.listingId, msg.photoId)
      : await storage.savePhoto(msg.listingId, msg);
    if (!photo) return { success: false, error: 'Photo is not saved.' };
    return analyze(msg.listingId, photo, sender.tab?.windowId ?? msg.windowId ?? null, panelOpening);
  },

  async LABEL_PHOTO(msg) {
    await storage.updatePhoto(msg.listingId, msg.photoId, { label: String(msg.label || '').trim() });
    await broadcastState(msg.listingId);
    return { success: true };
  },

  async DELETE_PHOTO(msg) {
    await storage.deletePhoto(msg.listingId, msg.photoId);
    await broadcastState(msg.listingId);
    return { success: true };
  },

  async SET_PHOTO_ESTIMATE(msg) {
    await storage.updatePhoto(msg.listingId, msg.photoId, {
      estimatedSqft: Math.max(0, Math.round(Number(msg.sqft) || 0)), pipeline: 'inbrowser',
      basis: ['room', 'room-low', 'visible'].includes(msg.basis) ? msg.basis : null,
      analyzedAt: Date.now(), error: null, errorAt: null,
    });
    await broadcastState(msg.listingId);
    return { success: true };
  },

  async SET_PHOTO_ERROR(msg) {
    await storage.updatePhoto(msg.listingId, msg.photoId, { error: String(msg.error || 'Estimate failed.'), errorAt: Date.now() });
    await broadcastState(msg.listingId);
    return { success: true };
  },

  async OPEN_SIDE_PANEL(_msg, sender) {
    return { success: await openSidePanel(sender) };
  },

  async GET_ANNOTATIONS(msg) {
    return { success: true, annotations: await storage.getAnnotations(msg.listingId) };
  },

  async GET_LISTING_STATE(msg) {
    return { success: true, listing: await storage.getListing(msg.listingId), photos: await storage.getPhotos(msg.listingId) };
  },

  async GET_HISTORY() {
    const history = [];
    for (const listing of await storage.getListings()) {
      const photos = await storage.getPhotos(listing.id);
      history.push({ ...listing, photoCount: photos.length, analyzedPhotoCount: photos.filter(p => p.estimatedSqft != null).length });
    }
    return { success: true, history };
  },

  // The backend is only contacted once the user has chosen it (or presses "Check backend").
  async GET_BACKEND_CONFIG() {
    const config = await api.getConfig();
    return { success: true, config, health: config.analysisBackend === 'inbrowser' ? null : await api.checkHealth() };
  },

  async SET_BACKEND_CONFIG(msg) {
    const config = await api.setConfig(msg.config || {});
    return { success: true, config, health: config.analysisBackend === 'inbrowser' ? null : await api.checkHealth() };
  },

  async GET_BACKEND_HEALTH() {
    return { success: true, health: await api.checkHealth() };
  },
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message?.type];
  if (!handler || message.target === 'sidepanel' || message.target === 'content') return false;
  handler(message, sender)
    .then(sendResponse)
    .catch(err => sendResponse({ success: false, error: err?.message || String(err) }));
  return true;
});
