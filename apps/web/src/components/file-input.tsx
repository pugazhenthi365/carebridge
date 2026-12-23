import { ATTACHMENT_ALLOWED_EXTENSIONS, ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_FILES } from '@carebridge/shared';
import { Paperclip, X } from 'lucide-react';
import { useId, useRef } from 'react';
import { fileSize } from '@/lib/format';

const ACCEPT = ATTACHMENT_ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',');

/**
 * Attachment picker with client-side checks that mirror the API limits.
 * The server still validates everything (content sniffing included).
 */
export function FileInput({ files, onChange, onError }: { files: File[]; onChange: (f: File[]) => void; onError: (msg: string | null) => void }) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const add = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    if (next.length > ATTACHMENT_MAX_FILES) return onError(`You can attach up to ${ATTACHMENT_MAX_FILES} files.`);
    const big = next.find((f) => f.size > ATTACHMENT_MAX_BYTES);
    if (big) return onError(`"${big.name}" is larger than 10 MB.`);
    const ext = next.find((f) => !(ATTACHMENT_ALLOWED_EXTENSIONS as readonly string[]).includes(f.name.split('.').pop()?.toLowerCase() ?? ''));
    if (ext) return onError(`"${ext.name}" is not an allowed file type.`);
    onError(null);
    onChange(next);
    if (ref.current) ref.current.value = '';
  };
  return (
    <div className="grid gap-2">
      <div>
        <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm hover:bg-accent focus-within:ring-[3px] focus-within:ring-ring/50">
          <Paperclip className="size-4" aria-hidden /> Attach files
          <input id={id} ref={ref} type="file" multiple accept={ACCEPT} className="sr-only" onChange={(e) => add(e.target.files)} />
        </label>
        <span className="ml-2 text-xs text-muted-foreground">Up to {ATTACHMENT_MAX_FILES} files, 10 MB each (images, PDF, text, Office, zip)</span>
      </div>
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Selected files">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-md border bg-muted/50 px-2 py-1 text-xs">
              {f.name} <span className="text-muted-foreground">({fileSize(f.size)})</span>
              <button type="button" className="ml-1 rounded p-0.5 hover:bg-accent" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}>
                <X className="size-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
