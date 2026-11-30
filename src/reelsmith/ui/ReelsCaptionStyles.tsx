import { useState } from 'react';
import type { CaptionsData } from '../../captions/types';
import { captionTemplatePatch } from '../../captions/captionTemplatePatch';
import type { TimelineItem } from '../../editor/types';
import { behindCaptionLayout } from '../captionBehindPlace';
import { captionsFor, REELS_CAPTION_STYLES } from '../captionStyles';
import { placeSmartCaptions, withSmartPlacement } from '../captionPlace';
import { findPeople, lookAtShot } from '../peopleFinder';

/** Apply appearance in one editor update, preserving words, timing and translation. */
export function reelsCaptionPatch(captions: CaptionsData, id: string): Partial<CaptionsData> {
  // a Hinglish choice made before stays with the new style
  const look = captionsFor(id, { script: captions.rsSmart?.script });
  return {
    ...captionTemplatePatch(captions, look.template, look.styleOverride),
    ...look,
    enabled: true,
  };
}

/** The timeline the captions sit on, so "Behind the speaker" can put the words across the speaker's head. */
export interface CaptionScene { items: TimelineItem[]; fps: number; canvas: { width: number; height: number } }

export function ReelsCaptionStyles({ captions, onApply, scene }: {
  captions: CaptionsData;
  onApply: (patch: Partial<CaptionsData>) => void;
  scene?: CaptionScene;
}) {
  const [placing, setPlacing] = useState(false);
  const apply = async (id: string) => {
    const patch = reelsCaptionPatch(captions, id);
    if (!scene) { onApply(patch); return; }
    setPlacing(true);
    if (patch.rsBehind) {
      // one update: the style and the height of the speaker's head (the style's own height when nobody is found)
      const layout = await behindCaptionLayout(scene.items, { ...captions, ...patch }, scene.canvas, scene.fps, findPeople).catch(() => null);
      setPlacing(false);
      onApply(layout ? { ...patch, layout } : patch);
      return;
    }
    // RS-1288: off faces and hands, and the scrim only on the pages over a busy or bright picture
    const next = { ...captions, ...patch } as CaptionsData;
    const placed = await placeSmartCaptions(next, scene.items, scene.canvas, scene.fps, lookAtShot).catch(() => null);
    const done = withSmartPlacement(next, placed);
    setPlacing(false);
    onApply({ ...patch, layout: done.layout, rsSmart: done.rsSmart });
  };
  const roman = captions.rsSmart?.script === 'roman';
  return (
    <div>
      <div className="cc-cap-label">Reels caption styles</div>
      <div className="cc-cap-styles" role="group" aria-label="Reels caption styles">
        {REELS_CAPTION_STYLES.map((style) => (
          <button key={style.id} type="button" className="cc-cap-style" title={style.hint} disabled={placing}
            onClick={() => { void apply(style.id); }}>
            <span className="cc-cap-swatch" style={{
              background: style.styleOverride.background ?? '#1a1a1a',
              color: style.styleOverride.highlightColor ?? '#fff',
            }}>Aa</span>
            <span className="cc-cap-style-name">{style.label}</span>
          </button>
        ))}
      </div>
      <label className="cc-cap-hint" title="Hindi words written in Latin letters (kya baat hai), numbers stay ₹5,000">
        <input type="checkbox" checked={roman} disabled={placing}
          onChange={() => onApply({ rsSmart: { ...(captions.rsSmart ?? {}), script: roman ? undefined : 'roman' } })} />{' '}
        Hindi in Latin letters (Hinglish)
      </label>
      <p className="cc-cap-hint">{placing ? 'Looking at the shots…' : 'Applies the style, animation and Instagram-safe placement, off faces and hands.'}</p>
    </div>
  );
}
