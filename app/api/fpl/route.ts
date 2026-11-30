import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const LEAGUE_ID = 178751
const API = 'https://fantasy.premierleague.com/api'

type Standing = { entry: number; player_name: string; entry_name: string; event_total: number }
type HistoryEvent = { event: number; points: number; event_transfers_cost: number }
type FplEvent = { id: number; is_current: boolean; finished: boolean; data_checked: boolean }

export async function GET(request: Request) {
  try {
    const refresh = new URL(request.url).searchParams.has('refresh')
    const headers = { 'User-Agent': 'PUSTEKINFO-FPL-Dashboard/1.0' }
    const requestOptions: RequestInit & { next?: { revalidate: number } } = refresh
      ? { cache: 'no-store', headers }
      : { next: { revalidate: 300 }, headers }

    const [leagueResponse, bootstrapResponse] = await Promise.all([
      fetch(`${API}/leagues-classic/${LEAGUE_ID}/standings/`, requestOptions),
      fetch(`${API}/bootstrap-static/`, requestOptions),
    ])
    if (!leagueResponse.ok) throw new Error('FPL league request failed')
    const firstPage = await leagueResponse.json()
    const events: FplEvent[] = bootstrapResponse.ok ? (await bootstrapResponse.json()).events ?? [] : []
    const current = events.find((event) => event.is_current)

    const standings: Standing[] = [...(firstPage.standings?.results ?? [])]
    let hasNext = Boolean(firstPage.standings?.has_next)
    for (let page = 2; page <= 4 && hasNext; page += 1) {
      const response = await fetch(`${API}/leagues-classic/${LEAGUE_ID}/standings/?page_standings=${page}`, requestOptions)
      if (!response.ok) break
      const nextPage = await response.json()
      const nextResults = nextPage.standings?.results ?? []
      standings.push(...nextResults)
      hasNext = Boolean(nextPage.standings?.has_next) && nextResults.length > 0
    }

    const histories = await Promise.all(standings.map(async (manager) => {
      const response = await fetch(`${API}/entry/${manager.entry}/history/`, requestOptions)
      if (!response.ok) return { manager, current: [] as HistoryEvent[] }
      const history = await response.json()
      return { manager, current: (history.current ?? []) as HistoryEvent[] }
    }))

    const currentEvent: number = current?.id ?? Math.max(0, ...histories.flatMap((h) => h.current.map((e) => e.event)))

    // Net GW points (after transfer hits) = what the FPL league table shows in the "GW" column.
    // The per-entry history endpoint is cached by FPL and lags behind during a live gameweek,
    // so for the current gameweek we use the league standings' event_total, which is live.
    const scoresByEvent = new Map<number, Array<{ entry: number; name: string; points: number }>>()
    const push = (event: number, entry: number, name: string, points: number) => {
      const list = scoresByEvent.get(event) ?? []
      list.push({ entry, name, points })
      scoresByEvent.set(event, list)
    }
    histories.forEach(({ manager, current: history }) => {
      const name = manager.player_name || manager.entry_name
      history.forEach(({ event, points, event_transfers_cost }) => {
        if (event !== currentEvent) push(event, manager.entry, name, points - (event_transfers_cost ?? 0))
      })
      if (currentEvent) push(currentEvent, manager.entry, name, manager.event_total ?? 0)
    })

    const winners = [...scoresByEvent.entries()].sort(([a], [b]) => a - b).map(([event, scores]) => {
      const top = Math.max(...scores.map((s) => s.points))
      const leaders = scores.filter((s) => s.points === top)
      const finished = event !== currentEvent || Boolean(current?.finished)
      return { event, points: top, managers: leaders.map((s) => s.name), entries: leaders.map((s) => s.entry), finished }
    })

    return NextResponse.json({
      leagueName: firstPage.league?.name ?? "PUSTEKINFO's FPL",
      season: '2025/26',
      currentEvent,
      currentFinished: Boolean(current?.finished),
      managerCount: standings.length,
      winners,
      updatedAt: new Date().toISOString(),
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'Unable to load the live FPL feed' }, { status: 502 })
  }
}
