<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  let {
    value = $bindable(''),
    size = 'sm',
    class: extraClass = '',
    ...rest
  }: Omit<HTMLInputAttributes, 'size' | 'value' | 'class'> & {
    value?: string | number;
    size?: 'xs' | 'sm' | 'md' | 'lg';
    class?: string;
  } = $props();
</script>

<input class="inp inp-{size} {extraClass}" bind:value {...rest} />

<style>
  .inp {
    background: var(--ui-bg);
    border: 1px solid var(--border);
    color: var(--text-muted);
    font-family: inherit;
    box-sizing: border-box;
  }
  .inp:disabled { opacity: 0.4; cursor: default; }
  .inp:hover:not(:disabled) { border-color: var(--border-hover); }
  .inp:focus { border-color: var(--border-hover); outline: none; }
  .inp::placeholder { color: var(--text-ghost); }

  .inp-xs { font-size: 9px; padding: 1px 3px; }
  .inp-sm { font-size: 11px; padding: 2px 4px; }
  .inp-md { font-size: 13px; padding: 3px 6px; }
  .inp-lg { font-size: 12px; padding: 4px 8px; }

  :global(html:not([data-theme-style])) .inp { border-color: transparent; border-radius: 9px; background: color-mix(in srgb, var(--text) 8%, transparent); color: var(--text); }
  :global(html:not([data-theme-style])) .inp:hover:not(:disabled) { border-color: transparent; background: color-mix(in srgb, var(--text) 12%, transparent); }
  :global(html:not([data-theme-style])) .inp:focus { border-color: color-mix(in srgb, var(--text) 38%, transparent); }
  :global(html:not([data-theme-style])) .inp-xs { font-size: 11px; padding: 2px 6px; }
  :global(html:not([data-theme-style])) .inp-sm { font-size: 12px; padding: 4px 8px; }
  :global(html:not([data-theme-style])) .inp-md { font-size: 14px; padding: 6px 11px; }
  :global(html:not([data-theme-style])) .inp-lg { font-size: 13px; padding: 6px 11px; }
</style>
