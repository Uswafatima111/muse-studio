import assert from "node:assert/strict";
import { test } from "node:test";
import { generatePollinationsImage, pollinationsImageUrl, PollinationsImageError, resetPollinationsRateLimitForTests } from "../app/providers/pollinations-classic";

test("Classic URL encodes the prompt and requests 768 by 768", () => {
  const url = pollinationsImageUrl("a quiet room & soft light");
  assert.equal(url, "https://image.pollinations.ai/prompt/a%20quiet%20room%20%26%20soft%20light?width=768&height=768");
});

test("successful mocked image response returns its real URL and image MIME type", async () => {
  resetPollinationsRateLimitForTests();
  let requestedUrl = "";
  const result = await generatePollinationsImage("ceramic vessel", "test-ip-success", async input => {
    requestedUrl = String(input);
    return new Response("mocked image bytes", { headers: { "content-type": "image/jpeg" } });
  }, 100_000);
  assert.equal(requestedUrl, pollinationsImageUrl("ceramic vessel"));
  assert.equal(result.url, requestedUrl);
  assert.equal(result.mimeType, "image/jpeg");
});

test("per-IP cooldown prevents a second request before 45 seconds", async () => {
  resetPollinationsRateLimitForTests();
  let requests = 0;
  const fetcher = async () => { requests++; return new Response("mocked image bytes", { headers: { "content-type": "image/png" } }); };
  await generatePollinationsImage("first", "test-ip-cooldown", fetcher, 200_000);
  await assert.rejects(generatePollinationsImage("second", "test-ip-cooldown", fetcher, 220_000), (error: unknown) => error instanceof PollinationsImageError && error.status === 429 && error.retryAfterSeconds === 25);
  assert.equal(requests, 1);
});

test("upstream free-tier rate limit is reported without treating it as media", async () => {
  resetPollinationsRateLimitForTests();
  await assert.rejects(generatePollinationsImage("portrait", "test-ip-upstream-limit", async () => new Response("limited", { status: 402, headers: { "retry-after": "45" } }), 300_000), (error: unknown) => error instanceof PollinationsImageError && error.status === 429 && /45 seconds/.test(error.message));
});

test("non-image upstream response is rejected", async () => {
  resetPollinationsRateLimitForTests();
  await assert.rejects(generatePollinationsImage("landscape", "test-ip-non-image", async () => new Response("not an image", { headers: { "content-type": "text/html" } }), 400_000), (error: unknown) => error instanceof PollinationsImageError && error.status === 502 && /non-image/.test(error.message));
});

test("network failure returns a useful cooldown-aware message", async () => {
  resetPollinationsRateLimitForTests();
  await assert.rejects(generatePollinationsImage("still life", "test-ip-network-error", async () => { throw new Error("offline"); }, 500_000), (error: unknown) => error instanceof PollinationsImageError && error.status === 502 && /45-second cooldown/.test(error.message));
});
