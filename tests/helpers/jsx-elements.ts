// Finds JSX elements in source files by tag name, for the tests that must know every place a
// component is used.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as ts from 'typescript'
import { sourceFiles } from './source-files'

export interface JsxElementUse {
  /**
  `file:line`, the file relative to the searched directory
  */
  location: string
  /**
  The source text of each attribute's value by name; a bare attribute has none, a spread is left out
  */
  attributes: ReadonlyMap<string, string>
}

function attributesOf(
  element: ts.JsxOpeningLikeElement,
  source: ts.SourceFile
): Map<string, string> {
  const attributes = element.attributes.properties.filter((property) => ts.isJsxAttribute(property))
  return new Map(
    attributes.map(({ name, initializer }) => [
      name.getText(source),
      initializer?.getText(source) ?? ''
    ])
  )
}

/**
Every element `<name …>` in the `.tsx` files below `directory`
*/
export function jsxElements(directory: string, name: string): JsxElementUse[] {
  return sourceFiles(directory, /\.tsx$/).flatMap((file) => {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
    const uses: JsxElementUse[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningLikeElement(node) && node.tagName.getText(source) === name) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
        uses.push({
          location: `${path.relative(directory, file).replaceAll('\\', '/')}:${String(line + 1)}`,
          attributes: attributesOf(node, source)
        })
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    return uses
  })
}
