/**
 * How a camera goes from looking at one thing to looking at another: far apart,
 * it pulls back until both are in the picture, crosses, and closes in, so that
 * what goes by goes by at one speed the whole way. (van Wijk and Nuij, "Smooth
 * and efficient zooming and panning", 2003.)
 */
export class Arc {
  /** How long the way is, in e-foldings of zoom and crossing together. */
  readonly length: number;
  private readonly r0: number = 0;
  /** `pull`: how willingly it pulls back. Higher goes further out and crosses there. */
  constructor(private readonly d0: number, private readonly d1: number, private readonly reach: number, private readonly pull = 1.25) {
    const p2 = pull * pull;
    if (reach < d0 * 1e-3) { this.reach = 0; this.length = Math.abs(Math.log(d1 / d0)); return; }
    const edge = (own: number, sign: number) => -Math.asinh((d1 * d1 - d0 * d0 + sign * p2 * p2 * reach * reach) / (2 * own * p2 * reach));
    this.r0 = edge(d0, 1);
    this.length = edge(d1, -1) - this.r0;
  }
  /** Distance to what is looked at, k of the way along. */
  distance(k: number) {
    return this.reach ? (this.d0 * Math.cosh(this.r0)) / Math.cosh(this.r0 + this.length * k) : this.d0 * Math.pow(this.d1 / this.d0, k);
  }
  /** How much of the way across has been covered. */
  across(k: number) {
    if (!this.reach) return k;
    const r = this.r0 + this.length * k;
    return Math.min(1, Math.max(0, ((this.d0 / (this.pull * this.pull)) * (Math.cosh(this.r0) * Math.tanh(r) - Math.sinh(this.r0))) / this.reach));
  }
}
/** Off gently, on at speed, and down softly: no jump in speed anywhere. */
export const glide = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * x * (x * (6 * x - 15) + 10); };
/** The same with a quicker start and a longer finish, for arriving somewhere. */
export const settle = (t: number) => { const x = Math.min(1, Math.max(0, t)), y = 1 - Math.pow(1 - x, 1.35); return glide(y); };
/** The shorter way round. */
export const turnTo = (from: number, to: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from));
