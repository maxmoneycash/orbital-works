/** An embedded base can expose getGamepads while denying access to it.
 * Treat that as no controller, without throwing again on every frame. */
export function gamepadReader() {
  const none: readonly Gamepad[] = [];
  let denied = false;
  return () => {
    if (denied) return none;
    try {
      return navigator.getGamepads?.() ?? none;
    } catch {
      denied = true;
      return none;
    }
  };
}
