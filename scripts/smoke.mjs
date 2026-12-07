import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = 'lrs-plane-rest-api'
const token = 'test-token'
const project = { id: 'p1', identifier: 'IOS', name: 'iOS' }
const states = [
  { id: 's1', name: 'In Progress', group: 'started' },
  { id: 's2', name: 'Done', group: 'completed' }
]
const issue = {
  id: 'i1',
  sequence_id: 157,
  name: 'Fix login',
  project: 'p1',
  state: 's1',
  assignees: ['u1'],
  created_by: 'u2',
  priority: 'high',
  type_detail: { id: 't1', name: 'Bug' },
  description_html: '<p>Details from Plane</p>',
  updated_at: '2026-12-01T10:00:00Z'
}
const members = [
  { id: 'u1', display_name: 'Ann', email: 'ann@example.com' },
  { id: 'u2', display_name: 'Bob', email: 'bob@example.com' }
]
let currentState = 's1'
let lastComment = ''

function json(response, value, status = 200) {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(value))
}

async function body(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null
}

const server = createServer(async (request, response) => {
  if (request.headers['x-api-key'] !== token) return json(response, { detail: 'Unauthorized' }, 401)
  const url = new URL(request.url ?? '/', 'http://127.0.0.1')
  const method = request.method ?? 'GET'
  const route = `${method} ${url.pathname}`
  try {
    if (route === 'GET /api/v1/workspaces/lrs/projects/') return json(response, { results: [project] })
    if (route === 'GET /api/v1/workspaces/lrs/work-items/') return json(response, { results: [issue] })
    if (route === 'GET /api/v1/workspaces/lrs/projects/p1/modules/') {
      return json(response, { results: [{ id: 'm1', name: 'iOS-4.3.9', project: 'p1' }] })
    }
    if (route === 'GET /api/v1/workspaces/lrs/projects/p1/modules/m1/module-issues/') {
      return json(response, { results: [issue] })
    }
    if (route === 'GET /api/v1/workspaces/lrs/projects/p1/issues/') return json(response, { results: [issue] })
    if (route === 'GET /api/v1/workspaces/lrs/projects/p1/issues/i1/') {
      return json(response, { ...issue, state: currentState, state_detail: states.find((state) => state.id === currentState) })
    }
    if (route === 'GET /api/v1/workspaces/lrs/projects/p1/states/') return json(response, { results: states })
    if (route === 'GET /api/v1/workspaces/lrs/projects/p1/work-item-types/') {
      return json(response, { results: [{ id: 't1', name: 'Bug' }] })
    }
    if (route === 'GET /api/v1/workspaces/lrs/members/') return json(response, members)
    if (route === 'GET /api/v1/users/me/') return json(response, members[0])
    if (route === 'GET /api/v1/workspaces/lrs/projects/p1/issues/i1/comments/') {
      return json(response, {
        results: [{
          id: 'c1',
          comment_html: '<p>First note</p>',
          created_at: '2026-12-02T08:30:00Z',
          actor_detail: { id: 'u2', display_name: 'Bob' }
        }]
      })
    }
    if (route === 'PATCH /api/v1/workspaces/lrs/projects/p1/issues/i1/') {
      const update = await body(request)
      assert.equal(update.state, 's2')
      currentState = update.state
      return json(response, { ...issue, state: currentState })
    }
    if (route === 'POST /api/v1/workspaces/lrs/projects/p1/issues/i1/comments/') {
      const update = await body(request)
      lastComment = update.comment_html
      return json(response, { id: 'c2' })
    }
    return json(response, { detail: 'Not found' }, 404)
  } catch (error) {
    return json(response, { detail: error instanceof Error ? error.message : 'failed' }, 500)
  }
})

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const address = server.address()
if (!address || typeof address === 'string') throw new Error('mock server did not bind')
const apiBase = `http://127.0.0.1:${address.port}/api/v1`
const settings = {
  apiBase,
  workspaceSlug: 'lrs',
  projects: 'IOS',
  module: 'iOS-4.3.9',
  assignee: '@me',
  status: 'In Progress',
  state: 'open'
}
const credential = { kind: 'token', payload: { token } }

function call(method, params, promptAnswer) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['dist/plugin/main.mjs'], {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH }
    })
    const lines = createInterface({ input: child.stdout })
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => finish(new Error(`timeout in ${method}`)), 15_000)
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      lines.close()
      child.kill()
      if (error) reject(new Error(`${error.message}${stderr ? `\n${stderr}` : ''}`))
      else resolve(value)
    }
    child.stderr.on('data', (chunk) => { stderr += chunk })
    lines.on('line', (line) => {
      let message
      try {
        message = JSON.parse(line)
      } catch (error) {
        finish(error)
        return
      }
      if (message.type === 'prompt') {
        child.stdin.write(`${JSON.stringify({ type: 'answer', id: message.id, value: promptAnswer ?? '' })}\n`)
        return
      }
      if (message.type === 'result' && message.id === 'hello') {
        child.stdin.write(`${JSON.stringify({ type: 'call', id: 'call', method, params })}\n`)
        return
      }
      if (message.type === 'result' && message.id === 'call') {
        finish(null, message.result)
        return
      }
      if (message.type === 'error' && message.id === 'call') {
        finish(new Error(message.error?.message ?? `${method} failed`))
      }
    })
    child.on('error', (error) => finish(error))
    child.stdin.write(`${JSON.stringify({ type: 'call', id: 'hello', method: 'handshake', params: { protocolVersion: 1 } })}\n`)
  })
}

try {
  assert.deepEqual(await call('normalizeSettings', { source, settings }), settings)
  assert.deepEqual(await call('login', { source, settings }, token), {
    credential: { kind: 'token', payload: { token } },
    account: members[0].display_name
  })

  const listed = await call('list', { source, settings, credential })
  assert.equal(listed.length, 1)
  assert.equal(listed[0].key, 'IOS-157')
  assert.equal(listed[0].status, 'In Progress')
  assert.equal(listed[0].priority, 'High')

  const fetched = await call('fetch', { source, settings, credential, key: 'IOS-157' })
  assert.match(fetched.markdown, /# IOS-157 Fix login/)
  assert.match(fetched.markdown, /Details from Plane/)
  assert.match(fetched.markdown, /First note/)
  assert.equal(fetched.commentState.comments.length, 1)

  const comments = await call('comments', {
    source,
    settings,
    credential,
    key: 'IOS-157',
    checkpoint: { createdAt: 0, ids: [] },
    continuation: null
  })
  assert.equal(comments.comments.length, 1)
  assert.equal(comments.comments[0].id, 'c1')

  const facts = await call('transitions', { source, settings, credential, key: 'IOS-157' })
  assert.equal(facts.viewer.id, 'u1')
  assert.equal(facts.assignees.length, 1)
  assert.equal(facts.options[0].id, 's2')

  assert.deepEqual(await call('transition', { source, settings, credential, key: 'IOS-157', id: 's2' }), {
    status: 'Done',
    statusCategory: 'done'
  })

  assert.deepEqual(await call('comment', {
    source,
    settings,
    credential,
    key: 'IOS-157',
    markdown: '**Done**',
    writeId: '8a3f0f45-7ee3-4c2c-a6f4-5b7d6ef2e9f1',
    mentions: [{ id: 'u1', name: 'Ann' }]
  }), {
    id: 'c2',
    url: `${apiBase.replace('/api/v1', '')}/lrs/projects/p1/issues/i1/#comment-c2`
  })
  assert.match(lastComment, /<strong>Done<\/strong>/)
  assert.match(lastComment, /mention-component/)

  process.stdout.write('Local mock Plane smoke test passed.\n')
} finally {
  server.close()
}
