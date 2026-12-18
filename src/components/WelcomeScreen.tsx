import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';

interface WelcomeScreenProps {
  isOpen: boolean;
  onEnter: () => void;
  hasEnteredBefore?: boolean;
}

const COVER_IMAGE_URL = `${import.meta.env.BASE_URL}assets/portada-geoatlas.webp`;

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  isOpen,
  onEnter,
  hasEnteredBefore = false,
}) => {
  const [imageError, setImageError] = useState(false);
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isVisible, setIsVisible] = useState(isOpen);
  const enterButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      const raf = window.requestAnimationFrame(() => {
        setIsVisible(true);
      });
      return () => window.cancelAnimationFrame(raf);
    }

    setIsVisible(false);
    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, 480);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const focusTimer = window.setTimeout(() => {
      enterButtonRef.current?.focus({ preventScroll: true });
    }, 80);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && hasEnteredBefore) {
        onEnter();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, hasEnteredBefore, onEnter]);

  if (!shouldRender) return null;

  return (
    <section
      id="geoatlas-welcome-screen"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-geoatlas-title"
      aria-hidden={!isVisible}
      className={`fixed inset-0 z-[1500] flex flex-col justify-between overflow-hidden bg-slate-950 text-white transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${
        isVisible
          ? 'opacity-100 scale-100 pointer-events-auto'
          : 'opacity-0 scale-[1.015] pointer-events-none'
      }`}
    >
      {/* Fondo cartográfico y ambiental a pantalla completa con respaldo CSS */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950"
      />

      {!imageError && (
        <img
          src={COVER_IMAGE_URL}
          alt="Modelo tridimensional de relieve del Pico de Orizaba con curvas de nivel y retícula cartográfica — GeoATLAS"
          referrerPolicy="no-referrer"
          decoding="async"
          fetchPriority="high"
          onError={() => setImageError(true)}
          className="absolute inset-0 h-full w-full object-cover object-center select-none"
        />
      )}

      {/* Degradado oscuro semitransparente calibrado para legibilidad sobre relieve iluminado */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(2,6,23,0.68)_0%,rgba(2,6,23,0.34)_58%,rgba(2,6,23,0.62)_100%)]"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-slate-950/82 via-transparent to-slate-950/45"
      />

      {/* Espaciador superior minimalista para equilibrio vertical */}
      <div aria-hidden="true" className="relative z-10 h-12 sm:h-16 shrink-0" />

      {/* Contenido central de la portada */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 sm:px-10 text-center">
        <div className="max-w-3xl w-full flex flex-col items-center">
          {/* Emblema geométrico cartográfico minimalista */}
          <svg
            aria-hidden="true"
            viewBox="0 0 48 48"
            className="w-11 h-11 mb-6 text-emerald-400/90"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
          >
            <circle cx="24" cy="24" r="19" className="opacity-65" />
            <ellipse cx="24" cy="24" rx="9" ry="19" className="opacity-55" />
            <line x1="5" y1="24" x2="43" y2="24" className="opacity-55" />
            <line x1="24" y1="5" x2="24" y2="43" className="opacity-55" />
            <circle cx="24" cy="24" r="2.2" fill="currentColor" stroke="none" />
          </svg>

          <h1
            id="welcome-geoatlas-title"
            className="text-5xl sm:text-6xl md:text-7xl font-bold tracking-tight text-white [text-wrap:balance] drop-shadow-[0_2px_18px_rgba(2,6,23,0.65)]"
          >
            GeoATLAS
          </h1>

          <p className="mt-4 text-lg sm:text-xl md:text-2xl font-normal tracking-wide text-slate-200/95 [text-wrap:balance] drop-shadow-[0_1px_10px_rgba(2,6,23,0.6)]">
            Plataforma de análisis territorial
          </p>

          <div
            aria-hidden="true"
            className="w-16 h-px bg-emerald-400/60 my-8"
          />

          <button
            ref={enterButtonRef}
            id="welcome-enter-btn"
            type="button"
            onClick={onEnter}
            className="group inline-flex items-center justify-center gap-2.5 px-8 py-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-sm sm:text-base font-semibold tracking-wide border border-emerald-400/35 shadow-lg shadow-slate-950/50 transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 whitespace-nowrap cursor-pointer"
          >
            <span>Ingresar a GeoATLAS</span>
            <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
          </button>
        </div>
      </div>

      {/* Créditos institucionales en tipografía discreta y sin cursivas */}
      <footer className="relative z-10 px-6 py-6 sm:py-8 text-center shrink-0">
        <p className="text-xs sm:text-sm font-normal not-italic text-slate-300/90 tracking-wide">
          R. Gámez-Pastrana, Universidad Veracruzana.
        </p>
      </footer>
    </section>
  );
};
