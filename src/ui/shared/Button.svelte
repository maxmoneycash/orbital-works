<script lang="ts">
  let {
    onclick,
    disabled = false,
    active = false,
    variant = 'default',
    size = 'sm',
    class: extraClass = '',
    children,
    ...rest
  }: {
    onclick?: (e: MouseEvent) => void;
    disabled?: boolean;
    active?: boolean;
    variant?: 'default' | 'ghost' | 'danger';
    size?: 'xs' | 'sm' | 'md' | 'lg';
    class?: string;
    children: any;
    [key: string]: unknown;
  } = $props();
</script>

<button
  class="btn btn-{variant} btn-{size} {extraClass}"
  class:active
  {onclick}
  {disabled}
  {...rest}
>
  {@render children()}
</button>

<style>
  .btn {
    font-family: inherit;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
  }
  .btn :global(svg) {
    width: 1.1em;
    height: 1.1em;
    flex-shrink: 0;
  }
  .btn:disabled { opacity: 0.4; cursor: default; }

  /* ── Variants ── */
  .btn-default {
    background: none;
    border: 1px solid var(--border);
    color: var(--text-dim);
  }
  .btn-default:hover:not(:disabled) { border-color: var(--border-hover); color: var(--text); }
  .btn-default.active { color: var(--accent); border-color: var(--accent); }

  .btn-ghost {
    background: none;
    border: none;
    color: var(--text-ghost);
  }
  .btn-ghost:hover:not(:disabled) { color: var(--text-dim); }
  .btn-ghost.active { color: var(--accent); }

  .btn-danger {
    background: none;
    border: 1px solid var(--border);
    color: var(--text-dim);
  }
  .btn-danger:hover:not(:disabled) { border-color: var(--danger); color: var(--danger-bright); }

  /* ── Sizes ── */
  .btn-xs {
    font-size: 9px;
    padding: 1px 5px;
  }
  .btn-sm {
    font-size: 11px;
    padding: 3px 10px;
  }
  .btn-md {
    font-size: 13px;
    padding: 4px 14px;
  }
  .btn-lg {
    font-size: 12px;
    padding: 5px 18px;
  }

  /* The plain look: soft pills, no outlines. */
  :global(html:not([data-theme-style])) .btn { border-radius: 999px; transition: background-color .15s, color .15s, transform .15s; }
  :global(html:not([data-theme-style])) .btn:active:not(:disabled) { transform: scale(0.97); }
  :global(html:not([data-theme-style])) .btn:focus-visible { outline: 1.5px solid var(--text); outline-offset: 1px; }
  :global(html:not([data-theme-style])) .btn-default, :global(html:not([data-theme-style])) .btn-danger { border-color: transparent; background: color-mix(in srgb, var(--text) 11%, transparent); color: var(--text); }
  :global(html:not([data-theme-style])) .btn-default:where(:not(.active)):hover:not(:disabled), :global(html:not([data-theme-style])) .btn-danger:hover:not(:disabled) { border-color: transparent; background: color-mix(in srgb, var(--text) 20%, transparent); }
  :global(html:not([data-theme-style])) .btn-default.active { border-color: transparent; background: var(--text); color: var(--bg); }
  :global(html:not([data-theme-style])) .btn-ghost.active { color: var(--text); }
  :global(html:not([data-theme-style])) .btn-xs { font-size: 11px; line-height: 16px; padding: 1px 9px; }
  :global(html:not([data-theme-style])) .btn-ghost.btn-xs { padding: 1px 6px; }
  :global(html:not([data-theme-style])) .btn-sm { font-size: 12px; }
</style>
