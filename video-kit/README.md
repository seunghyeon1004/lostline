# Lostline demo video kit: request sheet for the video editor

Please make one English video from these materials for the Open Agentic Web Challenge (Devpost).

## The brief

- **Length:** 1:50 target, **hard cap 2:00**. The clips already add up to 1:50.5.
- **Frame:** 1920x1080, 30 fps, H.264 mp4.
- **Order:** play the clips in `clips/` in file-name order (01, 02, ... 13). Each one is already cut to its slot,
  so no trimming is needed. Hard cuts or short crossfades (up to 0.3 s) are fine; keep the total under 2:00.
- **Captions:** burn in `captions.srt` (one caption per shot, already timed). Large and plain:
  white text on a dark translucent band at the bottom, about 44 px, no more than two lines.
  The video must make sense with the sound off.
- **Voiceover:** English text-to-speech from `voiceover.txt`, one line per shot, starting at the time shown.
  Calm, clear and unhurried. If a line runs long, let the caption carry it and shorten the spoken line;
  do not speed up the footage further.
- **Music:** quiet background music, under the voice (around -28 LUFS under a -16 LUFS voice), our own or CC0
  only, nothing copyrighted. Light effects at most: a soft click on the consent cards (shot 4) and a soft
  chime when the return is booked (shot 11). No other effects.
- **Original audio:** the clips are silent. Do not add or boost any original audio.
- **No AI-generated footage.** Every page shot is real capture of the live sites; keep it that way. No zooms
  that hide what the page shows; a gentle push-in on shots 4, 10 and 11 is fine.
- **Text rules:** no middle dot character anywhere in titles, captions or the description. No third-party
  logos or trademarks beyond what appears on the pages themselves.
- **Before publishing:** the owner watches and listens to the cut first.

## What is in this folder

| File | What it is |
|---|---|
| `SCRIPT.md` | Shot list with timecodes, on-screen content, captions and voiceover per shot, and how each judging criterion is covered. |
| `clips/*.mp4` | Sixteen page-only clips, 1920x1080, 30 fps, silent, in script order. `clips.json` lists each clip's source take, in and out points and speed. |
| `captions.srt` | Burn-in captions, timed to the clips laid end to end. |
| `voiceover.txt` | Voiceover lines with start times. |
| `architecture.svg` | Architecture diagram (also used in shot 12). |
| `cover.png` | 16:9 cover image for the video and the Devpost gallery. |
| `record.mjs`, `cut.mjs`, `cards/` | How the clips were made: Playwright `recordVideo` of the live sites (page only, no desktop, no terminal), then ffmpeg cuts. Re-run to retake. |

## Clips

| # | Clip | Seconds | Source |
|---|---|---|---|
| 1 | `01-problem.mp4` | 8.5 | Title card |
| 2 | `02-four-desk-sites.mp4` | 7.0 | The four live desk sites |
| 3 | `03-lostline-report.mp4` | 7.0 | Live run, real free model |
| 4 | `04a-consent-per-desk.mp4` | 9.0 | Live run, real free model |
| 5 | `04b-matches.mp4` | 5.0 | Live run, real free model |
| 6 | `05-wrong-answer-refused.mp4` | 6.0 | Live sites, scripted stand-in model (caption says so) |
| 7 | `06a-answer-sent.mp4` | 3.0 | Live run, real free model |
| 8 | `06b-verified-claim-token.mp4` | 7.0 | Live run, real free model |
| 9 | `07-book-return-consent.mp4` | 7.5 | Live run, real free model |
| 10 | `08-desk-window.mp4` | 8.0 | The metro desk's own window from the same run, shown larger over a dimmed still of the page; the title bar names its origin |
| 11 | `09-receipt-and-trace.mp4` | 9.5 | Live run, real free model |
| 12 | `10-architecture.mp4` | 9.0 | Diagram card |
| 13 | `11-manifests.mp4` | 7.0 | Published `agent-manifest.json` files on two live origins |
| 14 | `12a-trustdesk.mp4` | 5.0 | TrustDesk (community checker) on Lostline |
| 15 | `12b-agent-atlas.mp4` | 6.0 | Agent Atlas (community checker) on Lostline |
| 16 | `13-end.mp4` | 6.0 | End card |

Total: 110.5 seconds.

## Retaking

```
node video-kit/record.mjs standin|sites|checkers|cards
LOSTLINE_KEY_FILE=<file with OPENROUTER_API_KEY> node video-kit/record.mjs real
node video-kit/cut.mjs
```

`record.mjs` writes raw takes to `video-kit/raw/` (not committed). The key file is read only by the test
browser and is never written to any output. If a retake changes timing, update the in and out points in
`cut.mjs` from the take's `raw/<take>.marks.json`.
