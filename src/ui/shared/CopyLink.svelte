<script lang="ts">
  let { text, onclose }: { text: string; onclose: () => void } = $props();

  function show(dialog: HTMLDialogElement) {
    dialog.showModal();
    dialog.querySelector('textarea')?.select();
    return { destroy: () => dialog.close() };
  }
</script>

<dialog aria-label="Copy to share" use:show {onclose}>
  <form method="dialog">
    <label>Copy to share
      <textarea readonly rows="3" value={text} onclick={e => e.currentTarget.select()}></textarea>
    </label>
    <button type="submit">Done</button>
  </form>
</dialog>

<style>
  dialog {
    margin: auto;
    width: min(400px, 100vw - 36px);
    max-height: calc(100dvh - 32px);
    padding: 18px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 18px;
    color: #fff;
    background: #17181b;
    font: 500 16px/1.4 'Geist', system-ui, sans-serif;
  }
  dialog::backdrop { background: rgba(0, 0, 0, 0.55); }
  textarea {
    display: block;
    width: 100%;
    margin: 12px 0;
    padding: 10px 12px;
    border: none;
    border-radius: 10px;
    color: inherit;
    background: rgba(255, 255, 255, 0.09);
    font: inherit;
    font-weight: 400;
    overflow-wrap: anywhere;
    resize: none;
    user-select: text;
    -webkit-user-select: text;
  }
  button {
    display: block;
    margin-left: auto;
    padding: 0 20px;
    min-height: 44px;
    border: none;
    border-radius: 24px;
    color: #111;
    background: #fff;
    font: inherit;
    cursor: pointer;
  }
  :is(button, textarea):focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
</style>
