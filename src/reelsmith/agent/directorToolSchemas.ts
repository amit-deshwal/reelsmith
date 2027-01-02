// Director tool schemas (RS-1201 and on), spread into REELS_TOOL_SCHEMAS at their old position. Executors: ./reelsTools.ts.
import type { AgentToolSchema } from '../../agent/tool-schema';
import { ACCENT_TYPES, ACCENTS, CAMERAS, ENTERS, JOIN_TYPES, JOINS, LAYER_KINDS, LEAVES, PARTS, RAMP_TYPES, RAMPS, SHOT_SOUNDS, WORD_LOOKS } from '../../../shared/reelsmith/shotPlan';
import { VOICES } from '../../../shared/reelsmith/voiceScript';

const box = { type: 'array', items: { type: 'number' }, description: '[x, y, w, h] in shares of the picture, from reels_find_objects, when the words alone could mean two things.' };
const list = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k} = ${v}`).join('; ');
const spot = { type: 'array', items: { type: 'number' }, description: '[x, y] of its middle, shares of the frame from the top left.' };
const moves = { type: 'array', description: 'Later places, each reached in a quick move on its beat (from the layer\'s start).', items: { type: 'object', properties: { beat: { type: 'number' }, at: spot, size: { type: 'number' }, turn: { type: 'number' } }, required: ['beat'] } };
const reelTime = { beat: { type: 'number', description: 'Beat of the reel it starts on.' }, beats: { type: 'number', description: 'How long it stays, over as many shots as that takes.' } };

const BRIEF_PROPERTIES = {
  seconds: { type: 'number' }, minSeconds: { type: 'number' }, maxSeconds: { type: 'number' },
  songFrom: { type: 'number', description: 'Song second the user wants it to start at.' }, songTo: { type: 'number', description: 'Song second it should end at.' },
  mustUse: { type: 'array', items: { type: 'string' } },
  useAll: { type: 'boolean', description: 'The user asked for all their clips ("include all my videos", "you missed some of my clips"): every clip of a second or more must be cast.' },
};

export const DIRECTOR_TOOL_SCHEMAS: AgentToolSchema[] = [
  {
    name: 'reels_find_objects',
    description: [
      'Is this thing really in this shot, and where? For each moment ("#5@0.5") give the things a join could hang on, in plain words',
      '("round sign", "car screen", "man in blue shirt"). Returns each find with how sure it is, its box and its size. Call it once, with every',
      'candidate moment, before reels_shots_build: a join on a thing that is not found becomes a plain cut. Read-only.',
    ].join(' '),
    input_schema: { type: 'object', properties: { looks: { type: 'array', description: 'Up to 24 moments.', items: { type: 'object', properties: { ref: { type: 'string', description: '"#5@0.5": clip and source second.' }, things: { type: 'array', items: { type: 'string' }, description: 'One to four things to look for.' } }, required: ['ref', 'things'] } } }, required: ['looks'] },
  },
  {
    name: 'reels_shots_build',
    description: [
      'Build a reel from a shot plan as one undo step: shots back to back on the beat, each with how it joins the one before; words and layers on their own beats over them (references/shots.md first).',
      `Joins: ${Object.entries(JOINS).map(([k, v]) => `${k} = ${v}`).join(' ')} Accents land on a beat, on the whole picture, \`on\` one thing or \`around\` it: ${list(ACCENTS)}. Ramps: ${list(RAMPS)}.`,
      'Returns frames of every join and shot. It may answer `building` while it follows the things named: call it again at once with the same plan.',
      'To change the reel, send the whole plan again with the change (finished work is kept). With no plan it returns the plan of the reel on the timeline.',
    ].join(' '),
    input_schema: { type: 'object', properties: {
      replaceTimeline: { type: 'boolean', description: 'True once the user has agreed to replace a timeline that is not one of these reels.' },
      story: { type: 'string', description: "The user's own words about this reel, copied exactly, with any place they have named since. Place names on screen are checked against it." },
      plan: { type: 'object', properties: {
        ratio: { type: 'string', description: '9:16 (default), 4:5, 1:1 or 16:9.' }, music: { type: 'string', description: 'Song assetId.' },
        musicStart: { description: "Leave out: with a shot of part drop, the song is started so its lift falls there. Else a second of the song, 'firstDownbeat' or 'fromStart'." }, look: { type: 'string', description: 'A look id, only when the user asks for one (default: one contrast and vignette on every shot).' }, sfx: { type: 'string', enum: ['auto', 'subtle', 'off'] }, sound: { type: 'string', enum: ['auto', 'off'], description: 'auto (default): the clearest laughs, cheers and splashes of the shots are heard, the song low under them.' },
        shots: { type: 'array', items: { type: 'object', properties: {
          clip: { type: 'string', description: '"#5@0.5": the clip and the source second shown on the shot\'s first beat; "black" for a title pause or end card.' }, beats: { type: 'number' }, part: { type: 'string', enum: [...PARTS] }, speed: { type: 'number' }, ramp: { type: 'string', enum: [...RAMP_TYPES] }, camera: { type: 'string', enum: [...CAMERAS] },
          sound: { type: 'string', enum: Object.keys(SHOT_SOUNDS), description: `The clip's own sound: ${list(SHOT_SOUNDS)}.` },
          flip: { type: 'boolean', description: 'Mirror the shot, so two matched things face the same way (never with readable text in it).' },
          join: { type: 'object', properties: { type: { type: 'string', enum: [...JOIN_TYPES] }, parts: { type: 'array', items: { type: 'string' }, description: 'pieces: 1 to 6 things of this shot in the order they land; "all but car window" is everything except that thing.' }, turn: { type: 'number', description: 'torn: degrees askew.' }, from: { type: 'string', description: 'The thing in the shot before.' }, to: { type: 'string', description: 'The thing in this shot.' }, fromBox: box, toBox: box, beats: { type: 'number', description: 'Beats it takes (defaults: match-zoom 0.85, pop-in 1, out-of and into 1.5, card 3; a card may outlast its shot).' }, at: spot, size: { type: 'number', description: 'card: its width, share of the frame.' }, moves }, required: ['type'] },
          stay: { type: 'object', description: 'One thing of this shot (usually the person) stays where it is, cut out, while the scenes behind it change.', properties: { thing: { type: 'string' }, beats: { type: 'number', description: 'Beats after this shot ends (default: to the end of the next shot).' } }, required: ['thing'] },
          accents: { type: 'array', items: { type: 'object', properties: { type: { type: 'string', enum: [...ACCENT_TYPES] }, beat: { type: 'number', description: 'From the shot\'s start.' }, beats: { type: 'number', description: 'How long it lasts.' }, on: { type: 'string', description: 'Only on this thing of the shot.' }, around: { type: 'string', description: 'On everything but this thing.' } }, required: ['type', 'beat'] } },
          text: { type: 'object', description: 'A line in one of the caption styles, tied to this shot; prefer `words`.', properties: { text: { type: 'string' }, style: { type: 'string', description: 'poster (one huge word across the frame) or a text style id: slam, punch-caps, big-title, pop-words...' }, params: { type: 'object', additionalProperties: {} }, behind: { type: 'string', description: 'A thing of this shot the words go behind.' } }, required: ['text', 'style'] },
        }, required: ['clip', 'beats'] } },
        words: { type: 'array', description: 'Words on their own layer, free of the shots.', items: { type: 'object', properties: {
          text: { type: 'string', description: '"|" splits it into parts that land one after another: "PAR|TY".' }, ...reelTime,
          hits: { type: 'array', items: { type: 'number' }, description: 'Beat of each part from the words\' start.' }, parts: { type: 'string', enum: ['build', 'swap'] },
          look: { type: 'string', enum: Object.keys(WORD_LOOKS), description: list(WORD_LOOKS) }, color: { type: 'string' }, at: spot, size: { type: 'number', description: 'Width of the widest line, share of the frame.' }, turn: { type: 'number', description: 'Degrees; -90 runs up the side.' },
          sub: { type: 'object', properties: { text: { type: 'string' }, look: { type: 'string', enum: Object.keys(WORD_LOOKS) }, beat: { type: 'number' } }, required: ['text'], description: 'A second line under it, often another language.' },
          behind: { description: 'The thing the words go behind in every shot they cross, or [{ "shot": 2, "thing": "man" }] (shots count from 0).' }, moves,
        }, required: ['text', 'beat', 'beats'] } },
        layers: { type: 'array', description: 'Clips over the shots, on their own time; two or three may be up at once.', items: { type: 'object', properties: {
          clip: { type: 'string' }, as: { type: 'string', enum: Object.keys(LAYER_KINDS), description: list(LAYER_KINDS) }, thing: { type: 'string' }, box, ...reelTime, at: spot, size: { type: 'number', description: 'Its width, share of the frame.' }, turn: { type: 'number' }, speed: { type: 'number' },
          enter: { type: 'string', enum: [...ENTERS] }, leave: { type: 'string', enum: [...LEAVES] }, front: { type: 'boolean', description: 'Over the words.' }, moves,
        }, required: ['clip', 'as', 'beat', 'beats'] } },
      }, required: ['shots'] },
    } },
  },
  {
    name: 'reels_director_options',
    description: [
      'Director stage 1 (the user gives a story, media and a song; you direct the reel): watches the footage (up to about a minute and a half)',
      'and returns the shot log (each clip numbered #1, #2... with its best moments, where it moves, talks or goes soft), contact sheets taken',
      'at those moments, and the songs with bpm, drop and a timing suggestion. With `find` (short phrases for what the story names to see) it',
      'also returns the best matching moments for each as ready "#n@s" refs (`shots`). Call once, then write the treatment (reels_director_treatment).',
      'With many clips it may answer `watching` (not every clip is read yet): call it again at once with the same arguments. More than 60 clips: it lists the best 60 and says which were left out (`leftOut`).',
      'With `reference` (an imported reel the user wants theirs to feel like) it also measures that reel (pace, colour, motion), shows one',
      'cell a shot of it, and leaves it out of the clips. With `brandUrl` (a promo reel) it also reads that one page for its brand kit.',
    ].join(' '),
    input_schema: { type: 'object', properties: {
      reference: { type: 'string', description: 'Optional: assetId or file name of an imported reel to match in pace and look (never cast as footage).' },
      askFirst: { type: 'boolean', description: 'True when the user wants to approve the treatment before the build (the treatment then returns a card to show them).' },
      brandUrl: { type: 'string', description: 'Optional, for a promo reel (a club, shop, page or event): the web address the user gave (e.g. "punetrekkers.org"). Returns its brand kit: name, tagline, lines, facts, actions, links and colours, whose words you may then put on screen.' },
      songFrom: { type: 'number', description: 'Song start in seconds when the user named one (e.g. 54 for 0:54). The phrase grid and per-beat energy then align with that window.' },
      seconds: { type: 'number', description: 'The reel length the user asked for ("a 15 s reel" 15); default about 18. Each song\'s bestParts are chosen for this length.' },
      loop: { type: 'boolean', description: 'True for a reel made to replay: bestParts then favour a part whose end flows back into its start.' },
      find: { type: 'array', items: { type: 'string' }, description: 'Up to eight short phrases for what the story names to see ("climbing a rock face", "friends laughing at camp", "the view from the top"): the visual model returns, for each, the best moments across the clips (one per clip) marked shows sure, maybe or weak, with `none` when nothing shows it. Same as reels_find_shots, in this one call.' },
    } },
  },
  {
    name: 'reels_find_shots',
    description: [
      'Which clips show this? Give up to eight short phrases (what a shot should show: "climbing a rock face", "friends laughing around a fire",',
      '"the view from the top") and the visual model returns, for each, the best moments across the numbered clips as ready "#n@seconds" refs,',
      'one per clip so the answers are different shots, each marked `shows` sure, maybe or weak. Stage 1 takes the same phrases as `find`;',
      'use this for anything else later (a part or a line you add while planning or fixing). Cast the sure refs in the plan\'s clips and check a',
      'maybe on its sheet cell. When even the best is weak (`none`) the footage does not show it: leave the line out, use a graphic, or ask.',
      'A phrase that names a sound (laughing, cheering, a splash, a shout) also gets `heard` refs from the clips\' own sound.',
      'Read-only; needs the visual model (it says when it is missing).',
    ].join(' '),
    input_schema: { type: 'object', properties: {
      queries: { type: 'array', items: { type: 'string' }, description: 'One to eight short phrases, in plain words, each describing what one shot should show.' },
      limit: { type: 'number', description: 'Moments per phrase, 1 to 8 (default 4).' },
    }, required: ['queries'] },
  },
  {
    name: 'reels_director_voiceover',
    description: [
      'When the user asks for a voiceover written by you (no recording of their own): after stage 1 and before the treatment, write the',
      'script and this speaks it with the local voice model (free, offline, Indian voices; the first call installs it, about 5 GB) and adds',
      'it to My Media with every word timed. Takes about 12 s plus 5 s a line. Returns assetId, seconds and each line\'s "from-to" seconds:',
      'pass assetId as plan.voiceover and cut to the lines. Lines in Devanagari are spoken in Hindi. Call again with the whole script to',
      'change it (unchanged lines are reused).',
    ].join(' '),
    input_schema: { type: 'object', properties: {
      script: {
        type: 'array', description: 'The lines, in order, one short spoken sentence or phrase each (about 3 words a second; a 20 s reel is 50-60 words in 6-9 lines). A line may be { text, voice } to give it its own voice.',
        items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { text: { type: 'string' }, voice: { type: 'string' } }, required: ['text'] }] },
      },
      voice: { type: 'string', enum: ['both', ...VOICES.map((v) => v.id)], description: `Indian voices: ${VOICES.map((v) => `${v.id} (${v.label.split(', ')[1]})`).join(', ')}; default jahnavi. both = jahnavi and siddhant take turns, line by line.` },
      voices: { type: 'array', items: { type: 'string' }, description: 'With voice both: the two voices that take turns (default jahnavi, siddhant).' },
      style: { type: 'string', description: 'How the lines are said, in a few words (default "warm, friendly and upbeat, like a voice ad"; e.g. "calm and heartfelt", "excited and fast").' },
      gap: { type: 'number', description: 'Pause between lines in seconds, 0.1-1.5 (default 0.3).' },
    }, required: ['script'] },
  },
  {
    name: 'reels_director_treatment',
    description: [
      'Director stage 2, before any plan: decide what the reel is. Give two different concepts and pick one, its spine, the tone, the hero shots, the arc',
      'on the song (parts with role, beats, move, clips and the line each carries), one signature moment and a small kit from the menu in the',
      'reels-director skill (text styles, transitions, effects, graphics, look). Returns findings, the full catalogue entries with params for the kit, and how to',
      'write the plan. Changes nothing. With only `lookup` (ids), returns those catalogue entries.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        story: { type: 'string', description: "The user's story, in their words." },
        concepts: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, idea: { type: 'string', description: 'One sentence: the angle and the feel.' } }, required: ['name', 'idea'] }, description: 'At least two genuinely different concepts.' },
        chosen: { type: 'number', description: 'Index of the concept you direct.' },
        spine: {
          type: 'object', description: 'The one idea; parts count from 0.',
          properties: {
            idea: { type: 'string', description: 'One sentence true only of this footage: not the places in order.' },
            turn: { type: 'object', properties: { part: { type: 'number' }, what: { type: 'string' } }, required: ['part', 'what'] },
            payoff: { type: 'object', description: 'What answers the hook, in the last two parts.', properties: { part: { type: 'number' }, what: { type: 'string' } }, required: ['part', 'what'] },
          },
          required: ['idea'],
        },
        know: {
          type: 'array', description: 'What you know about the place, the song, the occasion or the craft that the user did not say (2-5; [] when nothing). Shapes the idea; a sure one may be on screen.',
          items: { type: 'object', properties: { fact: { type: 'string', description: 'Rounded, in a few words.' }, about: { type: 'string' }, sure: { type: 'boolean', description: 'True only when it is settled and widely written.' } }, required: ['fact', 'about', 'sure'] },
        },
        tone: { type: 'string', enum: ['epic', 'royal', 'hype', 'playful', 'funny', 'emotional', 'calm', 'nostalgic', 'romantic', 'moody'] },
        heroes: { type: 'array', items: { type: 'string' }, description: 'The 3-6 best shots from the shot log and sheets ("#5@12").' },
        parts: {
          type: 'array',
          description: 'The arc in order, adding up to about the song\'s beatsFor18s.',
          items: {
            type: 'object',
            properties: {
              role: { type: 'string', enum: ['hook', 'build', 'journey', 'drop', 'peak', 'payoff', 'ending'] }, beats: { type: 'number' }, move: { type: 'string' },
              clips: { type: 'array', items: { type: 'string' } }, line: { type: 'string', description: 'The words on screen in this part, if any.' },
              purpose: { type: 'string', description: 'What the viewer knows or feels after it that they did not before, under ten words.' },
            },
            required: ['role', 'beats', 'move'],
          },
        },
        signature: { type: 'string', description: 'The one moment people will remember, and where (e.g. "velocity slam on #8@6 on the drop").' },
        textStyles: { type: 'array', items: { type: 'string' }, description: '1-3 text style ids.' },
        transitions: { type: 'array', items: { type: 'string' }, description: 'One family of 1-3 transition ids.' },
        effects: { type: 'array', items: { type: 'string' }, description: 'Effect ids you mean to use (few).' },
        graphics: { type: 'array', items: { type: 'string' }, description: 'Graphic ids for what the story names.' },
        look: { type: 'string', description: 'A look id, or leave it out for the footage as shot.' },
        quoteUser: { type: 'boolean', description: 'True only when the user asked for their own words as the lines ("use my words", a caption they wrote).' },
        shotList: { type: 'boolean', description: 'True when the user gave a shot list (timed shots with their own lines): it is built as written (references/shotlist.md). Detected from the story when it has three or more timed shots.' },
        styleGuide: {
          type: 'object', description: 'Required with a reference reel: what you learned from it, in concrete words.',
          properties: {
            pacing: { type: 'string', description: 'Seconds or beats between cuts, where it holds.' }, palette: { type: 'string', description: 'Its actual colours, not "premium".' },
            type: { type: 'string', description: 'Typeface feel, weight, size, where lines sit.' }, motion: { type: 'string', description: 'Snap, glide, overshoot, hold.' },
            texture: { type: 'string', description: 'Grain, glow, clean...' }, doNotCopy: { type: 'string', description: 'Its subjects, words and logos you will not copy.' },
          },
          required: ['pacing', 'palette', 'motion', 'doNotCopy'],
        },
        brief: {
          type: 'object',
          description: 'Only what the user said: the length ("a 15 s reel" seconds 15, "under 20 s" maxSeconds 20), the part of the song ("from 0:45 to 1:05" songFrom 45, songTo 65) and shots they asked for ("#3", "#5@12"). Every build is checked against it.',
          properties: BRIEF_PROPERTIES,
        },
        lookup: { type: 'array', items: { type: 'string' }, description: 'Alone: just return the catalogue entries for these ids.' },
      },
    },
  },
  {
    name: 'reels_director_critique',
    description: [
      'Director stage 4: a closer look at the built reel (about three frames a section and every line at its fullest, in sheets of eight),',
      'checks against the treatment (tone, a plain arc, no transition or timed effect, a slow hook), the sound with eyes closed, the reference',
      'reel\'s pace and colour, and a critic\'s checklist. The first build of a directed reel already returns this critique; call it only to',
      'look again at the reel as it stands (a later chat, after a reload). Name the three largest defects and repair them with reels_director_fix. Changes nothing.',
    ].join(' '),
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'reels_remember',
    description: [
      'Keep one of the user\'s preferences for every reel after this one (RS-1275). Call it when the user corrects or praises something in a',
      'reel in a way that should last ("too much zoom-blur", "the punch-caps were great", "never end on black"), never for a one-off change',
      'and never for a guess of yours. A rule on the same subject replaces the older one. Later runs get the rules in stage 1 and the critique.',
    ].join(' '),
    input_schema: { type: 'object', properties: {
      subject: { type: 'string', description: 'What it is about in a word or two, the catalogue id when there is one: "zoom-blur", "punch-caps", "ending", "captions".' },
      rule: { type: 'string', description: 'The rule in one line, as an instruction: "no zoom-blur on climbing shots", "punch-caps on every shot of a promo".' },
      reason: { type: 'string', description: 'Why, in the user\'s terms, if they said: "it smears the faces".' },
      reel: { type: 'string', description: 'A few words naming this reel ("Goa trip"); default: the start of its story.' },
    }, required: ['subject', 'rule'] },
  },
  {
    name: 'reels_director_reshape',
    description: [
      'The directed reel in another shape (4:5 for the feed, 1:1, 16:9...), as a new timeline next to it: the same shots, moments, joins,',
      'lines and beats, laid out again for that canvas (text, graphics, crops on the subject, safe area), not a crop of the first. The first',
      'reel is unchanged. Works on both kinds of reel (sections and shot plans). Returns frames of the new version.',
    ].join(' '),
    input_schema: { type: 'object', properties: { ratio: { type: 'string', enum: ['9:16', '4:5', '1:1', '16:9', '3:4', '4:3'] } }, required: ['ratio'] },
  },
  {
    name: 'reels_review_export',
    description: [
      'Look at the reel as exported: contact sheets taken from the exported MP4 itself (the hook, inside each section or shot, on each cut,',
      'and the last frame) and its export checks (Instagram format, loudness, black, frozen or stuttering picture). Use it after the user',
      'exports, or when they say the export looks different from the preview. Changes nothing.',
    ].join(' '),
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'reels_qa_report',
    description: [
      'The QA report of the last export, as short JSON with the file\'s sha256: the export checks (V1-V11), a click scan at every hard audio cut,',
      'the export re-transcribed against the words the timeline deleted (a deleted word still heard), and captions and titles against the faces',
      'in the exported frames and Instagram\'s covered bands. Call it once after each export of a directed reel; on failures fix them, export',
      'again and call it again: at most two fix passes, then ask the user. Says when the timeline changed after the export. Changes nothing.',
    ].join(' '),
    input_schema: { type: 'object', properties: { sha256: { type: 'string', description: 'Optional: the sha256 of the report you reviewed before, to confirm it is still the latest export.' } } },
  },
  {
    name: 'reels_director_fix',
    description: [
      'Repair a directed reel in place, as one undo step: the sections you give are rebuilt and every other section comes back with the same',
      'clips and moments; returns frames of the changed sections only and the checks again. Use it for the critique\'s defects (up to three, each',
      'with section, at, evidence, fix) and for the user\'s later changes to a director reel (`request`), also in a new chat. With no changes it',
      'returns the saved treatment and plan of the reel on the timeline.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        defects: {
          type: 'array', description: 'The defects this round fixes, worst first (at most three).',
          items: { type: 'object', properties: { section: { type: 'number' }, at: { type: 'number', description: 'Reel second where it shows.' }, evidence: { type: 'string', description: 'The image and what it shows, or the finding.' }, fix: { type: 'string' } }, required: ['section', 'at', 'evidence', 'fix'] },
        },
        request: { type: 'string', description: 'For a change the user asked for: their words (always pass them: a user\'s request starts a new count of fix rounds).' },
        sections: { type: 'object', additionalProperties: { type: 'object' }, description: 'Section index ("2") to the whole new section, in the build\'s section shape (move, beats, clips "#n@t", text, textStyle, params, transition, effects...).' },
        plan: { type: 'object', description: 'Reel-wide changes: look, sfx, musicStart, overlays, graphics or tone (each replaces the old value).' },
      },
    },
  },
  {
    name: 'reels_validate_plan',
    description: [
      'Check a director plan without building it: the brief (the treatment\'s, or `brief`) and the plan rules (length and song window,',
      'section cuts on whole beats, the shots the user asked for, no shot under 0.5 s outside flash-cuts or zoom-punch, hand-placed lines',
      'inside Instagram\'s safe area, no shot twice, sections with a line starting on a bar or the drop, no long shot of a still moment, no line copied',
      'from the brief, not the last reel\'s moves again, transitions that can play, the treatment\'s hook) plus the catalogue check. Read-only. reels_director_build runs the same check first and',
      'refuses a plan that breaks a rule, so call this only when you are unsure of a plan.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        plan: { type: 'object', description: 'The plan, as for reels_director_build.' },
        brief: {
          type: 'object',
          description: 'Only what the user said: the length ("a 15 s reel" seconds 15, "under 20 s" maxSeconds 20), the part of the song ("from 0:45 to 1:05" songFrom 45, songTo 65) and shots they asked for ("#3", "#5@12"). Default: the brief from the treatment.',
          properties: BRIEF_PROPERTIES,
        },
      },
      required: ['plan'],
    },
  },
  {
    name: 'reels_director_build',
    description: [
      'Director stage 3: build the reel from your plan as one undo step. The plan is sections back to back on the beat, each a move with',
      'its clips ("#7" or "#7@4" from the numbered list, in the order the move uses them), an optional on-screen line in a text style, and params;',
      'overlays carry a line across several sections. Invalid plans are refused with every problem listed; nothing changes then. When the',
      'timeline has items, ask the user first and pass replaceTimeline true. Params it can repair (a value out of range, a key the move or style',
      'does not take) are repaired and listed in `notes`. A plan that breaks the brief or a plan rule (as reels_validate_plan) is refused once with the violations. The first build of a directed reel returns the critique (about three frames a section,',
      'the checks and the critic\'s checklist) with the lint and review findings: name its largest defects and repair them with reels_director_fix.',
      'While the clip analysis is still running it answers `building` (nothing is built): call it again with the same plan.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        plan: {
          type: 'object',
          description: 'The reel plan.',
          properties: {
            ratio: { type: 'string', description: '9:16 (default), 4:5, 1:1 or 16:9.' },
            music: { type: 'string', description: 'Song assetId (imported or libraryMusic). Omit for silent.' },
            musicStart: { description: "'firstDownbeat' (default), 'fromStart' or a second of the song." },
            voiceover: { type: 'string', description: 'The user\'s own narration (assetId from voiceovers) or the one reels_director_voiceover made: plays whole at full level, never cut or ducked; its words become captions. The sections must add up to at least its length. Never pass it as music.' },
            voiceoverStart: { type: 'number', description: 'Second of the voiceover file to start from (default 0).' },
            captions: { description: 'Caption style id for the voiceover\'s words (default highlight-word), or false for none.' },
            captionScript: { type: 'string', enum: ['roman', 'devanagari'], description: "'roman' writes Hindi captions and lyrics in Latin letters (Hinglish: kya baat hai) when the user asks for Hinglish or English letters. Numbers are written as ₹5,000, ₹1 lakh, 40% either way." },
            lyrics: {
              description: 'A lyric reel: the song\'s sung words appear one at a time as they are sung, huge and behind the person (style lyrics-behind). true, or { text, language, color, style }. text = the lyrics the user gave (laid onto the sung timing; transcription mishears singing, so ask for them); language = what it is sung in (hi, mr, en; hi when text is Devanagari). Needs music. Put the clearest single-person shots under the sung lines.',
              anyOf: [{ type: 'boolean' }, { type: 'object', properties: { text: { type: 'string' }, language: { type: 'string' }, color: { type: 'string' }, style: { type: 'string' } }, additionalProperties: false }],
            },
            look: { type: 'string', description: 'Optional look id from reels_director_options.' },
            sfx: { type: 'string', enum: ['auto', 'subtle', 'off'], description: 'Sound effects on transitions, flash cuts, drops and builds: auto (default), subtle (quieter) or off.' },
            shotList: { type: 'boolean', description: 'The user\'s own shot list: no motion of ours on cuts and holds, the critique checks against their list. Filled from the treatment.' },
            loop: { type: 'boolean', description: 'Made to replay: the song runs to the last frame (no fade) and the last shot should hand back to the first. End on a bar, never on black or a dip.' },
            people: {
              type: 'object', additionalProperties: false,
              description: 'Who should be in the reel, by the shot log\'s people (P1.. or their names): everyone = each at least once (a friends trip); hero = one person leads; more = people to show more. Open sections are cast by it; the review names anyone left out.',
              properties: { everyone: { type: 'boolean' }, hero: { type: 'string' }, more: { type: 'array', items: { type: 'string' } } },
            },
            sections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  move: { type: 'string' }, beats: { type: 'number' }, seconds: { type: 'number' },
                  clips: { type: 'array', items: { type: 'string' } }, text: { type: 'string' }, textStyle: { type: 'string' },
                  params: { type: 'object', additionalProperties: {}, description: "The move's params and the text style's params (each gets the values it can use: every 4 on a cut under punch-caps is the cut's beats per shot). x and y (0-1) place any line." },
                  transition: { type: 'string', description: 'How the section comes in from the one before (a transitions id).' },
                  effects: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        id: { type: 'string', description: 'An effects id, or a custom:fx-* id from reels_custom_shader.' },
                        params: { type: 'object', additionalProperties: { type: 'number' } },
                        strength: { type: 'number', description: '0-1, default 1.' },
                        region: { type: 'string', enum: ['all', 'subject', 'background', 'land', 'sky'], description: 'Only on the person or only behind them (person matte), or only on the land or the sky (sky map); default all.' },
                        timing: { type: 'string', enum: ['steady', 'fade', 'beat', 'drop', 'build'], description: 'steady (default) all through; fade in and out; beat = punch on every `every` beats and fall back; drop = hit on the first beat and fall away; build = grow into the next section.' },
                        every: { type: 'number', description: 'Beats between punches for timing beat (default 1).' },
                      },
                      required: ['id'],
                    },
                    description: 'Up to 3 effects on this section\'s footage.',
                  },
                  look: { type: 'string', description: 'A look for this section only.' },
                  textBehind: { type: 'boolean', description: 'Draw this section\'s line behind the person in the shot (they are cut out on top). Needs one clear person in video footage.' },
                  fit: { type: 'string', enum: ['whole'], description: 'whole shows this section\'s footage uncropped over a blurred copy of itself. For a landscape shot of people in a tall reel, where filling the frame would keep only a third of the picture. A wide photo in a hold with no text fills the frame instead and pans across everybody in it (8 beats or more reads best). Not for section 0: the hook must fill the frame.' },
                  order: { type: 'string', enum: ['flow', 'as-listed'], description: 'Who orders the clips of a cut, flash-cuts, zoom-punch, postcard-band or match-cut section. The build already orders fast cuts (shots under a second) and cast sections so each subject sits where the last one was and the movement keeps one way; as-listed keeps your order there; flow lets it reorder your clips on slower cuts too.' },
                  speed: { type: 'number', description: 'Playback speed of this section\'s footage, 0.25-2: 0.5 is the user\'s "slow motion 50%". Slowed footage is silent.' },
                  naturalSound: { type: 'string', enum: ['under', 'solo'], description: 'The clips\' own sound plays here (a shout, a splash, laughter, a line someone says): under dips the song about 12 dB; solo stops it for the section and brings it back on the next section\'s first beat. Video only.' },
                  sounds: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, beat: { type: 'number' } }, required: ['id'] }, description: 'Hand-placed sound effects (sounds ids), beat counted from the section start. Auto sounds already cover transitions, flash cuts, drops and builds.' },
                },
                required: ['move'],
              },
            },
            overlays: {
              type: 'array',
              items: { type: 'object', properties: { text: { type: 'string' }, style: { type: 'string' }, from: { type: 'number' }, to: { type: 'number' }, params: { type: 'object', additionalProperties: {} }, behind: { type: 'boolean', description: 'Behind the person in the shots it crosses.' } }, required: ['text', 'style', 'from', 'to'] },
            },
            graphics: {
              type: 'array',
              description: 'Drawn graphics over the reel (route-map, chat-bubbles, sticker, confetti, countdown...; catalogue in the reels-director skill), or custom:gfx-* from reels_custom_graphic. Up to 8.',
              items: {
                type: 'object',
                properties: {
                  graphic: { type: 'string' }, from: { type: 'number', description: 'Section index where it starts.' }, to: { type: 'number', description: 'Last section it spans (default from).' },
                  beat: { type: 'number', description: 'Beats into section `from` where it starts (default 0).' }, beats: { type: 'number', description: 'Length in beats (default: to the end of section `to`).' },
                  text: { type: 'string', description: 'Its words; items split with "/".' }, params: { type: 'object', additionalProperties: {} },
                },
                required: ['graphic', 'from'],
              },
            },
          },
          required: ['sections'],
        },
        seed: { type: 'number', description: 'Optional seed; same plan and seed give the same reel.' },
        replaceTimeline: { type: 'boolean', description: 'Pass true only after the user agreed to replace what is on the timeline.' },
        approvedBy: { type: 'string', description: 'When the user asked to approve the treatment first: their reply that approved it, in their words.' },
      },
      required: ['plan'],
    },
  },
];
