// RS-1277: point at what to change. In selection mode, drag on the Player to circle part of the frame: a chip goes into
// the chat composer with the reel time, the items under the circle (measured from what the Player really draws) and a
// still with the circle on it. The circle stays on its frame until the agent's change lands (or the user dismisses it).
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { PlayerRef } from '@remotion/player';
import type { ProjectDoc, TimelineState } from '../../editor/types';
import { emitSelectionRef, timelineIdOf } from '../../agent/selection-refs';
import { setSelectionReferenceEnricher } from '../../agent/context';
import { theme, themeAlpha } from '../../theme';
import { describePointed } from './describePoint';
import { ellipseFromDrag, type Ellipse } from './pointGeometry';
import { measureDrawnItems, pointReference } from './pointMeasure';
import { addPointMark, removePointMark, usePointMarks } from './pointMarks';
import { savePointStill } from './pointStill';

setSelectionReferenceEnricher(describePointed);

function useCurrentFrame(playerRef: RefObject<PlayerRef | null>): number {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    setFrame(Math.round(player.getCurrentFrame()));
    const onFrame = (e: { detail: { frame: number } }) => setFrame(Math.round(e.detail.frame));
    player.addEventListener('frameupdate', onFrame);
    player.addEventListener('seeked', onFrame);
    return () => { player.removeEventListener('frameupdate', onFrame); player.removeEventListener('seeked', onFrame); };
  }, [playerRef]);
  return frame;
}

function EllipseShape({ e, state, dashed, onDismiss }: { e: Ellipse; state: TimelineState; dashed?: boolean; onDismiss?: () => void }) {
  const left = `${((e.cx - e.rx) / state.width) * 100}%`;
  const top = `${((e.cy - e.ry) / state.height) * 100}%`;
  return (
    <div style={{
      position: 'absolute', left, top, width: `${((e.rx * 2) / state.width) * 100}%`, height: `${((e.ry * 2) / state.height) * 100}%`,
      borderRadius: '50%', border: `2px ${dashed ? 'dashed' : 'solid'} #ffd400`, boxShadow: '0 0 0 1px rgba(0,0,0,0.6)',
      background: themeAlpha.accent(0.06), pointerEvents: 'none',
    }}>
      {onDismiss && (
        <button type="button" title="Remove this circle" onClick={onDismiss} style={{
          position: 'absolute', right: '8%', top: '4%', pointerEvents: 'auto', width: 18, height: 18, lineHeight: '14px',
          borderRadius: 9, border: 'none', background: 'rgba(0,0,0,0.7)', color: '#ffd400', fontSize: 13, cursor: 'pointer', padding: 0,
        }}>×</button>
      )}
    </div>
  );
}

export function PointAtOverlay({ state, project, playerRef, picking }: {
  state: TimelineState; project: ProjectDoc; playerRef: RefObject<PlayerRef | null>; picking: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number; width: number; height: number } | null>(null);
  const marks = usePointMarks();
  const frame = useCurrentFrame(playerRef);
  const timelineId = timelineIdOf(state);
  const shown = marks.filter((m) => m.frame === frame && (!m.timelineId || m.timelineId === timelineId));
  const view = () => boxRef.current!.getBoundingClientRect();
  const pos = (event: React.PointerEvent) => {
    const r = view();
    return { x: Math.min(Math.max(event.clientX - r.left, 0), r.width), y: Math.min(Math.max(event.clientY - r.top, 0), r.height) };
  };
  const finish = () => {
    const box = boxRef.current;
    if (!drag || !box) { setDrag(null); return; }
    const ellipse = ellipseFromDrag({ x: drag.x0, y: drag.y0 }, { x: drag.x1, y: drag.y1 }, drag, state);
    setDrag(null);
    if (!ellipse) return;
    const at = Math.round(playerRef.current?.getCurrentFrame() ?? frame);
    playerRef.current?.pause();
    const id = crypto.randomUUID();
    const root = box.parentElement ?? box;
    const ref = pointReference({ id, frame: at, ellipse, state, drawn: measureDrawnItems(root, state, at) });
    addPointMark({ refId: ref.id, frame: at, timelineId, ellipse });
    emitSelectionRef(ref);
    void savePointStill({ id, state, project, timelineId, frame: at, ellipse }).then((saved) => {
      if ('error' in saved) console.warn(`[point-at] still not saved: ${saved.error}`);
    });
  };
  const live = drag ? ellipseFromDrag({ x: drag.x0, y: drag.y0 }, { x: drag.x1, y: drag.y1 }, drag, state) : null;
  return (
    <div
      ref={boxRef}
      title={picking ? 'Drag to circle what to change' : undefined}
      onPointerDown={picking ? (event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const p = pos(event);
        const r = view();
        setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, width: r.width, height: r.height });
      } : undefined}
      onPointerMove={picking ? (event) => { if (drag) { const p = pos(event); setDrag((d) => (d ? { ...d, x1: p.x, y1: p.y } : d)); } } : undefined}
      onPointerUp={picking ? finish : undefined}
      style={{
        position: 'absolute', inset: 0, zIndex: 5, touchAction: 'none',
        cursor: picking ? 'crosshair' : undefined, pointerEvents: picking ? 'auto' : 'none',
      }}
    >
      {shown.map((m) => (
        <EllipseShape key={m.refId} e={m.ellipse} state={state}
          onDismiss={picking ? undefined : () => removePointMark(m.refId)} />
      ))}
      {live && <EllipseShape e={live} state={state} dashed />}
      {picking && !drag && !shown.length && (
        <div style={{
          position: 'absolute', left: 8, top: 8, padding: '3px 7px', borderRadius: 4, fontSize: 10,
          background: themeAlpha.shadow(0.75), color: theme.text, pointerEvents: 'none',
        }}>Circle what to change, then type the note</div>
      )}
    </div>
  );
}
