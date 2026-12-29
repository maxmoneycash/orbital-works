import { Texture } from 'three';

// A mobile-sized copy can win on a slow connection. Keep the full image
// in flight so the same material sharpens if it eventually arrives.
const TRY_SMALL = 1500;
const SHOW_SCENE = 4000;
const STOP_LOADING = 45000;

type ImageKind = 'earth' | 'moon' | 'normal' | 'sprite' | 'blank' | 'sky';

export function placeholder(kind: ImageKind) {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = kind === 'sprite' ? 32 : 16;
  const ctx = canvas.getContext('2d');
  if (!ctx || kind === 'blank') return canvas;
  if (kind === 'sprite') {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(16, 16, 8, 0, 2 * Math.PI);
    ctx.fill();
  } else {
    ctx.fillStyle = { earth: '#285482', moon: '#868481', normal: '#8080ff', sky: '#000000' }[kind];
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas;
}

/** Keep a usable texture even with a bad response, a missing file or a
 * stalled connection. Use an image element so WebGL can re-upload it after
 * a context reset. A late response may only improve the current image.
 * For optional detail (null), keep the working map until a real image arrives. */
export function trackerTexture(url: string, kind: ImageKind, smaller?: string): Promise<Texture>;
export function trackerTexture(url: string, kind: null): Promise<Texture | null>;
export function trackerTexture(url: string, kind: ImageKind | null, smaller?: string): Promise<Texture | null> {
  return new Promise((ready) => {
    const texture = new Texture();
    const pending = new Set<HTMLImageElement>();
    let quality = -1;
    let triedSmall = false;
    const fallback = kind ? setTimeout(() => show(placeholder(kind), 0), SHOW_SCENE) : undefined;
    const backup = smaller ? setTimeout(trySmall, TRY_SMALL) : undefined;
    const stop = setTimeout(cancel, STOP_LOADING);

    function cancel() {
      clearTimeout(backup);
      clearTimeout(stop);
      for (const img of pending) {
        img.onload = img.onerror = null;
        img.removeAttribute('src');
      }
      pending.clear();
      if (!kind && quality < 0) ready(null);
    }

    function show(image: HTMLImageElement | HTMLCanvasElement, rank: number) {
      if (rank <= quality) return;
      clearTimeout(fallback);
      // WebGL2 allocates immutable storage. Free it before resizing a map.
      if (quality >= 0) texture.dispose();
      texture.image = image;
      texture.needsUpdate = true;
      quality = rank;
      ready(texture);
    }

    function trySmall() {
      if (!smaller || triedSmall || quality === 2) return;
      triedSmall = true;
      start(smaller, 1);
    }

    function start(src: string, rank: number) {
      const img = new Image();
      pending.add(img);
      img.crossOrigin = 'anonymous';
      img.onload = async () => {
        img.onload = img.onerror = null;
        // Start decoding optional detail while the flight still has a
        // preview. Otherwise WebGL can do it synchronously on the first draw.
        if (!kind && img.decode) {
          try { await img.decode(); }
          catch { cancel(); return; }
        }
        if (!pending.delete(img)) return; // The deadline may have passed during decode.
        show(img, rank);
        if (rank === 2 || !pending.size) cancel();
      };
      img.onerror = () => {
        pending.delete(img);
        img.onload = img.onerror = null;
        trySmall();
        if (!pending.size) {
          if (kind && quality < 0) show(placeholder(kind), 0);
          cancel();
        }
      };
      img.src = src;
    }

    start(url, 2);
  });
}
