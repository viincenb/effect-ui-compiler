import { component } from "@effect/ui-sfc"
import { usePagination } from "./usePagination.use.tsx"

export default component("Peek", () => {
  const pager = usePagination(10, 100)
  // pageCount is exposed; setPage isn't: the composable's state is its own.
  return <button onClick={pager.setPage}>{`of ${pager.pageCount}`}</button>
})
