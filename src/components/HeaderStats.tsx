import {
  ArrowLeftRight,
  BookmarkPlus,
  Menu,
  RotateCcw,
} from 'lucide-react';
import type { Corridor, TripPlan } from '../types/ev';
import { formatDuration } from '../utils/rangeEngine';
import { VoltCrest } from './VoltCrest';

interface HeaderStatsProps {
  corridor: Corridor;
  plan: TripPlan;
  vehicleCategory: 'car' | 'scooter' | 'motorcycle' | 'three_wheeler' | 'bus' | 'truck';
  hasSimulatedOutages: boolean;
  onReverseRoute: () => void;
  onResetSimulation: () => void;
  onSaveTrip: () => void;
  onToggleSidebar: () => void;
}

export function HeaderStats({
  corridor,
  plan,
  vehicleCategory,
  hasSimulatedOutages,
  onReverseRoute,
  onResetSimulation,
  onSaveTrip,
  onToggleSidebar,
}: HeaderStatsProps) {
  const fuelLabel =
    vehicleCategory === 'bus' || vehicleCategory === 'truck'
      ? 'vs. diesel'
      : 'vs. petrol';

  const stabilityColor =
    plan.stability.status === 'stable'
      ? 'text-[#10F5A0]'
      : plan.stability.status === 'caution'
      ? 'text-[#F59E0B]'
      : 'text-[#F43F5E]';

  const kpis = [
    {
      label: 'Real Range',
      value: `${plan.range.adjustedFullRangeKm} km`,
      sub: `${plan.range.usableRangeAtStartKm} km available`,
      accent: 'text-[#F5F7FA]',
    },
    {
      label: 'Stability',
      value: `${plan.stability.score}%`,
      sub: plan.stability.label,
      accent: stabilityColor,
    },
    {
      label: 'Trip Time',
      value: formatDuration(plan.totalMinutes),
      sub: `${formatDuration(plan.driveMinutes)} drive · ${plan.chargeMinutes + plan.waitMinutes}m chg`,
      accent: 'text-[#F5F7FA]',
    },
    {
      label: 'Stops',
      value: `${plan.stops.length}`,
      sub: plan.stops.length === 0 ? 'Direct arrival' : `${plan.totalDistanceKm} km total`,
      accent: plan.status === 'insufficient_range' ? 'text-[#F43F5E]' : 'text-[#F5F7FA]',
    },
    {
      label: 'Est. Cost',
      value: `₹${plan.totalCostInr.toLocaleString('en-IN')}`,
      sub: `${plan.totalEnergyKwh} kWh energy`,
      accent: 'text-[#F5F7FA]',
    },
    {
      label: 'CO₂ Saved',
      value: `${plan.co2SavedKg} kg`,
      sub: fuelLabel,
      accent: 'text-[#10F5A0]',
    },
  ];

  return (
    <header className="shrink-0 bg-[#050608]/95 backdrop-blur-xl border-b border-white/[0.08]">
      {/* Row 1: Minimalist Automotive Top Bar */}
      <div className="flex items-center justify-between gap-2 px-2.5 sm:px-4 lg:px-5 h-13 sm:h-14">
        <div className="flex items-center gap-2 sm:gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onToggleSidebar}
            className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-white/[0.1] bg-white/[0.04] text-[#F5F7FA] hover:bg-white/[0.09] transition-colors shrink-0"
            aria-label="Toggle trip controls"
          >
            <Menu className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <VoltCrest className="w-6 h-6" />
            <span className="font-display text-base sm:text-lg font-medium tracking-[0.06em] text-[#F5F7FA] whitespace-nowrap">
              VoltRoute
            </span>
          </div>

          <span className="hidden sm:inline h-4 w-[1px] bg-white/[0.12]" aria-hidden="true" />
          <div className="hidden sm:flex items-center gap-2 min-w-0">
            <span className="text-[13px] text-[#E5E9F0] font-medium truncate whitespace-nowrap">
              {corridor.origin} → {corridor.destination}
            </span>
            <span className="text-[#4B5563]" aria-hidden="true">
              ·
            </span>
            <span
              className={`font-mono text-[11px] whitespace-nowrap shrink-0 ${
                corridor.highwayType === 'SH'
                  ? 'text-[#F59E0B]'
                  : corridor.highwayType === 'MIXED'
                  ? 'text-[#22D3EE]'
                  : 'text-[#10F5A0]'
              }`}
            >
              {corridor.highway}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={onReverseRoute}
            title="Reverse trip direction"
            aria-label="Reverse route direction"
            className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.04] text-[#D8DEE8] border border-white/[0.09] hover:bg-white/[0.1] hover:text-[#F5F7FA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Reverse</span>
          </button>

          {hasSimulatedOutages && (
            <button
              type="button"
              onClick={onResetSimulation}
              aria-label="Reset outage simulation"
              className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-[#F43F5E]/15 text-[#F43F5E] border border-[#F43F5E]/35 hover:bg-[#F43F5E]/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Reset</span>
            </button>
          )}
          <button
            type="button"
            onClick={onSaveTrip}
            aria-label="Save trip"
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#F5F7FA] text-[#050608] hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookmarkPlus className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">Save</span>
            <span className="hidden sm:inline">Save Trip</span>
          </button>
        </div>
      </div>

      {/* Row 2: Precision Automotive Instrument Strip */}
      <div className="grid grid-cols-3 md:grid-cols-6 border-t border-white/[0.06] bg-[#080A0E]">
        {kpis.map((kpi, idx) => (
          <div
            key={kpi.label}
            className={`px-2.5 lg:px-4 py-1.5 sm:py-2 ${
              idx < kpis.length - 1 ? 'border-r border-white/[0.06]' : ''
            } ${idx % 3 === 2 ? 'border-r-0 md:border-r' : ''} ${
              idx >= 3 ? 'border-t md:border-t-0 border-white/[0.06]' : ''
            }`}
          >
            <div className="text-[10px] sm:text-[11px] font-medium text-[#7B8494] whitespace-nowrap truncate">
              {kpi.label}
            </div>
            <div
              className={`mt-0.5 flex items-center gap-1 font-display text-sm sm:text-[15px] lg:text-[17px] font-semibold tracking-tight tabular-nums whitespace-nowrap ${kpi.accent}`}
            >
              <span>{kpi.value}</span>
            </div>
            <div className="hidden lg:block text-[10px] text-[#5B6473] truncate whitespace-nowrap">
              {kpi.sub}
            </div>
          </div>
        ))}
      </div>
    </header>
  );
}
