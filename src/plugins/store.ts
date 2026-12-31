// Native shared persistence of installed extensions + startup hydration (registered into the runtime registry).
// Main storage is ~/.reelsmith/plugins; the browser's store is used only without a server.
// Always rerun validatePack when reading (persistent data is not trustworthy), and bad packets are silently discarded.
// Timeline rendering does not depend on this - the applied content has been snapshotted into state(fxDefs/customFrag/code),
// Hydration only serves repository and agent tool visibility.
import { validatePack } from './validate';
import { pluginAssetId, type PluginFxItem, type PluginLutItem, type PluginPack, type PluginTransitionItem } from './types';
import type { SerializableFxDef } from '../gl/fx/uniforms';
import type { CustomTransitionDef } from '../gl/customTransitions';
import { registerCustomZoom, unregisterCustomZoom } from '../editor/customZooms';
import { localGet, localSet } from '../persist/sharedKvLocal';

const PACKS_KEY = 'plugins:packs';
const API_PATH = '/api/plugins';

const canUseServer = () => typeof window !== 'undefined' && typeof fetch === 'function';

/** Installation product: package + assets generated during installation (URL after uploading the LUT cube, recorded by entry id) */
export interface InstalledPack extends PluginPack {
  installedAt: number;
  enabled: boolean;
  /** lut entry id → /media/uploads URL of uploaded .cube */
  cubeUrls?: Record<string, string>;
  source?: {
    kind: 'registry' | 'url' | 'file';
    url?: string;
    sha256?: string;
  };
}

function toValidInstalled(v: unknown): InstalledPack | null {
  if (!v || typeof v !== 'object') return null;
  const raw = v as Partial<InstalledPack>;
  const res = validatePack(v);
  if (!res.ok || typeof raw.installedAt !== 'number') return null;
  const cubeUrls = raw.cubeUrls && typeof raw.cubeUrls === 'object' && !Array.isArray(raw.cubeUrls)
    ? Object.fromEntries(Object.entries(raw.cubeUrls).filter(([, u]) => typeof u === 'string'))
    : undefined;
  const source = raw.source && typeof raw.source === 'object' && !Array.isArray(raw.source)
    && ['registry', 'url', 'file'].includes(String(raw.source.kind))
    ? {
        kind: raw.source.kind as 'registry' | 'url' | 'file',
        ...(typeof raw.source.url === 'string' ? { url: raw.source.url } : {}),
        ...(typeof raw.source.sha256 === 'string' ? { sha256: raw.source.sha256 } : {}),
      }
    : undefined;
  return {
    ...res.pack,
    installedAt: raw.installedAt,
    enabled: raw.enabled !== false,
    ...(cubeUrls ? { cubeUrls } : {}),
    ...(source ? { source } : {}),
  };
}

// UI refresh subscription after installation/uninstallation (for expansion center/resource library classification)
const listeners = new Set<() => void>();
const notify = () => { for (const fn of listeners) fn(); };
export function subscribePlugins(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

async function listLocalPacks(): Promise<InstalledPack[]> {
  try {
    const raw = await localGet<unknown>(PACKS_KEY);
    if (!Array.isArray(raw)) return [];
    return raw.map(toValidInstalled).filter((p): p is InstalledPack => p !== null);
  } catch {
    return [];
  }
}

async function saveLocalPack(pack: InstalledPack): Promise<void> {
  const packs = await listLocalPacks();
  const at = packs.findIndex((p) => p.id === pack.id);
  const next = at === -1 ? [...packs, pack] : packs.map((p, i) => (i === at ? pack : p));
  await localSet(PACKS_KEY, next);
}

async function requestServer(path = '', init?: RequestInit): Promise<Response> {
  const response = await fetch(`${API_PATH}${path}`, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(body?.error ?? `Extension storage request failed (${response.status})`);
  }
  return response;
}

async function listServerPacks(): Promise<InstalledPack[]> {
  const response = await requestServer();
  const body = await response.json() as { packs?: unknown };
  if (!Array.isArray(body.packs)) return [];
  return body.packs.map(toValidInstalled).filter((pack): pack is InstalledPack => pack !== null);
}

async function saveServerPack(pack: InstalledPack): Promise<void> {
  await requestServer(`/${encodeURIComponent(pack.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(pack),
  });
}

export async function listPacks(): Promise<InstalledPack[]> {
  if (!canUseServer()) return listLocalPacks();
  try {
    return await listServerPacks();
  } catch {
    return listLocalPacks();
  }
}

/** Press id upsert (reinstall = switch to the new version, the old version files are retained for subsequent rollback).*/
export async function savePack(pack: InstalledPack): Promise<void> {
  if (canUseServer()) await saveServerPack(pack);
  else await saveLocalPack(pack);
  notify();
}

/** Remove a package (fx/lut/transition/zoom) from the runtime registry; don't touch the persistence layer. Applied content can still be rendered based on state snapshots.*/
export async function unregisterPack(pack: InstalledPack): Promise<void> {
  const [fx, tr] = await Promise.all([
    import('../gl/fx/effects'),
    import('../gl/customTransitions'),
  ]);
  for (const item of pack.items) {
    const id = pluginAssetId(pack.id, item.id);
    if (item.type === 'fx' || item.type === 'lut') fx.unregisterCustomFx(id);
    else if (item.type === 'transition') tr.unregisterCustomTransition(id);
    else if (item.type === 'zoom') unregisterCustomZoom(id);
  }
}

export async function removePack(id: string): Promise<void> {
  const packs = await listPacks();
  const pack = packs.find((p) => p.id === id);
  if (pack) {
    try { await unregisterPack(pack); } catch { /* If de-registration fails, the persistence layer will still be deleted to avoid stuck uninstallation.*/ }
  }
  if (canUseServer()) {
    await requestServer(`/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } else {
    await localSet(PACKS_KEY, packs.filter((p) => p.id !== id));
  }
  notify();
}

export async function setPackEnabled(id: string, enabled: boolean): Promise<void> {
  const packs = await listPacks();
  const pack = packs.find((item) => item.id === id);
  if (!pack || pack.enabled === enabled) return;
  if (enabled) await registerPack({ ...pack, enabled: true });
  else await unregisterPack(pack);
  try {
    if (canUseServer()) {
      await requestServer(`/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
    } else {
      await localSet(PACKS_KEY, packs.map((item) => (item.id === id ? { ...item, enabled } : item)));
    }
  } catch (error) {
    if (enabled) await unregisterPack(pack);
    else await registerPack(pack);
    throw error;
  }
  notify();
}

// ── def mapping (pure function, check measurable) ──────────────────────────────────────────

export function fxDefOf(pack: PluginPack, item: PluginFxItem): SerializableFxDef {
  return {
    id: pluginAssetId(pack.id, item.id),
    name: item.name,
    desc: item.desc ?? `${pack.name} plugin effect`,
    frag: item.frag,
    props: item.props ?? [],
    ...(item.passes ? { passes: item.passes } : {}),
  };
}

/** LUT def:frag uses general lut.frag (caller injection, only effects.ts has?raw import)*/
export function lutDefOf(pack: PluginPack, item: PluginLutItem, cubeUrl: string, lutFrag: string): SerializableFxDef {
  return {
    id: pluginAssetId(pack.id, item.id),
    name: item.name,
    desc: item.desc ?? `${pack.name} plugin LUT`,
    frag: lutFrag,
    props: [{ key: 'intensity', label: 'Strength', default: 1, min: 0, max: 1, step: 0.01 }],
    cube: cubeUrl,
  };
}

export function lutShaderDefOf(pack: PluginPack, item: PluginLutItem): SerializableFxDef {
  if (!item.frag) throw new Error(`LUT "${item.name}" is missing frag`);
  return {
    id: pluginAssetId(pack.id, item.id),
    name: item.name,
    desc: item.desc ?? `${pack.name} plugin LUT`,
    frag: item.frag,
    props: item.props ?? [],
  };
}

export function transitionDefOf(pack: PluginPack, item: PluginTransitionItem): CustomTransitionDef {
  return {
    id: pluginAssetId(pack.id, item.id),
    label: item.name,
    frag: item.frag,
    props: item.props ?? [],
  };
}

/** Single packages are registered into the runtime registry (fx/lut → ALL_FX, transition → custom registry).
 * The GL catalogs are browser-side runtime state, so the imports stay dynamic (browser side).*/
export async function registerPack(pack: InstalledPack): Promise<void> {
  if (!pack.enabled) return;
  const [fx, tr] = await Promise.all([
    import('../gl/fx/effects'),
    import('../gl/customTransitions'),
  ]);
  for (const item of pack.items) {
    if (item.type === 'fx') fx.registerCustomFx(fxDefOf(pack, item));
    else if (item.type === 'lut') {
      const cubeUrl = pack.cubeUrls?.[item.id];
      if (item.frag) fx.registerCustomFx(lutShaderDefOf(pack, item));
      else if (cubeUrl) fx.registerCustomFx(lutDefOf(pack, item, cubeUrl, fx.LUT_FRAG));
    } else if (item.type === 'transition') {
      tr.registerCustomTransition(transitionDefOf(pack, item));
    } else if (item.type === 'zoom') {
      registerCustomZoom({
        id: pluginAssetId(pack.id, item.id),
        label: item.name,
        ...(item.envelope ? { envelope: item.envelope } : {}),
        ...(item.shape ? { shape: item.shape } : {}),
        ...(item.magnification !== undefined ? { magnification: item.magnification } : {}),
        ...(item.focalPointX !== undefined ? { focalPointX: item.focalPointX } : {}),
        ...(item.focalPointY !== undefined ? { focalPointY: item.focalPointY } : {}),
        ...(item.easeInFrames !== undefined ? { easeInFrames: item.easeInFrames } : {}),
        ...(item.easeOutFrames !== undefined ? { easeOutFrames: item.easeOutFrames } : {}),
      });
    }
    // mg-template has no registry: the resource library list is read directly with listPacks()
  }
}

/** App startup hydration: register all installed packages; silent on failure - rendering is not dependent (state snapshot is self-contained).*/
export async function hydratePlugins(): Promise<void> {
  const packs = (await listPacks()).filter((pack) => pack.enabled);
  if (!packs.length) return;
  try {
    for (const pack of packs) await registerPack(pack);
  } catch {
    // Registry hydration failure is not fatal: applied content relies on state snapshots to render as usual
  }
}
