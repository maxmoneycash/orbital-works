/**
 * Small textures or full ones. The full set unpacks to nearly a gigabyte of
 * GPU memory (four 8192 x 4096 maps), more than iOS lets a page keep, so
 * touch devices and low-memory computers start on the small set. A choice
 * made in Settings wins. Keep this in sync with the preload in index.html.
 */
export const isLite: boolean = (() => {
  if (typeof __FORCED_TEXTURE_QUALITY__ !== 'undefined' && __FORCED_TEXTURE_QUALITY__) return __FORCED_TEXTURE_QUALITY__ === 'lite';
  try {
    const saved = localStorage.getItem('orbital_lite_mode');
    if (saved === 'true' || saved === 'false') return saved === 'true';
  } catch { /* no storage: go by the device */ }
  const memory = typeof navigator === 'undefined' ? undefined : (navigator as { deviceMemory?: number }).deviceMemory;
  if (memory && memory > 0 && memory <= 4) return true;
  return typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
})();
