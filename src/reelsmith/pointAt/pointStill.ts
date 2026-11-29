// RS-1277: the still the agent sees with a circle note: the composed frame (the same /render-still the agent's own
// view_timeline_frames uses), the circle drawn on it, at most 960 px tall, saved on the server under the reference's id.
import type { ProjectDoc, TimelineState } from '../../editor/types';
import { prepareBrowserRenderSnapshots } from '../../agent/tools/renderSnapshotMedia';
import type { Ellipse } from './pointGeometry';

const MAX_H = 960;

async function renderFrame(state: TimelineState, project: ProjectDoc | undefined, timelineId: string | undefined, frame: number): Promise<string> {
  const prepared = await prepareBrowserRenderSnapshots({ state, project, timelineId });
  try {
    const res = await fetch('/render-still', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        state: prepared.state, frames: [frame], grid: false, fps: prepared.state.fps,
        ...(prepared.project && timelineId ? { project: prepared.project, timelineId } : {}),
      }),
    });
    const data = await res.json().catch(() => null) as { frames?: { base64: string }[]; error?: string } | null;
    const base64 = data?.frames?.[0]?.base64;
    if (!res.ok || !base64) throw new Error(data?.error ?? `render-still failed (${res.status})`);
    return base64;
  } finally {
    await prepared.cleanup();
  }
}

/** Draw the circle (yellow on a dark edge, readable on any picture) on the frame; returns JPEG base64. */
async function drawCircle(jpegBase64: string, ellipse: Ellipse, comp: { width: number; height: number }): Promise<string> {
  const img = new Image();
  img.src = `data:image/jpeg;base64,${jpegBase64}`;
  await img.decode();
  const scale = Math.min(1, MAX_H / img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const g = canvas.getContext('2d')!;
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  const k = canvas.width / comp.width;
  const line = Math.max(3, Math.round(canvas.width / 180));
  g.beginPath();
  g.ellipse(ellipse.cx * k, ellipse.cy * k, ellipse.rx * k, ellipse.ry * k, 0, 0, Math.PI * 2);
  g.lineWidth = line + 3;
  g.strokeStyle = 'rgba(0,0,0,0.7)';
  g.stroke();
  g.lineWidth = line;
  g.strokeStyle = '#ffd400';
  g.stroke();
  return canvas.toDataURL('image/jpeg', 0.85).replace(/^data:image\/jpeg;base64,/, '');
}

/** Render, draw and save the still under `id`. Errors are returned, not thrown: the note still names what was circled. */
export async function savePointStill(input: {
  id: string; state: TimelineState; project?: ProjectDoc; timelineId?: string; frame: number; ellipse: Ellipse;
}): Promise<{ ok: true } | { error: string }> {
  try {
    const frame = await renderFrame(input.state, input.project, input.timelineId, input.frame);
    const jpegBase64 = await drawCircle(frame, input.ellipse, input.state);
    const res = await fetch('/api/reelsmith/point-still', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: input.id, jpegBase64 }),
    });
    if (!res.ok) return { error: ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `save failed (${res.status})` };
    return { ok: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
