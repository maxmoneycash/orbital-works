import './styles/global.css';
import { mount } from 'svelte';
import { inject } from '@vercel/analytics';
import { injectSpeedInsights } from '@vercel/speed-insights';
import Overlay from './ui/Overlay.svelte';
import { App } from './app';
import { initTheme } from './ui/shared/theme';

/**
 * Analytics. Without this there is no way to tell whether the share loop
 * actually turns — whether a shared link brings anyone in, and whether they
 * design something of their own once they arrive. Both no-op on localhost and
 * on any deployment where the feature is switched off.
 */
inject();
injectSpeedInsights();

// Initialize theme palette (reads CSS custom properties for canvas code)
initTheme();

// Mount Svelte UI overlay
mount(Overlay, { target: document.getElementById('svelte-ui')! });

// Start Three.js engine
const app = new App();
app.init();
// Dev only: the running app, for poking at from the console.
if (import.meta.env.DEV) (window as unknown as { __app: App }).__app = app;
if (import.meta.env.DEV) import('./stores/game.svelte').then((m) => { (window as unknown as { __game: unknown }).__game = m.gameStore; });

// ── Service Worker registration ──
// Not while recording video: a cached build would be recorded instead of this one.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !new URLSearchParams(location.search).has('record')) {
  window.addEventListener('load', () => {
    // The first visit keeps 5 MB for offline use: not while Starship or a picture is still on its way in.
    setTimeout(() => navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* no offline copy, then */ }), navigator.serviceWorker.controller ? 0 : 30_000);
  });
}
