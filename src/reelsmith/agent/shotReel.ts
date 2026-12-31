// A reel built from a shot plan carries the plan on its black canvas (rsShotPlan). The sections path's tools do not know
// these reels: they answer with where the change is made, not with "build one with reels_director_build", which sent a
// small edit to a rebuild on the other path.
import type { AgentContext } from '../../agent/context';

export const hasShotPlan = (items: ReadonlyArray<{ props?: unknown }>): boolean => items.some((i) => !!(i.props as { rsShotPlan?: unknown } | undefined)?.rsShotPlan);

/** The answer of reels_director_critique, _fix and _reshape on a shot-plan reel; undefined on any other timeline. */
export function shotReelAnswer(ctx: Pick<AgentContext, 'getState'>, tool: 'critique' | 'fix' | 'reshape'): { error: string } | undefined {
  if (!hasShotPlan(ctx.getState().items as never)) return undefined;
  const how = 'Call reels_shots_build with no plan: it returns the reel\'s plan. Change what is asked and send the whole plan back with reels_shots_build; the shots you leave alone stay as they are.';
  return { error: tool === 'critique' ? `This reel is a shot plan: reels_shots_build looks at it itself (its result has the frames and the notes). ${how}`
    : tool === 'reshape' ? 'This reel is a shot plan, and reels_director_reshape cannot lay those out in another shape yet: nothing was made. Tell the user so. Do not rebuild it with reels_director_build.'
      : `This reel is a shot plan: reels_director_fix does not change it. ${how} Do not rebuild it with reels_director_build.` };
}
