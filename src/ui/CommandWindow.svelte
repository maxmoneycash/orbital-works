<script lang="ts">
  /**
   * Command: the game's one window, in two views.
   *
   * Career teaches the tracker as a game: steps in five chapters, each done by
   * using one of the tracker's own tools, for XP and levels (career.svelte.ts).
   * Mission runs the satellite operations game. Everything else either view
   * uses is the tracker's own: LOOKOUT-1 and OBJECT A are catalogue satellites
   * (Selection, the info card, orbits, passes), the stations, targets and
   * control ships are marker groups (View, Markers), the clock is Time Control.
   */
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import { createCommandTabs } from './command-panel.svelte';
  import { courseName, imagingAdvice } from './command-advice';
  import MobileSheet from './shared/MobileSheet.svelte';
  import CopyLink from './shared/CopyLink.svelte';
  import { ShareFeedback } from './shared/share-feedback.svelte';
  import Button from './shared/Button.svelte';
  import Checkbox from './shared/Checkbox.svelte';
  import Slider from './shared/Slider.svelte';
  import { ICON_RADAR, ICON_SOUND_ON, ICON_SOUND_OFF } from './shared/icons';
  import { gameStore, RULES, SCENARIOS, MISSIONS, STATIONS, SITES, SHARE_URL, medalFor, LOOKOUT_NAME, LOOKOUT_NORAD, OBJECT_NAME, OBJECT_NORAD } from '../stores/game.svelte';
  import { periodMin } from '../game/sim';
  import { preferences, savedFlag } from '../data/preferences';
  import { timeStore } from '../stores/time.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { worldStore } from '../stores/world.svelte';
  import { soundStore } from '../stores/sound.svelte';
  import { programStore } from '../stores/program.svelte';
  import { UPGRADES, missionPay, nextPrice, nextStep, statsFor, type UpgradeId } from '../game/program';
  import { romanStore } from '../stores/roman.svelte';
  import RomanMission from './RomanMission.svelte';
  import { voyageStore } from '../stores/voyage.svelte';
  import { careerStore, STEPS, CHAPTERS, dailyFor, DAILY_XP } from '../stores/career.svelte';

  const g = gameStore;
  const c = careerStore;
  /** This mission's rules. */
  const R = $derived(g.rules);
  const s = $derived(g.snap);
  const f = $derived(g.forecast);

  $effect(() => { if (uiStore.isMobile ? uiStore.activeMobileSheet === 'command' : g.windowOpen) c.unseen = false; });

  const tabs = createCommandTabs();
  const view = $derived(tabs.view);
  function flightFooter(footer: HTMLDivElement) {
    $effect(() => {
      if (!tabs.confirmingAbandon) return;
      const events = new AbortController();
      const options = { signal: events.signal, capture: true };
      const outside = (event: Event) => {
        if (!event.composedPath().includes(footer)) tabs.cancelAbandon();
      };
      footer.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
            event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        footer.querySelector('button')?.focus({ preventScroll: true });
        tabs.cancelAbandon();
      }, options);
      window.addEventListener('pointerdown', outside, options);
      window.addEventListener('focusin', outside, options);
      window.addEventListener('blur', tabs.cancelAbandon, { signal: events.signal });
      document.addEventListener('visibilitychange', tabs.cancelAbandon, options);
      return () => events.abort();
    });
  }
  // Career, the plan, the flight and the result reuse one scroller.
  function followPhase(panel: HTMLDivElement) {
    let phase = g.phase, tab = view;
    $effect(() => {
      if (tab !== view || (phase !== g.phase && view === 'mission')) (panel.closest('.sheet-body') ?? panel).scrollTop = 0;
      phase = g.phase;
      tab = view;
    });
  }
  let tall = $state(typeof innerHeight === 'number' ? innerHeight : 0);
  /** The readouts, the targets and the log: a press away, and as they were left. */
  let details = $state(savedFlag('orbital_command_details'));
  function unfold() { details = !details; preferences.setItem('orbital_command_details', String(details)); }
  const folds = $derived(uiStore.isMobile || tall < 1040);
  /** Where there is little room the build starts folded: the suggested one can launch as it is. */
  let buildOpen = $state(false);
  $effect(() => { void g.scenario.id; if (g.phase !== 'build') buildOpen = false; });
  /** The satellite's section, folded with it. */
  let craftOpen = $state(false);
  $effect(() => { if (g.phase !== 'build') craftOpen = false; });
  const pg = programStore;
  /** Money, in millions. */
  const money = (n: number) => `$${n}M`;
  /** The satellite's qualities on this mission, one bar each. */
  const stats = $derived(statsFor(g.scenario, g.rules, g.stationLimit));
  /** Prices show once there is money to spend, or something bought: a first mission is planned without them. */
  const selling = $derived(!g.fair && (pg.funds > 0 || pg.bought > 0));
  const TOP = UPGRADES.reduce((n, u) => n + u.prices.length, 0);
  // An upgrade just bought: its bar glows as it grows.
  let bought = $state<UpgradeId | null>(null);
  let boughtTimer = 0;
  function buy(id: UpgradeId) {
    if (!g.buy(id)) return;
    bought = null;
    clearTimeout(boughtTimer);
    requestAnimationFrame(() => (bought = id));
    boughtTimer = window.setTimeout(() => (bought = null), 1800);
  }
  /** After a mission: what the money buys now, and the nearest thing it does not yet. */
  const shop = $derived.by(() => {
    const open = UPGRADES.map((u) => ({ u, price: nextPrice(u, pg.levels) })).filter((x): x is { u: typeof x.u; price: number } => x.price != null).sort((a, b) => a.price - b.price);
    const now = open.filter((x) => x.price <= pg.funds);
    return { now, next: open.find((x) => x.price > pg.funds) ?? null };
  });
  let shopOpen = $state(false);
  /** 21 h 4 min, for a best time. */
  const took = (sec: number) => span(sec / 60);
  /** A mission's best, as its pill says it: the fastest win, or the flagship's years. */
  const bestOf = (sc: (typeof MISSIONS)[number], v: number) => (sc.years ? `${v.toFixed(1)} years` : took(v));
  /** Next event waits while something on Roman is being watched. */
  const romanBusy = $derived.by(() => {
    const r = romanStore.snap;
    if (!r || r.behind) return false;
    // At L2 with the dish still folded there is something to wait for: a station, or its hinge.
    return r.watching || (!r.idle && (r.stage === 'field' || (r.stage === 'shoot' && !r.shooting)));
  });

  // The chapters: the one being taught is open; others open on a click.
  let expanded = $state(new Set<number>());
  const chapterOpen = (ch: number) => ch === c.chapter ? !expanded.has(-1 - ch) : expanded.has(ch);
  function toggleChapter(ch: number) {
    const key = ch === c.chapter ? -1 - ch : ch, next = new Set(expanded);
    if (next.has(key)) next.delete(key); else next.add(key);
    expanded = next;
  }
  // A step just done is named for a few seconds.
  let fresh = $state<{ title: string; xp: number; level: number | null; unlocked: string[] } | null>(null);
  $effect(() => {
    const r = c.recent;
    if (!r) return;
    fresh = { title: r.id === 'daily' ? 'Daily challenge' : STEPS.find((x) => x.id === r.id)?.title ?? '', xp: r.xp, level: r.level, unlocked: r.unlocked };
    // A level up stays a little longer: it may have opened a mission.
    const t = setTimeout(() => (fresh = null), r.level || r.unlocked.length ? 10000 : 6000);
    return () => clearTimeout(t);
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
    min = Math.round(min); // before it is split, or 14 h 59.6 min reads 14 h 60 min
    const h = Math.floor(min / 60), m = min % 60;
    return h ? `${h} h ${m} min` : `${m} min`;
  }

  const ORDER_LABEL = { 'raise': `Raise ${RULES.burnKm} km`, 'lower': `Lower ${RULES.burnKm} km`, 'trim-up': `Trim +${RULES.trimKm} km`, 'trim-down': `Trim −${RULES.trimKm} km`, 'shutter-close': 'Close cover', 'shutter-open': 'Open cover' } as const;
  const WHY = { 'dark': 'dark all mission', 'out of reach': 'never under the camera', 'not in time': 'no contact in time' } as const;

  const burnsLeft = $derived(s ? Math.floor(s.dv / R.burnDv) : 0);
  const coverPending = $derived(s?.orders.some(o => o.kind === 'shutter-close' || o.kind === 'shutter-open'));
  const waiting = $derived(s && !s.contact && s.nextContact ? `${s.nextContact.name} in ${clock(s.nextContact.at - s.t)}` : null);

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
    // Every chase spends its propellant: the way to be rid of it is to make it chase until it runs dry.
    const fuel = ins.chasesLeft > 0 ? `Propellant for ${ins.chasesLeft === 1 ? 'one more chase' : `${ins.chasesLeft} more chases`}.`
      : ins.retask ? 'No propellant left to follow you.' : 'No propellant left: after your next burn it cannot follow.';
    const next = ins.nextContact;
    if (!next) return `No control ship in sight for hours. ${fuel}`;
    const ship = next.name.replace('Control ship ', ''), now = next.at <= s.t, wait = clock(next.at - s.t);
    if (ins.retask) return `${now ? `Hearing from ${ship} now.` : `It cannot follow until it passes ${ship}, in ${wait}.`} ${fuel}`;
    return `${now ? `It is taking orders from ${ship} now.` : `Its next orders come over ${ship}, in ${wait}.`} ${fuel}`;
  });

  /** How far off the target was when the chase for it began, degrees: the widest gap seen since. */
  let rvStart = $state(1), rvFor = '';
  $effect(() => {
    const rv = s?.rv;
    if (!rv) { rvFor = ''; return; }
    const key = `${g.scenario.id}|${rv.idx}|${Math.round((s?.t ?? 0) - (s?.elapsed ?? 0))}`, gap = Math.max(0.5, Math.abs(rv.gapDeg));
    if (key !== rvFor) { rvFor = key; rvStart = gap; } else if (gap > rvStart) rvStart = gap;
  });

  /** A rendezvous with nothing to send: the plan holds or its burns are queued, so the next move is to run the clock. */
  const rvIdle = $derived(!!s?.rv && !s.outcome && (s.orders.length > 0 || (!!s.rv.plan && s.rv.plan.kind !== 'match' && Math.abs(s.rv.plan.altKm - s.altKm) < 1)));

  /** Don't suggest a course while the clock is jumping or looking back. */
  const behind = $derived(g.behind);
  const advice = $derived(s && !s.outcome && !s.rv && !timeStore.warping && !behind ? imagingAdvice(s, R) : null);
  const paused = $derived(timeStore.paused && !timeStore.warping);
  const sendOnResume = $derived(paused && !behind && !!s?.orders.length && !!s.contact && !s.jammed);
  const goOn = $derived(behind || (!sendOnResume && !timeStore.warping && (s?.rv ? rvIdle : !advice || advice.mark === 'skip')));

  /** The end of a mission comes up by itself, under a finger that is pressing Next event: what would leave it waits a moment. */
  let settled = $state(true);
  $effect(() => { if (g.phase !== 'over') return; settled = false; const t = setTimeout(() => (settled = true), 1600); return () => { clearTimeout(t); settled = true; }; });
  const upNext = $derived(g.phase === 'over' && (g.isFlagship ? romanStore.snap?.outcome : s?.outcome) === 'won' ? MISSIONS.find((m) => g.wins[m.id] == null && !g.locked(m, c.level)) ?? null : null);
  const finalTarget = $derived.by(() => {
    const targets = g.scenario.targets;
    return targets?.[targets.length - 1]?.name ?? 'the target';
  });
  const verdict = $derived.by(() => {
    if (!s?.outcome) return null;
    if (s.rv || g.isRendezvous) {
      if (s.outcome === 'won') return { title: `Mission complete · ${medalFor(g.scenario, s.elapsed)}`, body: `Alongside ${finalTarget} in ${span(s.elapsed / 60)}, with ${s.dv} m/s left.${medalLine(s.elapsed)}` };
      return { title: 'Out of time', body: `${R.hours} h ran out${s.rv ? ` ${Math.abs(s.rv.gapDeg).toFixed(1)}° from ${s.rv.name}` : ''}. Start further below it to close faster, and send the plan's burns at the contact it names.` };
    }
    if (s.outcome === 'won') return { title: `Mission complete · ${medalFor(g.scenario, s.elapsed)}`, body: `${R.goal} targets home in ${span(s.elapsed / 60)}, with ${s.dv} m/s left and ${R.sensorHits - s.hits} of ${R.sensorHits} camera lives.${R.chases < RULES.chases ? ` ${OBJECT_NAME} will be back with fuel for two chases.` : medalLine(s.elapsed)}` };
    if (s.outcome === 'lost-sensor') return { title: 'Camera lost', body: `Dazzled ${R.sensorHits} times with ${s.home} of ${R.goal} home. Burn or close the cover during the contact when ${OBJECT_NAME} first shows up.` };
    if (!s.shutterOpen) return { title: 'Out of time', body: `${R.hours} h ran out with ${s.home} of ${R.goal} home and the camera covered. Open it again once ${OBJECT_NAME} is clear.` };
    return { title: 'Out of time', body: `${R.hours} h ran out with ${s.home} of ${R.goal} home. A steeper, higher orbit reaches more targets${g.stationLimit > 1 ? '; a second station brings pictures down sooner' : ', and a station near a pole sees it more often'}.` };
  });

  /** What the next medal up would have taken. */
  function medalLine(sec: number) {
    const m = g.scenario.medals;
    if (!m) return '';
    const got = medalFor(g.scenario, sec);
    return got === 'gold' ? '' : ` Gold is under ${m[0]} h${got === 'bronze' ? `, silver under ${m[1]} h` : ''}.`;
  }

  // Competing legacy saves are the only case where resuming a flight
  // retires another one. Choosing a row alone never changes storage.
  let keep = $state<'lookout' | 'roman' | null>(null);
  $effect(() => {
    const open = uiStore.isMobile ? uiStore.activeMobileSheet === 'command' : g.windowOpen;
    if (!open || g.phase !== 'choose' || view !== 'mission' || worldStore.stop !== 'earth') keep = null;
  });

  const links = new ShareFeedback();
  // An answer from a system sheet must still belong to the visible result.
  $effect(() => {
    if (g.phase !== 'over' || view !== 'mission' || worldStore.stop !== 'earth') return;
    if (uiStore.isMobile ? uiStore.activeMobileSheet === 'command' : g.windowOpen) return () => links.clear();
  });
  function send(title: string, text: string, url: string) {
    return links.send({ title, text, url }, uiStore.isMobile);
  }
  async function share() {
    if (g.isFlagship) {
      const r = romanStore.snap;
      if (r) await send('Roman, on Orbital Works', r.outcome === 'won' ? `I flew the Roman Space Telescope to L2 on Orbital Works, with ${r.years.toFixed(1)} years of propellant left.` : 'I tried to fly the Roman Space Telescope to L2 on Orbital Works, and lost it. Can you do better?', SHARE_URL);
      return;
    }
    if (!s) return;
    const text = s.outcome !== 'won' && g.isRendezvous
      ? `${R.hours} hours weren't enough to catch ${s.rv?.name ?? 'the target'} on ${g.scenario.name}. Can you do it?`
      : s.outcome === 'won' && g.isRendezvous
      ? `I won ${g.scenario.name} on Orbital Works: alongside ${finalTarget} in ${span(s.elapsed / 60)}, steering only when a ground station could see me.`
      : s.outcome === 'won'
      ? `I won ${g.scenario.name} on Orbital Works: ${R.goal} targets home in ${span(s.elapsed / 60)} with a hostile inspector on my tail.`
      : `${s.home} of ${R.goal} targets home before ${s.outcome === 'lost-sensor' ? 'a hostile inspector blinded my satellite' : 'time ran out'}. Can you do better?`;
    // The link sets up the same mission, build and launch moment, so a friend flies the same sky.
    const url = g.challengeUrl();
    // A link always flies the standard bus, so say so when this run did not.
    const standard = g.craft.id === 'standard' && !Object.values(g.levels).some(Boolean);
    const dare = s.outcome !== 'won' ? '' : standard ? ' Same orbit, same sky: can you beat it?' : ` I flew ${g.craft.name}${Object.values(g.levels).some(Boolean) ? ' with upgrades' : ''}; the link gives you the standard satellite in the same sky.`;
    await send(`${g.scenario.name}, on Orbital Works`, `${text}${dare}`, url);
  }

  const show = (norad: number) => uiStore.onLockCameraToSat?.(norad);
  /** The courses: what each does for the pictures. The one that finishes soonest is the one to beat. */
  const courses = $derived.by(() => {
    if (!s || s.rv || s.outcome) return [];
    const ins = s.inspector, hunted = !!ins && ins.mode === 'chase' && !ins.retask && ins.eta != null;
    const list = s.courses.map((c) => {
      const altKm = c.altKm, hold = altKm === s.altKm;
      const label = hold ? `Hold ${altKm} km` : `${courseName(s.altKm, altKm)} · ${c.dv} m/s`;
      // Holding while it closes ends one way, before the pictures do.
      const caught = hold && hunted && (c.at ?? Infinity) > ins!.eta! ? `caught in ${span((ins!.eta! - s.t) / 60)}` : hold && ins?.mode === 'shadow' && !ins.retask ? 'dazzled at every target' : '';
      const result = caught || (c.at != null ? span((c.at - s.t) / 60) : `${c.home} home by the end`);
      return { altKm, label, result, bad: !!caught, at: caught ? null : c.at };
    });
    const first = Math.min(...list.map((c) => c.at ?? Infinity));
    return list.map((c) => ({ ...c, soonest: c.at != null && c.at === first }));
  });
  // On a short sheet, put the actual burn within reach of the warning.
  const recommended = $derived.by(() => {
    const action = advice;
    return uiStore.isMobile && action?.mark === 'burn' ? courses.find(c => c.altKm === action.altKm) : null;
  });
  /** Nobody is after you and no height finishes sooner to speak of: there is nothing to choose, so the courses fold to a line. */
  const cruising = $derived.by(() => {
    if (!s || s.orders.length || courses.length < 2 || (s.inspector && s.inspector.mode !== 'dry' && !s.inspector.retask)) return null;
    const hold = courses.find((c) => c.altKm === s.altKm);
    if (hold?.at == null) return null;
    return hold.at - Math.min(...courses.map((c) => c.at ?? Infinity)) <= SAME_SEC ? hold : null;
  });
  /** Courses that finish within this of each other are the same to a player, seconds. */
  const SAME_SEC = 20 * 60;
  let coursesOpen = $state(false);
  $effect(() => { if (!cruising) coursesOpen = false; });
  const BURNS = ['raise', 'lower', 'trim-up', 'trim-down'] as const;
  /** 12.4° ahead, or 3.1° behind. */
  const gapWords = (deg: number) => `${Math.abs(deg).toFixed(Math.abs(deg) < 10 ? 2 : 1)}° ${deg >= 0 ? 'ahead' : 'behind'}`;
  /** Propellant a burn costs now (twice with a module aboard). */
  const cost = (kind: 'raise' | 'lower' | 'trim-up' | 'trim-down') => ((kind === 'raise' || kind === 'lower') ? R.burnDv : R.trimDv) * (s?.rv?.carrying ? R.carry : 1);
  const canBurn = (kind: 'raise' | 'lower' | 'trim-up' | 'trim-down') => {
    if (!s) return false;
    const km = (kind === 'raise' || kind === 'lower') ? R.burnKm : R.trimKm, up = kind === 'raise' || kind === 'trim-up';
    return s.dv >= cost(kind) && (up ? s.altKm + km <= R.maxAlt : s.altKm - km >= R.minAlt);
  };
  const ROW_STATE = { open: '', stored: 'on board', home: 'home' } as const;
</script>

{#snippet icon()}<span class="title-icon">{@html ICON_RADAR}</span>{/snippet}
{#snippet headerExtra()}
  <div class="views">
    {#if g.isFlagship && g.phase === 'ops' && romanStore.snap}<span class="hdr" title="Days since launch">Day {romanStore.snap.day}</span>
    {:else if s && g.phase === 'ops'}<span class="hdr" title="Mission time left">{clock(s.left)}</span>{/if}
    <Button size="xs" variant="ghost" active={view === 'career'} onclick={tabs.showCareer}>Career</Button>
    <Button size="xs" variant="ghost" active={view === 'mission'} onclick={tabs.showMission}>Mission</Button>
    <button class="snd" class:off={!soundStore.on} aria-pressed={soundStore.on} aria-label="Sound" title={soundStore.on ? 'Sound on' : 'Sound off'} onclick={() => soundStore.toggle()}>{@html soundStore.on ? ICON_SOUND_ON : ICON_SOUND_OFF}</button>
  </div>
{/snippet}
{#snippet footer()}
  {#if view === 'career'}{:else if g.phase === 'choose'}
    <div class="foot">
      <span role="status" class="dim">{keep ? 'The other save will be deleted once this flight opens.' : 'Choose a flight to keep.'}</span>
      <Button size="sm" active={!!keep} disabled={!keep} onclick={() => { if (keep) void g.chooseFlight(keep); }}>Resume</Button>
    </div>
  {:else if g.phase === 'build' && !g.inFlight}
    <div class="foot">
      <Button size="xs" variant="ghost" onclick={() => g.close()}>Missions</Button>
      {#if g.isFlagship}<Button size="sm" active disabled={!romanStore.ready} onclick={() => g.flyRoman()}>Take over</Button>
      {:else}<Button size="sm" active disabled={!g.stations.length} onclick={() => (g.byStarship ? (uiStore.starship = 'launch') : g.launch())}>Launch</Button>{/if}
    </div>
  {:else if g.inFlight}
    <div class="foot" use:flightFooter>
      <Button size={tabs.confirmingAbandon ? 'sm' : 'xs'} variant={tabs.confirmingAbandon ? 'default' : 'ghost'}
        active={tabs.confirmingAbandon} aria-expanded={tabs.confirmingAbandon} onclick={tabs.toggleAbandon}>{tabs.confirmingAbandon ? 'Cancel' : 'Abandon'}</Button>
      {#if tabs.confirmingAbandon}
        <Button size="sm" variant="danger" onclick={tabs.confirmAbandon}>Discard flight</Button>
      {:else if romanStore.restoring}
        {#if romanStore.failed}<Button size="sm" active onclick={() => romanStore.load()}>Try again</Button>{/if}
      {:else if g.isFlagship && paused && !romanStore.snap?.behind}
        <Button size="sm" active onclick={() => timeStore.togglePause()}>Resume</Button>
      {:else if g.isFlagship}<Button size="sm" active={!!romanStore.snap?.idle || !!romanStore.snap?.behind} disabled={timeStore.warping || romanBusy} onclick={() => romanStore.next()} title="Fly on to the next thing that happens or needs deciding">{romanStore.snap?.behind ? 'Back to the flight' : 'Next event'}</Button>
      {:else}
        <span class="pair">
          <Button size="sm" class="pause" active={sendOnResume} onclick={() => timeStore.togglePause()}>{paused ? 'Resume' : 'Pause'}</Button>
          <Button size="sm" active={goOn} disabled={timeStore.warping} onclick={() => g.skip()}
            title={behind ? 'Return the clock to the mission' : 'Jump the clock to the next thing that happens or needs deciding. It rests on each picture; press again to go on'}>{behind ? 'Back to flight' : 'Next event'}</Button>
        </span>
      {/if}
    </div>
  {:else if g.phase === 'over'}
    <div class="foot">
      <Button size="xs" variant="ghost" onclick={share}>{links.copied ? 'Copied' : 'Share'}</Button>
      <span class="pair">
        <Button size="xs" variant="ghost" disabled={!settled} onclick={() => g.close()}>Missions</Button>
        {#if upNext}
          <Button size="xs" variant="ghost" disabled={!settled} onclick={() => g.restart()}>Fly again</Button>
          <Button size="sm" active={settled} disabled={!settled} title={upNext.brief} onclick={() => { const id = upNext.id; g.close(); g.open(id); }}>Next: {upNext.name}</Button>
        {:else}<Button size="sm" active={settled} disabled={!settled} onclick={() => g.restart()}>Fly again</Button>{/if}
      </span>
    </div>
  {/if}
{/snippet}

{#snippet statRows(sell: boolean)}
  <div class="stats">
    {#each stats as x (x.id)}
      {@const u = UPGRADES.find((y) => y.id === x.id)!}
      {@const price = nextPrice(u, pg.levels)}
      <div class="stat">
        <span class="dl">{x.label}</span>
        <span class="dv">{x.value}</span>
        <div class="bar" class:lit={bought === x.id} role="img" aria-label="{x.label}: {x.value}"><i style="width: {x.bar * 100}%"></i><b style="left: {x.standard * 100}%"></b></div>
        {#if sell}<span class="buy">{#if price == null}<span class="pill">top</span>{:else}<Button size="xs" active={price <= pg.funds} disabled={price > pg.funds} title="{u.name}: {nextStep(u, pg.levels, g.isRendezvous)}, for {money(price)}" onclick={() => buy(u.id)}>{nextStep(u, pg.levels, g.isRendezvous)} · {money(price)}</Button>{/if}</span>{/if}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet shopRows()}
  {#each shop.now as { u, price } (u.id)}
    <div class="row sale">
      <span class="name">{u.name}</span>
      <span class="ghost">{nextStep(u, pg.levels)}</span>
      <Button size="xs" active onclick={() => buy(u.id)}>Buy · {money(price)}</Button>
    </div>
  {/each}
  {#if shop.next}
    <div class="row sale">
      <span class="name dim">{shop.next.u.name}</span>
      <span class="ghost">{nextStep(shop.next.u, pg.levels)}</span>
      <span class="pill">{money(shop.next.price - pg.funds)} to go</span>
    </div>
  {:else if !shop.now.length}
    <p class="note">Every upgrade is bought.</p>
  {/if}
{/snippet}

{#snippet satellite()}
  <div class="sec">Satellite <span class:live={!g.fair && pg.affordable.length > 0}>{selling ? `${money(pg.funds)} to spend` : ''}</span></div>
  {#if g.fair}
    <p class="note first">Everyone flies the standard bus here, with no upgrades, so times compare.</p>
  {:else}
    <div class="craft">
      {#each pg.fleet as x (x.id)}
        <Button size="xs" active={g.craft.id === x.id} aria-pressed={g.craft.id === x.id} title={x.note} onclick={() => g.chooseCraft(x.id)}>{x.label ?? x.name}</Button>
      {/each}
    </div>
    <p class="note">{g.craft.note}</p>
  {/if}
  {@render statRows(selling)}
{/snippet}

{#snippet career()}
  {@const p = c.progress}
  <div class="level">
    <span class="lv">Level {c.level}</span>
    <span class="xp">{p.toNext ? `${c.xp} / ${c.xp + p.toNext} XP` : `${c.xp} XP`}</span>
  </div>
  <div class="bar" class:lit={!!fresh} class:up={!!fresh?.level} role="progressbar" aria-label="XP into level {c.level}" aria-valuemin="0" aria-valuemax={p.span} aria-valuenow={p.into}><i style="width: {Math.min(100, (p.into / p.span) * 100)}%"></i></div>
  {#if fresh}
    <p class="fresh">+{fresh.xp} XP · {fresh.title}</p>
    {#if fresh.level || fresh.unlocked.length}<p class="fresh up">{[fresh.level ? `Level ${fresh.level}` : '', fresh.unlocked.length ? `${fresh.unlocked.join(' and ')} unlocked` : ''].filter(Boolean).join(' · ')}</p>{/if}
  {/if}

  {@const d = dailyFor()}
  {@const dsc = SCENARIOS.find((x) => x.id === d.id)}
  {@const dbest = c.dailies[d.key]}
  <div class="daily">
    <div class="what">
      <span class="name">Daily · {dsc?.name}</span>
      {#if dbest != null}<span class="how">Won in {took(dbest)}</span>{/if}
    </div>
    <Button size="xs" disabled={g.inFlight} title={g.inFlight ? 'Finish or abandon the mission under way first' : 'Today’s challenge: the same sky and satellite for everyone'} onclick={() => c.flyDaily()}>Fly</Button>
    <span class="pill" class:won={dbest != null}>{dbest != null ? 'won' : `+${DAILY_XP}`}</span>
  </div>

  {#each CHAPTERS as name, ch (name)}
    {@const steps = STEPS.filter((x) => x.chapter === ch)}
    {@const n = steps.filter((x) => c.done.includes(x.id)).length}
    {@const isOpen = chapterOpen(ch)}
    {@const next = steps.find((x) => !c.done.includes(x.id))?.id}
    <button class="chapter" class:now={ch === c.chapter} class:complete={n === steps.length} aria-expanded={isOpen} onclick={() => toggleChapter(ch)}>
      <span>{name}</span>
      <span class="count">{n}/{steps.length}</span>
      <svg viewBox="0 0 10 6" width="8" height="5" fill="currentColor" class:rotated={isOpen} aria-hidden="true"><polygon points="0,0 10,0 5,6"/></svg>
    </button>
    {#if isOpen}
      {#each steps as step (step.id)}
        {@const done = c.done.includes(step.id)}
        {@const now = !done && (c.guiding === step.id || (c.guiding == null && step.id === next))}
        {@const hint = uiStore.isMobile ? step.hint.replace('Double-click', 'Double-tap') : step.hint}
        <div class="step" class:done class:now class:guiding={c.guiding === step.id}>
          <i class="tick" aria-hidden="true"></i>
          <div class="what">
            {#if !done && !c.locked(step) && (step.show || step.point)}<button class="name" title={now ? undefined : hint} onclick={() => (c.guiding === step.id ? c.stopGuide() : c.guide(step.id))}>{step.title}</button>{:else}<span class="name">{step.title}</span>{/if}
            {#if now}<span class="how">{hint}</span>{/if}
          </div>
          {#if !done && c.locked(step)}<span class="pill">{c.locked(step)}</span>
          {:else if c.guiding === step.id}<Button size="xs" active title="Stop the guide (Esc)" onclick={() => c.stopGuide()}>Stop</Button>
          {:else if now && (step.show || step.point)}<Button size="xs" title="Ring the control that does it" onclick={() => c.guide(step.id)}>Show</Button>{/if}
          {#if !done}<span class="pill">+{step.xp}</span>{/if}
        </div>
      {/each}
    {/if}
  {/each}
{/snippet}

{#snippet content()}
  <div class="mw" use:followPhase class:phone={uiStore.isMobile} class:ops={view === 'mission' && !!s && (g.phase === 'ops' || g.phase === 'over')}>
    {#if view === 'career'}
      {@render career()}
    {:else if g.phase === 'choose'}
      <div class="vt plain">Two saved flights</div>
      {#each (['lookout', 'roman'] as const) as flight}
        <button class="mission" aria-pressed={keep === flight} onclick={() => keep = flight}>
          <span class="row">
            <span class="name">{flight === 'roman' ? 'Roman' : g.savedMission}</span>
            <span class="pill" class:won={keep === flight}>{keep === flight ? 'Selected' : 'Select'}</span>
          </span>
        </button>
      {/each}
    {:else if g.phase === 'off'}
      <button class="mission sky" onclick={() => worldStore.go({ stop: 'deep' })}>
        <img src="{import.meta.env.BASE_URL}voyage/strip.webp?v=4" alt="" width="330" height="90" />
        <span class="row"><span class="name">Fly into deep space</span>{#if voyageStore.golds}<span class="pill won">{voyageStore.golds} gold</span>{/if}<span class="pill" class:won={voyageStore.all === voyageStore.outOf}>{voyageStore.all} of {voyageStore.outOf} found</span></span>
      </button>
      <button class="chapter now" aria-expanded={shopOpen} onclick={() => (shopOpen = !shopOpen)}>
        <span>Upgrades</span>
        <span class="count" class:live={pg.affordable.length > 0}>{money(pg.funds)} · {pg.bought}/{TOP}</span>
        <svg viewBox="0 0 10 6" width="8" height="5" fill="currentColor" class:rotated={shopOpen} aria-hidden="true"><polygon points="0,0 10,0 5,6"/></svg>
      </button>
      {#if shopOpen}{@render shopRows()}{/if}
      {#each MISSIONS as sc (sc.id)}
        {@const locked = g.challenged === sc.id ? null : g.locked(sc, c.level)}
        {@const best = g.wins[sc.id]}
        <button class="mission" class:flagship={!!sc.years} disabled={!!locked} title={sc.brief} onclick={() => g.open(sc.id)}>
          <span class="row">
            <span class="name">{sc.name}</span>
            {#if locked}<span class="pill">{locked}</span>
            {:else if best != null}<span class="pill won">{medalFor(sc, best)} · {bestOf(sc, best)}</span>
            {:else}<span class="pill">{money(missionPay(sc))}</span>{/if}
          </span>
        </button>
      {/each}
    {:else if romanStore.restoring}
      <div class="vt plain">Roman</div>
      <p class="brief" role="status">{romanStore.failed ? 'Roman’s path didn’t load. Your flight is still saved.' : 'Restoring your saved flight…'}</p>
    {:else if g.isFlagship}
      <RomanMission {details} {unfold} />
    {:else if g.phase === 'build'}
      <div class="vt plain">{g.scenario.name}</div>
      <p class="brief">{g.scenario.brief}</p>
      {#if g.scenario.medals}<p class="note">{`Gold under ${g.scenario.medals[0]} h · silver under ${g.scenario.medals[1]} h${g.wins[g.scenario.id] != null ? ` · your best ${took(g.wins[g.scenario.id])}` : ''}`}</p>{/if}

      {#if folds && !craftOpen}
        <button class="buildline" onclick={() => (craftOpen = true)}>
          <span class="satellite-name">{g.craft.label ?? g.craft.name}{g.fair ? ', the same for everyone' : ''}</span>
          <span class="change" class:live={!g.fair && pg.affordable.length > 0}>{g.fair ? 'See' : pg.affordable.length ? `${money(pg.funds)} to spend` : 'Change'}</span>
        </button>
      {:else}
        {@render satellite()}
      {/if}

      {#if folds && !buildOpen}
        <!-- On a phone or a short screen: the build in one line, ready to launch; the sliders and stations fold away. -->
        <button class="buildline" onclick={() => (buildOpen = true)}>
          <span>{g.isRendezvous ? `Start ${g.altKm} km` : `${g.altKm} km · ${g.incDeg}°`} · {g.stations.map((id) => STATIONS.find((x) => x.id === id)?.name).join(', ') || 'no stations'}</span>
          <span class="change">Change</span>
        </button>
      {:else}
      <div class="sec">Orbit</div>
      {#if g.isRendezvous}
        <Slider label="Start altitude" value={g.altKm} display="{g.altKm} km · {periodMin(g.altKm).toFixed(0)} min" min={400} max={800} step={25} oninput={(e) => g.setBuild({ altKm: +(e.currentTarget as HTMLInputElement).value })} />
        <div class="grid">
          <span class="dl">Plane</span><span class="dv">{g.buildIncDeg}°, shared with {(g.scenario.targets ?? []).map((x) => x.name).join(' and ')}</span>
          {#each g.scenario.targets ?? [] as x (x.id)}
            <span class="dl">{x.name}</span><span class="dv">{gapWords(x.aheadDeg)} · {x.altKm} km</span>
          {/each}
        </div>
      {:else}
        <Slider label="Altitude" value={g.altKm} display="{g.altKm} km · {periodMin(g.altKm).toFixed(0)} min" min={400} max={800} step={25} oninput={(e) => g.setBuild({ altKm: +(e.currentTarget as HTMLInputElement).value })} />
        <Slider label="Inclination" value={g.incDeg} display="{g.incDeg}°" min={30} max={98} step={1} oninput={(e) => g.setBuild({ incDeg: +(e.currentTarget as HTMLInputElement).value })} />
      {/if}

      <div class="sec">Stations <span>choose {g.stationLimit}</span></div>
      {#each STATIONS as st (st.id)}
        {@const on = g.stations.includes(st.id)}
        <label class="row check">
          <Checkbox size="sm" checked={on} onchange={() => g.toggleStation(st.id)} />
          <span class="name" class:dim={!on}>{st.name}</span>
          <span class="ghost">{st.note}</span>
        </label>
      {/each}

      {/if}

      <label class="row check">
        <Checkbox size="sm" checked={g.byStarship} onchange={() => g.setByStarship(!g.byStarship)} />
        <span class="name" class:dim={!g.byStarship}>Watch the Starship launch</span>
      </label>

      <div class="sec" title="Estimated by flying this orbit forward {R.hours} h with no opposition">Forecast</div>
      {#if f && g.isRendezvous}
        {@const first = g.scenario.targets?.[0]}
        <div class="grid">
          <span class="dl">Closing</span><span class="dv">{f.closingDegMin != null ? `${(f.closingDegMin).toFixed(3)}°/min` : '—'}</span>
          <span class="dl">Reach {first?.name}</span><span class="dv">{f.approachMin != null ? `about ${span(f.approachMin)}` : 'not closing'}</span>
          <span class="dl">Contacts</span><span class="dv">{f.contacts}</span>
          <span class="dl">Longest wait</span><span class="dv">{span(f.longestGapMin)}</span>
        </div>
        <p class="note">{f.approachMin == null ? `At this height it pulls away. Start below ${first?.name} to catch it.` : 'Lower is faster. Starting further below closes sooner but costs more to climb back.'}</p>
      {:else if f}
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
      {#if !verdict && s.log.length}
        <!-- The log is far below: the latest entry, what stopped the clock, sits on top. -->
        {@const last = s.log[s.log.length - 1]}
        <p class="latest {last.tone}">{last.text}</p>
      {/if}
      {#if verdict}
        <div class="verdict" class:won={s.outcome === 'won'}>
          <div class="vt">{verdict.title}</div>
          <p class="note">{verdict.body}</p>
        </div>
        {#if g.earned?.total}
          <div class="paid">
            <span class="dl">Earned</span><span class="dv live">+{money(g.earned.total)}</span>
            {#each g.earned.lines.length > 1 ? g.earned.lines : [] as l (l.what)}<span class="dl sub">{l.what}</span><span class="dv">{money(l.pay)}</span>{/each}
            <span class="dl">To spend</span><span class="dv strong">{money(pg.funds)}</span>
          </div>
        {/if}
        <div class="shop">
          <div class="sec">Upgrades <span>{pg.bought} of {TOP}</span></div>
          {@render shopRows()}
        </div>
      {/if}

      {#if s.rv}
        {@const rv = s.rv}
        <!-- The same place as the pictures' marks: how much of the way to it is behind you. -->
        <div class="goal">
          <span class="closing" aria-hidden="true"><i style="width: {(verdict && s.outcome === 'won' ? 1 : Math.max(0, 1 - Math.abs(rv.gapDeg) / rvStart)) * 100}%"></i></span>
          <span class="name">{s.outcome === 'won' ? `Alongside ${rv.name}` : `${rv.name} is ${gapWords(rv.gapDeg)}`}</span>
          {#if rv.total > 1 && !verdict}<span class="ghost">{rv.idx + 1} of {rv.total}</span>{/if}
        </div>
        {#if !verdict && !details}<p class="brisk">{s.contact ? s.contact : waiting ? `Contact ${waiting}` : 'No contact'} · {s.dv} m/s</p>{/if}
        {#if details}<div class="grid">
          <span class="dl">Target</span><span class="dv strong">{rv.name}{rv.total > 1 ? ` · ${rv.idx + 1} of ${rv.total}` : ''}</span>
          {#if !verdict}
            <span class="dl">Satellite</span><span class="dv satellite-name">{g.craft.name}</span>
            <span class="dl">Link</span>
            <span class="dv" class:live={!!s.contact}>{s.contact ? s.contact : waiting ? waiting : 'none in sight'}</span>
            <span class="dl">Gap</span><span class="dv">{gapWords(rv.gapDeg)} · {Math.round(rv.rangeKm).toLocaleString('en-US')} km</span>
            <span class="dl">Altitude</span><span class="dv">{s.altKm} km · it {rv.altKm} km</span>
            <span class="dl">Closing</span><span class="dv">{rv.gapDeg * rv.closingDegMin > 0 ? `${Math.abs(rv.closingDegMin).toFixed(3)}°/min` : Math.abs(rv.closingDegMin) < 1e-4 ? 'holding' : 'pulling away'}</span>
            <span class="dl">Propellant</span><span class="dv">{s.dv} m/s{rv.carrying ? ` · burns ×${R.carry}` : ''}</span>
            {#if rv.evades != null}<span class="dl">It can run</span><span class="dv" class:bad={rv.evades > 0}>{rv.evades ? `${rv.evades} more ${rv.evades === 1 ? 'time' : 'times'}` : 'no more'}</span>{/if}
          {/if}
        </div>{/if}
      {:else}
      <div class="goal">
        <span class="pips" aria-hidden="true">{#each { length: R.goal } as _, i (i)}<i class:home={i < s.home} class:aboard={i >= s.home && i < s.home + s.stored.length}></i>{/each}</span>
        <span class="name">{s.home} of {R.goal} pictures home</span>
        {#if s.stored.length && !verdict}<span class="ghost">{s.stored.length} on board</span>{/if}
      </div>
      {#if recommended}
        {@const burn = recommended}
        <div class="recommend">
          <div class="sec">{s.contact && !s.jammed ? 'Shake off OBJECT A' : 'Queue a burn'}<span>until {R.goal} are home</span></div>
          <div class="row">
            <Button size="sm" active onclick={() => g.setCourse(burn.altKm)}>{burn.label}</Button>
            <span class="dv">{burn.result}</span>
          </div>
        </div>
      {/if}
      {#if !verdict && !details}<p class="brisk"><span class:bad={!!s.jammed}>{s.contact ? (s.jammed ? `${s.contact}, jammed` : s.contact) : waiting ? `Contact ${waiting}` : 'No contact'}</span> · {burnsLeft} {burnsLeft === 1 ? 'burn' : 'burns'} left</p>{/if}
      {#if details}<div class="grid">
        {#if !verdict}
          <span class="dl">Satellite</span><span class="dv satellite-name">{g.craft.name}</span>
          <span class="dl">Link</span>
          <span class="dv" class:live={!!s.contact && !s.jammed} class:bad={!!s.jammed}>{s.contact ? (s.jammed ? `${s.contact} · jammed` : s.contact) : waiting ? waiting : 'none in sight'}</span>
          <span class="dl">Altitude</span><span class="dv">{s.altKm} km</span>
          <span class="dl">Propellant</span><span class="dv">{s.dv} m/s · {burnsLeft} {burnsLeft === 1 ? 'burn' : 'burns'}</span>
          <span class="dl">Camera</span><span class="dv" class:bad={s.hits > 0}>{s.shutterOpen ? 'open' : 'covered'} · {R.sensorHits - s.hits}/{R.sensorHits}</span>
          <span class="dl">Memory</span><span class="dv">{s.stored.length} of {R.memory}</span>
        {/if}
      </div>{/if}
      {/if}

      <button class="chapter details" aria-expanded={details} onclick={unfold}><span>Details</span><svg viewBox="0 0 10 6" width="8" height="5" fill="currentColor" class:rotated={details} aria-hidden="true"><polygon points="0,0 10,0 5,6"/></svg></button>
      {#if details}<div class="sats">
        <button class="sat" onclick={() => show(LOOKOUT_NORAD)} title="Select and follow {LOOKOUT_NAME}">{LOOKOUT_NAME}</button>
        {#if s.inspector}<button class="sat hostile" onclick={() => show(OBJECT_NORAD)} title="Select and follow {OBJECT_NAME}">{OBJECT_NAME}</button>{/if}
        {#if s.rv && s.outcome !== 'won'}<button class="sat" onclick={() => show(s.rv!.norad)} title="Select and follow {s.rv.name}">{s.rv.name}</button>{/if}
      </div>{/if}

      {#if !s.rv && !verdict}
        {#if timeStore.warping}
          <!-- One steady line while the clock jumps: the courses change under it and are not worked out until it stops. -->
          <div class="buildline cruise"><span class="dim">Flying ahead…</span></div>
        {:else if cruising && !coursesOpen}
          <button class="buildline cruise" onclick={() => (coursesOpen = true)}>
            <span>{R.goal} home in {cruising.result}</span>
            <span class="change">Change height</span>
          </button>
        {:else}
        <div class="courses">
          <div class="sec" title="Estimated by flying each height to the end with nobody interfering">{recommended ? 'Other courses' : 'Course'}<span>until {R.goal} are home</span></div>
          {#each courses.filter(c => c !== recommended) as c (c.altKm)}
            <button class="course" class:on={s.heading === c.altKm} class:mark={advice?.mark === 'burn' && c.altKm === advice.altKm} aria-pressed={s.heading === c.altKm} onclick={() => g.setCourse(c.altKm)}>
              <span class="name">{c.label}</span>
              <span class="dv" class:strong={c.soonest} class:bad={c.bad}>{c.result}</span>
            </button>
          {/each}
          {#if !courses.length}<p class="note">Working out the courses…</p>{:else if burnsLeft === 0}<p class="note">Not enough propellant for another burn.</p>{/if}
        </div>
        {/if}
      {/if}

      {#if s.rv && !verdict}
        {@const p = s.rv.plan}
        <div class="plan">
          {#if s.orders.length}
            <p>Your queued burns go up {sendOnResume ? 'when you resume' : s.contact ? 'on this pass' : waiting ? `at ${waiting}` : 'at the next contact'}.</p>
          {:else if !p}
            <p>No plan found for {finalTarget} with the time and propellant left. Try manual burns or abandon and fly again. Next event can run out the clock.</p>
          {:else if p.kind === 'match'}
            <p>{p.at > s.t + 30 ? `Match its height at ${p.station} in ${clock(p.at - s.t)}` : `Match its height now, over ${p.station},`} and you are alongside. {p.dv} m/s.</p>
            <Button size="xs" active onclick={() => g.goTo(p.altKm)}>Queue the match</Button>
          {:else if p.kind === 'arrive'}
            <p>{Math.abs(p.altKm - s.altKm) < 1 ? `Hold ${p.altKm} km` : `At ${p.station}${p.at > s.t + 30 ? ` in ${clock(p.at - s.t)}` : ''}, go to ${p.altKm} km`}. The gap closes at {p.arriveStation} in {clock((p.arriveAt ?? s.t) - s.t)}; match its height there. {p.dv} m/s in all.</p>
            {#if Math.abs(p.altKm - s.altKm) >= 1}<Button size="xs" active onclick={() => g.goTo(p.altKm)}>Queue it</Button>{/if}
          {:else}
            <p>{Math.abs(p.altKm - s.altKm) < 1 ? `Hold ${p.altKm} km` : `At ${p.station}${p.at > s.t + 30 ? ` in ${clock(p.at - s.t)}` : ''}, go to ${p.altKm} km`}: {s.rv.name} in about {clock((p.arriveAt ?? s.t) - s.t)}. The pass to match at shows nearer the time.</p>
            {#if Math.abs(p.altKm - s.altKm) >= 1}<Button size="xs" active onclick={() => g.goTo(p.altKm)}>Queue it</Button>{/if}
          {/if}
          {#each p ? s.rv.others : [] as o (o.altKm)}
            <button class="course" onclick={() => g.goTo(o.altKm)}>
              <span class="name">{(o.arriveAt ?? 0) < (p?.arriveAt ?? 0) ? 'Sooner' : 'Cheaper'} · {o.altKm} km</span>
              <span class="dv">{span(((o.arriveAt ?? s.t) - s.t) / 60)} · {o.dv} m/s</span>
            </button>
          {/each}
        </div>
      {/if}

      {#if s.inspector && !verdict}
        {@const ins = s.inspector}
        <div class="threat">
          {#if ins.mode === 'dry'}
            <p>Out of propellant. It can no longer follow you.</p>
          {:else}
            <p>
              {#if ins.mode === 'shadow' && !ins.retask}OBJECT A is holding your orbit. It dazzles the camera over every lit target.
              {:else if ins.retask && ins.rangeKm <= R.dazzleKm}{Math.round(ins.rangeKm)} km, drifting off. Still close enough to dazzle the camera.
              {:else if ins.mode === 'chase' && ins.retask}{Math.round(ins.rangeKm).toLocaleString('en-US')} km. You slipped it: its chase is aimed at your old orbit.
              {:else if ins.eta != null}OBJECT A is {Math.round(ins.rangeKm).toLocaleString('en-US')} km away. It can dazzle the camera in {clock(ins.eta - s.t)}.
              {:else}{Math.round(ins.rangeKm).toLocaleString('en-US')} km, {ins.closing ? 'closing' : 'drifting away'}.{/if}
            </p>
          {/if}
        </div>
        {#if ins.mode !== 'dry'}<p class="ghost ships">{shipLine}</p>{/if}
      {/if}

      {#if !verdict}
        <!-- The cover is for hiding from OBJECT A: it is offered once there is something to hide from. -->
        {@const orderable = !!s.rv || (!!s.inspector && s.inspector.mode !== 'dry') || !s.shutterOpen || s.orders.length > 0}
        {#if orderable && !coverPending}<div class="sec orders-h">Orders</div>{/if}
        {#if advice && !recommended}<p class="advice" class:decision={advice.mark === 'burn' || !!s.orders.length}>{sendOnResume ? 'Resume to send orders on this pass.' : advice.text}</p>{/if}
        <div class="orders">
          {#if s.rv}
            {#each BURNS as k (k)}
              <Button size="xs" disabled={!canBurn(k)} onclick={() => g.order(k)}>{ORDER_LABEL[k]}</Button>
            {/each}
          {:else if orderable && !coverPending}
            {@const cover = s.shutterOpen ? 'shutter-close' : 'shutter-open'}
            <Button size="xs" active={advice?.mark === 'cover'} onclick={() => g.order(cover)}>{ORDER_LABEL[cover]}</Button>
          {/if}
        </div>
        {#each s.orders as o, i (i)}
          <div class="row queued">
            <span class="name">{ORDER_LABEL[o.kind]}</span>
            <span class="pill">{behind ? 'queued' : s.contact ? (s.jammed ? 'jammed' : sendOnResume ? 'on resume' : 'uplinking') : waiting ? 'at next contact' : 'no contact'}</span>
            <button class="x" onclick={() => g.cancelOrder(i)} title="Cancel" aria-label="Cancel {ORDER_LABEL[o.kind]}">&times;</button>
          </div>
        {/each}
      {/if}

      {#if details}{#if s.rv || g.isRendezvous}
        <div class="sec">Rendezvous</div>
        {#each g.scenario.targets ?? [] as x, i (x.id)}
          {@const state = s.outcome === 'won' || (s.rv && i < s.rv.idx) ? 'done' : s.rv && i === s.rv.idx ? 'next' : 'later'}
          <div class="row target" class:home={state === 'done'}>
            <span class="name">{x.name}</span>
            <span class="pill">{state === 'done' ? 'alongside' : state === 'next' ? 'next' : 'then'}</span>
          </div>
        {/each}
      {:else}
      <div class="sec">Targets</div>
      <div class="targets">
        {#each s.sites as site (site.id)}
          <div class="row target {site.state}">
            <span class="name">{site.name}</span>
            {#if ROW_STATE[site.state]}<span class="pill">{ROW_STATE[site.state]}</span>{/if}
          </div>
        {/each}
      </div>
      {/if}

      {#if verdict || s.log.length > 1}<div class="sec">Log</div>{/if}
      <ol class="log">
        {#each (verdict ? [...s.log] : s.log.slice(0, -1)).reverse() as l (l.t + l.text)}
          <li class={l.tone}><time>{clock(l.t - (s.t - s.elapsed))}</time><span>{l.text}</span></li>
        {/each}
      </ol>{/if}
    {/if}
  </div>
{/snippet}

{#if links.manual}<CopyLink text={links.manual} onclose={() => links.clear()} />{/if}
<svelte:window bind:innerHeight={tall} />
{#if uiStore.isMobile}
  <MobileSheet id="command" title="Command" tall {icon} {headerExtra} {footer}>
    {@render content()}
  </MobileSheet>
{:else}
  <DraggableWindow id="command" title="Command" {icon} {headerExtra} {footer} bind:open={g.windowOpen} focus={tabs.focus} expandOnFocus rememberOpen={false} initialX={10} initialY={252}>
    {@render content()}
  </DraggableWindow>
{/if}

<style>
  .mw { width: 300px; font-size: 11px; }
  /* The planning view can outgrow a short screen: it scrolls, so Launch stays in reach and the clock above it in view. */
  .mw:not(.phone) { max-height: calc(100vh - 134px); overflow-y: auto; }
  .mw.phone { width: 100%; font-size: 13px; }
  /* A mission under way: what to do comes first (the outcome, the news, the threat, the
     courses, the orders), then the readout, the targets and the log, so the choices are on
     screen without scrolling. */
  .mw.ops { display: flex; flex-direction: column; }
  .mw.ops > :global(*) { order: 20; }
  .mw.ops > .verdict { order: 0; }
  .mw.ops > .latest { order: 1; margin: 0 0 8px; line-height: 1.45; color: var(--text); }
  .mw.ops > .latest.good { color: var(--live); }
  .mw.ops > .latest.bad { color: var(--danger); }
  .mw.ops > .paid { order: 1; }
  .mw.ops > .shop { order: 2; }
  .mw.ops > .goal { order: 0; }
  .mw.ops > .recommend { order: 1; margin-bottom: 6px; }
  .recommend .sec { margin: 0; }
  .recommend .row { justify-content: space-between; }
  .recommend :global(button) { min-height: 44px; padding: 0 14px; }
  @media (max-height: 420px) {
    .mw.ops > .recommend { order: 0; }
  }
  .cruise { margin-bottom: 8px; }
  .cruise .dim { color: var(--text-muted); }
  div.cruise { cursor: default; }
  .mw.ops > .cruise { order: 3; margin-top: 2px; }
  .mw.ops > .courses { order: 3; margin-top: 0; }
  .mw.ops > .courses .sec { margin-top: 2px; }
  .mw.ops > .plan { order: 1; margin-top: 0; }
  .mw.ops > .threat { order: 2; margin-top: 0; margin-bottom: 8px; }
  /* The way out of trouble comes before the detail of it. */
  .mw.ops > .ships { order: 6; margin: 8px 0 0; }
  .mw.ops > .orders-h { order: 3; margin-top: 8px; }
  .mw.ops > .advice { order: 4; }
  .mw.ops > .advice.decision { order: 1; color: var(--text); }
  .mw.ops > .courses ~ .advice:not(.orders-h ~ .advice) { margin-top: 8px; }
  .mw.ops > .orders { order: 5; }
  .mw.ops > .queued { order: 6; }
  .mw.phone.ops > .queued { order: 1; }
  .mw.ops > .brisk { order: 1; margin: 0 0 8px; color: var(--text-muted); }
  .brisk .bad { color: var(--danger-bright); }
  .mw.ops > .details { order: 7; }
  .mw.ops > .grid { order: 8; margin-top: 4px; }
  .mw.ops > .sats { order: 9; }
  .mw.phone .orders :global(button) { min-height: 44px; padding: 0 14px; font-size: 12px; }
  .mw.phone .course, .mw.phone .buildline, .mw.phone .chapter { min-height: 44px; }
  .mw.phone .mission { min-height: 44px; justify-content: center; }
  .foot [role="status"] { font-size: 12px; line-height: 1.4; }
  .mw.phone .craft :global(button), .mw.phone .buy :global(button), .mw.phone .sale :global(button) { min-height: 44px; padding: 0 12px; font-size: 12px; }
  .mw.phone .sale { min-height: 48px; }
  .mw.phone .row.check { min-height: 44px; }
  .mw.phone .queued .x { min-width: 44px; min-height: 44px; }
  :global(.sheet) .foot :global(button) { min-height: 44px; padding: 0 14px; }
  .foot :global(.pause) { min-width: 76px; }
  .mw.phone .stat { padding: 4px 0; }
  .buildline {
    display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 100%;
    margin-top: 10px; padding: 6px 0; background: none; border: none;
    color: var(--text); font: inherit; text-align: left; cursor: pointer;
  }
  .buildline .change { color: var(--accent); flex-shrink: 0; }
  .buildline .change.live, .sec .live, .chapter .count.live { color: var(--live); }
  .buildline + .buildline { margin-top: 0; }

  /* The satellite: a button each, then a bar for each thing it is good or bad at. */
  .craft { display: flex; flex-wrap: wrap; gap: 4px; }
  .craft :global(button), .satellite-name { max-width: 100%; overflow-wrap: anywhere; }
  .note.first { margin-top: 0; }
  .stats { margin-top: 8px; display: flex; flex-direction: column; gap: 5px; }
  .stat { display: grid; grid-template-columns: auto 1fr 98px; column-gap: 8px; align-items: center; font-variant-numeric: tabular-nums; }
  .stat .bar { grid-column: 1 / 3; margin: 3px 0 0; position: relative; }
  .stat .bar i { background: var(--accent); transition-duration: 0.45s; }
  /* Where the standard bus sits, so a trade reads as longer or shorter. */
  .stat .bar b { position: absolute; top: -2px; width: 1px; height: 7px; margin-left: -1px; background: var(--text-muted); }
  .stat .buy { white-space: nowrap; grid-column: 3; grid-row: 1 / 3; justify-self: end; }
  .stat:not(:has(.buy)) { grid-template-columns: auto 1fr; }

  .paid { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; font-variant-numeric: tabular-nums; }
  .paid .sub { padding-left: 8px; }
  .shop { margin-bottom: 10px; }
  .sale .ghost { margin-right: 4px; }
  .sale .pill { margin-left: 0; }

  /* A course: a row to press, its result on the right. The one flown has the accent rule. */
  .courses { margin-top: 8px; }
  .course {
    display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%;
    padding: 4px 0 4px 8px; background: none; border: none; border-left: 2px solid var(--border);
    font: inherit; text-align: left; color: inherit; cursor: pointer; font-variant-numeric: tabular-nums;
  }
  .course:hover { border-left-color: var(--border-hover); }
  .course.mark .name { color: var(--accent); font-weight: 600; }
  .course.on { border-left-color: var(--accent); }
  .plan .course { border-left: none; border-top: 1px solid var(--border); padding-left: 0; }

  .views { display: flex; align-items: center; gap: 1px; margin-left: auto; margin-right: 8px; }
  .snd { display: grid; place-items: center; width: 22px; height: 20px; margin-left: 4px; padding: 0; background: none; border: 0; color: var(--text-dim); cursor: pointer; }
  .snd :global(svg) { width: 13px; height: 13px; }
  .snd.off { color: var(--text-ghost); }
  .snd:hover { color: var(--text); }
  .snd:focus-visible { outline: 1px solid var(--accent); }
  :global(.sheet-titlebar):has(.views) { position: relative; padding-block: 0; }
  :global(.sheet) .views :global(button) { min-width: 44px; min-height: 44px; }
  :global(.sheet) .snd { margin: 0; }
  :global(.sheet) .snd :global(svg) { width: 17px; height: 17px; }
  .hdr { margin-right: 8px; font-size: 10px; color: var(--text-dim); font-variant-numeric: tabular-nums; }
  /* Give the clock its own line before it can squeeze the Command title. */
  @media (max-width: 379px) {
    :global(.sheet-titlebar):has(.views .hdr) :global(.sheet-title) { padding-bottom: 16px; }
    :global(.sheet) .hdr { position: absolute; left: 14px; bottom: 4px; font-size: 11px; line-height: 1.35; white-space: nowrap; }
  }

  .level { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
  .lv { font-size: 13px; color: var(--text); }
  .xp { color: var(--text-ghost); font-variant-numeric: tabular-nums; }
  .bar { height: 3px; margin: 6px 0 2px; background: var(--border); }
  .bar i { display: block; height: 100%; background: var(--live); transition: width 0.6s cubic-bezier(0.22, 1, 0.36, 1); }
  /* XP just earned: the bar glows as it fills; a new level flashes it. */
  .bar.lit i { animation: lit 1.8s ease-out; }
  .bar.up i { animation: up 2.4s ease-out; }
  @keyframes lit { from { box-shadow: 0 0 10px 1px var(--live); } to { box-shadow: 0 0 0 0 transparent; } }
  @keyframes up { 0%, 30% { box-shadow: 0 0 14px 2px var(--live); filter: brightness(1.6); } 100% { box-shadow: 0 0 0 0 transparent; filter: none; } }
  @media (prefers-reduced-motion: reduce) { .bar i { transition: none; } .bar.lit i, .bar.up i { animation: none; } }
  .fresh { margin: 6px 0 0; color: var(--live); }
  .fresh.up { margin-top: 2px; color: var(--text); }
  .daily { display: flex; align-items: flex-start; gap: 6px; margin-top: 12px; padding: 4px 0; }

  .chapter {
    display: flex; align-items: center; gap: 6px; width: 100%;
    margin-top: 6px; padding: 5px 0; background: none; border: none;
    font: inherit; font-size: 12px;
    color: var(--text-ghost); cursor: pointer; text-align: left;
  }
  .chapter:hover { color: var(--text-dim); }
  .chapter.now { color: var(--text-dim); }
  .chapter .count { margin-left: auto; font-variant-numeric: tabular-nums; letter-spacing: 0; }
  .chapter.complete .count { color: var(--live); }
  .chapter.details svg { margin-left: auto; }
  .chapter svg { transition: transform 0.15s; }
  .chapter svg.rotated { transform: rotate(180deg); }

  .step { display: flex; align-items: flex-start; gap: 6px; padding: 4px 0; }
  .tick { flex: none; width: 6px; height: 6px; margin: 5px 4px 0 1px; border-radius: 50%; background: color-mix(in srgb, var(--text) 22%, transparent); } .step.done .tick { background: var(--live); } .step.now .tick { background: var(--text); }
  button.name { padding: 0; background: none; border: 0; font: inherit; text-align: left; cursor: pointer; } button.name:hover { color: var(--live); } .step:not(.now, .done) .name { color: var(--text-muted); }
  .what { display: flex; flex-direction: column; gap: 1px; flex: 1; min-width: 0; }
  .what .name { white-space: normal; }
  .how { color: var(--text-ghost); line-height: 1.4; }
  .step.done .name { color: var(--text-muted); }
  /* The step the guide is walking through: a live rule, like the tracker's live chips. */
  .step.guiding { box-shadow: inset 2px 0 0 var(--live); padding-left: 6px; margin-left: -8px; }
  .step.guiding .name { color: var(--live); }
  .step .pill { margin-left: 0; }
  .step.done .pill { color: var(--live); }
  @media (prefers-reduced-motion: reduce) { .bar i, .chapter svg { transition: none; } }

  .brief { margin: 0 0 4px; color: var(--text-muted); line-height: 1.45; }
  .note { margin: 4px 0 0; color: var(--text-ghost); line-height: 1.45; }

  .sec {
    display: flex; align-items: baseline; gap: 6px;
    margin: 12px 0 4px;
    font-size: 12px; color: var(--text-ghost);
  }
  .sec span { text-transform: none; letter-spacing: 0; margin-left: auto; }

  .row { display: flex; align-items: center; gap: 6px; padding: 2px 0; min-height: 20px; }
  .row.check { cursor: pointer; }
  .name { color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .name.dim { color: var(--text-muted); }
  .ghost { color: var(--text-ghost); margin-left: auto; white-space: nowrap; }
  .ships { margin: 2px 0 0; padding-left: 8px; border-left: 2px solid var(--danger); white-space: normal; line-height: 1.45; }

  .grid {
    display: grid; grid-template-columns: auto 1fr; gap: 2px 10px;
    font-variant-numeric: tabular-nums;
  }
  /* What the mission is for, and how far along it is: a mark for each picture, half lit once it is on board. */
  .goal { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-variant-numeric: tabular-nums; }
  .closing { width: 65px; height: 6px; flex-shrink: 0; background: var(--ui-bg); border: 1px solid var(--border-hover); }
  .closing i { display: block; height: 100%; background: var(--live); }
  .pips { display: flex; gap: 3px; }
  .pips i { width: 14px; height: 6px; background: var(--ui-bg); border: 1px solid var(--border-hover); }
  .pips i.aboard { background: var(--text-ghost); }
  .pips i.home { background: var(--live); border-color: var(--live); }

  .dl { color: var(--text-ghost); }
  .dv { color: var(--text-dim); text-align: right; }
  .dv.strong { color: var(--text); }
  .dv.live { color: var(--live); }
  .dv.bad { color: var(--danger-bright); }

  .pill { font-size: 11px; color: var(--text-faint); padding: 1px 0; white-space: nowrap; margin-left: auto; }

  .sats { display: flex; gap: 4px; margin-top: 8px; }
  .sat {
    font: inherit; font-size: 10px; color: var(--text-dim);
    background: none; border: 1px solid var(--border); padding: 2px 6px; cursor: pointer;
  }
  .sat:hover { border-color: var(--border-hover); color: var(--text); }
  .sat.hostile { color: var(--danger-bright); }

  .threat { margin-top: 8px; padding-left: 8px; border-left: 2px solid var(--danger); }
  .plan { margin-top: 8px; padding-left: 8px; border-left: 2px solid var(--accent); display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
  .plan p { margin: 0; color: var(--text-dim); line-height: 1.45; }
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
  .pair { display: flex; align-items: center; gap: 6px; }

  .mission {
    display: flex; flex-direction: column; gap: 2px; width: 100%;
    padding: 7px 0; background: none; border: none;
    font: inherit; text-align: left; color: inherit; cursor: pointer;
  }
  .mission.sky { padding-top: 0; }
  .mission.sky img { display: block; width: 100%; height: 92px; object-fit: cover; margin-bottom: 8px; border-radius: 12px; }
  .mission:hover:not(:disabled) .name { color: var(--text-muted); }
  .mission:disabled { cursor: default; }
  /* The end of the program: set apart from the eight before it. */
  .mission.flagship { margin-top: 8px; }
  .mission:disabled .name { opacity: 0.45; }
  .pill.won { color: var(--live); }
  .vt.plain { color: var(--text); margin-bottom: 2px; }
  .hint { font-size: 10px; color: var(--text-ghost); }
</style>
