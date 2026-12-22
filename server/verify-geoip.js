import { geoDatabaseDiagnostics } from "./visitor-location.js";

console.log(
  JSON.stringify({
    event: "geo_database_build_check",
    ...geoDatabaseDiagnostics,
  }),
);

if (
  !geoDatabaseDiagnostics.geoDatabaseAvailable ||
  !geoDatabaseDiagnostics.geoDatabasePathConfigured ||
  !geoDatabaseDiagnostics.geoReaderInitialized
) {
  console.error("GeoIP database verification failed.");
  process.exitCode = 1;
}
