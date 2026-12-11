export const SCHEDULE = [
  { sleeve: "strict", minFirstSlotBuySol: 12, stakeSol: 0.03 },
  { sleeve: "strict-mid", minFirstSlotBuySol: 8, stakeSol: 0.02 },
  { sleeve: "pacer", minFirstSlotBuySol: 1, stakeSol: 0.012 },
] as const;

import type { Batch, Bot, BotState, OrderInput } from "./vendor/makefun-bot.ts";

const SOL = 1_000_000_000n;

interface MintInfo {
  createdSlot: number;
  createPrice: number;
  firstSlotBuy: bigint;
  firstTrades: number;
  firstBuys: number;
  lastPrice: number;
  entered: boolean;
}

interface HeldInfo {
  entrySlot: number;
  peakRatio: number;
  banked: boolean;
  sleeve: string;
  sellPending: boolean;
}

export class SharpestBot implements Bot {
  private mints = new Map<string, MintInfo>();
  private held = new Map<string, HeldInfo>();
  private enteredCount = 0;
  private firstSlot = -1;
  private realized = 0n;
  private spentByMint = new Map<string, bigint>();

  onBatch(state: BotState, batch: Batch): OrderInput[] {
    if (this.firstSlot < 0) this.firstSlot = batch.slot;
    const orders: OrderInput[] = [];

    for (const fill of batch.fills) {
      if (fill.status !== "filled") {
        const h = this.held.get(fill.mint);
        if (h && fill.side === "sell") h.sellPending = false;
        continue;
      }
      if (fill.side === "buy") {
        this.spentByMint.set(fill.mint, (this.spentByMint.get(fill.mint) ?? 0n) + BigInt(fill.quote_lamports));
      } else {
        this.realized += BigInt(fill.quote_lamports);
        const h = this.held.get(fill.mint);
        if (h) h.sellPending = false;
      }
    }

    for (const ev of batch.events) {
      if (ev.event === "CreateEvent") {
        const vt = Number(BigInt(ev.virtual_token_reserves));
        const vq = Number(BigInt(ev.virtual_quote_reserves));
        this.mints.set(ev.mint, {
          createdSlot: ev.slot,
          createPrice: vt > 0 ? vq / vt : 0,
          firstSlotBuy: 0n,
          firstTrades: 0,
          firstBuys: 0,
          lastPrice: vt > 0 ? vq / vt : 0,
          entered: false,
        });
      } else if (ev.event === "TradeEvent") {
        let info = this.mints.get(ev.mint);
        if (!info) {
          const vt0 = Number(BigInt(ev.virtual_token_reserves));
          const vq0 = Number(BigInt(ev.virtual_quote_reserves));
          info = {
            createdSlot: ev.slot,
            createPrice: vt0 > 0 ? vq0 / vt0 : 0,
            firstSlotBuy: 0n,
            firstTrades: 0,
            firstBuys: 0,
            lastPrice: vt0 > 0 ? vq0 / vt0 : 0,
            entered: false,
          };
          this.mints.set(ev.mint, info);
        }
        if (ev.slot === info.createdSlot && ev.is_buy) {
          info.firstSlotBuy += BigInt(ev.quote_amount);
        }
        if (info.firstTrades < 10) {
          info.firstTrades += 1;
          if (ev.is_buy) info.firstBuys += 1;
        }
        const vt = Number(BigInt(ev.virtual_token_reserves));
        const vq = Number(BigInt(ev.virtual_quote_reserves));
        if (vt > 0) info.lastPrice = vq / vt;
      }
    }

    for (const [mint, pos] of state.positions) {
      const curve = state.curves.get(mint);
      const info = this.mints.get(mint);
      if (!curve || curve.complete || pos.token_amount <= 0n) continue;
      let h = this.held.get(mint);
      if (!h) {
        h = { entrySlot: batch.slot, peakRatio: 1, banked: false, sleeve: "strict", sellPending: false };
        this.held.set(mint, h);
      }
      if (h.sellPending) continue;
      const vt = Number(curve.virtual_token_reserves);
      const vq = Number(curve.virtual_quote_reserves);
      if (vt <= 0 || pos.cost_lamports <= 0n) continue;
      const price = vq / vt;
      const entryPrice = Number(pos.cost_lamports) / Number(pos.token_amount);
      if (entryPrice <= 0) continue;
      const ratio = price / entryPrice;
      if (ratio > h.peakRatio) h.peakRatio = ratio;
      const age = batch.slot - h.entrySlot;
      const isPacer = h.sleeve === "pacer";
      let sellBps = 0;
      if (isPacer) {
        if (ratio >= 1.1 || ratio <= 0.94 || age >= 250) sellBps = 10000;
      } else if (!h.banked) {
        if (ratio >= 1.15) sellBps = 5000;
        else if (ratio <= 0.975 || age >= 600) sellBps = 10000;
      } else {
        if (ratio <= h.peakRatio * 0.65 || ratio <= 0.85 || age >= 3600) sellBps = 10000;
      }
      if (sellBps > 0 && orders.length < 16) {
        const amount = (pos.token_amount * BigInt(sellBps)) / 10000n;
        if (amount > 0n) {
          orders.push({ side: "sell", mint, token_amount: amount, max_slippage_bps: 10000 });
          h.sellPending = true;
          if (sellBps === 5000) h.banked = true;
          void info;
        }
      }
    }

    const elapsed = Math.max(0, batch.slot - this.firstSlot);
    const paceNeed = Math.min(30, Math.floor((elapsed / 54000) * 30) + 8);
    const netApprox = Number(this.realized) / 1e9;
    const committed = state.committedPositionCount();

    const candidates: { mint: string; fsb: number; sleeve: string; stake: number }[] = [];
    for (const [mint, info] of this.mints) {
      if (info.entered) continue;
      const age = batch.slot - info.createdSlot;
      if (age < 0 || age > 3) continue;
      const fsb = Number(info.firstSlotBuy) / 1e9;
      const share = info.firstTrades > 0 ? info.firstBuys / info.firstTrades : 0;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const realSol = Number(curve.real_quote_reserves) / 1e9;
      const runup = info.createPrice > 0 ? info.lastPrice / info.createPrice : 99;
      if (runup > 8) continue;
      if (fsb >= SCHEDULE[0].minFirstSlotBuySol && share >= 0.7 && realSol >= 5) {
        candidates.push({ mint, fsb, sleeve: "strict", stake: SCHEDULE[0].stakeSol });
      } else if (fsb >= SCHEDULE[1].minFirstSlotBuySol && share >= 0.7 && realSol >= 4) {
        candidates.push({ mint, fsb, sleeve: "strict-mid", stake: SCHEDULE[1].stakeSol });
      } else if (
        this.enteredCount < paceNeed &&
        fsb >= SCHEDULE[2].minFirstSlotBuySol &&
        share >= 0.5 &&
        realSol >= 1
      ) {
        candidates.push({ mint, fsb, sleeve: "pacer", stake: SCHEDULE[2].stakeSol });
      }
    }
    candidates.sort((a, b) => b.fsb - a.fsb);

    let slotsLeft = 5 - committed - orders.filter((o) => o.side === "buy").length;
    for (const c of candidates) {
      if (slotsLeft <= 0 || orders.length >= 16) break;
      if (c.sleeve !== "pacer" && netApprox > 0.4) continue;
      let stakeLamports = BigInt(Math.round(c.stake * 1e9));
      if (netApprox < -0.25 && c.sleeve !== "pacer") stakeLamports = stakeLamports / 2n;
      const cap = state.maxBuyLamports(c.mint);
      const capped = (cap * 9n) / 10n;
      if (stakeLamports > capped) stakeLamports = capped;
      if (stakeLamports < 11_000_000n) continue;
      if (stakeLamports > state.freeCashLamports()) continue;
      const info = this.mints.get(c.mint);
      if (!info) continue;
      info.entered = true;
      this.enteredCount += 1;
      this.held.set(c.mint, {
        entrySlot: batch.slot,
        peakRatio: 1,
        banked: false,
        sleeve: c.sleeve,
        sellPending: false,
      });
      orders.push({
        side: "buy",
        mint: c.mint,
        quote_lamports: stakeLamports,
        max_slippage_bps: 10000,
      });
      slotsLeft -= 1;
      void SOL;
    }
    return orders;
  }
}
