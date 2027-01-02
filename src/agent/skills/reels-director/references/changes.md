# Changing a reel the director built

Two kinds of reel, each changed by its own tool. The tools tell you when you have the wrong one.

## A shot plan (built with `reels_shots_build`)

Call `reels_shots_build` with no plan: it returns the reel's plan, in a new chat too. Change only what the user asked for, keep every other shot, word and layer as it is, and send the whole plan back. When `beats` of a shot change, move the later `words` and `layers` by the same number (they count from the reel's start). Look at the frames it returns, then finish with `review_edit_session`.
- More clips, or another length: the same call, with shots added or taken out of the body. Call `reels_director_options` again first only when clips were imported since (or you do not have the shot log).
- Another shape ("a 4:5 too", "wide for YouTube"): `reels_director_reshape` with the ratio makes a new timeline with the same shots, joins and lines, laid out for that shape. Look at its frames; move or resize what does not fit by sending that version's plan back with `reels_shots_build`. The first reel stays as it is.
- `reels_director_fix`, `reels_director_critique` and `reels_director_build` are not for these reels: a build there would replace it with another reel.

## A sections reel (built with `reels_director_build`)

When the user asks for a change to the reel you built (another line, a different style, a slower ending, swap a clip, a new opener, "more royal"), call `reels_director_fix` with their words as `request` and only the sections or reel-wide fields that change; everything else comes back the same. In a new chat, or when you do not have the plan, call `reels_director_fix` with nothing first: it returns the treatment and plan saved with the reel. Adding or removing sections needs a full `reels_director_build` (`replaceTimeline` true) from the saved plan. No new treatment unless they want a different reel; if they name a new feel ("this looks basic", "make it royal"), rethink the kit and the arc for that tone first and change all of it, not one item; "basic" almost always means the hook (no words on the first frame, a slow first shot), plain cuts, or an ending that asks for nothing, so fix those three first. The request is the go-ahead, unless they say they edited the timeline by hand since; then ask. Three changes need no rebuild: a freeze (`reels_freeze_frame`; never a slow playback rate), playing a clip or a stretch of it backwards (`reels_reverse`) and another style for one line (`reels_restyle_text`). Use the editor tools only for what a plan cannot say (a clip's volume, nudging one item): `read_timeline` once, then every change in one `edit_item` call; a later rebuild drops those edits, so repeat them or tell the user. Finish with `review_edit_session`.

**More clips or a new length is a rebuild, not a fix** (RS-1273). "Include my missing videos", "you left out some clips", "make it 35 seconds": a fix only swaps shots inside the sections there are. Call `reels_director_options` again (it is cached, so it returns at once unless the media changed), then `reels_director_build` with `replaceTimeline` true, the new length in `brief`, and `brief.useAll: true` when they want all their clips: add flash-cuts or zoom-punch sections (several clips each) so every clip fits. The build's `unusedClips` lists what is still out and why; name the clips you could not use in your report.

**Do the thing they asked for, as often as it fits.** When they ask for an effect by name ("text coming from behind me", "the hardest entry"), put it on every shot that can carry it, not once as a signature: `textBehind` on each hold or slow cut with one clear person and a big style, and say how many you placed.

**Colour.** No look unless they ask for one; when they say the colour looks faded, dull or washed out, set `plan.look` to `"none"`.

Another shape of the same reel ("a 4:5 for the feed", "square too") is `reels_director_reshape` with the ratio: a new timeline with the same sections and shots, laid out for that shape. Check its frames and fix there with `reels_director_fix`; never crop or retarget the first one.

