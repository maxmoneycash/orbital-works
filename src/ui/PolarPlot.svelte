<script lang="ts">
  import DraggableWindow from './shared/DraggableWindow.svelte';
  import MobileSheet from './shared/MobileSheet.svelte';
  import { uiStore } from '../stores/ui.svelte';
  import { timeStore } from '../stores/time.svelte';
  import { ICON_POLAR } from './shared/icons';
  import { SAT_COLORS, DEG2RAD, MOON_RADIUS_KM, satColorCss } from '../constants';
  import { palette } from './shared/theme';
  import { initHiDPICanvas } from './shared/canvas';
  import { chart, pointerHitRadius } from './shared/touch-metrics';
  import { moonPositionECI } from '../astro/moon-observer';
  import { sunPositionECI } from '../astro/sun-core';
  import { getAzEl } from '../astro/az-el';
  import { epochToDate, epochToGmst } from '../astro/epoch';
  import { formatPassElevation } from '../format';
  import { passEpoch } from '../passes/pass-time';
  import { observerStore } from '../stores/observer.svelte';

  const SIZE = 280;
  const CX = SIZE / 2;
  const CY = SIZE / 2;
  const R_MAX = (SIZE - 50) / 2;

  let canvasEl: HTMLCanvasElement | undefined = $state();
  let ctx: CanvasRenderingContext2D | null = null;
  let animFrameId = 0;
  let plotWidth = $state(SIZE);

  const selectedPass = $derived.by(() => {
    const pass = uiStore.selectedPass;
    const track = uiStore.polarTrack;
    return pass && track?.source === pass ? { ...pass, skyPath: track.skyPath } : pass;
  });

  function azElToXY(az: number, el: number): { x: number; y: number } {
    const r = R_MAX * (90 - Math.max(0, el)) / 90;
    const azRad = az * Math.PI / 180;
    return {
      x: CX + r * Math.sin(azRad),
      y: CY - r * Math.cos(azRad),
    };
  }

  function angularSeparation(az1: number, el1: number, az2: number, el2: number): number {
    const toRad = Math.PI / 180;
    const dAz = (az2 - az1) * toRad;
    const lat1 = el1 * toRad, lat2 = el2 * toRad;
    const a = Math.sin((lat2 - lat1) / 2) ** 2 +
              Math.cos(lat1) * Math.cos(lat2) * Math.sin(dAz / 2) ** 2;
    return 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) / toRad;
  }

  // ── Time scrubbing via pointer interaction on the track ──

  let scrubPointer: number | null = null;

  function canvasToLogical(clientX: number, clientY: number): { lx: number; ly: number } {
    const rect = canvasEl!.getBoundingClientRect();
    const scaleX = SIZE / rect.width;
    const scaleY = SIZE / rect.height;
    return { lx: (clientX - rect.left) * scaleX, ly: (clientY - rect.top) * scaleY };
  }

  function findNearestSkyPoint(lx: number, ly: number): { idx: number; dist: number } | null {
    const pass = selectedPass;
    if (!pass || pass.skyPath.length === 0) return null;
    let bestIdx = 0, bestDist = Infinity;
    for (let i = 0; i < pass.skyPath.length; i++) {
      const { x, y } = azElToXY(pass.skyPath[i].az, pass.skyPath[i].el);
      const d = Math.hypot(x - lx, y - ly);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    return { idx: bestIdx, dist: bestDist };
  }

  function scrubToPoint(clientX: number, clientY: number) {
    const { lx, ly } = canvasToLogical(clientX, clientY);
    const hit = findNearestSkyPoint(lx, ly);
    if (!hit) return;
    const pass = selectedPass!;
    timeStore.snapToDate(epochToDate(pass.skyPath[hit.idx].t));
    timeStore.paused = true;
  }

  function onCanvasPointerDown(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0 || !selectedPass?.skyPath.length) return;
    const { lx, ly } = canvasToLogical(e.clientX, e.clientY);
    const hit = findNearestSkyPoint(lx, ly);
    if (!hit || hit.dist * plotWidth / SIZE > pointerHitRadius(e)) return;
    canvasEl!.setPointerCapture(e.pointerId);
    scrubPointer = e.pointerId;
    scrubToPoint(e.clientX, e.clientY);
    e.preventDefault();
  }

  function onCanvasPointerMove(e: PointerEvent) {
    if (!canvasEl || !e.isPrimary) return;
    if (scrubPointer === e.pointerId) {
      scrubToPoint(e.clientX, e.clientY);
      return;
    }
    if (selectedPass && selectedPass.skyPath.length > 0) {
      const { lx, ly } = canvasToLogical(e.clientX, e.clientY);
      const hit = findNearestSkyPoint(lx, ly);
      canvasEl.style.cursor = hit && hit.dist * plotWidth / SIZE < chart.hitRadius ? 'grab' : '';
    }
  }

  function drawFrame() {
    if (!ctx || !canvasEl) return;
    const dpr = window.devicePixelRatio || 1;

    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    ctx.save();
    ctx.scale(dpr, dpr);

    const font = '"Geist", system-ui, sans-serif';

    // Labels and markers remain readable when the sheet shrinks the grid.
    const scale = Math.min(1.8, SIZE / (plotWidth || SIZE));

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
    ctx.font = `${11 * scale}px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('N', CX, CY - R_MAX - 4);
    ctx.textBaseline = 'top';
    ctx.fillText('S', CX, CY + R_MAX + 4);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('E', CX + R_MAX + 6, CY);
    ctx.textAlign = 'right';
    ctx.fillText('W', CX - R_MAX - 6, CY);

    // Elevation labels
    ctx.fillStyle = palette.gridDim;
    ctx.font = `${9 * scale}px ${font}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('60°', CX + 3, CY - R_MAX * 0.333 + 2);
    ctx.fillText('30°', CX + 3, CY - R_MAX * 0.666 + 2);

    if (selectedPass) {
      const pass = selectedPass;
      const colorIndex = uiStore.passColorIndex(pass);
      const c = SAT_COLORS[colorIndex % SAT_COLORS.length];

      // Sky track — per-segment shadow + magnitude bloom via shadowBlur
      if (pass.skyPath.length > 1) {
        const isDarkSky = pass.sunAlt < -6;

        // Main colored line with magnitude bloom
        ctx.lineWidth = 2;
        for (let i = 1; i < pass.skyPath.length; i++) {
          const prev = pass.skyPath[i - 1];
          const cur = pass.skyPath[i];
          const p0 = azElToXY(prev.az, prev.el);
          const p1 = azElToXY(cur.az, cur.el);
          const sf = cur.shadowFactor ?? 1.0;
          const alpha = 0.15 + sf * 0.85;
          const boost = 1.0 + sf * 0.3;
          const r = Math.min(255, Math.round(c[0] * boost));
          const g = Math.min(255, Math.round(c[1] * boost));
          const b = Math.min(255, Math.round(c[2] * boost));
          if (isDarkSky && sf > 0 && cur.mag !== undefined) {
            const brightness = Math.max(0, Math.min(1, (7 - cur.mag) / 9));
            ctx.shadowColor = 'rgba(255,255,255,0.9)';
            ctx.shadowBlur = brightness * sf * 16;
          } else {
            ctx.shadowBlur = 0;
          }
          ctx.strokeStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        ctx.shadowBlur = 0;

        // AOS marker (cyan square)
        const aos = azElToXY(pass.skyPath[0].az, pass.skyPath[0].el);
        const mk = chart.marker * scale;
        ctx.fillStyle = palette.markerAos;
        ctx.fillRect(aos.x - mk, aos.y - mk, mk * 2, mk * 2);

        // LOS marker (gray square)
        const los = azElToXY(pass.skyPath[pass.skyPath.length - 1].az, pass.skyPath[pass.skyPath.length - 1].el);
        ctx.fillStyle = palette.markerLos;
        ctx.fillRect(los.x - mk, los.y - mk, mk * 2, mk * 2);

        // TCA marker (diamond at max elevation)
        const tca = azElToXY(pass.maxElAz, pass.maxEl);
        const dm = mk + 1;
        ctx.fillStyle = palette.markerTca;
        ctx.beginPath();
        ctx.moveTo(tca.x, tca.y - dm);
        ctx.lineTo(tca.x + dm, tca.y);
        ctx.lineTo(tca.x, tca.y + dm);
        ctx.lineTo(tca.x - dm, tca.y);
        ctx.closePath();
        ctx.fill();
      }

      // Live dot during active pass (pulsating)
      const epoch = passEpoch(timeStore.epoch, pass.aosEpoch);
      const live = uiStore.livePass;
      const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 250);
      if (epoch >= pass.aosEpoch && epoch <= pass.losEpoch && live) {
        const { x, y } = azElToXY(live.az, live.el);
        ctx.fillStyle = palette.live;
        ctx.globalAlpha = 0.6 + pulse * 0.4;
        ctx.beginPath();
        ctx.arc(x, y, chart.dotLarge * scale, 0, 2 * Math.PI);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Solar eclipse overlay (Sun + Moon discs)
      if (observerStore.isSet) {
        const ep = epoch;
        const gmstRad = epochToGmst(ep) * DEG2RAD;
        const obs = observerStore.location;
        const sun = sunPositionECI(ep);
        const sunAzEl = getAzEl(sun.x, sun.y, sun.z, gmstRad, obs.lat, obs.lon, obs.alt);
        if (sunAzEl.el > 0) {
          const moonEci = moonPositionECI(ep);
          const moonAzEl = getAzEl(moonEci.x, moonEci.y, moonEci.z, gmstRad, obs.lat, obs.lon, obs.alt);
          if (moonAzEl.el > 0) {
            const sepDeg = angularSeparation(sunAzEl.az, sunAzEl.el, moonAzEl.az, moonAzEl.el);
            const moonDistKm = Math.sqrt(moonEci.x ** 2 + moonEci.y ** 2 + moonEci.z ** 2);
            const moonAngDeg = (MOON_RADIUS_KM / moonDistKm) * (180 / Math.PI);
            const sunAngDeg = 0.267;
            if (sepDeg < moonAngDeg + sunAngDeg + 2.0) {
              const degPerPx = 90 / R_MAX;
              const sunXY = azElToXY(sunAzEl.az, sunAzEl.el);
              const moonXY = azElToXY(moonAzEl.az, moonAzEl.el);
              const sunRPx = Math.max(sunAngDeg / degPerPx, 4);
              const moonRPx = Math.max(moonAngDeg / degPerPx, 3.5);
              ctx.globalAlpha = 0.4;
              ctx.fillStyle = '#ffcc00';
              ctx.beginPath();
              ctx.arc(sunXY.x, sunXY.y, sunRPx, 0, 2 * Math.PI);
              ctx.fill();
              ctx.fillStyle = '#111';
              ctx.globalAlpha = 0.9;
              ctx.beginPath();
              ctx.arc(moonXY.x, moonXY.y, moonRPx, 0, 2 * Math.PI);
              ctx.fill();
              ctx.globalAlpha = 1;
            }
          }
        }
      }
    } else {
      ctx.fillStyle = palette.textGhost;
      ctx.font = `11px ${font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Select a pass', CX, CY);
    }

    ctx.restore();

    if (uiStore.polarPlotVisible) {
      animFrameId = requestAnimationFrame(drawFrame);
    }
  }

  function countdown(seconds: number) {
    const total = Math.max(0, Math.round(seconds));
    const minutes = String(Math.floor(total / 60) % 60).padStart(2, '0');
    return `${Math.floor(total / 3600)}:${minutes}:${String(total % 60).padStart(2, '0')}`;
  }

  function initCanvas() {
    if (!canvasEl) return;
    ctx = initHiDPICanvas(canvasEl, SIZE, SIZE);
    canvasEl.style.removeProperty('width');
    canvasEl.style.removeProperty('height');
  }

  $effect(() => {
    if (canvasEl) {
      initCanvas();
      animFrameId = requestAnimationFrame(drawFrame);
      return () => {
        scrubPointer = null;
        cancelAnimationFrame(animFrameId);
      };
    }
  });
</script>

{#snippet polarIcon()}<span class="title-icon">{@html ICON_POLAR}</span>{/snippet}
{#snippet windowContent()}
  <div class="pp">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <canvas
      bind:this={canvasEl}
      bind:clientWidth={plotWidth}
      aria-label={selectedPass ? `Sky track of ${selectedPass.satName}` : 'Select a pass'}
      style="touch-action:none"
      onpointerdown={onCanvasPointerDown}
      onpointermove={onCanvasPointerMove}
      onlostpointercapture={(e) => { if (scrubPointer === e.pointerId) scrubPointer = null; }}
    ></canvas>
    {#if selectedPass}
      {@const pass = selectedPass}
      {@const now = passEpoch(timeStore.epoch, pass.aosEpoch)}
      <div class="readout" style:--track={satColorCss(uiStore.passColorIndex(pass))}>
        <div class="legend">
          <div>
            <span class="aos" title="Acquisition of signal">AOS</span>
            <span class="los" title="Loss of signal">LOS</span>
            <span class="tca" title="Time of closest approach">TCA</span>
            {#if now >= pass.aosEpoch && now <= pass.losEpoch}<span class="dot">Live</span>{/if}
          </div>
          {#if pass.skyPath.some(p => (p.shadowFactor ?? 1) < 1)}
            <div><span class="sunlit">Sunlit</span><span class="shadow">Eclipsed</span></div>
          {/if}
        </div>
        <div class="line">
          <span class="name" title={pass.satName}><i></i>{pass.satName}</span>
          <span>Max {formatPassElevation(pass.maxEl)}</span>
        </div>
        {#if now < pass.aosEpoch}
          <div>AOS in {countdown((pass.aosEpoch - now) * 86400)}</div>
        {:else if now > pass.losEpoch}
          <div>Pass complete</div>
        {:else}
          {@const live = uiStore.livePass}
          <div class="line">
            <span><span class="live">LIVE</span> LOS {countdown((pass.losEpoch - now) * 86400)}</span>
            {#if live}<span>{live.az.toFixed(1)}° az &nbsp;{live.el.toFixed(1)}° el</span>{/if}
          </div>
          {#if live}
            <div class="line">
              <span>Range {Math.round(live.rangeKm)} km</span>
              {#if live.eclipsed}<span>Eclipsed</span>
              {:else if live.mag !== null}
                <span>mag {live.mag.toFixed(1)}{#if pass.peakMag !== null} / {pass.peakMag.toFixed(1)} peak{/if}</span>
              {/if}
            </div>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

{#if uiStore.isMobile}
  <MobileSheet id="polar-plot" title="Polar Plot" icon={polarIcon}>
    {@render windowContent()}
  </MobileSheet>
{:else}
  <DraggableWindow clearTools id="polar-plot" title="Polar Plot" icon={polarIcon} bind:open={uiStore.polarPlotOpen} focus={uiStore.polarPlotFocus} expandOnFocus initialX={10} initialY={100}>
    {@render windowContent()}
  </DraggableWindow>
{/if}

<style>
  .pp {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 280px;
    max-width: 100%;
    margin: auto;
    font-size: 11px;
  }
  :global(.draggable-window) .pp { --plot-size: clamp(110px, calc(100dvh - 200px), 280px); }
  .pp canvas {
    display: block;
    width: min(100%, var(--plot-size, 280px));
    aspect-ratio: 1;
  }
  .readout {
    width: 100%;
    min-width: 0;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    line-height: 18px;
    min-height: 54px;
  }
  .legend {
    position: absolute;
    inset: 0 2px auto;
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    line-height: 12px;
    color: var(--text-faint);
    pointer-events: none;
  }
  .legend span { display: flex; align-items: center; gap: 4px; }
  .legend span::before { content: ''; width: 6px; height: 6px; }
  .legend .aos::before { background: var(--marker-aos); }
  .legend .los::before { background: var(--marker-los); }
  .legend .tca::before { background: var(--marker-tca); transform: rotate(45deg); }
  .legend .dot::before { background: var(--live); border-radius: 50%; }
  .legend .sunlit::before, .legend .shadow::before { height: 2px; background: var(--track); }
  .legend .shadow::before { opacity: 0.3; }
  .line { display: flex; gap: 6px; justify-content: space-between; white-space: nowrap; }
  .name { color: var(--text); overflow: hidden; text-overflow: ellipsis; }
  .name i { background: var(--track); display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 50%; }
  .live { color: var(--live); margin-right: 4px; }

  /* The chart captures touch for scrubbing. Keep its readout outside that
     surface and fit both above the nav, even with a bottom safe area. */
  :global(.sheet):has(.pp) { --compact: var(--limit); }
  :global(.sheet) .pp {
    --plot-size: clamp(132px, calc(var(--limit) - var(--under) - 126px), 280px);
    font-size: 12px;
  }
  @media (min-width: 480px) and (max-height: 500px) {
    :global(.sheet) .pp {
      --plot-size: clamp(110px, calc(var(--limit) - var(--under) - 70px), min(36vw, 280px));
      width: 100%;
      flex-direction: row;
      justify-content: center;
      gap: 18px;
    }
    .readout { width: 280px; }
    :global(.sheet) .legend, :global(.sheet) .legend > div { display: flex; gap: 8px; flex-wrap: wrap; }
    :global(.sheet) .legend { position: static; margin-bottom: 8px; }
  }
</style>
