// The shape of a recipe. Only the director builds one (director/directorClock.ts).

export type RecipeParamType = 'number' | 'integer' | 'boolean' | 'enum' | 'color' | 'font' | 'seconds';

export interface RecipeMediaInput {
  id: string; kind: 'media'; accept: Array<'video' | 'image' | 'audio'>;
  min: number; max: number; label: string; hint?: string;
  constraints?: { minClipSec?: number; preferOrientation?: 'portrait' | 'landscape' | 'any'; requiresSpeech?: boolean };
}
export interface RecipeTextInput {
  id: string; kind: 'text'; label: string; placeholder?: string; default?: string; optional?: boolean; maxLength?: number;
}
export type RecipeInput = RecipeMediaInput | RecipeTextInput;

export interface RecipeParam {
  id: string; type: RecipeParamType; label: string; default: unknown;
  min?: number; max?: number; step?: number; options?: Array<string | number>; agentEditable?: boolean;
}

/** A built-in clip effect a recipe puts on its shots (builtin:fx-* / builtin:look-*). */
export interface RecipeEffect { assetId: string; overrides?: Record<string, number | number[]> }

export interface RecipeSection {
  section: string; lengthBeats?: number; lengthSec?: number;
  fill?: 'none' | 'clips' | 'photos' | 'speech' | 'layout';
  cutRule?: 'everyBeat' | 'every2Beats' | 'everyBar' | 'onSpeechPhrases' | 'fixedSec';
  shotSec?: [number, number]; layout?: string; transition?: string; strobe?: boolean;
  effects?: RecipeEffect[];
}

export interface Recipe {
  schemaVersion: 1; id: string; version: string; name: string;
  category: 'travel' | 'vlog' | 'beat-cut' | 'captioned-story' | 'collage' | 'other';
  description?: string; tags?: string[];
  preview?: { poster?: string; loop?: string; generatedFrom?: 'synthetic-sample' | 'user-footage' };
  canvas: { width: number; height: number; fps: { num: number; den: number } };
  duration?: { mode?: 'fitMusic' | 'fixed' | 'fitContent'; minSec?: number; targetSec?: number; maxSec?: number };
  inputs: RecipeInput[]; params: RecipeParam[];
  music?: {
    inputId?: string; required?: boolean; startPolicy?: string; endPolicy?: string;
    fadeOutSec?: number; gainDb?: number; clipAudioGainDb?: number; duckUnderSpeech?: boolean;
  };
  assembler: { strategy: 'beat-montage@1' | 'story-vlog@1' | 'captioned-story@1' | 'collage-grid@1' | 'travel-diary@1' | 'photo-dump@1' | 'postcard-collage@1' | 'director@1'; options?: Record<string, unknown>; aiSelection?: 'off' | 'optional' | 'recommended' };
  structure: RecipeSection[];
  styles: Record<string, Record<string, unknown>>;
  look?: { colorLook?: string; reelLook?: string; effects?: RecipeEffect[]; grain?: number; vignette?: number };
  constraints?: { noRepeatClips?: boolean; insufficientMediaPolicy?: 'lengthenShots' | 'askUser' | 'allowRepeat' | 'mergeShots'; keepChronological?: boolean; textSafeZone?: boolean };
}
