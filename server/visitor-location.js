import { existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import geoip from "geoip-lite";
import ipaddr from "ipaddr.js";

const require = createRequire(import.meta.url);
const geoipLibraryDirectory = dirname(require.resolve("geoip-lite"));
const GEOIP_PROBE_IP = "207.97.227.239";
const GEOIP_FILES = [
  "geoip-city.dat",
  "geoip-city6.dat",
  "geoip-city-names.dat",
  "geoip-country.dat",
  "geoip-country6.dat",
];

export function resolveGeoDatabasePath(env = process.env) {
  return resolve(geoipLibraryDirectory, env.GEODATADIR || "../data/");
}

export function getGeoDatabaseDiagnostics({
  dataDirectory = resolveGeoDatabasePath(),
  fileExists = existsSync,
  fileStat = statSync,
  lookup = geoip.lookup,
} = {}) {
  const geoDatabasePathConfigured =
    typeof dataDirectory === "string" && dataDirectory.trim().length > 0;
  const geoDatabaseAvailable =
    geoDatabasePathConfigured &&
    GEOIP_FILES.every((file) => {
      try {
        const filePath = resolve(dataDirectory, file);
        return fileExists(filePath) && fileStat(filePath).size > 0;
      } catch {
        return false;
      }
    });

  let geoReaderInitialized = false;
  if (geoDatabaseAvailable && typeof lookup === "function") {
    try {
      geoReaderInitialized = Boolean(lookup(GEOIP_PROBE_IP)?.country);
    } catch {
      geoReaderInitialized = false;
    }
  }

  return {
    geoDatabaseAvailable,
    geoDatabasePathConfigured,
    geoReaderInitialized,
  };
}

export const geoDatabaseDiagnostics = Object.freeze(
  getGeoDatabaseDiagnostics(),
);

export function normalizeClientIp(rawIp) {
  if (typeof rawIp !== "string" || !rawIp.trim()) {
    return { address: null, clientIpClass: "missing" };
  }

  try {
    let address = ipaddr.parse(rawIp.trim());
    if (address.kind() === "ipv6" && address.isIPv4MappedAddress()) {
      address = address.toIPv4Address();
    }
    return {
      address: address.toString(),
      clientIpClass: address.range() === "unicast" ? "public" : "private",
    };
  } catch {
    return { address: null, clientIpClass: "invalid" };
  }
}

export function isLoopbackIp(rawIp) {
  if (typeof rawIp !== "string" || !rawIp.trim()) return false;
  try {
    let address = ipaddr.parse(rawIp.trim());
    if (address.kind() === "ipv6" && address.isIPv4MappedAddress()) {
      address = address.toIPv4Address();
    }
    return address.range() === "loopback";
  } catch {
    return false;
  }
}

export function hasAnalyticsConsent(req) {
  const cookies = (req.get("cookie") || "")
    .split(";")
    .map((cookie) => cookie.trim());
  if (cookies.includes("kl-analytics-consent=declined")) return false;
  return cookies.includes("kl-analytics-consent=accepted");
}

export function getClientIpFromRequest(req) {
  const forwardedAddresses = Array.isArray(req.ips) ? req.ips : [];
  const rawIp = req.ip || req.socket?.remoteAddress || "";
  return {
    ...normalizeClientIp(rawIp),
    clientIpSource:
      forwardedAddresses.length > 0 ? "x-forwarded-for" : "socket",
  };
}

export function lookupApproximateLocation(
  ip,
  lookup = geoip.lookup,
  databaseStatus = geoDatabaseDiagnostics,
) {
  const normalized = normalizeClientIp(ip);
  if (normalized.clientIpClass !== "public") {
    return { location: null, geoLookupStatus: "invalid_ip" };
  }
  if (
    !databaseStatus.geoDatabaseAvailable ||
    !databaseStatus.geoReaderInitialized
  ) {
    return { location: null, geoLookupStatus: "database_unavailable" };
  }

  let result;
  try {
    result = lookup(normalized.address);
  } catch {
    return { location: null, geoLookupStatus: "database_unavailable" };
  }
  if (!result?.country) {
    return { location: null, geoLookupStatus: "not_found" };
  }

  let country = result.country;
  try {
    const displayName = new Intl.DisplayNames(["en"], { type: "region" }).of(
      result.country,
    );
    if (displayName && displayName !== result.country) country = displayName;
  } catch {
    // Keep the database country code if it cannot be localized.
  }

  return {
    location: {
      country,
      city:
        typeof result.city === "string" && result.city.trim()
          ? result.city.trim().slice(0, 100)
          : null,
    },
    geoLookupStatus: "success",
  };
}
