import { describe, expect, it } from 'vitest'
import manifest from '../manifest.json' with { type: 'json' }
import { planeSource } from './plane-source.js'

describe('settings compatibility', () => {
  it('normalizes settings saved before module and status existed', async () => {
    const [source] = manifest.contributes.sources
    if (!source) throw new Error('missing source manifest')
    const defaults = Object.fromEntries(source.settings.flatMap((field) => field.default === undefined ? [] : [[field.key, field.default]]))
    const saved = {
      apiBase: 'https://tracker.example.com/api/v1',
      workspaceSlug: 'lrs',
      projects: 'IOS',
      assignee: '',
      state: 'open'
    }
    const values = { ...defaults, ...saved }
    expect(await planeSource().normalizeSettings(values)).toEqual(values)
  })
})
