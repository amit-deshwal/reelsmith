# Director, next step: make it match the reference edit (RS-1321 to RS-1327)

Written 2026-12-25 for a fresh session. **Status 2026-12-26: all seven are built (what each became is in `ROADMAP.md`); the user watched the two Goa reels and liked them. The text below is the plan as it was written.**

## What the user wants

An edit like their reference (`~/Documents/edit.mp4`, a 30.7 s 16:9 travel edit). They asked for the director to be rewritten so the app can make it. RS-1320 (commit `caa363bd`, on `main`, not pushed) built the joins. The user watched the result and said it does not match. They are right: **we copied the joins and missed what fills the time between them.** Do not call it done before the two are looked at side by side.

The user also asked for finished reels to be saved in `~/Downloads`.

## The comparison (reference against `~/Downloads/goa-agent-reel.mp4`)

By frames at 8 a second and a movement measure. **Sound was not compared.**

| | Reference | Ours |
|---|---|---|
| Jumps (cuts, flashes) | 1.14/s | 1.17/s: pace is not the problem |
| Change a frame, median | 10.7 | 5.6 |
| Change a frame, mean | 14.5 | 11.4 |
| Still frames | 27% (the black titles are in this) | 14% |
| Layers | often 3-4 at once | one picture, one extra for about a second |
| Words | a main layer of the first half | two, both static |
| Effects | on part of the picture | whole frame, 3-4 frames long |
| Colour | one contrasty look, vignette | raw phone colour, changes by clip |
| Shape | intro, black title pause, drop, burst, end card | one level, then it stops |

### What the reference does, by second

- **0-1.5** Black and white to colour; a toy plane in a hand; small caption.
- **1.5-2.3** The match zoom: toy plane to real plane. Same object, same angle, about 0.8 s of smooth movement, the livery filling the frame at the cut. The second shot is mirrored.
- **2.8-3.8** The shot flashes to a black and white threshold, then stays grey under "READY FOR THIS" with a second-language line under it. The man of the next shot pops in **in front of the words** before his scene arrives.
- **4-5** A big yellow word behind his head; **only he** glitches; the whole shot then shrinks into an airport sign.
- **4.5-6** **The same yellow word carries on** over the sign, then over the tray-table shot, and a second copy runs up the side.
- **6-7** He is black and white **while colours swirl in the background only**; words arrive one after another, partly behind him.
- **7-9** That shot shrinks to a card which **stays through the next shot** while "DHU", "RA", "RANDAR" hit syllable by syllable behind his head; glitch on him only.
- **8.8-10.3** The shot shrinks to a card over a plane window; a round cut-out film clip and then a cut-out face sit in the window with a caption: 4 layers.
- **10.3-12** Whip pan into a stair climb, speed-ramped.
- **12.2-15.3** One painted red and teal frame, then **black**: "LADIES AND GENTLEMEN", "WELCOME TO", "mumbai" in its own typeface.
- **15.3-21** City shots with the title held over the first; a negative on a cut; a rickshaw meter whose display starts playing the earlier shots.
- **18.8-20.3** A tower rises, cut out, over the car shot; then its scene, seen through an arch.
- **20.3-21.7** The tower shot shrinks into a round sign; the **sign alone** spins and changes colour.
- **21.7-24** Cups; a white silhouette, then the man, then his scene (moving back and forth in time).
- **23.6-24.7** Two time-lapse shots, dissolved.
- **24.8-28.4** A card of a man in a boat **stays while three buildings change behind it**.
- **28.4-29.6** A burst: seven shots in about 1.2 s.
- **29.6-30.6** End card on black.

The footage was also filmed for these joins (the toy plane), and is graded. That part cannot be added afterwards.

### What is wrong in ours

- The tyre is seen front on and the bicycle wheel from the side: a weak match, and the zoom is over in a few frames.
- The mirror clip (#12) is used twice.
- The club shots (#17, #16) fall on the strobe's black for up to a quarter second.
- The last pop-in is cut by the frame edge (`toBox` ran to the frame's right side).
- From 8 s on: one card, one pop-in, otherwise plain cuts.

## The seven items, most visible first

Every one needs plan fields (`shared/reelsmith/shotPlan.ts`), drawing (`src/reelsmith/shots/`), a verify, the tool schema and `references/shots.md`. The pointers are where to start reading; check that they still fit.

1. **RS-1321 Words as a layer of their own.** Today a line belongs to one shot (`Shot.text`). Give the plan a list of words with start beat, length and place, free of shots: syllable by syllable on beats, held across cuts, behind a thing per shot it crosses (masks for each), two sizes or languages together. The mask for `behind` is drawn on P1 in `compileShots.ts`. `textOffFaces.ts` must skip words meant to be behind someone.
2. **RS-1322 Layers that stay.** `card` lives inside one join. Let a card, a cut-out thing or a clip in a circle stay over several shots, move and shrink on beats, and let two or three be up at once. Today's lanes: V1 canvas, V2 shot, V3 shot with a hole, V4 pop-in and card, T text, P1 in front of words, A audio.
3. **RS-1323 Effects on the thing or on what is behind it.** `src/reelsmith/effectMix.ts` already has `region` (reads the person matte), and object masks are saved in the same format (`OBJECT_MATTE_PROP`). Accents need a target (thing, background, all) and a length: glitch on him only, grey him with colour moving behind, a sign that spins or changes colour alone.
4. **RS-1324 No shot sits still.** Longer match zooms (about 0.8 s over both sides; default is 0.75 beat a side), speed ramps (`src/reelsmith/director/speedRamp.ts` is the sections path's), stronger camera moves in `compileShots.ts` (`travel` is at most 9%), whip pans.
5. **RS-1325 A shape.** Parts of the plan: intro, title pause on black, drop, city or party, burst (6-8 shots in 4 beats), end card. The song's drop and phrases come from stage 1 (`reels_director_options`).
6. **RS-1326 One look on everything.** `look` exists in the plan (`src/reelsmith/looks.ts`, 'cinematic-travel' first) but `shots.md` says only when asked: change that for this path. Object cut-outs come after the look (`withShotCutouts`), so they keep their scene's colour. `gentleMatch` in `buildShots.ts` limits colour matching to 0.05 because a full match burned out a car interior.
7. **RS-1327 Stricter casting.** Refuse or warn on: a match zoom of two things whose outlines differ (compare the masks after scaling; round against thin ellipse fails), a cut-out touching the frame edge, the same moment or clip twice, a start on the strobe's black (`src/reelsmith/assembler/litStretch.ts` does this for the sections path).

**Order that shows most soonest:** 1, 2, 3, then a hand-written plan to see it, then 4-7, then the agent.

## Done when

1. A hand-written Goa plan using all seven, exported, looked at beside the reference with `sideBySide.py` **and played with sound**.
2. The agent, given only "make it a crazy edit", gets close to it in a real app run.
3. The user has watched it and agrees.

## How to work on it

- **Render a plan without the app:** `RS_WORK=<folder kept between runs> node --import tsx server/reelsmith/shots-reel.mts <clips folder> <song> <plan.json> <out.mp4>`. Clips are `#n@second` in the folder's sorted order. About 60 s with the masks kept, about 125 s without.
- **Compare:** `python3 -I server/reelsmith/directorEval/sideBySide.py ~/Documents/edit.mp4 <ours.mp4> <folder>`.
- **A real agent run:** a worktree app on port 5299 and `server/reelsmith/directorEval/runner.mts` (its header says how), then `directorEval/renderSaved.mts` to export the result. Do not copy files into the worktree while a run starts: the page reloads and the run dies. The runner's score is 0 for these reels: the grader looks for `rsDirector`, and these carry `rsShotPlan`.
- **Test footage:** `~/Downloads/Gao trip reels video` (26 clips; the song is in it). Useful clips: #5 café sign, #12 round mirror, #3 man on the beach, #11 car screen, #26 red jeep with a spare wheel, #2 bicycle wheel, #8 umbrella, #14 friends on the promenade, #18 pool, #7 sea, #13 palms, #16 #17 #21 club.
- **Kept on this Mac only** (ignored by git, real people): `server/reelsmith/fixtures/local/joins/`: frame sheets of both edits (`ref0-2.png`, `new.png`), `plan-by-hand.json`, `plan-by-agent.json` (neither names the song).
- **Types:** `npx tsc --noEmit -p tsconfig.app.json` and `-p tsconfig.node.json`. The root config checks nothing.
- After a schema change: `npm run generate:server-tool-catalog`. The tests to run are in `CLAUDE.md`.

## Facts already paid for

- Eight things took about 70 s in the first uncached run; asking for all of them in one model run is what keeps it short. Smaller SAM sizes lost the thing.
- A tool call ends at 180 s: `shotTools.ts` answers `building` at 140 s and the same plan picks the work up.
- Read clips after `applyTimelineFps`: at 60 fps every clip looked half as long.
- `clearOfPeople.ts` reads a clip's fixed transform and not its x/y keyframes, so `textOffFaces.ts` shows it each shot as framed at its middle.
- Also open from RS-1320: installing the object model on a clean Mac, and the grader.
