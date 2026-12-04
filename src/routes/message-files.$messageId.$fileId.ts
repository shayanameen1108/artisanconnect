import { createFileRoute } from "@tanstack/react-router";
import { requestActor, requestDomain } from "@/web/session";

// A file in a message (a photo, a voice note, or a PDF), or a photo's
// thumbnail with ?size=thumbnail. The domain module serves it only to the
// parties who see the message, and to the Admin for a Held one, so nothing
// caches it. Partial reads stream directly from R2 native byte ranges so Safari
// plays voice notes without buffering full objects in Worker memory.
export const Route = createFileRoute("/message-files/$messageId/$fileId")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const domain = requestDomain();
        const asked = request.headers.get("range") ?? undefined;
        const file = await domain.conversations.file(await requestActor(domain), {
          messageId: params.messageId,
          fileId: params.fileId,
          thumbnail: new URL(request.url).searchParams.get("size") === "thumbnail",
          rangeHeader: asked,
        });
        if (!file) return new Response("Not found", { status: 404 });
        const headers = {
          "content-type": file.contentType,
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
          "accept-ranges": "bytes",
        };
        if (file.range === "unsatisfiable") {
          return new Response(null, {
            status: 416,
            headers: { ...headers, "content-range": `bytes */${file.size}` },
          });
        }
        if (file.range) {
          return new Response(file.body, {
            status: 206,
            headers: {
              ...headers,
              "content-length": String(file.range.end - file.range.start + 1),
              "content-range": `bytes ${file.range.start}-${file.range.end}/${file.size}`,
            },
          });
        }
        return new Response(file.body, {
          headers: { ...headers, "content-length": String(file.size) },
        });
      },
    },
  },
});
