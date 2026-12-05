/**
 * Defaults for the Vercel deployment. Imported first by vercel.ts so they're
 * in place before any module reads them. Override any of them in the Vercel
 * project's Environment Variables.
 */
process.env.DB_PATH ??= "/tmp/hazri.db"; // the only writable place in a function
process.env.AUTH_REQUIRED ??= "1"; // the live site always asks people to sign in
