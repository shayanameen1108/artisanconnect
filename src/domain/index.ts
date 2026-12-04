// The domain module: every rule of ArtisanConnect. The web app reaches it only
// through server functions; the scheduled handler and the payment webhook
// route are thin adapters onto its system entry points.

import type { Section, SectionsApi } from "./section";
import { accountsSection } from "./accounts";
import { adminsSection, setUpFirstAdmin } from "./admins";
import { marketplaceRulesSection } from "./accounts/rules";
import { createContext } from "./context";
import { conversationsSection } from "./conversations";
import { dataRequestsSection } from "./data-requests";
import { engagementsSection } from "./engagements";
import { figuresSection } from "./figures";
import { invitationsSection } from "./invitations";
import { jobsSection } from "./jobs";
import { matchesSection } from "./matches";
import { receivePaymentEvent } from "./payments";
import { payoutsSection } from "./payouts";
import { peopleSection } from "./standing/people";
import { createQueues, type QueueItemKind } from "./queues";
import { profilesSection } from "./profiles";
import { quotesSection } from "./quotes";
import { reportsSection } from "./reports";
import { regionsSection } from "./regions";
import { reviewsSection } from "./reviews";
import { collectClocks, createScheduledRunners, scheduledSections } from "./scheduled";
import { signalsSection } from "./signals";
import { availabilitySection } from "./regions/availability";
import { supportSection } from "./support";
import { noticesSection } from "./tells";
import { verificationSection } from "./verification";
import { assertExactPorts, type DomainConfig, type Ports, type Webhook } from "./ports";

/** Every section of the module. Each ticket adds its section here. */
const sections = [
  accountsSection,
  adminsSection,
  availabilitySection,
  conversationsSection,
  dataRequestsSection,
  engagementsSection,
  figuresSection,
  invitationsSection,
  jobsSection,
  marketplaceRulesSection,
  matchesSection,
  noticesSection,
  payoutsSection,
  peopleSection,
  profilesSection,
  quotesSection,
  regionsSection,
  reportsSection,
  reviewsSection,
  signalsSection,
  supportSection,
  verificationSection,
] as const satisfies readonly Section[];

const scheduledClockKinds = new Set(Object.keys(collectClocks(scheduledSections)));
for (const kind of Object.keys(collectClocks(sections))) {
  if (!scheduledClockKinds.has(kind)) {
    throw new Error(`Clock kind "${kind}" must be registered in src/domain/scheduled.ts`);
  }
}

export type Domain = ReturnType<typeof createDomain>;

/** Builds the module from its sections, on exactly its ports. */
export function createDomain(ports: Ports, config: DomainConfig) {
  assertExactPorts(ports);
  const ctx = createContext(ports, config);
  const clocks = collectClocks(sections);
  const queueItemKinds: Record<string, QueueItemKind> = {};
  const api: Record<string, unknown> = {};
  for (const section of sections) {
    const name: string = section.name;
    if (name in api || name === "system" || name === "queues") {
      throw new Error(`Section "${name}" is defined twice`);
    }
    api[section.name] = section.api(ctx);
    for (const kind of section.queueItems ?? []) {
      if (kind.kind in queueItemKinds) {
        throw new Error(`Queue item kind "${kind.kind}" is defined twice`);
      }
      queueItemKinds[kind.kind] = kind;
    }
  }
  return {
    ...(api as SectionsApi<typeof sections>),
    /** The Admin's home stream and item pages, over every section's queue items. */
    queues: createQueues(ctx, queueItemKinds),
    /** Entry points the platform calls, not a party. */
    system: {
      ...createScheduledRunners(ctx, clocks),
      /** Called by the payment webhook route with the request as it came. */
      receivePaymentEvent: (webhook: Webhook) => receivePaymentEvent(ctx, webhook),
      /** The deploy-time setup command: makes the first Admin. */
      setUpFirstAdmin: (input: { email: string }) => setUpFirstAdmin(ctx, input),
    },
  };
}

export type { Actor } from "./shared/actor";
export type { Result, Refusal } from "./shared/result";
export type * from "./ports";
