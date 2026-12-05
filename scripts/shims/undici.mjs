// The Vercel runtime has fetch built in; this stands in for the undici package
// so the API bundle doesn't carry (and parse on every cold start) its own copy.
export const fetch = (...args) => globalThis.fetch(...args);
