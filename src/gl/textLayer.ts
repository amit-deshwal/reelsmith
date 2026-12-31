// Draws one cell of the "Text behind you" effect: the word in heavy capitals, white on black, with a gap after it so cells tile
// sideways. Cached per word; the shader scrolls and repeats it.
import { behindWord } from './behindText';
import { titleWord } from './titleText';
import { DEVANAGARI_FONT, hasDevanagari } from '../reelsmith/scriptFonts';

const CELL_HEIGHT = 256;
const GAP = 0.32;   // gap after the word, as a share of the cell height
export interface TextCell { canvas: HTMLCanvasElement; aspect: number }
const cells = new Map<string, TextCell>();

// Reelsmith: Hindi in the picture. None of the faces below has Devanagari letters, so the bundled one follows them (the
// font loader reads it off rsFxText, projectFonts.ts); a cell drawn before it has loaded is not kept.
const HINDI = `"${DEVANAGARI_FONT}", `;
const keep = (key: string, cell: TextCell, text: string): TextCell => {
  if (!hasDevanagari(text) || document.fonts.check(`700 20px "${DEVANAGARI_FONT}"`, text)) cells.set(key, cell);
  return cell;
};

/** `word` is an index into the effect's built-in words, or the text itself (Reelsmith director: a clip's rsFxText). */
export function textCellFor(word0: number | string, kind?: 'title' | 'scenery' | 'tag'): TextCell {
  if (kind === 'tag') return tagCellFor(typeof word0 === 'string' ? word0 : 'ME');
  if (kind === 'scenery') return sceneryCellFor(typeof word0 === 'string' ? word0 : 'HORIZON');
  if (kind === 'title') return titleCellFor(word0);
  const word = typeof word0 === 'string' ? word0.toUpperCase() : behindWord(word0);
  const cached = cells.get(word);
  if (cached) return cached;
  // the signs above and below Devanagari letters need room in the cell
  const font = `900 ${Math.round(CELL_HEIGHT * (hasDevanagari(word) ? 0.62 : 0.78))}px "Arial Black", "Impact", "Helvetica Neue", Arial, ${HINDI}sans-serif`;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const width = Math.ceil(probe.measureText(word).width + CELL_HEIGHT * GAP);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(8192, width);
  canvas.height = CELL_HEIGHT;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(word, CELL_HEIGHT * GAP * 0.5, CELL_HEIGHT * 0.54, canvas.width - CELL_HEIGHT * GAP);
  const cell = { canvas, aspect: canvas.width / canvas.height };
  return keep(word, cell, word);
}

// The "Movie title reveal" title: heavy condensed capitals, one or two stacked lines, centred, with a margin all round so the
// shader can bevel the edges. Cached per title.
const TITLE_LINE = 220;   // pixel height of one line
function titleCellFor(wordIndex: number | string): TextCell {
  const title = typeof wordIndex === 'string' ? wordIndex.toUpperCase() : titleWord(wordIndex);
  const key = `title:${title}`;
  const cached = cells.get(key);
  if (cached) return cached;
  const lines = title.split('\n');
  const font = `900 ${Math.round(TITLE_LINE * (hasDevanagari(title) ? 0.7 : 0.92))}px "Impact", "Haettenschweiler", "Arial Narrow Bold", "Arial Black", ${HINDI}sans-serif`;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const margin = TITLE_LINE * 0.16;
  const width = Math.ceil(Math.max(...lines.map((l) => probe.measureText(l).width)) + margin * 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(8192, width);
  canvas.height = Math.ceil(lines.length * TITLE_LINE * 1.02 + margin * 2);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, margin + TITLE_LINE * 1.02 * (i + 0.5) + TITLE_LINE * 0.04, canvas.width - margin));
  const cell = { canvas, aspect: canvas.width / canvas.height };
  return keep(key, cell, title);
}

// RS-1202 "landscape title": thin, very widely spaced capitals, white on black with a margin, for a title that sits in
// the sky behind the scenery. Cached per text.
const SCENERY_LINE = 200;
/** Letters from which a scenery title is set tight and heavy (kept equal to textStyles.ts SCENERY_TIGHT_FROM). */
const SCENERY_TIGHT_FROM = 10;
function sceneryCellFor(text: string): TextCell {
  const word = text.toUpperCase();
  const key = `scenery:${word}`;
  const cached = cells.get(key);
  if (cached) return cached;
  // Reelsmith: a long place name (10+ letters, GHORAWADESHWAR) spaced this wide came out tiny and too thin to read:
  // it is set tighter and heavier (sceneryTitleSize in src/reelsmith/director/textStyles.ts sizes it to match)
  const long = [...word.trim()].length >= SCENERY_TIGHT_FROM;
  const hindi = hasDevanagari(word);
  const font = `${hindi ? 700 : long ? 500 : 300} ${Math.round(SCENERY_LINE * 0.8)}px "Montserrat", "Helvetica Neue", "Avenir Next", Arial, ${HINDI}sans-serif`;
  const probe = document.createElement('canvas').getContext('2d')! as CanvasRenderingContext2D & { letterSpacing?: string };
  probe.font = font;
  // space between Devanagari letters breaks the line they hang from
  const spacing = hindi ? 0 : SCENERY_LINE * (long ? 0.16 : 0.42);
  probe.letterSpacing = `${spacing}px`;
  const margin = SCENERY_LINE * 0.3;
  const width = Math.ceil(probe.measureText(word).width + margin * 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(8192, width);
  canvas.height = Math.ceil(SCENERY_LINE + margin * 2);
  const ctx = canvas.getContext('2d')! as CanvasRenderingContext2D & { letterSpacing?: string };
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.font = font;
  ctx.letterSpacing = `${spacing}px`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  // the spacing also follows the last letter: start half a gap in so the word stays centred
  ctx.fillText(word, margin + spacing / 2, canvas.height / 2 + SCENERY_LINE * 0.04);
  const cell = { canvas, aspect: canvas.width / canvas.height };
  return keep(key, cell, word);
}


// RS-1207 "follow tag": a label on a rounded pill for text that rides above the person. Two masks in one cell: red is the
// pill, green the letters, so the shader can draw a dark pill and white letters from one texture.
const TAG_LINE = 120;
function tagCellFor(text: string): TextCell {
  const key = `tag:${text}`;
  const cached = cells.get(key);
  if (cached) return cached;
  const font = `700 ${Math.round(TAG_LINE * 0.62)}px "Poppins", "Inter", "Helvetica Neue", Arial, ${HINDI}sans-serif`;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const padX = TAG_LINE * 0.42;
  const width = Math.ceil(probe.measureText(text).width + padX * 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(8192, width);
  canvas.height = TAG_LINE;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#f00';
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, canvas.height, TAG_LINE / 2);
  ctx.fill();
  ctx.fillStyle = '#ff0';
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, canvas.width / 2, TAG_LINE * 0.53, canvas.width - padX);
  const cell = { canvas, aspect: canvas.width / canvas.height };
  return keep(key, cell, text);
}
