import { SourceError } from '@antumi/plugin-sdk'

export type PlaneProject = {
  id: string
  identifier: string
  name: string
}

export type PlaneMember = {
  id: string
  name: string
  email: string
}

export type PlaneState = {
  id: string
  name: string
  group: string
}

export type PlaneWorkItemType = {
  id: string
  name: string
}

export type PlaneModule = {
  id: string
  name: string
  projectId: string
}

export type PlaneIssue = {
  id: string
  sequence: number
  title: string
  descriptionHtml: string
  stateId: string
  stateDetail: PlaneState | null
  projectId: string
  projectDetail: PlaneProject | null
  assigneeIds: string[]
  createdBy: string
  typeId: string
  typeName: string
  priority: string
  updatedAt: number | null
  createdAt: number | null
}

export type PlaneComment = {
  id: string
  html: string
  createdAt: number
  updatedAt: number | null
  authorId: string
  authorName: string
  bot: boolean
}

type JsonObject = Record<string, unknown>

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Record<string, string | undefined>
  allowNotFound?: boolean
  absolute?: boolean
}

const PAGE_SIZE = 100
const MAX_RESPONSE = 8 * 1024 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
  return UUID.test(value)
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : null
}

function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function integer(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isInteger(number) && number >= 0 ? number : null
}

function boolean(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true'
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function results(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  const raw = object(value)
  return raw && Array.isArray(raw.results) ? raw.results : []
}

function timestamp(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value)
  }
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!raw) return null
  if (/^\d+$/.test(raw)) {
    const number = Number(raw)
    return number < 1e12 ? number * 1000 : number
  }
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : null
}

function nested<T>(raw: JsonObject, name: string, parse: (value: unknown) => T | null): T | null {
  return parse(raw[name])
}

export function parseProject(value: unknown): PlaneProject | null {
  const raw = object(value)
  if (!raw) return null
  const id = text(raw.id) || text(raw.project_id)
  const identifier = (text(raw.identifier) || text(raw.key)).toUpperCase()
  const name = text(raw.name) || identifier
  return id && identifier ? { id, identifier, name } : null
}

export function parseMember(value: unknown): PlaneMember | null {
  const raw = object(value)
  if (!raw) return null
  const member = object(raw.member)
  const user = object(raw.user)
  const id = text(raw.member_id) || text(member?.id) || text(user?.id) || text(raw.user_id) || text(raw.id)
  const name = text(raw.display_name) || text(raw.name) || text(raw.email)
    || text(member?.display_name) || text(member?.name) || text(member?.email)
    || text(user?.display_name) || text(user?.name) || text(user?.email) || id
  const email = text(raw.email) || text(member?.email) || text(user?.email)
  return id ? { id, name, email } : null
}

export function parseState(value: unknown): PlaneState | null {
  const raw = object(value)
  if (!raw) return null
  const id = text(raw.id) || text(raw.state_id)
  const name = text(raw.name) || text(raw.state_name) || id
  const group = (text(raw.group) || text(raw.state_group) || 'unknown').toLowerCase()
  return id ? { id, name, group } : null
}

export function parseWorkItemType(value: unknown): PlaneWorkItemType | null {
  const raw = object(value)
  if (!raw) return null
  const id = text(raw.id) || text(raw.type_id)
  const name = text(raw.name) || text(raw.label) || id
  return id ? { id, name } : null
}

export function parseModule(value: unknown): PlaneModule | null {
  const raw = object(value)
  if (!raw) return null
  const id = text(raw.id) || text(raw.module_id)
  const name = text(raw.name) || id
  const projectId = text(raw.project_id) || (typeof raw.project === 'string' ? raw.project : '') || text(object(raw.project)?.id)
  return id ? { id, name, projectId } : null
}

function assigneeIds(raw: JsonObject): string[] {
  const found = new Set<string>()
  for (const value of [...list(raw.assignee_ids), ...list(raw.assignees)]) {
    const direct = text(value)
    if (direct) {
      found.add(direct)
      continue
    }
    const member = object(value)
    const id = text(member?.id) || text(member?.member_id) || text(member?.user_id)
    if (id) found.add(id)
  }
  return [...found]
}

function identifierSequence(identifier: string): number {
  const match = /-([1-9][0-9]{0,8})$/.exec(identifier)
  return match ? Number(match[1]) : 0
}

export function parseIssue(value: unknown): PlaneIssue | null {
  const raw = object(value)
  if (!raw) return null
  const id = text(raw.id) || text(raw.issue_id) || text(raw.work_item_id)
  if (!id) return null

  const identifier = text(raw.identifier)
  const sequence = integer(raw.sequence_id) ?? identifierSequence(identifier)
  const projectDetail = nested(raw, 'project_detail', parseProject) ?? parseProject(raw.project)
  const projectId = text(raw.project_id) || (typeof raw.project === 'string' ? raw.project : '') || projectDetail?.id || text(object(raw.project)?.id) || ''
  const stateDetail = nested(raw, 'state_detail', parseState) ?? parseState(raw.state)
  const stateId = text(raw.state_id) || (typeof raw.state === 'string' ? raw.state : '') || stateDetail?.id || ''
  const typeDetail = object(raw.type_detail) ?? object(raw.type)
  const typeId = text(raw.type_id) || (typeof raw.type === 'string' ? raw.type : '') || text(typeDetail?.id)
  const typeLabel = text(typeDetail?.name) || text(raw.type_name) || (typeId && !isUuid(typeId) ? typeId : '')
  const createdBy = object(raw.created_by)

  return {
    id,
    sequence,
    title: text(raw.name) || text(raw.title) || (sequence ? `Work item ${sequence}` : 'Work item'),
    descriptionHtml: text(raw.description_html) || text(raw.description_stripped) || text(raw.description),
    stateId,
    stateDetail,
    projectId,
    projectDetail,
    assigneeIds: assigneeIds(raw),
    createdBy: text(raw.created_by_id) || text(createdBy?.id) || text(raw.created_by) || text(object(raw.created_by_detail)?.id),
    typeId: typeId || 'work-item',
    typeName: typeLabel || (typeId && isUuid(typeId) ? `Work item ${typeId.slice(0, 8)}` : 'Work item'),
    priority: text(raw.priority),
    updatedAt: timestamp(raw.updated_at),
    createdAt: timestamp(raw.created_at)
  }
}

export function parseComment(value: unknown): PlaneComment | null {
  const raw = object(value)
  if (!raw) return null
  const id = text(raw.id) || text(raw.comment_id)
  if (!id) return null
  const actor = object(raw.actor_detail) ?? object(raw.created_by_detail) ?? object(raw.actor)
  const authorId = text(raw.created_by_id) || text(raw.created_by) || text(raw.actor_id)
    || (typeof raw.actor === 'string' ? raw.actor : '') || text(actor?.id)
  const authorName = text(actor?.display_name) || text(actor?.name) || text(actor?.email)
    || text(raw.actor_name) || text(raw.created_by_name) || authorId
  return {
    id,
    html: text(raw.comment_html) || text(raw.comment) || text(raw.description_html) || text(raw.body),
    createdAt: timestamp(raw.created_at) ?? timestamp(raw.createdAt) ?? 0,
    updatedAt: timestamp(raw.updated_at) ?? timestamp(raw.updatedAt),
    authorId,
    authorName,
    bot: boolean(raw.is_bot) || boolean(raw.bot) || boolean(actor?.is_bot)
  }
}

function pageTarget(value: string, base: string): { cursor?: string; page?: number } | null {
  try {
    const url = new URL(value, base)
    if (url.origin !== new URL(base).origin) return null
    const cursor = url.searchParams.get('cursor') ?? undefined
    const page = Number(url.searchParams.get('page'))
    return {
      ...(cursor ? { cursor } : {}),
      ...(Number.isInteger(page) && page > 0 ? { page } : {})
    }
  } catch {
    return null
  }
}

function projectPath(project: PlaneProject, tail: string): string {
  return `/projects/${encodeURIComponent(project.id)}${tail}`
}

export class PlaneClient {
  private readonly root: string
  private projectsPromise: Promise<PlaneProject[]> | undefined
  private membersPromise: Promise<PlaneMember[]> | undefined
  private readonly stateCache = new Map<string, Promise<PlaneState[]>>()
  private readonly typeCache = new Map<string, Promise<PlaneWorkItemType[]>>()
  private readonly moduleCache = new Map<string, Promise<PlaneModule[]>>()
  private typesMissing = false

  constructor(
    readonly apiBase: string,
    readonly workspaceSlug: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.root = `${apiBase}/workspaces/${encodeURIComponent(workspaceSlug)}`
  }

  get webOrigin(): string {
    return new URL(this.apiBase).origin
  }

  get isV2(): boolean {
    return /\/api\/v2$/i.test(this.apiBase)
  }

  async projects(signal: AbortSignal): Promise<PlaneProject[]> {
    this.projectsPromise ??= this.pages('/projects/', signal).then((rows) => rows.map(parseProject).filter((project): project is PlaneProject => project !== null))
    return this.projectsPromise
  }

  async members(signal: AbortSignal): Promise<PlaneMember[]> {
    this.membersPromise ??= (async () => {
      let rows: unknown[]
      try {
        rows = await this.pages('/members/', signal, this.isV2 ? { expand: 'member' } : {})
      } catch (error) {
        signal.throwIfAborted()
        if (!this.isV2 || !(error instanceof SourceError) || error.code !== 'request-failed') throw error
        rows = await this.pages('/members/', signal)
      }
      return rows.map(parseMember).filter((member): member is PlaneMember => member !== null)
    })()
    return this.membersPromise
  }

  async currentUser(signal: AbortSignal): Promise<PlaneMember> {
    const data = await this.request('/users/me/', signal, { absolute: true })
    const member = parseMember(data)
    if (!member) throw new SourceError('auth-failed', 'Plane 没有返回当前账号')
    return member
  }

  states(projectId: string, signal: AbortSignal): Promise<PlaneState[]> {
    const cached = this.stateCache.get(projectId)
    if (cached) return cached
    const pending = this.pages(projectPath({ id: projectId, identifier: '', name: '' }, '/states/'), signal)
      .then((rows) => rows.map(parseState).filter((state): state is PlaneState => state !== null))
    this.stateCache.set(projectId, pending)
    return pending
  }

  workItemTypes(projectId: string, signal: AbortSignal): Promise<PlaneWorkItemType[]> {
    if (this.typesMissing) return Promise.resolve([])
    const cached = this.typeCache.get(projectId)
    if (cached) return cached
    const pending = (async () => {
      try {
        const rows = await this.pages(projectPath({ id: projectId, identifier: '', name: '' }, '/work-item-types/'), signal)
        return rows.map(parseWorkItemType).filter((type): type is PlaneWorkItemType => type !== null)
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof SourceError) || error.code !== 'not-found') throw error
        try {
          const rows = await this.pages(projectPath({ id: projectId, identifier: '', name: '' }, '/issue-types/'), signal)
          return rows.map(parseWorkItemType).filter((type): type is PlaneWorkItemType => type !== null)
        } catch (nested) {
          signal.throwIfAborted()
          if (nested instanceof SourceError && nested.code === 'not-found') {
            this.typesMissing = true
            return []
          }
          throw nested
        }
      }
    })()
    this.typeCache.set(projectId, pending)
    return pending
  }

  modules(projectId: string, signal: AbortSignal): Promise<PlaneModule[]> {
    const cached = this.moduleCache.get(projectId)
    if (cached) return cached
    const pending = this.pages(projectPath({ id: projectId, identifier: '', name: '' }, '/modules/'), signal)
      .then((rows) => rows.map(parseModule)
        .filter((module): module is PlaneModule => module !== null)
        .map((module) => ({ ...module, projectId: module.projectId || projectId })))
    this.moduleCache.set(projectId, pending)
    return pending
  }

  async moduleIssues(project: PlaneProject, module: PlaneModule, signal: AbortSignal): Promise<PlaneIssue[]> {
    const rows = await this.pages(projectPath(project, `/modules/${encodeURIComponent(module.id)}/module-issues/`), signal)
    return this.attachProjects(rows, [project])
  }

  async workItems(projects: readonly PlaneProject[], signal: AbortSignal): Promise<PlaneIssue[]> {
    try {
      const rows = await this.pages('/work-items/', signal)
      return this.attachProjects(rows, projects)
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof SourceError) || error.code !== 'not-found') throw error
    }

    if (projects.length > 30) throw new SourceError('bad-query', '项目过多，请填写项目筛选后再同步')
    const found: PlaneIssue[] = []
    const readable = projects.slice(0, 30)
    let successes = 0
    let forbidden = 0
    for (const project of readable) {
      signal.throwIfAborted()
      try {
        const rows = await this.pages(projectPath(project, '/issues/'), signal)
        successes += 1
        found.push(...this.attachProjects(rows, [project]))
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof SourceError)) throw error
        if (error.code === 'forbidden') {
          forbidden += 1
          continue
        }
        if (error.code !== 'not-found') throw error
        try {
          const rows = await this.pages(projectPath(project, '/work-items/'), signal)
          successes += 1
          found.push(...this.attachProjects(rows, [project]))
        } catch (nested) {
          signal.throwIfAborted()
          if (nested instanceof SourceError && nested.code === 'forbidden') {
            forbidden += 1
            continue
          }
          if (nested instanceof SourceError && nested.code === 'not-found') continue
          throw nested
        }
      }
    }
    if (!successes && forbidden) throw new SourceError('forbidden', '当前 Token 没有访问这些项目的权限')
    return found
  }

  async issueBySequence(project: PlaneProject, sequence: number, signal: AbortSignal): Promise<PlaneIssue> {
    const query = { sequence_id: String(sequence) }
    for (const tail of ['/issues/', '/work-items/']) {
      try {
        const rows = await this.pages(projectPath(project, tail), signal, query, 30)
        const issue = rows.map(parseIssue).find((entry): entry is PlaneIssue => entry !== null && entry.sequence === sequence)
        if (issue) return this.attachProject(issue, project)
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof SourceError && error.code === 'not-found') continue
        throw error
      }
    }
    throw new SourceError('not-found', `找不到事项 ${project.identifier}-${sequence}`)
  }

  async issueDetail(project: PlaneProject, issue: PlaneIssue, signal: AbortSignal): Promise<PlaneIssue> {
    for (const tail of [`/issues/${encodeURIComponent(issue.id)}/`, `/work-items/${encodeURIComponent(issue.id)}/`]) {
      try {
        const data = await this.request(projectPath(project, tail), signal)
        const detail = parseIssue(data)
        if (!detail) continue
        return this.attachProject({
          ...detail,
          sequence: detail.sequence || issue.sequence,
          title: detail.title || issue.title,
          descriptionHtml: detail.descriptionHtml || issue.descriptionHtml,
          projectId: project.id,
          projectDetail: project
        }, project)
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof SourceError && error.code === 'not-found') continue
        throw error
      }
    }
    return this.attachProject(issue, project)
  }

  async comments(project: PlaneProject, issue: PlaneIssue, signal: AbortSignal): Promise<PlaneComment[]> {
    for (const tail of [`/issues/${encodeURIComponent(issue.id)}/comments/`, `/work-items/${encodeURIComponent(issue.id)}/comments/`]) {
      try {
        const rows = await this.pages(projectPath(project, tail), signal)
        return rows.map(parseComment)
          .filter((comment): comment is PlaneComment => comment !== null)
          .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id, 'en'))
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof SourceError && error.code === 'not-found') continue
        throw error
      }
    }
    throw new SourceError('not-found', `找不到事项 ${project.identifier}-${issue.sequence} 的评论`)
  }

  async createComment(project: PlaneProject, issue: PlaneIssue, html: string, signal: AbortSignal): Promise<unknown> {
    let last: unknown = null
    for (const tail of [`/issues/${encodeURIComponent(issue.id)}/comments/`, `/work-items/${encodeURIComponent(issue.id)}/comments/`]) {
      try {
        return await this.request(projectPath(project, tail), signal, { method: 'POST', body: { comment_html: html } })
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof SourceError && error.code === 'not-found') {
          last = error
          continue
        }
        throw error
      }
    }
    throw last instanceof Error ? last : new SourceError('not-found', 'Plane 没有评论接口')
  }

  async updateState(project: PlaneProject, issue: PlaneIssue, stateId: string, signal: AbortSignal): Promise<void> {
    const writes = this.isV2
      ? [
          { tail: `/work-items/${encodeURIComponent(issue.id)}/`, body: { state_id: stateId } },
          { tail: `/issues/${encodeURIComponent(issue.id)}/`, body: { state: stateId } }
        ]
      : [
          { tail: `/issues/${encodeURIComponent(issue.id)}/`, body: { state: stateId } },
          { tail: `/work-items/${encodeURIComponent(issue.id)}/`, body: { state_id: stateId } }
        ]
    for (const write of writes) {
      try {
        await this.request(projectPath(project, write.tail), signal, { method: 'PATCH', body: write.body })
        return
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof SourceError && error.code === 'not-found') continue
        throw error
      }
    }
    throw new SourceError('not-found', 'Plane 没有找到可更新的状态接口')
  }

  private attachProject(issue: PlaneIssue, project: PlaneProject): PlaneIssue {
    return { ...issue, projectId: project.id, projectDetail: project }
  }

  private attachProjects(rows: unknown[], projects: readonly PlaneProject[]): PlaneIssue[] {
    const byId = new Map(projects.map((project) => [project.id, project]))
    const found: PlaneIssue[] = []
    for (const row of rows) {
      const issue = parseIssue(row)
      if (!issue) continue
      const project = issue.projectDetail ?? byId.get(issue.projectId)
      found.push(project ? this.attachProject(issue, project) : issue)
    }
    return found
  }

  private async pages(
    path: string,
    signal: AbortSignal,
    query: Record<string, string | undefined> = {},
    maxPages = 20
  ): Promise<unknown[]> {
    const rows: unknown[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    let page = 1
    for (let index = 0; index < maxPages; index += 1) {
      signal.throwIfAborted()
      const paging = cursor ? { cursor } : page > 1 ? { page: String(page) } : {}
      const data = await this.request(path, signal, { query: { per_page: String(PAGE_SIZE), ...query, ...paging } })
      const batch = results(data)
      let added = 0
      for (const row of batch) {
        const raw = object(row)
        const id = text(raw?.id) || text(raw?.sequence_id) || JSON.stringify(row)
        if (seen.has(id)) continue
        seen.add(id)
        rows.push(row)
        added += 1
      }

      const info = object(data)
      const nextCursor = text(info?.next_cursor)
      if (nextCursor) {
        if (nextCursor === cursor) break
        cursor = nextCursor
        page += 1
        continue
      }
      const next = text(info?.next)
      if (next) {
        const target = pageTarget(next, this.root)
        if (!target) break
        if (target.cursor) {
          cursor = target.cursor
          page += 1
          continue
        }
        if (target.page) {
          page = target.page
          continue
        }
        break
      }
      if (info?.next_page_results === true) {
        page += 1
        continue
      }
      if (!batch.length || batch.length < PAGE_SIZE) break
      if (!added && index > 0) break
      page += 1
    }
    return rows
  }

  private async request(path: string, signal: AbortSignal, options: RequestOptions = {}): Promise<unknown> {
    const params = new URLSearchParams()
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) params.set(name, value)
    }
    const suffix = params.toString() ? `?${params.toString()}` : ''
    const url = `${options.absolute ? this.apiBase : this.root}${path}${suffix}`
    const headers: Record<string, string> = {
      'X-API-Key': this.token,
      Accept: 'application/json'
    }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'

    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: options.method ?? 'GET',
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      })
    } catch (error) {
      signal.throwIfAborted()
      throw new SourceError('request-failed', '无法连接 Plane，请检查 API 地址和网络')
    }

    if (response.status === 404 && options.allowNotFound) {
      await response.body?.cancel()
      return null
    }
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 401) throw new SourceError('auth-failed', 'Plane Token 无效或已过期')
      if (response.status === 403) throw new SourceError('forbidden', '当前 Token 没有访问该工作区或项目的权限')
      if (response.status === 404) throw new SourceError('not-found', 'Plane 返回 404，请检查 API 地址、工作区 slug 或事项编号')
      if (response.status === 429) throw new SourceError('request-failed', 'Plane 请求过于频繁，请稍后重试')
      throw new SourceError('request-failed', `Plane 请求失败（HTTP ${response.status}）`)
    }
    return readJson(response)
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status === 204) return null
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > MAX_RESPONSE) {
    await response.body?.cancel()
    throw new SourceError('response-too-large', 'Plane 返回内容过大')
  }
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_RESPONSE) {
        await reader.cancel()
        throw new SourceError('response-too-large', 'Plane 返回内容过大')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (!size) return null
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new SourceError('request-failed', 'Plane 没有返回 JSON，请检查 API 地址')
  }
}
