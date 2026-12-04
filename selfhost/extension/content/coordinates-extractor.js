/**
 * Reads the listing's coordinates from the StreetEasy page itself (no
 * geocoding, no network). Sources, in order:
 *   1. schema.org geo data in JSON-LD, when present
 *   2. the listing's Google Maps link (…/maps/place/<lat>,<lon> or …/@<lat>,<lon>)
 */

const NYC_BOUNDS = { minLat: 40.45, maxLat: 41.0, minLon: -74.3, maxLon: -73.6 };

function validNycCoords(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= NYC_BOUNDS.minLat && lat <= NYC_BOUNDS.maxLat
    && lon >= NYC_BOUNDS.minLon && lon <= NYC_BOUNDS.maxLon;
}

function findGeo(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findGeo(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const geo = node.geo && typeof node.geo === 'object' ? node.geo : node;
  const lat = parseFloat(geo.latitude);
  const lon = parseFloat(geo.longitude);
  if (validNycCoords(lat, lon)) return { lat, lon };
  for (const value of Object.values(node)) {
    const found = findGeo(value, depth + 1);
    if (found) return found;
  }
  return null;
}

function coordsFromJsonLd() {
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const found = findGeo(JSON.parse(script.textContent));
      if (found) return found;
    } catch {
      // Malformed JSON-LD: try the next block.
    }
  }
  return null;
}

function coordsFromMapsLink() {
  const pair = /(?:^|[/@=,+])(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/;
  for (const link of document.querySelectorAll('a[href*="google.com/maps"], a[href*="maps.google."]')) {
    let url;
    try {
      url = new URL(link.getAttribute('href'), location.href);
    } catch {
      continue;
    }
    for (const text of [url.pathname, url.searchParams.get('q'), url.searchParams.get('query'), url.searchParams.get('ll')]) {
      const m = text && decodeURIComponent(text).match(pair);
      if (!m) continue;
      const lat = parseFloat(m[1]);
      const lon = parseFloat(m[2]);
      if (validNycCoords(lat, lon)) return { lat, lon };
    }
  }
  return null;
}

/** @returns {{lat:number, lon:number}|null} */
function extractListingCoordinates() {
  return coordsFromJsonLd() || coordsFromMapsLink();
}
