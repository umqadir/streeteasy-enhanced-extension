/**
 * SleepEasy listing/photo storage (chrome.storage.local).
 *
 * Estimates are per photo. A label is only an optional room name for
 * organizing photos; it never merges photos into one estimate.
 *
 *   area:listings        { [listingId]: { id, url, address, createdAt, updatedAt } }
 *   area:photos:<id>     [ { id, photoUrl, position, label, estimatedSqft, pipeline,
 *                            basis, analyzedAt, error, errorAt } ]
 *
 * basis: what the estimate covers: 'room' (floor completed out to the walls),
 * 'room-low' (the same, low confidence), 'visible' (only the floor in the
 * photo), or null (local backend, or estimated by an older version).
 */

const LISTINGS_KEY = 'area:listings';
const photosKey = (listingId) => `area:photos:${listingId}`;

async function get(key, fallback) {
  const result = await chrome.storage.local.get(key);
  return result[key] ?? fallback;
}

async function set(key, value) {
  await chrome.storage.local.set({ [key]: value });
}

export class ListingStorage {
  async getListings() {
    const index = await get(LISTINGS_KEY, {});
    return Object.values(index).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getListing(listingId) {
    return (await get(LISTINGS_KEY, {}))[listingId] || null;
  }

  async _touchListing(listingId, { url, address } = {}) {
    const index = await get(LISTINGS_KEY, {});
    const now = Date.now();
    const listing = index[listingId] || { id: listingId, url: '', address: null, createdAt: now };
    if (url) listing.url = url;
    if (address) listing.address = address;
    listing.updatedAt = now;
    index[listingId] = listing;
    await set(LISTINGS_KEY, index);
  }

  async getPhotos(listingId) {
    return get(photosKey(listingId), []);
  }

  async getPhoto(listingId, photoId) {
    return (await this.getPhotos(listingId)).find(p => p.id === photoId) || null;
  }

  async _savePhotos(listingId, photos, listingInfo) {
    await set(photosKey(listingId), photos);
    await this._touchListing(listingId, listingInfo);
  }

  /** Add a photo (or update the existing one with the same URL). Label is set only when given. */
  async savePhoto(listingId, { photoUrl, position = null, label, listingUrl, address }) {
    const photos = await this.getPhotos(listingId);
    let photo = photos.find(p => p.photoUrl === photoUrl);
    if (!photo) {
      photo = { id: crypto.randomUUID(), photoUrl, position, label: '', estimatedSqft: null, pipeline: null, analyzedAt: null, error: null, errorAt: null };
      photos.push(photo);
    }
    if (position) photo.position = position;
    if (label !== undefined) photo.label = String(label || '').trim();
    await this._savePhotos(listingId, photos, { url: listingUrl, address });
    return photo;
  }

  async updatePhoto(listingId, photoId, updates) {
    const photos = await this.getPhotos(listingId);
    const photo = photos.find(p => p.id === photoId);
    if (!photo) return null;
    Object.assign(photo, updates);
    await this._savePhotos(listingId, photos);
    return photo;
  }

  async deletePhoto(listingId, photoId) {
    const photos = (await this.getPhotos(listingId)).filter(p => p.id !== photoId);
    await this._savePhotos(listingId, photos);
  }

  async getAnnotations(listingId) {
    return (await this.getPhotos(listingId)).map(photo => ({
      photoId: photo.id,
      photoUrl: photo.photoUrl,
      label: photo.label || '',
      sqft: photo.estimatedSqft,
      basis: photo.basis || null,
      analyzedAt: photo.analyzedAt || null,
      error: photo.error || null,
      errorAt: photo.errorAt || null,
    }));
  }
}
