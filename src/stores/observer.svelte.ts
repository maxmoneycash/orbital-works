import { preferences } from '../data/preferences';
import { getElevation, isElevationLoaded, loadElevation } from '../astro/elevation';
import { isLite } from '../lite';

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
    return this.setLocation({ lat, lon, alt: alt ?? 0, name: '' });
  }

  /** Keep a measured altitude, including zero. If the device has none, use
   * the same terrain lookup and late-edit protection as a dropped pin. */
  setFromPosition(coords: GeolocationCoordinates) {
    const lat = Number(coords.latitude.toFixed(4));
    const lon = Number(coords.longitude.toFixed(4));
    if (coords.altitude == null) {
      void this.prepareElevation();
      this.setFromSurface(lat, lon);
    } else {
      this.setFromLatLon(lat, lon, Math.max(0, Math.round(coords.altitude)));
    }
  }

  private elevation: Promise<void> | null = null;
  private altitudeRequest = -1;
  altitudeStatus = $state<'idle' | 'loading' | 'unavailable'>('idle');

  /** Start the 18 MB lookup on observer intent only. One completion handles
   * even a long drag, applying only to its latest position. */
  prepareElevation() {
    if (isLite || isElevationLoaded()) return;
    return this.elevation ??= loadElevation().then(() => {
      this.elevation = null;
      if (this.altitudeRequest === this.request) this.applyAltitude();
      else if (isElevationLoaded()) this.altitudeStatus = 'idle';
      this.altitudeRequest = -1;
    });
  }

  /** Move the pin immediately, using the sensor altitude or sea level while waiting. */
  setFromSurface(lat: number, lon: number, fallback = 0) {
    const alt = isElevationLoaded() ? getElevation(lat, lon) : fallback;
    if (this.setFromLatLon(lat, lon, alt) && this.elevation) this.altitudeRequest = this.request;
  }

  lookupAltitude() {
    this.cancelLocationRequest();
    this.altitudeStatus = 'loading';
    if (this.prepareElevation()) this.altitudeRequest = this.request;
    else this.applyAltitude();
  }

  private applyAltitude() {
    const explicit = this.altitudeStatus === 'loading';
    if (!isElevationLoaded()) {
      if (explicit) this.altitudeStatus = 'unavailable';
      return;
    }
    const { lat, lon, alt } = this.location;
    const metres = getElevation(lat, lon);
    if (explicit || metres !== alt) this.setLocation({ alt: metres });
  }

  // A permission prompt can outlive the panel. A later edit, pin drag or
  // request from the command palette always supersedes the previous one.
  cancelLocationRequest() {
    this.request++;
    this.altitudeStatus = 'idle';
    this.locating = this.locationFailed = false;
  }

  requestLocation(apply: PositionCallback) {
    this.cancelLocationRequest();
    const request = this.request;
    this.locating = true;
    const fail = () => {
      if (this.request !== request) return;
      this.locating = false;
      this.locationFailed = true;
    };
    try {
      const geo = navigator.geolocation;
      if (!geo) return fail();
      geo.getCurrentPosition(pos => {
        if (this.request !== request) return;
        this.locating = false;
        apply(pos);
      }, fail, { enableHighAccuracy: true, timeout: 15000 });
    } catch {
      fail();
    }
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
