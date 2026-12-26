---
name: Orbital Works
description: A real-time satellite tracker and spacecraft hardware console on a pure-black field. Geist for text and numbers, Instrument Serif for the big words, soft glass, no outlines.
colors:
  live-green: "#44ff44"
  console-accent: "#66aaff"
  estimate-amber: "#ffae4a"
  danger: "#cc4444"
  warning: "#cc6633"
  void-black: "#000000"
  console-surface: "#0a0a0a"
  console-panel: "#1a1a1a"
  console-border: "#555555"
  console-border-hover: "#aaaaaa"
  console-text: "#ffffff"
  console-text-muted: "#bbbbbb"
  console-text-ghost: "#777777"
  ink: "#f2f1ec"
  ink-2: "rgba(242, 241, 236, 0.72)"
  ink-3: "rgba(242, 241, 236, 0.46)"
  hairline: "rgba(242, 241, 236, 0.14)"
  glass-panel: "rgba(4, 5, 7, 0.72)"
  caption-scrim: "rgba(0, 0, 0, 0.62)"
  mli-silver: "#c9cbce"
  solar-substrate: "#b3461f"
  solar-cell: "#0b0e1b"
  mirror-coat: "#f3f1ea"
typography:
  theme-mono:
    fontFamily: "Overpass Mono, Courier New, monospace"
    fontWeight: 400
  story-display:
    fontFamily: "Instrument Serif, Iowan Old Style, Georgia, serif"
    fontWeight: 400
  display:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(28px, min(3.3vw, 5vh), 46px)"
    fontWeight: 600
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(18px, 1.9vw, 26px)"
    fontWeight: 600
    lineHeight: 1.12
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  figure:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.03em"
  body:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14.5px"
    fontWeight: 400
    lineHeight: 1.5
  body-small:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.5
  provenance-tag:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "10px"
    fontWeight: 500
    letterSpacing: "0.06em"
  console-window-title:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
    letterSpacing: "1px"
  story-title:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(30px, 4vw, 46px)"
    fontWeight: 600
    lineHeight: 1.04
    letterSpacing: "-0.02em"
  story-title-phone:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 600
    lineHeight: 1.04
    letterSpacing: "-0.02em"
  story-title-short:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.04
    letterSpacing: "-0.02em"
  story-heading:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(24px, 2.8vw, 34px)"
    fontWeight: 600
    lineHeight: 1.08
    letterSpacing: "-0.015em"
  story-heading-short:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "21px"
    fontWeight: 600
    lineHeight: 1.08
    letterSpacing: "-0.015em"
  story-body:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.6
  story-body-short:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  none: "0px"
  chip: "2px"
  control: "9px"
  dock: "14px"
  pin: "50%"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "18px"
  edge-phone: "16px"
  edge: "32px"
components:
  button-cta:
    backgroundColor: "{colors.live-green}"
    textColor: "{colors.void-black}"
    typography: "{typography.body-small}"
    rounded: "{rounded.none}"
    padding: "11px 16px 11px 18px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body-small}"
    rounded: "{rounded.none}"
    padding: "7px 12px"
  button-ghost-disabled:
    textColor: "{colors.ink-3}"
  button-exit:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "9px 14px"
  chip-provenance-pub:
    textColor: "{colors.live-green}"
    typography: "{typography.provenance-tag}"
  chip-provenance-der:
    textColor: "{colors.ink-2}"
    typography: "{typography.provenance-tag}"
  chip-provenance-est:
    textColor: "{colors.estimate-amber}"
    typography: "{typography.provenance-tag}"
  label-3d-chip:
    backgroundColor: "{colors.caption-scrim}"
    textColor: "{colors.ink-3}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "2px 6px"
  label-3d-chip-lit:
    textColor: "{colors.ink}"
  caption-figure:
    backgroundColor: "{colors.caption-scrim}"
    textColor: "{colors.ink-2}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "3px 7px"
  inspector-panel:
    backgroundColor: "{colors.glass-panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "16px 18px 14px"
    width: "330px"
  chapter-rail:
    textColor: "{colors.ink-3}"
    height: "64px"
    padding: "0 20px"
  chapter-rail-item:
    textColor: "{colors.ink-3}"
    typography: "{typography.body-small}"
    padding: "12px 14px"
  chapter-rail-item-active:
    textColor: "{colors.ink}"
  console-button:
    backgroundColor: "transparent"
    textColor: "{colors.console-text}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "3px 10px"
  console-button-active:
    textColor: "{colors.console-accent}"
  console-dock-button:
    backgroundColor: "transparent"
    textColor: "{colors.console-text-ghost}"
    rounded: "{rounded.control}"
    size: "27px"
  console-window-titlebar:
    backgroundColor: "{colors.console-surface}"
    textColor: "{colors.console-text-ghost}"
    typography: "{typography.console-window-title}"
    padding: "4px 8px"
---

# Design System: Orbital Works

## The look (since 2026-12-25; it wins over anything below that disagrees)

At the owner's direction: "remove as much text and borders and ui as you can make it look sleek as fuck."

- **One world, no pages.** At the owner's direction: "I hate how theey are all on their own pages". The pad, Earth, the Moon, Roman and deep space are places, in that order outwards. Going to one is a flight through what lies between, in one movement: a scene is left and entered at the same view and at speed, never by a cut, a loading screen or a black frame. If something has to load, the camera goes on drifting and a thin line runs at the foot of the screen.
- **The strip** (`#strip`, in `index.html`) is the only navigation: five small round pictures down the right side, the pad at the foot, deep space at the top. The white ring is you; it slides as the view moves. In deep space its pictures go on upwards from there, smaller. It is in the same place everywhere, and gone while something is being flown, landed or read.
- **A place says its name and what there is to do**, at the bottom left: Instrument Serif, then one white button and at most one of glass (`.pl`, in `index.html`, so that every place has the same). Earth's name goes once it has been read.
- **A picture has no edge once somebody flies in it.** At the owner's direction: "I need to be able to go infinitely and in any direction and get the same view of those telescope images". No wall, no turning back, no black: the picture lies on every side and overhead, and beyond every sheet of it is the next. Looking (not flying) it is the released picture, exactly.
- **The picture is the page.** Earth, the pad, the telescope's pictures fill the screen. Nothing opens over them until it is asked for: on a first visit the tracker shows a globe and one small bar.
- **One face.** Geist everywhere, with tabular figures; Instrument Serif for the big words. Overpass Mono is left to the four themes made of it (`html[data-theme-style]`) and to element sets typed by hand.
- **No outlines.** Windows, sheets and the dock are blurred glass with round corners. Inside them `--border` is a 9% tint (`global.css`), so a rule is a breath and a track still shows. Buttons and fields are soft fills; the one to press is white. Over a picture a control is a bare white icon with a small shadow.
- **No labels on labels.** Section names are sentence case and quiet. No capitals, no letterspacing, no numerals, no eyebrows, no key hints, no units spelled out where the shape says it.
- **One thing at a time.** A list names things; what a thing is appears when it is the one to do next, or when it is opened. Readouts, targets and logs sit behind one *Details* line that stays as it was left.
- **Say it when it matters.** The clock shows only when it is not simply now; the pin only once somebody has said where they are; "Loading" only while loading.
- **The rare tools fold.** The dock holds Command and Search, and is there at Earth only; the rest come out from "…". The guide points at "…" first when what it wants is inside.
- The themes keep their own looks: every rule of this one is scoped to `html:not([data-theme-style])`.

## Overview

**Creative North Star: "The Instrument Console"**

Orbital Works is a black-field instrument. Everything sits on pure black (#000), is set in Geist, and sits on soft glass without outlines. Colour is scarce and it means something. The theme's live green marks what is active, measured, or confirmed. Amber marks what is estimated. The coloured fields that remain belong to the objects themselves, whether that is a satellite's ground track or the Roman observatory's silver blankets and red-orange solar substrate. The interface never supplies decorative colour of its own.

The system has two registers built from the same materials. The **tracker console** is dense: draggable windows with a thin titlebar, 9 to 12px text, a floating blurred dock, and twelve interchangeable themes behind CSS variables on `:root`. The **Roman story** is the landing: a scroll over the 3D scene, with nothing to click. One continuous camera move runs from Earth out along Roman's real path to the observatory and through it, and everything on screen — the camera, the flown track, the unfolding, the x-ray scan, the light, the exposure, the downlink, the parts coming apart — is a function of how far the page has been scrolled, so scrolling back plays it in reverse. The tracker's windows, dock, satellites and markers step aside until the story ends or is skipped. (The full-screen explorer, the Roman pane and the tabbed in-orbit view that preceded it were retired on 2026-09-27.) Density changes between the two registers. The vocabulary does not.

Hardware must read as hardware. The 3D stage uses ACES filmic tone mapping, a warm key light (0xfff3e2), a cool fill and a near-black ambient. Surfaces are physically based materials in their flight colours. Provenance is set as type: every figure the explorer shows carries a PUB, DER or EST tag in the text itself.

**Key Characteristics:**
- Pure black ground, with no tinted background washes behind the interface.
- One family, Geist, for every role from the 46px display size down to the 10px tags.
- Live green (#44ff44 in the default theme) is the only UI accent in the explorer, and it always means "active, measured, confirmed".
- Structure comes from hairlines (1px, grey or 14% ink) and scrims, never from filled cards.
- 3D objects appear in their real flight materials. The UI palette never tints the hardware.
- Provenance tags (PUB / DER / EST) sit inline with the numbers they qualify.

## Colors

Mostly black and warm off-white, one functional green, one amber reserved for estimates, and the hardware's own colours.

### Primary
- **Live Green** (`live-green`): the theme's `--live` variable, defined in `src/styles/global.css` and overridden by every theme in `src/themes/builtins.ts` (for example #22aa22 in Light and #cc6622 in Redshift). In the console it marks live and alive states: rotator on-target, rig connected, received log lines, alive satellites. In the explorer it is the forward CTA fill, the active rail underline, the selected part row, the current light-path stop, the detector footprint outlines, the PUB tag, the focus ring, text selection, slider and checkbox accent, the caption rule and the mission-status dot.

### Secondary
- **Console Accent Blue** (`console-accent`, `--accent`): the console's selection colour. The shared Button's `active` state and the dock's seated active pill (at 15% mix) use it. The explorer does not use it.

### Tertiary
- **Estimate Amber** (`estimate-amber`, the explorer's `--est`): only for the EST provenance tag, the EST segment of the provenance bar (at 0.8 opacity), and the "Unresolved." lead of a source-conflict note, which sits on a 7% amber wash.
- **Danger / Warning** (`danger`, `warning`, with `--danger-bright` #ff6666 and `--warning-bright` #ff9944): console alerts and destructive hovers.
- **Flight colours** (3D materials in `src/roman/model.ts`, not CSS): **MLI Silver** (`mli-silver`), a crinkled, low-sheen multi-layer insulation blanket (metalness 0.85, roughness 0.4, normal-mapped foil) with barrel and visor variants of #b7b9bc and #c2c4c7 over near-black interiors; **Solar Substrate** (`solar-substrate`) under a 16 × 12 grid of **Solar Cells** (`solar-cell`, stepped from rgb(11,14,27) to rgb(14,17,30)); **Mirror Coat** (`mirror-coat`, metalness 1, roughness 0.035). The light path renders as a pale blue-white trail (0xdde9ff) with a white pulse. The coronagraph's path and the comms beam use green (0x44ff44), and the selection emissive uses 0x8cff8c.

### Neutral
- **Void Black** (`void-black`): the page, the 3D scene background, the CTA text colour, and the phone rail's opaque fill.
- **Console Surface / Panel** (`console-surface`, `console-panel`): window titlebars, modals and the dock base (at 72% mix); inset panels.
- **Console Border / Hover** (`console-border`, `console-border-hover`): 1px window, button and field outlines.
- **Console Text ladder** (`console-text` → `console-text-muted` → `console-text-ghost`, with `--text-dim` #eee and `--text-faint` #999 between): primary through ghost text in the tracker.
- **Ink ladder** (`ink`, `ink-2`, `ink-3`): the explorer's text. It is a warm off-white at 100%, 72% and 46%, used for headlines and values, then body copy, then labels, axes and inactive rail items.
- **Hairline** (`hairline`): every explorer rule, outline and unfilled track.
- **Glass Panel** (`glass-panel`): the inspector, with a 12px backdrop blur.
- **Caption Scrim** (`caption-scrim`): the backing for 3D label chips and in-figure captions, so text reads over any star.

### Named Rules
**The Live Means Live Rule.** Green is never decoration. If an element is green, it is active, measured, selected, or published. Everything else is ink or grey.

**The Hardware Keeps Its Colours Rule.** The object's own materials (silver MLI, near-black cells on red-orange substrate, bare mirror) are the only saturated fields in the 3D stage. The UI palette never tints the model, apart from the green selection emissive.

**The Amber Is For Guesses Rule.** Estimate amber marks estimated or conflicting values and nothing else. It is not a warning colour in the explorer.

## Typography

**Display Font:** Instrument Serif in the story, Catch and deep space; Geist elsewhere
**Body Font:** Geist
**Label Font:** Geist, tabular figures

**Character:** In the console a single engineered monospace carries every role. Hierarchy comes from size, weight (400 / 500 / 600) and negative tracking at large sizes. The console loads `/textures/ui/overpass-mono.ttf` at 400.

**Story faces (since 2026-10-08, at the owner's direction: "work on the typography").** The Roman story is the portfolio piece, and reads as an editorial film rather than a console. The front door (since 2026-12-23: Starship on the pad, the name, one line, one green button, two quiet links) is the other full-screen moment and uses the same two faces, never a third register. Its headings are **Instrument Serif** (400, roman and italic; the second line of each heading is italic), its text **Geist** (variable, 300 to 700), and its eyebrows, labels, figures and fine print stay **Overpass Mono**. All three are self-hosted latin woff2 under the SIL Open Font License (`/fonts/`), declared in `src/styles/global.css`, and the two story faces are preloaded.
- **Story title** (Instrument Serif 400, clamp(54px, 6.1vw, 112px), 0.92, -0.022em): the opening, two lines.
- **Story heading** (Instrument Serif 400, clamp(46px, 5.4vw, 88px), 0.94, -0.018em): one per chapter; 40 to 52px on phones.
- **Story body** (Geist 400, 17px, 1.6, ink-2, max 36ch, pretty wrap): 15.5px on phones.
- **Small line** (Geist 400, 15px, ink-2): over the opening title only.
- **Fine print** (Geist 400, 11px, ink-3): credits and caveats.

### Hierarchy
- **Display** (600, clamp(28px, min(3.3vw, 5vh), 46px), 1.02, -0.035em, balanced wrap): explorer chapter headlines; 26px on phones.
- **Headline** (600, clamp(18px, 1.9vw, 26px), 1.12, -0.02em): the explorer masthead title; 16px on phones.
- **Title** (600, 19px, 1.15, -0.02em): the inspector's part name.
- **Figure** (500, 34px, 1, -0.03em): a chapter's single hero number (28px on phones). The ledger variant is 500 at 20px, -0.02em, tabular numerals.
- **Body** (400, 14.5px, 1.5, max 46ch, pretty wrap): explorer chapter copy; 13.5px on phones.
- **Body Small** (400, 12.5px): rail items, list rows, ladder rows, inspector blurb, event text. The console's working sizes are 10 to 12px, most often 10px and 11px.
- **Label** (400, 11px): 3D label chips, captions, source lines, the provenance meter, ledger direction words.
- **Provenance Tag** (500, 10px, 0.06em, raised 0.1em): PUB / DER / EST.
- **Console Window Title** (400, 11px, 1px tracking, uppercase, ghost grey): draggable-window titlebars only.

### Named Rules
**The One Family Rule.** Geist is the only text face, in the tracker and the story alike; Instrument Serif is for the big words.

**The Tags Are Type Rule.** Provenance tags are set inline at 10px/500 in their tag colour, next to the value they qualify, with the tag's full meaning in an `<abbr title>`. They are part of the line and do not go in footnotes.

**The Tabular Figures Rule.** Any column of numbers (fact tables, ladder values, ledger values) uses `font-variant-numeric: tabular-nums` and is right-aligned where it forms a column.

## Layout

**Roman story.** Three acts, 17 chapters, about 28 screens of scroll: *The observatory* (Earth, the way out, arrival, unfolding, the sun side, every part), *How it works* (the light path, the camera and its filters, the coronagraph, the downlink) and *What it will see* (first photons, Andromeda, the Galactic bulge, microlensing, the dark universe, a deep field). Act III and the coronagraph's window are drawn on the **science stage**: a second canvas over the scene and under the words (`src/roman/stage/`), with NASA's first-photons frame and simulations (credited in each chapter's fine print) and three pieces of physics drawn from their equations: the lens equation for a star with a planet (the light curve precomputed by ray shooting, `scripts/roman/lens_curve.py`), a coronagraph's dark hole on a ten-decade log scale, and a generated cosmic web. Every frame of it, like the 3D, is a function of scroll. The only controls are the navigation (below). The document itself scrolls while the story plays — the canvas and UI sit fixed on their own compositor layers over an empty track — so momentum, the keyboard, a phone's collapsing toolbar and a tap on the status bar all behave natively, and nothing intercepts the scroll. Each chapter has an eyebrow, one heading and one or two sentences in a 520px column at left, vertically centred, with the scene framed right of it over a black wash from the left (stronger under the science stage). The words are scrubbed by scroll: each heading line rises out of its own mask in turn (112% to 0, 0.22 of the arrival apart), the eyebrow opens its tracking, the text follows 22px below, and on the way out everything lifts 40% and fades. Short chapters arrive and leave faster so each holds full for a while. On a portrait phone the scene is framed in the top half and the words sit at the bottom over a black scrim, clear of the home bar; on a short landscape screen they keep a narrower column at left over a scrim from that side, in the `-short` steps. Where space is short, the deployment list shows only the times of the steps not under way. While the model is on its way the scene says so with a breathing dot; if it fails, it says so and offers *Try again*. A story opened from the tracker adds a history entry, so Back returns to the tracker. Live figures sit in the sentences in ink, tabular. Step lists (the deployments) use a 1px left rule that turns live green on the current step; the light path shows its current stop in live green with a row of ten 18×2px ticks. On the model, names are 11.5px ink (12px on phones) with a soft black shadow and no box, a 5px ink dot at the point and a 1px leader out to the text; the one that matters most is live green. Each name takes the first clear slot of right, left, above and below its point, on screen and out of the words and the skip control, and is not drawn when none is clear. Light and data are streaks with bright heads — warm for sunlight, live green for the Ka-band stream. Inside the telescope the near half is cut away down the long axis (a section plane that slides in), with a work light over the viewer's shoulder, so the mirrors, baffles and instruments read as lit hardware; the x-ray (pale blue Fresnel edges) remains in the code but the story no longer uses it. On the globe, deep-space labels are chips on a 55% scrim with a 1px left rule.

**Phones (max-width 767px).** Edge inset drops to 16px, and the provenance meter and long status line are hidden in favour of short variants. The rail becomes a grid: the forward CTA takes its own full-width opaque row, with the previous arrow and a horizontally scrolling chapter list beneath. Copy spans the width, capped at 50% height, over a black gradient. The light-path stop list collapses to a tick bar, and the inspector becomes a bottom sheet above the rail. On short screens (max-height 940px) and on phones, the event timeline shows only the current step's words.

**Orbital census.** Every object in CelesTrak's catalogue drawn on the globe, one dot each, on its catalogued height and tilt (its place along the orbit is illustrative and says so). Colour is the object's family, the source infographic's three: payload `#24a5ab`, rocket `#d07843`, unidentified `#b9448e`, validated for colour-blind separation on black. Intact objects are larger dots, debris smaller and fainter, so kind never rests on colour alone. Low orbit becomes a haze when the camera is far out, so Earth stays visible, and sharpens as you close in. The panel is a window on wide screens and a sheet on phones, with the same content: a count, *What* (types) and *Where* (orbits), each row a 44px-plus toggle that isolates it on the globe, and a tapped dot's card. Phone text in it is 14px and up, not the console's 9–11px.

**Live telemetry.** Frames SatNOGS ground stations decoded in the last half hour, newest first, as a console log: each entry is the satellite, a live-green arrow and the station on one line with the UTC time right-aligned; mode, baud, frequency and age in ghost; the AX.25 source callsign in live green; the payload as ink text, two lines at most; and the first 24 bytes (16 on phones) in faint tabular hex with the header bytes tinted live. A new frame arrives with a brief live wash and its hex types in left to right; with reduced motion it simply appears. The focused entry carries a 2px live left rule; the globe follows the newest frame, turning to each new station, until one is clicked, which holds it. On the globe the focused frame is a pulsing ring at the station, a bright dot where the satellite was when it was heard, the pass as a line that is brightest at that moment, the downlink as a live line with packets running down it, and two chips (the census's label style: Overpass Mono 11px on a 72% scrim with a 1px live left rule) naming the satellite with its time and the station. Window on wide screens, sheet on phones, the same content.

**Command, the game (since 2026-12-19, at the owner's direction: "our entire app ... is a satellite dashboard. we already have the ui. that needs to be the game").** The game is played on the tracker console and adds no screen of its own. Its one addition is the *Command* window (draggable on wide screens, a sheet on phones; the dock's *Command* pill toggles it, `/command` opens it on a mission), built from the console's own parts: Slider, Checkbox, Button, the Selection window's label/value grid and pills, and a console log. It has two views, switched in its titlebar the way Selection switches Multi and Single. *Career* (since 2026-12-19, owner: "turn it into a game where you can level up and earn XP and you are guided through all these things") teaches the tracker in five chapters (Spotter, Tracker, Operator, Engineer, Commander) of steps that are each one of the tracker's own tools: find the ISS, follow it, set the observer, predict passes, sky view, time, the 2D map, census, telemetry, Constellation, SatNOGS, Doppler, Rotator, link budget, phased array, waveform, the AI Designer, anatomy, the Roman story, the solar system, then the mission. A step completes when the tracker's state shows it done (`src/stores/career.svelte.ts`). Its *Show* starts the guide (`src/ui/GuideRing.svelte`, since 2026-12-20): a 1.5px live-green ring, breathing outward, around the dashboard control to press next (a dock button, a button inside an open window, or the selected satellite itself on the globe, ringed round), with the step's name and +XP over it in the dock's own tooltip chip. The ring lets clicks through; the player presses the real control. It follows the step as it goes (Search until something is selected, then Passes, then the Doppler button in a pass row), hides when another window covers the control, and waits while a mission is flying. A step with nothing on screen to ring yet is opened for the player. When a guided step is done the tour moves to the next step after 1.6 s, until Esc or the row's *Stop*; a first visit starts the tour at *Find the ISS* by itself. The guided row carries a 2px live rule and a live-green title. A level line (13px) with XP right, a 3px live-green bar, the chapter being taught open with each step as a disabled Checkbox, title, ghost hint, Show and a +XP pill (live green once done); above the chapters a *Daily* row between hairlines (today's mission and UTC launch moment, the same for everyone, picked from the date; *Fly*; +100 XP or `won` in live green); a just-finished step is named in live green for six seconds, and one finished with the window shut puts the live dot on the dock's Command pill. *Mission* is the operations game: a list of missions (First watch, Refuel, Short notice, Assembly, Lone station, Intercept, Hunted, Blackout, then Roman), each a row with its name, its brief in ghost, and a pill for the level that unlocks it, what a first win pays or, once won, `<medal> · <fastest time>` in live green (gold and silver times per mission, set from the balance bots' win times; any win is bronze); locked rows sit at 45%. Each mission changes the rules (clock, goal, propellant, memory, camera lives), the stations allowed, when the inspector appears and how many control ships it hears from (`SCENARIOS` in `src/game/sim.ts`); winning each is a career step. *The program* (since 2026-12-23): winning pays money as well as XP ($45M to $80M for a first win, half that for a repeat, $20M and $10M more for gold and silver, $30M for the day's daily, $4M a target home on a loss), kept with the upgrades in `src/stores/program.svelte.ts`; the rules are in `src/game/program.ts`. Planning a mission has a *Satellite* section: an xs Button for each satellite (Standard bus, Long Haul, Wide Eye, Vault, then the player's own from the Designer, whose qualities come from their parts and budgets, clamped and balanced), a ghost line saying what it gives and gives up, and one 3px accent bar for each quality the mission uses (propellant, burn cost, camera reach, memory, sensor armour, ground stations). A 1px tick marks the standard bus on every bar, longer is always better, and a bar slides 0.45 s when the satellite or an upgrade changes and glows once when it was just bought. The upgrade sits at the end of its own bar as a Button with the step and the price (`+14 m/s · $30M`, in accent when it can be bought); prices are absent until the player first has money. On phones the section folds to one line with the satellite's name and what there is to spend in live green, so the first launch is still one tap. The result screen lists what was earned in live green, what there is to spend, the upgrades it buys now, and how far off the next one is; the mission list has the same under an *Upgrades* chapter row. Dailies and challenge links fly the standard bus with no upgrades, and say so. The Designer's *Fly it in Command* takes the design on screen up as LOOKOUT-1. Refuel and Assembly are rendezvous (space construction): the targets (DEPOT-1, MODULE-A, CORE) are catalogue satellites in the player's plane; the window shows target, gap, both heights, closing rate and propellant, a *plan* line on a 2px accent rule ("At Inuvik, go to 485 km. The gap closes at Inuvik in 6:28:51; match its height there.") with one *Queue it* button, a *Sooner* and a *Cheaper* way there as rows under it when either is worth an hour or half a burn (a cheaper way is offered only if the plan would still hold it once its burn has landed), and trim burns beside the full ones. An imaging mission has *Course* rows in the same place of honour: hold, raise or lower, each with its cost and the time until the last target needed is home if nobody interferes (or `caught in 3 h` and `dazzled at every target` in danger red when holding ends that way); the soonest is in ink, the course being flown carries the accent rule, and pressing one queues its burns in place of any others. The plan is computed by `Sim.plan()`, which flies each candidate height to see which pass it arrives in. Intercept is a rendezvous with an enemy satellite that burns away when its control ships see you closing; its runs left sit in the readout in danger red. Blackout adds jamming ships (map markers with the control ships): while one sees the satellite, orders wait, and the Link row reads `Svalbard · jammed` in danger red. An imaging mission's build starts from whichever of six preset builds forecasts best at that launch moment (until the player touches a slider or station, or a link sets the build), so pressing Launch straight away can win. *Next event* flies a copy of the mission ahead and stops where something happens or there is something to decide, and nowhere else: pictures coming home, the inspector appearing, turning or arriving, the last pass before it arrives, the moment it is safe to uncover, and on a rendezvous the pass its plan needs, or half way through a long coast when there is another way worth weighing. On the way it rests 1.8 s at 1x on each picture, with the globe turned to the satellite, so the flash is always seen, then goes on by itself; pressing it again goes on at once, and giving an order or touching the clock ends the jump there. It arrives at 1x. On a rendezvous the clock also stops when queued orders land, so a follow-up can go up in the same contact. The inspector's line says how many chases its propellant allows: making it chase until it runs dry is how it is beaten. On the globe the mission is drawn the way a telemetry downlink is (`src/scene/game-links.ts`): while a station is in contact, a station-blue line to LOOKOUT-1 with packets trickling down it and a ring breathing on the station; when orders go up, a burst of amber packets up the link and an amber ring on the satellite; when pictures come home, a burst of live-green packets down it and a green ring on the station; a white flash from the satellite to a site as it photographs it; a danger-red dashed line from a jammer blocking the uplink; a red halo on the satellite while the inspector is close enough to dazzle, and red rings when it does; green rings on docking; a dashed line to the satellite a rendezvous is closing on, once the chord clears the Earth. Flashes run on wall-clock time, so they read the same at any clock speed. Launch lets go of a camera riding another satellite and comes in to distance 8 on wide screens. `npx tsx scripts/command-balance.ts` flies every mission headless and prints how often careful, guided and passive play win on every satellite, with nothing bought and with everything; `STOPS=1` plays by *Next event* alone and counts how many presses hold a decision. On a first visit Command, Selection and Time Control are open and View is not. On phones (since 2026-12-20, owner: "the mobile version sucks") Command is the first tab of the bottom bar (Data sources moved into More), its sheet is the tall one (46vh, the camera's sheet offset matches), and a phone's first trip into the tracker opens it on the career. In a mission the sheet leads with what to do: the latest log line (in live green or danger red), the plan, the threat, the courses, the advice and 44px order buttons, then the readout, targets and log. The build folds into one line (`650 km · 85° · Inuvik, Awarua`, *Change* in accent) so the suggested build launches as it is. The guide rings the bottom-bar tab or More item where a dock button would be, then the control inside the sheet (Sats, then its *Add satellite* field), and says *Double-tap* for the globe. XP earned with Command shut rises over the Command tab (or the dock's pill) in the tooltip chip for 2.8 s. *Roman, the flagship* (since 2026-12-23) is the ninth row of the mission list and the last career step: level 9 and five missions won (its row says which is missing), set apart from the eight by a gap and a 2px accent rule, and never a daily or a challenge link. It is flown by its own rules (`src/game/roman.ts`), on Roman's published path (`src/game/roman-track.ts` carries it on past 19 October under the gravity of the Earth, the Moon and the Sun, marked `SIM` in amber and `(simulated)` on the globe). The clock goes to the moment Roman came free of its rocket and is given back on leaving. A reload picks the flight up where it was (`sessionStorage`, this tab only); the Roman story, opened mid-flight, is told on the present clock and the published path, and hands both back; with the clock turned back, *Next event* reads *Back to the flight*. The window (`src/ui/RomanMission.svelte`) leads with the choices of the moment as rows on the accent rule, each with its cost, danger red in safe mode: what to unfold and when, a burn straight at it or in two shaded legs, the order to leave safe mode in before the contact ends, when to cut the burn that stops it at L2 (a 34px figure against a mark), and which field to look at by its angle from the Sun. Propellant is a 3px bar with ticks at the silver and gold marks, because what is left is the years it can work: gold is 10, silver 7, and optics that have looked at the Sun are bronze at best. The picture arrives line by line in the window as the dish sends it: the real first starlight, credited, with its real date. The brief says what is real and what is simulated. On the globe (`src/scene/roman-mission.ts`) every beat is Roman itself in the states the story uses, plus an engine plume and the storm's flecks; the mission steers the tracker's own camera on its Roman lock, the first touch takes the camera exactly where it is, and it is asked for again only when something new happens. A jump of half a day or more pulls out to the whole path and dives back in. `npx tsx scripts/roman-balance.ts` flies it with good, ordinary, careless, lazy and absent players, and two who leave the antenna folded, and fails if it stops being fair; in development `window.__roman.go('storm')` jumps to any moment of it (`__roman.moments`, `__roman.shots`). Everything else is the tracker's. The player's satellite (LOOKOUT-1, NORAD 99001) and the hostile inspector (OBJECT A, 99002) are catalogue satellites made from element sets the game writes and flies with SGP4, so Selection, the info card, orbits, footprints, passes and the range between selected satellites all work on them unchanged. Stations, targets, targets brought home and the other side's control ships are marker groups listed under View › Markers only while a game is on (stations in the console accent, targets in ink, brought home in live green, ships in danger red). The clock is Time Control. Nothing is hidden, framed or recoloured for the game. When the inspector arrives or dazzles, on burns, dockings, evasions and pictures, the camera flies in for 5 to 7 s on 3D spacecraft (`src/scene/encounter.ts`); any touch gives the camera back at once, white hulls stay under the bloom, and the words stay in the Command window. *The clock after a stop* (since 2026-12-23): it waits at 1x while there is something to decide, and goes back to the player's own speed (60x after *Next event*) 1.6 s after an order, or 4 s after good news that asks for nothing; once the player touches the clock it is theirs. *Sound* (since 2026-12-23): made in the browser (`src/feedback/mission-synth.ts`), decided from the sim (`src/game/sound-cues.ts`, checked by `npx tsx scripts/command-sounds.ts`), and only while a mission is on screen: a radio tone for a contact, a shutter, data for a downlink, thrust through the hull, a latch, a low pulse that comes up as the inspector closes, clicks for the storm. On until muted by the speaker in the window's titlebar, which is kept. On screens under 1040px tall the satellite and the build fold to one line each, as on phones, and a window pushed up for room goes back to where it was put.

In a mission the window reads top down at every size: progress (a mark per picture), the latest news, the threat, the choices, the orders, then readouts, targets and log. A control appears once it has a use: courses fold to one line while holding is as good as anything, and the cover is offered once OBJECT A is up. The enemy is always called OBJECT A in the text.

**Deep sky: Roman's pictures as places (since 2026-12-25, at the owner's direction: "all the newest images from nanacy grace roman need to be turned into 3d models that we fly through in our space game with starship"; of labs.sntx.co/galaxy, "ours needs to feel the same"; then "you need to be able to see the exact telescope images but in 3d world and it needs to be hd and an exact recreation", and "remove as much text and borders and ui as you can make it look sleek as fuck").** `/sky` chooses one of nine: Roman's first seven, Webb's Pillars of Creation and Chandra's Christmas tree, which comes first at Christmas. `/sky/carina` is one.
- *The picture is the place.* What is on screen is NASA's own pixels, sharp, on a modelled shape. No painted clouds, no made-up stars, no relighting. Every point stays on the line it was photographed along: the test is any find seen from Roman's own line beside NASA's picture of the same patch of sky, and they must be the same picture. No slope steeper than about 45 degrees, or its stars turn into streaks. The rim of every picture turns up toward Earth, so whoever flies low has it on all sides.
- *Nothing on it.* White on the picture, no plates, no borders, no green button. One name (Instrument Serif), one line under it (Geist), one white pill, one glass circle, bare icons. A soft shade at the foot is all that holds the words up. Everything else (what is real, who took it, the controls, sound) is behind the i. Untouched for a few seconds, all of it goes and only the picture is left.
- *Choosing* is the pictures edge to edge, the one under the pointer opening; on a phone, bands. A name, and the best time in the colour of its medal.
- *Going round.* The camera circles something, always on the side of the picture that faces Earth. Drag goes round (0.36 degrees a pixel, and it glides on), scroll goes closer by multiples, left alone it drifts. Anything inside the **ring** can be clicked. The ring darkens nothing but its own edge.
- *Flight.* The picture hangs upright while exploring and is the ground while flying. The camera sits behind and above Starship and glances toward the next ring, so there is always one to be seen. On screen: the time, a thin line of the way with what has been flown, a way out. No count, no names, no speed. A gap shows for a moment at each ring.
- *A lap.* One closed way in each picture, past what there is to see, through rings that are the ring of light standing in the place. The one to go for is lit, the next ones are thin and warm; a missed one goes amber and costs two seconds. Any ring is the start line. The end is Starship seen from beside and one time, as large as the screen allows, in the colour of its medal.
- *The other ship* is the same ship made of light, never solid, so it cannot be taken for yours: a guide the first time, then the next medal, your own best, or whoever sent the link.
- *A picture to keep* has the place's name, where it was flown and whose picture it was made from, on the picture itself.
- *Limits.* No insignia, no implied endorsement, and the credit on the choosing page, on every saved picture and behind the i.

**Found: what people found in the same pictures (since 2026-12-25).** `/found` is deep sky with other things to see, out of Skydex (`src/voyage/found.ts`, `scripts/found/`). The same screen and the same nothing on it: no laps, no money, no new furniture. One small line is added under the words, because it is somebody's work: who found it, who has checked it, and the way to the report.
- *Where it is.* Every find is at its measured place, to an arcsecond. Up close the picture inside the ring is the finder's own, flat and unstretched; outside it NASA's goes on.
- *What changes, changes.* Stars that were caught changing do it again, as light laid over the picture, at the pace that was measured: an hour to a second. While that is what is looked at, the picture steps back to a third or half of its light, and comes up again after. It is never recoloured.
- *The line* over a star's name is its own measurements, with a dot wherever there are few enough to count. Never drawn without the data. The bead on it and the star go together.
- *Say how sure it is.* May, perhaps, probably: a candidate is never told as a fact, and "No second check yet" stays until there is one. What is exaggerated or made up (how far the stars swing, where in its beat each begins) is behind the i.

**Catch (since 2026-12-25, of another catch game: "someone beat us to it. We need to take everything we can").** The booster coming home, on the front door's own pad (`src/ui/CatchGame.svelte` over Starship Evolution, which draws what `src/catch/flight.ts` and `ship.ts` fly). Every other flight is Starship herself, with nothing new to learn or to read: the same two hands, and *Hold to flip* where it said *Hold to burn*. She is seen from lower and closer, because lying flat and then the swing are the sight of it. Held to the same rule as deep sky: nothing on it. In flight, how high in one large number, how fast under it, a hairline of fuel; three marks for the boosters left. The rings of light are the only guide, and the amber one says *burn from here*. The words come where the number was: *Caught*, or what went wrong, as large as they fit, and one white button. Losing one has to be worth watching: slow at first, the camera backing off, and the wreck still there next time.

**The front door (since 2026-12-25)** is held to the same: the live pad, *Orbital Works* as large as it fits, a white pill to launch, a glass one with a round piece of a picture for deep space, three quiet links. No sentence and no boxes.

**Console.** Draggable windows float over a full-bleed globe. A floating blurred dock sits on desktop, and a floating mobile nav on phones reserves `--mobile-nav-footprint` (66px). `pointer: coarse` media queries enlarge touch targets.

**Rhythm.** The explorer mostly uses gaps of 4, 8, 12 and 18px, with 32px (16px on phones) to the viewport edge.

## Elevation & Depth

The interface is flat. Depth comes from the 3D stage behind it, and the chrome separates from the stage with hairlines, scrims and gradients rather than shadows. The sky is vignetted by three linear gradients (left, bottom and top). The rail sits on a black gradient (0.86 to 0.5). Label chips and captions sit on a 62% black scrim. The inspector is the only glass surface in the explorer (72% near-black with a 12px blur). The console's dock and mobile nav use a stronger glass (blur 16px, saturate 1.5) with a solid fallback where backdrop-filter is unsupported.

### Shadow Vocabulary
- **Live glow** (`box-shadow: 0 0 10px var(--live)`): the breathing mission-status dot.
- **Footprint glow** (`filter: drop-shadow(0 0 4px rgba(68, 255, 68, 0.55))`): the detector outlines over the star field.
- **CTA hover glow** (`box-shadow: 0 6px 24px -8px var(--live)`): the forward CTA on hover only.
- **Floating chrome** (`box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45)`): the console dock and mobile nav.
- **Tooltip** (`box-shadow: 0 4px 12px rgba(0,0,0,0.5)`): console info tips.

### Named Rules
**The Glow Is Green Rule.** The only coloured shadows are soft glows of the live colour on live elements. Nothing uses a hard or offset shadow.

## Shapes

The explorer is square. Buttons, chips, captions, panels and the CTA all have 0 radius, and the only round shapes are the 5px label pins and the 6px status dot. Borders are 1px hairlines. Tracks and leader lines are 1px, and the ladder's reading mark is a 2 × 9px green tick. Detector outlines are 1.25px non-scaling strokes. Hubble's footprint is a 1px ink stroke dashed 3/2.

The console is mostly square as well, with 2 to 3px chips and 1px outlines, but its floating chrome is rounded: dock buttons and pills at 9px and the dock bar at 14px. Icons in both registers are single-stroke SVGs on a 16px viewBox. The console uses a 1.5 stroke with round caps in most icons. The explorer uses 1.4 with square caps at 14px.

## Components

### Buttons
Outlined and quiet, with one filled forward action per view.
- **Shape:** square corners (0).
- **Forward CTA:** live green fill, black text, 600 weight at 13px, 0.01em tracking, 11px 16px 11px 18px padding, trailing arrow. It always sits at the head of the chapter rail and labels the next chapter by name ("Pull back"). On hover a soft green glow appears below and the arrow slides 3px right (0.25s, arrive easing). On phones it spans the full width with the arrow pushed to the end.
- **Ghost:** transparent, 1px hairline border, ink text at 12px, 7px 12px padding. On hover the border turns full ink (0.2s). When disabled, the text drops to ink-3. Used for "Trace it again", "Replay from launch", "Frame", "Isolate", "All parts".
- **Exit:** the ghost treatment at 9px 14px padding with a trailing arrow, top-right, reading "Enter the tracker" ("tracker" on phones). Hidden on the final chapter, where the CTA takes over the exit.
- **Rail arrow:** a 36px square (32px on phones) with a hairline border, and 0.3 opacity when disabled.
- **Console Button** (`src/ui/shared/Button.svelte`): transparent with a 1px `--border`, in xs/sm/md/lg sizes from 9 to 13px. Hover lifts the border to `--border-hover`, and the active state turns accent blue. The ghost variant is borderless ghost-grey text. The danger variant hovers to `--danger`.

### Chips
- **Provenance tag:** text only, with no fill or border. PUB is live green, DER is ink-2, EST is estimate amber. It has a help cursor and a full-meaning `title`.
- **Provenance meter:** a 3px, three-segment bar with 2px gaps, segment widths proportional to PUB / DER / EST counts, and an 11px ink-3 caption.

### Cards / Containers
- **Inspector panel:** glass panel with a 1px hairline border, 16px 18px 14px padding, and a 12px backdrop blur. It holds the title with a close icon, a 12.5px ink-2 blurb, the fact table, an optional conflict note, and Frame / Isolate ghost buttons. It enters with the arrive keyframe (0.5s).
- **Fact table:** 12px text. Row labels are left, 400, ink-3. Values are right-aligned tabular figures, followed by a 34px column for the tag. Rows are divided by a 6% ink rule.
- **Conflict note:** 12px ink-2 on a 7% amber wash, 8px 10px padding, led by "Unresolved." in 600 amber.
- **Console window:** `--modal-bg` with a 1px `--border`. The titlebar is 4px 8px on `--ui-bg` with a bottom border, and holds the uppercase 11px ghost title and 10px icon controls.

### Inputs / Fields
- **Explorer controls:** native range and checkbox inputs, with `accent-color` set to the live green. The slider is 130px wide next to a 12px label.
- **Focus:** a 1px live-green outline at 3px offset on every focusable element in the explorer.

### Navigation
- **Chapter rail:** a full-width bottom bar with a hairline top border on a black gradient. It holds the previous arrow, a centred ordered list of chapter names (12.5px ink-3, ink on hover or when current), and the CTA at its head. The current chapter carries a 1px live-green underline that grows from the left (scaleX, 0.5s arrive easing) and `aria-current="step"`. Arrow keys and PageUp/PageDown step through chapters.
- **Parts index:** two columns inside the chapter panel, below a hairline. Group headings are 11px/500 ink-3. Rows are 12.5px ink-2 with a transparent 1px left border. The selected row turns live green on both text and left border.
- **Story navigation:** three glass pills across the top (blur 20px, 46% black, 1px 9% white hairline, inner top highlight): the *Roman* wordmark (Instrument Serif italic, a live-green dot) that returns to the start; the three acts, each a numeral and a name over a 1.5px live-green bar that fills as the act is read, the current one seated on a 9% ink pill that fades and settles in (opacity and scale only); and *Live tracker* with an arrow that nudges right on hover. On phones only the current act keeps its name and the tracker button is an arrow.
- **Console dock:** a floating glass bar (18px radius, blur 22px, inner top highlight, deep soft shadow) of 34px icon buttons at 11px radius in labelled groups (Find, View, Explore, Track, Engineering, App) between gradient hairlines, led by a named *Roman* pill with a live dot. Hover lifts the icon 1px and adds an 8% text wash; after a beat a glass chip above names the tool and its shortcut (also the button's accessible name). The active button is seated in a 14% accent pill with a 3px accent dot beneath.

### 3D-Anchored Label (signature)
A 5px round pin on the part, a 1px leader at 50% opacity running to the nearest edge of the chip, and an 11px chip on the caption scrim with a hairline border. Inactive chips are ink-3 and lit chips are ink. Placement runs every frame across 18 candidate slots: right of the part first, then left, then alternating rows above and below. A label keeps its last clear slot so it does not jump around, and it is hidden rather than drawn under chrome or another label. The hover readout uses the same chip with a live-green border and an 80% scrim.

### Figure Forms
Each chapter's numbers take the form their point needs.
- **Hero:** one number at figure size with an optional superscript, followed by a 12px ink-2 label and its tag.
- **Ladder:** a shared temperature scale from 20 °C to −190 °C. Each row has a label, a 1px hairline track filled with an ink gradient to the value, a 2 × 9px live-green tick at the reading, a right-aligned tabular value, and a tag, with 10px ink-3 axis labels above.
- **Ledger:** in/out rows split by hairlines, with the 11px ink-3 direction word in a 3.2em column and the value at 20px/500 tabular, then label and tag.

### In-Figure Caption
An 11px ink-2 caption on the caption scrim, 3px 7px padding, positioned by measuring against the figure. A figure legend adds a 1px live-green rule on its left edge. Its first line is ink and its "synthetic" disclaimer line is ink-2. Captions arrive 0.6s after the figure.

### Motion
- **Easing:** `cubic-bezier(0.22, 1, 0.36, 1)` for every explorer entrance, fade and underline.
- **Arrive:** from opacity 0, translateY(14px) and blur(4px). 0.9s for chapter copy and captions, 0.5s for the inspector and parts index. It re-runs on each chapter change.
- **Trace:** detector outlines fade in 1.4s each, staggered 40ms after a 120ms lead.
- **Breathe:** the status dot pulses to 0.35 opacity over 2.6s, and the loading square over 1.2s.
- **Reduced motion:** `prefers-reduced-motion: reduce` removes the arrive, trace and breathe animations and the sky, underline and arrow transitions. In script, camera flights run at zero duration, autorotation is off, and deploy and light-path timings collapse. The console's dock also drops its transitions. In the Roman story the camera does not fly: it holds one shot per part of the way and cuts between them under a 0.2s fade to black, and the words fade without rising.
- **Realistic motion (Roman story):** deployments run smoothly, motor-driven, then settle as the latch catches with a damped bounce of about 3.5% of the travel over the last fifth. Light is hard and single-sourced (the Sun at L2) with soft shadows, ambient occlusion in close shots on wide screens, and crinkled, quilted foil on the blankets.
- **Recording:** `?record` exposes `window.__rec` (hold, frame, setTime, exit, ready): the story is stepped a frame at a time at a fixed time step, transitions are off, and CSS animations follow the recording's clock, so the story renders to video smoothly however slow each frame is.

## Do's and Don'ts

### Do:
- **Do** keep the ground pure black (#000) and set everything in Geist.
- **Do** use the theme's `--live` for anything active, measured, selected or published, and for nothing else.
- **Do** tag every hardware figure PUB, DER or EST inline, in the tag colours, with its meaning in `title`.
- **Do** draw structure with 1px hairlines (`hairline` in the explorer, `--border` in the console) and back floating text with the 62% caption scrim.
- **Do** give each explorer view exactly one filled live-green action, placed at the head of the chapter rail. Everything else is a ghost.
- **Do** place 3D labels clear of every piece of chrome and hide them when there is no clear slot.
- **Do** render hardware in its flight materials: silver-grey crinkled MLI, near-black cells on red-orange substrate, bare mirror coat.
- **Do** use `cubic-bezier(0.22, 1, 0.36, 1)` for entrances and honour `prefers-reduced-motion` in both CSS and camera script.
- **Do** keep icons as single-stroke 16px-viewBox SVGs in `currentColor`.

### Don't:
- **Don't** add a second typeface, or a system sans for display text.
- **Don't** use green, amber or accent blue decoratively. Each carries a meaning.
- **Don't** tint the observatory model with UI colours, and don't render its blankets gold. The flight hardware is silver.
- **Don't** nest content in filled cards. Windows, the inspector and the dock are the only containers. Don't use hard or offset shadows, or small uppercase labels above headings.
- **Don't** push provenance into footnotes or tooltips alone. The tag sits in the line.
- **Don't** use text glyphs rendered in a sans-serif as icons.
