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
import { dailyTimes, isRecord, readProgress, validScore, writeProgress } from '../data/command-progress';

const KEY = 'orbital_program';
const FLEET_NAMES = CRAFT.map(c => c.name);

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
    if (this.load() || !this.writable) return;
    // A player from before there was funding: what their wins and dailies would have paid.
    const wins = readProgress('orbital_command_wins'), career = readProgress('orbital_career');
    const scores: Record<string, number> = {};
    for (const [id, score] of Object.entries(wins ?? {})) if (validScore(score)) scores[id] = score;
    this.funds = backPay(scores, SCENARIOS, Object.keys(dailyTimes(career?.dailies)).length);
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
  // Reapply only this tab's unsaved changes to a newer balance. A level
  // another tab already bought must not cost the player a second time.
  private pendingPay = 0;
  // Keep the most recent daily with its payment. Its Career record can
  // be in a different tab or still waiting for room to save.
  private daily?: string;
  private pendingDailyPay = 0;
  private pendingFirsts = new Map<string, number>();
  private pendingCraft = false;
  private pendingBuys: { id: UpgradeId; level: number }[] = [];

  /** Two tabs may both have paid a first win while one couldn't save.
   * Keep its repeat-win and medal pay. Once our score sticks, a later
   * balance update mustn't mistake our own win for another tab's. */
  resolveFirstWins(saved: ReturnType<typeof readProgress>, scoresSaved: boolean) {
    for (const [id, extra] of this.pendingFirsts) {
      if (validScore(saved?.[id])) this.pendingPay -= extra;
      else if (!scoresSaved) continue;
      this.pendingFirsts.delete(id);
    }
  }

  /** Take what storage holds; false if it holds nothing readable. */
  private load(): boolean {
    const v = readProgress(KEY);
    if (!v || typeof v.funds !== 'number' || !Number.isFinite(v.funds)) {
      this.writable = v === null;
      return false;
    }
    this.writable = true;
    if (this.pendingFirsts.size) this.resolveFirstWins(readProgress('orbital_command_wins'), false);
    if (this.pendingDailyPay && this.daily === v.daily) {
      this.pendingPay -= this.pendingDailyPay;
      this.pendingDailyPay = 0;
    }
    if (!this.pendingDailyPay) this.daily = typeof v.daily === 'string' ? v.daily : undefined;
    this.funds = Math.max(0, Math.round(v.funds)) + this.pendingPay;
    const l = isRecord(v.levels) ? v.levels : {};
    const levels = Object.fromEntries(UPGRADES.map((u) => {
      const raw = l[u.id], n = typeof raw === 'string' || typeof raw === 'number' ? Number(raw) : 0;
      return [u.id, Number.isFinite(n) ? Math.min(u.prices.length, Math.max(0, Math.floor(n))) : 0];
    })) as Levels;
    for (const { id, level } of this.pendingBuys) {
      if (levels[id] !== level) continue;
      const price = UPGRADES.find(u => u.id === id)!.prices[level];
      if (price > this.funds) continue;
      this.funds -= price;
      levels[id]++;
    }
    this.levels = levels;
    if (!this.pendingCraft && typeof v.craft === 'string') this.preferredId = v.craft;
    return true;
  }

  private save() {
    if (!this.writable || !writeProgress(KEY, { funds: this.funds, levels: this.levels, craft: this.preferredId, daily: this.daily })) return;
    this.pendingPay = this.pendingDailyPay = 0;
    this.pendingFirsts.clear();
    this.pendingCraft = false;
    this.pendingBuys.length = 0;
  }

  flush() {
    if (!this.pendingPay && !this.pendingCraft && !this.pendingBuys.length) return;
    this.load();
    this.save();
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
    this.pendingCraft = true;
    this.save();
  }

  earn(e: Earned & { pendingFirst?: { id: string; extra: number } }, daily?: string) {
    if (!e.total) return false;
    this.load();
    if (daily) {
      if (this.daily === daily) return false;
      this.daily = daily;
      this.pendingDailyPay = e.total;
    }
    this.funds += e.total;
    this.pendingPay += e.total;
    if (e.pendingFirst) this.pendingFirsts.set(e.pendingFirst.id, e.pendingFirst.extra);
    this.save();
    return true;
  }

  /** Buy the next level of an upgrade; false if it is not for sale or too dear. */
  buy(id: UpgradeId): boolean {
    this.load();
    const u = UPGRADES.find((x) => x.id === id), price = u ? nextPrice(u, this.levels) : null;
    if (!u || price == null || price > this.funds) return false;
    this.funds -= price;
    this.pendingBuys.push({ id, level: this.levels[id] });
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
