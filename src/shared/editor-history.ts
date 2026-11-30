/** 文档在某个 commit 下的一个版本 */
export interface DocVersion {
  /** 完整 commit sha */
  sha: string
  /** 提交时间,ISO 8601(git 的 %cI) */
  date: string
  /** 提交标题 */
  subject: string
  /** 该 commit 下文档的正文 */
  content: string
}

/** 历史视图对比的两个版本,from 比 to 旧 */
export interface HistoryRange {
  readonly from: string
  readonly to: string
}

/** 链接里带来的版本参数,没带时为 null */
export interface HistoryQuery {
  from: string | null
  to: string | null
}

/**
 * 历史视图要展示的区间。versions 按时间倒序,最新在前。
 *
 * - 链接带了 from 和 to:两者都按 sha 前缀匹配到版本,且 from 比 to 旧时,返回这个区间并把 sha 写全。
 *   否则返回 null,页面会提示「链接里的版本在当前构建里找不到」。
 * - 链接没带:返回最近一次改动,即最新的两个版本。
 * - 不足两个版本:返回 null。
 */
export function pickHistoryRange(versions: readonly DocVersion[], query: HistoryQuery): HistoryRange | null {
  if (query.from !== null || query.to !== null) {
    const from = findVersion(versions, query.from)?.sha
    const to = findVersion(versions, query.to)?.sha
    return from && to ? resolveHistoryRange(versions, from, to) : null
  }

  const newest = versions[0]
  return newest ? previousChangeRange(versions, newest.sha) : null
}

/** sha 对应版本的下标,找不到返回 -1 */
export function versionIndex(versions: readonly DocVersion[], sha: string): number {
  return versions.findIndex((version) => version.sha === sha)
}

/** 两个完整 sha 组成的合法区间:两个版本都存在,且 from 比 to 旧;否则为 null */
export function resolveHistoryRange(versions: readonly DocVersion[], from: string, to: string): HistoryRange | null {
  const fromIndex = versionIndex(versions, from)
  const toIndex = versionIndex(versions, to)
  return fromIndex !== -1 && toIndex !== -1 && fromIndex > toIndex ? { from, to } : null
}

/** 到 to 为止的上一处改动:from 取 to 的前一个版本;to 没有更早的版本时为 null */
export function previousChangeRange(versions: readonly DocVersion[], to: string): HistoryRange | null {
  const toIndex = versionIndex(versions, to)
  const previous = toIndex === -1 ? undefined : versions[toIndex + 1]
  return previous ? { from: previous.sha, to } : null
}

/** 可以作为「到」的版本:最旧的版本前面没有更旧的版本,不在其中 */
export function rangeTargets(versions: readonly DocVersion[]): readonly DocVersion[] {
  return versions.slice(0, -1)
}

/** 比 to 更旧的版本,新到旧;to 不在 versions 里时为空 */
export function versionsOlderThan(versions: readonly DocVersion[], to: string): readonly DocVersion[] {
  const index = versionIndex(versions, to)
  return index === -1 ? [] : versions.slice(index + 1)
}

function findVersion(versions: readonly DocVersion[], sha: string | null): DocVersion | undefined {
  if (!sha) return undefined
  return versions.find((version) => version.sha.startsWith(sha))
}
