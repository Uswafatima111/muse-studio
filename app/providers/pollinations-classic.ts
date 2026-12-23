const CLASSIC_IMAGE_ENDPOINT = "https://image.pollinations.ai/prompt/";
const RATE_LIMIT_MS = 45_000;
const lastRequestByIp = new Map<string, number>();

export class PollinationsImageError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "PollinationsImageError";
  }
}

export function pollinationsImageUrl(prompt: string) {
  const url = new URL(`${CLASSIC_IMAGE_ENDPOINT}${encodeURIComponent(prompt.trim())}`);
  url.searchParams.set("width", "768");
  url.searchParams.set("height", "768");
  return url.toString();
}

export async function generatePollinationsImage(
  prompt: string,
  ip: string,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
) {
  const normalizedPrompt = prompt.trim();
  if (!normalizedPrompt) throw new PollinationsImageError("Write a prompt for your image.", 400);

  const previousRequestAt = lastRequestByIp.get(ip);
  const remainingMs = previousRequestAt === undefined ? 0 : RATE_LIMIT_MS - (now - previousRequestAt);
  if (remainingMs > 0) {
    throw new PollinationsImageError(
      "Pollinations Classic allows one new image every 45 seconds per IP. Please wait before trying again.",
      429,
      Math.ceil(remainingMs / 1000),
    );
  }

  // Reserve before calling upstream so concurrent requests from the same IP cannot bypass the limit.
  lastRequestByIp.set(ip, now);
  const url = pollinationsImageUrl(normalizedPrompt);
  let response: Response;
  try {
    response = await fetcher(url, { method: "GET", redirect: "follow", cache: "no-store" });
  } catch {
    throw new PollinationsImageError("Pollinations could not be reached. Please try again after the 45-second cooldown.", 502, 45);
  }

  if (!response.ok) {
    const retryAfter = Number(response.headers.get("retry-after"));
    if (response.status === 402 || response.status === 429) {
      throw new PollinationsImageError(
        "Pollinations Classic is rate limited for this IP. Please wait at least 45 seconds before trying again.",
        429,
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 45,
      );
    }
    throw new PollinationsImageError(`Pollinations image generation failed (HTTP ${response.status}). Please try again after the 45-second cooldown.`, 502, 45);
  }

  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!contentType?.startsWith("image/")) {
    throw new PollinationsImageError("Pollinations returned a non-image response. No result was added to the conversation.", 502, 45);
  }

  return { url: response.url || url, mimeType: contentType, name: "Pollinations image" };
}

export function resetPollinationsRateLimitForTests() {
  lastRequestByIp.clear();
}
