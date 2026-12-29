import { BufferAttribute, BufferGeometry } from 'three';

/**
 * Build straight into the final buffers. At 512 segments the three globes
 * alone have 4.7 million indices. Growing JS arrays and copying them to the
 * GPU buffers during startup can cost more memory than the Lite maps.
 */
export function globeGeometry(
  layer: 'earth' | 'moon' | 'atmosphere', radius: number, detail: number, previous?: BufferGeometry,
  moon?: BufferGeometry,
): BufferGeometry {
  // Detail can come from an old or damaged settings record.
  const n = [32, 64, 128, 256, 512].includes(detail) ? detail : 64;
  const stride = n + 1, count = stride * stride;
  if (previous?.getAttribute('position').count === count) return previous;

  const earth = layer === 'earth';
  // The Moon and atmosphere have identical unit normals and pole fans.
  // Share just the immutable arrays, giving Three separate GL attributes
  // so either geometry can be disposed or restored independently.
  const share = layer === 'atmosphere' && moon?.getAttribute('normal')?.count === count
    && moon.index?.count === 6 * n * (n - 1);
  const position = new Float32Array(3 * count);
  const normal = share ? moon.getAttribute('normal').array : new Float32Array(3 * count);
  const uv = layer === 'atmosphere' ? null : new Float32Array(2 * count);

  // The Earth shader uses longitude centred at u = 0.5 and north at v = 0.
  // Moon and atmosphere retain Three's SphereGeometry convention.
  const xs = new Float64Array(stride), zs = new Float64Array(stride);
  for (let col = 0; col <= n; col++) {
    const angle = (col / n - (earth ? 0.5 : 0)) * 2 * Math.PI;
    xs[col] = earth ? Math.cos(angle) : -Math.cos(angle);
    zs[col] = earth ? -Math.sin(angle) : Math.sin(angle);
  }
  let vertex = 0;
  for (let row = 0; row <= n; row++) {
    const v = row / n, ring = Math.sin(v * Math.PI), y = Math.cos(v * Math.PI);
    const offset = earth ? 0 : row === 0 ? 0.5 / n : row === n ? -0.5 / n : 0;
    for (let col = 0; col <= n; col++, vertex++) {
      const x = xs[col] * ring, z = zs[col] * ring;
      position[3 * vertex] = x * radius;
      position[3 * vertex + 1] = y * radius;
      position[3 * vertex + 2] = z * radius;
      if (!share) {
        normal[3 * vertex] = x;
        normal[3 * vertex + 1] = y;
        normal[3 * vertex + 2] = z;
      }
      if (uv) {
        uv[2 * vertex] = col / n + offset;
        uv[2 * vertex + 1] = earth ? v : 1 - v;
      }
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  if (uv) geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(share ? moon.index!.array : globeIndices(n, earth), 1));
  previous?.dispose();
  return geometry;
}

function globeIndices(n: number, earth: boolean) {
  const stride = n + 1;
  const Index = stride * stride > 65535 ? Uint32Array : Uint16Array;
  const index = new Index(6 * n * (earth ? n : n - 1));
  // Keep the original triangle diagonals for displacement, including
  // Earth's duplicated pole vertices. The other two use triangle fans.
  let i = 0;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const a = row * stride + col, b = a + stride;
      if (earth) {
        index[i++] = a; index[i++] = b; index[i++] = a + 1;
        index[i++] = b; index[i++] = b + 1; index[i++] = a + 1;
      } else {
        if (row > 0) { index[i++] = a + 1; index[i++] = a; index[i++] = b + 1; }
        if (row < n - 1) { index[i++] = a; index[i++] = b; index[i++] = b + 1; }
      }
    }
  }

  return index;
}
