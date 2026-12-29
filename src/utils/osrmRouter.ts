export interface OsrmSegmentResult {
  positions: [number, number][];
  distanceKm: number;
  source: 'osrm' | 'fallback';
}

const CACHE_STORAGE_KEY = 'voltroute_osrm_cache_v1';
const MAX_LOCAL_CACHE_ENTRIES = 40;
const REQUEST_TIMEOUT_MS = 8000;

// In-memory cache for zero-latency re-renders and slider adjustments
const memoryCache = new Map<string, OsrmSegmentResult>();
let storageHydrated = false;

function hydrateCache() {
  if (storageHydrated) return;
  storageHydrated = true;
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, OsrmSegmentResult>;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && Array.isArray(v.positions) && v.positions.length >= 2) {
        memoryCache.set(k, v);
      }
    }
  } catch {
    // Ignore invalid cache / storage unavailability
  }
}

function persistCache() {
  try {
    const entries = Array.from(memoryCache.entries())
      .filter(([, val]) => val.source === 'osrm')
      .slice(-MAX_LOCAL_CACHE_ENTRIES);
    const obj: Record<string, OsrmSegmentResult> = {};
    for (const [k, v] of entries) {
      // Keep localStorage light by downsampling only if geometry is huge
      obj[k] =
        v.positions.length > 420
          ? { ...v, positions: downsamplePositions(v.positions, 420) }
          : v;
    }
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore quota errors
  }
}

function downsamplePositions(
  pts: [number, number][],
  maxPoints: number
): [number, number][] {
  if (pts.length <= maxPoints) return pts;
  const result: [number, number][] = [pts[0]];
  const step = (pts.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    result.push(pts[Math.round(i * step)]);
  }
  result.push(pts[pts.length - 1]);
  return result;
}

function buildCacheKey(waypoints: [number, number][]): string {
  return waypoints
    .map(([lat, lng]) => `${lat.toFixed(3)},${lng.toFixed(3)}`)
    .join('|');
}

function fallbackDistanceKm(pts: [number, number][]): number {
  let km = 0;
  for (let i = 1; i < pts.length; i++) {
    const [lat1, lon1] = pts[i - 1];
    const [lat2, lon2] = pts[i];
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    km += R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  return Math.round(km * 10) / 10;
}

/**
 * Fetches actual road-following driving geometry from the free public OSRM API.
 * Results are cached in memory and localStorage; falls back gracefully to input
 * waypoints if OSRM is unreachable, slow, or rate-limited.
 */
export async function fetchRoadGeometry(
  waypoints: [number, number][],
  externalSignal?: AbortSignal
): Promise<OsrmSegmentResult> {
  hydrateCache();

  if (waypoints.length < 2) {
    return { positions: waypoints, distanceKm: 0, source: 'fallback' };
  }

  // OSRM works best with reasonably sized coordinate lists
  const queryPoints = downsamplePositions(waypoints, 18);
  const cacheKey = buildCacheKey(queryPoints);

  const cached = memoryCache.get(cacheKey);
  if (cached && cached.source === 'osrm') {
    return cached;
  }

  const coords = queryPoints
    .map(([lat, lng]) => `${lng.toFixed(5)},${lat.toFixed(5)}`)
    .join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`;

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`OSRM HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      code?: string;
      routes?: {
        distance: number;
        geometry?: { coordinates?: [number, number][] };
      }[];
    };

    const route = data.routes?.[0];
    const coordsGeo = route?.geometry?.coordinates;
    if (data.code !== 'Ok' || !coordsGeo || coordsGeo.length < 2) {
      throw new Error('OSRM returned empty route geometry');
    }

    // Convert GeoJSON [lng, lat] -> Leaflet [lat, lng]
    const positions: [number, number][] = coordsGeo.map(([lng, lat]) => [lat, lng]);
    const result: OsrmSegmentResult = {
      positions,
      distanceKm: Math.round((route.distance / 1000) * 10) / 10,
      source: 'osrm',
    };

    memoryCache.set(cacheKey, result);
    persistCache();
    return result;
  } catch {
    return {
      positions: waypoints,
      distanceKm: fallbackDistanceKm(waypoints),
      source: 'fallback',
    };
  } finally {
    window.clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function fetchSegmentedRoadGeometry(
  segments: { waypoints: [number, number][] }[],
  externalSignal?: AbortSignal
): Promise<{
  segments: OsrmSegmentResult[];
  combinedPositions: [number, number][];
  totalRoadDistanceKm: number;
  hasFallback: boolean;
}> {
  const results: OsrmSegmentResult[] = [];

  for (const seg of segments) {
    if (externalSignal?.aborted) break;
    const res = await fetchRoadGeometry(seg.waypoints, externalSignal);
    results.push(res);
  }

  const combinedPositions: [number, number][] = [];
  let totalRoadDistanceKm = 0;
  let hasFallback = false;

  results.forEach((seg, idx) => {
    if (seg.source === 'fallback') hasFallback = true;
    totalRoadDistanceKm += seg.distanceKm;
    if (idx === 0) {
      combinedPositions.push(...seg.positions);
    } else {
      combinedPositions.push(...seg.positions.slice(1));
    }
  });

  return {
    segments: results,
    combinedPositions,
    totalRoadDistanceKm: Math.round(totalRoadDistanceKm * 10) / 10,
    hasFallback,
  };
}
