# Bismarck Police Incidents — Android app design

Date: 2026-12-13
Status: awaiting owner approval
Source dashboard: https://bismarck.maps.arcgis.com/apps/dashboards/b2e6a2b4ff9f4e9bb0ce4049f0fee806
("Police Incidents Dashboard", City of Bismarck GIS, public)

## Intent and why

The owner wants the ArcGIS dashboard above as an installable Android app.
They chose a rebuilt, native-style app over a WebView wrapper (see Approaches),
so the APK should feel like a purpose-built mobile app: fast map, incident
list, and category statistics, all from the same public data the dashboard uses.

## Verified facts about the source (inspected 2026-12-13)

- Dashboard item `b2e6a2b4ff9f4e9bb0ce4049f0fee806`, title "Police Incidents
  Dashboard", public, mobile view exists.
- Web map item `785e871c95204b6e9f74f9723d7338cb` ("Law Incidents Map"),
  basemap "Dark Gray Canvas", extent approx. lon -100.977..-100.483,
  lat 46.719..46.922 (Bismarck, ND).
- Incident layer URL:
  `https://services1.arcgis.com/XxHmL09eFqJWI0gE/arcgis/rest/services/Incidents_Test/FeatureServer/0`
- Dashboard layer definition expression (must be replicated exactly):
  `agency = 'BPD ' AND CATEGORY IS NOT NULL AND business <> 'BISMARCK POLICE DEPARTMENT'`
- Categories (`CATEGORY`): `CRIME`, `TRAFFIC`, `OTHER` (shown as "Service").
  Counts under the definition expression in the trailing 30 days at inspection:
  CRIME 838, TRAFFIC 2,141, OTHER 1,825 (total 4,804; raw layer has ~13,952 rows).
- Date filter (dashboard selector): 24 Hours / 3 / 7 / 14 / 30 Days on
  `closed_date`. Desktop default is 30 Days; mobile default is 24 Hours.
- Charts: pie charts grouped by `nature` within each category (slices <1–2% grouped).
- Popup shown by the dashboard, and nothing more:
  - Location: `Round(floor(streetno/100)*100) + " BLK " + streetonly`
    (block-level only, e.g. "1400 BLK SKYLINE BLVD")
  - Event ID: `inci_id`
  - Report #: `case_id`
- Dashboard disclaimer (must carry over): incident locations are intentionally
  offset/clustered and are *not* a precise location for the incident.

## Goals

1. Installable, signed Android APK (sideloadable) named "Bismarck Incidents".
2. One fetch of the last 30 days of incidents (public fields only, see
   Privacy), then all date/category/search filtering happens on-device —
   instant switching between 24h/3d/7d/14d/30d, Crime/Traffic/Service.
3. Map-first experience: clustered, colour-coded markers over a dark basemap
   matching the city's "Dark Gray Canvas" look, centred on Bismarck.
4. Incident list (newest first) with search by nature or street.
5. Statistics per category: total counts plus incidents-by-nature breakdown
   (top items with counts/percentages; bar-style on mobile instead of pies).
6. Incident detail (tap marker or list row): nature, category, block-level
   location, date/time, Event ID, Report # (when present), offset disclaimer.
7. Clear empty/loading/error states; manual refresh; link to the official
   dashboard; "not an official app" attribution to City of Bismarck GIS data.

## Non-goals

- No WebView wrapper of the ArcGIS dashboard (rejected by owner).
- No login, accounts, push notifications, or alerting.
- No editing/reporting incidents; read-only.
- No Play Store submission in v1 (signed sideload APK; store-ready if wanted later).
- No offline background sync guarantee; app needs internet to refresh
  (last fetched data may be cached on-device for instant reopen — builder's call).

## Anti-goals (failure even if it "works")

- Showing any field the public dashboard does not show. The service schema
  contains sensitive CAD fields (caller name/phone/address, unit assignments,
  notes, etc.). We must never request or display them — anti-goal is a privacy leak.
- Presenting block/offset locations as exact incident addresses.
- Presenting the app as an official City of Bismarck / BPD product.

## Constraints

- Data source is a public ArcGIS REST service; no API key, no login.
  Service `maxRecordCount` is 2000, so the 30-day pull must paginate
  (`resultOffset`/`resultRecordCount`) or use `returnAllRecords` — builder
  verifies against the live service and caps rows fetched (expect ~5k).
- Only whitelisted fields may be requested:
  `nature, CATEGORY, streetno, streetonly, closed_date, inci_id, case_id`
  plus `OBJECTID` and point geometry (4326).
- Build environment is this Termux/Android host: JDK 21, Android SDK in
  `$HOME/android-sdk` (platform 37 installed for a prior Capacitor project),
  pnpm/npm available. Proven sequence from EDM-Remix-Studio:
  web build → `cap sync` → `gradlew assembleRelease`.
- App must work in a stock Android WebView (Capacitor) with JS enabled,
  tiny bundle besides the map library.

## Approaches considered

1. **WebView wrapper** (Capacitor loads the dashboard URL fullscreen).
   Pros: identical, zero replication risk, ships in minutes.
   Cons: owner rejected it — heavy ArcGIS page, website-feel, internet-only startup.
2. **Rebuilt app on the same FeatureServer with Leaflet (CHOSEN).**
   Pros: purpose-built mobile UX (map/list/stats), one cached 30-day fetch,
   instant filters, small APK, no API key. Cons: we own replication of the
   dashboard's filter/category/popup logic (mitigated by the verified facts above).
3. **Rebuilt app with the ArcGIS JS API / native Kotlin + maps SDK.**
   Pros: closest to Esri rendering. Cons: ArcGIS JS is a heavy CDN dependency
   (bad offline/WebView behaviour, version churn); native Kotlin maps SDKs are
   not in the proven toolchain here and add build risk for no visible gain.

Chosen stack (builder's call, stated plainly): Capacitor + Vite + TypeScript
(vanilla, no framework) + Leaflet bundled locally with grid marker clustering
implemented in-app. Tiles: CARTO dark basemap (no key), purple-tinted via CSS
filter/vignette. Colour coding (neon palette, below): CRIME = hot pink
`#ff2d95`, TRAFFIC = cyan `#00e5ff`, OTHER/Service = violet `#b967ff`.

## Aesthetic (owner-added 2026-12-13)

Neon / emo / retro / Y2K / glitchwave / vaporwave / purple "staticvoidcore":

- Base: near-black purple void (`#0b0614`–`#170a2e`), panels `#1c0f38` with
  1px neon-violet borders, subtle scanline + static-noise overlay and vignette.
- Chrome Y2K title: heavy italic gradient text (cyan → violet → hot pink)
  with RGB-split glitch shadow on the header title only; monospace (ui-monospace)
  for data/timestamps; vaporwave sunset gradient divider (pink→orange→cyan).
- Glow is purposeful: selected tab/chip, active category, map markers/clusters,
  focus rings. Body text stays near-white lavender (`#f2ecff` on `#0b0614`,
  AA contrast); neon colours are for large/bold/accent use, never small body text.
- Motion: short glitch flicker on load/refresh only; all animation disabled
  under `prefers-reduced-motion`. No emoji icons — inline SVG icons.
- Launcher icon: neon pink/violet shield-pin badge on deep-purple void.

## Screens / behaviour (the design)

Bottom navigation, three tabs:

- **Map** (default): header with title + count chips (Total/Crime/Traffic/Service
  for the current range); date-range segmented control (24H, 3D, 7D, 14D, 30D,
  default 30D — the desktop dashboard default and the full fetched window);
  clustered Leaflet map; tapping a cluster zooms in; tapping a marker or a
  list item below opens the detail card. "My location" button if permission
  is granted (optional; WebView geolocation — builder enables only if trivial).
- **Incidents**: search box (nature or street), same date/category filters,
  newest-first list rows (nature, category badge, block location, relative
  time). Tap → detail card (and a "show on map" action switching to Map tab).
- **Stats**: category tabs (Crimes / Traffic / Service, mirroring the
  dashboard's mobile tabs); big count for the selected date range; ranked
  by-nature bars with count + %; tapping a nature filters Map + Incidents.

Refresh button re-fetches the 30-day window; "Last updated <time>" shown.
Error state (offline/fetch failure) shows a retry panel, keeping cached
data visible if any. Footer/about line: source link to the official
dashboard, City of Bismarck GIS attribution, offset-location disclaimer,
"Unofficial app — not affiliated with the City of Bismarck or its Police
Department."

## Decisions made by the owner

- Build approach: rebuilt native-style app (not a WebView wrapper).
- Aesthetic: neon, emo, retro, Y2K, glitchwave, vaporwave, purple staticvoidcore (see above).

## Builder's calls (open, settle during implementation)

- Clustering: library vs simple grid clustering in code.
- On-device cache of last fetch (localStorage) and its staleness label.
- Package id: `app.bismarck.incidents` (neutral; avoids implying an official
  BPD app). App name: "Bismarck Incidents". Version 1.0.0.
- Signing: new release keystore for this app in `$HOME`, credentials in
  gitignored `android/keystore.properties`, password reported to the owner
  in chat (never stored in memory/docs), following the EDM-Remix-Studio precedent.
- App icon: simple generated badge (shield/map-pin + "B") — no fetched assets.

## Acceptance criteria

- `vite build` + Capacitor sync produce a signed release APK at
  `releases/Bismarck-Incidents-release.apk` (and a copy in `/sdcard/Download`).
- APK verifies with `apksigner`/SDK tools; package, version, label correct.
- Unit tests (node --test) cover: block-location formatting, 30-day window
  filter, category counts/by-nature aggregation, search filter — matching
  counts spot-checked against live service queries.
- Live smoke check of the built web app's data layer against the real
  FeatureServer (counts by category for 24h/30d) before packaging.
- No sensitive service fields are requested anywhere in the code (grep audit).
