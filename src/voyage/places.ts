/**
 * Roman's first pictures, released by NASA on 7 December 2026, as places to fly.
 *
 * What is true of each comes from NASA's release and its guided pictures; the
 * positions of the finds are where they are in the picture. How far back each
 * thing sits is modelled (scripts/voyage/shape.py), and the screen says so.
 */
import type { CrowdLook } from './crowd';

export interface Find {
  id: string; title: string; text: string;
  /** Where it is in the picture: fractions of its width and height, from the top left. */
  x: number; y: number;
  /** Half heights in front of the gas there; gas places work the depth out, others give `z` themselves. */
  before?: number; z?: number;
  /** How much of the picture's width its close-up shows. */
  w: number;
  /** How much of the width its full-size picture of the clouds covers (scripts/voyage/detail.py): painted over them close by. */
  near?: number;
  /** Its close-up stands in the space too, being too small for the picture to show well: the oval of it to show (fractions of half its side, y up: middle, half axes, turn), and for a flat thing its lean. */
  cut?: { oval: [number, number, number, number, number]; slope?: [number, number]; gain?: number };
  /** How bright its close-up's own stars are drawn, where not as elsewhere (1). */
  lit?: number;
  /** A cluster: one ball of stars, not a star with others round it. */
  ball?: boolean;
  /** From how far off it is first seen, half heights, when its close-up's width does not say. */
  from?: number;
  /** How far this one is, when it is not where the rest of the picture is. */
  far?: string;
}
export interface PlaceDef {
  id: string; name: string;
  /** What it is, in a few words. */
  kind: string;
  /** How far, and how wide the picture is there. */
  far: string; wide: string;
  /** Light-years in one half height of the picture. */
  ly: number;
  line: string;
  /** What had to be modelled, and from what. */
  model: string;
  /** The same in three words, when it is not the depth. */
  real?: string;
  finds: Find[];
  look: { sun: [number, number, number]; dense?: number; haze?: number; shade?: number; billow?: number; stars?: number; cruise?: number; /** How far off a find is first looked at, half heights. */ near?: number; /** Which side it is first seen from: round, and above, radians from Earth's. */ from?: [number, number]; /** How much of the gas's light is left once inside, where the stars that made it are drawn themselves: 0 to 1. */ glow?: number; /** Light-year rulings on the picture, half heights apart. */ rule?: number; /** The dust is whole clouds standing free, not threads on a wall. */ free?: boolean; /** How much brighter the glow may be drawn in flight where it is faint: times. */ eyes?: number; /** The stars filled in between Roman's brightest (src/voyage/crowd.ts). */ crowd?: CrowdLook; /** How much of their light is left in flight, where they would be in front of the ground: 0 to 1. */ air?: number; /** How soon a place ends toward the picture's corners, half pictures from its middle: less, and it is rounder. */ round?: number; /** How many times wider a near star is drawn, at most: less in a whole galaxy, where none is ever near. */ grow?: number; /** Contrast given back once inside, where gas lies in front of gas: 0 to 1. */ punch?: number };
  credit: string;
  /** The way round for a lap (src/voyage/lap.ts): points of it, across and down the picture and half heights behind it (scripts/voyage/way.py); the time that earns gold; how the ship that did it flew; and the edition of all that, to raise when the way changes. */
  lap?: { way: [number, number, number][]; gold: number; pace: string; v: number };
}

/** Raise it when anything in public/voyage is made again: browsers keep those files for a week, and they only fit each other. */
export const EDITION = 8;

const IMG = 'NASA, STScI, Caltech/IPAC';
export const PLACES: PlaceDef[] = [
  {
    id: 'carina', name: 'Carina Nebula', kind: 'Where stars are made', far: '7,600 light-years away', wide: '180 light-years across', ly: 56,
    line: 'Two million stars, and a hollow big enough to fly into.',
    model: 'Colours, clouds and the bright stars are Roman’s; the faintest stars are filled in. Depth is modelled: young stars have blown the hollows out, and the dark dust stands in front.',
    finds: [
      { id: 'gum31', title: 'Gum 31', text: 'Young stars are hollowing out this cloud from the inside. Their light eats the dust away and makes the gas around them glow blue.', x: 0.470, y: 0.590, before: 0.26, w: 0.2, from: 1.6, near: 0.26 },
      { id: 'jet', title: 'A star being born', text: 'Somewhere inside this dust, a newborn star is firing out a jet and carving itself a cavity.', x: 0.2685, y: 0.612, before: 0.02, w: 0.026, near: 0.055 },
      { id: 'beehive', title: 'The Red Beehive', text: 'Probably a broken shell of dust, hollowed out by young stars. The top curves toward Earth. The bottom is open.', x: 0.683, y: 0.415, before: 0.03, w: 0.05, near: 0.085 },
      { id: 'planetary', title: 'A star’s last breath', text: 'A dying star has puffed off this shell of gas. Amateur astronomers found it, and no picture had shown its structure this well.', x: 0.2198, y: 0.7145, before: 0.02, w: 0.006, near: 0.022 },
    ],
    look: { punch: 0.35, sun: [-0.10, -0.17, -0.22], dense: 1.6, haze: 0.05, shade: 0.9, stars: 0.042, crowd: { gain: 0.022, much: 0.5, at: 0.15, deep: 0.7, cool: 0.35 } }, credit: IMG,
    lap: { v: 1, gold: 29, pace: 'AQAiEQBOkP8DB4T_w-2U-Mmf3t2c4wm6AR3eDTDuFVMKI1dBITdiDkpdC0sgDErxDE-3CR6U-N-X96axCZHrEYsGBIr17JHs5IkD6JYp8KFL_bFYBMVlBu11EgpzCChs20M-vGkXx3Lx-WndKELINA', way: [[0.495, 0.265, -0.014], [0.454, 0.378, 0.059], [0.419, 0.488, 0.137], [0.418, 0.612, 0.177], [0.46, 0.713, 0.123], [0.528, 0.705, -0.003], [0.573, 0.597, -0.057], [0.618, 0.47, -0.074], [0.696, 0.406, -0.117], [0.782, 0.446, -0.161], [0.825, 0.572, -0.183], [0.801, 0.702, -0.111], [0.738, 0.787, -0.158], [0.657, 0.822, -0.22], [0.56, 0.834, -0.173], [0.477, 0.857, -0.097], [0.391, 0.863, -0.079], [0.316, 0.811, -0.018], [0.251, 0.728, -0.011], [0.19, 0.632, -0.044], [0.148, 0.527, 0.003], [0.134, 0.389, -0.089], [0.135, 0.249, -0.102], [0.179, 0.166, 0.055], [0.252, 0.137, 0.213], [0.33, 0.133, 0.256], [0.402, 0.135, 0.208], [0.462, 0.163, 0.082]] },
  },
  {
    id: 'orion', name: 'Orion Nebula', kind: 'The nearest big star factory', far: '1,500 light-years away', wide: '44 light-years across', ly: 23,
    line: 'You can see it with your own eyes from Earth. Now go inside.',
    model: 'Colours, clouds and the bright stars are Roman’s; the faintest stars are filled in. Depth is modelled as the bowls astronomers know: one great cavity, open toward us, and two smaller bubbles beside it.',
    finds: [
      { id: 'trapezium', title: 'The Trapezium', text: 'Four hot young stars at the heart of it light up almost everything you see here.', x: 0.5235, y: 0.500, before: 0.20, w: 0.05, from: 1.25, near: 0.11 },
      { id: 'm43', title: 'Messier 43', text: 'A ball of gas with a star of its own, cut off from the great nebula by a lane of dust.', x: 0.532, y: 0.420, before: 0.02, w: 0.07, near: 0.11 },
      { id: 'filament', title: 'The next stars', text: 'Cold gas is falling together along this orange thread. Stars are switching on inside it now.', x: 0.600, y: 0.325, before: 0.02, w: 0.1, near: 0.15 },
      { id: 'runningman', title: 'The Running Man', text: 'Another hollow, further along the same cloud, lit violet by its own young stars.', x: 0.672, y: 0.190, before: 0.06, w: 0.19, near: 0.25 },
    ],
    look: { punch: 0.35, sun: [0.045, 0.0, -0.30], dense: 1.7, haze: 0.10, shade: 0.8, stars: 0.012, crowd: { gain: 0.018, much: 0.35, at: 0.2, deep: 0.7 } }, credit: IMG,
    lap: { v: 1, gold: 24, pace: 'AQAcEQBAwAhLBPcBA_Nj9N8x8dgT-sr7CbPKG9ae_g6e1DCkwhet2PfD8-TcAtPxCbkRE8E-GtVCHdgbFtoCDODuBO_fAwbEAzyyBmnSBnD4BXQeAllL_zNpARN4BQ', way: [[0.78, 0.34, -0.071], [0.771, 0.213, -0.031], [0.679, 0.144, 0.052], [0.604, 0.212, -0.034], [0.579, 0.329, -0.115], [0.548, 0.436, 0.049], [0.576, 0.535, 0.191], [0.59, 0.643, 0.264], [0.491, 0.701, 0.267], [0.404, 0.633, 0.188], [0.337, 0.541, 0.081], [0.221, 0.543, 0.002], [0.211, 0.674, -0.004], [0.3, 0.77, -0.021], [0.429, 0.815, -0.037], [0.566, 0.803, -0.041], [0.684, 0.727, -0.039], [0.748, 0.61, -0.04], [0.771, 0.479, -0.054]] },
  },
  {
    id: 'abell', name: 'Abell 3128', kind: 'A city of galaxies', far: '800 million light-years away', wide: '13 million light-years across', ly: 4_500_000,
    line: 'Every one of these is a galaxy. Fly between them, to the older city behind.',
    model: 'Each galaxy is cut from Roman’s picture. The two clusters are at their real distances, squeezed closer together; the rest are placed by size and colour, smaller and redder being further.',
    finds: [
      { id: 'jellyfish', title: 'A jellyfish galaxy', text: 'It is plunging through the cluster, and the thin gas between the galaxies is tearing it apart. New stars light up in the trail.', x: 0.4352, y: 0.4085, w: 0.011, before: 0, cut: { oval: [-0.04, 0.10, 0.80, 0.74, 0], slope: [0.35, 0.25] } },
      { id: 'lens', title: 'Bent by gravity', text: 'You are now 4.6 billion light-years out, in a second cluster behind the first. That blue arc is one galaxy further on, its light bent round this one.', x: 0.3605, y: 0.5330, far: '4.6 billion light-years', w: 0.012, before: 0, cut: { oval: [0, 0, 0.78, 0.78, 0] } },
      { id: 'quasar', title: 'A black hole, feeding', text: 'Matter falling into it outshines its whole galaxy. This light set out when the universe was 4.4 billion years old.', x: 0.5452, y: 0.3325, far: 'Its light left 9.4 billion years ago', w: 0.0075, before: 0, cut: { oval: [0, 0, 0.72, 0.62, 0] } },
      { id: 'early', title: 'Among the first', text: 'Faint red smudges, likely some of the earliest galaxies in the picture. Or later ones hidden by dust: Roman’s spectra will tell.', x: 0.7791, y: 0.3955, far: 'Not measured yet', w: 0.007, before: 0, cut: { oval: [0.05, 0.02, 0.34, 0.24, 0], gain: 1.6 } },
    ],
    look: { sun: [0, 0.3, 0.6], dense: 0, grow: 1.5, stars: 0.034, cruise: 0.14 }, credit: 'NASA, Caltech/IPAC, STScI',
    lap: { v: 1, gold: 21, pace: 'AQAZEwA50PCc_Fv__F8cCHAgDF5LEEFqCUJZ-kMf9ln3_GDHBEee_heI9-uq-t7W_tbu_sYMALozAccm_84E_b7c_cO3_Z69_Yrz-q8f_OAoAvspBQ', way: [[0.178, 0.624, 0.001], [0.268, 0.61, -0.02], [0.346, 0.544, -0.048], [0.396, 0.429, -0.091], [0.448, 0.309, -0.113], [0.516, 0.216, -0.068], [0.603, 0.183, -0.039], [0.691, 0.235, -0.074], [0.763, 0.327, -0.076], [0.786, 0.459, -0.038], [0.782, 0.597, -0.024], [0.743, 0.715, -0.025], [0.66, 0.666, -0.011], [0.603, 0.559, -0.025], [0.525, 0.571, -0.009], [0.473, 0.685, 0.001], [0.396, 0.756, 0.002], [0.305, 0.759, 0.017], [0.216, 0.765, 0.036], [0.137, 0.712, 0.038]] },
  },
  {
    id: 'fornax', name: 'Fornax A', kind: 'Two galaxies, one wreck', far: '65 million light-years away', wide: 'about a million light-years across', ly: 350_000,
    line: 'A galaxy still settling, three billion years after two of them collided.',
    model: 'The glow and its colours are Roman’s. The stars inside it are drawn from how brightly it glows, spread as deep as the galaxy is wide. Which of the two galaxies is nearer is not known yet; here it is the spiral.',
    finds: [
      { id: 'neighbour', title: 'NGC 1317', text: 'A tidy spiral next to the wreck, with a bright ring of young stars round its middle.', x: 0.3675, y: 0.3755, z: -0.42, w: 0.1 },
      { id: 'shells', title: 'Shells of stars', text: 'They look like rings, but they are more like the layers of an onion: stars thrown outward in the crash, pausing before they fall back.', x: 0.580, y: 0.400, before: 0.10, w: 0.17, from: 1.75 },
      { id: 'heart', title: 'Four explosions', text: 'Four white dwarf stars have blown up in this galaxy since 1980. In ours it happens about once in a hundred years. Nobody knows why.', x: 0.469, y: 0.456, before: 0.05, w: 0.12 },
      { id: 'shredded', title: 'A shredded dwarf', text: 'This faint blue smudge was the heart of a small galaxy. The big one pulled the rest of it into a long loop of stars.', x: 0.890, y: 0.630, z: 0.15, w: 0.1 },
    ],
    look: { eyes: 1, sun: [-0.12, 0.09, 0], dense: 0.8, haze: 0, shade: 0, billow: 0.12, grow: 1.5, stars: 0.030, cruise: 0.13 }, credit: IMG,
    lap: { v: 1, gold: 25, pace: 'AQAcDwBClf7g_84CKP4vCCM5_1Mu9koZ9C0m9w8v_vQsAtciBKgNDYzoG4XQMsDNJ-PDF-2Q_O-MxQSyux3T20rX-W3n_2IIBTcYBCYgAhMoAfsxA90rBNESBtQMCA', way: [[0.453, 0.509, -0.141], [0.516, 0.42, -0.155], [0.6, 0.376, -0.11], [0.627, 0.265, -0.077], [0.554, 0.195, -0.103], [0.466, 0.186, -0.174], [0.379, 0.212, -0.281], [0.308, 0.298, -0.388], [0.301, 0.45, -0.371], [0.299, 0.566, -0.217], [0.318, 0.665, -0.061], [0.393, 0.723, 0.014], [0.478, 0.733, 0.035], [0.562, 0.706, 0.034], [0.6, 0.613, -0.01], [0.52, 0.578, -0.072]] },
  },
  {
    id: 'lmc', name: 'Large Magellanic Cloud', kind: 'The galaxy next door', far: '160,000 light-years away', wide: 'about 4,500 light-years across', ly: 1_370,
    line: 'Ten million stars, in a small galaxy that circles ours.',
    model: 'The brightest seventy thousand stars are where Roman saw them, with their own colours; the fainter ones between them are filled in. How deep each one is follows the slanted disc this galaxy is known to be. The violet clouds are glowing hydrogen.',
    finds: [
      { id: 'n119', title: 'Nebula N119', text: 'An S of glowing hydrogen, and nobody is sure how it got its shape. One of the brightest stars known, S Doradus, is inside it.', x: 0.688, y: 0.700, before: -0.02, w: 0.13, lit: 5, near: 0.16 },
      { id: 'arc', title: 'Dust, lit from inside', text: 'Heat from new stars makes this cloud glow in infrared, which our eyes cannot see. The colours show how thick and how hot the dust is.', x: 0.427, y: 0.705, before: -0.02, w: 0.075, lit: 5, near: 0.11 },
      { id: 'globular', title: 'NGC 1916', text: 'A tight ball of stars, and an odd one: it mixes old stars with young.', x: 0.5814, y: 0.7355, z: -0.05, ball: true, w: 0.016, lit: 0.9, near: 0.026 },
      { id: 'beyond', title: 'Something much further', text: 'Not part of this galaxy at all. ESO 56-104 is a whole other one, seen straight through the stars.', x: 0.289, y: 0.631, z: 1.5, far: 'Far beyond this galaxy', w: 0.01, cut: { oval: [-0.02, -0.06, 1.12, 0.52, -0.60], slope: [0.45, 0.55], gain: 0.9 } },
    ],
    look: { air: 0.45, punch: 0.2, sun: [0.6, -0.4, 0.1], dense: 1.5, haze: 0.05, shade: 0.7, billow: 0.16, near: 0.8, stars: 0.032, cruise: 0.13, crowd: { gain: 0.06, much: 1, at: 0, deep: 0.36, tilt: [0.3, -0.22], cool: 0.8 } }, credit: IMG,
    lap: { v: 1, gold: 21, pace: 'AQAYEgA48fx1-TkArmzR6Xbq53YY4Go64WFN9EhmDhRzItZxJqNEGoIHDZbGAqiqAJPNDpAMIZk4MrAeK8n6GMzSDuKnAQOU7Suk1E7OzXL50w', way: [[0.434, 0.711, -0.041], [0.501, 0.772, 0.004], [0.579, 0.787, 0.051], [0.646, 0.744, 0.144], [0.707, 0.681, 0.211], [0.768, 0.611, 0.218], [0.816, 0.52, 0.192], [0.836, 0.398, 0.123], [0.808, 0.284, 0.05], [0.747, 0.215, -0.014], [0.669, 0.22, -0.051], [0.598, 0.294, -0.047], [0.532, 0.367, -0.049], [0.451, 0.371, -0.106], [0.379, 0.291, -0.203], [0.293, 0.228, -0.319], [0.195, 0.252, -0.43], [0.139, 0.379, -0.467], [0.136, 0.542, -0.41], [0.176, 0.677, -0.304], [0.267, 0.698, -0.187], [0.355, 0.667, -0.105]] },
  },
  {
    id: 'core', name: 'The Milky Way’s Core', kind: 'The middle of our galaxy', far: '26,000 light-years away', wide: 'about 1,350 light-years across', ly: 745,
    line: 'Three hundred million stars in one picture. Fly through the dark clouds to the middle of them.',
    model: 'Colours, clouds and the brightest eighty thousand stars are Roman’s. The crowd between them is filled in where Roman’s light says it is: three hundred million would not fit down the line. The dark clouds really are in front of the stars; how far in front is modelled, and so is the depth of each star.',
    finds: [
      { id: 'dark', title: 'Not a hole', text: 'It looks empty, but it is a cloud of dust, thick enough to hide the millions of stars behind it.', x: 0.485, y: 0.487, z: -0.25, w: 0.075, from: 0.75, lit: 0.42, near: 0.13 },
      { id: 'nursery', title: 'New stars, in the dark', text: 'Newborn stars are heating these pink clouds from inside, deep in the dust.', x: 0.6006, y: 0.3763, z: -0.35, w: 0.03, lit: 0.42, near: 0.06 },
      { id: 'crowd', title: 'Waiting for a flicker', text: 'Every speck is a sun. Roman will come back again and again to watch hundreds of millions of them. A brief flicker can give away a planet.', x: 0.720, y: 0.200, z: 0.05, w: 0.008, lit: 0.42, near: 0.016 },
      { id: 'centre', title: 'The middle of everything', text: 'The whole galaxy turns round this spot. In the crush of stars sits a black hole as heavy as four million suns.', x: 0.398, y: 0.6235, z: 0.12, w: 0.03, lit: 2.7, near: 0.05 },
    ],
    look: { air: 0.5, free: true, round: 1.08, punch: 0.15, from: [0.09, 0.05], sun: [-0.19, -0.25, -0.1], dense: 1.4, haze: 0.05, shade: 0.12, billow: 0.5, stars: 0.014, cruise: 0.13, glow: 0.6, crowd: { gain: 0.10, much: 1, at: 0.2, deep: 0.8, light: 0.09 } }, credit: IMG,
    lap: { v: 1, gold: 27, pace: 'AQAfEgBH-QkE_MMBxt0n9sUN7q7l7Lqy9MC--8zwANUMAeQeBPg_ByJPE0o8IWU5JltLBilI4_8u5d0w56sn84v2DZ3KGLSfE-GNAPuD8Q6K8TaS_GS-Cnb7DncdCG0wA0hU_wk__Q', way: [[0.846, 0.597, -0.117], [0.728, 0.52, -0.066], [0.621, 0.609, -0.007], [0.537, 0.718, 0.022], [0.4, 0.748, 0.033], [0.302, 0.656, 0.031], [0.335, 0.536, -0.024], [0.446, 0.47, -0.142], [0.572, 0.39, -0.23], [0.678, 0.292, -0.171], [0.72, 0.195, -0.044], [0.607, 0.133, 0.003], [0.458, 0.133, -0.022], [0.307, 0.144, -0.074], [0.191, 0.23, -0.114], [0.141, 0.364, -0.119], [0.133, 0.505, -0.091], [0.137, 0.643, -0.058], [0.182, 0.773, -0.048], [0.301, 0.855, -0.068], [0.453, 0.867, -0.099], [0.609, 0.867, -0.115], [0.764, 0.846, -0.121], [0.858, 0.737, -0.123]] },
  },
  {
    id: 'betacar', name: 'Beta Carinae', kind: 'A star, switched off', far: '113 light-years away', wide: 'a tiny patch of sky round one star', ly: 0.00008,
    line: 'Roman can cancel a star’s glare, to look for planets beside it. This is the first time it did.',
    model: 'This one is a measurement, not a place. Every square of Roman’s movie stands as high as it was bright, in the movie’s own colours. Go on and the movie runs.',
    real: 'Height is brightness',
    finds: [
      { id: 'star', title: 'A star’s glare', text: 'Beta Carinae shines right here, so bright that you can see it from Earth without a telescope. A planet beside it would be lost in this.', x: 0.50, y: 0.50, z: -0.62, w: 0.3 },
      { id: 'leak', title: 'Light that leaked past', text: 'The telescope keeps adjusting itself to cancel the starlight. With each try the towers sink.', x: 0.27, y: 0.40, z: -0.42, w: 0.3 },
      { id: 'hole', title: 'The dark hole', text: 'Almost nothing of the star is left. In a gap like this, a planet could show up one day. This star has none that we know of, which made it a good test.', x: 0.66, y: 0.62, z: -0.16, w: 0.3 },
    ],
    look: { sun: [0, 0, 1.2], dense: 0, stars: 0, cruise: 0.12 }, credit: 'NASA, JPL, Caltech/IPAC, STScI',
    lap: { v: 1, gold: 25, pace: 'AQAcEQBCEQLo9dYFqpMaJ6czTcZVPvdpLhpDEyYjHCkJ_zbq9TXI-ynV9inx_yMH8x0f9Q1F9epj5fNUxw0pzxkY3yUI7CLz9R3X-gexCPOZFvqIEf-O-OS17LvN6Q', way: [[0.604, 0.866, -0.337], [0.46, 0.867, -0.449], [0.329, 0.814, -0.585], [0.241, 0.694, -0.727], [0.21, 0.517, -0.852], [0.312, 0.344, -0.844], [0.491, 0.364, -0.846], [0.573, 0.553, -0.884], [0.718, 0.666, -0.808], [0.807, 0.509, -0.78], [0.753, 0.319, -0.769], [0.707, 0.186, -0.624], [0.735, 0.14, -0.399], [0.864, 0.143, -0.344], [0.862, 0.297, -0.359], [0.867, 0.439, -0.466], [0.865, 0.606, -0.424], [0.867, 0.771, -0.435], [0.766, 0.866, -0.352]] },
  },
];
export const placeById = (id: string) => PLACES.find((p) => p.id === id);
