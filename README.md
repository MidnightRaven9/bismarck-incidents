# Bismarck Incidents

Android app that rebuilds the City of Bismarck's
[Police Incidents Dashboard](https://bismarck.maps.arcgis.com/apps/dashboards/b2e6a2b4ff9f4e9bb0ce4049f0fee806)
as a fast, native-style app — in a neon purple “staticvoidcore” skin
(emo / retro / Y2K / glitchwave / vaporwave).

Browse recent Bismarck PD incidents on a clustered dark map, in a searchable
list, or as category statistics — all from the same public city data the
dashboard uses. Fetched once for the last 30 days, then every date-range,
category, and search filter runs instantly on-device.

![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6) ![Vite](https://img.shields.io/badge/Vite-6-646CFF) ![Capacitor](https://img.shields.io/badge/Capacitor-9-119EEA) ![Leaflet](https://img.shields.io/badge/Leaflet-1.9-199900) ![Android](https://img.shields.io/badge/Android-APK-3DDC84) ![License](https://img.shields.io/badge/License-MIT-green)

![Incident map](screenshots/map-mobile.png) ![Incidents list](screenshots/list-mobile.png) ![Statistics](screenshots/stats-mobile.png)

## Features

- **Map** — clustered, colour-coded markers (Crime = hot pink, Traffic = cyan,
  Service = violet) over Esri satellite imagery with street labels, zoomable
  to street level (zoom 20). Tap a cluster to zoom in — clusters whose
  incidents share one offset location (or small clusters) open a chooser list
  instead, since those incidents can never separate by zooming; tap a marker
  for details.
- **Incidents** — newest-first list with search by nature or street. Details
  show only what the public dashboard shows: incident nature, category,
  block-level location (`1400 BLK SKYLINE BLVD`), date/time, Event ID, and
  Report # when present.
- **Stats** — Crimes / Traffic / Service counts plus incidents-by-nature
  rankings with counts and percentages for the selected range.
- **Filters** — 24H / 3D / 7D / 14D / 30D date ranges on `closed_date` and
  Crime / Traffic / Service categories, replicating the dashboard's selectors.
- **Offline-friendly** — the last fetch is cached on-device and labelled with
  its timestamp; the app needs internet only to refresh.

## Android APK

Download the signed release build from
[GitHub Releases](https://github.com/MidnightRaven9/bismarck-incidents/releases)
(`Bismarck-Incidents-release.apk`, ~1.3 MB), or grab the identical copy in
[`releases/`](releases/Bismarck-Incidents-release.apk).

1. Download the APK on your phone.
2. Tap it and allow “install unknown apps” for your browser/files app if asked.
3. Open **Bismarck Incidents** — internet is required to load fresh incidents.

Requirements: Android 8.0 (API 26) or newer. Package `app.bismarck.incidents`, v1.0.4.

## Quick start (web)

```bash
git clone https://github.com/MidnightRaven9/bismarck-incidents.git
cd bismarck-incidents
pnpm install
pnpm dev        # http://localhost:5173
```

The only automated tests are the data-layer unit tests
(`node --test src/lib/incidents.test.ts`, Node's built-in runner):

```bash
pnpm test
pnpm build      # tsc --noEmit + vite build -> dist/
```

Requirements: Node.js 24+ (for TypeScript-stripping in the tests) and pnpm.

## Build the APK from source

```bash
pnpm install
pnpm build
npx cap sync android
# JDK 21 and an Android SDK with platform 37 installed:
cd android && bash gradlew assembleRelease
```

Release signing is wired through `android/keystore.properties`
(see `android/keystore.properties.example`); the file is gitignored and a
release keystore must never be committed. The official release APK was
built with JDK 21 against Android SDK 37 and verified with `apksigner` (v2).

## Data & privacy

- **Source:** City of Bismarck GIS — the dashboard's underlying public
  `Incidents_Test` FeatureServer on ArcGIS Online. Layer filters replicate
  the dashboard exactly (`agency = 'BPD '`, non-null category, city PD
  records excluded).
- **Fields requested:** only `nature`, `CATEGORY`, `streetno`, `streetonly`,
  `closed_date`, `inci_id`, `case_id`, plus geometry. The service schema also
  contains sensitive CAD fields (caller names/numbers, unit assignments,
  notes) — this app never requests or displays them.
- **No accounts, no analytics, no ads, no tracking.** Network traffic goes to
  the city's ArcGIS service and Esri's tile servers only.
- **Locations are intentionally offset** by the City and shown at block level;
  they are not precise incident addresses.

## Limitations

- Rolling 30-day window, matching the source service; older incidents age out.
- Requires internet to refresh; cached data can be stale (timestamp shown).
- Unofficial app — not affiliated with the City of Bismarck or its Police
  Department. For the official source, use the
  [dashboard](https://bismarck.maps.arcgis.com/apps/dashboards/b2e6a2b4ff9f4e9bb0ce4049f0fee806).

## Project structure

```
src/lib/incidents.ts      Data layer: query building, parsing, filtering, counts (tested)
src/lib/incidents.test.ts Unit tests for the data layer
src/main.ts               App shell: Leaflet map, list, stats, detail sheet
src/style.css             Neon purple staticvoidcore theme
android/                  Capacitor Android project (signing via keystore.properties)
screenshots/              App screenshots (headless Chromium, 412×915)
docs/superpowers/         Design spec and implementation plan
```

## License

MIT — see [LICENSE](LICENSE). This covers the app code only; incident data
belongs to the City of Bismarck / Bismarck GIS and map tiles to Esri and
OpenStreetMap contributors.
