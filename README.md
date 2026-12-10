[![make.fun · btc-ledger](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/liaowenliao/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/liaowenliao/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger

A small, self-contained trading bot for the make.fun **BTC Ledger** bounty. It reads 15-minute candles as newline-delimited JSON on stdin and answers every line with exactly one decision.

The approach is plain per-asset trend following on candle closes: each asset is watched independently with a fast and a slow EMA, and a position is opened only when the shorter trend has clearly led the longer one for a couple of steps. Positions use a moderate slice of total holdings, never a single all-in bet, and only one position is held per asset. A trailing stop protects each position, while a portfolio-wide drawdown brake moves the book back to BTC when the whole account has fallen too far from its peak. Prices and balances are handled as exact integers, so the bot's view of fills, fees and rejections matches the replay.

No network, no dependencies, no imports: one TypeScript file that runs on Node 22 or newer.

## Run

```sh
node main.ts < candles.ndjson
```

The bot reads until EOF and writes one decision line per candle line. Local backtest numbers and method are in [RESULT.md](RESULT.md).

Bounty page: [BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
