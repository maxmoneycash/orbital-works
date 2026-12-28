<script lang="ts">
  /**
   * Satellite Designer.
   *
   * Describe a mission; a model picks hardware and the existing procedural
   * geometry pipeline renders it. The model never writes three.js — it emits a
   * parts list in the same shape as the hand-authored fleet, which means the
   * result is graded by the same analyze()/validate() the real vehicles are.
   * The checks panel is the app disagreeing with the design where the physics
   * does not close.
   */
  import { onDestroy, tick } from 'svelte';
  import SpacecraftPreview from './shared/SpacecraftPreview.svelte';
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import Slider from './shared/Slider.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { worldStore } from '../stores/world.svelte';
  import { CATS, analyze, validate, type Part } from '../data/spacecraft';
  import { SENTINEL, type Design } from '../data/design-parts';
  import { designParts } from '../game/program';
  import { clearSavedLink, designUrl, openDesignLink, shareDesign } from '../data/design-link';
  import { designLabel } from '../data/design-label';
  import { isDesign, loadHistory, saveDesign, removeDesign, type HistoryEntry } from '../data/design-history';
  import { track } from '@vercel/analytics';
  import { careerStore } from '../stores/career.svelte';
  import { gameStore } from '../stores/game.svelte';
  import { flyDesign } from './command-panel.svelte';
  import Button from './shared/Button.svelte';

  const EXAMPLES = [
    'Spots wildfires in their first ten minutes over the western US',
    'Tracks illegal fishing at night through cloud cover',
    'Relays messages for hikers with no cell coverage',
    'Measures methane leaks over oil and gas fields',
    'A 6U cubesat a university could actually afford to fly',
  ];

  type Tab = 'summary' | 'subsystems' | 'checks' | 'bom';

  let brief = $state('');
  let refine = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let design = $state<Design | null>(null);
  let dropped = $state(0);
  let elapsed = $state(0);
  let streamLog = $state('');
  let explode = $state(0);
  let deploy = $state(1);
  let selected = $state<string | null>(null);
  let hovered = $state<string | null>(null);
  let tab = $state<Tab>('summary');
  let dims = $state<[number, number, number] | null>(null);
  let link = $state('');
  let copied = $state(false);
  let manual = $state(false);
  // A new visit can show the same spacecraft while an old share is pending.
  let sharing = $state<symbol>();
  let linkField = $state<HTMLInputElement>();
  let linkError = $state(false);
  let savedDesigns = $state<HistoryEntry[]>([]);
  let entryId = $state<string>();
  // Hiding the suggestions (including after a failed attempt) must not turn
  // an adaptation into a revision of the original saved spacecraft.
  let importedId: string | undefined;
  let originalLink: string | null = null;
  let saveNotice = $state('');
  const current = $derived(savedDesigns.find(entry => entry.id === entryId));
  const visible = $derived(uiStore.isMobile ? uiStore.activeMobileSheet === 'designer' : uiStore.designerOpen);
  let disposed = false;
  let request: AbortController | undefined;
  let panel: HTMLDivElement | undefined = $state();
  async function showResult() {
    await tick();
    // Let a newly selected spacecraft occupy the top of the current sheet.
    if (!panel?.isConnected) return;
    const scroller = panel.closest('.sheet-body') ?? panel;
    scroller.scrollTop = 0;
  }
  /**
   * True while the on-screen design came from someone else's share link. A
   * visitor arriving that way is at the single highest-intent moment this app
   * gets — they are looking at a finished spacecraft someone thought worth
   * sending. Converting them into a maker there is worth more than any other
   * prompt in the product, so that state is tracked explicitly.
   */
  let fromShare = $state(false);
  let refineEl = $state<HTMLInputElement | null>(null);
  let timer: ReturnType<typeof setInterval> | null = null;
  let shareTimer: ReturnType<typeof setTimeout> | null = null;

  async function loadFromUrl(active: () => boolean) {
    const encoded = new URLSearchParams(location.search).get('d');
    const entry = await openDesignLink(() => active() && !design && !busy);
    if (disposed || entry === undefined) return;
    if (!entry) {
      error = 'That share link is malformed or from an older version.';
      return;
    }
    const incoming = entry.design;
    originalLink = encoded;
    design = incoming;
    importedId = entryId = entry.id;
    dropped = 0;
    savedDesigns = loadHistory();
    track('design_opened_from_link', { mission: incoming.missionClass });
    fromShare = true;
    brief = incoming.missionClass;
    tab = 'summary';
    uiStore.designerFocus++;
  }

  /** Take this design to Command as LOOKOUT-1. */
  function fly() {
    if (!design || busy || flying) return;
    if (!flyDesign(entryId)) {
      savedDesigns = loadHistory();
      error = 'Command couldn’t find this spacecraft. Use Share to keep a copy.';
      void showResult();
    }
  }
  /** Not while a mission is up, nor inside a daily or a challenge, which fly the standard bus. */
  const flying = $derived(!gameStore.canFlyDesign);

  function openFromHistory(entry: HistoryEntry) {
    if (busy) return;
    refine = '';
    design = entry.design;
    entryId = entry.id;
    dropped = 0;
    fromShare = false;
    error = null;
    saveNotice = '';
    selected = null;
    hovered = null;
    explode = 0;
    deploy = 1;
    tab = 'summary';
    brief = `${entry.design.missionClass} — saved design`;
    void showResult();
    track('design_reopened', { mission: entry.design.missionClass });
  }

  function keepDraft() {
    if (!design || (current && !current.temporary) || busy) return;
    error = null;
    // The preview can outlive a removal or a revision in another tab. Never
    // use the stale ID to replace a craft when keeping this copy.
    const entry = saveDesign($state.snapshot(design), { fork: true });
    if (entryId === importedId && originalLink) {
      importedId = entry.id;
      if (!entry.temporary) clearSavedLink(originalLink);
    }
    entryId = entry.id;
    savedDesigns = loadHistory();
    saveNotice = entry.temporary ? 'Couldn’t save here. Use Share to keep a link.' : 'Saved here';
  }

  function remove(entry: HistoryEntry) {
    savedDesigns = removeDesign(entry.id);
    if (savedDesigns.some(e => e.id === entry.id)) {
      error = 'Couldn’t remove this spacecraft from storage.';
      void showResult();
    }
    saveNotice = '';
  }

  const relTime = (t: number) => {
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
  };

  /**
   * Suggestions rather than a blank box. A visitor who has just arrived has no
   * vocabulary for this domain yet, and "what would you change?" against an
   * empty field converts far worse than three concrete edits they can tap.
   */
  const REMIX_IDEAS = [
    'Make it cheaper to launch',
    'Add laser crosslinks',
    'Improve the resolution',
    'Fly it in a lower orbit',
  ];

  function remix(idea?: string) {
    fromShare = false;
    track('design_remixed', { mission: design?.missionClass, seeded: Boolean(idea) });
    if (idea) {
      refine = idea;
      generate(idea);
      return;
    }
    refineEl?.focus();
  }

  // Prepare the URL before the tap. Some browsers drop the user gesture
  // required to share or copy during asynchronous compression.
  $effect(() => {
    const craft = visible && design;
    let active = true;
    link = '';
    copied = manual = linkError = false;
    sharing = undefined;
    if (shareTimer) clearTimeout(shareTimer);
    if (craft) designUrl(craft).then(
      url => { if (active) link = url; },
      () => { if (active) linkError = true; },
    );
    return () => { active = false; };
  });

  async function share() {
    if (!design || !link || sharing) return;
    const craft = design;
    const attempt = Symbol();
    sharing = attempt;
    copied = false;
    const via = await shareDesign(craft.name, link, uiStore.isMobile);
    if (disposed || !visible || design !== craft || sharing !== attempt) return;
    sharing = undefined;
    if (via === 'cancelled') return;
    manual = via === 'manual';
    if (manual) {
      await showResult();
      linkField?.focus({ preventScroll: true });
      linkField?.select();
      return;
    }
    if (via === 'clipboard') {
      copied = true;
      if (shareTimer) clearTimeout(shareTimer);
      shareTimer = setTimeout(() => copied = false, 2200);
    }
    track('design_shared', { mission: craft.missionClass, via });
  }

  const parts = $derived(design ? designParts(design) : []);

  const generatedIds = $derived(new Set((design?.customParts || []).map((c) => c.id)));
  const budget = $derived(parts.length ? analyze(parts) : null);
  const warnings = $derived(budget ? validate(parts, budget) : []);
  const errCount = $derived(warnings.filter((w) => w[0] === 'error').length);
  const grouped = $derived.by(() => {
    const g: Record<string, Part[]> = {};
    for (const p of parts) (g[p.cat] ||= []).push(p);
    return g;
  });
  const sel = $derived(selected ? parts.find((p) => p.id === selected) || null : null);
  const hov = $derived(hovered ? parts.find((p) => p.id === hovered) || null : null);

  /** Mass and power split by subsystem, largest first — where the budget actually goes. */
  const breakdown = $derived.by(() => {
    const rows = Object.entries(grouped).map(([cat, ps]) => ({
      cat,
      mass: ps.reduce((a, p) => a + (p.mass || 0), 0),
      load: ps.reduce((a, p) => a + (p.power < 0 ? -p.power : 0), 0),
      gen: ps.reduce((a, p) => a + (p.power > 0 ? p.power : 0), 0),
      n: ps.length,
    }));
    const maxMass = Math.max(1, ...rows.map((r) => r.mass));
    const maxPow = Math.max(1, ...rows.map((r) => Math.max(r.load, r.gen)));
    return { rows: rows.sort((a, b) => b.mass - a.mass), maxMass, maxPow };
  });

  async function generate(instruction?: string) {
    const base = brief.trim();
    if (!base || busy) return;
    busy = true;
    request = new AbortController();
    void showResult();
    error = null;
    streamLog = '';
    saveNotice = '';
    const fork = !!design && (!instruction || entryId === importedId || !current);
    const revision = instruction && !fork ? entryId : undefined;
    selected = null;
    hovered = null;
    explode = 0;
    elapsed = 0;
    const t0 = Date.now();
    timer = setInterval(() => (elapsed = (Date.now() - t0) / 1000), 100);
    try {
      const res = await fetch('/api/design', {
        method: 'POST',
        signal: request.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: base,
          ...(instruction && design ? { previous: design, instruction } : {}),
        }),
      });
      if (res.status === 403 || res.status === 429) {
        // The WAF rate limit denies with 403 and returns its own HTML page, so
        // catch it before we surface a block of markup as an error message.
        throw new Error('Rate limited — 10 designs per hour. Each one costs real tokens. Try again shortly.');
      }
      if (!res.ok || !res.body) {
        const t = await res.text().catch(() => '');
        const clean = t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        throw new Error(clean.slice(0, 160) || `Request failed (${res.status})`);
      }

      // Everything before the NUL sentinel is display-only model text; the
      // server-validated payload follows it.
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const i = buf.indexOf(SENTINEL);
        streamLog = (i === -1 ? buf : buf.slice(0, i)).slice(-2200);
      }
      const i = buf.indexOf(SENTINEL);
      if (i === -1) throw new Error('The stream ended before the design was verified.');
      if (disposed) return;
      const data = JSON.parse(buf.slice(i + SENTINEL.length));
      if (data.error) throw new Error(data.error);
      const result: unknown = data.design;
      if (!isDesign(result)) throw new Error('The design was incomplete. Please try again.');
      design = result;
      deploy = 1;
      careerStore.mark('designer');
      dropped = data.dropped || 0;
      refine = '';
      tab = 'summary';
      fromShare = false;
      entryId = saveDesign(result, { revision, fork }).id;
      savedDesigns = loadHistory();
      track('design_generated', {
        mission: result.missionClass,
        revision: Boolean(instruction),
        seconds: Math.round((Date.now() - t0) / 1000),
      });
    } catch (e) {
      error = e instanceof Error ? e.message : 'Generation failed.';
    } finally {
      if (timer) clearInterval(timer);
      timer = null;
      request = undefined;
      busy = false;
      if (!disposed) void showResult();
      streamLog = '';
    }
  }

  // The lazy panel can finish loading after Back. Defer any import until
  // the sheet is on screen and refresh the list when returning from Command.
  $effect(() => {
    if (!visible || worldStore.stop !== 'earth') return;
    let active = true;
    savedDesigns = loadHistory();
    if (!importedId) void loadFromUrl(() => active);
    return () => { active = false; };
  });

  onDestroy(() => {
    disposed = true;
    request?.abort();
    if (timer) clearInterval(timer);
    if (shareTimer) clearTimeout(shareTimer);
  });

  const fmt = (n: number, d = 0) =>
    Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }) : '—';
</script>

{#snippet headerExtra()}
  {#if design && !linkError}
    <button class="share" class:touch={uiStore.isMobile} onclick={share} disabled={!link || !!sharing}
      aria-live="polite" title="Share a link that rebuilds this spacecraft">{copied ? 'Link copied' : 'Share'}</button>
  {/if}
{/snippet}

{#snippet designerContent()}
    <div class="dz" class:phone={uiStore.isMobile} bind:this={panel}>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      {#if linkError}
        <p class="err" role="alert">Couldn’t create a share link for this spacecraft.</p>
      {:else if manual}
        <label class="manual">Copy this link
          <input readonly value={link} bind:this={linkField} onclick={e => e.currentTarget.select()} />
        </label>
      {/if}

      {#if busy}
        <div class="stream">
          <div class="sh" role="status">
            <span class="pulse"></span>
            <span>Selecting hardware and closing the budgets…</span>
          </div>
          <pre>{streamLog || 'Waiting for the first token…'}</pre>
        </div>
      {/if}

      {#if design}
        <div class="overview">
          <div class="head">
            <div class="identity"><b>{design.name}</b><span class="op">{design.operator}</span></div>
            <span class="fly"><Button size="sm" disabled={flying || busy || !current} title={flying ? 'Finish or leave the mission under way first' : 'Launch this satellite as LOOKOUT-1'} onclick={fly}>Fly it in Command</Button></span>
          </div>
          <div class="sub">
            <span>{design.missionClass}</span>
            <span>{fmt(design.altKm)} km</span>
            <span>{fmt(design.incDeg, 1)}° incl</span>
            {#if dims}<span>{fmt(dims[0], 1)} × {fmt(dims[1], 1)} × {fmt(dims[2], 1)} m</span>{/if}
          </div>
          {#if current?.temporary || saveNotice || !current}
            <div class="save" role="status">
              {saveNotice || (current ? 'This tab only' : 'Preview only')}
              {#if !current || current.temporary}<button disabled={busy} onclick={keepDraft}>Save</button>{/if}
            </div>
          {/if}

          <div class="viewport">
            <SpacecraftPreview designer {parts} {explode} {deploy} bind:selected bind:hovered bind:dims>
              {#if hov || sel}
                <div class="tip">
                  <b>{(hov || sel)?.name}</b>
                  <span>{(hov || sel)?.spec}</span>
                </div>
              {/if}
              <div class="vhint">
                {uiStore.isMobile ? 'Swipe sideways to rotate · Tap a part' : 'Drag to rotate · Scroll to zoom · Click a part'}
              </div>
            </SpacecraftPreview>
          </div>

          <div class="ctrl">
            <Slider
              label="Exploded" min={0} max={1} step={0.01} touch={uiStore.isMobile}
              value={explode} display={Math.round(explode * 100) + '%'}
              oninput={(e: Event) => (explode = +(e.currentTarget as HTMLInputElement).value)}
            />
            <Slider
              label="Deployment" min={0} max={1} step={0.01} touch={uiStore.isMobile}
              value={deploy} display={deploy > 0.98 ? 'deployed' : deploy < 0.02 ? 'stowed' : Math.round(deploy * 100) + '%'}
              oninput={(e: Event) => (deploy = +(e.currentTarget as HTMLInputElement).value)}
            />
          </div>
        </div>

        <div class="tabs">
          {#each [['summary', 'Summary'], ['subsystems', 'Subsystems'], ['checks', `Checks${errCount ? ' ' + errCount : ''}`], ['bom', `Parts ${parts.length}`]] as [id, label]}
            <button class="tab" aria-pressed={tab === id} class:on={tab === id} class:alert={id === 'checks' && errCount > 0} onclick={() => (tab = id as Tab)}>{label}</button>
          {/each}
        </div>

        {#if tab === 'summary'}
          <p class="blurb">{design.blurb}</p>
          {#if budget}
            <div class="grid">
              <div class="cell"><span class="lbl">Launch mass</span><b>{fmt(budget.mass)} kg</b></div>
              <div class="cell"><span class="lbl">Generation</span><b>{fmt(budget.gen)} W</b></div>
              <div class="cell">
                <span class="lbl">Power margin</span>
                <b class:bad={budget.margin < 0}>{budget.margin >= 0 ? '+' : ''}{fmt(budget.margin)} W</b>
              </div>
              <div class="cell"><span class="lbl">Delta-v</span><b>{fmt(budget.dv)} m/s</b></div>
              <div class="cell"><span class="lbl">Downlink</span><b>{budget.down ? fmt(budget.down) + ' Mbps' : '—'}</b></div>
              <div class="cell"><span class="lbl">Per Falcon 9</span><b>{budget.perF9 || '—'}</b></div>
            </div>
          {/if}
          <div class="rationale">
            <span class="rl">Design rationale</span>
            <p>{design.rationale}</p>
          </div>
          {#if dropped > 0}
            <p class="note">{dropped} referenced component{dropped === 1 ? '' : 's'} did not exist and {dropped === 1 ? 'was' : 'were'} dropped.</p>
          {/if}
        {:else if tab === 'subsystems'}
          <div class="bars">
            {#each breakdown.rows as r}
              <div class="brow">
                <span class="bc">{r.cat}</span>
                <div class="btrack"><div class="bfill mass" style="width:{(r.mass / breakdown.maxMass) * 100}%"></div></div>
                <span class="bv">{fmt(r.mass, r.mass < 10 ? 1 : 0)} kg</span>
              </div>
              <div class="brow">
                <span class="bc dim">{r.gen > 0 ? 'generates' : 'draws'}</span>
                <div class="btrack">
                  <div class="bfill" class:gen={r.gen > 0} style="width:{(Math.max(r.gen, r.load) / breakdown.maxPow) * 100}%"></div>
                </div>
                <span class="bv">{fmt(Math.max(r.gen, r.load))} W</span>
              </div>
            {/each}
          </div>
        {:else if tab === 'checks'}
          {#if warnings.length}
            <div class="warns">
              {#each warnings as [sev, title, detail]}
                <div class="warn {sev}"><b>{title}</b><span>{detail}</span></div>
              {/each}
            </div>
          {:else}
            <p class="clean">Every check passes. Power closes, the bus carries the mass, and the subsystems it needs are present.</p>
          {/if}
        {:else}
          {#if sel}
            <div class="detail">
              <div class="dh">
                <span class="cat">{sel.cat}</span><b>{sel.name}</b>
                {#if generatedIds.has(sel.id)}<span class="gen">generated</span>{/if}
              </div>
              <p>{sel.note}</p>
              <div class="dm">
                <span>{fmt(sel.mass, sel.mass < 10 ? 1 : 0)} kg</span>
                <span>{sel.power > 0 ? '+' : ''}{fmt(sel.power)} W</span>
                <span>{sel.spec}</span>
              </div>
            </div>
          {/if}
          <div class="bom">
            {#each CATS.filter((c) => grouped[c]) as cat}
              <div class="cat-row"><span class="cn">{cat}</span></div>
              {#each grouped[cat] as p}
                <button
                  class="part"
                  class:on={selected === p.id}
                  aria-pressed={selected === p.id}
                  onmouseenter={() => (hovered = p.id)}
                  onmouseleave={() => (hovered = null)}
                  onclick={() => (selected = selected === p.id ? null : p.id)}
                >
                  <span class="pn">{p.name}</span>
                  {#if generatedIds.has(p.id)}<span class="dot" title="Generated for this design"></span>{/if}
                  <span class="pm">{fmt(p.mass, p.mass < 10 ? 1 : 0)} kg</span>
                </button>
              {/each}
            {/each}
          </div>
        {/if}

        {#if fromShare}
          <div class="shared">
            <div class="shead">Adapt this spacecraft</div>
            <div class="sideas">
              {#each REMIX_IDEAS as idea}
                <button class="sidea" onclick={() => remix(idea)} disabled={busy}>{idea}</button>
              {/each}
              <button class="sidea own" onclick={() => remix()} disabled={busy}>Something else…</button>
            </div>
          </div>
        {/if}

        <div class="refine">
          <input
            bind:this={refineEl}
            bind:value={refine}
            aria-label="Describe a revision" placeholder="Change this craft…"
            maxlength="200"
            disabled={busy}
            onkeydown={(e) => { if (e.key === 'Enter' && refine.trim()) generate(refine.trim()); }}
          />
          <button class="rgo" disabled={busy || !refine.trim()} onclick={() => generate(refine.trim())}>Revise</button>
        </div>
      {/if}

      <div class="brief">
        <textarea
          bind:value={brief}
          aria-label="Satellite mission" placeholder="What should this satellite do?"
          rows="2"
          maxlength="600"
          disabled={busy}
          onkeydown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) generate(); }}
        ></textarea>
        <div class="row">
          <button class="go" onclick={() => generate()} disabled={busy || !brief.trim()}>
            {busy ? `Designing ${elapsed.toFixed(1)}s` : design ? 'Redesign' : 'Design it'}
          </button>
          {#if brief.length > 500}<span class="hint">{brief.length}/600</span>{/if}
        </div>
        {#if !design && !busy}
          <div class="chips">
            {#each EXAMPLES as ex}
              <button class="chip" onclick={() => { brief = ex; generate(); }}>{ex}</button>
            {/each}
          </div>
        {/if}
      </div>

      {#if savedDesigns.length}
        <div class="recent">
          <span class="rlbl">Your designs</span>
          <div class="rlist">
            {#each savedDesigns as h (h.id)}
              {@const label = designLabel(h, savedDesigns)}
              <div class="ritem" class:on={entryId === h.id}>
                <button class="ropen" disabled={busy} aria-pressed={entryId === h.id} onclick={() => openFromHistory(h)} title={h.design.blurb}>
                  <span class="rname">{label}</span>
                  <span class="rwhen">{h.temporary ? 'This tab only' : relTime(h.savedAt)}</span>
                </button>
                <button class="rdel" disabled={busy} aria-label={"Remove " + label} title="Remove" onclick={() => remove(h)}>×</button>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
{/snippet}

<!--
  One content block, two shells. On a phone the Designer is a swipe-dismissable
  sheet reached from the nav; on a desktop it is a draggable window on the
  canvas. Same pattern the rest of the app already uses, so the Designer
  behaves like every other panel rather than being a special case.
-->
{#if uiStore.isMobile}
  <MobileSheet id="designer" title="Designer" tall {headerExtra}>
    {@render designerContent()}
  </MobileSheet>
{:else if uiStore.designerOpen}
  <DraggableWindow
    title="Designer"
    id="designer"
    bind:open={uiStore.designerOpen}
    focus={uiStore.designerFocus}
    expandOnFocus
    clearTools
    {headerExtra}
    initialX={360}
    initialY={90}
    noPad
  >
    {@render designerContent()}
  </DraggableWindow>
{/if}

<style>
  .dz { width: 420px; max-width: 100%; max-height: min(76vh, 100dvh - 132px); overflow-y: auto; overflow-wrap: anywhere; }
  /* Match the mounted shell, including a short phone rotated past 768px. */
  .dz.phone { width: 100%; max-height: none; overflow-y: visible; }
  .share, .save button {
    background: none; border: none; color: var(--accent); cursor: pointer;
    font: inherit; font-size: 12px; padding: 4px 8px; margin-right: 8px;
  }
  .share.touch, .phone .save button { min-height: 44px; margin-block: -10px; font-size: 14px; }
  .share { margin-left: auto; }
  .share:disabled { opacity: .5; }
  .manual, .save { display: flex; align-items: center; gap: 8px; padding: 8px 16px; font-size: 12px; color: var(--text-dim); }
  .save { padding-top: 0; }
  .manual input { flex: 1; min-width: 0; padding: 6px; font: inherit; background: var(--card-bg); color: var(--text); user-select: text; border: none; }
  .brief { padding: 12px 16px; border-bottom: 1px solid var(--border); }
  textarea {
    width: 100%; resize: vertical; background: var(--card-bg); color: var(--text);
    border: 1px solid var(--border); font: inherit; font-size: 11px; padding: 6px; line-height: 1.45;
  }
  textarea:focus { outline: none; border-color: var(--accent); }
  .row { display: flex; align-items: center; justify-content: space-between; margin-top: 6px; gap: 8px; }
  .go {
    background: var(--accent); color: var(--bg); border: none; padding: 5px 12px;
    font: inherit; font-size: 11.5px;
    cursor: pointer; font-weight: bold;
  }
  .go:disabled { opacity: .45; cursor: default; }
  .hint { font-size: 9px; color: var(--text-ghost); }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 7px; }
  .chip {
    background: none; border: 1px solid var(--border); color: var(--text-dim);
    font: inherit; font-size: 9.5px; padding: 3px 6px; cursor: pointer; text-align: left;
  }
  .chip:hover { border-color: var(--accent); color: var(--text); }
  .err { padding: 8px; color: var(--danger); font-size: 10.5px; line-height: 1.5; }

  /* Saved designs. Present only when there are some, so a first-time visitor
     sees the prompt box and nothing else. */
  .recent { padding: 7px 16px; border-bottom: 1px solid var(--border); }
  .rlbl { font-size: 10.5px; color: var(--text-ghost); }
  .rlist { display: flex; flex-direction: column; gap: 1px; margin-top: 4px; }
  .ritem { display: flex; align-items: stretch; border-radius: 7px; overflow: hidden; }
  .ritem:hover, .ritem.on { background: var(--card-bg); }
  .ropen {
    flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 7px;
    background: none; border: none; color: var(--text); font: inherit;
    font-size: 10.5px; padding: 4px 7px; cursor: pointer; text-align: left;
  }
  .ritem.on .rname { color: var(--accent); }
  .rname { flex: 1; min-width: 0; }
  .rwhen { font-size: 9px; color: var(--text-ghost); flex: 0 0 auto; }
  .rdel {
    background: none; border: none; color: var(--text-ghost); font: inherit;
    font-size: 13px; line-height: 1; padding: 0 8px; cursor: pointer;
  }
  .rdel:hover { color: var(--danger); }

  .stream { padding: 8px; border-bottom: 1px solid var(--border); }
  .sh { display: flex; align-items: center; gap: 6px; font-size: 10px; color: var(--text-dim); margin-bottom: 5px; }
  .pulse { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); animation: pulse 1.1s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: .25; } 50% { opacity: 1; } }
  .stream pre {
    margin: 0; max-height: 120px; overflow: hidden; font-size: 9px; line-height: 1.4;
    color: var(--text-ghost); white-space: pre-wrap; word-break: break-all;
    background: var(--card-bg); padding: 6px; border: 1px solid var(--border);
  }
  @media (prefers-reduced-motion: reduce) { .pulse { animation: none; opacity: .7; } }

  /* Only ever shown to someone who arrived on another person's link. It is the
     one place in the app where a hard call to action is warranted. */
  .shared {
    padding: 9px 16px 10px;
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
  }
  .shead { font-size: 12px; color: var(--text-dim); margin-bottom: 8px; }
  .sideas { display: flex; flex-wrap: wrap; gap: 4px; }
  .sidea {
    background: var(--card-bg); border: 1px solid var(--border); border-radius: 7px;
    color: var(--text); font: inherit; font-size: 9.5px; padding: 4px 7px; cursor: pointer;
  }
  .sidea:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
  .sidea:disabled { opacity: .45; cursor: default; }
  .sidea.own { color: var(--text-ghost); }

  .head { display: flex; align-items: center; gap: 12px; padding: 10px 16px 6px; }
  .identity { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
  .head b { font-size: 16px; font-weight: 550; }
  .op { font-size: 12px; color: var(--text-dim); }
  .fly { margin-left: auto; flex-shrink: 0; }
  .phone .fly :global(button) { min-height: 44px; }
  .sub { display: flex; gap: 4px 10px; flex-wrap: wrap; padding: 0 16px 10px; font-size: 11.5px; color: var(--text-ghost); }

  .viewport {
    height: 300px; position: relative; overflow: hidden;
    border-top: 1px solid var(--border); border-bottom: 1px solid var(--border);
    background: var(--card-bg);
  }
  .tip {
    position: absolute; top: 6px; left: 6px; z-index: 2; pointer-events: none;
    background: color-mix(in srgb, var(--bg) 82%, transparent); border: 1px solid var(--border);
    padding: 4px 7px; max-width: 78%;
  }
  .tip b { display: block; font-size: 10.5px; }
  .tip span { font-size: 9px; color: var(--text-dim); }
  .vhint { position: absolute; bottom: 6px; right: 8px; z-index: 2; pointer-events: none; font-size: 10.5px; color: var(--text-dim); }
  .ctrl { padding: 6px 16px; display: flex; flex-direction: column; gap: 2px; }

  .tabs { display: flex; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .tab {
    flex: 1; background: none; border: none; border-right: 1px solid var(--border);
    color: var(--text-ghost); font: inherit; font-size: 10.5px; padding: 6px 2px; cursor: pointer;
  }
  .tab:last-child { border-right: none; }
  .tab:hover { color: var(--text); }
  .tab.on { color: var(--accent); background: var(--card-bg); }
  .tab.alert { color: var(--danger); }

  .blurb { padding: 8px; font-size: 10.5px; line-height: 1.55; color: var(--text-dim); }
  .grid { display: grid; grid-template-columns: 1fr 1fr 1fr; border-top: 1px solid var(--border); }
  .cell { padding: 6px 16px; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .cell .lbl { display: block; font-size: 10.5px; color: var(--text-ghost); }
  .cell b { font-size: 12.5px; }
  .cell b.bad { color: var(--danger); }

  .bars { padding: 8px; display: flex; flex-direction: column; gap: 3px; }
  .brow { display: grid; grid-template-columns: 88px 1fr 62px; align-items: center; gap: 7px; font-size: 9.5px; }
  .bc { font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bc.dim { color: var(--text-ghost); text-transform: none; letter-spacing: 0; padding-left: 6px; }
  .btrack { height: 7px; background: var(--card-bg); border: 1px solid var(--border); }
  .bfill { height: 100%; background: var(--text-dim); }
  .bfill.mass { background: var(--accent); }
  .bfill.gen { background: var(--live, #4ec07a); }
  .bv { text-align: right; color: var(--text-ghost); }

  .warns { padding: 8px; display: flex; flex-direction: column; gap: 6px; }
  .warn { font-size: 10px; line-height: 1.45; border-left: 2px solid var(--border); padding-left: 7px; }
  .warn b { display: block; }
  .warn span { color: var(--text-dim); }
  .warn.error { border-left-color: var(--danger); }
  .warn.error b { color: var(--danger); }
  .warn.warn { border-left-color: var(--warning); }
  .warn.warn b { color: var(--warning); }
  .clean { padding: 10px 16px; font-size: 10.5px; line-height: 1.5; color: var(--text-dim); }

  .rationale { padding: 6px 16px 8px; border-top: 1px solid var(--border); }
  .rl { font-size: 10.5px; color: var(--text-ghost); }
  .rationale p { font-size: 10.5px; line-height: 1.55; color: var(--text-dim); margin-top: 3px; }
  .note { padding: 0 8px 8px; font-size: 9.5px; color: var(--warning); }

  .detail { padding: 7px 16px; background: var(--card-bg); border-bottom: 1px solid var(--border); }
  .dh { display: flex; align-items: baseline; gap: 6px; }
  .cat { font-size: 8.5px; color: var(--text-ghost); letter-spacing: .1em; }
  .gen { font-size: 10.5px; color: var(--accent); }
  .detail p { font-size: 10.5px; line-height: 1.5; color: var(--text-dim); margin: 4px 0; }
  .dm { display: flex; gap: 10px; font-size: 9.5px; color: var(--text-ghost); flex-wrap: wrap; }

  .bom { padding-bottom: 4px; }
  .cat-row { padding: 6px 16px 2px; }
  .cn { font-size: 10.5px; color: var(--text-ghost); }
  .part {
    display: flex; align-items: center; gap: 6px; width: 100%; background: none;
    border: none; color: var(--text); font: inherit; font-size: 10.5px;
    padding: 3px 8px; cursor: pointer; text-align: left;
  }
  .part:hover, .part.on { background: var(--card-bg); }
  .pn { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pm { color: var(--text-ghost); font-size: 9.5px; }
  .dot { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); flex: 0 0 auto; }

  .refine { display: flex; gap: 5px; padding: 7px 16px; border-top: 1px solid var(--border); }
  .refine input {
    flex: 1; min-width: 0; background: var(--card-bg); color: var(--text);
    border: 1px solid var(--border); font: inherit; font-size: 10px; padding: 4px 6px;
  }
  .refine input:focus { outline: none; border-color: var(--accent); }
  .rgo {
    background: none; border: 1px solid var(--border); color: var(--text-dim);
    font: inherit; font-size: 10.5px;
    padding: 4px 9px; cursor: pointer;
  }
  .rgo:hover:not(:disabled) { border-color: var(--accent); color: var(--text); }
  .rgo:disabled { opacity: .4; cursor: default; }
  .phone {
    .head { padding: 2px 0 4px; }
    .sub, .save { padding: 0 0 6px; }
    .viewport { height: clamp(96px, 46dvh - 166px, 270px); }
    .ctrl { padding: 4px 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    .vhint { left: 8px; text-align: center; }
    .tip span { display: none; }
    .ropen, .rdel, .part, .tab, .go, .rgo, .chip, .sidea { min-height: 44px; font-size: 12px; }
    .ropen { align-items: center; }
    .rdel { width: 44px; font-size: 18px; }
    .rwhen { font-size: 11px; }
    .blurb { font-size: 13px; padding: 12px 16px; }
    textarea, .refine input, .manual input { font-size: 16px; } /* Prevent iOS zoom on focus. */
    .cell { padding-inline: 8px; }
    .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
  @media (max-height: 620px) and (max-width: 499px) {
    .phone .vhint { display: none; }
    .phone .ctrl { padding-block: 0; }
  }
  @media (max-height: 500px) and (min-width: 500px) {
    .phone .overview {
      display: grid; grid-template-columns: minmax(0, 1fr) minmax(270px, 1.1fr);
      column-gap: 14px; align-items: start;
    }
    .phone .viewport { grid-column: 1; grid-row: 1 / 5; height: clamp(112px, 50dvh - 56px, 194px); }
    .phone .ctrl { padding-top: 0; }
  }
</style>
