/**
 * The player's space program: the money missions earn, the upgrades it has
 * bought, and which satellite flies next. Kept in this browser, beside the
 * career. The rules for all of it are in `game/program.ts`; this is the
 * keeping.
 */
import { CRAFT, NO_LEVELS, STANDARD, UPGRADES, backPay, craftFromDesign, nextPrice, type Craft, type Earned, type Levels, type UpgradeId } from '../game/program';
import { SCENARIOS } from '../game/sim';
import { loadHistory } from '../data/design-history';
import { designLabel } from '../data/design-label';
import { preferences } from '../data/preferences';

const KEY = 'orbital_program';
const FLEET_NAMES = CRAFT.map(c => c.name);

function read(key: string): unknown {
  try { return JSON.parse(preferences.getItem(key) ?? 'null'); } catch { return null; }
}
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

class ProgramStore {
  /** Money in hand, in millions. */
  funds = $state(0);
  levels = $state<Levels>({ ...NO_LEVELS });
  // A link opened with full or blocked storage can fly in this tab without
  // saving an ID that no other visit could resolve.
  private preferredId = $state(STANDARD.id);
  private tabId = $state<string>();
  private temporaryIds = new Set<string>();
  get craftId() { return this.tabId ?? this.preferredId; }
  /** The player's own designs, from the AI Designer's history. */
  own = $state.raw<Craft[]>([]);

  constructor() {
    this.refreshDesigns();
    if (this.load()) return;
    // A player from before there was funding: what their wins and dailies would have paid.
    const wins = read('orbital_command_wins'), career = read('orbital_career');
    const dailies = isObject(career) && isObject(career.dailies) ? Object.keys(career.dailies).length : 0;
    this.funds = backPay(isObject(wins) ? wins as Record<string, number> : {}, SCENARIOS, dailies);
    this.save();
  }

  /** Every satellite that can fly: the ready-made ones, then the player's own. */
  get fleet(): Craft[] { return [...CRAFT, ...this.own]; }
  get craft(): Craft { return this.fleet.find((c) => c.id === this.craftId) ?? STANDARD; }
  /** Upgrades the money in hand would buy now. */
  get affordable() { return UPGRADES.filter((u) => { const p = nextPrice(u, this.levels); return p != null && p <= this.funds; }); }
  /** Levels bought, and how many there are. */
  get bought() { return UPGRADES.reduce((n, u) => n + this.levels[u.id], 0); }

  private writable = false;
  /** Take what storage holds; false if it holds nothing readable. */
  private load(): boolean {
    const v = read(KEY);
    if (!isObject(v) || typeof v.funds !== 'number' || !Number.isFinite(v.funds)) {
      // Preferences returns null for blocked reads too. Confirm an empty
      // slot before writing defaults over a saved craft, funds or upgrades.
      try { this.writable = localStorage.getItem(KEY) === null; }
      catch { this.writable = false; }
      return false;
    }
    this.writable = true;
    this.funds = Math.max(0, Math.round(v.funds));
    const l = isObject(v.levels) ? v.levels : {};
    this.levels = Object.fromEntries(UPGRADES.map((u) => {
      const n = Number(l[u.id]);
      return [u.id, Number.isFinite(n) ? Math.min(u.prices.length, Math.max(0, Math.floor(n))) : 0];
    })) as Levels;
    if (typeof v.craft === 'string') this.preferredId = v.craft;
    return true;
  }

  private save() {
    if (!this.writable) return;
    preferences.setItem(KEY, JSON.stringify({ funds: this.funds, levels: this.levels, craft: this.preferredId }));
  }

  choose(id: string) {
    // Another tab may have earned or spent since: start from what is kept.
    this.load();
    if (this.temporaryIds.has(id)) {
      this.tabId = id;
      return;
    }
    this.tabId = undefined;
    this.preferredId = id;
    this.save();
  }

  earn(e: Earned) {
    if (!e.total) return;
    this.load();
    this.funds += e.total;
    this.save();
  }

  /** Buy the next level of an upgrade; false if it is not for sale or too dear. */
  buy(id: UpgradeId): boolean {
    this.load();
    const u = UPGRADES.find((x) => x.id === id), price = u ? nextPrice(u, this.levels) : null;
    if (!u || price == null || price > this.funds) return false;
    this.funds -= price;
    this.levels = { ...this.levels, [id]: this.levels[id] + 1 };
    this.save();
    return true;
  }

  /** Fly and mission setup run synchronously. Use one snapshot even if the
   * next read would see a different revision or storage has become blocked. */
  private startingDesign = false;
  withDesign(entryId: string, start: (craft: Craft) => void) {
    const craft = this.refreshDesigns(entryId);
    if (!craft) return false;
    this.startingDesign = true;
    try { start(craft); }
    finally { this.startingDesign = false; }
    return true;
  }

  /** Resolve Fly by history entry. Names alone can refer to different vehicles. */
  refreshDesigns(entryId?: string) {
    if (this.startingDesign) return;
    const fleet: Craft[] = [];
    let chosen: Craft | undefined;
    const history = loadHistory();
    const temporaryIds = new Set<string>();
    for (const entry of history) {
      const craft = craftFromDesign(entry.design);
      if (!craft) continue;
      // Keep the existing own:<name> selection for the original.
      if (entry.variantId) craft.id = 'saved:' + entry.variantId;
      if (entry.temporary) temporaryIds.add(craft.id);
      craft.label = designLabel(entry, history, FLEET_NAMES);
      if (entry.id === entryId) chosen = craft;
      fleet.push(craft);
    }
    // If another tab replaced the requested preview, a failed Fly must
    // leave an existing plan and its forecast on the same spacecraft.
    if (entryId !== undefined && !chosen) return;
    this.temporaryIds = temporaryIds;
    if (this.tabId && !fleet.some(c => c.id === this.tabId)) this.tabId = undefined;
    this.own = fleet;
    return chosen;
  }
}

export const programStore = new ProgramStore();
