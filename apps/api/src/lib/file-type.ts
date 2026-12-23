import { ATTACHMENT_ALLOWED_EXTENSIONS } from '@carebridge/shared';

/**
 * Decides what an uploaded file really is from its first bytes ("magic
 * numbers"), never from the browser-supplied Content-Type, which an attacker
 * controls. The extension must be on the allow-list AND agree with the content.
 *
 * Deliberately not allowed: HTML, SVG (can carry script), executables, and
 * anything else that a browser might render or run.
 */
type Kind = { contentType: string };

const ZIP_TYPES: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip',
};

const TEXT_TYPES: Record<string, string> = {
  txt: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
};

function startsWith(buf: Uint8Array, bytes: number[], offset = 0): boolean {
  if (buf.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buf[offset + i] === b);
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function isUtf8Text(buf: Uint8Array): boolean {
  const sample = buf.subarray(0, 64 * 1024);
  if (sample.includes(0)) return false; // NUL bytes => binary
  try {
    // A truncated multi-byte character at the end of the sample is not an error.
    new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: sample.length < buf.length });
    return true;
  } catch {
    return false;
  }
}

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

/** Returns the trusted content type, or null if the file is not an allowed type. */
export function detectFileType(buf: Uint8Array, fileName: string): Kind | null {
  const ext = extensionOf(fileName);
  if (!(ATTACHMENT_ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) return null;

  switch (ext) {
    case 'png':
      return startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? { contentType: 'image/png' } : null;
    case 'jpg':
    case 'jpeg':
      return startsWith(buf, [0xff, 0xd8, 0xff]) ? { contentType: 'image/jpeg' } : null;
    case 'gif':
      return startsWith(buf, ascii('GIF87a')) || startsWith(buf, ascii('GIF89a')) ? { contentType: 'image/gif' } : null;
    case 'webp':
      return startsWith(buf, ascii('RIFF')) && startsWith(buf, ascii('WEBP'), 8) ? { contentType: 'image/webp' } : null;
    case 'pdf':
      return startsWith(buf, ascii('%PDF-')) ? { contentType: 'application/pdf' } : null;
    case 'docx':
    case 'xlsx':
    case 'pptx':
    case 'zip':
      return startsWith(buf, [0x50, 0x4b, 0x03, 0x04]) ? { contentType: ZIP_TYPES[ext]! } : null;
    case 'txt':
    case 'log':
    case 'csv':
      return isUtf8Text(buf) ? { contentType: TEXT_TYPES[ext]! } : null;
    default:
      return null;
  }
}

/**
 * Makes a user-supplied file name safe to store and to echo back in a
 * Content-Disposition header: drops any path, control characters, quotes and
 * backslashes, and limits the length while keeping the extension.
 */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  let name = base
    .replace(/[\u0000-\u001f\u007f"\\<>|:*?]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  if (!name) name = 'file';
  if (name.length > 200) {
    const ext = extensionOf(name);
    const keep = ext ? `.${ext}` : '';
    name = name.slice(0, 200 - keep.length) + keep;
  }
  return name;
}

/** RFC 6266 / 5987 Content-Disposition value with an ASCII fallback and a UTF-8 name. */
export function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/[%;]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
