import { describe, expect, it, vi } from 'vitest'
import { planeSource } from './plane-source.js'

type Call = { url: URL; init?: RequestInit }
type Reply = (url: URL, init?: RequestInit) => Response | Promise<Response>

function reply(value: unknown, status = 200): Reply {
  return () => Response.json(value, { status })
}

function mock(routes: Record<string, Reply>): { fetcher: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    calls.push({ url, init })
    const handler = routes[`${method} ${url.pathname}`] ?? routes[`GET ${url.pathname}`]
    if (!handler) throw new Error(`unexpected ${method} ${url.pathname}`)
    return handler(url, init)
  }
  return { fetcher, calls }
}

const baseUrl = 'https://plane.example.com/api/v1'
const base = '/api/v1'
const root = `${base}/workspaces/lrs`
const settings = {
  apiBase: baseUrl,
  workspaceSlug: 'lrs',
  projects: 'IOS',
  module: '',
  assignee: '',
  status: '',
  state: 'open'
}
const credential = { kind: 'token' as const, payload: { token: 'secret-token' } }
const signal = new AbortController().signal
const project = { id: 'p1', identifier: 'IOS', name: 'iOS' }
const issue = {
  id: 'i1',
  sequence_id: 157,
  name: 'Fix login',
  project: 'p1',
  state: 's1',
  assignees: ['u1'],
  priority: 'high',
  type_name: 'Work item',
  updated_at: '2026-12-01T10:00:00Z'
}
const states = [
  { id: 's1', name: 'In Progress', group: 'started' },
  { id: 's2', name: 'Done', group: 'completed' },
  { id: 's3', name: 'Backlog', group: 'backlog' }
]
const members = [
  { id: 'u1', display_name: 'Ann', email: 'ann@example.com' },
  { id: 'u2', display_name: 'Bob', email: 'bob@example.com' }
]

function projectRoutes(extra: Record<string, Reply> = {}): Record<string, Reply> {
  return {
    [`GET ${root}/projects/`]: reply({ results: [project] }),
    [`GET ${root}/projects/p1/issues/`]: reply({ results: [issue] }),
    [`GET ${root}/projects/p1/issues/i1/`]: reply(issue),
    [`GET ${root}/projects/p1/states/`]: reply({ results: states }),
    [`GET ${root}/projects/p1/work-item-types/`]: reply({ results: [] }),
    [`GET ${root}/members/`]: reply(members),
    ...extra
  }
}

describe('Plane source', () => {
  it('lists open issues from the selected projects', async () => {
    const { fetcher } = mock({
      [`GET ${root}/projects/`]: reply({ results: [project, { id: 'p2', identifier: 'LRSTB', name: 'Table' }] }),
      [`GET ${root}/work-items/`]: reply({
        results: [
          issue,
          { ...issue, id: 'i2', sequence_id: 42, project: 'p2', state: 's2' },
          { ...issue, id: 'i3', sequence_id: 158, state: 's2', name: 'Finished' }
        ]
      }),
      [`GET ${root}/projects/p1/states/`]: reply({ results: states }),
      [`GET ${root}/projects/p1/work-item-types/`]: reply({ results: [] })
    })
    const source = planeSource(fetcher)
    expect(await source.list(settings, credential, signal)).toEqual([{
      key: 'IOS-157',
      title: 'Fix login',
      url: 'https://plane.example.com/lrs/projects/p1/issues/i1/',
      status: 'In Progress',
      statusCategory: 'doing',
      type: 'Work item',
      priority: 'High',
      updatedAt: Date.parse('2026-12-01T10:00:00Z'),
      typeId: 'work-item',
      scope: { id: 'p1', name: 'IOS iOS' }
    }])
  })

  it('filters by assignee and reports an unknown member', async () => {
    const { fetcher } = mock({
      [`GET ${root}/projects/`]: reply({ results: [project] }),
      [`GET ${root}/work-items/`]: reply({ results: [issue, { ...issue, id: 'i2', sequence_id: 158, assignees: ['u2'] }] }),
      [`GET ${root}/projects/p1/states/`]: reply({ results: states }),
      [`GET ${root}/members/`]: reply(members)
    })
    const source = planeSource(fetcher)
    const found = await source.list({ ...settings, assignee: 'Ann' }, credential, signal)
    expect(found.map((entry) => entry.key)).toEqual(['IOS-157'])
    await expect(source.list({ ...settings, assignee: 'Nobody' }, credential, signal)).rejects.toMatchObject({ code: 'bad-query' })
  })

  it('treats @me as the signed-in account', async () => {
    const { fetcher } = mock({
      [`GET ${root}/projects/`]: reply({ results: [project] }),
      [`GET ${root}/work-items/`]: reply({
        results: [
          issue,
          { ...issue, id: 'i2', sequence_id: 158, assignees: ['u2'] }
        ]
      }),
      [`GET ${root}/projects/p1/states/`]: reply({ results: states }),
      [`GET ${root}/projects/p1/work-item-types/`]: reply({ results: [] }),
      [`GET ${base}/users/me/`]: reply({ id: 'u1', display_name: 'Ann', email: 'ann@example.com' })
    })
    const source = planeSource(fetcher)
    expect((await source.list({ ...settings, assignee: '@me' }, credential, signal)).map((entry) => entry.key)).toEqual(['IOS-157'])
  })

  it('limits the inbox to a module and a specific status', async () => {
    const { fetcher, calls } = mock({
      [`GET ${root}/projects/`]: reply({ results: [project] }),
      [`GET ${root}/projects/p1/modules/`]: reply({ results: [{ id: 'm1', name: 'iOS-4.3.9', project: 'p1' }] }),
      [`GET ${root}/projects/p1/modules/m1/module-issues/`]: reply({
        results: [
          { ...issue, state: 's1' },
          { ...issue, id: 'i2', sequence_id: 158, state: 's2' }
        ]
      }),
      [`GET ${root}/projects/p1/states/`]: reply({ results: states }),
      [`GET ${root}/projects/p1/work-item-types/`]: reply({ results: [] }),
      [`GET ${base}/users/me/`]: reply({ id: 'u1', display_name: 'Ann', email: 'ann@example.com' })
    })
    const source = planeSource(fetcher)
    const found = await source.list({
      ...settings,
      module: 'iOS-4.3.9',
      status: 'In Progress',
      assignee: '@me'
    }, credential, signal)
    expect(found.map((entry) => entry.key)).toEqual(['IOS-157'])
    expect(calls.some((call) => call.url.pathname.endsWith('/module-issues/'))).toBe(true)
    expect(calls.some((call) => call.url.pathname.endsWith('/work-items/'))).toBe(false)
  })

  it('reports a module or status that does not exist', async () => {
    const missingModule = mock({
      [`GET ${root}/projects/`]: reply({ results: [project] }),
      [`GET ${root}/projects/p1/modules/`]: reply({ results: [] })
    })
    await expect(planeSource(missingModule.fetcher).list({
      ...settings,
      module: 'iOS-9.9.9'
    }, credential, signal)).rejects.toMatchObject({ code: 'bad-query' })

    const missingStatus = mock({
      [`GET ${root}/projects/`]: reply({ results: [project] }),
      [`GET ${root}/projects/p1/modules/`]: reply({ results: [{ id: 'm1', name: 'iOS-4.3.9', project: 'p1' }] }),
      [`GET ${root}/projects/p1/modules/m1/module-issues/`]: reply({ results: [issue] }),
      [`GET ${root}/projects/p1/states/`]: reply({ results: states }),
      [`GET ${root}/projects/p1/work-item-types/`]: reply({ results: [] }),
      [`GET ${base}/users/me/`]: reply({ id: 'u1', display_name: 'Ann', email: 'ann@example.com' })
    })
    await expect(planeSource(missingStatus.fetcher).list({
      ...settings,
      module: 'iOS-4.3.9',
      status: '不存在',
      assignee: '@me'
    }, credential, signal)).rejects.toMatchObject({ code: 'bad-query' })
  })

  it('fetches the description and comments as a markdown snapshot', async () => {
    const { fetcher } = mock(projectRoutes({
      [`GET ${root}/projects/p1/issues/i1/`]: reply({
        ...issue,
        state_detail: { id: 's1', name: 'In Progress', group: 'started' },
        description_html: '<p>Details from Plane</p>',
        created_by: 'u2',
        type_detail: { id: 't1', name: 'Bug' }
      }),
      [`GET ${root}/projects/p1/issues/i1/comments/`]: reply({
        results: [{
          id: 'c1',
          comment_html: '<p>First note</p>',
          created_at: '2026-12-02T08:30:00Z',
          actor_detail: { id: 'u2', display_name: 'Bob' }
        }]
      })
    }))
    const source = planeSource(fetcher)
    const detail = await source.fetch(settings, credential, 'IOS-157', signal)
    expect(detail).toMatchObject({
      key: 'IOS-157',
      title: 'Fix login',
      status: 'In Progress',
      type: 'Bug'
    })
    expect(detail.markdown).toContain('# IOS-157 Fix login')
    expect(detail.markdown).toContain('Details from Plane')
    expect(detail.markdown).toContain('First note')
    expect(detail.markdown).toContain('Bob')
    expect(detail.commentState?.comments).toHaveLength(1)
    expect(detail.commentState?.comments[0]).toMatchObject({ id: 'c1', author: 'Bob', markdown: 'First note' })
  })

  it('returns incremental comments with a stable checkpoint', async () => {
    const { fetcher } = mock(projectRoutes({
      [`GET ${root}/projects/p1/issues/i1/comments/`]: reply({
        results: [{
          id: 'c1',
          comment_html: '<p>First note</p>',
          created_at: '2026-12-02T08:30:00Z',
          actor_detail: { id: 'u2', display_name: 'Bob' }
        }]
      })
    }))
    const source = planeSource(fetcher)
    const page = await source.comments?.(settings, credential, 'IOS-157', signal, { checkpoint: { createdAt: 0, ids: [] }, continuation: null })
    expect(page).toMatchObject({
      comments: [{ id: 'c1', author: 'Bob', markdown: 'First note' }],
      continuation: null,
      checkpoint: { createdAt: Date.parse('2026-12-02T08:30:00Z'), ids: ['c1'] }
    })
  })

  it('reports current state, transitions, ownership facts and project scope', async () => {
    const { fetcher } = mock(projectRoutes({
      [`GET ${root}/projects/p1/issues/i1/`]: reply({
        ...issue,
        assignees: ['u1', 'u2'],
        created_by: 'u2',
        state_detail: { id: 's1', name: 'In Progress', group: 'started' },
        type_detail: { id: 't1', name: 'Bug' }
      }),
      [`GET ${base}/users/me/`]: reply({ id: 'u1', display_name: 'Ann', email: 'ann@example.com' })
    }))
    const source = planeSource(fetcher)
    expect(await source.transitions?.(settings, credential, 'IOS-157', signal)).toEqual({
      status: 'In Progress',
      statusCategory: 'doing',
      statusId: 's1',
      options: [
        { id: 's2', name: 'Done', category: 'done', toStatusId: 's2' },
        { id: 's3', name: 'Backlog', category: 'todo', toStatusId: 's3' }
      ],
      viewer: { id: 'u1', name: 'Ann' },
      assignees: [{ id: 'u1', name: 'Ann' }, { id: 'u2', name: 'Bob' }],
      reporter: { id: 'u2', name: 'Bob' },
      type: { id: 't1', name: 'Bug' },
      scope: { id: 'p1', name: 'IOS iOS' }
    })
  })

  it('moves the state and reads it back', async () => {
    let current = 's1'
    const { fetcher, calls } = mock({
      [`GET ${root}/projects/`]: reply({ results: [project] }),
      [`GET ${root}/projects/p1/issues/`]: reply({ results: [{ ...issue, state: current }] }),
      [`GET ${root}/projects/p1/issues/i1/`]: () => Response.json({
        ...issue,
        state: current,
        state_detail: states.find((state) => state.id === current),
        description_html: '<p>Details</p>'
      }),
      [`GET ${root}/projects/p1/states/`]: reply({ results: states }),
      [`PATCH ${root}/projects/p1/issues/i1/`]: (_url, init) => {
        const body = JSON.parse(String(init?.body))
        expect(body).toEqual({ state: 's2' })
        current = body.state
        return Response.json({ ...issue, state: current })
      }
    })
    const source = planeSource(fetcher)
    expect(await source.transition?.(settings, credential, 'IOS-157', 's2', signal)).toEqual({
      status: 'Done',
      statusCategory: 'done'
    })
    expect(calls.some((call) => call.init?.method === 'PATCH')).toBe(true)
  })

  it('posts comments with markdown formatting and mentions', async () => {
    const { fetcher, calls } = mock(projectRoutes({
      [`POST ${root}/projects/p1/issues/i1/comments/`]: (_url, init) => {
        const body = JSON.parse(String(init?.body))
        expect(body.comment_html).toContain('<strong>Done</strong>')
        expect(body.comment_html).toContain('<mention-component')
        expect(body.comment_html).toContain('entity_identifier="u1"')
        return Response.json({ id: 'c1' })
      }
    }))
    const source = planeSource(fetcher)
    expect(await source.comment?.(settings, credential, 'IOS-157', {
      markdown: '**Done**',
      writeId: '8a3f0f45-7ee3-4c2c-a6f4-5b7d6ef2e9f1',
      mentions: [{ id: 'u1', name: 'Ann' }]
    }, signal)).toEqual({
      id: 'c1',
      url: 'https://plane.example.com/lrs/projects/p1/issues/i1/#comment-c1'
    })
    expect(calls.some((call) => call.init?.method === 'POST')).toBe(true)
  })

  it('recovers a native comment id from the write marker when the POST answer omits it', async () => {
    const writeId = '2f6d1a7b-5e4c-4f7e-9a4d-1c2b3a4d5e6f'
    const { fetcher } = mock(projectRoutes({
      [`POST ${root}/projects/p1/issues/i1/comments/`]: (_url, init) => {
        const body = JSON.parse(String(init?.body))
        expect(body.comment_html).toContain(`antumi-write:${writeId}`)
        return Response.json({})
      },
      [`GET ${root}/projects/p1/issues/i1/comments/`]: reply({
        results: [{
          id: 'c9',
          comment_html: `<p>Done</p><!-- antumi-write:${writeId} -->`,
          created_at: '2026-12-02T09:00:00Z',
          actor_detail: { id: 'u1', display_name: 'Ann' }
        }]
      })
    }))
    const source = planeSource(fetcher)
    expect(await source.comment?.(settings, credential, 'IOS-157', {
      markdown: 'Done',
      writeId
    }, signal)).toEqual({
      id: 'c9',
      url: 'https://plane.example.com/lrs/projects/p1/issues/i1/#comment-c9'
    })
  })

  it('logs in, retries a rejected token and reads the environment credential', async () => {
    let calls = 0
    const { fetcher } = mock({
      [`GET ${base}/users/me/`]: () => {
        calls += 1
        return calls === 1
          ? Response.json({ detail: 'Unauthorized' }, { status: 401 })
          : Response.json({ id: 'u1', display_name: 'Ann', email: 'ann@example.com' })
      }
    })
    const prompts: unknown[] = []
    const session = {
      prompt: async (prompt: unknown) => {
        prompts.push(prompt)
        return prompts.length === 1 ? 'bad-token' : 'good-token'
      },
      notify: vi.fn()
    }
    const source = planeSource(fetcher)
    expect(await source.login(session, settings, signal)).toEqual({
      credential: { kind: 'token', payload: { token: 'good-token' } },
      account: 'Ann'
    })
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toMatchObject({ error: 'Token 无效或已过期，请重新输入' })
    expect(session.notify).toHaveBeenCalled()
    expect(source.envCredential?.({ PLANE_TOKEN: ' env-token ' })).toEqual({ kind: 'token', payload: { token: 'env-token' } })
    expect(source.envCredential?.({})).toBeNull()
  })

  it('normalizes settings and keys', async () => {
    const source = planeSource()
    expect(source.normalizeSettings(settings)).toEqual(settings)
    expect(source.normalizeKey?.(' ios-157 ')).toBe('IOS-157')
  })
})
