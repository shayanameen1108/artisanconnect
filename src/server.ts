import startHandler from "@tanstack/react-start/server-entry";
import { scheduledSystemFromEnv } from "@/worker/ports";

// Worker entrypoint (`cloudflare.config.ts`): TanStack Start handles HTTP
// requests, and the every-minute cron runs due clocks and daily payouts.
export default {
  fetch(request: Request) {
    return startHandler.fetch(request);
  },
  async scheduled(_controller: ScheduledController, env: Env) {
    const system = scheduledSystemFromEnv(env);
    const failed = (await Promise.allSettled([system.runDueClocks(), system.runPayouts()])).flatMap(
      (result) => (result.status === "rejected" ? [result.reason] : []),
    );
    if (failed.length > 0) throw new AggregateError(failed, "The scheduled run failed");
  },
};
