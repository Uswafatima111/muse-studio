import { stripUploadedImageData } from "./agent-utils";
import type { WorkspaceChat, WorkspaceMessage } from "./workspace-utils";

const DATABASE_NAME = "muse-studio-attachments";
const DATABASE_VERSION = 1;
const STORE_NAME = "attachments";

export interface AttachmentBlobStore {
  get(id: string): Promise<Blob | null>;
  put(id: string, blob: Blob): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface TextStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createIndexedDbAttachmentStore(factory: IDBFactory | undefined = globalThis.indexedDB): AttachmentBlobStore {
  let database: Promise<IDBDatabase> | undefined;
  const openDatabase = () => {
    if (!factory) return Promise.reject(new Error("IndexedDB is unavailable in this browser."));
    database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Could not open attachment storage."));
      request.onblocked = () => reject(new Error("Attachment storage is blocked by another tab."));
    }).catch(error => {
      database = undefined;
      throw error;
    });
    return database!;
  };

  return {
    async get(id) {
      const db = await openDatabase();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readonly");
        const request = transaction.objectStore(STORE_NAME).get(id);
        request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : null);
        request.onerror = () => reject(request.error ?? new Error("Could not read the saved attachment."));
        transaction.onabort = () => reject(transaction.error ?? new Error("Could not read the saved attachment."));
      });
    },
    async put(id, blob) {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).put(blob, id);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the attachment."));
        transaction.onabort = () => reject(transaction.error ?? new Error("Could not save the attachment."));
      });
    },
    async delete(id) {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, "readwrite");
        transaction.objectStore(STORE_NAME).delete(id);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? new Error("Could not remove the attachment."));
        transaction.onabort = () => reject(transaction.error ?? new Error("Could not remove the attachment."));
      });
    },
  };
}

function dataUrlToBlob(dataUrl: string) {
  const match = dataUrl.match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/);
  if (!match) throw new Error("The saved reference image is invalid.");
  const mimeType = match[1] || "application/octet-stream";
  const content = match[3];
  if (match[2]) {
    const decoded = atob(content);
    const bytes = Uint8Array.from(decoded, character => character.charCodeAt(0));
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(content)], { type: mimeType });
}

export async function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the saved reference image."));
    reader.readAsDataURL(blob);
  });
}

function mapAttachments(chats: WorkspaceChat[], transform: (message: WorkspaceMessage) => WorkspaceMessage) {
  return chats.map(chat => ({ ...chat, messages: chat.messages.map(transform) }));
}

export async function persistWorkspaceChats(
  chats: WorkspaceChat[],
  key: string,
  textStorage: TextStorage,
  blobStore: AttachmentBlobStore,
) {
  try {
    const migrated = mapAttachments(chats, message => {
      if (!message.attachment) return message;
      return { ...message, attachment: { ...message.attachment, id: message.attachment.id || crypto.randomUUID() } };
    });
    for (const chat of migrated) for (const message of chat.messages) {
      const attachment = message.attachment;
      if (attachment?.dataUrl && !(await blobStore.get(attachment.id))) await blobStore.put(attachment.id, dataUrlToBlob(attachment.dataUrl));
    }
    textStorage.setItem(key, JSON.stringify(stripUploadedImageData(migrated)));
    return { saved: true } as const;
  } catch (error) {
    return { saved: false, error } as const;
  }
}

export async function loadWorkspaceChats(
  key: string,
  textStorage: TextStorage,
  blobStore: AttachmentBlobStore,
) {
  const stored = textStorage.getItem(key);
  if (!stored) return { chats: [] as WorkspaceChat[], migrated: false, canPersist: true, error: null };
  let chats: WorkspaceChat[];
  try {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) throw new Error("Saved conversations are not a list.");
    chats = parsed as WorkspaceChat[];
  } catch (error) {
    return { chats: [] as WorkspaceChat[], migrated: false, canPersist: false, error };
  }

  let migrated = false;
  try {
    const upgraded = mapAttachments(chats, message => {
      if (!message.attachment) return message;
      return { ...message, attachment: { ...message.attachment, id: message.attachment.id || crypto.randomUUID() } };
    });
    for (const chat of upgraded) for (const message of chat.messages) {
      const attachment = message.attachment;
      if (attachment?.dataUrl && !(await blobStore.get(attachment.id))) await blobStore.put(attachment.id, dataUrlToBlob(attachment.dataUrl));
    }
    if (upgraded.some(chat => chat.messages.some(message => Boolean(message.attachment?.dataUrl || message.attachment?.id)))) {
      textStorage.setItem(key, JSON.stringify(stripUploadedImageData(upgraded)));
    }
    chats = upgraded;
    migrated = true;
  } catch (error) {
    // Keep the original localStorage value intact if any legacy attachment could not be moved.
    return { chats, migrated: false, canPersist: true, error };
  }
  return { chats, migrated, canPersist: true, error: null };
}

export async function resolveAttachmentDataUrl(
  attachment: NonNullable<WorkspaceMessage["attachment"]>,
  blobStore: AttachmentBlobStore,
) {
  if (attachment.dataUrl) return attachment.dataUrl;
  const blob = await blobStore.get(attachment.id);
  return blob ? blobToDataUrl(blob) : null;
}

export async function deleteWorkspaceAttachments(chats: WorkspaceChat[], blobStore: AttachmentBlobStore) {
  const ids = new Set(chats.flatMap(chat => chat.messages.flatMap(message => message.attachment?.id ? [message.attachment.id] : [])));
  const results = await Promise.allSettled([...ids].map(id => blobStore.delete(id)));
  return results.every(result => result.status === "fulfilled");
}
