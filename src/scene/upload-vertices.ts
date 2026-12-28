import type { BufferAttribute } from 'three';

/** A draw range limits the draw call, but Three still uploads the entire
 * buffer unless we mark the part rewritten for this frame. The first
 * allocation remains full size so a larger catalogue can use it later. */
export function uploadVertices(attribute: BufferAttribute, vertices: number) {
  if (!vertices) return;
  // A previous frame may not have rendered this layer. Replace its pending
  // range rather than accumulating ranges while switching views.
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, Math.min(vertices, attribute.count) * attribute.itemSize);
  attribute.needsUpdate = true;
}
