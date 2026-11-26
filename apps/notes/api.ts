// A dev-only, in-memory version of the JSON API the official notes example
// talks to through `Notes.layerHttp`: GET /api/notes, /api/notes/search,
// /api/notes/:id and PUT /api/notes/:id.
import type { Plugin } from "vite-plus"

type Note = { id: string; title: string; body: string }

const notes = new Map<string, Note>(
  [
    { id: "n1", title: "Shopping list", body: "Milk" },
    { id: "n2", title: "Shopping cart", body: "Oats" },
    { id: "n3", title: "Holiday plans", body: "Sea" }
  ].map((note) => [note.id, note])
)
const PAGE = 10

export const notesApi = (): Plugin => ({
  name: "notes-api",
  configureServer(server) {
    server.middlewares.use("/api/notes", (req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost")
      const json = (status: number, body: unknown) => {
        res.statusCode = status
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify(body))
      }
      const id = decodeURIComponent(url.pathname.slice(1))
      if (req.method === "GET" && url.pathname === "/") return json(200, [...notes.values()])
      if (req.method === "GET" && url.pathname === "/search") {
        const q = (url.searchParams.get("q") ?? "").toLowerCase()
        const page = Number(url.searchParams.get("page") ?? 1)
        const sign = url.searchParams.get("sort") === "desc" ? -1 : 1
        const found = [...notes.values()]
          .filter((n) => n.title.toLowerCase().includes(q))
          .sort((a, b) => sign * a.title.localeCompare(b.title))
        return json(200, {
          notes: found.slice((page - 1) * PAGE, page * PAGE),
          pages: Math.max(1, Math.ceil(found.length / PAGE))
        })
      }
      if (req.method === "GET") return notes.has(id) ? json(200, notes.get(id)) : json(404, { id })
      if (req.method === "PUT") {
        let body = ""
        req.on("data", (chunk) => (body += chunk))
        req.on("end", () => {
          const note = JSON.parse(body) as Note
          if (note.title === "") return json(422, { reason: "A note needs a title" })
          notes.set(id, note)
          json(200, note)
        })
        return
      }
      json(405, {})
    })
  }
})
