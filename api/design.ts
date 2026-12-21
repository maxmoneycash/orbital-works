/**
 * Spacecraft design endpoint.
 *
 * Takes a plain-language mission description and returns a parts list in the
 * same shape as the hand-authored fleet, so the client renders it through the
 * existing procedural geometry pipeline and grades it with the existing
 * mass/power analysis. The model chooses hardware; it never emits geometry code.
 *
 * Auth is Vercel AI Gateway via OIDC — no API key in the environment.
 *
 * On not using Output.object(): the AI SDK's structured-output mode drives
 * constrained decoding, which measured 295s against this schema versus 13.7s
 * asking for plain JSON — a 21x difference, and well past the function ceiling.
 * We ask for JSON and validate the parse with the same zod schema instead, so
 * nothing reaches the client unvalidated.
 */
import { streamText } from 'ai';
import { DesignSchema, SENTINEL, GEOM_KINDS, GEOM_MATS, PART_CATS, PART_DIRS, PART_SLOTS } from '../src/data/design-schema.js';
import { PARTS } from '../src/data/spacecraft.js';

const MODEL = 'anthropic/claude-sonnet-4.6';
const MAX_PROMPT_CHARS = 600;
const MAX_INSTRUCTION_CHARS = 200;
/** A revision's previous design goes back into the paid prompt: anything bigger than a real design is refused. */
const MAX_PREVIOUS_CHARS = 8000;

const CATALOGUE = PARTS.map(
  (p) => `${p.id}|${p.cat}|${p.name}|${p.mass}kg|${p.power > 0 ? '+' : ''}${p.power}W|${p.slot}|${p.spec}`
).join('\n');

/** Which dimensions each primitive actually consumes, so custom parts render. */
const GEOM_FIELDS = [
  'plate: w,d,t,mat', 'box: w,h,d,mat', 'wing: len,panels,wid,sides',
  'panel: w,d,mat', 'tiles: w,d,rows,cols', 'dish: r,count',
  'cylinder: r,h,mat', 'thruster: r,h,count', 'wheels: r,h,count',
  'tracker: r,h,count', 'laser: r,count', 'telescope: r,len',
  'patch: w,d,mat', 'whip: len', 'blanket: mat',
  'tank: r,h(0=sphere),mat', 'boom: len,r', 'radiator: w,d', 'horn: r,len',
].join(' · ');

const SYSTEM = `You are a spacecraft systems engineer designing a satellite from a mission brief.

COMPONENT CATALOGUE — id|category|name|mass|power|slot|spec
${CATALOGUE}

ENUMS
cat: ${PART_CATS.join(', ')}
slot: ${PART_SLOTS.join(', ')}
dir: ${PART_DIRS.join(', ')}
geom.kind: ${GEOM_KINDS.join(', ')}
geom.mat: ${GEOM_MATS.join(', ')}

GEOMETRY FIELDS BY KIND (metres; supply these or the part renders wrong)
${GEOM_FIELDS}

DESIGN RULES
- Reuse catalogue ids in libraryParts wherever they fit; they carry real masses and specs. Inventing a near-duplicate makes the design worse.
- customParts is only for hardware the mission needs and the catalogue lacks — a SAR boom, a hyperspectral imager, a drag sail. Two or three at most.
- Exactly one STRUCTURE part, slot "core". Everything mounts to it.
- Power generation must exceed total load. Sum the negative power values and check.
- Include ATTITUDE control. Include PROPULSION if the orbit needs maintaining or deorbiting.
- Payload must match the mission: imaging needs OPTICAL, comms needs USER LINK and usually BACKHAUL.
- Masses, powers and dimensions must be mutually plausible. No 12 m antenna on a 4 kg spacecraft.
- Reach for the hardware that makes the mission legible rather than defaulting to boxes: a propellant tank ("tank") for anything with real delta-v, a lattice "boom" for a deployed SAR antenna, magnetometer or gravity-gradient mast, a "radiator" wherever a high-power payload must reject heat, a "horn" for a comms feed, a "telescope" for optical or infrared imaging. A design whose parts are all boxes describes nothing.
- No manufacturer trademarks in the vehicle name.
- rationale: name the specific trade and what it cost — thermal, downlink budget, launch volume, propellant. Concrete, not promotional.
- If a requested revision is physically impossible — a payload that cannot shrink to the mass asked for, an aperture that cannot fit the volume — do NOT reply with prose explaining why. Return the JSON, having taken the change as far as the physics allows, and say plainly in the rationale what could not be done and what it would cost to do it. Prose instead of JSON reaches the user as a crash, so disagreement belongs in the rationale field, never in place of the object.

Return ONLY minified JSON. No prose, no markdown fence.
{"name":"","operator":"","missionClass":"","altKm":0,"incDeg":0,"blurb":"","rationale":"","libraryParts":["catalogue-id"],"customParts":[{"id":"","name":"","cat":"","slot":"","dir":"","mass":0,"power":0,"spec":"","note":"","geom":{"kind":"","mat":""},"area":0,"downlink":0}]}`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/** Models occasionally wrap JSON in a fence or add a sentence; salvage the object. */
function extractJson(raw: string): unknown {
  const cleaned = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const a = cleaned.indexOf('{');
    const b = cleaned.lastIndexOf('}');
    if (a === -1 || b <= a) throw new Error('No JSON object in response.');
    return JSON.parse(cleaned.slice(a, b + 1));
  }
}

export default {
  async fetch(request: Request) {
    if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405);

    let prompt = '';
    let instruction = '';
    let previous: unknown = null;
    try {
      const body = (await request.json()) as { prompt?: unknown; instruction?: unknown; previous?: unknown };
      prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, MAX_INSTRUCTION_CHARS) : '';
      previous = body.previous ?? null;
    } catch {
      return json({ error: 'Body must be JSON.' }, 400);
    }

    if (!prompt) return json({ error: 'Describe what the satellite is for.' }, 400);
    if (prompt.length > MAX_PROMPT_CHARS) {
      return json({ error: `Keep the brief under ${MAX_PROMPT_CHARS} characters.` }, 400);
    }

    /**
     * A revision carries the previous design back in, so "halve the mass" is a
     * change to a specific vehicle rather than a fresh roll of the dice. Only
     * the fields that define the configuration go back — prose would just crowd
     * the context and get rewritten anyway.
     */
    let userPrompt = `Design a satellite for this mission:\n\n${prompt}`;
    if (instruction && previous && typeof previous === 'object') {
      const p = previous as Record<string, unknown>;
      const prior = {
        name: p.name, altKm: p.altKm, incDeg: p.incDeg,
        libraryParts: p.libraryParts, customParts: p.customParts,
      };
      // The firewall caps requests per IP (10 an hour); this caps what one request can cost.
      if (JSON.stringify(prior).length > MAX_PREVIOUS_CHARS) return json({ error: 'That design is too large to revise. Start a new one.' }, 400);
      userPrompt =
        `Mission: ${prompt}\n\nHere is the current design:\n${JSON.stringify(prior)}\n\n` +
        `Revise it as follows: ${instruction}\n\n` +
        `Keep everything the revision does not touch. Return the complete revised design, ` +
        `and say in the rationale what the change cost.`;
    }

    /**
     * Streamed, but still server-validated.
     *
     * The raw model text goes down the wire as it arrives so the client can
     * show the design being written — a 35s spinner reads as broken, a 35s
     * live feed reads as work. Validation still happens here, and the result
     * is appended after a NUL sentinel: everything before it is display-only
     * text, everything after is the checked payload the client actually uses.
     * That keeps zod out of the browser bundle without trusting the stream.
     */
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const finish = (payload: unknown) => {
          controller.enqueue(encoder.encode(SENTINEL + JSON.stringify(payload)));
          controller.close();
        };
        try {
          const result = streamText({
            model: MODEL,
            /**
             * The system prompt goes in `messages` rather than the `system`
             * field so it can carry a cache breakpoint — ~2,000 tokens of
             * component catalogue and rules that are byte-identical on every
             * request. Measured: first call writes 2,483 tokens, subsequent
             * calls read them at a tenth of the price.
             *
             * The SDK warns that system messages in `messages` can enable
             * prompt injection. That risk is about system text assembled from
             * user input; SYSTEM here is a module-level constant built from the
             * component catalogue, and the caller's text is confined to the
             * user message below.
             */
            allowSystemInMessages: true,
            messages: [
              {
                role: 'system',
                content: SYSTEM,
                providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
              },
              { role: 'user', content: userPrompt },
            ],
            maxOutputTokens: 4000,
          });

          let full = '';
          for await (const delta of result.textStream) {
            full += delta;
            controller.enqueue(encoder.encode(delta));
          }

          // A model that pushed back in prose produces no object at all. That is
          // a meaningful outcome — usually the revision was impossible — and it
          // deserves the model's own words rather than a parser error.
          let parsedJson: unknown;
          try {
            parsedJson = extractJson(full);
          } catch {
            const reason = full.trim().replace(/\s+/g, ' ').slice(0, 220);
            return finish({
              error: reason
                ? `That change may not be physically possible. The model said: "${reason}…"`
                : 'The model returned no design. Try rewording the change.',
            });
          }

          const parsed = DesignSchema.safeParse(parsedJson);
          if (!parsed.success) {
            return finish({
              error: 'The design came back malformed. Try rewording the brief.',
              issues: parsed.error.issues.slice(0, 5),
            });
          }

          // Drop hallucinated catalogue ids rather than letting the client render holes.
          const known = new Set(PARTS.map((p) => p.id));
          const libraryParts = parsed.data.libraryParts.filter((id) => known.has(id));
          finish({
            design: { ...parsed.data, libraryParts },
            dropped: parsed.data.libraryParts.length - libraryParts.length,
          });
        } catch (err) {
          finish({ error: (err instanceof Error ? err.message : 'Generation failed.').slice(0, 300) });
        }
      },
    });

    return new Response(stream, {
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        // Proxies that buffer would defeat the point of streaming at all.
        'x-content-type-options': 'nosniff',
      },
    });
  },
};
