<script lang="ts">
  import SpacecraftPreview from './shared/SpacecraftPreview.svelte';
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import Select from './shared/Select.svelte';
  import Slider from './shared/Slider.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import {
    FLEET, PART_BY_ID, CATS, analyze, type Part,
  } from '../data/spacecraft';

  function guessCraft(name: string): string {
    const n = name.toUpperCase();
    if (n.includes('STARLINK')) return 'sl-v2mini';
    if (n.includes('ONEWEB')) return 'ow-g1';
    if (n.includes('ICEYE')) return 'iceye-x';
    if (n.includes('FLOCK') || n.includes('DOVE')) return 'planet-dove';
    if (n.includes('SENTINEL-2')) return 'sentinel-2';
    if (n.includes('NAVSTAR') || n.includes('GPS')) return 'gps-iii';
    if (n.includes('BLUEBIRD')) return 'ast-bb2';
    if (n.includes('WORLDVIEW') || n.includes('LEGION')) return 'legion';
    return 'sl-v2mini';
  }

  let manual = $state<string | null>(null);
  let explode = $state(0);
  let selected = $state<string | null>(null);

  const tracked = $derived(uiStore.selectedSatData.length ? uiStore.selectedSatData[0] : null);
  const craftId = $derived(manual ?? (tracked ? guessCraft(tracked.name) : 'sl-v2mini'));
  const craft = $derived(FLEET.find((f) => f.id === craftId)!);
  const parts = $derived(craft.parts.map((id) => PART_BY_ID[id]).filter((p): p is Part => !!p));
  const budget = $derived(analyze(parts));
  const grouped = $derived.by(() => {
    const g: Record<string, Part[]> = {};
    for (const p of parts) (g[p.cat] ||= []).push(p);
    return g;
  });
  const sel = $derived(parts.find(part => part.id === selected));

  const fmt = (n: number, d = 0) =>
    Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }) : '—';
</script>

{#if uiStore.anatomyOpen}
  <DraggableWindow
    title="Anatomy"
    id="anatomy"
    bind:open={uiStore.anatomyOpen}
    focus={uiStore.anatomyFocus}
    initialX={20}
    initialY={90}
    noPad
  >
    <div class="an">
      <div class="pick">
        <Select
          id="an-craft"
          value={craftId}
          onchange={(e: Event) => {
            manual = (e.currentTarget as HTMLSelectElement).value;
            selected = null;
          }}
        >
          {#each FLEET as f}<option value={f.id}>{f.name}</option>{/each}
        </Select>
      </div>

      <div class="viewport"><SpacecraftPreview {parts} {explode} selected={sel?.id ?? null} /></div>

      <div class="ctrl">
        <Slider
          label="Exploded" min={0} max={1} step={0.01}
          value={explode} display={Math.round(explode * 100) + '%'}
          oninput={(e: Event) => (explode = +(e.currentTarget as HTMLInputElement).value)}
        />
      </div>

      <p class="blurb">{craft.blurb}</p>
      {#if craft.caution}
        <p class="caution"><b>Not disclosed.</b> {craft.caution}</p>
      {/if}

      <div class="grid">
        <div class="cell"><span class="lbl">Launch mass</span><b>{fmt(budget.mass)} kg</b></div>
        <div class="cell"><span class="lbl">Published</span><b>{fmt(craft.mass)} kg</b></div>
        <div class="cell"><span class="lbl">Array</span><b>{fmt(budget.gen)} W</b></div>
        <div class="cell">
          <span class="lbl">Margin</span>
          <b class:bad={budget.margin < 0}>{budget.margin >= 0 ? '+' : ''}{fmt(budget.margin)} W</b>
        </div>
      </div>

      {#if sel}
        <div class="detail">
          <div class="dh"><span class="cat">{sel.cat}</span><b>{sel.name}</b></div>
          <p>{sel.note}</p>
          <div class="dm">
            <span>{sel.origin}, {sel.year}</span>
            <span>{fmt(sel.mass, sel.mass < 10 ? 1 : 0)} kg</span>
            <span>{sel.spec}</span>
          </div>
        </div>
      {/if}

      <div class="bom">
        {#each CATS.filter((c) => grouped[c]) as cat}
          <div class="bc">{cat}</div>
          {#each grouped[cat] as p}
            <button
              class="br"
              class:on={selected === p.id}
              onclick={() => (selected = selected === p.id ? null : p.id)}
            >
              <span class="bn">{p.name}</span>
              <span class="bo">{p.origin}</span>
              <span class="bm">{fmt(p.mass, p.mass < 10 ? 1 : 0)} kg</span>
            </button>
          {/each}
        {/each}
      </div>
    </div>
  </DraggableWindow>
{/if}

<style>
  .an { min-width: 320px; max-width: 360px; display: flex; flex-direction: column; }
  @media (max-width: 767px) { .an { min-width: unset; max-width: unset; width: 100%; } }
  .pick { padding: 8px 16px; border-bottom: 1px solid var(--border); }
  .viewport {
    height: 240px; position: relative; overflow: hidden;
    border-bottom: 1px solid var(--border); background: var(--card-bg);
  }
  .ctrl { padding: 6px 16px; }
  .blurb, .caution {
    margin: 0; padding: 0 12px 8px;
    font-size: 11px; line-height: 1.5; color: var(--text-dim);
  }
  .caution { color: var(--text-ghost); border-left: 2px solid var(--warning); margin: 0 12px 8px; padding: 4px 16px; }
  .caution b { color: var(--warning); }
  .grid { display: grid; grid-template-columns: 1fr 1fr; border-top: 1px solid var(--border); }
  .cell {
    padding: 6px 16px; display: flex; flex-direction: column; gap: 1px;
    border-right: 1px solid var(--border); border-bottom: 1px solid var(--border);
  }
  .cell:nth-child(2n) { border-right: none; }
  .cell b { font-size: 14px; color: var(--text); font-weight: 500; }
  .cell b.bad { color: var(--danger); }
  .lbl {
    font-size: 10.5px; color: var(--text-ghost);
  }
  .detail { padding: 8px 16px; border-bottom: 1px solid var(--border); }
  .dh { display: flex; align-items: baseline; gap: 8px; }
  .dh b { color: var(--text); font-size: 13px; }
  .cat { font-size: 9px; letter-spacing: 0.8px; color: var(--live); }
  .detail p { margin: 5px 0 6px; font-size: 11px; line-height: 1.5; color: var(--text-dim); }
  .dm { display: flex; flex-wrap: wrap; gap: 4px 12px; font-size: 9.5px; color: var(--text-ghost); }
  .bom { max-height: 220px; overflow-y: auto; }
  .bc {
    font-size: 9px; letter-spacing: 1px; color: var(--text-ghost);
    padding: 8px 16px 2px;
  }
  .br {
    display: grid; grid-template-columns: 1fr auto; column-gap: 8px;
    width: 100%; text-align: left; padding: 3px 12px;
    background: none; border: none; border-left: 2px solid transparent;
    color: inherit; font: inherit; cursor: pointer;
  }
  .br:hover { background: var(--card-bg); }
  .br.on { border-left-color: var(--live); background: var(--card-bg); }
  .bn { font-size: 11.5px; color: var(--text-dim); }
  .br.on .bn { color: var(--live); }
  .bo { grid-column: 1; font-size: 9px; color: var(--text-ghost); }
  .bm { grid-row: 1 / 3; align-self: center; font-size: 9.5px; color: var(--text-ghost); }
</style>
