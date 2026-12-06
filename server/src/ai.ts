/**
 * Reads a timetable photo with Google Gemini (vision) and returns it as data:
 * the teaching hours, the subject list (code, name, faculty, theory/lab) and
 * which subject sits in each day/hour (several codes = an elective slot).
 *
 * Needs GEMINI_API_KEY (free from Google AI Studio). GEMINI_MODEL picks a model;
 * otherwise the newest "flash" model the key can use is chosen automatically.
 * GEMINI_BASE_URL exists for tests (a stand-in server).
 */

export interface AiTimetable {
  periods: { no: number; start: string; end: string }[];
  subjects: { code: string; name: string; faculty: string; lab: boolean }[];
  slots: { day: number; period: number; codes: string[]; lab: boolean; text: string }[];
}

const BASE = () => (process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
export const aiEnabled = (): boolean => !!process.env.GEMINI_API_KEY;

let modelsCache: string[] | null = null;

/**
 * Models to try, in order: GEMINI_MODEL if set; then "gemini-flash-latest" (Google's
 * stable alias, usually less busy than the newest model); then the other "flash"
 * models, newest first. A busy model (503/429) just moves on to the next one.
 */
async function modelsToTry(key: string): Promise<string[]> {
  if (process.env.GEMINI_MODEL) return [process.env.GEMINI_MODEL.replace(/^models\//, "")];
  if (modelsCache) return modelsCache;
  const t = Date.now();
  const res = await fetch(`${BASE()}/v1beta/models?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(8000) });
  console.log(`AI: models list ${res.status} in ${Date.now() - t}ms`);
  if (!res.ok) throw new Error(`Gemini models list failed (${res.status})`);
  const data = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const usable = (data.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => /flash/i.test(n) && !/image|tts|audio|live|thinking|exp|preview|embedding|omni/i.test(n));
  const version = (n: string) => Number(n.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  usable.sort((a, b) => version(b) - version(a) || a.length - b.length);
  // Free-tier "flash" models are often busy or slow; "flash-lite" ones answer fast and
  // read a printed table well. Alternate: stable alias, lite alias, newest of each.
  const lite = usable.filter((n) => /lite/.test(n));
  const full = usable.filter((n) => !/lite/.test(n));
  const latest = (xs: string[]) => [...xs.filter((n) => /latest/.test(n)), ...xs.filter((n) => !/latest/.test(n))];
  const a = latest(full);
  const b = latest(lite);
  const order: string[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) for (const x of [b[i], a[i]]) if (x && !order.includes(x)) order.push(x);
  modelsCache = order.slice(0, 5);
  if (!modelsCache.length) modelsCache = ["gemini-flash-lite-latest", "gemini-flash-latest"];
  console.log(`AI: will try ${modelsCache.join(" -> ")}`);
  return modelsCache;
}

const DAY_NUM: Record<string, number> = { MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };

const PROMPT = `This is a college class timetable (often with a subject list below it).
Read it carefully and return JSON only.
- "periods": the teaching hours in order, numbered 1, 2, 3… as the timetable numbers them. Skip breaks and lunch. Times as HH:MM (24-hour) when shown, else "".
- "subjects": every subject in the subject list (or, if there is no list, every distinct subject in the grid): its course code exactly as printed (e.g. 21CSC301T; use the short name if there is no code), full name, faculty name(s) ("" if none), and lab=true if it is a lab/practical.
- "slots": one entry per class in the grid: day (MON..SAT), period number (from "periods"), codes (the course code(s) in that cell; several for an elective cell like "A/B/C"), lab=true if the cell says Lab/Practical, and text (the cell as printed).
A class spanning two hours (e.g. a 2-hour lab) appears once per hour. Leave out empty cells, breaks and lunch.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    periods: { type: "ARRAY", items: { type: "OBJECT", properties: { no: { type: "INTEGER" }, start: { type: "STRING" }, end: { type: "STRING" } }, required: ["no"] } },
    subjects: {
      type: "ARRAY",
      items: { type: "OBJECT", properties: { code: { type: "STRING" }, name: { type: "STRING" }, faculty: { type: "STRING" }, lab: { type: "BOOLEAN" } }, required: ["code", "name"] },
    },
    slots: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { day: { type: "STRING" }, period: { type: "INTEGER" }, codes: { type: "ARRAY", items: { type: "STRING" } }, lab: { type: "BOOLEAN" }, text: { type: "STRING" } },
        required: ["day", "period", "codes"],
      },
    },
  },
  required: ["periods", "subjects", "slots"],
};

/** Sends the photo to Gemini and cleans up what comes back. */
export async function readTimetableAi(imageBase64: string, mime: string): Promise<AiTimetable> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const models = await modelsToTry(key);
  // Reading a timetable needs little "thinking": turn it down so answers come fast.
  // (2.5 models take a token budget, 3.x models a level; a model that rejects the
  // setting is asked again without it.)
  const thinking = (model: string) => (/2\.5/.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: "low" });
  const bodyFor = (model: string, think: boolean) =>
    JSON.stringify({
      contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: imageBase64 } }, { text: PROMPT }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
        responseSchema: SCHEMA,
        ...(think ? { thinkingConfig: thinking(model) } : {}),
      },
    });
  // Try each model until one answers, inside the function's time limit (300 s).
  const deadline = Date.now() + 95_000; // browsers and the edge drop a request after ~2 min
  let res: Response | null = null;
  let lastError = "no model tried";
  for (const model of models) {
    for (const think of [true, false]) {
      const left = deadline - Date.now();
      if (left < 8_000) break;
      const t0 = Date.now();
      try {
        res = await fetch(`${BASE()}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: bodyFor(model, think),
          signal: AbortSignal.timeout(Math.min(40_000, left)),
        });
      } catch (e) {
        lastError = `${model}: ${e instanceof Error ? e.message : e}`;
        console.log(`AI: ${model} gave no answer in ${Date.now() - t0}ms, trying the next model`);
        res = null;
        break;
      }
      console.log(`AI: ${model}${think ? "" : " (default thinking)"} answered ${res.status} in ${Date.now() - t0}ms`);
      if (res.ok) break;
      lastError = `${model} ${res.status}: ${(await res.text().catch(() => "")).slice(0, 160)}`;
      if (res.status === 404) modelsCache = null; // retired model: list again next time
      const retryPlain = res.status === 400 && think; // maybe it doesn't take the thinking setting
      res = null;
      if (!retryPlain) break;
    }
    if (res?.ok) break;
    if (/40[13]/.test(lastError.split(":")[0].split(" ").pop() ?? "")) break; // bad key: other models won't help
  }
  if (!res?.ok) throw new Error(`Gemini: ${lastError}`);
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
  let raw: { periods?: unknown[]; subjects?: unknown[]; slots?: unknown[] };
  try {
    raw = JSON.parse(text.replace(/^```(json)?|```$/g, "").trim());
  } catch {
    throw new Error("Gemini did not return a timetable");
  }
  const s = (v: unknown, max = 120) => String(v ?? "").trim().slice(0, max);
  const periods = (raw.periods ?? [])
    .map((p) => p as Record<string, unknown>)
    .map((p) => ({ no: Math.round(Number(p.no)), start: s(p.start, 5), end: s(p.end, 5) }))
    .filter((p) => p.no >= 1 && p.no <= 12);
  const subjects = (raw.subjects ?? [])
    .map((x) => x as Record<string, unknown>)
    .map((x) => ({ code: s(x.code, 20), name: s(x.name, 80), faculty: s(x.faculty, 120), lab: x.lab === true || /\blab\b/i.test(s(x.name)) }))
    .filter((x) => x.name.length >= 2 || x.code.length >= 2)
    .slice(0, 40);
  const slots = (raw.slots ?? [])
    .map((x) => x as Record<string, unknown>)
    .map((x) => ({
      day: DAY_NUM[s(x.day).toUpperCase().slice(0, 3)] ?? 0,
      period: Math.round(Number(x.period)),
      codes: (Array.isArray(x.codes) ? x.codes : [x.codes]).map((c) => s(c, 20)).filter(Boolean).slice(0, 6),
      lab: x.lab === true || /\blab\b/i.test(s(x.text)),
      text: s(x.text, 80),
    }))
    .filter((x) => x.day >= 1 && x.day <= 6 && x.period >= 1 && x.period <= 12 && x.codes.length)
    .slice(0, 80);
  return { periods, subjects, slots };
}
