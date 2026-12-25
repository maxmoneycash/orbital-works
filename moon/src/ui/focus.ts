/** Focus bookkeeping shared by everything that opens and closes. */

/** True for controls that take typed text. The timeline slider is an input too, but not one of these. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return target instanceof HTMLInputElement && target.type !== 'range';
}

/**
 * Opens and closes a panel for the keyboard and assistive technology: closed panels are inert, so
 * nothing inside them can be focused, and focus returns to where it was when the panel closes.
 */
export class Disclosure {
  private returnTo: HTMLElement | null = null;
  open = false;

  /** @param entry what takes the focus when the panel is opened with the keyboard */
  constructor(
    private panel: HTMLElement,
    private entry?: string,
  ) {
    panel.inert = true;
  }

  set(open: boolean) {
    if (open === this.open) return;
    this.open = open;
    this.panel.classList.toggle('open', open);
    if (open) {
      const active = document.activeElement;
      this.returnTo = active instanceof HTMLElement && active !== document.body ? active : null;
      this.panel.inert = false;
      if (this.entry && this.returnTo?.matches('button:focus-visible')) {
        this.panel.querySelector<HTMLElement>(this.entry)?.focus({ preventScroll: true });
      }
      return;
    }
    // Making the subtree inert blurs whatever was focused in it, so look first.
    const hadFocus = this.panel.contains(document.activeElement);
    this.panel.inert = true;
    if (hadFocus && this.returnTo?.isConnected) this.returnTo.focus({ preventScroll: true });
    this.returnTo = null;
  }
}

/** Makes everything except `keep` inert while a modal covers the app; returns the undo. */
export function isolate(keep: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  const siblings = [...(keep.parentElement?.children ?? []), document.getElementById('scene')];
  for (const node of siblings) {
    if (!(node instanceof HTMLElement) || node === keep || node.inert) continue;
    node.inert = true;
    changed.push(node);
  }
  return () => {
    for (const node of changed) node.inert = false;
  };
}
