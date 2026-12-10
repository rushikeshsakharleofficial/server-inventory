# ServerInventory — a workflow film in Swiss Motion Graphics

Narration: the user's own Gemini recording (`audio/narration.wav`, 5:08, voice Charon). The picture follows the voice; the 14 chapters of `SCRIPT.md` are the spine.

## Three candidate structures

1. **A timetable.** A 14-row grid, one row per step of the workflow, filling top to bottom. Clear, but it reads like a checklist for five minutes and has no protagonist.
2. **A catalogue of spreads.** Every chapter is a spread: a giant chapter numeral and the rule on the left page, the artifact (a diagram built from the product's real parts) on the right. The camera pans one page per chapter. Strong for detail, but still no turn.
3. **The exception (chosen).** Structure 2, plus one protagonist: *that server*, a single signal-orange square that is lost. It drifts linearly, off the grid, through every spread while the system around it is built rule by rule (install, admin, credentials, sync, schedule, discovery). In chapter 11 the resource map finds it, and in the last shot it snaps into the grid as one cell among many: the only time it moves with the precise ease.

Chosen because the film has a question ("Where is that server?") and the style has a native answer: rigor with one exception. The exception being lost, then found, is the whole product in one image.

## Logline and arc

*One lost server drifts through a world of eight clouds until a self-hosted system, built rule by rule, gives it a place on the grid.*

- Setup (ch. 1–2): the lone square on an empty page; eight logos, eight consoles, rows that drift out of alignment.
- Build (ch. 3–10): the programme. Each chapter adds one rule to the system: architecture, install, first admin, credentials, sync, schedule, discovery.
- Turn (ch. 11): the resource map lands on the orange square. Found.
- Ending (ch. 12–14): access, automation, a question asked to Claude; then every element is knife-cut away, the empty grid remains, and the square snaps into one cell. "ServerInventory", flush left in the corner.

## Benchmark

- Learn from: 1960s Zurich exhibition posters (strict 12-column fields, extreme numeral scale, flush-left captions); modern identity systems in motion (every arrival on a beat, wipes instead of fades); Reich-style pulse music (one pulse, instruments added per rule).
- Don't take: any poster's composition, the demo's story or shots, any typeface beyond Archivo, any brand palettes (the provider logos are printed in ink, one colour, as a catalogue would).

## Look

- Page `#F2F0EA`, paper `#FFFFFF`, ink `#141414`, greys `#D9D6CE / #BDB9AF / #8A867D`, signal **`#FF5A00`** reserved for the lost server.
- Archivo (variable, OFL) for everything; mono-like technical notes are Archivo at small size with wide tracking.
- 12 columns, 96 px margins, 24 px gutters, 24 px baseline. Left page = columns 1–5 (chapter numeral, chapter title, the spoken line), right page = columns 6–12 (the artifact).
- Provider logos: the repo's own files (`frontend/public/providers/`), tinted to ink in the canvas.

## Shot list (one spread per chapter; camera = 2D matrix, precise ease, on beats)

| # | Chapter | Framing / move | Artifact (right page) | Why |
|---|---|---|---|---|
| 1 | Hook | locked wide, empty page; push-in on the square | four questions build as caption rows; the orange square drifts | the question, alone |
| 2 | Problem | pull out to a 4×2 wall | 8 provider logos in cells; each with a "login" row; spreadsheet rows shear out of alignment | scale of the mess |
| 3 | Answer | hard pan; logos re-flow into one column | wordmark ServerInventory + six resource types as bars | the programme begins |
| 4 | Architecture | locked spread, plan view | blocks: Browser → FastAPI → PostgreSQL 16, APScheduler, Cloud APIs, SSH; lines grow linearly | system view |
| 5 | Install | vertical scroll through a column | four secrets as rows; `docker compose up`; three service bars snap in | a spec sheet |
| 6 | First run | push into one module | `/setup` form: username, password; knife cut through `/setup`; "409" stamp | one-time door |
| 7 | Credentials | split frame into equal cells | 8 logos, each cell filled as a credential is added; Cloudflare across the gutter; a lock block | parallel cases, isolation |
| 8 | Sync | hard pan | six resource rows; bars grow batch by batch; a linear playhead; "stop" knife | live progress |
| 9 | Schedule | rotate 90° and stop | week grid 7 × 24 hours, cron ticks every six hours | the grid means time |
| 10 | Discovery | push into a /24 | 16 × 16 host grid scanned row by row; live hosts ink; three NIC cells merge into one bar; identity chain list | the grid means addresses |
| 11 | Explore | grid extends past the page | resource map: server node + VPC, SG, NIC, FW, LB, Disk; it lands on the orange square — **found** | the turn |
| 12 | Access | split frame | users × features matrix; 6-digit TOTP; event-log column scrolling | control |
| 13 | Automation | locked, then near-silence | `si_live_••••` key; a question typed: "What servers do I have on AWS?"; answer rows | the product speaks |
| 14 | Close | knife cuts to empty grid | the square snaps into one cell; "ServerInventory" flush left | the ending echoes the opening |

## Beat sheet and cue map

- Tempo **120 bpm** (one beat = 0.5 s = 12 frames; sixteenth = 3 frames). Every snap is quantised to the beat grid nearest its word timestamp (whisper), starting one sixteenth early.
- Music: synthesized motorik pulse (kick on 1 and 3, closed hat on eighths, a two-note bass ostinato), one instrument added per rule: ch. 3 bass, ch. 5 hat, ch. 7 pluck arpeggio, ch. 8 second pluck voice, ch. 10 a sine bell on each live host. 
- Silences: a hard stop of the music on the downbeat before ch. 3 ("ServerInventory is…") and before the whispered question in ch. 13; the first sound after each is the snap of the wordmark / the first typed key.
- Ch. 11 "found": the drums drop; the orange square is the only thing that sings (a sine glide following its position) until it is landed on.
- Exact chapter times come from the whisper transcript (`audio/transcript.json`) and live in `timeline.json`.

## Sound design table

| Section | Ambience | Foley | Music |
|---|---|---|---|
| 1–2 | quiet paper room tone | paper slide on drifts, clack per logo | sparse pulse, kick only |
| 3 | — | stamp on wordmark, block snaps | full stop, then kick + bass |
| 4–6 | room tone | ruling-pen "tss" on lines, letterpress clack per row, guillotine on knife cut | + hat |
| 7–8 | room tone | clack per credential, typewriter ticks on batches | + plucks |
| 9–10 | room tone | felt thump per cron tick, bell per live host | full band |
| 11 | room tone | sine glide = the orange square | drums out |
| 12–13 | room tone | stamp per permission, typewriter for the question | near silence for the question |
| 14 | room tone | guillotine per cut, felt thump on the final snap | resolves to a single kick |

## Subtitles and titles

- Subtitles are part of the layout: the spoken line sits on the left page at column 1, bold 46 px, each word clip-revealed on its whisper timestamp, a small grey lead-in (chapter title) above. Held ≥ max(1.8 s, speech + 0.6 s).
- Chapter numeral: Archivo 900, 420 px, optically flush left, climbing in eased steps.
- `subtitles_en.srt` is exported from the same segment data; subtitles are burned in.
