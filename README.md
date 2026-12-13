# Bismarck Incidents

Unofficial Android app that rebuilds the City of Bismarck's
[Police Incidents Dashboard](https://bismarck.maps.arcgis.com/apps/dashboards/b2e6a2b4ff9f4e9bb0ce4049f0fee806)
as a fast, native-style app — neon purple “staticvoidcore” edition.

- **Map** — clustered Crime / Traffic / Service markers on a dark basemap
- **Incidents** — searchable, newest-first list (block-level locations only)
- **Stats** — counts and incidents-by-nature rankings per category

Data comes from the same public ArcGIS service the dashboard uses
(`Incidents_Test` FeatureServer), fetched once for the last 30 days;
date-range (24H–30D), category and search filters run on-device.
Incident locations are intentionally offset by the City and are not exact
addresses. Not affiliated with the City of Bismarck or its Police Department.

## Build

```bash
pnpm install
pnpm test          # data-layer unit tests (node --test)
pnpm build         # tsc + vite -> dist/
npx cap sync android
cd android && bash gradlew assembleRelease   # JDK 21, ANDROID_HOME set
```

Signed release APK: `releases/Bismarck-Incidents-release.apk`
(package `app.bismarck.incidents`, v1.0.0). Signing credentials live in
gitignored `android/keystore.properties`; the keystore itself is kept
outside the repo.

Design and plan: `docs/superpowers/specs/` and `docs/superpowers/plans/`.
Screenshots: `screenshots/` (headless Chromium, 412×915).
