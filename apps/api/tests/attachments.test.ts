import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { contentDisposition, detectFileType, sanitizeFileName } from '../src/lib/file-type';
import { addMember, createHarness, createOrg, resetDatabase, type TestHarness } from './helpers';

let h: TestHarness;
beforeAll(() => {
  h = createHarness();
});
beforeEach(async () => {
  await resetDatabase(h.ctx);
});
afterAll(async () => {
  await h.ctx.prisma.$disconnect();
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-png-body')]);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const TXT = Buffer.from('Error log line 1\nError log line 2 – ünïcode\n');

async function setup() {
  const { agent: admin, org } = await createOrg(h, 'admin@acme.io', 'Acme');
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  const alice = await addMember(h, org.id, 'alice@client.com', 'CUSTOMER');
  const bob = await addMember(h, org.id, 'bob@client.com', 'CUSTOMER');
  const base = `/api/orgs/${org.id}/tickets`;
  return { admin, org, agent, alice, bob, base };
}

describe('file type detection (unit)', () => {
  it('trusts content, not the extension alone', () => {
    expect(detectFileType(PNG, 'shot.png')).toEqual({ contentType: 'image/png' });
    expect(detectFileType(Buffer.from('<html><script>alert(1)</script>'), 'shot.png')).toBeNull();
    expect(detectFileType(PDF, 'invoice.pdf')).toEqual({ contentType: 'application/pdf' });
    expect(detectFileType(TXT, 'app.log')).toEqual({ contentType: 'text/plain; charset=utf-8' });
    expect(detectFileType(Buffer.from([0x4d, 0x5a, 0x00, 0x01]), 'notes.txt')).toBeNull(); // binary disguised as text
  });

  it('refuses dangerous types even with matching content', () => {
    expect(detectFileType(Buffer.from('<svg onload="alert(1)"/>'), 'logo.svg')).toBeNull();
    expect(detectFileType(Buffer.from('<html></html>'), 'page.html')).toBeNull();
    expect(detectFileType(Buffer.from([0x4d, 0x5a]), 'setup.exe')).toBeNull();
    expect(detectFileType(PNG, 'noextension')).toBeNull();
  });

  it('sanitizes file names and encodes Content-Disposition safely', () => {
    expect(sanitizeFileName('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(sanitizeFileName('C:\\Users\\x\\report "final".pdf')).toBe('report final.pdf');
    expect(sanitizeFileName('...hidden.txt')).toBe('hidden.txt');
    expect(sanitizeFileName('a\r\nSet-Cookie: x.txt')).toBe('aSet-Cookie x.txt');
    expect(sanitizeFileName(`${'x'.repeat(300)}.pdf`)).toMatch(/^x+\.pdf$/);
    expect(sanitizeFileName(`${'x'.repeat(300)}.pdf`)).toHaveLength(200);
    expect(contentDisposition('résumé 1.pdf')).toBe(`attachment; filename="r_sum_ 1.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%201.pdf`);
  });
});

describe('uploading and downloading', () => {
  it('a customer attaches files when opening a ticket; staff and the owner can download them intact', async () => {
    const s = await setup();
    const res = await s.alice.agent
      .post(s.base)
      .field('subject', 'App crashes on export')
      .field('body', 'Screenshot and log attached')
      .attach('files', PNG, 'screenshot.png')
      .attach('files', TXT, 'crash.log')
      .expect(201);
    const t = res.body.ticket;
    const files = t.messages[0].attachments;
    expect(files.map((f: { fileName: string; contentType: string; sizeBytes: number }) => [f.fileName, f.contentType, f.sizeBytes])).toEqual([
      ['screenshot.png', 'image/png', PNG.length],
      ['crash.log', 'text/plain; charset=utf-8', TXT.length],
    ]);

    for (const who of [s.alice.agent, s.agent.agent]) {
      const dl = await who.get(`${s.base}/${t.id}/attachments/${files[0].id}`).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(Buffer.compare(dl.body as Buffer, PNG)).toBe(0);
      expect(dl.headers['content-type']).toBe('image/png');
      expect(dl.headers['content-disposition']).toBe('attachment; filename="screenshot.png"; filename*=UTF-8\'\'screenshot.png');
      expect(dl.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
      expect(dl.headers['x-content-type-options']).toBe('nosniff');
      expect(dl.headers['cache-control']).toBe('private, no-store');
    }
    const row = await h.ctx.prisma.ticketAttachment.findFirstOrThrow({ where: { fileName: 'screenshot.png' } });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(row.storageKey.startsWith(`${s.org.id}/${t.id}/`)).toBe(true);
  });

  it('staff attach files to replies and to internal notes', async () => {
    const s = await setup();
    const t = (await s.alice.agent.post(s.base).send({ subject: 'Need invoice', body: 'please' }).expect(201)).body.ticket;
    const reply = await s.agent.agent.post(`${s.base}/${t.id}/messages`).field('body', 'Invoice attached').attach('files', PDF, 'invoice.pdf').expect(201);
    expect(reply.body.message.attachments[0]).toMatchObject({ fileName: 'invoice.pdf', contentType: 'application/pdf' });
    const note = await s.agent.agent
      .post(`${s.base}/${t.id}/messages`)
      .field('type', 'INTERNAL_NOTE')
      .field('body', 'Internal screenshot')
      .attach('files', PNG, 'internal.png')
      .expect(201);
    expect(note.body.message).toMatchObject({ type: 'INTERNAL_NOTE' });
  });

  it('keeps UTF-8 file names', async () => {
    const s = await setup();
    const res = await s.alice.agent.post(s.base).field('subject', 'Unicode').field('body', 'x').attach('files', TXT, 'журнал ошибок.txt').expect(201);
    expect(res.body.ticket.messages[0].attachments[0].fileName).toBe('журнал ошибок.txt');
  });
});

describe('attachment access control', () => {
  async function ticketWithFiles() {
    const s = await setup();
    const t = (await s.alice.agent.post(s.base).field('subject', 'Billing').field('body', 'x').attach('files', PDF, 'statement.pdf').expect(201)).body.ticket;
    const publicFile = t.messages[0].attachments[0];
    const note = await s.agent.agent
      .post(`${s.base}/${t.id}/messages`)
      .field('type', 'INTERNAL_NOTE')
      .field('body', 'risk review')
      .attach('files', PNG, 'risk-review.png')
      .expect(201);
    const internalFile = note.body.message.attachments[0];
    return { ...s, t, publicFile, internalFile };
  }

  it('files on internal notes cannot be downloaded or seen by the customer, even with the id', async () => {
    const s = await ticketWithFiles();
    const res = await s.alice.agent.get(`${s.base}/${s.t.id}/attachments/${s.internalFile.id}`).expect(404);
    expect(res.body.error.code).toBe('ATTACHMENT_NOT_FOUND');
    const detail = await s.alice.agent.get(`${s.base}/${s.t.id}`).expect(200);
    expect(detail.text).not.toContain('risk-review.png');
    expect(detail.text).not.toContain(s.internalFile.id);
    await s.agent.agent.get(`${s.base}/${s.t.id}/attachments/${s.internalFile.id}`).expect(200);
  });

  it('other customers, other organizations and mismatched ticket ids get 404', async () => {
    const s = await ticketWithFiles();
    await s.bob.agent.get(`${s.base}/${s.t.id}/attachments/${s.publicFile.id}`).expect(404);

    // An attachment id paired with a different ticket the caller CAN see.
    const bobTicket = (await s.bob.agent.post(s.base).send({ subject: 'Bob', body: 'x' }).expect(201)).body.ticket;
    await s.bob.agent.get(`${s.base}/${bobTicket.id}/attachments/${s.publicFile.id}`).expect(404);

    const other = await createOrg(h, 'other@x.io', 'Other');
    await other.agent.get(`/api/orgs/${other.org.id}/tickets/${s.t.id}/attachments/${s.publicFile.id}`).expect(404);
    await request(h.app).get(`${s.base}/${s.t.id}/attachments/${s.publicFile.id}`).expect(401);
  });
});

describe('upload validation', () => {
  it('rejects disallowed or disguised files with 415 and saves nothing (all-or-nothing)', async () => {
    const s = await setup();
    const res = await s.alice.agent
      .post(s.base)
      .field('subject', 'Mixed files')
      .field('body', 'x')
      .attach('files', PNG, 'ok.png')
      .attach('files', Buffer.from('<script>alert(1)</script>'), 'evil.png')
      .expect(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    expect(await h.ctx.prisma.ticket.count()).toBe(0);
    expect(await h.ctx.prisma.attachmentBlob.count()).toBe(0);

    for (const [buf, name] of [
      [Buffer.from('<svg/>'), 'x.svg'],
      [Buffer.from('<html/>'), 'x.html'],
      [Buffer.from('MZ'), 'x.exe'],
    ] as const) {
      await s.alice.agent.post(s.base).field('subject', 'Bad file').field('body', 'x').attach('files', buf, name).expect(415);
    }
  });

  it('enforces size, count and empty-file limits', async () => {
    const s = await setup();
    const t = (await s.alice.agent.post(s.base).send({ subject: 'Limits', body: 'x' }).expect(201)).body.ticket;
    const url = `${s.base}/${t.id}/messages`;

    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
    expect((await s.alice.agent.post(url).field('body', 'big').attach('files', big, 'big.pdf').expect(413)).body.error.code).toBe('FILE_TOO_LARGE');

    let many = s.alice.agent.post(url).field('body', 'many');
    for (let i = 0; i < 6; i++) many = many.attach('files', TXT, `f${i}.txt`);
    expect([400]).toContain((await many).status);

    expect((await s.alice.agent.post(url).field('body', 'empty').attach('files', Buffer.alloc(0), 'empty.txt').expect(400)).body.error.code).toBe('EMPTY_FILE');
    await s.alice.agent.post(url).field('body', 'wrong field').attach('document', TXT, 'a.txt').expect(400);
    expect(await h.ctx.prisma.ticketMessage.count()).toBe(1); // only the original message
  });

  it('multipart uploads from a foreign origin are rejected (CSRF)', async () => {
    const s = await setup();
    const t = (await s.alice.agent.post(s.base).send({ subject: 'CSRF', body: 'x' }).expect(201)).body.ticket;
    const res = await s.alice.agent
      .post(`${s.base}/${t.id}/messages`)
      .set('Origin', 'https://evil.example')
      .field('body', 'forged')
      .attach('files', TXT, 'a.txt')
      .expect(403);
    expect(res.body.error.code).toBe('BAD_ORIGIN');
  });
});
