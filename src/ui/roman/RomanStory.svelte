<script lang="ts">
  /**
   * The Roman story's page: a scroll over the 3D scene, in three acts — the
   * observatory, how it works, what it will see. Scrolling moves the camera
   * and everything on the model (roman-story.ts reads the position from
   * uiStore.romanStoryT), drives the science stage in Act III, and scrubs the
   * words: each heading rises line by line as its chapter arrives and lifts
   * away as it leaves, so scrolling back plays them in reverse. Dragging
   * sideways turns the camera a little, then lets it settle back. Past the
   * end, the page hands over to the tracker.
   *
   * The document itself scrolls, not a box inside it: a tall empty track is
   * added to <body> while the canvas and the UI stay fixed. That keeps the
   * platform's own scrolling — momentum, the keyboard (Space, Page Down,
   * arrows), a phone toolbar that slides away, a tap on the status bar to go
   * back to the top — and nothing here ever intercepts it.
   */
  import { uiStore } from '../../stores/ui.svelte';
  import { CHAPTERS, HOLD, STORY_LENGTH, ACTS, RomanStory, stageCover, type ChapterId } from '../../scene/roman-story';
  import { DEPLOYMENTS, LAUNCH } from '../../roman/chapters';
  import ScienceStage from './ScienceStage.svelte';

  let root = $state<HTMLDivElement | null>(null);
  const sections: Partial<Record<ChapterId, HTMLElement>> = {};
  let t = $state(0);
  let raw = 0;
  let raf = 0;
  /** One screen of scroll, in px: the large viewport, so a phone's sliding toolbar does not move the story. */
  let unit = 1;

  const motionQuery = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduce = $state(!!motionQuery?.matches);

  const v = $derived(uiStore.romanView);
  const km = (n: number) => Math.round(n).toLocaleString('en-US');
  const day = $derived(Math.max(0, Math.floor((Date.now() - LAUNCH) / 86_400_000)));
  const moonDate = $derived(v?.moonCrossing ? new Date(v.moonCrossing).toLocaleDateString('en-US', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : null);
  const chapter = $derived(RomanStory.chapter(t));

  const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
  const ease = (x: number) => { const k = clamp01(x); return 1 - Math.pow(1 - k, 3); };

  /**
   * A chapter's words at `t`: `pin` eases 0 → 1 as it arrives (over its first
   * third, at most 0.55 screens), `pout` 0 → 1 as it leaves (over its last
   * quarter, at most 0.4), and `a` is how visible it is. The hero is in from
   * the start.
   */
  function phase(id: ChapterId) {
    const [a, b] = CHAPTERS[id];
    // Short chapters arrive and leave faster, so each holds full for a while.
    const kin = Math.min(0.55, (b - a) * 0.34), kout = Math.min(0.4, (b - a) * 0.24);
    const pin = id === 'hero' ? 1 : ease((t - a + 0.05) / kin);
    const pout = id === 'end' ? 0 : ease((t - (b - kout - 0.02)) / kout);
    const alpha = id === 'hero' ? 1 - pout : Math.min(clamp01((t - a + 0.05) / (kin * 0.55)), 1 - pout);
    return { pin, pout, a: alpha };
  }
  const styleOf = (id: ChapterId) => {
    const p = phase(id);
    return `--pin: ${p.pin.toFixed(4)}; --pout: ${p.pout.toFixed(4)}; --a: ${p.a.toFixed(4)}; visibility: ${p.a > 0.002 ? 'visible' : 'hidden'}`;
  };

  /** How far through an act the reader is, for the navigation's bars. */
  const actFill = (from: number, to: number) => clamp01((t - from) / (to - from));
  const act = $derived(ACTS.reduce((i, x, k) => (t >= x.from - 0.001 ? k : i), 0));

  // The light, stop by stop, in the order it travels; which one it has
  // reached comes from the story, so the words match the 3D exactly.
  const STOPS: [string, string][] = [
    ['Aperture', 'Starlight comes in at the aperture, shaded by the visor.'],
    ['Primary mirror', 'The 2.4 m primary gathers it and sends it up to the secondary.'],
    ['Secondary mirror', 'The 581 mm secondary sends it back down the axis.'],
    ['Through the primary', 'Down a baffle through the primary’s centre.'],
    ['Fold mirror 1', 'Fold mirror 1, tipped and focused by actuators, turns it aside.'],
    ['Intermediate focus', 'Between the folds it comes to a first focus.'],
    ['Fold mirror 2', 'Fold mirror 2 turns it again.'],
    ['Tertiary mirror', 'The concave tertiary forms the image.'],
    ['Element wheel', 'It crosses one of the wheel’s slots: a filter, the grism or the prism.'],
    ['Focal plane', 'And lands on the detectors.'],
  ];
  const stop = $derived(STOPS[Math.max(0, Math.min(STOPS.length - 1, uiStore.romanStoryStop))]);
  const step = $derived(t < 4.8 ? 0 : t < 5.45 ? 1 : t < 5.9 ? 2 : 3);

  /**
   * The Wide Field Instrument's filters, their bands in microns (NASA's WFI
   * technical page): the strip in the camera chapter lights each in turn.
   */
  const FILTERS: { id: string; lo: number; hi: number; color: string }[] = [
    { id: 'F062', lo: 0.48, hi: 0.76, color: '#ff7a59' },
    { id: 'F087', lo: 0.76, hi: 0.977, color: '#ff5d7e' },
    { id: 'F106', lo: 0.927, hi: 1.192, color: '#e65aa9' },
    { id: 'F129', lo: 1.131, hi: 1.454, color: '#b768d6' },
    { id: 'F158', lo: 1.38, hi: 1.774, color: '#8d79f2' },
    { id: 'F184', lo: 1.683, hi: 2.0, color: '#6c93ff' },
    { id: 'F213', lo: 1.95, hi: 2.3, color: '#5ab3ff' },
    { id: 'F146', lo: 0.927, hi: 2.0, color: '#f2f1ec' },
  ];
  const WL = [0.4, 2.4];
  const wlx = (um: number) => ((um - WL[0]) / (WL[1] - WL[0])) * 100;
  const filterOn = $derived(Math.min(FILTERS.length - 1, Math.max(0, Math.floor(((t - 12.0) / 1.4) * FILTERS.length))));

  /** The ground stations NASA has confirmed receiving Roman's data. */
  const STATIONS = [
    { name: 'White Sands', where: 'New Mexico' },
    { name: 'New Norcia', where: 'Western Australia' },
    { name: 'Misasa', where: 'Japan' },
  ];

  /** Past the Earth chapters the story needs the model; say so while it is on its way, or if it failed. */
  const modelNote = $derived(t >= CHAPTERS.arrive[0] - 0.2 && t < CHAPTERS.end[1] && stageCover(t) < 0.5 ? uiStore.romanModel : 'ready');

  // Recording: the recorder's place applies at once, not on the next animation frame.
  $effect(() => {
    const d = uiStore.romanStoryDrive;
    if (d != null) t = d;
  });

  let endSince = 0;
  function tick(now: number, last: number) {
    const dt = Math.min(0.1, (now - last) / 1000);
    if (uiStore.romanStoryDrive != null) {
      // Recording: the recorder sets the place; nothing eases or hands over.
      t = uiStore.romanStoryDrive;
      raf = requestAnimationFrame((n) => tick(n, now));
      return;
    }
    // Eased, so a wheel's steps become one continuous move.
    t = reduce ? raw : t + (raw - t) * (1 - Math.exp(-7 * dt));
    uiStore.romanStoryT = t;
    // Hand over only once the reader has stayed at the end a moment: a
    // flick that runs past it does not throw them out mid-thought.
    if (raw >= STORY_LENGTH - 0.02) {
      endSince ||= now;
      if (now - endSince > 380 && t >= STORY_LENGTH - 0.12) { uiStore.onExitStory?.('end'); return; }
    } else endSince = 0;
    raf = requestAnimationFrame((n) => tick(n, now));
  }

  function measureUnit(probe: HTMLElement) {
    unit = probe.offsetHeight || window.innerHeight || 1;
  }

  /** Jump to a place in the story: the page scrolls there, and the story follows. */
  function go(to: number) {
    window.scrollTo({ top: (to + 0.06) * unit, behavior: reduce ? 'auto' : 'smooth' });
  }

  $effect(() => {
    if (!uiStore.romanStoryActive || !root) return;
    const html = document.documentElement;
    // Start where the app asked (the top, or the observatory from its label).
    // (Nothing here may read `t`: this effect would re-run on every frame.)
    const t0 = uiStore.romanStoryStart;

    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:100vh;height:100lvh;visibility:hidden;pointer-events:none';
    const track = document.createElement('div');
    track.className = 'roman-story-track';
    track.setAttribute('aria-hidden', 'true');
    track.style.height = `${(STORY_LENGTH + 1) * 100}vh`;
    track.style.height = `${(STORY_LENGTH + 1) * 100}lvh`;
    document.body.append(probe, track);
    measureUnit(probe);
    html.classList.add('roman-story-on');
    const restore = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    window.scrollTo(0, t0 * unit);
    raw = t0; t = t0;
    uiStore.romanStoryT = t0;

    // The browser's own bar goes black with the page.
    const meta = document.querySelector('meta[name="theme-color"]');
    const themeColor = meta?.getAttribute('content') ?? null;
    meta?.setAttribute('content', '#000000');

    const onScroll = () => { raw = window.scrollY / unit; };
    // A turned phone changes the screen: keep the reader where they were.
    const onResize = () => {
      const was = raw;
      measureUnit(probe);
      window.scrollTo(0, was * unit);
      raw = was;
      measureAvoid();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') uiStore.onExitStory?.('skip'); };
    // A story opened over the tracker takes a step in the history, so Back returns there.
    const pushed = !uiStore.romanStoryOwnPage;
    uiStore.romanStoryOwnPage = false;
    let popped = false;
    if (pushed) history.pushState({ romanStory: true }, '');
    const onPop = () => { popped = true; uiStore.onExitStory?.('skip'); };
    const onMotion = () => { reduce = !!motionQuery?.matches; };

    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onResize);
    addEventListener('keydown', key);
    addEventListener('popstate', onPop);
    motionQuery?.addEventListener('change', onMotion);
    const start = performance.now();
    raf = requestAnimationFrame((n) => tick(n, start));
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('scroll', onScroll);
      removeEventListener('resize', onResize);
      removeEventListener('keydown', key);
      removeEventListener('popstate', onPop);
      motionQuery?.removeEventListener('change', onMotion);
      window.scrollTo(0, 0);
      track.remove();
      probe.remove();
      html.classList.remove('roman-story-on');
      history.scrollRestoration = restore;
      if (themeColor != null) meta?.setAttribute('content', themeColor);
      uiStore.romanStoryAvoid = null;
      uiStore.romanStoryCamT = null;
      if (pushed && !popped && history.state?.romanStory) history.back();
      // The story was this page's own and has been left for the tracker: a reload stays there.
      const at = new URL(location.href);
      if (!pushed && !popped && at.searchParams.has('story')) {
        if (at.pathname === '/') at.searchParams.set('story', '0'); else at.searchParams.delete('story');
        history.replaceState(history.state, '', at.pathname + at.search + at.hash);
      }
    };
  });

  // The words' box and the navigation, so names on the model keep out of
  // them. Measured when the chapter changes (and on resize), not every frame.
  let navEl = $state<HTMLElement | null>(null);
  function measureAvoid() {
    const el = sections[chapter];
    if (!el || !uiStore.romanStoryActive) { uiStore.romanStoryAvoid = null; return; }
    const pad = (r: DOMRect, x: number, y: number) => ({ x0: r.left - x, y0: r.top - y, x1: r.right + x, y1: r.bottom + y });
    uiStore.romanStoryAvoid = [pad(el.getBoundingClientRect(), 12, 16), ...(navEl ? [pad(navEl.getBoundingClientRect(), 8, 8)] : [])];
  }
  $effect(() => {
    void chapter;
    if (!uiStore.romanStoryActive) return;
    const id = requestAnimationFrame(measureAvoid);
    return () => cancelAnimationFrame(id);
  });

  // Reduced motion: the camera cuts from one chapter's shot to the next,
  // under a brief fade to black, instead of flying.
  let veil = $state(false);
  let shown: ChapterId | null = null;
  $effect(() => {
    const id = chapter;
    if (!uiStore.romanStoryActive) { shown = null; return; }
    if (!reduce) { uiStore.romanStoryCamT = null; shown = id; return; }
    if (shown === null) { shown = id; uiStore.romanStoryCamT = HOLD[id]; return; }
    if (id === shown) return;
    veil = true;
    const cut = setTimeout(() => { shown = id; uiStore.romanStoryCamT = HOLD[id]; veil = false; }, 200);
    return () => clearTimeout(cut);
  });

  // Drag to look around: horizontal and vertical on a mouse, sideways on
  // touch (vertical touch is the page's own scroll).
  let drag: { x: number; y: number; id: number; touch: boolean } | null = null;
  function down(e: PointerEvent) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, a')) return;
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType !== 'mouse' };
    uiStore.onStoryDrag?.(0, 0, true);
  }
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = drag.touch ? 0 : e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    uiStore.onStoryDrag?.(dx, dy, true);
  }
  function up(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    uiStore.onStoryDrag?.(0, 0, false);
  }
</script>

{#snippet lines(parts: string[])}
  {#each parts as line, i (i)}<span class="line" style="--i: {i}"><span>{@html line}</span></span>{/each}
{/snippet}

{#if uiStore.romanStoryActive}
  <div
    class="roman-story"
    class:reduce
    bind:this={root}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    role="region"
    aria-label="Nancy Grace Roman Space Telescope, a scrolling story"
  >
    <ScienceStage />
    <div class="scrim" aria-hidden="true"></div>
    <div class="scrim deep" style="opacity: {stageCover(t)}" aria-hidden="true"></div>

    <div class="words">
      <section class="ch hero" bind:this={sections.hero} style={styleOf('hero')}>
        <p class="eyebrow">NASA <i></i> Launched 30 August 2026</p>
        <h1>{@render lines(['Nancy Grace Roman', '<em>Space Telescope</em>'])}</h1>
        {#if v?.distKm != null}
          <p class="body">Day {day}. It is <b>{km(v.distKm)} km</b> from Earth, in orbit around L2.</p>
        {:else}
          <p class="body">Day {day}, in orbit around L2.</p>
        {/if}
        <p class="cue"><i></i>Scroll to follow it</p>
      </section>

      <section class="ch" bind:this={sections.out} style={styleOf('out')}>
        <p class="eyebrow"><span>I</span> The way out</p>
        <h2>{@render lines([`${day} days <em>out</em>`])}</h2>
        <p class="body">{#if moonDate}It passed the Moon’s distance on {moonDate}.{' '}{/if}On 11 December it settled into orbit around Sun–Earth L2, about 1.5 million km from Earth, where JWST and Euclid already circle.</p>
      </section>

      <section class="ch" bind:this={sections.arrive} style={styleOf('arrive')}>
        <p class="eyebrow"><span>I</span> The observatory</p>
        <h2>{@render lines(['Hubble’s mirror,', '<em>a far wider eye</em>'])}</h2>
        <p class="body">A 2.4 m mirror, the size of Hubble’s, feeding a camera that takes in 200 times as much sky at once as Hubble’s infrared camera.</p>
      </section>

      <section class="ch" bind:this={sections.unfold} style={styleOf('unfold')}>
        <p class="eyebrow"><span>I</span> Unfolding</p>
        <h2>{@render lines(['Folded', '<em>for launch</em>'])}</h2>
        <p class="body">It rode a Falcon Heavy folded up, and opened in space in three moves.</p>
        <ol class="steps body">
          {#each DEPLOYMENTS as d, i (d.key)}
            <li class:on={i === step} class:done={i < step} aria-current={i === step ? 'step' : undefined}><span>{d.when}</span><em>{d.what}</em></li>
          {/each}
        </ol>
      </section>

      <section class="ch" bind:this={sections.sun} style={styleOf('sun')}>
        <p class="eyebrow"><span>I</span> Power and shade</p>
        <h2>{@render lines(['One side', '<em>to the Sun</em>'])}</h2>
        <p class="body">Six solar panels make about 4 kW and double as its sun shield. Behind them the telescope stays in shade, and cold.</p>
      </section>

      <section class="ch" bind:this={sections.apart} style={styleOf('apart')}>
        <p class="eyebrow"><span>I</span> Every part</p>
        <h2>{@render lines(['Taken', '<em>apart</em>'])}</h2>
        <p class="body">The telescope, its two instruments, and the spacecraft that carries them: 12.7 metres end to end, and 8,000 kg at launch.</p>
      </section>

      <section class="ch" bind:this={sections.light} style={styleOf('light')}>
        <p class="eyebrow"><span>II</span> How it works</p>
        <h2>{@render lines(['Follow', '<em>the light</em>'])}</h2>
        <p class="now body"><b>{stop[0]}</b>{stop[1]}</p>
        <div class="ticks body" aria-hidden="true">
          {#each STOPS as s, i (s[0])}<i class:done={i <= uiStore.romanStoryStop && t >= 9.55}></i>{/each}
        </div>
      </section>

      <section class="ch" bind:this={sections.image} style={styleOf('image')}>
        <p class="eyebrow"><span>II</span> The camera</p>
        <h2>{@render lines(['300 million', '<em>pixels</em>'])}</h2>
        <p class="body">Eighteen detectors, 4,096 pixels square, at −183 °C. Ahead of them a wheel turns eight filters, a grism or a prism into the beam, from visible red to 2.3 microns in the infrared.</p>
        <div class="spectrum body" aria-label="Filter bands from 0.48 to 2.3 microns">
          <div class="bands">
            {#each FILTERS as f, i (f.id)}
              <span class="band" class:on={i === filterOn} class:wide={f.id === 'F146'} style="left: {wlx(f.lo)}%; width: {wlx(f.hi) - wlx(f.lo)}%; --c: {f.color}; top: {f.id === 'F146' ? 36 : 6 + (i % 2) * 14}px"><b>{f.id}</b></span>
            {/each}
          </div>
          <div class="axis"><span style="left: 0%">0.4 µm</span><span class="vis" style="left: {wlx(0.75)}%">visible | infrared</span><span style="left: 100%">2.4 µm</span></div>
        </div>
        <p class="fine body">The picture on the chips is simulated: science begins after commissioning.</p>
      </section>

      <section class="ch" bind:this={sections.corona} style={styleOf('corona')}>
        <p class="eyebrow"><span>II</span> The coronagraph</p>
        <h2>{@render lines(['Blotting out', '<em>a star</em>'])}</h2>
        <p class="body">A technology demonstration. Two deformable mirrors, 48 × 48 actuators each, reshape the starlight to dig a dark hole beside a star, where a planet ten million times fainter can show. It saw first light on 22 September.</p>
        <p class="fine body">Illustrating the instrument’s requirement: 10<sup>−7</sup> contrast, 6–9 λ/D from the star, at 575 nm.</p>
      </section>

      <section class="ch" bind:this={sections.home} style={styleOf('home')}>
        <p class="eyebrow"><span>II</span> Sending it home</p>
        <h2>{@render lines(['1.4 terabytes', '<em>a day</em>'])}</h2>
        <p class="body">The 1.7 m dish sends up to 500 Mb/s over Ka-band, the most data of any NASA astrophysics mission, to three stations.</p>
        <ul class="stations body">
          {#each STATIONS as s (s.name)}
            <li class:on={v?.station?.includes(s.name)}><b>{s.name}</b><span>{s.where}</span>{#if v?.station?.includes(s.name)}<em>in view now</em>{/if}</li>
          {/each}
        </ul>
      </section>

      <section class="ch" bind:this={sections.first} style={styleOf('first')}>
        <p class="eyebrow"><span>III</span> What it will see</p>
        <h2>{@render lines(['First', '<em>photons</em>'])}</h2>
        <p class="body">The very first starlight to reach the Wide Field Instrument, this September. The stars are rings because the optics are not yet in focus: this frame is where the team starts aligning them.</p>
        <p class="fine body">NASA Goddard / Tyler Desjardins (STScI)</p>
      </section>

      <section class="ch" bind:this={sections.fov} style={styleOf('fov')}>
        <p class="eyebrow"><span>III</span> Andromeda</p>
        <h2>{@render lines(['Two hundred', '<em>Hubbles</em>'])}</h2>
        <p class="body">One Roman pointing covers as much sky as 218 frames from Hubble’s infrared camera. Hubble’s map of Andromeda took 411 pointings, from 2010 to 2013; Roman could survey the galaxy nearly 1,500 times faster.</p>
        <p class="fine body">Simulated Roman pointing: NASA, STScI, B. F. Williams (University of Washington)</p>
      </section>

      <section class="ch" bind:this={sections.bulge} style={styleOf('bulge')}>
        <p class="eyebrow"><span>III</span> The heart of the Milky Way</p>
        <h2>{@render lines(['Hundreds of millions', '<em>of stars</em>'])}</h2>
        <p class="body">Toward the galaxy’s centre, Roman will photograph 1.7 square degrees every 12.1 minutes, for six seasons of about 72 days.</p>
        <p class="fine body">Simulated field, one detector: Matthew Penny (LSU)</p>
      </section>

      <section class="ch" bind:this={sections.lens} style={styleOf('lens')}>
        <p class="eyebrow"><span>III</span> Planets in the dark</p>
        <h2>{@render lines(['A star', '<em>that brightens</em>'])}</h2>
        <p class="body">When one star drifts in front of another, its gravity bends the farther star’s light and brightens it for weeks. A planet adds a blip of hours to a day. Roman should find over a thousand planets this way, down to the mass of Mars, and some 100,000 more as they cross their stars.</p>
        <p class="fine body">Drawn from the lens equation, for a Jupiter-mass planet around a Sun-like star. The real ring is about a thousandth of an arcsecond across: Roman sees only the brightening.</p>
      </section>

      <section class="ch" bind:this={sections.web} style={styleOf('web')}>
        <p class="eyebrow"><span>III</span> The dark universe</p>
        <h2>{@render lines(['A billion', '<em>galaxies</em>'])}</h2>
        <p class="body">Over 5,000 square degrees, Roman will measure the shapes of some 600 million galaxies and the distances to 19 million, and catch about 14,000 type Ia supernovae: a map of how dark energy has stretched the universe.</p>
        <p class="fine body">The web drawn here is generated, not observed.</p>
      </section>

      <section class="ch" bind:this={sections.deep} style={styleOf('deep')}>
        <p class="eyebrow"><span>III</span> Deep field</p>
        <h2>{@render lines(['Three hundred', '<em>deep fields</em>'])}</h2>
        <p class="body">A simulated Roman deep field: more than 10 million galaxies, over 300 times the area of the Hubble Ultra Deep Field, which took Hubble hundreds of hours.</p>
        <p class="fine body">Simulation: N. Drakos et al. (UC Santa Cruz)</p>
      </section>

      <section class="ch" bind:this={sections.end} style={styleOf('end')}>
        <p class="eyebrow"><span>Day {day}</span> Now</p>
        {#if v?.distKm != null}
          <h2>{@render lines([`${km(v.distKm)} km`, '<em>from home</em>'])}</h2>
        {:else}
          <h2>{@render lines(['In orbit', '<em>around L2</em>'])}</h2>
        {/if}
        <p class="body">On 7 December NASA released its first seven pictures. You can go inside them, or keep scrolling for the live tracker.</p>
        <button type="button" class="into body" onclick={() => uiStore.openVoyage()}>Go inside the pictures<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.500 8H13M8.700 3.700 13 8l-4.300 4.300" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
        <p class="fine body">Drawn about 60,000 times life size. Positions from JPL Horizons.</p>
      </section>
    </div>

    {#if modelNote !== 'ready'}
      <div class="model-note" role="status">
        {#if modelNote === 'loading'}
          <i class="breathe" aria-hidden="true"></i>Bringing the observatory in
        {:else}
          <span>The observatory’s 3D model didn’t load.</span>
          <button type="button" onclick={() => uiStore.onRetryRomanModel?.()}>Try again</button>
        {/if}
      </div>
    {/if}

    <nav class="nav" bind:this={navEl} aria-label="The story’s three acts">
      <button type="button" class="mark" onclick={() => go(0)} aria-label="Back to the start">
        <i aria-hidden="true"></i><span>Roman</span>
      </button>
      <div class="acts">
        {#each ACTS as a, i (a.id)}
          <button type="button" class="act" class:on={i === act} aria-current={i === act ? 'step' : undefined} onclick={() => go(a.from)}>
            <span class="n">{['I', 'II', 'III'][i]}</span><span class="lbl">{a.label}</span>
            <i class="bar" aria-hidden="true"><b style="transform: scaleX({actFill(a.from, a.to)})"></b></i>
          </button>
        {/each}
      </div>
      <button type="button" class="skip" aria-label="Live tracker" onclick={() => uiStore.onExitStory?.('skip')}>
        <span>Live tracker</span>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg>
      </button>
    </nav>
    <div class="veil" class:on={veil} aria-hidden="true"></div>
  </div>
{/if}

<style>
  .roman-story {
    --ink: #f2f1ec;
    --ink-2: rgba(242, 241, 236, 0.74);
    --ink-3: rgba(242, 241, 236, 0.5);
    --serif: 'Instrument Serif', 'Iowan Old Style', Georgia, serif;
    --sans: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
    --mono: 'Overpass Mono', ui-monospace, monospace;
    --gutter: clamp(22px, 5.5vw, 104px);
    --safe-t: env(safe-area-inset-top, 0px);
    --safe-r: env(safe-area-inset-right, 0px);
    --safe-b: env(safe-area-inset-bottom, 0px);
    --safe-l: env(safe-area-inset-left, 0px);
    --glass: rgba(14, 15, 18, 0.46);
    --hair: rgba(255, 255, 255, 0.09);
    position: fixed; inset: 0; z-index: 50;
    touch-action: pan-y;
    font-family: var(--sans); color: var(--ink);
    cursor: grab;
    -webkit-tap-highlight-color: transparent;
    -webkit-font-smoothing: antialiased;
  }
  .roman-story:active { cursor: grabbing; }
  .roman-story ::selection { background: rgba(68, 255, 68, 0.28); color: var(--ink); }

  /* A wash from the words' side, so they read over anything behind them. */
  .scrim {
    position: fixed; inset: 0; pointer-events: none;
    background: linear-gradient(90deg, rgba(0, 0, 0, 0.72) 0%, rgba(0, 0, 0, 0.38) 30%, rgba(0, 0, 0, 0) 52%);
  }
  /* Over the science stage's pictures the words need a darker field. */
  .scrim.deep { background: linear-gradient(90deg, rgba(0, 0, 0, 0.86) 0%, rgba(0, 0, 0, 0.7) 30%, rgba(0, 0, 0, 0.25) 46%, rgba(0, 0, 0, 0) 58%); }

  .words { position: fixed; inset: 0; pointer-events: none; }
  .ch {
    position: absolute; left: calc(var(--gutter) + var(--safe-l)); top: 50%; transform: translateY(-46%);
    width: min(520px, 40vw);
    text-shadow: 0 1px 24px rgba(0, 0, 0, 0.75);
  }
  .hero { width: min(920px, 60vw); }

  /* Eyebrow: the act's numeral and the chapter, in mono, opening out as it arrives. */
  .eyebrow {
    display: flex; align-items: center; gap: 12px; margin: 0 0 22px;
    font: 500 11.5px/1 var(--mono); text-transform: uppercase; color: var(--ink-2);
    letter-spacing: calc(0.2em + (1 - var(--pin)) * 0.25em);
    opacity: calc(var(--pin) * (1 - var(--pout)));
  }
  .eyebrow span { display: inline-flex; align-items: center; color: var(--live, #44ff44); letter-spacing: 0.12em; }
  .eyebrow span::after { content: ''; display: inline-block; width: 28px; height: 1px; margin-left: 12px; background: rgba(242, 241, 236, 0.28); transform-origin: left; transform: scaleX(var(--pin)); }
  .eyebrow i { width: 4px; height: 4px; border-radius: 50%; background: var(--live, #44ff44); box-shadow: 0 0 10px var(--live, #44ff44); }

  h1, h2 { margin: 0 0 22px; font-family: var(--serif); font-weight: 400; color: var(--ink); text-wrap: balance; }
  h1 { font-size: clamp(54px, 6.1vw, 112px); line-height: 0.92; letter-spacing: -0.022em; }
  h2 { font-size: clamp(46px, 5.4vw, 88px); line-height: 0.94; letter-spacing: -0.018em; }
  h1 :global(em), h2 :global(em) { font-style: italic; color: rgba(242, 241, 236, 0.9); }

  /* Each line rises out of its own mask, one after another, and lifts away on the way out. */
  .line { display: block; overflow: hidden; padding: 0.04em 0 0.1em; margin: -0.04em 0 -0.1em; }
  .line > span {
    display: inline-block; will-change: transform;
    transform: translate3d(0, calc((1 - clamp(0, var(--pin) * 1.7 - var(--i) * 0.22, 1)) * 112% - var(--pout) * 40%), 0);
    opacity: calc(clamp(0, var(--pin) * 2 - var(--i) * 0.22, 1) * (1 - var(--pout)));
  }

  .body {
    opacity: calc(clamp(0, var(--pin) * 1.6 - 0.45, 1) * (1 - var(--pout)));
    transform: translate3d(0, calc((1 - clamp(0, var(--pin) * 1.6 - 0.45, 1)) * 22px - var(--pout) * 26px), 0);
  }
  p.body { margin: 0 0 14px; max-width: 36ch; font-size: 17px; line-height: 1.6; font-weight: 400; color: var(--ink-2); text-wrap: pretty; }
  p.body b { color: var(--ink); font-weight: 500; font-variant-numeric: tabular-nums; }
  .into { display: inline-flex; align-items: center; gap: 14px; min-height: 48px; margin: 6px 0 4px; padding: 0 20px; border: 0; background: var(--live, #44ff44); color: #000; font: 600 16px/1.2 var(--sans); cursor: pointer; pointer-events: auto; }
  .into svg { width: 17px; height: 17px; }
  .into:focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; }
  .fine.body { font: 400 11px/1.55 var(--mono); color: var(--ink-3); letter-spacing: 0.01em; max-width: 46ch; margin-top: 18px; }
  .cue { margin-top: 34px; display: flex; align-items: center; gap: 12px; font: 500 11px/1 var(--mono); text-transform: uppercase; letter-spacing: 0.2em; color: var(--ink-3); }
  .cue i { width: 1px; height: 34px; background: linear-gradient(var(--live, #44ff44), transparent); animation: cue 2.4s cubic-bezier(0.65, 0, 0.35, 1) infinite; }
  @keyframes cue { 0% { transform: scaleY(0); transform-origin: top; } 50% { transform: scaleY(1); transform-origin: top; } 51% { transform-origin: bottom; } 100% { transform: scaleY(0); transform-origin: bottom; } }
  /* The opening: the title rises in on arrival, before any scroll. */
  .hero .line > span { animation: rise 1.4s cubic-bezier(0.16, 1, 0.3, 1) both; animation-delay: calc(0.25s + var(--i) * 0.12s); }
  .hero .eyebrow, .hero .body, .hero .cue { animation: fade 1.2s cubic-bezier(0.16, 1, 0.3, 1) both; animation-delay: 0.6s; }
  @keyframes rise { from { transform: translate3d(0, 112%, 0); } }
  @keyframes fade { from { opacity: 0; transform: translate3d(0, 14px, 0); } }

  .steps { list-style: none; margin: 20px 0 0; padding: 0; display: grid; gap: 12px; }
  .steps li { font-size: 14px; line-height: 1.5; color: var(--ink-3); padding-left: 16px; border-left: 1px solid rgba(242, 241, 236, 0.14); transition: color 0.35s, border-color 0.35s; }
  .steps li span { display: block; font: 500 11px/1.6 var(--mono); letter-spacing: 0.06em; color: inherit; font-variant-numeric: tabular-nums; }
  .steps li em { font-style: normal; }
  .steps li.done { color: var(--ink-2); }
  .steps li.on { color: var(--ink); border-left-color: var(--live, #44ff44); }
  .steps li.on span { color: var(--live, #44ff44); }

  .now { min-height: 5.2em; }
  .now b { display: block; color: var(--live, #44ff44); font: 500 12px/1.4 var(--mono); text-transform: uppercase; letter-spacing: 0.16em; margin-bottom: 8px; }
  .ticks { display: flex; gap: 5px; margin-top: 4px; }
  .ticks i { width: 20px; height: 2px; border-radius: 1px; background: rgba(242, 241, 236, 0.16); transition: background 0.25s; }
  .ticks i.done { background: var(--live, #44ff44); box-shadow: 0 0 8px rgba(68, 255, 68, 0.5); }

  /* The camera's filters across the spectrum, the one in the beam lit. */
  .spectrum { position: relative; margin: 22px 0 6px; max-width: 420px; }
  .bands { position: relative; height: 52px; }
  .band { position: absolute; height: 10px; border-radius: 2px; background: color-mix(in srgb, var(--c) 18%, transparent); border: 1px solid color-mix(in srgb, var(--c) 45%, transparent); transition: background 0.3s, box-shadow 0.3s, border-color 0.3s; }
  .band b { position: absolute; left: 0; top: -13px; font: 500 9px/1 var(--mono); letter-spacing: 0.04em; color: var(--ink-3); white-space: nowrap; transition: color 0.3s; }
  .band.wide { height: 5px; }
  .band.wide b { top: 8px; }
  .band.on { background: var(--c); border-color: var(--c); box-shadow: 0 0 18px color-mix(in srgb, var(--c) 70%, transparent); }
  .band.on b { color: var(--ink); }
  .axis { position: relative; height: 16px; border-top: 1px solid rgba(242, 241, 236, 0.18); font: 400 9.5px/1 var(--mono); color: var(--ink-3); }
  .axis span { position: absolute; top: 6px; transform: translateX(-50%); white-space: nowrap; }
  .axis span:first-child { transform: none; }
  .axis span:last-child { transform: translateX(-100%); }
  .axis .vis { color: rgba(242, 241, 236, 0.42); }

  .stations { list-style: none; margin: 18px 0 0; padding: 0; display: grid; gap: 6px; }
  .stations li { display: flex; align-items: baseline; gap: 10px; font-size: 14px; color: var(--ink-3); padding: 8px 12px; border-radius: 10px; border: 1px solid transparent; }
  .stations li b { font-weight: 500; color: var(--ink-2); min-width: 7.5em; }
  .stations li span { font-size: 13px; }
  .stations li em { margin-left: auto; font: 500 10px/1 var(--mono); text-transform: uppercase; letter-spacing: 0.14em; color: var(--live, #44ff44); font-style: normal; }
  .stations li.on { background: rgba(68, 255, 68, 0.06); border-color: rgba(68, 255, 68, 0.22); }
  .stations li.on b { color: var(--ink); }

  /* ---------------------------------------------------------- the navigation */
  .nav {
    position: fixed; z-index: 3; top: calc(16px + var(--safe-t)); left: calc(18px + var(--safe-l)); right: calc(18px + var(--safe-r));
    display: flex; align-items: center; justify-content: space-between; gap: 12px; pointer-events: none;
    animation: nav-in 1s cubic-bezier(0.16, 1, 0.3, 1) both 0.9s;
  }
  @keyframes nav-in { from { opacity: 0; transform: translate3d(0, -10px, 0); } }
  .nav > * { pointer-events: auto; }
  .mark, .acts, .skip {
    background: var(--glass); border: 1px solid var(--hair); border-radius: 999px;
    -webkit-backdrop-filter: blur(20px) saturate(150%); backdrop-filter: blur(20px) saturate(150%);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 12px 36px rgba(0, 0, 0, 0.35);
  }
  .mark {
    display: flex; align-items: center; gap: 9px; height: 44px; padding: 0 18px 0 15px; cursor: pointer;
    font: italic 400 22px/1 var(--serif); color: var(--ink); letter-spacing: -0.01em;
  }
  .mark i { width: 7px; height: 7px; border-radius: 50%; background: var(--live, #44ff44); box-shadow: 0 0 12px var(--live, #44ff44); }
  .acts { position: relative; z-index: 0; display: flex; align-items: stretch; padding: 4px; gap: 2px; }
  .act {
    position: relative; display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 16px 0 14px; border: 0; border-radius: 999px;
    background: none; cursor: pointer; color: var(--ink-3); font: 500 13px/1 var(--sans); letter-spacing: -0.005em; white-space: nowrap;
    transition: color 0.3s;
  }
  /* The act under way is seated on a soft pill, which fades between acts. */
  .act::before {
    content: ''; position: absolute; inset: 0; border-radius: inherit; z-index: -1;
    background: rgba(242, 241, 236, 0.09); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
    opacity: 0; transform: scale(0.94); transition: opacity 0.4s cubic-bezier(0.16, 1, 0.3, 1), transform 0.4s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .act.on::before { opacity: 1; transform: none; }
  .act .n { font: 500 10px/1 var(--mono); letter-spacing: 0.08em; color: rgba(242, 241, 236, 0.38); transition: color 0.3s; }
  .act:hover { color: var(--ink-2); }
  .act.on { color: var(--ink); }
  .act.on .n { color: var(--live, #44ff44); }
  .act .bar { position: absolute; left: 16px; right: 16px; bottom: 5px; height: 1.5px; border-radius: 1px; background: rgba(242, 241, 236, 0.1); overflow: hidden; }
  .act .bar b { position: absolute; inset: 0; background: var(--live, #44ff44); transform-origin: left; opacity: 0.85; }
  .act:focus-visible, .mark:focus-visible, .skip:focus-visible { outline: 1.5px solid var(--live, #44ff44); outline-offset: 2px; }
  .skip {
    display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 16px 0 18px; cursor: pointer;
    font: 500 13px/1 var(--sans); color: var(--ink-2); transition: color 0.25s, border-color 0.25s, background 0.25s;
  }
  .skip svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1); }
  .skip:hover { color: var(--ink); border-color: rgba(68, 255, 68, 0.4); background: rgba(20, 24, 20, 0.6); }
  .skip:hover svg { transform: translateX(3px); }

  .model-note {
    position: fixed; left: 62%; top: 46%; transform: translate(-50%, -50%);
    display: flex; flex-direction: column; align-items: center; gap: 10px;
    font: 500 11px/1 var(--mono); letter-spacing: 0.1em; text-transform: uppercase; color: var(--ink-2); text-align: center; white-space: nowrap;
  }
  .model-note .breathe { width: 5px; height: 5px; border-radius: 50%; background: var(--live, #44ff44); animation: breathe 1.2s ease-in-out infinite alternate; }
  @keyframes breathe { from { opacity: 1; } to { opacity: 0.25; } }
  .model-note button {
    min-height: 44px; padding: 0 18px; font: inherit; color: var(--ink);
    background: var(--glass); border: 1px solid var(--hair); border-radius: 999px; cursor: pointer;
  }
  .model-note button:hover, .model-note button:active { border-color: var(--live, #44ff44); }

  .veil { position: fixed; inset: 0; background: #000; opacity: 0; pointer-events: none; transition: opacity 0.2s linear; }
  .veil.on { opacity: 1; }

  /* While the story plays the document scrolls: the canvas and the UI stay
     put over a tall empty track, and the tracker steps aside. */
  :global(html.roman-story-on) {
    height: auto; overflow-x: hidden; overflow-y: auto; touch-action: pan-y;
    overscroll-behavior-y: none; scrollbar-width: none;
  }
  :global(html.roman-story-on::-webkit-scrollbar) { display: none; }
  :global(html.roman-story-on body) { height: auto; overflow: visible; touch-action: pan-y; }
  :global(html.roman-story-on body > canvas), :global(html.roman-story-on #svelte-ui) { position: fixed; top: 0; left: 0; }
  /* Their own layers: scrolling the page moves only the empty track, so the
     scene and the words are never repainted (or shown half-painted) by it. */
  :global(html.roman-story-on #svelte-ui) { width: 100%; height: 100%; will-change: transform; }
  :global(html.roman-story-on body > canvas) { will-change: transform; }
  :global(.roman-story-track) { width: 1px; pointer-events: none; }
  :global(html.roman-story-on #ui-overlay > *:not(.roman-story)) { visibility: hidden !important; }

  /* Names on the model (drawn by roman-orbit.ts). */
  :global(.roman-tag) {
    position: absolute; left: 0; top: 0; white-space: nowrap; pointer-events: none;
    font: 500 11px/18px 'Overpass Mono', ui-monospace, monospace; color: rgba(242, 241, 236, 0.92);
    letter-spacing: 0.04em; text-transform: uppercase; text-shadow: 0 1px 10px rgba(0, 0, 0, 0.95), 0 0 2px #000;
    transition: opacity 0.15s linear;
  }
  :global(.roman-tag.strong) { color: var(--live, #44ff44); }
  :global(.roman-tag-dot) {
    position: absolute; left: 0; top: 0; width: 5px; height: 5px; border-radius: 50%; pointer-events: none;
    background: #f2f1ec; box-shadow: 0 0 0 3px rgba(242, 241, 236, 0.14), 0 0 8px rgba(0, 0, 0, 0.8);
  }

  /* Phones, portrait: the scene takes the top of the screen (the app frames
     it there) and the words sit below it, over a scrim, clear of the home bar. */
  @media (max-width: 760px) and (orientation: portrait) {
    .scrim, .scrim.deep { background: linear-gradient(to top, rgba(0, 0, 0, 0.94) 0%, rgba(0, 0, 0, 0.78) 30%, rgba(0, 0, 0, 0.35) 48%, rgba(0, 0, 0, 0) 60%); }
    .ch {
      top: auto; bottom: calc(26px + var(--safe-b)); transform: none;
      left: calc(22px + var(--safe-l)); width: calc(100vw - 44px - var(--safe-l) - var(--safe-r));
    }
    .hero { bottom: calc(9svh + var(--safe-b)); width: calc(100vw - 44px); }
    h1 { font-size: clamp(46px, 13vw, 60px); margin-bottom: 16px; }
    h2 { font-size: clamp(40px, 11.5vw, 52px); margin-bottom: 14px; }
    .eyebrow { margin-bottom: 14px; }
    p.body { font-size: 15.5px; line-height: 1.55; margin-bottom: 10px; }
    .fine.body { margin-top: 10px; font-size: 10px; }
    .nav { top: calc(10px + var(--safe-t)); left: calc(10px + var(--safe-l)); right: calc(10px + var(--safe-r)); gap: 6px; }
    .mark { height: 40px; padding: 0 12px 0 11px; font-size: 19px; gap: 7px; }
    .acts { padding: 3px; }
    .act { height: 34px; padding: 0 11px; gap: 6px; font-size: 12.5px; }
    .act:not(.on) .lbl { display: none; }
    .act .bar { left: 10px; right: 10px; bottom: 4px; }
    .skip { height: 40px; width: 40px; padding: 0; justify-content: center; }
    .skip span { display: none; }
    .stations li { padding: 5px 10px; }
    :global(.roman-tag) { font-size: 10.5px; }
  }

  /* Short screens (phones on their side, small laptops): the words stay in
     a narrower column at left, smaller, over a scrim from that side. */
  @media (max-height: 560px) and (orientation: landscape) {
    .ch { left: calc(24px + var(--safe-l)); width: min(400px, 46vw); top: 56%; }
    h1 { font-size: 40px; margin-bottom: 10px; }
    h2 { font-size: 34px; margin-bottom: 10px; }
    .eyebrow { margin-bottom: 10px; }
    p.body { font-size: 13.5px; line-height: 1.5; margin-bottom: 6px; }
    .cue { margin-top: 12px; }
    .steps { margin-top: 8px; gap: 6px; }
    .nav { top: calc(8px + var(--safe-t)); }
    .act:not(.on) .lbl { display: none; }
  }

  /* Where space is short, the launch steps show only their times; the one
     under way keeps its line. The list stays the same height as it advances. */
  @media (max-width: 760px), (max-height: 560px) {
    .steps li { font-size: 13px; }
    .steps li:not(.on) em { display: none; }
    .spectrum, .stations li span { display: none; }
  }

  @media (prefers-reduced-motion: reduce) {
    .cue i, .model-note .breathe, .nav, .hero .line > span, .hero .eyebrow, .hero .body, .hero .cue { animation: none; }
    .steps li, .ticks i, .skip, .act::before, .band { transition: none; }
  }
  .reduce .line > span { transform: none; }
  .reduce .body { transform: none; }
</style>
