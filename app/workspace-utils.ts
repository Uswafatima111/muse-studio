import type { AgentInputRequest } from "@fal-ai/client";

export type Provider = "agent" | "pollinations";
export type Accent = "blue" | "teal" | "amber";
export type Density = "comfortable" | "compact";
export type Preferences = { provider: Provider; accent: Accent; density: Density; reducedMotion: boolean; theme: "cream" | "golden" };
export const DEFAULT_PREFERENCES: Preferences = { provider: "agent", accent: "blue", density: "comfortable", reducedMotion: false, theme: "cream" };

export type LibraryMedia = { url: string; mimeType: string; name: string; conversationId: string; conversationTitle: string; createdAt: number };
export type WorkspaceAttachment = { id: string; name: string; type: string; dataUrl?: string };
export type WorkspaceMessage = { id: string; role: "user" | "assistant"; text: string; provider?: Provider; media?: Array<{ url: string; mimeType: string; name: string }>; attachment?: WorkspaceAttachment; createdAt?: number; status?: string; error?: string; pendingInputs?: AgentInputRequest[] };
export type WorkspaceChat = { id: string; title: string; updated: number; messages: WorkspaceMessage[]; responseId?: string };

export function normalizePreferences(value: unknown): Preferences {
  const saved = value && typeof value === "object" ? value as Partial<Preferences> : {};
  return {
    provider: saved.provider === "pollinations" ? "pollinations" : "agent",
    accent: saved.accent === "teal" || saved.accent === "amber" ? saved.accent : "blue",
    density: saved.density === "compact" ? "compact" : "comfortable",
    reducedMotion: saved.reducedMotion === true,
    theme: saved.theme === "golden" ? "golden" : "cream",
  };
}

export function collectLibraryMedia(chats: WorkspaceChat[]): LibraryMedia[] {
  return chats.flatMap(chat => chat.messages.flatMap(message => message.role === "assistant"
    ? (message.media ?? []).map(media => ({ ...media, conversationId: chat.id, conversationTitle: chat.title, createdAt: message.createdAt ?? chat.updated }))
    : []));
}

export function countStoredBytes(chats: WorkspaceChat[]) {
  return new TextEncoder().encode(JSON.stringify(chats)).byteLength;
}
