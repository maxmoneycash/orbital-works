/** Run with tsx scripts/passes/scroll-check.ts. */
import assert from 'node:assert/strict';
import { ui } from '../world/ui-fixture';
import { passTableScroll } from '../../src/passes/pass-scroll';

// A fresh table starts at zero. A shorter result clamps a restored offset.
class Viewport extends EventTarget {
  private top = 0;
  constructor(private limit = 12000) { super(); }
  get scrollTop() { return this.top; }
  set scrollTop(value: number) { this.top = Math.max(0, Math.min(this.limit, value)); }
  scroll(top: number) {
    this.scrollTop = top;
    this.dispatchEvent(new Event('scroll'));
  }
}

let virtualTop = 0;
const table = passTableScroll(ui, top => { virtualTop = top; });
function openTable(limit?: number) {
  const node = new Viewport(limit);
  const { destroy } = table.mount(node as unknown as HTMLDivElement);
  return { node, destroy };
}
ui.isMobile = true;
ui.switchMobileSheet('passes');
ui.setPassesTab('nearby');
let list = openTable();
list.node.scroll(2538);
assert.equal(virtualTop, 2538);
for (const tool of ['pass-filters', 'polar-plot', 'doppler']) {
  const previous = list;
  ui.openMobileSheet(tool);
  previous.destroy();
  ui.closeMobileSheet();
  list = openTable();
  previous.node.scroll(0);
  assert.equal(list.node.scrollTop, 2538);
  assert.equal(virtualTop, list.node.scrollTop, 'the remounted table and its virtual rows must agree');
}
console.log('ok   returning from filters and plots restores the inner pass table');

table.reset();
assert.equal(list.node.scrollTop, 0);
assert.equal(virtualTop, 0);
list.node.scroll(3200);
list.destroy();
list = openTable(240);
assert.equal(list.node.scrollTop, 240);
assert.equal(virtualTop, 240);
list.destroy();
ui.setPassesTab('selected');
list = openTable();
assert.equal(virtualTop, 0);
list.node.scroll(1800);
ui.switchMobileSheet('more');
list.destroy();
ui.switchMobileSheet('passes');
list = openTable();
assert.equal(virtualTop, 0);
assert.equal(list.node.scrollTop, 0);
list.destroy();
console.log('ok   filters clamp shorter results, tab changes and new visits start at the top');
