export type Category = 'CRIME' | 'TRAFFIC' | 'OTHER';
export type CategoryFilter = 'ALL' | Category;

export interface Incident {
  id: number;
  nature: string;
  category: Category;
  streetNo: number | null;
  streetOnly: string;
  closedAt: number | null;
  eventId: string;
  reportNo: string;
  lat: number;
  lon: number;
}

/** Runtime shape check for incidents restored from the on-device cache. */
export function isValidIncident(v: unknown): v is Incident {
  if (v === null || typeof v !== 'object') return false;
  const i = v as Record<string, unknown>;
  const finiteOrNull = (x: unknown) =>
    x === null || (typeof x === 'number' && Number.isFinite(x));
  return (
    typeof i.id === 'number' &&
    Number.isFinite(i.id) &&
    typeof i.nature === 'string' &&
    (i.category === 'CRIME' || i.category === 'TRAFFIC' || i.category === 'OTHER') &&
    finiteOrNull(i.streetNo) &&
    typeof i.streetOnly === 'string' &&
    finiteOrNull(i.closedAt) &&
    typeof i.eventId === 'string' &&
    typeof i.reportNo === 'string' &&
    typeof i.lat === 'number' &&
    Number.isFinite(i.lat) &&
    Math.abs(i.lat) <= 90 &&
    typeof i.lon === 'number' &&
    Number.isFinite(i.lon) &&
    Math.abs(i.lon) <= 180
  );
}

export const DAY_MS = 86_400_000;

export const RANGES: { label: string; days: number }[] = [
  { label: '24H', days: 1 },
  { label: '3D', days: 3 },
  { label: '7D', days: 7 },
  { label: '14D', days: 14 },
  { label: '30D', days: 30 },
];

export interface StartView {
  center: [number, number];
  zoom: number;
}

/** Parse ?lat=&lon=&zoom= for a shareable map view; defaults to Bismarck at zoom 13. */
export function parseStartView(search: string): StartView {
  const fallback: StartView = { center: [46.82, -100.73], zoom: 13 };
  const params = new URLSearchParams(search);
  const latRaw = params.get('lat');
  const lonRaw = params.get('lon');
  const zoomRaw = params.get('zoom');
  let center = fallback.center;
  if (latRaw !== null && lonRaw !== null) {
    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      center = [lat, lon];
    }
  }
  let zoom = fallback.zoom;
  if (zoomRaw !== null) {
    const z = Number(zoomRaw);
    if (Number.isFinite(z) && z >= 3 && z <= 20) zoom = z;
  }
  return { center, zoom };
}

export const SERVICE_URL =
  'https://services1.arcgis.com/XxHmL09eFqJWI0gE/arcgis/rest/services/Incidents_Test/FeatureServer/0/query';

// Dashboard layer definition expression, replicated exactly, plus the 30-day window.
export const BASE_WHERE =
  "agency = 'BPD ' AND CATEGORY IS NOT NULL AND business <> 'BISMARCK POLICE DEPARTMENT'";

const OUT_FIELDS = 'nature,CATEGORY,streetno,streetonly,closed_date,inci_id,case_id,OBJECTID';

export function normalizeCategory(raw: unknown): Category | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toUpperCase();
  if (!v) return null;
  if (v === 'CRIME' || v === 'TRAFFIC') return v;
  return 'OTHER';
}

export function blockLocation(i: { streetNo: number | null; streetOnly: string }): string {
  const street = (i.streetOnly ?? '').trim();
  if (i.streetNo !== null && i.streetNo > 0 && street) {
    return `${Math.floor(i.streetNo / 100) * 100} BLK ${street}`;
  }
  if (street) return street;
  return 'Location unavailable';
}

export function titleNature(s: string): string {
  return (s ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function timestampLiteral(ms: number): string {
  // This service rejects epoch-ms date comparisons; it requires TIMESTAMP '...'.
  return `'${new Date(ms).toISOString().replace('T', ' ').slice(0, 19)}'`;
}

export function buildQueryUrl(nowMs: number, offset: number, pageSize = 2000): string {
  const params = new URLSearchParams({
    where: `${BASE_WHERE} AND closed_date >= TIMESTAMP ${timestampLiteral(nowMs - 30 * DAY_MS)}`,
    outFields: OUT_FIELDS,
    orderByFields: 'closed_date DESC',
    returnGeometry: 'true',
    outSR: '4326',
    resultRecordCount: String(pageSize),
    resultOffset: String(offset),
    f: 'json',
  });
  return `${SERVICE_URL}?${params.toString()}`;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

export function parseFeatures(json: unknown): Incident[] {
  const features = Array.isArray(asRecord(json).features) ? (asRecord(json).features as unknown[]) : [];
  const seen = new Set<number>();
  const out: Incident[] = [];
  for (const f of features) {
    const rec = asRecord(f);
    const a = asRecord(rec.attributes);
    const g = asRecord(rec.geometry);
    const id = typeof a.OBJECTID === 'number' ? a.OBJECTID : Number(a.OBJECTID);
    const lon = typeof g.x === 'number' ? g.x : NaN;
    const lat = typeof g.y === 'number' ? g.y : NaN;
    const category = normalizeCategory(a.CATEGORY);
    if (!Number.isFinite(id) || !Number.isFinite(lat) || !Number.isFinite(lon) || !category) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      nature: typeof a.nature === 'string' ? a.nature : '',
      category,
      streetNo: typeof a.streetno === 'number' ? a.streetno : null,
      streetOnly: typeof a.streetonly === 'string' ? a.streetonly : '',
      closedAt: typeof a.closed_date === 'number' ? a.closed_date : null,
      eventId: a.inci_id != null ? String(a.inci_id) : '',
      reportNo: a.case_id != null ? String(a.case_id).trim() : '',
      lat,
      lon,
    });
  }
  return out;
}

type FetchJson = (url: string) => Promise<unknown>;

async function defaultFetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`ArcGIS request failed (${res.status})`);
  return res.json();
}

export async function fetchLast30Days(
  fetchJson: FetchJson = defaultFetchJson,
  nowMs: number = Date.now(),
  pageSize = 2000,
): Promise<Incident[]> {
  const all: Incident[] = [];
  const seen = new Set<number>();
  for (let offset = 0, page = 0; page < 20; page += 1, offset += pageSize) {
    const json = await fetchJson(buildQueryUrl(nowMs, offset, pageSize));
    const err = asRecord(json).error;
    if (err) {
      const msg = asRecord(err).message;
      throw new Error(typeof msg === 'string' ? msg : 'ArcGIS query failed');
    }
    const rawCount = Array.isArray(asRecord(json).features) ? (asRecord(json).features as unknown[]).length : 0;
    for (const inc of parseFeatures(json)) {
      if (!seen.has(inc.id)) {
        seen.add(inc.id);
        all.push(inc);
      }
    }
    if (rawCount < pageSize) break;
  }
  return all;
}

export interface FilterOptions {
  rangeDays: number | null;
  category?: CategoryFilter;
  query?: string;
  nowMs: number;
}

export function filterIncidents(list: Incident[], opts: FilterOptions): Incident[] {
  const category = opts.category ?? 'ALL';
  const q = (opts.query ?? '').trim().toLowerCase();
  const cutoff = opts.rangeDays !== null ? opts.nowMs - opts.rangeDays * DAY_MS : null;
  return list.filter((i) => {
    if (cutoff !== null && (i.closedAt === null || i.closedAt < cutoff)) return false;
    if (category !== 'ALL' && i.category !== category) return false;
    if (q) {
      const hay = `${i.nature} ${i.streetOnly}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function countByCategory(list: Incident[]): Record<Category, number> & { total: number } {
  const counts: Record<Category, number> = { CRIME: 0, TRAFFIC: 0, OTHER: 0 };
  for (const i of list) counts[i.category] += 1;
  return { ...counts, total: list.length };
}

export function byNature(list: Incident[], category: Category): { nature: string; count: number; pct: number }[] {
  const inCat = list.filter((i) => i.category === category);
  const map = new Map<string, number>();
  for (const i of inCat) {
    const key = i.nature.trim() || 'Unknown';
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  const total = inCat.length;
  return [...map.entries()]
    .map(([nature, count]) => ({ nature, count, pct: total ? Math.round((count / total) * 1000) / 10 : 0 }))
    .sort((a, b) => b.count - a.count || a.nature.localeCompare(b.nature));
}
