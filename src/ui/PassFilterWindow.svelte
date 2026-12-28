<script lang="ts">
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import Select from './shared/Select.svelte';
  import Input from './shared/Input.svelte';
  import Button from './shared/Button.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { worldStore } from '../stores/world.svelte';
  import { beginFilterDrag } from '../passes/filter-drag';
  import { elevationLimit, filterValue, frequencyBand, horizonAt, maskPoints, MASK_AZIMUTHS } from '../passes/pass-filters';
  import { ICON_FILTER } from './shared/icons';
  import { palette } from './shared/theme';
  import { initHiDPICanvas } from './shared/canvas';
  import { chart } from './shared/touch-metrics';
  import { FREQ_PRESETS } from '../data/freq-presets';

  const SIZE = 300;
  const CX = SIZE / 2;
  const CY = SIZE / 2;
  const R_MAX = (SIZE - 90) / 2;
  const HANDLE_R = chart.handle;

  const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

  const AZ_PRESETS: { label: string; from: number; to: number }[] = [
    { label: 'N', from: 315, to: 45 },
    { label: 'E', from: 45, to: 135 },
    { label: 'S', from: 135, to: 225 },
    { label: 'W', from: 225, to: 315 },
    { label: 'All', from: 0, to: 360 },
  ];

  let canvasEl: HTMLCanvasElement | undefined = $state();
  let ctx: CanvasRenderingContext2D | null = null;
  // Leaving Earth hides the overlay without unmounting its windows.
  const isOpen = $derived(
    (uiStore.isMobile ? uiStore.activeMobileSheet === 'pass-filters' : uiStore.passFilterWindowOpen)
      && !uiStore.covered && !uiStore.romanStoryActive && worldStore.stop === 'earth' && worldStore.scene !== 'out',
  );
  let mobileTab = $state<'chart' | 'settings'>('chart');

  // Drafts stay in their fields. Never feed a half-typed number to the canvas
  // (an unbounded azimuth can produce millions of points) or the pass worker.
  const azFrom = $derived(uiStore.passAzFrom);
  const azTo = $derived(uiStore.passAzTo);
  const minEl = $derived(uiStore.passMinEl);
  const maxEl = $derived(uiStore.passMaxEl);
  const horizonMask = $derived(MASK_AZIMUTHS.map((_, i) => uiStore.passHorizonMask[i]?.minEl ?? 0));

  function readField(e: Event, empty = 0, elevationEdge?: 'min' | 'max') {
    const field = e.currentTarget as HTMLInputElement;
    const n = field.step === '1' ? Math.round(field.valueAsNumber) : field.valueAsNumber;
    let value = filterValue(n, Number(field.min), Number(field.max), empty);
    if (elevationEdge) value = elevationLimit(elevationEdge, value, elevationEdge === 'min' ? maxEl : minEl);
    // Reflect the correction even when the stored value doesn't change.
    field.value = String(value);
    return value;
  }

  function setHorizon(index: number, value: number) {
    const heights = [...horizonMask];
    heights[index] = value;
    uiStore.setPassHorizonMask(maskPoints(heights));
  }

  // Coordinate helpers
  function azElToXY(az: number, el: number): { x: number; y: number } {
    const r = R_MAX * (90 - Math.max(0, el)) / 90;
    const rad = az * Math.PI / 180;
    return { x: CX + r * Math.sin(rad), y: CY - r * Math.cos(rad) };
  }

  function xyToAzEl(x: number, y: number): { az: number; el: number } {
    const dx = x - CX, dy = -(y - CY);
    const r = Math.sqrt(dx * dx + dy * dy);
    const el = Math.max(0, Math.min(90, 90 * (1 - r / R_MAX)));
    let az = Math.atan2(dx, dy) * 180 / Math.PI;
    if (az < 0) az += 360;
    return { az, el };
  }

  function elToR(el: number): number {
    return R_MAX * (90 - Math.max(0, Math.min(90, el))) / 90;
  }

  // Azimuth handle position: just outside the ring
  const AZ_HANDLE_R = R_MAX + HANDLE_R + (chart.isTouch ? 6 : 4);
  function azHandleXY(az: number): { x: number; y: number } {
    const rad = az * Math.PI / 180;
    return { x: CX + AZ_HANDLE_R * Math.sin(rad), y: CY - AZ_HANDLE_R * Math.cos(rad) };
  }

  // Elevation handle position: on 157° axis (between S and SE) to avoid horizon dots
  const EL_HANDLE_RAD = 157 * Math.PI / 180;
  function elHandleXY(el: number): { x: number; y: number } {
    const r = elToR(el);
    return { x: CX + r * Math.sin(EL_HANDLE_RAD), y: CY - r * Math.cos(EL_HANDLE_RAD) };
  }

  // Drag state
  type DragTarget = 'azFrom' | 'azTo' | 'minEl' | 'maxEl' | `horizon${number}`;
  let dragging: DragTarget | null = $state(null);
  let stopDragging: (() => void) | null = null;

  function hitTest(mx: number, my: number): DragTarget | null {
    // High horizon points and narrow elevation bands share hit areas.
    // Pick the closest handle, so each remains reachable at its own center.
    let target: DragTarget | null = null;
    let distance: number = chart.handleHit;
    function consider(name: DragTarget, point: { x: number; y: number }) {
      const d = Math.hypot(mx - point.x, my - point.y);
      if (d < distance) { target = name; distance = d; }
    }
    consider('azFrom', azHandleXY(azFrom));
    consider('azTo', azHandleXY(azTo === 360 ? 0 : azTo));
    consider('minEl', elHandleXY(minEl));
    consider('maxEl', elHandleXY(maxEl));
    MASK_AZIMUTHS.forEach((az, i) => consider(`horizon${i}`, azElToXY(az, horizonMask[i])));
    return target;
  }

  function onPointerDown(e: PointerEvent) {
    if (!canvasEl || !isOpen) return;
    const rect = canvasEl.getBoundingClientRect();
    const mx = (e.clientX - rect.left) * SIZE / rect.width;
    const my = (e.clientY - rect.top) * SIZE / rect.height;
    const target = hitTest(mx, my);
    if (!target || stopDragging) return;
    stopDragging = beginFilterDrag(canvasEl, e, uiStore, onPointerMove, () => {
      dragging = null;
      stopDragging = null;
    });
    if (stopDragging) dragging = target;
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging || !canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    const mx = (e.clientX - rect.left) * SIZE / rect.width;
    const my = (e.clientY - rect.top) * SIZE / rect.height;
    const { az, el } = xyToAzEl(mx, my);

    if (dragging === 'azFrom') {
      uiStore.setPassAzRange(Math.round(az) % 360, azTo);
    } else if (dragging === 'azTo') {
      uiStore.setPassAzRange(azFrom, Math.round(az) || 360);
    } else if (dragging === 'minEl') {
      uiStore.setPassMinEl(elevationLimit('min', Math.round(el), maxEl));
    } else if (dragging === 'maxEl') {
      uiStore.setPassMaxEl(elevationLimit('max', Math.round(el), minEl));
    } else if (dragging.startsWith('horizon')) {
      const idx = parseInt(dragging.slice(7));
      setHorizon(idx, Math.min(80, Math.round(el)));
    }
  }

  const passes = $derived(uiStore.activePassList);

  // Precomputed heatmap offscreen canvas — rebuilt only when passes/filters change
  let heatmapCanvas = $state<HTMLCanvasElement | null>(null);

  function rebuildHeatmap() {
    const AZ_BINS = 72;  // 5° each
    const EL_BINS = 18;  // 5° each
    const AZ_STEP = 360 / AZ_BINS;
    const EL_STEP = 90 / EL_BINS;
    const bins = new Float32Array(AZ_BINS * EL_BINS);
    let peak = 0;
    const hasAz = !(azFrom === 0 && azTo === 360);
    for (const pass of passes) {
      if (uiStore.passHiddenSats.has(pass.satNoradId)) continue;
      for (const p of pass.skyPath) {
        if (p.el < minEl || p.el > maxEl) continue;
        if (p.el < horizonAt(p.az, horizonMask)) continue;
        if (hasAz) {
          const inAz = azFrom <= azTo
            ? p.az >= azFrom && p.az <= azTo
            : p.az >= azFrom || p.az <= azTo;
          if (!inAz) continue;
        }
        const ai = Math.min(AZ_BINS - 1, Math.floor(p.az / AZ_STEP));
        const ei = Math.min(EL_BINS - 1, Math.floor(p.el / EL_STEP));
        // Weight by sin(el) to counteract the bias toward low-elevation bins
        const w = Math.sin((p.el + EL_STEP * 0.5) * Math.PI / 180);
        const v = (bins[ai * EL_BINS + ei] += w);
        if (v > peak) peak = v;
      }
    }
    if (peak === 0) { heatmapCanvas = null; return; }
    // Parse gradient stops from palette vars
    const hex = (s: string) => {
      const h = s.replace('#', '');
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    };
    const cLow = hex(palette.heatmapLow);
    const cMid = hex(palette.heatmapMid);
    const cHigh = hex(palette.heatmapHigh);
    const dpr = window.devicePixelRatio || 1;
    const offscreen = document.createElement('canvas');
    offscreen.width = SIZE * dpr;
    offscreen.height = SIZE * dpr;
    const oc = offscreen.getContext('2d')!;
    oc.scale(dpr, dpr);
    for (let ai = 0; ai < AZ_BINS; ai++) {
      for (let ei = 0; ei < EL_BINS; ei++) {
        const count = bins[ai * EL_BINS + ei];
        if (count === 0) continue;
        const t = count / peak;
        const a = t < 0.5 ? cLow : cMid;
        const bCol = t < 0.5 ? cMid : cHigh;
        const u = t < 0.5 ? t * 2 : (t - 0.5) * 2;
        const r = Math.round(a[0] + (bCol[0] - a[0]) * u);
        const g = Math.round(a[1] + (bCol[1] - a[1]) * u);
        const b = Math.round(a[2] + (bCol[2] - a[2]) * u);
        const alpha = 0.15 + t * 0.5;
        oc.fillStyle = `rgba(${r},${g},${b},${alpha})`;
        const az0 = ai * AZ_STEP;
        const az1 = az0 + AZ_STEP;
        const el0 = ei * EL_STEP;
        const el1 = el0 + EL_STEP;
        const rOuter = elToR(el0);
        const rInner = elToR(el1);
        const startAngle = (az0 - 90) * Math.PI / 180;
        const endAngle = (az1 - 90) * Math.PI / 180;
        oc.beginPath();
        oc.arc(CX, CY, rOuter, startAngle, endAngle);
        oc.arc(CX, CY, rInner, endAngle, startAngle, true);
        oc.closePath();
        oc.fill();
      }
    }
    heatmapCanvas = offscreen;
  }

  // Retire the old source immediately. Only the visible, settled forecast
  // needs a heatmap. Cancel queued work when switching tabs or closing.
  const computing = $derived(uiStore.passesTab === 'selected' ? uiStore.passesComputing : uiStore.nearbyComputing);
  $effect(() => {
    heatmapCanvas = null;
    if (!isOpen || !canvasEl || computing || dragging || !passes.length) return;
    void uiStore.passHiddenSats; void azFrom; void azTo; void minEl; void maxEl; void horizonMask;
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(rebuildHeatmap, { timeout: 200 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(rebuildHeatmap, 0);
    return () => clearTimeout(timer);
  });

  // Drawing
  function drawFrame() {
    if (!ctx || !canvasEl) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    ctx.save();
    ctx.scale(dpr, dpr);

    const font = '"Geist", system-ui, sans-serif';

    // Grid rings
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    for (const frac of [1, 0.666, 0.333]) {
      ctx.beginPath();
      ctx.arc(CX, CY, R_MAX * frac, 0, 2 * Math.PI);
      ctx.stroke();
    }

    // Cross-hairs
    ctx.beginPath();
    ctx.moveTo(CX - R_MAX, CY); ctx.lineTo(CX + R_MAX, CY);
    ctx.moveTo(CX, CY - R_MAX); ctx.lineTo(CX, CY + R_MAX);
    ctx.stroke();

    // Cardinal labels
    ctx.fillStyle = palette.textFaint;
    ctx.font = `11px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom'; ctx.fillText('N', CX, CY - R_MAX - 28);
    ctx.textBaseline = 'top'; ctx.fillText('S', CX, CY + R_MAX + 28);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.fillText('E', CX + R_MAX + 30, CY);
    ctx.textAlign = 'right'; ctx.fillText('W', CX - R_MAX - 30, CY);

    // Elevation labels
    ctx.fillStyle = palette.gridDim;
    ctx.font = `8px ${font}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('60°', CX + 3, CY - R_MAX * 0.333 + 2);
    ctx.fillText('30°', CX + 3, CY - R_MAX * 0.666 + 2);

    // Observable region shading
    drawObservableRegion();

    // Horizon mask handles (drawn first so azimuth dots paint on top)
    {
      const hasMask = horizonMask.some(v => v > 0);
      if (hasMask) {
        ctx.strokeStyle = palette.handleHz;
        ctx.fillStyle = 'rgba(68, 204, 68, 0.08)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        for (let a = 0; a <= 360; a += 2) {
          const el = horizonAt(a, horizonMask);
          const { x, y } = azElToXY(a, el);
          if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.stroke();
      }
      for (let i = 0; i < 8; i++) {
        const { x, y } = azElToXY(MASK_AZIMUTHS[i], horizonMask[i]);
        const isActive = dragging === `horizon${i}`;
        ctx.globalAlpha = (hasMask || isActive) ? 1 : 0.3;
        ctx.fillStyle = isActive ? palette.handleHzActive : palette.handleHz;
        ctx.beginPath();
        ctx.arc(x, y, HANDLE_R, 0, 2 * Math.PI);
        ctx.fill();
        if (horizonMask[i] > 0) {
          ctx.fillStyle = '#000';
          ctx.font = `bold 9px ${font}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${horizonMask[i]}`, x, y + 1, 2 * HANDLE_R);
        }
        ctx.globalAlpha = 1;
      }
    }

    // Elevation rings
    {
      const minElDefault = minEl === 0;
      const maxElDefault = maxEl === 90;
      ctx.strokeStyle = palette.handleEl;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.globalAlpha = minElDefault ? 0.25 : 1;
      ctx.beginPath();
      ctx.arc(CX, CY, elToR(minEl), 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([]);
      {
        const { x: hx, y: hy } = elHandleXY(minEl);
        ctx.globalAlpha = minElDefault ? 0.25 : 1;
        ctx.fillStyle = palette.handleEl;
        ctx.beginPath(); ctx.arc(hx, hy, HANDLE_R, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = '#000';
        ctx.font = `bold 9px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${minEl}`, hx, hy + 1, 2 * HANDLE_R);
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = palette.handleEl;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.globalAlpha = maxElDefault ? 0.25 : 1;
      ctx.beginPath();
      ctx.arc(CX, CY, elToR(maxEl), 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([]);
      {
        const { x: hx, y: hy } = elHandleXY(maxEl);
        ctx.globalAlpha = maxElDefault ? 0.25 : 1;
        ctx.fillStyle = palette.handleEl;
        ctx.beginPath(); ctx.arc(hx, hy, HANDLE_R, 0, 2 * Math.PI); ctx.fill();
        ctx.fillStyle = '#000';
        ctx.font = `bold 9px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${maxEl}`, hx, hy + 1, 2 * HANDLE_R);
      }
      ctx.globalAlpha = 1;
    }

    // Azimuth wedge lines — extend past ring, handles outside
    {
      const isDefault = azFrom === 0 && azTo === 360;
      ctx.globalAlpha = isDefault ? 0.3 : 1;
      ctx.strokeStyle = palette.handleAz;
      ctx.lineWidth = isDefault ? 1 : 2;
      ctx.setLineDash([]);
      const fromHandle = azHandleXY(azFrom);
      ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(fromHandle.x, fromHandle.y); ctx.stroke();
      const toHandle = azHandleXY(azTo === 360 ? 0 : azTo);
      ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(toHandle.x, toHandle.y); ctx.stroke();
      ctx.fillStyle = palette.handleAz;
      ctx.beginPath(); ctx.arc(fromHandle.x, fromHandle.y, HANDLE_R, 0, 2 * Math.PI); ctx.fill();
      ctx.beginPath(); ctx.arc(toHandle.x, toHandle.y, HANDLE_R, 0, 2 * Math.PI); ctx.fill();
      if (!isDefault) {
        ctx.fillStyle = '#000';
        ctx.font = `bold 9px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${azFrom}`, fromHandle.x, fromHandle.y + 1, 2 * HANDLE_R);
        ctx.fillText(`${azTo === 360 ? 0 : azTo}`, toHandle.x, toHandle.y + 1, 2 * HANDLE_R);
      }
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  function drawObservableRegion() {
    if (!ctx) return;
    ctx.fillStyle = 'rgba(0, 170, 255, 0.06)';
    const span = azTo >= azFrom ? azTo - azFrom : 360 - azFrom + azTo;
    const steps = Math.min(360, Math.ceil(span));
    if (!steps) return;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const a = azFrom + span * i / steps;
      // A mask above the upper limit closes the band rather than inverting it.
      const floor = Math.min(maxEl, Math.max(minEl, horizonAt(a, horizonMask)));
      const { x, y } = azElToXY(a, floor);
      ctx.lineTo(x, y);
    }
    for (let i = steps; i >= 0; i--) {
      const { x, y } = azElToXY(azFrom + span * i / steps, maxEl);
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    // Keep the edges of the 5° heatmap bins inside the same viewing band.
    if (heatmapCanvas) {
      ctx.save();
      ctx.clip();
      ctx.drawImage(heatmapCanvas, 0, 0, SIZE, SIZE);
      ctx.restore();
    }
  }

  // ─── Frequency filter ──────────────────────────────────────

  const freqMin = $derived(uiStore.passFreqMinMHz);
  const freqMax = $derived(uiStore.passFreqMaxMHz);

  function setFrequency(e: Event, side: 'min' | 'max') {
    const value = readField(e);
    const [min, max] = side === 'min' ? frequencyBand(value, freqMax) : frequencyBand(freqMin, value);
    (e.currentTarget as HTMLInputElement).value = String(side === 'min' ? min : max);
    uiStore.setPassFreqRange(min, max);
  }

  function applyFreqPreset(p: { min: number; max: number }) {
    if (freqMin === p.min && freqMax === p.max) uiStore.setPassFreqRange(0, 0);
    else uiStore.setPassFreqRange(p.min, p.max);
  }

  function reset() {
    stopDragging?.();
    uiStore.resetPassFilters();
  }

  function initCanvas() {
    if (!canvasEl) return;
    ctx = initHiDPICanvas(canvasEl, SIZE, SIZE);
    if (uiStore.isMobile) {
      canvasEl.style.width = '220px';
      canvasEl.style.height = '220px';
    }
  }

  $effect(() => {
    if (!canvasEl || !isOpen) return;
    initCanvas();
    return () => { stopDragging?.(); ctx = null; };
  });

  // Redraw when any visual state changes
  $effect(() => {
    // Touch all reactive deps that affect the canvas
    void azFrom; void azTo; void minEl; void maxEl; void horizonMask;
    void dragging; void heatmapCanvas;
    if (canvasEl && isOpen) drawFrame();
  });
</script>

{#snippet headerExtra()}
  {#if uiStore.isMobile}
    <div class="pf-tab-bar">
      <Button size="xs" variant="ghost" active={mobileTab === 'chart'} aria-pressed={mobileTab === 'chart'} onclick={() => mobileTab = 'chart'}>Sky</Button>
      <Button size="xs" variant="ghost" active={mobileTab === 'settings'} aria-pressed={mobileTab === 'settings'} onclick={() => mobileTab = 'settings'}>Other</Button>
    </div>
  {/if}
  {#if uiStore.hasActivePassFilters}
    <Button class="pf-reset" size="xs" variant="ghost" onclick={reset}>Reset</Button>
  {/if}
{/snippet}

{#snippet pfIcon()}<span class="title-icon">{@html ICON_FILTER}</span>{/snippet}

{#snippet topRow()}
  <div class="pf-row pf-row-top">
    <span class="pf-label">Show</span>
    <Select aria-label="Pass visibility" value={uiStore.passVisibility}
      onchange={(e) => uiStore.setPassVisibility((e.target as HTMLSelectElement).value as 'all' | 'observable' | 'visible')}>
      <option value="all">All Passes</option>
      <option value="observable">Observable</option>
      <option value="visible">Visible (mag ≤ 5)</option>
    </Select>
    <div class="pf-duration">
      <span class="pf-label">Min view</span>
      <Input class="pf-num-top" type="number" min="0" max="3600" step="1" inputmode="numeric" aria-label="Minimum viewing time in seconds"
        value={uiStore.passMinDuration} onchange={(e) => uiStore.setPassMinDuration(readField(e))} />
      <span class="pf-unit">s</span>
    </div>
  </div>
{/snippet}

{#snippet polarChart()}
  <div class="pf-canvas-wrap">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <canvas bind:this={canvasEl} onpointerdown={onPointerDown}></canvas>
  </div>
{/snippet}

{#snippet chartControls()}
  <div class="pf-row">
    <span class="pf-label"><span class="pf-dot" style="background:var(--handle-el)"></span>Elevation</span>
    <Input class="pf-num" size="xs" type="number" min="0" max={maxEl} value={minEl}
      aria-label="Minimum elevation in degrees" inputmode="decimal" step="any" onchange={(e) => uiStore.setPassMinEl(readField(e, 0, 'min'))} />
    <span class="pf-sep">&mdash;</span>
    <Input class="pf-num" size="xs" type="number" min={minEl} max="90" value={maxEl}
      aria-label="Maximum elevation in degrees" inputmode="decimal" step="any" onchange={(e) => uiStore.setPassMaxEl(readField(e, 90, 'max'))} />
    <span class="pf-unit">°</span>
  </div>
  <div class="pf-row">
    <span class="pf-label"><span class="pf-dot" style="background:var(--handle-az)"></span>Azimuth</span>
    <Input class="pf-num" size="xs" type="number" min="0" max="360" value={azFrom}
      aria-label="Start azimuth in degrees" inputmode="decimal" step="any" onchange={(e) => uiStore.setPassAzRange(readField(e), azTo)} />
    <span class="pf-sep">&mdash;</span>
    <Input class="pf-num" size="xs" type="number" min="0" max="360" value={azTo}
      aria-label="End azimuth in degrees" inputmode="decimal" step="any" onchange={(e) => uiStore.setPassAzRange(azFrom, readField(e, 360))} />
    <span class="pf-unit">°</span>
    <div class="pf-presets">
      {#each AZ_PRESETS as p}
        <Button size="xs" active={azFrom === p.from && azTo === p.to} onclick={() => uiStore.setPassAzRange(p.from, p.to)}>{p.label}</Button>
      {/each}
    </div>
  </div>
  <div class="pf-row pf-row-hz">
    <span class="pf-label"><span class="pf-dot" style="background:var(--handle-hz)"></span>Horizon</span>
    <div class="pf-horizon">
      {#each DIRS as dir, i}
        <div class="pf-hz-cell">
          <span class="pf-dir">{dir}</span>
          <Input class="pf-num-hz" size="xs" type="number" min="0" max="80" value={horizonMask[i]}
            aria-label="{dir} horizon in degrees" inputmode="decimal" step="any" onchange={(e) => setHorizon(i, readField(e))} />
          <span class="pf-unit">°</span>
        </div>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet freqRow()}
  <div class="pf-row pf-row-freq">
    <span class="pf-label">Frequency</span>
    <Input class="pf-num-freq" type="number" min="0" max="50000" value={freqMin}
      aria-label="Minimum frequency in MHz" inputmode="decimal" step="any" onchange={(e) => setFrequency(e, 'min')} placeholder="Min" />
    <span class="pf-sep">&mdash;</span>
    <Input class="pf-num-freq" type="number" min="0" max="50000" value={freqMax}
      aria-label="Maximum frequency in MHz" inputmode="decimal" step="any" onchange={(e) => setFrequency(e, 'max')} placeholder="Max" />
    <span class="pf-unit">MHz</span>
    <div class="pf-presets">
      {#each FREQ_PRESETS as p}
        <Button active={freqMin === p.min && freqMax === p.max} onclick={() => applyFreqPreset(p)}>{p.label}</Button>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet windowContent()}
  <div class="pf">
    {@render topRow()}
    {@render polarChart()}
    <div class="pf-controls">
      {@render chartControls()}
      {@render freqRow()}
    </div>
  </div>
{/snippet}

{#snippet mobileContent()}
  <div class="pf">
    {#if mobileTab === 'chart'}
      {@render polarChart()}
      <div class="pf-controls">
        {@render chartControls()}
      </div>
    {:else}
      {@render topRow()}
      {@render freqRow()}
    {/if}
  </div>
{/snippet}

{#if uiStore.isMobile}
  <MobileSheet id="pass-filters" title="Pass Filters" icon={pfIcon} {headerExtra}>
    {@render mobileContent()}
  </MobileSheet>
{:else}
  <DraggableWindow clearTools id="pass-filters" title="Pass Filters" icon={pfIcon} {headerExtra} bind:open={uiStore.passFilterWindowOpen} initialX={10} initialY={150}>
    {@render windowContent()}
  </DraggableWindow>
{/if}

<style>
  .pf {
    width: 330px;
  }
  :global(.draggable-window) .pf {
    max-height: calc(100dvh - 144px);
    overflow-y: auto;
  }
  .pf-row-top {
    margin-bottom: 8px;
  }
  .pf-duration {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .pf-canvas-wrap {
    display: flex;
    justify-content: center;
    margin-bottom: 10px;
  }
  .pf-canvas-wrap canvas {
    display: block;
    cursor: crosshair;
    touch-action: none;
  }

  .pf-controls {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .pf-row {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .pf-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    margin-right: 4px;
    vertical-align: middle;
  }
  .pf-label {
    font-size: 10px;
    color: var(--text-ghost);
    min-width: 48px;
    flex-shrink: 0;
  }
  :global(.pf-num) { width: 48px; }
  :global(.pf-num-top) { width: 56px; }
  .pf :global(input[type="number"]) { appearance: textfield; }
  .pf :global(input::-webkit-inner-spin-button) { appearance: none; }
  .pf-sep { color: var(--text-ghost); font-size: 10px; }
  .pf-unit { color: var(--text-ghost); font-size: 10px; }
  .pf-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .pf-row-hz { align-items: flex-start; }
  .pf-horizon {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 3px 6px;
  }
  .pf-hz-cell {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .pf-dir {
    font-size: 9px;
    color: var(--text-ghost);
    min-width: 16px;
    text-align: right;
  }
  :global(.pf-num-hz) { width: 40px; }

  /* Frequency filter */
  .pf-row-freq {
    margin-top: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }
  :global(.pf-num-freq) { width: 76px; }
  .pf-row-freq .pf-presets {
    width: 100%;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  :global(.pf-reset) {
    margin-left: auto;
    margin-right: 6px;
  }

  /* Mobile tab bar (in titlebar via headerExtra) */
  .pf-tab-bar {
    display: flex;
    align-items: center;
    gap: 1px;
  }

  :global(.sheet) .pf { width: 100%; }
  :global(.sheet) .pf-row-freq { margin-top: 8px; padding-top: 0; border-top: none; }
  :global(.sheet) .pf-label { font-size: 12px; min-width: 68px; }
  :global(.sheet) .pf-controls { gap: 8px; }
  :global(.sheet) .pf :global(.inp),
  :global(.sheet) .pf :global(.sel) { min-height: 36px; font-size: 16px; }
  :global(.sheet) .pf :global(.pf-num),
  :global(.sheet) .pf :global(.pf-num-top) { width: 68px; }
  :global(.sheet) .pf :global(.pf-num-freq) { width: 81px; }
  :global(.sheet) .pf-presets { width: 100%; }
  :global(.sheet) .pf-presets :global(.btn) { flex: 1; min-height: 36px; font-size: 12px; }
  :global(.sheet) .pf-horizon { width: 100%; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
  :global(.sheet) .pf-hz-cell { display: grid; grid-template-columns: minmax(0, 1fr) auto; }
  :global(.sheet) .pf-dir { grid-column: 1 / -1; font-size: 12px; text-align: center; padding-right: 8px; }
  :global(.sheet) .pf-hz-cell :global(.pf-num-hz) { width: 100%; text-align: center; }
  .pf-tab-bar :global(.btn), :global(.sheet .pf-reset) { min-height: 32px; min-width: 40px; }

  @media (min-width: 560px) and (max-height: 500px) {
    :global(.sheet) .pf:has(.pf-canvas-wrap) {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 12px;
    }
  }
</style>
