/**
 * Tree-derivation tests: the renderer's data-shaping contract — manual
 * overrides win over rules, manual groups render while empty, rule buckets
 * hide while empty, and top-level (ungrouped) workspaces render as separate
 * rows after the group folders (no "未分类" bucket).
 * Pure derivation (no DOM), fixtures cast to the controller contract types.
 * The derivation reads session status through the 0.3 status table; the
 * fixtures carry an empty table (no running rows, no pending interactions).
 */
import { describe, expect, it, vi } from 'vitest'

// The derivation only reads TYPES from the controller client faces, but under
// verbatim module syntax the import statements survive the transform and the
// browser self-registering bundles cannot execute in a plain node process —
// stub every specifier the module table would otherwise serve.
vi.mock('@deepseek-ai/dsh-api-session-controller/client', () => ({}))
vi.mock('@deepseek-ai/dsh-api-workspace-controller/client', () => ({}))
vi.mock('@deepseek-ai/dsh-client-ui-session-status/client', () => ({}))
vi.mock('@deepseek-ai/dsh-session/types', () => ({}))

import type { SessionListState, SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceView } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { deriveGroups, deriveTopLevel } from '../src/client/tree.ts'
import type { GroupsConfig, ManualGroups } from '../src/core/types.ts'

const CONFIG: GroupsConfig = {
  categories: [
    { name: 'DSH 插件', rules: [{ nameContains: '插件' }] },
    { name: '文档', rules: [{ basenameContains: 'docs' }] },
  ],
}

/** Empty per-session status table (no running rows, no unread completions). */
const STATUSES = new Map()

function workspace(id: string, path: string, title: string, sessionIds: string[] = []): WorkspaceView {
  return { workspaceId: id, path, title, createdAt: '2026-01-01T00:00:00.000Z', sessionIds } as unknown as WorkspaceView
}

function session(id: string, title: string): SessionSummary {
  return {
    id,
    origin: 'user',
    blank: false,
    displayTitle: title,
    running: false,
    updatedAt: 1_700_000_000_000,
    cwd: '/Users/zcol/Project/x',
  } as unknown as SessionSummary
}

function listState(workspaces: WorkspaceView[], current?: string): SessionListState {
  const byId: Record<string, SessionSummary> = {}
  for (const ws of workspaces) {
    for (const id of ws.sessionIds) byId[id] = session(id, `会话-${id}`)
  }
  // 0.3 marks the viewed session through its main-view retention count.
  if (current !== undefined && byId[current] !== undefined) {
    byId[current] = { ...byId[current], retainedBy: { mainView: 1 } } as unknown as SessionSummary
  }
  return {
    ids: Object.keys(byId),
    byId,
    phase: 'ready',
    projectionsBySession: {},
  } as unknown as SessionListState
}

const VIEW = { expandedCategories: [], expandedWorkspaces: [] }

describe('deriveGroups with the manual overlay', () => {
  const workspaces = [
    workspace('ws-a', '/Users/zcol/Project/SomePlugin', 'DSH插件Demo'),
    workspace('ws-b', '/Users/zcol/Project/MyDocs', 'MyDocs'),
    workspace('ws-c', '/tmp/random', 'Random'),
  ]

  it('groups by rules without an overlay; unmatched workspaces are top-level', () => {
    const groups = deriveGroups(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, { categories: [], assignments: {} })
    const labels = groups.map(g => g.label)
    expect(labels).toEqual(['DSH 插件', '文档'])
    expect(groups[0]?.workspaces.map(w => w.workspaceId)).toEqual(['ws-a'])
    expect(groups[1]?.workspaces.map(w => w.workspaceId)).toEqual(['ws-b'])
    // ws-c matches no rule → top-level, not in any bucket.
    const top = deriveTopLevel(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, { categories: [], assignments: {} })
    expect(top.map(w => w.workspaceId)).toEqual(['ws-c'])
  })

  it('a manual override moves a workspace into a manual group', () => {
    const manual: ManualGroups = { categories: ['临时'], assignments: { 'ws-a': '临时' } }
    const groups = deriveGroups(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, manual)
    const byLabel = new Map(groups.map(g => [g.label, g]))
    expect(byLabel.get('临时')?.workspaces.map(w => w.workspaceId)).toEqual(['ws-a'])
    // ws-a left the rule bucket; with nothing left, the empty rule bucket hides.
    expect(byLabel.has('DSH 插件')).toBe(false)
    expect(byLabel.get('文档')?.workspaces.map(w => w.workspaceId)).toEqual(['ws-b'])
  })

  it('an empty manual group still renders (a new group appears before any drop)', () => {
    const manual: ManualGroups = { categories: ['临时'], assignments: {} }
    const groups = deriveGroups(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, manual)
    const byLabel = new Map(groups.map(g => [g.label, g]))
    expect(byLabel.has('临时')).toBe(true)
    expect(byLabel.get('临时')?.workspaces).toEqual([])
  })

  it('an empty rule bucket stays hidden', () => {
    const manual: ManualGroups = { categories: [], assignments: {} }
    const groups = deriveGroups(listState([]), [], [], STATUSES, CONFIG, VIEW, manual)
    expect(groups).toEqual([])
  })

  it('removing an override reverts to rule classification', () => {
    // ws-a overridden to 临时; override removed → rule classification applies again.
    const withOverride: ManualGroups = { categories: ['临时'], assignments: { 'ws-a': '临时' } }
    const moved = deriveGroups(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, withOverride)
    expect(moved.find(g => g.label === '临时')?.workspaces).toHaveLength(1)

    const reverted: ManualGroups = { categories: ['临时'], assignments: {} }
    const back = deriveGroups(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, reverted)
    expect(back.find(g => g.label === '临时')?.workspaces).toHaveLength(0)
    expect(back.find(g => g.label === 'DSH 插件')?.workspaces.map(w => w.workspaceId)).toEqual(['ws-a'])
  })

  it('a null override forces top-level (rule match ignored)', () => {
    const manual: ManualGroups = { categories: [], assignments: { 'ws-a': null } }
    const groups = deriveGroups(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, manual)
    expect(groups.find(g => g.label === 'DSH 插件')).toBeUndefined()
    const top = deriveTopLevel(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, manual)
    // ws-a forced top-level; ws-c matches no rule and is top-level too.
    expect(top.map(w => w.workspaceId)).toEqual(['ws-a', 'ws-c'])
  })

  it('stored workspace order wins inside a bucket', () => {
    const manual: ManualGroups = {
      categories: [],
      assignments: {},
      workspaceOrder: { 'DSH 插件': ['ws-a2', 'ws-a1'] },
    }
    const ws = [
      workspace('ws-a1', '/Users/zcol/Project/AA', '插件A1'),
      workspace('ws-a2', '/Users/zcol/Project/BB', '插件A2'),
    ]
    const groups = deriveGroups(listState(ws), ws, [], STATUSES, CONFIG, VIEW, manual)
    expect(groups.find(g => g.label === 'DSH 插件')?.workspaces.map(w => w.workspaceId)).toEqual(['ws-a2', 'ws-a1'])
  })

  it('a renamed rule category renders under the new name', () => {
    const manual: ManualGroups = { categories: [], assignments: {}, renamed: { 'DSH 插件': '插件集' } }
    const groups = deriveGroups(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, manual)
    const byLabel = new Map(groups.map(g => [g.label, g]))
    expect(byLabel.has('插件集')).toBe(true)
    expect(byLabel.get('插件集')?.workspaces.map(w => w.workspaceId)).toEqual(['ws-a'])
    expect(byLabel.has('DSH 插件')).toBe(false)
  })

  it('a hidden rule category is inert — its members become top-level', () => {
    const manual: ManualGroups = { categories: [], assignments: {}, hidden: ['DSH 插件'] }
    const groups = deriveGroups(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, manual)
    expect(groups.find(g => g.label === 'DSH 插件')).toBeUndefined()
    const top = deriveTopLevel(listState(workspaces), workspaces, [], STATUSES, CONFIG, VIEW, manual)
    expect(top.map(w => w.workspaceId)).toEqual(['ws-a', 'ws-c'])
  })
})

describe('deriveTopLevel', () => {
  const ws = [
    workspace('ws-a', '/Users/zcol/Project/SomePlugin', 'DSH插件Demo'),
    workspace('ws-b', '/Users/zcol/Project/MyDocs', 'MyDocs'),
    workspace('ws-c', '/tmp/random', 'Random'),
  ]

  it('keeps host order for ungrouped workspaces', () => {
    const manual: ManualGroups = { categories: [], assignments: { 'ws-a': null, 'ws-b': '文档' } }
    const top = deriveTopLevel(listState(ws), ws, [], STATUSES, CONFIG, VIEW, manual)
    // ws-a (forced) and ws-c (rule-less), in host order; ws-b grouped.
    expect(top.map(w => w.workspaceId)).toEqual(['ws-a', 'ws-c'])
  })

  it('top-level rows are expanded according to the view', () => {
    const wsC = workspace('ws-c', '/tmp/random', 'Random', ['s1'])
    const view = { expandedCategories: [], expandedWorkspaces: ['ws-c'] }
    const top = deriveTopLevel(listState([wsC]), [wsC], [], STATUSES, CONFIG, view, { categories: [], assignments: {} })
    expect(top[0]?.expanded).toBe(true)
    expect(top[0]?.sessions).toHaveLength(1)
    expect(top[0]?.sessions[0]?.id).toBe('s1')
    // Collapsed view → no sessions.
    const collapsed = deriveTopLevel(listState([wsC]), [wsC], [], STATUSES, CONFIG, VIEW, { categories: [], assignments: {} })
    expect(collapsed[0]?.expanded).toBe(false)
    expect(collapsed[0]?.sessions).toEqual([])
  })

  it('top-level rows honor the manual order (workspaceOrder[__topLevel__])', () => {
    const manual: ManualGroups = {
      categories: [], assignments: { 'ws-a': null, 'ws-b': null, 'ws-c': null },
      workspaceOrder: { __topLevel__: ['ws-c', 'ws-a', 'ws-b'] },
    }
    const top = deriveTopLevel(listState(ws), ws, [], STATUSES, CONFIG, VIEW, manual)
    expect(top.map(w => w.workspaceId)).toEqual(['ws-c', 'ws-a', 'ws-b'])
  })
})
