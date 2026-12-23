import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentClient, AgentInputRequest, AgentResponseView } from "@fal-ai/client";
import { AgentInputCard } from "../app/components/agent-input-card";
import { apiErrorMessage, deleteConversation, makeApprovalAnswer, resetFailedAssistantTurn, resumeAgentAfterAnswer, retryTurn, serializeAgentSnapshot, stripUploadedImageData } from "../app/agent-utils";
import { collectLibraryMedia, countStoredBytes, normalizePreferences, type WorkspaceChat } from "../app/workspace-utils";
import { loadWorkspaceChats, persistWorkspaceChats, resolveAttachmentDataUrl, type AttachmentBlobStore, type TextStorage } from "../app/attachment-storage";
import { MAX_REFERENCE_DATA_URL_BYTES, prepareReferenceImage, ReferenceImageProcessingError } from "../app/reference-image";

const question: AgentInputRequest = { id: "input-1", type: "fal.input_request", kind: "clarification", status: "pending", prompt: "Choose a direction", questions: [{ id: "q-style", text: "Which style?", multiple: false, allow_text: true, options: [{ id: "photo", label: "Photographic", description: "Natural light" }, { id: "illustration", label: "Illustrated" }] }] };
const artifact = { id: "artifact-1", type: "fal.artifact" as const, kind: "media" as const, media_type: "image" as const, revision: 1 as const, files: [{ role: "output", url: "https://fixture.invalid/image.png", mime_type: "image/png" }] };

function responseView(): AgentResponseView {
  const response = { id: "response-1", status: "in_progress" as const, output: [question, artifact], error: null, usage: null, fal: { conversation_id: "conversation-1", phase: "waiting_for_input" as const, sequence_number: 1, pending_input_ids: [question.id], final_artifact_ids: [artifact.id] } } as unknown as AgentResponseView;
  Object.defineProperties(response, {
    output_text: { value: "A fixture response", enumerable: false },
    artifacts: { value: [artifact], enumerable: false },
    final_artifacts: { value: [artifact], enumerable: false },
    pending_inputs: { value: [question], enumerable: false },
  });
  return response;
}

test("snapshot serialization preserves derived output_text", () => {
  assert.equal(serializeAgentSnapshot(responseView()).output_text, "A fixture response");
});

test("snapshot serialization preserves derived artifacts", () => {
  assert.deepEqual(serializeAgentSnapshot(responseView()).artifacts, [artifact]);
});

test("snapshot serialization preserves pending_inputs", () => {
  assert.deepEqual(serializeAgentSnapshot(responseView()).pending_inputs, [question]);
});

test("pending clarification questions and options render from SDK input data", () => {
  const html = renderToStaticMarkup(createElement(AgentInputCard, { input: question, selections: {}, textAnswers: {}, onSelect: () => {}, onText: () => {}, onAnswer: () => {} }));
  assert.match(html, /Choose a direction/);
  assert.match(html, /Which style\?/);
  assert.match(html, /Photographic/);
  assert.match(html, /Illustrated/);
  assert.match(html, /Natural light/);
  assert.match(html, /Or write your own answer/);
});

test("approval response uses the documented SDK answer shape", () => {
  assert.deepEqual(makeApprovalAnswer("approve"), { kind: "approval", decision: "approve" });
});

test("answering resumes stream observation on the same response ID", async () => {
  const calls: string[] = [];
  const first = responseView();
  const second = { ...first, status: "completed" as const, fal: { ...first.fal, phase: "finished" as const } };
  const agent = { responses: {
    answer: async (id: string, body: { input_request_id: string }) => { calls.push(`answer:${id}:${body.input_request_id}`); return first; },
    stream: (id: string) => (async function* () { calls.push(`stream:${id}`); yield second; })(),
  } } as unknown as AgentClient;
  const seen: string[] = [];
  await resumeAgentAfterAnswer(agent, "response-1", "input-1", makeApprovalAnswer("approve"), snapshot => seen.push(snapshot.status));
  assert.deepEqual(calls, ["answer:response-1:input-1", "stream:response-1"]);
  assert.deepEqual(seen, ["in_progress", "completed"]);
});

test("conversation deletion removes only the selected conversation", () => {
  const chats = [{ id: "a", title: "A" }, { id: "b", title: "B" }];
  assert.deepEqual(deleteConversation(chats, "a"), [{ id: "b", title: "B" }]);
});

test("uploaded reference image bytes are stripped from local conversation JSON", () => {
  const attachment = { dataUrl: "data:image/png;base64,fixture", name: "ref.png", type: "image/png" };
  const persisted = stripUploadedImageData([{ id: "chat", messages: [{ role: "user", text: "edit", imageData: "legacy image field", attachment }] }]);
  assert.deepEqual(persisted[0].messages[0], { role: "user", text: "edit", attachment: { name: "ref.png", type: "image/png" } });
});

class MemoryTextStorage implements TextStorage {
  value: string | null = null;
  failWrites = false;
  getItem() { return this.value; }
  setItem(_key: string, value: string) { if (this.failWrites) throw new Error("quota exceeded"); this.value = value; }
}

class MemoryBlobStore implements AttachmentBlobStore {
  blobs = new Map<string, Blob>();
  failWrites = false;
  async get(id: string) { return this.blobs.get(id) ?? null; }
  async put(id: string, blob: Blob) { if (this.failWrites) throw new Error("storage unavailable"); this.blobs.set(id, blob); }
  async delete(id: string) { this.blobs.delete(id); }
}

test("saved conversations reopen with attachment metadata and their IndexedDB image blob", async () => {
  const local = new MemoryTextStorage();
  const blobs = new MemoryBlobStore();
  const chats: WorkspaceChat[] = [{ id: "chat", title: "Reference study", updated: 10, messages: [{ id: "user", role: "user", text: "edit this", attachment: { id: "image-1", name: "ref.png", type: "image/png", dataUrl: "data:image/png;base64,aGVsbG8=" } }] }];

  assert.deepEqual(await persistWorkspaceChats(chats, "conversations", local, blobs), { saved: true });
  assert.equal(local.value?.includes("data:image"), false);
  const reopened = await loadWorkspaceChats("conversations", local, blobs);
  assert.equal(reopened.chats[0].messages[0].attachment?.id, "image-1");
  const savedBlob = await blobs.get("image-1");
  assert.equal(savedBlob?.type, "image/png");
  assert.equal(await savedBlob?.text(), "hello");
});

test("legacy inline reference images migrate to blob storage on conversation reopen", async () => {
  const local = new MemoryTextStorage();
  const blobs = new MemoryBlobStore();
  local.value = JSON.stringify([{ id: "chat", title: "Old chat", updated: 1, messages: [{ id: "user", role: "user", text: "use this", attachment: { dataUrl: "data:image/png;base64,b2xk", name: "old.png", type: "image/png" } }] }]);

  const reopened = await loadWorkspaceChats("conversations", local, blobs);
  const attachment = reopened.chats[0].messages[0].attachment;
  assert.equal(reopened.migrated, true);
  assert.ok(attachment?.id);
  assert.equal(attachment?.dataUrl, "data:image/png;base64,b2xk");
  assert.equal(local.value?.includes("dataUrl"), false);
  assert.equal(await (await blobs.get(attachment!.id))?.text(), "old");
});

test("attachment storage failure leaves existing saved conversation JSON untouched", async () => {
  const local = new MemoryTextStorage();
  const blobs = new MemoryBlobStore();
  local.value = "previous saved conversations";
  blobs.failWrites = true;
  const chats: WorkspaceChat[] = [{ id: "chat", title: "New", updated: 2, messages: [{ id: "user", role: "user", text: "keep this", attachment: { id: "image-2", name: "ref.png", type: "image/png", dataUrl: "data:image/png;base64,bmV3" } }] }];

  const result = await persistWorkspaceChats(chats, "conversations", local, blobs);
  assert.equal(result.saved, false);
  assert.equal(local.value, "previous saved conversations");
});

test("failed legacy attachment migration preserves the original conversation for another attempt", async () => {
  const local = new MemoryTextStorage();
  const blobs = new MemoryBlobStore();
  const legacy = [{ id: "chat", title: "Old chat", updated: 1, messages: [{ id: "user", role: "user", text: "keep image", attachment: { dataUrl: "data:image/png;base64,b2xk", name: "old.png", type: "image/png" } }] }];
  local.value = JSON.stringify(legacy);
  blobs.failWrites = true;

  const reopened = await loadWorkspaceChats("conversations", local, blobs);
  assert.equal(reopened.canPersist, true);
  assert.ok(reopened.error);
  assert.equal(reopened.chats[0].messages[0].attachment?.dataUrl, legacy[0].messages[0].attachment.dataUrl);
  assert.equal(local.value, JSON.stringify(legacy));
});

test("localStorage quota failure reports a failed save without replacing prior data", async () => {
  const local = new MemoryTextStorage();
  const blobs = new MemoryBlobStore();
  local.value = "previous saved conversations";
  local.failWrites = true;
  const result = await persistWorkspaceChats([{ id: "chat", title: "New", updated: 2, messages: [] }], "conversations", local, blobs);
  assert.equal(result.saved, false);
  assert.equal(local.value, "previous saved conversations");
});

test("missing persisted reference images resolve to null instead of throwing", async () => {
  const image = await resolveAttachmentDataUrl({ id: "gone", name: "lost.png", type: "image/png" }, new MemoryBlobStore());
  assert.equal(image, null);
});

test("oversized reference images are prepared as a separate bounded request copy", async () => {
  const original = new Blob(["o".repeat(5 * 1024 * 1024)], { type: "image/png" });
  const originalBytes = await original.arrayBuffer();
  let compressedFrom: Blob | undefined;
  const compressedBlob = new Blob(["compressed"], { type: "image/webp" });
  const prepared = await prepareReferenceImage(original, async source => { compressedFrom = source; return compressedBlob; }, async () => "data:image/webp;base64,c21hbGw=");

  assert.equal(compressedFrom, original);
  assert.equal(prepared.type, "image/webp");
  assert.equal(prepared.dataUrl, "data:image/webp;base64,c21hbGw=");
  assert.equal(prepared.dataUrl.length < MAX_REFERENCE_DATA_URL_BYTES, true);
  assert.deepEqual(await original.arrayBuffer(), originalBytes);
});

test("reference image compression failures produce a clear processing error", async () => {
  const original = new Blob(["original"], { type: "image/jpeg" });
  await assert.rejects(prepareReferenceImage(original, async () => { throw new Error("canvas failed"); }), ReferenceImageProcessingError);
});

test("reference images that remain over the encoded target are rejected", async () => {
  const original = new Blob(["original"], { type: "image/webp" });
  const overLimit = `data:image/webp;base64,${"a".repeat(MAX_REFERENCE_DATA_URL_BYTES)}`;
  await assert.rejects(prepareReferenceImage(original, async () => new Blob(["compressed"], { type: "image/webp" }), async () => overLimit), /below 2.5 MB/);
});

test("unsupported image formats are rejected before compression", async () => {
  const original = new Blob(["unsupported"], { type: "image/gif" });
  let called = false;
  await assert.rejects(prepareReferenceImage(original, async () => { called = true; return original; }), /PNG, JPEG, or WebP/);
  assert.equal(called, false);
});

test("retry resubmits the prompt immediately before the failed response", async () => {
  const sent: string[] = [];
  await retryTurn([{ role: "user", text: "first" }, { role: "assistant", text: "ok" }, { role: "user", text: "failed prompt" }, { role: "assistant", text: "error" }], 3, async prompt => { sent.push(prompt); });
  assert.deepEqual(sent, ["failed prompt"]);
});

test("retry reuses and resets the failed assistant message without duplicating user messages", () => {
  const messages = [{ id: "user-1", role: "user", text: "try again" }, { id: "assistant-1", role: "assistant", text: "", provider: "pollinations" as const, error: "timeout" }];
  const retried = resetFailedAssistantTurn(messages, "assistant-1");
  assert.equal(retried.length, 2);
  assert.equal(retried[0], messages[0]);
  assert.deepEqual(retried[1], { id: "assistant-1", role: "assistant", text: "", provider: "pollinations", error: undefined, status: "Waking up the muse…" });
});

test("API error JSON is returned as a useful message", async () => {
  const message = await apiErrorMessage({ json: async () => ({ error: "Fal is unavailable for this request." }) }, "Could not reach the creative agent.");
  assert.equal(message, "Fal is unavailable for this request.");
});

test("malformed API error responses fall back without throwing", async () => {
  const message = await apiErrorMessage({ json: async () => { throw new Error("bad json"); } }, "Could not reach the creative agent.");
  assert.equal(message, "Could not reach the creative agent.");
});

test("settings normalize safely and persist supported preferences", () => {
  assert.deepEqual(normalizePreferences({ provider: "pollinations", accent: "teal", density: "compact", reducedMotion: true, theme: "golden" }), { provider: "pollinations", accent: "teal", density: "compact", reducedMotion: true, theme: "golden" });
  assert.deepEqual(normalizePreferences({ provider: "unknown", accent: "violet", density: "huge" }), { provider: "agent", accent: "blue", density: "comfortable", reducedMotion: false, theme: "cream" });
});

test("media library is derived only from assistant media in saved chats", () => {
  const items = collectLibraryMedia([{ id: "chat-1", title: "Still life", updated: 123, messages: [
    { id: "u", role: "user", text: "make it", media: [{ url: "https://fixture.invalid/input.png", mimeType: "image/png", name: "input" }] },
    { id: "a", role: "assistant", text: "done", createdAt: 100, media: [{ url: "https://fixture.invalid/output.png", mimeType: "image/png", name: "output" }] },
  ] }]);
  assert.deepEqual(items, [{ url: "https://fixture.invalid/output.png", mimeType: "image/png", name: "output", conversationId: "chat-1", conversationTitle: "Still life", createdAt: 100 }]);
});

test("stored conversation size is measured from serialized local data", () => {
  assert.equal(countStoredBytes([]), new TextEncoder().encode("[]").byteLength);
});
