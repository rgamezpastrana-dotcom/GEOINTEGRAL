import React, { useState } from 'react';
import { Search, Locate, Loader2, Sparkles, MapPin, X, ChevronRight, ListFilter } from 'lucide-react';
import { Coordinates, SearchMatchOption } from '../types';
import { searchLocations } from '../utils/geocodingSearch';

interface SearchBarProps {
  onSelectLocation: (coords: Coordinates, name: string) => void;
  onCurrentLocation: () => void;
  isLocating: boolean;
  onSelectPreset: (coords: Coordinates, name: string) => void;
  onError?: (msg: string) => void;
}

const PRESET_PLACES = [
  { name: 'Ciudad de México', coords: { lat: 19.432608, lng: -99.133209 } },
  { name: 'Xalapa, Veracruz', coords: { lat: 19.543775, lng: -96.910181 } },
  { name: 'Veracruz (Puerto)', coords: { lat: 19.173773, lng: -96.134224 } },
  { name: 'Bogotá (Monserrate)', coords: { lat: 4.6058, lng: -74.0556 } },
  { name: 'Madrid (Sol)', coords: { lat: 40.416775, lng: -3.70379 } },
  { name: 'Buenos Aires', coords: { lat: -34.603722, lng: -58.381592 } },
];

export const SearchBar: React.FC<SearchBarProps> = ({
  onSelectLocation,
  onCurrentLocation,
  isLocating,
  onSelectPreset,
  onError,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [matchedOptions, setMatchedOptions] = useState<SearchMatchOption[]>([]);
  const [lastSearchedTerm, setLastSearchedTerm] = useState('');
  const [showMatchesPanel, setShowMatchesPanel] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const query = searchTerm.trim();
    if (!query) return;

    setIsSearching(true);
    setShowMatchesPanel(false);

    try {
      const results = await searchLocations(query);

      if (results.length === 0) {
        setMatchedOptions([]);
        if (onError) {
          onError(`No se encontraron coincidencias para "${query}". Intenta verificar el nombre o especifica el estado/país.`);
        }
      } else if (results.length === 1) {
        // Coincidencia única: se selecciona directamente
        setMatchedOptions([]);
        setShowMatchesPanel(false);
        onSelectLocation(results[0].coordinates, results[0].name);
      } else {
        // MÚLTIPLES COINCIDENCIAS: Desplegar todas las opciones para que el usuario elija
        setMatchedOptions(results);
        setLastSearchedTerm(query);
        setShowMatchesPanel(true);
      }
    } catch (err) {
      console.error('Error al buscar localidades:', err);
      if (onError) onError('Ocurrió un error al buscar las coincidencias geográficas.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectOption = (option: SearchMatchOption) => {
    setShowMatchesPanel(false);
    setSearchTerm(option.name);
    onSelectLocation(option.coordinates, option.name);
  };

  const handleClearSearch = () => {
    setSearchTerm('');
    setMatchedOptions([]);
    setShowMatchesPanel(false);
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-3.5 sm:p-4 mb-4">
      <div className="flex flex-col sm:flex-row items-stretch gap-2.5">
        {/* Formulario de búsqueda */}
        <form onSubmit={handleSubmit} className="flex-1 relative flex items-center">
          <div className="absolute left-3 text-slate-400 pointer-events-none">
            {isSearching ? (
              <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            ) : (
              <Search className="w-4 h-4" />
            )}
          </div>
          <input
            id="locality-search-input"
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar ciudad, pueblo o municipio (ej. Córdoba, Santiago, Guadalupe, Veracruz)..."
            className="w-full pl-9 pr-28 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white transition"
          />

          {searchTerm && (
            <button
              type="button"
              onClick={handleClearSearch}
              className="absolute right-20 text-slate-400 hover:text-slate-600 p-1"
              title="Borrar texto"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            id="search-submit-btn"
            type="submit"
            disabled={isSearching || !searchTerm.trim()}
            className="absolute right-1.5 px-3 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-md shadow-xs transition flex items-center space-x-1"
          >
            {isSearching ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Buscando...</span>
              </>
            ) : (
              <span>Buscar</span>
            )}
          </button>
        </form>

        {/* Botón de ubicación actual */}
        <button
          id="current-location-btn"
          type="button"
          onClick={() => {
            setShowMatchesPanel(false);
            onCurrentLocation();
          }}
          disabled={isLocating}
          className="flex items-center justify-center space-x-1.5 px-3.5 py-2 bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 border border-slate-200 text-slate-700 rounded-lg text-xs font-medium transition disabled:opacity-60 shrink-0"
          title="Detectar mi ubicación actual con GPS"
        >
          {isLocating ? (
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
          ) : (
            <Locate className="w-4 h-4 text-emerald-600" />
          )}
          <span>{isLocating ? 'Obteniendo GPS...' : 'Mi Ubicación Actual'}</span>
        </button>
      </div>

      {/* PANEL DE COINCIDENCIAS MÚLTIPLES (Despliega las opciones cuando hay varias) */}
      {showMatchesPanel && matchedOptions.length > 1 && (
        <div className="mt-3.5 p-3.5 bg-gradient-to-b from-emerald-50/50 to-slate-50/70 rounded-xl border border-emerald-300 shadow-xs">
          <div className="flex items-center justify-between pb-2.5 border-b border-emerald-200/80 mb-2.5">
            <div className="flex items-center space-x-2">
              <span className="p-1 bg-emerald-600 text-white rounded-md">
                <ListFilter className="w-3.5 h-3.5" />
              </span>
              <div>
                <span className="text-xs font-bold text-slate-900 block sm:inline">
                  Se encontraron {matchedOptions.length} coincidencias para "{lastSearchedTerm}"
                </span>
                <span className="text-[11px] text-slate-500 sm:ml-2">
                  Selecciona la opción deseada para posicionar el análisis:
                </span>
              </div>
            </div>

            <button
              id="close-matches-btn"
              type="button"
              onClick={() => setShowMatchesPanel(false)}
              className="text-slate-400 hover:text-slate-700 p-1 rounded-md hover:bg-slate-200/60 transition text-xs flex items-center space-x-1"
              title="Cerrar lista de opciones"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline text-[11px]">Cerrar</span>
            </button>
          </div>

          <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
            {matchedOptions.map((option, index) => (
              <button
                key={option.id}
                id={`match-option-${index}`}
                type="button"
                onClick={() => handleSelectOption(option)}
                className="w-full text-left p-2.5 rounded-lg bg-white hover:bg-emerald-50/90 border border-slate-200 hover:border-emerald-300 transition-all shadow-2xs hover:shadow-xs flex items-center justify-between gap-3 group"
              >
                <div className="flex items-start space-x-2.5">
                  <div className="p-1.5 rounded-md bg-slate-100 group-hover:bg-emerald-100 text-slate-500 group-hover:text-emerald-700 transition mt-0.5 shrink-0">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                      <span className="text-xs font-bold text-slate-900 group-hover:text-emerald-950">
                        {option.name}
                      </span>
                      {option.country && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-100 group-hover:bg-slate-200/80 text-slate-700 border border-slate-200 font-semibold">
                          {option.country}
                        </span>
                      )}
                      {option.type && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-emerald-50 text-emerald-800 border border-emerald-200 font-medium">
                          {option.type}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 group-hover:text-slate-800 mt-0.5 line-clamp-1">
                      {option.formattedAddress}
                    </p>
                    <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                      Coordenadas: {option.coordinates.lat.toFixed(5)}°, {option.coordinates.lng.toFixed(5)}°
                    </div>
                  </div>
                </div>

                <div className="self-center shrink-0">
                  <span className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 group-hover:bg-emerald-600 group-hover:text-white text-slate-700 transition flex items-center space-x-1">
                    <span>Seleccionar</span>
                    <ChevronRight className="w-3 h-3" />
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Botón flotante para reabrir panel de coincidencias si el usuario lo cerró */}
      {!showMatchesPanel && matchedOptions.length > 1 && (
        <div className="mt-2.5 flex items-center justify-between p-2 bg-emerald-50/70 border border-emerald-200 rounded-lg text-xs text-emerald-900">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-600"></span>
            Hay {matchedOptions.length} coincidencias disponibles para "{lastSearchedTerm}"
          </span>
          <button
            type="button"
            onClick={() => setShowMatchesPanel(true)}
            className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-[11px] font-semibold transition"
          >
            Ver opciones
          </button>
        </div>
      )}

      {/* Sugerencias Rápidas / Presets */}
      <div className="flex items-center space-x-2 mt-3 pt-2.5 border-t border-slate-100 overflow-x-auto text-xs">
        <span className="text-slate-400 flex items-center gap-1 shrink-0 text-[11px] font-medium">
          <Sparkles className="w-3 h-3 text-amber-500" />
          Lugares rápidos:
        </span>
        <div className="flex items-center space-x-1.5 overflow-x-auto py-0.5">
          {PRESET_PLACES.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => {
                setShowMatchesPanel(false);
                onSelectPreset(p.coords, p.name);
              }}
              className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] whitespace-nowrap transition"
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
