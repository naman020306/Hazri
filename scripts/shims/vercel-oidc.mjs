// Hazri authenticates to Blob with BLOB_READ_WRITE_TOKEN, never OIDC.
export async function getVercelOidcToken() {
  throw new Error("OIDC is not used by this deployment");
}
