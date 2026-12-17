import React, { useEffect, useRef } from 'react';
import { RotateCcw, SlidersHorizontal, Tag, X } from 'lucide-react';
import {
  GeographicLabelsConfig,
  LABELS_CATEGORY_META,
  LabelsCategoryKey,
  LabelsThemeMode,
} from '../types/labels';

interface LabelsSettingsPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  config: GeographicLabelsConfig;
  onChange: (updater: (prev: GeographicLabelsConfig) => GeographicLabelsConfig) => void;
  onReset: () => void;
  align?: 'left' | 'right';
}

export const LabelsSettingsPopover: React.FC<LabelsSettingsPopoverProps> = ({
  isOpen,
  onClose,
  config,
  onChange,
  onReset,
  align = 'right',
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (panelRef.current && target && !panelRef.current.contains(target)) {
        const trigger = (target as HTMLElement | null)?.closest?.('[data-labels-settings-trigger="true"]');
        if (!trigger) {
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const toggleCategory = (key: LabelsCategoryKey, checked: boolean) => {
    onChange((prev) => ({
      ...prev,
      enabled: true,
      categories: {
        ...prev.categories,
        [key]: checked,
      },
    }));
  };

  const setTheme = (theme: LabelsThemeMode) => {
    onChange((prev) => ({
      ...prev,
      enabled: true,
      theme,
    }));
  };

  return (
    <div
      ref={panelRef}
      id="labels-settings-popover"
      role="dialog"
      aria-label="Configuración de etiquetas geográficas"
      className={`absolute top-full ${
        align === 'right' ? 'right-0' : 'left-0'
      } mt-2 w-80 sm:w-[340px] bg-white rounded-xl border border-slate-200 shadow-xl p-3.5 z-[1100] text-xs text-slate-700`}
    >
      {/* Encabezado */}
      <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
        <div>
          <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
            <span>Etiquetas geográficas</span>
          </h3>
          <p className="text-[10.5px] text-slate-500 mt-0.5">
            Teselas vectoriales OpenFreeMap (sin claves API)
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
          aria-label="Cerrar configuración de etiquetas"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Activación rápida */}
      <label className="flex items-center justify-between px-2.5 py-2 mb-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer select-none">
        <span className="flex items-center gap-1.5 font-semibold text-slate-800">
          <Tag className="w-3.5 h-3.5 text-emerald-600" />
          <span>Mostrar capa de etiquetas</span>
        </span>
        <input
          id="labels-popover-enabled-checkbox"
          type="checkbox"
          checked={config.enabled}
          onChange={(e) =>
            onChange((prev) => ({ ...prev, enabled: e.target.checked }))
          }
          className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
        />
      </label>

      {/* Categorías */}
      <div className="mb-3">
        <div className="text-[10.5px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">
          Categorías visibles
        </div>
        <div className="space-y-1.5">
          {LABELS_CATEGORY_META.map((cat) => (
            <label
              key={cat.key}
              className="flex items-start justify-between gap-2.5 px-2 py-1.5 rounded-lg hover:bg-slate-50 cursor-pointer select-none transition"
            >
              <div className="min-w-0">
                <span className="block font-medium text-slate-800 leading-tight">
                  {cat.label}
                </span>
                <span className="block text-[10px] text-slate-500 leading-tight mt-0.5">
                  {cat.description}
                </span>
              </div>
              <input
                id={`labels-cat-${cat.key}`}
                type="checkbox"
                checked={config.categories[cat.key]}
                onChange={(e) => toggleCategory(cat.key, e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
              />
            </label>
          ))}
        </div>
      </div>

      {/* Esquema de contraste */}
      <div className="mb-3 pt-2.5 border-t border-slate-100">
        <div className="text-[10.5px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">
          Contraste y halo
        </div>
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Contraste de etiquetas">
          <button
            id="labels-theme-dark-on-light"
            type="button"
            aria-pressed={config.theme === 'dark-on-light'}
            onClick={() => setTheme('dark-on-light')}
            className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 transition ${
              config.theme === 'dark-on-light'
                ? 'bg-emerald-50 border-emerald-500 text-emerald-900 shadow-2xs'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span
              className="inline-flex items-center justify-center w-4 h-4 rounded border border-slate-300 bg-white text-[#263238] text-[9px] font-bold"
              aria-hidden="true"
            >
              Aa
            </span>
            <span>Oscuro / blanco</span>
          </button>
          <button
            id="labels-theme-light-on-dark"
            type="button"
            aria-pressed={config.theme === 'light-on-dark'}
            onClick={() => setTheme('light-on-dark')}
            className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold flex items-center justify-center gap-1.5 transition ${
              config.theme === 'light-on-dark'
                ? 'bg-slate-900 border-slate-900 text-white shadow-2xs'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span
              className="inline-flex items-center justify-center w-4 h-4 rounded border border-slate-600 bg-slate-900 text-white text-[9px] font-bold"
              aria-hidden="true"
            >
              Aa
            </span>
            <span>Blanco / oscuro</span>
          </button>
        </div>
      </div>

      {/* Deslizadores */}
      <div className="space-y-2.5 pt-2.5 border-t border-slate-100">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="labels-slider-text-scale" className="font-medium text-slate-700">
              Tamaño de texto
            </label>
            <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-900">
              {Math.round(config.textScale * 100)}%
            </span>
          </div>
          <input
            id="labels-slider-text-scale"
            type="range"
            min={0.75}
            max={1.5}
            step={0.05}
            value={config.textScale}
            onChange={(e) =>
              onChange((prev) => ({
                ...prev,
                enabled: true,
                textScale: Number(e.target.value),
              }))
            }
            className="w-full accent-emerald-600"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="labels-slider-opacity" className="font-medium text-slate-700">
              Opacidad
            </label>
            <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-900">
              {Math.round(config.opacity * 100)}%
            </span>
          </div>
          <input
            id="labels-slider-opacity"
            type="range"
            min={0.2}
            max={1}
            step={0.05}
            value={config.opacity}
            onChange={(e) =>
              onChange((prev) => ({
                ...prev,
                enabled: true,
                opacity: Number(e.target.value),
              }))
            }
            className="w-full accent-emerald-600"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="labels-slider-halo" className="font-medium text-slate-700">
              Grosor del halo
            </label>
            <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-900">
              {config.haloWidth.toFixed(1)} px
            </span>
          </div>
          <input
            id="labels-slider-halo"
            type="range"
            min={0}
            max={4}
            step={0.5}
            value={config.haloWidth}
            onChange={(e) =>
              onChange((prev) => ({
                ...prev,
                enabled: true,
                haloWidth: Number(e.target.value),
              }))
            }
            className="w-full accent-emerald-600"
          />
        </div>
      </div>

      {/* Restablecer */}
      <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
        <button
          id="labels-reset-defaults-btn"
          type="button"
          onClick={onReset}
          className="w-full py-1.5 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold flex items-center justify-center gap-1.5 transition"
        >
          <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
          <span>Restablecer valores predeterminados</span>
        </button>
      </div>
    </div>
  );
};
