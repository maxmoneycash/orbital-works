<script lang="ts">
  /**
   * Command, the game: its one window. Everything else it uses is the
   * tracker's own: LOOKOUT-1 and OBJECT A are catalogue satellites (Selection,
   * the info card, orbits, passes), the stations, targets and control ships
   * are marker groups (View, Markers), and the clock is Time Control.
   */
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import Button from './shared/Button.svelte';
  import Checkbox from './shared/Checkbox.svelte';
  import Slider from './shared/Slider.svelte';
  import { ICON_RADAR } from './shared/icons';
  import { gameStore, RULES, STATIONS, SITES, SHARE_URL, LOOKOUT_NAME, LOOKOUT_NORAD, OBJECT_NAME, OBJECT_NORAD } from '../stores/game.svelte';
  import { periodMin } from '../game/sim';
  import { timeStore } from '../stores/time.svelte';
  import { uiStore } from '../stores/ui.svelte';

  const g = gameStore;
  const s = $derived(g.snap);
  const f = $derived(g.forecast);

  // Closing the window (or the phone's sheet) ends a build or a finished mission; one under way keeps flying.
  let wasOpen = false;
  $effect(() => {
    const open = uiStore.isMobile ? uiStore.activeMobileSheet === 'command' : g.windowOpen;
    if (wasOpen && !open) g.windowClosed();
    wasOpen = open;
  });

  /** 1:20:05, or 42:10 under an hour. */
  function clock(sec: number) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), ss = sec % 60;
    const two = (n: number) => String(n).padStart(2, '0');
    return h ? `${h}:${two(m)}:${two(ss)}` : `${m}:${two(ss)}`;
  }
  /** 6 h 53 min. */
  function span(min: number) {
    const h = Math.floor(min / 60), m = Math.round(min % 60);
    return h ? `${h} h ${m} min` : `${m} min`;
  }

  const ORDER_LABEL = { 'raise': `Raise ${RULES.burnKm} km`, 'lower': `Lower ${RULES.burnKm} km`, 'shutter-close': 'Close cover', 'shutter-open': 'Open cover' } as const;
  const WHY = { 'dark': 'dark all mission', 'out of reach': 'never under the camera', 'not in time': 'no contact in time' } as const;

  const burnsLeft = $derived(s ? Math.floor(s.dv / RULES.burnDv) : 0);
  const wantsClosed = $derived(s ? (s.orders.find((o) => o.kind === 'shutter-close' || o.kind === 'shutter-open')?.kind ?? (s.shutterOpen ? 'shutter-open' : 'shutter-close')) === 'shutter-close' : false);
  const waiting = $derived(s && !s.contact && s.nextContact ? `${s.nextContact.name} in ${clock(s.nextContact.at - s.t)}` : null);
  const burnPending = $derived(!!s?.orders.some((o) => o.kind === 'raise' || o.kind === 'lower'));

  const missLine = $derived.by(() => {
    if (!f?.missed.length) return '';
    const by = new Map<keyof typeof WHY, string[]>();
    for (const m of f.missed) by.set(m.why, [...(by.get(m.why) ?? []), m.name]);
    return [...by].map(([why, names]) => `${names.join(', ')}: ${WHY[why]}.`).join(' ');
  });

  /** Where OBJECT A gets its orders, and what that means for you. */
  const shipLine = $derived.by(() => {
    const ins = s?.inspector;
    if (!s || !ins) return '';
    const next = ins.nextContact;
    if (!next) return 'No control ship in sight for hours.';
    const ship = next.name.replace('Control ship ', ''), now = next.at <= s.t, wait = clock(next.at - s.t);
    if (ins.retask) return now ? `Hearing from ${ship} now.` : `It cannot follow until it passes ${ship}, in ${wait}.`;
    return now ? `Taking orders from ${ship} now.` : `Next orders over ${ship} in ${wait}.`;
  });

  /** One line on what to do now. */
  const advice = $derived.by((): { text: string; mark: 'burn' | 'cover' | 'skip' | null } | null => {
    if (!s || s.outcome) return null;
    const ins = s.inspector;
    const threat = ins && ins.mode !== 'dry' ? ins : null;
    const near = !!threat && threat.rangeKm <= RULES.dazzleKm;
    if (threat && burnPending) return near && !s.contact && !wantsClosed ? { text: 'Until the burn goes up, close the cover to keep the camera safe.', mark: 'cover' } : null;
    if (threat && near) {
      if (threat.mode === 'shadow' && !threat.retask) {
        if (burnsLeft === 0) return wantsClosed ? null : { text: 'No propellant left. Keep the cover closed over lit targets.', mark: 'cover' };
        return wantsClosed ? { text: 'Safe while covered, but blind. A burn shakes it off.', mark: 'burn' } : { text: 'Burn to slip away, or close the cover before the next lit target.', mark: 'burn' };
      }
      return wantsClosed ? null : { text: `Still inside ${RULES.dazzleKm} km. Cover the camera until it drifts off.`, mark: 'cover' };
    }
    if (threat && threat.mode === 'chase' && !threat.retask && burnsLeft > 0 && s.contact) {
      const after = s.windows.find((w) => w.kind === 'contact' && w.start > s.t);
      return { text: `Orders go up now, while ${s.contact} sees you. ${after ? `Next chance: ${after.name} in ${clock(after.start - s.t)}.` : 'No later contact in sight.'}`, mark: 'burn' };
    }
    if (wantsClosed) return { text: s.contact ? 'The camera is covered. Open it now, while you can send orders.' : `The camera is covered and takes no pictures. Open it${waiting ? `; it goes up at ${waiting}` : ''}.`, mark: 'cover' };
    if (threat && threat.mode === 'chase' && !threat.retask && burnsLeft > 0) return { text: 'Every burn sends it back to its ships to plan a new chase.', mark: null };
    if (threat) return null;
    if (s.stored.length >= RULES.memory && !s.contact && waiting) return { text: `Memory full until ${waiting}.`, mark: 'skip' };
    if (!ins && s.home === 0 && s.stored.length === 0) return { text: 'The camera shoots lit targets by itself. Run the clock, or jump with Next event.', mark: 'skip' };
    return null;
  });

  const verdict = $derived.by(() => {
    if (!s?.outcome) return null;
    if (s.outcome === 'won') return { title: 'Mission complete', body: `${RULES.goal} targets home in ${span(s.elapsed / 60)}, with ${s.dv} m/s left and ${RULES.sensorHits - s.hits} of ${RULES.sensorHits} camera lives.` };
    if (s.outcome === 'lost-sensor') return { title: 'Camera lost', body: `Dazzled ${RULES.sensorHits} times with ${s.home} of ${RULES.goal} home. Burn or close the cover during the contact when ${OBJECT_NAME} first shows up.` };
    if (!s.shutterOpen) return { title: 'Out of time', body: `${RULES.hours} h ran out with ${s.home} of ${RULES.goal} home and the camera covered. Open it again once ${OBJECT_NAME} is clear.` };
    return { title: 'Out of time', body: `${RULES.hours} h ran out with ${s.home} of ${RULES.goal} home. A steeper, higher orbit reaches more targets; a second station brings pictures down sooner.` };
  });

  // Share the result: the phone's share sheet where there is one, the clipboard elsewhere.
  let shared = $state('');
  async function share() {
    if (!s) return;
    const text = s.outcome === 'won'
      ? `I brought ${RULES.goal} targets home in ${span(s.elapsed / 60)} with a hostile inspector on my tail.`
      : `${s.home} of ${RULES.goal} targets home before ${s.outcome === 'lost-sensor' ? 'a hostile inspector blinded my satellite' : 'time ran out'}. Can you do better?`;
    try {
      if (navigator.share && uiStore.isMobile) { await navigator.share({ title: 'Command, on Orbital Works', text, url: SHARE_URL }); return; }
      await navigator.clipboard.writeText(`${text} ${SHARE_URL}`);
      shared = 'Copied';
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      shared = 'Could not copy';
    }
    setTimeout(() => (shared = ''), 2200);
  }

  const show = (norad: number) => uiStore.onLockCameraToSat?.(norad);
  const ROW_STATE = { open: '', stored: 'on board', home: 'home' } as const;
</script>

{#snippet icon()}<span class="title-icon">{@html ICON_RADAR}</span>{/snippet}
{#snippet headerExtra()}
  {#if s && g.phase === 'ops'}<span class="hdr" title="Mission time left">{clock(s.left)}</span>{/if}
{/snippet}
{#snippet footer()}
  {#if g.phase === 'build'}
    <div class="foot">
      <span class="hint">{LOOKOUT_NAME} · {RULES.hours} h mission</span>
      <Button size="sm" active disabled={!g.stations.length} onclick={() => g.launch()}>Launch</Button>
    </div>
  {:else if g.phase === 'ops'}
    <div class="foot">
      <Button size="xs" variant="ghost" onclick={() => g.abandon()}>Abandon</Button>
      <Button size="sm" active={advice?.mark === 'skip'} disabled={timeStore.warping} onclick={() => g.skip()} title="Jump the clock to the next contact, lit target or arrival">Next event</Button>
    </div>
  {:else if g.phase === 'over'}
    <div class="foot">
      <Button size="xs" variant="ghost" onclick={share}>{shared || 'Share'}</Button>
      <Button size="sm" active onclick={() => g.restart()}>Fly again</Button>
    </div>
  {/if}
{/snippet}

{#snippet content()}
  <div class="mw">
    {#if g.phase === 'build'}
      <p class="brief">Photograph {RULES.goal} of the {SITES.length} targets and bring the pictures home within {RULES.hours} h. Orders go up and pictures come down only while one of your stations sees {LOOKOUT_NAME}.</p>

      <div class="sec">Orbit</div>
      <Slider label="Altitude" value={g.altKm} display="{g.altKm} km · {periodMin(g.altKm).toFixed(0)} min" min={400} max={800} step={25} oninput={(e) => g.setBuild({ altKm: +(e.currentTarget as HTMLInputElement).value })} />
      <Slider label="Inclination" value={g.incDeg} display="{g.incDeg}°" min={30} max={98} step={1} oninput={(e) => g.setBuild({ incDeg: +(e.currentTarget as HTMLInputElement).value })} />

      <div class="sec">Stations <span>choose 2</span></div>
      {#each STATIONS as st (st.id)}
        {@const on = g.stations.includes(st.id)}
        <label class="row check">
          <Checkbox size="sm" checked={on} onchange={() => g.toggleStation(st.id)} />
          <span class="name" class:dim={!on}>{st.name}</span>
          <span class="ghost">{st.note}</span>
        </label>
      {/each}

      <div class="sec">Forecast <abbr class="est" title="Estimated by flying this orbit forward {RULES.hours} h with no opposition">EST</abbr></div>
      {#if f}
        <div class="grid">
          <span class="dl">Targets home</span><span class="dv">{f.sites.length} of {SITES.length}</span>
          <span class="dl">Contacts</span><span class="dv">{f.contacts}</span>
          <span class="dl">Longest wait</span><span class="dv">{span(f.longestGapMin)}</span>
        </div>
        {#if missLine}<p class="note">{missLine}</p>{/if}
      {:else}
        <p class="note">Choose at least one station.</p>
      {/if}
    {:else if s}
      {#if verdict}
        <div class="verdict" class:won={s.outcome === 'won'}>
          <div class="vt">{verdict.title}</div>
          <p class="note">{verdict.body}</p>
        </div>
      {/if}

      <div class="grid">
        <span class="dl">Home</span><span class="dv strong">{s.home} of {RULES.goal}</span>
        {#if !verdict}
          <span class="dl">Link</span>
          <span class="dv" class:live={!!s.contact}>{s.contact ? s.contact : waiting ? `AOS ${waiting}` : 'none in sight'}</span>
          <span class="dl">Altitude</span><span class="dv">{s.altKm} km</span>
          <span class="dl">Propellant</span><span class="dv">{s.dv} m/s · {burnsLeft} {burnsLeft === 1 ? 'burn' : 'burns'}</span>
          <span class="dl">Camera</span><span class="dv" class:bad={s.hits > 0}>{s.shutterOpen ? 'open' : 'covered'} · {RULES.sensorHits - s.hits}/{RULES.sensorHits}</span>
          <span class="dl">Memory</span><span class="dv">{s.stored.length} of {RULES.memory}</span>
        {/if}
      </div>

      <div class="sats">
        <button class="sat" onclick={() => show(LOOKOUT_NORAD)} title="Select and follow {LOOKOUT_NAME}">{LOOKOUT_NAME}</button>
        {#if s.inspector}<button class="sat hostile" onclick={() => show(OBJECT_NORAD)} title="Select and follow {OBJECT_NAME}">{OBJECT_NAME}</button>{/if}
      </div>

      {#if s.inspector && !verdict}
        {@const ins = s.inspector}
        <div class="threat">
          {#if ins.mode === 'dry'}
            <p>Out of propellant. It can no longer follow you.</p>
          {:else}
            <p>
              {#if ins.mode === 'shadow' && ins.rangeKm <= RULES.dazzleKm && !ins.retask}{Math.round(ins.rangeKm)} km, holding. It dazzles the camera over every lit target.
              {:else if ins.mode === 'chase' && ins.retask}{Math.round(ins.rangeKm).toLocaleString('en-US')} km. Its chase is aimed at your old orbit.
              {:else if ins.eta != null}{Math.round(ins.rangeKm).toLocaleString('en-US')} km, closing. Arrives in {clock(ins.eta - s.t)}.
              {:else}{Math.round(ins.rangeKm).toLocaleString('en-US')} km, {ins.closing ? 'closing' : 'drifting away'}.{/if}
            </p>
            <p class="ghost">{shipLine}</p>
          {/if}
        </div>
      {/if}

      {#if !verdict}
        <div class="sec">Orders</div>
        {#if advice}<p class="advice">{advice.text}</p>{/if}
        <div class="orders">
          <Button size="xs" active={advice?.mark === 'burn'} disabled={burnsLeft === 0 || s.altKm + RULES.burnKm > RULES.maxAlt} onclick={() => g.order('raise')}>{ORDER_LABEL.raise}</Button>
          <Button size="xs" active={advice?.mark === 'burn'} disabled={burnsLeft === 0 || s.altKm - RULES.burnKm < RULES.minAlt} onclick={() => g.order('lower')}>{ORDER_LABEL.lower}</Button>
          <Button size="xs" active={advice?.mark === 'cover'} onclick={() => g.order(wantsClosed ? 'shutter-open' : 'shutter-close')}>{wantsClosed ? ORDER_LABEL['shutter-open'] : ORDER_LABEL['shutter-close']}</Button>
        </div>
        {#each s.orders as o, i (i)}
          <div class="row queued">
            <span class="name">{ORDER_LABEL[o.kind]}</span>
            <span class="pill">{s.contact ? 'uplinking' : waiting ? `at AOS` : 'no contact'}</span>
            <button class="x" onclick={() => g.cancelOrder(i)} title="Cancel" aria-label="Cancel {ORDER_LABEL[o.kind]}">&times;</button>
          </div>
        {/each}
      {/if}

      <div class="sec">Targets</div>
      <div class="targets">
        {#each s.sites as site (site.id)}
          <div class="row target {site.state}">
            <span class="name">{site.name}</span>
            {#if ROW_STATE[site.state]}<span class="pill">{ROW_STATE[site.state]}</span>{/if}
          </div>
        {/each}
      </div>

      <div class="sec">Log</div>
      <ol class="log">
        {#each [...s.log].reverse() as l (l.t + l.text)}
          <li class={l.tone}><time>{clock(l.t - (s.t - s.elapsed))}</time><span>{l.text}</span></li>
        {/each}
      </ol>
    {/if}
  </div>
{/snippet}

{#if g.phase !== 'off'}
  {#if uiStore.isMobile}
    <MobileSheet id="command" title="Mission" {icon} {headerExtra} {footer}>
      {@render content()}
    </MobileSheet>
  {:else}
    <DraggableWindow id="mission" title="Mission" {icon} {headerExtra} {footer} bind:open={g.windowOpen} rememberOpen={false} initialX={222} initialY={252}>
      {@render content()}
    </DraggableWindow>
  {/if}
{/if}

<style>
  .mw { width: 268px; font-size: 11px; }
  @media (max-width: 767px) { .mw { width: 100%; font-size: 13px; } }

  .hdr { margin-left: auto; margin-right: 8px; font-size: 10px; color: var(--text-dim); font-variant-numeric: tabular-nums; }

  .brief { margin: 0 0 4px; color: var(--text-muted); line-height: 1.45; }
  .note { margin: 4px 0 0; color: var(--text-ghost); line-height: 1.45; }

  .sec {
    display: flex; align-items: baseline; gap: 6px;
    margin: 10px 0 4px;
    font-size: 10px; color: var(--text-ghost);
    text-transform: uppercase; letter-spacing: 0.5px;
  }
  .sec span { text-transform: none; letter-spacing: 0; margin-left: auto; }
  .est { color: var(--warning-bright); text-decoration: none; cursor: help; letter-spacing: 0.06em; }

  .row { display: flex; align-items: center; gap: 6px; padding: 2px 0; min-height: 20px; }
  .row.check { cursor: pointer; }
  .name { color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .name.dim { color: var(--text-muted); }
  .ghost { color: var(--text-ghost); margin-left: auto; white-space: nowrap; }
  .threat .ghost { margin: 2px 0 0; white-space: normal; }

  .grid {
    display: grid; grid-template-columns: auto 1fr; gap: 2px 10px;
    font-variant-numeric: tabular-nums;
  }
  .dl { color: var(--text-ghost); }
  .dv { color: var(--text-dim); text-align: right; }
  .dv.strong { color: var(--text); }
  .dv.live { color: var(--live); }
  .dv.bad { color: var(--danger-bright); }

  .pill { font-size: 10px; color: var(--text-faint); background: var(--ui-bg); padding: 1px 4px; white-space: nowrap; margin-left: auto; }

  .sats { display: flex; gap: 4px; margin-top: 8px; }
  .sat {
    font: inherit; font-size: 10px; color: var(--text-dim);
    background: none; border: 1px solid var(--border); padding: 2px 6px; cursor: pointer;
  }
  .sat:hover { border-color: var(--border-hover); color: var(--text); }
  .sat.hostile { color: var(--danger-bright); }

  .threat { margin-top: 8px; padding-left: 8px; border-left: 2px solid var(--danger); }
  .threat p { margin: 0; color: var(--text-dim); line-height: 1.45; }

  .advice { margin: 0 0 6px; color: var(--text-dim); line-height: 1.45; }
  .orders { display: flex; flex-wrap: wrap; gap: 4px; }
  .queued { margin-top: 4px; }
  .x { background: none; border: none; color: var(--text-ghost); cursor: pointer; font-size: 14px; line-height: 1; padding: 0 2px; }
  .x:hover { color: var(--danger-bright); }

  .targets { display: grid; grid-template-columns: 1fr 1fr; gap: 0 10px; }
  .target.stored .name { color: var(--text-dim); }
  .target.home .name { color: var(--live); }
  .target.home .pill { color: var(--live); }

  .verdict { margin-bottom: 8px; }
  .vt { font-size: 13px; color: var(--danger-bright); }
  .verdict.won .vt { color: var(--live); }

  .log { list-style: none; margin: 0; padding: 0; max-height: 84px; overflow-y: auto; }
  @media (max-height: 820px) { .log { max-height: 56px; } }
  .log li { display: grid; grid-template-columns: 52px 1fr; gap: 6px; padding: 2px 0; line-height: 1.4; color: var(--text-muted); }
  .log time { color: var(--text-ghost); font-variant-numeric: tabular-nums; }
  .log .good span { color: var(--text); }
  .log .bad span { color: var(--danger-bright); }

  .foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; }
  .hint { font-size: 10px; color: var(--text-ghost); }
</style>
