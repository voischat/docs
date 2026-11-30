<script setup lang="ts">
import type { EditorFile } from '~/shared/editor-types'
import type { DocVersion, HistoryQuery, HistoryRange } from '~/shared/editor-history'
import {
  pickHistoryRange,
  previousChangeRange,
  rangeTargets,
  resolveHistoryRange,
  versionsOlderThan,
  versionIndex,
} from '~/shared/editor-history'
import {
  clampSidebarWidth,
  clampSplit,
  MOBILE_MAX_WIDTH,
  readLayout,
  SIDEBAR_DEFAULT,
  SIDEBAR_MIN,
  SPLIT_DEFAULT,
  SPLIT_MAX,
  SPLIT_MIN,
  writeLayout,
} from '~/shared/editor-layout'
import { File as DiffsFile, FileDiff } from '@pierre/diffs'
import { Editor } from '@pierre/diffs/edit'
import { FileTree } from '@pierre/trees'
import type { FileTreeDirectoryHandle } from '@pierre/trees'
import { useMediaQuery, useWindowSize } from '@vueuse/core'
import { marked } from 'marked'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'

const props = defineProps<{ files: EditorFile[] }>()

/** 跟随系统深浅色,Pierre 组件据此切换主题 */
const isDark = ref(typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)
const themeName = computed(() => (isDark.value ? 'pierre-dark' : 'pierre-light'))

if (typeof window !== 'undefined') {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const onChange = (event: MediaQueryListEvent) => {
    isDark.value = event.matches
  }
  media.addEventListener('change', onChange)
  onBeforeUnmount(() => media.removeEventListener('change', onChange))
}

watch(themeName, (name) => {
  fileView.value?.setOptions({ ...fileView.value.options, theme: name })
  diffView.value?.setOptions({ ...diffView.value.options, theme: name })
  historyView.value?.setOptions({ ...historyView.value.options, theme: name })
})

const treeEl = ref<HTMLElement>()
const editorEl = ref<HTMLElement>()
const diffEl = ref<HTMLElement>()
const historyPaneEl = ref<HTMLElement>()
const historyEl = ref<HTMLElement>()
const panesEl = ref<HTMLElement>()

const tree = shallowRef<FileTree>()
const fileView = shallowRef<DiffsFile>()
const editor = shallowRef<Editor<'file'>>()
const diffView = shallowRef<FileDiff>()
const historyView = shallowRef<FileDiff>()

/** 当前页面内的临时改写,不落盘,刷新即还原 */
const scratch = ref<Record<string, string>>({})

// ?file= 深链直接定位到指定文件(兼容历史链接),没带时打开第一篇
const search = new URLSearchParams(location.search)
const opened = props.files.find((file) => file.id === search.get('file')) ?? props.files[0]
const linkQuery: HistoryQuery = { from: search.get('from') || null, to: search.get('to') || null }
const fromLink = linkQuery.from !== null || linkQuery.to !== null

const selectedId = ref(opened?.id ?? '')
const content = ref(opened?.content ?? '')
const mode = ref<'edit' | 'preview' | 'diff' | 'history'>(fromLink ? 'history' : 'edit')
const error = ref('')
const copied = ref(false)
const isMobile = useMediaQuery(`(max-width: ${MOBILE_MAX_WIDTH}px)`)
const treeOpen = ref(false)

const preferred = reactive(readLayout(localStorage))

watch(preferred, () => writeLayout(localStorage, preferred), { deep: true })

const { width: windowWidth } = useWindowSize()

const renderedSidebarWidth = computed(() => clampSidebarWidth(preferred.sidebar, windowWidth.value))

watch(isMobile, (mobile) => {
  if (!mobile && mode.value === 'preview') mode.value = 'edit'
})

type ResizeTarget = 'sidebar' | 'split'

const RESIZE_STEP: Record<ResizeTarget, number> = { sidebar: 16, split: 2 }

const resizing = ref<ResizeTarget | null>(null)
let stopResize: (() => void) | undefined

function startResize(target: ResizeTarget, event: PointerEvent): void {
  if (event.button !== 0) return

  const handle = event.currentTarget as HTMLElement
  const startX = event.clientX
  const startSidebar = renderedSidebarWidth.value
  const startSplit = preferred.split
  const panesWidth = panesEl.value?.getBoundingClientRect().width ?? 0

  const onMove = (move: PointerEvent) => {
    const distance = move.clientX - startX
    if (target === 'sidebar') {
      preferred.sidebar = clampSidebarWidth(startSidebar + distance, window.innerWidth)
    } else if (panesWidth > 0) {
      preferred.split = clampSplit(startSplit + (distance / panesWidth) * 100)
    }
  }

  const finish = () => {
    handle.removeEventListener('pointermove', onMove)
    handle.removeEventListener('pointerup', finish)
    handle.removeEventListener('pointercancel', finish)
    handle.removeEventListener('lostpointercapture', finish)
    document.body.classList.remove('resizing')
    resizing.value = null
    stopResize = undefined
  }

  handle.setPointerCapture(event.pointerId)
  handle.addEventListener('pointermove', onMove)
  handle.addEventListener('pointerup', finish)
  handle.addEventListener('pointercancel', finish)
  handle.addEventListener('lostpointercapture', finish)
  document.body.classList.add('resizing')
  resizing.value = target
  stopResize = finish
}

function nudgeResize(target: ResizeTarget, direction: -1 | 1): void {
  const change = RESIZE_STEP[target] * direction
  if (target === 'sidebar') {
    preferred.sidebar = clampSidebarWidth(renderedSidebarWidth.value + change, window.innerWidth)
  } else {
    preferred.split = clampSplit(preferred.split + change)
  }
}

function onResizeKey(target: ResizeTarget, event: KeyboardEvent): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  nudgeResize(target, event.key === 'ArrowLeft' ? -1 : 1)
}

function resetResize(target: ResizeTarget): void {
  if (target === 'sidebar') preferred.sidebar = clampSidebarWidth(SIDEBAR_DEFAULT, window.innerWidth)
  else preferred.split = SPLIT_DEFAULT
}

function closeTreeOnEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape') treeOpen.value = false
}

const versions = shallowRef<DocVersion[] | null>(null)
const historyError = ref('')
const range = ref<HistoryRange | null>(
  linkQuery.from && linkQuery.to ? { from: linkQuery.from, to: linkQuery.to } : null,
)
const linkMissed = ref(false)

const versionRequests = new Map<string, Promise<DocVersion[]>>()

const current = computed(() => props.files.find((file) => file.id === selectedId.value))
const dirty = computed(() => !!current.value && content.value !== current.value.content)
const previewHtml = computed(() => marked.parse(stripFrontmatter(content.value), { async: false }) as string)
const modifiedIds = computed(() => Object.keys(scratch.value))

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '')

// 当前文件对应的线上文档路由:intl/<文档>/<语言>.md → /intl/<文档>,pages/<路径>.md → /<路径>
const docHref = computed(() => {
  const id = current.value?.id
  if (!id) return null
  if (id.startsWith('intl/')) return `${BASE}/intl/${id.slice('intl/'.length).replace(/\/[^/]+\.md$/, '')}`
  if (id.startsWith('pages/')) return `${BASE}/${id.slice('pages/'.length).replace(/\.md$/, '')}`
  return null
})

interface SearchHit {
  file: EditorFile
  /** 正文命中时,第一条命中所在行的上下文片段;仅标题或路径命中时为 null */
  snippet: { before: string; match: string; after: string } | null
  /** 正文命中次数 */
  count: number
}

const searchQuery = ref('')

// 标题、路径、正文统一搜索;正文命中时带出第一条命中所在行的上下文
const searchHits = computed<SearchHit[]>(() => {
  const query = searchQuery.value.trim().toLowerCase()
  if (!query) return []

  const hits: SearchHit[] = []
  for (const file of props.files) {
    const lower = file.content.toLowerCase()
    const first = lower.indexOf(query)
    const named = file.title.toLowerCase().includes(query) || file.id.toLowerCase().includes(query)
    if (first === -1 && !named) continue

    let snippet: SearchHit['snippet'] = null
    let count = 0
    if (first !== -1) {
      for (let at = first; at !== -1; at = lower.indexOf(query, at + query.length)) count++

      const lineStart = file.content.lastIndexOf('\n', first) + 1
      const newline = file.content.indexOf('\n', first)
      const lineEnd = newline === -1 ? file.content.length : newline
      const before = file.content.slice(Math.max(lineStart, first - 40), first)
      const match = file.content.slice(first, first + query.length)
      const after = file.content.slice(first + query.length, Math.min(lineEnd, first + query.length + 80))
      snippet = {
        before: (first - lineStart > 40 ? '…' : '') + before,
        match,
        after: after + (lineEnd > first + query.length + 80 ? '…' : ''),
      }
    }

    hits.push({ file, snippet, count })
  }
  return hits
})

function openHit(hit: SearchHit): void {
  searchQuery.value = ''
  void openFile(hit.file.id, 'center')
}

let copiedTimer: ReturnType<typeof setTimeout> | undefined
let treeTitleObserver: MutationObserver | undefined

/** 树行是虚拟列表,滚动会重建节点;给每个文件行补原生 title,长标题悬停可看全名 */
function observeTreeTitles(): MutationObserver | undefined {
  const root = treeEl.value?.querySelector('file-tree-container')?.shadowRoot
  if (!root) return

  const apply = () => {
    root.querySelectorAll('[role="treeitem"]').forEach((row) => {
      const label = row.getAttribute('aria-label')
      if (label && row.getAttribute('title') !== label) row.setAttribute('title', label)
    })
  }
  const observer = new MutationObserver(apply)
  observer.observe(root, { childList: true, subtree: true })
  apply()
  return observer
}

function stripFrontmatter(source: string): string {
  return source.startsWith('---') ? source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '') : source
}

/** 文件树显示名:Markdown 标题,替代 en.md / zh-CN.md 这种难辨认的文件名 */
function treeLabel(file: EditorFile): string {
  return file.title.replace(/[/\\]/g, '／')
}

function treePath(file: EditorFile): string {
  const parts = file.id.split('/')
  parts[parts.length - 1] = treeLabel(file)
  return parts.join('/')
}

// 显示路径与真实文件 id 的双向映射;极端重名时退回原始路径,保证树里的 key 唯一
const treePathById = new Map<string, string>()
const fileByTreePath = new Map<string, EditorFile>()
for (const file of props.files) {
  let path = treePath(file)
  if (fileByTreePath.has(path)) path = file.id
  treePathById.set(file.id, path)
  fileByTreePath.set(path, file)
}

function renderFile(): void {
  if (!current.value || !fileView.value) return
  fileView.value.render({
    file: { name: current.value.id, contents: content.value },
    containerWrapper: editorEl.value,
  })
}

function syncTreeStatus(): void {
  tree.value?.setGitStatus(
    modifiedIds.value
      .map((id) => treePathById.get(id))
      .filter((path): path is string => !!path)
      .map((path) => ({ path, status: 'modified' as const })),
  )
}

function handleEdit(text: string): void {
  const file = current.value
  if (!file) return

  const wasDirty = scratch.value[file.id] !== undefined
  content.value = text

  if (text === file.content) delete scratch.value[file.id]
  else scratch.value[file.id] = text

  // 只在「干净 ↔ 有改动」切换时刷新树的角标,避免每敲一个字都重绘文件树
  if (wasDirty !== (scratch.value[file.id] !== undefined)) syncTreeStatus()
}

async function openFile(id: string, offset: 'nearest' | 'center' = 'nearest'): Promise<void> {
  treeOpen.value = false

  const file = props.files.find((item) => item.id === id)
  if (!file) return

  if (id !== selectedId.value) {
    selectedId.value = id
    content.value = scratch.value[id] ?? file.content
    mode.value = 'edit'

    await nextTick()
    renderFile()
  }

  revealInTree(id, offset)
}

function revealInTree(id: string, offset: 'nearest' | 'center'): void {
  const instance = tree.value
  if (!instance) return

  const path = treePathById.get(id) ?? id
  const segments = path.split('/')

  for (let depth = 1; depth < segments.length; depth++) {
    const parent = instance.getItem(segments.slice(0, depth).join('/')) as FileTreeDirectoryHandle | null
    if (parent && !parent.isExpanded()) parent.expand()
  }

  for (const selected of instance.getSelectedPaths()) {
    if (selected !== path) instance.getItem(selected)?.deselect()
  }

  instance.getItem(path)?.select()
  instance.scrollToPath(path, { offset })
}

function resetFile(): void {
  const file = current.value
  if (!file) return

  content.value = file.content
  delete scratch.value[file.id]
  syncTreeStatus()

  if (mode.value === 'diff') mode.value = 'edit'
  void nextTick(renderFile)
}

async function copySource(): Promise<void> {
  let ok = false

  try {
    await navigator.clipboard.writeText(content.value)
    ok = true
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = content.value
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    ok = document.execCommand('copy')
    textarea.remove()
  }

  if (!ok) {
    error.value = '复制失败,请手动选择源码复制'
    return
  }

  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    copied.value = false
  }, 2000)
}

function renderDiff(): void {
  const file = current.value
  if (!file || !diffEl.value) return

  if (!dirty.value) {
    diffEl.value.replaceChildren()
    return
  }

  if (!diffView.value) {
    diffView.value = new FileDiff({
      theme: themeName.value,
      diffStyle: 'unified',
      overflow: 'wrap',
      disableFileHeader: true,
    })
  }

  diffView.value.render({
    oldFile: { name: file.id, contents: file.content },
    newFile: { name: file.id, contents: content.value },
    containerWrapper: diffEl.value,
  })
}

async function showDiff(): Promise<void> {
  mode.value = 'diff'
  await nextTick()
  renderDiff()
}

function fetchVersions(file: EditorFile): Promise<DocVersion[]> {
  let request = versionRequests.get(file.id)
  if (!request) {
    const id = file.id.split('/').map(encodeURIComponent).join('/')
    request = fetch(`${BASE}/editor-history/${id}.json`).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return (await response.json()) as DocVersion[]
    })
    request = request.catch((reason: unknown) => {
      versionRequests.delete(file.id)
      throw reason
    })
    versionRequests.set(file.id, request)
  }
  return request
}

async function showHistory(query: HistoryQuery = { from: null, to: null }): Promise<void> {
  const file = current.value
  if (!file) return

  mode.value = 'history'
  versions.value = null
  historyError.value = ''
  linkMissed.value = false

  let loaded: DocVersion[]
  try {
    loaded = await fetchVersions(file)
  } catch {
    if (current.value?.id === file.id) historyError.value = '历史版本加载失败'
    return
  }

  if (current.value?.id !== file.id) return

  versions.value = loaded
  const picked = pickHistoryRange(loaded, query)
  linkMissed.value = (query.from !== null || query.to !== null) && picked === null
  range.value = linkMissed.value ? pickHistoryRange(loaded, { from: null, to: null }) : picked
}

const toOptions = computed(() => rangeTargets(versions.value ?? []))

const fromOptions = computed(() => {
  const list = versions.value
  const to = range.value?.to
  return list && to ? versionsOlderThan(list, to) : []
})

const historySides = computed(() => {
  const list = versions.value
  const active = range.value
  if (!list || !active) return null
  const from = list[versionIndex(list, active.from)]
  const to = list[versionIndex(list, active.to)]
  return from && to ? { from, to } : null
})

const historyNotice = computed<string | null>(() => {
  if (historyError.value) return historyError.value
  if (versions.value === null) return '正在加载历史版本…'
  if (versions.value.length < 2) {
    return linkMissed.value ? '链接里的版本在当前构建里找不到' : '没有可对比的历史版本'
  }
  const sides = historySides.value
  if (!sides) return '请选择要对比的版本'
  if (sides.from.content === sides.to.content) return '没有改动'
  return null
})

function versionLabel(version: DocVersion): string {
  return `${version.sha.slice(0, 7)} · ${version.date.slice(0, 10)} · ${version.subject}`
}

function changeHistoryTo(event: Event): void {
  const list = versions.value
  const active = range.value
  if (!list || !active) return
  const to = (event.target as HTMLSelectElement).value
  linkMissed.value = false
  range.value = resolveHistoryRange(list, active.from, to) ?? previousChangeRange(list, to)
}

function changeHistoryFrom(event: Event): void {
  const active = range.value
  if (!active) return
  linkMissed.value = false
  range.value = { from: (event.target as HTMLSelectElement).value, to: active.to }
}

function renderHistory(): void {
  const host = historyEl.value
  const sides = historySides.value
  if (!host || !sides) return

  if (sides.from.content === sides.to.content) {
    host.replaceChildren()
    return
  }

  if (!historyView.value) {
    historyView.value = new FileDiff({
      theme: themeName.value,
      diffStyle: 'unified',
      overflow: 'wrap',
      disableFileHeader: true,
    })
  }

  historyView.value.render({
    oldFile: { name: current.value?.id ?? '', contents: sides.from.content },
    newFile: { name: current.value?.id ?? '', contents: sides.to.content },
    containerWrapper: host,
  })
  historyPaneEl.value?.scrollTo({ top: 0 })
}

watch(mode, (value) => {
  if (value !== 'history') range.value = null
})

watch(
  [range, versions, mode],
  () => {
    if (mode.value !== 'history' || historyNotice.value !== null) return
    renderHistory()
  },
  { flush: 'post' },
)

function syncLocation(): void {
  const file = current.value
  if (!file) return

  const id = encodeURIComponent(file.id).replaceAll('%2F', '/')
  let query = `?file=${id}`
  const active = mode.value === 'history' ? range.value : null
  if (active) query += `&from=${active.from.slice(0, 7)}&to=${active.to.slice(0, 7)}`

  window.history.replaceState(null, '', `${location.pathname}${query}${location.hash}`)
}

watch([current, mode, range], syncLocation, { immediate: true })

onMounted(async () => {
  window.addEventListener('keydown', closeTreeOnEscape)
  const id = selectedId.value

  tree.value = new FileTree({
    paths: props.files.map((file) => treePathById.get(file.id) ?? file.id),
    initialExpansion: 'open',
    initialSelectedPaths: id ? [treePathById.get(id) ?? id] : [],
    flattenEmptyDirectories: true,
    labels: {
      gitStatusTitles: {
        modified: '有临时修改',
        added: '新增',
        deleted: '删除',
        ignored: '忽略',
        renamed: '重命名',
        untracked: '未跟踪',
      },
    },
    onSelectionChange: (paths) => {
      const path = paths.find((item) => fileByTreePath.has(item))
      const file = path ? fileByTreePath.get(path) : undefined
      if (file && file.id !== selectedId.value) void openFile(file.id)
    },
  })
  tree.value.render({ containerWrapper: treeEl.value })
  treeTitleObserver = observeTreeTitles()
  syncTreeStatus()

  if (!id) return

  try {
    fileView.value = new DiffsFile({
      theme: themeName.value,
      overflow: 'wrap',
      disableFileHeader: true,
      onEditChange: (event) => {
        handleEdit(event.file.contents)
      },
    })
    renderFile()
    await fileView.value.prepareForEditing()
    editor.value = new Editor('file', {})
    editor.value.edit(fileView.value)
  } catch (reason) {
    error.value = `编辑器加载失败:${reason instanceof Error ? reason.message : String(reason)}`
  }

  if (fromLink) await showHistory(linkQuery)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', closeTreeOnEscape)
  stopResize?.()
  clearTimeout(copiedTimer)
  treeTitleObserver?.disconnect()
  editor.value?.cleanUp('discard')
  fileView.value?.cleanUp()
  diffView.value?.cleanUp()
  historyView.value?.cleanUp()
  tree.value?.cleanUp()
})
</script>

<template>
  <div class="app" :class="{ 'tree-open': treeOpen }">
    <aside class="sidebar" :style="isMobile ? undefined : { width: `${renderedSidebarWidth}px` }">
      <div class="sidebar-head">
        <span class="sidebar-title">文档</span>
        <span class="sidebar-count">{{ files.length }}</span>
      </div>
      <div class="search">
        <input
          v-model="searchQuery"
          type="search"
          class="search-input"
          placeholder="搜索标题 / 路径 / 内容"
          aria-label="搜索文档"
          @keydown.esc="searchQuery = ''"
        />
      </div>

      <div class="tree-area">
        <div ref="treeEl" class="tree" />
        <div v-if="searchQuery.trim()" class="search-results">
          <div v-if="!searchHits.length" class="search-empty">没有匹配的文档</div>
          <button v-for="hit in searchHits" :key="hit.file.id" type="button" class="hit" @click="openHit(hit)">
            <span class="hit-head">
              <span class="hit-title">{{ hit.file.title }}</span>
              <span v-if="hit.count > 1" class="hit-count">{{ hit.count }} 处</span>
            </span>
            <span class="hit-path">{{ hit.file.id }}</span>
            <span v-if="hit.snippet" class="hit-snippet"
              >{{ hit.snippet.before }}<mark>{{ hit.snippet.match }}</mark>{{ hit.snippet.after }}</span
            >
          </button>
        </div>
      </div>

      <div class="sidebar-foot">修改仅在本页生效,不会保存到仓库</div>
    </aside>

    <div
      v-if="!isMobile"
      class="handle sidebar-handle"
      :class="{ active: resizing === 'sidebar' }"
      role="separator"
      aria-orientation="vertical"
      aria-label="调整文件树宽度"
      :aria-valuenow="renderedSidebarWidth"
      :aria-valuemin="SIDEBAR_MIN"
      :aria-valuemax="clampSidebarWidth(Infinity, windowWidth)"
      tabindex="0"
      @pointerdown="startResize('sidebar', $event)"
      @keydown="onResizeKey('sidebar', $event)"
      @dblclick="resetResize('sidebar')"
    ></div>

    <main class="main">
      <header class="toolbar">
        <button
          v-if="isMobile"
          type="button"
          class="menu-btn"
          aria-label="打开文件树"
          :aria-expanded="treeOpen"
          @click="treeOpen = true"
        >
          ☰
        </button>

        <div class="path">
          <span class="path-text" :title="current?.sourcePath">{{ current?.id ?? '未选择文档' }}</span>
          <span v-if="dirty" class="dirty-chip">临时修改</span>
        </div>

        <div class="actions">
          <a v-if="docHref" class="text-btn" :href="docHref" target="_blank" rel="noopener noreferrer">查看文档</a>
          <button type="button" class="copy-btn" :class="{ copied }" @click="copySource">
            <template v-if="copied">已复制</template>
            <template v-else>
              <span class="copy-label-full">复制 Markdown</span>
              <span class="copy-label-short">复制</span>
            </template>
          </button>
          <button v-if="dirty" type="button" class="text-btn" @click="resetFile">还原</button>
          <div class="segmented" role="group" aria-label="视图">
            <button
              type="button"
              :class="{ active: mode === 'edit' }"
              :aria-pressed="mode === 'edit'"
              @click="mode = 'edit'"
            >
              编辑
            </button>
            <button
              v-if="isMobile"
              type="button"
              :class="{ active: mode === 'preview' }"
              :aria-pressed="mode === 'preview'"
              @click="mode = 'preview'"
            >
              预览
            </button>
            <button
              type="button"
              :class="{ active: mode === 'diff' }"
              :aria-pressed="mode === 'diff'"
              @click="showDiff"
            >
              Diff
            </button>
            <button
              type="button"
              :class="{ active: mode === 'history' }"
              :aria-pressed="mode === 'history'"
              @click="showHistory()"
            >
              历史
            </button>
          </div>
        </div>
      </header>

      <section
        ref="panesEl"
        class="panes"
        :class="{ split: mode === 'edit' || mode === 'preview' }"
        :style="{ '--split': `${preferred.split}%` }"
      >
        <div v-show="mode === 'edit'" class="pane editor-pane">
          <div ref="editorEl" class="diffs-host" />
        </div>

        <div
          v-if="!isMobile"
          v-show="mode === 'edit'"
          class="handle split-handle"
          :class="{ active: resizing === 'split' }"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整编辑与预览的宽度"
          :aria-valuenow="Math.round(preferred.split)"
          :aria-valuemin="SPLIT_MIN"
          :aria-valuemax="SPLIT_MAX"
          tabindex="0"
          @pointerdown="startResize('split', $event)"
          @keydown="onResizeKey('split', $event)"
          @dblclick="resetResize('split')"
        ></div>

        <div v-show="mode === 'preview' || (mode === 'edit' && !isMobile)" class="pane preview-pane">
          <div class="markdown-body" v-html="previewHtml" />
        </div>

        <div v-show="mode === 'diff'" class="pane diff-pane">
          <div v-if="!dirty" class="no-diff">没有改动</div>
          <div ref="diffEl" class="diffs-host" />
        </div>

        <div v-show="mode === 'history'" ref="historyPaneEl" class="pane history-pane">
          <div v-if="range && versions" class="history-bar">
            <span>从</span>
            <select :value="range.from" aria-label="较早的版本" @change="changeHistoryFrom">
              <option v-for="version in fromOptions" :key="version.sha" :value="version.sha">
                {{ versionLabel(version) }}
              </option>
            </select>
            <span>→</span>
            <span>到</span>
            <select :value="range.to" aria-label="较新的版本" @change="changeHistoryTo">
              <option v-for="version in toOptions" :key="version.sha" :value="version.sha">
                {{ versionLabel(version) }}
              </option>
            </select>
            <span v-if="linkMissed" class="history-hint">链接里的版本在当前构建里找不到,已显示默认对比</span>
          </div>

          <div v-if="historyNotice" class="history-note">{{ historyNotice }}</div>
          <div v-show="!historyNotice" ref="historyEl" class="diffs-host" />
        </div>

        <div v-if="!current" class="pane empty-state">从左侧选择一篇文档</div>
      </section>

      <div v-if="error" class="error">
        {{ error }}
      </div>
    </main>

    <div v-if="isMobile && treeOpen" class="scrim" aria-hidden="true" @click="treeOpen = false"></div>
  </div>
</template>

<style scoped>
.app {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: auto 6px minmax(0, 1fr);
  height: 100vh;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  overflow: hidden;
  color: #1f2328;
  background: #fff;
  color-scheme: light;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
}

.sidebar {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: #fafafa;
}

.sidebar-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  height: 52px;
  padding: 0 16px;
  border-bottom: 1px solid #e5e7eb;
}

.sidebar-title {
  color: #6b7280;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

.sidebar-count {
  padding: 2px 7px;
  border-radius: 999px;
  color: #9ca3af;
  background: #f3f4f6;
  font-size: 11px;
}

.search {
  flex: none;
  padding: 10px 12px;
  border-bottom: 1px solid #e5e7eb;
}

.search-input {
  box-sizing: border-box;
  width: 100%;
  padding: 7px 10px;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  color: #1f2328;
  background: #fff;
  font: inherit;
  font-size: 12px;
}

.search-input:focus-visible {
  border-color: #3b82f6;
  outline: 2px solid rgb(59 130 246 / 0.2);
}

.tree-area {
  position: relative;
  flex: 1;
  min-height: 0;
}

.tree {
  height: 100%;
  overflow: hidden;
}

.search-results {
  position: absolute;
  inset: 0;
  overflow: auto;
  background: #fafafa;
}

.search-empty {
  padding: 16px 12px;
  color: #9ca3af;
  font-size: 12px;
}

.hit {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 8px 12px;
  border: 0;
  border-bottom: 1px solid #f0f0f0;
  background: transparent;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.hit:hover {
  background: #f3f4f6;
}

.hit-head {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.hit-title {
  overflow: hidden;
  color: #1f2328;
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hit-count {
  flex: none;
  color: #9ca3af;
  font-size: 11px;
}

.hit-path {
  overflow: hidden;
  color: #9ca3af;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hit-snippet {
  overflow: hidden;
  color: #6b7280;
  font-size: 11px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hit-snippet mark {
  padding: 0 1px;
  border-radius: 2px;
  color: #92400e;
  background: #fef3c7;
}

.sidebar-foot {
  flex: none;
  padding: 10px 16px;
  border-top: 1px solid #e5e7eb;
  color: #9ca3af;
  font-size: 11px;
  line-height: 1.5;
}

.handle {
  width: 6px;
  background: linear-gradient(to right, transparent 2.5px, #e5e7eb 2.5px, #e5e7eb 3.5px, transparent 3.5px);
  cursor: col-resize;
  touch-action: none;
}

.handle:hover,
.handle.active {
  background: linear-gradient(to right, transparent 2px, #3b82f6 2px, #3b82f6 4px, transparent 4px);
}

.handle:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: -1px;
}

:global(body.resizing) {
  cursor: col-resize;
  user-select: none;
}

.main {
  display: grid;
  grid-template-rows: 52px minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 16px;
  border-bottom: 1px solid #e5e7eb;
}

.path {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
}

.path-text {
  overflow: hidden;
  color: #374151;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dirty-chip {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  color: #92400e;
  background: #fef3c7;
  font-size: 11px;
}

.actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}

.copy-btn {
  padding: 6px 12px;
  border: 1px solid #111827;
  border-radius: 6px;
  color: #fff;
  background: #111827;
  font-size: 12px;
  cursor: pointer;
}

.copy-btn:hover {
  background: #374151;
}

.copy-label-short {
  display: none;
}

.copy-btn.copied {
  border-color: #a7f3d0;
  color: #065f46;
  background: #ecfdf5;
}

.text-btn {
  padding: 5px 10px;
  border: 0;
  border-radius: 6px;
  color: #6b7280;
  background: transparent;
  font-size: 12px;
  text-decoration: none;
  cursor: pointer;
}

.text-btn:hover {
  color: #111827;
  background: #f3f4f6;
}

.segmented {
  display: inline-flex;
  overflow: hidden;
  padding: 2px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #f9fafb;
}

.segmented button {
  padding: 5px 14px;
  border: 0;
  border-radius: 6px;
  color: #6b7280;
  background: transparent;
  font-size: 12px;
  cursor: pointer;
}

.segmented button.active {
  color: #111827;
  background: #fff;
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.08);
}

.copy-btn:focus-visible,
.segmented button:focus-visible,
.text-btn:focus-visible,
.menu-btn:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 1px;
}

.panes {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.panes.split {
  grid-template-columns: var(--split, 50%) 6px minmax(0, 1fr);
}

.pane {
  min-width: 0;
  min-height: 0;
}

.editor-pane,
.diff-pane,
.history-pane {
  overflow: auto;
}

.preview-pane {
  overflow: auto;
}

.diffs-host {
  min-height: 100%;
}

.preview-pane :deep(.markdown-body) {
  box-sizing: border-box;
  max-width: none;
  min-width: 0;
  margin: 0;
  padding: 24px 32px;
  font-size: 15px;
}

.no-diff,
.empty-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: #9ca3af;
  font-size: 13px;
}

.no-diff + .diffs-host {
  display: none;
}

.history-bar {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border-bottom: 1px solid #e5e7eb;
  color: #6b7280;
  background: #fff;
  font-size: 12px;
}

.history-bar select {
  min-width: 0;
  max-width: 360px;
  padding: 4px 8px;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  color: #1f2328;
  background: #fff;
  font: inherit;
  font-size: 12px;
}

.history-hint {
  margin-left: auto;
  padding: 2px 8px;
  border-radius: 999px;
  color: #92400e;
  background: #fef3c7;
  font-size: 11px;
}

.history-note {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 64px 16px;
  color: #9ca3af;
  font-size: 13px;
}

.error {
  position: absolute;
  right: 16px;
  bottom: 16px;
  max-width: 480px;
  padding: 10px 14px;
  border: 1px solid #fecaca;
  border-radius: 8px;
  color: #991b1b;
  background: #fef2f2;
  font-size: 12px;
}

@media (max-width: 767px) {
  .app {
    grid-template-columns: minmax(0, 1fr);
    height: 100vh;
    height: 100dvh;
  }

  .sidebar {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 20;
    width: min(85vw, 340px);
    padding-top: env(safe-area-inset-top);
    border-right: 1px solid #e5e7eb;
    transform: translateX(-100%);
    transition: transform 0.2s ease;
    box-shadow: 0 0 24px rgb(0 0 0 / 0.12);
  }

  .app.tree-open .sidebar {
    transform: translateX(0);
  }

  .scrim {
    position: fixed;
    inset: 0;
    z-index: 10;
    background: rgb(0 0 0 / 0.4);
  }

  .main {
    grid-template-rows: auto minmax(0, 1fr);
  }

  .toolbar {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto auto;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
  }

  .actions {
    display: contents;
  }

  .menu-btn,
  .copy-btn,
  .text-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 40px;
    padding: 0 10px;
  }

  .menu-btn {
    border: 1px solid #e5e7eb;
    border-radius: 6px;
    color: #374151;
    background: #fff;
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
  }

  .copy-label-full {
    display: none;
  }

  .copy-label-short {
    display: inline;
  }

  .dirty-chip {
    display: none;
  }

  .segmented {
    grid-column: 1 / -1;
    width: 100%;
  }

  .segmented button {
    flex: 1;
    min-height: 40px;
    padding: 0 8px;
  }

  .panes,
  .panes.split {
    grid-template-columns: minmax(0, 1fr);
  }

  .preview-pane :deep(.markdown-body) {
    padding: 16px;
  }

  .history-bar {
    gap: 6px;
    padding: 8px 12px;
  }

  .history-bar select {
    flex: 1 1 140px;
    max-width: 100%;
  }

  .history-hint {
    margin-left: 0;
  }
}

/* 深色模式:编辑器整页切换为暗色,Pierre 组件与树跟随主题 */
@media (prefers-color-scheme: dark) {
  .app {
    color-scheme: dark;
    color: #e6edf3;
    background: #0d1117;
  }

  .sidebar {
    border-right-color: #30363d;
    background: #010409;
  }

  .sidebar-head {
    border-bottom-color: #30363d;
  }

  .sidebar-title {
    color: #8b949e;
  }

  .sidebar-count {
    color: #8b949e;
    background: #21262d;
  }

  .search-input {
    border-color: #30363d;
    color: #e6edf3;
    background: #000;
  }

  .search-input::placeholder {
    color: #6e7681;
  }

  .sidebar-foot {
    border-top-color: #30363d;
    color: #6e7681;
  }

  .toolbar {
    border-bottom-color: #30363d;
  }

  .path-text {
    color: #c9d1d9;
  }

  .dirty-chip {
    color: #f0c36d;
    background: rgb(129 74 8 / 0.4);
  }

  .copy-btn {
    border-color: #f0f6fc;
    color: #0d1117;
    background: #e6edf3;
  }

  .copy-btn:hover {
    background: #fff;
  }

  .copy-btn.copied {
    border-color: #238636;
    color: #2ea043;
    background: rgb(35 134 54 / 0.15);
  }

  .text-btn {
    color: #8b949e;
  }

  .text-btn:hover {
    color: #e6edf3;
    background: #21262d;
  }

  .segmented {
    border-color: #30363d;
    background: #010409;
  }

  .segmented button {
    color: #8b949e;
  }

  .segmented button.active {
    color: #e6edf3;
    background: #21262d;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.4);
  }

  .menu-btn {
    border-color: #30363d;
    color: #c9d1d9;
    background: #010409;
  }

  .handle {
    background: linear-gradient(to right, transparent 2.5px, #30363d 2.5px, #30363d 3.5px, transparent 3.5px);
  }

  .handle:hover,
  .handle.active {
    background: linear-gradient(to right, transparent 2px, #58a6ff 2px, #58a6ff 4px, transparent 4px);
  }

  .no-diff,
  .empty-state {
    color: #6e7681;
  }

  .history-bar {
    border-bottom-color: #30363d;
    color: #8b949e;
    background: #0d1117;
  }

  .history-bar select {
    border-color: #30363d;
    color: #e6edf3;
    background: #010409;
  }

  .history-hint {
    color: #f0c36d;
    background: rgb(129 74 8 / 0.4);
  }

  .history-note {
    color: #6e7681;
  }

  .error {
    border-color: #f85149;
    color: #ff7b72;
    background: rgb(248 81 73 / 0.1);
  }
}
</style>
