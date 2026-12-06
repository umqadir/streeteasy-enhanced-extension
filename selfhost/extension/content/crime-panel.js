/**
 * SleepEasy crime panel: neighborhood crime context, shown in the listing's
 * details column. Rendered in a Shadow DOM; all data is local (lib/utils.js).
 *
 * Per metric:  <name>                         <value> <unit>
 *              [track with position dot, full width        ]
 *              #rank of N · x.x× NYC rate
 * The dot sits at the neighborhood's rank among all NYC NTAs for the selected
 * measure (left = lower crime).
 */
(function () {
  'use strict';

  const { escapeHtml, isListingPage, onNavigate, mount, createPanel } = window.SleepEasy;

  const METRICS = [
    ['felonyAssault', 'Felony assault'],
    ['robbery', 'Robbery'],
    ['propertyCrime', 'Property crime'],
    ['murder', 'Murder'],
  ];

  // Below this many incidents a neighborhood is not ranked: one or two
  // incidents more or less would move it far up or down the list.
  const MIN_RANK_COUNT = 10;

  const MEASURE_NOTES = {
    ambient: 'Ambient risk index: incidents per 100,000 people present on an average day. Residents count for 16 hours a day and people who work in the neighborhood for 8, so business districts are not inflated by a small resident count.',
    per100k: 'Incidents per 100,000 residents (2020 Census).',
    perSqMi: 'Incidents per square mile of neighborhood land area.',
    count: 'Number of incidents.',
  };

  const CSS = `
    :host { margin: 16px 0; }
    .head { margin-bottom: 10px; }
    .place { font-size: 16px; font-weight: 600; margin-top: 2px; }
    .scale { display: flex; justify-content: space-between; font-size: 12px; color: #62646a; margin-bottom: 2px; }
    .metric { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 12px; row-gap: 4px; padding: 6px 0; align-items: baseline; }
    .name { font-weight: 600; min-width: 0; }
    .value { text-align: right; min-width: 0; }
    .value strong { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .unit { font-size: 12px; color: #62646a; }
    .track { grid-column: 1 / -1; align-self: center; position: relative; height: 4px; border-radius: 2px; background: linear-gradient(90deg, #8dbb9c, #dfc98d 55%, #d6948a); }
    .track.empty { background: #e3e3e3; }
    .dot {
      position: absolute; top: 50%; width: 10px; height: 10px; border-radius: 50%;
      background: #fff; border: 2px solid #1a1f2c; transform: translateY(-50%);
      left: calc((100% - 10px) * var(--p));
    }
    .rank { grid-column: 1 / -1; font-size: 12px; color: #62646a; font-variant-numeric: tabular-nums; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .foot { margin-top: 10px; font-size: 12px; color: #62646a; }
    details { margin-top: 6px; font-size: 12px; color: #62646a; }
    summary { cursor: pointer; width: max-content; max-width: 100%; color: #1a1f2c; text-decoration: underline; }
    details p { margin-top: 6px; }
    .skeleton.title { width: 60%; height: 16px; margin-top: 4px; }
    .skeleton.row { height: 30px; margin: 8px 0; }
  `;

  let panel = null;      // { host, root, mountEl }
  let unmount = null;
  let run = 0;           // bumps on navigation; stale async results are dropped
  let state = null;      // { status, message?, stats?, measure, timeWindow }

  function findAnchor() {
    const summary = document.querySelector('[data-testid="buildingSummaryList"]');
    if (summary) return summary;
    const details = document.querySelector('[data-testid="propertyDetails"]');
    if (details) return details;
    const building = document.querySelector('[data-testid="building-summary-component"]');
    if (building) return building;
    const info = document.querySelector('[data-testid="home-info-section"]');
    if (info) return info.lastElementChild || info;
    const h1 = document.querySelector('main h1');
    return h1 ? (h1.closest('section') || h1) : null;
  }

  function formatDate(iso) {
    const [y, m, d] = String(iso || '').split('-').map(Number);
    if (!y || !m || !d) return iso || 'latest available';
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }

  function metricRow(key, label, stats, measure) {
    const m = stats.metrics[key]?.measures?.[measure] || {};
    const value = m.value ?? null;
    const unit = stats.measureDefs[measure]?.unit || '';
    const shown = measure === 'count' ? formatNumber(value) : formatRate(value);
    const count = Number(stats.metrics[key]?.count);
    const incidents = Number.isFinite(count) ? `${formatNumber(count)} incident${count === 1 ? '' : 's'}` : null;
    const rankable = Number.isFinite(count) && count >= MIN_RANK_COUNT;
    const bits = [];
    if (!rankable) {
      if (incidents) bits.push(`${incidents}, too few to rank`);
    } else {
      const multiple = formatCityMultiple(value, stats.city?.[key]?.[measure]);
      if (m.riskRank && m.total) bits.push(`#${m.riskRank} of ${m.total}`);
      if (multiple) bits.push(`${multiple} NYC rate`);
      if (measure !== 'count') bits.push(incidents);
    }
    const p = rankable && m.riskRank && m.total > 1 ? (m.riskRank - 1) / (m.total - 1) : null;
    return `
      <div class="metric">
        <span class="name">${label}</span>
        <span class="value"><strong>${escapeHtml(shown)}</strong> <span class="unit">${escapeHtml(unit)}</span></span>
        <span class="track${p === null ? ' empty' : ''}" aria-hidden="true">${p === null ? '' : `<span class="dot" style="--p:${p.toFixed(3)}"></span>`}</span>
        <span class="rank">${escapeHtml(bits.join(' · ') || 'No data')}</span>
      </div>`;
  }

  function render() {
    if (!panel) return;
    const head = (place) => `<div class="head"><p class="eyebrow">Neighborhood crime</p>${place}</div>`;

    if (state.status === 'loading') {
      panel.mountEl.innerHTML = `
        <section class="panel" aria-busy="true" aria-label="Neighborhood crime statistics">
          ${head('<div class="skeleton title"></div>')}
          <div class="skeleton row"></div><div class="skeleton row"></div><div class="skeleton row"></div>
        </section>`;
      return;
    }

    if (state.status === 'error') {
      panel.mountEl.innerHTML = `
        <section class="panel" aria-label="Neighborhood crime statistics">
          ${head('')}
          <p class="muted">${escapeHtml(state.message)}</p>
        </section>`;
      return;
    }

    const { stats, measure, timeWindow } = state;
    const g = stats.geography;
    const place = `${g.ntaName}${g.borough ? `, ${g.borough}` : ''}`;
    const option = (def, selected) => `<option value="${escapeHtml(def.id)}"${def.id === selected ? ' selected' : ''}>${escapeHtml(def.label)}</option>`;
    const windowLabel = (stats.timeWindowDefs[timeWindow]?.label || timeWindow).toLowerCase();

    panel.mountEl.innerHTML = `
      <section class="panel" aria-label="Neighborhood crime statistics">
        ${head(`<h3 class="place">${escapeHtml(place)}</h3>`)}
        <div class="scale" aria-hidden="true"><span>lower</span><span>higher</span></div>
        ${METRICS.map(([key, label]) => metricRow(key, label, stats, measure)).join('')}
        <div class="controls">
          <select class="measure" aria-label="Measure">${Object.values(stats.measureDefs).map(d => option(d, measure)).join('')}</select>
          <select class="window" aria-label="Time window">${Object.values(stats.timeWindowDefs).map(d => option(d, timeWindow)).join('')}</select>
        </div>
        <p class="foot">NYPD complaints via NYC Open Data, through ${escapeHtml(formatDate(stats.dataThrough))}</p>
        <details>
          <summary>How this is calculated</summary>
          <p>${escapeHtml(MEASURE_NOTES[measure] || '')} Counts cover the ${escapeHtml(windowLabel)}; they are not annualized.</p>
          <p>The listing's map location is matched to its official NYC Neighborhood Tabulation Area, which can differ from StreetEasy's neighborhood name. Rank #1 is the lowest of all ranked NYC neighborhoods; "× NYC rate" compares with the citywide figure for the same measure. A neighborhood with fewer than ${MIN_RANK_COUNT} incidents in the period is not ranked, because a single incident would move it far up or down the list. Property crime is burglary, grand larceny and vehicle theft. Rape is not shown.</p>
          <p>Past incidents do not predict future safety.</p>
        </details>
      </section>`;

    panel.root.querySelector('.measure').addEventListener('change', (e) => {
      state = { ...state, measure: e.target.value };
      render();
    });
    panel.root.querySelector('.window').addEventListener('change', async (e) => {
      const timeWindow = e.target.value;
      const token = run;
      const coords = state.coords;
      const next = await fetchCrimeStats(coords.lat, coords.lon, timeWindow);
      if (token !== run || !next) return;
      state = { ...state, stats: next, timeWindow };
      render();
    });
  }

  function setState(next) {
    state = { measure: state?.measure || CONFIG.DEFAULT_MEASURE, timeWindow: state?.timeWindow || CONFIG.DEFAULT_TIME_WINDOW, ...next };
    render();
  }

  async function waitForCoordinates(token, timeoutMs = 8000) {
    const start = Date.now();
    while (token === run && Date.now() - start < timeoutMs) {
      const coords = extractListingCoordinates();
      if (coords) return coords;
      await new Promise(r => setTimeout(r, 250));
    }
    return null;
  }

  async function start() {
    if (!isListingPage()) return;
    const token = ++run;
    panel = createPanel('sleepeasy-crime', CSS);
    unmount = mount(panel.host, findAnchor);
    setState({ status: 'loading' });

    const coords = await waitForCoordinates(token);
    if (token !== run) return;
    if (!coords) {
      setState({ status: 'error', message: 'Could not read this listing\'s map location from the page.' });
      return;
    }
    const stats = await fetchCrimeStats(coords.lat, coords.lon, state.timeWindow);
    if (token !== run) return;
    if (!stats) {
      setState({ status: 'error', message: 'No NYC neighborhood statistics for this location.' });
      return;
    }
    setState({ status: 'ready', stats, coords });
  }

  function stop() {
    run++;
    unmount?.();
    unmount = null;
    panel = null;
    state = null;
  }

  onNavigate(() => {
    stop();
    const token = run;
    // Let the new route's content commit before reading it.
    setTimeout(() => { if (token === run) start(); }, 300);
  });
  start();
})();
