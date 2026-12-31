// RS-104: deterministic assembler framework (one strategy: director@1). Same inputs + params + analysis + seed => same actions.
// The output is one BatchAction, so dispatching it is a single undo step. No AI involved.
import type { AssembleInput, AssembleResult } from './types';
import { assembleDirector } from '../director/assembleDirector';
import { ratioOf } from '../../../shared/reelsmith/ratios';
import { withScriptFonts } from '../scriptFonts';

export type { AssembleInput, AssembleResult, AssemblyClip, AssemblyMusic, RecipeRunRecord, AssembleReport } from './types';

export function assemble(input: AssembleInput): AssembleResult {
  const result: AssembleResult = assembleDirector(input);
  const ratio = ratioOf(input.recipe.canvas.width, input.recipe.canvas.height);
  if (ratio) result.run = { ...result.run, ratio };
  // RS-1253: Hindi and Marathi words get the bundled Devanagari face after the style's own
  if (result.action) result.action = { ...result.action, actions: withScriptFonts(result.action.actions).map((action) => action.type === 'add'
    ? { ...action, item: { ...action.item, props: { ...action.item.props, rsRun: `${input.recipe.id}@${input.recipe.version}` } } }
    : action) };
  return result;
}
