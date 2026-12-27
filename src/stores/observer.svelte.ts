import { preferences } from '../data/preferences';
export interface ObserverLocation {
  name: string;
  lat: number;    // degrees, -90 to 90
  lon: number;    // degrees, -180 to 180
  alt: number;    // meters above sea level
}

const STORAGE_KEY = 'orbital_observer';

class ObserverStore {
  location = $state<ObserverLocation>({
    name: '',
    lat: 51.4769,
    lon: -0.0005,
    alt: 46,
  });

  isSet = $state(true);
  /** Somebody has said where they are; until then it is Greenwich, and not worth a pin. */
  chosen = $state(false);

  onLocationChange: ((loc: ObserverLocation) => void) | null = null;

  load() {
    const saved = preferences.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (!parsed || typeof parsed !== 'object') return;
        const loc = { ...this.location, ...parsed };
        if (!Number.isFinite(loc.lat) || Math.abs(loc.lat) > 90 ||
            !Number.isFinite(loc.lon) || Math.abs(loc.lon) > 180 ||
            !Number.isFinite(loc.alt) || typeof loc.name !== 'string') return;
        this.location = loc;
        this.isSet = this.chosen = true;
      } catch { /* use default */ }
    }
  }

  setLocation(loc: Partial<ObserverLocation>) {
    this.location = { ...this.location, ...loc };
    this.isSet = this.chosen = true;
    preferences.setItem(STORAGE_KEY, JSON.stringify(this.location));
    this.onLocationChange?.(this.location);
  }

  setFromLatLon(lat: number, lon: number, alt?: number) {
    this.setLocation({ lat, lon, alt: alt ?? 0, name: '' });
  }

  /** Format location as a display string (for UI, not the name field) */
  get displayName(): string {
    if (this.location.name) return this.location.name;
    const ns = this.location.lat >= 0 ? 'N' : 'S';
    const ew = this.location.lon >= 0 ? 'E' : 'W';
    return `${Math.abs(this.location.lat).toFixed(2)}\u00B0${ns}, ${Math.abs(this.location.lon).toFixed(2)}\u00B0${ew}`;
  }
}

export const observerStore = new ObserverStore();
