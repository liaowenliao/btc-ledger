// BTC Ledger entry: independent per-asset trend following against BTC, with fee discipline,
// a per-position trailing stop and a portfolio drawdown brake.
//
// Protocol: one candle line on stdin, one decision line on stdout, in lockstep. Prices are
// exact decimal pBTC strings; every balance, position and order here is integer arithmetic
// (BigInt), mirroring sim/btc-ledger/ledger.ts from the competition kit:
//   - equity E = BTC balance + every position at its latest close, no fee;
//   - buy N: spend = floor(E*N/100), rejected when it exceeds BTC less other waiting buys;
//     fills at the next open with qty = floor(floor(spend*9970/10000)*10^12/open);
//   - sell N: qty = floor(floor(E*N/100)*10^12/latest close), capped at the whole position;
//     fills at the next open for floor(value(qty,open)*9970/10000);
//   - an order whose asset has no candle on the next step is rejected (no_candle), and an
//     order decided on the last line never fills (after_end) -- we simply never see it fill.
//
// Strategy: fast/slow integer EMAs on closes; a buy needs fast above slow by a clear margin
// for two consecutive steps, one position per asset, 35% of total holdings at a time. A
// position exits when fast falls below slow, on a 4% trailing stop from its post-entry peak
// close, or when the whole portfolio falls 6% from its peak. After a brake it stays in BTC
// for a short cooldown and only re-enters on a fresh confirmed signal.

const START_PBTC = 1_000_000_000_000n; // 1 BTC
const QTY_PER_UNIT = 1_000_000_000_000n;
const STEP_MS = 900_000n;
const BPS = 10_000n;
const HOLD = '{"action":"hold"}';

// Coarse, deliberately few knobs. No fitted per-asset constants.
const FAST = 12n;
const SLOW = 24n;
const ENTER_BPS = 25n;     // fast must clear slow by 0.25%
const EXIT_BPS = 0n;       // exit when fast falls below slow
const CONFIRM = 2;         // consecutive steps the entry condition must hold
const POSITION_PCT = 35n;  // percent of total holdings per new position
const MAX_POSITIONS = 3;
const TRAIL_BPS = 400n;    // 4% trailing stop from the post-entry peak close
const BRAKE_BPS = 600n;    // 6% portfolio drawdown brake
const BRAKE_COOLDOWN = 8;  // steps in BTC before a braked book may re-enter
const REENTRY_COOLDOWN = 4;

interface Pending {
  side: 'buy' | 'sell';
  amount: bigint; // a buy's spend, or a sell's quantity
  t: bigint;      // the close of the line that decided it
}

interface AssetView {
  fast: bigint;
  slow: bigint;
  seeded: boolean;
  upCount: number;
  qty: bigint;
  latest: bigint;
  peak: bigint;
  pending: Pending | null;
  mustReset: boolean;
  exitStep: number;
}

class Bot {
  btc = START_PBTC;
  peakEquity = START_PBTC;
  brakeActive = false;
  brakeStep = -1;
  lastStepT: bigint | null = null;
  stepIndex = -1;
  views = new Map<string, AssetView>();

  view(asset: string): AssetView {
    let v = this.views.get(asset);
    if (v === undefined) {
      v = {
        fast: 0n,
        slow: 0n,
        seeded: false,
        upCount: 0,
        qty: 0n,
        latest: 0n,
        peak: 0n,
        pending: null,
        mustReset: false,
        exitStep: -999,
      };
      this.views.set(asset, v);
    }
    return v;
  }

  equity(): bigint {
    let e = this.btc;
    for (const v of this.views.values()) {
      if (v.qty > 0n) e += (v.qty * v.latest) / QTY_PER_UNIT;
    }
    return e;
  }

  pendingBuySpend(): bigint {
    let s = 0n;
    for (const v of this.views.values()) {
      if (v.pending !== null && v.pending.side === 'buy') s += v.pending.amount;
    }
    return s;
  }

  positions(): number {
    let n = 0;
    for (const v of this.views.values()) {
      if (v.qty > 0n || (v.pending !== null && v.pending.side === 'buy')) n++;
    }
    return n;
  }

  // Fill or reject this asset's waiting order at the current line's open, exactly as the
  // replay's fill() does. A line later than the very next step means no_candle: no fill.
  settle(v: AssetView, t: bigint, open: bigint): void {
    const p = v.pending;
    if (p === null) return;
    if (t === p.t + STEP_MS) {
      if (p.side === 'buy') {
        const after = (p.amount * (BPS - 30n)) / BPS;
        const q = (after * QTY_PER_UNIT) / open;
        if (q === 0n) {
          v.pending = null; // zero_qty: no BTC is taken
          return;
        }
        this.btc -= p.amount;
        v.qty += q;
        v.peak = 0n; // post-entry peak starts at this step's close, set below
      } else {
        const gross = (p.amount * open) / QTY_PER_UNIT;
        const proceeds = (gross * (BPS - 30n)) / BPS;
        this.btc += proceeds;
        v.qty -= p.amount;
        if (v.qty < 0n) v.qty = 0n;
        v.peak = 0n;
        v.mustReset = true;
        v.exitStep = this.stepIndex;
      }
      v.pending = null;
    } else if (t > p.t + STEP_MS) {
      v.pending = null; // no_candle: the asset had no candle on its next step
    }
  }

  decide(line: string): string {
    let c: unknown;
    try {
      c = JSON.parse(line);
    } catch {
      return HOLD;
    }
    if (c === null || typeof c !== 'object') return HOLD;
    const o = c as Record<string, unknown>;
    const asset = o.asset;
    const t = o.t;
    const open = o.open;
    const close = o.close;
    if (
      typeof asset !== 'string' ||
      typeof t !== 'number' ||
      !Number.isSafeInteger(t) ||
      typeof open !== 'string' ||
      typeof close !== 'string' ||
      !/^[0-9]{1,20}$/.test(open) ||
      !/^[0-9]{1,20}$/.test(close)
    ) {
      return HOLD;
    }
    const oPx = BigInt(open);
    const kPx = BigInt(close);
    if (oPx <= 0n || kPx <= 0n) return HOLD;
    const tBig = BigInt(t);
    const v = this.view(asset);

    // A new step: stale orders whose next step has passed are no_candle rejections.
    if (this.lastStepT !== tBig) {
      if (this.lastStepT !== null && tBig > this.lastStepT) {
        this.stepIndex++;
        for (const w of this.views.values()) {
          if (w.pending !== null && tBig > w.pending.t + STEP_MS) w.pending = null;
        }
      } else {
        this.stepIndex++;
      }
      this.lastStepT = tBig;
    }

    // The replay fills all waiting orders before the step's first decision; settle this
    // asset's order when its line arrives. Other assets' opens are not known yet, but a
    // pending buy's spend is deducted from available BTC below, so sizing never overdraws.
    this.settle(v, tBig, oPx);
    v.latest = kPx;

    // Integer EMA on closes: e' = (2*close + (n-1)*e) / (n+1), floored.
    if (!v.seeded) {
      v.fast = kPx;
      v.slow = kPx;
      v.seeded = true;
    } else {
      v.fast = (2n * kPx + (FAST - 1n) * v.fast) / (FAST + 1n);
      v.slow = (2n * kPx + (SLOW - 1n) * v.slow) / (SLOW + 1n);
    }
    const up = v.fast * BPS > v.slow * (BPS + ENTER_BPS);
    const down = v.fast * BPS < v.slow * (BPS - EXIT_BPS);
    v.upCount = up ? v.upCount + 1 : 0;
    if (down) v.mustReset = false;
    if (v.mustReset && this.stepIndex - v.exitStep >= REENTRY_COOLDOWN) v.mustReset = false;

    // Post-entry peak close, then the per-position trailing stop.
    if (v.qty > 0n) {
      if (kPx > v.peak) v.peak = kPx;
    } else {
      v.peak = 0n;
    }

    const e = this.equity();
    if (e > this.peakEquity) this.peakEquity = e;

    // Portfolio drawdown brake: trip once, exit everything, wait for a fresh signal.
    if (!this.brakeActive && e * BPS < this.peakEquity * (BPS - BRAKE_BPS)) {
      this.brakeActive = true;
      this.brakeStep = this.stepIndex;
    }
    if (this.brakeActive && this.stepIndex - this.brakeStep >= BRAKE_COOLDOWN && this.positions() === 0) {
      this.brakeActive = false;
    }

    if (v.pending !== null) return HOLD; // this asset is already covered for the next open

    const trailHit = v.qty > 0n && v.peak > 0n && kPx * BPS <= v.peak * (BPS - TRAIL_BPS);
    if (v.qty > 0n && (trailHit || down || this.brakeActive)) {
      const q = (e * QTY_PER_UNIT) / kPx; // sell 100% of holdings, capped at the position
      if (q > 0n) {
        const amount = q >= v.qty ? v.qty : q;
        v.pending = { side: 'sell', amount, t: tBig };
        return '{"action":"sell","pct":100}';
      }
      return HOLD;
    }

    // One position per asset; a fresh, confirmed up trend only.
    if (v.qty === 0n && !v.mustReset && !this.brakeActive && v.upCount >= CONFIRM && this.positions() < MAX_POSITIONS) {
      let pct = POSITION_PCT;
      const available = this.btc - this.pendingBuySpend();
      while (pct >= 20n && (e * pct) / 100n > available) pct -= 1n;
      if (pct >= 20n) {
        const spend = (e * pct) / 100n;
        if (spend > 0n) {
          v.pending = { side: 'buy', amount: spend, t: tBig };
          return `{"action":"buy","pct":${pct}}`;
        }
      }
    }
    return HOLD;
  }
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays inside its
 * line, an empty line is a line, and a last line with no newline is yielded too.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

const bot = new Bot();
for await (const line of stdinLines()) {
  let out: string;
  try {
    out = bot.decide(line);
  } catch {
    out = HOLD; // never leave a line unanswered
  }
  if (!process.stdout.write(`${out}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
