import { describe, expect, test, vi } from "vite-plus/test";
import { visitor } from "@/domain/shared/actor";
import { passesTurnstile } from "@/worker/turnstile";
import { createHarness } from "../support/harness";

describe("passesTurnstile", () => {
  const env = { TURNSTILE_SECRET_KEY: "test-secret" } as Env;

  test("rejects missing tokens without calling siteverify", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      expect(await passesTurnstile(env, undefined, "127.0.0.1")).toBe(false);
      expect(await passesTurnstile(env, "", "127.0.0.1")).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("returns true only when siteverify responds OK with success: true", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      fetchSpy.mockResolvedValueOnce(new Response("server error", { status: 500 }));
      expect(await passesTurnstile(env, "tok-1", "127.0.0.1")).toBe(false);

      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false }), { status: 200 }),
      );
      expect(await passesTurnstile(env, "tok-2", "127.0.0.1")).toBe(false);

      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true }), { status: 200 }),
      );
      expect(await passesTurnstile(env, "tok-3", "127.0.0.1")).toBe(true);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("domain boundaries", () => {
  test("regions.adminList refuses non-admin viewers and serves admins", async () => {
    const h = await createHarness();
    expect(await h.domain.regions.adminList(visitor)).toBeNull();
    const admin = await h.given.admin();
    const list = await h.domain.regions.adminList(admin.actor);
    expect(list).not.toBeNull();
    expect(list!.length).toBeGreaterThan(0);
  });
});
