import { describe, expect, it } from 'vitest'
import { formatKey, normalizeApiBase, normalizeAssignee, normalizeModule, normalizeProjects, normalizeStatus, normalizeWorkspaceSlug, parseKey, readSettings } from './settings.js'

describe('Plane settings', () => {
  it('accepts a site root and appends the v1 API prefix', () => {
    expect(normalizeApiBase('https://tracker.example.com')).toBe('https://tracker.example.com/api/v1')
    expect(normalizeApiBase('https://tracker.example.com/')).toBe('https://tracker.example.com/api/v1')
    expect(normalizeApiBase('tracker.example.com')).toBe('https://tracker.example.com/api/v1')
  })

  it('keeps an explicit API version and deployment subdirectory', () => {
    expect(normalizeApiBase('https://tracker.example.com/api/v1/')).toBe('https://tracker.example.com/api/v1')
    expect(normalizeApiBase('https://tracker.example.com/api/v2')).toBe('https://tracker.example.com/api/v2')
    expect(normalizeApiBase('https://tracker.example.com/plane/api/v1')).toBe('https://tracker.example.com/plane/api/v1')
    expect(normalizeApiBase('https://tracker.example.com:8443')).toBe('https://tracker.example.com:8443/api/v1')
  })

  it('rejects addresses that are not API roots', () => {
    expect(() => normalizeApiBase('https://tracker.example.com/api/v1/workspaces/lrs')).toThrow('工作区 slug')
    expect(() => normalizeApiBase('https://tracker.example.com/api/v1/projects')).toThrow('只填到')
    expect(() => normalizeApiBase('https://user:pass@tracker.example.com')).toThrow('账号或密码')
    expect(() => normalizeApiBase('ftp://tracker.example.com')).toThrow('只支持')
    expect(() => normalizeApiBase('https://tracker.example.com/api/v1?x=1')).toThrow('? 或 #')
  })

  it('normalizes workspace slugs and project identifiers', () => {
    expect(normalizeWorkspaceSlug(' LRS ')).toBe('lrs')
    expect(() => normalizeWorkspaceSlug('lrs/extra')).toThrow('slug')
    expect(normalizeProjects('ios, LRSTB，ios')).toEqual(['IOS', 'LRSTB'])
    expect(normalizeProjects('')).toEqual([])
    expect(() => normalizeProjects('ios/team')).toThrow('项目标识')
  })

  it('normalizes the signed-in account shorthand', () => {
    expect(normalizeAssignee(' @ME ')).toBe('@me')
    expect(normalizeAssignee('')).toBe('')
  })

  it('keeps module and status names for filtering', () => {
    expect(normalizeModule(' iOS-4.3.9 ')).toBe('iOS-4.3.9')
    expect(normalizeStatus(' 开发中 ')).toBe('开发中')
    expect(normalizeModule('')).toBe('')
    expect(normalizeStatus('')).toBe('')
  })

  it('parses stable issue keys, including identifiers with hyphens', () => {
    expect(parseKey(' ios-157 ')).toEqual({ project: 'IOS', sequence: 157 })
    expect(parseKey('ABC-DEF-12')).toEqual({ project: 'ABC-DEF', sequence: 12 })
    expect(formatKey({ project: 'IOS', sequence: 157 })).toBe('IOS-157')
    expect(() => parseKey('IOS-0')).toThrow('IOS-157')
    expect(() => parseKey('IOS/157')).toThrow('IOS-157')
  })

  it('reads the settings used by the source', () => {
    expect(readSettings({
      apiBase: 'https://tracker.example.com',
      workspaceSlug: 'LRS',
      projects: 'IOS,LRSTB',
      module: 'iOS-4.3.9',
      assignee: ' Ann ',
      status: '开发中',
      state: 'all'
    })).toEqual({
      apiBase: 'https://tracker.example.com/api/v1',
      workspaceSlug: 'lrs',
      projects: ['IOS', 'LRSTB'],
      module: 'iOS-4.3.9',
      assignee: 'Ann',
      status: '开发中',
      state: 'all'
    })
  })
})
