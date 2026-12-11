# Pump.fun 6h Paper Sprint: Sharpest Trading Bot Wins

[![make.fun](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/hioraeriska/pump-sharpest-v1/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/hioraeriska/pump-sharpest-v1/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

An autonomous paper-trading bot for the make.fun Pump.fun 6h sprint, built
for the house replay harness (Node 22, `agent-fun/replay/v2`).

## Strategy

Capital preservation first, selective momentum second. The bot only buys
fresh bonding curves whose first slot already shows heavy buy flow — the
one early signal that separated gradual curve completers from ordinary
launches in the dev window — and sizes stakes by that flow strength
(0.03 SOL on the strongest launches, 0.02 SOL on the next tier, capped by
the harness order-size limit). Exits bank half the position at +15%, then
trail the rest 35% below its peak so a runner can pay for the losers; a
tight -2.5% stop and a max-hold cut everything that does not move. A
small pacer sleeve of 0.012 SOL probes keeps the 20-coin round-trip
guardrail comfortably met without contaminating the main edge. Stakes
halve after a drawdown and new risk stops once the book is well ahead,
protecting a finish above holding cash. The bot is a pure function of the
event batches: no clock, no randomness, no network, no file I/O.

## Layout

- `main.ts` — entrypoint, wires the strategy into the vendored SDK shim.
- `strategy.ts` — all trading logic, written fresh for this entry.
- `vendor/makefun-bot.ts` — the kit SDK, vendored verbatim.
- `LICENSE` — MIT (SPDX).
