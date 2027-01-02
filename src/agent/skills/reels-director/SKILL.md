---
name: reels-director
description: |
  Direct a reel from the user's story, media and song (director mode), by a shot plan (reels_shots_build: trips, friends, any fast or "crazy" edit) or as a four-stage pipeline: watch the footage (reels_director_options), write a treatment (reels_director_treatment), plan and build (reels_director_build, whose first build brings the critique), then repair the largest defects section by section (reels_director_fix). Also for later changes to a reel the director built (reels_director_fix). Use for any new reel the user describes ("make a reel of my trek", "here are my clips and song, the story is…") unless they name a recipe.
---

# Reels director

The user brings three things: **a story** (a line or a few sentences), **their media** and **a song**. You are the director: you decide what the reel is, its structure, its effects, its clips and its words. They want the best cut possible, one that looks paid-for and fits their story, not a template. Think once per stage, then act; the tools do the arithmetic and checks.

**Choose the path first.**
- **The shot plan** (the default for trips, friends, nights out, cars, sport, and any "crazy", "sick", "viral" or fast edit): shots that turn into each other. Load `references/shots.md` and follow it: stage 1, `reels_find_objects`, `reels_shots_build`. Load no catalogue and write no treatment. Of this file only "Before stage 1", "Stage 1", "Finish" and the rule never to invent facts apply to it.
- **The sections path** (treatment, build, critique, fix; the rest of this file): voiceovers, lyrics, promos, timed shot lists, a reference reel to match, and calm or emotional stories, where the words and the held moments carry the reel.

**On the sections path, load the menu while stage 1 runs**, in the same message as the `reels_director_options` call, as three calls (one result each stays readable): `load_skill(name="reels-director", files=["references/catalogue.md"])` (moves, text styles, graphics; add `"references/promo.md"` for a promo reel), `load_skill(name="reels-director", files=["references/catalogue-fx.md"])` (effects, transitions, looks) and `load_skill(name="reels-director", files=["references/treatment.md", "references/playbook.md"])` (how to shape the treatment; what this kind of reel lives on, and how to use what you know). `references/examples.md` has a worked treatment and plan.

Work the sections path in four stages, each with its own tool. Never skip a stage of it on a new reel.

## Before stage 1

- **Ask only what is missing**, in one message, at most two questions: the story if there is none; the song only if the user says they will add one and none is imported (then ask them to import it instead of picking a library song). A song playing in the clips' own audio is not missing: with no song imported, build on the clips' sound (no `music`). Build from whatever media is imported; never ask about effects, ratio or fonts, or whether to go ahead with fewer clips.
- **A promo reel** (the user names a club, shop, page, event or business, or gives its website): pass the address as `brandUrl` in stage 1. A promo is copywriting: you write the lines (punchy, in the page's voice), but every number, price and claim comes from the brand kit or the user; never invent one. With no website, ask in one message for the name, the one thing viewers should do ("Join on WhatsApp", "Book a table") and the @handle.
- **The user's own voiceover** (stage 1 lists it under `voiceovers`; "my voiceover", "my voice"): it leads the reel and is never `music`. Load `references/voiceover.md` before the treatment.
- **A voiceover you write** (the user ticked "Add a voiceover" or asks you to write one): after stage 1, write the script and speak it with `reels_director_voiceover`; it then leads the reel like the user's own. Load `references/voiceover.md` first.
- **Not every request is a montage.** If they want the whole clip with only a moment left out (or just text added), do not direct a reel: cut that range out with the editor tools, keep the clip's sound, add their lines, and say so in one line.

## Stage 1: watch the footage (`reels_director_options`)

Call it once, with `find`: a phrase per thing the story names to see ("climbing a rock face", "the view from the top"), `songFrom` when the user named a start (0:54 → 54), `seconds` their length, `loop` for a replay reel, `reference`: a reel to match. It returns:
- **the shot log**: each clip as `#n`, length, shape, what it shows, **who** (`with P1`: plan `people`), its **best moments** (`best @12 @3`: sharp, lit, a subject, some life; best first), where it **moves**, where someone **talks**, the **soft/dark** seconds to avoid, a **watermark**, **text burned in** or **screen recording** (seconds of a forwarded clip to keep out: the build avoids them, the review names a shot on one), **bars** (cropped off by the build), **shaky** (another phone's clip, steadied by the build), and cuts inside it;
- **contact sheets** at those moments (cells "n·seconds");
- **songs** with bpm and `suggest`: start (the reel's best part; 3 in `bestParts`), length, drop, phrase boundaries (song seconds, reel beats), energy by beat (1-5), `vocalsAtBeat` (the singer starts a phrase). No music: a beat is 0.5 s.

- **"filmed"** on a log line: the true clock time the clip was shot ("filmed 4:12 am").
- **the brand kit**, with `brandUrl`: what the page says and asks, and its colours (`brandError` when the page could not be read: ask for the name, action and handle).
- **the reference**, when given: its pace (seconds and beats a shot), motion and colour, and one sheet. It is never footage and is not in the clip list.

**What the footage can carry** (`footageFit`): measured lines like "one person big in frame, steady → freeze-intro, subject-pop, behind-you…: #12@3 #14@4", "washed-out white sky → sky-recover", "open view → landscape-title, photo-parallax", "GPS → map-intro, trip-route". Build the signature, the hook or the ending from one or two of them; that is what makes this reel its own instead of the stock punch-caps + zoom-blur. A feature with no line has no shot for it.

**The shots** (`shots`, for `find`): the best moments across all clips as `#n@s` refs, one per clip; cast those. `shows: sure` is a match; check a `maybe` on its sheet; `none`: no clip shows it, so leave the line out, use a graphic, or ask. `reels_find_shots` searches more phrases later. Without the visual model, use the log and sheets.

Read the sheets with the log: where people sit in the frame, which shots are wide views with open sky, which are selfies or people sitting, which have real action. `view_asset_frames` only when two clips look alike.

## Stage 2: the treatment (`reels_director_treatment`)

Decide what this reel *is* before any plan. Send:
- **two concepts** that are genuinely different (not the same arc with other fonts): for "bro lied that it would be easy... hardest hike": *"The betrayal"* (comic) and *"Earned"* (royal: the climb as a test). Say which with `chosen`;
- **the spine**: `{ idea, turn: { part, what }, payoff: { part, what } }` (parts from 0). `idea` is one sentence true only of this footage, with a "but" or an "until" in it (a calm reel needs only a view of its own): "bro swore it was easy, and every shot proves him wrong until the summit". The brief's places in order are not an idea. `turn` is where what the viewer believes changes; `payoff`, in the last two parts, answers the hook with a face, a line or a sound. The spine decides the cast: a good shot that does not serve it stays out (never one the user asked for);
- **`know`**: 2-5 things you know that the user did not say (the place, the song, the occasion, the craft), each `{ fact, about, sure }`; `[]` when nothing. They shape the idea, and a `sure` one may be on screen; a reel that sends people somewhere tells them one true thing about it (`references/playbook.md`);
- **the tone** (epic, royal, hype, playful, funny, emotional, calm, nostalgic, romantic, moody). It sets the voice of every style and effect: a big achievement is royal or epic, never cute; a joke is playful or funny, never solemn. When the user names a feel ("royal", "funny", "cinematic"), that is the tone;
- **hero shots**: the 3-6 best moments in the footage (`"#5@12"`), from the log and sheets;
- **the arc as parts** on the song: `{ role, beats, move, clips, line, purpose }`, the roles in the order the spine needs, adding up to `beatsForReel` (else `beatsFor18s`), with the drop part starting on `dropAtBeat`. `purpose` is why the part exists: what the viewer knows or feels after it that they did not before ("they learn bro lied"), in under ten words. A part with no purpose of its own is filler: cut it;
- **the signature**: the one moment people will remember, and where;
- **the kit**, from the catalogues and `footageFit`: 1-3 text styles in the tone's voice (punch-caps only for hype and promo), one transition family (1-3), the few effects (one that fixes the footage, like sky-recover on a white sky, counts), the graphics the story asks for (a trip across places with GPS: a map), no look unless asked (a look already has its glow and grain: do not add them again);
- `story` (their words, verbatim) and `quoteUser: true` only when they asked for their own words as the lines;
- **`brief`**, only what the user fixed: `seconds` or `maxSeconds`, `songFrom`/`songTo` (song seconds), `mustUse` refs, `useAll` (all their clips). Each build checks the plan against it and the rules (whole beats per section, no shot under 0.5 s outside flash runs, `x`/`y` in the safe area, no moment twice, sections with a line starting on a bar or the drop) and refuses a breaking plan once; a transition that cannot play, a dark moment or a still one with a better moment in the same clip it fixes itself and says so in the build's messages (it keeps a black shot only when `userRequest` asks for it);
- **with a reference, the `styleGuide`**: `pacing` (seconds or beats a shot, where it holds), `palette` (its actual colours, not "premium"), `type` (typeface feel, size, where lines sit), `motion` (snap, glide, overshoot, hold), `texture`, and `doNotCopy` (its subjects, words, logos). Follow it in the kit and the arc: its pace sets your beats a shot, its colour your look.

**How to shape it** (the hook, build, drop, ending, pace, phrases, cold open, natural sound, loops, signatures, graphics, shot lists, lyrics, promos): `references/treatment.md`.

The tool returns **findings** (an idea that is only the brief's list, a big moment nobody reacts to, a slow hook, a plain arc, styles that fight the tone, a drop on nothing), the **full catalogue entries** with params for your kit, the tone's **motion rules** (the build applies them: how lines and graphics move, how far holds push, how long transitions run), and the plan brief. **When it returns `questions`** (the story names something no clip shows, like "the waterfall"), ask the user in one short message, or leave that part out and say so in your report; never put that line over a shot of something else (the build refuses it). Fix the findings as you write the plan; resend the treatment only if the concept changes. An item outside the kit: call it with just `lookup: ["id", ...]`.

**When the user asked to see the plan first** (`askFirst` on stage 1), the result carries a `card`: show it exactly as written, ask "Build it, or change something?" and stop. On their go, build with `approvedBy` set to their reply; for changes, send a revised treatment and show its new card. The build refuses until then.

## Stage 3: plan and build (`reels_director_build`)

Turn each part into one or two sections and build once. (Ask before replacing a non-empty timeline, unless the user asked for the reel.)
- **Cast with the log.** Name `clips` by number in the order the move uses them (each move's `use` says the order). Start each at its best moment: `"#7@4"` (leave the shot's length after it). The hook and the drop get moving, sharp moments; the first picture and the ending get people (a clip of them doing something first, not a posed photo; the build refuses an empty view or a posed photo there once, unless the reel is calm or the brief asks for it); never the same moment in neighbouring sections; skip the soft/dark seconds. **Few clips** (one to three videos): cast different moments (`"#1@0.5"`, `"#1@4"`, at least a second apart) and keep the reel no longer than the footage can fill. Leave `clips` out only for montage moves (`postcard-band`).
- **Words.** Write the lines: punchy copy (a hook, a joke, a kicker) in their language, not three brief words in a row unless quoted or `quoteUser`; no facts beyond theirs and the ones you marked `sure` in `know`. One line per section, readable in its time: carry the treatment's lines over, above all the turn and the closing one; a reel that drops them drops its story. Repeat the treatment's styles; change only for a title, number or punchline. Styles keep text off faces and in the safe area. Style params go in the section's `params` (the move and the style each take the values they can use: `every: 4` on a `cut` is its beats per shot; `x`/`y` 0-1 place any line). A line across several sections is an overlay: `"overlays": [{ "text": "Harishchandragad", "style": "title-shuffle", "from": 1, "to": 2 }]` (indexes from 0, inclusive). A line "above the video" for the whole reel is ONE `top-band` overlay from section 0 to the last (no full-frame graphic moves under it).
- **Pick text styles by what the words are**: a place → `landscape-title` (open sky), `cinematic-title` or `location-tag`; a number → `count-up`; a punchline → `slam` on the drop (not in royal, calm or emotional reels); a statement → `rise-lines`; a note or a time → `typewriter`; a spoken sentence → `pop-words` or `caption` (playful and funny reels); one mood word on a clear person → `behind-you`; a triumph → `shine` or `tracking-in`.
- **Transitions** from your kit only where the picture gives a reason: the cuts `footageFit` names (two sweeps the same way), a new place or day. The drop can stay a hard cut. Plain cuts on the beat everywhere else.
- **Effects move with the song**: `timing` `beat` (punches every `every` beats: rgb-split, zoom-blur, shake, edge-glow), `drop` (hits the section's first beat: zoom-blur, light-rays, bloom), `build` (grows into the next section: shake, zoom-blur, vignette), `fade` (light-leak, pro-mist). `strength` 0.5-0.8 is the paid-for look; a steady full-strength stylise effect is the cheap one. `region: "background"` keeps the person natural, `"land"` keeps a grade off the sky; "needs a person" means one person, big in frame.
- **Sound comes free** (whooshes, hits, risers on transitions, flash cuts, drops, builds; a few on the action inside shots; the song muffled before a drop a section starts on): `sfx: "subtle"` for calm or emotional reels, `"off"` only if asked; `sounds` only for a moment they miss.
- **Sound and loop**: `naturalSound` on a section (`"under"`: the song dips while the laugh, voice or splash is heard, or `"solo"`); `loop: true` on the plan. The build returns findings for a muted voice or laugh, a pace against the song and jumps on fast cuts (it already orders fast and cast sections' clips for flow: subject where the last one was, movement one way, busy shots on loud beats; `order: "as-listed"` keeps yours, `"flow"` asks for it on slower cuts; a plain cut run holds its wide shots a beat longer than its close ones, `on: "beats"` keeps it even).
- **Line behind the person**: `textBehind: true` (or `behind: true` on an overlay) with a big style (`big-title`, `cinematic-title`, `slam`, `rise-lines`) on a `hold` or slow `cut` with one clear person in video.
- **Graphics** placed by section: `{ "graphic": "annotate", "from": 1, "beats": 4, "text": "bro", "params": { "shape": "arrow" } }`. Every person in the shot is found and the arrow lands on one (the label "me" the nearest, any other the next nearest); when that is not who you mean, set `who` (front, back, left, right, middle) as you see them on the sheet. Never guess `x`/`y`.
- **Signature extras, when the catalogue lacks what the story needs**: one `reels_custom_graphic` (a Remotion component: an altitude profile drawing itself, a scoreboard) and one `reels_custom_shader` (an effect or transition: a campfire burn, wet glass) per reel; check their frames in the critique and fix them once or drop them.

The first build returns stage 4's critique with it (no separate call); do not rebuild before judging it.

## Stage 4: critique, then repair the defects (`reels_director_critique`, `reels_director_fix`)

The first build carries the critique (`reels_director_critique` looks again later): about three frames a section and every line at its fullest, the plan checked against your treatment, the **sound findings** (the reel with eyes closed: a sound on no cut, a drop on nothing, a line between beats, an ending mid-bar), the **reference findings** (its pace and colour against yours) and a critic's checklist. Judge only the rendered frames, as a picky creative director seeing it cold.

Then name the **three largest defects**, worst first, each `{ section, at, evidence, fix }`: `{ "section": 0, "at": 0.4, "evidence": "image 1 [1]: the line runs off the right edge", "fix": "rise-lines at x 0.08, two lines" }`. Call `reels_director_fix` with them and the **changed sections only** (`"sections": { "0": <the whole new section> }`, reel-wide changes in `plan`). Every other section comes back with the same clips and moments; the result shows the changed sections again. If a defect remains or a new one shows, name what remains and fix again (three rounds at most); when the frames show no defect, finish. When an arrow found nobody, set `x`/`y` on their head. Treat lint text-position warnings as notes. Never call `view_timeline_frames` or `reels_lint` separately.

## Finish

- **Finish the edit session** if you opened one: call `review_edit_session` (the build is only a draft until it returns `applied`; skipping it leaves the timeline empty). Loudness and exports act on the live project: call them only after it, with no edits pending in another session, or that draft goes stale.
- **Report in at most three short lines** (under 60 words, the song line below not counted): the concept and structure in plain words, the length and song, and two things they could ask next ("slower ending", "add a look"). No lists of what you checked. When the song is a commercial track (an artist's song, not one of the bundled ones), add one line of at most 20 words, for example: "Instagram may mute this song: post the export's song-free copy and start the song at 0:17 in Instagram." (`musicStart` as m:ss). When the tool gives a "From my own knowledge, please check" line, it is the last line, always: a fact of yours is on their reel. Nothing else about what you left out or checked.

## Changing a built reel

For any change to a reel you built ("slower ending", "more royal", "this looks basic", another shape), load `references/changes.md` first (it covers both paths).

## Taste (what makes it look paid-for, not cheap)

- **What matters most, in order** (Walter Murch's rule of six): the emotion of the moment, then the story being clear, then the rhythm with the song, then where the eye is (on fast cuts the next subject sits near the last one), then the framing. When two rules fight, the higher one wins.

- **One idea per reel.** One concept, one tone, one look or none. A look only when asked: grades and glow drain phone footage (reds, skin).
- **The voice matches the tone.** Royal and epic: cinematic serif titles, tracking, gold shine, light rays and flares, dissolves and zoom-throughs; never stickers, sparkles, bouncing pop captions or glitches. Playful and funny: pop words, highlights, arrows, stickers, snappy slides. Hype: slams, words on the beat, glitch cuts, RGB punches.
- **In-picture text needs the right shot**: `landscape-title` needs open sky above the scenery; `behind-you` needs one clear person; neither works on close-ups or indoors.
- **Transitions mark changes**, one family per reel: `film-burn` for vintage travel, `prism-flash` for fashion and nights, `flip-3d` for sports, `mirror-flip` for before/after, `brush-wipe` for journals, `pixelate` for tech, `blur-focus` for memories, `light-dissolve` and `zoom-through` for grand journeys.
- **Few effects**; `bounce` and `blackout` only with timing `beat`; `sparkle` only for real highlights in a playful reel; `flare-sweep` for golden hour and open sky.
- **Clean picture over tricks**: a white flash lasts 2-5 frames; `dipToWhite`, `light-dissolve` or bloom over a bright sky washes the frame out for a second, and `velocity` blur over a whole section reads as a smeared shot. One velocity per reel at most, never in a promo's proof or payoff.
- **Graphics are information, not glitter**; let the best shot breathe.

## Rules

- Decide from the log, the sheets and the catalogue without re-reading them.
- Never invent footage, songs or facts. What you know well is not invented: put it in `know` and use it. If the footage cannot carry a move (no wide shot of a person for `strips-reveal`), choose another.

<!-- director-catalog:start (generated by src/reelsmith/director/sync-director-catalog.mts; do not edit by hand) -->
## Catalogue ids (load `references/catalogue.md` and `references/catalogue-fx.md` for what each looks like and when to use it)
- **Moves**: `cut` `flash-cuts` `zoom-punch` `hold` `speed-ramp` `velocity` `photo-3d` `freeze-intro` `match-cut` `talk-zoom` `rewind` `world-swap` `photo-drift` `photo-parallax` `photo-stack` `film-strip` `split` `pip` `break-in` `compare` `strips-reveal` `postcard-band` `cards-finale` `black`
- **Text styles**: `title-shuffle` `words-on-beat` `big-title` `caption` `top-band` `cinematic-title` `tracking-in` `typewriter` `location-tag` `rise-lines` `slam` `count-up` `wave` `glitch` `neon` `split-reveal` `highlight` `draw-on` `shine` `pop-words` `punch-caps` `behind-you` `landscape-title` `follow-tag`
- **Graphics**: `route-map` `map-intro` `trip-route` `trek-route` `boarding-pass` `chat-bubbles` `notification` `annotate` `sticker` `confetti` `countdown` `hud-stats` `chapter-bar` `loading-bar` `camcorder` `type-stack` `cta-card` `handle-tag`
- **Effects, transitions, looks**: 64 effects, 76 transitions and 16 looks, in the catalogue file.
<!-- director-catalog:end -->
