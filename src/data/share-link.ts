export interface SharedLink { title: string; text?: string; url: string }

export function linkText({ text, url }: SharedLink) {
  return text ? `${text} ${url}` : url;
}

/** Call from the tap. A native dismissal must never write the clipboard. */
export async function shareLink(payload: SharedLink, mobile: boolean) {
  let native = false;
  try {
    // Some browsers expose the sheet but cannot share this payload. Check
    // before spending the tap so copying can still use the same gesture.
    if (mobile && typeof navigator.share === 'function' &&
        (!navigator.canShare || navigator.canShare(payload))) {
      native = true;
      await navigator.share(payload);
      return 'native';
    }
    await navigator.clipboard.writeText(linkText(payload));
    return 'clipboard';
  } catch (error) {
    // A bridge can return a named error from a different realm. An aborted
    // clipboard write still needs the selectable link.
    return native && (error as Error)?.name === 'AbortError' ? 'cancelled' : 'manual';
  }
}
