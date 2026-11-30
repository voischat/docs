import { execFile, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import type { DocVersion } from './editor-history'

const execFileAsync = promisify(execFile)

const LOG_CONCURRENCY = 8

const MAX_OUTPUT = 64 * 1024 * 1024

const RECORD_PREFIX = '\x01'
const FIELD_SEPARATOR = '\x00'
const ZERO_BLOB = '0'.repeat(40)

const NEW_BLOB_IN_RAW_LINE = /^:\d{6} \d{6} [0-9a-f]{40} ([0-9a-f]{40}) [A-Z]\d*\t/

interface LogRecord {
  sha: string
  date: string
  subject: string
  /** 该提交里文档的 blob id;删除提交的 blob 全是 0,不算正文 */
  blob?: string
}

/**
 * 读取一批文档的完整历史。每个输入路径都有一条记录,按时间倒序,没有历史时为 []。
 * 读不到 git(不是仓库、shallow clone、文件未提交)时一律返回空列表,构建不因此失败。
 */
export async function loadDocHistories(
  paths: readonly string[],
  cwd: string = process.cwd(),
): Promise<Map<string, DocVersion[]>> {
  const histories = new Map<string, DocVersion[]>()
  if (!paths.length) return histories

  const recordsByPath = new Map<string, LogRecord[]>()
  for (let start = 0; start < paths.length; start += LOG_CONCURRENCY) {
    const chunk = paths.slice(start, start + LOG_CONCURRENCY)
    const parsed = await Promise.all(
      chunk.map(async (path) => [path, collapseRecords(await readLog(path, cwd))] as const),
    )
    for (const [path, records] of parsed) recordsByPath.set(path, records)
  }

  const blobs = new Set<string>()
  for (const records of recordsByPath.values()) {
    for (const record of records) if (record.blob) blobs.add(record.blob)
  }
  const contents = readBlobs([...blobs], cwd)

  for (const [path, records] of recordsByPath) {
    const versions: DocVersion[] = []
    for (const record of records) {
      if (!record.blob) continue
      const content = contents.get(record.blob)
      if (content === undefined) continue
      versions.push({ sha: record.sha, date: record.date, subject: record.subject, content })
    }
    histories.set(path, versions)
  }

  return histories
}

async function readLog(path: string, cwd: string): Promise<LogRecord[]> {
  try {
    const { stdout } = await execFileAsync(
      'git',
      [
        'log',
        '--follow',
        '--no-abbrev',
        '--no-color',
        '--no-show-signature',
        '--format=%x01%H%x00%cI%x00%s',
        '--raw',
        '--',
        path,
      ],
      { cwd, encoding: 'utf8', maxBuffer: MAX_OUTPUT },
    )
    return parseLog(stdout)
  } catch {
    return []
  }
}

function parseLog(stdout: string): LogRecord[] {
  const records: LogRecord[] = []
  let current: LogRecord | undefined

  for (const line of stdout.split('\n')) {
    if (line.startsWith(RECORD_PREFIX)) {
      const [sha, date, subject] = line.slice(1).split(FIELD_SEPARATOR)
      if (!sha || !date || subject === undefined) continue
      current = { sha, date, subject }
      records.push(current)
      continue
    }

    const raw = NEW_BLOB_IN_RAW_LINE.exec(line)
    if (raw && current) current.blob = raw[1]
  }

  return records
}

function collapseRecords(records: readonly LogRecord[]): LogRecord[] {
  const kept: LogRecord[] = []
  for (const record of records) {
    if (!record.blob || record.blob === ZERO_BLOB) continue
    const last = kept[kept.length - 1]
    if (last && last.blob === record.blob) kept[kept.length - 1] = record
    else kept.push(record)
  }
  return kept
}

/**
 * 用一次 git cat-file --batch 读回所有 blob。必须用 spawnSync 并写满 stdin:
 * execFile 不会关闭 stdin,cat-file 会一直等下去。
 */
function readBlobs(blobs: readonly string[], cwd: string): Map<string, string> {
  const contents = new Map<string, string>()
  if (!blobs.length) return contents

  const result = spawnSync('git', ['cat-file', '--batch'], {
    cwd,
    input: `${blobs.join('\n')}\n`,
    maxBuffer: MAX_OUTPUT,
  })
  if (result.status !== 0 || !result.stdout) return contents

  const output = result.stdout
  let at = 0
  while (at < output.length) {
    const headerEnd = output.indexOf('\n', at)
    if (headerEnd === -1) break

    const [sha, type, size] = output.subarray(at, headerEnd).toString('utf8').split(' ')
    at = headerEnd + 1
    // missing 对象只有两个字段,没有正文
    if (!sha || type === 'missing' || size === undefined) continue

    const length = Number(size)
    if (!Number.isFinite(length)) break
    contents.set(sha, output.subarray(at, at + length).toString('utf8'))
    at += length + 1
  }

  return contents
}
