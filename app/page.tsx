"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, Clapperboard, Download, ImagePlus, LoaderCircle, Menu, MessageSquare, MoreHorizontal, Plus, Settings2, Sparkles, Trash2, X } from "lucide-react";
import type { AgentInputRequest } from "@fal-ai/client";
import { AgentInputCard } from "./components/agent-input-card";
import { apiErrorMessage, deleteConversation, makeApprovalAnswer, resetFailedAssistantTurn, retryTurn, stripUploadedImageData } from "./agent-utils";

type Media = { url: string; mimeType: string; name: string };
type Message = { id: string; role: "user" | "assistant"; text: string; media?: Media[]; status?: string; error?: string; pendingInputs?: AgentInputRequest[] };
type Chat = { id: string; title: string; updated: number; messages: Message[]; responseId?: string };
const STORAGE_KEY = "muse-studio.conversations.v1";
const suggestions = [
  { title: "A study in stillness", text: "Create an editorial photograph of a single sculptural olive branch in a hand-thrown ceramic vase, soft morning light, warm limestone backdrop.", kind: "Image", className: "art-still" },
  { title: "After the rain", text: "Generate a cinematic video of a quiet Tokyo street just after rain, neon reflections moving across the pavement, slow camera drift.", kind: "Video", className: "art-rain" },
  { title: "Soft forms, bold color", text: "Make a minimalist still life of three abstract glass forms in cobalt and amber, long shadows, contemporary art direction.", kind: "Image", className: "art-glass" },
];
const id = () => crypto.randomUUID();

function readResponse(raw: unknown): { text: string; media: Media[]; responseId?: string; status?: string; pendingInputs: AgentInputRequest[] } {
  const r = raw as Record<string, any>;
  const media: Media[] = [];
  for (const a of r?.artifacts ?? []) for (const f of a.files ?? []) if (f.url && (f.mime_type?.startsWith("image/") || f.mime_type?.startsWith("video/"))) media.push({ url: f.url, mimeType: f.mime_type, name: f.name ?? (f.mime_type.startsWith("video/") ? "Muse video" : "Muse image") });
  return { text: r?.output_text ?? "", media, responseId: r?.id, status: r?.status, pendingInputs: r?.pending_inputs ?? [] };
}

export default function Home() {
  const [chats, setChats] = useState<Chat[]>([]);
  const [active, setActive] = useState("");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [attachment, setAttachment] = useState<{ dataUrl: string; name: string; type: string } | null>(null);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [answerText, setAnswerText] = useState<Record<string, string>>({});
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const chat = chats.find(c => c.id === active);
  const messages = chat?.messages ?? [];

  useEffect(() => {
    try { const saved = localStorage.getItem(STORAGE_KEY); if (saved) { const parsed = JSON.parse(saved) as Chat[]; setChats(parsed); } } catch { /* Ignore corrupt local history. */ }
    setReady(true);
  }, []);
  useEffect(() => { if (ready) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(stripUploadedImageData(chats))); } catch { setNotice("Browser storage is full. Older or larger conversations may not be saved."); } } }, [chats, ready]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages.length, messages.at(-1)?.text, busy]);

  function newChat() { setActive(""); setPrompt(""); setAttachment(null); }
  function updateChat(chatId: string, update: (old: Chat) => Chat) { setChats(current => current.map(c => c.id === chatId ? update(c) : c)); }
  async function send(text = prompt, retryAssistantId?: string) {
    const value = text.trim(); if ((!value && !attachment) || busy) return;
    const existing = chats.find(c => c.id === active);
    const chatId = existing?.id ?? id();
    const userMessage: Message = { id: id(), role: "user", text: value || "Use this image as a reference." };
    const retryMessage = retryAssistantId ? existing?.messages.find(message => message.id === retryAssistantId) : undefined;
    const assistantMessage: Message = retryMessage ?? { id: id(), role: "assistant", text: "", status: "Waking up the muse…" };
    const updatedMessages = existing ? retryMessage
      ? resetFailedAssistantTurn(existing.messages, retryMessage.id)
      : [...existing.messages, userMessage, assistantMessage]
      : [userMessage, assistantMessage];
    const next: Chat = existing ? { ...existing, updated: Date.now(), title: existing.title === "New conversation" ? value.slice(0, 42) || "Image study" : existing.title, messages: updatedMessages } : { id: chatId, title: value.slice(0, 42) || "Image study", updated: Date.now(), messages: updatedMessages };
    setChats(current => existing ? current.map(c => c.id === chatId ? next : c) : [next, ...current]);
    setActive(chatId); setPrompt(""); const image = attachment; setAttachment(null); setBusy(true); setNotice("");
    try {
      const response = await fetch("/api/agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: value || "Describe and creatively use this image.", previousResponseId: existing?.responseId, image }) });
      if (!response.ok) throw new Error(await apiErrorMessage(response, "Could not reach the creative agent."));
      if (!response.body) throw new Error("Streaming is not available in this browser.");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let latest: ReturnType<typeof readResponse> | null = null;
      while (true) {
        const { value: chunk, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(chunk, { stream: true }); const events = buffer.split("\n\n"); buffer = events.pop() ?? "";
        for (const event of events) {
          const line = event.split("\n").find(l => l.startsWith("data: ")); if (!line) continue;
          const data = JSON.parse(line.slice(6));
          if (data.type === "error") throw new Error(data.error);
          if (data.type === "snapshot") {
            latest = readResponse(data.response);
            updateChat(chatId, c => ({ ...c, responseId: latest?.responseId ?? c.responseId, messages: c.messages.map(m => m.id === assistantMessage.id ? { ...m, text: latest?.text ?? "", media: latest?.media, pendingInputs: latest?.pendingInputs, status: latest?.pendingInputs.length ? undefined : latest?.status === "completed" ? undefined : activity(latest?.status) } : m) }));
          }
        }
      }
      if (latest) updateChat(chatId, c => ({ ...c, responseId: latest?.responseId ?? c.responseId, messages: c.messages.map(m => m.id === assistantMessage.id ? { ...m, text: latest?.text || (latest?.media.length ? "Made for you." : latest?.pendingInputs.length ? "I need a little more direction." : "The agent finished this turn without a text response."), media: latest?.media, pendingInputs: latest?.pendingInputs, status: latest?.pendingInputs.length ? undefined : undefined } : m) }));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Something went wrong.";
      updateChat(chatId, c => ({ ...c, messages: c.messages.map(m => m.id === assistantMessage.id ? { ...m, text: "", status: undefined, error: message } : m) }));
      setNotice("Something interrupted that generation. You can retry with the same prompt.");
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
          const line = event.split("\n").find(l => l.startsWith("data: ")); if (!line) continue;
          const data = JSON.parse(line.slice(6)); if (data.type === "error") throw new Error(data.error);
          if (data.type === "snapshot") { latest = readResponse(data.response); updateChat(chat.id, c => ({ ...c, messages: c.messages.map(m => m.id === messageId ? { ...m, text: latest?.text ?? "", media: latest?.media, pendingInputs: latest?.pendingInputs, status: latest?.pendingInputs.length ? undefined : latest?.status === "completed" ? undefined : activity(latest?.status) } : m) })); }
        }
      }
      if (latest) updateChat(chat.id, c => ({ ...c, messages: c.messages.map(m => m.id === messageId ? { ...m, text: latest?.text || (latest?.pendingInputs.length ? "I need a little more direction." : latest?.media.length ? "Made for you." : "The agent finished this turn without a text response."), media: latest?.media, pendingInputs: latest?.pendingInputs, status: undefined } : m) }));
    } catch (error) { const message = error instanceof Error ? error.message : "Something went wrong."; updateChat(chat.id, c => ({ ...c, messages: c.messages.map(m => m.id === messageId ? { ...m, error: message } : m) })); }
    finally { setBusy(false); }
  }
  function pickImage(file?: File) {
    if (!file) return; if (!file.type.startsWith("image/")) { setNotice("Please choose an image file."); return; }
    if (file.size > 8 * 1024 * 1024) { setNotice("Please choose an image under 8 MB."); return; }
    const reader = new FileReader(); reader.onload = () => setAttachment({ dataUrl: String(reader.result), name: file.name, type: file.type }); reader.readAsDataURL(file);
  }

  return <main className="shell">
    <aside className={`sidebar ${collapsed ? "is-collapsed" : ""}`}>
      <div className="brand"><div className="brand-mark"><Sparkles size={17} strokeWidth={1.6} /></div>{!collapsed && <><span className="brand-name">muse<span>.</span></span><span className="brand-label">STUDIO</span></>}</div>
      <button className="new-chat" onClick={newChat} title="New conversation"><Plus size={16} />{!collapsed && <span>New conversation</span>} {!collapsed && <kbd>⌘ K</kbd>}</button>
      {!collapsed && <div className="side-label">YOUR CANVAS <MoreHorizontal size={15} /></div>}
      <nav className="chat-list">{chats.slice().sort((a,b) => b.updated-a.updated).map(c => <div key={c.id} className={`chat-row ${active === c.id ? "selected" : ""}`}><button onClick={() => setActive(c.id)} className={`chat-link ${active === c.id ? "selected" : ""}`} title={c.title}><MessageSquare size={15} />{!collapsed && <span>{c.title}</span>}</button>{!collapsed && <button className="delete-chat" title="Delete conversation" aria-label={`Delete ${c.title}`} onClick={() => { setChats(current => deleteConversation(current, c.id)); if (active === c.id) setActive(""); }}><Trash2 size={13}/></button>}</div>)}</nav>
      <div className="sidebar-bottom"><button className="side-action" onClick={() => setNotice("Settings are coming in a future version.")}><Settings2 size={16}/>{!collapsed && <span>Preferences</span>}</button><div className="profile"><div className="avatar">M</div>{!collapsed && <div><strong>Muse Creator</strong><small>Personal workspace</small></div>}</div></div>
      <button className="collapse" onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}><ChevronLeft size={15} className={collapsed ? "flip" : ""}/>{!collapsed && "Collapse"}</button>
    </aside>
    <section className="workspace">
      <header className="topbar"><button className="mobile-menu" onClick={() => setCollapsed(!collapsed)}><Menu size={18}/></button><div className="crumb"><span>Workspace</span><span className="slash">/</span><strong>{chat?.title ?? "Untitled canvas"}</strong><ChevronDown size={14}/></div><div className="top-status"><span className="online-dot"/> Agent ready</div></header>
      <div className={`content ${messages.length ? "has-chat" : ""}`}>
        {messages.length === 0 ? <div className="welcome"><div className="welcome-kicker"><span className="kicker-line"/>A CREATIVE SPACE, JUST FOR YOU<span className="kicker-line"/></div><div className="hero-symbol"><span className="hero-orbit orbit-one"/><span className="hero-orbit orbit-two"/><Sparkles size={26} strokeWidth={1.1}/></div><h1>What will you<br/><em>create today?</em></h1><p className="intro">A thought, a feeling, a half-formed idea.<br/>Bring it here. Let’s see where it goes.</p>
          <div className="prompt-hint">A LITTLE INSPIRATION <span>✳</span></div><div className="ideas">{suggestions.map(s => <button key={s.title} className="idea-card" onClick={() => send(s.text)}><div className={`idea-art ${s.className}`}><div className="art-shape"/><div className="idea-kind">{s.kind === "Video" ? <Clapperboard size={11}/> : <ImagePlus size={11}/>} {s.kind}</div><ArrowDown className="idea-arrow" size={15}/></div><div className="idea-title">{s.title}</div><div className="idea-caption">{s.kind === "Video" ? "A scene in motion" : "An image to imagine"}</div></button>)}</div>
        </div> : <div className="conversation">{messages.map((m, messageIndex) => <article className={`message ${m.role}`} key={m.id}>{m.role === "assistant" && <div className="muse-avatar"><Sparkles size={15}/></div>}<div className="message-body">{m.role === "user" ? <div className="user-text">{m.text}</div> : <>{m.status && <div className="activity"><LoaderCircle size={14} className="spin"/><span>{activity(m.status)}</span></div>}{m.error && <div className="error-box"><p>{m.error}</p><button onClick={() => void retryTurn(messages, messageIndex, text => send(text, m.id))}>Retry this prompt <ArrowUp size={13}/></button></div>}{m.text && <div className="assistant-text">{m.text}</div>}{m.pendingInputs?.map(input => <AgentInputCard key={input.id} input={input} selections={answers} textAnswers={answerText} onSelect={(questionId, optionId, multiple) => setAnswers(current => ({ ...current, [questionId]: multiple ? (current[questionId] ?? []).includes(optionId) ? current[questionId].filter(id => id !== optionId) : [...(current[questionId] ?? []), optionId] : [optionId] }))} onText={(questionId, value) => setAnswerText(current => ({ ...current, [questionId]: value }))} onAnswer={(request, answer) => void submitAnswer(m.id, request, request.kind === "approval" && answer.kind === "approval" ? makeApprovalAnswer(answer.decision) : answer)}/>)}{m.media?.length ? <div className="media-grid">{m.media.map((f,i) => <div className="media-card" key={`${f.url}-${i}`}>{f.mimeType.startsWith("video/") ? <video src={f.url} controls playsInline/> : <img src={f.url} alt={f.name}/>}<a href={f.url} download target="_blank" rel="noreferrer" className="download" aria-label="Download media"><Download size={15}/></a></div>)}</div> : null}</>}</div>{m.role === "user" && <div className="user-avatar">Y</div>}</article>)}<div ref={endRef}/></div>}
        {notice && <div className="notice" onClick={() => setNotice("")}>{notice}<X size={14}/></div>}
        <div className={`composer-wrap ${messages.length ? "chat-composer" : ""}`}><form className="composer" onSubmit={e => { e.preventDefault(); void send(); }}><textarea value={prompt} onChange={e => setPrompt(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} placeholder="Describe what’s on your mind…" rows={2}/>{attachment && <div className="attachment"><img src={attachment.dataUrl} alt=""/><span>{attachment.name}</span><button type="button" onClick={() => setAttachment(null)}><X size={13}/></button></div>}<div className="composer-footer"><div className="composer-tools"><button type="button" className="tool-button" onClick={() => fileRef.current?.click()} title="Add reference image"><ImagePlus size={16}/><span>Reference</span></button><input ref={fileRef} type="file" accept="image/*" hidden onChange={e => pickImage(e.target.files?.[0])}/><span className="tool-divider"/><button type="button" className="mode-button" title="The agent chooses the right medium"><Sparkles size={14}/> Agent mode <ChevronDown size={12}/></button></div><div className="send-side"><span className="send-hint">↵ to send</span><button type="submit" className="send-button" disabled={busy || (!prompt.trim() && !attachment)} aria-label="Send prompt">{busy ? <LoaderCircle size={16} className="spin"/> : <ArrowUp size={17}/>}</button></div></div></form><div className="composer-footnote">Muse can make mistakes. Your ideas remain yours.</div></div>
      </div>
    </section>
  </main>;
}
function activity(status?: string) { if (!status || status === "in_progress" || status === "running") return "Working through your idea…"; if (status === "queued" || status === "pending") return "Finding the right way to make it…"; return "Putting the finishing touches on it…"; }
