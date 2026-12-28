/**
 * A planet's map can take a hundred megabytes. Upload a strip per frame so
 * the flight stays responsive, and stop as soon as the planet is dropped.
 */
import * as THREE from 'three';
import { whenVisible } from './visible-time';

// The slow-frame timeout must not keep sending strips to the GPU behind
// another tab. Dropping the planet releases both waits even if rAF is parked.
async function waitForView(signal: AbortSignal, frame = false) {
  const page = typeof document === 'undefined' ? null : document;
  if (frame && !page?.hidden && !signal.aborted) {
    await new Promise<void>((done) => {
      const id = requestAnimationFrame(wake);
      const timer = setTimeout(wake, 80);
      signal.addEventListener('abort', wake);
      function wake() {
        cancelAnimationFrame(id);
        clearTimeout(timer);
        signal.removeEventListener('abort', wake);
        done();
      }
    });
  }
  if (page?.hidden) await whenVisible(page, signal);
}

/** most: as wide as it may be; a wider one is made smaller first. */
export async function slowly(renderer: THREE.WebGLRenderer, url: string, most: number, signal: AbortSignal): Promise<THREE.Texture> {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const check = () => {
    signal.throwIfAborted();
    if (gl.isContextLost()) throw new Error('Graphics interrupted');
  };
  await waitForView(signal);
  check();
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const wide = Math.min(most, renderer.capabilities.maxTextureSize);
  const blob = await r.blob();
  await waitForView(signal);
  check();
  let image = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  let texture: THREE.DataTexture | undefined;
  try {
    await waitForView(signal);
    check();
    if (image.width > wide) {
      const scaled = await createImageBitmap(image, {
        resizeWidth: wide, resizeHeight: Math.round((image.height * wide) / image.width), resizeQuality: 'medium',
      });
      image.close();
      image = scaled;
      await waitForView(signal);
      check();
    }
    const { width: w, height: h } = image;
    texture = new THREE.DataTexture(null, w, h);
    texture.wrapS = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.anisotropy = 8;
    texture.generateMipmaps = true;
    texture.source.dataReady = false;
    texture.needsUpdate = true;
    renderer.initTexture(texture);
    const at = (renderer.properties.get(texture) as { __webglTexture: WebGLTexture }).__webglTexture;
    const step = Math.max(64, Math.ceil(h / Math.ceil((w * h) / 1.6e6)));
    for (let y = 0; y < h; y += step) {
      const strip = await createImageBitmap(image, 0, y, w, Math.min(step, h - y));
      try {
        await waitForView(signal, true);
        check();
        renderer.state.bindTexture(gl.TEXTURE_2D, at);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, gl.RGBA, gl.UNSIGNED_BYTE, strip);
      } finally { strip.close(); }
    }
    await waitForView(signal, true);
    check();
    renderer.state.bindTexture(gl.TEXTURE_2D, at);
    gl.generateMipmap(gl.TEXTURE_2D);
    renderer.state.unbindTexture();
    return texture;
  } catch (e) {
    texture?.dispose();
    throw e;
  } finally { image.close(); }
}
