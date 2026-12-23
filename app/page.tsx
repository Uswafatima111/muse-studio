"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, Clapperboard, Download, ImagePlus, Library, LoaderCircle, Menu, MessageSquare, Plus, Settings2, Sparkles, Trash2, X } from "lucide-react";
import type { AgentInputRequest } from "@fal-ai/client";
import { AgentInputCard } from "./components/agent-input-card";
import { apiErrorMessage, deleteConversation, makeApprovalAnswer, resetFailedAssistantTurn, stripUploadedImageData } from "./agent-utils";
import { createIndexedDbAttachmentStore, deleteWorkspaceAttachments, loadWorkspaceChats, persistWorkspaceChats, resolveAttachmentDataUrl } from "./attachment-storage";
import { dataUrlToBlob, prepareReferenceImage, SUPPORTED_REFERENCE_IMAGE_TYPES } from "./reference-image";
import { collectLibraryMedia, countStoredBytes, DEFAULT_PREFERENCES, normalizePreferences, type Preferences, type WorkspaceChat, type WorkspaceMessage } from "./workspace-utils";

type Media = { url: string; mimeType: string; name: string };
type Message = WorkspaceMessage;
type Chat = WorkspaceChat;
type View = "workspace" | "library" | "settings" | "about" | "account";
const STORAGE_KEY = "muse-studio.conversations.v1";
const PREFERENCES_KEY = "muse-studio.preferences.v1";
const attachmentStore = createIndexedDbAttachmentStore();
const accents = { blue: "#28D9FF", teal: "#4ED7B0", amber: "#E6AD68" } as const;
const samples = [
  { title: "Cinematic photography", label: "FRAME 01 · GOLDEN HOUR", prompt: "Create a cinematic golden-hour landscape with a dramatic orange and peach sky, natural light, and teal contrast.", art: "sample-cinema" },
  { title: "Digital artwork", label: "FORM STUDY · 02", prompt: "Create a colourful abstract 3D sculpture in lavender, electric blue, coral and pink, with glossy sculptural lighting.", art: "sample-digital" },
  { title: "Product photography", label: "OBJECT · EDITION 03", prompt: "Create premium product photography of an unbranded cobalt-blue glass perfume bottle against a contrasting coral-orange studio background.", art: "sample-product" },
  { title: "Creative illustration", label: "BOTANICAL NOTES · 04", prompt: "Create an elegant botanical illustration in green, coral, lavender and yellow on warm cream paper.", art: "sample-illustration" },
];
const uid = () => crypto.randomUUID();

function readResponse(raw: unknown): { text: string; media: Media[]; responseId?: string; status?: string; pendingInputs: AgentInputRequest[] } {
  const response = raw as Record<string, any>;
  const media: Media[] = [];
  for (const artifact of response?.artifacts ?? []) for (const file of artifact.files ?? []) if (file.url && (file.mime_type?.startsWith("image/") || file.mime_type?.startsWith("video/"))) media.push({ url: file.url, mimeType: file.mime_type, name: file.name ?? (file.mime_type.startsWith("video/") ? "Muse video" : "Muse image") });
  return { text: response?.output_text ?? "", media, responseId: response?.id, status: response?.status, pendingInputs: response?.pending_inputs ?? [] };
}

export default function Home() {
  const [chats, setChats] = useState<Chat[]>([]);
  const [active, setActive] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [view, setView] = useState<View>("workspace");
  const [attachment, setAttachment] = useState<{ id: string; dataUrl: string; name: string; type: string } | null>(null);
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [answerText, setAnswerText] = useState<Record<string, string>>({});
  const [profile, setProfile] = useState(() => ({ name: "Guest creator", email: "", loggedIn: false }));
  const [profileName, setProfileName] = useState("");
  const [sessionTokens, setSessionTokens] = useState(0);
  const [falStatus, setFalStatus] = useState<"checking" | "configured" | "not-configured" | "unavailable">("checking");
  const [attachmentPreviews, setAttachmentPreviews] = useState<Record<string, string>>({});
  const persistenceQueue = useRef<Promise<void>>(Promise.resolve());
  const falStatusRequest = useRef(0);
  const [lightbox, setLightbox] = useState("");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const chat = chats.find(item => item.id === active);
  const messages = chat?.messages ?? [];
  const media = useMemo(() => collectLibraryMedia(chats).sort((a, b) => b.createdAt - a.createdAt), [chats]);
  const accent = accents[preferences.accent];

  useEffect(() => {
    void checkFalStatus();
    let active = true;
    try {
      const savedPreferences = localStorage.getItem(PREFERENCES_KEY);
      if (savedPreferences) setPreferences(normalizePreferences(JSON.parse(savedPreferences)));
      const savedProfile = localStorage.getItem("muse-studio.profile.v1");
      if (savedProfile) { const storedProfile = JSON.parse(savedProfile) as Partial<{ name: string; email: string; loggedIn: boolean }>; setProfile({ name: storedProfile.name || "Guest creator", email: storedProfile.email || "", loggedIn: storedProfile.loggedIn === true }); }
    } catch { setNotice("Some saved workspace settings could not be read."); }
    if (window.innerWidth <= 760) setCollapsed(true);
    void loadWorkspaceChats(STORAGE_KEY, localStorage, attachmentStore).then(result => {
      if (!active) return;
      setChats(result.chats);
      if (result.error) setNotice("Some reference images could not be restored from browser storage.");
      setWorkspaceReady(true);
      if (result.canPersist) setHydrated(true);
    }).catch(() => {
      if (!active) return;
      setNotice("Saved conversations could not be read, so they were left untouched.");
      setWorkspaceReady(true);
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    persistenceQueue.current = persistenceQueue.current.catch(() => undefined).then(async () => {
      const result = await persistWorkspaceChats(chats, STORAGE_KEY, localStorage, attachmentStore);
      if (active && !result.saved) setNotice("A conversation or reference image could not be saved. Existing saved data was kept.");
    });
    return () => { active = false; };
  }, [chats, hydrated]);
  useEffect(() => {
    let active = true;
    const attachments = chats.flatMap(item => item.messages.flatMap(message => message.attachment ? [message.attachment] : []));
    void Promise.all(attachments.filter(item => item.id && !item.dataUrl).map(async item => [item.id, await attachmentStore.get(item.id)] as const)).then(entries => {
      if (!active) return;
      const available = Object.fromEntries(entries.filter((entry): entry is readonly [string, Blob] => entry[1] instanceof Blob).map(([id, blob]) => [id, URL.createObjectURL(blob)]));
      setAttachmentPreviews(available);
      if (entries.some(entry => entry[1] === null)) setNotice("Some saved reference images are unavailable in browser storage.");
    }).catch(() => { if (active) setNotice("Saved reference images could not be read from browser storage."); });
    return () => { active = false; };
  }, [chats]);
  useEffect(() => () => { Object.values(attachmentPreviews).forEach(url => URL.revokeObjectURL(url)); }, [attachmentPreviews]);
  useEffect(() => {
    if (!hydrated) return;
    try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences)); }
    catch { setNotice("Your workspace preferences could not be saved in this browser."); }
  }, [preferences, hydrated]);
  useEffect(() => { if (!preferences.reducedMotion) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages.length, messages.at(-1)?.text, busy, preferences.reducedMotion]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); newChat(); }
      if (event.key === "Escape") { setConfirmClear(false); setCollapsed(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function checkFalStatus() {
    const requestId = ++falStatusRequest.current;
    setFalStatus("checking");
    try {
      const response = await fetch("/api/agent", { cache: "no-store" });
      if (!response.ok) throw new Error("Status request failed.");
      const status = await response.json() as { configured?: unknown };
      if (typeof status.configured !== "boolean") throw new Error("Status response was invalid.");
      if (requestId === falStatusRequest.current) setFalStatus(status.configured ? "configured" : "not-configured");
    } catch {
      if (requestId === falStatusRequest.current) setFalStatus("unavailable");
    }
  }

  function updateChat(chatId: string, update: (old: Chat) => Chat) { setChats(current => current.map(item => item.id === chatId ? update(item) : item)); }
  function newChat() { setView("workspace"); setActive(""); setPrompt(""); setAttachment(null); if (window.innerWidth <= 760) setCollapsed(true); requestAnimationFrame(() => composerRef.current?.focus()); }
  function deleteChat(chatId: string) {
    const removed = chats.find(item => item.id === chatId);
    setChats(current => deleteConversation(current, chatId));
    if (removed) persistenceQueue.current = persistenceQueue.current.catch(() => undefined).then(async () => {
      const ok = await deleteWorkspaceAttachments([removed], attachmentStore);
      if (!ok) setNotice("The conversation was removed, but a reference image could not be removed from browser storage.");
    });
    if (active === chatId) setActive("");
  }

  async function send(text = prompt, retryAssistantId?: string, attachmentOverride?: { id: string; dataUrl: string; name: string; type: string } | null) {
    const value = text.trim();
    const image = attachmentOverride === undefined ? attachment : attachmentOverride;
    if (!workspaceReady) { setNotice("Saved conversations are still loading. Try again in a moment."); return; }
    if ((!value && !image) || busy) return;
    const existing = chats.find(item => item.id === active);
    const chatId = existing?.id ?? uid();
    const retryMessage = retryAssistantId ? existing?.messages.find(message => message.id === retryAssistantId) : undefined;
    const provider = retryMessage?.provider ?? preferences.provider;
    if (provider === "pollinations" && image) { setNotice("Pollinations Classic does not support reference images. Choose fal Agent to include this attachment."); return; }
    if (provider === "agent" && falStatus === "not-configured") { setNotice("fal Agent is not configured. Add FAL_KEY to the server environment before submitting."); return; }
    const userMessage: Message = { id: uid(), role: "user", text: value || "Use this image as a reference.", provider, createdAt: Date.now(), ...(image ? { attachment: image } : {}) };
    const assistantMessage: Message = retryMessage ?? { id: uid(), role: "assistant", text: "", provider, status: provider === "pollinations" ? "Generating with Pollinations Classic…" : "Waking the muse…", createdAt: Date.now() };
    const updatedMessages = existing ? retryMessage ? resetFailedAssistantTurn(existing.messages, retryMessage.id) : [...existing.messages, userMessage, assistantMessage] : [userMessage, assistantMessage];
    const nextChat: Chat = existing
      ? { ...existing, updated: Date.now(), title: existing.title === "New conversation" ? value.slice(0, 42) || "Image study" : existing.title, messages: updatedMessages }
      : { id: chatId, title: value.slice(0, 42) || "Image study", updated: Date.now(), messages: updatedMessages };
    setChats(current => existing ? current.map(item => item.id === chatId ? nextChat : item) : [nextChat, ...current]);
    setView("workspace"); setActive(chatId); setPrompt(""); if (attachmentOverride === undefined) setAttachment(null); setBusy(true); setNotice("");
    setSessionTokens(total => total + estimateTokens(value || "Use this image as a reference."));
    try {
      if (provider === "pollinations") {
        const response = await fetch("/api/image", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: value }) });
        if (!response.ok) throw new Error(await apiErrorMessage(response, "Image generation failed."));
        const generated = await response.json() as Media;
        if (!generated.url || !generated.mimeType?.startsWith("image/")) throw new Error("Pollinations returned a non-image response. No result was added.");
        updateChat(chatId, current => ({ ...current, updated: Date.now(), messages: current.messages.map(message => message.id === assistantMessage.id ? { ...message, text: "Image ready · Pollinations Classic", media: [generated], status: undefined, error: undefined } : message) }));
        setSessionTokens(total => total + estimateTokens("Image ready · Pollinations Classic"));
        return;
      }
      let requestImage: { dataUrl: string; name: string; type: string } | undefined;
      if (image) {
        const compressed = await prepareReferenceImage(dataUrlToBlob(image.dataUrl));
        requestImage = { dataUrl: compressed.dataUrl, name: image.name, type: compressed.type };
      }
      const agentBody = { prompt: value || "Describe and creatively use this image.", previousResponseId: existing?.responseId, image: requestImage };
      const serializedAgentBody = JSON.stringify(agentBody);
      if (requestImage && new TextEncoder().encode(serializedAgentBody).byteLength > 4 * 1024 * 1024) {
        throw new Error("The prompt and compressed reference still exceed the safe upload size. Shorten the prompt or choose a smaller image.");
      }
      const response = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: serializedAgentBody });
      if (!response.ok) throw new Error(await apiErrorMessage(response, "Could not reach the creative agent."));
      if (!response.body) throw new Error("Streaming is not available in this browser.");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let latest: ReturnType<typeof readResponse> | null = null;
      while (true) {
        const { value: chunk, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(chunk, { stream: true }); const events = buffer.split("\n\n"); buffer = events.pop() ?? "";
        for (const event of events) {
          const line = event.split("\n").find(item => item.startsWith("data: ")); if (!line) continue;
          const data = JSON.parse(line.slice(6));
          if (data.type === "error") throw new Error(data.error);
          if (data.type === "snapshot") {
            latest = readResponse(data.response);
            updateChat(chatId, current => ({ ...current, responseId: latest?.responseId ?? current.responseId, updated: Date.now(), messages: current.messages.map(message => message.id === assistantMessage.id ? { ...message, text: latest?.text ?? "", media: latest?.media, pendingInputs: latest?.pendingInputs, status: latest?.pendingInputs.length ? undefined : latest?.status === "completed" ? undefined : activity(latest?.status) } : message) }));
          }
        }
      }
      if (latest) { const output = latest.text || (latest.media.length ? "Made for you." : latest.pendingInputs.length ? "A little more direction will help." : "The agent finished without a text response."); setSessionTokens(total => total + estimateTokens(output)); updateChat(chatId, current => ({ ...current, responseId: latest?.responseId ?? current.responseId, updated: Date.now(), messages: current.messages.map(message => message.id === assistantMessage.id ? { ...message, text: output, media: latest?.media, pendingInputs: latest?.pendingInputs, status: undefined } : message) })); }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Something went wrong.";
      updateChat(chatId, current => ({ ...current, messages: current.messages.map(item => item.id === assistantMessage.id ? { ...item, text: "", status: undefined, error: message } : item) }));
      setNotice("That request didn’t finish. Review the error and retry when ready.");
    } finally { setBusy(false); }
  }

  async function submitAnswer(messageId: string, input: AgentInputRequest, answer: unknown) {
    if (!chat || busy) return;
    setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ responseId: chat.responseId, inputRequestId: input.id, answer }) });
      if (!response.ok) throw new Error(await apiErrorMessage(response, "Could not submit that answer."));
      if (!response.body) throw new Error("Streaming is not available in this browser.");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let latest: ReturnType<typeof readResponse> | null = null;
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true }); const events = buffer.split("\n\n"); buffer = events.pop() ?? "";
        for (const event of events) {
          const line = event.split("\n").find(item => item.startsWith("data: ")); if (!line) continue;
          const data = JSON.parse(line.slice(6)); if (data.type === "error") throw new Error(data.error);
          if (data.type === "snapshot") { latest = readResponse(data.response); updateChat(chat.id, current => ({ ...current, responseId: latest?.responseId ?? current.responseId, updated: Date.now(), messages: current.messages.map(item => item.id === messageId ? { ...item, text: latest?.text ?? "", media: latest?.media, pendingInputs: latest?.pendingInputs, status: latest?.pendingInputs.length ? undefined : latest?.status === "completed" ? undefined : activity(latest?.status) } : item) })); }
        }
      }
      if (latest) updateChat(chat.id, current => ({ ...current, responseId: latest?.responseId ?? current.responseId, messages: current.messages.map(item => item.id === messageId ? { ...item, text: latest?.text || (latest?.pendingInputs.length ? "A little more direction will help." : latest?.media.length ? "Made for you." : "The agent finished without a text response."), media: latest?.media, pendingInputs: latest?.pendingInputs, status: undefined } : item) }));
    } catch (error) { const message = error instanceof Error ? error.message : "Something went wrong."; updateChat(chat.id, current => ({ ...current, messages: current.messages.map(item => item.id === messageId ? { ...item, error: message } : item) })); }
    finally { setBusy(false); }
  }

  function pickImage(file?: File) {
    if (!file) return;
    if (!SUPPORTED_REFERENCE_IMAGE_TYPES.has(file.type.toLowerCase())) { setNotice("Reference images must be PNG, JPEG, or WebP. Choose a supported image file."); return; }
    if (file.size > 8 * 1024 * 1024) { setNotice("Choose an image under 8 MB."); return; }
    const reader = new FileReader(); reader.onload = () => setAttachment({ id: uid(), dataUrl: String(reader.result), name: file.name, type: file.type }); reader.onerror = () => setNotice("That reference image could not be read. Choose it again or try another file."); reader.readAsDataURL(file); if (fileRef.current) fileRef.current.value = "";
  }
  async function replayMessage(source: Message | undefined, retryAssistantId?: string) {
    if (!source) return;
    let restored: { id: string; dataUrl: string; name: string; type: string } | null = null;
    if (source.attachment) {
      try {
        const dataUrl = await resolveAttachmentDataUrl(source.attachment, attachmentStore);
        if (!dataUrl) { setNotice("The original reference image is unavailable. Reattach it before retrying this prompt."); return; }
        restored = { ...source.attachment, dataUrl };
      } catch {
        setNotice("The original reference image could not be read. Reattach it before retrying this prompt.");
        return;
      }
    }
    void send(source.text, retryAssistantId, restored);
  }
  function exportHistory() {
    const blob = new Blob([JSON.stringify(stripUploadedImageData(chats), null, 2)], { type: "application/json" });
    const href = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = href; link.download = `muse-studio-history-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(href);
  }
  function clearHistory() {
    const removed = chats;
    persistenceQueue.current = persistenceQueue.current.catch(() => undefined).then(async () => {
      const ok = await deleteWorkspaceAttachments(removed, attachmentStore);
      if (!ok) setNotice("Conversation history was cleared, but some stored reference images could not be removed.");
    });
    setChats([]); setActive(""); setConfirmClear(false); setNotice("Conversation history cleared from this browser.");
  }
  function setPref<K extends keyof Preferences>(key: K, value: Preferences[K]) { setPreferences(current => ({ ...current, [key]: value })); }
  function saveDemoProfile(event: React.FormEvent) { event.preventDefault(); const name = profileName.trim(); if (name.length < 2) { setNotice("Enter a name with at least two characters."); return; } const next = { name, email: "", loggedIn: true }; setProfile(next); localStorage.setItem("muse-studio.profile.v1", JSON.stringify(next)); setNotice("Demo profile saved on this device. This is not an authenticated account."); }
  function signOutDemo() { const next = { ...profile, loggedIn: false }; setProfile(next); localStorage.setItem("muse-studio.profile.v1", JSON.stringify(next)); setNotice("Signed out of the local demo profile."); }
  function openChat(chatId: string) { setView("workspace"); setActive(chatId); if (window.innerWidth <= 760) setCollapsed(true); }

  const shellStyle = { "--accent": accent, "--accent-glow": `${accent}35` } as CSSProperties;
  const sortedChats = [...chats].sort((a, b) => b.updated - a.updated);

  return <main className={`shell theme-${preferences.theme} density-${preferences.density} ${preferences.reducedMotion ? "reduce-motion" : ""}`} style={shellStyle}>
    {!collapsed && <button className="mobile-scrim" aria-label="Close sidebar" onClick={() => setCollapsed(true)} />}
    <aside className={`sidebar ${collapsed ? "sidebar-hidden" : ""}`}>
      <div className="brand-lockup"><div className="logo-tile"><img src="/muse-studio-logo.webp" alt="" onError={event => { event.currentTarget.style.display = "none"; }} /></div><div className="brand-copy"><strong>MUSE STUDIO</strong><span>Your imagination, in motion.</span></div><button className="sidebar-collapse" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCollapsed(!collapsed)}><ChevronLeft size={18}/></button></div>
      <button className="new-chat" onClick={newChat}><Plus size={17}/><span>New conversation</span><kbd>⌘ K</kbd></button>
      <div className="sidebar-middle">
        <div className="nav-caption">YOUR CANVAS</div>
        <nav className="primary-nav" aria-label="Workspace navigation">
          <button className={view === "workspace" ? "nav-link active" : "nav-link"} onClick={() => setView("workspace")}><MessageSquare size={17}/><span>Workspace</span></button>
          <button className={view === "library" ? "nav-link active" : "nav-link"} onClick={() => setView("library")}><Library size={17}/><span>Media library</span><span className="nav-count">{media.length}</span></button>
        </nav>
        <div className="history-head"><span>RECENT CONVERSATIONS</span><span>{chats.length}</span></div>
        <nav className="chat-list" aria-label="Recent conversations">{sortedChats.length ? sortedChats.map(item => <div key={item.id} className={`chat-row ${active === item.id && view === "workspace" ? "selected" : ""}`}><button onClick={() => openChat(item.id)} className="chat-link" title={item.title}><MessageSquare size={15}/><span>{item.title}</span></button><button className="delete-chat" title="Delete conversation" aria-label={`Delete ${item.title}`} onClick={() => deleteChat(item.id)}><Trash2 size={14}/></button></div>) : <div className="history-empty">Your conversations will appear here.</div>}</nav>
      </div>
      <div className="sidebar-bottom"><button className={view === "settings" ? "nav-link active" : "nav-link"} onClick={() => setView("settings")}><Settings2 size={17}/><span>Settings</span></button><button className={view === "about" ? "nav-link active" : "nav-link"} onClick={() => setView("about")}><Sparkles size={17}/><span>About Muse Studio</span></button><button className={`profile-chip profile-entry ${view === "account" ? "active" : ""}`} onClick={() => setView("account")}><div className="profile-mark">{profile.loggedIn ? profile.name.slice(0,1).toUpperCase() : "↗"}</div><div><strong>{profile.loggedIn ? profile.name : "Sign in / profile"}</strong><span>{profile.loggedIn ? "Local demo mode" : "Demo profile entry"}</span></div></button></div>
    </aside>

    <section className="workspace">
      <header className="topbar"><button className="mobile-menu" aria-label="Open sidebar" onClick={() => setCollapsed(false)}><Menu size={20}/></button><div className="breadcrumb"><span>Muse Studio</span><span className="crumb-separator">/</span><strong>{view === "workspace" ? chat?.title ?? "Your canvas" : view === "library" ? "Media library" : view === "settings" ? "Settings" : view === "account" ? "Account" : "About"}</strong></div><div className="top-status"><span className="status-dot"/>{busy ? "Creating" : preferences.provider === "pollinations" ? "Pollinations Classic" : falStatus === "configured" ? "Agent ready" : falStatus === "not-configured" ? "fal Agent not configured" : falStatus === "checking" ? "Checking fal status…" : <button type="button" onClick={() => void checkFalStatus()}>fal status unavailable · Retry</button>}</div></header>
      <div className="content">
        {view === "workspace" && (messages.length === 0 ? <Welcome onChoose={setPrompt} /> : <div className="conversation">{messages.map((message, index) => <article className={`message ${message.role}`} key={message.id}>
          {message.role === "assistant" && <div className="muse-avatar"><img src="/muse-studio-logo.webp" alt="" onError={event => { event.currentTarget.style.display = "none"; }}/><Sparkles className="assistant-mark" size={16}/></div>}
          <div className="message-body">{message.role === "user" ? <div className="user-text">{message.text}{message.attachment && (() => { const preview = message.attachment.dataUrl ?? attachmentPreviews[message.attachment.id]; return preview ? <button type="button" className="message-attachment" onClick={() => setLightbox(preview)} aria-label="Open attached reference image"><img src={preview} alt="Attached reference"/></button> : <span className="message-attachment-missing">Reference image unavailable</span>; })()}</div> : <>
            {message.status && <div className="activity"><LoaderCircle size={15} className="spin"/><span>{activity(message.status)}</span></div>}
            {message.error && <div className="error-box"><p>{message.error}</p><button onClick={() => { const source = messages.slice(0, index).reverse().find(item => item.role === "user"); void replayMessage(source, message.id); }}>Retry this prompt <ArrowUp size={13}/></button></div>}
            {message.text && <div className="assistant-text">{message.text}</div>}
            {message.pendingInputs?.map(input => <AgentInputCard key={input.id} input={input} selections={answers} textAnswers={answerText} onSelect={(questionId, optionId, multiple) => setAnswers(current => ({ ...current, [questionId]: multiple ? (current[questionId] ?? []).includes(optionId) ? current[questionId].filter(item => item !== optionId) : [...(current[questionId] ?? []), optionId] : [optionId] }))} onText={(questionId, value) => setAnswerText(current => ({ ...current, [questionId]: value }))} onAnswer={(request, answer) => void submitAnswer(message.id, request, request.kind === "approval" && answer.kind === "approval" ? makeApprovalAnswer(answer.decision) : answer)}/>)}
            {message.media?.length ? <div className="media-grid">{message.media.map((file, fileIndex) => <MediaCard key={`${file.url}-${fileIndex}`} file={file} onUnavailable={() => setNotice("This media URL is unavailable. It may have expired or be temporarily offline.")}/>)}</div> : null}
            {message.media?.length ? <div className="result-actions"><span>Created in this conversation</span><button onClick={() => { const original = messages.slice(0, index).reverse().find(item => item.role === "user"); if (original) void replayMessage(original); }}><Sparkles size={14}/> Make another</button></div> : null}
          </>}</div>
          {message.role === "user" && <div className="user-avatar">U</div>}
        </article>)}<div ref={endRef}/></div>)}

        {view === "library" && <MediaLibrary items={media} onOpenConversation={openChat} onNotice={setNotice}/>}
        {view === "settings" && <SettingsView preferences={preferences} setPreference={setPref} chats={chats} mediaCount={media.length} onExport={exportHistory} onClear={() => setConfirmClear(true)} profile={profile}/>}
        {view === "about" && <AboutView/>}
        {view === "account" && <AccountView profile={profile} profileName={profileName} setProfileName={setProfileName} onSave={saveDemoProfile} onSignOut={signOutDemo}/>}

        {notice && <button className="notice" onClick={() => setNotice("")} role="status">{notice}<X size={15}/></button>}
        {view === "workspace" && <div className={`composer-wrap ${messages.length ? "chat-composer" : ""}`}><form className="composer" onSubmit={event => { event.preventDefault(); void send(); }}>
          <textarea ref={composerRef} value={prompt} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder="Describe what you’d like to create…" rows={2} aria-label="Creative prompt"/>
          {attachment && <div className="attachment"><div className="attachment-preview"><img src={attachment.dataUrl} alt={`Reference: ${attachment.name}`}/><button type="button" aria-label="Remove reference image" onClick={() => { setAttachment(null); if (fileRef.current) fileRef.current.value = ""; }}><X size={14}/></button></div><span className="attachment-name" title={attachment.name}>{attachment.name}</span></div>}
          <div className="composer-footer"><div className="composer-tools"><button type="button" className="reference-button" onClick={() => fileRef.current?.click()} title="Add reference image"><ImagePlus size={16}/><span>Reference</span></button><input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => pickImage(event.target.files?.[0])}/><span className="tool-divider"/><label className="provider-select"><span className="provider-spark"><Sparkles size={15}/></span><select aria-label="Generation provider" value={preferences.provider} onChange={event => setPref("provider", event.target.value as Preferences["provider"])}><option value="agent">fal Agent</option><option value="pollinations">Pollinations image · keyless</option></select><ChevronDown size={13}/></label></div><div className="send-side"><span className="send-hint">Enter to send</span><button type="submit" className="send-button" disabled={busy || (!prompt.trim() && !attachment)} aria-label="Send prompt">{busy ? <LoaderCircle size={17} className="spin"/> : <ArrowUp size={19}/>}</button></div></div>
        </form><div className="composer-footnote">{preferences.provider === "pollinations" ? "Image only · one new image per 45 seconds per IP" : falStatus === "not-configured" ? "fal Agent requires an API key before submission. Add FAL_KEY to the server environment." : falStatus === "unavailable" ? "fal status is unavailable. You can still submit; the server will check credentials." : "Shift + Enter for a new line · Your ideas stay on this device"}</div></div>}
        <div className="token-meter" aria-live="polite"><span>Prompt <b>Estimated · {estimateTokens(messages.filter(item => item.role === "user").map(item => item.text).join(" "))} tokens</b></span><span>Response <b>Estimated · {estimateTokens(messages.filter(item => item.role === "assistant").map(item => item.text).join(" "))} tokens</b></span><span>Conversation <b>~{estimateTokens(messages.map(item => item.text).join(" "))}</b></span><span>Session <b>~{sessionTokens}</b></span></div>
      </div>
    </section>

    {confirmClear && <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setConfirmClear(false); }}><section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="clear-title"><div className="dialog-icon"><Trash2 size={19}/></div><h2 id="clear-title">Clear conversation history?</h2><p>This removes {chats.length} locally stored conversation{chats.length === 1 ? "" : "s"} from this browser. Download an export first if you need a copy.</p><div className="dialog-actions"><button onClick={() => setConfirmClear(false)}>Keep history</button><button className="danger-button" onClick={clearHistory}>Clear history</button></div></section></div>}
    {lightbox && <div className="image-lightbox" role="presentation" onClick={() => setLightbox("")}><button aria-label="Close image" onClick={() => setLightbox("")}>×</button><img src={lightbox} alt="Reference image preview"/></div>}
  </main>;
}

function Welcome({ onChoose }: { onChoose: (prompt: string) => void }) {
  return <div className="welcome"><div className="welcome-intro"><div className="eyebrow"><span/>A CREATIVE SPACE, JUST FOR YOU</div><div className="welcome-brand-title">MUSE STUDIO</div><h1>What will you<br/><em>create today?</em></h1><p>Bring your imagination to life.<br/>Create, experiment and refine your ideas.</p></div><div className="sample-heading"><div><span>START WITH A SPARK</span><h2>Ideas to get you moving</h2></div><span className="sample-count">04 STUDIES</span></div><div className="ideas">{samples.map((sample, index) => <button key={sample.title} className="idea-card" onClick={() => onChoose(sample.prompt)}><div className={`idea-art ${sample.art}`}><span className="sample-code">{sample.label}</span><span className="sample-index">0{index + 1}</span><span className="sample-arrow"><ArrowDown size={16}/></span></div><div className="idea-card-copy"><strong>{sample.title}</strong><span>Use this prompt as a starting point</span></div></button>)}</div><div className="welcome-note"><span className="note-line"/><span>Make room for the unexpected.</span><Sparkles size={15}/></div></div>;
}

function MediaCard({ file, onUnavailable }: { file: Media; onUnavailable: () => void }) {
  const [failed, setFailed] = useState(false);
  return <div className="media-card">{file.mimeType.startsWith("video/") ? <video src={file.url} controls playsInline onError={() => { setFailed(true); onUnavailable(); }}/> : <img src={file.url} alt={file.name} onError={() => { setFailed(true); onUnavailable(); }}/ >}{failed && <span className="media-unavailable">Media unavailable</span>}<a href={file.url} download target="_blank" rel="noreferrer" className="download" aria-label={`Download ${file.name}`}><Download size={16}/></a></div>;
}

function MediaLibrary({ items, onOpenConversation, onNotice }: { items: ReturnType<typeof collectLibraryMedia>; onOpenConversation: (id: string) => void; onNotice: (notice: string) => void }) {
  return <section className="page-view library-view"><PageHeading kicker="YOUR COLLECTION" title="Media library" description="Generated media found in your locally saved conversations." badge={`${items.length} ITEMS`}/>{items.length ? <div className="library-grid">{items.map((item, index) => <article className="library-card" key={`${item.conversationId}-${item.url}-${index}`}><div className="library-preview">{item.mimeType.startsWith("video/") ? <video src={item.url} controls playsInline/> : <img src={item.url} alt={item.name} onError={event => { event.currentTarget.style.opacity = "0.25"; onNotice("Some saved media URLs may expire over time."); }}/>}<a href={item.url} download target="_blank" rel="noreferrer" aria-label={`Download ${item.name}`}><Download size={16}/></a></div><div className="library-meta"><strong>{item.name}</strong><time>{new Date(item.createdAt).toLocaleDateString()}</time><button onClick={() => onOpenConversation(item.conversationId)}><MessageSquare size={14}/>{item.conversationTitle}</button></div></article>)}</div> : <div className="empty-state"><div className="empty-icon"><Library size={23}/></div><h2>Your library is ready for its first piece.</h2><p>Images and video artifacts appear here when they’re present in a saved conversation. Assets aren’t copied to cloud storage.</p></div>}</section>;
}

function SettingsView({ preferences, setPreference, chats, mediaCount, onExport, onClear, profile }: { preferences: Preferences; setPreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void; chats: Chat[]; mediaCount: number; onExport: () => void; onClear: () => void; profile: { name: string; email: string; loggedIn: boolean } }) {
  const bytes = countStoredBytes(chats);
  return <section className="page-view settings-view"><PageHeading kicker="MAKE IT YOURS" title="Settings" description="Tune this workspace. Your preferences stay on this device."/><div className="settings-layout"><div className="settings-main">
    <SettingsSection icon={<Sparkles size={17}/>} title="Appearance" description="Set the tone and rhythm of your workspace."><SettingRow title="Theme" description="Choose a warm cream treatment inspired by the original emblem."><select className="settings-select" value={preferences.theme} onChange={event => setPreference("theme", event.target.value as Preferences["theme"])}><option value="cream">Butter cream</option><option value="golden">Golden cream</option></select></SettingRow><SettingRow title="Accent colour" description="Used for focus, active states and primary actions."><div className="accent-options">{(["blue", "teal", "amber"] as const).map(accent => <button key={accent} className={`accent-choice ${preferences.accent === accent ? "selected" : ""}`} onClick={() => setPreference("accent", accent)} aria-label={`${accent} accent`}><span style={{ backgroundColor: accents[accent] }}/>{accent}{preferences.accent === accent && <Check size={14}/>}</button>)}</div></SettingRow><SettingRow title="Layout density" description="Comfortable gives messages more breathing room."><select className="settings-select" value={preferences.density} onChange={event => setPreference("density", event.target.value as Preferences["density"])}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></SettingRow><SettingRow title="Reduce motion" description="Turns off smooth scrolling and interface transitions."><Toggle checked={preferences.reducedMotion} label="Reduce motion" onChange={checked => setPreference("reducedMotion", checked)}/></SettingRow></SettingsSection>
    <SettingsSection icon={<Clapperboard size={17}/>} title="Generation preferences" description="Choose the provider used when you submit a prompt."><SettingRow title="Default provider" description="This choice also appears in the prompt composer."><select className="settings-select provider-settings" value={preferences.provider} onChange={event => setPreference("provider", event.target.value as Preferences["provider"])}><option value="agent">fal Agent</option><option value="pollinations">Pollinations image · keyless</option></select></SettingRow><div className="provider-explainer"><div><strong>fal Agent</strong><p>Conversational image workflow, reference-image input, streamed answers, and media artifacts. Model runs may incur charges. Video artifacts are rendered if returned, but live video generation is unverified.</p></div><div><strong>Pollinations Classic</strong><p>Keyless text-to-image at 768 × 768. One new image per 45 seconds per IP. No video or reference-image editing. Availability and rate limits are controlled by Pollinations. The provider is only called after you select this option.</p></div></div></SettingsSection>
    <SettingsSection icon={<Library size={17}/>} title="Workspace" description="Manage the data stored in this browser."><div className="workspace-stats"><Stat label="Conversations" value={chats.length.toLocaleString()}/><Stat label="Messages" value={chats.reduce((sum, item) => sum + item.messages.length, 0).toLocaleString()}/><Stat label="Media links" value={mediaCount.toLocaleString()}/><Stat label="Approx. conversation size" value={formatBytes(bytes)}/></div><div className="workspace-actions"><button className="secondary-button" onClick={onExport}><Download size={15}/>Export history</button><button className="danger-outline" onClick={onClear} disabled={!chats.length}><Trash2 size={15}/>Clear history</button></div></SettingsSection>
    <SettingsSection icon={<Settings2 size={17}/>} title="Privacy & data" description="A clear view of where your workspace data lives."><ul className="privacy-list"><li>Conversation text and attachment metadata are stored in this browser’s localStorage.</li><li>Reference image bytes are stored separately in this browser’s IndexedDB. Exported history contains attachment metadata, not image bytes.</li><li>fal API credentials remain on the server and are never sent to browser storage.</li><li>Pollinations requests send the prompt to the Classic endpoint only when that provider is selected.</li><li>Use Export history to keep a copy, or Clear history to remove conversations and stored reference images from this browser.</li></ul></SettingsSection>
    <SettingsSection icon={<MessageSquare size={17}/>} title="Account" description="Local profile toggle · demo mode only."><div className="account-summary"><div className="profile-mark">{profile.loggedIn ? profile.name.slice(0,1).toUpperCase() : "↗"}</div><div><strong>{profile.loggedIn ? profile.name : "Logged out"}</strong><p>{profile.loggedIn ? "Demo profile saved on this device" : "No profile currently active"}</p></div><span className="demo-badge">LOCAL UI DEMO</span></div><p className="account-note">The visible profile entry opens a demo sign-in screen. No password is requested or stored, and this does not authenticate an account.</p></SettingsSection>
  </div><aside className="settings-aside"><div className="settings-aside-card"><div className="mini-emblem"><img src="/muse-studio-logo.webp" alt="" onError={event => { event.currentTarget.style.display = "none"; }}/></div><span>YOUR SPACE, YOUR PACE</span><h3>A quieter place<br/>to make things.</h3><p>Settings save automatically on this device.</p><div className="saved-indicator"><span/> Preferences saved locally</div></div></aside></div></section>;
}

function AccountView({ profile, profileName, setProfileName, onSave, onSignOut }: { profile: { name: string; email: string; loggedIn: boolean }; profileName: string; setProfileName: (name: string) => void; onSave: (event: React.FormEvent) => void; onSignOut: () => void }) {
  return <section className="page-view account-view"><PageHeading kicker="YOUR PROFILE" title="Account" description="A local sign-in/profile toggle for previewing the account experience."/><div className="account-panel"><div className="account-banner"><div className="profile-mark">{profile.loggedIn ? profile.name.slice(0,1).toUpperCase() : "M"}</div><div><h2>{profile.loggedIn ? `Welcome, ${profile.name}` : "Welcome to Muse Studio"}</h2><p>{profile.loggedIn ? "You are viewing a local demo profile." : "Sign in to this local demo profile. No password needed."}</p></div><span className="demo-badge">DEMO MODE · NOT AUTHENTICATED</span></div>{profile.loggedIn ? <div className="account-signed-in"><p>Profile name: <strong>{profile.name}</strong></p><button className="primary-action" type="button" onClick={onSignOut}>Sign out of demo</button></div> : <form className="account-form" onSubmit={onSave}><label htmlFor="profile-name">Demo display name<input id="profile-name" value={profileName} minLength={2} maxLength={60} onChange={event => setProfileName(event.target.value)} placeholder="Your name" required/></label><button className="primary-action" type="submit">Continue in demo mode</button></form>}<div className="auth-notice"><strong>This is a local UI demo, not real authentication</strong><p>No password is requested or stored. The display state is saved in this browser only and provides no account security, server identity, or recovery.</p></div></div></section>;
}

function AboutView() {
  return <section className="page-view about-view"><PageHeading kicker="A NOTE FROM THE STUDIO" title="About Muse Studio" description="Your imagination, in motion."/><div className="about-hero"><div className="about-logo"><img src="/muse-studio-logo.webp" alt="Muse Studio camera emblem" onError={event => { event.currentTarget.style.display = "none"; }}/></div><div><span className="eyebrow">MUSE STUDIO · VERSION 1.0.0</span><h2>Ideas deserve a place<br/>to become something.</h2><p>Muse Studio is a conversational creative workspace for prompts, experiments and generated media.</p><a className="github-link" href="https://github.com/Uswafatima111/muse-studio" target="_blank" rel="noreferrer">View the source on GitHub <ArrowUp size={14}/></a></div></div><div className="acknowledgements"><article><span>01 / PROVIDER</span><h3>fal Agent SDK</h3><p>Provides the existing Agent conversation, streamed snapshots, structured clarifications and media artifacts. It remains separate from Pollinations and may run models that incur charges.</p></article><article><span>02 / PROVIDER</span><h3>Pollinations Classic</h3><p>Provides the optional keyless image endpoint. It generates images from text only, with a one-new-image-per-45-seconds-per-IP restriction. It does not generate video.</p></article><article><span>03 / STORAGE</span><h3>Local by design</h3><p>Conversation records stay in browser localStorage. Media URLs can expire; Muse does not claim cloud storage or permanent asset retention.</p></article></div></section>;
}

function PageHeading({ kicker, title, description, badge }: { kicker: string; title: string; description: string; badge?: string }) { return <div className="page-heading"><div><span className="eyebrow">{kicker}</span><h1>{title}</h1><p>{description}</p></div>{badge && <span className="heading-badge">{badge}</span>}</div>; }
function SettingsSection({ icon, title, description, children }: { icon: React.ReactNode; title: string; description: string; children: React.ReactNode }) { return <section className="settings-section"><header><div className="section-icon">{icon}</div><div><h2>{title}</h2><p>{description}</p></div></header><div className="section-content">{children}</div></section>; }
function SettingRow({ title, description, children }: { title: string; description: string; children: React.ReactNode }) { return <div className="setting-row"><div><strong>{title}</strong><p>{description}</p></div><div className="setting-control">{children}</div></div>; }
function Toggle({ checked, label, onChange }: { checked: boolean; label: string; onChange: (value: boolean) => void }) { return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? "checked" : ""}`} onClick={() => onChange(!checked)}><span/></button>; }
function Stat({ label, value }: { label: string; value: string }) { return <div className="stat"><span>{label}</span><strong>{value}</strong></div>; }
function formatBytes(bytes: number) { if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`; return `${(bytes / 1024 / 1024).toFixed(2)} MB`; }
function estimateTokens(text: string) { return text.trim() ? Math.ceil(text.trim().length / 4) : 0; }
function activity(status?: string) { if (status?.startsWith("Generating with")) return status; if (!status || status === "in_progress" || status === "running") return "Working through your idea…"; if (status === "queued" || status === "pending") return "Finding the right way to make it…"; return "Putting the finishing touches on it…"; }
