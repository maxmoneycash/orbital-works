/**
 * Large pictures onto the graphics chip without anybody noticing: a planet's map is a hundred
 * megabytes there, and sent all at once it would stop the flight for a tenth of a second. It is
 * unpacked off to the side and goes up a strip at a time, one to a frame.
 */
import * as THREE from 'three';

const frame = () => new Promise<void>((done) => { let once = false; const go = () => { if (!once) { once = true; done(); } }; requestAnimationFrame(go); setTimeout(go, 80); });
/** most: as wide as it may be; a wider one is made smaller first. */
export async function slowly(renderer: THREE.WebGLRenderer, url: string, most: number): Promise<THREE.Texture> {
  const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); const how: ImageBitmapOptions = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }, wide = Math.min(most, renderer.capabilities.maxTextureSize); let b = await createImageBitmap(await r.blob(), how);
  if (b.width > wide) { const s = await createImageBitmap(b, { resizeWidth: wide, resizeHeight: Math.round((b.height * wide) / b.width), resizeQuality: 'medium' }); b.close(); b = s; }
  const { width: w, height: h } = b, t = new THREE.DataTexture(null, w, h); t.wrapS = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8; t.generateMipmaps = true; t.source.dataReady = false; t.needsUpdate = true; renderer.initTexture(t);
  const gl = renderer.getContext() as WebGL2RenderingContext, at = (renderer.properties.get(t) as { __webglTexture: WebGLTexture }).__webglTexture, step = Math.max(64, Math.ceil(h / Math.ceil((w * h) / 1.6e6)));
  for (let y = 0; y < h; y += step) {
    const n = Math.min(step, h - y), s = await createImageBitmap(b, 0, y, w, n); await frame();
    renderer.state.bindTexture(gl.TEXTURE_2D, at); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, s); s.close();
  }
  b.close(); await frame(); renderer.state.bindTexture(gl.TEXTURE_2D, at); gl.generateMipmap(gl.TEXTURE_2D); renderer.state.unbindTexture(); return t;
}
