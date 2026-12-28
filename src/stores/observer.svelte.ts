import { preferences } from '../data/preferences';
export interface ObserverLocation {
  name: string;
  lat: number;    // degrees, -90 to 90
  lon: number;    // degrees, -180 to 180
  alt: number;    // meters above sea level
}

const STORAGE_KEY = 'orbital_observer';

function validLocation(loc: ObserverLocation) {
  return Number.isFinite(loc.lat) && Math.abs(loc.lat) <= 90 &&
    Number.isFinite(loc.lon) && Math.abs(loc.lon) <= 180 &&
    Number.isFinite(loc.alt) && typeof loc.name === 'string';
}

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

  private request = 0;
  locating = $state(false);
  locationFailed = $state(false);

  onLocationChange: ((loc: ObserverLocation) => void) | null = null;

  load() {
    const saved = preferences.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (!parsed || typeof parsed !== 'object') return;
        const loc = { name: '', alt: 0, ...parsed };
        if (!validLocation(loc)) return;
        this.location = loc;
        this.isSet = this.chosen = true;
      } catch { /* use default */ }
    }
  }

  setLocation(loc: Partial<ObserverLocation>) {
    const next = { ...this.location, ...loc };
    if (!validLocation(next)) return false;
    this.cancelLocationRequest();
    this.location = next;
    this.isSet = this.chosen = true;
    preferences.setItem(STORAGE_KEY, JSON.stringify(this.location));
    this.onLocationChange?.(this.location);
    return true;
  }

  setFromLatLon(lat: number, lon: number, alt?: number) {
    this.setLocation({ lat, lon, alt: alt ?? 0, name: '' });
  }

  // A permission prompt can outlive the panel. A later edit, pin drag or
  // request from the command palette always supersedes the previous one.
  cancelLocationRequest() {
    this.request++;
    this.locating = this.locationFailed = false;
  }

  requestLocation(apply: PositionCallback) {
    const request = ++this.request;
    this.locating = true;
    this.locationFailed = false;
    const fail = () => {
      if (this.request !== request) return;
      this.locating = false;
      this.locationFailed = true;
    };
    if (!navigator.geolocation) return fail();
    navigator.geolocation.getCurrentPosition(pos => {
      if (this.request !== request) return;
      this.locating = false;
      apply(pos);
    }, fail, { enableHighAccuracy: true, timeout: 15000 });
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
