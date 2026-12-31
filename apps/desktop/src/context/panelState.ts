import type { Tab } from '../types'

const fields = ['id', 'projectId', 'articleId', 'fileName', 'filePath', 'isModified', 'suggestionMode'] as const
type PanelTab = Pick<Tab, typeof fields[number]>

// Never retain a previous document body in the navigation context.
export function panelTabs(tabs: Tab[], previous?: PanelTab[]): PanelTab[] {
  if (previous?.length === tabs.length && tabs.every((tab, index) =>
    fields.every(key => tab[key] === previous[index][key]))) return previous
  return tabs.map(({ id, projectId, articleId, fileName, filePath, isModified, suggestionMode }) =>
    ({ id, projectId, articleId, fileName, filePath, isModified, suggestionMode }))
}
