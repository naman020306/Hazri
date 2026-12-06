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

let modelCache: string | null = null;

/** The model to use: GEMINI_MODEL, else the newest non-lite "flash" model that can generate content. */
async function pickModel(key: string): Promise<string> {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL.replace(/^models\//, "");
  if (modelCache) return modelCache;
  const t = Date.now();
  const res = await fetch(`${BASE()}/v1beta/models?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(8000) });
  console.log(`AI: models list ${res.status} in ${Date.now() - t}ms`);
  if (!res.ok) throw new Error(`Gemini models list failed (${res.status})`);
  const data = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const usable = (data.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => /flash/i.test(n) && !/lite|image|tts|audio|live|thinking|exp|preview|embedding/i.test(n));
  const version = (n: string) => Number(n.match(/(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  usable.sort((a, b) => version(b) - version(a) || a.length - b.length);
  modelCache = usable[0] ?? "gemini-2.5-flash";
  console.log(`AI: using ${modelCache} (of ${usable.join(", ")})`);
  return modelCache;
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
  const model = await pickModel(key);
  const t0 = Date.now();
  const res = await fetch(`${BASE()}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: imageBase64 } }, { text: PROMPT }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: SCHEMA },
    }),
    signal: AbortSignal.timeout(50_000),
  });
  console.log(`AI: ${model} answered ${res.status} in ${Date.now() - t0}ms`);
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    if (res.status === 404) modelCache = null; // model retired: pick again next time
    throw new Error(`Gemini ${res.status}: ${detail.slice(0, 200)}`);
  }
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
