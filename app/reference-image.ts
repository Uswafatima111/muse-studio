export const MAX_REFERENCE_DATA_URL_BYTES = Math.floor(2.5 * 1024 * 1024);
export const SUPPORTED_REFERENCE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export class ReferenceImageProcessingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReferenceImageProcessingError";
  }
}

function estimatedDataUrlSize(blob: Blob) {
  const prefix = `data:${blob.type || "application/octet-stream"};base64,`;
  return prefix.length + Math.ceil(blob.size / 3) * 4;
}

function canvasBlob(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new ReferenceImageProcessingError("The browser could not encode this reference image."));
    }, "image/webp", quality);
  });
}

async function compressReferenceBlob(original: Blob) {
  if (!SUPPORTED_REFERENCE_IMAGE_TYPES.has(original.type.toLowerCase())) {
    throw new ReferenceImageProcessingError("Reference images must be PNG, JPEG, or WebP. Choose a supported image file.");
  }
  if (typeof createImageBitmap !== "function") {
    throw new ReferenceImageProcessingError("This browser cannot process reference images. Try a current browser or choose another image.");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(original);
  } catch {
    throw new ReferenceImageProcessingError("This image could not be decoded. Choose a valid PNG, JPEG, or WebP file.");
  }

  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new ReferenceImageProcessingError("The browser could not create an image processor.");

    const longestSide = Math.max(bitmap.width, bitmap.height);
    let scale = Math.min(1, 2048 / longestSide);
    const qualities = [0.86, 0.76, 0.66, 0.56, 0.46, 0.36];

    while (true) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      for (const quality of qualities) {
        let compressed: Blob;
        try {
          compressed = await canvasBlob(canvas, quality);
        } catch (error) {
          if (error instanceof ReferenceImageProcessingError) throw error;
          throw new ReferenceImageProcessingError("The browser could not compress this reference image.");
        }
        if (estimatedDataUrlSize(compressed) <= MAX_REFERENCE_DATA_URL_BYTES) return compressed;
      }

      if (Math.max(canvas.width, canvas.height) <= 256) break;
      scale *= 0.75;
      if (Math.max(bitmap.width, bitmap.height) * scale < 256) scale = Math.min(scale, 256 / longestSide);
    }
    throw new ReferenceImageProcessingError("This image could not be reduced below 2.5 MB. Choose a smaller image and try again.");
  } finally {
    bitmap.close();
  }
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new ReferenceImageProcessingError("The compressed reference image could not be read."));
    reader.readAsDataURL(blob);
  });
}

export async function prepareReferenceImage(
  original: Blob,
  compress: (blob: Blob) => Promise<Blob> = compressReferenceBlob,
  encode: (blob: Blob) => Promise<string> = blobToDataUrl,
) {
  if (!SUPPORTED_REFERENCE_IMAGE_TYPES.has(original.type.toLowerCase())) {
    throw new ReferenceImageProcessingError("Reference images must be PNG, JPEG, or WebP. Choose a supported image file.");
  }
  let compressed: Blob;
  try {
    compressed = await compress(original);
    const dataUrl = await encode(compressed);
    if (new TextEncoder().encode(dataUrl).byteLength > MAX_REFERENCE_DATA_URL_BYTES) {
      throw new ReferenceImageProcessingError("This image could not be reduced below 2.5 MB. Choose a smaller image and try again.");
    }
    return { dataUrl, type: compressed.type || "image/webp" };
  } catch (error) {
    if (error instanceof ReferenceImageProcessingError) throw error;
    throw new ReferenceImageProcessingError("This reference image could not be compressed. Choose another image and try again.");
  }
}

export function dataUrlToBlob(dataUrl: string) {
  const match = dataUrl.match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/);
  if (!match) throw new ReferenceImageProcessingError("The saved reference image is invalid.");
  const mimeType = match[1] || "application/octet-stream";
  const content = match[3];
  if (match[2]) {
    const decoded = atob(content);
    const bytes = Uint8Array.from(decoded, character => character.charCodeAt(0));
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(content)], { type: mimeType });
}
