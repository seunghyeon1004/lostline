// Cuts the raw takes into numbered 1920x1080 mp4 clips in script order.
// Each clip is source [in, out] played back to fit its scripted length (a speed-up
// where a model or a page was waiting). Run after record.mjs:  node video-kit/cut.mjs
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const KIT = path.dirname(fileURLToPath(import.meta.url));
const RAW = path.join(KIT, "raw");
const OUT = path.join(KIT, "clips");
const TMP = path.join(RAW, "tmp");
const FPS = 30;

const ff = args => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
const dur = file => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim());
const marks = async take => JSON.parse(await readFile(path.join(RAW, `${take}.marks.json`), "utf8"));

// Source of each clip: take, in and out seconds, and the length it should run.
// [file, take, in, out, seconds]
const PLAN = [
  ["01-problem", "card-problem", 0, 9, 8.5],
  ["02-four-desk-sites", "sites", 0.3, 15.2, 7],
  ["03-lostline-report", "real", 0.6, 12.5, 7],
  ["04a-consent-per-desk", "real", 12.5, 34.5, 9],
  ["04b-matches", "real", 46.5, 54.0, 5],
  ["05-wrong-answer-refused", "standin", 33.0, 45.0, 6],
  ["06a-answer-sent", "real", 54.0, 61.0, 3],
  ["06b-verified-claim-token", "real", 101.0, 121.0, 7],
  ["07-book-return-consent", "real", 121.0, 134.0, 7.5],
  ["08-desk-window", "real-popup1", 0, null, 8],
  ["09-receipt-and-trace", "real", 142.0, null, 9.5],
  ["10-architecture", "card-architecture", 0, 11, 9],
  ["11-manifests", "sites", 15.2, null, 7],
  ["12a-trustdesk", "checkers", 0.6, 12.5, 5],
  ["12b-agent-atlas", "checkers", 13.0, null, 6],
  ["13-end", "card-end", 0, 8, 6],
];

async function windowBar() {
  const html = `<!doctype html><html><body style="margin:0;width:1015px;height:52px;background:#1f2a44;color:#fff;font:600 24px/52px ui-sans-serif,system-ui,-apple-system,'Helvetica Neue',Arial,sans-serif;display:flex;align-items:center;gap:14px;padding:0 18px;box-sizing:border-box">
  <span style="display:flex;gap:8px"><i style="width:13px;height:13px;border-radius:50%;background:#ffffff66;display:block"></i><i style="width:13px;height:13px;border-radius:50%;background:#ffffff66;display:block"></i><i style="width:13px;height:13px;border-radius:50%;background:#ffffff66;display:block"></i></span>
  <span style="font-family:ui-monospace,Menlo,monospace;font-weight:500">calder-metro-lost.vercel.app</span><span style="opacity:.75;font-weight:400">the desk's own window</span></body></html>`;
  const file = path.join(TMP, "bar.html");
  await writeFile(file, html);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1015, height: 52 } });
  await page.goto(`file://${file}`);
  await page.screenshot({ path: path.join(TMP, "bar.png") });
  await browser.close();
  return path.join(TMP, "bar.png");
}

await mkdir(OUT, { recursive: true });
await mkdir(TMP, { recursive: true });

// Constant frame rate copies, so cuts land on the right frame.
const cfr = {};
for (const take of new Set(PLAN.map(p => p[1]))) {
  const src = path.join(RAW, `${take}.webm`);
  const dst = path.join(TMP, `${take}.mp4`);
  ff(["-i", src, "-vf", `fps=${FPS},scale=1920:1080`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p", "-an", dst]);
  cfr[take] = dst;
}

const realMarks = await marks("real");
const bar = await windowBar();
const summary = [];
for (const [name, take, start, endOrNull, seconds] of PLAN) {
  const end = endOrNull ?? dur(cfr[take]) - 0.1;
  const speed = (end - start) / seconds;
  const out = path.join(OUT, `${name}.mp4`);
  const timing = `trim=start=${start}:end=${end},setpts=(PTS-STARTPTS)/${speed.toFixed(4)},fps=${FPS}`;
  if (take === "real-popup1") {
    // The desk's window is small; show it larger, over a dimmed still of the page that opened it.
    const still = Math.max(0, (realMarks.popupStart ?? 0) - 0.5);
    ff(["-ss", String(still), "-i", cfr.real, "-i", cfr[take], "-i", bar, "-filter_complex",
      `[0:v]trim=end_frame=1,loop=loop=-1:size=1,setpts=N/${FPS}/TB,boxblur=6,eq=brightness=-0.28[bg];` +
      `[1:v]crop=700:650:0:0,scale=1015:943,${timing}[win];` +
      `[bg][win]overlay=(W-w)/2:(H-h)/2+26:shortest=1[a];[a][2:v]overlay=(W-w)/2:(H-943)/2-26[v]`,
      "-map", "[v]", "-t", String(seconds), "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-r", String(FPS), out]);
  } else {
    ff(["-i", cfr[take], "-vf", timing, "-t", String(seconds), "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-r", String(FPS), "-an", out]);
  }
  const got = dur(out);
  summary.push({ clip: `${name}.mp4`, take, in: start, out: Number(end.toFixed(2)), speed: Number(speed.toFixed(2)), seconds: Number(got.toFixed(2)) });
  console.log(`${name}.mp4  ${got.toFixed(2)} s  (from ${take} ${start}-${end.toFixed(1)} s at ${speed.toFixed(2)}x)`);
}
await writeFile(path.join(KIT, "clips.json"), `${JSON.stringify(summary, null, 2)}\n`);
await rm(TMP, { recursive: true, force: true });
console.log(`Total ${summary.reduce((a, c) => a + c.seconds, 0).toFixed(1)} s`);
