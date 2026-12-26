import { beforeEach, describe, expect, it, vi } from 'vitest'
const data = vi.hoisted(() => new Map())
vi.mock('electron-store', () => ({ default: class { get(key: string, fallback: unknown) { return data.get(key) ?? fallback } set(key: string, value: unknown) { data.set(key, value) } } }))
import { listArtifacts, registerArtifact, remapArtifactPaths } from '../../services/artifactIndex'
import { syncLegacyArtifacts } from '../../services/artifactLegacySync'
import { remapWorkspacePath } from '../../services/agents/services/workspaceRename'
describe('session artifact index', () => {
  beforeEach(() => data.clear())
  it('isolates sessions and filters types', () => {
    registerArtifact({ runtimeSessionId: 'a', type: 'video', url: 'https://example.com/a' })
    registerArtifact({ runtimeSessionId: 'a', type: 'draft', draftId: 'draft' })
    expect(listArtifacts('b')).toEqual([])
    expect(listArtifacts('a', 'video')).toHaveLength(1)
    expect(listArtifacts('a')).toHaveLength(2)
  })
  it('deduplicates manual URLs against automatic tasks', () => {
    const first = registerArtifact({ runtimeSessionId: 'a', type: 'video', url: 'https://example.com/a', source: 'video-generate', taskId: 'task' })
    expect(registerArtifact({ runtimeSessionId: 'a', type: 'video', url: 'https://example.com/a#preview' })).toEqual(first)
    expect(registerArtifact({ runtimeSessionId: 'a', type: 'video', url: 'https://example.com/new', source: 'video-generate', taskId: 'task' })).toEqual(first)
    expect(listArtifacts('a')).toHaveLength(1)
  })
  it('deduplicates drafts and normalized paths', () => {
    for (let i = 0; i < 2; i++) registerArtifact({ runtimeSessionId: 'a', type: 'draft', draftId: 'draft' })
    registerArtifact({ runtimeSessionId: 'a', type: 'document', filePath: '/workspace/sub/../a.md' })
    registerArtifact({ runtimeSessionId: 'a', type: 'document', filePath: '/workspace/a.md' })
    expect(listArtifacts('a')).toHaveLength(2)
  })
  it('hides legacy pending draft placeholders so edits do not duplicate drafts', () => {
    registerArtifact({ runtimeSessionId: 'a', type: 'draft', draftId: 'pending:request-1', name: '草稿' })
    const real = registerArtifact({ runtimeSessionId: 'a', type: 'draft', draftId: 'draft-1', name: '草稿' })
    expect(listArtifacts('a')).toEqual([real])
  })
  it('imports only same-session legacy media and whitelisted fields', () => {
    const items = syncLegacyArtifacts('a', [
      { type: 'audio', runtimeSessionId: 'a', id: 'audio', url: 'https://example.com/a', malicious: 'drop' },
      { type: 'video', runtimeSessionId: 'b', url: 'https://example.com/b' },
      { type: 'document', runtimeSessionId: 'a', filePath: '/secret.md' },
      { type: 'image', runtimeSessionId: 'a', url: 'javascript:alert(1)' }
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).not.toHaveProperty('malicious')
    expect(listArtifacts('b')).toEqual([])
  })
  it('retains legacy addition times and keeps the first timestamp on reimport', () => {
    const audio = { type: 'audio', runtimeSessionId: 'a', url: 'https://example.com/a', createdAt: 100 }
    expect(syncLegacyArtifacts('a', [audio])[0].createdAt).toBe(100)
    expect(syncLegacyArtifacts('a', [{ ...audio, createdAt: 200 }])[0].createdAt).toBe(100)
  })
  it('updates local paths and metadata while retaining original aliases', () => {
    const first = registerArtifact({ runtimeSessionId: 'a', type: 'audio', url: 'https://example.com/a' })
    const updated = registerArtifact({ runtimeSessionId: 'a', type: 'audio', url: 'https://example.com/a', filePath: '/workspace/artifact/a.mp3', name: 'updated' })
    expect(updated.id).toBe(first.id)
    expect(updated.filePath).toBe('/workspace/artifact/a.mp3')
    expect(updated.name).toBe('updated')
    registerArtifact({ runtimeSessionId: 'a', type: 'audio', url: 'https://example.com/a', name: 'again' })
    expect(listArtifacts('a')).toHaveLength(1)
    registerArtifact({ runtimeSessionId: 'a', type: 'document', filePath: '/workspace/artifact/a.md', aliases: ['/workspace/a.md'] })
    registerArtifact({ runtimeSessionId: 'a', type: 'document', filePath: '/workspace/a.md', name: 'new' })
    expect(listArtifacts('a', 'document')).toHaveLength(1)
  })
  it('never falls back to an active session', () => {
    expect(() => listArtifacts('')).toThrow('runtime session')
    expect(() => registerArtifact({ runtimeSessionId: '', type: 'draft', draftId: 'd' })).toThrow('runtime session')
  })
  it('rejects drafting a registered project and absorbs drafts registered before the project', () => {
    const file = '/ws/projects/p1/project.json'
    registerArtifact({ runtimeSessionId: 'a', type: 'project', projectId: 'p1', filePath: file, workspaceRoot: '/ws' })
    expect(() => registerArtifact({ runtimeSessionId: 'a', type: 'draft', draftId: 'p1', filePath: file, name: '手工草稿' })).toThrow('剪辑工程')
    expect(() => registerArtifact({ runtimeSessionId: 'a', type: 'draft', draftId: 'other', filePath: file })).toThrow('剪辑工程')
    expect(listArtifacts('a')).toHaveLength(1)
    registerArtifact({ runtimeSessionId: 'b', type: 'draft', draftId: 'p2', filePath: '/ws/projects/p2/project.json', name: '误登记' })
    registerArtifact({ runtimeSessionId: 'b', type: 'draft', draftId: 'real', name: '真草稿' })
    const project = registerArtifact({ runtimeSessionId: 'b', type: 'project', projectId: 'p2', filePath: '/ws/projects/p2/project.json', workspaceRoot: '/ws' })
    expect(listArtifacts('b')).toHaveLength(2)
    expect(listArtifacts('b', 'draft').map((item) => item.draftId)).toEqual(['real'])
    expect(listArtifacts('b', 'project')[0].id).toBe(project.id)
  })
  it('remaps file paths and aliases inside the renamed workspace only', () => {
    registerArtifact({ runtimeSessionId: 'a', type: 'video', url: 'https://example.com/a', filePath: '/ws/old/artifact/a.mp4', aliases: ['/ws/old/raw/a.mp4'] })
    registerArtifact({ runtimeSessionId: 'a', type: 'document', filePath: '/ws/older/b.md' })
    registerArtifact({ runtimeSessionId: 'b', type: 'image', filePath: '/ws/old/artifact/b.png' })
    remapArtifactPaths('a', (value) => remapWorkspacePath(value, '/ws/old', '/ws/new'))
    const [video, doc] = listArtifacts('a')
    expect(video.filePath).toBe('/ws/new/artifact/a.mp4')
    expect(video.aliases).toEqual(['/ws/new/raw/a.mp4'])
    expect(video.url).toBe('https://example.com/a')
    expect(doc.filePath).toBe('/ws/older/b.md')
    expect(listArtifacts('b')[0].filePath).toBe('/ws/old/artifact/b.png')
  })
})
