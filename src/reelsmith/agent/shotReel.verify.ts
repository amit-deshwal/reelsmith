// Run: node --import tsx src/reelsmith/agent/shotReel.verify.ts
import assert from 'node:assert/strict';
import { directorCritique, directorFix } from './directorRepairTools';
import { directorReshape } from './directorReshapeTool';
import { savedShotPlan } from './shotReel';

const ctx = (items: unknown[]) => ({ getProjectId: () => 'shot-reel', getState: () => ({ fps: 30, items }), getDoc: () => ({ assets: [], timelines: [] }), commands: {} }) as never;
const shots = ctx([{ props: { rsSection: 'canvas', rsShotPlan: { shots: [] } } }]);
const said = async (r: Promise<unknown>) => (await r as { error: string }).error;

// a shot-plan reel: each sections tool names reels_shots_build, none sends it to a rebuild on the other path
assert.match(await said(directorFix({ request: 'slower ending' }, shots, {} as never)), /reels_shots_build with no plan/);
assert.match(await said(directorFix({}, shots, {} as never)), /Do not rebuild it with reels_director_build/);
assert.match(await said(directorCritique(shots)), /reels_shots_build/);
assert.match(await said(directorReshape({ ratio: '4:5' }, shots, {} as never)), /New timelines cannot be made/);
// an empty timeline still says there is no director reel
assert.match(await said(directorFix({}, ctx([]), {} as never)), /no director reel/);
assert.equal(savedShotPlan([{ props: {} }, {}]), undefined);
console.log('shotReel: ok');
