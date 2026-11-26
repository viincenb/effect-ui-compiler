#!/usr/bin/env node
/**
 * Prototype compiler, v2: Effect UI single-file components (.ui.tsx) -> builder TS.
 *
 * The source is syntactically TSX; its meaning is compiled. `state` variables
 * become the Model, `message` bodies become pure `update` handlers (each
 * control-flow path returns its own typed step), the returned JSX becomes a
 * builder view, and `parts({...})` makes a headless component. The output is
 * ordinary Effect UI code, so the framework's type checks apply unchanged.
 *
 * Every generated expression carries a /*@L<line>*\/ marker so diagnostics on
 * the output are reported at the source line (see check.mjs).
 */
import ts from "ts5"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const f = ts.factory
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
const ONLY = {
  value: ["input", "textarea", "select"],
  checked: ["input"],
  selected: ["option"],
  open: ["details", "dialog"],
  modal: ["dialog"]
}

import { SfcError } from "./errors.mjs"
import { expandComposables } from "./composables.mjs"
export { SfcError }

export function compile(fileName, text) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed, removeComments: false })
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  const fail = (node, msg) => {
    throw new SfcError(`${fileName}:${node.pos >= 0 && node.getSourceFile?.() ? lineOf(node) : "?"}: ${msg}`)
  }
  const mark = (node, src) => {
    if (src && src.pos >= 0 && src.getSourceFile?.()) {
      ts.addSyntheticLeadingComment(node, ts.SyntaxKind.MultiLineCommentTrivia, `@L${lineOf(src)}`, false)
    }
    return node
  }
  const P = (node) => printer.printNode(ts.EmitHint.Unspecified, node, sf)
  const id = (n) => f.createIdentifier(n)
  const access = (obj, prop) => f.createPropertyAccessExpression(typeof obj === "string" ? id(obj) : obj, prop)
  const call = (callee, args) => f.createCallExpression(callee, undefined, args)
  const arrow = (params, body) => f.createArrowFunction(undefined, undefined, params, undefined, undefined, body)
  const param = (n) => f.createParameterDeclaration(undefined, undefined, n)
  const callName = (e) => (ts.isCallExpression(e) && ts.isIdentifier(e.expression) ? e.expression.text : undefined)
  const isFn = (e) => e && (ts.isArrowFunction(e) || ts.isFunctionExpression(e))

  // ---------------------------------------------------------------------------
  // 1. imports and the component call
  // ---------------------------------------------------------------------------
  const imports = []
  let componentCall
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      if (st.moduleSpecifier.text === MACROS || st.moduleSpecifier.text.endsWith(".use.tsx")) continue
      imports.push(st.getText(sf).replace(/\.ui\.tsx(["'])/, ".ui.ts$1"))
    } else if (ts.isExportAssignment(st) && callName(st.expression) === "component") {
      componentCall = st.expression
    } else imports.push(st.getText(sf)) // other module code passes through
  }
  if (!componentCall) throw new SfcError(`${fileName}: expected \`export default component("Name", () => ...)\``)
  const [nameArg, setup] = componentCall.arguments
  if (!nameArg || !ts.isStringLiteral(nameArg))
    fail(componentCall, "component's first argument is its name, a string literal")
  if (!isFn(setup)) fail(componentCall, "component's second argument is an arrow function")
  const name = nameArg.text
  const generator = !!setup.asteriskToken
  const importMap = new Map() // local name -> { spec, imported }
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue
    const spec = st.moduleSpecifier.text
    if (st.importClause.name) importMap.set(st.importClause.name.text, { spec, imported: "default" })
    const nb = st.importClause.namedBindings
    if (nb && ts.isNamedImports(nb))
      for (const el of nb.elements) importMap.set(el.name.text, { spec, imported: (el.propertyName ?? el.name).text })
  }

  // ---------------------------------------------------------------------------
  // 2. collect declarations
  // ---------------------------------------------------------------------------
  const props = [],
    states = [],
    events = [],
    messages = [],
    commands = [],
    services = []
  const slotNames = []
  const propAlias = new Map()
  const reads = [],
    queries = [],
    subs = [],
    provides = [],
    derived = [],
    helpers = new Map(),
    heads = []
  let shares, viewExpr, partsExpr

  const statements = ts.isBlock(setup.body) ? setup.body.statements : [f.createReturnStatement(setup.body)]
  for (const st of statements) {
    if (ts.isReturnStatement(st)) {
      if (st.expression && callName(st.expression) === "parts") partsExpr = st.expression.arguments[0]
      else viewExpr = st.expression
      continue
    }
    if (ts.isFunctionDeclaration(st)) {
      helpers.set(st.name.text, st)
      continue
    }
    if (ts.isExpressionStatement(st)) {
      const c = callName(st.expression)
      const args = st.expression.arguments
      if (c === "subscribe") subs.push(fnBody(args[0], st, "subscribe"))
      else if (c === "head") heads.push(fnBody(args[0], st, "head"))
      else if (c === "provide") provides.push(...args)
      else if (c === "share") {
        const [value, opts] = args
        const rec =
          opts && ts.isObjectLiteralExpression(opts)
            ? opts.properties.find((p) => p.name?.text === "receives")
            : undefined
        shares = { value, receives: rec ? rec.initializer.elements.map((e) => e.text) : [] }
      } else fail(st, "only subscribe, head, provide and share may stand alone in a component")
      continue
    }
    if (!ts.isVariableStatement(st)) fail(st, "unsupported statement in a component")
    const isLet = (st.declarationList.flags & ts.NodeFlags.Let) !== 0
    for (const d of st.declarationList.declarations) {
      let init = d.initializer
      // yield* in a function* component: props and state as before, the rest by what is yielded
      if (init && ts.isYieldExpression(init)) {
        if (!init.asteriskToken || !generator) fail(d, "use `yield*`, in a `function*` component")
        const y = init.expression
        if (callName(y) === "props" || callName(y) === "state") init = y
        else {
          yieldDecl(d, y)
          continue
        }
      }
      const c = init && callName(init)
      const a = init?.arguments ?? []
      if (c === "props") {
        if (!ts.isObjectBindingPattern(d.name)) fail(d, "destructure props: `const { a, b } = props({ ... })`")
        for (const p of a[0].properties) props.push({ name: p.name.text, schema: p.initializer })
        // const { route: initial } = props(...) reads the `route` prop as `initial`
        for (const e of d.name.elements) propAlias.set(e.name.text, e.propertyName ? e.propertyName.text : e.name.text)
      } else if (c === "slots") {
        if (!ts.isObjectBindingPattern(d.name)) fail(d, "destructure slots: `const { summary, body } = slots()`")
        for (const e of d.name.elements) slotNames.push(e.name.text)
      } else if (c === "state") {
        if (!isLet) fail(d, "state is declared with `let`, since messages assign it")
        states.push({ name: d.name.text, schema: a[1] ? a[0] : inferSchema(a[0], d), init: a[1] ?? a[0], node: d })
      } else if (c === "event") events.push({ name: d.name.text, fields: a[0] })
      else if (c === "message")
        messages.push({ name: d.name.text, fields: a[1] ? a[0] : undefined, fn: a[1] ?? a[0], node: d })
      else if (c === "command")
        commands.push({ name: d.name.text, options: a[1] ? a[0] : undefined, fn: a[1] ?? a[0], node: d })
      else if (c === "commandService")
        services.push({ name: d.name.text, key: a[0], options: a[1], impl: a[2], node: d })
      else if (c === "reads") reads.push({ name: d.name.text, owner: a[0] })
      else if (c === "query") queries.push({ name: d.name.text, query: a[0], args: a[1], options: a[2] })
      else {
        if (isLet) fail(d, "a plain `let` in a component is lost between renders: use state(...)")
        derived.push(d)
      }
    }
  }
  // What a yielded name is, decided at compile time by following its import to its declaration.
  // (The production tool asks the type checker; this prototype reads the declaration.)
  function resolveKind(name) {
    const local = findDecl(sf, name)
    if (local) return kindOfDecl(local, sf)
    const imp = importMap.get(name)
    if (!imp || !imp.spec.startsWith(".")) return "unknown"
    const file = path.resolve(path.dirname(fileName), imp.spec)
    if (!fs.existsSync(file)) return "unknown"
    const text = fs.readFileSync(file, "utf8")
    if (file.endsWith(".ui.tsx")) return /\bshare\s*\(/.test(text) ? "provider" : "component"
    const isf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const decl = findDecl(isf, imp.imported)
    return decl ? kindOfDecl(decl, isf) : "unknown"
  }
  function findDecl(file, name) {
    for (const st of file.statements) {
      if (ts.isClassDeclaration(st) && st.name?.text === name) return st
      if (ts.isVariableStatement(st))
        for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name) return d
    }
    return undefined
  }
  function kindOfDecl(decl, file) {
    if (ts.isClassDeclaration(decl)) {
      const heritage = (decl.heritageClauses ?? []).map((h) => h.getText(file)).join(" ")
      if (/Query\.(Service|InfiniteService)\b/.test(heritage)) return "query"
      if (/Command\.Service\b/.test(heritage)) return "command"
      if (/Feature\.Service\b/.test(heritage)) return "feature"
      if (/Context\.(Service|Tag|Reference)\b|Effect\.Service\b/.test(heritage)) return "service"
      return "unknown"
    }
    const text = decl.initializer ? decl.initializer.getText(file) : ""
    if (/Html\.component\(/.test(text)) return /\bshares\s*:/.test(text) ? "provider" : "component"
    return "unknown"
  }
  function queryCall(e) {
    if (!ts.isCallExpression(e)) return undefined
    if (ts.isIdentifier(e.expression) && resolveKind(e.expression.text) === "query")
      return { query: e.expression, args: e.arguments[0], mode: "suspend" }
    if (
      ts.isPropertyAccessExpression(e.expression) &&
      e.expression.name.text === "result" &&
      ts.isIdentifier(e.expression.expression) &&
      resolveKind(e.expression.expression.text) === "query"
    ) {
      return { query: e.expression.expression, args: e.arguments[0], mode: "result" }
    }
    return undefined
  }
  function yieldDecl(d, y) {
    const add = (name, q, caught, node) =>
      queries.push({
        name,
        query: q.query,
        args: q.args ?? f.createObjectLiteralExpression([]),
        mode: caught ? "caught" : q.mode,
        caught,
        node
      })
    // const [a, b] = yield* Effect.all([QueryA(...), QueryB(...)]): fetched in parallel
    if (
      ts.isCallExpression(y) &&
      y.expression.getText(sf) === "Effect.all" &&
      y.arguments[0] &&
      ts.isArrayLiteralExpression(y.arguments[0])
    ) {
      if (!ts.isArrayBindingPattern(d.name))
        fail(d, "destructure Effect.all: `const [a, b] = yield* Effect.all([...])`")
      y.arguments[0].elements.forEach((el, i) => {
        const q = queryCall(el)
        const b = d.name.elements[i]
        if (!q || !b || ts.isOmittedExpression(b)) fail(el, "Effect.all in a render takes queries")
        add(b.name.text, q, undefined, el)
      })
      return
    }
    if (!ts.isIdentifier(d.name)) fail(d, "name what you yield: `const note = yield* GetNote({ id })`")
    // context: yield* SomeProvider
    if (ts.isIdentifier(y)) {
      const kind = resolveKind(y.text)
      if (kind === "provider") return void reads.push({ name: d.name.text, owner: y })
      if (kind === "service" || kind === "command")
        fail(
          d,
          `${y.text} is a service: a render only reads. Use services in a Command or a Layer, and run the Command from a message`
        )
      fail(d, `can't tell what ${y.text} is: yield* takes a Provider, a query, props(...) or state(...)`)
    }
    // data handled here: yield* Q(args).pipe(Effect.orElseSucceed(...) | Effect.catchTag(tag, ...))
    if (ts.isCallExpression(y) && ts.isPropertyAccessExpression(y.expression) && y.expression.name.text === "pipe") {
      const q = queryCall(y.expression.expression)
      const comb = y.arguments[0]
      if (q && q.mode === "suspend" && comb && ts.isCallExpression(comb)) {
        const fnName = comb.expression.getText(sf)
        if (fnName === "Effect.orElseSucceed" && isFn(comb.arguments[0]))
          return add(d.name.text, q, { kind: "all", fn: comb.arguments[0] }, d)
        if (fnName === "Effect.catchTag" && ts.isStringLiteral(comb.arguments[0]) && isFn(comb.arguments[1])) {
          const fn = comb.arguments[1]
          const body = fn.body
          if (!ts.isCallExpression(body) || body.expression.getText(sf) !== "Effect.succeed")
            fail(comb, "in a render, catchTag's handler returns `Effect.succeed(value)`")
          return add(
            d.name.text,
            q,
            {
              kind: "tag",
              tag: comb.arguments[0].text,
              fn: f.createArrowFunction(undefined, undefined, fn.parameters, undefined, undefined, body.arguments[0])
            },
            d
          )
        }
      }
      fail(
        y,
        "in a render, a query's errors are handled with Effect.orElseSucceed or Effect.catchTag(tag, (e) => Effect.succeed(value))"
      )
    }
    const q = queryCall(y)
    if (q) return add(d.name.text, q, undefined, d)
    fail(d, "yield* in a render takes a Provider, a query, props(...) or state(...)")
  }
  function mentionsYield(node) {
    let hit = false
    const visit = (n) => {
      if (hit || isFn(n)) return
      if (ts.isYieldExpression(n)) hit = true
      ts.forEachChild(n, visit)
    }
    visit(node)
    return hit
  }
  function fnBody(fn, st, what) {
    if (!isFn(fn) || ts.isBlock(fn.body)) fail(st, `${what} takes \`() => expression\``)
    return fn.body
  }
  function inferSchema(lit, d) {
    const S = (n) => access("__Schema", n)
    if (ts.isNumericLiteral(lit) || (ts.isPrefixUnaryExpression(lit) && ts.isNumericLiteral(lit.operand)))
      return S("Number")
    if (ts.isStringLiteral(lit) || ts.isNoSubstitutionTemplateLiteral(lit)) return S("String")
    if (lit.kind === ts.SyntaxKind.TrueKeyword || lit.kind === ts.SyntaxKind.FalseKeyword) return S("Boolean")
    fail(d, "can't infer a Schema from this initial value: write state(Schema, initial)")
  }

  const viewFns = new Set(
    derived
      .filter((d) => ts.isIdentifier(d.name) && /^[A-Z]/.test(d.name.text) && isFn(d.initializer))
      .map((d) => d.name.text)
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
  function valueText(q, R) {
    const r = `${R}.${q.name}`
    if (q.mode === "suspend") return `__sfc.valueOf(${r})`
    const fn = P(rewrite(q.caught.fn, { where: "sub" }))
    if (q.caught.kind === "all") return `(__AsyncResult.isSuccess(${r}) ? ${r}.value : (${fn})())`
    const arg = q.caught.fn.parameters.length ? `__Option.getOrThrow(__sfc.failureOf(${r}))` : ""
    return `(__AsyncResult.isSuccess(${r}) ? ${r}.value : (${fn})(${arg}))`
  }
  function readyText(q, R) {
    return q.mode === "suspend" ? `__AsyncResult.isSuccess(${R}.${q.name})` : `!__AsyncResult.isInitial(${R}.${q.name})`
  }
  /** The suspended queries an expression reads, and the guard that they're ready. */
  function guardFor(node, R) {
    const used = [...S.yq.values()].filter((q) => mentions(node, new Set([q.name])))
    return used.length ? used.map((q) => readyText(q, R)).join(" && ") : undefined
  }

  // ---------------------------------------------------------------------------
  // 3. the rewriter: names by context, JSX -> builders
  // ---------------------------------------------------------------------------
  // where: "view" | "parts" | "update" | "sub" (subscriptions, queries, head) | "init" | "command" | "share"
  function rewrite(node, ctx, shadow = new Set()) {
    const refFor = (n, shadow) => {
      if (shadow.has(n)) return undefined
      const w = ctx.where
      if (S.state.has(n))
        return w === "view" || w === "parts" || w === "sub" || w === "share" ? access("model", n) : undefined
      if (S.prop.has(n)) {
        const pn = propAlias.get(n)
        if (w === "view") return access(access("h", "props"), pn)
        if (w === "parts") return access(access("p", "props"), pn)
        if (w === "update" || w === "init") return access(access("$", "props"), pn)
        if (w === "sub") return access("props", pn)
      }
      if (S.read.has(n) && w === "view") return access(access("h", "reads"), n)
      if (S.slot.has(n) && w === "view") return access(access("h", "slots"), n)
      if (S.yq.has(n)) {
        if (w === "view") return undefined // a local, declared once the view's queries are ready
        if (w === "update") return id(valueText(S.yq.get(n), "$.queries"))
        if (w === "sub") return id(valueText(S.yq.get(n), "queries"))
      }
      if (S.query.has(n)) {
        if (w === "view") return access(access("h", "queries"), n)
        if (w === "update") return access(access("$", "queries"), n)
        if (w === "sub") return access("queries", n)
      }
      if (S.event.has(n)) return access("__Events", n)
      if (S.msg.has(n)) return call(access("__Msg", n), [])
      return undefined
    }
    const visit = (node, shadow) => {
      if (isFn(node)) {
        const inner = new Set(shadow)
        for (const p of node.parameters) for (const n of boundNames(p.name)) inner.add(n)
        return ts.visitEachChild(node, (c) => visit(c, inner), undefined)
      }
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
        return lowerJsx(node, ctx, shadow)
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && !shadow.has(node.expression.text)) {
        const n = node.expression.text
        const args = () => node.arguments.map((a) => visit(a, shadow))
        if (n === "isRunning" && (ctx.where === "view" || ctx.where === "parts"))
          return call(access(ctx.where === "parts" ? "p" : "h", "isRunning"), args())
        if (n === "id" && ctx.where === "parts") return call(access("p", "id"), args())
        if (n === "part" && ctx.where === "parts") return lowerPart(node, shadow)
        if (S.msg.has(n)) return mark(call(access("__Msg", n), args()), node)
        if (S.event.has(n)) return mark(call(access("__Events", n), args()), node)
      }
      // `Message` in a type position is this component's message union
      if (
        ts.isTypeReferenceNode(node) &&
        ts.isIdentifier(node.typeName) &&
        node.typeName.text === "Message" &&
        !node.typeArguments
      ) {
        return f.createTypeQueryNode(f.createQualifiedName(id("__Msg"), "Type"))
      }
      if (ts.isShorthandPropertyAssignment(node)) {
        const r = refFor(node.name.text, shadow)
        return r ? f.createPropertyAssignment(node.name.text, r) : node
      }
      if (ts.isIdentifier(node) && isReference(node)) {
        const r = refFor(node.text, shadow)
        if (r) return mark(r, node)
      }
      return ts.visitEachChild(node, (c) => visit(c, shadow), undefined)
    }
    return visit(node, shadow)
  }
  function isReference(node) {
    const p = node.parent
    if (!p) return true
    if (ts.isPropertyAccessExpression(p) && p.name === node) return false
    if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p)) && p.name === node)
      return false
    if (
      (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isFunctionDeclaration(p)) &&
      p.name === node
    )
      return false
    if (ts.isBindingElement(p) && p.propertyName === node) return false
    if (ts.isJsxAttribute(p) || ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p) || ts.isJsxClosingElement(p))
      return false
    if (ts.isImportSpecifier(p) || ts.isTypeReferenceNode(p) || ts.isQualifiedName(p) || ts.isTypeQueryNode(p))
      return false
    if (ts.isLabeledStatement(p) || ts.isBreakStatement(p)) return false
    return true
  }
  function boundNames(n) {
    if (ts.isIdentifier(n)) return [n.text]
    if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n))
      return n.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : boundNames(e.name)))
    return []
  }

  // ---------------------------------------------------------------------------
  // 4. JSX lowering
  // ---------------------------------------------------------------------------
  const attrName = (a) =>
    ts.isJsxNamespacedName(a.name) ? `${a.name.namespace.text}:${a.name.name.text}` : a.name.text
  const attrValue = (a, ctx, shadow) => {
    if (!a.initializer) return f.createTrue()
    if (ts.isStringLiteral(a.initializer)) return a.initializer
    if (ts.isJsxExpression(a.initializer)) return rewrite(a.initializer.expression, ctx, shadow)
    return rewrite(a.initializer, ctx, shadow)
  }
  /** Applies a tag's attributes to a builder expression. */
  function chainAttrs(base, attrs, ctx, shadow, tagName) {
    let b = base
    const use = attrs.find((a) => ts.isJsxAttribute(a) && attrName(a) === "use")
    if (use) {
      // use={part} or use={[part, ...args]}
      const v = attrValue(use, ctx, shadow)
      b = mark(ts.isArrayLiteralExpression(v) ? call(v.elements[0], [b, ...v.elements.slice(1)]) : call(v, [b]), use)
    }
    const m = (method, args, src) => {
      b = mark(call(access(b, method), args), src)
    }
    for (const a of attrs) {
      if (ts.isJsxSpreadAttribute(a)) {
        m("attrs", [rewrite(a.expression, ctx, shadow)], a)
        continue
      }
      const n = attrName(a)
      if (n === "use") continue
      const v = attrValue(a, ctx, shadow)
      const spread = (x) => (ts.isArrayLiteralExpression(x) ? [...x.elements] : [x])
      if (n === "class") m("class", spread(v), a)
      else if (n === "style")
        ts.isObjectLiteralExpression(v) ? m("style", [v], a) : m("attr", [f.createStringLiteral("style"), v], a)
      else if (METHODS.has(n) && (!ONLY[n] || tagName === undefined || ONLY[n].includes(tagName))) m(n, spread(v), a)
      else if (/^on[A-Z]/.test(n)) m("on", [f.createStringLiteral(n.slice(2).toLowerCase()), ...spread(v)], a)
      else if (!a.initializer) m("attr", [f.createStringLiteral(n), f.createStringLiteral("")], a)
      else m("attr", [f.createStringLiteral(n), v], a)
    }
    return b
  }

  function lowerJsx(node, ctx, shadow) {
    if (ts.isJsxFragment(node))
      return mark(f.createArrayLiteralExpression(lowerChildren(node.children, ctx, shadow)), node)
    const opening = ts.isJsxElement(node) ? node.openingElement : node
    const children = ts.isJsxElement(node) ? node.children : []
    const tag = opening.tagName
    const attrs = opening.attributes.properties
    const helper = ctx.helper ?? "h"

    // intrinsic tag
    if (ts.isIdentifier(tag) && /^[a-z]/.test(tag.text)) {
      let b = chainAttrs(access("h", tag.text), attrs, ctx, shadow, tag.text)
      const kids = lowerChildren(children, ctx, shadow)
      if (kids.length > 0) b = mark(call(access(b, "children"), kids), opening)
      return mark(b, opening)
    }

    // <KeepAlive alive={pred}>: children called with s are kept
    if (ts.isIdentifier(tag) && tag.text === "KeepAlive") {
      const alive = attrs.find((a) => attrName(a) === "alive")
      const kids = lowerChildren(children, { ...ctx, helper: "s" }, shadow)
      if (kids.length !== 1) fail(opening, "KeepAlive takes one child")
      const content = arrow([param("s")], kids[0])
      return mark(call(access("h", "keepAlive"), alive ? [attrValue(alive, ctx, shadow), content] : [content]), opening)
    }

    // a local view function: <DiscardDialog open={x} /> -> DiscardDialog({ open: x })
    if (ts.isIdentifier(tag) && viewFns.has(tag.text)) {
      const fields = attrs.map((a) => f.createPropertyAssignment(attrName(a), attrValue(a, ctx, shadow)))
      const kids = lowerChildren(children, ctx, shadow)
      if (kids.length)
        fields.push(
          f.createPropertyAssignment("children", kids.length === 1 ? kids[0] : f.createArrayLiteralExpression(kids))
        )
      return mark(call(id(tag.text), [f.createObjectLiteralExpression(fields)]), opening)
    }

    // a component: SFC output, a builder component, a headless one, or a feature's `.render`
    const options = [],
      propsObj = [],
      onEmit = [],
      slots = []
    for (const a of attrs) {
      if (ts.isJsxSpreadAttribute(a)) fail(a, "spread props on a component aren't supported yet")
      const n = attrName(a)
      const v = attrValue(a, ctx, shadow)
      if (n === "key" || n === "fallback") options.push(mark(f.createPropertyAssignment(n, v), a))
      else if (n === "onFailure") options.push(mark(f.createPropertyAssignment(n, isFn(v) ? v : arrow([], v)), a))
      else if (n.startsWith("slot:")) slots.push(mark(f.createPropertyAssignment(n.slice(5), v), a))
      // what shows while the child's queries load: its `pending` slot
      else if (n === "pending") slots.push(mark(f.createPropertyAssignment("pending", v), a))
      else if (/^on[A-Z]/.test(n))
        onEmit.push(mark(f.createPropertyAssignment(n.slice(2), isFn(v) ? v : arrow([], v)), a))
      else propsObj.push(mark(f.createPropertyAssignment(n, v), a))
    }
    if (propsObj.length) options.push(f.createPropertyAssignment("props", f.createObjectLiteralExpression(propsObj)))
    if (onEmit.length) options.push(f.createPropertyAssignment("onEmit", f.createObjectLiteralExpression(onEmit)))
    if (slots.length) options.push(f.createPropertyAssignment("slots", f.createObjectLiteralExpression(slots)))
    const meaningful = children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces))
    if (meaningful.length > 0) {
      const only = meaningful.length === 1 ? meaningful[0] : undefined
      if (only && ts.isJsxExpression(only) && isFn(only.expression)) {
        options.push(
          f.createPropertyAssignment("view", rewrite(only.expression, { ...ctx, helper: undefined }, shadow))
        )
      } else {
        const kids = lowerChildren(children, { ...ctx, helper: undefined }, shadow)
        if (kids.length !== 1) fail(opening, "a component's children are one element, or a function of its parts")
        options.push(f.createPropertyAssignment("view", arrow([], kids[0])))
      }
    }
    // a child that can fail must have its errors handled: no default boundary
    let callee = rewrite(tag, ctx, shadow)
    const handled = attrs.some((a) => ts.isJsxAttribute(a) && attrName(a) === "onFailed")
    if (!handled && ts.isIdentifier(tag)) callee = call(access("__sfc", "mustHandle"), [callee])
    return mark(call(callee, [id(helper), f.createObjectLiteralExpression(options, false)]), opening)
  }
  function lowerChildren(children, ctx, shadow) {
    const out = []
    for (const c of children) {
      if (ts.isJsxText(c)) {
        const t = jsxText(c.text)
        if (t !== "") out.push(f.createStringLiteral(t))
      } else if (ts.isJsxExpression(c)) {
        if (c.expression) out.push(rewrite(c.expression, ctx, shadow))
      } else out.push(lowerJsx(c, ctx, shadow))
    }
    return out
  }
  function jsxText(raw) {
    const lines = raw.split(/\r?\n/)
    if (lines.length === 1) return raw
    return lines
      .map((l, i) => (i === 0 ? l.trimEnd() : i === lines.length - 1 ? l.trimStart() : l.trim()))
      .filter((l) => l !== "")
      .join(" ")
  }
  /** part(<button ... />) or part((arg: T) => <li ... />) -> p.part("tag", (b, ...args) => b...) */
  function lowerPart(node, shadow) {
    let fn = node.arguments[0]
    let params = [],
      el = fn,
      inner = shadow
    if (isFn(fn)) {
      params = [...fn.parameters]
      el = fn.body
      inner = new Set(shadow)
      for (const p of params) for (const n of boundNames(p.name)) inner.add(n)
    }
    while (el && ts.isParenthesizedExpression(el)) el = el.expression
    if (!el || !ts.isJsxSelfClosingElement(el) || !ts.isIdentifier(el.tagName))
      fail(node, "part takes a self-closing element, `part(<button ... />)`, or a function returning one")
    const b = chainAttrs(id("b"), el.attributes.properties, { where: "parts" }, inner, el.tagName.text)
    return mark(
      call(access("p", "part"), [f.createStringLiteral(el.tagName.text), arrow([param("b"), ...params], b)]),
      node
    )
  }

  // ---------------------------------------------------------------------------
  // 5. update handlers: each control-flow path returns its own step
  // ---------------------------------------------------------------------------
  function containsControl(node) {
    let found = false
    const visit = (n) => {
      if (found || isFn(n)) return
      if (ts.isReturnStatement(n)) found = true
      if (ts.isExpressionStatement(n)) {
        const c = callName(n.expression)
        if (c && (EFFECTS.has(c) || helpers.has(c))) found = true
      }
      ts.forEachChild(n, visit)
    }
    visit(node)
    return found
  }
  function inlineHelper(st) {
    const decl = helpers.get(callName(st.expression))
    const binds = decl.parameters.map((p, i) =>
      f.createVariableStatement(
        undefined,
        f.createVariableDeclarationList(
          [f.createVariableDeclaration(p.name, undefined, undefined, st.expression.arguments[i] ?? id("undefined"))],
          ts.NodeFlags.Const
        )
      )
    )
    return [...binds, ...decl.body.statements]
  }
  function chainOf(path, src) {
    let chain =
      path.written.size > 0
        ? call(access("$", "evolve"), [
            f.createObjectLiteralExpression([...path.written].map((n) => f.createShorthandPropertyAssignment(n)))
          ])
        : path.effects.length > 0
          ? id("$")
          : access("$", "model")
    for (const e of path.effects) chain = mark(call(access(chain, e.kind), e.args), e.src)
    return mark(f.createReturnStatement(chain), src)
  }
  function effectOf(st, shadow) {
    const kind = callName(st.expression)
    const args = st.expression.arguments.map((a) =>
      kind === "run" && ts.isIdentifier(a) && S.command.has(a.text)
        ? call(access(a.text, "make"), [f.createObjectLiteralExpression([])])
        : rewrite(a, { where: "update" }, shadow)
    )
    return { kind, args, src: st }
  }
  const fork = (path) => ({ effects: [...path.effects], written: new Set(path.written), shadow: new Set(path.shadow) })
  const U = { where: "update" }

  function compileBody(input, path) {
    const stmts = [...input]
    const out = []
    while (stmts.length) {
      const st = stmts.shift()
      if (ts.isExpressionStatement(st)) {
        const c = callName(st.expression)
        if (c && EFFECTS.has(c)) {
          path.effects.push(effectOf(st, path.shadow))
          continue
        }
        if (c && helpers.has(c)) {
          for (const prm of helpers.get(c).parameters) for (const n of boundNames(prm.name)) path.shadow.add(n)
          stmts.unshift(...inlineHelper(st))
          continue
        }
      }
      if (ts.isBlock(st)) {
        stmts.unshift(...st.statements)
        continue
      }
      if (ts.isReturnStatement(st)) {
        if (st.expression) fail(st, "a message returns nothing: assign state, and use run/emit/send for the rest")
        out.push(chainOf(path, st))
        return out
      }
      if (ts.isIfStatement(st) && containsControl(st)) {
        const rest = [...stmts]
        const then = compileBody([st.thenStatement, ...rest], fork(path))
        const els = compileBody([...(st.elseStatement ? [st.elseStatement] : []), ...rest], fork(path))
        out.push(
          mark(
            f.createIfStatement(
              rewrite(st.expression, U, path.shadow),
              f.createBlock(then, true),
              f.createBlock(els, true)
            ),
            st
          )
        )
        return out
      }
      if (ts.isSwitchStatement(st) && containsControl(st)) {
        const rest = [...stmts]
        const clauses = []
        let hasDefault = false
        for (const cl of st.caseBlock.clauses) {
          if (ts.isDefaultClause(cl)) hasDefault = true
          let body = [...cl.statements]
          if (body.length === 1 && ts.isBlock(body[0])) body = [...body[0].statements]
          if (body.length && ts.isBreakStatement(body[body.length - 1])) body = body.slice(0, -1)
          const compiled =
            cl.statements.length === 0 ? [] : [f.createBlock(compileBody([...body, ...rest], fork(path)), true)]
          clauses.push(
            ts.isDefaultClause(cl)
              ? f.createDefaultClause(compiled)
              : f.createCaseClause(rewrite(cl.expression, U, path.shadow), compiled)
          )
        }
        if (!hasDefault) clauses.push(f.createDefaultClause([f.createBlock(compileBody(rest, fork(path)), true)]))
        out.push(mark(f.createSwitchStatement(rewrite(st.expression, U, path.shadow), f.createCaseBlock(clauses)), st))
        return out
      }
      if (containsControl(st))
        fail(st, "run, emit, send and return can only appear in straight code, if and switch: not in loops")
      collectWrites(st, path.written)
      // a local const can shadow a component name for the rest of the body
      if (ts.isVariableStatement(st))
        for (const d of st.declarationList.declarations) for (const n of boundNames(d.name)) path.shadow.add(n)
      out.push(mark(rewrite(st, U, path.shadow), st))
    }
    out.push(chainOf(path, undefined))
    return out
  }
  function collectWrites(node, written) {
    const visit = (n) => {
      if (isFn(n)) return
      const target =
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
          ? n.left
          : (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
              (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
            ? n.operand
            : undefined
      if (target && ts.isIdentifier(target) && S.state.has(target.text)) written.add(target.text)
      if (
        target &&
        ts.isPropertyAccessExpression(target) &&
        ts.isIdentifier(target.expression) &&
        S.state.has(target.expression.text)
      ) {
        fail(
          n,
          `state is immutable: write \`${target.expression.text} = { ...${target.expression.text}, ... }\` instead`
        )
      }
      ts.forEachChild(n, visit)
    }
    visit(node)
  }
  function mentions(node, names) {
    let hit = false
    const visit = (n) => {
      if (hit) return
      if (ts.isIdentifier(n) && names.has(n.text)) hit = true
      ts.forEachChild(n, visit)
    }
    visit(node)
    return hit
  }
  const plainDerived = derived.filter((d) => !viewFns.has(d.name.getText(sf)) && !mentions(d.initializer, S.read))
  function handler(m) {
    const fn = m.fn
    if (!isFn(fn)) fail(m.node, "message takes a function as its body")
    const body = ts.isBlock(fn.body) ? [...fn.body.statements] : [f.createExpressionStatement(fn.body)]
    const used = new Set(derived.map((d) => d.name.getText(sf)))
    const prelude = [
      ...states.map((s) =>
        f.createVariableStatement(
          undefined,
          f.createVariableDeclarationList(
            [f.createVariableDeclaration(s.name, undefined, undefined, access(access("$", "model"), s.name))],
            ts.NodeFlags.Let
          )
        )
      ),
      // derived values, as of the message's arrival, only where the body uses them
      ...derivedFor(body).map((d) => {
        used.delete(d.name.getText(sf))
        return f.createVariableStatement(
          undefined,
          f.createVariableDeclarationList(
            [f.createVariableDeclaration(d.name, undefined, undefined, rewrite(d.initializer, { where: "update" }))],
            ts.NodeFlags.Const
          )
        )
      })
    ]
    const params = [param("$")]
    if (m.fields && fn.parameters[0]) params.push(fn.parameters[0])
    // the payload's names shadow props, queries and derived values in the body
    const shadow = new Set(fn.parameters.flatMap((p) => boundNames(p.name)))
    return f.createPropertyAssignment(
      m.name,
      mark(
        arrow(
          params,
          f.createBlock([...prelude, ...compileBody(body, { effects: [], written: new Set(), shadow })], true)
        ),
        m.node
      )
    )
  }
  /** The derived values a message body uses, with those they depend on, in declaration order. */
  function derivedFor(body) {
    const names = (d) => d.name.getText(sf)
    const need = new Set(
      plainDerived.filter((d) => body.some((s) => mentions(s, new Set([names(d)])) || helpersMention(s, d))).map(names)
    )
    for (let i = plainDerived.length - 1; i >= 0; i--) {
      const d = plainDerived[i]
      if (!need.has(names(d))) continue
      for (const e of plainDerived.slice(0, i)) if (mentions(d.initializer, new Set([names(e)]))) need.add(names(e))
    }
    return plainDerived.filter((d) => need.has(names(d)))
  }
  function helpersMention(st, d) {
    for (const [hn, decl] of helpers)
      if (mentions(st, new Set([hn])) && mentions(decl.body, new Set([d.name.getText(sf)]))) return true
    return false
  }

  // ---------------------------------------------------------------------------
  // 6. emit the module
  // ---------------------------------------------------------------------------
  const fields = (x) => (x ? P(x) : "{}")
  const withProps = (obj, extra) => {
    const base = obj && ts.isObjectLiteralExpression(obj) ? [...obj.properties] : []
    return P(f.createObjectLiteralExpression([...base, ...extra], false))
  }
  const out = []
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
        ...failing.map((q) => `  /*@L${lineOf(q.node)}*/ __Failed_${q.name}: { error: __sfc.errorOf(${P(q.query)}) }`),
        `  __Settled: {}`
      ]
    : []
  out.push(
    `const __Msg = __UiSchema.TaggedEnum({\n${[...messages.map((m) => `  /*@L${lineOf(m.node)}*/ ${m.name}: ${fields(m.fields)}`), ...internal].join(",\n")}\n})`
  )
  const failedSchema =
    failing.length === 1
      ? `__sfc.errorOf(${P(failing[0].query)})`
      : `__Schema.Union([${failing.map((q) => `__sfc.errorOf(${P(q.query)})`).join(", ")}])`
  const eventLines = [
    ...events.map((e) => `  ${e.name}: ${fields(e.fields)}`),
    ...(failing.length ? [`  Failed: { error: ${failedSchema} }`] : [])
  ]
  const hasEvents = eventLines.length > 0
  if (hasEvents) out.push(`const __Events = __UiSchema.TaggedEnum({\n${eventLines.join(",\n")}\n})`)
  // catchTag(tag) must cover every error of its query
  for (const q of queries)
    if (q.caught?.kind === "tag")
      out.push(`/*@L${lineOf(q.node)}*/ __sfc.coversAll<typeof ${P(q.query)}, ${JSON.stringify(q.caught.tag)}>(true)`)
  for (const c of commands) {
    out.push(
      `export const ${c.name} = __Command.make("${name}/${c.name}", ${c.options ? P(c.options) : "{ args: {} }"}, /*@L${lineOf(c.node)}*/ ${P(rewrite(c.fn, { where: "command" }))})`
    )
  }
  for (const s of services) {
    out.push(
      `export class ${s.name} extends __Command.Service<${s.name}>()(${P(s.key)}, ${withProps(s.options, [f.createPropertyAssignment("success", id("__Msg"))])}) {\n  static readonly layer = this.toLayer(/*@L${lineOf(s.node)}*/ ${P(rewrite(s.impl, { where: "command" }))})\n}`
    )
  }
  out.push(`export const messages = __Msg`)
  if (hasEvents) out.push(`export const events = __Events`)
  out.push("")

  const def = [`name: "${name}"`]
  if (props.length) def.push(`props: __Schema.Struct({ ${props.map((p) => `${p.name}: ${P(p.schema)}`).join(", ")} })`)
  def.push(
    states.length
      ? `model: __Schema.Struct({ ${states.map((s) => `${s.name}: ${P(s.schema)}`).join(", ")} })`
      : `model: __Schema.Null`
  )
  def.push(messages.length || internal.length ? `message: __Msg` : `message: __Schema.Never`)
  if (hasEvents) def.push(`events: __Events`)
  const allSlots = [...slotNames, ...(S.yq.size ? ["pending"] : [])]
  if (allSlots.length) def.push(`slots: [${allSlots.map((n) => JSON.stringify(n)).join(", ")}]`)
  if (reads.length) def.push(`reads: { ${reads.map((r) => `${r.name}: ${P(r.owner)}`).join(", ")} }`)
  if (queries.length) {
    def.push(
      `queries: {\n    ${queries
        .map((q) => {
          const argsFn0 = isFn(q.args) ? q.args.body : q.args
          // literal args keep their literal types ("asc", not string) while the entry's query is inferred
          const argsFn =
            ts.isObjectLiteralExpression(argsFn0) && q.mode !== undefined
              ? f.createAsExpression(argsFn0, f.createTypeReferenceNode("const"))
              : argsFn0
          // a query whose args read a suspended one waits for it: a dependent fetch
          const guard = guardFor(argsFn, "queries")
          // an early return keeps the args' literal types, which a ternary would widen
          const argsBody = guard
            ? id(`{ if (!(${guard})) return undefined; return ${P(rewrite(argsFn, { where: "sub" }))} }`)
            : rewrite(argsFn, { where: "sub" })
          const extra = [
            f.createPropertyAssignment("query", q.query),
            f.createPropertyAssignment(
              "args",
              arrow(
                [
                  f.createParameterDeclaration(
                    undefined,
                    undefined,
                    f.createObjectBindingPattern(
                      ["model", "props", "queries"].map((n) => f.createBindingElement(undefined, undefined, n))
                    )
                  )
                ],
                argsBody
              )
            )
          ]
          if (q.mode === "suspend") {
            extra.push(
              f.createPropertyAssignment(
                "onChange",
                id(
                  `(result) => __Option.match(__sfc.failureOf(result), { onNone: () => __Msg.__Settled(), onSome: (error) => __Msg.__Failed_${q.name}({ error }) })`
                )
              )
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
      `shares: { value: (model) => ${P(rewrite(v, { where: "share" }))}, receives: [${shares.receives.map((r) => JSON.stringify(r)).join(", ")}] }`
    )
  }

  const impl = []
  impl.push(
    states.length
      ? `init: ($) => ({ ${states.map((s) => `/*@L${lineOf(s.node)}*/ ${s.name}: ${P(rewrite(s.init, { where: "init" }))}`).join(", ")} })`
      : `init: () => null`
  )
  const internalHandlers = failing.length
    ? [
        ...failing.map((q) => `    __Failed_${q.name}: ($, { error }) => $.emit(__Events.Failed({ error }))`),
        `    __Settled: ($) => $.model`
      ]
    : []
  const handlers = [...messages.map((m) => "    " + P(handler(m))), ...internalHandlers]
  impl.push(handlers.length ? `update: {\n${handlers.join(",\n")}\n  }` : `update: ($) => $.model`)
  const guarded = (expr, empty) => {
    const g = guardFor(expr, "queries")
    const body = P(rewrite(expr, { where: "sub" }))
    return g ? `((${g}) ? ${body} : ${empty})` : body
  }
  if (subs.length)
    impl.push(`subscriptions: ({ model, props, queries }) => [${subs.map((s) => guarded(s, "false")).join(", ")}]`)
  if (heads.length)
    impl.push(`head: ({ model, props, queries }) => [${heads.map((s) => `...${guarded(s, "[]")}`).join(", ")}]`)
  const prelude = (where) => derived.map((d) => `const ${d.name.getText(sf)} = ${P(rewrite(d.initializer, { where }))}`)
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
      `view: (h, model) => {\n    ${[...suspense, ...prelude("view"), `return ${P(rewrite(viewExpr, { where: "view" }))}`].join("\n    ")}\n  }`
    )
  if (partsExpr)
    impl.push(
      `parts: (p, model) => {\n    ${[...prelude("parts"), `return ${P(rewrite(partsExpr, { where: "parts" }))}`].join("\n    ")}\n  }`
    )
  out.push(
    `export const ${name}NoDeps = __Html.component({\n  ${def.join(",\n  ")}\n}).make({\n  ${impl.join(",\n  ")}\n})`
  )
  out.push(
    provides.length
      ? `export default ${name}NoDeps.pipe(__Component.provide([${provides.map(P).join(", ")}]))`
      : `export default ${name}NoDeps`
  )
  return out.join("\n").replace(/(\/\*@L(\d+)\*\/ )(?:\/\*@L\2\*\/ )+/g, "$1") + "\n"
}

/**
 * Compiles every .ui.tsx file of `srcDir` into `outDir` (as .ui.ts) and copies
 * the other .ts/.tsx files, keeping the folder structure. Composables
 * (.use.tsx) are expanded into the components that use them, not copied.
 * Returns the compiler errors as `{ file, line, message }`; other errors throw.
 */
export function compileDir(srcDir, outDir) {
  fs.mkdirSync(outDir, { recursive: true })
  const errors = []
  for (const file of fs.readdirSync(srcDir, { recursive: true })) {
    const from = path.join(srcDir, file)
    if (fs.statSync(from).isDirectory()) {
      fs.mkdirSync(path.join(outDir, file), { recursive: true })
      continue
    }
    if (file.endsWith(".ui.tsx")) {
      try {
        const text = expandComposables(from, fs.readFileSync(from, "utf8"))
        fs.writeFileSync(path.join(outDir, file.replace(/\.tsx$/, ".ts")), compile(from, text))
      } catch (e) {
        if (!(e instanceof SfcError)) throw e
        const m = /^(.+?):(\d+|\?): ([\s\S]*)$/.exec(e.message)
        errors.push(
          m
            ? { file: m[1], line: m[2] === "?" ? undefined : Number(m[2]), message: m[3] }
            : { file: from, line: undefined, message: e.message }
        )
      }
    } else if (/\.ts$/.test(file) || (/\.tsx$/.test(file) && !file.endsWith(".use.tsx")))
      fs.copyFileSync(from, path.join(outDir, file))
  }
  return errors
}

// CLI: node compile.mjs <srcDir> <outDir>
// (real paths, so it also runs through the `ui-sfc` bin symlink)
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [srcDir, outDir] = process.argv.slice(2)
  const errors = compileDir(srcDir, outDir)
  for (const e of errors) console.error(`error: ${e.file}:${e.line ?? "?"}: ${e.message}`)
  process.exitCode = errors.length ? 1 : 0
}
