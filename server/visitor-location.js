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

function parseIpAddress(rawIp) {
  let value = rawIp.trim();
  const bracketedIpv6 = value.match(/^\[([^\]]+)\](?::\d+)?$/);
  if (bracketedIpv6) {
    value = bracketedIpv6[1];
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(value)) {
    value = value.slice(0, value.lastIndexOf(":"));
  }
  return ipaddr.parse(value);
}

export function normalizeClientIp(rawIp) {
  if (typeof rawIp !== "string" || !rawIp.trim()) {
    return { address: null, clientIpClass: "missing" };
  }

  try {
    let address = parseIpAddress(rawIp);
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
    let address = parseIpAddress(rawIp);
    if (address.kind() === "ipv6" && address.isIPv4MappedAddress()) {
      address = address.toIPv4Address();
    }
    return address.range() === "loopback";
  } catch {
    return false;
  }
}

export function parseTrustProxyHops(value, fallback = 1) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !/^(0|[1-9]\d*)$/.test(value)) {
    throw new Error("TRUST_PROXY_HOPS must be an integer from 0 to 8.");
  }
  const hops = Number(value);
  if (!Number.isSafeInteger(hops) || hops > 8) {
    throw new Error("TRUST_PROXY_HOPS must be an integer from 0 to 8.");
  }
  return hops;
}

export function parseClientIpHeader(value, fallback = "express") {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string") {
    throw new Error(
      "CLIENT_IP_HEADER must be express, x-real-ip, cf-connecting-ip, or forwarded.",
    );
  }
  const header = value.trim().toLowerCase() || fallback;
  if (
    !["express", "x-real-ip", "cf-connecting-ip", "forwarded"].includes(header)
  ) {
    throw new Error(
      "CLIENT_IP_HEADER must be express, x-real-ip, cf-connecting-ip, or forwarded.",
    );
  }
  return header;
}

export function hasAnalyticsConsent(req) {
  const cookies = (req.get("cookie") || "")
    .split(";")
    .map((cookie) => cookie.trim());
  if (cookies.includes("kl-analytics-consent=declined")) return false;
  return cookies.includes("kl-analytics-consent=accepted");
}

function getHeader(req, name) {
  return typeof req.get === "function"
    ? req.get(name)
    : req.headers?.[name.toLowerCase()];
}

function parseForwardedForChain(value) {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .slice(0, 8)
    .map((element) => {
      const parameter = element
        .split(";")
        .map((part) => part.trim())
        .find((part) => /^for=/i.test(part));
      if (!parameter) return { address: null, clientIpClass: "invalid" };
      let rawIp = parameter.slice(parameter.indexOf("=") + 1).trim();
      if (rawIp.startsWith('"') && rawIp.endsWith('"')) {
        rawIp = rawIp.slice(1, -1);
      }
      if (rawIp.startsWith("_") || rawIp.toLowerCase() === "unknown") {
        return { address: null, clientIpClass: "invalid" };
      }
      return normalizeClientIp(rawIp);
    });
}

export function getClientIpFromRequest(
  req,
  { clientIpHeader = "express", trustProxyHops = 1 } = {},
) {
  const forwardedAddresses = Array.isArray(req.ips) ? req.ips : [];
  const forwardedFor = getHeader(req, "x-forwarded-for");
  const rawForwardedChain =
    typeof forwardedFor === "string" && forwardedFor.trim()
      ? forwardedFor.split(",").map((address) => address.trim())
      : [];
  const forwardedChainValid =
    rawForwardedChain.length <= 8 &&
    rawForwardedChain.every((address) => {
      const { clientIpClass } = normalizeClientIp(address);
      return clientIpClass !== "invalid" && clientIpClass !== "missing";
    });
  let rawIp = req.ip || req.socket?.remoteAddress || "";
  let clientIpSource =
    req.ip && forwardedAddresses.length > 0 ? "x-forwarded-for" : "socket";
  if (clientIpHeader !== "express" && forwardedAddresses.length > 0) {
    const headerValue = getHeader(req, clientIpHeader);
    if (clientIpHeader === "forwarded") {
      const chain = parseForwardedForChain(headerValue);
      const index = chain.length - trustProxyHops;
      if (index >= 0) {
        rawIp = chain[index].address;
        clientIpSource = clientIpHeader;
      }
    } else if (typeof headerValue === "string" && headerValue.trim()) {
      rawIp = headerValue.trim();
      clientIpSource = clientIpHeader;
    }
  }
  const forwardedChainClasses = rawForwardedChain
    .slice(0, 8)
    .map((address) => normalizeClientIp(address).clientIpClass);
  const normalizedAddress = normalizeClientIp(rawIp);
  return {
    ...(forwardedChainValid
      ? normalizedAddress
      : { address: null, clientIpClass: "invalid" }),
    clientIpSource,
    forwardedChainLength: rawForwardedChain.length,
    forwardedChainClasses,
    forwardedChainValid,
  };
}

export function lookupApproximateLocation(
  ip,
  lookup = geoip.lookup,
  databaseStatus = geoDatabaseDiagnostics,
) {
  const normalized = normalizeClientIp(ip);
  if (normalized.clientIpClass === "missing") {
    return { location: null, geoLookupStatus: "missing_ip" };
  }
  if (normalized.clientIpClass === "invalid") {
    return { location: null, geoLookupStatus: "invalid_ip" };
  }
  if (normalized.clientIpClass !== "public") {
    return { location: null, geoLookupStatus: "private_ip" };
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
    return { location: null, geoLookupStatus: "country_not_found" };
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

  const city =
    typeof result.city === "string" && result.city.trim()
      ? result.city.trim().slice(0, 100)
      : null;
  return {
    location: {
      country,
      countryCode: result.country,
      city,
      region:
        typeof result.region === "string" && result.region.trim()
          ? result.region.trim().slice(0, 100)
          : null,
      source: "GeoIP",
    },
    geoLookupStatus: city ? "success" : "city_not_found",
  };
}
