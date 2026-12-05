/**
 * Keeps the Vercel function's SQLite file in a private Vercel Blob, so data
 * survives cold starts and deploys (the function's /tmp is thrown away).
 *
 * - pull(): download the saved file if it changed since we last saw it.
 * - push(): save a consistent copy (VACUUM INTO).
 *
 * The Blob API reports ETags quoted on reads and bare on writes, so they are
 * normalised before comparing. Active only when BLOB_READ_WRITE_TOKEN is set.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { get, put } from "@vercel/blob";
import type { DB } from "./db.ts";

const PATHNAME = "hazri/hazri.sqlite";
let etag: string | null = null; // bare, no quotes / W/
let checkedAt = 0;

const bare = (t: string | null | undefined): string | null => (t ? t.replace(/^W\//, "").replace(/^"|"$/g, "") : null);

export const persistent = (): boolean => !!process.env.BLOB_READ_WRITE_TOKEN;

/** Milliseconds since we last compared with the saved copy. */
export const sinceCheck = (): number => Date.now() - checkedAt;

/** The saved DB file, or null when it is unchanged since we last saw it (or none is saved yet). */
export async function pull(force = false): Promise<Buffer | null> {
  const t = Date.now();
  const r = await get(PATHNAME, { access: "private", useCache: false, ...(etag && !force ? { ifNoneMatch: `"${etag}"` } : {}) });
  checkedAt = Date.now();
  if (!r || r.statusCode === 304 || (!force && bare(r.blob.etag) === etag)) {
    console.log(`pull: unchanged in ${Date.now() - t}ms`);
    return null;
  }
  const raw = Buffer.from(await new Response(r.stream).arrayBuffer());
  const bytes = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw; // older saves were not compressed
  etag = bare(r.blob.etag);
  console.log(`pull: ${bytes.length} bytes in ${Date.now() - t}ms`);
  return bytes;
}

/** Saves the DB (last write wins). */
export async function push(db: DB): Promise<void> {
  const t = Date.now();
  const copy = "/tmp/hazri-upload.sqlite";
  rmSync(copy, { force: true });
  db.exec(`VACUUM INTO '${copy}'`);
  const body = gzipSync(readFileSync(copy)); // ~290 KB -> ~25 KB
  try {
    const r = await put(PATHNAME, body, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/gzip" });
    etag = bare(r.etag);
    checkedAt = Date.now();
    console.log(`push: ${body.length} bytes in ${Date.now() - t}ms`);
  } finally {
    if (existsSync(copy)) rmSync(copy, { force: true });
  }
}
