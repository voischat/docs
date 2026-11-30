import { execFile } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { $, echo } from 'zx'

const run = promisify(execFile)
const stage = 'dist-deploy'

/**
 * Workers Builds 只克隆最新一次提交,读不到文档的提交历史,所以构建前把浅克隆补全。
 * 补不全也不阻塞部署,只是「历史」视图会显示没有可对比的版本。
 */
export async function completeGitHistory(cwd: string = process.cwd()): Promise<void> {
  try {
    const { stdout } = await run('git', ['rev-parse', '--is-shallow-repository'], { cwd })
    if (stdout.trim() === 'true') await run('git', ['fetch', '--unshallow'], { cwd })
  } catch (error) {
    echo`Could not complete the git history, so the history view will stay empty: ${error instanceof Error ? error.message : String(error)}`
  }
}

export async function stageDist(): Promise<void> {
  rmSync(stage, { recursive: true, force: true })
  await completeGitHistory()
  await $`pnpm build`

  mkdirSync(`${stage}/common`, { recursive: true })
  for (const entry of readdirSync('dist')) cpSync(`dist/${entry}`, `${stage}/common/${entry}`, { recursive: true })

  cpSync('dist/favicon.svg', `${stage}/favicon.svg`)
  cpSync('dist/index.html', `${stage}/index.html`)
}

const entryPoint = process.argv[1]
if (entryPoint !== undefined && import.meta.url === pathToFileURL(entryPoint).href) {
  await stageDist()
}
