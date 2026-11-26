/**
 * Prototype TSX layer for @effect/ui (research only).
 *
 * JSX lowers to the same builder calls a hand-written view makes, so the
 * runtime, diffing, hydration and tests are untouched. Three ways to write
 * tags, with increasing type safety:
 *
 *   <button onClick={...}>       intrinsic: payloads typed, Msg NOT checked
 *   <h.button onClick={...}>     scoped:    payloads typed, Msg checked
 *   <Counter label="x" />        handle from Jsx.render(h, { Counter }, ...)
 *                                props + onEmit checked, R kept on the view
 */
import type { Component, View } from "@effect/ui"
import type { Types } from "effect"
import { Html } from "@effect/ui/html"

// ---------------------------------------------------------------------------
// types
// ---------------------------------------------------------------------------

type Tag = Html.ContainerTag | Html.VoidTag
type DomNode<K extends string> = K extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[K] : HTMLElement
type TagBuilder<K extends Tag> = K extends Html.VoidTag
  ? Html.VoidElement<any, any, Html.EventsOf<K>, DomNode<K>, K>
  : Html.Element<any, any, Html.EventsOf<K>, DomNode<K>, K>

/** `click` -> `onClick`, typed with the tag's payload. */
type EventProps<E, Msg> = {
  readonly [K in keyof E & string as `on${Capitalize<K>}`]?: View.Handler<Msg, E[K]>
}

/**
 * JSX content carries no requirements (R = never). A child that needs
 * services, such as `LikeButton(h, ...)` written in braces, is rejected, so
 * requirements can only enter through `render`'s handles.
 */
type Child = View.Input<any, never>

interface CommonProps<B> {
  readonly class?: Html.ClassToken | ReadonlyArray<Html.ClassToken>
  readonly style?: Html.Style
  readonly id?: string
  readonly key?: string
  readonly title?: string
  readonly role?: string
  readonly type?: string
  readonly href?: string
  readonly src?: string
  readonly alt?: string
  readonly name?: string
  readonly for?: string
  readonly placeholder?: string
  readonly tabindex?: string
  readonly hidden?: boolean
  readonly disabled?: boolean
  readonly value?: string
  readonly checked?: boolean
  /**
   * Escape hatch to the builder: a headless part (`use={disclosure.trigger}`)
   * or any chain (`use={(b) => b.onMount(DrawChart(args))}`). Typed by tag,
   * so a part for a <button> is rejected on a <div>.
   */
  readonly use?: ((builder: B) => unknown) | undefined
  readonly children?: Child
}

type TagProps<K extends Tag, Msg> = CommonProps<TagBuilder<K>> & EventProps<Html.EventsOf<K>, Msg>

/** Props of a scoped tag such as `h.button`: same as intrinsic, Msg checked. */
type BuilderProps<C> =
  C extends Html.VoidElement<infer Msg, any, infer E, any, infer K>
    ? K extends Tag
      ? TagProps<K, Msg>
      : CommonProps<C> & EventProps<E, Msg>
    : never

// Handles: what Jsx.render hands to the view for the components it uses.

declare const HandleTypeId: unique symbol
export interface Handle<in out Props, out Msg> {
  (props: Props): JSX.Element
  readonly [HandleTypeId]: { readonly _Msg: Msg }
}

type ComponentProps<P, E, Msg, Extra> = (P extends object ? P : {}) &
  Omit<View.Child.Options<P, E, Msg>, "props"> &
  Extra

type HandleOf<C, Msg> =
  C extends Component.Mountable<infer P, infer E, any, infer Sl>
    ? Handle<
        ComponentProps<
          P,
          E,
          Msg,
          {
            readonly fallback?: () => JSX.Element
            readonly slots?: [Sl] extends [never] ? never : { readonly [S in Sl]?: Child }
          }
        >,
        Msg
      >
    : C extends {
          readonly [Component.HeadlessTypeId]: {
            readonly _Props: Types.Invariant<infer P>
            readonly _Events: Types.Covariant<infer E>
            readonly _Parts: Types.Covariant<infer Parts>
          }
        }
      ? Handle<
          ComponentProps<
            P,
            E,
            Msg,
            {
              readonly fallback?: () => JSX.Element
              /** The headless child's view: a function of its parts. */
              readonly children: (parts: Parts) => JSX.Element
            }
          >,
          Msg
        >
      : never

/** The requirements a used component brings into the parent. */
export type RequirementsOf<C> = C extends {
  readonly [Component.TypeId]: { readonly _R: (_: never) => infer R }
}
  ? R
  : C extends {
        readonly [Component.HeadlessTypeId]: { readonly _R: (_: never) => infer R }
      }
    ? R
    : never

/** What a used Provider shares: a reader inside it needs nothing more. */
type SharedBy<C> = C extends {
  readonly [Component.HeadlessTypeId]: { readonly _Sh: (_: infer Sh) => void }
}
  ? Sh
  : never

/**
 * The view's requirements: everything the used components need, minus what
 * the used Providers share. JSX hides the nesting, so this assumes readers
 * sit inside their Provider; one placed outside compiles here, unlike with
 * builders (see the research notes).
 */
export type ViewRequirements<U> = Exclude<RequirementsOf<U[keyof U]>, SharedBy<U[keyof U]>>

type Usable = Component.Any | Component.Headless.Any

// ---------------------------------------------------------------------------
// JSX namespace
// ---------------------------------------------------------------------------

export declare namespace JSX {
  /** The type of every JSX expression. TypeScript can't make this generic. */
  type Element = View.Content<never, never>
  type ElementType = Tag | Html.VoidElement<any, any, any, any, any> | Handle<any, any>
  interface ElementChildrenAttribute {
    readonly children: {}
  }
  type IntrinsicElements = { readonly [K in Tag]: TagProps<K, {}> }
  type LibraryManagedAttributes<C, P> =
    C extends Handle<infer Props, any>
      ? Props
      : C extends Html.VoidElement<any, any, any, any, any>
        ? BuilderProps<C>
        : P
  interface IntrinsicAttributes {
    readonly key?: string
  }
}

// ---------------------------------------------------------------------------
// runtime
// ---------------------------------------------------------------------------

const handleComponent = Symbol.for("proto/jsx/handle")
const handleHelper = Symbol.for("proto/jsx/helper")

const reserved = new Set(["key", "onEmit", "onFailure", "fallback", "slots", "children"])

const toChildren = (children: unknown): ReadonlyArray<Child> =>
  children === undefined ? [] : Array.isArray(children) ? children : [children as Child]

const applyProp = (b: any, name: string, value: unknown): any => {
  if (value === undefined) return b
  switch (name) {
    case "class":
      return Array.isArray(value) ? b.class(...value) : b.class(value)
    case "style":
      return b.style(value)
    case "id":
      return b.id(value)
    case "value":
      return b.value(value)
    case "checked":
      return b.checked(value)
    case "disabled":
      return b.disabled(value)
    case "hidden":
      return value ? b.attr("hidden", "") : b
  }
  if (name.length > 2 && name.startsWith("on") && name[2] === name[2]!.toUpperCase()) {
    return b.on(name.slice(2).toLowerCase(), value)
  }
  return b.attr(name, typeof value === "boolean" ? (value ? "" : undefined) : String(value))
}

const element = (base: any, props: any, key: string | undefined): any => {
  let b = base
  if (typeof props.use === "function") b = props.use(b)
  for (const name in props) {
    if (name === "children" || name === "use") continue
    b = applyProp(b, name, props[name])
  }
  if (key !== undefined) b = b.key(key)
  const children = toChildren(props.children)
  return children.length === 0 ? b : b.children(...children)
}

const child = (handle: any, props: any, key: string | undefined): any => {
  const component = handle[handleComponent]
  const h = handle[handleHelper]
  const own: Record<string, unknown> = {}
  for (const name in props) if (!reserved.has(name)) own[name] = props[name]
  const { children } = props
  const isHeadless = typeof children === "function" && !("slots" in props)
  return component(h, {
    key: key ?? props.key,
    props: own,
    onEmit: props.onEmit,
    onFailure: props.onFailure,
    fallback: props.fallback,
    slots: props.slots,
    view: isHeadless ? children : undefined
  })
}

export const jsx = (type: any, props: any, key?: string): any => {
  if (typeof type === "string") return element((Html.tags as any)[type], props, key)
  if (type !== null && typeof type === "function" && handleComponent in type) {
    return child(type, props, key)
  }
  return element(type, props, key) // a scoped builder such as h.button
}
export const jsxs = jsx
export const jsxDEV = jsx
export const Fragment = (props: { readonly children?: Child }) => toChildren(props.children)

// ---------------------------------------------------------------------------
// Jsx.render: declare the components a view uses, get typed handles back
// ---------------------------------------------------------------------------

/**
 * The bridge back to Effect's types. The view lists the components it
 * renders, like Angular's `imports` or Vue's `components`. Each comes back as
 * a handle typed with this view's Msg, so `onEmit` is checked, and the
 * union of their requirements is put back on the view's return type, which
 * JSX alone erases. Raw components aren't valid tags, so every child goes
 * through the list and the requirements can't be under-reported.
 */
export const render = <Msg, const U extends Readonly<Record<string, Usable>>>(
  h: View.HelperBase<Msg, unknown>,
  uses: U,
  view: (handles: { readonly [K in keyof U]: HandleOf<U[K], Msg> }) => JSX.Element
): View.Content<Msg, ViewRequirements<U>> => {
  const handles: Record<string, unknown> = {}
  for (const name in uses) {
    const handle = Object.assign(
      () => {
        throw new Error("A handle is a JSX tag, not a function")
      },
      { [handleComponent]: uses[name], [handleHelper]: h }
    )
    handles[name] = handle
  }
  return view(handles as any) as any
}
