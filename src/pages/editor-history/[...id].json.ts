import type { APIRoute, GetStaticPaths } from 'astro'
import type { DocVersion } from '~/shared/editor-history'
import { loadEditorFiles } from '~/shared/editor-files'
import { loadDocHistories } from '~/shared/editor-history-git'

export const getStaticPaths: GetStaticPaths = async () => {
  const files = loadEditorFiles()
  const histories = await loadDocHistories(files.map((file) => file.sourcePath))
  return files.map((file) => ({
    params: { id: file.id },
    props: { versions: histories.get(file.sourcePath) ?? [] },
  }))
}

export const GET: APIRoute<{ versions: DocVersion[] }> = ({ props }) =>
  new Response(JSON.stringify(props.versions), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
