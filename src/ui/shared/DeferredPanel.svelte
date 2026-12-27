<script lang="ts">
  import { untrack, type Component } from 'svelte';
  import { worldStore } from '../../stores/world.svelte';
  import { uiStore } from '../../stores/ui.svelte';
  import { restoreWindowOpen } from './DraggableWindow.svelte';

  let {
    label,
    load,
    id,
    sheet = id,
    open = $bindable(false),
    needed = false,
  }: {
    label: string;
    load: () => Promise<{ default: Component }>;
    /** Desktop windows that restore their layout opt in with their storage key. */
    id?: string;
    /** Sheets usually share that key. Some tools have just one of the two. */
    sheet?: string;
    open?: boolean;
    /** Another route to a tool, such as a shared spacecraft or a radio prefill. */
    needed?: boolean;
  } = $props();

  untrack(() => {
    if (id && restoreWindowOpen(id)) open = true;
  });

  const visible = $derived(sheet && uiStore.isMobile ? uiStore.activeMobileSheet === sheet : open);
  const requested = $derived(needed || (visible && worldStore.stop === 'earth' && worldStore.scene !== 'out'));
  let Panel = $state.raw<Component>();
  let pending = $state(false);
  let failed = $state<'module' | 'style' | null>(null);
  let slow = $state(false);

  async function start() {
    pending = true;
    failed = null;
    const timer = setTimeout(() => slow = true, 450);
    try {
      const module = await load();
      Panel = module.default;
    } catch (error) {
      // Vite remembers a requested stylesheet even after a failed transfer.
      // Retrying that import alone would mount the panel with missing styles.
      failed = error instanceof Error && error.message.startsWith('Unable to preload CSS') ? 'style' : 'module';
    } finally {
      clearTimeout(timer);
      pending = false;
      slow = false;
    }
  }

  // Only defer the first use. The panel controls its own visibility, so closing
  // it keeps drafts, chart settings and exit transitions intact.
  $effect(() => {
    if (requested && !Panel && !pending && !failed) void start();
  });
</script>

{#if Panel}
  <Panel />
{:else if requested && (failed || slow)}
  <div class="panel-state" role="status">
    {#if failed}
      <span>Couldn’t load {label}.</span>
      {#if failed === 'module'}<button type="button" onclick={start}>Try again</button>{/if}
      <button type="button" onclick={() => location.reload()}>Reload</button>
    {:else}
      <span>Loading {label}…</span>
    {/if}
  </div>
{/if}

<style>
  .panel-state {
    position: absolute;
    z-index: 1200;
    bottom: calc(var(--mobile-nav-footprint) + env(safe-area-inset-bottom) + 12px);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    width: max-content;
    max-width: calc(100% - 32px);
    padding: 10px 16px;
    border-radius: 16px;
    font-size: 13px;
    line-height: 1.4;
    background: var(--modal-bg);
    color: var(--text);
  }
  :global(.panel-state) ~ .panel-state { display: none; }
  button {
    background: none;
    border: 0;
    color: var(--accent);
    cursor: pointer;
    font: inherit;
    white-space: nowrap;
  }
</style>
