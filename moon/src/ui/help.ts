import { icon } from './dom';
import { shortcutSheetHtml } from './shortcuts';

/** Fills the modal with the list of all controls. Loaded on demand. */
export function renderHelp(backdrop: HTMLElement) {
  backdrop.innerHTML = `
    <div class="modal panel" role="dialog" aria-modal="true" aria-labelledby="help-title" tabindex="-1">
      <div class="panel-bar">
        <h2 class="panel-title" id="help-title">Controls</h2>
        <button class="icon-btn plain" type="button" data-act="help" aria-label="Close controls" title="Close (Esc)">${icon.close}</button>
      </div>
      ${shortcutSheetHtml()}
    </div>`;
}
