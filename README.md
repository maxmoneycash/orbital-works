# Orbital Works

A real-time satellite tracker with a spacecraft hardware and RF console bolted
on. Runs in the browser, on desktop and on phones, with no account.

**Live: [orbital-works.vercel.app](https://orbital-works.vercel.app)**

![A mission over the live Earth: a satellite, the one hunting it, and three choices](docs/screenshots/hero.webp)

Propagates the public catalogue with SGP4 against live orbital elements,
renders it on a textured Earth, and tells you when things fly over you and how
bright they will be. It streams the frames that volunteer ground stations are
decoding from satellites right now, draws everything humanity has left in
orbit, and has a space program to run among them. Open Command on Earth to
put your first satellite in orbit.

**Watch Starship fly.** Leave the launch pad alone and Starship lifts off,
accelerates past the Moon, Mars, Jupiter, Saturn, Uranus and Neptune, then flies
through NASA's pictures in order of distance. Drag or use WASD or the arrow keys
to steer past the planets. Hold Space or add a second finger to boost. Between
flybys you can see the next planet and how far away it is. Release the controls
to let the ship follow its course. In deep space, steering pauses autopilot for
nine seconds after your last input. Press Z or tap Autopilot to switch it off
or on. Switch it off to race through the rings. Move the pointer or tap to see
the controls and choose a destination.

Start from orbit with **Fly Starship** in Earth’s toolbar, or **More → Fly
Starship** on a phone. From the deep-space gallery, select a picture and
press **Autopilot** or Z to start the tour there. If one 3D view fails to load,
the tour continues past the photograph. Open it directly to retry.

Reduced motion and the saved preference to skip launches both
disable automatic liftoff.

**Why navigation gets harder.** Watch the one-way signal delay and the lateral
error change together. Open the question mark to see how long Earth would wait
for a reply. The tour compresses travel time. Its displayed speeds can exceed
light speed. The estimates use [JPL's approximate planetary positions](https://ssd.jpl.nasa.gov/planets/approx_pos.html)
and [NASA's definitions of light time](https://science.nasa.gov/learn/basics-of-space-flight/chapter2-3/).
Adjust the pointing error in Navigation details to see the uncertainty grow.
The simulation multiplies the distance by the chosen angle in radians, with a
1 m minimum. It starts at 5 nanoradians. The diagram magnifies this angle.
[JPL's tracking guide](https://deepspace.jpl.nasa.gov/dsndocs/810-005/210/210E.pdf#page=19)
explains how angular uncertainty translates into a position error in practice.

**It is one place.** Pull back from the pad and the coast of Texas falls away under
you, night comes on, and there is the live Earth. Further out is the Moon, with a
base at its south pole that you come down to; then the Roman telescope, where it
really is; and past that NASA's pictures, each further away than the last, from 113
light-years to 800 million. Scroll, swipe, or press a place on the strip down the
side: the camera flies there through everything in between. Nothing opens as a page.

![From the launch pad out: the pad, the coast of Texas, Earth at night, the Moon, its south pole, Starship at the base, the Roman telescope, and the Christmas Tree Cluster](docs/screenshots/world.webp)

<p align="center">
  <img src="docs/screenshots/phones.webp" width="860" alt="On a phone: the career over the live Earth, Starship swinging upright, and Starship on the Moon" />
</p>

## What's in it

**Command, a game on the live globe.** Pick a satellite, launch it on Starship
and fly it among the real ones: photograph targets, talk to it only while a
ground station can see it, outrun an inspector, refuel and assemble a station in
orbit. Wins pay for upgrades, and the last mission flies
NASA's Roman telescope to L2. When something happens, the camera flies in to
show it. A daily challenge and links that share your exact launch need no
account.

**Roman Space Telescope.** A scroll-driven story about
NASA's Nancy Grace Roman Space Telescope, launched 30 August 2026, in three
acts.

- *The observatory.* The camera follows Roman's real trajectory from Earth
  out past the Moon toward L2 (JPL Horizons), arrives at the observatory,
  unfolds it in the order and at the times it deployed, turns it to the Sun
  and takes it apart.
- *How it works.* The telescope is cut open and starlight is followed down
  its five reflections to the eighteen detectors, through the filter wheel
  (each band drawn across the spectrum); the coronagraph digs a dark hole
  beside a star; the dish sends 1.4 TB a day home to whichever station can
  see Roman right now.
- *What it will see.* NASA's first-photons frame from the Wide Field
  Instrument; one Roman pointing on Andromeda filled with the 218 Hubble
  infrared fields it equals; the Galactic bulge, a frame every 12.1 minutes;
  a microlensing event drawn from the lens equation, with the light curve
  and the planet's blip computed by ray shooting; a generated cosmic web;
  and a simulated deep field with the Hubble Ultra Deep Field to scale.

Scrolling back plays it all in reverse, and reduced-motion settings hold each
shot still. `?record` steps it a frame at a time for video.

![The Roman story: an X-ray view of starlight landing on the eighteen detectors, and the observatory taken apart](docs/screenshots/roman.webp)

The model is a reconstruction from public sources, not CAD, and says so: every
figure comes from a dimension store that tags it published, derived from
published figures, or estimated. It is built headlessly in Blender from
`scripts/roman/` (`npm run roman:glb`; `npm run roman:test` for the checks),
with a QC pass that measures the built meshes against NASA's published
dimensions and its flight-configuration renders.

**Catch.** Super Heavy comes home at 200 metres a second and you bring it to the
tower that launched it, at [/catch](https://orbital-works.vercel.app/catch): one
hand steers, the other burns, and the arms do the rest if you are on the mark and
slow enough. Then the ship it carried: Starship falls on her belly, and the same
burn, held low down, swings her upright and into the arms. The first flights hold
your hand; later ones bring wind, night, low cloud, weak engines, an engine that
quits, slow arms and no rings to follow. Three to lose, and what is left of them
stays standing by the pad. One flight a day is the same for everyone, with one try
at it. It happens on the live pad of the front page. `src/catch/` is all of the
flying, with nothing drawn in it; `npx tsx scripts/catch-balance.ts` sends five
kinds of pilot through every flight and fails if it stops being fair.

**Landing on the Moon.** Then take her down to the Moon base: [/moon?land](https://orbital-works.vercel.app/moon?land).
A sixth of the weight and no air, so nothing slows her but her engines; the same two
hands, the Earth over the hills, and when she stands you are in the base, in 2028.

![Starship coming down to the Moon base through rings of light, over the pad, landed with the Earth behind her, and tipping over](docs/screenshots/moon.webp)

![Starship falling on her belly over golden cloud, swinging upright on her engines, held in the arms, and lost](docs/screenshots/catch.webp)

**Deep sky: NASA's pictures, from the inside.** The Pillars of Creation, the
Christmas Tree Cluster and the seven pictures the Roman space telescope sent home
in December 2026, as places you can go into with Starship, at
[/sky](https://orbital-works.vercel.app/sky). They hang in the dark past Roman in
the order of their distances. Fly up to one and it is the picture exactly as
released; then it opens up. Drag to look round, scroll to go closer, click anything to go
there, or take the controls and fly.

In a picture, press **Autopilot** or **Z** to switch between the tour and
manual flight. While watching the tour, drag, press a direction key or move a
controller stick to take over briefly. Autopilot returns after nine seconds of
inactivity. Switching it off explicitly or stopping flight keeps it off.
Shared race links open directly in the race.

There is no edge. The picture is the ground and the sky: it goes on in every
direction, and another one hangs over it, face down. Dive or climb steeply and you
go through the clouds and come out over the next, for as long as you like. Wherever
you are there is a lap through rings of light, with a clock, medals that pay into
Command and a ship to chase. A lap packs into a link, so a friend races your flight
itself. No account and no server.

![Starship in the Pillars of Creation, which go on to every side and overhead; climbing toward the Carina Nebula; over a forest of Christmas Tree Clusters; and over a city made of a star's light](docs/screenshots/deep-sky.webp)

What you fly over is NASA's picture itself, at up to 11,000 pixels across, laid
over a shape: every point sits on the line it was photographed along, so from
where the telescope was it is the released picture, and from anywhere else a landscape
made of it. Only how deep each thing sits is modelled. The brightest stars and
the galaxies nearest to us are cut out to stand in front, and what they hid is
carried on from right beside it. The picture comes in squares at three
sharpnesses, the sharp ones only for what you are close to.
`scripts/voyage/ground.py` makes all of it from STScI's zoomable copies, and
`way.py` lays the laps over it; `npx tsx scripts/voyage/check.ts` says if a piece
is missing, and flies every lap by the rules.

In flight it goes on in copies of itself. `scripts/voyage/endless.py` finds how the
copies fit: every other one is turned round so that like edges meet, their broad
colours and shapes run into one another over a wide band and their detail over a
narrow one, and a notch in one mosaic is filled by the next. The middle of every
copy is NASA's picture as it is. `src/voyage/endless.ts` lays them out and bends
them up toward the eye's level far off, so that there is picture whichever way you
look; `npx tsx scripts/voyage/endless-check.ts` looks for gaps.

**Found: what people have found in Roman's first pictures**, at
[/found](https://orbital-works.vercel.app/found). NASA put Roman's first data
online in December 2026, and people went through it, many of them with AI, and
posted what they saw on [Skydex](https://skydex.org). This puts it back where it
is: seventeen thousand stars caught changing in one night, galaxies pulled out of
shape or bent into rings, a drop of dust with a tail, a star that became fourteen
times brighter. Choose any of them, or fly over with Starship.

![17,000 changing stars, a star with something in front of it and the line of its brightness, a galaxy pulled into an arc, and a drop of dust in the Carina Nebula](docs/screenshots/found.webp)

Everything is at its own place in the picture: catalogue stars were matched to the
stars in each one, which puts any position on it to within an arcsecond. Each of
the 17,000 stars goes up and down at the pace that was measured for it, an hour to
a second. A star with a name also has its line: its own measurements, with a bead
that runs along it as the star does the same. Up close you see the finder's own
picture. Every one says who found it, whether anybody else has checked it, and
links to the report. Most are candidates, and say so.

`scripts/found/list.json` holds the words, and `scripts/found/build.py` makes the
rest from a clone of Skydex; `npx tsx scripts/found/check.ts` says if something is
missing or out of place.

**Moon base.** NASA's planned base, on the ground under the Moon's south pole, at
[/moon](https://orbital-works.vercel.app/moon). Fly over it like on a map, watch it
being built from 2026 to 2035 and beyond, look at each lander, rover, reactor and
habitat up close, and drive a rover between them. This is
[Moon Base Explorer](https://github.com/PonyXCNB/moon-base-explorer) by PonyXCNB
(MIT), taken in whole; [moon/README.md](moon/README.md) says what differs. Fan-made,
not affiliated with NASA.

**Live telemetry.** Frames that volunteer [SatNOGS](https://network.satnogs.org)
ground stations decoded from satellites in the last half hour, streamed in the
order they were heard: the satellite, the station, mode and frequency, the
AX.25 callsigns, the payload as text where it is text (beacons, housekeeping
CSV), and the raw bytes. The globe draws the station, where the satellite was
at the moment the station heard it, the pass it was heard on, and the downlink
between them. SatNOGS sends no CORS headers, so `api/telemetry.ts` reads the
network once and the edge caches the answer for 90 seconds.

**Orbital census.** Every object CelesTrak's catalogue lists in orbit, about
34,500, one dot each on its catalogued height and tilt, coloured by what it
is: working and dead satellites, rocket bodies, and debris from each. Filter
by type or by orbit and click any dot to name it. `npm run census:data`
refreshes the snapshot.

![The orbital census: every catalogued object in orbit, with the geostationary belt and the crowded low-orbit shell](docs/screenshots/census.webp)

**Tracking.** 3D globe with clouds, night lights, atmospheric scattering and
terrain elevation. Orbit trails, ground tracks, footprints, apogee/perigee
markers. Sky view for what's above you right now, and an orrery for the
inner solar system.

**Passes.** Pass prediction over your observer position with elevation,
azimuth, duration, visual magnitude and eclipse state — filterable by
elevation, azimuth window, duration, frequency, and a custom horizon mask for
the trees and buildings you actually have. Doppler opens on a visible pass
when you have hidden a satellite. The time picker distinguishes both occurrences
of a repeated local hour and flags local times skipped by daylight saving.

**Ground station.** Polar plot, Doppler shift curves, SatNOGS transmitter
database, and serial antenna rotator control speaking Yaesu, SPID, GS-232,
EasyComm, Prosistel, RC2800, FLIR and rotctld/rigctld.

**Anatomy.** Explore 15 spacecraft modelled from a shared catalogue of
69 components, including buses, arrays, Hall thrusters, phased arrays and
laser terminals. The same parts list drives the exploded 3D model and its
mass and power budgets. Compare modelled mass with published mass.

**Designer.** Describe a mission to generate a spacecraft from catalogue
hardware and custom parts. Inspect its mass and power budgets, select parts
in 3D, stow the arrays or ask for a revision. On a phone, swipe sideways to
rotate the craft and vertically to scroll the sheet.

**Share** puts the design in the link. Opening a link requires no generation.
**Fly it in Command** chooses the hardware you see, even if a different craft
has the same name. If local storage is unavailable or your history is full,
keep the link for any design marked **This tab only**.

**Radio.** A Phased Array window showing array factor, scan loss and the
grating lobes that appear past ~0.5λ element spacing, steerable at whatever
satellite you are tracking. A Waveform window with the Ku downlink's OFDM
spectrum, its time-domain sum, and the constellation the receiver decides on —
4QAM and 16QAM only, because that is all that has ever been observed on air.

**Constellation.** The licensed Starlink shell architecture against what is
actually in your loaded catalogue, matched on inclination and altitude.

**Link budget.** Phased-array and link modelling wired to the live tracking
state. It reads the tracked satellite and your observer position, derives the
real elevation, slant range and off-nadir steering angle, and runs the budget
against that geometry: EIRP, free-space loss, rain fade, co-channel
interference, achievable modulation and rate. Push element spacing past ~0.55λ
and a grating lobe appears.

The Ku user link uses Starlink's actual OFDM waveform — 1024 subcarriers,
750 Hz frames, 4QAM and 16QAM only — not DVB-S2X. Gateway links fall back to
DVB-S2X, labelled as the assumption it is.

The tracker's tools live in draggable, resizable windows over the globe. `Ctrl+K`
opens the command palette; the dock along the bottom reopens anything you've closed.
Layout persists across reloads. 12 themes, and a theme editor.

## Run it

```bash
npm install
npm run dev      # http://localhost:1420
npm run build
```

No tokens, no registry configuration: a clean checkout builds. `/earth` opens on
the globe.

### Check a release

Use Node 22.23 for the same environment as the release checks. Run
`npm test` to build the site and run the flight, discovery, tracker, forecast,
time and offline suites. The project installs `tsx` as a development dependency.
After a build, `npx tsx scripts/check.ts` reruns the checks against `dist/`,
including its generated service worker.

For a focused Designer check, run `node scripts/world/design-check.mjs` and
`node scripts/world/command-panel-check.mjs`. They exercise real share links,
drafts, storage failures and mission handoff without calling the design API.

### Flight and graphics

Six 3D scenes draw the world. They cover the launch pad, the tracker, the planetary
flight (`src/world/out.ts`), the line of pictures, the inside of a picture and the
Moon base. `src/world/ways.ts` takes
you from any of them to any other, and each hands over at the same view: the last
of the globe over Texas or the Moon's pole is a photograph from orbit
(`scripts/world/ground.py`), at the scale the next one begins at.
Run `npx tsx scripts/world/check.ts` to check the full route, manual takeover and
changes of destination. Run `npx tsx scripts/world/heavens-check.ts` to verify
planet positions, navigation estimates and the handoff to the first picture.

Run `npx tsx scripts/world/maps-check.ts` to check cancellation and memory
cleanup during planet uploads, including a cloud layer that never arrives.

To check graphics recovery in the development build, start **Fly Starship**
on `/earth` or open the gallery at `/sky`. Run the following in that tab’s
developer console.

```js
const world = window.__world
const scene = world.scene === 'out' ? world.out : world.line
const test = scene.renderer.getContext().getExtension('WEBGL_lose_context')
test.loseContext()
```

The view should pause in place and offer **Reload page** after eight seconds.
Run `test.restoreContext()` to resume without reloading. Check that the planet
maps or the selected photograph and Starship’s reflections return. Repeat
while travelling between pictures and while returning to Earth.

Inside a picture the app uses a separate canvas. Open `/sky/tree`, start
Autopilot and run the following in that tab’s developer console.

```js
window.voy.renderer.getContext().getExtension('WEBGL_lose_context').loseContext()
```

Starship should restart the current picture on autopilot and continue to the
Pillars of Creation. Stopping autopilot during the reload should keep it off.
Three losses within 30 seconds should give you **Try again** and **Back out**.

Desktop builds via Tauri: `npm run tauri dev`.

## Data

Orbital elements come from [CelesTrak](https://celestrak.org), transmitter data
from [SatNOGS](https://db.satnogs.org). Both are mirrored hourly to
[orbital-works-data](https://github.com/maxmoneycash/orbital-works-data) by
GitHub Actions, so the app reads CORS-friendly static JSON instead of hitting
rate limits, and keeps working when the upstream APIs are throttling. The app
falls back to CelesTrak directly if the mirror is unreachable.

**Data sources** distinguishes the age of a download from the ages of the
orbital elements it contains. On a return from sleep, the live clock catches
up and the tracker checks the age of data already in memory. Paused clocks
and intentional time offsets are preserved.

Where SpaceX has published nothing — V3 mass, dimensions, layout — the model
says so rather than inventing a number.

- Band gains, EIRP densities, MODCOD thresholds — SpaceX FCC filings, via
  [NIS-Starlink-Video](https://github.com/noiseinspacechannel/NIS-Starlink-Video) (MIT)
- Waveform, beam counts, ground-cell geometry, brightness magnitudes — the spec
  registry in [BWX-STARLINK](https://github.com/Sleepingknight0/BWX-STARLINK) (MIT),
  tracing to UT Austin's live-signal teardown (IEEE TAES 2023)

## Configuration

| Variable | Effect |
|---|---|
| `VITE_TEXTURE_QUALITY=lite` | Force low-resolution textures (~15× smaller) |
| `VITE_DATA_MIRROR` | Override the data mirror base URL |
| `VITE_CELESTRAK_BASE` | Override the CelesTrak base URL |
| `VITE_FEEDBACK_TOYS=false` | Hide the external-device feedback UI |
| `VITE_SITE_URL` | Absolute origin for `og:` tags |

## Licence and credits

**AGPL-3.0.** This is a network-deployed application, so section 13 applies:
anyone using it over a network is entitled to the complete corresponding
source, which is this repository. [NOTICE](NOTICE) records the work this is
derived from and what was changed.

Live telemetry: frames and pass data from the [SatNOGS Network](https://network.satnogs.org),
decoded by its volunteer ground stations.

Roman facts, photos consulted and deployment timeline: NASA
([roman.gsfc.nasa.gov](https://roman.gsfc.nasa.gov/interactive/),
[science.nasa.gov/mission/roman-space-telescope](https://science.nasa.gov/mission/roman-space-telescope/)),
STScI and NTRS papers cited in `scripts/roman/roman_dims.py`. Survey plans and
yields: the Roman Observations Time Allocation Committee's report
([arXiv:2505.10574](https://arxiv.org/abs/2505.10574)), Penny et al. 2019,
Johnson et al. 2020. Not endorsed by NASA.

Pictures in the story (public domain, NASA media guidelines): the first-photons
test frame, NASA Goddard / Tyler Desjardins (STScI); the simulated Roman
pointing on Andromeda, NASA, STScI and B. F. Williams (University of
Washington); the simulated bulge field, Matthew Penny (LSU); the simulated
deep field, Nicole Drakos et al. (UC Santa Cruz), via NASA's Scientific
Visualization Studio.

Roman's first pictures in Deep sky: NASA, STScI, Caltech/IPAC, with thanks to the
people who made them (named in `NOTICE`). Neither NASA nor STScI endorses this.

The discoveries in Found, their tables and close-ups: the contributors to
[Skydex](https://github.com/macrogrants/skydex), CC BY 4.0, each named beside what
they found.

Type: Overpass Mono, Instrument Serif and Geist (SIL OFL 1.1).

Textures: [NASA SVS CGI Moon Kit](https://svs.gsfc.nasa.gov/4720/),
[Solar System Scope](https://www.solarsystemscope.com/textures/).
