// RS-1273: the app's reading for lookColour.ts: the frames through the export's still renderer, and their mean chroma.
import { prepareBrowserRenderSnapshots } from '../agent/tools/renderSnapshotMedia';
import type { TimelineState } from '../editor/types';
import { meanChroma } from '../../shared/reelsmith/shotColor';

const EDGE = 160;

async function chromaOfImage(base64: string): Promise<number> {
  const bitmap = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${base64}`)).blob());
  const k = Math.min(1, EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k)));
  const g = canvas.getContext('2d');
  if (!g) throw new Error('2d canvas unavailable');
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return meanChroma(g.getImageData(0, 0, canvas.width, canvas.height).data, 4);
}

export async function frameChroma(state: TimelineState, frames: number[]): Promise<number[]> {
  const prepared = await prepareBrowserRenderSnapshots({ state });
  try {
    const res = await fetch('/render-still', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: prepared.state, frames, grid: false, fps: state.fps }),
    });
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `render-still failed (${res.status})`);
    const { frames: out } = await res.json() as { frames: Array<{ frame: number; base64: string }> };
    const byFrame = new Map(out.map((f) => [f.frame, f.base64]));
    return await Promise.all(frames.map((f) => { const b = byFrame.get(f); if (!b) throw new Error(`frame ${f} missing`); return chromaOfImage(b); }));
  } finally { await prepared.cleanup(); }
}
