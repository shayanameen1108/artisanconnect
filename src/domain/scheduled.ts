// Scheduled entry points for the every-minute cron (crons/system.ts).
// Kept separate from accountsSection so the cron bundle never pulls better-auth's
// dynamic Kysely SQLite dialect chunks, letting Void bundle __void_handlers into
// one self-contained file without patching Void.

import { runDueClocks, type ClockHandler } from "./clocks";
import { createContext, type Context } from "./context";
import { finishErasureCleanups } from "./data-requests/cleanup";
import { engagementsSection } from "./engagements";
import { settleDisputesHoldingNothing } from "./engagements/dispute";
import { jobsSection } from "./jobs";
import { matchesSection } from "./matches";
import { payoutsSection } from "./payouts";
import { runPayouts } from "./payouts/run";
import { assertExactPorts, type DomainConfig, type Ports } from "./ports";
import { quotesSection } from "./quotes";
import { sendWaitingRefunds } from "./refunds";
import { reviewsSection } from "./reviews";
import type { Section } from "./section";
import { emailTells } from "./tells";
import { verificationSection } from "./verification";

export const scheduledSections = [
  engagementsSection,
  jobsSection,
  matchesSection,
  payoutsSection,
  quotesSection,
  reviewsSection,
  verificationSection,
] as const satisfies readonly Section[];

export function collectClocks(sections: readonly Section[]): Record<string, ClockHandler> {
  const clocks: Record<string, ClockHandler> = {};
  for (const section of sections) {
    for (const [kind, handler] of Object.entries(section.clocks ?? {})) {
      if (kind in clocks) throw new Error(`Clock kind "${kind}" is defined twice`);
      clocks[kind] = handler;
    }
  }
  return clocks;
}

export function createScheduledRunners(ctx: Context, clocks: Record<string, ClockHandler>) {
  return {
    /**
     * Called by the every-minute cron. Also sends any Refund a command
     * could not send, settles any Dispute left holding nothing, and sends
     * any Tell's email that has not gone, and completes pending erasures.
     */
    async runDueClocks() {
      try {
        return await runDueClocks(ctx, clocks);
      } finally {
        await sendWaitingRefunds(ctx).catch((error: unknown) => {
          console.error({ what: "scheduled.refunds.send_failed", error });
        });
        await settleDisputesHoldingNothing(ctx).catch((error: unknown) => {
          console.error({ what: "scheduled.disputes.settle_failed", error });
        });
        await finishErasureCleanups(ctx).catch((error: unknown) => {
          console.error({ what: "scheduled.erasure.cleanup_failed", error });
        });
        // Never in place of a clock's failure.
        await emailTells(ctx).catch((error: unknown) => {
          console.error({ what: "scheduled.tells.email_failed", error });
        });
      }
    },
    /**
     * Also called by the every-minute cron: runs today's Payouts once their
     * South African time of day has come, after the float check.
     */
    async runPayouts() {
      try {
        return await runPayouts(ctx);
      } finally {
        await emailTells(ctx).catch((error: unknown) => {
          console.error({ what: "scheduled.tells.email_failed", error });
        });
      }
    },
  };
}

/** Builds only the scheduled clock/payout runners, on exactly the domain's ports. */
export function createScheduledSystem(ports: Ports, config: DomainConfig) {
  assertExactPorts(ports);
  const ctx = createContext(ports, config);
  return createScheduledRunners(ctx, collectClocks(scheduledSections));
}
