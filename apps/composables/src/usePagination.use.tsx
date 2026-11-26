import { composable, message, state } from "@effect/ui-sfc"

// Local state, messages, an action and derived values: a "useState + reducer" hook.
export const usePagination = composable((pageSize: number, total: number) => {
  let page = state(1)
  const pageCount = Math.max(1, Math.ceil(total / pageSize))

  const ClickedNext = message(() => {
    if (page < pageCount) page++
  })
  const ClickedPrevious = message(() => {
    if (page > 1) page--
  })
  // An action: the host's own messages can call it.
  function reset() {
    page = 1
  }

  return {
    page,
    pageCount,
    ClickedNext,
    ClickedPrevious,
    reset,
    start: (page - 1) * pageSize,
    end: page * pageSize
  }
})
