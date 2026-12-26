/**
 * NASA's pictures of deep space, as places to fly: Roman's first seven, released
 * on 7 December 2026, Webb's Pillars of Creation and Chandra's Christmas tree.
 *
 * What is true of each comes from NASA's release; the positions of the finds are
 * where they are in the picture. How far back each thing sits is modelled
 * (scripts/voyage/ground.py), and the screen says so.
 */

export interface Find {
  id: string; title: string; text: string;
  /** Where it is in the picture: fractions of its width and height, from the top left. */
  x: number; y: number;
  /** Half heights in front of the ground there; or `z`, where there is no ground. */
  before?: number; z?: number;
  /** How much of the picture's width its close-up shows. */
  w: number;
  /** How much of the width its full-size picture covers (scripts/voyage/ground.py): laid over the rest close by. */
  near?: number;
  /** From how far off it is first seen, half heights, when its close-up's width does not say. */
  from?: number;
  /** How far this one is, when it is not where the rest of the picture is. */
  far?: string;
  /** Found by somebody, not by NASA (src/voyage/found.ts): who; whoever has looked at it since, as a sentence; the report on Skydex; and what was measured. */
  by?: string; seen?: string; entry?: string; line?: Line; /** Where our own second check of it is, in checks/README.md. */ check?: string; /** More reports it draws on. */ also?: string[];
  /** It stands for a crowd of stars, all round it. */
  crowd?: boolean;
}
/** A star's own measurements: brightness from the start to the end, 0 to 100; where the few there are lie on that, along and up; how much time it is, and how long it takes here, seconds. */
export interface Line { y: number[]; dots?: [number, number][]; span: string; secs: number }
export interface PlaceDef {
  id: string; name: string;
  /** Its middle, for a narrow piece of it: as CSS has it. */
  middle: string;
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
  look: { /** Where the light on Starship comes from. */ sun: [number, number, number]; /** Half heights a second, not hurrying. */ cruise?: number; /** How far off a find is first looked at, at most, half heights. */ near?: number; /** Which side it is first seen from: round, and above, radians from Earth's. */ from?: [number, number]; /** Light-year rulings on the picture, half heights apart. */ rule?: number };
  credit: string;
  /** When it was released, and what it is one of, when it is not one of Roman's first. */
  when?: string; whose?: string;
  /** What is to be seen here was found by people: how many things; whether there are crowds of stars (found/stars.bin); and those that moved, from where to where. */
  people?: { count: number; stars: boolean; paths?: [number, number, number, number][] };
  /** The way round for a lap (src/voyage/lap.ts): points of it, across and down the picture and half heights behind it (scripts/voyage/way.py); the time that earns gold; how the ship that did it flew; and the edition of all that, to raise when the way changes. */
  lap?: { way: [number, number, number][]; gold: number; pace: string; v: number };
}

/** Raise it when anything in public/voyage is made again: browsers keep those files for a week, and they only fit each other. */
export const EDITION = 10;

const IMG = 'NASA, STScI, Caltech/IPAC';
export const PLACES: PlaceDef[] = [
  {
    id: 'pillars', name: 'Pillars of Creation', middle: '70% 38%', kind: 'Mountains of cold gas', far: '6,500 light-years away', wide: '8 light-years across', ly: 5.1,
    line: 'Three mountains of gas and dust, light-years tall, with stars being born inside.',
    model: 'Every pixel is Webb’s. How deep things are is modelled: the warm dust stands in front of the cold blue light.',
    finds: [
      { id: 'tallest', title: 'The tallest pillar', text: 'Four light-years of cold gas and dust, from foot to tip.', x: 0.767, y: 0.266, before: 0.03, w: 0.2, from: 0.8 },
      { id: 'red', title: 'A star, breaking out', text: 'The red is gas, thrown out by a star that is still forming.', x: 0.869, y: 0.464, before: 0.02, w: 0.1, from: 0.4 },
      { id: 'third', title: 'Boiling away', text: 'Starlight from above is wearing these pillars down.', x: 0.860, y: 0.623, before: 0.02, w: 0.1, from: 0.45 },
      { id: 'spire', title: 'The spire', text: 'A dense knot at its tip shields all the gas behind it.', x: 0.283, y: 0.640, before: 0.02, w: 0.1, from: 0.6 },
    ],
    look: { sun: [0.3, 0.9, 0.2], near: 0.9 }, credit: 'NASA, ESA, CSA, STScI', when: 'October 2022', whose: 'The Webb telescope’s most famous picture',
    lap: { v: 1, gold: 17, pace: 'AQAREAAnwQNZAiMFAhFs8_5O7M1V37Ir8bn5ALnJDNifFveDGQKFEQ-FHz6dMG7LCmkK5ks98SNiAOls9A', way: [[0.596, 0.44, -0.291], [0.68, 0.327, -0.3], [0.752, 0.224, -0.309], [0.602, 0.222, -0.2], [0.446, 0.221, -0.153], [0.291, 0.229, -0.16], [0.222, 0.32, -0.248], [0.221, 0.447, -0.297], [0.228, 0.58, -0.295], [0.222, 0.711, -0.384], [0.307, 0.78, -0.503], [0.488, 0.779, -0.471], [0.638, 0.779, -0.356], [0.762, 0.722, -0.358], [0.78, 0.597, -0.437], [0.728, 0.485, -0.356]] },
  },
  {
    id: 'carina', name: 'Carina Nebula', middle: '47% 55%', kind: 'Where stars are made', far: '7,600 light-years away', wide: '180 light-years across', ly: 56,
    line: 'Two million stars, and a hollow big enough to fly into.',
    model: 'Every pixel is Roman’s. How deep things are is modelled: young stars have blown the hollows out, and the dark dust stands in front.',
    finds: [
      { id: 'gum31', title: 'Gum 31', text: 'Young stars are hollowing this cloud out from the inside.', x: 0.470, y: 0.590, before: 0.26, w: 0.2, from: 1.6 },
      { id: 'jet', title: 'A star being born', text: 'A newborn star, firing a jet out of the dust.', x: 0.2685, y: 0.612, before: 0.02, w: 0.026, near: 0.055 },
      { id: 'beehive', title: 'The Red Beehive', text: 'A broken shell of dust, hollowed out by young stars.', x: 0.683, y: 0.415, before: 0.03, w: 0.05, near: 0.085 },
      { id: 'planetary', title: 'A star’s last breath', text: 'A dying star has puffed off this shell of gas.', x: 0.2198, y: 0.7145, before: 0.02, w: 0.006, near: 0.022 },
    ],
    look: { sun: [-0.10, -0.17, -0.22] }, credit: IMG,
    lap: { v: 2, gold: 34, pace: 'AgAnEQBbVP6cBooBeeKfxs-b3POm-BPPCxjjERztER31Ei4HFUg2FTZbBzNMCC0dCyYEER74FhjsFhe7IwO2BvzN8O_b98PbDZv8GJEW_ocJ8I747aIA5s8W7tsz9_FhDA1oHQpFEv0z_vUj7AAW4gwR4i0S41z2-FfpDDbwBA', way: [[0.495, 0.276, -0.11], [0.451, 0.38, 0.018], [0.419, 0.497, 0.078], [0.423, 0.622, 0.125], [0.462, 0.722, 0.011], [0.534, 0.708, -0.096], [0.576, 0.586, -0.082], [0.622, 0.469, -0.137], [0.701, 0.403, -0.178], [0.757, 0.471, -0.321], [0.759, 0.618, -0.372], [0.756, 0.743, -0.257], [0.689, 0.76, -0.393], [0.589, 0.758, -0.378], [0.491, 0.759, -0.34], [0.393, 0.76, -0.344], [0.311, 0.759, -0.248], [0.246, 0.702, -0.178], [0.241, 0.563, -0.243], [0.24, 0.415, -0.304], [0.24, 0.261, -0.347], [0.248, 0.241, -0.113], [0.336, 0.24, -0.108], [0.423, 0.241, -0.131]] },
  },
  {
    id: 'orion', name: 'Orion Nebula', middle: '55% 46%', kind: 'The nearest big star factory', far: '1,500 light-years away', wide: '44 light-years across', ly: 23,
    line: 'You can see it with your own eyes from Earth. Now go inside.',
    model: 'Every pixel is Roman’s. How deep things are is modelled, as the bowls astronomers know: one great cavity, open toward us, and two smaller bubbles beside it.',
    finds: [
      { id: 'trapezium', title: 'The Trapezium', text: 'Four hot young stars light up almost everything here.', x: 0.5235, y: 0.500, before: 0.20, w: 0.05, from: 1.25, near: 0.11 },
      { id: 'm43', title: 'Messier 43', text: 'A ball of gas with a star of its own.', x: 0.532, y: 0.420, before: 0.02, w: 0.07, near: 0.11 },
      { id: 'filament', title: 'The next stars', text: 'Stars are switching on inside this thread of cold gas.', x: 0.600, y: 0.325, before: 0.02, w: 0.1, near: 0.15 },
      { id: 'runningman', title: 'The Running Man', text: 'Another hollow, lit violet by its own young stars.', x: 0.672, y: 0.190, before: 0.06, w: 0.19 },
    ],
    look: { sun: [0.045, 0.0, -0.30] }, credit: IMG,
    lap: { v: 2, gold: 22, pace: 'AgAaEAA8DwcUBNgDJN8jFdgNAs7069HTyuyssxeXxRWh8_TIEOPkD9L3CLcbAcVIB983G-USIeMBHeLuEO_gBgbQBTe5EGPbEXAGAngg419C2jlw-Px4IA', way: [[0.758, 0.332, -0.191], [0.724, 0.241, -0.312], [0.616, 0.273, -0.223], [0.563, 0.384, -0.059], [0.558, 0.482, 0.123], [0.595, 0.594, 0.208], [0.561, 0.7, 0.098], [0.444, 0.693, 0.088], [0.374, 0.589, 0.127], [0.289, 0.516, -0.029], [0.24, 0.617, -0.137], [0.276, 0.747, -0.145], [0.415, 0.759, -0.207], [0.568, 0.76, -0.172], [0.687, 0.721, -0.061], [0.748, 0.603, -0.038], [0.76, 0.472, -0.098]] },
  },
  {
    id: 'abell', name: 'Abell 3128', middle: '44% 40%', kind: 'A city of galaxies', far: '800 million light-years away', wide: '13 million light-years across', ly: 4_500_000,
    line: 'Every one of these is a galaxy. Fly between them, to the older city behind.',
    model: 'Every galaxy is Roman’s picture of it. The near ones stand in front, each where its size and colour suggest; everything further is the picture itself, below.',
    finds: [
      { id: 'jellyfish', title: 'A jellyfish galaxy', text: 'Plunging through the cluster, and coming apart.', x: 0.4352, y: 0.4085, w: 0.011, before: 0 },
      { id: 'lens', title: 'Bent by gravity', text: 'The blue arc is a galaxy far behind, its light bent round this one.', x: 0.3605, y: 0.5330, far: '4.6 billion light-years', w: 0.012, before: 0, near: 0.03 },
      { id: 'quasar', title: 'A black hole, feeding', text: 'It outshines its whole galaxy.', x: 0.5452, y: 0.3325, far: 'Its light left 9.4 billion years ago', w: 0.0075, before: 0, near: 0.02 },
      { id: 'early', title: 'Among the first', text: 'Faint red smudges. Perhaps some of the first galaxies.', x: 0.7791, y: 0.3955, far: 'Not measured yet', w: 0.007, before: 0, near: 0.02 },
    ],
    look: { sun: [0, 0.3, 0.6], cruise: 0.14 }, credit: 'NASA, Caltech/IPAC, STScI',
    lap: { v: 2, gold: 23, pace: 'AgAbEQA-hPWP-88AAFhiGFpjFl5pB3k97m799jrkAyjWAyGt_AmG9fqw--vL_9vh_tP6AM8XAOAvAu0tAOQj_9YS_tP4_8fPA8uwBsfPAc32-dYM998a--sjAA', way: [[0.27, 0.625, 0.001], [0.34, 0.55, -0.046], [0.393, 0.436, -0.089], [0.446, 0.318, -0.113], [0.53, 0.27, -0.055], [0.624, 0.27, -0.046], [0.717, 0.295, -0.082], [0.729, 0.432, -0.045], [0.727, 0.571, -0.024], [0.725, 0.708, -0.026], [0.652, 0.649, -0.012], [0.592, 0.545, -0.026], [0.516, 0.59, -0.004], [0.459, 0.698, -0.028], [0.37, 0.73, -0.04], [0.284, 0.725, 0.027]] },
  },
  {
    id: 'fornax', name: 'Fornax A', middle: '44% 42%', kind: 'Two galaxies, one wreck', far: '65 million light-years away', wide: 'about a million light-years across', ly: 350_000,
    line: 'A galaxy still settling, three billion years after two of them collided.',
    model: 'Every pixel is Roman’s. How deep things are is modelled from how brightly they glow.',
    finds: [
      { id: 'neighbour', title: 'NGC 1317', text: 'A tidy spiral, beside a wreck.', x: 0.3675, y: 0.3755, w: 0.1, near: 0.12 },
      { id: 'shells', title: 'Shells of stars', text: 'Stars, thrown outward when two galaxies collided.', x: 0.580, y: 0.400, before: 0.10, w: 0.17, from: 1.75, near: 0.2 },
      { id: 'heart', title: 'Four explosions', text: 'Four white dwarfs have blown up here since 1980. Nobody knows why.', x: 0.469, y: 0.456, before: 0.05, w: 0.12, near: 0.14 },
      { id: 'shredded', title: 'A shredded dwarf', text: 'The heart of a small galaxy. The big one took the rest.', x: 0.890, y: 0.630, w: 0.1, near: 0.14 },
    ],
    look: { sun: [-0.12, 0.09, 0], cruise: 0.13 }, credit: IMG,
    lap: { v: 2, gold: 28, pace: 'AgMgEABLkPc-ALMGXPqp_QXLEA7dGiHkH07rI3v-Ck0E7zML6iMY6hMm7_ss_d0oCckTDtD-ENkGE-AWEewpBAYr-ysx9VAa70D77DAE7SQW7xYo_f0qBuIlBbQZBpvnA53A_ZvG9rvA8Q', way: [[0.44, 0.511, -0.617], [0.51, 0.404, -0.595], [0.602, 0.361, -0.507], [0.656, 0.268, -0.429], [0.565, 0.24, -0.474], [0.464, 0.242, -0.479], [0.364, 0.241, -0.453], [0.296, 0.332, -0.429], [0.298, 0.481, -0.393], [0.273, 0.623, -0.398], [0.297, 0.737, -0.543], [0.394, 0.759, -0.598], [0.503, 0.76, -0.586], [0.602, 0.737, -0.522], [0.607, 0.625, -0.45], [0.514, 0.594, -0.518]] },
  },
  {
    id: 'lmc', name: 'Large Magellanic Cloud', middle: '70% 72%', kind: 'The galaxy next door', far: '160,000 light-years away', wide: 'about 4,500 light-years across', ly: 1_370,
    line: 'Ten million stars, in a small galaxy that circles ours.',
    model: 'Every star is Roman’s, ten million of them in their own colours. How deep they are follows the slanted disc this galaxy is known to be. The violet clouds are glowing hydrogen.',
    finds: [
      { id: 'n119', title: 'Nebula N119', text: 'An S of glowing hydrogen. Nobody is sure how.', x: 0.688, y: 0.700, before: -0.02, w: 0.13 },
      { id: 'arc', title: 'Dust, lit from inside', text: 'Dust, glowing with the heat of new stars.', x: 0.427, y: 0.705, before: -0.02, w: 0.075, near: 0.11 },
      { id: 'globular', title: 'NGC 1916', text: 'A tight ball of stars, old and young mixed.', x: 0.5814, y: 0.7355, w: 0.016, near: 0.026 },
      { id: 'beyond', title: 'Something much further', text: 'A whole other galaxy, seen straight through this one.', x: 0.289, y: 0.631, far: 'Far beyond this galaxy', w: 0.01 },
    ],
    look: { sun: [0.6, -0.4, 0.1], near: 0.8, cruise: 0.13 }, credit: IMG,
    lap: { v: 2, gold: 24, pace: 'AgAcEgBB4Pyh-fsE0XfxA3j49mwG2DYY3yAn6xNe-PZnHO47KeoYJ-YIHtcAFLD5Bo7m76H1_qENJrYNVOH4Wu_sM_zfGQzcCA3Z9QOzyfTLwfznzAbx1RTx3jT72Q', way: [[0.428, 0.715, -0.29], [0.518, 0.74, -0.333], [0.607, 0.739, -0.296], [0.675, 0.734, -0.161], [0.733, 0.669, -0.044], [0.739, 0.534, -0.067], [0.74, 0.398, -0.141], [0.74, 0.276, -0.304], [0.699, 0.261, -0.481], [0.601, 0.298, -0.383], [0.513, 0.357, -0.336], [0.424, 0.339, -0.417], [0.345, 0.281, -0.628], [0.281, 0.261, -0.884], [0.262, 0.303, -1.107], [0.26, 0.524, -0.995], [0.261, 0.677, -0.813], [0.261, 0.739, -0.59], [0.334, 0.691, -0.387]] },
  },
  {
    id: 'core', name: 'The Milky Way’s Core', middle: '42% 58%', kind: 'The middle of our galaxy', far: '26,000 light-years away', wide: 'about 1,350 light-years across', ly: 745,
    line: 'Three hundred million stars in one picture. Fly through the dark clouds to the middle of them.',
    model: 'Every star is Roman’s: three hundred million of them. The dark clouds really are in front of the stars; how far in front is modelled.',
    finds: [
      { id: 'dark', title: 'Not a hole', text: 'A cloud, hiding millions of stars.', x: 0.485, y: 0.487, w: 0.075, from: 0.75, near: 0.13 },
      { id: 'nursery', title: 'New stars, in the dark', text: 'Newborn stars, heating the dust from inside.', x: 0.6006, y: 0.3763, w: 0.03, near: 0.06 },
      { id: 'crowd', title: 'Waiting for a flicker', text: 'Every speck is a sun. A flicker can give away a planet.', x: 0.720, y: 0.200, w: 0.008, near: 0.016 },
      { id: 'centre', title: 'The middle of everything', text: 'A black hole as heavy as four million suns sits here.', x: 0.398, y: 0.6235, w: 0.03, near: 0.05 },
    ],
    look: { from: [0.09, 0.05], sun: [-0.19, -0.25, -0.1], cruise: 0.13 }, credit: IMG,
    lap: { v: 2, gold: 32, pace: 'AgAkDABU4QUX_NcJBf0gzfYPyOYL0M_23ri_4761-L_lA8QI_9Af9ec17wg48TtG9W9LBm5SGDo5IiEmLA0dMfwmL-ApHLkWD6XtB77aC9HZEs26It-JJ_6eBgS67A7M4yHZ5zfk9EHx_kH8BToIBTIZCCcmBQ', way: [[0.74, 0.619, -0.604], [0.711, 0.538, -0.383], [0.623, 0.635, -0.224], [0.497, 0.728, -0.217], [0.337, 0.729, -0.254], [0.325, 0.604, -0.186], [0.443, 0.506, -0.13], [0.555, 0.414, -0.211], [0.677, 0.305, -0.262], [0.709, 0.26, -0.455], [0.547, 0.261, -0.556], [0.351, 0.261, -0.537], [0.261, 0.302, -0.624], [0.26, 0.471, -0.696], [0.261, 0.661, -0.664], [0.317, 0.738, -0.522], [0.503, 0.74, -0.568], [0.704, 0.739, -0.58]] },
  },
  {
    id: 'tree', name: 'Christmas Tree', middle: '46% 34%', kind: 'A tree of newborn stars', far: '2,500 light-years away', wide: '35 light-years across', ly: 23,
    line: 'A cloud shaped like a tree, hung with young stars. The lights are X-rays.',
    model: 'NASA’s picture, on the sharper one it was made from. How deep things are is modelled from how brightly they glow. The green is NASA’s choice, for the season; the blue and white lights are young stars that Chandra saw in X-rays.',
    finds: [
      { id: 'top', title: 'The top of the tree', text: 'The Cone Nebula, a pillar of cold gas seven light-years long.', x: 0.445, y: 0.150, before: 0.03, w: 0.2, from: 0.75 },
      { id: 'lights', title: 'The lights', text: 'Newborn stars, bright in X-rays.', x: 0.473, y: 0.344, before: 0.02, w: 0.1, from: 0.36 },
      { id: 'smon', title: 'S Monocerotis', text: 'One giant star lights most of this cloud.', x: 0.580, y: 0.607, before: 0.02, w: 0.1, from: 0.42 },
      { id: 'fur', title: 'The Fox Fur Nebula', text: 'Cold dust, combed by starlight.', x: 0.419, y: 0.659, before: 0.02, w: 0.1, from: 0.4 },
    ],
    look: { sun: [0.2, -0.2, 0.3] }, credit: 'NASA, CXC, SAO, NOIRLab, T.A. Rector, B.A. Wolpa, 2MASS', when: 'December 2023', whose: 'NASA’s Christmas Tree Cluster',
    lap: { v: 1, gold: 16, pace: 'AQASEQArAgDGBlwJDr-3DO7EDw-tDCO1-wbM-vLaCvjhFgvfCx3o_Cb79iYU-iQ_ARNdBwV5-_Nk5t8z79oU-w', way: [[0.521, 0.206, -0.583], [0.443, 0.304, -0.565], [0.355, 0.392, -0.615], [0.358, 0.501, -0.666], [0.476, 0.583, -0.652], [0.573, 0.663, -0.598], [0.483, 0.745, -0.605], [0.337, 0.783, -0.673], [0.466, 0.8, -0.699], [0.619, 0.793, -0.64], [0.753, 0.741, -0.634], [0.796, 0.636, -0.694], [0.799, 0.513, -0.703], [0.785, 0.397, -0.651], [0.75, 0.299, -0.571], [0.66, 0.219, -0.533]] },
  },
  {
    id: 'betacar', name: 'Beta Carinae', middle: '50% 50%', kind: 'A star, switched off', far: '113 light-years away', wide: 'a tiny patch of sky round one star', ly: 0.00008,
    line: 'Roman can cancel a star’s glare, to look for planets beside it. This is the first time it did.',
    model: 'This one is a measurement, not a place. Every square of Roman’s movie stands as high as it was bright, in the movie’s own colours. Go on and the movie runs.',
    real: 'Height is brightness',
    finds: [
      { id: 'star', title: 'A star’s glare', text: 'So bright that a planet beside it would be lost.', x: 0.50, y: 0.50, z: -0.62, w: 0.3 },
      { id: 'leak', title: 'Light that leaked past', text: 'With each try, Roman cancels more of the star.', x: 0.27, y: 0.40, z: -0.42, w: 0.3 },
      { id: 'hole', title: 'The dark hole', text: 'Almost nothing of the star is left. Here a planet could show.', x: 0.66, y: 0.62, z: -0.16, w: 0.3 },
    ],
    look: { sun: [0, 0, 1.2], cruise: 0.12 }, credit: 'NASA, JPL, Caltech/IPAC, STScI',
    lap: { v: 1, gold: 25, pace: 'AQAdEQBDSwLg9fQFkZUUK6YwQ8RSQPRnMhhJEiUjHiYLByr3-DvW8zHO9ifp_Sf9_CEP9iI08wVb7d5X2_M5zQkc2hcT5h8G7SD38yLZ9xKkC_CZGfKJB_qO-eW177zM6w', way: [[0.604, 0.866, -0.337], [0.46, 0.867, -0.449], [0.329, 0.814, -0.585], [0.241, 0.694, -0.727], [0.21, 0.517, -0.852], [0.312, 0.344, -0.844], [0.491, 0.364, -0.846], [0.573, 0.553, -0.884], [0.718, 0.666, -0.808], [0.807, 0.509, -0.78], [0.753, 0.319, -0.769], [0.707, 0.186, -0.624], [0.735, 0.14, -0.399], [0.864, 0.143, -0.344], [0.862, 0.297, -0.359], [0.867, 0.439, -0.466], [0.865, 0.606, -0.424], [0.867, 0.771, -0.435], [0.766, 0.866, -0.352]] },
  },
];
/** In the order they are shown: at Christmas, the tree first. */
export const SHOWN = ((d) => (d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() < 7) ? [...PLACES].sort((a, b) => +(b.id === 'tree') - +(a.id === 'tree')) : PLACES))(new Date());
export const placeById = (id: string) => PLACES.find((p) => p.id === id);
