import { NextRequest } from "next/server";
import { generatePollinationsImage, PollinationsImageError } from "../../providers/pollinations-classic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  let body: { prompt?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid image request." }, { status: 400 });
  }

  const prompt = body.prompt?.trim();
  if (!prompt) return Response.json({ error: "Write a prompt for your image." }, { status: 400 });

  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwardedFor || request.headers.get("x-real-ip")?.trim() || "unknown";
  try {
    const media = await generatePollinationsImage(prompt, ip);
    return Response.json(media, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PollinationsImageError) {
      return Response.json({ error: error.message, retryAfterSeconds: error.retryAfterSeconds }, {
        status: error.status,
        headers: error.retryAfterSeconds ? { "Retry-After": String(error.retryAfterSeconds) } : undefined,
      });
    }
    return Response.json({ error: "Image generation failed. Please try again later." }, { status: 500 });
  }
}
