import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  LAYOUT_KEY,
  MOBILE_MAX_WIDTH,
  SIDEBAR_DEFAULT,
  SIDEBAR_MIN,
  SPLIT_DEFAULT,
  SPLIT_MAX,
  SPLIT_MIN,
  clampSidebarWidth,
  clampSplit,
  parseLayout,
  readLayout,
  writeLayout,
} from '../src/shared/editor-layout.ts'

const defaults = { sidebar: SIDEBAR_DEFAULT, split: SPLIT_DEFAULT }

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

const blockedStorage = {
  getItem: (): string | null => {
    throw new Error('storage is blocked')
  },
  setItem: (): void => {
    throw new Error('storage is blocked')
  },
}

test('keeps the sidebar between the minimum and 60% of the viewport', () => {
  assert.equal(clampSidebarWidth(150, 1440), SIDEBAR_MIN)
  assert.equal(clampSidebarWidth(1200, 1440), 864)
  assert.equal(clampSidebarWidth(340, 1440), 340)
  assert.equal(clampSidebarWidth(200, 1440), 200)
  assert.equal(clampSidebarWidth(864, 1440), 864)
})

test('stops the sidebar where the main area would get too narrow for the toolbar', () => {
  assert.equal(clampSidebarWidth(1200, 768), 368)
  assert.equal(clampSidebarWidth(340, 768), 340)
  assert.equal(clampSidebarWidth(1200, 800), 400)
})

test('rounds the result to whole pixels', () => {
  assert.equal(clampSidebarWidth(1200, 777), 377)
  assert.equal(clampSidebarWidth(340.4, 1440), 340)
  assert.equal(clampSidebarWidth(340.6, 1440), 341)
})

test('lets the minimum win when both limits are smaller', () => {
  assert.equal(clampSidebarWidth(340, 300), SIDEBAR_MIN)
  assert.equal(clampSidebarWidth(150, 300), SIDEBAR_MIN)
  assert.equal(clampSidebarWidth(200, 300), SIDEBAR_MIN)
})

test('keeps the split between 20% and 80%', () => {
  assert.equal(clampSplit(10), SPLIT_MIN)
  assert.equal(clampSplit(90), SPLIT_MAX)
  assert.equal(clampSplit(50), 50)
  assert.equal(clampSplit(20), 20)
  assert.equal(clampSplit(80), 80)
})

test('falls back to the default layout when storage holds nothing usable', () => {
  assert.deepEqual(parseLayout(null), defaults)
  assert.deepEqual(parseLayout('not json'), defaults)
  assert.deepEqual(parseLayout('null'), defaults)
  assert.deepEqual(parseLayout('[]'), defaults)
})

test('reads both fields back from a stored layout', () => {
  assert.deepEqual(parseLayout(JSON.stringify({ sidebar: 420, split: 64 })), { sidebar: 420, split: 64 })
})

test('uses the default for each missing or unusable field', () => {
  assert.deepEqual(parseLayout(JSON.stringify({ sidebar: 420 })), { sidebar: 420, split: SPLIT_DEFAULT })
  assert.deepEqual(parseLayout(JSON.stringify({ split: 64 })), { sidebar: SIDEBAR_DEFAULT, split: 64 })
  assert.deepEqual(parseLayout(JSON.stringify({ sidebar: '420', split: 64 })), {
    sidebar: SIDEBAR_DEFAULT,
    split: 64,
  })
  assert.deepEqual(parseLayout(JSON.stringify({ sidebar: 420, split: Number.NaN })), {
    sidebar: 420,
    split: SPLIT_DEFAULT,
  })
  assert.deepEqual(parseLayout('{"sidebar":1e999,"split":50}'), defaults)
})

test('clamps stored values into range', () => {
  assert.deepEqual(parseLayout(JSON.stringify({ sidebar: 120, split: 10 })), {
    sidebar: SIDEBAR_MIN,
    split: SPLIT_MIN,
  })
  assert.deepEqual(parseLayout(JSON.stringify({ sidebar: 500, split: 95 })), {
    sidebar: 500,
    split: SPLIT_MAX,
  })
})

test('leaves a very wide sidebar alone, because the ceiling depends on the viewport', () => {
  assert.equal(parseLayout('{"sidebar":99999,"split":50}').sidebar, 99999)
})

test('reads the stored layout and starts from the default when nothing is stored', () => {
  const storage = memoryStorage()
  assert.deepEqual(readLayout(storage), defaults)

  storage.setItem(LAYOUT_KEY, JSON.stringify({ sidebar: 420, split: 64 }))
  assert.deepEqual(readLayout(storage), { sidebar: 420, split: 64 })
})

test('writes the layout so that the next visit reads it back', () => {
  const storage = memoryStorage()
  writeLayout(storage, { sidebar: 420, split: 64 })
  assert.deepEqual(readLayout(storage), { sidebar: 420, split: 64 })
})

test('falls back to the default layout when storage is blocked', () => {
  assert.deepEqual(readLayout(blockedStorage), defaults)
  assert.doesNotThrow(() => writeLayout(blockedStorage, { sidebar: 420, split: 64 }))
})

test('keeps the stylesheet breakpoint equal to MOBILE_MAX_WIDTH', () => {
  const source = readFileSync(new URL('../src/components/editor/EditorApp.vue', import.meta.url), 'utf8')
  assert.ok(source.includes(`@media (max-width: ${MOBILE_MAX_WIDTH}px)`))
})
