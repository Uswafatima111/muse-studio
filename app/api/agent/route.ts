import { createFalClient } from "@fal-ai/client";
import { NextRequest } from "next/server";
import { resumeAgentAfterAnswer, serializeAgentSnapshot } from "../../agent-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Expose only whether the server has credentials; never return the credential itself.
export async function GET() {
  return Response.json({ configured: Boolean(process.env.FAL_KEY) }, {
    headers: { "Cache-Control": "no-store" },
  });
}

type Body = { prompt?: string; previousResponseId?: string; responseId?: string; inputRequestId?: string; answer?: { kind: "approval"; decision: "approve" | "reject" } | { kind: "answers"; answers: Array<{ question_id: string; selected_option_ids: string[]; text?: string }> }; image?: { dataUrl: string; name: string; type: string } };

export async function POST(request: NextRequest) {
  const key = process.env.FAL_KEY;
  if (!key) return Response.json({ error: "FAL_KEY is missing. Add your fal Agent API key to .env.local." }, { status: 503 });
  let body: Body;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid request body." }, { status: 400 }); }
  const answering = Boolean(body.responseId && body.inputRequestId && body.answer);
  const prompt = body.prompt?.trim();
  if (!answering && !prompt) return Response.json({ error: "Write a prompt to continue." }, { status: 400 });
  if (body.image?.dataUrl && body.image.dataUrl.length > 12_000_000) return Response.json({ error: "That image is too large. Try a file under 9 MB." }, { status: 413 });

  const fal = createFalClient({ credentials: key, retry: { maxRetries: 2 } });
  const agent = fal.agent;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (value: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
      try {
        const emitSnapshot = (response: Parameters<typeof serializeAgentSnapshot>[0]) => {
          send({ type: "snapshot", response: serializeAgentSnapshot(response) });
        };
        if (answering) {
          await resumeAgentAfterAnswer(agent, body.responseId!, body.inputRequestId!, body.answer!, emitSnapshot);
        } else {
        let imageUrl: string | undefined;
        if (body.image?.dataUrl) {
          const match = body.image.dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
          if (!match) throw new Error("The reference image could not be read. Choose a PNG, JPEG, WebP, or GIF image.");
          const bytes = Uint8Array.from(Buffer.from(match[2], "base64"));
          imageUrl = await fal.storage.upload(new File([bytes], body.image.name || "reference-image", { type: match[1] }));
        }
        const input = imageUrl
          ? [{ role: "user", content: [{ type: "input_text", text: prompt }, { type: "input_image", image_url: imageUrl }] }]
          : prompt;
        const request = { input, ...(body.previousResponseId ? { previous_response_id: body.previousResponseId } : {}) };
        for await (const response of agent.stream(request as Parameters<typeof agent.stream>[0])) {
          emitSnapshot(response);
        }
        }
        send({ type: "done" });
      } catch (error) {
        const message = error instanceof Error ? error.message : "The creative agent ran into an error.";
        send({ type: "error", error: message });
      } finally { controller.close(); }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
