import type { Locator } from '@playwright/test'

// The code editor owns its selection/draft. Select through its keyboard handler, not DOM fill().
export async function replaceCode(editor: Locator, text: string) {
  await editor.click()
  await editor.press('ControlOrMeta+a')
  await editor.page().keyboard.insertText(text)
}
