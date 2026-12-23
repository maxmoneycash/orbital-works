/**
 * Small textures or full ones. The full set unpacks to nearly a gigabyte of
 * GPU memory (four 8192 x 4096 maps), more than iOS lets a page keep, so
 * phones and tablets start on the small set. A choice made in Settings wins.
 */
export const isLite: boolean = (() => {
  if (__FORCED_TEXTURE_QUALITY__) return __FORCED_TEXTURE_QUALITY__ === 'lite';
  try {
    const saved = localStorage.getItem('orbital_lite_mode');
    if (saved != null) return saved === 'true';
  } catch { /* no storage: go by the device */ }
  return typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
})();
