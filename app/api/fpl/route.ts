import { NextResponse } from 'next/server'

const LEAGUE_ID = 178751
const API = 'https://fantasy.premierleague.com/api'

type Standing = { entry: number; player_name: string; entry_name: string; event_total: number }
type History = { current: Array<{ event: number; points: number }> }
type Event = { id: number; is_current: boolean; finished: boolean }

export async function GET() {
  try {
    const requestOptions = { next: { revalidate: 60 }, headers: { 'User-Agent': 'PUSTEKINFO-FPL-Dashboard/1.0' } }
    const [leagueResponse, bootstrapResponse] = await Promise.all([
      fetch(`${API}/leagues-classic/${LEAGUE_ID}/standings/`, requestOptions),
      fetch(`${API}/bootstrap-static/`, requestOptions),
    ])
    if (!leagueResponse.ok || !bootstrapResponse.ok) throw new Error('FPL feed request failed')
    const firstPage = await leagueResponse.json()
    const bootstrap = await bootstrapResponse.json()
    const events: Event[] = bootstrap.events ?? []
    const currentEvent = events.find((event) => event.is_current)?.id ?? Math.max(0, ...events.filter((event) => event.finished).map((event) => event.id))
    const finishedEvents = new Set(events.filter((event) => event.finished).map((event) => event.id))
    const standings: Standing[] = [...(firstPage.standings?.results ?? [])]
    for (let page = 2; page <= 100 && standings.length < (firstPage.league?.total_players ?? Infinity); page += 1) {
      const response = await fetch(`${API}/leagues-classic/${LEAGUE_ID}/standings/?page_standings=${page}`, requestOptions)
      if (!response.ok) break
      const nextPage = await response.json()
      const nextResults = nextPage.standings?.results ?? []
      standings.push(...nextResults)
      if (!nextPage.standings?.has_next || !nextResults.length) break
    }

    const histories = await Promise.all(standings.map(async (manager) => {
      const response = await fetch(`${API}/entry/${manager.entry}/history/`, { next: { revalidate: 60 } })
      if (!response.ok) return { manager, current: [] as History['current'] }
      const history: History = await response.json()
      return { manager, current: history.current ?? [] }
    }))
    const scoreByEvent = new Map<number, { points: number; managers: string[]; entries: number[] }>()
    histories.forEach(({ manager, current }) => current.forEach(({ event, points }) => {
      const existing = scoreByEvent.get(event)
      if (!existing || points > existing.points) scoreByEvent.set(event, { points, managers: [manager.player_name || manager.entry_name], entries: [manager.entry] })
      else if (points === existing.points) { existing.managers.push(manager.player_name || manager.entry_name); existing.entries.push(manager.entry) }
    }))
    const winners = [...scoreByEvent.entries()].sort(([a], [b]) => a - b).map(([event, winner]) => ({ event, ...winner, finished: finishedEvents.has(event) }))
    const seasonStart = Number(firstPage.league?.created?.slice(0, 4))
    const season = Number.isFinite(seasonStart) ? `${seasonStart}/${String(seasonStart + 1).slice(-2)}` : 'Current season'
    return NextResponse.json({ leagueName: firstPage.league?.name ?? "PUSTEKINFO's FPL", season, currentEvent, managerCount: firstPage.league?.total_players ?? standings.length, winners }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'Unable to load the live FPL feed' }, { status: 502 })
  }
}
