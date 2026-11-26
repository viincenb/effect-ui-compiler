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
import fs from "node:fs"
import path from "node:path"
import {
  bindingText,
  boundNames,
  childEntries,
  emit,
  isFn,
  isFnLike,
  type Node,
  parse,
  type Parsed,
  raw
} from "./codegen.ts"
import { SfcError } from "./errors.ts"

interface Import {
  readonly name: string
  readonly module: string
  readonly typeOnly: boolean
}

/** A file's named and default imports: local name -> import, with relative modules made absolute. */
function importsOf(program: Node, file: string): Map<string, Import> {
  const out = new Map<string, Import>()
  for (const st of program.body) {
    if (st.type !== "ImportDeclaration") continue
    const spec: string = st.source.value
    if (spec === "@effect/ui-sfc" || spec.endsWith(".use.tsx")) continue
    const module = spec.startsWith(".") ? path.resolve(path.dirname(file), spec) : spec
    const typeOnly = st.importKind === "type"
    for (const s of st.specifiers) {
      if (s.type === "ImportDefaultSpecifier") out.set(s.local.name, { name: "default", module, typeOnly })
      else if (s.type === "ImportSpecifier")
        out.set(s.local.name, {
          name: s.imported.type === "Identifier" ? s.imported.name : s.imported.value,
          module,
          typeOnly: typeOnly || s.importKind === "type"
        })
    }
  }
  return out
}

interface Composable {
  readonly p: Parsed
  readonly params: ReadonlyArray<Node>
  readonly body: ReadonlyArray<Node>
  readonly returned: Node
  readonly file: string
  readonly imports: Map<string, Import>
}

const declarations = (st: Node): ReadonlyArray<Node> =>
  st.type === "VariableDeclaration"
    ? st.declarations
    : st.type === "ExportNamedDeclaration" && st.declaration?.type === "VariableDeclaration"
      ? st.declaration.declarations
      : []

/** Finds `export const <name> = composable(fn)` in a file, already expanded itself. */
function loadComposable(file: string, exportName: string, depth: number): Composable {
  if (depth > 8) throw new SfcError(`${file}: composables nest too deeply`)
  const text = expandComposables(file, fs.readFileSync(file, "utf8"), depth + 1)
  const p = parse(file, text)
  for (const st of p.program.body) {
    for (const d of declarations(st)) {
      if (d.id.type !== "Identifier" || d.id.name !== exportName || d.init?.type !== "CallExpression") continue
      const fn = d.init.arguments[0]
      if (raw(p, d.init.callee) !== "composable" || !isFn(fn) || fn.body.type !== "BlockStatement") {
        throw new SfcError(`${file}: ${exportName} is \`composable((...) => { ... })\``)
      }
      const body = [...fn.body.body]
      const ret = body.pop()
      if (!ret || ret.type !== "ReturnStatement" || ret.argument?.type !== "ObjectExpression") {
        throw new SfcError(`${file}: a composable ends with \`return { ... }\`: the members it exposes`)
      }
      return { p, params: fn.params, body, returned: ret.argument, file, imports: importsOf(p.program, file) }
    }
  }
  throw new SfcError(`${file}: no composable named ${exportName}`)
}

/** Whether an identifier is a name the renamer may replace (not a property name or label). */
function renamable(n: Node): boolean {
  const parent = n.parent
  const key = n.parentKey
  if (!parent) return true
  if (parent.type === "MemberExpression" && key === "property" && !parent.computed) return false
  if (
    (parent.type === "Property" ||
      parent.type === "MethodDefinition" ||
      parent.type === "PropertyDefinition" ||
      parent.type === "TSPropertySignature") &&
    key === "key" &&
    !parent.computed
  )
    return false
  if (parent.type === "ImportSpecifier" || parent.type === "TSQualifiedName") return false
  if (
    (parent.type === "LabeledStatement" || parent.type === "BreakStatement" || parent.type === "ContinueStatement") &&
    key === "label"
  )
    return false
  return true
}

/** Renames declared names to `prefix_name` and parameters to the call's arguments. */
function renamer(def: Composable, prefix: string, args: ReadonlyArray<Node>, caller: Parsed) {
  const map = new Map<string, string>()
  for (const st of def.body) {
    for (const d of declarations(st)) for (const n of boundNames(d.id)) map.set(n, `${prefix}_${n}`)
    if (st.type === "FunctionDeclaration" && st.id) map.set(st.id.name, `${prefix}_${st.id.name}`)
  }
  def.params.forEach((p, i) => {
    const arg = args[i]
    if (!arg) throw new SfcError(`${def.file}: missing argument for ${bindingText(def.p, p)}`)
    map.set(bindingText(def.p, p), `(${raw(caller, arg)})`)
  })
  const opts = { semis: true, dropComments: true }
  const transform = (node: Node): string => {
    const visit = (n: Node, shadow: ReadonlySet<string>): string => {
      if (isFnLike(n)) {
        const inner = new Set(shadow)
        for (const p of n.params) for (const x of boundNames(p)) inner.add(x)
        return emit(def.p, n, (c) => visit(c, inner), opts)
      }
      if (
        n.type === "Property" &&
        n.shorthand &&
        n.key.type === "Identifier" &&
        map.has(n.key.name) &&
        !shadow.has(n.key.name)
      ) {
        return `${n.key.name}: ${map.get(n.key.name)}`
      }
      if ((n.type === "Identifier" || n.type === "JSXIdentifier") && map.has(n.name) && !shadow.has(n.name)) {
        if (n.type === "Identifier" ? renamable(n) : n.parentKey === "name" || n.parentKey === "object") {
          // keep a parameter's or a variable's own type annotation
          return map.get(n.name)! + (n.typeAnnotation ? raw(def.p, n.typeAnnotation) : "")
        }
      }
      return emit(def.p, n, (c) => visit(c, shadow), opts)
    }
    return visit(node, new Set())
  }
  return { map, transform }
}

/** Expands every `const x = useY(...)` of a file whose `useY` is an imported composable. */
export function expandComposables(fileName: string, text: string, depth = 0): string {
  const sf = parse(fileName, text)
  const imported = new Map<string, [string, string]>() // local name -> [file, export name]
  for (const st of sf.program.body) {
    if (st.type !== "ImportDeclaration") continue
    const spec: string = st.source.value
    if (!spec.startsWith(".") || !spec.endsWith(".use.tsx")) continue
    for (const s of st.specifiers) {
      if (s.type !== "ImportSpecifier") continue
      imported.set(s.local.name, [
        path.resolve(path.dirname(fileName), spec),
        s.imported.type === "Identifier" ? s.imported.name : s.imported.value
      ])
    }
  }
  if (imported.size === 0) return text

  const edits: Array<[number, number, string]> = []
  const hostImports = importsOf(sf.program, fileName)
  const added = new Map<string, string>() // local name -> import line
  const carry = (def: Composable) => {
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
  const instances = new Map<string, { members: Map<string, string>; use: string }>()

  const visit = (node: Node): void => {
    if (node.type === "VariableDeclaration" && node.declarations.length === 1) {
      const d = node.declarations[0]
      const init = d.init
      if (init?.type === "CallExpression" && init.callee.type === "Identifier" && imported.has(init.callee.name)) {
        if (d.id.type !== "Identifier")
          throw new SfcError(
            `${fileName}:${sf.lineOf(d.start)}: name the instance: \`const pager = ${init.callee.name}(...)\``
          )
        const prefix: string = d.id.name
        const [file, exportName] = imported.get(init.callee.name)!
        const def = loadComposable(file, exportName, depth)
        carry(def)
        const { map, transform } = renamer(def, prefix, init.arguments, sf)
        const out = def.body.map((st) => {
          const t = transform(st)
          return st.type === "FunctionDeclaration" || /;\s*$/.test(t) ? t : t + ";"
        })
        // what the instance exposes
        const members = new Map<string, string>()
        for (const p of def.returned.properties) {
          if (p.type === "Property" && p.shorthand) {
            if (!map.has(p.key.name)) throw new SfcError(`${file}: returns ${p.key.name}, which it doesn't declare`)
            members.set(p.key.name, `${prefix}_${p.key.name}`)
          } else if (p.type === "Property" && !p.method && p.kind === "init") {
            // a computed member becomes a derived value of the component
            const name = raw(def.p, p.key)
            const n = `${prefix}_${name}`
            out.push(`const ${n} = ${transform(p.value)};`)
            members.set(name, n)
          } else throw new SfcError(`${file}: a composable returns plain members`)
        }
        instances.set(prefix, { members, use: exportName })
        // one line, so the caller keeps its line numbers
        edits.push([node.start, node.end, out.join(" ").replace(/\n\s*/g, " ")])
        return
      }
    }
    // instance.member -> prefixed name
    if (
      node.type === "MemberExpression" &&
      !node.computed &&
      node.object.type === "Identifier" &&
      instances.has(node.object.name)
    ) {
      const inst = instances.get(node.object.name)!
      const m: string = node.property.name
      if (!inst.members.has(m))
        throw new SfcError(`${fileName}:${sf.lineOf(node.start)}: ${inst.use} doesn't expose ${m}`)
      // its state is its own: the host changes it through its messages and actions
      const p = node.parent
      const assigned = (p.type === "AssignmentExpression" && node.parentKey === "left") || p.type === "UpdateExpression"
      if (assigned)
        throw new SfcError(
          `${fileName}:${sf.lineOf(node.start)}: ${node.object.name}.${m} belongs to ${inst.use}: change it through one of its messages or actions`
        )
      edits.push([node.start, node.end, inst.members.get(m)!])
      return
    }
    for (const [, c] of childEntries(node)) visit(c)
  }
  visit(sf.program)
  let result = text
  for (const [s, e, t] of edits.sort((a, b) => b[0] - a[0])) result = result.slice(0, s) + t + result.slice(e)
  // imports are hoisted: appended at the end, they don't move any line
  if (added.size) result += "\n" + [...added.values()].join("\n") + "\n"
  return result
}
