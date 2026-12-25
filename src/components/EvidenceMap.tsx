import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Eye, EyeOff, Layers, MapPin, Maximize2, Minus, Plus } from 'lucide-react';

export interface MapEvidenceItem {
  id: string;
  title: string;
  verification_status: string;
  location_label: string;
  observation_at: string | null;
  latitude: number | null;
  longitude: number | null;
  uncertainty_radius_m: number | null;
}

interface EvidenceMapProps {
  center: [number, number];
  evidence: MapEvidenceItem[];
  onSelect: (item: MapEvidenceItem) => void;
  pickMode?: boolean;
  pickedCoords?: { lat: number; lng: number } | null;
  onPickCoords?: (coords: { lat: number; lng: number }) => void;
}

const LOC_COLORS: Record<string, string> = {
  verified: '#287C78',
  approximate: '#B87932',
  reported: '#64747A',
};

const TILE_LAYERS = {
  clean: {
    label: 'Clean',
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
  },
  voyager: {
    label: 'Streets',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
  },
} as const;

export function EvidenceMap({
  center,
  evidence,
  onSelect,
  pickMode = false,
  pickedCoords = null,
  onPickCoords,
}: EvidenceMapProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const pickMarkerRef = useRef<L.CircleMarker | null>(null);

  const [filter, setFilter] = useState<'all' | 'verified' | 'approximate' | 'reported' | 'contradicted'>('all');
  const [tileStyle, setTileStyle] = useState<keyof typeof TILE_LAYERS>('clean');
  const [showRadius, setShowRadius] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const plotted = useMemo(
    () =>
      evidence.filter(
        (e) =>
          typeof e.latitude === 'number' &&
          typeof e.longitude === 'number' &&
          (filter === 'all' ||
            (filter === 'contradicted' ? e.verification_status === 'contradicted' : e.location_label === filter)),
      ),
    [evidence, filter],
  );

  useEffect(() => {
    if (!ref.current || mapRef.current) return;
    const map = L.map(ref.current, { center, zoom: 13, zoomControl: false });
    tileRef.current = L.tileLayer(TILE_LAYERS[tileStyle].url, {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 19,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      layerRef.current = null;
      pickMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const handler = (e: L.LeafletMouseEvent) => {
      if (pickMode && onPickCoords) {
        onPickCoords({ lat: Number(e.latlng.lat.toFixed(5)), lng: Number(e.latlng.lng.toFixed(5)) });
      }
    };
    map.on('click', handler);
    map.getContainer().style.cursor = pickMode ? 'crosshair' : '';
    return () => {
      map.off('click', handler);
      map.getContainer().style.cursor = '';
    };
  }, [pickMode, onPickCoords]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) {
      map.removeLayer(tileRef.current);
    }
    tileRef.current = L.tileLayer(TILE_LAYERS[tileStyle].url, {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      maxZoom: 19,
    }).addTo(map);
  }, [tileStyle]);

  useEffect(() => {
    if (plotted.length > 0 && mapRef.current) {
      const bounds = L.latLngBounds(plotted.map((p) => [p.latitude as number, p.longitude as number]));
      mapRef.current.fitBounds(bounds.pad(0.25), { maxZoom: 15, animate: true });
    } else {
      mapRef.current?.setView(center, 13, { animate: true });
    }
  }, [center[0], center[1]]);

  useEffect(() => {
    const group = layerRef.current;
    if (!group) return;
    group.clearLayers();

    plotted.forEach((item) => {
      const lat = item.latitude as number;
      const lng = item.longitude as number;
      const isHovered = hoveredId === item.id;
      const color = item.verification_status === 'contradicted' ? '#B9574F' : LOC_COLORS[item.location_label] || '#64747A';
      const radius = item.uncertainty_radius_m || 200;

      if (showRadius) {
        L.circle([lat, lng], {
          radius,
          color,
          fillColor: color,
          fillOpacity: isHovered ? 0.22 : 0.1,
          weight: isHovered ? 2 : 1.5,
          dashArray: item.location_label === 'verified' ? undefined : '5 5',
        }).addTo(group);
      }

      const marker = L.circleMarker([lat, lng], {
        radius: isHovered ? 10 : 7.5,
        color: '#FFFFFF',
        weight: 2,
        fillColor: color,
        fillOpacity: 1,
      }).addTo(group);

      const when = item.observation_at ? new Date(item.observation_at).toLocaleString() : 'Timestamp unknown';
      marker.bindTooltip(
        `<div style="font-size:12px;"><strong>${item.title}</strong><br/>${item.location_label.toUpperCase()} · ${item.verification_status.replace(/_/g, ' ')}<br/>${when}</div>`,
        { direction: 'top', offset: [0, -8] },
      );
      marker.on('click', () => onSelect(item));
      marker.on('mouseover', () => setHoveredId(item.id));
      marker.on('mouseout', () => setHoveredId(null));
    });
  }, [plotted, onSelect, showRadius, hoveredId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (pickMarkerRef.current) {
      map.removeLayer(pickMarkerRef.current);
      pickMarkerRef.current = null;
    }
    if (pickedCoords) {
      pickMarkerRef.current = L.circleMarker([pickedCoords.lat, pickedCoords.lng], {
        radius: 9,
        color: '#1D3038',
        weight: 2,
        fillColor: '#4BAEA9',
        fillOpacity: 0.9,
      }).addTo(map);
    }
  }, [pickedCoords]);

  const fitAll = () => {
    if (!mapRef.current) return;
    if (plotted.length > 0) {
      const bounds = L.latLngBounds(plotted.map((p) => [p.latitude as number, p.longitude as number]));
      mapRef.current.fitBounds(bounds.pad(0.25), { maxZoom: 15, animate: true });
    } else {
      mapRef.current.setView(center, 13, { animate: true });
    }
  };

  return (
    <div className="rounded-xl border border-line bg-panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-line">
        <div>
          <h3 className="text-sm font-semibold text-ink">Authorized location reference map</h3>
          <p className="text-xs text-muted mt-0.5">
            {pickMode
              ? 'Click anywhere on the map to set coordinates.'
              : 'Distinguishes verified, approximate, and reported points. No movement paths are inferred.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-0.5 bg-subtle rounded-lg">
            {(['all', 'verified', 'approximate', 'reported', 'contradicted'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap cursor-pointer ${
                  filter === k ? 'bg-panel text-ink shadow-xs' : 'text-muted hover:text-ink'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowRadius((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle whitespace-nowrap cursor-pointer"
            title="Toggle uncertainty radius rings"
          >
            {showRadius ? <Eye className="h-3.5 w-3.5 text-accent" /> : <EyeOff className="h-3.5 w-3.5 text-muted" />}
            <span>Radii</span>
          </button>
          <button
            type="button"
            onClick={() => setTileStyle((prev) => (prev === 'clean' ? 'voyager' : 'clean'))}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-line rounded-lg text-ink hover:bg-subtle whitespace-nowrap cursor-pointer"
            title="Switch map style"
          >
            <Layers className="h-3.5 w-3.5 text-muted" />
            <span>{TILE_LAYERS[tileStyle].label}</span>
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-12">
        <div className="lg:col-span-8 relative h-[420px] w-full">
          <div ref={ref} className="h-full w-full" />
          <div className="absolute top-3 end-3 z-[400] flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => mapRef.current?.zoomIn()}
              className="h-9 w-9 flex items-center justify-center rounded-lg bg-panel border border-line text-ink hover:bg-subtle shadow-sm cursor-pointer"
              aria-label="Zoom in"
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => mapRef.current?.zoomOut()}
              className="h-9 w-9 flex items-center justify-center rounded-lg bg-panel border border-line text-ink hover:bg-subtle shadow-sm cursor-pointer"
              aria-label="Zoom out"
            >
              <Minus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={fitAll}
              className="h-9 w-9 flex items-center justify-center rounded-lg bg-panel border border-line text-ink hover:bg-subtle shadow-sm cursor-pointer"
              aria-label="Fit all markers"
              title="Fit all markers"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => mapRef.current?.setView(center, 13)}
              className="h-9 w-9 flex items-center justify-center rounded-lg bg-panel border border-line text-ink hover:bg-subtle shadow-sm cursor-pointer"
              aria-label="Recenter map"
            >
              <Crosshair className="h-4 w-4" />
            </button>
          </div>
          {pickedCoords ? (
            <div className="absolute bottom-3 start-3 z-[400] rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-mono text-ink shadow-sm">
              Selected: {pickedCoords.lat}, {pickedCoords.lng}
            </div>
          ) : null}
        </div>

        {/* Interactive Synced Pin Directory */}
        <aside className="lg:col-span-4 border-t lg:border-t-0 lg:border-s border-line bg-panel max-h-[420px] overflow-y-auto divide-y divide-line">
          <div className="px-4 py-2.5 bg-subtle/40 text-xs font-medium text-muted flex items-center justify-between sticky top-0">
            <span>Plotted points</span>
            <span className="font-mono tabular-nums text-ink">{plotted.length}</span>
          </div>
          {plotted.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <MapPin className="h-5 w-5 text-muted mx-auto" />
              <p className="text-xs text-muted">
                No geocoded evidence matches the current filter. Log evidence with coordinates to plot points.
              </p>
            </div>
          ) : (
            plotted.map((item) => {
              const color = item.verification_status === 'contradicted' ? '#B9574F' : LOC_COLORS[item.location_label] || '#64747A';
              const active = hoveredId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setHoveredId(item.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => {
                    if (mapRef.current && item.latitude && item.longitude) {
                      mapRef.current.setView([item.latitude, item.longitude], 15, { animate: true });
                    }
                    onSelect(item);
                  }}
                  className={`w-full px-4 py-3 text-start transition-colors cursor-pointer ${
                    active ? 'bg-accent-soft/60' : 'hover:bg-subtle/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium capitalize text-ink">
                      <span className="h-2 w-2 rounded-xs shrink-0" style={{ backgroundColor: color }} />
                      {item.location_label}
                    </span>
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      ±{item.uncertainty_radius_m || 200}m
                    </span>
                  </div>
                  <div className="text-xs font-medium text-ink mt-1 truncate">{item.title}</div>
                  <div className="text-[11px] text-muted mt-0.5 capitalize">
                    {item.verification_status.replace(/_/g, ' ')}
                  </div>
                </button>
              );
            })
          )}
        </aside>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5 border-t border-line bg-subtle/50 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-xs bg-[#287C78]" />Verified</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-xs bg-[#B87932]" />Approximate</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-xs bg-[#64747A]" />Reported</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-xs bg-[#B9574F]" />Contradicted</span>
        <span className="ms-auto">Restricted to authorized roles</span>
      </div>
    </div>
  );
}
