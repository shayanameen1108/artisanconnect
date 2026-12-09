import { and, asc, eq, lte } from "drizzle-orm";
import type { Context } from "../context";
import { erasureCleanups } from "../schema";
import { copy } from "../shared/copy";

/** Finish the decision immediately if possible, or try the oldest due requests on the cron. */
export async function finishErasureCleanups(ctx: Context, requestId?: string) {
  const pending = await ctx.db
    .select({ requestId: erasureCleanups.requestId })
    .from(erasureCleanups)
    .where(
      and(
        lte(erasureCleanups.retryAt, ctx.now()),
        requestId === undefined ? undefined : eq(erasureCleanups.requestId, requestId),
      ),
    )
    .orderBy(asc(erasureCleanups.retryAt), asc(erasureCleanups.requestId))
    .limit(20);

  for (const pendingRequest of pending) {
    await finishErasureCleanup(ctx, pendingRequest.requestId).catch((error: unknown) => {
      console.error({ what: "erasure.cleanup_failed", requestId: pendingRequest.requestId, error });
    });
  }
}

async function finishErasureCleanup(ctx: Context, requestId: string) {
  const now = ctx.now();
  const retryAt = new Date(now.getTime() + 60_000);
  // Claim this attempt. If the Worker stops, the row becomes due again.
  const [cleanup] = await ctx.db
    .update(erasureCleanups)
    .set({ retryAt })
    .where(and(eq(erasureCleanups.requestId, requestId), lte(erasureCleanups.retryAt, now)))
    .returning({ keys: erasureCleanups.keys });
  if (!cleanup) return;

  // A large erasure can span several R2 requests. Repeating a delete is safe.
  for (let start = 0; start < cleanup.keys.length; start += 100) {
    const keys = cleanup.keys.slice(start, start + 100);
    try {
      await ctx.ports.files.delete(keys);
    } catch (error) {
      console.error({ what: "erasure.r2_delete_failed", requestId, keys, error });
      return;
    }
  }

  // Only the owner of the current attempt may send the confirmation. Remove
  // the address first, preserving the existing best-effort email behavior.
  const [done] = await ctx.db
    .delete(erasureCleanups)
    .where(and(eq(erasureCleanups.requestId, requestId), eq(erasureCleanups.retryAt, retryAt)))
    .returning({ address: erasureCleanups.address });
  if (!done) return;
  await ctx.ports.mailer
    .send({
      to: done.address,
      subject: copy.email.dataErased,
      text: [
        "As you asked, your ArtisanConnect Account is erased: its names, Email, and password are gone, and it cannot be reopened.",
        "We keep its money records, and its Reviews are shown without a name.",
      ].join("\n\n"),
    })
    .catch((error: unknown) => {
      console.error({ what: "erasure.confirmation_failed", requestId, error });
    });
}
