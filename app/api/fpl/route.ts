import { NextResponse } from 'next/server'

const LEAGUE_ID = 178751
const API = 'https://fantasy.premierleague.com/api'

type Standing = { entry: number; player_name: string; entry_name: string; event_total: number }
type History = { current: Array<{ event: number; points: number }> }

export async function GET() {
  try {
    const requestOptions = { next: { revalidate: 900 }, headers: { 'User-Agent': 'PUSTEKINFO-FPL-Dashboard/1.0' } }
    const leagueResponse = await fetch(`${API}/leagues-classic/${LEAGUE_ID}/standings/`, requestOptions)
    if (!leagueResponse.ok) throw new Error('FPL league request failed')
    const firstPage = await leagueResponse.json()
    const standings: Standing[] = [...(firstPage.standings?.results ?? [])]
    const hasNext = Boolean(firstPage.standings?.has_next)
    for (let page = 2; page <= 4 && (page === 2 ? hasNext : true); page += 1) {
      const response = await fetch(`${API}/leagues-classic/${LEAGUE_ID}/standings/?page_standings=${page}`, requestOptions)
      if (!response.ok) break
      const nextPage = await response.json()
      const nextResults = nextPage.standings?.results ?? []
      standings.push(...nextResults)
      if (!nextPage.standings?.has_next || !nextResults.length) break
    }

    const histories = await Promise.all(standings.map(async (manager) => {
      const response = await fetch(`${API}/entry/${manager.entry}/history/`, { next: { revalidate: 900 } })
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
    const winners = [...scoreByEvent.entries()].sort(([a], [b]) => a - b).map(([event, winner]) => ({ event, ...winner }))
    const currentEvent = firstPage.league?.current_event ?? Math.max(0, ...winners.map((winner) => winner.event))
    return NextResponse.json({ leagueName: firstPage.league?.name ?? "PUSTEKINFO's FPL", season: firstPage.league?.created ? '2025/26' : 'Current season', currentEvent, managerCount: firstPage.league?.total_players ?? standings.length, winners })
  } catch {
    return NextResponse.json({ error: 'Unable to load the live FPL feed' }, { status: 502 })
  }
}
