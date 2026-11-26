/**
 * Prototype compiler: Effect UI single-file components (.ui.tsx) -> builder TS.
 *
 * The source is syntactically TSX; its meaning is compiled. `state` variables
 * become the Model, `message` bodies become pure `update` handlers (each
 * control-flow path returns its own typed step), the returned JSX becomes a
 * builder view, and `parts({...})` makes a headless component. The output is
 * ordinary Effect UI code, so the framework's type checks apply unchanged.
 *
 * oxc-parser parses (TS-ESTree); the output is source text regenerated from
 * slices of the input, with a source map. Every generated expression starts at
 * a mapped position, so diagnostics on the output are reported at the source
 * line (see check.ts).
 */
import fs from "node:fs"
import path from "node:path"
import {
  bindingText,
  boundNames,
  callName,
  type Compiled,
  emit,
  finish,
  isFn,
  isFnLike,
  mark as M,
  mentions,
  type Node,
  parse,
  raw,
  unmarked,
  walk
} from "./codegen.ts"
import { expandComposables } from "./composables.ts"
import { SfcError } from "./errors.ts"

export { SfcError }
export type { Compiled }

const MACROS = "@effect/ui-sfc"
const EFFECTS = new Set(["run", "emit", "send"])
// Builder methods an intrinsic tag's attribute maps to. An array literal
// value spreads into the method's arguments: popover={["auto", open]}.
const METHODS = new Set([
  "id",
  "value",
  "checked",
  "selected",
  "disabled",
  "open",
  "modal",
  "popover",
  "key",
  "ref",
  "onMount",
  "draggable",
  "dropTarget"
])
// Methods only some tags have; on any other tag the name is a plain attribute.
const ONLY: Record<string, ReadonlyArray<string>> = {
  value: ["input", "textarea", "select"],
  checked: ["input"],
  selected: ["option"],
  open: ["details", "dialog"],
  modal: ["dialog"]
}
// Where a name is read: decides what it compiles to.
type Where = "view" | "parts" | "update" | "sub" | "init" | "command" | "share"
interface Ctx {
  readonly where: Where
  readonly helper?: string | undefined
}
// A value and the source expression it came from (none for an implicit `true`).
interface Val {
  readonly text: string
  readonly node?: Node
}
interface Path {
  effects: Array<{ kind: string; args: Array<string>; src: Node }>
  written: Set<string>
  shadow: Set<string>
}
interface Caught {
  readonly kind: "all" | "tag"
  readonly tag?: string
  readonly fn?: Node
  readonly params?: ReadonlyArray<Node>
  readonly body?: Node
}
interface Query {
  readonly name: string
  readonly query: Node
  readonly args: Node | undefined
  readonly options?: Node
  readonly mode?: "suspend" | "result" | "caught" | undefined
  readonly caught?: Caught | undefined
  readonly node?: Node
}

/** Compiles one `.ui.tsx` source (composables already expanded) to TypeScript and a source map. */
export function compile(fileName: string, text: string): Compiled {
  const sf = parse(fileName, text)
  const lineOf = (n: Node) => sf.lineOf(n.start)
  const fail = (node: Node, msg: string): never => {
    throw new SfcError(`${fileName}:${node && typeof node.start === "number" ? lineOf(node) : "?"}: ${msg}`)
  }
  const R = (n: Node) => raw(sf, n)
  const paren = (v: Val) =>
    !v.node || ["Identifier", "MemberExpression", "CallExpression", "ThisExpression"].includes(v.node.type)
      ? v.text
      : `(${v.text})`
  // an object literal as an arrow's body needs parentheses
  const body = (t: string) => (unmarked(t).trimStart().startsWith("{") ? `(${t})` : t)

  // ---------------------------------------------------------------------------
  // 1. imports and the component call
  // ---------------------------------------------------------------------------
  const imports: Array<string> = []
  let componentCall: Node
  for (const st of sf.program.body) {
    if (st.type === "ImportDeclaration") {
      if (st.source.value === MACROS || st.source.value.endsWith(".use.tsx")) continue
      imports.push(R(st).replace(/\.ui\.tsx(["'])/, ".ui.ts$1"))
    } else if (st.type === "ExportDefaultDeclaration" && callName(st.declaration) === "component") {
      componentCall = st.declaration
    } else imports.push(R(st)) // other module code passes through
  }
  if (!componentCall) throw new SfcError(`${fileName}: expected \`export default component("Name", () => ...)\``)
  const [nameArg, setup] = componentCall.arguments
  if (!nameArg || nameArg.type !== "Literal" || typeof nameArg.value !== "string")
    fail(componentCall, "component's first argument is its name, a string literal")
  if (!isFn(setup)) fail(componentCall, "component's second argument is an arrow function")
  const name: string = nameArg.value
  const generator = !!setup.generator
  const importMap = new Map<string, { spec: string; imported: string }>() // local name -> import
  for (const st of sf.program.body) {
    if (st.type !== "ImportDeclaration") continue
    const spec: string = st.source.value
    for (const s of st.specifiers) {
      if (s.type === "ImportDefaultSpecifier") importMap.set(s.local.name, { spec, imported: "default" })
      else if (s.type === "ImportSpecifier")
        importMap.set(s.local.name, { spec, imported: s.imported.name ?? s.imported.value })
    }
  }

  // ---------------------------------------------------------------------------
  // 2. collect declarations
  // ---------------------------------------------------------------------------
  const props: Array<{ name: string; schema: Node }> = []
  const states: Array<{ name: string; schema: string; init: Node; node: Node }> = []
  const events: Array<{ name: string; fields: Node }> = []
  const messages: Array<{ name: string; fields: Node; fn: Node; node: Node }> = []
  const commands: Array<{ name: string; options: Node; fn: Node; node: Node }> = []
  const services: Array<{ name: string; key: Node; options: Node; impl: Node; node: Node }> = []
  const slotNames: Array<string> = []
  const propAlias = new Map<string, string>()
  const reads: Array<{ name: string; owner: Node }> = []
  const queries: Array<Query> = []
  const subs: Array<Node> = []
  const provides: Array<Node> = []
  const derived: Array<Node> = []
  const helpers = new Map<string, Node>()
  const heads: Array<Node> = []
  let shares: { value: Node; receives: Array<string>; node: Node } | undefined
  let viewExpr: Node
  let partsExpr: Node
  const nameOf = (d: Node) => bindingText(sf, d.id)

  const statements: Array<Node> =
    setup.body.type === "BlockStatement" ? setup.body.body : [{ type: "ReturnStatement", argument: setup.body }]
  for (const st of statements) {
    if (st.type === "ReturnStatement") {
      if (st.argument && callName(st.argument) === "parts") partsExpr = st.argument.arguments[0]
      else viewExpr = st.argument
      continue
    }
    if (st.type === "FunctionDeclaration") {
      helpers.set(st.id.name, st)
      continue
    }
    if (st.type === "ExpressionStatement") {
      const c = callName(st.expression)
      const args = st.expression.arguments
      if (c === "subscribe") subs.push(fnBody(args[0], st, "subscribe"))
      else if (c === "head") heads.push(fnBody(args[0], st, "head"))
      else if (c === "provide") provides.push(...args)
      else if (c === "share") {
        const [value, opts] = args
        const rec =
          opts?.type === "ObjectExpression"
            ? opts.properties.find((p: Node) => p.type === "Property" && (p.key.name ?? p.key.value) === "receives")
            : undefined
        shares = { value, receives: rec ? rec.value.elements.map((e: Node) => e.name ?? e.value) : [], node: st }
      } else fail(st, "only subscribe, head, provide and share may stand alone in a component")
      continue
    }
    if (st.type !== "VariableDeclaration") fail(st, "unsupported statement in a component")
    const isLet = st.kind === "let"
    for (const d of st.declarations) {
      let init = d.init
      // yield* in a function* component: props and state as before, the rest by what is yielded
      if (init?.type === "YieldExpression") {
        if (!init.delegate || !generator) fail(d, "use `yield*`, in a `function*` component")
        const y = init.argument
        if (callName(y) === "props" || callName(y) === "state") init = y
        else {
          yieldDecl(d, y)
          continue
        }
      }
      const c = init && callName(init)
      const a: Array<Node> = init?.arguments ?? []
      if (c === "props") {
        if (d.id.type !== "ObjectPattern") fail(d, "destructure props: `const { a, b } = props({ ... })`")
        for (const p of a[0].properties) props.push({ name: p.key.name ?? p.key.value, schema: p.value })
        // const { route: initial } = props(...) reads the `route` prop as `initial`
        for (const e of d.id.properties) propAlias.set(bindingText(sf, e.value), e.key.name ?? e.key.value)
      } else if (c === "slots") {
        if (d.id.type !== "ObjectPattern") fail(d, "destructure slots: `const { summary, body } = slots()`")
        for (const e of d.id.properties) slotNames.push(bindingText(sf, e.value))
      } else if (c === "state") {
        if (!isLet) fail(d, "state is declared with `let`, since messages assign it")
        states.push({ name: nameOf(d), schema: a[1] ? R(a[0]) : inferSchema(a[0], d), init: a[1] ?? a[0], node: d })
      } else if (c === "event") events.push({ name: nameOf(d), fields: a[0] })
      else if (c === "message")
        messages.push({ name: nameOf(d), fields: a[1] ? a[0] : undefined, fn: a[1] ?? a[0], node: d })
      else if (c === "command")
        commands.push({ name: nameOf(d), options: a[1] ? a[0] : undefined, fn: a[1] ?? a[0], node: d })
      else if (c === "commandService") services.push({ name: nameOf(d), key: a[0], options: a[1], impl: a[2], node: d })
      else if (c === "reads") reads.push({ name: nameOf(d), owner: a[0] })
      else if (c === "query") queries.push({ name: nameOf(d), query: a[0], args: a[1], options: a[2] })
      else {
        if (isLet) fail(d, "a plain `let` in a component is lost between renders: use state(...)")
        derived.push(d)
      }
    }
  }
  // What a yielded name is, decided at compile time by following its import to its declaration.
  // (The production tool asks the type checker; this prototype reads the declaration.)
  function resolveKind(n: string): string {
    const local = findDecl(sf.program, n)
    if (local) return kindOfDecl(local, sf.text)
    const imp = importMap.get(n)
    if (!imp || !imp.spec.startsWith(".")) return "unknown"
    const file = path.resolve(path.dirname(fileName), imp.spec)
    if (!fs.existsSync(file)) return "unknown"
    const text = fs.readFileSync(file, "utf8")
    if (file.endsWith(".ui.tsx")) return /\bshare\s*\(/.test(text) ? "provider" : "component"
    const other = parse(file, text)
    const decl = findDecl(other.program, imp.imported)
    return decl ? kindOfDecl(decl, text) : "unknown"
  }
  function findDecl(program: Node, n: string): Node {
    for (const s of program.body) {
      const st = s.type === "ExportNamedDeclaration" && s.declaration ? s.declaration : s
      if (st.type === "ClassDeclaration" && st.id?.name === n) return st
      if (st.type === "VariableDeclaration")
        for (const d of st.declarations) if (d.id.type === "Identifier" && d.id.name === n) return d
    }
    return undefined
  }
  function kindOfDecl(decl: Node, text: string): string {
    if (decl.type === "ClassDeclaration") {
      const heritage = decl.superClass ? text.slice(decl.superClass.start, decl.superClass.end) : ""
      if (/Query\.(Service|InfiniteService)\b/.test(heritage)) return "query"
      if (/Command\.Service\b/.test(heritage)) return "command"
      if (/Feature\.Service\b/.test(heritage)) return "feature"
      if (/Context\.(Service|Tag|Reference)\b|Effect\.Service\b/.test(heritage)) return "service"
      return "unknown"
    }
    const t = decl.init ? text.slice(decl.init.start, decl.init.end) : ""
    if (/Html\.component\(/.test(t)) return /\bshares\s*:/.test(t) ? "provider" : "component"
    return "unknown"
  }
  function queryCall(e: Node): { query: Node; args: Node; mode: "suspend" | "result" } | undefined {
    if (e?.type !== "CallExpression") return undefined
    if (e.callee.type === "Identifier" && resolveKind(e.callee.name) === "query")
      return { query: e.callee, args: e.arguments[0], mode: "suspend" }
    if (
      e.callee.type === "MemberExpression" &&
      !e.callee.computed &&
      e.callee.property.name === "result" &&
      e.callee.object.type === "Identifier" &&
      resolveKind(e.callee.object.name) === "query"
    ) {
      return { query: e.callee.object, args: e.arguments[0], mode: "result" }
    }
    return undefined
  }
  function yieldDecl(d: Node, y: Node) {
    const add = (n: string, q: ReturnType<typeof queryCall> & {}, caught: Caught | undefined, node: Node) =>
      queries.push({ name: n, query: q.query, args: q.args, mode: caught ? "caught" : q.mode, caught, node })
    // const [a, b] = yield* Effect.all([QueryA(...), QueryB(...)]): fetched in parallel
    if (y.type === "CallExpression" && R(y.callee) === "Effect.all" && y.arguments[0]?.type === "ArrayExpression") {
      if (d.id.type !== "ArrayPattern") fail(d, "destructure Effect.all: `const [a, b] = yield* Effect.all([...])`")
      y.arguments[0].elements.forEach((el: Node, i: number) => {
        const q = queryCall(el)
        const b = d.id.elements[i]
        if (!q || !b) return fail(el, "Effect.all in a render takes queries")
        add(bindingText(sf, b), q, undefined, el)
      })
      return
    }
    if (d.id.type !== "Identifier") fail(d, "name what you yield: `const note = yield* GetNote({ id })`")
    // context: yield* SomeProvider
    if (y.type === "Identifier") {
      const kind = resolveKind(y.name)
      if (kind === "provider") return void reads.push({ name: d.id.name, owner: y })
      if (kind === "service" || kind === "command")
        fail(
          d,
          `${y.name} is a service: a render only reads. Use services in a Command or a Layer, and run the Command from a message`
        )
      fail(d, `can't tell what ${y.name} is: yield* takes a Provider, a query, props(...) or state(...)`)
    }
    // data handled here: yield* Q(args).pipe(Effect.orElseSucceed(...) | Effect.catchTag(tag, ...))
    if (y.type === "CallExpression" && y.callee.type === "MemberExpression" && y.callee.property.name === "pipe") {
      const q = queryCall(y.callee.object)
      const comb = y.arguments[0]
      if (q && q.mode === "suspend" && comb?.type === "CallExpression") {
        const fnName = R(comb.callee)
        if (fnName === "Effect.orElseSucceed" && isFn(comb.arguments[0]))
          return add(d.id.name, q, { kind: "all", fn: comb.arguments[0] }, d)
        const [tag, fn] = comb.arguments
        if (fnName === "Effect.catchTag" && tag?.type === "Literal" && typeof tag.value === "string" && isFn(fn)) {
          const b = fn.body
          if (b.type !== "CallExpression" || R(b.callee) !== "Effect.succeed")
            fail(comb, "in a render, catchTag's handler returns `Effect.succeed(value)`")
          return add(d.id.name, q, { kind: "tag", tag: tag.value, params: fn.params, body: b.arguments[0] }, d)
        }
      }
      fail(
        y,
        "in a render, a query's errors are handled with Effect.orElseSucceed or Effect.catchTag(tag, (e) => Effect.succeed(value))"
      )
    }
    const q = queryCall(y)
    if (q) return add(d.id.name, q, undefined, d)
    fail(d, "yield* in a render takes a Provider, a query, props(...) or state(...)")
  }
  function mentionsYield(node: Node) {
    let hit = false
    walk(node, (n) => void (n.type === "YieldExpression" && (hit = true)), true)
    return hit
  }
  function fnBody(fn: Node, st: Node, what: string): Node {
    if (!isFn(fn) || fn.body.type === "BlockStatement") fail(st, `${what} takes \`() => expression\``)
    return fn.body
  }
  function inferSchema(lit: Node, d: Node): string {
    if (
      (lit.type === "Literal" && typeof lit.value === "number") ||
      (lit.type === "UnaryExpression" && lit.argument.type === "Literal" && typeof lit.argument.value === "number")
    )
      return "__Schema.Number"
    if (
      (lit.type === "Literal" && typeof lit.value === "string") ||
      (lit.type === "TemplateLiteral" && lit.expressions.length === 0)
    )
      return "__Schema.String"
    if (lit.type === "Literal" && typeof lit.value === "boolean") return "__Schema.Boolean"
    return fail(d, "can't infer a Schema from this initial value: write state(Schema, initial)")
  }

  const viewFns = new Set(
    derived.filter((d) => d.id.type === "Identifier" && /^[A-Z]/.test(d.id.name) && isFn(d.init)).map((d) => d.id.name)
  )
  const S = {
    state: new Set(states.map((s) => s.name)),
    prop: new Set(propAlias.keys()),
    msg: new Set(messages.map((m) => m.name)),
    event: new Set(events.map((e) => e.name)),
    command: new Set(commands.map((c) => c.name)),
    read: new Set(reads.map((r) => r.name)),
    // AsyncResult names: query(...) macros and yield* Q.result(...)
    query: new Set(queries.filter((q) => q.mode === undefined || q.mode === "result").map((q) => q.name)),
    // value names: yield* Q(...) suspends until they're ready
    yq: new Map(queries.filter((q) => q.mode === "suspend" || q.mode === "caught").map((q) => [q.name, q])),
    slot: new Set(slotNames)
  }

  // A suspended query's value and readiness, read from a results record such as `h.queries`.
  function valueText(q: Query, rec: string) {
    const r = `${rec}.${q.name}`
    if (q.mode === "suspend") return `__sfc.valueOf(${r})`
    const c = q.caught!
    if (c.kind === "all") return `(__AsyncResult.isSuccess(${r}) ? ${r}.value : (${rewrite(c.fn, { where: "sub" })})())`
    const fn = `(${c.params!.map(R).join(", ")}) => ${body(rewrite(c.body, { where: "sub" }))}`
    const arg = c.params!.length ? `__Option.getOrThrow(__sfc.failureOf(${r}))` : ""
    return `(__AsyncResult.isSuccess(${r}) ? ${r}.value : (${fn})(${arg}))`
  }
  function readyText(q: Query, rec: string) {
    return q.mode === "suspend"
      ? `__AsyncResult.isSuccess(${rec}.${q.name})`
      : `!__AsyncResult.isInitial(${rec}.${q.name})`
  }
  /** The suspended queries an expression reads, and the guard that they're ready. */
  function guardFor(node: Node, rec: string) {
    const used = [...S.yq.values()].filter((q) => mentions(node, new Set([q.name])))
    return used.length ? used.map((q) => readyText(q, rec)).join(" && ") : undefined
  }

  // ---------------------------------------------------------------------------
  // 3. the rewriter: names by context, JSX -> builders
  // ---------------------------------------------------------------------------
  const TYPE_KEYS = new Set(["typeAnnotation", "typeArguments", "typeParameters", "returnType", "superTypeArguments"])
  const PATTERN_KEYS: Record<string, ReadonlyArray<string>> = {
    VariableDeclarator: ["id"],
    ArrowFunctionExpression: ["params"],
    FunctionExpression: ["params"],
    FunctionDeclaration: ["params"],
    CatchClause: ["param"]
  }
  function rewrite(node: Node, ctx: Ctx, shadow: ReadonlySet<string> = new Set()): string {
    const refFor = (n: string, sh: ReadonlySet<string>): string | undefined => {
      if (sh.has(n)) return undefined
      const w = ctx.where
      if (S.state.has(n))
        return w === "view" || w === "parts" || w === "sub" || w === "share" ? `model.${n}` : undefined
      if (S.prop.has(n)) {
        const pn = propAlias.get(n)
        if (w === "view") return `h.props.${pn}`
        if (w === "parts") return `p.props.${pn}`
        if (w === "update" || w === "init") return `$.props.${pn}`
        if (w === "sub") return `props.${pn}`
      }
      if (S.read.has(n) && w === "view") return `h.reads.${n}`
      if (S.slot.has(n) && w === "view") return `h.slots.${n}`
      if (S.yq.has(n)) {
        if (w === "view") return undefined // a local, declared once the view's queries are ready
        if (w === "update") return valueText(S.yq.get(n)!, "$.queries")
        if (w === "sub") return valueText(S.yq.get(n)!, "queries")
      }
      if (S.query.has(n)) {
        if (w === "view") return `h.queries.${n}`
        if (w === "update") return `$.queries.${n}`
        if (w === "sub") return `queries.${n}`
      }
      if (S.event.has(n)) return `__Events.${n}`
      if (S.msg.has(n)) return `__Msg.${n}()`
      return undefined
    }
    // a type: only `Message` changes, to this component's message union
    const type = (n: Node): string =>
      n.type === "TSTypeReference" &&
      n.typeName.type === "Identifier" &&
      n.typeName.name === "Message" &&
      !n.typeArguments
        ? "typeof __Msg.Type"
        : emit(sf, n, type)
    // a binding: its names stay, its defaults and types are rewritten
    const pattern = (n: Node, sh: ReadonlySet<string>): string =>
      emit(sf, n, (c, key) => {
        if (TYPE_KEYS.has(key)) return type(c)
        if (
          (n.type === "AssignmentPattern" && key === "right") ||
          (n.type === "Property" && key === "key" && n.computed)
        )
          return visit(c, sh)
        return pattern(c, sh)
      })
    const children = (n: Node, sh: ReadonlySet<string>) =>
      emit(sf, n, (c, key) =>
        TYPE_KEYS.has(key) ? type(c) : PATTERN_KEYS[n.type]?.includes(key) ? pattern(c, sh) : visit(c, sh)
      )
    const visit = (n: Node, sh: ReadonlySet<string>): string => {
      if (n.synthetic) return synthetic(n, sh)
      if (isFnLike(n)) {
        const inner = new Set(sh)
        for (const p of n.params) for (const x of boundNames(p)) inner.add(x)
        return children(n, inner)
      }
      if (n.type === "JSXElement" || n.type === "JSXFragment") return lowerJsx(n, ctx, sh)
      if (n.type === "CallExpression" && n.callee.type === "Identifier" && !sh.has(n.callee.name)) {
        const c = n.callee.name
        const args = () => n.arguments.map((a: Node) => visit(a, sh)).join(", ")
        if (c === "isRunning" && (ctx.where === "view" || ctx.where === "parts"))
          return `${ctx.where === "parts" ? "p" : "h"}.isRunning(${args()})`
        if (c === "id" && ctx.where === "parts") return `p.id(${args()})`
        if (c === "part" && ctx.where === "parts") return lowerPart(n, sh)
        if (S.msg.has(c)) return M(n) + `__Msg.${c}(${args()})`
        if (S.event.has(c)) return M(n) + `__Events.${c}(${args()})`
      }
      if (n.type === "Property" && n.shorthand && n.parent?.type === "ObjectExpression") {
        const r = refFor(n.key.name, sh)
        return r ? `${n.key.name}: ${r}` : R(n)
      }
      if (n.type === "Identifier" && isReference(n)) {
        const r = refFor(n.name, sh)
        if (r) return M(n) + r
      }
      return children(n, sh)
    }
    // statements the compiler makes up (helper arguments, bodies of expression messages)
    const synthetic = (n: Node, sh: ReadonlySet<string>): string => {
      if (n.type === "ExpressionStatement") return `${visit(n.expression, sh)};`
      if (n.type === "VariableDeclaration")
        return `const ${n.declarations[0].idText} = ${n.declarations[0].init ? visit(n.declarations[0].init, sh) : "undefined"};`
      throw new Error(`no synthetic ${n.type}`)
    }
    return visit(node, shadow)
  }
  function isReference(n: Node): boolean {
    const p = n.parent
    const key = n.parentKey
    if (!p) return true
    if (p.type === "MemberExpression" && key === "property" && !p.computed) return false
    if (
      (p.type === "Property" || p.type === "MethodDefinition" || p.type === "PropertyDefinition") &&
      key === "key" &&
      !p.computed
    )
      return false
    if (
      (p.type === "FunctionDeclaration" || p.type === "FunctionExpression" || p.type === "ClassDeclaration") &&
      key === "id"
    )
      return false
    if (
      (p.type === "LabeledStatement" || p.type === "BreakStatement" || p.type === "ContinueStatement") &&
      key === "label"
    )
      return false
    if (p.type.startsWith("Import") || p.type.startsWith("Export")) return false
    return true
  }

  // ---------------------------------------------------------------------------
  // 4. JSX lowering
  // ---------------------------------------------------------------------------
  const attrName = (a: Node): string =>
    a.name.type === "JSXNamespacedName" ? `${a.name.namespace.name}:${a.name.name.name}` : a.name.name
  const attrValue = (a: Node, ctx: Ctx, shadow: ReadonlySet<string>): Val => {
    if (!a.value) return { text: "true" }
    if (a.value.type === "Literal") return { text: R(a.value), node: a.value }
    if (a.value.type === "JSXExpressionContainer")
      return { text: rewrite(a.value.expression, ctx, shadow), node: a.value.expression }
    return { text: rewrite(a.value, ctx, shadow), node: a.value }
  }
  const spread = (v: Val, ctx: Ctx, shadow: ReadonlySet<string>): Array<string> =>
    v.node?.type === "ArrayExpression" ? v.node.elements.map((e: Node) => rewrite(e, ctx, shadow)) : [v.text]
  /** Applies a tag's attributes to a builder expression. */
  function chainAttrs(base: string, attrs: Array<Node>, ctx: Ctx, shadow: ReadonlySet<string>, tagName?: string) {
    let b = base
    const use = attrs.find((a) => a.type === "JSXAttribute" && attrName(a) === "use")
    if (use) {
      // use={part} or use={[part, ...args]}
      const v = attrValue(use, ctx, shadow)
      const [fn, ...rest] = v.node?.type === "ArrayExpression" ? spread(v, ctx, shadow) : [paren(v)]
      b = M(use) + `${fn}(${[b, ...rest].join(", ")})`
    }
    const m = (method: string, args: Array<string>, src: Node) => {
      b = M(src) + `${b}.${method}(${args.join(", ")})`
    }
    for (const a of attrs) {
      if (a.type === "JSXSpreadAttribute") {
        m("attrs", [rewrite(a.argument, ctx, shadow)], a)
        continue
      }
      const n = attrName(a)
      if (n === "use") continue
      const v = attrValue(a, ctx, shadow)
      if (n === "class") m("class", spread(v, ctx, shadow), a)
      else if (n === "style" && v.node?.type === "ObjectExpression") m("style", [v.text], a)
      else if (n === "style") m("attr", [`"style"`, v.text], a)
      else if (METHODS.has(n) && (!ONLY[n] || tagName === undefined || ONLY[n].includes(tagName)))
        m(n, spread(v, ctx, shadow), a)
      else if (/^on[A-Z]/.test(n)) m("on", [JSON.stringify(n.slice(2).toLowerCase()), ...spread(v, ctx, shadow)], a)
      else if (!a.value) m("attr", [JSON.stringify(n), `""`], a)
      else m("attr", [JSON.stringify(n), v.text], a)
    }
    return b
  }
  const arrowOf = (v: Val) => (isFn(v.node) ? v.text : `() => ${body(v.text)}`)

  function lowerJsx(node: Node, ctx: Ctx, shadow: ReadonlySet<string>): string {
    if (node.type === "JSXFragment") return M(node) + `[${lowerChildren(node.children, ctx, shadow).join(", ")}]`
    const opening = node.openingElement
    const children: Array<Node> = node.children
    const tag = opening.name
    const attrs: Array<Node> = opening.attributes
    const helper = ctx.helper ?? "h"

    // intrinsic tag
    if (tag.type === "JSXIdentifier" && /^[a-z]/.test(tag.name)) {
      let b = chainAttrs(`h.${tag.name}`, attrs, ctx, shadow, tag.name)
      const kids = lowerChildren(children, ctx, shadow)
      if (kids.length > 0) b = M(opening) + `${b}.children(${kids.join(", ")})`
      return M(opening) + b
    }

    // <KeepAlive alive={pred}>: children called with s are kept
    if (tag.type === "JSXIdentifier" && tag.name === "KeepAlive") {
      const alive = attrs.find((a) => a.type === "JSXAttribute" && attrName(a) === "alive")
      const kids = lowerChildren(children, { ...ctx, helper: "s" }, shadow)
      if (kids.length !== 1) fail(opening, "KeepAlive takes one child")
      const content = `(s) => ${body(kids[0]!)}`
      return M(opening) + `h.keepAlive(${alive ? `${attrValue(alive, ctx, shadow).text}, ${content}` : content})`
    }

    // a local view function: <DiscardDialog open={x} /> -> DiscardDialog({ open: x })
    if (tag.type === "JSXIdentifier" && viewFns.has(tag.name)) {
      const fields = attrs.map((a) => `${attrName(a)}: ${attrValue(a, ctx, shadow).text}`)
      const kids = lowerChildren(children, ctx, shadow)
      if (kids.length) fields.push(`children: ${kids.length === 1 ? kids[0] : `[${kids.join(", ")}]`}`)
      return M(opening) + `${tag.name}({ ${fields.join(", ")} })`
    }

    // a component: SFC output, a builder component, a headless one, or a feature's `.render`
    const options: Array<string> = []
    const propsObj: Array<string> = []
    const onEmit: Array<string> = []
    const slots: Array<string> = []
    for (const a of attrs) {
      if (a.type === "JSXSpreadAttribute") fail(a, "spread props on a component aren't supported yet")
      const n = attrName(a)
      const v = attrValue(a, ctx, shadow)
      if (n === "key" || n === "fallback") options.push(M(a) + `${n}: ${v.text}`)
      else if (n === "onFailure") options.push(M(a) + `${n}: ${arrowOf(v)}`)
      else if (n.startsWith("slot:")) slots.push(M(a) + `${n.slice(5)}: ${v.text}`)
      // what shows while the child's queries load: its `pending` slot
      else if (n === "pending") slots.push(M(a) + `pending: ${v.text}`)
      else if (/^on[A-Z]/.test(n)) onEmit.push(M(a) + `${n.slice(2)}: ${arrowOf(v)}`)
      else propsObj.push(M(a) + `${n}: ${v.text}`)
    }
    if (propsObj.length) options.push(`props: { ${propsObj.join(", ")} }`)
    if (onEmit.length) options.push(`onEmit: { ${onEmit.join(", ")} }`)
    if (slots.length) options.push(`slots: { ${slots.join(", ")} }`)
    const meaningful = children.filter((c) => !(c.type === "JSXText" && isTrivia(R(c))))
    if (meaningful.length > 0) {
      const only = meaningful.length === 1 ? meaningful[0] : undefined
      if (only?.type === "JSXExpressionContainer" && isFn(only.expression)) {
        options.push(`view: ${rewrite(only.expression, { ...ctx, helper: undefined }, shadow)}`)
      } else {
        const kids = lowerChildren(children, { ...ctx, helper: undefined }, shadow)
        if (kids.length !== 1) fail(opening, "a component's children are one element, or a function of its parts")
        options.push(`view: () => ${body(kids[0]!)}`)
      }
    }
    // a child that can fail must have its errors handled: no default boundary
    let callee = tagText(tag, ctx, shadow)
    const handled = attrs.some((a) => a.type === "JSXAttribute" && attrName(a) === "onFailed")
    if (!handled && tag.type === "JSXIdentifier") callee = `__sfc.mustHandle(${callee})`
    return M(opening) + `${callee}(${helper}, { ${options.join(", ")} })`
  }
  // a component's tag as an expression: a bare name stays, a member's object is a read
  function tagText(tag: Node, ctx: Ctx, shadow: ReadonlySet<string>): string {
    if (tag.type === "JSXIdentifier") return tag.name
    if (tag.type === "JSXMemberExpression") {
      const obj =
        tag.object.type === "JSXIdentifier"
          ? rewrite(
              { type: "Identifier", name: tag.object.name, start: tag.object.start, end: tag.object.end },
              ctx,
              shadow
            )
          : tagText(tag.object, ctx, shadow)
      return `${obj}.${tag.property.name}`
    }
    return fail(tag, "unsupported tag")
  }
  function lowerChildren(children: Array<Node>, ctx: Ctx, shadow: ReadonlySet<string>): Array<string> {
    const out: Array<string> = []
    for (const c of children) {
      if (c.type === "JSXText") {
        const t = jsxText(R(c))
        if (t !== "") out.push(JSON.stringify(t))
      } else if (c.type === "JSXExpressionContainer") {
        if (c.expression.type !== "JSXEmptyExpression") out.push(rewrite(c.expression, ctx, shadow))
      } else out.push(lowerJsx(c, ctx, shadow))
    }
    return out
  }
  // whitespace with a line break in it: layout, not content (as TypeScript reads JSX)
  const isTrivia = (t: string) => /^\s*$/.test(t) && /[\r\n]/.test(t)
  function jsxText(text: string) {
    if (isTrivia(text)) return ""
    const lines = text.split(/\r?\n/)
    if (lines.length === 1) return text
    return lines
      .map((l, i) => (i === 0 ? l.trimEnd() : i === lines.length - 1 ? l.trimStart() : l.trim()))
      .filter((l) => l !== "")
      .join(" ")
  }
  /** part(<button ... />) or part((arg: T) => <li ... />) -> p.part("tag", (b, ...args) => b...) */
  function lowerPart(node: Node, shadow: ReadonlySet<string>) {
    const fn = node.arguments[0]
    let params: Array<Node> = []
    let el = fn
    let inner = shadow
    if (isFn(fn)) {
      params = fn.params
      el = fn.body
      inner = new Set([...shadow, ...params.flatMap((p) => boundNames(p))])
    }
    while (el?.type === "ParenthesizedExpression") el = el.expression
    if (el?.type !== "JSXElement" || !el.openingElement.selfClosing || el.openingElement.name.type !== "JSXIdentifier")
      fail(node, "part takes a self-closing element, `part(<button ... />)`, or a function returning one")
    const tagName = el.openingElement.name.name
    const b = chainAttrs("b", el.openingElement.attributes, { where: "parts" }, inner, tagName)
    return M(node) + `p.part(${JSON.stringify(tagName)}, (${["b", ...params.map(R)].join(", ")}) => ${b})`
  }

  // ---------------------------------------------------------------------------
  // 5. update handlers: each control-flow path returns its own step
  // ---------------------------------------------------------------------------
  function containsControl(node: Node) {
    let found = false
    walk(
      node,
      (n) => {
        if (found) return false
        if (n.type === "ReturnStatement") found = true
        if (n.type === "ExpressionStatement") {
          const c = callName(n.expression)
          if (c && (EFFECTS.has(c) || helpers.has(c))) found = true
        }
      },
      true
    )
    return found
  }
  function inlineHelper(st: Node): Array<Node> {
    const decl = helpers.get(callName(st.expression)!)
    const binds = decl.params.map((p: Node, i: number) => ({
      type: "VariableDeclaration",
      synthetic: true,
      kind: "const",
      declarations: [
        { type: "VariableDeclarator", id: p, idText: bindingText(sf, p), init: st.expression.arguments[i] }
      ]
    }))
    return [...binds, ...decl.body.body]
  }
  function chainOf(path: Path, src: Node) {
    let chain =
      path.written.size > 0
        ? `$.evolve({ ${[...path.written].join(", ")} })`
        : path.effects.length > 0
          ? "$"
          : "$.model"
    for (const e of path.effects) chain = M(e.src) + `${chain}.${e.kind}(${e.args.join(", ")})`
    return M(src) + `return ${chain};`
  }
  function effectOf(st: Node, shadow: ReadonlySet<string>) {
    const kind = callName(st.expression)!
    const args = st.expression.arguments.map((a: Node) =>
      kind === "run" && a.type === "Identifier" && S.command.has(a.name)
        ? `${a.name}.make({})`
        : rewrite(a, { where: "update" }, shadow)
    )
    return { kind, args, src: st }
  }
  const fork = (p: Path): Path => ({ effects: [...p.effects], written: new Set(p.written), shadow: new Set(p.shadow) })
  const U: Ctx = { where: "update" }
  const block = (lines: Array<string>) => `{\n${lines.join("\n")}\n}`

  function compileBody(input: Array<Node>, path: Path): Array<string> {
    const stmts = [...input]
    const out: Array<string> = []
    while (stmts.length) {
      const st = stmts.shift()
      if (st.type === "ExpressionStatement") {
        const c = callName(st.expression)
        if (c && EFFECTS.has(c)) {
          path.effects.push(effectOf(st, path.shadow))
          continue
        }
        if (c && helpers.has(c)) {
          for (const prm of helpers.get(c).params) for (const n of boundNames(prm)) path.shadow.add(n)
          stmts.unshift(...inlineHelper(st))
          continue
        }
      }
      if (st.type === "BlockStatement") {
        stmts.unshift(...st.body)
        continue
      }
      if (st.type === "ReturnStatement") {
        if (st.argument) fail(st, "a message returns nothing: assign state, and use run/emit/send for the rest")
        out.push(chainOf(path, st))
        return out
      }
      if (st.type === "IfStatement" && containsControl(st)) {
        const rest = [...stmts]
        const then = compileBody([st.consequent, ...rest], fork(path))
        const els = compileBody([...(st.alternate ? [st.alternate] : []), ...rest], fork(path))
        out.push(M(st) + `if (${rewrite(st.test, U, path.shadow)}) ${block(then)} else ${block(els)}`)
        return out
      }
      if (st.type === "SwitchStatement" && containsControl(st)) {
        const rest = [...stmts]
        const clauses: Array<string> = []
        let hasDefault = false
        for (const cl of st.cases) {
          if (!cl.test) hasDefault = true
          let b: Array<Node> = [...cl.consequent]
          if (b.length === 1 && b[0].type === "BlockStatement") b = [...b[0].body]
          if (b.length && b[b.length - 1].type === "BreakStatement") b = b.slice(0, -1)
          const compiled = cl.consequent.length === 0 ? "" : block(compileBody([...b, ...rest], fork(path)))
          clauses.push(cl.test ? `case ${rewrite(cl.test, U, path.shadow)}: ${compiled}` : `default: ${compiled}`)
        }
        if (!hasDefault) clauses.push(`default: ${block(compileBody(rest, fork(path)))}`)
        out.push(M(st) + `switch (${rewrite(st.discriminant, U, path.shadow)}) ${block(clauses)}`)
        return out
      }
      if (containsControl(st))
        fail(st, "run, emit, send and return can only appear in straight code, if and switch: not in loops")
      collectWrites(st, path.written)
      // a local const can shadow a component name for the rest of the body
      if (st.type === "VariableDeclaration")
        for (const d of st.declarations) for (const n of boundNames(d.id)) path.shadow.add(n)
      const t = rewrite(st, U, path.shadow)
      out.push(M(st) + (/[;}]\s*$/.test(t) ? t : t + ";"))
    }
    out.push(chainOf(path, undefined))
    return out
  }
  function collectWrites(node: Node, written: Set<string>) {
    walk(
      node,
      (n) => {
        const target =
          n.type === "AssignmentExpression" ? n.left : n.type === "UpdateExpression" ? n.argument : undefined
        if (target?.type === "Identifier" && S.state.has(target.name)) written.add(target.name)
        if (
          target?.type === "MemberExpression" &&
          target.object.type === "Identifier" &&
          S.state.has(target.object.name)
        ) {
          fail(n, `state is immutable: write \`${target.object.name} = { ...${target.object.name}, ... }\` instead`)
        }
      },
      true
    )
  }
  const plainDerived = derived.filter((d) => !viewFns.has(nameOf(d)) && !mentions(d.init, S.read))
  function handler(m: (typeof messages)[number]) {
    const fn = m.fn
    if (!isFn(fn)) fail(m.node, "message takes a function as its body")
    const stmts: Array<Node> =
      fn.body.type === "BlockStatement"
        ? [...fn.body.body]
        : [{ type: "ExpressionStatement", synthetic: true, expression: fn.body }]
    const prelude = [
      ...states.map((s) => `let ${s.name} = $.model.${s.name};`),
      // derived values, as of the message's arrival, only where the body uses them
      ...derivedFor(stmts).map((d) => `const ${nameOf(d)} = ${rewrite(d.init, { where: "update" })};`)
    ]
    const params = ["$"]
    if (m.fields && fn.params[0]) params.push(R(fn.params[0]))
    // the payload's names shadow props, queries and derived values in the body
    const shadow = new Set<string>(fn.params.flatMap((p: Node) => boundNames(p)))
    const code = compileBody(stmts, { effects: [], written: new Set(), shadow })
    return `${m.name}: ` + M(m.node) + `(${params.join(", ")}) => ${block([...prelude, ...code])}`
  }
  /** The derived values a message body uses, with those they depend on, in declaration order. */
  function derivedFor(stmts: Array<Node>) {
    const need = new Set(
      plainDerived
        .filter((d) => stmts.some((s) => mentions(s, new Set([nameOf(d)])) || helpersMention(s, d)))
        .map(nameOf)
    )
    for (let i = plainDerived.length - 1; i >= 0; i--) {
      const d = plainDerived[i]
      if (!need.has(nameOf(d))) continue
      for (const e of plainDerived.slice(0, i)) if (mentions(d.init, new Set([nameOf(e)]))) need.add(nameOf(e))
    }
    return plainDerived.filter((d) => need.has(nameOf(d)))
  }
  function helpersMention(st: Node, d: Node) {
    for (const [hn, decl] of helpers)
      if (mentions(st, new Set([hn])) && mentions(decl.body, new Set([nameOf(d)]))) return true
    return false
  }

  // ---------------------------------------------------------------------------
  // 6. emit the module
  // ---------------------------------------------------------------------------
  const fields = (x: Node) => (x ? R(x) : "{}")
  const withProps = (obj: Node, extra: Array<string>) => {
    const base = obj?.type === "ObjectExpression" ? obj.properties.map(R) : []
    const all = [...base, ...extra]
    return all.length ? `{ ${all.join(", ")} }` : "{}"
  }
  const out: Array<string> = []
  out.push(`// Generated by the Effect UI SFC prototype from ${path.basename(fileName)}. Do not edit.`)
  out.push(`import { UiSchema as __UiSchema, Component as __Component, Command as __Command } from "@effect/ui"`)
  out.push(`import { Html as __Html } from "@effect/ui/html"`)
  out.push(`import { Option as __Option, Schema as __Schema } from "effect"`)
  out.push(`import { AsyncResult as __AsyncResult } from "effect/reactivity"`)
  out.push(`import * as __sfc from "@effect-ui-sfc/runtime"`)
  out.push(...imports, "")
  // queries the view suspends on whose errors aren't handled here: they fail the component
  const failing = queries.filter((q) => q.mode === "suspend")
  const internal = failing.length
    ? [
        ...failing.map((q) => `  ` + M(q.node) + `__Failed_${q.name}: { error: __sfc.errorOf(${R(q.query)}) }`),
        `  __Settled: {}`
      ]
    : []
  out.push(
    `const __Msg = __UiSchema.TaggedEnum({\n${[...messages.map((m) => `  ` + M(m.node) + `${m.name}: ${fields(m.fields)}`), ...internal].join(",\n")}\n})`
  )
  const failedSchema =
    failing.length === 1
      ? `__sfc.errorOf(${R(failing[0]!.query)})`
      : `__Schema.Union([${failing.map((q) => `__sfc.errorOf(${R(q.query)})`).join(", ")}])`
  const eventLines = [
    ...events.map((e) => `  ${e.name}: ${fields(e.fields)}`),
    ...(failing.length ? [`  Failed: { error: ${failedSchema} }`] : [])
  ]
  const hasEvents = eventLines.length > 0
  if (hasEvents) out.push(`const __Events = __UiSchema.TaggedEnum({\n${eventLines.join(",\n")}\n})`)
  // catchTag(tag) must cover every error of its query
  for (const q of queries)
    if (q.caught?.kind === "tag")
      out.push(M(q.node) + `__sfc.coversAll<typeof ${R(q.query)}, ${JSON.stringify(q.caught.tag)}>(true)`)
  for (const c of commands) {
    out.push(
      `export const ${c.name} = __Command.make("${name}/${c.name}", ${c.options ? R(c.options) : "{ args: {} }"}, ` +
        M(c.node) +
        `${rewrite(c.fn, { where: "command" })})`
    )
  }
  for (const s of services) {
    out.push(
      `export class ${s.name} extends __Command.Service<${s.name}>()(${R(s.key)}, ${withProps(s.options, ["success: __Msg"])}) {\n  static readonly layer = this.toLayer(` +
        M(s.node) +
        `${rewrite(s.impl, { where: "command" })})\n}`
    )
  }
  out.push(`export const messages = __Msg`)
  if (hasEvents) out.push(`export const events = __Events`)
  out.push("")

  const def = [`name: "${name}"`]
  if (props.length) def.push(`props: __Schema.Struct({ ${props.map((p) => `${p.name}: ${R(p.schema)}`).join(", ")} })`)
  def.push(
    states.length
      ? `model: __Schema.Struct({ ${states.map((s) => `${s.name}: ${s.schema}`).join(", ")} })`
      : `model: __Schema.Null`
  )
  def.push(messages.length || internal.length ? `message: __Msg` : `message: __Schema.Never`)
  if (hasEvents) def.push(`events: __Events`)
  const allSlots = [...slotNames, ...(S.yq.size ? ["pending"] : [])]
  if (allSlots.length) def.push(`slots: [${allSlots.map((n) => JSON.stringify(n)).join(", ")}]`)
  if (reads.length) def.push(`reads: { ${reads.map((r) => `${r.name}: ${R(r.owner)}`).join(", ")} }`)
  if (queries.length) {
    def.push(
      `queries: {\n    ${queries
        .map((q) => {
          const args = q.args ?? { type: "ObjectExpression", properties: [], synthetic: true }
          const argsFn = isFn(args) ? args.body : args
          // literal args keep their literal types ("asc", not string) while the entry's query is inferred
          const asConst = argsFn.type === "ObjectExpression" && q.mode !== undefined
          const argsText = argsFn.synthetic ? "{}" : rewrite(argsFn, { where: "sub" })
          const value = asConst ? `(${argsText} as const)` : argsText
          // a query whose args read a suspended one waits for it: a dependent fetch
          const guard = argsFn.synthetic ? undefined : guardFor(argsFn, "queries")
          // an early return keeps the args' literal types, which a ternary would widen
          const argsBody = guard ? `{ if (!(${guard})) return undefined; return ${value} }` : body(value)
          const extra = [`query: ${R(q.query)}`, `args: ({ model, props, queries }) => ${argsBody}`]
          if (q.mode === "suspend") {
            extra.push(
              `onChange: (result) => __Option.match(__sfc.failureOf(result), { onNone: () => __Msg.__Settled(), onSome: (error) => __Msg.__Failed_${q.name}({ error }) })`
            )
          }
          return `${q.name}: ${withProps(q.options, extra)}`
        })
        .join(",\n    ")}\n  }`
    )
  }
  if (shares) {
    const v = isFn(shares.value) ? shares.value.body : shares.value
    def.push(
      // Effect UI passes `value` an object, { model, props, reads }, since #246
      `shares: { value: ` +
        M(shares.node) +
        `({ model }) => ${body(rewrite(v, { where: "share" }))}, receives: [${shares.receives.map((r) => JSON.stringify(r)).join(", ")}] }`
    )
  }

  const impl: Array<string> = []
  impl.push(
    states.length
      ? `init: ($) => ({ ${states.map((s) => M(s.node) + `${s.name}: ${rewrite(s.init, { where: "init" })}`).join(", ")} })`
      : `init: () => null`
  )
  const internalHandlers = failing.length
    ? [
        ...failing.map((q) => `    __Failed_${q.name}: ($, { error }) => $.emit(__Events.Failed({ error }))`),
        `    __Settled: ($) => $.model`
      ]
    : []
  const handlers = [...messages.map((m) => "    " + handler(m)), ...internalHandlers]
  impl.push(handlers.length ? `update: {\n${handlers.join(",\n")}\n  }` : `update: ($) => $.model`)
  const guarded = (expr: Node, empty: string) => {
    const g = guardFor(expr, "queries")
    const b = rewrite(expr, { where: "sub" })
    return g ? `((${g}) ? ${b} : ${empty})` : b
  }
  if (subs.length)
    impl.push(`subscriptions: ({ model, props, queries }) => [${subs.map((s) => guarded(s, "false")).join(", ")}]`)
  if (heads.length)
    impl.push(`head: ({ model, props, queries }) => [${heads.map((s) => `...${guarded(s, "[]")}`).join(", ")}]`)
  const prelude = (where: Where) => derived.map((d) => `const ${nameOf(d)} = ${rewrite(d.init, { where })}`)
  // suspense: until every yielded query is ready, show what the parent passed as `pending`
  const suspense = S.yq.size
    ? [
        `if (!(${[...S.yq.values()].map((q) => readyText(q, "h.queries")).join(" && ")})) return h.slots.pending`,
        ...[...S.yq.values()].map((q) => `const ${q.name} = ${valueText(q, "h.queries")}`)
      ]
    : []
  if (viewExpr && generator && mentionsYield(viewExpr))
    fail(viewExpr, "yield* goes at the top of a component, not inside its view")
  if (viewExpr)
    impl.push(
      `view: (h, model) => {\n    ${[...suspense, ...prelude("view"), `return ${rewrite(viewExpr, { where: "view" })}`].join(";\n    ")}\n  }`
    )
  if (partsExpr)
    impl.push(
      `parts: (p, model) => {\n    ${[...prelude("parts"), `return ${rewrite(partsExpr, { where: "parts" })}`].join(";\n    ")}\n  }`
    )
  out.push(
    `export const ${name}NoDeps = __Html.component({\n  ${def.join(",\n  ")}\n}).make({\n  ${impl.join(",\n  ")}\n})`
  )
  out.push(
    provides.length
      ? `export default ${name}NoDeps.pipe(__Component.provide([${provides.map(R).join(", ")}]))`
      : `export default ${name}NoDeps`
  )
  return finish(out.join("\n") + "\n", fileName, text)
}

/** Compiles a `.ui.tsx` file's text: composables expanded, then compiled. */
export const compileFile = (fileName: string, text: string): Compiled =>
  compile(fileName, expandComposables(fileName, text))

export interface CompileError {
  readonly file: string
  readonly line: number | undefined
  readonly message: string
}

/**
 * Compiles every .ui.tsx file of `srcDir` into `outDir` (as .ui.ts, with a
 * .ui.ts.map beside it) and copies the other .ts/.tsx files, keeping the folder
 * structure. Composables (.use.tsx) are expanded into the components that use
 * them, not copied. Returns the compiler errors; other errors throw.
 */
export function compileDir(srcDir: string, outDir: string): Array<CompileError> {
  fs.mkdirSync(outDir, { recursive: true })
  const errors: Array<CompileError> = []
  for (const file of fs.readdirSync(srcDir, { recursive: true, encoding: "utf8" })) {
    const from = path.join(srcDir, file)
    if (fs.statSync(from).isDirectory()) {
      fs.mkdirSync(path.join(outDir, file), { recursive: true })
      continue
    }
    if (file.endsWith(".ui.tsx")) {
      try {
        const to = path.join(outDir, file.replace(/\.tsx$/, ".ts"))
        const { code, map } = compileFile(from, fs.readFileSync(from, "utf8"))
        const sources = map.sources.map((s) => (s ? path.relative(path.dirname(to), s) : s))
        fs.writeFileSync(to, `${code}//# sourceMappingURL=${path.basename(to)}.map\n`)
        fs.writeFileSync(`${to}.map`, JSON.stringify({ ...map, sources }))
      } catch (e) {
        if (!(e instanceof SfcError)) throw e
        const m = /^(.+?):(\d+|\?): ([\s\S]*)$/.exec(e.message)
        errors.push(
          m
            ? { file: m[1]!, line: m[2] === "?" ? undefined : Number(m[2]), message: m[3]! }
            : { file: from, line: undefined, message: e.message }
        )
      }
    } else if (file.endsWith(".ts") || (file.endsWith(".tsx") && !file.endsWith(".use.tsx")))
      fs.copyFileSync(from, path.join(outDir, file))
  }
  return errors
}
