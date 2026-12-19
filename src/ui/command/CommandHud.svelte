<script lang="ts">
  /**
   * Command, the game: its whole interface. A build panel before launch, then
   * the mission panel, the timeline of what is coming and the clock controls.
   * While it is open the tracker's windows and dock step aside.
   */
  import { onDestroy } from 'svelte';
  import { gameStore, SPEEDS, RULES, STATIONS, SITES, SHARE_URL } from '../../stores/game.svelte';
  import { periodMin } from '../../game/sim';
  import { timeStore } from '../../stores/time.svelte';
  import { uiStore } from '../../stores/ui.svelte';

  const g = gameStore;
  const s = $derived(g.snap);
  const f = $derived(g.forecast);
  const TIMELINE_S = 3 * 3600;
  let timelineW = $state(660);

  $effect(() => {
    const on = g.phase !== 'off';
    document.documentElement.classList.toggle('command-on', on);
  });
  onDestroy(() => document.documentElement.classList.remove('command-on'));

  /** 1:20:05, or 42:10 under an hour. */
  function clock(sec: number) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), ss = sec % 60;
    const two = (n: number) => String(n).padStart(2, '0');
    return h ? `${h}:${two(m)}:${two(ss)}` : `${m}:${two(ss)}`;
  }
  /** 6 h 53 min, for the forecast's prose. */
  function span(min: number) {
    const h = Math.floor(min / 60), m = Math.round(min % 60);
    return h ? `${h} h ${m} min` : `${m} min`;
  }

  const ORDER_LABEL = { 'raise': `Raise ${RULES.burnKm} km`, 'lower': `Lower ${RULES.burnKm} km`, 'shutter-close': 'Close the cover', 'shutter-open': 'Open the cover' } as const;
  const WHY = { 'dark': 'Dark all mission', 'out of reach': 'Never under the camera', 'not in time': 'No contact in time' } as const;
  const STATE_WORD = { open: '', stored: 'on board', home: 'home' } as const;

  const burnsLeft = $derived(s ? Math.floor(s.dv / RULES.burnDv) : 0);
  const wantsClosed = $derived(s ? (s.orders.find((o) => o.kind === 'shutter-close' || o.kind === 'shutter-open')?.kind ?? (s.shutterOpen ? 'shutter-open' : 'shutter-close')) === 'shutter-close' : false);
  const waiting = $derived(s && !s.contact && s.nextContact ? `${s.nextContact.name} in ${clock(s.nextContact.at - s.t)}` : null);
  const burnPending = $derived(!!s?.orders.some((o) => o.kind === 'raise' || o.kind === 'lower'));

  /** The forecast's misses, one clause per reason: "Never under the camera: Tern, Shearwater." */
  const missLine = $derived.by(() => {
    if (!f?.missed.length) return '';
    const by = new Map<keyof typeof WHY, string[]>();
    for (const m of f.missed) by.set(m.why, [...(by.get(m.why) ?? []), m.name]);
    return [...by].map(([why, names]) => `${WHY[why]}: ${names.join(', ')}.`).join(' ');
  });

  /** Where the inspector gets its orders, and what that means for you. */
  const shipLine = $derived.by(() => {
    const ins = s?.inspector;
    if (!s || !ins) return '';
    const next = ins.nextContact;
    if (!next) return 'No control ship in sight for hours.';
    const ship = next.name.replace('Control ship ', ''), now = next.at <= s.t, wait = clock(next.at - s.t);
    if (ins.retask) return now ? `Hearing from ${ship} now.` : `It cannot follow you until it passes ${ship}, in ${wait}.`;
    return now ? `Taking orders from ${ship} now.` : `Next takes orders over ${ship} in ${wait}.`;
  });

  /** One line on what to do now, for a player who has not worked the inspector out yet. */
  const advice = $derived.by((): { text: string; mark: 'burn' | 'cover' | 'skip' | null } | null => {
    if (!s || s.outcome) return null;
    const ins = s.inspector;
    const threat = ins && ins.mode !== 'dry' ? ins : null;
    const near = !!threat && threat.rangeKm <= RULES.dazzleKm;
    if (threat && burnPending) return near && !s.contact && !wantsClosed ? { text: 'Until the burn goes up, close the cover to keep the camera safe.', mark: 'cover' } : null;
    if (threat && near) {
      if (threat.mode === 'shadow' && !threat.retask) {
        if (burnsLeft === 0) return wantsClosed ? null : { text: 'No propellant left. Keep the cover closed over lit sites.', mark: 'cover' };
        return wantsClosed ? { text: 'Safe while covered, but blind. A burn shakes it off.', mark: 'burn' } : { text: 'Burn to slip away, or close the cover before the next lit site.', mark: 'burn' };
      }
      return wantsClosed ? null : { text: `Still inside ${RULES.dazzleKm} km. Cover the camera until it drifts off.`, mark: 'cover' };
    }
    if (threat && threat.mode === 'chase' && !threat.retask && burnsLeft > 0 && s.contact) {
      const after = s.windows.find((w) => w.kind === 'contact' && w.start > s.t);
      return { text: `Orders go up now, while ${s.contact} sees you. ${after ? `Next chance: ${after.name} in ${clock(after.start - s.t)}.` : 'No later contact in sight.'}`, mark: 'burn' };
    }
    // Nothing close enough to dazzle it: a covered camera is only losing pictures.
    if (wantsClosed) return { text: s.contact ? 'The camera is covered. Open it now, while you can send orders.' : `The camera is covered and takes no pictures. Open it${waiting ? `; it goes up at ${waiting}` : ''}.`, mark: 'cover' };
    if (threat && threat.mode === 'chase' && !threat.retask && burnsLeft > 0) return { text: 'Every burn sends it back to its ships to plan a new chase.', mark: null };
    if (threat) return null;
    if (s.stored.length >= RULES.memory && !s.contact && waiting) return { text: `Memory full until ${waiting}.`, mark: 'skip' };
    if (!ins && s.home === 0 && s.stored.length === 0) return { text: 'Your satellite shoots lit sites by itself. Skip ahead with Next event.', mark: 'skip' };
    return null;
  });

  // Share the result: the phone's share sheet where there is one, the clipboard elsewhere.
  let shared = $state('');
  async function share() {
    if (!s) return;
    const text = s.outcome === 'won'
      ? `I brought ${RULES.goal} sites home in ${span(s.elapsed / 60)} with a hostile inspector on my tail.`
      : s.outcome === 'lost-sensor'
        ? `A hostile inspector blinded my satellite with ${s.home} of ${RULES.goal} sites home. Can you do better?`
        : `${RULES.hours} hours, ${s.home} of ${RULES.goal} sites home. Can you do better?`;
    const data = { title: 'Command, on Orbital Works', text, url: SHARE_URL };
    try {
      if (navigator.share && uiStore.isMobile) { await navigator.share(data); return; }
      await navigator.clipboard.writeText(`${text} ${SHARE_URL}`);
      shared = 'Copied';
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      shared = 'Could not copy';
    }
    setTimeout(() => (shared = ''), 2200);
  }

  /** Space skips to the next event, unless a control has the focus and wants the key itself. */
  function onKey(e: KeyboardEvent) {
    if (g.phase !== 'ops' || e.key !== ' ' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = document.activeElement;
    if (el && el !== document.body && el.tagName !== 'CANVAS') return;
    e.preventDefault();
    g.skip();
  }
  const lanes = $derived.by(() => {
    if (!s) return [];
    const inView = s.windows.filter((w) => w.end > s.t && w.start < s.t + TIMELINE_S);
    // A name that would run into the one before it in the lane is left off; its bar stays.
    const stripPx = Math.max(120, timelineW - 96 - 28);
    const lane = (kind: 'contact' | 'site' | 'hostile') => {
      let lastEnd = -Infinity;
      return inView.filter((w) => w.kind === kind).map((w) => {
        const name = w.name.replace('Control ship ', '');
        const left = Math.max(0, (w.start - s.t) / TIMELINE_S) * 100;
        const width = Math.max(0.6, (Math.min(w.end, s.t + TIMELINE_S) - Math.max(w.start, s.t)) / TIMELINE_S * 100);
        const end = left > 84, lw = ((name.length * 6.6 + 8) / stripPx) * 100;
        const from = end ? left + width - lw : left;
        const label = from > lastEnd;
        if (label) lastEnd = from + lw;
        return { name, left, width, end, label };
      });
    };
    const out = [{ id: 'contact', label: 'Your stations', bars: lane('contact') }, { id: 'site', label: 'Lit passes', bars: lane('site') }];
    if (s.inspector && s.inspector.mode !== 'dry') out.push({ id: 'hostile', label: 'Their ships', bars: lane('hostile') });
    return out;
  });

  const verdict = $derived.by(() => {
    if (!s?.outcome) return null;
    if (s.outcome === 'won') return { title: 'Four sites home.', body: `The pictures came down in ${span(s.elapsed / 60)}, with ${s.dv} m/s of propellant left and ${RULES.sensorHits - s.hits} of ${RULES.sensorHits} camera lives.` };
    if (s.outcome === 'lost-sensor') return { title: 'The camera is gone.', body: `Three dazzled passes burned it out with ${s.home} of ${RULES.goal} sites home. Next time, burn or close the cover during the contact when the inspector first shows up.` };
    if (!s.shutterOpen) return { title: 'Out of time.', body: `${RULES.hours} hours passed with ${s.home} of ${RULES.goal} sites home, and the camera ended the mission covered. Open it again once the inspector is clear.` };
    return { title: 'Out of time.', body: `${RULES.hours} hours passed with ${s.home} of ${RULES.goal} sites home. A steeper, higher orbit reaches more sites; a second station brings pictures down sooner.` };
  });

  function leave() {
    g.close();
    timeStore.jumpToNow();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if g.phase !== 'off'}
  <div class="command-game" class:mobile={uiStore.isMobile}>
    <header class="top">
      <p class="mark"><b>Command</b><span>First watch</span></p>
      <button type="button" class="ghost" onclick={leave}>Leave<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg></button>
    </header>

    {#if g.phase === 'build'}
      <section class="panel" aria-label="Build the mission">
        <div class="title">Seven sites, one satellite</div>
        <p class="body">Platforms and ice camps have appeared far from any coast. Photograph {RULES.goal} of them and bring the pictures home inside {RULES.hours} hours. You can only talk to your satellite while one of your stations sees it.</p>

        <div class="field">
          <label for="cmd-alt">Height<output>{g.altKm} km · {periodMin(g.altKm).toFixed(0)} min an orbit</output></label>
          <input id="cmd-alt" type="range" min="400" max="800" step="25" value={g.altKm} oninput={(e) => g.setBuild({ altKm: +e.currentTarget.value })} />
        </div>
        <div class="field">
          <label for="cmd-inc">Tilt<output>{g.incDeg}° to the equator</output></label>
          <input id="cmd-inc" type="range" min="30" max="98" step="1" value={g.incDeg} oninput={(e) => g.setBuild({ incDeg: +e.currentTarget.value })} />
        </div>

        <div class="sub">Ground stations <span>choose two</span></div>
        <ul class="stations">
          {#each STATIONS as st (st.id)}
            {@const on = g.stations.includes(st.id)}
            <li><button type="button" class="station" class:on aria-pressed={on} onclick={() => g.toggleStation(st.id)}><i aria-hidden="true"></i><span>{st.name}</span><small>{st.note}</small></button></li>
          {/each}
        </ul>

        <div class="forecast" aria-live="polite">
          {#if f}
            <p class="lead"><b>{f.sites.length} of {SITES.length}</b> sites come home if nobody interferes <abbr class="est" title="Estimated by flying this orbit forward {RULES.hours} hours with no opposition">EST</abbr></p>
            {#if missLine}<p class="miss">{missLine}</p>{/if}
            <p class="miss">{f.contacts} contacts, longest wait {span(f.longestGapMin)}.</p>
          {:else}
            <p class="miss">Choose at least one station.</p>
          {/if}
        </div>

        <button type="button" class="cta" disabled={!g.stations.length} onclick={() => g.launch()}>Launch<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg></button>
      </section>
    {:else if s}
      <section class="panel mission" aria-label="Mission">
        {#if verdict}
          <div class="title">{verdict.title}</div>
          <p class="body">{verdict.body}</p>
          <div class="after">
            <button type="button" class="cta" onclick={() => g.restart()}>Fly it again<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg></button>
            <button type="button" class="ghost" onclick={share}>{shared || 'Share'}</button>
          </div>
        {:else}
          <div class="score">
            <p class="fig"><b>{s.home}</b><span>of {RULES.goal} sites home</span></p>
            <p class="left">{clock(s.left)}<span>left</span></p>
          </div>
        {/if}

        <ul class="sites">
          {#each s.sites as site (site.id)}
            <li class={site.state}><i aria-hidden="true"></i><span>{site.name}</span><small>{STATE_WORD[site.state]}</small></li>
          {/each}
        </ul>

        {#if !verdict}
          <dl class="facts">
            <dt>Link</dt>
            <dd class:live={!!s.contact}>{s.contact ? `In contact, ${s.contact}` : waiting ? `Next: ${waiting}` : 'No contact in sight'}</dd>
            <dt>Height</dt><dd>{s.altKm} km</dd>
            <dt>Propellant</dt><dd>{s.dv} m/s<small>{burnsLeft} {burnsLeft === 1 ? 'burn' : 'burns'}</small></dd>
            <dt>Camera</dt>
            <dd>{s.shutterOpen ? 'Open' : 'Covered'}<span class="pips" aria-label="{RULES.sensorHits - s.hits} of {RULES.sensorHits} camera lives">{#each Array(RULES.sensorHits) as _, i}<i class:gone={i >= RULES.sensorHits - s.hits}></i>{/each}</span></dd>
            <dt>Memory</dt><dd>{s.stored.length} of {RULES.memory} pictures</dd>
          </dl>

          {#if s.inspector}
            {@const ins = s.inspector}
            <div class="threat" aria-live="polite">
              <p class="who">Inspector</p>
              {#if ins.mode === 'dry'}
                <p>Out of propellant and drifting. It can no longer follow you.</p>
              {:else}
                <p>
                  {#if ins.mode === 'shadow' && ins.rangeKm <= RULES.dazzleKm && !ins.retask}Holding {Math.round(ins.rangeKm)} km from you. It dazzles the camera over every lit site.
                  {:else if ins.mode === 'chase' && ins.retask}{Math.round(ins.rangeKm).toLocaleString('en-US')} km. Its chase is aimed at your old orbit.
                  {:else if ins.eta != null}{Math.round(ins.rangeKm).toLocaleString('en-US')} km and closing. It reaches you in {clock(ins.eta - s.t)}.
                  {:else}{Math.round(ins.rangeKm).toLocaleString('en-US')} km, {ins.closing ? 'closing' : 'drifting away'}.{/if}
                </p>
                <p class="dim">{shipLine}{ins.seen ? ` Chased you ${ins.seen === 1 ? 'once' : ins.seen + ' times'}.` : ''}</p>
              {/if}
            </div>
          {/if}

          <div class="orders">
            {#if advice}<p class="advice" aria-live="polite">{advice.text}</p>{/if}
            <div class="row">
              <button type="button" class="ghost" class:suggest={advice?.mark === 'burn'} disabled={burnsLeft === 0 || s.altKm + RULES.burnKm > RULES.maxAlt} onclick={() => g.order('raise')}>{ORDER_LABEL.raise}</button>
              <button type="button" class="ghost" class:suggest={advice?.mark === 'burn'} disabled={burnsLeft === 0 || s.altKm - RULES.burnKm < RULES.minAlt} onclick={() => g.order('lower')}>{ORDER_LABEL.lower}</button>
              <button type="button" class="ghost" class:suggest={advice?.mark === 'cover'} onclick={() => g.order(wantsClosed ? 'shutter-open' : 'shutter-close')}>{wantsClosed ? ORDER_LABEL['shutter-open'] : ORDER_LABEL['shutter-close']}</button>
            </div>
            {#if s.orders.length}
              <ul class="queue">
                {#each s.orders as o, i (i)}
                  <li><span>{ORDER_LABEL[o.kind]}</span><small>{s.contact ? 'going up now' : waiting ? `at ${waiting}` : 'no contact in sight'}</small>
                    <button type="button" class="x" aria-label="Cancel: {ORDER_LABEL[o.kind]}" onclick={() => g.cancelOrder(i)}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg></button></li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}

        <ol class="log" aria-live="polite">
          {#each [...s.log].reverse() as l (l.t + l.text)}
            <li class={l.tone}><time>{clock(l.t - (s.t - s.elapsed))}</time><span>{l.text}</span></li>
          {/each}
        </ol>
      </section>

      {#if g.phase === 'ops'}
        <footer class="deck">
          <div class="timeline" aria-hidden="true" bind:clientWidth={timelineW}>
            {#each lanes as lane (lane.id)}
              <div class="lane {lane.id}">
                <span class="name">{lane.label}</span>
                <div class="strip">
                  {#each lane.bars as b, i (i)}
                    <i style="left: {b.left}%; width: {b.width}%" class:end={b.end}>{#if b.label}<em>{b.name}</em>{/if}</i>
                  {/each}
                </div>
              </div>
            {/each}
            <div class="axis"><span class="name"></span><div class="strip"><b style="left:0">now</b><b style="left:33.33%">+1 h</b><b style="left:66.66%">+2 h</b></div></div>
          </div>
          <div class="clock">
            <div class="speeds" role="group" aria-label="Clock speed">
              {#each SPEEDS as m (m)}
                <button type="button" class:on={!timeStore.warping && g.speed === m} aria-pressed={g.speed === m} onclick={() => g.setSpeed(m)}>{m}×</button>
              {/each}
            </div>
            <button type="button" class="cta" class:nudge={advice?.mark === 'skip'} title="Next event (Space)" disabled={timeStore.warping} onclick={() => g.skip()}>Next event<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" /></svg></button>
          </div>
        </footer>
      {/if}
    {/if}
  </div>
{/if}

<style>
  /* While the game is open the tracker's windows, dock and labels step aside. */
  :global(html.command-on #ui-overlay > *:not(.command-game)) { visibility: hidden !important; }

  .command-game {
    --ink: #f2f1ec; --ink-2: rgba(242, 241, 236, 0.72); --ink-3: rgba(242, 241, 236, 0.46);
    --hair: rgba(242, 241, 236, 0.14); --est: #e8b04a; --danger: var(--danger-bright, #ff6666);
    --ease: cubic-bezier(0.22, 1, 0.36, 1);
    position: absolute; inset: 0; pointer-events: none !important;
    font: 400 12.5px/1.5 'Overpass Mono', ui-monospace, monospace; color: var(--ink);
  }
  .command-game > * { pointer-events: auto; }
  .command-game p { margin: 0; }
  .command-game ul, .command-game ol, .command-game dl { list-style: none; margin: 0; padding: 0; }
  .command-game button { font: inherit; color: inherit; cursor: pointer; }
  .command-game button:focus-visible, .command-game input:focus-visible { outline: 1px solid var(--live); outline-offset: 3px; }
  .command-game svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: square; flex: none; }

  .top { position: absolute; top: 0; left: 0; right: 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 20px 32px 0; pointer-events: none; }
  .top > * { pointer-events: auto; }
  .mark { display: flex; align-items: baseline; gap: 12px; }
  .mark b { font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
  .mark span { color: var(--ink-3); }

  .ghost { display: inline-flex; align-items: center; gap: 8px; min-height: 34px; padding: 0 12px; background: rgba(0, 0, 0, 0.55); border: 1px solid var(--hair); transition: border-color 0.2s; }
  .ghost:hover:not(:disabled) { border-color: var(--ink); }
  .ghost:disabled { color: var(--ink-3); cursor: default; }
  .cta { display: inline-flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 40px; padding: 0 16px 0 18px; font-weight: 600; font-size: 13px; letter-spacing: 0.01em; color: #000; background: var(--live); border: none; transition: box-shadow 0.25s var(--ease), opacity 0.2s; }
  .cta svg { transition: transform 0.25s var(--ease); }
  .cta:hover:not(:disabled) { box-shadow: 0 6px 24px -8px var(--live); }
  .cta:hover:not(:disabled) svg { transform: translateX(3px); }
  .cta:disabled { opacity: 0.4; cursor: default; }

  .panel {
    position: absolute; top: 72px; left: 32px; width: 348px; max-height: calc(100% - 72px - 32px); overflow-y: auto; scrollbar-width: none;
    padding: 18px 18px 16px; background: rgba(8, 8, 8, 0.72); border: 1px solid var(--hair);
    -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
    animation: arrive 0.5s var(--ease) both;
  }
  .panel::-webkit-scrollbar { display: none; }
  @keyframes arrive { from { opacity: 0; transform: translateY(14px); } }
  .title { font-size: 19px; font-weight: 600; line-height: 1.15; letter-spacing: -0.02em; }
  .body { margin-top: 8px !important; color: var(--ink-2); text-wrap: pretty; }

  .field { margin-top: 16px; }
  .field label { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; color: var(--ink-3); }
  .field output { color: var(--ink); font-variant-numeric: tabular-nums; }
  .field input { display: block; width: 100%; margin: 6px 0 0; accent-color: var(--live); }

  .sub { margin-top: 18px; padding-top: 12px; border-top: 1px solid var(--hair); color: var(--ink-3); }
  .sub span { float: right; }
  .stations { margin-top: 4px !important; }
  .station { width: 100%; display: grid; grid-template-columns: 10px auto minmax(0, 1fr); align-items: baseline; column-gap: 10px; padding: 6px 0; text-align: left; background: none; border: none; color: var(--ink-2); }
  .station i { width: 7px; height: 7px; border: 1px solid var(--ink-3); border-radius: 50%; align-self: center; }
  .station small { font-size: 11px; color: var(--ink-3); text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .station:hover { color: var(--ink); }
  .station.on { color: var(--ink); }
  .station.on i { background: var(--live); border-color: var(--live); }

  .forecast { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--hair); min-height: 76px; }
  .lead { color: var(--ink-2); }
  .lead b { color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
  .est { font-size: 10px; font-weight: 500; letter-spacing: 0.06em; color: var(--est); text-decoration: none; cursor: help; position: relative; top: -0.1em; }
  .miss { margin-top: 4px !important; font-size: 11.5px; color: var(--ink-3); text-wrap: pretty; }
  .panel > .cta { width: 100%; margin-top: 16px; }

  .score { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; }
  .fig { display: flex; align-items: baseline; gap: 10px; }
  .fig b { font-size: 34px; font-weight: 500; line-height: 1; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
  .fig span, .left span { color: var(--ink-3); }
  .left { font-variant-numeric: tabular-nums; text-align: right; }
  .left span { margin-left: 6px; }

  .sites { margin-top: 14px !important; padding-top: 10px !important; border-top: 1px solid var(--hair); display: grid; grid-template-columns: 1fr 1fr; column-gap: 18px; }
  .sites li { display: grid; grid-template-columns: 8px minmax(0, 1fr) auto; align-items: center; column-gap: 8px; padding: 2px 0; color: var(--ink-2); }
  .sites i { width: 6px; height: 6px; transform: rotate(45deg); border: 1px solid var(--ink-3); }
  .sites small { font-size: 11px; color: var(--ink-3); }
  .sites .stored { color: var(--ink); }
  .sites .stored i { background: var(--ink); border-color: var(--ink); }
  .sites .home { color: var(--ink); }
  .sites .home i { background: var(--live); border-color: var(--live); }
  .sites .home small { color: var(--live); }

  .facts { margin-top: 12px !important; padding-top: 10px !important; border-top: 1px solid var(--hair); display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 16px; }
  .facts dt { color: var(--ink-3); }
  .facts dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
  .facts dd.live { color: var(--live); }
  .facts small { margin-left: 8px; font-size: 11px; color: var(--ink-3); }
  .pips { display: inline-flex; gap: 4px; margin-left: 10px; vertical-align: 1px; }
  .pips i { width: 9px; height: 3px; background: var(--ink); }
  .pips i.gone { background: var(--hair); }

  .threat { margin-top: 12px; padding: 2px 0 2px 12px; border-left: 1px solid var(--danger); animation: arrive 0.5s var(--ease) both; }
  .threat .who { color: var(--danger); font-weight: 500; }
  .threat p { text-wrap: pretty; }
  .threat .dim { margin-top: 2px !important; font-size: 11.5px; color: var(--ink-3); }

  .orders { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--hair); }
  .orders .row { display: flex; flex-wrap: wrap; gap: 8px; }
  .orders .ghost { background: none; font-size: 12px; }
  .orders .ghost.suggest:not(:disabled) { border-color: var(--ink-2); }
  .advice { margin-bottom: 10px !important; color: var(--ink); text-wrap: pretty; animation: arrive 0.4s var(--ease) both; }
  .after { display: flex; gap: 8px; margin-top: 16px; }
  .after .cta { flex: 1; }
  .after .ghost { min-height: 40px; padding: 0 16px; }
  /* The one thing to press when there is nothing else to do: a slow breath, not a blink. */
  .cta.nudge:not(:disabled) { animation: nudge 2.6s var(--ease) infinite; }
  @keyframes nudge { 50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--live) 22%, transparent); } }
  .queue { margin-top: 8px !important; }
  .queue li { display: grid; grid-template-columns: auto minmax(0, 1fr) 24px; align-items: center; column-gap: 10px; padding: 3px 0 3px 10px; border-left: 1px solid var(--ink-3); }
  .queue small { font-size: 11px; color: var(--ink-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .x { width: 24px; height: 24px; display: grid; place-items: center; background: none; border: none; color: var(--ink-3) !important; }
  .x:hover { color: var(--ink) !important; }
  .x svg { width: 11px; height: 11px; }

  .log { margin-top: 14px !important; padding-top: 10px !important; border-top: 1px solid var(--hair); display: grid; gap: 6px; }
  .log li { display: grid; grid-template-columns: 7.2ch minmax(0, 1fr); column-gap: 10px; font-size: 11.5px; line-height: 1.45; color: var(--ink-2); }
  .log time { color: var(--ink-3); font-variant-numeric: tabular-nums; text-align: right; }
  .log li:first-child { color: var(--ink); }
  .log .bad span { color: #ffb3b3; }
  .log li:not(:first-child).bad span { color: rgba(255, 179, 179, 0.7); }

  .deck { position: absolute; left: 412px; right: 32px; bottom: 24px; display: flex; align-items: flex-end; gap: 24px; pointer-events: none; }
  .deck > * { pointer-events: auto; }
  .timeline { flex: 1; min-width: 0; padding: 12px 14px 8px; background: rgba(0, 0, 0, 0.62); border-top: 1px solid var(--hair); }
  .lane, .axis { display: grid; grid-template-columns: 96px minmax(0, 1fr); align-items: center; height: 22px; }
  .lane .name { font-size: 11px; color: var(--ink-3); }
  .strip { position: relative; height: 100%; }
  .lane .strip { border-bottom: 1px solid var(--hair); }
  .lane .strip i { position: absolute; bottom: -1px; height: 5px; background: var(--ink-2); }
  .lane.contact .strip i { background: var(--live); }
  .lane.hostile .strip i { background: var(--danger); }
  .lane .strip em { position: absolute; left: 0; bottom: 6px; font-style: normal; font-size: 10.5px; line-height: 1; color: var(--ink-2); white-space: nowrap; }
  /* A window starting near the end of the strip reads leftward, so its name stays inside. */
  .lane .strip i.end em { left: auto; right: 0; }
  .axis { height: 18px; }
  .axis b { position: absolute; top: 4px; font-weight: 400; font-size: 10px; color: var(--ink-3); padding-left: 5px; border-left: 1px solid var(--hair); line-height: 12px; }
  .clock { display: flex; align-items: center; gap: 12px; }
  .speeds { display: flex; border: 1px solid var(--hair); background: rgba(0, 0, 0, 0.55); }
  .speeds button { min-width: 52px; min-height: 38px; padding: 0 10px; background: none; border: none; color: var(--ink-3); font-variant-numeric: tabular-nums; }
  .speeds button + button { border-left: 1px solid var(--hair); }
  .speeds button:hover { color: var(--ink); }
  .speeds button.on { color: var(--ink); box-shadow: inset 0 -1px 0 var(--live); }

  /* Phones: the panel is a sheet at the foot of the screen, the clock sits on top of it. */
  .mobile { font-size: 14px; }
  .mobile .top { padding: 12px 16px 0; }
  .mobile .mark span { display: none; }
  .mobile .panel { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 46%; padding: 14px 16px calc(14px + env(safe-area-inset-bottom)); border-width: 1px 0 0; background: rgba(8, 8, 8, 0.86); }
  .mobile .deck { left: 16px; right: 16px; bottom: calc(46% + 10px); justify-content: flex-end; }
  .mobile .timeline { display: none; }
  .mobile .station { padding: 10px 0; }
  /* On the sheet, what needs a decision comes first: the threat, the hint and the orders, then the readouts. */
  .mobile .mission { display: flex; flex-direction: column; }
  .mobile .mission .threat { order: 1; }
  .mobile .mission .orders { order: 2; }
  .mobile .mission .facts { order: 3; }
  .mobile .mission .sites { order: 4; }
  .mobile .mission .log { order: 5; }
  .mobile .ghost, .mobile .speeds button { min-height: 44px; }
  .mobile .cta, .mobile .after .ghost { min-height: 46px; }
  /* The launch button stays in reach while the build scrolls under it. */
  .mobile .panel > .cta { position: sticky; bottom: 0; box-shadow: 0 0 0 14px rgba(8, 8, 8, 0.86); }
  .mobile .log li, .mobile .miss, .mobile .threat .dim, .mobile .queue small, .mobile .station small, .mobile .sites small, .mobile .facts small { font-size: 12.5px; }
  .mobile .x { width: 44px; height: 44px; }
  .mobile .queue li { grid-template-columns: auto minmax(0, 1fr) 44px; }

  @media (prefers-reduced-motion: reduce) {
    .panel, .threat, .advice, .cta.nudge { animation: none; }
    .cta, .cta svg, .ghost { transition: none; }
  }
</style>
