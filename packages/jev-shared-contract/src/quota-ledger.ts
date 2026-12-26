/**
 * Spending limit shared by every router in this process.
 *
 * `reserve` checks and books the amount in one synchronous step, so parallel
 * routes cannot all pass the same check. It does not coordinate across processes.
 */

export interface QuotaReservation {
  readonly amountUsd: number;
  /** Books the real cost and frees the rest. Only the first settle/release counts. */
  settle(actualUsd?: number): void;
  /** Gives the whole amount back, for a call that was never made. */
  release(): void;
}

/** Share of the limit that absorbs float noise such as 0.1 + 0.2 > 0.3. */
const RELATIVE_TOLERANCE = 1e-9;

export class QuotaLedger {
  readonly limitUsd: number;
  private spent = 0;
  private reserved = 0;

  constructor(limitUsd: number) {
    assertAmount("limitUsd", limitUsd);
    this.limitUsd = limitUsd;
  }

  get spentUsd(): number {
    return this.spent;
  }

  get availableUsd(): number {
    return Math.max(0, this.limitUsd - this.spent - this.reserved);
  }

  reserve(amountUsd: number): QuotaReservation {
    assertAmount("amountUsd", amountUsd);
    if (this.spent + this.reserved + amountUsd > this.limitUsd * (1 + RELATIVE_TOLERANCE)) {
      throw quotaExceeded(amountUsd, this.availableUsd);
    }
    this.reserved += amountUsd;

    let open = true;
    const close = (spentUsd: number) => {
      if (!open) return;
      open = false;
      this.reserved -= amountUsd;
      this.spent += spentUsd;
    };
    return {
      amountUsd,
      settle: (actualUsd = amountUsd) => {
        assertAmount("actualUsd", actualUsd);
        close(actualUsd);
      },
      release: () => close(0),
    };
  }
}

export function quotaExceeded(requiredUsd: number, availableUsd: number): Error {
  return new Error(
    `Quota exceeded: required $${requiredUsd.toFixed(4)}, available $${availableUsd.toFixed(4)}`
  );
}

function assertAmount(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite number >= 0, got ${value}`);
  }
}
