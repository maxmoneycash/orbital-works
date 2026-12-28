/** One pointer owns a sheet gesture. A cancellation must never navigate. */
export class SheetGesture {
  private owner: number | null = null;
  private start = 0;
  private travelled = false;

  begin(id: number, y: number) {
    if (this.owner !== null) return false;
    this.owner = id;
    this.start = y;
    this.travelled = false;
    return true;
  }

  move(id: number, y: number) {
    if (id !== this.owner) return null;
    const dy = y - this.start;
    if (Math.abs(dy) > 6) this.travelled = true;
    return this.travelled ? dy : 0;
  }

  end(id: number, y: number, height: number, expanded: boolean) {
    const dy = this.move(id, y);
    if (dy === null) return null;
    this.owner = null;
    if (!expanded && dy <= -36) return 'expand';
    if (expanded && dy >= 44) return 'collapse';
    if (!expanded && dy > Math.max(52, height * 0.3)) return 'close';
    return 'stay';
  }

  cancel(id?: number) {
    if (this.owner === null || (id !== undefined && this.owner !== id)) return false;
    this.owner = null;
    this.travelled = true;
    return true;
  }

  // Pointer clicks can be delivered after pointerup even for long drags.
  acceptsClick(detail: number) {
    return detail === 0 || !this.travelled;
  }
}
