import { runBot } from "./vendor/makefun-bot.ts";
import { SharpestBot } from "./strategy.ts";

await runBot(new SharpestBot());
