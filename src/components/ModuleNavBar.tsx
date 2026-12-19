import React from 'react';
import {
  Compass,
  CloudSun,
  Mountain,
  Droplets,
  Layers,
  Loader2,
  LayoutGrid,
  Scan,
} from 'lucide-react';
import { APP_MODULES, AppModuleId } from '../config/modules';
import { LocationReport } from '../types';

interface ModuleNavBarProps {
  activeModule: AppModuleId;
  onSelectModule: (moduleId: AppModuleId) => void;
  report: LocationReport | null;
  isLoading: boolean;
  aoiBadge?: string | null;
  hydrologyBadge?: string | null;
  worldclimBadge?: string | null;
}

export const ModuleNavBar: React.FC<ModuleNavBarProps> = ({
  activeModule,
  onSelectModule,
  report,
  isLoading,
  aoiBadge,
  hydrologyBadge,
  worldclimBadge,
}) => {
  const renderIcon = (id: AppModuleId, isActive: boolean) => {
    if (id === 'aoi') {
      return (
        <Scan
          className={`w-4 h-4 shrink-0 ${isActive ? 'text-emerald-600' : 'text-slate-400'}`}
        />
      );
    }
    if (id === 'climate') {
      return (
        <CloudSun
          className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber-500' : 'text-slate-400'}`}
        />
      );
    }
    if (id === 'relief') {
      return (
        <Mountain
          className={`w-4 h-4 shrink-0 ${isActive ? 'text-teal-600' : 'text-slate-400'}`}
        />
      );
    }
    if (id === 'hydrology') {
      return (
        <Droplets
          className={`w-4 h-4 shrink-0 ${isActive ? 'text-sky-600' : 'text-slate-400'}`}
        />
      );
    }
    if (id === 'worldclim') {
      return (
        <Layers
          className={`w-4 h-4 shrink-0 ${isActive ? 'text-indigo-600' : 'text-slate-400'}`}
        />
      );
    }
    return (
      <Compass
        className={`w-4 h-4 shrink-0 ${isActive ? 'text-emerald-600' : 'text-slate-400'}`}
      />
    );
  };

  const renderBadge = (id: AppModuleId) => {
    if (id === 'aoi') {
      return aoiBadge ? (
        <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200/80 whitespace-nowrap">
          {aoiBadge}
        </span>
      ) : null;
    }

    if (id === 'hydrology' && hydrologyBadge) {
      return (
        <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200/80 whitespace-nowrap">
          {hydrologyBadge}
        </span>
      );
    }

    if (id === 'worldclim') {
      return (
        <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200/80 whitespace-nowrap">
          {worldclimBadge || '19 BIO · 30"'}
        </span>
      );
    }

    if (!report) return null;

    if (id === 'territorial') {
      const utmTag = `${report.utm.zone}${report.utm.hemisphere}`;
      const elevTag =
        report.elevation.elevationMeters !== null
          ? ` · ${report.elevation.elevationMeters.toLocaleString('es-MX')} m`
          : '';
      return (
        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 whitespace-nowrap">
          UTM {utmTag}
          {elevTag}
        </span>
      );
    }

    if (id === 'climate') {
      if (report.climate.status === 'loading') {
        return (
          <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap">
            <Loader2 className="w-2.5 h-2.5 animate-spin" />
            Consultando
          </span>
        );
      }
      if (report.climate.garcia?.formula) {
        return (
          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200/80 whitespace-nowrap">
            {report.climate.garcia.formula}
          </span>
        );
      }
    }

    return null;
  };

  return (
    <nav
      aria-label="Módulos temáticos de análisis"
      className="bg-white rounded-lg border border-slate-200 p-2"
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 shrink-0">
          <LayoutGrid className="w-3.5 h-3.5 text-slate-400" />
          <span>Módulos de Análisis</span>
          {isLoading && <Loader2 className="w-3 h-3 animate-spin text-emerald-600 ml-1" />}
        </div>

        <div
          role="tablist"
          aria-orientation="vertical"
          aria-label="Selector de módulos"
          className="flex flex-col gap-1.5"
        >
          {APP_MODULES.map((mod) => {
            const isActive = activeModule === mod.id;
            return (
              <button
                key={mod.id}
                id={`module-tab-${mod.id}`}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => onSelectModule(mod.id)}
                title={mod.description}
                className={`flex flex-wrap items-center gap-2 w-full text-left px-2.5 py-2 rounded-md text-xs font-semibold transition border ${
                  isActive
                    ? mod.id === 'climate'
                      ? 'bg-amber-50/70 text-slate-900 border-amber-300 shadow-xs'
                      : mod.id === 'relief'
                        ? 'bg-teal-50/70 text-slate-900 border-teal-300 shadow-xs'
                        : mod.id === 'hydrology'
                          ? 'bg-sky-50/80 text-slate-900 border-sky-300 shadow-xs'
                          : mod.id === 'worldclim'
                            ? 'bg-indigo-50/80 text-slate-900 border-indigo-300 shadow-xs'
                            : 'bg-emerald-50/70 text-slate-900 border-emerald-300 shadow-xs'
                    : 'bg-slate-50 text-slate-600 border-slate-200/80 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {renderIcon(mod.id, isActive)}
                <span className="flex-1 min-w-[100px]">{mod.label}</span>
                {renderBadge(mod.id)}
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
};
