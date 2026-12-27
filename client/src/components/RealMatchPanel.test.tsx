import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RealMatchPanel } from './RealMatchPanel'

const mockInfo = {
  source: 'REAL',
  provider: 'CRICKETDATA',
  id: 'f39855ec-4746-4f00-9de8-f6623a4ee5e6',
  title: 'India vs Sri Lanka, 3rd T20I, Sri Lanka tour of India, 2026',
  matchType: 't20',
  status: 'LIVE',
  statusText: 'India opt to bat',
  venue: 'Maharashtra Cricket Association Stadium, Pune',
  date: '2026-12-27',
  dateTimeGMT: '2026-12-27T13:30:00',
  teamA: 'India',
  teamB: 'Sri Lanka',
  teamInfo: [
    { name: 'India', shortname: 'IND' },
    { name: 'Sri Lanka', shortname: 'SL' },
  ],
  scores: [{ runs: 148, wickets: 3, overs: '11.0', inning: 'india Inning 1' }],
  tossWinner: 'india',
  tossChoice: 'bat',
  fantasyEnabled: true,
  bbbEnabled: false,
  hasSquad: false,
  matchStarted: true,
  matchEnded: false,
  cachedAt: '2026-12-27T14:00:00.000Z',
  stale: false,
}

const mockScorecard = {
  source: 'REAL',
  provider: 'CRICKETDATA',
  matchId: 'f39855ec-4746-4f00-9de8-f6623a4ee5e6',
  title: mockInfo.title,
  teamA: 'India',
  teamB: 'Sri Lanka',
  status: 'LIVE',
  currentInnings: 1,
  cachedAt: '2026-12-27T14:00:00.000Z',
  stale: false,
  bbbEnabled: false,
  unavailableNotes: ['Ball-by-ball commentary is unavailable for this match (bbbEnabled=false).'],
  innings: [{
    inningsNumber: 1,
    battingTeam: 'India',
    bowlingTeam: 'Sri Lanka',
    totalRuns: 148,
    wickets: 3,
    legalBalls: 66,
    overs: '11.0',
    runRate: 13.45,
    isLive: true,
    extras: { byes: 1, legByes: 2, wides: 5, noBalls: 1, penalty: 0, total: 9 },
    batting: [{ batterName: 'S. Yadav', runs: 62, balls: 30, fours: 6, sixes: 4, strikeRate: 206.67, isOut: false, dismissal: 'not out' }],
    bowling: [{ bowlerName: 'W. Hasaranga', legalBalls: 22, overs: '3.4', maidens: 0, runs: 34, wickets: 1, economy: 9.27, wides: 2, noBalls: 1 }],
    fallOfWickets: [],
    partnerships: [],
  }],
}

function jsonResp(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
}

describe('RealMatchPanel', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows unconfigured message when backend has no CricketData API key', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ configured: false, provider: 'CRICKETDATA', defaultMatchId: null, cacheTtlMs: 60000 }), { status: 200 }),
    )
    render(<RealMatchPanel />)
    expect(await screen.findByText('CricketData API key is not configured on the backend server.')).toBeInTheDocument()
  })

  it('renders real match badge, venue, scores, bbbEnabled=false notice, and scorecard with manual refresh', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url)
      if (target.endsWith('/api/live/status')) {
        return jsonResp({ configured: true, provider: 'CRICKETDATA', defaultMatchId: mockInfo.id, cacheTtlMs: 60000 })
      }
      if (target.includes('/scorecard')) return jsonResp(mockScorecard)
      return jsonResp(mockInfo)
    })

    render(<RealMatchPanel />)
    expect(await screen.findByText('REAL MATCH · CRICKETDATA')).toBeInTheDocument()
    expect(screen.getByText('Maharashtra Cricket Association Stadium, Pune')).toBeInTheDocument()
    expect(screen.getByText('No ball-by-ball feed for this match')).toBeInTheDocument()
    expect(screen.getByText('S. Yadav')).toBeInTheDocument()
    expect(screen.getByText('W. Hasaranga')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(fetchSpy).toHaveBeenCalledWith(expect.stringContaining('?refresh=true'))
  })
})
