import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { completeGitHistory } from './stage.ts'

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

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

test('completes a shallow clone so the build can read the document history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stage-history-'))
  try {
    const source = join(dir, 'source')
    const clone = join(dir, 'clone')
    mkdirSync(source)
    git(source, ['init', '-q'])
    for (const content of ['first', 'second']) {
      writeFileSync(join(source, 'doc.md'), `${content}\n`)
      git(source, ['add', 'doc.md'])
      git(source, [...identity, 'commit', '-q', '-m', content])
    }
    git(dir, ['clone', '-q', '--depth', '1', pathToFileURL(source).href, clone])
    assert.equal(git(clone, ['rev-parse', '--is-shallow-repository']), 'true')

    await completeGitHistory(clone)

    assert.equal(git(clone, ['rev-parse', '--is-shallow-repository']), 'false')
    assert.equal(git(clone, ['rev-list', '--count', 'HEAD']), '2')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('still returns when there is no git repository', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stage-plain-'))
  try {
    await completeGitHistory(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
