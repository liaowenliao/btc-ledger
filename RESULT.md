# Local backtest — BTC Ledger

## Method

The dev dataset is the kit's 288-step window: **2026-12-01T00:00Z → 2026-12-04T00:00Z**, 15-minute candles, **864 candle lines** (ETH, SOL, RAY, each with a candle at every step). It is a mostly-up 3-day sample: the three assets end roughly +9.5%, +7.1% and +9.9% against BTC.

The throwaway runner lives **outside this repository** at `../btc-backtest/` and uses only the Node standard library. It does not guess at the accounting: it imports the kit's reviewed `sim/btc-ledger/ledger.ts` directly (`LedgerEngine`, `scoreOf`, `btcQuotedCandle`), rebuilds each step from the frozen USD candles with the harness's quote formula, feeds the **actual** `main.ts` and the two baseline `main.ts` files as child processes over stdin, and replays their exact decision lines through `LedgerEngine`. Fills, fees, rejections, the end-of-data closing sale, the equity curve and the score are therefore the harness's own code.

Each bot answered every line, exited 0, and wrote 0 bytes to stderr. A slice is 96 consecutive steps (24 hours), replayed with a fresh bot and fresh 1 BTC, so the three slices are independent sub-period tests.

## Full dev dataset

| Bot | Final BTC | Max drawdown | Filled trades | Total fees (BTC) | Score (BTC) |
| --- | ---: | ---: | ---: | ---: | ---: |
| hold | 1.000000000000 | 0.0000% | 0 | 0.000000000000 | 1.000000000000 |
| momentum | 0.787967223127 | 21.2032% | 440 | 0.232407921365 | 0.620892344722 |
| **this strategy** | **1.063084266038** | **1.9428%** | **7** | **0.010380828330** | **1.042430042020** |

The hold bot never trades, so it is the null baseline and is not prize-eligible under the rules. Momentum churns 440 fills and pays 0.2324 BTC in fees; the strategy pays 0.0104 BTC.

## Strategy by slice

| Slice | Window | Final BTC | Max drawdown | Trades | Fees (BTC) | Momentum final | Momentum drawdown |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2026-12-01 → 2026-12-02 | 0.997957177968 | 0.7914% | 2 | 0.002097012572 | 0.913125843930 | 8.6874% |
| 2 | 2026-12-02 → 2026-12-03 | 1.001638635471 | 0.7579% | 2 | 0.002108090177 | 0.908792252716 | 9.1207% |
| 3 | 2026-12-03 → 2026-12-04 | 1.058969233320 | 1.9428% | 5 | 0.008246400570 | 0.950011202806 | 4.9988% |

The full run's final (1.0631 BTC) is slightly above the 1.0585 BTC that compounding the three independent slice returns gives, because positions carried across the slice boundaries are marked and sold only once at the end of the full run.

## Did it meet the bar?

Yes, on this dev set:

- **Full sample:** strategy final **1.063084 BTC ≥ momentum 0.787967 BTC**, and max drawdown **1.94% vs 21.20%** — clearly shallower. It also beats hold on final BTC while trading enough to be prize-eligible (7 filled trades ≥ the 1-trade minimum).
- **Every slice:** strategy final beats momentum's final and strategy drawdown is shallower than momentum's drawdown in all three slices. The worst slice for the strategy is slice 1 at **0.9980 BTC** (a 0.2% loss), still well above momentum's 0.9131 BTC and with a 0.79% drawdown vs momentum's 8.69%.

## Tuning and robustness

Parameters were chosen with a coarse sweep over a few sensible values per knob: fast EMA 6/8/12, slow EMA 18/24/36, entry margin 10/25/50 bps, confirmation 2/3 steps, position size 25/30/35% of total holdings, trailing stop 4%/6%/none, portfolio brake 6%/9%/none. Candidates were compared on the full sample, the three slices, and 13 overlapping 96-step windows. The selected set is not a hair-thin full-sample winner; it beat momentum on final BTC and had a shallower drawdown in all 13 rolling windows (worst rolling strategy drawdown 2.10%). The chosen values are fast 12, slow 24, entry margin 25 bps, confirmation 2 steps, 35% per position, 4% trailing stop, 6% portfolio brake. The same knobs are used for all three assets; there are no per-asset fitted constants.

The main caveat: the dev window is a mostly-up market, and the first two slices are close to flat, so the strategy spends much of those slices in BTC. That is deliberate — avoiding chop is most of the fee discipline — but it also means the dev set cannot prove how the brakes behave in a sustained bear market. The synthetic tests below exercise the risk paths directly.

## Protocol self-test

- Full 864-line dev run: 864 answers for 864 lines, 0 malformed, exit 0, 0 bytes stderr, about 0.3 s.
- 300-line and 100-line runs (the latter with no final newline): exactly one well-formed decision line per input line, exit 0, 0 bytes stderr.
- Mixed malformed test (113 lines: blank lines, non-JSON, missing fields, a stray `{"action":"buy","pct":1}`, and valid candles): 113 answers, all well-formed, exit 0, 0 bytes stderr.
- Synthetic checks: a steady rise produces exactly one buy and no pyramiding; a rise followed by a crash exits via the risk path before the end; a broad correlated drop with three positions triggers the portfolio brake and exits all three. The strategy never emits a 100% buy and holds at most one position per asset.

Reproduce with `node ../btc-backtest/report.mjs` from this repository; the runner and its fixtures are outside the submitted repository.
