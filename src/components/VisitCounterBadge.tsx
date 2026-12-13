import React from 'react';
import { Eye } from 'lucide-react';

interface VisitCounterBadgeProps {
  count: number | null;
  variant?: 'header' | 'footer';
}

export const VisitCounterBadge: React.FC<VisitCounterBadgeProps> = ({
  count,
  variant = 'header',
}) => {
  const formatted = count !== null ? count.toLocaleString('es-MX') : '—';

  if (variant === 'footer') {
    return (
      <div
        id="footer-visit-counter"
        className="inline-flex items-center space-x-2 px-3 py-1 rounded-md bg-slate-800/90 border border-slate-700 text-slate-200 text-xs"
        title="Marcador global de visitas registradas en la plataforma"
      >
        <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span className="text-slate-400">Visitas registradas:</span>
        <span className="font-mono font-bold text-emerald-300 tabular-nums">
          {formatted}
        </span>
      </div>
    );
  }

  return (
    <div
      id="header-visit-counter"
      className="inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/90 border border-slate-700 text-xs text-slate-200"
      title="Marcador de visitas totales de la aplicación"
    >
      <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
      <span className="text-slate-400 hidden md:inline">Visitas:</span>
      <span className="font-mono font-bold text-white tabular-nums">
        {formatted}
      </span>
    </div>
  );
};
