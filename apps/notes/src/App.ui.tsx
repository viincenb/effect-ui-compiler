// Official example: "Routing" (ai-docs 30_routing.ts, fixtures/App.ts).
// The route is state; the Router reports changes through a Subscription.
import { Command, Head, Router } from "@effect/ui"
import { HtmlHead } from "@effect/ui/html"
import { component, head, message, props, run, state, subscribe } from "@effect/ui-sfc"
import { AppRoute } from "./fixtures/routes.ts"
import { NotesIndex } from "./fixtures/pages/NotesIndex.ts"
import { SearchPage } from "./fixtures/pages/search/SearchPage.ts"
import NotePage from "./NotePage.ui.tsx"

const indexRoute = AppRoute.Index()
const searchRoute = AppRoute.Search()

export default component("App", () => {
  const { route: initial } = props({ route: AppRoute })
  let route = state(AppRoute, initial)

  const ChangedRoute = message({ route: AppRoute }, ({ route: next }) => {
    route = next
  })
  const ClickedBackToNotes = message(() => {
    run(Router.push(AppRoute, indexRoute).pipe(Command.asNoop))
  })

  subscribe(() => Router.subscription(AppRoute, route, (route) => ChangedRoute({ route })))
  head(() => [Head.titleTemplate((title) => `${title} · Notes`), HtmlHead.lang("en")])

  return (
    <div>
      <header>
        <a href={AppRoute.print(indexRoute)}>Notes</a>
        <a href={AppRoute.print(searchRoute)}>Search</a>
      </header>
      <main>
        {AppRoute.match(route, {
          Index: (route) => <NotesIndex key={AppRoute.printPath(route)} />,
          Search: (route) => <SearchPage key={AppRoute.printPath(route)} route={route} />,
          Note: (route) => <NotePage key={AppRoute.printPath(route)} id={route.params.id} />,
          NotFound: () => (
            <section>
              <h1>Page not found</h1>
              <button onClick={ClickedBackToNotes}>Back to notes</button>
            </section>
          )
        })}
      </main>
    </div>
  )
})
