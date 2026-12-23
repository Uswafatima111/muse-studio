import type { AgentAnswer, AgentInputRequest, AgentResponseView } from "@fal-ai/client";

export function serializeAgentSnapshot(response: AgentResponseView) {
  return {
    ...response,
    output_text: response.output_text,
    artifacts: response.artifacts,
    final_artifacts: response.final_artifacts,
    pending_inputs: response.pending_inputs,
  };
}

export function makeApprovalAnswer(decision: "approve" | "reject"): AgentAnswer {
  return { kind: "approval", decision };
}

export async function resumeAgentAfterAnswer(
  agent: Pick<import("@fal-ai/client").AgentClient, "responses">,
  responseId: string,
  inputRequestId: string,
  answer: AgentAnswer,
  onSnapshot: (response: AgentResponseView) => void,
) {
  const accepted = await agent.responses.answer(responseId, { input_request_id: inputRequestId, answer });
  onSnapshot(accepted);
  for await (const snapshot of agent.responses.stream(responseId)) onSnapshot(snapshot);
}

export function deleteConversation<T extends { id: string }>(chats: T[], conversationId: string) {
  return chats.filter(chat => chat.id !== conversationId);
}

export function stripUploadedImageData<T>(value: T, insideAttachment = false): T {
  if (Array.isArray(value)) return value.map(item => stripUploadedImageData(item, insideAttachment)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "imageData" && !(insideAttachment && key === "dataUrl")).map(([key, child]) => [key, stripUploadedImageData(child, key === "attachment")])) as T;
  }
  return value;
}

export function retryPrompt(messages: Array<{ role: string; text: string }>, assistantIndex: number) {
  return messages.slice(0, assistantIndex).reverse().find(message => message.role === "user")?.text ?? "";
}

export async function retryTurn(messages: Array<{ role: string; text: string }>, assistantIndex: number, resend: (prompt: string) => Promise<void>) {
  const prompt = retryPrompt(messages, assistantIndex);
  if (prompt) await resend(prompt);
}

export function resetFailedAssistantTurn<T extends { id: string; text: string; status?: string; error?: string }>(messages: T[], assistantId: string) {
  return messages.map(message => message.id === assistantId ? { ...message, text: "", error: undefined, status: "Waking up the muse…" } : message);
}

export async function apiErrorMessage(response: Pick<Response, "json">, fallback: string) {
  try {
    const body = await response.json() as { error?: unknown };
    return typeof body.error === "string" && body.error.trim() ? body.error : fallback;
  } catch {
    return fallback;
  }
}

export type InputCardCallbacks = {
  selections: Record<string, string[]>;
  textAnswers: Record<string, string>;
  onSelect: (questionId: string, optionId: string, multiple: boolean) => void;
  onText: (questionId: string, value: string) => void;
  onAnswer: (input: AgentInputRequest, answer: AgentAnswer) => void;
};
