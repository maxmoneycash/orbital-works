<script lang="ts">
  /**
   * The flagship in the Command window: planning, flying and finishing Roman's
   * flight to L2. It shows the choices of the moment first, each with what it
   * costs, then the readout and the log, out of the same rows, bars and pills
   * as every other mission. What is happening is on the globe, on Roman itself.
   */
  import Button from './shared/Button.svelte';
  import { gameStore, MISSIONS, medalFor } from '../stores/game.svelte';
  import { romanStore, ROMAN } from '../stores/roman.svelte';
  import { programStore } from '../stores/program.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { worldStore } from '../stores/world.svelte';
  import { SAFE_MIN, ROMAN_LAUNCH, type SafeId } from '../game/roman';

  /** The fold the whole Command window shares: what is there to be looked up. */
  let { details, unfold }: { details: boolean; unfold: () => void } = $props();

  const g = gameStore, r = romanStore;
  const s = $derived(r.snap);
  const [GOLD, SILVER] = $derived(g.scenario.years ?? [0, 0]);
  const best = $derived(g.wins[g.scenario.id]);

  function clock(sec: number) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), two = (n: number) => String(n).padStart(2, '0');
    return h ? `${h}:${two(m)}:${two(sec % 60)}` : `${m}:${two(sec % 60)}`;
  }
  const km = (n: number) => Math.round(n).toLocaleString('en-US');
  const n1 = (n: number) => n.toFixed(1);
  const hours = (sec: number) => `${Math.round(sec / 3600)} h`;

  const VERB = { array: 'Open the array and shade', antenna: 'Swing out the antenna', visor: 'Raise the aperture cover' } as const;
  const SAFE: { id: SafeId; name: string }[] = [
    { id: 'antenna', name: 'Point the dish at Earth' },
    { id: 'trackers', name: 'Restart the star trackers' },
    { id: 'wheels', name: 'Hand over to the wheels' },
  ];
  /** Why no order can go up now, if none can. */
  const waiting = $derived(s && !s.contact ? `Next contact in ${clock(s.next)}` : '');
  const open = $derived(s ? s.parts.filter((p) => !p.done) : []);
  const moving = $derived(s?.parts.find((p) => p.moving) ?? null);
  /** The dish never came out: nothing can be photographed until it does. */
  const dishFolded = $derived(!!s && !s.parts.find((p) => p.id === 'antenna')!.done);
  const heating = $derived(s?.parts.find((p) => p.heating != null) ?? null);

  const folded = $derived(dishFolded ? `Pictures come home over the antenna, and it is still folded.${heating || !s || s.contact ? '' : ` ${waiting}.`}` : '');

  /** One line on what to weigh now. */
  const advice = $derived.by(() => {
    if (!s) return '';
    if (s.behind) return 'The clock is turned back, and the flight waits where it was. Any order returns to it.';
    if (s.stage === 'safe') {
      const f = s.safe!;
      if (f.job) return '';
      if (!s.contact) return `Nothing can be sent. ${waiting}.`;
      if (f.rebooting) return `The star trackers are rebooting: ${clock(f.rebooting)}.`;
      if (f.trackers) return 'It knows where it is. Get it off the thrusters.';
      return `Star trackers see again under ${ROMAN.radLimit}%. Try them sooner and they lose 12 minutes.`;
    }
    if (s.stage === 'arrive') return `Light the engine, then cut it at ${n1(s.insertion.shown)} m/s. Every m/s out costs 1.6 to put right, and the burn grows each hour you wait.`;
    if ((s.stage === 'aim' || s.stage === 'shoot') && dishFolded) return folded;
    if (s.stage === 'field') return `Roman may look ${ROMAN.look[0]}° to ${ROMAN.look[1]}° from the Sun. Any nearer and it shines on the optics; any further and the array goes dark.`;
    if (s.stage === 'aim' && s.slew >= 1) return `Swinging by ${s.wobble.toFixed(2)}″. Under 0.10″ the stars stay sharp.`;
    if (s.stage !== 'cruise' || s.busy) return '';
    if (!s.parts[0].done) return 'It is on battery. Heaters drain it nearly twice as fast.';
    if (!s.contact && !heating) return `Nothing can be sent. ${waiting}.`;
    if (!s.coverUp && s.miss > ROMAN.worth) return 'Without the cover, a burn straight at it turns the open optics to the Sun. Two of those end it.';
    if (s.miss > ROMAN.worth && s.sigma >= 0.05) return 'More tracking makes a truer burn. Waiting makes a bigger one.';
    return '';
  });

  const verdict = $derived.by(() => {
    if (!s?.outcome) return null;
    if (s.outcome === 'won') {
      const m = medalFor(g.scenario, s.score);
      const next = m === 'gold' ? '' : s.optics >= ROMAN.sunHit ? ' Its optics have looked at the Sun, which keeps it at bronze.' : ` ${m === 'bronze' ? `Silver is ${SILVER} years, gold` : 'Gold is'} ${GOLD}.`;
      return { title: `Roman is at work · ${m}`, body: `${n1(s.years)} years of propellant left at L2, ${s.day} days after launch.${next}` };
    }
    if (s.outcome === 'lost-power') return { title: 'Roman has gone quiet', body: 'The battery ran flat with the array still folded. Open the array first: everything else runs on it.' };
    if (s.outcome === 'lost-optics') return { title: 'The optics are gone', body: 'Too much sunlight down the barrel. Raise the cover before burning straight at the target, or burn in two legs, and check a field’s angle from the Sun.' };
    if (s.outcome === 'lost-dry') return { title: 'Roman cannot stay at L2', body: `Under ${ROMAN.minYears} year of propellant is left. Every bad pointing and smeared picture costs some: check a field’s angle from the Sun, and wait for it to steady.` };
    return { title: 'Roman missed L2', body: 'It ran out of propellant, or time, to stop. A course error grows every day: burn once tracking is good, look again within days, and get out of safe mode before the contact ends.' };
  });
  /** The whole program, at its end. */
  const flown = $derived(MISSIONS.filter((x) => g.wins[x.id] != null));
  const golds = $derived(flown.filter((x) => medalFor(x, g.wins[x.id]) === 'gold').length);

  function story() { g.close(); if (uiStore.isMobile) uiStore.closeMobileSheet(); worldStore.go({ stop: 'roman', at: 'story' }); }
</script>

{#snippet tank()}
  <div class="tank" class:low={!!s && s.years < SILVER}>
    <span class="dl">Propellant</span>
    <span class="dv">{s ? `${s.dv.toFixed(0)} m/s · ${n1(s.years)} years at L2` : `${ROMAN.startDv} m/s`}</span>
    <div class="bar" role="img" aria-label="Propellant left, with marks at {SILVER} and {GOLD} years">
      <i style="width: {((s?.dv ?? ROMAN.startDv) / ROMAN.startDv) * 100}%"></i>
      <b style="left: {(SILVER * ROMAN.yearDv * 100) / ROMAN.startDv}%"></b><b style="left: {(GOLD * ROMAN.yearDv * 100) / ROMAN.startDv}%"></b>
    </div>
  </div>
{/snippet}

{#snippet progress(label: string, value: string, p: number)}
  <div class="tank">
    <span class="dl">{label}</span><span class="dv">{value}</span>
    <div class="bar live"><i style="width: {Math.min(100, p * 100)}%"></i></div>
  </div>
{/snippet}

{#snippet unfolding()}
  {#if heating}<div class="grid"><span class="dl">{heating.name}</span><span class="dv">{heating.heating! > 0 ? `heating, ${clock(heating.heating!)}` : 'warm, waiting for contact'}</span></div>{/if}
  {#each open.filter((p) => p !== heating) as p (p.id)}
    <button class="course" class:mark={!!s && (s.stage === 'cruise' ? !s.parts[0].done && p.id === 'array' : p.id === 'antenna' && s.stage !== 'arrive')} disabled={!s?.canOrder} onclick={() => r.unfold(p.id)}>
      <span class="name">{VERB[p.id]}</span><span class="dv">{p.heat ? `heat ${hours(p.heat)}` : 'ready'}</span>
    </button>
  {/each}
{/snippet}

{#snippet picture(shown: number)}
  <figure>
    <div class="frame"><img src="/roman/first-light.webp" alt="Roman’s first starlight across its eighteen detectors, each star an unfocused ring" style="clip-path: inset(0 0 {(1 - shown) * 100}% 0)" /></div>
    <figcaption>What Roman’s camera really saw first, in September 2026, on the way out. The stars are rings because it was not in focus yet. NASA Goddard / Tyler Desjardins (STScI)</figcaption>
  </figure>
{/snippet}

<div class="rm" class:phone={uiStore.isMobile}>
  {#if g.phase === 'build' || !s}
    <div class="vt plain">Roman</div>
    <p class="brief">NASA’s Roman Space Telescope is free of its rocket, folded up and on battery. Unfold it, keep it on course, bring it through a solar storm, stop it at L2, 1.5 million km out, and take its first picture.</p>
    <p class="note">What is left in its tanks is how long it can work: gold for {GOLD} years, silver for {SILVER}.{best != null ? ` Your best is ${n1(best)}.` : ''}</p>
    <button class="fold" aria-expanded={details} onclick={unfold}><span>Details</span><svg viewBox="0 0 10 6" width="8" height="5" fill="currentColor" class:rotated={details} aria-hidden="true"><polygon points="0,0 10,0 5,6"/></svg></button>
    {#if details}
    <div class="sec">To know</div>
    <ul>
      <li>Keep the Sun off the optics until the cover is up.</li>
      <li>A course error grows every hour. Tracking tells you how big it is.</li>
      <li>Orders go up only while White Sands, New Norcia or Misasa can hear it.</li>
    </ul>
    <div class="sec">Real and simulated</div>
    <p class="note first">Real: its path as JPL published it to 19 October 2026, its three stations, the Sun, what unfolds, and how near the Sun it may look. Simulated: the path after that, the course error, propellant, battery, heating times, the storm and every burn.</p>
    <p class="note">NASA’s team unfolded it over two days, and its camera saw its first starlight on the way. Here the picture waits for L2. Your upgrades stay with LOOKOUT-1.</p>
    {/if}
    {#if r.failed}<p class="note">Its path did not load. <Button size="xs" onclick={() => r.load()}>Try again</Button></p>{/if}
  {:else}
    {#if verdict}
      <div class="verdict" class:won={s.outcome === 'won'}>
        <div class="vt">{verdict.title}</div>
        <p class="brief">{verdict.body}</p>
      </div>
      {#if s.outcome === 'won'}{@render picture(1)}{/if}
      {#if g.earned?.total}
        <div class="grid paid">
          <span class="dl">Earned</span><span class="dv live">+${g.earned.total}M</span>
          {#each g.earned.lines.length > 1 ? g.earned.lines : [] as l (l.what)}<span class="dl sub">{l.what}</span><span class="dv">${l.pay}M</span>{/each}
          <span class="dl">To spend</span><span class="dv strong">${programStore.funds}M</span>
        </div>
      {/if}
      {#if s.outcome === 'won'}
        <div class="sec">Your program</div>
        <div class="grid">
          <span class="dl">Missions won</span><span class="dv strong">{flown.length} of {MISSIONS.length}</span>
          <span class="dl">Gold</span><span class="dv">{golds} of {MISSIONS.length}</span>
          <span class="dl">Roman’s best</span><span class="dv live">{n1(best ?? s.score)} years</span>
        </div>
        <p class="note">Everything stays open: the missions, the daily, and more years for Roman.</p>
        <p class="note">The real Roman reached L2 on 11 December 2026, and has sent home its first pictures.</p>
        <div class="end"><Button size="sm" active onclick={() => worldStore.go({ stop: 'deep' })}>Fly into its pictures</Button><Button size="sm" onclick={story}>See its story</Button></div>
      {/if}
      {@render tank()}
    {:else}
      {#if (uiStore.isMobile || !details) && s.log.length && !s.insertion.on}
        {@const last = s.log[s.log.length - 1]}
        <p class="latest {last.tone}">{last.text}</p>
      {/if}

      <div class="now" class:alarm={s.stage === 'safe'}>
        {#if s.stage === 'safe' && s.safe}
          {@const f = s.safe}
          <div class="tank rad" class:clear={f.radiation < ROMAN.radLimit}>
            <span class="dl">Radiation</span><span class="dv">{Math.round(f.radiation)}% of the peak</span>
            <div class="bar"><i style="width: {f.radiation}%"></i><b style="left: {ROMAN.radLimit}%"></b></div>
          </div>
          <div class="grid">
            <span class="dl">Contact</span><span class="dv" class:bad={!s.contact}>{s.contact ? `${s.contact} · ${clock(s.passLeft)} left` : `none · ${clock(s.next)}`}</span>
            <span class="dl">Thrusters</span><span class="dv bad">{ROMAN.leak} m/s an hour</span>
          </div>
          {#if advice}<p>{advice}</p>{/if}
          {#if f.job}{@render progress(SAFE.find((x) => x.id === f.job!.id)!.name, clock(f.job.left), f.job.p)}{/if}
          {#each SAFE as o (o.id)}
            {@const done = o.id === 'antenna' ? f.dish : o.id === 'trackers' ? f.trackers : false}
            {#if !(o.id === 'antenna' && !f.hasDish) && f.job?.id !== o.id}
              <button class="course" class:done disabled={done || !!f.job || !s.canOrder || (o.id === 'trackers' && f.rebooting > 0) || (o.id === 'wheels' && !f.trackers)} onclick={() => r.recover(o.id)}>
                <span class="name">{o.name}</span>
                <span class="dv" class:live={done}>{done ? 'done' : o.id === 'wheels' && !f.trackers ? 'needs the trackers' : `${f.minutes[o.id]} min${o.id !== 'antenna' && f.dish && SAFE_MIN[o.id] !== f.minutes[o.id] ? ', by dish' : ''}`}</span>
              </button>
            {/if}
          {/each}
        {:else if moving && s.stage !== 'cruise'}
          {@render progress(moving.name, `${Math.round(moving.p * 100)}%`, moving.p)}
        {:else if s.stage === 'arrive'}
          <p>{advice}</p>
          <button class="course" onclick={() => r.settle()}><span class="name">Light the engine</span><span class="dv strong">{n1(s.insertion.shown)} m/s</span></button>
          {@render unfolding()}
        {:else if s.stage === 'settle'}
          <div class="count"><span class="big">{n1(s.insertion.done)}</span><span class="dl">of {n1(s.insertion.shown)} m/s</span></div>
          <div class="bar cutbar" class:over={s.insertion.done > s.insertion.shown}><i style="width: {Math.min(100, (s.insertion.done / (s.insertion.shown * 1.15)) * 100)}%"></i><b style="left: {100 / 1.15}%"></b></div>
          <div class="cut"><Button size="md" active onclick={() => r.cut()}>Cut the engine</Button></div>
        {:else if s.stage === 'field'}
          {#if dishFolded}<p>{folded}</p>{/if}
          {@render unfolding()}
          <p>{advice}</p>
          {#each s.fields as f (f.id)}
            <button class="course" onclick={() => r.aim(f.id)} title={f.note}><span class="name">{f.name}</span><span class="dv">{Math.round(f.sun)}° from the Sun</span></button>
          {/each}
        {:else if s.stage === 'aim' || s.stage === 'shoot'}
          {#if s.slew < 1}
            {@render progress(`Turning to ${s.field}`, `${Math.round(s.slew * 100)}%`, s.slew)}
          {:else if !s.shooting}
            <p>{advice || `Steady on ${s.field}.`}</p>
            {@render unfolding()}
            <button class="course" class:mark={s.wobble <= 0.1 && !dishFolded} disabled={dishFolded} onclick={() => r.shoot()}><span class="name">Take the picture</span><span class="dv" class:bad={s.wobble > 0.1 && !dishFolded}>{dishFolded ? 'needs the antenna' : s.wobble > 0.1 ? 'will smear' : 'steady'}</span></button>
          {:else if s.expose < 1}
            {@render progress(`Exposing ${s.field}`, `${Math.round(s.expose * 100)}%`, s.expose)}
          {:else}
            {@render progress('First picture', s.contact ? `down to ${s.contact}` : `waiting, ${clock(s.next)}`, s.home)}
            {@render picture(s.home)}
          {/if}
        {:else}
          {#if s.burn}
            {@render progress(s.burn.turning ? 'Turning for the burn' : 'Burning', s.burn.turning ? `${n1(s.burn.dv)} m/s to go` : `${n1(s.burn.done)} of ${n1(s.burn.dv)} m/s`, s.burn.turning ? 0 : s.burn.done / s.burn.dv)}
          {:else if moving}
            {@render progress(moving.name, `${Math.round(moving.p * 100)}%`, moving.p)}
          {:else}
            {#if advice}<p>{advice}</p>{/if}
            {@render unfolding()}
            {#if s.parts[0].done && s.miss > 0.8}
              <button class="course" class:mark={s.coverUp && s.sigma < 0.05 && s.miss > ROMAN.worth} disabled={!s.canOrder || s.direct > s.dv} onclick={() => r.correct(false)}>
                <span class="name">{s.coverUp ? 'Correct the course' : 'Burn straight at it'}</span><span class="dv" class:bad={!s.coverUp}>{n1(s.direct)} m/s{s.coverUp ? '' : ' · Sun in the optics'}</span>
              </button>
              {#if !s.coverUp}
                <button class="course" disabled={!s.canOrder || s.split > s.dv} onclick={() => r.correct(true)}><span class="name">Burn in two legs</span><span class="dv">{n1(s.split)} m/s · shaded</span></button>
              {/if}
            {/if}
            {#if s.parts[0].done && !open.length && s.miss <= ROMAN.worth}<p>On course. Let it fly.</p>{/if}
          {/if}
        {/if}
      </div>

      {#if s.stage !== 'settle'}
        {@render tank()}
        <div class="grid">
          {#if !['field', 'aim', 'shoot'].includes(s.stage)}
            <span class="dl">Off course</span><span class="dv" class:bad={s.miss > 8}>{n1(s.miss)} m/s ±{Math.round(s.sigma * 100)}% · {n1(s.missLater)} tomorrow</span>
          {/if}
          {#if s.stage !== 'safe'}<span class="dl">Link</span><span class="dv" class:live={!!s.contact}>{s.contact ?? `none · ${clock(s.next)}`}</span>{/if}
          {#if s.battery < 50 || (details && (!s.parts[0].done || s.battery < 99))}<span class="dl">Battery</span><span class="dv" class:bad={s.battery < 50}>{Math.round(s.battery)}%{s.parts[0].done ? ', charging' : ''}</span>{/if}
          {#if s.optics >= 30 || (details && s.optics >= 1 && !s.coverUp)}<span class="dl">Sun on the optics</span><span class="dv" class:bad={s.optics >= 30}>{Math.round(s.optics)}% of the limit</span>{/if}
          {#if details}
          <span class="dl">From Earth</span><span class="dv">{km(s.distKm)} km</span>
          <span class="dl">From L2</span><span class="dv">{km(s.l2Km)} km{#if s.simulated}{' '}<abbr title="JPL’s published path ends on 19 October 2026. From there it is flown forward under the gravity of the Earth, the Moon and the Sun.">SIM</abbr>{/if}</span>
          {/if}
        </div>
      {/if}
    {/if}

    {#if s.stage !== 'settle'}
      <button class="fold" aria-expanded={details} onclick={unfold}><span>Details</span><svg viewBox="0 0 10 6" width="8" height="5" fill="currentColor" class:rotated={details} aria-hidden="true"><polygon points="0,0 10,0 5,6"/></svg></button>
      {#if details}<div class="sec">Log</div>
      <ol class="log">
        {#each [...s.log].reverse() as l (l.n)}
          <li class={l.tone}><time>Day {Math.floor((l.t - ROMAN_LAUNCH) / 86400)}</time><span>{l.text}</span></li>
        {/each}
      </ol>{/if}
    {/if}
  {/if}
</div>

<style>
  .rm { display: flex; flex-direction: column; font-variant-numeric: tabular-nums; }
  .vt { font-size: 13px; color: var(--danger-bright); margin-bottom: 2px; }
  .vt.plain { color: var(--text); }
  .won .vt { color: var(--live); }
  .brief { margin: 0 0 4px; color: var(--text-muted); line-height: 1.45; }
  .note { margin: 4px 0 0; color: var(--text-ghost); line-height: 1.45; }
  .note.first { margin-top: 0; }
  ul { list-style: none; margin: 0; padding: 0; color: var(--text-dim); line-height: 1.45; }
  li + li { margin-top: 3px; }
  .fold { display: flex; align-items: center; justify-content: space-between; width: 100%; margin-top: 8px; padding: 5px 0; background: none; border: 0; font: inherit; font-size: 12px; color: var(--text-ghost); text-align: left; cursor: pointer; }
  .fold:hover { color: var(--text-dim); }
  .fold svg { transition: transform 0.15s; }
  .fold svg.rotated { transform: rotate(180deg); }
  .phone .fold { min-height: 44px; }
  @media (prefers-reduced-motion: reduce) { .fold svg { transition: none; } }
  .sec { margin: 10px 0 4px; font-size: 11.5px; color: var(--text-ghost); }

  .latest { margin: 0 0 8px; line-height: 1.45; color: var(--text); }
  .latest.good { color: var(--live); }
  .latest.bad { color: var(--danger-bright); }

  /* The choices of the moment, on the accent rule; in safe mode, on the danger one. */
  .now { padding-left: 8px; border-left: 2px solid var(--accent); margin-bottom: 10px; display: flex; flex-direction: column; gap: 3px; }
  .now.alarm { border-left-color: var(--danger); }
  .now p { margin: 0 0 4px; color: var(--text-dim); line-height: 1.45; }
  .course {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 24px;
    padding: 4px 0; background: none; border: none; border-top: 1px solid var(--border);
    font: inherit; font-variant-numeric: tabular-nums; text-align: left; color: inherit; cursor: pointer;
  }
  .course:hover:not(:disabled) { border-top-color: var(--border-hover); }
  .course:disabled { cursor: default; }
  .course:disabled:not(.done) { opacity: 0.45; }
  .course.mark .name { color: var(--accent); }
  .phone .course { min-height: 44px; }
  .name { color: var(--text); white-space: nowrap; }
  .done .name { color: var(--text-muted); }

  .grid { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; }
  .dl { color: var(--text-ghost); }
  .dl.sub { padding-left: 8px; }
  .dv { color: var(--text-dim); text-align: right; }
  .dv.strong { color: var(--text); }
  .dv.live { color: var(--live); }
  .dv.bad { color: var(--danger-bright); }
  .now .dv.bad { white-space: nowrap; }
  .phone .now .dv.bad { white-space: normal; }
  abbr { color: var(--warning-bright); text-decoration: none; cursor: help; letter-spacing: 0.06em; }

  .tank { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin-bottom: 6px; }
  .bar { grid-column: 1 / 3; position: relative; height: 3px; margin: 3px 0 2px; background: var(--border); }
  .bar i { display: block; height: 100%; background: var(--accent); transition: width 0.25s linear; }
  .bar.live i { background: var(--live); }
  .bar b { position: absolute; top: -2px; width: 1px; height: 7px; margin-left: -1px; background: var(--text-muted); }
  .tank.low .bar i { background: var(--warning-bright); }
  .rad .bar i { background: var(--danger); }
  .rad.clear .bar i { background: var(--live); }

  /* The burn the player cuts: the number large, the mark to cut on. */
  .count { display: flex; align-items: baseline; gap: 6px; }
  .big { font-size: 34px; line-height: 1.1; letter-spacing: -0.03em; color: var(--text); }
  .cutbar { height: 6px; margin: 6px 0; }
  .cutbar i { transition: none; }
  .cutbar b { top: -4px; height: 14px; width: 2px; background: var(--text); }
  .cutbar.over i { background: var(--danger-bright); }
  .cut { margin: 4px 0 2px; }
  .cut :global(button) { width: 100%; justify-content: center; min-height: 36px; }
  .phone .cut :global(button) { min-height: 56px; font-size: 14px; }

  figure { margin: 4px 0 10px; }
  /* The eighteen detectors: the top half of the published frame, without its zoomed insets. */
  .frame { aspect-ratio: 2048 / 960; overflow: hidden; background: var(--ui-bg); }
  .frame img { display: block; width: 100%; aspect-ratio: 1; transition: clip-path 0.25s linear; }
  figcaption { margin-top: 5px; color: var(--text-ghost); line-height: 1.45; }
  .paid { margin-bottom: 4px; }
  .end { display: flex; flex-direction: column; gap: 6px; margin: 8px 0 12px; }
  .end :global(button) { width: 100%; justify-content: center; }
  .phone .end :global(button) { min-height: 44px; }

  .log { list-style: none; margin: 0; padding: 0; max-height: 96px; overflow-y: auto; }
  .log li { display: grid; grid-template-columns: 42px 1fr; gap: 6px; padding: 2px 0; margin: 0; line-height: 1.4; color: var(--text-muted); }
  .log time { color: var(--text-ghost); white-space: nowrap; }
  .phone .log li { grid-template-columns: 58px 1fr; }
  .log .good span { color: var(--text); }
  .log .bad span { color: var(--danger-bright); }
  @media (prefers-reduced-motion: reduce) { .bar i, .frame img { transition: none; } }
</style>
