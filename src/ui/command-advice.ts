import type { Rules } from '../game/sim';
import type { Snapshot } from '../stores/game.svelte';

type Flight = Pick<Snapshot, 'altKm' | 'contact' | 'jammed' | 'nextContact' | 'orders' | 'shutterOpen' | 'home' | 'stored' | 'courses'> & {
  inspector: Pick<NonNullable<Snapshot['inspector']>, 'mode' | 'retask' | 'rangeKm'> | null;
};

type Advice =
  | { mark: 'burn'; altKm: number; text: string }
  | { mark: 'cover' | 'skip'; text: string };

export const courseName = (from: number, to: number) => `${to > from ? 'Raise' : 'Lower'} to ${to} km`;

/** One action for the imaging mission. Only recommend a course the player
 * can actually choose, using the forecasts already on screen. */
export function imagingAdvice(s: Flight, r: Rules): Advice | null {
  const ins = s.inspector;
  const threat = ins && ins.mode !== 'dry' ? ins : null;
  // On the very frame it matches our orbit the range can still be the
  // reading from the chase. A locked shadow is already a threat.
  const near = !!threat && ((threat.mode === 'shadow' && !threat.retask) || threat.rangeKm <= r.dazzleKm);
  const linked = !!s.contact && !s.jammed;

  // A cover order uses the same uplink as a burn. Neither can protect the
  // camera before that pass, and a queued cover hasn't moved yet.
  if (s.orders.length) {
    const text = s.jammed ? `${s.jammed} is blocking the uplink. Orders will wait for a clear signal.`
      : linked ? 'Orders queued for this pass.'
      : s.nextContact ? `Orders queued for ${s.nextContact.name}.` : 'Orders queued. No contact in sight.';
    return { mark: 'skip', text };
  }
  if (!s.contact && s.nextContact && s.home + s.stored.length >= r.goal) {
    return { mark: 'skip', text: `Last pictures on board. They go home over ${s.nextContact.name}.` };
  }

  // Next event can stop just *before* the last pass ahead of a catch.
  // Orders can be queued then, even though the station isn't in range yet.
  if (threat && !threat.retask && (threat.mode === 'chase' || near) && (s.contact || s.nextContact)) {
    const burn = s.courses.filter(c => c.altKm !== s.altKm).sort((a, b) =>
      (a.at ?? Infinity) - (b.at ?? Infinity) || b.home - a.home || a.dv - b.dv
    )[0];
    if (burn) {
      const name = courseName(s.altKm, burn.altKm);
      const text = linked ? `${name} now to shake off OBJECT A.`
        : s.jammed ? `Queue “${name}” for when the uplink clears.`
        : `Queue “${name}” for the next pass.`;
      return { mark: 'burn', altKm: burn.altKm, text };
    }
  }
  if (near && s.shutterOpen) return { mark: 'cover', text: linked
    ? 'Close the cover now to protect the camera.'
    : 'Queue “Close cover”. The camera stays exposed until the order arrives.' };
  if (!near && !s.shutterOpen) return { mark: 'cover', text: linked
    ? 'Open the cover now to take pictures again.'
    : 'Queue “Open cover” to take pictures again from the next clear contact.' };
  if (s.stored.length >= r.memory && !s.contact && s.nextContact) return { mark: 'skip', text: `Memory full until the pass over ${s.nextContact.name}.` };
  if (!ins && !s.home && !s.stored.length) return { mark: 'skip', text: 'The camera takes pictures automatically in daylight. Press Next event to fly ahead.' };
  return null;
}
