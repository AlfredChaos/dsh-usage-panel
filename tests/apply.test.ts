// Drives the plugin through apply() with fake host services: how often
// persistence is listed and logs are read per pass, the readSession fallback,
// title resolution, and failure accounting.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/host/index.ts'
import { initState } from '../src/host/projection.ts'
import { RPC_OVERVIEW, type Overview } from '../src/shared/contract.ts'

interface HostOptions {
  observe?: boolean
  titles?: boolean
  broken?: boolean
}

function fakeHost({ observe = true, titles = true, broken = false }: HostOptions = {}) {
  const ids = Array.from({ length: 12 }, (_, i) => 'session-' + String(i).padStart(2, '0'))
  const calls = { list: 0, reads: 0, readTitle: 0 }
  const headers = () => ids.map((id) => ({ id, createdAt: 0 }))

  const usage = (id: string) => {
    const state = initState()
    state.current.totals.input = 100 + ids.indexOf(id)
    return state
  }
  const values = (id: string) => ({ usagePanel: usage(id), ...(titles ? { title: 'title of ' + id } : {}) })
  const read = (id: string) => {
    calls.reads += 1
    if (broken && id === ids[0]) throw Object.assign(new Error('gone'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
    if (broken && id === ids[1]) throw new Error('EIO')
  }

  const persistence = {
    identity: Symbol('persistence'),
    list: async () => {
      calls.list += 1
      return headers().map((header) => ({ header, revision: '1' }))
    },
  }
  const sessionQuery = {
    listSessions: async () => {
      const listed = await persistence.list()
      const records = listed.map(({ header }) => ({ header, live: false, persisted: true }))
      return broken ? [...records, { live: false, persisted: true }] : records
    },
    ...(observe
      ? {
          observeSession: async (id: string) => {
            read(id)
            return { inheritedEventCount: 0, projections: { values: values(id) }, [Symbol.dispose]: () => { } }
          },
        }
      : {}),
    readSession: async (id: string) => {
      read(id)
      return { session: { id }, inheritedEventCount: 0, events: [] }
    },
    readTitle: async (id: string) => {
      calls.readTitle += 1
      return { title: 'title of ' + id }
    },
  }

  let route: { fetch(request: Request): Promise<Response> } | undefined
  const services: Record<string, unknown> = {
    sessionQuery,
    sessionPersistence: persistence,
    sessionProjections: { register: () => () => { } },
    sessionProjectionCache: { coldSnapshot: (session: { id: string }) => ({ values: values(session.id) }) },
    workspaceRegistry: { archivedSessionIds: [] },
    connection: {
      fetch: {
        register: (r: typeof route) => {
          route = r
          return () => { }
        },
      },
    },
  }
  const ctx = {
    ...services,
    get: (name: string) => services[name],
    inject: (_names: string[], callback: (c: unknown) => void) => callback(ctx),
    effect: (setup: () => unknown) => setup(),
    interval: () => () => { },
  }
  apply(ctx as unknown as Context)

  async function overview(): Promise<Overview> {
    const response = await route!.fetch(
      new Request('http://host/api', {
        method: 'POST',
        body: JSON.stringify({ type: 'client-request', rpcId: '1', method: RPC_OVERVIEW, payload: { force: true } }),
      }),
    )
    const message = (await response.json()) as { result: { ok: boolean; value: Overview } }
    assert.equal(message.result.ok, true)
    return message.result.value
  }

  /** The counts one more pass adds, with its payload. */
  async function pass() {
    const before = { ...calls }
    const payload = await overview()
    return {
      list: calls.list - before.list,
      reads: calls.reads - before.reads,
      readTitle: calls.readTitle - before.readTitle,
      payload,
    }
  }

  return { calls, overview, pass }
}

const stable = ({ updatedAt: _, ...rest }: Overview) => rest

test('an unchanged corpus is listed twice per pass and not read again', async () => {
  const host = fakeHost()
  await host.overview() // the warm-up pass started by apply()
  assert.deepEqual(host.calls, { list: 2, reads: 12, readTitle: 0 })
  const { payload, ...counts } = await host.pass()
  assert.deepEqual(counts, { list: 2, reads: 0, readTitle: 0 })
  assert.equal(payload.coverage.sessionsOk, 12)
  assert.equal(payload.topSessions[0]?.title, 'title of session-11')
})

test('without observeSession, readSession and coldSnapshot give the same payload', async () => {
  const observed = await fakeHost().overview()
  const host = fakeHost({ observe: false })
  assert.deepEqual(stable(await host.overview()), stable(observed))
  assert.equal(host.calls.reads, 12)
})

test('readTitle is only the fallback for hosts without a title projection', async () => {
  const host = fakeHost({ titles: false })
  await host.overview()
  const { payload, readTitle } = await host.pass()
  assert.equal(readTitle, 10)
  assert.equal(payload.topSessions[0]?.title, 'title of session-11')
})

test('a missing header, a vanished session and a read error count as failed', async (t) => {
  t.mock.method(console, 'warn', () => { })
  const host = fakeHost({ broken: true })
  await host.overview()
  const { payload, reads } = await host.pass()
  assert.equal(reads, 2) // neither failure is remembered
  assert.equal(payload.coverage.sessionsTotal, 13)
  assert.equal(payload.coverage.sessionsOk, 10)
  assert.equal(payload.coverage.sessionsFailed, 3)
})
