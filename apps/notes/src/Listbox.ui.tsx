// Official fixture: kit/Listbox.ts, a headless component (ai-docs 22_headless-*).
// It owns state, keyboard handling, focus, ids and ARIA; the consumer owns markup.
import { Component } from "@effect/ui"
import { Html, HtmlCommand } from "@effect/ui/html"
import { Schema } from "effect"
import { component, emit, event, id, message, part, parts, props, run, state } from "@effect/ui-sfc"

export const ListboxOption = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  disabled: Schema.optional(Schema.Boolean)
})
export type ListboxOption = typeof ListboxOption.Type

const Trigger = Html.ref("Listbox.trigger", "button")
const Input = Html.ref("Listbox.input", "input")
const Row = Html.ref("Listbox.option", "li")

const filter = (options: ReadonlyArray<ListboxOption>, query: string) =>
  query === "" ? options : options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase()))

const step = (options: ReadonlyArray<ListboxOption>, from: string | null, direction: 1 | -1): string | null => {
  const enabled = options.filter((o) => o.disabled !== true)
  if (enabled.length === 0) return null
  const index = enabled.findIndex((o) => o.id === from)
  if (index < 0) return direction === 1 ? enabled[0]!.id : enabled[enabled.length - 1]!.id
  return enabled[(index + direction + enabled.length) % enabled.length]!.id
}

const activeIn = (shown: ReadonlyArray<ListboxOption>, active: string | null) =>
  shown.some((o) => o.id === active && o.disabled !== true) ? active : null

const silent = () => Component.noop

export default component("Listbox", () => {
  const { options, selected } = props({ options: Schema.Array(ListboxOption), selected: Schema.NullOr(Schema.String) })

  let open = state(false)
  let query = state("")
  let active = state(Schema.NullOr(Schema.String), null)
  let typed = state("")

  const Picked = event({ id: Schema.String })

  // Derived values: the view and the messages both read them.
  const shown = filter(options, query)
  const current = activeIn(shown, active)

  const ToggledPopup = message({ open: Schema.Boolean }, ({ open: next }) => {
    open = next
    query = ""
    active = next ? selected : null
    if (next) run(HtmlCommand.focus(Input, silent))
    else run(HtmlCommand.focus(Trigger, silent))
  })
  const UpdatedQuery = message({ value: Schema.String }, ({ value }) => {
    query = value
    active = step(filter(options, value), null, 1)
  })
  const PressedKey = message({ key: Schema.String }, ({ key }) => {
    switch (key) {
      case "ArrowDown":
      case "ArrowUp": {
        const next = step(shown, current, key === "ArrowDown" ? 1 : -1)
        open = true
        if (next === null) return
        active = next
        run(HtmlCommand.scrollIntoView(Row.at(next), silent, { block: "nearest" }))
        break
      }
      case "Enter":
        if (current === null) return
        open = false
        emit(Picked({ id: current }))
        break
      case "Escape":
        open = false
        break
      default: {
        const find = (prefix: string) =>
          options.find((o) => o.disabled !== true && o.label.toLowerCase().startsWith(prefix))
        const extended = typed + key.toLowerCase()
        const prefix = find(extended) !== undefined ? extended : key.toLowerCase()
        const hit = find(prefix)
        if (hit === undefined) {
          typed = ""
          return
        }
        typed = prefix
        emit(Picked({ id: hit.id }))
      }
    }
  })
  const ClickedOption = message({ id: Schema.String }, ({ id }) => {
    if (activeIn(options, id) === null) return
    open = false
    emit(Picked({ id }))
  })

  // Headless: no markup, only parts. Each part is the element it decorates,
  // written as a self-closing tag; the consumer adds classes and children.
  return parts({
    open,
    shown,
    active: current,
    trigger: part(
      <button
        ref={Trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={String(open)}
        aria-controls={id("popup")}
        popovertarget={id("popup")}
        onKeydown={[
          ({ alt, ctrl, key, meta }) =>
            key === "ArrowDown" || (key.length === 1 && key !== " " && !alt && !ctrl && !meta)
              ? PressedKey({ key })
              : undefined,
          { preventDefault: true }
        ]}
      />
    ),
    popup: part(
      <div id={id("popup")} role="dialog" popover={["auto", open]} onToggle={({ open }) => ToggledPopup({ open })} />
    ),
    input: part(
      <input
        ref={Input}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls={id("list")}
        aria-activedescendant={current === null ? undefined : id("option", current)}
        value={query}
        onInput={({ value }) => UpdatedQuery({ value })}
        onKeydown={[
          ({ key }) =>
            key === "ArrowDown" || key === "ArrowUp" || key === "Enter" || key === "Escape"
              ? PressedKey({ key })
              : undefined,
          { preventDefault: true }
        ]}
      />
    ),
    list: part(<ul id={id("list")} role="listbox" />),
    option: part((option: ListboxOption) => (
      <li
        id={id("option", option.id)}
        ref={Row.at(option.id)}
        role="option"
        aria-selected={String(current === option.id)}
        aria-disabled={option.disabled === true ? "true" : undefined}
        onClick={option.disabled === true ? () => undefined : ClickedOption({ id: option.id })}
      />
    ))
  })
})
