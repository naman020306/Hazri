/**
 * `npm run build:vercel` — Vercel Build Output (v3): the Vite build as static
 * files, plus the API bundled into one Node function serving /api/*.
 * https://vercel.com/docs/build-output-api/v3
 */
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { rolldown } from "rolldown";

const out = ".vercel/output";
const fn = `${out}/functions/api.func`;

await rm(out, { recursive: true, force: true });
await mkdir(fn, { recursive: true });
await cp("dist", `${out}/static`, { recursive: true });
// The Android app, downloadable from the site root (kept out of dist/ so the app doesn't ship itself).
await cp("downloads/Hazri.apk", `${out}/static/Hazri.apk`);

const bundle = await rolldown({
  input: "server/src/vercel.ts",
  platform: "node",
  external: [/^node:/],
  // Small stand-ins keep the function light, so cold starts stay quick (see scripts/shims).
  resolve: { alias: { undici: resolve("scripts/shims/undici.mjs"), "@vercel/oidc": resolve("scripts/shims/vercel-oidc.mjs") } },
});
await bundle.write({ file: `${fn}/index.mjs`, format: "esm", codeSplitting: false });
await bundle.close();

await writeFile(
  `${fn}/.vc-config.json`,
  JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 300, regions: ["bom1"] }, null, 2),
);
await writeFile(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "^/api/(.*)$", dest: "/api?__p=$1" },
        { handle: "filesystem" },
        { src: "^/(.*)$", dest: "/index.html" },
      ],
    },
    null,
    2,
  ),
);
console.log("Built .vercel/output: static site + /api function");
