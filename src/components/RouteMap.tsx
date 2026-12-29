import L from 'leaflet';
import { Globe2, Layers, Loader2, Network, Route } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { HIGHWAY_EDGES, HIGHWAY_NODES, getEdgeWaypoints } from '../data/highwayNetwork';
import type { Corridor, EffectiveStation, TripPlan } from '../types/ev';
import {
  fetchSegmentedRoadGeometry,
  type OsrmSegmentResult,
} from '../utils/osrmRouter';

const ESRI_DARK_BASE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
const ESRI_DARK_REF_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';
const OSM_STREET_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ESRI_STREET_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';

interface RouteMapProps {
  corridor: Corridor;
  plan: TripPlan;
  selectedStationId: string | null;
  isDrawerOpen?: boolean;
  onSelectStation: (stationId: string) => void;
  onQuickSetDestination?: (nodeId: string) => void;
}

function MapAutoResize({ isDrawerOpen }: { isDrawerOpen?: boolean }) {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    const targets: Element[] = [container];
    const parent = container.parentElement;
    if (parent) targets.push(parent);
    const grandParent = parent?.parentElement;
    if (grandParent) targets.push(grandParent);
    const mainEl = container.closest('main');
    if (mainEl && !targets.includes(mainEl)) targets.push(mainEl);

    let rafId: number | null = null;
    const timers: number[] = [];

    const invalidateNow = () => {
      map.invalidateSize({ animate: false, pan: false });
    };

    const scheduleResize = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        invalidateNow();
        rafId = null;
      });
      const t = window.setTimeout(invalidateNow, 260);
      timers.push(t);
      if (timers.length > 8) {
        const old = timers.shift();
        if (old !== undefined) window.clearTimeout(old);
      }
    };

    scheduleResize();
    const initTimer1 = window.setTimeout(invalidateNow, 120);
    const initTimer2 = window.setTimeout(invalidateNow, 420);
    timers.push(initTimer1, initTimer2);

    const observer = new ResizeObserver(scheduleResize);
    for (const el of targets) {
      observer.observe(el);
    }

    const handleTransitionEnd = (e: TransitionEvent) => {
      if (
        e.propertyName === 'height' ||
        e.propertyName === 'width' ||
        e.propertyName === 'transform' ||
        e.propertyName === 'flex-basis'
      ) {
        scheduleResize();
      }
    };

    window.addEventListener('resize', scheduleResize);
    window.addEventListener('orientationchange', scheduleResize);
    document.addEventListener('transitionend', handleTransitionEnd);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      for (const t of timers) window.clearTimeout(t);
      observer.disconnect();
      window.removeEventListener('resize', scheduleResize);
      window.removeEventListener('orientationchange', scheduleResize);
      document.removeEventListener('transitionend', handleTransitionEnd);
    };
  }, [map]);

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      map.invalidateSize({ animate: false, pan: false });
    });
    const t = window.setTimeout(() => {
      map.invalidateSize({ animate: false, pan: false });
    }, 260);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(t);
    };
  }, [isDrawerOpen, map]);

  return null;
}

function ZoomTracker({ onZoomChange }: { onZoomChange: (zoom: number) => void }) {
  const map = useMapEvents({
    zoomend: () => onZoomChange(map.getZoom()),
    load: () => onZoomChange(map.getZoom()),
  });

  useEffect(() => {
    onZoomChange(map.getZoom());
  }, [map, onZoomChange]);

  return null;
}

function FitViewController({
  corridor,
  showAllIndia,
}: {
  corridor: Corridor;
  showAllIndia: boolean;
}) {
  const map = useMap();

  useEffect(() => {
    map.invalidateSize({ animate: false, pan: false });
    if (showAllIndia) {
      const indiaBounds = L.latLngBounds([
        [8.4, 68.5],
        [30.2, 89.2],
      ]);
      map.fitBounds(indiaBounds, { padding: [24, 24], animate: true, duration: 0.4 });
      return;
    }
    const latlngs: [number, number][] = corridor.waypoints.map((w) => [w.lat, w.lng]);
    const bounds = L.latLngBounds(latlngs);
    map.fitBounds(bounds, { padding: [52, 52], maxZoom: 10, animate: false });
  }, [corridor, showAllIndia, map]);

  return null;
}

function FocusSelectedStation({
  station,
}: {
  station: EffectiveStation | undefined;
}) {
  const map = useMap();

  useEffect(() => {
    if (!station) return;
    map.panTo([station.lat, station.lng], { animate: true, duration: 0.35 });
  }, [station?.id, map]);

  return null;
}

function getStationPriority(station: EffectiveStation): number {
  const isBackup = Boolean(station.isBackupForStopId) && !station.isPrimaryStop;
  if (station.isPrimaryStop) return 1000;
  if (isBackup) return 800;
  if (station.isPrescribed) return 700;
  if (!station.isCompatible) return 100;
  if (station.status === 'offline') return 200;
  if (station.status === 'busy') return 300;
  return 400;
}

/**
 * Deterministic radial de-overlapping for closely clustered secondary pins at corridor zoom.
 * Primary Stop and Backup Fail-Safe pins stay strictly locked to their true coordinates so
 * routes and dashed backup connector lines remain geographically exact.
 */
function computeDisplayPositions(
  stations: EffectiveStation[],
  zoom: number
): Map<string, [number, number]> {
  const positions = new Map<string, [number, number]>();

  // When zoomed in closely, show exact coordinates for every station.
  if (zoom >= 11 || stations.length <= 1) {
    for (const s of stations) {
      positions.set(s.id, [s.lat, s.lng]);
    }
    return positions;
  }

  const ordered = [...stations].sort((a, b) => getStationPriority(b) - getStationPriority(a));
  const worldScale = 256 * Math.pow(2, zoom);
  const toWorldPx = (lat: number, lng: number): [number, number] => {
    const sinLat = Math.max(-0.9999, Math.min(0.9999, Math.sin((lat * Math.PI) / 180)));
    const x = ((lng + 180) / 360) * worldScale;
    const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldScale;
    return [x, y];
  };
  const fromWorldPx = (x: number, y: number): [number, number] => {
    const lng = (x / worldScale) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * y) / worldScale;
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return [lat, lng];
  };

  const placedPx: { x: number; y: number; r: number }[] = [];
  const goldenAngle = 2.399963229728653;

  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i];
    const isBackup = Boolean(s.isBackupForStopId) && !s.isPrimaryStop;
    const isAnchored = s.isPrimaryStop || isBackup;
    const radius = s.isPrimaryStop ? 20 : isBackup ? 18 : zoom <= 8 ? 13 : 15;
    const [baseX, baseY] = toWorldPx(s.lat, s.lng);

    if (isAnchored) {
      placedPx.push({ x: baseX, y: baseY, r: radius });
      positions.set(s.id, [s.lat, s.lng]);
      continue;
    }

    const collides = (px: number, py: number) =>
      placedPx.some((p) => {
        const dx = px - p.x;
        const dy = py - p.y;
        const minDist = p.r + radius + 3;
        return dx * dx + dy * dy < minDist * minDist;
      });

    if (!collides(baseX, baseY)) {
      placedPx.push({ x: baseX, y: baseY, r: radius });
      positions.set(s.id, [s.lat, s.lng]);
      continue;
    }

    let chosenX = baseX;
    let chosenY = baseY;
    let found = false;
    const startAngle = (i * goldenAngle) % (Math.PI * 2);

    for (const dist of [28, 38, 48, 60]) {
      for (let step = 0; step < 12; step++) {
        const angle = startAngle + (step * Math.PI * 2) / 12;
        const candX = baseX + Math.cos(angle) * dist;
        const candY = baseY + Math.sin(angle) * dist;
        if (!collides(candX, candY)) {
          chosenX = candX;
          chosenY = candY;
          found = true;
          break;
        }
      }
      if (found) break;
    }

    placedPx.push({ x: chosenX, y: chosenY, r: radius });
    positions.set(s.id, fromWorldPx(chosenX, chosenY));
  }

  return positions;
}

/**
 * Distinct semantic pin colors for immediate glanceability:
 * - Primary Stop: Volt Green (#10F5A0) fill + solid white outer ring
 * - Backup Fail-Safe: Electric Cyan (#22D3EE) fill + dashed cyan outer ring
 * - Offline / Avoid: Rose (#F43F5E)
 * - Busy / Limited: Amber (#F59E0B)
 * - Incompatible Plug: Slate (#475569)
 * - Healthy non-stop charger: Volt Green (#10F5A0) compact pin
 */
function createStationIcon(
  station: EffectiveStation,
  isSelected: boolean,
  zoom: number
): L.DivIcon {
  const isOffline = station.status === 'offline';
  const isBackup = Boolean(station.isBackupForStopId) && !station.isPrimaryStop;

  let bg = '#10F5A0';
  let textColor = '#090D12';

  if (!station.isCompatible) {
    bg = '#475569';
    textColor = '#E2E8F0';
  } else if (isOffline) {
    bg = '#F43F5E';
    textColor = '#090D12';
  } else if (station.isPrimaryStop) {
    bg = '#10F5A0';
    textColor = '#090D12';
  } else if (isBackup) {
    bg = '#22D3EE';
    textColor = '#090D12';
  } else if (station.status === 'busy') {
    bg = '#F59E0B';
    textColor = '#090D12';
  } else {
    bg = '#10F5A0';
    textColor = '#090D12';
  }

  const isCompact = zoom <= 8 && !station.isPrimaryStop && !isBackup && !isSelected;
  const roleClass = station.isPrimaryStop
    ? 'volt-pin-primary'
    : isBackup
    ? 'volt-pin-backup'
    : isCompact
    ? 'volt-pin-compact'
    : 'volt-pin-normal';
  const selectedClass = isSelected ? 'volt-pin-selected' : '';
  const size = station.isPrimaryStop ? 34 : isBackup ? 30 : isCompact ? 22 : 26;

  return L.divIcon({
    className: 'volt-pin-wrapper',
    html: `<div class="volt-pin ${roleClass} ${selectedClass}" style="background:${bg};color:${textColor};">${
      isOffline ? '✕' : station.reliabilityScore
    }</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function createEndpointIcon(label: 'A' | 'B'): L.DivIcon {
  const bg = label === 'A' ? '#E6EDF5' : '#10F5A0';
  return L.divIcon({
    className: 'volt-pin-wrapper',
    html: `<div class="volt-endpoint" style="background:${bg};color:#090D12;">${label}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

export function RouteMap({
  corridor,
  plan,
  selectedStationId,
  isDrawerOpen,
  onSelectStation,
  onQuickSetDestination,
}: RouteMapProps) {
  const [tileMode, setTileMode] = useState<'dark' | 'osm'>('dark');
  const [darkFallbackToOsm, setDarkFallbackToOsm] = useState(false);
  const [osmFallbackToEsri, setOsmFallbackToEsri] = useState(false);
  const [showNetwork, setShowNetwork] = useState(true);
  const [showAllIndia, setShowAllIndia] = useState(false);
  const [mapZoom, setMapZoom] = useState(7);

  // Track tile errors per mode cleanly without causing stale layers
  const darkErrorRef = useMemo(() => ({ count: 0 }), [tileMode]);
  const osmErrorRef = useMemo(() => ({ count: 0 }), [tileMode]);

  // Real road-following geometry state fetched from OSRM
  const [roadState, setRoadState] = useState<{
    routeKey: string;
    loading: boolean;
    segments: OsrmSegmentResult[];
    combinedPositions: [number, number][];
    totalRoadDistanceKm: number | null;
    hasFallback: boolean;
  }>({
    routeKey: '',
    loading: false,
    segments: [],
    combinedPositions: [],
    totalRoadDistanceKm: null,
    hasFallback: false,
  });

  const networkLines = useMemo(
    () =>
      HIGHWAY_EDGES.map((edge) => ({
        id: edge.id,
        code: edge.code,
        name: edge.name,
        type: edge.type,
        distanceKm: edge.distanceKm,
        positions: getEdgeWaypoints(edge, false).map((p) => [p.lat, p.lng] as [number, number]),
      })),
    []
  );

  // Stable key tied to corridor geometry & direction (ignores battery/slider changes!)
  const routeSegments = useMemo(() => {
    if (corridor.segments && corridor.segments.length > 0) {
      return corridor.segments.map((seg) => ({
        code: seg.code,
        type: seg.type,
        from: seg.from,
        to: seg.to,
        distanceKm: seg.distanceKm,
        waypoints: seg.waypoints.map((w) => [w.lat, w.lng] as [number, number]),
      }));
    }
    return [
      {
        code: corridor.highwayCodes[0] ?? 'Route',
        type: corridor.highwayType === 'SH' ? ('SH' as const) : ('NH' as const),
        from: corridor.origin,
        to: corridor.destination,
        distanceKm: corridor.distanceKm,
        waypoints: corridor.waypoints.map((w) => [w.lat, w.lng] as [number, number]),
      },
    ];
  }, [corridor]);

  const routeGeometryKey = useMemo(() => {
    return `${corridor.id}|${routeSegments
      .map((s) => `${s.code}:${s.from}->${s.to}`)
      .join(';')}`;
  }, [corridor.id, routeSegments]);

  useEffect(() => {
    const controller = new AbortController();
    setRoadState((prev) => ({
      routeKey: routeGeometryKey,
      loading: true,
      segments: prev.routeKey === routeGeometryKey ? prev.segments : [],
      combinedPositions: prev.routeKey === routeGeometryKey ? prev.combinedPositions : [],
      totalRoadDistanceKm: prev.routeKey === routeGeometryKey ? prev.totalRoadDistanceKm : null,
      hasFallback: false,
    }));

    fetchSegmentedRoadGeometry(routeSegments, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setRoadState({
        routeKey: routeGeometryKey,
        loading: false,
        segments: result.segments,
        combinedPositions: result.combinedPositions,
        totalRoadDistanceKm: result.totalRoadDistanceKm,
        hasFallback: result.hasFallback,
      });
    });

    return () => controller.abort();
  }, [routeGeometryKey, routeSegments]);

  const fallbackRoutePositions = useMemo<[number, number][]>(
    () => corridor.waypoints.map((w) => [w.lat, w.lng]),
    [corridor]
  );

  const activeRoutePositions =
    roadState.routeKey === routeGeometryKey && roadState.combinedPositions.length >= 2
      ? roadState.combinedPositions
      : fallbackRoutePositions;

  const origin = corridor.waypoints[0];
  const destination = corridor.waypoints[corridor.waypoints.length - 1];

  const selectedStation = useMemo(
    () => plan.stations.find((s) => s.id === selectedStationId),
    [plan.stations, selectedStationId]
  );

  const displayPositions = useMemo(
    () => computeDisplayPositions(plan.stations, mapZoom),
    [plan.stations, mapZoom]
  );

  const routeColor =
    plan.status === 'insufficient_range' || plan.status === 'no_compatible_chargers'
      ? '#F43F5E'
      : plan.status === 'rerouted'
      ? '#22D3EE'
      : '#10F5A0';

  const handleToggleTileMode = () => {
    setTileMode((prev) => {
      const next = prev === 'dark' ? 'osm' : 'dark';
      if (next === 'dark') setDarkFallbackToOsm(false);
      if (next === 'osm') setOsmFallbackToEsri(false);
      return next;
    });
  };

  const handleDarkTileError = () => {
    darkErrorRef.count += 1;
    if (darkErrorRef.count >= 4 && !darkFallbackToOsm) {
      setDarkFallbackToOsm(true);
    }
  };

  const handleOsmTileError = () => {
    osmErrorRef.count += 1;
    if (osmErrorRef.count >= 3 && !osmFallbackToEsri) {
      setOsmFallbackToEsri(true);
    }
  };

  return (
    <div
      className={`relative w-full h-full min-h-[260px] ${
        tileMode === 'osm' ? 'bg-[#D8DEE6]' : 'bg-[#090D12]'
      }`}
    >
      <MapContainer
        center={[origin.lat, origin.lng]}
        zoom={7}
        style={{ width: '100%', height: '100%' }}
        className={`z-0 ${tileMode === 'osm' ? 'volt-map-light' : 'volt-map-dark'}`}
        scrollWheelZoom={true}
      >
        {tileMode === 'dark' ? (
          darkFallbackToOsm ? (
            <TileLayer
              key="osm-dark-fallback"
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url={OSM_STREET_URL}
              maxZoom={19}
              zIndex={1}
              className="volt-dark-osm-tiles"
            />
          ) : (
            <>
              <TileLayer
                key="esri-dark-base"
                attribution='Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ'
                url={ESRI_DARK_BASE_URL}
                maxNativeZoom={16}
                maxZoom={19}
                zIndex={1}
                eventHandlers={{ tileerror: handleDarkTileError }}
              />
              <TileLayer
                key="esri-dark-ref"
                url={ESRI_DARK_REF_URL}
                maxNativeZoom={16}
                maxZoom={19}
                zIndex={2}
                opacity={0.9}
              />
            </>
          )
        ) : osmFallbackToEsri ? (
          <TileLayer
            key="esri-street-fallback"
            attribution='Tiles &copy; Esri &mdash; Source: Esri, HERE, Garmin, OpenStreetMap'
            url={ESRI_STREET_URL}
            maxNativeZoom={18}
            maxZoom={19}
            zIndex={1}
          />
        ) : (
          <TileLayer
            key="osm-street"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url={OSM_STREET_URL}
            maxZoom={19}
            zIndex={1}
            eventHandlers={{ tileerror: handleOsmTileError }}
          />
        )}

        <MapAutoResize isDrawerOpen={isDrawerOpen} />
        <ZoomTracker onZoomChange={setMapZoom} />
        <FitViewController corridor={corridor} showAllIndia={showAllIndia} />
        <FocusSelectedStation station={selectedStation} />

        {/* Full Pan-India NH & SH Network Overlay */}
        {showNetwork &&
          networkLines.map((line) => (
            <Polyline
              key={`net-${line.id}`}
              positions={line.positions}
              pathOptions={
                line.type === 'NH'
                  ? {
                      color: tileMode === 'osm' ? '#059669' : '#34D399',
                      weight: tileMode === 'osm' ? 1.8 : 1.4,
                      opacity: tileMode === 'osm' ? 0.52 : 0.34,
                    }
                  : {
                      color: tileMode === 'osm' ? '#D97706' : '#F59E0B',
                      weight: tileMode === 'osm' ? 1.5 : 1.2,
                      dashArray: '4 5',
                      opacity: tileMode === 'osm' ? 0.52 : 0.32,
                    }
              }
            >
              <Tooltip sticky direction="top" className="volt-tooltip">
                <div className="font-mono text-[11px] font-semibold">
                  <span className={line.type === 'SH' ? 'text-[#F59E0B]' : 'text-[#10F5A0]'}>
                    {line.code}
                  </span>{' '}
                  · {line.distanceKm} km (2-way)
                </div>
                <div className="text-[11px] text-[#9FB0C4]">{line.name}</div>
              </Tooltip>
            </Polyline>
          ))}

        {/* Clickable NH/SH City Hubs across India */}
        {showNetwork &&
          HIGHWAY_NODES.map((node) => {
            const isEndpoint = node.id === corridor.originId || node.id === corridor.destinationId;
            if (isEndpoint) return null;
            return (
              <CircleMarker
                key={`hub-${node.id}`}
                center={[node.lat, node.lng]}
                radius={node.tier === 'metro' ? 5 : 3.5}
                pathOptions={{
                  color: '#090D12',
                  weight: 1.5,
                  fillColor: node.tier === 'scenic' ? '#F59E0B' : '#94A3B8',
                  fillOpacity: 0.85,
                }}
                eventHandlers={{
                  click: () => {
                    onQuickSetDestination?.(node.id);
                    setShowAllIndia(false);
                  },
                }}
              >
                <Tooltip direction="top" offset={[0, -6]} className="volt-tooltip">
                  <div className="font-semibold text-[#E6EDF5]">{node.name}</div>
                  <div className="text-[10px] text-[#9FB0C4]">
                    {node.state} · Click to route here
                  </div>
                </Tooltip>
              </CircleMarker>
            );
          })}

        {/* Active road-following route outer glow */}
        <Polyline
          positions={activeRoutePositions}
          pathOptions={{
            color: tileMode === 'osm' ? '#090D12' : routeColor,
            weight: tileMode === 'osm' ? 7 : 9,
            opacity: tileMode === 'osm' ? 0.35 : 0.2,
            lineCap: 'round',
            lineJoin: 'round',
          }}
        />

        {/* Active road-following route segments */}
        {routeSegments.map((seg, i) => {
          const snappedSeg =
            roadState.routeKey === routeGeometryKey ? roadState.segments[i] : undefined;
          const positions =
            snappedSeg && snappedSeg.positions.length >= 2
              ? snappedSeg.positions
              : seg.waypoints;
          const isFallback = snappedSeg?.source === 'fallback';
          const distLabel =
            snappedSeg && snappedSeg.distanceKm > 0 ? snappedSeg.distanceKm : seg.distanceKm;

          return (
            <Polyline
              key={`active-seg-${routeGeometryKey}-${i}-${snappedSeg?.source ?? 'init'}`}
              positions={positions}
              pathOptions={{
                color:
                  plan.status === 'insufficient_range' || plan.status === 'no_compatible_chargers'
                    ? '#F43F5E'
                    : plan.status === 'rerouted'
                    ? '#22D3EE'
                    : seg.type === 'SH'
                    ? '#F59E0B'
                    : '#10F5A0',
                weight: 4,
                opacity: 0.96,
                dashArray: seg.type === 'SH' ? '8 5' : isFallback ? '6 6' : undefined,
                lineCap: 'round',
                lineJoin: 'round',
              }}
            >
              <Tooltip sticky direction="top" className="volt-tooltip">
                <div className="font-mono text-[11px] font-semibold">
                  {seg.code} ({seg.type}) · {distLabel} km
                  {snappedSeg?.source === 'osrm' ? ' · Road path' : ''}
                </div>
                <div className="text-[11px] text-[#CBD5E1]">
                  {seg.from} → {seg.to}
                </div>
              </Tooltip>
            </Polyline>
          );
        })}

        {/* Backup fail-safe dashed cyan connector lines */}
        {plan.stops.map((stop) => {
          if (!stop.backup) return null;
          return (
            <Polyline
              key={`backup-link-${stop.station.id}-${stop.backup.id}`}
              positions={[
                [stop.station.lat, stop.station.lng],
                [stop.backup.lat, stop.backup.lng],
              ]}
              pathOptions={{
                color: '#22D3EE',
                weight: 2.5,
                dashArray: '5 6',
                opacity: 0.95,
              }}
            >
              <Tooltip sticky direction="top" className="volt-tooltip">
                <div className="font-mono text-[11px] font-semibold text-[#22D3EE]">
                  Backup Fail-Safe Link
                </div>
                <div className="text-[11px] text-[#CBD5E1]">
                  +{stop.backupDetourKm} km / +{stop.backupExtraMins} min detour
                </div>
              </Tooltip>
            </Polyline>
          );
        })}

        {/* Origin & Destination Markers */}
        <Marker
          position={[origin.lat, origin.lng]}
          icon={createEndpointIcon('A')}
          zIndexOffset={600}
        >
          <Tooltip direction="top" offset={[0, -14]} className="volt-tooltip">
            <div className="font-semibold">{corridor.origin}</div>
            <div className="text-[11px] text-[#9FB0C4] font-mono">
              Start · {origin.elevationM}m elev
            </div>
          </Tooltip>
        </Marker>
        <Marker
          position={[destination.lat, destination.lng]}
          icon={createEndpointIcon('B')}
          zIndexOffset={600}
        >
          <Tooltip direction="top" offset={[0, -14]} className="volt-tooltip">
            <div className="font-semibold">{corridor.destination}</div>
            <div className="text-[11px] text-[#9FB0C4] font-mono">
              Arrive {plan.finalArrivalSocPct}% · {destination.elevationM}m elev
            </div>
          </Tooltip>
        </Marker>

        {/* Charging Station Pins — explicit zIndexOffset + de-overlapped coordinates */}
        {plan.stations.map((station) => {
          const isBackup = Boolean(station.isBackupForStopId) && !station.isPrimaryStop;
          const isSelected = selectedStationId === station.id;
          const pos = displayPositions.get(station.id) ?? [station.lat, station.lng];
          const zIndexOffset = getStationPriority(station) + (isSelected ? 500 : 0);

          return (
            <Marker
              key={`${station.id}-${station.status}-${station.reliabilityScore}-${
                station.isPrimaryStop ? 'p' : isBackup ? 'b' : 'n'
              }-${isSelected ? 's' : 'u'}-z${mapZoom <= 8 ? 's' : 'l'}`}
              position={pos}
              icon={createStationIcon(station, isSelected, mapZoom)}
              zIndexOffset={zIndexOffset}
              eventHandlers={{
                click: () => onSelectStation(station.id),
              }}
            >
              <Tooltip direction="top" offset={[0, -14]} className="volt-tooltip">
                <div className="font-semibold text-[#E6EDF5]">{station.name}</div>
                <div className="text-[11px] text-[#9FB0C4] font-mono tabular-nums mt-0.5">
                  {station.isPrimaryStop ? (
                    <span className="text-[#10F5A0] font-semibold">PRIMARY STOP · </span>
                  ) : isBackup ? (
                    <span className="text-[#22D3EE] font-semibold">BACKUP FAIL-SAFE · </span>
                  ) : station.isPrescribed ? (
                    <span className="text-[#10F5A0] font-semibold">PRESCRIBED · </span>
                  ) : null}
                  {station.status === 'offline'
                    ? 'OFFLINE'
                    : `${station.reliabilityScore} score · ${station.estimatedPeoplePresent} ppl (${station.crowdLevel})`}{' '}
                  · {station.maxKw} kW · {station.isCompatible ? 'Plug OK' : 'Incompatible'}
                </div>
              </Tooltip>
            </Marker>
          );
        })}
      </MapContainer>

      {/* Subtle OLED perimeter vignette in Dark mode so the map melts into the bezel */}
      {tileMode === 'dark' && (
        <div
          className="absolute inset-0 z-[400] pointer-events-none"
          style={{
            boxShadow: 'inset 0 0 64px 12px rgba(5, 6, 8, 0.58)',
          }}
        />
      )}

      {/* Top-left subtle OSRM road-geometry status pill */}
      <div className="absolute top-3 left-14 z-[500] pointer-events-none">
        {roadState.loading ? (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg tesla-glass border text-[11px] text-[#E5E9F0] shadow-lg">
            <Loader2 className="w-3 h-3 animate-spin text-[#10F5A0]" />
            <span>Snapping route to roads…</span>
          </div>
        ) : roadState.hasFallback ? (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#201809]/92 border border-[#F59E0B]/40 text-[11px] text-[#FDE68A] backdrop-blur-md shadow-lg">
            <Route className="w-3 h-3" />
            <span>Approximate path · road server unavailable</span>
          </div>
        ) : roadState.totalRoadDistanceKm ? (
          <div className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg tesla-glass border text-[11px] text-[#A8B2C1] font-mono tabular-nums shadow-lg">
            <Route className="w-3 h-3 text-[#10F5A0]" />
            <span>Road path · {roadState.totalRoadDistanceKm} km</span>
          </div>
        ) : null}
      </div>

      {/* Top-right floating glass controls + legend */}
      <div className="absolute top-3 right-3 z-[500] flex flex-col items-end gap-1.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowAllIndia((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium shadow-lg cursor-pointer transition-colors ${
              showAllIndia
                ? 'bg-[#F5F7FA] border-[#F5F7FA] text-[#050608] font-semibold'
                : 'tesla-glass text-[#E5E9F0] hover:border-white/25'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            {showAllIndia ? 'Fit Route' : 'All India'}
          </button>

          <button
            type="button"
            onClick={() => setShowNetwork((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium shadow-lg cursor-pointer transition-colors ${
              showNetwork
                ? 'bg-[#0F1815]/90 border-[#10F5A0]/45 text-[#10F5A0] backdrop-blur-xl'
                : 'tesla-glass text-[#E5E9F0] hover:border-white/25'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            NH/SH
          </button>

          <button
            type="button"
            onClick={handleToggleTileMode}
            aria-label={`Switch basemap (currently ${tileMode === 'dark' ? 'Dark' : 'OSM'})`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg tesla-glass border text-[11px] font-medium text-[#E5E9F0] hover:border-white/25 shadow-lg cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-[#10F5A0]" />
            {tileMode === 'dark' ? 'Dark' : 'OSM'}
          </button>
        </div>

        <div className="hidden sm:flex flex-col gap-1.5 px-3 py-2.5 rounded-xl tesla-glass border text-[11px] text-[#D8DEE8] shadow-[0_14px_36px_rgba(0,0,0,0.48)]">
          <div className="flex items-center gap-2">
            <span className="w-4 h-0.5 bg-[#10F5A0] rounded-full" />
            <span>National Highway (NH)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-4 h-0 border-b-2 border-dashed border-[#F59E0B]" />
            <span>State Highway (SH)</span>
          </div>
          <div className="flex items-center gap-2 pt-1.5 border-t border-white/[0.08]">
            <span className="w-3 h-3 rounded-full bg-[#10F5A0] border-2 border-[#F5F7FA]" />
            <span className="text-[#10F5A0] font-medium">Primary Stop</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-[#22D3EE] ring-2 ring-[#22D3EE]/50 ring-offset-1 ring-offset-[#0B0D11]" />
            <span className="text-[#22D3EE] font-medium">Backup Fail-Safe</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
            <span>Busy / Limited</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#F43F5E]" />
            <span>Offline / Avoid</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#475569]" />
            <span>Incompatible Plug</span>
          </div>
        </div>
      </div>

      {/* Warning banner overlay when range insufficient / rerouted */}
      {plan.warningMessage && (
        <div
          className={`absolute top-12 left-14 right-3 sm:right-auto sm:max-w-md z-[500] px-3.5 py-2.5 rounded-lg border backdrop-blur-md shadow-xl text-xs leading-relaxed ${
            plan.status === 'insufficient_range' || plan.status === 'no_compatible_chargers'
              ? 'bg-[#2A1017]/95 border-[#F43F5E]/50 text-[#FECDD3]'
              : 'bg-[#241B0D]/95 border-[#F59E0B]/45 text-[#FDE68A]'
          }`}
        >
          <div className="font-semibold mb-0.5">
            {plan.status === 'no_compatible_chargers'
              ? 'Connector Mismatch'
              : plan.status === 'insufficient_range'
              ? 'Insufficient Range Alert'
              : 'Buffer Caution'}
          </div>
          <div>{plan.warningMessage}</div>
        </div>
      )}
    </div>
  );
}
