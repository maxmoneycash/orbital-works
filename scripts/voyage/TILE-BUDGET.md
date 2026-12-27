# Terrain texture budget

The camera now preloads terrain along its own flight path. The ship travels
lower and farther forward, so using the ship's path gave priority to tiles
that the camera passed at a distance. The native 1024 px and 512 px tiles
and the projected size thresholds are unchanged.

## Nine-picture tour

These are CPU model estimates against commit `1a90984`. Each run follows
the live flight calculations across all nine destinations in order. The
first eight start a 26-second passage and exit through the picture. At
Abell the pilot stays for 180 seconds, stops flying, explores for five
seconds and folds the picture back into the gallery.

| Metric | Phone before | Phone after | Desktop before | Desktop after |
| --- | ---: | ---: | ---: | ---: |
| Peak live image textures, MiB | 290 | 245 | 472 | 437 |
| Cumulative image uploads, MiB | 4,872 | 3,560 | 3,114 | 2,804 |
| High-resolution tile requests | 746 | 499 | 416 | 351 |
| Repeated image requests within a picture | 377 | 220 | 15 | 0 |
| Decoded images left open after each stop | 0 | 0 | 0 | 0 |

The largest peak was over the Pillars in both configurations. On the
phone, its 87 high-resolution requests dropped to 36 and Abell's 256
dropped to 161. The Large Magellanic Cloud had two more repeats on the
phone. Its cumulative uploads fell from 454 to 442 MiB.

## Method and limits

The phone run used 390 × 844 CSS pixels at device pixel ratio 3 in lite
mode at 30 frames per second. The desktop run used 1440 × 900 at ratio 1
and 60 frames per second. Both used the application's adaptive resolution
logic, real relief and flight maps, simulated image delivery and a mock
renderer. Every run completed all eight departures in 27.6–28.9 seconds
of simulated flight each and released the nine renderer instances.

For each uploaded source image the model counts four bytes per pixel plus
a third for mipmaps. It subtracts that size from the live total on texture
disposal. Cumulative totals sum per-picture estimates rounded to MiB.
The model excludes geometry, framebuffers, the ship, the underlying tracker
and browser caches. Real GPU use and network traffic depend on device and
cache behavior.

## Regression checks

Run `npx tsx scripts/voyage/tiles-check.ts` and
`npx tsx scripts/voyage/lifecycle-check.ts` from the project root.
These checks cover prediction from the camera, fast turns, crossfades,
out-of-order images, interruptions and disposal. The cache aims for 16
full tiles on a phone and 52 on desktop. A visible tile without a usable
fallback can stay longer so it does not flash back to the overview.
