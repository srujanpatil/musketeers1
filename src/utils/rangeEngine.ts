import type {
  ChargingStation,
  Corridor,
  CrowdLevel,
  EffectiveStation,
  PlannedStop,
  PrescribedStation,
  PrescriptionMode,
  RangeEstimate,
  RangeFactorImpact,
  SoCChartPoint,
  StabilityFactor,
  StationReport,
  StationStatus,
  TripConditions,
  TripPlan,
  Vehicle,
  VehicleStability,
} from '../types/ev';

const SPEED_PENALTY: Record<TripConditions['speed'], number> = {
  eco: 0.08,     // +8% range
  normal: 0,     // baseline
  fast: -0.16,   // -16% range
};

const SPEED_LABEL: Record<TripConditions['speed'], string> = {
  eco: 'Eco cruise',
  normal: 'Highway pace',
  fast: 'Fast express',
};

const LOAD_PENALTY: Record<TripConditions['load'], number> = {
  solo: 0,
  family: -0.04,
  full: -0.08,
};

const WEATHER_PENALTY: Record<TripConditions['weather'], number> = {
  cool: 0,
  hot: -0.07,
  rain: -0.11,
};

const WEATHER_LABEL: Record<TripConditions['weather'], string> = {
  cool: 'Cool & dry (22°C)',
  hot: 'Hot & sunny (39°C)',
  rain: 'Rain / headwind',
};

export function interpolateElevation(corridor: Corridor, km: number): number {
  const pts = corridor.waypoints;
  if (km <= pts[0].km) return pts[0].elevationM;
  if (km >= pts[pts.length - 1].km) return pts[pts.length - 1].elevationM;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (km >= a.km && km <= b.km) {
      const t = (km - a.km) / Math.max(0.001, b.km - a.km);
      return Math.round(a.elevationM + (b.elevationM - a.elevationM) * t);
    }
  }
  return pts[0].elevationM;
}

export function calculateRangeEstimate(
  vehicle: Vehicle,
  corridor: Corridor,
  conditions: TripConditions
): RangeEstimate {
  const baseRealRangeKm = (vehicle.batteryKwh * 1000) / vehicle.realEfficiencyWhKm;
  const factors: RangeFactorImpact[] = [];

  const speedPct = SPEED_PENALTY[conditions.speed];
  factors.push({
    id: 'speed',
    label: `Speed (${SPEED_LABEL[conditions.speed]})`,
    detail: `${vehicle.avgSpeedKmh[conditions.speed]} km/h avg`,
    pctImpact: Math.round(speedPct * 100),
    kmDelta: Math.round(baseRealRangeKm * speedPct),
  });

  const isOpenCabin =
    vehicle.category === 'scooter' ||
    vehicle.category === 'motorcycle' ||
    vehicle.category === 'three_wheeler';
  const acPct = isOpenCabin ? 0 : conditions.acOn ? -0.08 : 0;
  factors.push({
    id: 'ac',
    label: isOpenCabin ? 'Climate (N/A open cabin)' : `AC (${conditions.acOn ? 'On' : 'Off'})`,
    detail: isOpenCabin ? 'Open cockpit' : conditions.acOn ? 'Cabin cooling load' : 'Fan / off',
    pctImpact: Math.round(acPct * 100),
    kmDelta: Math.round(baseRealRangeKm * acPct),
  });

  const loadPct = LOAD_PENALTY[conditions.load];
  const loadDetail =
    conditions.load === 'solo'
      ? 'Driver + light bag'
      : conditions.load === 'family'
      ? '3 adults + luggage'
      : 'Full cabin & cargo';
  factors.push({
    id: 'load',
    label: `Load (${conditions.load === 'solo' ? 'Solo' : conditions.load === 'family' ? 'Family' : 'Full'})`,
    detail: loadDetail,
    pctImpact: Math.round(loadPct * 100),
    kmDelta: Math.round(baseRealRangeKm * loadPct),
  });

  const weatherPct = WEATHER_PENALTY[conditions.weather];
  factors.push({
    id: 'weather',
    label: `Weather (${WEATHER_LABEL[conditions.weather]})`,
    detail:
      conditions.weather === 'cool'
        ? 'Optimal cell temp'
        : conditions.weather === 'hot'
        ? 'Thermal cooling'
        : 'Drag & rolling loss',
    pctImpact: Math.round(weatherPct * 100),
    kmDelta: Math.round(baseRealRangeKm * weatherPct),
  });

  // Elevation penalty for significant net climb (e.g., Mumbai -> Pune Ghat)
  const climbPct =
    corridor.avgElevationGainM > 150
      ? -Math.min(0.14, corridor.avgElevationGainM / 4500)
      : corridor.avgElevationGainM < -80
      ? 0.03
      : 0;
  factors.push({
    id: 'elevation',
    label: `Terrain (${corridor.avgElevationGainM > 0 ? `+${corridor.avgElevationGainM}` : corridor.avgElevationGainM}m)`,
    detail:
      climbPct < -0.02
        ? 'Ghat / net climb'
        : climbPct > 0
        ? 'Net descent regen'
        : 'Flat / rolling grade',
    pctImpact: Math.round(climbPct * 100),
    kmDelta: Math.round(baseRealRangeKm * climbPct),
  });

  const multiplier = Math.max(0.48, 1 + speedPct + acPct + loadPct + weatherPct + climbPct);
  const adjustedFullRangeKm = Math.round(baseRealRangeKm * multiplier);
  const effectiveWhKm = Math.round((vehicle.batteryKwh * 1000) / Math.max(1, adjustedFullRangeKm));
  const usableRangeAtStartKm = Math.round((adjustedFullRangeKm * conditions.startSocPct) / 100);

  return {
    claimedRangeKm: vehicle.claimedRangeKm,
    baseRealRangeKm: Math.round(baseRealRangeKm),
    adjustedFullRangeKm,
    usableRangeAtStartKm,
    effectiveWhKm,
    factors,
  };
}

function applyReportsAndOutages(
  station: ChargingStation,
  vehicle: Vehicle,
  simulatedOutages: string[],
  reports: StationReport[]
): EffectiveStation {
  const stationReports = reports
    .filter((r) => r.stationId === station.id)
    .sort((a, b) => b.timestamp - a.timestamp);

  let status: StationStatus = station.status;
  let reliabilityScore = station.reliabilityScore;
  let availableStalls = station.availableStalls;
  let waitMinutes = station.waitMinutes;
  let lastVerifiedMinsAgo = station.lastVerifiedMinsAgo;
  let maxKw = station.maxKw;

  if (stationReports.length > 0) {
    const latest = stationReports[0];
    const minsSince = Math.max(0, Math.round((Date.now() - latest.timestamp) / 60000));
    lastVerifiedMinsAgo = Math.min(lastVerifiedMinsAgo, minsSince);

    if (latest.type === 'working_fast') {
      status = 'healthy';
      reliabilityScore = Math.min(99, reliabilityScore + 4);
      availableStalls = Math.max(1, availableStalls);
      waitMinutes = 0;
    } else if (latest.type === 'slow_speed') {
      status = 'busy';
      reliabilityScore = Math.max(45, reliabilityScore - 12);
      maxKw = Math.max(22, Math.round(station.maxKw * 0.55));
      waitMinutes = Math.max(waitMinutes, 8);
    } else if (latest.type === 'long_queue') {
      status = 'busy';
      reliabilityScore = Math.max(40, reliabilityScore - 14);
      availableStalls = Math.min(availableStalls, 1);
      waitMinutes = Math.max(waitMinutes, 24);
    } else if (latest.type === 'offline') {
      status = 'offline';
      reliabilityScore = Math.max(15, reliabilityScore - 35);
      availableStalls = 0;
      waitMinutes = 60;
    }
  }

  const isSimulatedOutage = simulatedOutages.includes(station.id);
  if (isSimulatedOutage) {
    status = 'offline';
    reliabilityScore = 12;
    availableStalls = 0;
    waitMinutes = 90;
    lastVerifiedMinsAgo = 0;
  }

  const isCompatible = station.connectors.includes(vehicle.connector);
  const { estimatedPeoplePresent, crowdLevel } = estimateStationCrowd(
    station.totalStalls,
    availableStalls,
    waitMinutes,
    status
  );

  return {
    ...station,
    status,
    reliabilityScore,
    availableStalls,
    waitMinutes,
    lastVerifiedMinsAgo,
    maxKw,
    isCompatible,
    isSimulatedOutage,
    estimatedPeoplePresent,
    crowdLevel,
    recentReports: stationReports,
  };
}

function estimateStationCrowd(
  totalStalls: number,
  availableStalls: number,
  waitMinutes: number,
  status: StationStatus
): { estimatedPeoplePresent: number; crowdLevel: CrowdLevel } {
  if (status === 'offline') {
    return { estimatedPeoplePresent: 0, crowdLevel: 'crowded' };
  }
  const occupied = Math.max(0, totalStalls - availableStalls);
  const queued = Math.ceil(waitMinutes / 10);
  const estimatedPeoplePresent = occupied + queued;

  if (waitMinutes === 0 && availableStalls >= 2 && occupied <= 2) {
    return { estimatedPeoplePresent, crowdLevel: 'quiet' };
  }
  if (waitMinutes >= 15 || availableStalls === 0 || estimatedPeoplePresent >= 5) {
    return { estimatedPeoplePresent, crowdLevel: 'crowded' };
  }
  return { estimatedPeoplePresent, crowdLevel: 'moderate' };
}

export function assessVehicleStability(
  vehicle: Vehicle,
  corridor: Corridor,
  conditions: TripConditions
): VehicleStability {
  const factors: StabilityFactor[] = [];
  let score = 100;

  // 1. Battery SoC & Voltage Stability
  let socPenalty = 0;
  let socStatus: StabilityFactor['status'] = 'good';
  let socDetail = 'Healthy voltage reserve';
  if (conditions.startSocPct < 20) {
    socPenalty = -26;
    socStatus = 'critical';
    socDetail = 'Low-SoC voltage sag risk';
  } else if (conditions.startSocPct < 35) {
    socPenalty = -12;
    socStatus = 'caution';
    socDetail = 'Reduced buffer headroom';
  } else if (conditions.startSocPct >= 50) {
    socDetail = `${conditions.startSocPct}% reserve · steady`;
  }
  score += socPenalty;
  factors.push({
    id: 'battery',
    label: 'Battery Reserve',
    status: socStatus,
    scoreDelta: socPenalty,
    detail: socDetail,
  });

  // 2. Weather & Traction Stability
  let weatherPenalty = 0;
  let weatherStatus: StabilityFactor['status'] = 'good';
  let weatherDetail = 'Dry grip & ideal temp';
  if (conditions.weather === 'rain') {
    weatherPenalty =
      vehicle.category === 'scooter' || vehicle.category === 'motorcycle' || vehicle.category === 'three_wheeler'
        ? -22
        : -14;
    weatherStatus = weatherPenalty <= -20 ? 'critical' : 'caution';
    weatherDetail = 'Wet traction & hydroplane risk';
  } else if (conditions.weather === 'hot') {
    weatherPenalty = -8;
    weatherStatus = 'caution';
    weatherDetail = 'Elevated battery thermal load';
  }
  score += weatherPenalty;
  factors.push({
    id: 'weather',
    label: 'Traction & Thermal',
    status: weatherStatus,
    scoreDelta: weatherPenalty,
    detail: weatherDetail,
  });

  // 3. Load & Center-of-Gravity Balance
  let loadPenalty = 0;
  let loadStatus: StabilityFactor['status'] = 'good';
  let loadDetail = 'Balanced chassis weight';
  if (conditions.load === 'full') {
    loadPenalty = -12;
    loadStatus = 'caution';
    loadDetail = 'Heavy payload · longer braking';
  } else if (conditions.load === 'family') {
    loadPenalty = -4;
    loadDetail = 'Normal multi-occupant load';
  }
  score += loadPenalty;
  factors.push({
    id: 'load',
    label: 'Load Balance',
    status: loadStatus,
    scoreDelta: loadPenalty,
    detail: loadDetail,
  });

  // 4. Speed & Terrain Grade Stability
  const absClimb = Math.abs(corridor.avgElevationGainM);
  let terrainPenalty = 0;
  if (absClimb >= 900) terrainPenalty -= 12;
  else if (absClimb >= 350) terrainPenalty -= 7;
  if (conditions.speed === 'fast') terrainPenalty -= 10;
  else if (conditions.speed === 'normal' && conditions.weather === 'rain') terrainPenalty -= 5;

  const terrainStatus: StabilityFactor['status'] =
    terrainPenalty <= -15 ? 'critical' : terrainPenalty <= -7 ? 'caution' : 'good';
  const terrainDetail =
    absClimb >= 900
      ? `Steep ${absClimb}m ghat · ${conditions.speed} pace`
      : conditions.speed === 'fast'
      ? 'High-speed braking & drag load'
      : 'Stable cruising geometry';
  score += terrainPenalty;
  factors.push({
    id: 'terrain',
    label: 'Pace & Terrain',
    status: terrainStatus,
    scoreDelta: terrainPenalty,
    detail: terrainDetail,
  });

  const clamped = Math.max(18, Math.min(99, score));
  const status: VehicleStability['status'] =
    clamped >= 78 ? 'stable' : clamped >= 54 ? 'caution' : 'critical';
  const label = status === 'stable' ? 'Stable' : status === 'caution' ? 'Caution' : 'Critical';
  const summary =
    status === 'stable'
      ? 'Vehicle dynamics look steady — prescribing least-crowded reliable stop.'
      : status === 'caution'
      ? 'Moderate stability stress — favoring closer, covered, low-crowd station.'
      : 'High stress detected — prescribing nearest safe, quiet station immediately.';

  return { score: clamped, status, label, summary, factors };
}

function prescribeBestStation(
  vehicle: Vehicle,
  conditions: TripConditions,
  effectiveStations: EffectiveStation[],
  stability: VehicleStability,
  mode: PrescriptionMode,
  effectiveWhKm: number
): PrescribedStation | null {
  const kwhPerKm = effectiveWhKm / 1000;
  const socDropForKm = (km: number) => ((km * kwhPerKm) / vehicle.batteryKwh) * 100;
  const emergencyReachKm = ((Math.max(0, conditions.startSocPct - 5) / 100) * vehicle.batteryKwh) / kwhPerKm;

  const candidates = effectiveStations.filter(
    (s) =>
      s.isCompatible &&
      s.status !== 'offline' &&
      s.kmFromOrigin + s.detourKm <= emergencyReachKm
  );

  if (candidates.length === 0) return null;

  const ranked = candidates
    .map((s) => {
      const arriveSocPct = Math.max(
        1,
        Math.round((conditions.startSocPct - socDropForKm(s.kmFromOrigin + s.detourKm)) * 10) / 10
      );
      const crowdBonus =
        mode === 'least_crowd'
          ? (6 - Math.min(6, s.estimatedPeoplePresent)) * 18 - s.waitMinutes * 1.4
          : (6 - Math.min(6, s.estimatedPeoplePresent)) * 10 - s.waitMinutes * 0.9;
      const coveredBonus = s.amenities.includes('Covered') ? 10 : 0;
      const stabilityUrgency =
        stability.status === 'critical' || mode === 'stability_first'
          ? -s.kmFromOrigin * 0.35 + coveredBonus * 1.6 + (arriveSocPct >= 25 ? 16 : 0)
          : stability.status === 'caution'
          ? -s.kmFromOrigin * 0.14 + coveredBonus
          : 0;
      const reliabilityBonus = s.reliabilityScore * 0.48;
      const bufferBonus = arriveSocPct >= conditions.arrivalBufferPct ? 20 : -15;
      const total = crowdBonus + stabilityUrgency + reliabilityBonus + bufferBonus;
      return { station: s, arriveSocPct, total };
    })
    .sort((a, b) => b.total - a.total);

  const pick = ranked[0];
  const ppl = pick.station.estimatedPeoplePresent;
  const crowdWord = ppl === 0 ? 'empty (0 people)' : `${ppl} ${ppl === 1 ? 'person' : 'people'} on-site`;
  const coveredNote =
    (conditions.weather === 'rain' || stability.status !== 'stable') &&
    pick.station.amenities.includes('Covered')
      ? ' · Covered bay'
      : '';
  const reason =
    mode === 'least_crowd'
      ? `Fewest people (${crowdWord}, ${pick.station.waitMinutes}m wait) · Arrive at ${Math.round(pick.arriveSocPct)}% SoC${coveredNote}`
      : stability.status === 'critical'
      ? `Stability alert (${stability.score}/100): nearest safe stop with ${crowdWord} · Arrive ${Math.round(pick.arriveSocPct)}% SoC${coveredNote}`
      : stability.status === 'caution'
      ? `Balanced for caution stability (${stability.score}/100) · ${crowdWord} · Arrive ${Math.round(pick.arriveSocPct)}% SoC${coveredNote}`
      : `Lowest crowd (${crowdWord}) · ${pick.station.reliabilityScore} reliability · Arrive ${Math.round(pick.arriveSocPct)}% SoC`;

  return {
    station: pick.station,
    arriveSocPct: pick.arriveSocPct,
    estimatedPeoplePresent: ppl,
    crowdLevel: pick.station.crowdLevel,
    reason,
    mode,
  };
}

function estimateChargeMinutes(
  vehicle: Vehicle,
  stationMaxKw: number,
  fromSocPct: number,
  toSocPct: number
): { energyKwh: number; minutes: number } {
  const energyKwh = ((toSocPct - fromSocPct) / 100) * vehicle.batteryKwh;
  // Realistic DC fast-charge taper above 65% SoC
  const peakKw = Math.min(vehicle.maxChargeKw, stationMaxKw);
  const avgPowerKw = toSocPct > 80 ? peakKw * 0.68 : peakKw * 0.82;
  const minutes = Math.max(6, Math.round((energyKwh / Math.max(1, avgPowerKw)) * 60));
  return { energyKwh: Math.round(energyKwh * 10) / 10, minutes };
}

function scoreCandidate(
  st: EffectiveStation,
  kmFromCurrent: number,
  maxReachKm: number,
  mode: PrescriptionMode = 'balanced',
  stabilityStatus: VehicleStability['status'] = 'stable'
): number {
  const reachRatio = kmFromCurrent / Math.max(1, maxReachKm);
  const statusBonus = st.status === 'healthy' ? 24 : 6;
  const progressWeight =
    mode === 'stability_first' || stabilityStatus === 'critical' ? 24 : mode === 'least_crowd' ? 30 : 42;
  const progressBonus = reachRatio * progressWeight;
  const reliabilityBonus = st.reliabilityScore * 0.45;
  const powerBonus = Math.min(12, st.maxKw / 16);
  const crowdBonus =
    (6 - Math.min(6, st.estimatedPeoplePresent)) * (mode === 'least_crowd' ? 9 : 4.5);
  const coveredBonus =
    (stabilityStatus !== 'stable' || mode === 'stability_first') && st.amenities.includes('Covered')
      ? 10
      : 0;
  const waitPenalty = st.waitMinutes * (mode === 'least_crowd' ? 1.1 : 0.65);
  const detourPenalty = st.detourKm * 1.4;
  return (
    statusBonus +
    progressBonus +
    reliabilityBonus +
    powerBonus +
    crowdBonus +
    coveredBonus -
    waitPenalty -
    detourPenalty
  );
}

function pickBackupFor(
  primary: EffectiveStation,
  allStations: EffectiveStation[]
): EffectiveStation | null {
  const candidates = allStations.filter(
    (s) =>
      s.id !== primary.id &&
      s.isCompatible &&
      s.status !== 'offline' &&
      Math.abs(s.kmFromOrigin - primary.kmFromOrigin) <= 32
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const scoreA =
      a.reliabilityScore +
      (a.status === 'healthy' ? 18 : 0) +
      (6 - Math.min(6, a.estimatedPeoplePresent)) * 3 -
      Math.abs(a.kmFromOrigin - primary.kmFromOrigin) * 1.4 -
      a.detourKm * 2;
    const scoreB =
      b.reliabilityScore +
      (b.status === 'healthy' ? 18 : 0) +
      (6 - Math.min(6, b.estimatedPeoplePresent)) * 3 -
      Math.abs(b.kmFromOrigin - primary.kmFromOrigin) * 1.4 -
      b.detourKm * 2;
    return scoreB - scoreA;
  });
  return candidates[0];
}

export function planTrip(
  vehicle: Vehicle,
  corridor: Corridor,
  conditions: TripConditions,
  simulatedOutages: string[],
  reports: StationReport[],
  prescriptionMode: PrescriptionMode = 'balanced'
): TripPlan {
  const range = calculateRangeEstimate(vehicle, corridor, conditions);
  const stability = assessVehicleStability(vehicle, corridor, conditions);
  const effectiveStations = corridor.stations
    .map((s) => applyReportsAndOutages(s, vehicle, simulatedOutages, reports))
    .sort((a, b) => a.kmFromOrigin - b.kmFromOrigin);

  // Baseline stops (without simulated outages) so we know when a stop got rerouted
  const baselineStations =
    simulatedOutages.length > 0
      ? corridor.stations
          .map((s) => applyReportsAndOutages(s, vehicle, [], reports))
          .sort((a, b) => a.kmFromOrigin - b.kmFromOrigin)
      : [];

  const whPerKm = range.effectiveWhKm;
  const kwhPerKm = whPerKm / 1000;
  const totalCorridorKm = corridor.distanceKm;
  const bufferPct = conditions.arrivalBufferPct;

  const usableStations = effectiveStations.filter((s) => s.isCompatible && s.status !== 'offline');
  const compatibleCount = effectiveStations.filter((s) => s.isCompatible).length;

  const socDropForKm = (km: number) => ((km * kwhPerKm) / vehicle.batteryKwh) * 100;

  // Greedy reliability-weighted stop planner
  let currentKm = 0;
  let currentSoc = conditions.startSocPct;
  const stops: PlannedStop[] = [];
  const usedIds = new Set<string>();
  let totalDetourKm = 0;
  let totalEnergyKwh = 0;
  let status: TripPlan['status'] = simulatedOutages.length > 0 ? 'rerouted' : 'optimal';
  let warningMessage: string | null = null;
  let unreachableAtKm: number | undefined;

  const chartData: SoCChartPoint[] = [
    {
      km: 0,
      socPct: Math.round(currentSoc),
      elevationM: corridor.waypoints[0].elevationM,
      kwhUsed: 0,
      label: corridor.origin,
      stopRole: 'origin',
    },
  ];

  // Helper to push intermediate curve points along a leg
  const appendLegPoints = (fromKm: number, toKm: number, startSoc: number, kwhBefore: number) => {
    const legDist = toKm - fromKm;
    if (legDist <= 0) return;
    const steps = Math.max(2, Math.round(legDist / 18));
    for (let i = 1; i < steps; i++) {
      const km = Math.round(fromKm + (legDist * i) / steps);
      const traveled = km - fromKm;
      const soc = Math.max(0, startSoc - socDropForKm(traveled));
      const kwhUsed = kwhBefore + traveled * kwhPerKm;
      chartData.push({
        km,
        socPct: Math.round(soc * 10) / 10,
        elevationM: interpolateElevation(corridor, km),
        kwhUsed: Math.round(kwhUsed * 10) / 10,
        label: `km ${km}`,
      });
    }
  };

  let safetyLoop = 0;
  while (safetyLoop < 24) {
    safetyLoop++;
    const remainingKm = totalCorridorKm - currentKm;
    const arriveDirectSoc = currentSoc - socDropForKm(remainingKm);

    if (arriveDirectSoc >= bufferPct) {
      // Can reach destination comfortably with requested buffer
      appendLegPoints(currentKm, totalCorridorKm, currentSoc, totalEnergyKwh);
      totalEnergyKwh += remainingKm * kwhPerKm;
      currentSoc = arriveDirectSoc;
      currentKm = totalCorridorKm;
      chartData.push({
        km: totalCorridorKm,
        socPct: Math.round(currentSoc * 10) / 10,
        elevationM: corridor.waypoints[corridor.waypoints.length - 1].elevationM,
        kwhUsed: Math.round(totalEnergyKwh * 10) / 10,
        label: corridor.destination,
        stopRole: 'destination',
      });
      break;
    }

    // Need a charging stop!
    const maxSafeDistKm = ((Math.max(0, currentSoc - bufferPct) / 100) * vehicle.batteryKwh) / kwhPerKm;
    const emergencyDistKm = ((Math.max(0, currentSoc - 3) / 100) * vehicle.batteryKwh) / kwhPerKm;

    let reachable = usableStations.filter(
      (s) =>
        !usedIds.has(s.id) &&
        s.kmFromOrigin > currentKm + 6 &&
        s.kmFromOrigin + s.detourKm <= currentKm + maxSafeDistKm
    );

    if (reachable.length === 0) {
      // Try emergency reach (down to 3% SoC) to warn driver instead of failing abruptly
      const emergencyReachable = usableStations.filter(
        (s) =>
          !usedIds.has(s.id) &&
          s.kmFromOrigin > currentKm + 6 &&
          s.kmFromOrigin + s.detourKm <= currentKm + emergencyDistKm
      );
      if (emergencyReachable.length > 0) {
        reachable = emergencyReachable;
        warningMessage =
          'Battery dips below your safety buffer before reaching the next open charger. Lower speed or raise starting SoC.';
      } else {
        status = compatibleCount === 0 ? 'no_compatible_chargers' : 'insufficient_range';
        unreachableAtKm = Math.round(currentKm + emergencyDistKm);
        const dropKm = Math.min(totalCorridorKm, Math.max(currentKm + 1, unreachableAtKm));
        appendLegPoints(currentKm, dropKm, currentSoc, totalEnergyKwh);
        totalEnergyKwh += (dropKm - currentKm) * kwhPerKm;
        chartData.push({
          km: dropKm,
          socPct: Math.max(0, Math.round((currentSoc - socDropForKm(dropKm - currentKm)) * 10) / 10),
          elevationM: interpolateElevation(corridor, dropKm),
          kwhUsed: Math.round(totalEnergyKwh * 10) / 10,
          label: 'Depleted / Out of Range',
        });
        warningMessage =
          simulatedOutages.length > 0
            ? 'Simulated outage left no compatible open charger within range. Reset simulation or increase starting battery.'
            : compatibleCount === 0
            ? `No ${vehicle.connector} stations found on this corridor.`
            : `Insufficient range to reach a compatible ${vehicle.connector} charger from ${Math.round(conditions.startSocPct)}% SoC. Increase starting battery or switch to Eco pace.`;
        currentSoc = Math.max(0, currentSoc - socDropForKm(dropKm - currentKm));
        break;
      }
    }

    reachable.sort(
      (a, b) =>
        scoreCandidate(
          b,
          b.kmFromOrigin - currentKm,
          Math.max(25, maxSafeDistKm),
          prescriptionMode,
          stability.status
        ) -
        scoreCandidate(
          a,
          a.kmFromOrigin - currentKm,
          Math.max(25, maxSafeDistKm),
          prescriptionMode,
          stability.status
        )
    );

    const chosen = reachable[0];
    usedIds.add(chosen.id);

    const legDistKm = chosen.kmFromOrigin - currentKm + chosen.detourKm;
    appendLegPoints(currentKm, chosen.kmFromOrigin, currentSoc, totalEnergyKwh);
    totalEnergyKwh += legDistKm * kwhPerKm;
    totalDetourKm += chosen.detourKm;

    const arriveSocPct = Math.max(1, Math.round((currentSoc - socDropForKm(legDistKm)) * 10) / 10);

    // Charge just enough to hit destination with buffer + 10% headroom, capped at 85% (or 92% for scooters)
    const remainingAfterStop = totalCorridorKm - chosen.kmFromOrigin;
    const neededSocToFinish = socDropForKm(remainingAfterStop) + bufferPct + 8;
    const maxTarget =
      vehicle.category === 'scooter' ||
      vehicle.category === 'motorcycle' ||
      vehicle.category === 'three_wheeler'
        ? 92
        : 85;
    const departSocPct = Math.min(maxTarget, Math.max(arriveSocPct + 15, Math.round(neededSocToFinish)));

    const { energyKwh, minutes: chargeMinutes } = estimateChargeMinutes(
      vehicle,
      chosen.maxKw,
      arriveSocPct,
      departSocPct
    );
    const estimatedCostInr = Math.round(energyKwh * chosen.pricePerKwh);

    const backup = pickBackupFor(chosen, effectiveStations);
    const backupDetourKm = backup
      ? Math.round((Math.abs(backup.kmFromOrigin - chosen.kmFromOrigin) * 0.4 + backup.detourKm) * 10) / 10
      : 0;
    const backupExtraMins = backup ? Math.round(backupDetourKm * 1.9 + backup.waitMinutes) : 0;

    // Detect if this stop replaced a simulated-outage primary
    const replacedOutage =
      simulatedOutages.length > 0
        ? baselineStations.find(
            (bs) =>
              simulatedOutages.includes(bs.id) &&
              bs.isCompatible &&
              Math.abs(bs.kmFromOrigin - chosen.kmFromOrigin) <= 75
          )
        : undefined;

    chartData.push({
      km: chosen.kmFromOrigin,
      socPct: arriveSocPct,
      elevationM: interpolateElevation(corridor, chosen.kmFromOrigin),
      kwhUsed: Math.round(totalEnergyKwh * 10) / 10,
      label: chosen.city,
      isStop: true,
      stopRole: 'charge-arrive',
      stationName: chosen.name,
    });
    chartData.push({
      km: chosen.kmFromOrigin,
      socPct: departSocPct,
      elevationM: interpolateElevation(corridor, chosen.kmFromOrigin),
      kwhUsed: Math.round(totalEnergyKwh * 10) / 10,
      label: `${chosen.city} (charged)`,
      isStop: true,
      stopRole: 'charge-depart',
      stationName: chosen.name,
    });

    stops.push({
      stopNumber: stops.length + 1,
      station: { ...chosen, isPrimaryStop: true, isReroutedStop: Boolean(replacedOutage) },
      backup,
      backupDetourKm,
      backupExtraMins,
      arriveSocPct,
      departSocPct,
      energyAddedKwh: energyKwh,
      chargeMinutes,
      waitMinutes: chosen.waitMinutes,
      estimatedCostInr,
      wasRerouted: Boolean(replacedOutage),
      replacedStationName: replacedOutage?.name,
      distanceFromStartKm: chosen.kmFromOrigin,
      detourKm: chosen.detourKm,
    });

    currentKm = chosen.kmFromOrigin;
    currentSoc = departSocPct;
  }

  const prescribed = prescribeBestStation(
    vehicle,
    conditions,
    effectiveStations,
    stability,
    prescriptionMode,
    range.effectiveWhKm
  );

  // Annotate stations with primary/backup/prescribed roles for map rendering
  const primaryIds = new Set(stops.map((s) => s.station.id));
  const backupMap = new Map<string, string>();
  stops.forEach((s) => {
    if (s.backup) backupMap.set(s.backup.id, s.station.id);
  });

  const annotatedStations: EffectiveStation[] = effectiveStations.map((st) => ({
    ...st,
    isPrimaryStop: primaryIds.has(st.id),
    isBackupForStopId: backupMap.get(st.id),
    isReroutedStop: stops.some((sp) => sp.station.id === st.id && sp.wasRerouted),
    isPrescribed: prescribed?.station.id === st.id,
  }));

  // If no stops were needed, still verify status
  if (simulatedOutages.length > 0 && stops.some((s) => s.wasRerouted)) {
    status = 'rerouted';
  } else if (status === 'rerouted' && !stops.some((s) => s.wasRerouted) && simulatedOutages.length > 0) {
    // Outage simulated on an already-bypassed stop
    status = 'rerouted';
  }

  const totalDistanceKm = Math.round((totalCorridorKm + totalDetourKm) * 10) / 10;
  const avgSpeed = vehicle.avgSpeedKmh[conditions.speed];
  const driveMinutes = Math.round((totalDistanceKm / avgSpeed) * 60);
  const chargeMinutes = stops.reduce((sum, s) => sum + s.chargeMinutes, 0);
  const waitMinutes = stops.reduce((sum, s) => sum + s.waitMinutes, 0);
  const totalMinutes = driveMinutes + chargeMinutes + waitMinutes;
  const totalCostInr = stops.reduce((sum, s) => sum + s.estimatedCostInr, 0);

  // Average ICE emission savings (kg CO2 / km) by vehicle category
  const emissionFactorMap: Record<Vehicle['category'], number> = {
    scooter: 0.048,
    motorcycle: 0.062,
    three_wheeler: 0.095,
    car: 0.168,
    truck: 0.62,
    bus: 0.94,
  };
  const co2SavedKg = Math.round(totalCorridorKm * emissionFactorMap[vehicle.category] * 10) / 10;

  // Route Confidence Score (0-100)
  let confidenceScore = 96;
  if (status === 'insufficient_range' || status === 'no_compatible_chargers') {
    confidenceScore = 18;
  } else if (stops.length === 0) {
    // Direct drive confidence depends on arrival cushion above buffer
    const cushion = currentSoc - bufferPct;
    confidenceScore = Math.max(62, Math.min(99, Math.round(78 + cushion * 0.7)));
  } else {
    const avgRel = stops.reduce((sum, s) => sum + s.station.reliabilityScore, 0) / stops.length;
    const backupBonus = stops.every((s) => s.backup !== null) ? 6 : -10;
    const outagePenalty = simulatedOutages.length * 4;
    confidenceScore = Math.max(38, Math.min(98, Math.round(avgRel * 0.94 + backupBonus - outagePenalty)));
  }

  return {
    status,
    warningMessage,
    range,
    stability,
    prescribed,
    stops,
    stations: annotatedStations,
    chartData,
    totalDistanceKm,
    driveMinutes,
    chargeMinutes,
    waitMinutes,
    totalMinutes,
    totalCostInr,
    totalEnergyKwh: Math.round(totalEnergyKwh * 10) / 10,
    finalArrivalSocPct: Math.round(currentSoc),
    co2SavedKg,
    confidenceScore,
    activeOutageCount: simulatedOutages.length,
    unreachableAtKm,
  };
}

export function formatDuration(totalMinutes: number): string {
  const hrs = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${mins.toString().padStart(2, '0')}m`;
}

export function formatVerifiedTime(minsAgo: number): string {
  if (minsAgo <= 0) return 'Just now';
  if (minsAgo === 1) return '1 min ago';
  if (minsAgo < 60) return `${minsAgo} mins ago`;
  const hrs = Math.round(minsAgo / 60);
  return `${hrs} hr${hrs > 1 ? 's' : ''} ago`;
}
