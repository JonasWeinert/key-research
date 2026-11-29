// The pause between two fetches from the same publisher, and the rest a publisher is given
// after it refused one. The length of the pause is decided by the library host
// (key-scholar-access: 2–3 seconds, 5–7 for Elsevier, or what Settings say); this keeps time.
export type PaceRange = { min: number; max: number };

export class Pacer {
  private readonly next = new Map<string, number>();
  private readonly resting = new Map<string, { until: number; why: string }>();
  constructor(
    private readonly now: () => number = Date.now,
    private readonly random: () => number = Math.random,
  ) {}

  /** Milliseconds to wait before the next fetch from `publisher` may start. */
  wait(publisher: string) {
    return Math.max(0, (this.next.get(publisher) ?? 0) - this.now());
  }

  /** A fetch from `publisher` ended now: the next one waits a random time within `range` (seconds). */
  done(publisher: string, range: PaceRange) {
    const min = Math.max(0, range.min);
    const max = Math.max(min, range.max);
    this.next.set(publisher, this.now() + (min + this.random() * (max - min)) * 1000);
  }

  /** `publisher` refused a fetch (or asked for the person): it is not asked again for a while. */
  rest(publisher: string, minutes: number, why: string) {
    this.resting.set(publisher, { until: this.now() + minutes * 60_000, why });
  }

  /** Why `publisher` is left alone right now, if it is. */
  restingBecause(publisher: string) {
    const rest = this.resting.get(publisher);
    if (!rest) return undefined;
    if (rest.until > this.now()) return rest.why;
    this.resting.delete(publisher);
    return undefined;
  }

  clear(publisher?: string) {
    if (publisher) this.resting.delete(publisher);
    else this.resting.clear();
  }
}
