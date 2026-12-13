import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCategory,
  blockLocation,
  titleNature,
  buildQueryUrl,
  parseFeatures,
  fetchLast30Days,
  filterIncidents,
  countByCategory,
  byNature,
  RANGES,
  parseStartView,
  isValidIncident,
  type Incident,
} from './incidents.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);

function inc(partial: Partial<Incident>): Incident {
  return {
    id: 1,
    nature: 'TRAFFIC STOP',
    category: 'TRAFFIC',
    streetNo: 1400,
    streetOnly: 'SKYLINE BLVD',
    closedAt: NOW - DAY,
    eventId: '260001',
    reportNo: '',
    lat: 46.8,
    lon: -100.78,
    ...partial,
  };
}

test('normalizeCategory buckets known values and unknowns as OTHER, drops empty', () => {
  assert.equal(normalizeCategory('CRIME'), 'CRIME');
  assert.equal(normalizeCategory('TRAFFIC'), 'TRAFFIC');
  assert.equal(normalizeCategory('OTHER'), 'OTHER');
  assert.equal(normalizeCategory('SOMETHING_NEW'), 'OTHER');
  assert.equal(normalizeCategory(' crime '), 'CRIME');
  assert.equal(normalizeCategory(''), null);
  assert.equal(normalizeCategory(null), null);
  assert.equal(normalizeCategory(undefined), null);
  assert.equal(normalizeCategory(42), null);
});

test('blockLocation formats dashboard-style block, with safe fallbacks', () => {
  assert.equal(blockLocation(inc({})), '1400 BLK SKYLINE BLVD');
  assert.equal(blockLocation(inc({ streetNo: 1921 })), '1900 BLK SKYLINE BLVD');
  assert.equal(blockLocation(inc({ streetNo: null })), 'SKYLINE BLVD');
  assert.equal(blockLocation(inc({ streetNo: 0 })), 'SKYLINE BLVD');
  assert.equal(blockLocation(inc({ streetNo: null, streetOnly: '' })), 'Location unavailable');
  assert.equal(blockLocation(inc({ streetNo: 500, streetOnly: '' })), 'Location unavailable');
});

test('titleNature title-cases dashboard natures', () => {
  assert.equal(titleNature('TRAFFIC STOP'), 'Traffic Stop');
  assert.equal(titleNature('911 NON EMERGENCY'), '911 Non Emergency');
  assert.equal(titleNature(''), '');
  assert.equal(titleNature('  animal   call '), 'Animal Call');
});

test('buildQueryUrl uses exact dashboard where clause, 30d window and field whitelist', () => {
  const url = buildQueryUrl(NOW, 2000, 2000);
  const u = new URL(url);
  assert.equal(`${u.origin}${u.pathname}`, 'https://services1.arcgis.com/XxHmL09eFqJWI0gE/arcgis/rest/services/Incidents_Test/FeatureServer/0/query');
  const where = u.searchParams.get('where') ?? '';
  assert.ok(where.includes("agency = 'BPD '"), where);
  assert.ok(where.includes('CATEGORY IS NOT NULL'), where);
  assert.ok(where.includes("business <> 'BISMARCK POLICE DEPARTMENT'"), where);
  assert.ok(where.includes(`closed_date >= TIMESTAMP '2026-11-13 12:00:00'`), where);
  assert.equal(u.searchParams.get('outFields'), 'nature,CATEGORY,streetno,streetonly,closed_date,inci_id,case_id,OBJECTID');
  assert.equal(u.searchParams.get('resultOffset'), '2000');
  assert.equal(u.searchParams.get('resultRecordCount'), '2000');
  assert.equal(u.searchParams.get('returnGeometry'), 'true');
  assert.equal(u.searchParams.get('outSR'), '4326');
  assert.ok(!/caller|unitassign|callernm/i.test(url), 'must never request sensitive fields');
});

test('parseFeatures maps, drops geometry-less/empty-category rows, dedupes by OBJECTID', () => {
  const json = {
    features: [
      { attributes: { OBJECTID: 1, nature: 'THEFT', CATEGORY: 'CRIME', streetno: 1400, streetonly: 'SKYLINE BLVD', closed_date: NOW - DAY, inci_id: 'E1', case_id: 'R1' }, geometry: { x: -100.7, y: 46.8 } },
      { attributes: { OBJECTID: 1, nature: 'DUPE', CATEGORY: 'CRIME', streetno: 1, streetonly: 'X ST', closed_date: NOW, inci_id: 'E1b', case_id: '' }, geometry: { x: -100.7, y: 46.8 } },
      { attributes: { OBJECTID: 2, nature: 'NO GEO', CATEGORY: 'CRIME', streetno: 1, streetonly: 'X ST', closed_date: NOW, inci_id: 'E2', case_id: '' }, geometry: null },
      { attributes: { OBJECTID: 3, nature: 'NO CAT', CATEGORY: '', streetno: 1, streetonly: 'X ST', closed_date: NOW, inci_id: 'E3', case_id: '' }, geometry: { x: -100.7, y: 46.8 } },
      { attributes: { OBJECTID: 4, nature: 'NEW CAT', CATEGORY: 'FUTURE_CAT', streetno: null, streetonly: '', closed_date: null, inci_id: 'E4', case_id: null }, geometry: { x: -100.71, y: 46.81 } },
    ],
  };
  const out = parseFeatures(json);
  assert.equal(out.length, 2);
  assert.equal(out[0].id, 1);
  assert.equal(out[0].reportNo, 'R1');
  assert.equal(out[1].category, 'OTHER');
  assert.equal(out[1].closedAt, null);
  assert.equal(out[1].eventId, 'E4');
});

test('filterIncidents applies range, category and search; invalid dates excluded from ranged views', () => {
  const list = [
    inc({ id: 1, closedAt: NOW - 1_000, nature: 'TRAFFIC STOP', streetOnly: 'SKYLINE BLVD' }),
    inc({ id: 2, closedAt: NOW - 2 * DAY, nature: 'THEFT', category: 'CRIME', streetOnly: 'MAIN ST' }),
    inc({ id: 3, closedAt: NOW - 20 * DAY, nature: 'ANIMAL CALL', category: 'OTHER', streetOnly: 'SKYLINE BLVD' }),
    inc({ id: 4, closedAt: null, nature: 'FOLLOW UP', category: 'OTHER', streetOnly: 'MAIN ST' }),
  ];
  assert.deepEqual(filterIncidents(list, { rangeDays: 1, nowMs: NOW }).map((i) => i.id), [1]);
  assert.deepEqual(filterIncidents(list, { rangeDays: 7, nowMs: NOW }).map((i) => i.id), [1, 2]);
  assert.deepEqual(filterIncidents(list, { rangeDays: 30, category: 'OTHER', nowMs: NOW }).map((i) => i.id), [3]);
  assert.deepEqual(filterIncidents(list, { rangeDays: null, query: 'skyline', nowMs: NOW }).map((i) => i.id), [1, 3]);
  assert.deepEqual(filterIncidents(list, { rangeDays: null, query: 'traffic stop', nowMs: NOW }).map((i) => i.id), [1]);
  assert.deepEqual(filterIncidents(list, { rangeDays: null, query: 'no match', nowMs: NOW }), []);
});

test('countByCategory and byNature aggregate the filtered set', () => {
  const list = [
    inc({ id: 1, category: 'CRIME', nature: 'THEFT' }),
    inc({ id: 2, category: 'CRIME', nature: 'THEFT' }),
    inc({ id: 3, category: 'CRIME', nature: 'VANDALISM' }),
    inc({ id: 4, category: 'TRAFFIC', nature: 'TRAFFIC STOP' }),
  ];
  assert.deepEqual(countByCategory(list), { CRIME: 3, TRAFFIC: 1, OTHER: 0, total: 4 });
  const crime = byNature(list, 'CRIME');
  assert.equal(crime[0].nature, 'THEFT');
  assert.equal(crime[0].count, 2);
  assert.ok(Math.abs(crime[0].pct - 66.7) < 0.11);
  assert.equal(byNature(list, 'OTHER').length, 0);
});

test('RANGES matches the dashboard date selector', () => {
  assert.deepEqual(RANGES, [
    { label: '24H', days: 1 },
    { label: '3D', days: 3 },
    { label: '7D', days: 7 },
    { label: '14D', days: 14 },
    { label: '30D', days: 30 },
  ]);
});

test('parseStartView defaults to Bismarck when params are missing or invalid', () => {
  assert.deepEqual(parseStartView(''), { center: [46.82, -100.73], zoom: 13 });
  assert.deepEqual(parseStartView('?view=map'), { center: [46.82, -100.73], zoom: 13 });
  assert.deepEqual(parseStartView('?lat=46.8'), { center: [46.82, -100.73], zoom: 13 });
  assert.deepEqual(parseStartView('?lat=999&lon=0&zoom=99'), { center: [46.82, -100.73], zoom: 13 });
  assert.deepEqual(parseStartView('?lat=abc&lon=-100&zoom=13'), { center: [46.82, -100.73], zoom: 13 });
});

test('parseStartView accepts a valid lat/lon/zoom deep link', () => {
  assert.deepEqual(parseStartView('?lat=46.802&lon=-100.782&zoom=18'), {
    center: [46.802, -100.782],
    zoom: 18,
  });
  assert.equal(parseStartView('?zoom=20').zoom, 20);
  assert.equal(parseStartView('?zoom=2').zoom, 13);
});

test('isValidIncident accepts well-formed incidents and rejects malformed cache entries', () => {
  const good = inc({});
  assert.equal(isValidIncident(good), true);
  assert.equal(isValidIncident(inc({ closedAt: null, streetNo: null, reportNo: '' })), true);
  assert.equal(isValidIncident(null), false);
  assert.equal(isValidIncident('incident'), false);
  assert.equal(isValidIncident({ ...good, id: 'x' }), false);
  assert.equal(isValidIncident({ ...good, lat: NaN }), false);
  assert.equal(isValidIncident({ ...good, lat: 999 }), false);
  assert.equal(isValidIncident({ ...good, lon: Infinity }), false);
  assert.equal(isValidIncident({ ...good, category: 'BOGUS' }), false);
  assert.equal(isValidIncident({ ...good, nature: 42 }), false);
  assert.equal(isValidIncident({ ...good, closedAt: '2026-12-13' }), false);
  assert.equal(isValidIncident({ ...good, eventId: 123 }), false);
  assert.equal(isValidIncident({ ...good, streetNo: '1400' }), false);
  const { reportNo: _drop, ...missing } = good;
  assert.equal(isValidIncident(missing), false);
});

test('fetchLast30Days paginates and dedupes across pages', async () => {
  const mk = (id: number) => ({
    attributes: { OBJECTID: id, nature: 'THEFT', CATEGORY: 'CRIME', streetno: 100, streetonly: 'MAIN ST', closed_date: NOW - DAY, inci_id: `E${id}`, case_id: '' },
    geometry: { x: -100.7, y: 46.8 },
  });
  const pages: Record<string, unknown> = {
    '0': { features: [mk(1), mk(2)] },
    '2': { features: [mk(2), mk(3)] },
    '4': { features: [mk(4)] },
  };
  const offsets: string[] = [];
  const fakeFetchJson = async (url: string) => {
    const off = new URL(url).searchParams.get('resultOffset') ?? '0';
    offsets.push(off);
    return pages[off];
  };
  const out = await fetchLast30Days(fakeFetchJson, NOW, 2);
  assert.deepEqual(out.map((i) => i.id), [1, 2, 3, 4]);
  assert.deepEqual(offsets, ['0', '2', '4']);
});
