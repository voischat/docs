import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { DocVersion } from '../src/shared/editor-history'
import {
  pickHistoryRange,
  previousChangeRange,
  rangeTargets,
  resolveHistoryRange,
  versionsOlderThan,
  versionIndex,
} from '../src/shared/editor-history.ts'
import { loadDocHistories } from '../src/shared/editor-history-git.ts'

function git(dir: string, args: string[], date?: string): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    env: date ? { ...process.env, GIT_COMMITTER_DATE: date } : process.env,
  }).trim()
}

function commit(dir: string, message: string, date: string): string {
  git(dir, ['add', '-A'])
  const identity = [
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@example.com',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=/dev/null',
  ]
  git(dir, [...identity, 'commit', '-m', message], date)
  return git(dir, ['rev-parse', 'HEAD'])
}

const newest = '1'.repeat(40)
const middle = '2'.repeat(40)
const oldest = '3'.repeat(40)

function version(sha: string): DocVersion {
  return { sha, date: '2025-01-01T00:00:00+00:00', subject: sha.slice(0, 7), content: `# ${sha}\n` }
}

function threeVersions(): DocVersion[] {
  return [version(newest), version(middle), version(oldest)]
}

test('labels each version with the commit that introduced its content and skips pure renames', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'editor-history-'))
  try {
    git(dir, ['init', '-q'])
    mkdirSync(join(dir, 'docs'))

    writeFileSync(join(dir, 'docs/a.md'), 'add a\n')
    const addA = commit(dir, 'add a', '2025-01-01T00:00:00+00:00')

    writeFileSync(join(dir, 'docs/a.md'), 'change a\n')
    const changeA = commit(dir, 'change a', '2025-01-02T00:00:00+00:00')

    git(dir, ['mv', 'docs/a.md', 'docs/b.md'])
    commit(dir, 'move a', '2025-01-03T00:00:00+00:00')

    writeFileSync(join(dir, 'docs/b.md'), 'change b\n')
    const changeB = commit(dir, 'change b', '2025-01-04T00:00:00+00:00')

    const histories = await loadDocHistories(['docs/b.md', 'docs/missing.md'], dir)
    const versions = histories.get('docs/b.md')

    assert.ok(versions)
    assert.deepEqual(
      versions.map((item) => item.subject),
      ['change b', 'change a', 'add a'],
    )
    assert.deepEqual(
      versions.map((item) => item.sha),
      [changeB, changeA, addA],
    )
    assert.deepEqual(
      versions.map((item) => item.content),
      ['change b\n', 'change a\n', 'add a\n'],
    )
    assert.deepEqual(
      versions.map((item) => item.date),
      ['2025-01-04T00:00:00+00:00', '2025-01-02T00:00:00+00:00', '2025-01-01T00:00:00+00:00'],
    )
    for (const item of versions) assert.match(item.sha, /^[0-9a-f]{40}$/)

    assert.deepEqual(histories.get('docs/missing.md'), [])
    assert.equal(histories.size, 2)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('returns empty lists outside a git repository', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'editor-history-plain-'))
  try {
    mkdirSync(join(dir, 'docs'))
    writeFileSync(join(dir, 'docs/a.md'), 'add a\n')

    const histories = await loadDocHistories(['docs/a.md'], dir)
    assert.deepEqual(histories.get('docs/a.md'), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('returns an empty map for no paths', async () => {
  const histories = await loadDocHistories([])
  assert.equal(histories.size, 0)
})

test('resolves linked short shas to full versions', () => {
  const versions = threeVersions()
  assert.deepEqual(pickHistoryRange(versions, { from: middle.slice(0, 7), to: newest.slice(0, 7) }), {
    from: middle,
    to: newest,
  })
  assert.deepEqual(pickHistoryRange(versions, { from: oldest.slice(0, 7), to: middle.slice(0, 7) }), {
    from: oldest,
    to: middle,
  })
})

test('rejects a reversed pair, an unknown sha, or a single param', () => {
  const versions = threeVersions()
  assert.equal(pickHistoryRange(versions, { from: newest.slice(0, 7), to: middle.slice(0, 7) }), null)
  assert.equal(pickHistoryRange(versions, { from: '9'.repeat(7), to: newest.slice(0, 7) }), null)
  assert.equal(pickHistoryRange(versions, { from: middle.slice(0, 7), to: null }), null)
  assert.equal(pickHistoryRange(versions, { from: null, to: newest.slice(0, 7) }), null)
})

test('picks the newest two versions when the link has no params', () => {
  assert.deepEqual(pickHistoryRange(threeVersions(), { from: null, to: null }), { from: middle, to: newest })
  assert.equal(pickHistoryRange([version(newest)], { from: null, to: null }), null)
  assert.equal(pickHistoryRange([], { from: null, to: null }), null)
})

test('resolves full-sha ranges only when both versions exist and from is older', () => {
  const versions = threeVersions()
  assert.deepEqual(resolveHistoryRange(versions, middle, newest), { from: middle, to: newest })
  assert.equal(resolveHistoryRange(versions, newest, middle), null)
  assert.equal(resolveHistoryRange(versions, middle, '9'.repeat(40)), null)
  assert.equal(resolveHistoryRange(versions, newest, newest), null)
  assert.equal(versionIndex(versions, middle), 1)
  assert.equal(versionIndex(versions, '9'.repeat(40)), -1)
})

test('previous change pairs to with the version before it', () => {
  const versions = threeVersions()
  assert.deepEqual(previousChangeRange(versions, newest), { from: middle, to: newest })
  assert.deepEqual(previousChangeRange(versions, middle), { from: oldest, to: middle })
  assert.equal(previousChangeRange(versions, oldest), null)
  assert.equal(previousChangeRange(versions, '9'.repeat(40)), null)
})

test('offers every version but the oldest as the newer side', () => {
  assert.deepEqual(
    rangeTargets(threeVersions()).map((item) => item.sha),
    [newest, middle],
  )
  assert.deepEqual(rangeTargets([]), [])
})

test('lists only versions older than the chosen newer side', () => {
  const versions = threeVersions()
  assert.deepEqual(
    versionsOlderThan(versions, newest).map((item) => item.sha),
    [middle, oldest],
  )
  assert.deepEqual(
    versionsOlderThan(versions, middle).map((item) => item.sha),
    [oldest],
  )
  assert.deepEqual(versionsOlderThan(versions, oldest), [])
  assert.deepEqual(versionsOlderThan(versions, '9'.repeat(40)), [])
})
