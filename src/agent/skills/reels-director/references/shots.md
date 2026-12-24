# The shot plan (`reels_shots_build`)

The edit people replay: one shot *becomes* the next. A café sign turns into a mirror, a friend pops into the shot before his own, the beach plays on the car's screen and the camera dives in. The joins are the reel; the shots exist to feed them.

## 1. Watch

`reels_director_options` as always (with `find` and `seconds`). Skip the treatment and `reels_director_build`: this path has its own plan.

## 2. Hunt for joins

Go through the sheets and list the **things**, not the scenes: signs, mirrors, plates, wheels, screens, windows, doors, boards, lamps, vehicles, towers, people whole from head to foot. Then pair them:

| Join | What the footage must have |
|---|---|
| `match-zoom` | two things of one shape or kind in two shots: sign → mirror, plate → wheel, toy → the real one, face → face. The strongest join: hook with it |
| `pop-in` | one whole thing in the next shot, clear of others: a person walking, a car, a statue |
| `out-of` | a flat face in the next shot (sign, mirror, phone, car screen, window): the shot before turns out to play inside it |
| `into` | a flat face in the shot before: the next shot already plays there and the camera dives in |
| `card` | a next shot with an empty upper corner (sky, wall): the card sits there for its beats, never over a face. A rest between two big joins |
| `cut` | anything; carries the fast runs |

Check every candidate with one `reels_find_objects` call (up to 24 moments), at the second where the thing is biggest and stillest. Name it as anyone would, with what sets it apart: "round sign", "man in blue shirt". Drop what is not found, cut by the frame edge, or half hidden: a cut-out of half a person looks like a mistake.

## 3. Plan

- **Length**: 12-20 s, 9-16 shots. Beats are the song's; most shots 1-3 beats, one or two of 4-5 where a join needs room or a face deserves it.
- **Two shots out of three arrive with a join that is not a cut**, and never the same kind twice running. Runs of 1-beat cuts go between the big ones, so they land.
- **First second**: movement or a flash on beat 0, then the best join by second 2.
- **Drop**: the biggest join ends on it.
- **End** on people, lit, 3-5 beats, arriving with a pop-in. Never a dark or empty shot.
- **Accents** land on beats, on about half the shots, one or two each: `negative`, `red` and `outline` on beat 0 hide a hard cut; `punch` and `shake` mark a snare in the middle; `glitch` once or twice. Do not flash faces in the last shot after its start.
- **Words**: one to three in the whole reel, one to three words each. `poster` with `behind` puts one huge word behind a person or a tower: at `params.y` 0.25-0.35 the head overlaps the letters' feet and the word still reads. No captions over the joins.
- **Dark club shots**: 1-2 beats each, at a lit second from the log, at most three in a row: a strobe leaves a longer one black half the time.
- `flip` turns a shot so two matched things face one way (never with readable text in it). `look` only if asked. `sfx` stays `auto`.

```json
{ "ratio": "9:16", "music": "<assetId>", "shots": [
  { "clip": "#5@0.1", "beats": 2, "accents": [{ "type": "negative", "beat": 0 }, { "type": "punch", "beat": 1 }] },
  { "clip": "#12@0.1", "beats": 3, "join": { "type": "match-zoom", "from": "round sign", "to": "round mirror" } },
  { "clip": "#3@3", "beats": 4, "join": { "type": "pop-in", "to": "man", "beats": 1.5 }, "text": { "text": "GOA", "style": "poster", "params": { "y": 0.3 }, "behind": "man" } },
  { "clip": "#11@8", "beats": 5, "join": { "type": "out-of", "to": "car touchscreen display", "beats": 2 } },
  { "clip": "#7@4", "beats": 2, "join": { "type": "into", "from": "car touchscreen display", "beats": 2 }, "accents": [{ "type": "shake", "beat": 0 }] }
] }
```

The seconds in `clip` are what shows on the shot's first beat; a pop-in also uses the second before it, `out-of` and `card` the seconds after the last shot's end, so leave footage on both sides.

## 4. Build, look, fix

`reels_shots_build` returns frames round every join. When it answers `building`, call it again at once with the same plan. Look for: the wrong thing cut out (name it better, or pass its `box`), two things that do not meet, a word nobody can read, a black frame, the same moment twice, a note that a join became a hard cut (choose another thing or another join). Send the whole plan back with the fixes, at most twice.

Later changes: call `reels_shots_build` with no plan to get the reel's plan, change it, send it back. The `reels_director_*` tools do not know these reels.

## 5. Report

The reel in one line, its length and song. If the footage was short of joins, name one or two shots to film next time ("something round close up, then the wheel"; "hold the phone still while a friend walks through the whole frame").
