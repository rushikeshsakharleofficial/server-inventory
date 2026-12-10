# Where is that cluster? — ServerInventory's cluster pipeline as a Sketchnote (silent, 91 s, flow only)

No audio at all. The page carries every word; each note is held long enough to read (DIRECTOR §7: letters ÷ 15 + 1.5 s).

## Three candidate structures
1. **A timeline written left to right**, then a pull-back. Reads cleanly but the pipeline is a route, not a time sequence; the page would be a ribbon.
2. **Before / after split down the page**: left "8 cloud consoles", right "one table". Strong contrast but skips *how* (the actual three steps the user asked about).
3. **One question, one yellow thread (chosen).** A banner asks "Where is that cluster?". One yellow droplet (a single cluster record) is the thread: it is drawn at the first cloud, and every block the page grows is a station on its way: *clouds → Python collector → Postgres → API → TypeScript table*. The film ends on a dive into the last detail: the droplet becomes one row of the table.

Chosen because the user's own three-step story is a route, the style's native move "one colour as the thread" gives it a protagonist, and the ending echoes the opening question with an answer (the row).

## Logline and arc
*One cluster record travels from five clouds to one table, and the page that explains it is drawn along its way.*
- Setup (0–10 s): banner + question; five clouds (their real logos, pasted as inked stickers, each with its service name EKS · GKE · AKS · DOKS · LKE).
- Build (10–50 s): fat arrow → Python block (providers/, one module per cloud, secrets encrypted, cron runs it) → Postgres cylinder with the `kubernetes_clusters` table → FastAPI `GET /api/kubernetes` → React/TypeScript table (TanStack Query).
- Turn: a yellow return arrow, "the page asks the API", runs from the table back to the API box, so the page is read in the order the data really moves.
- Ending (60–72 s): pull-back to the finished poster, then a dive (log-zoom) into the first table row, where the yellow droplet sits.

## Benchmark
Learn: live graphic recording (numbered banners, fat arrows, one accent, generous dot-grid air) and "the hand is the camera" whiteboard pacing. Don't take: any layout, icon, lettering or music.

## Shot list
| # | Framing / move | Content | Why |
|---|---|---|---|
| 1 | extreme close, locked | banner "Where is that cluster?" written stroke by stroke | the question, alone |
| 2 | slow push | five logo stickers on tape, service names written | the mess: five places |
| 3 | pan along the page (ride the pen) | fat yellow arrow to the Python block | the thread begins to move |
| 4 | push while words are written | Python block: `providers/` files, "asks each cloud's API", lock + clock notes | collect |
| 5 | pan | Postgres cylinder; table sketch with 6 columns and 3 rows | store |
| 6 | pan | FastAPI box, `GET /api/kubernetes` arrow | the bridge |
| 7 | push | browser frame with React/TypeScript table, TanStack Query note | show |
| 9 | pull back | whole page, poster | the parts add up |
| 10 | dive 12× | into row 1 of the table: the yellow droplet is the record | the answer to shot 1 |

## Beat sheet
Final render: 91 s. Banner 0–9 · clouds · Python · Postgres · API · TypeScript table · pull-back (~73 s) · dive into row 1 (~81 s) · hold. The earlier "6 and more" corner (sync, discovery, IAM, MCP) was cut because the brief is only how the flow works.

## Sound
None. Silent film (user's request), so there is no cue map, no sound table, no mixer, no loudness step. The picture is paced by pen speed alone.

## Titles and type
Hand lettering only (Kalam Bold for banners and keywords, Patrick Hand for notes, both OFL, self-hosted), written along glyph skeletons. Four sizes at most. Yellow only on the thread, banners and fat arrows.

## Logos
Real provider logos from `frontend/public/providers/`, printed in ink as stickers on washi tape, revealed by marker-stroke masks, never faded. Logos are the one non-hand-drawn element, kept small and bordered, listed in CREDITS.
