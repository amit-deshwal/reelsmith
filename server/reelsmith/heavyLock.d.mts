export const HELD_ENV: string;
export function givenUp(): DOMException;
export function tryLock(name: string): number | null;
export function waitForLock(name: string, o?: { signal?: AbortSignal; onWait?: () => void }): Promise<number | undefined>;
export function withHeavyLock<T>(what: string, work: () => Promise<T>, o?: { signal?: AbortSignal; wait?: boolean }): Promise<T>;
export function holdHeavyLock(what: string): Promise<void>;
