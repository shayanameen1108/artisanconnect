import * as z from "zod";
import { createServerFn } from "@tanstack/react-start";
import { notFound } from "@tanstack/react-router";
import { visitor } from "@/domain/shared/actor";
import { FIGURE_PERIODS } from "@/domain/shared/periods";
import { QUEUE_NAMES } from "@/domain/shared/queue-names";
import {
  requestActor,
  requestDomain,
  sendCookies,
  turnstileRefusal,
  floodRefusal,
} from "./session";

// The Admin's server functions: thin adapters onto the domain module, which
// refuses anyone but an Admin (ADR 0017).

export const requestAdminCode = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.string(), turnstileToken: z.string().optional() }))
  .handler(async ({ data }) => {
    const refused = await turnstileRefusal(data.turnstileToken);
    if (refused) return refused;
    return requestDomain().admins.requestSignInCode(visitor, {
      email: data.email,
    });
  });

export const adminSignIn = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.string(), code: z.string() }))
  .handler(async ({ data }) => {
    const flood = await floodRefusal("code-entry");
    if (flood) return flood;
    const signedIn = await requestDomain().admins.signIn(visitor, data);
    if (!signedIn.ok) return signedIn;
    sendCookies(signedIn.value.cookies);
    return { ok: true as const, value: {} };
  });

/** The home stream of the eight queues, or of one. */
export const getAdminHome = createServerFn({ method: "GET" })
  .validator(z.object({ queue: z.enum(QUEUE_NAMES).optional() }))
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return orNotFound(await domain.queues.home(await requestActor(domain), data));
  });

export const getQueueItem = createServerFn({ method: "GET" })
  .validator(z.object({ itemId: z.string() }))
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return orNotFound(await domain.queues.item(await requestActor(domain), data));
  });

export const decideQueueItem = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.string(),
      decision: z.string(),
      reason: z.string().optional(),
      fields: z.record(z.string(), z.string()).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return domain.queues.decide(await requestActor(domain), data);
  });

/** Records the Admin's decision on one row of an item, such as one Verification check. */
export const decideQueueRow = createServerFn({ method: "POST" })
  .validator(
    z.object({
      itemId: z.string(),
      rowId: z.string(),
      decision: z.string(),
      reason: z.string().optional(),
      fields: z.record(z.string(), z.string()).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return domain.queues.decideRow(await requestActor(domain), data);
  });

/** Opens what an item, or one of its rows, shows only on a logged click. */
export const openLoggedRead = createServerFn({ method: "POST" })
  .validator(z.object({ itemId: z.string(), read: z.string(), rowId: z.string().optional() }))
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return domain.queues.open(await requestActor(domain), data);
  });

export const getAdmins = createServerFn({ method: "GET" }).handler(async () => {
  const domain = requestDomain();
  return orNotFound(await domain.admins.list(await requestActor(domain)));
});

export const inviteAdmin = createServerFn({ method: "POST" })
  .validator(z.object({ email: z.string() }))
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return domain.admins.invite(await requestActor(domain), data);
  });

export const removeAdmin = createServerFn({ method: "POST" })
  .validator(z.object({ adminId: z.string() }))
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return domain.admins.remove(await requestActor(domain), data);
  });

export const getAuditLog = createServerFn({ method: "GET" })
  .validator(z.object({ before: z.string().optional() }))
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return orNotFound(await domain.admins.auditLog(await requestActor(domain), data));
  });

/** How the marketplace is doing over a period, with no targets (#142). */
export const getFigures = createServerFn({ method: "GET" })
  .validator(z.object({ period: z.enum(FIGURE_PERIODS).optional() }))
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return orNotFound(await domain.figures.read(await requestActor(domain), data));
  });

/** Every Region with its suburbs, for the Admin adding one (#142). */
export const getAdminSuburbs = createServerFn({ method: "GET" }).handler(async () => {
  const domain = requestDomain();
  return orNotFound(await domain.regions.adminList(await requestActor(domain)));
});

export const addSuburb = createServerFn({ method: "POST" })
  .validator(
    z.object({
      name: z.string(),
      regionId: z.string(),
      despiteAlike: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return domain.regions.addSuburb(await requestActor(domain), data);
  });

/** Every Marketplace rules version, newest first, with the Accounts that accepted each last. */
export const getRulesVersions = createServerFn({ method: "GET" }).handler(async () => {
  const domain = requestDomain();
  return orNotFound(await domain.marketplaceRules.versions(await requestActor(domain)));
});

export const publishRules = createServerFn({ method: "POST" })
  .validator(z.object({ summary: z.string() }))
  .handler(async ({ data }) => {
    const domain = requestDomain();
    return domain.marketplaceRules.publish(await requestActor(domain), data);
  });

/** A projection the viewer may not see is a page that does not exist. */
function orNotFound<T>(value: T | null): T {
  if (value === null) throw notFound();
  return value;
}
