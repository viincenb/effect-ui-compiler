/**
 * Composables: reusable state + messages + effects, expanded at compile time.
 *
 *   // usePagination.use.tsx
 *   export const usePagination = composable((pageSize: number) => {
 *     let page = state(1)
 *     const ClickedNext = message(() => { page++ })
 *     function reset() { page = 1 }
 *     return { page, ClickedNext, reset, offset: (page - 1) * pageSize }
 *   })
 *
 *   // In a component
 *   const notes = usePagination(10)    // notes.page, notes.ClickedNext, notes.reset()
 *
 * Expansion splices the composable's declarations into the component with the
 * instance's name as a prefix (`notes_page`, `notes_ClickedNext`), substitutes
 * its parameters with the call's arguments, and rewrites `notes.member` to
 * the prefixed name. Members the composable doesn't return can't be reached.
 * The expansion is written on the call's own line, so the rest of the file
 * keeps its line numbers for diagnostics.
 */
import ts from "ts5"
import fs from "node:fs"
import path from "node:path"
import { SfcError } from "./errors.mjs"

const isFn = (e) => e && (ts.isArrowFunction(e) || ts.isFunctionExpression(e))
const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: true })

function boundNames(n) {
  if (ts.isIdentifier(n)) return [n.text]
  if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n))
    return n.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : boundNames(e.name)))
  return []
}
function isReference(node) {
  const p = node.parent
  if (!p) return true
  if (ts.isPropertyAccessExpression(p) && p.name === node) return false
  if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p)) && p.name === node)
    return false
  if (ts.isBindingElement(p) && p.propertyName === node) return false
  if (ts.isJsxAttribute(p) || ts.isImportSpecifier(p) || ts.isQualifiedName(p)) return false
  return true
}

/** A file's named imports: local name -> { name, module }, with relative modules made absolute. */
function importsOf(sf, file) {
  const out = new Map()
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue
    const spec = st.moduleSpecifier.text
    if (spec === "@effect/ui-sfc" || spec.endsWith(".use.tsx")) continue
    const module = spec.startsWith(".") ? path.resolve(path.dirname(file), spec) : spec
    const typeOnly = st.importClause.isTypeOnly
    if (st.importClause.name) out.set(st.importClause.name.text, { name: "default", module, typeOnly })
    const nb = st.importClause.namedBindings
    if (nb && ts.isNamedImports(nb))
      for (const el of nb.elements)
        out.set(el.name.text, { name: (el.propertyName ?? el.name).text, module, typeOnly: typeOnly || el.isTypeOnly })
  }
  return out
}

/** Finds `export const <name> = composable(fn)` in a file, already expanded itself. */
function loadComposable(file, exportName, depth) {
  if (depth > 8) throw new SfcError(`${file}: composables nest too deeply`)
  const text = expandComposables(file, fs.readFileSync(file, "utf8"), depth + 1)
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue
    for (const d of st.declarationList.declarations) {
      if (d.name.text !== exportName || !d.initializer || !ts.isCallExpression(d.initializer)) continue
      const fn = d.initializer.arguments[0]
      if (d.initializer.expression.getText(sf) !== "composable" || !isFn(fn) || !ts.isBlock(fn.body)) {
        throw new SfcError(`${file}: ${exportName} is \`composable((...) => { ... })\``)
      }
      const body = [...fn.body.statements]
      const ret = body.pop()
      if (!ret || !ts.isReturnStatement(ret) || !ret.expression || !ts.isObjectLiteralExpression(ret.expression)) {
        throw new SfcError(`${file}: a composable ends with \`return { ... }\`: the members it exposes`)
      }
      return { sf, params: [...fn.parameters], body, returned: ret.expression, file, imports: importsOf(sf, file) }
    }
  }
  throw new SfcError(`${file}: no composable named ${exportName}`)
}

/** Renames declared names to `prefix_name` and parameters to the call's arguments. */
function renamer(def, prefix, args, callerSf) {
  const map = new Map()
  for (const st of def.body) {
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations)
        for (const n of boundNames(d.name)) map.set(n, ts.factory.createIdentifier(`${prefix}_${n}`))
    if (ts.isFunctionDeclaration(st) && st.name)
      map.set(st.name.text, ts.factory.createIdentifier(`${prefix}_${st.name.text}`))
  }
  def.params.forEach((p, i) => {
    const arg = args[i]
    if (!arg) throw new SfcError(`${def.file}: missing argument for ${p.name.getText(def.sf)}`)
    map.set(
      p.name.getText(def.sf),
      ts.factory.createParenthesizedExpression(ts.factory.createIdentifier(arg.getText(callerSf)))
    )
  })
  const transform = (node) => {
    const visit = (n, shadow) => {
      if (isFn(n)) {
        const inner = new Set(shadow)
        for (const p of n.parameters) for (const x of boundNames(p.name)) inner.add(x)
        return ts.visitEachChild(n, (c) => visit(c, inner), undefined)
      }
      if (ts.isShorthandPropertyAssignment(n) && map.has(n.name.text) && !shadow.has(n.name.text)) {
        return ts.factory.createPropertyAssignment(n.name.text, map.get(n.name.text))
      }
      if (ts.isIdentifier(n) && map.has(n.text) && !shadow.has(n.text) && isReference(n)) return map.get(n.text)
      return ts.visitEachChild(n, (c) => visit(c, shadow), undefined)
    }
    return visit(node, new Set())
  }
  return { map, transform }
}

/** Expands every `const x = useY(...)` of a file whose `useY` is an imported composable. */
export function expandComposables(fileName, text, depth = 0) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const imported = new Map() // local name -> [file, export name]
  for (const st of sf.statements) {
    if (
      !ts.isImportDeclaration(st) ||
      !st.importClause?.namedBindings ||
      !ts.isNamedImports(st.importClause.namedBindings)
    )
      continue
    const spec = st.moduleSpecifier.text
    if (!spec.startsWith(".") || !spec.endsWith(".use.tsx")) continue
    for (const el of st.importClause.namedBindings.elements) {
      imported.set(el.name.text, [path.resolve(path.dirname(fileName), spec), (el.propertyName ?? el.name).text])
    }
  }
  if (imported.size === 0) return text

  const edits = [] // [start, end, text]
  const hostImports = importsOf(sf, fileName)
  const added = new Map() // local name -> import line
  const carry = (def) => {
    for (const [local, imp] of def.imports) {
      const have = hostImports.get(local)
      if (have && have.module === imp.module && have.name === imp.name) continue
      if (have)
        throw new SfcError(
          `${fileName}: ${local} means something else here than in ${path.basename(def.file)}; rename one of them`
        )
      if (added.has(local)) continue
      const spec = imp.module.startsWith("/") ? "./" + path.relative(path.dirname(fileName), imp.module) : imp.module
      const binding =
        imp.name === "default" ? local : imp.name === local ? `{ ${local} }` : `{ ${imp.name} as ${local} }`
      added.set(local, `import ${imp.typeOnly ? "type " : ""}${binding} from ${JSON.stringify(spec)}`)
    }
  }
  const instances = new Map() // instance name -> member -> replacement text
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1

  const visit = (node) => {
    if (ts.isVariableStatement(node) && node.declarationList.declarations.length === 1) {
      const d = node.declarationList.declarations[0]
      const init = d.initializer
      if (init && ts.isCallExpression(init) && ts.isIdentifier(init.expression) && imported.has(init.expression.text)) {
        if (!ts.isIdentifier(d.name))
          throw new SfcError(
            `${fileName}:${lineOf(d)}: name the instance: \`const pager = ${init.expression.text}(...)\``
          )
        const prefix = d.name.text
        const [file, exportName] = imported.get(init.expression.text)
        const def = loadComposable(file, exportName, depth)
        carry(def)
        const { map, transform } = renamer(def, prefix, [...init.arguments], sf)
        const out = def.body.map((st) => printer.printNode(ts.EmitHint.Unspecified, transform(st), def.sf))
        // what the instance exposes
        const members = new Map()
        for (const p of def.returned.properties) {
          if (ts.isShorthandPropertyAssignment(p)) {
            if (!map.has(p.name.text)) throw new SfcError(`${file}: returns ${p.name.text}, which it doesn't declare`)
            members.set(p.name.text, `${prefix}_${p.name.text}`)
          } else if (ts.isPropertyAssignment(p)) {
            // a computed member becomes a derived value of the component
            const n = `${prefix}_${p.name.getText(def.sf)}`
            out.push(`const ${n} = ${printer.printNode(ts.EmitHint.Expression, transform(p.initializer), def.sf)};`)
            members.set(p.name.getText(def.sf), n)
          } else throw new SfcError(`${file}: a composable returns plain members`)
        }
        instances.set(prefix, { members, use: exportName })
        // one line, so the caller keeps its line numbers
        edits.push([node.getStart(sf), node.getEnd(), out.join(" ").replace(/\n\s*/g, " ")])
        return
      }
    }
    // instance.member -> prefixed name
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      instances.has(node.expression.text)
    ) {
      const inst = instances.get(node.expression.text)
      const m = node.name.text
      if (!inst.members.has(m)) throw new SfcError(`${fileName}:${lineOf(node)}: ${inst.use} doesn't expose ${m}`)
      // its state is its own: the host changes it through its messages and actions
      const p = node.parent
      const assigned =
        (ts.isBinaryExpression(p) &&
          p.left === node &&
          p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
          p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
        ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
          (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken))
      if (assigned)
        throw new SfcError(
          `${fileName}:${lineOf(node)}: ${node.expression.text}.${m} belongs to ${inst.use}: change it through one of its messages or actions`
        )
      edits.push([node.getStart(sf), node.getEnd(), inst.members.get(m)])
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  let result = text
  for (const [s, e, t] of edits.sort((a, b) => b[0] - a[0])) result = result.slice(0, s) + t + result.slice(e)
  // imports are hoisted: appended at the end, they don't move any line
  if (added.size) result += "\n" + [...added.values()].join("\n") + "\n"
  return result
}
