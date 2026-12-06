import { defineConfig } from "void/config";
import {
  resolveWorkerEnvironmentName,
  WORKER_ENVIRONMENTS,
  WORKER_SHARED,
} from "./cloudflare-environments";

const environment = resolveWorkerEnvironmentName();

export default defineConfig({
  ...(environment === "local"
    ? {
        // Workers AI is remote-only; suppress binding inference in local so
        // vp dev/preview/ready run offline without CLOUDFLARE_API_TOKEN.
        inference: { bindings: { ai: false } },
      }
    : {}),
  worker: {
    // Void deploy default; bump deliberately.
    compatibility_date: "2026-09-11",
    compatibility_flags: ["nodejs_compat"],
  },
  cloudflare: {
    ...WORKER_SHARED,
    ...WORKER_ENVIRONMENTS[environment],
  },
});
