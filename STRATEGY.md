# Strategy note — BTC Ledger bot

## How the bot decides

The bot treats each asset (ETH, SOL, RAY, each quoted in BTC) independently and
follows trends on 15-minute candle closes, with fee discipline and two risk
brakes. It starts with 1.0 BTC and answers every candle line with one decision.

**Signal.** For each asset it keeps a fast EMA (12 closes) and a slow EMA
(24 closes) of the close price. A buy is considered only when the fast EMA is
above the slow EMA by at least 25 bps; an exit is considered when the fast EMA
falls below the slow EMA. Any signal must persist for 2 consecutive steps
before it is acted on — with a 0.3% fee on every fill, reacting to one-candle
noise is the fastest way to bleed the account (the momentum baseline pays
0.232 BTC of fees over the dev window; this bot pays 0.010 BTC).

**Sizing.** One position per asset at most, sized at 35% of total holdings.
No pyramiding, never all-in: the score rewards the BTC kept and punishes the
worst drawdown, so capital preservation outranks squeezing the last percent
of a move.

**Risk brakes.**

- *Trailing stop:* if an asset falls 4% from its highest close since entry,
  the position is sold in full.
- *Portfolio brake:* if total equity falls 6% from its peak, everything is
  sold and the bot stays in BTC until a fresh, confirmed uptrend appears.

**Accounting.** The bot mirrors the harness's ledger exactly (BigInt prices in
pBTC, next-open fills, 0.3% fee, and the rejection cases insufficient_btc /
no_position / zero_qty / no_candle), so its internal view of cash and
positions never drifts from the replay's. Unparseable lines are answered with
hold; every line gets exactly one well-formed decision.

## Why this shape

The final is graded on an unseen 288-step window, so the parameters were
chosen coarsely (one small sweep, the same values for every asset, no
per-asset fitting) and picked for consistency across sub-periods rather than
for the best full-sample number. On the kit's practice window the bot finishes
at 1.063 BTC with a 1.94% worst drawdown, against the momentum baseline's
0.788 BTC and 21.2%. Full backtest detail is in RESULT.md.
