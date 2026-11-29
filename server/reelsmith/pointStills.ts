// RS-1277: stills of the frame the user circled in the Player. The app renders the still, draws the circle on it and
// saves it here (POST /api/reelsmith/point-still); the reference sent with the chat message carries only the still's id,
// and the Claude CLI turn that carries the message loads the still and sends it as an image beside the prompt.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ID = /^[A-Za-z0-9-]{6,64}$/;
const MAX_BYTES = 4 * 1024 * 1024;
/** The still is uploaded while the user types; a message sent straight after the circle can arrive first. */
const WAIT_MS = 20_000;

export const pointStillDir = () => process.env.REELSMITH_POINT_STILL_DIR || join(tmpdir(), 'reelsmith-point-stills');

const fileOf = (dir: string, id: string) => join(dir, `${id}.jpg`);

export async function savePointStill(dir: string, body: Record<string, unknown>): Promise<{ id: string; bytes: number }> {
  const id = typeof body.id === 'string' ? body.id : '';
  if (!ID.test(id)) throw new Error('id must be 6-64 letters, digits or dashes');
  const raw = typeof body.jpegBase64 === 'string' ? body.jpegBase64.replace(/^data:image\/jpeg;base64,/, '') : '';
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('jpegBase64 must be a JPEG');
  if (bytes.length > MAX_BYTES) throw new Error('still is over 4 MB');
  await mkdir(dir, { recursive: true });
  const tmp = `${fileOf(dir, id)}.${process.pid}.tmp`;
  await writeFile(tmp, bytes);
  await rename(tmp, fileOf(dir, id));
  return { id, bytes: bytes.length };
}

export interface CliImage { mediaType: 'image/jpeg'; data: string; label: string }

/** The still ids in a run's references (canvas-region references made by the Player's point tool). */
export function pointStillIds(references: readonly unknown[]): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  for (const ref of references.slice(0, 16)) {
    const meta = (ref as { metadata?: { rsPoint?: { stillId?: unknown } } } | null)?.metadata;
    const id = meta?.rsPoint?.stillId;
    if (typeof id === 'string' && ID.test(id) && !out.some((o) => o.id === id)) {
      out.push({ id, label: String((ref as { name?: unknown }).name ?? 'circled frame').slice(0, 80) });
    }
  }
  return out.slice(0, 4);
}

async function waitForFile(file: string, waitMs: number): Promise<boolean> {
  const until = Date.now() + waitMs;
  for (;;) {
    if (await stat(file).then(() => true, () => false)) return true;
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** Load the stills a run's references point at; a still that never arrived is skipped (the text still says what was circled). */
export async function pointStillImages(references: readonly unknown[], dir = pointStillDir(), waitMs = WAIT_MS): Promise<CliImage[]> {
  const ids = pointStillIds(references);
  const images: CliImage[] = [];
  for (const { id, label } of ids) {
    const file = fileOf(dir, id);
    if (!(await waitForFile(file, waitMs))) continue;
    images.push({ mediaType: 'image/jpeg', data: (await readFile(file)).toString('base64'), label });
  }
  return images;
}

/** One stream-json user line for `claude -p --input-format stream-json`: the prompt, then each still with its label. */
export function streamJsonUserLine(prompt: string, images: readonly CliImage[]): string {
  const content: unknown[] = [{ type: 'text', text: prompt }];
  for (const image of images) {
    content.push({ type: 'text', text: `[still of ${image.label}: the user's circle is drawn on it in yellow]` });
    content.push({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } });
  }
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}
