<script lang="ts">
  import { tick } from 'svelte';
  import SpacecraftPreview from './shared/SpacecraftPreview.svelte';
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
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

  async function togglePart(button: HTMLButtonElement, id: string) {
    selected = selected === id ? null : id;
    if (!selected) return;
    // A row at the foot of the sheet opens below the fold. Reveal that row
    // and its detail together, without moving the view after a model tap.
    await tick();
    if (button.isConnected && selected === id) button.parentElement?.scrollIntoView({ block: 'nearest' });
  }

  const fmt = (n: number, d = 0) =>
    Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }) : '—';
</script>

{#snippet anatomyContent()}
  <div class="an" class:phone={uiStore.isMobile}>
    <div class="overview">
      <div class="pick">
        <Select
          id="an-craft"
          aria-label="Spacecraft"
          value={craftId}
          onchange={(e: Event) => {
            manual = (e.currentTarget as HTMLSelectElement).value;
            selected = null;
          }}
        >
          {#each FLEET as f}<option value={f.id}>{f.name}</option>{/each}
        </Select>
      </div>

      <div class="viewport">
        <SpacecraftPreview {parts} {explode} bind:selected={() => sel?.id ?? null, id => selected = id}>
          {#if sel}
            <span class="caption">{sel.name}</span>
          {/if}
        </SpacecraftPreview>
      </div>

      <div class="ctrl">
        <Slider
          label="Exploded" min={0} max={1} step={0.01} touch={uiStore.isMobile}
          value={explode} display={Math.round(explode * 100) + '%'}
          oninput={(e: Event) => (explode = +(e.currentTarget as HTMLInputElement).value)}
        />
      </div>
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

    <div class="bom">
      {#each CATS.filter((c) => grouped[c]) as cat}
        <div class="bc">{cat}</div>
        {#each grouped[cat] as p}
          <div>
            <button
              class="br"
              class:on={selected === p.id}
              aria-expanded={selected === p.id}
              onclick={e => togglePart(e.currentTarget, p.id)}
            >
              <span class="bn">{p.name}</span>
              <span class="bo">{p.origin}</span>
              <span class="bm">{fmt(p.mass, p.mass < 10 ? 1 : 0)} kg</span>
            </button>
            {#if selected === p.id}
              <div class="detail">
                <p>{p.note}</p>
                <span>{p.year} · {p.spec}</span>
              </div>
            {/if}
          </div>
        {/each}
      {/each}
    </div>
  </div>
{/snippet}

{#if uiStore.isMobile}
  <MobileSheet id="anatomy" title="Anatomy" tall>
    {@render anatomyContent()}
  </MobileSheet>
{:else if uiStore.anatomyOpen}
  <DraggableWindow
    title="Anatomy"
    id="anatomy"
    bind:open={uiStore.anatomyOpen}
    focus={uiStore.anatomyFocus}
    initialX={20}
    initialY={90}
    expandOnFocus
    clearTools
    noPad
  >
    {@render anatomyContent()}
  </DraggableWindow>
{/if}

<style>
  .an { width: 360px; max-height: min(720px, calc(100dvh - 128px)); overflow-y: auto; }
  .pick { padding: 8px 16px; }
  .pick :global(select) { width: 100%; }
  .viewport {
    height: clamp(112px, 100dvh - 240px, 240px); position: relative; overflow: hidden;
    background: var(--card-bg);
  }
  .caption {
    position: absolute; z-index: 1; left: 8px; top: 6px; max-width: calc(100% - 16px);
    padding: 3px 7px; pointer-events: none; font-size: 12px; line-height: 1.35;
    color: var(--text); background: color-mix(in srgb, var(--bg) 78%, transparent);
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
  .detail { padding: 8px 14px; font-size: 11px; line-height: 1.5; color: var(--text-ghost); }
  .detail p { margin-bottom: 6px; color: var(--text-dim); }
  .bom { padding-bottom: 12px; }
  .bc {
    font-size: 11px; color: var(--text-ghost);
    padding: 10px 14px 3px;
  }
  .br {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px;
    width: 100%; text-align: left; padding: 3px 12px;
    background: none; border: none; border-left: 2px solid transparent;
    color: inherit; font: inherit; cursor: pointer;
  }
  .br:hover { background: var(--card-bg); }
  .br.on { border-left-color: var(--live); background: var(--card-bg); }
  .bn { font-size: 11.5px; color: var(--text-dim); }
  .br.on .bn { color: var(--live); }
  .bo { grid-column: 1; font-size: 10px; color: var(--text-ghost); }
  .bm { grid-column: 2; grid-row: 1 / 3; align-self: center; font-size: 11px; color: var(--text-ghost); }
  .phone { width: 100%; max-height: none; overflow: visible; }
  .phone .pick { padding: 0 0 8px; }
  .phone .pick :global(select) { min-height: 44px; font-size: 16px; }
  .phone .viewport { height: clamp(100px, 46dvh - 168px, 260px); }
  .phone .ctrl { padding: 0 0 6px; }
  .phone .br { min-height: 44px; align-content: center; }
  .phone .bn { font-size: 14px; }
  .phone :is(.detail, .blurb, .caution) { font-size: 13px; }
  .phone :is(.bm, .bo, .bc, .lbl) { font-size: 12px; }
  @media (max-height: 500px) and (min-width: 500px) {
    .phone .overview {
      display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      column-gap: 12px; align-items: center; margin-bottom: 8px;
    }
    .phone .viewport { grid-column: 1; grid-row: 1 / 3; height: max(106px, 50dvh - 66px); }
    .phone .pick { grid-column: 2; padding: 0; }
    .phone .ctrl { grid-column: 2; padding: 0; }
  }
</style>
