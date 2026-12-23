// dsh-usage-panel · the projection path's reads through sessionQuery: one
// session's folded state, and the titles of the top sessions.
import type { SessionQueryEngine } from '@deepseek-ai/dsh-session-query'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SessionProjectionCache } from '@deepseek-ai/dsh-session-projection-cache'
import type { SessionRead } from './collect.ts'

/**
 * observeSession reads one log by `stat` without listing the corpus; hosts
 * without it get readSession, which lists every stored log per cold call.
 * observeSession also leaves the projection cache alone, so a session that
 * never had a live checkpoint is replayed in full after a restart.
 */
export async function readUsage(
  sq: SessionQueryEngine,
  projCache: SessionProjectionCache,
  id: SessionId,
): Promise<SessionRead> {
  if (typeof sq.observeSession === 'function') {
    const observation = await sq.observeSession(id)
    try {
      const values = observation.projections?.values
      return {
        value: values?.usagePanel,
        inheritedEventCount: Number(observation.inheritedEventCount) || 0,
        ...(values && 'title' in values ? { title: values.title ?? null } : {}),
      }
    } finally {
      observation[Symbol.dispose]()
    }
  }
  const snap = await sq.readSession(id)
  const projected = projCache.coldSnapshot(snap.session, snap.inheritedEventCount, snap.events)
  return {
    value: projected.values.usagePanel,
    inheritedEventCount: Number(snap.inheritedEventCount) || 0,
    ...('title' in projected.values ? { title: projected.values.title ?? null } : {}),
  }
}

/** Folded titles where the host projects them, a readTitle per session otherwise. */
export async function resolveTitles(
  sq: SessionQueryEngine,
  sessions: ReadonlyArray<{ id: string }>,
  folded: ReadonlyMap<string, string | null>,
): Promise<Map<string, string | null>> {
  const titles = new Map<string, string | null>()
  await Promise.all(
    sessions.map(async ({ id }) => {
      if (folded.has(id)) {
        titles.set(id, folded.get(id) ?? null)
        return
      }
      try {
        const t = await sq.readTitle(id as SessionId)
        titles.set(id, t ? t.title : null)
      } catch {
        titles.set(id, null)
      }
    }),
  )
  return titles
}
