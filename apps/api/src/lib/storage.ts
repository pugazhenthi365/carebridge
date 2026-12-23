import type { Prisma, PrismaClient } from '../generated/prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Where attachment bytes live. Ticket code only talks to this interface, so the
 * backend can change (e.g. to S3-compatible object storage) without touching
 * ticket logic or the attachments table.
 *
 * `db` is passed in so the default backend can write inside the same database
 * transaction as the ticket, message and metadata rows: either everything is
 * saved or nothing is.
 */
export interface AttachmentStorage {
  put(db: Db, key: string, data: Uint8Array): Promise<void>;
  get(db: Db, key: string): Promise<Uint8Array | null>;
}

/**
 * Default backend: PostgreSQL `attachment_blobs` table (bytea).
 * No extra service to run or pay for on Render/Neon, transactional with the
 * ticket rows, and backed up with the database. Suits a portfolio-scale
 * volume with a 10 MB per-file limit; large volumes should move to object storage.
 */
export class DatabaseAttachmentStorage implements AttachmentStorage {
  async put(db: Db, key: string, data: Uint8Array): Promise<void> {
    await db.attachmentBlob.create({ data: { key, data: new Uint8Array(data) } });
  }

  async get(db: Db, key: string): Promise<Uint8Array | null> {
    const row = await db.attachmentBlob.findUnique({ where: { key } });
    return row ? row.data : null;
  }
}
