import { describe, expect, it } from 'vitest'
import { PlaneClient, parseComment, parseIssue } from './plane-client.js'

type Call = { url: URL; init?: RequestInit }
type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>

function mock(handler: Handler): { fetcher: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    return handler(url, init)
  }
  return { fetcher, calls }
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status })
}

const base = 'https://plane.example.com/api/v1'
const root = `${base}/workspaces/lrs`
const signal = new AbortController().signal
const project = { id: 'p1', identifier: 'IOS', name: 'iOS' }

function client(fetcher: typeof fetch, apiBase = base): PlaneClient {
  return new PlaneClient(apiBase, 'lrs', 'secret-token', fetcher)
}

describe('Plane REST client', () => {
  it('reads projects with the API key headers', async () => {
    const { fetcher, calls } = mock((url) => {
      expect(url.pathname).toBe('/api/v1/workspaces/lrs/projects/')
      return json({ results: [{ id: 'p1', identifier: 'ios', name: 'iOS' }] })
    })
    expect(await client(fetcher).projects(signal)).toEqual([project])
    expect(calls[0]?.init?.headers).toMatchObject({
      'X-API-Key': 'secret-token',
      Accept: 'application/json'
    })
  })

  it('follows next_cursor without changing the host', async () => {
    const { fetcher, calls } = mock((url) => {
      if (!url.searchParams.get('cursor')) {
        return json({ results: [{ id: 'p1', identifier: 'IOS', name: 'iOS' }], next_cursor: 'next-1' })
      }
      return json({ results: [{ id: 'p2', identifier: 'LRSTB', name: 'Table' }] })
    })
    expect((await client(fetcher).projects(signal)).map((entry) => entry.identifier)).toEqual(['IOS', 'LRSTB'])
    expect(calls).toHaveLength(2)
    expect(calls[1]?.url.searchParams.get('cursor')).toBe('next-1')
  })

  it('does not follow a cross-origin next URL', async () => {
    const { fetcher, calls } = mock(() => json({
      results: [{ id: 'p1', identifier: 'IOS', name: 'iOS' }],
      next: 'https://other.example/api/v1/workspaces/lrs/projects/?page=2'
    }))
    expect(await client(fetcher).projects(signal)).toHaveLength(1)
    expect(calls).toHaveLength(1)
  })

  it('falls back to project issues when the workspace work-item endpoint is absent', async () => {
    const { fetcher, calls } = mock((url) => {
      if (url.pathname === '/api/v1/workspaces/lrs/work-items/') return json({ detail: 'Not found' }, 404)
      if (url.pathname === '/api/v1/workspaces/lrs/projects/p1/issues/') {
        return json({
          results: [{
            id: 'i1',
            sequence_id: 157,
            name: 'Fix login',
            state: 's1',
            project: 'p1',
            assignees: ['u1'],
            priority: 'high',
            updated_at: '2026-12-01T10:00:00Z'
          }]
        })
      }
      throw new Error(`unexpected ${url.pathname}`)
    })
    const issues = await client(fetcher).workItems([project], signal)
    expect(issues).toMatchObject([{
      id: 'i1',
      sequence: 157,
      title: 'Fix login',
      projectId: 'p1',
      projectDetail: project,
      assigneeIds: ['u1'],
      priority: 'high'
    }])
    expect(calls.map((call) => call.url.pathname)).toEqual([
      '/api/v1/workspaces/lrs/work-items/',
      '/api/v1/workspaces/lrs/projects/p1/issues/'
    ])
  })

  it('finds an issue by sequence inside a project', async () => {
    const { fetcher } = mock((url) => {
      expect(url.pathname).toBe('/api/v1/workspaces/lrs/projects/p1/issues/')
      expect(url.searchParams.get('sequence_id')).toBe('157')
      return json({
        results: [
          { id: 'i0', sequence_id: 156, name: 'Older', project: 'p1' },
          { id: 'i1', sequence_id: 157, name: 'Fix login', project: 'p1' }
        ]
      })
    })
    expect(await client(fetcher).issueBySequence(project, 157, signal)).toMatchObject({ id: 'i1', title: 'Fix login' })
  })

  it('reads comments and their author', async () => {
    const { fetcher } = mock((url) => {
      if (url.pathname.endsWith('/comments/')) {
        return json({
          results: [{
            id: 'c1',
            comment_html: '<p>Hello <strong>team</strong></p>',
            created_at: '2026-12-02T08:30:00Z',
            actor_detail: { id: 'u1', display_name: 'Ann', is_bot: false }
          }]
        })
      }
      throw new Error(`unexpected ${url.pathname}`)
    })
    const issue = parseIssue({ id: 'i1', sequence_id: 157, name: 'Fix login', project: 'p1' })
    if (!issue) throw new Error('invalid fixture')
    expect(await client(fetcher).comments(project, issue, signal)).toEqual([{
      id: 'c1',
      html: '<p>Hello <strong>team</strong></p>',
      createdAt: Date.parse('2026-12-02T08:30:00Z'),
      updatedAt: null,
      authorId: 'u1',
      authorName: 'Ann',
      bot: false
    }])
  })

  it('maps authentication and server failures without leaking the response body', async () => {
    const unauthorized = mock(() => new Response('secret-token', { status: 401 }))
    await expect(client(unauthorized.fetcher).projects(signal)).rejects.toMatchObject({ code: 'auth-failed' })
    const failed = mock(() => new Response('secret-token', { status: 500 }))
    const error = await client(failed.fetcher).projects(signal).catch((reason: unknown) => reason)
    expect(error).toMatchObject({ code: 'request-failed' })
    expect(String(error)).not.toContain('secret-token')
  })

  it('uses the current-user endpoint and the v2 state field', async () => {
    const { fetcher, calls } = mock((url, init) => {
      if (url.pathname === '/api/v2/users/me/') return json({ id: 'u1', display_name: 'Ann', email: 'ann@example.com' })
      if (init?.method === 'PATCH') {
        expect(url.pathname).toBe('/api/v2/workspaces/lrs/projects/p1/work-items/i1/')
        expect(JSON.parse(String(init.body))).toEqual({ state_id: 's2' })
        return json({ id: 'i1', sequence_id: 157, state_id: 's2', project_id: 'p1' })
      }
      throw new Error(`unexpected ${init?.method ?? 'GET'} ${url.pathname}`)
    })
    const api = client(fetcher, 'https://plane.example.com/api/v2')
    expect(await api.currentUser(signal)).toMatchObject({ id: 'u1', name: 'Ann' })
    const issue = parseIssue({ id: 'i1', sequence_id: 157, name: 'Fix login', project_id: 'p1' })
    if (!issue) throw new Error('invalid fixture')
    await api.updateState(project, issue, 's2', signal)
    expect(calls.map((call) => call.url.pathname)).toEqual([
      '/api/v2/users/me/',
      '/api/v2/workspaces/lrs/projects/p1/work-items/i1/'
    ])
  })

  it('posts comments with comment_html and falls back to the work-items route', async () => {
    const { fetcher, calls } = mock((url, init) => {
      if (init?.method !== 'POST') throw new Error('unexpected read')
      if (url.pathname.endsWith('/issues/i1/comments/')) return json({ detail: 'Not found' }, 404)
      if (url.pathname.endsWith('/work-items/i1/comments/')) {
        expect(JSON.parse(String(init.body))).toEqual({ comment_html: '<p>Hello</p>' })
        return json({ id: 'c1' })
      }
      throw new Error(`unexpected ${url.pathname}`)
    })
    const issue = parseIssue({ id: 'i1', sequence_id: 157, name: 'Fix login', project: 'p1' })
    if (!issue) throw new Error('invalid fixture')
    expect(await client(fetcher).createComment(project, issue, '<p>Hello</p>', signal)).toEqual({ id: 'c1' })
    expect(calls).toHaveLength(2)
  })

  it('reads project modules and the issues inside a module', async () => {
    const { fetcher } = mock((url) => {
      if (url.pathname === '/api/v1/workspaces/lrs/projects/p1/modules/') {
        return json({ results: [{ id: 'm1', name: 'iOS-4.3.9', project: 'p1' }] })
      }
      if (url.pathname === '/api/v1/workspaces/lrs/projects/p1/modules/m1/module-issues/') {
        return json({ results: [{ id: 'i1', sequence_id: 157, name: 'Fix login', project: 'p1', state: 's1' }] })
      }
      throw new Error(`unexpected ${url.pathname}`)
    })
    const api = client(fetcher)
    const modules = await api.modules('p1', signal)
    expect(modules).toEqual([{ id: 'm1', name: 'iOS-4.3.9', projectId: 'p1' }])
    const module = modules[0]
    if (!module) throw new Error('missing module fixture')
    expect(await api.moduleIssues(project, module, signal)).toMatchObject([{
      id: 'i1',
      sequence: 157,
      projectId: 'p1',
      projectDetail: project
    }])
  })

  it('parses v2 fields and nested state/type details', () => {
    expect(parseIssue({
      id: 'i1',
      sequence_id: 157,
      name: 'Fix login',
      project_id: 'p1',
      state_id: 's1',
      state_detail: { id: 's1', name: 'In Progress', group: 'started' },
      type_id: 't1',
      type_detail: { id: 't1', name: 'Bug' },
      assignee_ids: ['u1'],
      created_by_id: 'u2',
      updated_at: '2026-12-01T10:00:00Z'
    })).toMatchObject({
      id: 'i1',
      sequence: 157,
      stateId: 's1',
      typeId: 't1',
      typeName: 'Bug',
      assigneeIds: ['u1'],
      createdBy: 'u2'
    })
    expect(parseComment({
      id: 'c1',
      comment_html: '<p>Hi</p>',
      created_at: '2026-12-01T10:00:00Z',
      created_by_id: 'u1',
      created_by_detail: { id: 'u1', display_name: 'Ann' }
    })).toMatchObject({ id: 'c1', authorId: 'u1', authorName: 'Ann' })
  })
})
