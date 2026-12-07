import {
  commentPage,
  commentState,
  SourceError,
  type SourceComment,
  type SourceCommentOptions,
  type SourceCommentPage,
  type SourceCommentState,
  type SourceCredential,
  type SourceIssue,
  type SourceIssueDetail,
  type SourcePlugin,
  type SourceStatusResult,
  type SourceTransitions,
  type SourceUser
} from '@antumi/plugin-sdk'
import { commentHtml, htmlToMarkdown } from './markdown.js'
import {
  PlaneClient,
  type PlaneComment,
  type PlaneIssue,
  type PlaneMember,
  type PlaneModule,
  type PlaneProject,
  type PlaneState
} from './plane-client.js'
import { formatKey, parseKey, readSettings, settingsRecord, type PlaneSettings } from './settings.js'

const LIST_BUDGET_MS = 15_000
const MAX_SNAPSHOT = 50_000
const MAX_COMMENT = 50_000
const MAX_USERS = 50

function tokenOf(credential: SourceCredential): string {
  if (credential.kind !== 'token' || !credential.payload.token) {
    throw new SourceError('not-configured', '请先登录 Plane')
  }
  return credential.payload.token
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max)
}

function stateCategory(group: string): SourceIssue['statusCategory'] {
  const value = group.toLowerCase()
  if (['completed', 'done', 'cancelled', 'canceled'].includes(value)) return 'done'
  if (['started', 'in_progress', 'in-progress', 'doing'].includes(value)) return 'doing'
  if (['backlog', 'unstarted', 'todo'].includes(value)) return 'todo'
  return 'unknown'
}

function priorityLabel(value: string): string | null {
  const priority = value.trim().toLowerCase()
  if (!priority || priority === 'none') return null
  if (priority === 'urgent') return 'Urgent'
  if (priority === 'high') return 'High'
  if (priority === 'medium') return 'Medium'
  if (priority === 'low') return 'Low'
  return truncate(value, 100)
}

function userName(members: readonly PlaneMember[], id: string): string {
  return members.find((member) => member.id === id)?.name || id
}

function user(members: readonly PlaneMember[], id: string): SourceUser {
  return { id: truncate(id, 500), name: truncate(userName(members, id), 200) }
}

function issueUrl(client: PlaneClient, project: PlaneProject, issue: PlaneIssue): string {
  return `${client.webOrigin}/${encodeURIComponent(client.workspaceSlug)}/projects/${encodeURIComponent(project.id)}/issues/${encodeURIComponent(issue.id)}/`
}

function toSourceIssue(client: PlaneClient, project: PlaneProject, issue: PlaneIssue, state: PlaneState | null): SourceIssue {
  return {
    key: `${project.identifier}-${issue.sequence}`,
    title: truncate(issue.title, 200),
    url: issueUrl(client, project, issue),
    status: truncate(state?.name || 'Unknown', 100),
    statusCategory: stateCategory(state?.group || 'unknown'),
    type: truncate(issue.typeName, 100),
    priority: priorityLabel(issue.priority),
    updatedAt: issue.updatedAt,
    typeId: truncate(issue.typeId, 500),
    scope: {
      id: truncate(project.id, 500),
      name: truncate(`${project.identifier} ${project.name}`, 200)
    }
  }
}

function toSourceComment(comment: PlaneComment, url: string): SourceComment {
  const markdown = htmlToMarkdown(comment.html)
  const truncated = markdown.length > MAX_COMMENT
  return {
    id: truncate(comment.id, 500),
    author: truncate(comment.authorName || comment.authorId || 'Unknown', 500),
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    url,
    markdown: truncated ? markdown.slice(0, MAX_COMMENT) : markdown,
    truncated,
    ...(comment.authorId ? { authorId: truncate(comment.authorId, 500) } : {}),
    ...(comment.bot ? { bot: true } : {})
  }
}

function snapshot(
  client: PlaneClient,
  project: PlaneProject,
  issue: PlaneIssue,
  state: PlaneState | null,
  members: readonly PlaneMember[],
  comments: readonly PlaneComment[]
): string {
  const lines = [
    `# ${project.identifier}-${issue.sequence} ${issue.title}`,
    `状态：${state?.name || 'Unknown'}`,
    `项目：${project.identifier} ${project.name}`,
    `优先级：${priorityLabel(issue.priority) ?? '无'}`,
    `处理人：${issue.assigneeIds.map((id) => userName(members, id)).join('、') || '未分配'}`,
    `更新时间：${issue.updatedAt ? new Date(issue.updatedAt).toISOString() : '未知'}`,
    `链接：${issueUrl(client, project, issue)}`,
    '',
    '## 描述',
    htmlToMarkdown(issue.descriptionHtml) || '（无描述）'
  ]
  const recent = comments.slice(-20)
  if (recent.length) {
    lines.push('', '## 最近评论')
    for (const comment of recent) {
      lines.push(
        `### ${comment.authorName || comment.authorId || 'Unknown'} · ${comment.createdAt ? new Date(comment.createdAt).toISOString() : '未知时间'}`,
        '',
        htmlToMarkdown(comment.html) || '（空评论）'
      )
    }
  }
  return truncate(lines.join('\n'), MAX_SNAPSHOT)
}

function selectProjects(projects: readonly PlaneProject[], identifiers: readonly string[]): PlaneProject[] {
  if (!identifiers.length) return [...projects]
  const byIdentifier = new Map(projects.map((project) => [project.identifier, project]))
  const selected: PlaneProject[] = []
  const missing: string[] = []
  for (const identifier of identifiers) {
    const project = byIdentifier.get(identifier)
    if (project) selected.push(project)
    else missing.push(identifier)
  }
  if (missing.length) throw new SourceError('bad-query', `工作区里找不到项目 ${missing.join('、')}`)
  return selected
}

function resolveMember(members: readonly PlaneMember[], value: string): PlaneMember {
  const needle = value.trim().toLowerCase()
  const found = members.find((member) => member.id.toLowerCase() === needle)
    ?? members.find((member) => member.name.toLowerCase() === needle)
    ?? members.find((member) => member.email.toLowerCase() === needle)
  if (!found) throw new SourceError('bad-query', `找不到处理人「${value}」`)
  return found
}

function moduleMatches(module: PlaneModule, value: string): boolean {
  const wanted = value.trim().toLowerCase()
  return module.id.toLowerCase() === wanted || module.name.trim().toLowerCase() === wanted
}

function statusMatches(state: PlaneState, value: string): boolean {
  const wanted = value.trim().toLowerCase()
  return state.id.toLowerCase() === wanted || state.name.trim().toLowerCase() === wanted
}

async function modulesForProjects(
  client: PlaneClient,
  projects: readonly PlaneProject[],
  signal: AbortSignal
): Promise<PlaneModule[]> {
  const found: PlaneModule[] = []
  let successes = 0
  let forbidden = 0
  await mapLimit(projects, 6, async (project) => {
    try {
      const modules = await client.modules(project.id, signal)
      successes += 1
      found.push(...modules.map((module) => ({ ...module, projectId: project.id })))
    } catch (failure) {
      signal.throwIfAborted()
      if (failure instanceof SourceError && failure.code === 'forbidden') {
        forbidden += 1
        return
      }
      if (failure instanceof SourceError && failure.code === 'not-found') return
      throw failure
    }
  })
  if (!successes && forbidden) throw new SourceError('forbidden', '当前 Token 没有访问这些项目的权限')
  return found
}

async function optional<T>(promise: Promise<T>, signal: AbortSignal, fallback: T): Promise<T> {
  try {
    return await promise
  } catch {
    signal.throwIfAborted()
    return fallback
  }
}

async function mapLimit<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let at = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = at
      at += 1
      const item = items[index]
      if (item === undefined) return
      await run(item)
    }
  })
  await Promise.all(workers)
}

async function resolveProject(
  client: PlaneClient,
  settings: PlaneSettings,
  key: string,
  signal: AbortSignal
): Promise<{ project: PlaneProject; sequence: number }> {
  const parsed = parseKey(key)
  const projects = await client.projects(signal)
  const project = projects.find((entry) => entry.identifier === parsed.project)
  if (!project) {
    throw new SourceError('not-found', `项目标识 ${parsed.project} 不在工作区 ${settings.workspaceSlug}`)
  }
  return { project, sequence: parsed.sequence }
}

async function loadIssue(client: PlaneClient, project: PlaneProject, sequence: number, signal: AbortSignal): Promise<PlaneIssue> {
  const found = await client.issueBySequence(project, sequence, signal)
  return client.issueDetail(project, found, signal)
}

function currentState(issue: PlaneIssue, states: readonly PlaneState[]): PlaneState | null {
  return issue.stateDetail ?? states.find((state) => state.id === issue.stateId) ?? null
}

function commentId(value: unknown): string {
  if (value === null || typeof value !== 'object') return ''
  if (!Array.isArray(value)) {
    const raw = value as Record<string, unknown>
    const direct = typeof raw.id === 'string' ? raw.id : ''
    if (direct) return direct
    const comment = raw.comment
    if (comment !== null && typeof comment === 'object' && !Array.isArray(comment)) {
      const nested = comment as Record<string, unknown>
      return typeof nested.id === 'string' ? nested.id : ''
    }
  }
  return ''
}

export function planeSource(fetchImpl: typeof fetch = fetch): SourcePlugin {
  const clientFor = (settings: PlaneSettings, credential: SourceCredential): PlaneClient =>
    new PlaneClient(settings.apiBase, settings.workspaceSlug, tokenOf(credential), fetchImpl)

  return {
    id: 'lrs-plane-rest-api',

    normalizeSettings(values) {
      return settingsRecord(readSettings(values))
    },

    normalizeKey(value) {
      return formatKey(parseKey(value))
    },

    envCredential: (env) => {
      const token = env.PLANE_TOKEN?.trim()
      return token ? { kind: 'token', payload: { token } } : null
    },

    async login(session, settings, signal) {
      const parsed = readSettings(settings)
      let error: string | undefined
      session.notify({ message: '正在验证 Plane 账号' })
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const token = (
          await session.prompt({
            kind: 'secret',
            label: 'Plane API Token',
            hint: `填写 ${parsed.apiBase} 的 API Token，只保存在本机。Token 可在 Plane 的个人设置里创建。`,
            ...(error ? { error } : {})
          })
        ).trim()
        if (!token) {
          error = 'Token 不能为空'
          continue
        }
        const client = new PlaneClient(parsed.apiBase, parsed.workspaceSlug, token, fetchImpl)
        try {
          let account: string
          try {
            const user = await client.currentUser(signal)
            account = user.name || user.email || `Plane ${parsed.workspaceSlug}`
          } catch (failure) {
            signal.throwIfAborted()
            if (!(failure instanceof SourceError) || !['not-found', 'forbidden'].includes(failure.code)) throw failure
            const projects = await client.projects(signal)
            account = projects[0] ? `Plane ${parsed.workspaceSlug} · ${projects[0].identifier}` : `Plane ${parsed.workspaceSlug}`
          }
          return { credential: { kind: 'token', payload: { token } }, account }
        } catch (failure) {
          signal.throwIfAborted()
          if (failure instanceof SourceError && failure.code === 'auth-failed' && attempt < 3) {
            error = 'Token 无效或已过期，请重新输入'
            continue
          }
          if (failure instanceof SourceError && failure.code === 'not-found') {
            throw new SourceError('invalid-settings', '工作区 slug 不存在，或 Token 无权访问该工作区')
          }
          throw failure
        }
      }
      throw new SourceError('auth-failed', 'Plane 登录失败')
    },

    async list(settings, credential, signal) {
      const parsed = readSettings(settings)
      const client = clientFor(parsed, credential)
      const limited = AbortSignal.any([signal, AbortSignal.timeout(LIST_BUDGET_MS)])
      try {
        const projects = await client.projects(limited)
        const selected = selectProjects(projects, parsed.projects)
        const wantsMe = parsed.assignee === '@me'
        const loadIssues = async (): Promise<PlaneIssue[]> => {
          if (!parsed.module) return client.workItems(selected, limited)
          const modules = await modulesForProjects(client, selected, limited)
          const matching = modules.filter((module) => moduleMatches(module, parsed.module))
          if (!matching.length) throw new SourceError('bad-query', `找不到模块「${parsed.module}」`)
          const collections = await Promise.all(matching.map((module) => {
            const project = selected.find((entry) => entry.id === module.projectId)
            if (!project) throw new SourceError('request-failed', `模块「${module.name}」缺少所属项目`)
            return client.moduleIssues(project, module, limited)
          }))
          return collections.flat()
        }
        const [issues, members, viewer] = await Promise.all([
          loadIssues(),
          parsed.assignee && !wantsMe ? client.members(limited) : Promise.resolve([]),
          wantsMe ? client.currentUser(limited) : Promise.resolve(null)
        ])
        if (wantsMe && !viewer) throw new SourceError('auth-failed', '无法读取当前 Plane 账号，请重新登录')
        const owner = wantsMe ? viewer : parsed.assignee ? resolveMember(members, parsed.assignee) : null
        const visible = issues.filter((issue) => issue.projectDetail
          && (!parsed.projects.length || selected.some((entry) => entry.id === issue.projectDetail?.id)))
        const projectIds = [...new Set(visible.map((issue) => issue.projectId).filter(Boolean))].slice(0, 30)
        const states = new Map<string, Map<string, PlaneState>>()
        const types = new Map<string, Map<string, string>>()
        await mapLimit(projectIds, 6, async (projectId) => {
          const [foundStates, foundTypes] = await Promise.all([
            optional(client.states(projectId, limited), limited, []),
            optional(client.workItemTypes(projectId, limited), limited, [])
          ])
          states.set(projectId, new Map(foundStates.map((state) => [state.id, state])))
          types.set(projectId, new Map(foundTypes.map((type) => [type.id, type.name])))
        })
        const wantedStatus = parsed.status.trim().toLowerCase()
        const statusKnown = !wantedStatus || [...states.values()]
          .some((entries) => [...entries.values()].some((state) => statusMatches(state, wantedStatus)))

        const found: SourceIssue[] = []
        for (const issue of visible) {
          const project = issue.projectDetail
          if (!project || !issue.sequence) continue
          const state = currentState(issue, [...(states.get(project.id)?.values() ?? [])])
          if (wantedStatus) {
            if (!state || !statusMatches(state, wantedStatus)) continue
          } else if (parsed.state === 'open' && stateCategory(state?.group || 'unknown') === 'done') continue
          if (owner && !issue.assigneeIds.includes(owner.id)) continue
          const typeName = types.get(project.id)?.get(issue.typeId) || issue.typeName
          found.push(toSourceIssue(client, project, { ...issue, typeName }, state))
        }
        if (wantedStatus && !statusKnown && visible.length > 0) {
          throw new SourceError('bad-query', `找不到状态「${parsed.status}」`)
        }
        const unique = new Map(found.map((entry) => [entry.key, entry]))
        return [...unique.values()]
          .sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
          .slice(0, 200)
      } catch (failure) {
        if (limited.aborted && !signal.aborted) {
          throw new SourceError('bad-query', '同步超时，请填写项目筛选缩小范围后重试')
        }
        throw failure
      }
    },

    async fetch(settings, credential, key, signal) {
      const parsed = readSettings(settings)
      const client = clientFor(parsed, credential)
      const { project, sequence } = await resolveProject(client, parsed, key, signal)
      const issue = await loadIssue(client, project, sequence, signal)
      const [states, types, members] = await Promise.all([
        optional(client.states(project.id, signal), signal, []),
        optional(client.workItemTypes(project.id, signal), signal, []),
        optional(client.members(signal), signal, [])
      ])
      const state = currentState(issue, states)
      const typeName = types.find((type) => type.id === issue.typeId)?.name || issue.typeName
      const identified = { ...issue, typeName }
      const summary = toSourceIssue(client, project, identified, state)
      let commentSnapshot: SourceCommentState | undefined
      let comments: PlaneComment[] = []
      try {
        comments = await client.comments(project, issue, signal)
        const sourceComments = comments.map((comment) => toSourceComment(comment, issueUrl(client, project, issue)))
        commentSnapshot = commentState(sourceComments)
      } catch (failure) {
        signal.throwIfAborted()
        if (!(failure instanceof SourceError) || !['not-found', 'forbidden'].includes(failure.code)) throw failure
      }
      return {
        ...summary,
        markdown: snapshot(client, project, identified, state, members, comments),
        ...(commentSnapshot ? { commentState: commentSnapshot } : {})
      } satisfies SourceIssueDetail
    },

    async comments(settings, credential, key, signal, options: SourceCommentOptions): Promise<SourceCommentPage> {
      const parsed = readSettings(settings)
      const client = clientFor(parsed, credential)
      const { project, sequence } = await resolveProject(client, parsed, key, signal)
      const issue = await loadIssue(client, project, sequence, signal)
      const comments = await client.comments(project, issue, signal)
      return commentPage(comments.map((comment) => toSourceComment(comment, issueUrl(client, project, issue))), options)
    },

    async transitions(settings, credential, key, signal): Promise<SourceTransitions> {
      const parsed = readSettings(settings)
      const client = clientFor(parsed, credential)
      const { project, sequence } = await resolveProject(client, parsed, key, signal)
      const issue = await loadIssue(client, project, sequence, signal)
      const [states, types, members, viewer] = await Promise.all([
        client.states(project.id, signal),
        optional(client.workItemTypes(project.id, signal), signal, []),
        optional(client.members(signal), signal, []),
        optional(client.currentUser(signal), signal, null)
      ])
      const state = currentState(issue, states)
      const typeName = types.find((type) => type.id === issue.typeId)?.name || issue.typeName
      const assignees = issue.assigneeIds.slice(0, MAX_USERS).map((id) => user(members, id))
      const reporter = issue.createdBy ? user(members, issue.createdBy) : null
      return {
        status: truncate(state?.name || 'Unknown', 100),
        statusCategory: stateCategory(state?.group || 'unknown'),
        options: states
          .filter((entry) => entry.id !== state?.id)
          .slice(0, 100)
          .map((entry) => ({
            id: truncate(entry.id, 500),
            name: truncate(entry.name, 100),
            category: stateCategory(entry.group),
            toStatusId: truncate(entry.id, 500)
          })),
        ...(state?.id ? { statusId: truncate(state.id, 500) } : {}),
        ...(viewer ? { viewer: { id: truncate(viewer.id, 500), name: truncate(viewer.name, 200) } } : {}),
        assignees,
        ...(reporter ? { reporter } : {}),
        type: { id: truncate(issue.typeId, 500), name: truncate(typeName, 200) },
        scope: { id: truncate(project.id, 500), name: truncate(`${project.identifier} ${project.name}`, 200) }
      }
    },

    async transition(settings, credential, key, id, signal): Promise<SourceStatusResult> {
      const parsed = readSettings(settings)
      const client = clientFor(parsed, credential)
      const { project, sequence } = await resolveProject(client, parsed, key, signal)
      const issue = await loadIssue(client, project, sequence, signal)
      const states = await client.states(project.id, signal)
      const target = states.find((state) => state.id === id)
      if (!target) throw new SourceError('bad-query', 'Plane 状态已变化，请刷新后重试')
      if (currentState(issue, states)?.id === target.id) throw new SourceError('bad-query', '事项已经在这个状态')
      await client.updateState(project, issue, target.id, signal)
      let saved: PlaneIssue
      try {
        saved = await loadIssue(client, project, sequence, signal)
      } catch (failure) {
        signal.throwIfAborted()
        throw new SourceError('request-failed', '状态已提交，但回读失败，请刷新后确认')
      }
      const state = currentState(saved, states)
      if (state?.id !== target.id) throw new SourceError('request-failed', 'Plane 没有保存状态变更，请刷新后确认')
      return {
        status: truncate(state.name, 100),
        statusCategory: stateCategory(state.group)
      }
    },

    async comment(settings, credential, key, input, signal) {
      const parsed = readSettings(settings)
      const client = clientFor(parsed, credential)
      const { project, sequence } = await resolveProject(client, parsed, key, signal)
      const issue = await loadIssue(client, project, sequence, signal)
      const html = `${commentHtml(input.markdown, input.mentions ?? [])}\n<!-- antumi-write:${input.writeId} -->`
      const response = await client.createComment(project, issue, html, signal)
      let id = commentId(response)
      if (!id) {
        try {
          const comments = await client.comments(project, issue, signal)
          id = comments.findLast((comment) => comment.html.includes(input.writeId))?.id ?? ''
        } catch {
          signal.throwIfAborted()
        }
      }
      id ||= input.writeId
      return {
        id,
        url: `${issueUrl(client, project, issue)}#comment-${encodeURIComponent(id)}`
      }
    }
  }
}
