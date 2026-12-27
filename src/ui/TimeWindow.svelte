<script lang="ts">
  import { tick } from 'svelte';
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import Button from './shared/Button.svelte';
  import { timeStore, scrubMultiplierFromOffset } from '../stores/time.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { worldStore } from '../stores/world.svelte';
  import { timeScrub } from './shared/time-scrub';
  import { settingsStore } from '../stores/settings.svelte';
  import { epochToUnix, unixToEpoch } from '../astro/epoch';
  import { getDateComponentsTz } from '../format';
  import { nudgeClock, otherOccurrence, parseLocalInput, parseUnixInput, resolveClock, type ClockParts, type TimeChoice } from './shared/time-input';
  import { ICON_TIME } from './shared/icons';

  // Hold the visible values steady during a field edit.
  let year = $state(0);
  let month = $state(0);
  let day = $state(0);
  let hour = $state(0);
  let min = $state(0);
  let sec = $state(0);

  // Which field is being edited (null = none)
  let editField = $state<keyof ClockParts | null>(null);
  let editUnix = 0;
  let editValue = $state('');

  // Epoch input
  let epochEditing = $state(false);
  let epochInputValue = $state('');
  let epochInputEl: HTMLInputElement | undefined = $state();

  const displayUnix = $derived(Math.floor(Math.round(epochToUnix(timeStore.epoch) * 1000) / 1000));
  const zoneName = $derived(settingsStore.timezoneAbbrAt(displayUnix));
  let error = $state('');
  let repeated = $state<{ unix: number; alternate: number } | null>(null);

  const alternate = $derived(repeated && !timeStore.warping
    ? otherOccurrence(displayUnix, settingsStore.timezone, repeated) : null);

  function clearFeedback() {
    error = '';
    repeated = null;
  }

  function applyTime(choice: TimeChoice, animate = false) {
    clearFeedback();
    if (!choice.ok) {
      error = choice.error;
      return;
    }
    const { unix, alternate } = choice;
    if (alternate !== undefined) repeated = { unix, alternate };
    if (animate) timeStore.warpToEpoch(unixToEpoch(unix));
    else timeStore.snapToDate(new Date(unix * 1000));
  }

  function startEpochEdit() {
    clearFeedback();
    epochEditing = true;
    epochInputValue = String(displayUnix);
    requestAnimationFrame(() => epochInputEl?.select());
  }

  function commitEpochEdit() {
    if (!epochEditing) return;
    epochEditing = false;
    applyTime(parseUnixInput(epochInputValue), true);
  }

  function finishWithKeyboard(e: KeyboardEvent, commit: () => void, cancel: () => void) {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    const parent = (e.currentTarget as HTMLInputElement).parentElement;
    if (e.key === 'Enter') commit(); else cancel();
    void tick().then(() => parent?.querySelector<HTMLButtonElement>('.nv, .epoch-value')?.focus());
  }

  function onEpochKeydown(e: KeyboardEvent) {
    finishWithKeyboard(e, commitEpochEdit, () => { epochEditing = false; });
  }

  $effect(() => {
    if (!editField) {
      const c = getDateComponentsTz(displayUnix, settingsStore.timezone);
      year = c.year;
      month = c.month;
      day = c.day;
      hour = c.hour;
      min = c.minute;
      sec = c.second;
    }
  });

  function nudge(field: keyof ClockParts, delta: number) {
    applyTime(nudgeClock(displayUnix, settingsStore.timezone, field, delta));
  }

  function startEdit(field: keyof ClockParts, currentVal: number, w = 2) {
    clearFeedback();
    editUnix = displayUnix;
    editField = field;
    editValue = String(currentVal).padStart(w, '0');
    // Focus the input after Svelte renders it
    requestAnimationFrame(() => {
      const el = document.querySelector('.nv-input') as HTMLInputElement;
      el?.select();
    });
  }

  function commitEdit() {
    if (!editField) return;
    const field = editField;
    editField = null;
    const value = /^\d+$/.test(editValue) ? Number(editValue) : NaN;
    const parts = { year, month, day, hour, minute: min, second: sec, [field]: value };
    applyTime(resolveClock(parts, settingsStore.timezone, editUnix));
  }

  function onEditKeydown(e: KeyboardEvent) {
    finishWithKeyboard(e, commitEdit, () => { editField = null; });
  }

  const pad = (n: number, w = 2) => String(n).padStart(w, '0');

  // ─── Time scrub strip ───────────────────────────────────────
  const scrubEnabled = $derived(
    (uiStore.isMobile ? uiStore.activeMobileSheet === 'time' : uiStore.timeWindowOpen)
      && !uiStore.covered && !uiStore.romanStoryActive && worldStore.stop === 'earth' && worldStore.scene !== 'out',
  );

  $effect(() => {
    // A previous edit's warning or alternate instant belongs to that view only.
    void uiStore.timeTab;
    void settingsStore.timezone;
    void scrubEnabled;
    void timeStore.scrubActive;
    clearFeedback();
  });

  function scrubSpeedLabel(offset: number): string {
    const mult = scrubMultiplierFromOffset(offset);
    return mult === 0 ? 'Paused' : timeStore.displaySpeed;
  }

  // ─── Native datetime picker (mobile) ──────────────────────
  let datePickerEl: HTMLInputElement | undefined = $state();

  function datePickerValue(): string {
    // Format as YYYY-MM-DDTHH:MM:SS for datetime-local input
    return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(min)}:${pad(sec)}`;
  }

  function onDatePickerChange(e: Event) {
    const value = (e.target as HTMLInputElement).value;
    applyTime(parseLocalInput(value, settingsStore.timezone, editUnix), true);
  }

  function openDatePicker() {
    clearFeedback();
    editUnix = displayUnix;
    if (datePickerEl) {
      datePickerEl.value = datePickerValue();
      try { datePickerEl.showPicker(); } catch { datePickerEl.click(); }
    }
  }
</script>

{#snippet nudgeGroup(field: keyof ClockParts, value: number, label: string, wide?: boolean)}
  <div class="ng" class:wide>
    <button class="nb" aria-label="Increase {label.toLowerCase()}" onclick={() => nudge(field, 1)}>
      <svg viewBox="0 0 10 6" width="10" height="6" fill="currentColor"><polygon points="5,0 10,6 0,6"/></svg>
    </button>
    {#if editField === field}
      <input
        class="nv-input" aria-label={label} inputmode="numeric"
        type="text"
        bind:value={editValue}
        onblur={commitEdit}
        onkeydown={onEditKeydown}
        maxlength={wide ? 4 : 2}
      >
    {:else}
      <button class="nv" title={label} aria-label="Edit {label.toLowerCase()}, {pad(value, wide ? 4 : 2)}" onclick={() => startEdit(field, value, wide ? 4 : 2)}>{pad(value, wide ? 4 : 2)}</button>
    {/if}
    <button class="nb" aria-label="Decrease {label.toLowerCase()}" onclick={() => nudge(field, -1)}>
      <svg viewBox="0 0 10 6" width="10" height="6" fill="currentColor"><polygon points="0,0 10,0 5,6"/></svg>
    </button>
  </div>
{/snippet}

{#snippet timeIcon()}<span class="title-icon">{@html ICON_TIME}</span>{/snippet}

{#snippet transportRow()}
  <div class="transport-row">
    <button class="tb" title="Slower (,)" onclick={() => timeStore.stepBackward()}>
      <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><polygon points="8,2 1,8 8,14"/><polygon points="15,2 8,8 15,14"/></svg>
    </button>
    <button class="tb play" title="Play/Pause (Space)" onclick={() => timeStore.togglePause()}>
      {#if timeStore.paused}
        <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><polygon points="3,1 14,8 3,15"/></svg>
      {:else}
        <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><rect x="2" y="1" width="4" height="14"/><rect x="10" y="1" width="4" height="14"/></svg>
      {/if}
    </button>
    <button class="tb" title="Reset speed (/)" onclick={() => timeStore.resetSpeed()}>
      <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><rect x="2" y="2" width="12" height="12"/></svg>
    </button>
    <button class="tb" title="Faster (.)" onclick={() => timeStore.stepForward()}>
      <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><polygon points="1,2 8,8 1,14"/><polygon points="8,2 15,8 8,14"/></svg>
    </button>
    <span class="speed" class:negative={timeStore.multiplier < 0} class:paused={timeStore.paused}>
      {timeStore.displaySpeed}
    </span>
    {#if timeStore.isRealtime}
      <span class="rt-dot" title="Real time"></span>
    {/if}
    {#if !timeStore.isRealtime}<button class="now-btn" onclick={() => timeStore.jumpToNow()}>Now</button>{/if}
  </div>
{/snippet}

{#snippet scrubStrip()}
  <div class="scrub-strip" title="Drag to run time back or forward" use:timeScrub={scrubEnabled} style="touch-action:none">
    <div class="scrub-track">
      <div class="scrub-center-line"></div>
      {#if timeStore.scrubActive}
        <div
          class="scrub-fill"
          class:reverse={timeStore.scrubOffset < 0}
          style="left:{timeStore.scrubOffset < 0 ? (50 + timeStore.scrubOffset * 50) : 50}%; width:{Math.abs(timeStore.scrubOffset) * 50}%"
        ></div>
      {/if}
    </div>
    {#if timeStore.scrubActive}<div class="scrub-labels"><span class="scrub-speed">{scrubSpeedLabel(timeStore.scrubOffset)}</span></div>{/if}
  </div>
{/snippet}

{#snippet timeFeedback()}
  {#if error}
    <div class="warning" role="alert">{error}</div>
  {:else if alternate !== null}
    {@const other = alternate}
    <div class="repeated-time" role="status">
      <span>This time repeats. Using {zoneName}.</span>
      <Button size="xs" variant="ghost" onclick={() => applyTime({ ok: true, unix: other })}>
        Use {settingsStore.timezoneAbbrAt(other)}
      </Button>
    </div>
  {/if}
{/snippet}

{#snippet mobileContent()}
  <div class="tc tc-mobile">
    {@render transportRow()}

    {#if uiStore.timeTab === 'datetime'}
      <button class="mobile-datetime" onclick={openDatePicker}>
        <span class="mobile-date">{year}-{pad(month)}-{pad(day)}</span>
        <span class="mobile-time">{pad(hour)}:{pad(min)}:{pad(sec)}</span>
        <span class="mobile-utc">{zoneName}</span>
      </button>
      <input
        bind:this={datePickerEl}
        type="datetime-local"
        step="1"
        class="date-picker-hidden" aria-label="Date and time" tabindex="-1"
        onchange={onDatePickerChange}
      >
    {:else}
      <div class="epoch-panel">
        <span class="epoch-label">Unix Timestamp</span>
        {#if epochEditing}
          <input
            class="epoch-input" aria-label="Unix timestamp" inputmode="numeric"
            type="text"
            bind:this={epochInputEl}
            bind:value={epochInputValue}
            onblur={commitEpochEdit}
            onkeydown={onEpochKeydown}
          >
        {:else}
          <button class="epoch-value" aria-label="Edit Unix timestamp, {displayUnix}" onclick={startEpochEdit}>{displayUnix}</button>
        {/if}
        <span class="epoch-hint">Tap to edit</span>
      </div>
    {/if}

    {@render timeFeedback()}
    {@render scrubStrip()}

    {#if timeStore.tleWarning}
      <div class="warning">{timeStore.tleWarning}</div>
    {/if}
  </div>
{/snippet}

{#snippet headerTabs()}
  <div class="tab-bar">
    <Button size="xs" variant="ghost" active={uiStore.timeTab === 'datetime'} onclick={() => uiStore.setTimeTab('datetime')}>Date</Button>
    <Button size="xs" variant="ghost" active={uiStore.timeTab === 'epoch'} onclick={() => uiStore.setTimeTab('epoch')}>Epoch</Button>
  </div>
{/snippet}

{#snippet desktopContent()}
  <div class="tc">
    {@render transportRow()}

    {#if uiStore.timeTab === 'datetime'}
      <div class="nudge-row">
        {@render nudgeGroup('year', year, 'Year', true)}
        {@render nudgeGroup('month', month, 'Month')}
        {@render nudgeGroup('day', day, 'Day')}
        <span class="sep"></span>
        {@render nudgeGroup('hour', hour, 'Hour')}
        {@render nudgeGroup('minute', min, 'Minute')}
        {@render nudgeGroup('second', sec, 'Second')}
        <span class="utc-label">{zoneName}</span>
      </div>
    {:else}
      <div class="epoch-panel">
        <span class="epoch-label">Unix Timestamp</span>
        {#if epochEditing}
          <input
            class="epoch-input" aria-label="Unix timestamp" inputmode="numeric"
            type="text"
            bind:this={epochInputEl}
            bind:value={epochInputValue}
            onblur={commitEpochEdit}
            onkeydown={onEpochKeydown}
          >
        {:else}
          <button class="epoch-value" aria-label="Edit Unix timestamp, {displayUnix}" onclick={startEpochEdit}>{displayUnix}</button>
        {/if}
        <span class="epoch-hint">Click to edit</span>
      </div>
    {/if}

    {@render timeFeedback()}
    {@render scrubStrip()}

    {#if timeStore.tleWarning}
      <div class="warning">{timeStore.tleWarning}</div>
    {/if}
  </div>
{/snippet}

{#if uiStore.isMobile}
  <MobileSheet id="time" title="Time" icon={timeIcon} headerExtra={headerTabs}>
    {@render mobileContent()}
  </MobileSheet>
{:else}
  <DraggableWindow id="time-control" title="Time" icon={timeIcon} headerExtra={headerTabs} bind:open={uiStore.timeWindowOpen} initialX={10} initialY={34}>
    {@render desktopContent()}
  </DraggableWindow>
{/if}

<style>
  .tc {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 240px;

  }
  .tc-mobile { min-width: unset; }
  .transport-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .tb {
    background: none;
    border: 0;
    border-radius: 999px;
    color: var(--text);
    padding: 8px 9px;
    cursor: pointer;
    line-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .tb:hover { background: color-mix(in srgb, var(--text) 12%, transparent); }
  .tb:focus-visible, .now-btn:focus-visible { outline: 1.5px solid var(--text); }
  .tb.play { min-width: 30px; }
  .speed {
    font-size: 13px;
    color: var(--text-muted);
    margin-left: 4px;
  }
  .speed.paused { color: var(--danger-bright); }
  .speed.negative { color: var(--warning-bright); }
  .rt-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--live);
    animation: pulse 2s ease-in-out infinite;
    flex-shrink: 0;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.3; }
  }
  .now-btn {
    background: color-mix(in srgb, var(--text) 11%, transparent);
    border: 0;
    border-radius: 999px;
    color: var(--text);
    font-size: 12px;
    font-family: inherit;
    padding: 4px 12px;
    cursor: pointer;
    margin-left: auto;
  }
  .now-btn:hover { background: color-mix(in srgb, var(--text) 20%, transparent); }

  /* ─── Desktop nudge row ─── */
  .nudge-row {
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 3px;
  }
  .sep { width: 10px; }
  .utc-label { color: var(--text-ghost); font-size: 11px; margin-left: 4px; padding-top: 25px; }
  .ng {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0;
    padding-top: 4px;
  }
  .nb {
    background: none;
    border: none;
    color: var(--text-ghost);
    cursor: pointer;
    padding: 6px 6px;
    line-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .nb:hover { color: var(--text-dim); }
  .nv, .nv-input {
    display: block;
    font-size: 14px;
    color: var(--text);
    text-align: center;
    width: 2.2em;
    line-height: 18px;
    height: 20px;
    border: 1px solid transparent;
    background: none;
    font-family: inherit;
    padding: 0;
    margin: 2px 0 0;
    box-sizing: border-box;
  }
  .nv { cursor: text; }
  .nv:hover { color: var(--border-hover); }
  .nv-input {
    border-color: var(--border-hover);
    background: var(--ui-bg);
    outline: none;
  }
  .ng.wide .nv, .ng.wide .nv-input { width: 3.2em; }

  /* ─── Tab bar ─── */
  .tab-bar {
    display: flex;
    align-items: center;
    gap: 1px;
    margin-left: auto;
    margin-right: 8px;
  }

  /* ─── Epoch panel ─── */
  .epoch-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 12px 0;
  }
  .epoch-label {
    font-size: 11.5px;
    color: var(--text-ghost);
  }
  .epoch-value, .epoch-input {
    font-size: 18px;
    color: var(--text);
    font-family: inherit;
    background: none;
    border: 1px solid transparent;
    padding: 2px 8px;
    text-align: center;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
  }
  .epoch-value { cursor: text; }
  .epoch-value:hover { color: var(--border-hover); }
  .epoch-input {
    border-color: var(--border-hover);
    background: var(--ui-bg);
    color: var(--text);
    outline: none;
  }
  .epoch-hint {
    font-size: 9px;
    color: var(--text-ghost);
  }
  .repeated-time {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    color: var(--text-muted);
    font-size: 11px;
  }
  .warning {
    font-size: 11px;
    color: var(--warning);
    margin-top: -2px;
  }

  /* ─── Mobile datetime display ─── */
  .tc button:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
  .mobile-datetime {
    color: inherit;
    font: inherit;
    border: none;
    display: flex;
    align-items: baseline;
    justify-content: center;
    gap: 8px;
    padding: 9px 0;
    cursor: pointer;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text) 8%, transparent);
  }
  .mobile-datetime:active { background: color-mix(in srgb, var(--text) 14%, transparent); }
  .mobile-date {
    font-size: 15px;
    color: var(--text);
    letter-spacing: 0.5px;
  }
  .mobile-time {
    font-size: 15px;
    color: var(--text-dim);
  }
  .mobile-utc {
    font-size: 10px;
    color: var(--text-ghost);
    letter-spacing: 0.5px;
  }
  .date-picker-hidden {
    position: absolute;
    opacity: 0;
    pointer-events: none;
    width: 0;
    height: 0;
  }

  /* ─── Time scrub strip ─── */
  .scrub-strip {
    cursor: ew-resize;
    user-select: none;
  }
  .scrub-track {
    position: relative;
    height: 26px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text) 8%, transparent);
    overflow: hidden;
  }
  .scrub-center-line {
    position: absolute;
    left: 50%;
    top: 8px;
    bottom: 8px;
    width: 2px;
    margin-left: -1px;
    border-radius: 1px;
    background: var(--text-ghost);
  }
  .scrub-fill {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--accent);
    opacity: 0.3;
  }
  .scrub-fill.reverse {
    background: var(--warning-bright);
  }
  .scrub-labels {
    display: flex;
    justify-content: center;
    padding: 5px 2px 0;
  }
  .scrub-speed {
    font-size: 11px;
    color: var(--text);
    font-weight: bold;
  }
</style>
