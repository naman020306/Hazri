/**
 * Keeps the Vercel function's SQLite file in a private Vercel Blob, so data
 * survives cold starts and deploys (the function's /tmp is thrown away).
 *
 * - pull(): download the saved file if it changed since we last saw it (ETag).
 * - push(): save a consistent copy (VACUUM INTO), only if nobody else saved in
 *   between (ifMatch), so two instances can't silently overwrite each other.
 *
 * Active only when BLOB_READ_WRITE_TOKEN is set (the hazri-db store adds it).
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import type { DB } from "./db.ts";

const PATHNAME = "hazri/hazri.sqlite";
let etag: string | null = null;
let checkedAt = 0;

export const persistent = (): boolean => !!process.env.BLOB_READ_WRITE_TOKEN;

/** Milliseconds since we last compared with the saved copy. */
export const sinceCheck = (): number => Date.now() - checkedAt;

/** The saved DB file, or null when it is unchanged since we last saw it (or none is saved yet). */
export async function pull(force = false): Promise<Buffer | null> {
  const r = await get(PATHNAME, { access: "private", useCache: false, ...(etag && !force ? { ifNoneMatch: etag } : {}) });
  checkedAt = Date.now();
  if (!r || r.statusCode === 304) return null;
  const bytes = Buffer.from(await new Response(r.stream).arrayBuffer());
  etag = r.blob.etag;
  return bytes;
}

export class StaleWrite extends Error {}

/** Saves the DB. Throws StaleWrite if another instance saved first. */
export async function push(db: DB): Promise<void> {
  const copy = "/tmp/hazri-upload.sqlite";
  rmSync(copy, { force: true });
  db.exec(`VACUUM INTO '${copy}'`);
  const body = readFileSync(copy);
  try {
    const r = await put(PATHNAME, body, {
      access: "private",
      addRandomSuffix: false,
      contentType: "application/octet-stream",
      ...(etag ? { ifMatch: etag } : { allowOverwrite: true }),
    });
    etag = r.etag;
    checkedAt = Date.now();
  } catch (e) {
    if (e instanceof BlobPreconditionFailedError) throw new StaleWrite("Saved data changed meanwhile");
    throw e;
  } finally {
    if (existsSync(copy)) rmSync(copy, { force: true });
  }
}
