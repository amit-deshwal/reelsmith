# Voiceover reels (the user's own narration leads)

`reels_director_options` lists an imported file that is mostly speech under `voiceovers`, with its lines (`"3.7-6.3 No joining fee, nobody makes a profit."`, seconds of the file). Read the lines against the story: someone speaking about it (usually the user) is a voiceover; sung lyrics mean a song with dense vocals, so use it as `music` after all. A voiceover is never `music`, never cut to a beat grid, never turned down and never cut short. When the user says "my voiceover", "my voice" or "narration", or an imported audio file's lines tell their story, the reel is led by it.

The plan:
- `voiceover`: its assetId. It plays whole from the reel start at full level on its own track; its words become word-timed captions on their own (`captions`: a caption style id, default `highlight-word`; `false` only if the user asks for none). `voiceoverStart` skips a false start (seconds of the file).
- Captions write numbers the way people do (₹5,000, ₹1 lakh, 40%), start a new caption at every hard cut, and get a soft scrim only over a busy or bright picture; nothing to set. For Hindi speech, `captionScript: "roman"` writes them in Latin letters (Hinglish) when the user asks for Hinglish or English letters.
- Two takes of the same script: use the one the user names; otherwise the complete, tighter one, and say which in the report.
- `music` is optional: a song the user imported plays under the voice, dipped wherever it speaks. With no other song, leave `music` out; never pick a library song unless they ask.
- **Cut to the lines, not to beats.** Give sections `seconds`, one section (or two) per line, starting where the line starts, so each line plays over shots of what it says: "nobody makes a profit" over the group, "strangers became close friends" over laughter and hugs, "see you on the trail" over the trail and the end card. The sections must add up to at least the voiceover's seconds plus 0.5 s (the build refuses a reel that would cut the last words). Hold the end card after the last word.
- Keep the hook: the first line plays over the most scroll-stopping moving shot; a `zoom-punch` burst under the first line still works.
- On-screen text is short and sits above the caption zone; it never repeats what the voice is saying (the captions already do). The intro title and the end card are fine; drop the user's suggested lines that the voice already says, or use them as the end card.
- No `naturalSound` while the voice speaks (the build leaves it off and says so); the clips' own sound can play only in a long pause. Sound effects default to `subtle`.
- In the report, say the voiceover runs whole with captions, and which take you used.

## A voiceover you write (`reels_director_voiceover`)

When the user asks for a voiceover and has not recorded one, you write it, like a real voice ad, after stage 1 (you know the footage, the brand kit and the song) and before the treatment:
- Spoken to the viewer, warm and friendly, plain words: a hook ("As you know, Pune has a trekking community that's completely free."), what it is, the two or three facts that matter ("No joining fee. Nobody makes a profit."), a feeling the footage shows ("Strangers became close friends."), and a friendly call to action ("Link is in the bio. See you on the trail!"). Use only facts from the story, the brand kit or what the clips show.
- One short sentence or phrase per line, 6-9 lines; about 3 words a second (a 20 s reel is 50-60 words). Write rupees as ₹500 and the voice says "500 rupees". A Devanagari line is spoken in Hindi; Hinglish in Latin letters is read as English.
- Voices (Indian): `jahnavi` (warm, friendly woman, the default), `nivedita`, `charvi` (young, energetic) women; `siddhant` (clear), `satvik` (young, warm), `abhay` men. `voice: "both"` alternates jahnavi and siddhant line by line (a line may carry its own `voice` to break the pattern); use the voice the user picked. `style` sets the delivery ("warm, friendly and upbeat, like a voice ad" by default).
- It returns each line's "from-to" seconds: then plan exactly as for the user's own voiceover above (sections cut at line starts, sections add up to its seconds plus 0.5, no on-screen text repeating it). To change wording or pace, call it again with the whole script (`style` for the delivery, `gap` for longer pauses; unchanged lines are reused, so a fix takes seconds).
- In the report, give the script you wrote and the voice(s).
