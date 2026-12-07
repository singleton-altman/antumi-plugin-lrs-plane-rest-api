import { SourceError } from '@antumi/plugin-sdk'

export type PlaneStateScope = 'open' | 'all'

export type PlaneSettings = {
  apiBase: string
  workspaceSlug: string
  projects: string[]
  module: string
  assignee: string
  status: string
  state: PlaneStateScope
}

export type PlaneKey = {
  project: string
  sequence: number
}

const API_VERSION = /\/api\/v[12]$/i
const PROJECT_IDENTIFIER = /^[A-Z][A-Z0-9_-]{0,31}$/
const WORKSPACE_SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/
const SOURCE_KEY = /^(.+)-([1-9][0-9]{0,8})$/

export function normalizeApiBase(value: string | undefined): string {
  const raw = value?.trim() ?? ''
  if (!raw) throw new SourceError('invalid-settings', '请填写 Plane API 地址')
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    throw new SourceError('invalid-settings', '请填写完整的 Plane API 地址，例如 https://tracker.example.com/api/v1')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new SourceError('invalid-settings', 'Plane API 地址只支持 https:// 或 http://')
  }
  if (url.username || url.password) {
    throw new SourceError('invalid-settings', 'API 地址里不能带账号或密码，Token 在登录时填写')
  }
  if (url.search || url.hash || raw.endsWith('?') || raw.endsWith('#')) {
    throw new SourceError('invalid-settings', 'API 地址不能带 ? 或 # 后面的部分')
  }

  const path = url.pathname.replace(/\/+$/, '')
  if (/\/workspaces\/[^/]+$/i.test(path)) {
    throw new SourceError('invalid-settings', '只填写 API 根地址，工作区 slug 在另一项里填写')
  }
  if (/\/api\/v[12](\/|$)/i.test(path) && !API_VERSION.test(path)) {
    throw new SourceError('invalid-settings', 'API 地址只填到 /api/v1 或 /api/v2，不要带后面的接口路径')
  }

  const normalized = API_VERSION.test(path) ? path : `${path}/api/v1`.replace(/\/{2,}/g, '/')
  return `${url.protocol}//${url.host}${normalized}`
}

export function normalizeWorkspaceSlug(value: string | undefined): string {
  const slug = value?.trim().toLowerCase() ?? ''
  if (!slug) throw new SourceError('invalid-settings', '请填写 Plane 工作区 slug')
  if (!WORKSPACE_SLUG.test(slug)) {
    throw new SourceError('invalid-settings', '工作区 slug 只能包含小写字母、数字、点、下划线和连字符')
  }
  return slug
}

export function normalizeProjects(value: string | undefined): string[] {
  const text = value?.trim() ?? ''
  if (!text) return []
  const projects: string[] = []
  for (const token of text.split(/[,，\s]+/).filter(Boolean)) {
    const identifier = token.toUpperCase()
    if (!PROJECT_IDENTIFIER.test(identifier)) {
      throw new SourceError('invalid-settings', `项目标识「${token}」无效，只能包含字母、数字、下划线和连字符`)
    }
    if (!projects.includes(identifier)) projects.push(identifier)
  }
  if (projects.length > 50) throw new SourceError('invalid-settings', '最多填写 50 个项目')
  return projects
}

export function normalizeAssignee(value: string | undefined): string {
  const assignee = value?.trim() ?? ''
  if (assignee.length > 200) throw new SourceError('invalid-settings', '处理人最多 200 个字符')
  if (assignee.toLowerCase() === '@me') return '@me'
  return assignee
}

export function normalizeModule(value: string | undefined): string {
  const module = value?.trim() ?? ''
  if (module.length > 200) throw new SourceError('invalid-settings', '模块名称或 ID 最多 200 个字符')
  return module
}

export function normalizeStatus(value: string | undefined): string {
  const status = value?.trim() ?? ''
  if (status.length > 100) throw new SourceError('invalid-settings', '状态名称或 ID 最多 100 个字符')
  return status
}

export function normalizeStateScope(value: string | undefined): PlaneStateScope {
  if (value === undefined || value === '' || value === 'open') return 'open'
  if (value === 'all') return 'all'
  throw new SourceError('invalid-settings', '不支持的状态范围')
}

export function readSettings(values: Readonly<Record<string, string>>): PlaneSettings {
  return {
    apiBase: normalizeApiBase(values.apiBase),
    workspaceSlug: normalizeWorkspaceSlug(values.workspaceSlug),
    projects: normalizeProjects(values.projects),
    module: normalizeModule(values.module),
    assignee: normalizeAssignee(values.assignee),
    status: normalizeStatus(values.status),
    state: normalizeStateScope(values.state)
  }
}

export function settingsRecord(settings: PlaneSettings): Record<string, string> {
  return {
    apiBase: settings.apiBase,
    workspaceSlug: settings.workspaceSlug,
    projects: settings.projects.join(','),
    module: settings.module,
    assignee: settings.assignee,
    status: settings.status,
    state: settings.state
  }
}

export function parseKey(value: string): PlaneKey {
  const key = value.trim()
  if (!key || key.length > 160) throw new SourceError('not-found', '无效的 Plane 事项编号')
  const match = SOURCE_KEY.exec(key)
  if (!match) throw new SourceError('not-found', '请输入类似 IOS-157 的 Plane 事项编号')
  const project = (match[1] ?? '').toUpperCase()
  if (!PROJECT_IDENTIFIER.test(project)) throw new SourceError('not-found', '无效的 Plane 项目标识')
  return { project, sequence: Number(match[2]) }
}

export function formatKey(key: PlaneKey): string {
  return `${key.project}-${key.sequence}`
}
