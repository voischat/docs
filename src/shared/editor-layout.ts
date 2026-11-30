export const MOBILE_MAX_WIDTH = 767

export const LAYOUT_KEY = 'voisEditorLayout'

export const SIDEBAR_DEFAULT = 340
export const SIDEBAR_MIN = 200
export const SPLIT_DEFAULT = 50
export const SPLIT_MIN = 20
export const SPLIT_MAX = 80
export const MAIN_MIN_WIDTH = 400

export interface EditorLayout {
  /** 文件树侧栏宽度,像素 */
  sidebar: number
  /** 编辑区占编辑与预览总宽度的百分比,预览拿剩下的 */
  split: number
}

export function clampSidebarWidth(width: number, viewport: number): number {
  const max = Math.max(Math.min(viewport * 0.6, viewport - MAIN_MIN_WIDTH), SIDEBAR_MIN)
  return Math.round(Math.min(Math.max(width, SIDEBAR_MIN), max))
}

export function clampSplit(split: number): number {
  return Math.min(Math.max(split, SPLIT_MIN), SPLIT_MAX)
}

/**
 * 解析 localStorage 里的布局。整体读不懂时返回默认值;
 * 单个字段缺失、类型不对或不是有限数时用该字段的默认值;越界的值夹到范围内。
 *
 * 侧栏上限取决于视口宽度,这里只保证不小于最小值,使用方拿到视口后再夹一次。
 */
export function parseLayout(raw: string | null): EditorLayout {
  const parsed: unknown = parseJson(raw)
  const record = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
  const sidebar = record.sidebar
  const split = record.split

  return {
    sidebar: typeof sidebar === 'number' && Number.isFinite(sidebar) ? Math.max(sidebar, SIDEBAR_MIN) : SIDEBAR_DEFAULT,
    split: typeof split === 'number' && Number.isFinite(split) ? clampSplit(split) : SPLIT_DEFAULT,
  }
}

/** 读取存下来的布局。存储被禁用或读不到时返回默认布局,不抛错。 */
export function readLayout(storage: Pick<Storage, 'getItem'>): EditorLayout {
  try {
    return parseLayout(storage.getItem(LAYOUT_KEY))
  } catch {
    return parseLayout(null)
  }
}

/** 写回布局。存储被禁用时静默跳过,布局只在本次会话内生效。 */
export function writeLayout(storage: Pick<Storage, 'setItem'>, layout: EditorLayout): void {
  try {
    storage.setItem(LAYOUT_KEY, JSON.stringify(layout))
  } catch {}
}

function parseJson(raw: string | null): unknown {
  if (raw === null) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}
