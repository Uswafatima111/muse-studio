import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AgentClient, AgentInputRequest, AgentResponseView } from "@fal-ai/client";
import { AgentInputCard } from "../app/components/agent-input-card";
import { apiErrorMessage, deleteConversation, makeApprovalAnswer, resetFailedAssistantTurn, resumeAgentAfterAnswer, retryTurn, serializeAgentSnapshot, stripUploadedImageData } from "../app/agent-utils";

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

test("uploaded image data is stripped before localStorage serialization", () => {
  const persisted = stripUploadedImageData([{ id: "chat", messages: [{ role: "user", text: "edit", imageData: "data:image/png;base64,fixture" }] }]);
  assert.equal(JSON.stringify(persisted).includes("data:image"), false);
  assert.deepEqual(persisted[0].messages[0], { role: "user", text: "edit" });
});

test("retry resubmits the prompt immediately before the failed response", async () => {
  const sent: string[] = [];
  await retryTurn([{ role: "user", text: "first" }, { role: "assistant", text: "ok" }, { role: "user", text: "failed prompt" }, { role: "assistant", text: "error" }], 3, async prompt => { sent.push(prompt); });
  assert.deepEqual(sent, ["failed prompt"]);
});

test("retry reuses and resets the failed assistant message without duplicating user messages", () => {
  const messages = [{ id: "user-1", role: "user", text: "try again" }, { id: "assistant-1", role: "assistant", text: "", error: "timeout" }];
  const retried = resetFailedAssistantTurn(messages, "assistant-1");
  assert.equal(retried.length, 2);
  assert.equal(retried[0], messages[0]);
  assert.deepEqual(retried[1], { id: "assistant-1", role: "assistant", text: "", error: undefined, status: "Waking up the muse…" });
});

test("API error JSON is returned as a useful message", async () => {
  const message = await apiErrorMessage({ json: async () => ({ error: "Fal is unavailable for this request." }) }, "Could not reach the creative agent.");
  assert.equal(message, "Fal is unavailable for this request.");
});

test("malformed API error responses fall back without throwing", async () => {
  const message = await apiErrorMessage({ json: async () => { throw new Error("bad json"); } }, "Could not reach the creative agent.");
  assert.equal(message, "Could not reach the creative agent.");
});
