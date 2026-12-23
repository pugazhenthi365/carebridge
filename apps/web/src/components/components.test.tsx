import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fileSize, initials, relativeTime } from '@/lib/format';
import { errorMessage, ApiError, qs } from '@/lib/api';
import { FileInput } from './file-input';
import { SlaBadge, StatusBadge } from './ticket-badges';

const sla = (over: object = {}) => ({
  firstResponseDueAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
  firstRespondedAt: null,
  resolutionDueAt: new Date(Date.now() + 30 * 3_600_000).toISOString(),
  paused: false,
  firstResponseBreached: false,
  resolutionBreached: false,
  ...over,
});

describe('SLA badge', () => {
  it('shows the next deadline, breaches, pauses and final outcome', () => {
    const { rerender } = render(<SlaBadge sla={sla()} status="OPEN" />);
    expect(screen.getByText(/Reply in 3 hours/)).toBeInTheDocument();
    rerender(<SlaBadge sla={sla({ firstRespondedAt: new Date().toISOString() })} status="IN_PROGRESS" />);
    expect(screen.getByText(/Resolve tomorrow/)).toBeInTheDocument();
    rerender(<SlaBadge sla={sla({ paused: true })} status="PENDING" />);
    expect(screen.getByText('Paused')).toBeInTheDocument();
    rerender(<SlaBadge sla={sla({ firstResponseBreached: true })} status="OPEN" />);
    expect(screen.getByText('Breached')).toBeInTheDocument();
    rerender(<SlaBadge sla={sla({ resolutionBreached: true })} status="RESOLVED" />);
    expect(screen.getByText('Missed')).toBeInTheDocument();
    rerender(<SlaBadge sla={sla()} status="CLOSED" />);
    expect(screen.getByText('Met')).toBeInTheDocument();
  });

  it('labels statuses in words', () => {
    render(<StatusBadge status="ON_HOLD" />);
    expect(screen.getByText('On Hold')).toBeInTheDocument();
  });
});

function Harness() {
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <FileInput files={files} onChange={setFiles} onError={setError} />
      {error && <p role="alert">{error}</p>}
    </>
  );
}

describe('file input', () => {
  it('accepts allowed files, rejects disallowed types and oversize files, and can remove files', async () => {
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness />);
    const input = screen.getByLabelText('Attach files');
    await user.upload(input, new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect(screen.getByRole('list', { name: 'Selected files' })).toHaveTextContent('notes.txt');

    await user.upload(input, new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));
    expect(screen.getByRole('alert')).toHaveTextContent('"logo.svg" is not an allowed file type.');

    const big = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pdf', { type: 'application/pdf' });
    await user.upload(input, big);
    expect(screen.getByRole('alert')).toHaveTextContent('larger than 10 MB');

    await user.click(screen.getByRole('button', { name: 'Remove notes.txt' }));
    expect(screen.queryByRole('list', { name: 'Selected files' })).toBeNull();
  });
});

describe('formatting helpers', () => {
  it('formats sizes, initials, relative times and query strings', () => {
    expect(fileSize(512)).toBe('512 B');
    expect(fileSize(2048)).toBe('2.0 KB');
    expect(fileSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(initials('Asha Admin')).toBe('AA');
    expect(relativeTime(new Date(Date.now() - 2 * 3_600_000).toISOString())).toBe('2 hours ago');
    expect(relativeTime(null)).toBe('—');
    expect(qs({ a: 1, b: '', c: undefined, d: 'x y' })).toBe('?a=1&d=x+y');
  });

  it('turns validation errors into a readable message', () => {
    expect(errorMessage(new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', [{ path: 'subject', message: 'Too short' }]))).toBe('subject: Too short');
    expect(errorMessage(new ApiError(409, 'CONFLICT', 'Already exists'))).toBe('Already exists');
  });
});
