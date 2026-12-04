/**
 * Client for the optional local square-footage backend: a Python HTTP server
 * the user runs on their own machine (default http://127.0.0.1:8787).
 *
 * Endpoints: GET /health, GET|POST /backend/config, POST /estimate/single
 */

const BACKEND_CONFIG_KEY = 'area:backend:config';

export const DEFAULT_BACKEND_CONFIG = Object.freeze({
  baseUrl: 'http://127.0.0.1:8787',
  devicePolicy: 'auto',         // auto | cpu | mps
  analysisBackend: 'inbrowser', // inbrowser | local | auto (local backend when reachable, else in-browser)
});

export class SqftEstimationAPI {
  constructor(options = {}) {
    this.config = this._sanitizeConfig({ ...DEFAULT_BACKEND_CONFIG, ...options });
    this._ready = this._loadConfig();
  }

  async _loadConfig() {
    try {
      const result = await chrome.storage.local.get(BACKEND_CONFIG_KEY);
      const stored = result?.[BACKEND_CONFIG_KEY] || {};
      this.config = this._sanitizeConfig({ ...this.config, ...stored });
    } catch {
      this.config = this._sanitizeConfig(this.config);
    }
  }

  _sanitizeConfig(config = {}) {
    let baseUrl = String(config.baseUrl || DEFAULT_BACKEND_CONFIG.baseUrl).trim().replace(/\/+$/, '');
    try {
      const u = new URL(baseUrl);
      if (!['http:', 'https:'].includes(u.protocol)) baseUrl = DEFAULT_BACKEND_CONFIG.baseUrl;
    } catch {
      baseUrl = DEFAULT_BACKEND_CONFIG.baseUrl;
    }
    const devicePolicy = ['auto', 'cpu', 'mps'].includes(String(config.devicePolicy))
      ? String(config.devicePolicy)
      : 'auto';
    const analysisBackend = ['auto', 'inbrowser', 'local'].includes(String(config.analysisBackend))
      ? String(config.analysisBackend)
      : DEFAULT_BACKEND_CONFIG.analysisBackend;
    return {
      baseUrl,
      devicePolicy,
      analysisBackend,
    };
  }

  async ready() {
    await this._ready;
  }

  async getConfig() {
    await this.ready();
    return { ...this.config };
  }

  async setConfig(nextConfig = {}) {
    await this.ready();
    this.config = this._sanitizeConfig({ ...this.config, ...nextConfig });
    await chrome.storage.local.set({ [BACKEND_CONFIG_KEY]: this.config });
    if (this.config.analysisBackend !== 'inbrowser') {
      await this._pushBackendConfig().catch(() => {}); // the backend may not be running; health shows that
    }
    return { ...this.config };
  }

  async _pushBackendConfig() {
    await this._fetchJson('/backend/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        devicePolicy: this.config.devicePolicy,
      }),
    }, 15000);
  }

  async _fetchJson(path, options = {}, timeoutMs = 300000) {
    const baseUrl = this.config.baseUrl;
    if (!baseUrl) throw new Error('Backend URL is empty');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}${path}`, { ...options, signal: controller.signal });
      if (!res.ok) {
        let detail = '';
        try {
          const body = await res.json();
          detail = body?.error || body?.message || '';
        } catch {
          detail = await res.text().catch(() => '');
        }
        throw new Error(`Backend ${res.status}${detail ? `: ${detail}` : ''}`);
      }
      return await res.json();
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error(`Backend request timed out after ${Math.round(timeoutMs / 1000)}s (${path})`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async checkHealth() {
    await this.ready();
    try {
      return await this._fetchJson('/health', {}, 10000);
    } catch (err) {
      return { ok: false, error: err?.message || 'Backend unavailable' };
    }
  }

  async estimateSinglePhoto(imageUrl) {
    await this.ready();
    await this._pushBackendConfig();
    return await this._fetchJson('/estimate/single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageUrl,
        devicePolicy: this.config.devicePolicy,
      }),
    });
  }

}
