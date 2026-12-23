import type { SessionQueryEngine } from '@deepseek-ai/dsh-session-query';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { SessionProjectionCache } from '@deepseek-ai/dsh-session-projection-cache';
import type { SessionRead } from './collect.ts';
/**
 * observeSession reads one log by `stat` without listing the corpus; hosts
 * without it get readSession, which lists every stored log per cold call.
 * observeSession also leaves the projection cache alone, so a session that
 * never had a live checkpoint is replayed in full after a restart.
 */
export declare function readUsage(sq: SessionQueryEngine, projCache: SessionProjectionCache, id: SessionId): Promise<SessionRead>;
/** Folded titles where the host projects them, a readTitle per session otherwise. */
export declare function resolveTitles(sq: SessionQueryEngine, sessions: ReadonlyArray<{
    id: string;
}>, folded: ReadonlyMap<string, string | null>): Promise<Map<string, string | null>>;
