# The shot plan (`reels_shots_build`)

The edit people replay. Two things carry it: one shot *becomes* the next, and **the time between joins is full**: words that land on beats behind somebody's head, a card that stays while the scenes change behind it, an effect on one person only. A plan of shots and joins alone looks half made.

## 1. Watch

`reels_director_options` as always (with `find` and `seconds`). Skip the treatment and `reels_director_build`: this path has its own plan.

## 2. Hunt for things

List the **things** in the sheets, not the scenes: signs, mirrors, plates, wheels, gauges, screens, windows, boards, vehicles, towers, people whole from head to foot. Then decide what each is for:

| Join | What the footage must have |
|---|---|
| `match-zoom` | two things of one shape **seen from the same side**: round sign → round mirror, toy → the real one. A wheel from the front and one from the side do not match. Hook with it |
| `pop-in` | one whole thing in the next shot, clear of the picture's sides: a person walking, a car. It comes in over the words |
| `out-of` | a flat face in the next shot (sign, mirror, screen, window): the shot before turns out to play inside it |
| `into` | a flat face in the shot before: the camera dives through it |
| `card` | the last shot stays as a small card, over later shots too when `beats` is longer than this one |
| `whip` | anything; best out of a moving shot, with `ramp: "in"` on this one |
| `pieces` | a steady shot with clear layers (sand, house, man; sea, palms, sky). `parts` names them in the order they land over the last shot, one each half beat (`beats` for the whole build-up, at most 90% of the shot before): ground first, sky last, or the person first. Name things with a clean edge (sand, a roof, a pool, a person, the sea), not one with things in front of it (a wall behind a plant). Shots of 3 to 4 beats: something should land about every beat. `"all but car window"` lands the car with the last shot still seen through its window |
| `stay` (on a shot, not a join) | `{"thing": "man in blue shirt", "beats": 6}`: he stays, cut out, while the next scenes change behind him. Needs a person cut by the bottom of the frame, and two or three plain scenes without people after him |
| `torn` | anything: the next shot lies on the last one as a torn photo, then grows to fill the frame |
| `brush` | anything; the next shot is painted over the last one. Best early, out of a calm picture |
| `cut` | anything; carries the fast runs. After a `black` shot only `cut`, `pop-in`, `pieces`, `torn` or `brush` work |

A person who stays in one place for four beats is for words behind them and effects on or round them. Check every thing with one `reels_find_objects` call (up to 24 moments), at the second where it is biggest and stillest. Say what sets it apart ("man in plaid shirt", not "man" when there are three). Drop what is not found, or cut by the left or right edge.

## 3. Plan

**The shape** (24-32 s with a song; for a shorter reel cut the body, keep the rest):

1. `intro`, about 20 beats. The first picture is what stops the scroll: a sharp, close person or face when a good one can lead into the match zoom, never a parked thing alone if there is a choice. A `small` line is on it from beat 0, about these people: a tease, a contrast, a promise, not the place's name. Then the best match zoom by second 2, a pop-in, big words from beat 5 on, one held shot (4 beats) with words behind the person, grey on them and `liquid` round them, `paint` for its last half beat.
2. `title`, 4 beats: a wide, calm shot of the place (sky, sea, road; nobody close; not used elsewhere), never plain black. On it who, then where, on its empty part. The last line holds over the first shot of the drop.
3. `drop`: the place, the vehicle, the biggest picture. Leave `musicStart` out: the song is started so its lift falls here.
4. `body`, 16-20 beats: a join every second or third shot, one card that stays over three shots, one thing cut out over another scene.
5. `burst`, straight after the loudest part, and it has to top it: 4 shots of 0.5 beat, then 4 of 0.25, bright pictures with people or things **moving** (a jump, a splash, a laugh, a whip of the camera), never empty views or people sitting: most of them from stage 1's `faces`, the rest people in action (a dive, a dance). No words, no layers. Each cut gets a hit by itself.
6. The last shot: **everybody**, lit, 4-5 beats, `ramp: "slow"`, `part: "end"`. Take the first of stage 1's `together` and keep that moment out of the rest of the reel (its clip may open the reel at another second: it then ends where it began). The closing line lands on this shot from its second beat, big, on two lines (`|\n` between them), written for this story: it answers the first line of the reel, `yellow` on light shirts, under the faces at y 0.62-0.7, and stays over `black` of 1-2 beats. No long black: the reel is over when the faces go.

**Something new every beat or two.** Never three beats without a cut, a word, a layer, a move or an accent; the build names the gaps.

**Words** (`words`: 8-13 lines, on beats of the reel, free of the shots)
- One to three words each, written for these people and this trip. Facts only from the user's story or the picture.
- `|` splits a line into parts that land on `hits`: `"WO|RD"` in one word, `"TWO |WORDS"` between words (keep the space). `parts: "swap"` replaces instead of adding.
- `look`: `white` (the shout), `yellow` (the second voice: Hindi if the user or the song speaks it), `small` (a caption at y 0.76, above Instagram's own text), `name` (the place). `sub` puts a second language under the line.
- `behind` a thing: put the line where the head covers its lower half (the head's top edge, `at` y a little above it). A word nobody's head touches is simply in the sky: still good.
- Hold one word over two or three shots and `moves` it to a free place on each cut.
- **Big.** A shout is 0.85-0.95 of the frame wide (`size`), a second voice 0.7-0.8, only `small` lines less. Instagram's buttons sit at the right side below y 0.55: a line that touches them moves up, it does not shrink.
- White is lost on a white wall or a bright sky: use `yellow` there, or land it on the dark part.
- Never over a face: place it with `at` in the sky, a wall, the road.

**Layers** (`layers`: 2-4)
- `card`: friends' faces, `size` 0.5-0.65, over 2-3 calm shots (palms, pool, sea), with a small move on each cut.
- `circle`: 0.35-0.45, in a corner. `cutout`: a whole person over another scene, `enter: "white"`.
- Keep a layer off the subject of the shot under it, and off the burst.

**Accents**: a hit on beat 0 hides a hard cut (`negative`, `outline`, `ink`, `paint`); `shake` and `punch` mark a snare; `glitch` with `on` tears one person only. States last: `grey` for 1-2 beats at a start then colour; `grey` `on` with `liquid` `around` the same thing; `spin` and `recolour` `on` a round sign or gauge. One shot can aim at one thing.

**Sound**: the build lets the clearest laugh, cheer or splash of each few seconds be heard and says which; so start a body or intro shot on one ("heard laughter 19-21s" in the shot log) and give it 2 beats or more. `sound: "on"` asks for a shot's sound (a line somebody says), `"solo"` stops the song for one shot, `"off"` silences it. No big word lands on a laugh.

**Speed**: `ramp` `in` after a whip or cut, `out` before one, `slow` on the best action, `stutter` on a gesture. Cameras move by themselves; set `camera` only to go against the last shot.

**Do not**: show a moment twice, use a clip more than twice, put club shots over a beat long, put a flash on the last shot, end on one or two people when the footage has them all together, flip readable text. `look` stays out unless the user asks: the default is one contrast on every shot. `sfx` stays `auto`.

```json
{ "ratio": "9:16", "music": "<assetId>", "shots": [
  { "clip": "#5@0.1", "beats": 3, "part": "intro", "accents": [{ "type": "grey", "beat": 0, "beats": 1.2 }] },
  { "clip": "#12@0.1", "beats": 4, "join": { "type": "match-zoom", "from": "round sign", "to": "round mirror" }, "accents": [{ "type": "ink", "beat": 2 }, { "type": "grey", "beat": 2, "beats": 2 }] },
  { "clip": "#3@3", "beats": 4, "join": { "type": "pop-in", "to": "man" }, "accents": [{ "type": "glitch", "beat": 2, "beats": 1.5, "on": "man" }] },
  { "clip": "#24@18", "beats": 4, "join": { "type": "whip" }, "accents": [{ "type": "grey", "beat": 0, "beats": 3.4, "on": "man in plaid shirt" }, { "type": "liquid", "beat": 1, "beats": 2.4, "around": "man in plaid shirt" }, { "type": "paint", "beat": 3.4, "beats": 0.6 }] },
  { "clip": "#22@6", "beats": 4, "part": "title" },
  { "clip": "#26@13.6", "beats": 2, "part": "drop", "accents": [{ "type": "shake", "beat": 0 }] }
], "words": [
  { "text": "<a tease about these people>", "look": "small", "beat": 0, "beats": 3, "at": [0.5, 0.76] },
  { "text": "<A SHOUT |IN TWO>", "beat": 5, "beats": 2.5, "hits": [0, 0.5], "at": [0.5, 0.66], "sub": { "text": "<its answer, second language>", "beat": 1 } },
  { "text": "<one word, second language>", "look": "yellow", "beat": 7.5, "beats": 3.5, "at": [0.5, 0.29], "behind": "man" },
  { "text": "<WO|RD>", "beat": 11.5, "beats": 3, "at": [0.5, 0.24], "behind": "man in plaid shirt" },
  { "text": "<WHO THEY ARE>", "beat": 15, "beats": 4, "at": [0.5, 0.42], "sub": { "text": "<the place, if the user named it>", "look": "name", "beat": 1 } }
], "layers": [
  { "clip": "#12@4.5", "as": "card", "beat": 25, "beats": 5, "at": [0.5, 0.42], "size": 0.6, "leave": "drop", "moves": [{ "beat": 2, "at": [0.42, 0.38] }] }
] }
```

The example shows the shape, not the words: everything in `<…>` is yours to write for this story, and no bracket reaches the screen.

Beats in `words` and `layers` count from the reel's start: add up the shots before writing them. Beats in `accents` count from their shot's start, in `moves` from their layer's.

The seconds in `clip` are what shows on the shot's first beat; a pop-in, pieces, torn, brush, a whip and `into` also use the footage before it, `out-of`, `card` and a whip the seconds after the last shot's end, so leave footage on both sides.

## 4. Build, look, fix

`reels_shots_build` returns frames of every shot, join, line and layer. When it answers `building`, call it again at once with the same plan. Read the notes first: each names what to change. Then look for the wrong thing cut out (name it better, or pass its `box`), words over a face or not readable, a layer over the subject, a dark frame. Send the whole plan back with the fixes, at most twice.

Later changes: call `reels_shots_build` with no plan to get the reel's plan, change it, send it back. Of the `reels_director_*` tools only `reels_director_reshape` (another shape) works on these reels.

## 5. Report

The reel in one line, its length and song. If the footage was short of joins, name one or two shots to film next time ("something round close up, then the wheel from the same side"; "hold the phone still while a friend walks through the whole frame").
