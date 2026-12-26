# Moon base

The page at `/moon`: NASA's planned Moon base at the lunar south pole, in 3D. Fly
over it like on a map, watch it being built from 2026 to 2035 and beyond, look at
each lander, rover, reactor and habitat up close, and drive a rover between them.

It is **Moon Base Explorer** by **PonyXCNB**, MIT licensed (see [LICENSE](LICENSE)),
taken in whole from
[github.com/PonyXCNB/moon-base-explorer](https://github.com/PonyXCNB/moon-base-explorer)
at commit `c039333`. The README there explains everything it does and how, and the
tools that made the intro film are there too. Fan-made: not affiliated with, sponsored
by or endorsed by NASA or any company named in it.

## What is different here

- It is the second page of this repository's Vite build, with its files under `moon/`
  and `public/moon/`, and their addresses changed to match. Its code goes to
  `assets/moon/`.
- It keeps its own, newer three.js, installed as `three-moon` (`moonPage` in
  `vite.config.ts`). The rest of the app stays on the older one.
- A way back to Orbital Works at the top left. On the smallest phones, and on phones on
  their side, the search button is shorter to make room for it.
- The original's name, author and licence in the menu.
- Our title and link preview.
- The intro film plays once per device, not once per browser session.
- **Land** (`src/land/`, ours): fly Starship down to her own pad by hand, from the button beside
  Drive or straight from `/moon?land`. It uses the base's own ship, exhaust, dust and terrain;
  `Touchdown.fly` and `AssetManager.pilot` were added for it. `src/land/flight.ts` is all of the
  flying, and `npx tsx scripts/moon-balance.ts` checks that every descent can be landed.
- **In the world** (`src/orbit/`, ours): /moon is the app, which shows this page in a frame, as the
  ground under the Moon's south pole (`src/ui/MoonBase.svelte` there, `?world` here). There is no
  intro and no loading screen then: the view comes down out of space onto the bare base with
  Starship on her pad, and the interface is there once somebody presses Explore. The page by itself
  is at `/moon/index.html`, as it was. On a computer that is slow or busy it is built in longer
  steps (`src/scene/async.ts`), so that it does not take ten times as long there.
- `film/`, `docs/` and `scripts/new-update.mjs` were left out.

To take in a newer version of the original, compare it with `c039333` and apply the
difference to `moon/` and `public/moon/`.

## Working on it

```bash
npm run dev                  # http://localhost:1420/moon, ?intro=0 skips the film
npx tsc -p moon              # its type check, with the original's settings
npm run moon:validate-data   # checks src/data/moonBaseData.json
```

The build puts the licences of the game, of three.js, simplex-noise and the two
typefaces in `/moon/licenses/`.
