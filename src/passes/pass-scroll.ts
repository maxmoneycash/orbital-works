import type { uiStore } from '../stores/ui.svelte';

/** The virtual table scrolls independently of the sheet. Going Back recreates
 * the table, so restore its actual scroll position and read back any clamping. */
export function passTableScroll(ui: typeof uiStore, update: (top: number) => void) {
  const offsets = new WeakMap<object, { tab: typeof ui.passesTab; top: number }>();
  const visit = () => ui.isMobile ? ui.mobileSheetPosition : ui;
  let active: HTMLDivElement | null = null;

  function mount(node: HTMLDivElement) {
    active = node;
    const key = visit();
    const saved = offsets.get(key);
    const tab = ui.passesTab;
    const position = { tab, top: saved?.tab === tab ? saved.top : 0 };
    offsets.set(key, position);

    function remember() {
      if (active !== node) return;
      position.top = node.scrollTop;
      update(position.top);
    }

    node.scrollTop = position.top;
    remember();
    node.addEventListener('scroll', remember);
    return { destroy() {
      node.removeEventListener('scroll', remember);
      if (active === node) active = null;
    } };
  }

  function reset() {
    const saved = offsets.get(visit());
    if (saved) saved.top = 0;
    if (active) active.scrollTop = 0;
    update(0);
  }

  return { mount, reset };
}
