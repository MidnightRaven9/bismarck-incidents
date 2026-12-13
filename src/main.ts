import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import {
  RANGES,
  blockLocation,
  byNature,
  countByCategory,
  fetchLast30Days,
  isValidIncident,
  parseStartView,
  filterIncidents,
  titleNature,
  type Category,
  type CategoryFilter,
  type Incident,
} from './lib/incidents';

const CATEGORY_LABEL: Record<CategoryFilter, string> = {
  ALL: 'All',
  CRIME: 'Crime',
  TRAFFIC: 'Traffic',
  OTHER: 'Service',
};
const CACHE_KEY = 'bismarck-incidents-cache-v1';
const LIST_PAGE = 200;
const DAY_MS = 86_400_000;
const OFFICIAL_URL =
  'https://bismarck.maps.arcgis.com/apps/dashboards/b2e6a2b4ff9f4e9bb0ce4049f0fee806';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
}

let incidents: Incident[] = [];
let rangeDays: number | null = 30;
let category: CategoryFilter = 'ALL';
let query = '';
let statsCategory: Category = 'CRIME';
let currentView: 'map' | 'list' | 'stats' = 'map';
let listLimit = LIST_PAGE;
let selected: Incident | null = null;

const rangeControl = $<HTMLDivElement>('range-control');
const categoryControl = $<HTMLDivElement>('category-control');
const searchInput = $<HTMLInputElement>('search-input');
const updatedLabel = $<HTMLParagraphElement>('updated-label');
const errorBanner = $<HTMLDivElement>('error-banner');
const errorText = $<HTMLSpanElement>('error-text');
const loadingOverlay = $<HTMLDivElement>('loading');

/* ---------------- map ---------------- */
// Optional deep-link start view: ?lat=&lon=&zoom= (used for shareable map views)
const startView = parseStartView(location.search);
const map = L.map('map', { zoomControl: true, maxZoom: 20 }).setView(startView.center, startView.zoom);
// Basemap (Esri, no API key — verified 2026-12-13; CARTO now needs a key):
// World Imagery (satellite, native to zoom 20) + reference labels (native to 19).
// Satellite-only by owner request (v1.0.2).
const satelliteTiles = L.tileLayer(
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  {
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
    maxZoom: 20,
  },
);
const labelTiles = L.tileLayer(
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  { attribution: 'Esri', maxZoom: 20, maxNativeZoom: 19, pane: 'shadowPane' },
);
satelliteTiles.addTo(map);
labelTiles.addTo(map);
const markerLayer = L.layerGroup().addTo(map);

function dominantCategory(group: Incident[]): Category {
  const counts = countByCategory(group);
  if (counts.CRIME >= counts.TRAFFIC && counts.CRIME >= counts.OTHER) return 'CRIME';
  return counts.TRAFFIC >= counts.OTHER ? 'TRAFFIC' : 'OTHER';
}

let firstClusterGroup: Incident[] | null = null;

function renderMap(filtered: Incident[]): void {
  markerLayer.clearLayers();
  firstClusterGroup = null;
  if (currentView !== 'map' || filtered.length === 0) return;
  const CELL = 72;
  const size = map.getSize();
  const groups = new Map<string, Incident[]>();
  for (const inc of filtered) {
    const p = map.latLngToContainerPoint([inc.lat, inc.lon]);
    // Cull off-screen points (with margin) so distant incidents don't create
    // phantom clusters or hundreds of off-screen marker DOM nodes.
    if (p.x < -80 || p.x > size.x + 80 || p.y < -80 || p.y > size.y + 80) continue;
    const key = `${Math.floor(p.x / CELL)}:${Math.floor(p.y / CELL)}`;
    const arr = groups.get(key);
    if (arr) arr.push(inc);
    else groups.set(key, [inc]);
  }
  for (const group of groups.values()) {
    if (group.length === 1) {
      const inc = group[0];
      const icon = L.divIcon({
        className: '',
        html: `<div class="incident-dot cat-${inc.category}"></div>`,
        iconSize: [15, 15],
        iconAnchor: [7, 7],
      });
      L.marker([inc.lat, inc.lon], { icon })
        .on('click', () => openDetail(inc))
        .addTo(markerLayer);
    } else {
      if (!firstClusterGroup) firstClusterGroup = group;
      const lat = group.reduce((s, i) => s + i.lat, 0) / group.length;
      const lon = group.reduce((s, i) => s + i.lon, 0) / group.length;
      const dom = dominantCategory(group);
      const label = group.length > 999 ? '999+' : String(group.length);
      const icon = L.divIcon({
        className: '',
        html: `<div class="cluster-badge cat-${dom}">${label}</div>`,
        iconSize: [38, 38],
        iconAnchor: [19, 19],
      });
      L.marker([lat, lon], { icon })
        .on('click', () => {
          // Many incidents share one exact offset coordinate (282 shared points in
          // the first 2,000 rows) — those can never separate by zooming, and a
          // same-point fitBounds visibly does nothing. Small clusters get a
          // chooser list instead; larger spread-out clusters zoom in as before.
          const uniquePoints = new Set(group.map((i) => `${i.lat},${i.lon}`)).size;
          if (uniquePoints === 1 || group.length <= 8 || map.getZoom() >= 19) {
            openCluster(group);
          } else {
            map.fitBounds(L.latLngBounds(group.map((i) => [i.lat, i.lon] as [number, number])), { padding: [30, 30] });
          }
        })
        .addTo(markerLayer);
    }
  }
}

let mapRenderTimer: ReturnType<typeof setTimeout> | undefined;
map.on('moveend zoomend', () => {
  clearTimeout(mapRenderTimer);
  mapRenderTimer = setTimeout(() => renderAll(false), 120);
});

/* ---------------- filtering / rendering ---------------- */
function formatCount(n: number): string {
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
}

function rangeFiltered(): Incident[] {
  return filterIncidents(incidents, { rangeDays, category: 'ALL', nowMs: Date.now() });
}

function currentFiltered(): Incident[] {
  return filterIncidents(incidents, { rangeDays, category, query, nowMs: Date.now() });
}

function renderCategoryChips(): void {
  const counts = countByCategory(rangeFiltered());
  categoryControl.replaceChildren();
  const all: CategoryFilter[] = ['ALL', 'CRIME', 'TRAFFIC', 'OTHER'];
  for (const cat of all) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.category = cat;
    btn.className = cat === category ? 'active' : '';
    btn.setAttribute('aria-pressed', String(cat === category));
    const label = document.createElement('span');
    label.textContent = CATEGORY_LABEL[cat];
    const num = document.createElement('span');
    num.className = 'chip-count mono';
    num.textContent = formatCount(cat === 'ALL' ? counts.total : counts[cat]);
    btn.append(label, num);
    btn.addEventListener('click', () => {
      category = cat;
      listLimit = LIST_PAGE;
      renderAll();
    });
    categoryControl.append(btn);
  }
}

function relativeTime(ts: number | null): string {
  if (ts === null) return 'Unknown date';
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < DAY_MS) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * DAY_MS) return `${Math.floor(diff / DAY_MS)}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatDate(ts: number | null): string {
  if (ts === null) return 'Unknown date';
  return new Date(ts).toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

function makeIncidentRow(inc: Incident): HTMLButtonElement {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = `incident-row cat-${inc.category}`;
  const top = document.createElement('span');
  top.className = 'row-top';
  const nature = document.createElement('span');
  nature.className = 'row-nature';
  nature.textContent = titleNature(inc.nature) || 'Unknown incident';
  const badge = document.createElement('span');
  badge.className = `badge cat-${inc.category}`;
  badge.textContent = CATEGORY_LABEL[inc.category];
  top.append(nature, badge);
  const meta = document.createElement('span');
  meta.className = 'row-meta mono';
  meta.textContent = `${blockLocation(inc)} · ${relativeTime(inc.closedAt)}`;
  row.append(top, meta);
  row.addEventListener('click', () => openDetail(inc));
  return row;
}

function renderList(filtered: Incident[]): void {
  const list = $<HTMLUListElement>('incident-list');
  list.replaceChildren();
  const sorted = [...filtered].sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
  const shown = sorted.slice(0, listLimit);
  for (const inc of shown) {
    const li = document.createElement('li');
    li.append(makeIncidentRow(inc));
    list.append(li);
  }
  const rangeLabel = RANGES.find((r) => r.days === rangeDays)?.label ?? 'All time';
  $<HTMLParagraphElement>('list-count').textContent =
    `${sorted.length} incident${sorted.length === 1 ? '' : 's'} · last ${rangeLabel}`.toUpperCase();
  $<HTMLDivElement>('list-empty').hidden = sorted.length !== 0;
  $<HTMLButtonElement>('show-more').hidden = shown.length >= sorted.length;
}

function renderStatsTabs(): void {
  const wrap = $<HTMLDivElement>('stats-tabs');
  wrap.replaceChildren();
  const cats: { key: Category; label: string }[] = [
    { key: 'CRIME', label: 'Crimes' },
    { key: 'TRAFFIC', label: 'Traffic' },
    { key: 'OTHER', label: 'Service' },
  ];
  for (const c of cats) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = c.label;
    btn.dataset.category = c.key;
    btn.className = c.key === statsCategory ? 'active' : '';
    btn.setAttribute('aria-pressed', String(c.key === statsCategory));
    btn.addEventListener('click', () => {
      statsCategory = c.key;
      renderStats();
    });
    wrap.append(btn);
  }
}

function renderStats(): void {
  renderStatsTabs();
  const ranged = rangeFiltered();
  const counts = countByCategory(ranged);
  $<HTMLSpanElement>('stats-count').textContent = String(counts[statsCategory]);
  $<HTMLSpanElement>('stats-count-label').textContent =
    `${CATEGORY_LABEL[statsCategory]} incidents`;
  const listEl = $<HTMLUListElement>('stats-list');
  listEl.replaceChildren();
  const rows = byNature(ranged, statsCategory).slice(0, 15);
  const max = rows.length ? rows[0].count : 0;
  for (const row of rows) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'stats-row';
    const head = document.createElement('span');
    head.className = 'stats-row-head';
    const name = document.createElement('span');
    name.className = 'stats-row-nature';
    name.textContent = titleNature(row.nature) || 'Unknown';
    const meta = document.createElement('span');
    meta.className = 'stats-row-meta mono';
    meta.textContent = `${row.count} · ${row.pct}%`;
    head.append(name, meta);
    const track = document.createElement('span');
    track.className = 'stats-bar-track';
    const fill = document.createElement('span');
    fill.className = 'stats-bar-fill';
    fill.style.display = 'block';
    fill.style.width = max ? `${Math.max(4, Math.round((row.count / max) * 100))}%` : '0%';
    track.append(fill);
    btn.append(head, track);
    btn.addEventListener('click', () => {
      category = statsCategory;
      query = titleNature(row.nature);
      searchInput.value = query;
      listLimit = LIST_PAGE;
      switchView('list');
      renderAll();
    });
    li.append(btn);
    listEl.append(li);
  }
}

function renderAll(rebuildChips = true): void {
  const filtered = currentFiltered();
  if (rebuildChips) renderCategoryChips();
  renderMap(filtered);
  if (currentView === 'list') renderList(filtered);
  if (currentView === 'stats') renderStats();
}

/* ---------------- detail sheet ---------------- */
let returnFocus: HTMLElement | null = null;
function rememberFocus(): void {
  const a = document.activeElement;
  if (a instanceof HTMLElement) returnFocus = a;
}
function restoreFocus(): void {
  if (returnFocus && returnFocus.isConnected) {
    returnFocus.focus({ preventScroll: true });
  }
  returnFocus = null;
}

function openDetail(inc: Incident): void {
  rememberFocus();
  selected = inc;
  const badge = $<HTMLParagraphElement>('detail-category');
  badge.className = `badge cat-${inc.category}`;
  badge.textContent = CATEGORY_LABEL[inc.category];
  $<HTMLHeadingElement>('detail-nature').textContent = titleNature(inc.nature) || 'Unknown incident';
  $<HTMLElement>('detail-location').textContent = blockLocation(inc);
  $<HTMLElement>('detail-date').textContent = formatDate(inc.closedAt);
  $<HTMLElement>('detail-event').textContent = inc.eventId || '—';
  $<HTMLDivElement>('detail-event-row').hidden = !inc.eventId;
  $<HTMLElement>('detail-report').textContent = inc.reportNo;
  $<HTMLDivElement>('detail-report-row').hidden = !inc.reportNo;
  $<HTMLDivElement>('detail-sheet').hidden = false;
  $<HTMLDivElement>('sheet-scrim').hidden = false;
  $<HTMLButtonElement>('detail-close').focus({ preventScroll: true });
}

function closeDetail(): void {
  $<HTMLDivElement>('detail-sheet').hidden = true;
  // Keep the cluster chooser (if open) underneath; only drop the scrim with it.
  if ($<HTMLDivElement>('cluster-sheet').hidden) {
    $<HTMLDivElement>('sheet-scrim').hidden = true;
    restoreFocus();
  }
}

function openCluster(group: Incident[]): void {
  rememberFocus();
  const sorted = [...group].sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));
  $<HTMLHeadingElement>('cluster-title').textContent =
    `${sorted.length} incident${sorted.length === 1 ? '' : 's'} here`;
  const list = $<HTMLUListElement>('cluster-list');
  list.replaceChildren();
  for (const inc of sorted) {
    const li = document.createElement('li');
    li.append(makeIncidentRow(inc));
    list.append(li);
  }
  $<HTMLDivElement>('cluster-sheet').hidden = false;
  $<HTMLDivElement>('sheet-scrim').hidden = false;
  $<HTMLButtonElement>('cluster-close').focus({ preventScroll: true });
}

function closeCluster(): void {
  $<HTMLDivElement>('cluster-sheet').hidden = true;
  $<HTMLDivElement>('detail-sheet').hidden = true;
  $<HTMLDivElement>('sheet-scrim').hidden = true;
  restoreFocus();
}

$<HTMLButtonElement>('detail-close').addEventListener('click', closeDetail);
$<HTMLButtonElement>('cluster-close').addEventListener('click', closeCluster);
$<HTMLDivElement>('sheet-scrim').addEventListener('click', () => {
  closeDetail();
  closeCluster();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$<HTMLDivElement>('detail-sheet').hidden) closeDetail();
  else if (!$<HTMLDivElement>('cluster-sheet').hidden) closeCluster();
});
$<HTMLButtonElement>('detail-show-map').addEventListener('click', () => {
  if (!selected) return;
  switchView('map');
  requestAnimationFrame(() => {
    map.invalidateSize();
    map.setView([selected!.lat, selected!.lon], Math.max(map.getZoom(), 14));
    renderAll(false);
  });
});

/* ---------------- views ---------------- */
function switchView(view: 'map' | 'list' | 'stats'): void {
  currentView = view;
  document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  document.querySelectorAll<HTMLElement>('.view').forEach((s) => {
    s.classList.toggle('active', s.id === `view-${view}`);
  });
  if (view === 'map') {
    requestAnimationFrame(() => {
      map.invalidateSize();
      renderAll(false);
    });
  } else if (view === 'list') {
    renderList(currentFiltered());
  } else {
    renderStats();
  }
}
document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view as 'map' | 'list' | 'stats'));
});

/* ---------------- controls ---------------- */
for (const r of RANGES) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = r.label;
  btn.dataset.days = String(r.days);
  btn.className = r.days === rangeDays ? 'active' : '';
  btn.setAttribute('aria-pressed', String(r.days === rangeDays));
  btn.addEventListener('click', () => {
    rangeDays = r.days;
    listLimit = LIST_PAGE;
    rangeControl.querySelectorAll('button').forEach((b) => {
      const active = Number(b.dataset.days) === rangeDays;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    renderAll();
  });
  rangeControl.append(btn);
}

searchInput.addEventListener('input', () => {
  query = searchInput.value;
  listLimit = LIST_PAGE;
  // Chip counts depend only on the date range, not the query — no chip rebuild.
  renderAll(false);
});

$<HTMLButtonElement>('show-more').addEventListener('click', () => {
  listLimit += LIST_PAGE;
  renderList(currentFiltered());
});

/* ---------------- loading / cache / refresh ---------------- */
interface CacheShape { at: number; incidents: Incident[] }

function loadCache(): CacheShape | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheShape;
    if (!Array.isArray(parsed.incidents) || typeof parsed.at !== 'number') return null;
    // Validate every entry and drop duplicates — a corrupt/partial cache must
    // never crash rendering (bad coords, wrong types, stale schema).
    const seen = new Set<number>();
    const incidents = parsed.incidents.filter((i) => {
      if (!isValidIncident(i) || seen.has(i.id)) return false;
      seen.add(i.id);
      return true;
    });
    return { at: parsed.at, incidents };
  } catch {
    return null;
  }
}

function saveCache(): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), incidents } satisfies CacheShape));
  } catch {
    /* storage full/unavailable — cache is best-effort */
  }
}

function setUpdatedLabel(at: number | null, stale: boolean): void {
  if (at === null) {
    updatedLabel.textContent = 'No data yet — tap refresh';
    return;
  }
  const when = new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  updatedLabel.textContent = `${stale ? 'Cached from' : 'Updated'} ${when} · ${incidents.length} in 30d`;
}

let loadInFlight: Promise<void> | null = null;
let deepLinkHandled = false;

async function load(blocking: boolean): Promise<void> {
  if (loadInFlight) return loadInFlight;
  loadInFlight = doLoad(blocking);
  try {
    await loadInFlight;
  } finally {
    loadInFlight = null;
  }
}

async function doLoad(blocking: boolean): Promise<void> {
  if (blocking && incidents.length === 0) loadingOverlay.hidden = false;
  $<HTMLButtonElement>('refresh-btn').setAttribute('aria-busy', 'true');
  try {
    incidents = await fetchLast30Days();
    saveCache();
    errorBanner.hidden = true;
    setUpdatedLabel(Date.now(), false);
    listLimit = LIST_PAGE;
    renderAll();
    // Deep links (once per page load, so Refresh doesn't reopen sheets):
    // ?incident=<eventId>|first opens details; ?cluster=first opens the first
    // map cluster's chooser (handy for testing/sharing a spot).
    if (deepLinkHandled) return;
    deepLinkHandled = true;
    const params = new URLSearchParams(location.search);
    const incidentParam = params.get('incident');
    if (incidentParam) {
      const target =
        incidentParam === 'first'
          ? currentFiltered()[0]
          : incidents.find((i) => i.eventId === incidentParam);
      if (target) openDetail(target);
    } else if (params.get('cluster') === 'first' && firstClusterGroup) {
      openCluster(firstClusterGroup);
    }
  } catch {
    errorText.textContent = incidents.length
      ? 'Couldn’t refresh — showing the last loaded data.'
      : 'Couldn’t load incidents. Check your connection and retry.';
    errorBanner.hidden = false;
    setUpdatedLabel(incidents.length ? (loadCache()?.at ?? null) : null, true);
  } finally {
    loadingOverlay.hidden = true;
    $<HTMLButtonElement>('refresh-btn').removeAttribute('aria-busy');
  }
}

$<HTMLButtonElement>('refresh-btn').addEventListener('click', () => void load(false));
$<HTMLButtonElement>('error-retry').addEventListener('click', () => void load(false));

document.querySelectorAll<HTMLAnchorElement>('.official-link').forEach((link) => {
  link.addEventListener('click', async (e) => {
    e.preventDefault();
    if (Capacitor.isNativePlatform()) {
      await Browser.open({ url: OFFICIAL_URL });
    } else {
      window.open(OFFICIAL_URL, '_blank', 'noopener');
    }
  });
});

/* ---------------- boot ---------------- */
// Android back: sheets first, then back to the Map tab, then exit.
if (Capacitor.isNativePlatform()) {
  void App.addListener('backButton', () => {
    if (!$<HTMLDivElement>('detail-sheet').hidden) {
      closeDetail();
    } else if (!$<HTMLDivElement>('cluster-sheet').hidden) {
      closeCluster();
    } else if (currentView !== 'map') {
      switchView('map');
    } else {
      void App.exitApp();
    }
  });
}
const viewParam = new URLSearchParams(location.search).get('view');
if (viewParam === 'list' || viewParam === 'stats' || viewParam === 'map') {
  switchView(viewParam);
}
const cached = loadCache();
if (cached && cached.incidents.length) {
  incidents = cached.incidents;
  setUpdatedLabel(cached.at, true);
  renderAll();
  loadingOverlay.hidden = true;
  void load(false);
} else {
  void load(true);
}
