/**
 * Reads a college timetable from a photo or screenshot, in the browser.
 *
 * Whole-page OCR does badly on ruled timetables (coloured cells, grid lines,
 * small codes), so instead:
 *   1. find the printed grid: long horizontal lines split the page into rows;
 *      inside each row, dark vertical strokes split it into cells (a missing
 *      stroke = a merged cell, e.g. a 2-hour lab);
 *   2. read every cell on its own, enlarged and cleaned up;
 *   3. the table whose rows start with Mon/Tue/... is the timetable; its header
 *      row gives the columns; columns whose cells hold no text are breaks;
 *   4. a table whose rows start with subject codes is the subject list
 *      (code · name · … · faculty); timetable codes are matched to it, so a
 *      cell like "21CSC302J Lab 001" becomes "Computer Networks Lab".
 * Everything is a suggestion: the caller shows it for review before saving.
 */
import type { AiTimetable, MySubject } from "../data/api";

// ---------------------------------------------------------------- types

export interface CatalogEntry {
  key: string;
  code: string;
  name: string;
  faculty: string;
  lab: boolean;
}

export interface CellMatch {
  /** cells with the same subject share a group ("c3", "c3L" for its lab, "w:MERN", "elective") */
  group: string;
  /** what the photo says, e.g. "21CSC301T" or "21CSC302J Lab" */
  label: string;
  /** catalog keys this cell most likely means (several for an elective slot) */
  options: string[];
}

export interface CellGuess {
  weekday: number;
  period: number;
  raw: string;
  group: string;
}

/** One subject as the photo shows it: the student confirms which subject it is. */
export interface SubjectGroup {
  id: string;
  label: string;
  hours: number;
  /** best guesses from the subject list, best first */
  options: string[];
}

export interface TimetableRead {
  catalog: CatalogEntry[];
  cells: CellGuess[];
  groups: SubjectGroup[];
  /** teaching hours found per day in the photo */
  periods: number;
}

interface Box {
  x0: number;
  x1: number;
}
interface Band {
  y0: number;
  y1: number;
  seps: Box[];
}
interface Table {
  bands: { y0: number; y1: number; cells: Box[] }[];
  width: number;
}

// ---------------------------------------------------------------- grid detection (pure)

/** Finds ruled tables in a grayscale image (row-major, 0–255). */
export function findTables(gray: Uint8Array | Uint8ClampedArray, W: number, H: number): Table[] {
  // "Ink" threshold: a bit below the page background, so pale cell fills don't count.
  const hist = new Array(256).fill(0);
  for (let i = 0; i < gray.length; i += 7) hist[gray[i]]++;
  let acc = 0;
  let median = 255;
  const half = hist.reduce((a, b) => a + b, 0) / 2;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= half) {
      median = v;
      break;
    }
  }
  const T = Math.max(110, Math.min(205, median - 45));
  const ink = (x: number, y: number) => gray[y * W + x] < T;

  // Horizontal rules: rows holding a long, nearly unbroken run of ink.
  const lines: { y0: number; y1: number }[] = [];
  for (let y = 0; y < H; y++) {
    let best = 0;
    let cur = 0;
    let gap = 0;
    for (let x = 0; x < W; x++) {
      if (ink(x, y)) {
        cur += 1 + gap;
        gap = 0;
        if (cur > best) best = cur;
      } else if (cur > 0 && gap < 4) gap++;
      else {
        cur = 0;
        gap = 0;
      }
    }
    if (best / W > 0.2) {
      const last = lines.at(-1);
      if (last && y - last.y1 <= 3) last.y1 = y;
      else lines.push({ y0: y, y1: y });
    }
  }

  // Inside each row band: columns that are ink nearly top to bottom are rules (or shaded cells).
  const minBand = Math.max(10, Math.round(H * 0.012));
  const bands: Band[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    const y0 = lines[i].y1 + 1;
    const y1 = lines[i + 1].y0 - 1;
    if (y1 - y0 < minBand) continue;
    const iy0 = y0 + 2;
    const iy1 = y1 - 2;
    const seps: Box[] = [];
    for (let x = 0; x < W; x++) {
      let n = 0;
      for (let y = iy0; y <= iy1; y++) if (ink(x, y)) n++;
      if (n / (iy1 - iy0 + 1) >= 0.85) {
        const last = seps.at(-1);
        if (last && x - last.x1 <= 3) last.x1 = x;
        else seps.push({ x0: x, x1: x });
      }
    }
    if (seps.length >= 3) bands.push({ y0, y1, seps });
  }

  // Consecutive bands with the same right edge form one table.
  const groups: { right: number; bands: Band[] }[] = [];
  for (const b of bands) {
    const right = b.seps.at(-1)!.x1;
    const g = groups.at(-1);
    if (g && Math.abs(g.right - right) < W * 0.01 && b.y0 - g.bands.at(-1)!.y1 < H * 0.03) g.bands.push(b);
    else groups.push({ right, bands: [b] });
  }

  const tables: Table[] = [];
  for (const g of groups) {
    if (g.bands.length < 2) continue;
    // Keep rules that recur in several rows; one-off "rules" are thick letters.
    const centre = (s: Box) => (s.x0 + s.x1) / 2;
    const tol = W * 0.005 + 3;
    const common: number[] = [];
    for (const b of g.bands)
      for (const s of b.seps) {
        const c = centre(s);
        if (common.some((k) => Math.abs(k - c) < tol)) continue;
        const n = g.bands.filter((o) => o.seps.some((q) => Math.abs(centre(q) - c) < tol)).length;
        if (n >= Math.max(2, g.bands.length * 0.4)) common.push(c);
      }
    const t: Table = { bands: [], width: 0 };
    for (const b of g.bands) {
      const seps = b.seps.filter((s) => common.some((k) => Math.abs(k - centre(s)) < tol));
      const cells: Box[] = [];
      for (let i = 0; i < seps.length; i++) {
        const s = seps[i];
        if (s.x1 - s.x0 > W * 0.012) cells.push({ x0: s.x0, x1: s.x1 }); // shaded cell (e.g. day names)
        if (i + 1 < seps.length) {
          const a = s.x1 + 1;
          const z = seps[i + 1].x0 - 1;
          if (z - a > W * 0.005) cells.push({ x0: a, x1: z });
        }
      }
      if (cells.length) t.bands.push({ y0: b.y0, y1: b.y1, cells });
    }
    const xs = t.bands.flatMap((b) => b.cells);
    t.width = Math.max(...xs.map((c) => c.x1)) - Math.min(...xs.map((c) => c.x0));
    if (t.bands.length >= 2) tables.push(t);
  }
  return tables;
}

// ---------------------------------------------------------------- text matching (pure)

const DAY_NAMES = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
const FULL_DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

/** Weekday (1 = Mon) of a cell that is just a day label: "MON", "Tuesday", "Day 3"; else null. */
export function dayOf(text: string): number | null {
  const t = text.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").trim();
  const dn = t.match(/^DAY\s*([1-6])$/);
  if (dn) return Number(dn[1]);
  const words = t.split(/\s+/);
  if (words.length > 2) return null; // a subject name, not a day label
  const w = words[0] ?? "";
  for (let i = 0; i < 6; i++) if (w === DAY_NAMES[i] || w === FULL_DAYS[i] || (w.length >= 4 && FULL_DAYS[i].startsWith(w))) return i + 1;
  // OCR often bends one letter of a short label ("M0N", "TUF").
  if (w.length === 3) {
    const i = DAY_NAMES.findIndex((d) => lev(d, w) <= 1);
    if (i >= 0) return i + 1;
  }
  return null;
}

export function lev(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

const TO_DIGIT: Record<string, string> = { O: "0", D: "0", Q: "0", U: "0", I: "1", L: "1", J: "1", T: "1", Z: "2", S: "5", B: "8", G: "6", A: "4" };
const TO_LETTER: Record<string, string> = { "0": "O", "1": "I", "5": "S", "8": "B", "2": "Z", "6": "G", "4": "A" };
const SUFFIX: Record<string, string> = { "7": "T", Y: "T", R: "T", I: "J", "1": "J", "0": "O" };

/**
 * Course codes like 21CSC301T or 21HCSE024 (2 digits · 3–4 letters · 3 digits · optional
 * letter), with the usual OCR slips repaired position by position.
 */
export function cleanCode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/\)/g, "J").replace(/[^A-Z0-9]/g, "");
  if (s.length < 7 || (s.match(/[0-9]/g) ?? []).length < 3) return null;
  let best: string | null = null;
  let bestScore = -1;
  for (let start = 0; start + 9 <= Math.max(9, s.length); start++) {
    const w = s.slice(start, start + 9).padEnd(9, "?");
    const c = w.split("");
    for (const i of [0, 1, 6, 7]) c[i] = TO_DIGIT[c[i]] ?? c[i];
    for (const i of [2, 3, 4]) c[i] = TO_LETTER[c[i]] ?? c[i];
    const fourLetters = /[A-Z]/.test(w[5]) && /[0-9]/.test(w[8]);
    if (fourLetters) c[5] = TO_LETTER[c[5]] ?? c[5];
    else {
      c[5] = TO_DIGIT[c[5]] ?? c[5];
      c[8] = SUFFIX[c[8]] ?? c[8];
    }
    const out = c.join("").replace(/\?+$/, "");
    const score = (/^[0-9]{2}[A-Z]{3}/.test(out) ? 2 : 0) + (/[0-9]{3}[A-Z0-9]?$/.test(out) ? 2 : 0) + (start === 0 ? 1 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = out;
    }
  }
  return best;
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Subject list rows: code (one or more readings) · name · faculty. */
export function buildCatalog(rows: { codes: string[]; name: string; faculty: string }[]): (CatalogEntry & { readings: string[] })[] {
  const out: (CatalogEntry & { readings: string[] })[] = [];
  for (const r of rows) {
    const name = r.name.replace(/\s+/g, " ").replace(/^[^A-Za-z]+/, "").trim();
    if (name.length < 3 || /subject\s*name/i.test(name)) continue;
    const readings = r.codes.filter(Boolean);
    // A plain word ("MERN") is the code as written; otherwise the first reading that parses as a course code.
    const word = readings.map((x) => x.trim().toUpperCase()).find((x) => /^[A-Z]{3,8}$/.test(x));
    const code = word ?? readings.map(cleanCode).find(Boolean) ?? norm(readings[0] ?? "");
    if (!code || /SUBJECT|CODE/.test(code)) continue;
    let faculty = r.faculty.replace(/^[^A-Za-z]+/, "").replace(/\s+/g, " ").trim();
    // Drop stray marks before the title ("I Ms Madhuri Sharma" -> "Ms Madhuri Sharma").
    const title = faculty.search(/\b(Dr|Mr|Ms|Mrs|Prof)\b/);
    if (title > 0 && title <= 4) faculty = faculty.slice(title);
    out.push({ key: `k${out.length}`, code, name: tidyName(name), faculty: faculty.length >= 3 ? faculty : "", lab: /\blab\b/i.test(name), readings });
  }
  return out;
}

function tidyName(name: string): string {
  // ALL CAPS names read better in Title Case.
  if (name === name.toUpperCase()) return name.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(And|Of|For|In|The)\b/g, (w) => w.toLowerCase());
  return name;
}

/** Letters and digits OCR mixes up: swapping one costs much less than a real typo. */
const CONFUSABLE = ["0ODQUC", "1ILJT7Y", "2Z", "5S", "8B3", "6G", "4A"];
const confusable = (a: string, b: string) => CONFUSABLE.some((g) => g.includes(a) && g.includes(b));

/** Edit distance where look-alike characters (0/O, 1/I/T, 5/S…) cost 0.4. */
export function wdist(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const sub = a[i - 1] === b[j - 1] ? 0 : confusable(a[i - 1], b[j - 1]) ? 0.4 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + sub);
    }
    prev = cur;
  }
  return prev[n];
}

/** Majority letter at each position (codes of equal length only). */
function vote(codes: string[]): string {
  const len = codes[0].length;
  const same = codes.filter((c) => c.length === len);
  let out = "";
  for (let i = 0; i < len; i++) {
    const v = new Map<string, number>();
    for (const c of same) v.set(c[i], (v.get(c[i]) ?? 0) + 1);
    out += [...v].sort((a, b) => b[1] - a[1])[0][0];
  }
  return out;
}

const codesIn = (text: string) =>
  text
    .split(/[\s/]+/)
    .map(cleanCode)
    .filter((c): c is string => !!c && c.length >= 8);

/**
 * Decides which subject-list rows each grid cell means.
 *
 * Each subject's code appears several times in the grid and once in the list, every copy
 * misread a little differently. So: group the grid's codes that are near-identical and let
 * the copies outvote each other; then pair each group with the subject-list row whose code
 * is closest (one group per row; a subject and its "… Lab" row share a code). A cell that
 * says "Lab" gets the lab row. Words without a code ("MERN (Training)") match a row by name.
 */
export function assign(catalog: (CatalogEntry & { readings: string[] })[], cells: string[][]): CellMatch[] {
  // 1. Group the grid's codes.
  // Each cell is read twice, so "seen in several cells" counts cells, not readings.
  const clusters: { members: string[]; cells: Set<number>; code: string }[] = [];
  const all = cells.flatMap((rs, ci) => rs.flatMap(codesIn).map((c) => ({ c, ci })));
  for (const { c, ci } of all) {
    const near = clusters.filter((k) => k.members.some((m) => wdist(m, c) <= 1.2));
    if (!near.length) clusters.push({ members: [c], cells: new Set([ci]), code: c });
    else {
      const into = near[0];
      into.members.push(c);
      into.cells.add(ci);
      for (const other of near.slice(1)) {
        into.members.push(...other.members);
        for (const x of other.cells) into.cells.add(x);
        clusters.splice(clusters.indexOf(other), 1);
      }
    }
  }
  const revote = () => {
    for (const k of clusters) {
      const lens = new Map<number, number>();
      for (const m of k.members) lens.set(m.length, (lens.get(m.length) ?? 0) + 1);
      const len = [...lens].sort((a, b) => b[1] - a[1])[0][0];
      k.code = vote(k.members.filter((m) => m.length === len));
    }
  };
  revote();
  // A code seen only once is usually a badly misread copy of a repeated one: fold it in.
  for (const lone of clusters.filter((k) => k.cells.size === 1)) {
    let best: (typeof clusters)[number] | null = null;
    let bestD = 2.6;
    for (const k of clusters) {
      if (k === lone || k.cells.size < 2) continue;
      const d = wdist(lone.code, k.code);
      if (d <= bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best) {
      best.members.push(...lone.members);
      for (const x of lone.cells) best.cells.add(x);
      clusters.splice(clusters.indexOf(lone), 1);
    }
  }
  revote();

  // 2. Subject-list rows sharing a code (theory + its lab) form one group.
  const base = (n: string) => norm(n.replace(/\blab(oratory)?\b/i, ""));
  const groups: { entries: typeof catalog; codes: string[] }[] = [];
  for (const e of catalog) {
    const codes = e.readings.flatMap(codesIn);
    const g = groups.find((x) => x.entries.some((o) => base(o.name) === base(e.name)) || x.codes.some((c) => codes.some((d) => d === c)));
    if (g) {
      g.entries.push(e);
      g.codes.push(...codes);
    } else groups.push({ entries: [e], codes });
  }

  // 3. Pair grid groups with list groups, closest first, one to one.
  const pairs: { k: number; g: number; d: number }[] = [];
  clusters.forEach((k, ki) =>
    groups.forEach((g, gi) => {
      if (!g.codes.length) return;
      pairs.push({ k: ki, g: gi, d: Math.min(...g.codes.map((c) => wdist(k.code, c))) });
    }),
  );
  pairs.sort((a, b) => a.d - b.d);
  const groupOf = new Map<number, number>();
  const taken = new Set<number>();
  for (const p of pairs) {
    if (p.d > 4 || groupOf.has(p.k) || taken.has(p.g)) continue;
    groupOf.set(p.k, p.g);
    taken.add(p.g);
  }
  // A code repeated across the week is a real subject: if its list row's code was unreadable,
  // it pairs with the closest list row still left over.
  const leftovers = clusters.map((k, ki) => ({ k, ki })).filter(({ k, ki }) => !groupOf.has(ki) && k.cells.size >= 2);
  leftovers.sort((a, b) => b.k.cells.size - a.k.cells.size);
  for (const { k, ki } of leftovers) {
    let best = -1;
    let bestD = Infinity;
    groups.forEach((g, gi) => {
      if (taken.has(gi)) return;
      const d = g.codes.length ? Math.min(...g.codes.map((c) => wdist(k.code, c))) : 10;
      if (d < bestD) {
        bestD = d;
        best = gi;
      }
    });
    if (best >= 0) {
      groupOf.set(ki, best);
      taken.add(best);
    }
  }
  // Anything still unpaired that is close to a list row's code joins it (several misread
  // spellings can belong to one subject).
  clusters.forEach((k, ki) => {
    if (groupOf.has(ki)) return;
    let best = -1;
    let bestD = 3;
    groups.forEach((g, gi) => {
      for (const c of g.codes) {
        const d = wdist(k.code, c);
        if (d <= bestD) {
          bestD = d;
          best = gi;
        }
      }
    });
    if (best >= 0) groupOf.set(ki, best);
  });
  // Show the voted code on the list rows that got one.
  clusters.forEach((k, ki) => {
    const gi = groupOf.get(ki);
    if (gi !== undefined && k.code.length === 9) for (const e of groups[gi].entries) e.code = k.code;
  });

  // 4. Each cell: which subject group it belongs to (same code, theory/lab apart) and
  //    the list rows it most likely means.
  const words: string[] = [];
  return cells.map((readings) => {
    const text = readings[0] ?? "";
    const lab = readings.some((r) => /\bLAB\b/i.test(r));
    const keys: string[] = [];
    const add = (k?: string) => k && !keys.includes(k) && keys.push(k);
    const kis = [...new Set(readings.flatMap(codesIn).map((c) => clusters.findIndex((k) => k.members.includes(c))))].filter((ki) => ki >= 0);
    for (const ki of kis) {
      const gi = groupOf.get(ki);
      if (gi === undefined) continue;
      const es = groups[gi].entries;
      add((es.find((e) => e.lab === lab) ?? es[0]).key);
    }
    // Several different codes in one cell = an elective slot ("A / B / C").
    const multi = text.split("/").length >= 3 || kis.length >= 3;
    if (multi) return { group: "elective", label: "Elective slot", options: keys };
    if (kis.length) {
      const k = clusters[kis[0]];
      // Cells that point to the same subject are one row to check, however the code was misread.
      return { group: keys[0] ? `k:${keys[0]}` : `c${kis[0]}${lab ? "L" : ""}`, label: k.code + (lab ? " Lab" : ""), options: keys };
    }
    // No code: group by the first word ("MERN (Training)"), allowing a one-letter slip.
    const raw = norm(text.split(/[\s(]+/)[0] ?? "");
    const word = words.find((w) => lev(w, raw) <= 1) ?? raw;
    if (!words.includes(word)) words.push(word);
    if (word.length >= 3)
      add(
        catalog.find(
          (e) => lev(norm(e.code), word) <= 1 || e.readings.some((r) => lev(norm(r), word) <= 1) || lev(norm(e.name).slice(0, word.length), word) <= 1,
        )?.key,
      );
    return { group: `w:${word}`, label: text.replace(/\s+/g, " ").slice(0, 30), options: keys };
  });
}

/** A short label from a subject name: "Computer Networks Lab" → "CNL". */
export function shortName(name: string): string {
  const words = name.replace(/[^A-Za-z ]/g, " ").split(/\s+/).filter((w) => w && !/^(and|of|for|in|the|to|on)$/i.test(w));
  const s = words.length === 1 ? words[0].slice(0, 5) : words.map((w) => w[0]).join("");
  return s.toUpperCase().slice(0, 8) || "SUB";
}

/** The student's own subject for a list entry: same code (and theory/lab), or same name. */
export function existingFor(entry: CatalogEntry, subjects: MySubject[]): MySubject | undefined {
  const code = norm(entry.code);
  return (
    subjects.find((s) => s.code && norm(s.code) === code && (s.type === "lab") === entry.lab) ??
    subjects.find((s) => norm(s.name) === norm(entry.name)) ??
    (subjects.filter((s) => s.code && norm(s.code) === code).length === 1 ? subjects.find((s) => norm(s.code) === code) : undefined)
  );
}

// ---------------------------------------------------------------- the browser part

type Recognize = (c: HTMLCanvasElement) => Promise<string>;

/** Reads one timetable photo. onProgress gets a message and 0–1. Resolves null when no grid is found. */
export async function readTimetablePhoto(file: Blob, onProgress: (msg: string, done?: number) => void): Promise<TimetableRead | null> {
  onProgress("Opening the photo…");
  const bmp = await createImageBitmap(file);
  // Work at ~2000 px wide: enough detail for the grid, quick to scan.
  const S = Math.min(2400, Math.max(1600, bmp.width)) / bmp.width;
  const W = Math.round(bmp.width * S);
  const H = Math.round(bmp.height * S);
  const big = document.createElement("canvas");
  big.width = W;
  big.height = H;
  const g = big.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data;
  const gray = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];

  onProgress("Finding the table…");
  const tables = findTables(gray, W, H);
  if (!tables.length) return null;

  onProgress("Loading the text reader…", 0);
  const { createScheduler, createWorker } = await import("tesseract.js");
  const scheduler = createScheduler();
  const workers = await Promise.all([1, 2, 3].map(() => createWorker("eng")));
  for (const w of workers) {
    await w.setParameters({
      tessedit_pageseg_mode: "6" as never,
    });
    scheduler.addWorker(w);
  }
  const recognize: Recognize = async (c) => ((await scheduler.addJob("recognize", c)) as { data: { text: string } }).data.text;

  try {
    // Crop a cell from the original (sharper), enlarge, and make it black on white.
    const cellCanvas = (b: Box, y0: number, y1: number): HTMLCanvasElement | null => {
      const pad = 3;
      const sx = (b.x0 + pad) / S;
      const sy = (y0 + pad) / S;
      const sw = (b.x1 - b.x0 - 2 * pad) / S;
      const sh = (y1 - y0 - 2 * pad) / S;
      if (sw < 4 || sh < 4) return null;
      const k = Math.min(4, Math.max(2, 90 / sh)); // text ends up ~30–40 px tall
      const c = document.createElement("canvas");
      c.width = Math.round(sw * k) + 24;
      c.height = Math.round(sh * k) + 24;
      const cg = c.getContext("2d", { willReadFrequently: true })!;
      cg.fillStyle = "#fff";
      cg.fillRect(0, 0, c.width, c.height);
      cg.imageSmoothingQuality = "high";
      cg.drawImage(bmp, sx, sy, sw, sh, 12, 12, sw * k, sh * k);
      const d = cg.getImageData(0, 0, c.width, c.height);
      const p = d.data;
      const h = new Array(256).fill(0);
      for (let i = 0; i < p.length; i += 4) {
        const v = Math.round(0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]);
        p[i] = v;
        h[v]++;
      }
      // Kept grey (the reader does better on grey than on hard black/white); the
      // black/white split only decides whether the cell is blank.
      const thr = otsu(h, p.length / 4);
      let dark = 0;
      for (let i = 0; i < p.length; i += 4) {
        if (p[i] < thr) dark++;
        p[i + 1] = p[i + 2] = p[i];
      }
      const frac = dark / (p.length / 4);
      if (frac < 0.008 || frac > 0.6) return null; // blank, or a solid shaded block
      cg.putImageData(d, 0, 0);
      return c;
    };

    // Read every cell worth reading (narrow number columns like L/T/P/C are skipped).
    type Job = { t: number; b: number; c: number; canvas: HTMLCanvasElement };
    const jobs: Job[] = [];
    const texts: string[][][] = tables.map((t) => t.bands.map((b) => b.cells.map(() => "")));
    tables.forEach((t, ti) =>
      t.bands.forEach((b, bi) =>
        b.cells.forEach((cell, ci) => {
          if (cell.x1 - cell.x0 < t.width * 0.04) return;
          const canvas = cellCanvas(cell, b.y0, b.y1);
          if (canvas) jobs.push({ t: ti, b: bi, c: ci, canvas });
        }),
      ),
    );
    // Short rows hold one line of text (subject lists): read those once, in single-line
    // mode (pass 2). Tall rows (the timetable) are read as blocks first.
    const tallest = Math.max(...tables.flatMap((t) => t.bands.map((b) => b.y1 - b.y0)));
    const short = (j: Job) => tables[j.t].bands[j.b].y1 - tables[j.t].bands[j.b].y0 < tallest * 0.65;
    const first = jobs.filter((j) => !short(j));
    let done = 0;
    await Promise.all(
      first.map(async (j) => {
        texts[j.t][j.b][j.c] = (await recognize(j.canvas)).replace(/\s+/g, " ").trim();
        onProgress(`Reading the timetable ${++done}/${first.length}`, done / jobs.length);
      }),
    );
    // Pass 2: single-line reads: the subject list, plus a second opinion on every code
    // in the timetable for the matching to vote with.
    const texts2: string[][][] = tables.map((t) => t.bands.map((b) => b.cells.map(() => "")));
    const second = jobs.filter((j) => short(j) || (texts[j.t][j.b][j.c].match(/[0-9]/g) ?? []).length >= 2);
    for (const w of workers) await w.setParameters({ tessedit_pageseg_mode: "7" as never });
    let done2 = 0;
    await Promise.all(
      second.map(async (j) => {
        texts2[j.t][j.b][j.c] = (await recognize(j.canvas)).replace(/\s+/g, " ").trim();
        onProgress(`Reading the subject list and codes ${++done2}/${second.length}`, Math.min(1, (first.length + done2) / (first.length + second.length)));
      }),
    );
    return interpret(tables, texts, texts2);
  } finally {
    await scheduler.terminate();
    bmp.close();
  }
}

function otsu(hist: number[], total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sB = 0;
  let wB = 0;
  let best = -1;
  let thr = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sB += i * hist[i];
    const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2;
    if (v > best) {
      best = v;
      thr = i;
    }
  }
  return thr;
}

/** Turns the read cells into a timetable + subject list. */
export function interpret(tables: Table[], texts1: string[][][], texts2: string[][][] = []): TimetableRead | null {
  // Whichever read a cell got (short list rows are only read in pass 2).
  const texts = texts1.map((t, i) => t.map((r, ri) => r.map((x, ci) => x || texts2[i]?.[ri]?.[ci] || "")));
  // The timetable: the table with the most rows that start with a day name.
  let tt = -1;
  let ttDays = 0;
  tables.forEach((_t, i) => {
    const n = texts[i].filter((row) => row.slice(0, 2).some((x) => dayOf(x))).length;
    if (n > ttDays) {
      ttDays = n;
      tt = i;
    }
  });
  if (tt < 0) {
    // No day names read: the first table with 5–6 body rows, Mon first.
    tt = tables.findIndex((t) => t.bands.length >= 6 && t.bands.length <= 8);
    if (tt < 0) return null;
  }
  const table = tables[tt];
  const rows = texts[tt];

  // Day of each row: read where possible, else counted on from a neighbour.
  const day: (number | null)[] = rows.map((r) => dayOf(r[0] ?? "") ?? dayOf(r[1] ?? ""));
  let first = day.findIndex((d) => d !== null);
  if (first < 0) first = 1; // header, then Mon…
  const header = first > 0 ? first - 1 : -1;
  for (let i = header + 1; i < rows.length; i++) {
    if (day[i] === null) {
      const prev = i > 0 ? day[i - 1] : null;
      day[i] = prev ? prev + 1 : day[i + 1] ? day[i + 1]! - 1 : i - header;
    }
  }

  // Columns: the header row's cells (else the widest row's), minus the day-name column.
  const colRow = header >= 0 ? table.bands[header] : table.bands.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
  const cols = colRow.cells.slice(1);
  const covers = (cell: Box, col: Box) => Math.min(cell.x1, col.x1) - Math.max(cell.x0, col.x0) > (col.x1 - col.x0) * 0.5;

  // A column is a break (lunch, tea) when no single-column cell under it holds real text.
  const teaching = cols.map((col) =>
    rows.some((r, ri) => {
      if (ri <= header || !day[ri]) return false;
      return table.bands[ri].cells.some((cell, ci) => {
        const spans = cols.filter((c) => covers(cell, c)).length;
        return spans === 1 && covers(cell, col) && (r[ci] ?? "").replace(/[^A-Za-z0-9]/g, "").length >= 3;
      });
    }),
  );
  const periodOf = new Map<number, number>();
  let p = 0;
  cols.forEach((_, i) => teaching[i] && periodOf.set(i, ++p));

  // The subject list: another table whose rows start with course codes.
  const catalogRows: { codes: string[]; name: string; faculty: string }[] = [];
  tables.forEach((_t, i) => {
    if (i === tt) return;
    const codeRows = texts[i].filter((r) => cleanCode(r[0] ?? "") || /^[A-Z]{3,6}$/.test((r[0] ?? "").trim()));
    // code · name · faculty (the last cell with words; the narrow number columns were skipped)
    if (codeRows.length >= 2)
      texts[i].forEach((r, ri) => {
        // The single-line re-read is the better one for one-line rows; fall back to the first read.
        const r2 = r.map((x, ci) => texts2[i]?.[ri]?.[ci] || x);
        catalogRows.push({
          codes: [texts2[i]?.[ri]?.[0] ?? "", r[0] ?? ""],
          name: r2[1] ?? "",
          faculty: [...r2.slice(2)].reverse().find((x) => /[A-Za-z]{3}/.test(x)) ?? "",
        });
      });
  });
  const catalog = buildCatalog(catalogRows);

  // Each filled hour; then all of them are matched to the subject list together.
  const found: { wd: number; hours: number[]; readings: string[] }[] = [];
  rows.forEach((r, ri) => {
    const wd = day[ri];
    if (ri <= header || !wd || wd > 6) return;
    table.bands[ri].cells.forEach((cell, ci) => {
      const text = r[ci] ?? "";
      if (ci === 0 || !text || dayOf(text) || text.replace(/[^A-Za-z0-9]/g, "").length < 3) return;
      const hours = cols.map((c, k) => (covers(cell, c) ? periodOf.get(k) : undefined)).filter((x): x is number => !!x);
      if (hours.length) found.push({ wd, hours, readings: [text, texts2[tt]?.[ri]?.[ci] ?? ""].filter(Boolean) });
    });
  });
  const matches = assign(catalog, found.map((f) => f.readings));
  // Electives sit in the same hour every day: an unmatched cell in an elective hour is one too.
  const electiveHours = new Set(found.flatMap((f, i) => (matches[i].group === "elective" ? f.hours : [])));
  found.forEach((f, i) => {
    if (!matches[i].options.length && f.hours.some((h) => electiveHours.has(h)) && matches[i].group !== "elective") {
      matches[i] = { group: "elective", label: "Elective slot", options: [] };
    }
  });
  const cells: CellGuess[] = found.flatMap((f, i) => f.hours.map((h) => ({ weekday: f.wd, period: h, raw: f.readings[0], group: matches[i].group })));
  const groups = new Map<string, SubjectGroup>();
  found.forEach((f, i) => {
    const m = matches[i];
    const g = groups.get(m.group) ?? { id: m.group, label: m.label, hours: 0, options: [] };
    g.hours += f.hours.length;
    for (const o of m.options) if (!g.options.includes(o)) g.options.push(o);
    groups.set(m.group, g);
  });
  return {
    catalog: catalog.map(({ readings: _r, ...e }) => e),
    cells,
    groups: [...groups.values()].sort((a, b) => b.hours - a.hours),
    periods: p,
  };
}

// ---------------------------------------------------------------- AI result → review screen

/**
 * Shrinks a photo for upload: longest side ≤ 1600 px, JPEG. Enough for a
 * timetable, and keeps the upload small on mobile data.
 */
export async function photoForUpload(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.toDataURL("image/jpeg", 0.85);
}

/** Turns the AI's answer into the same shape the photo reader produces, for the same review screen. */
export function fromAi(ai: AiTimetable): TimetableRead {
  const catalog: CatalogEntry[] = ai.subjects.map((s, i) => ({ key: `k${i}`, code: s.code, name: s.name || s.code, faculty: s.faculty, lab: s.lab }));
  const keyFor = (code: string, lab: boolean): string => {
    const n = norm(code);
    const same = catalog.filter((c) => norm(c.code) === n || norm(c.name) === n);
    const hit = same.find((c) => c.lab === lab) ?? same[0];
    if (hit) return hit.key;
    // In the grid but not in the list: add it, named by its code.
    const e: CatalogEntry = { key: `k${catalog.length}`, code, name: code, faculty: "", lab };
    catalog.push(e);
    return e.key;
  };
  const cells: CellGuess[] = [];
  const groups = new Map<string, SubjectGroup>();
  for (const s of ai.slots) {
    const keys = [...new Set(s.codes.map((c) => keyFor(c, s.lab)))];
    const elective = keys.length > 1;
    const id = elective ? "elective" : `k:${keys[0]}`;
    const first = catalog.find((c) => c.key === keys[0])!;
    const g = groups.get(id) ?? { id, label: elective ? "Elective slot" : first.code + (first.lab ? " Lab" : ""), hours: 0, options: [] };
    g.hours++;
    for (const k of keys) if (!g.options.includes(k)) g.options.push(k);
    groups.set(id, g);
    cells.push({ weekday: s.day, period: s.period, raw: s.text || s.codes.join(" / "), group: id });
  }
  return {
    catalog,
    cells,
    groups: [...groups.values()].sort((a, b) => b.hours - a.hours),
    periods: Math.max(0, ...ai.slots.map((s) => s.period)),
  };
}
