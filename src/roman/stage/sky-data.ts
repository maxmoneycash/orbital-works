/**
 * Geometry measured off the stage's pictures (in each image's UV, 0 … 1).
 *
 * M31_CHIPS: the eighteen detectors' outlines in NASA's simulated Roman
 * pointing on Andromeda (andromeda.webp, from svs.gsfc.nasa.gov/13497),
 * found by thresholding the image: [x0, y0, x1, y1].
 *
 * M31_HUBBLE: Hubble's WFC3/IR field (136″ × 123″) to the same scale. A
 * detector is 4,096 px at 0.11″, 450.6″ across, so the field is
 * 136/450.6 of a chip wide and 123/450.6 of one tall (218 such fields fill
 * the eighteen chips' area).
 */
export const M31_CHIPS: [number, number, number, number][] = [
  [0.0454, 0.2164, 0.1872, 0.4468], [0.0465, 0.4536, 0.1886, 0.6843], [0.047, 0.7235, 0.1893, 0.9548],
  [0.2003, 0.0946, 0.3423, 0.3253], [0.2003, 0.3337, 0.3421, 0.5641], [0.2003, 0.6034, 0.3427, 0.8344],
  [0.353, 0.0455, 0.495, 0.2762], [0.3528, 0.286, 0.4948, 0.5167], [0.353, 0.5537, 0.495, 0.7845],
  [0.5055, 0.0463, 0.6477, 0.2773], [0.5066, 0.2866, 0.6485, 0.5173], [0.5067, 0.5543, 0.6485, 0.7847],
  [0.6589, 0.0971, 0.8012, 0.3284], [0.6589, 0.3351, 0.801, 0.5661], [0.6591, 0.6043, 0.801, 0.835],
  [0.8123, 0.2195, 0.9546, 0.451], [0.8111, 0.4555, 0.9534, 0.6865], [0.8116, 0.7241, 0.9535, 0.9548],
];

const CHIP_W = 0.1421, CHIP_H = 0.2308;
export const M31_HUBBLE = { cx: 0.4238, cy: 0.4014, w: CHIP_W * (136 / 450.6), h: CHIP_H * (123 / 450.6) };

export const M31_FOCUS = {
  /** The zoomed star in NASA's first-photons frame (first-light.webp), its inset's centre. */
  firstInset: [0.783, 0.6725] as [number, number],
};
