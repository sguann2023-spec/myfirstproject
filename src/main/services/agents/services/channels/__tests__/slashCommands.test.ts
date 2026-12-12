import { describe, expect, it } from 'vitest'

import { formatCommandGuide, isSlashCommand, isUnknownSlashCommand, parseSlashCommand, SLASH_COMMANDS } from '../constants'

describe('channel slash commands', () => {
  it('exposes the session management command set', () => {
    expect(SLASH_COMMANDS.map((command) => command.name)).toEqual([
      'new', 'switch', 'delete', 'history', 'models', 'model', 'think', 'thinklevel'
    ])
  })

  it.each([
    ['/new', { command: 'new' }],
    ['/history', { command: 'history' }],
    ['/models', { command: 'models' }],
    ['/switch 2', { command: 'switch', args: '2' }],
    ['/switch 开箱视频', { command: 'switch', args: '开箱视频' }],
    ['/delete 开箱视频', { command: 'delete', args: '开箱视频' }],
    ['/model claude-opus-5-5', { command: 'model', args: 'claude-opus-5-5' }],
    ['/think high', { command: 'think', args: 'high' }],
    ['/thinklevel', { command: 'thinklevel' }],
    ['  /think   high  ', { command: 'think', args: 'high' }],
    ['/model custom-1:my-model', { command: 'model', args: 'custom-1:my-model' }]
  ])('parses %s', (text, expected) => {
    expect(parseSlashCommand(text)).toEqual(expected)
    expect(isSlashCommand(text)).toBe(true)
  })

  it('prefers the longest command name so /models is not read as /model', () => {
    expect(parseSlashCommand('/models')).toEqual({ command: 'models' })
    expect(parseSlashCommand('/model 2')).toEqual({ command: 'model', args: '2' })
    expect(parseSlashCommand('/thinklevel')).toEqual({ command: 'thinklevel' })
    expect(parseSlashCommand('/think high')).toEqual({ command: 'think', args: 'high' })
  })

  it.each([
    'hello',
    'please /new',
    '/clear',
    '/newer',
    '/models2',
    '/deleted',
    '/thinklevels',
    '/compact',
    '/help',
    '/whoami',
    ''
  ])('ignores %s', (text) => {
    expect(parseSlashCommand(text)).toBeNull()
    expect(isSlashCommand(text)).toBe(false)
  })

  it('formats the operation guide with every command', () => {
    const guide = formatCommandGuide()
    expect(guide.startsWith('---------------------\n操作列表：')).toBe(true)
    expect(guide).toContain('新建对话： /new')
    expect(guide).toContain('切换对话： /switch <会话名>')
    expect(guide).toContain('删除对话： /delete <会话名>')
    expect(guide).toContain('切换思考强度： /think <等级>')
    expect(guide).toContain('查看思考级别： /thinklevel')
    for (const command of SLASH_COMMANDS) {
      expect(guide).toContain(`/${command.name}`)
    }
  })

  it.each([
    '/swtich',
    '/swtich 勾股定理',
    '/clear',
    '/newer',
    '/help',
    '  /whoami  '
  ])('flags unknown slash command %s', (text) => {
    expect(isUnknownSlashCommand(text)).toBe(true)
  })

  it.each([
    '/new',
    '/switch 2',
    '/thinklevel',
    'hello',
    'please /new',
    '/Users/foo/bar',
    '/',
    '/123',
    ''
  ])('does not flag %s as an unknown command', (text) => {
    expect(isUnknownSlashCommand(text)).toBe(false)
  })
})