import { useCallback, useEffect, useState } from 'react'
import { Scorecard } from './Scorecard'
import type { ScorecardResponse } from './scorecardTypes'

export type RealMatchScore = {
  runs: number
  wickets: number
  overs: string
  inning: string
}

export type RealMatchInfo = {
  source: 'REAL'
  provider: 'CRICKETDATA'
  id: string
  title: string
  matchType: string | null
  status: 'LIVE' | 'COMPLETED' | 'UPCOMING'
  statusText: string
  venue: string | null
  date: string | null
  dateTimeGMT: string | null
  teamA: string
  teamB: string
  teamInfo: Array<{ name: string; shortname: string; img?: string }>
  scores: RealMatchScore[]
  tossWinner: string | null
  tossChoice: string | null
  fantasyEnabled: boolean
  bbbEnabled: boolean
  hasSquad: boolean
  matchStarted: boolean
  matchEnded: boolean
  cachedAt: string
  stale: boolean
}

export type RealMatchScorecard = ScorecardResponse & {
  source: 'REAL'
  provider: 'CRICKETDATA'
  cachedAt: string
  stale: boolean
  bbbEnabled: boolean
  unavailableNotes: string[]
}

type LiveStatus = {
  configured: boolean
  provider: string
  defaultMatchId: string | null
  cacheTtlMs: number
}

const API = import.meta.env.VITE_API_URL || ''
const DEFAULT_VERIFIED_MATCH_ID = 'f39855ec-4746-4f00-9de8-f6623a4ee5e6'

function shortTeam(name: string) {
  const words = name.split(/\s+/).filter(Boolean)
  if (words.length === 1) return name.slice(0, 3).toUpperCase()
  return words.map((w) => w[0]).join('').slice(0, 3).toUpperCase()
}

export function RealMatchPanel() {
  const [status, setStatus] = useState<LiveStatus | null>(null)
  const [matchIdInput, setMatchIdInput] = useState(DEFAULT_VERIFIED_MATCH_ID)
  const [activeMatchId, setActiveMatchId] = useState(DEFAULT_VERIFIED_MATCH_ID)
  const [info, setInfo] = useState<RealMatchInfo | null>(null)
  const [scorecard, setScorecard] = useState<RealMatchScorecard | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [scorecardError, setScorecardError] = useState('')
  const [autoPoll, setAutoPoll] = useState(false)

  const loadRealMatch = useCallback(async (matchId: string, forceRefresh = false) => {
    const trimmed = matchId.trim()
    if (!trimmed) {
      setError('Enter a valid CricketData match ID.')
      setLoading(false)
      return
    }
    if (forceRefresh) setRefreshing(true)
    else setLoading(true)
    setError('')
    setScorecardError('')

    const qs = forceRefresh ? '?refresh=true' : ''
    try {
      const [infoRes, scRes] = await Promise.all([
        fetch(`${API}/api/live/matches/${encodeURIComponent(trimmed)}${qs}`),
        fetch(`${API}/api/live/matches/${encodeURIComponent(trimmed)}/scorecard${qs}`),
      ])

      const infoBody = await infoRes.json().catch(() => ({}))
      if (!infoRes.ok) {
        setError(infoBody.error || `Could not load real match info (HTTP ${infoRes.status}).`)
        if (!forceRefresh) setInfo(null)
      } else {
        setInfo(infoBody as RealMatchInfo)
      }

      const scBody = await scRes.json().catch(() => ({}))
      if (!scRes.ok) {
        setScorecardError(scBody.error || `Could not load real scorecard (HTTP ${scRes.status}).`)
        if (!forceRefresh) setScorecard(null)
      } else {
        setScorecard(scBody as RealMatchScorecard)
      }
    } catch {
      setError('Unable to reach the backend server. Check your connection and retry.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    fetch(`${API}/api/live/status`)
      .then((res) => res.json())
      .then((data: LiveStatus) => {
        if (!active) return
        setStatus(data)
        const initialId = data.defaultMatchId || DEFAULT_VERIFIED_MATCH_ID
        setMatchIdInput(initialId)
        setActiveMatchId(initialId)
        if (!data.configured) {
          setLoading(false)
          setError('CricketData API key is not configured on the backend server.')
          return
        }
        void loadRealMatch(initialId, false)
      })
      .catch(() => {
        if (!active) return
        setLoading(false)
        setError('Unable to check CricketData provider status.')
      })
    return () => { active = false }
  }, [loadRealMatch])

  useEffect(() => {
    if (!autoPoll || !status?.configured || !activeMatchId) return
    const intervalMs = Math.max(60_000, status.cacheTtlMs || 60_000)
    const timer = window.setInterval(() => {
      void loadRealMatch(activeMatchId, true)
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [autoPoll, status, activeMatchId, loadRealMatch])

  return (
    <section className="real-match-panel" aria-label="Real CricketData Match">
      <div className="surface real-match-controls">
        <div className="real-match-badges">
          <span className="source-badge real">REAL MATCH · CRICKETDATA</span>
          {info?.matchType && <span className="real-meta-chip">{info.matchType.toUpperCase()}</span>}
          {info?.stale && <span className="real-meta-chip warn">Cached snapshot</span>}
        </div>
        <form
          className="real-match-form"
          onSubmit={(event) => {
            event.preventDefault()
            const trimmed = matchIdInput.trim()
            setActiveMatchId(trimmed)
            void loadRealMatch(trimmed, false)
          }}
        >
          <input
            type="text"
            aria-label="CricketData match ID"
            value={matchIdInput}
            onChange={(event) => setMatchIdInput(event.target.value)}
            placeholder="CricketData match UUID"
          />
          <button type="submit" disabled={loading || refreshing}>
            Load match
          </button>
          <button
            type="button"
            className="secondary-btn"
            disabled={loading || refreshing || !status?.configured}
            onClick={() => void loadRealMatch(activeMatchId, true)}
          >
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
          <label className="autopoll-toggle">
            <input
              type="checkbox"
              checked={autoPoll}
              onChange={(event) => setAutoPoll(event.target.checked)}
              disabled={!status?.configured}
            />
            <span>Auto-poll (60s)</span>
          </label>
        </form>
      </div>

      {loading && !info && (
        <div className="surface real-match-loading" aria-busy="true">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-title" />
          <div className="skeleton scorecard-skel-row" />
        </div>
      )}

      {error && !info && !loading && (
        <div className="surface real-match-empty">
          <strong>Real match data unavailable</strong>
          <p>{error}</p>
          {status?.configured && (
            <button type="button" className="scorecard-retry" onClick={() => void loadRealMatch(activeMatchId, false)}>
              Retry
            </button>
          )}
        </div>
      )}

      {info && (
        <>
          <section className="match-hero real-hero">
            <div className="match-hero-head">
              <div>
                <span className={`live-badge ${info.status === 'LIVE' ? '' : 'completed'}`}>
                  <i /> {info.status}
                </span>
                <p>{info.title}</p>
              </div>
              <div className="innings-label">
                {info.cachedAt ? `Updated ${new Date(info.cachedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Live data'}
              </div>
            </div>

            <div className="scoreboard real-scoreboard">
              <div className="team-block batting">
                <div className="team-monogram batting-monogram">
                  {info.teamInfo[0]?.shortname || shortTeam(info.teamA)}
                </div>
                <div className="team-copy">
                  <span>Team A</span>
                  <strong>{info.teamA}</strong>
                </div>
              </div>

              <div className="real-scores-center">
                {info.scores.length === 0 ? (
                  <span className="real-no-score">Match score not yet available</span>
                ) : (
                  info.scores.map((s) => (
                    <div className="real-score-line" key={s.inning}>
                      <small>{s.inning}</small>
                      <strong>{s.runs}/{s.wickets} <span>({s.overs} ov)</span></strong>
                    </div>
                  ))
                )}
              </div>

              <div className="team-block bowling">
                <div className="team-copy">
                  <span>Team B</span>
                  <strong>{info.teamB}</strong>
                </div>
                <div className="team-monogram bowling-monogram">
                  {info.teamInfo[1]?.shortname || shortTeam(info.teamB)}
                </div>
              </div>
            </div>

            <div className="score-stats real-stats">
              <div><span>Status</span><strong>{info.statusText}</strong></div>
              <div><span>Venue</span><strong>{info.venue || '—'}</strong></div>
              <div><span>Date</span><strong>{info.date || '—'}</strong></div>
              <div>
                <span>Ball-by-Ball</span>
                <strong>{info.bbbEnabled ? 'Available' : 'Unavailable'}</strong>
              </div>
            </div>
          </section>

          {!info.bbbEnabled && (
            <div className="real-notice" role="status">
              <strong>No ball-by-ball feed for this match</strong>
              <span>
                CricketData reports <code>bbbEnabled = false</code>. Real match info and scorecard are shown without injecting any simulated deliveries.
              </span>
            </div>
          )}

          {error && (
            <div className="alert" role="alert">
              <strong>Refresh warning</strong>
              <span>{error}</span>
            </div>
          )}

          <Scorecard
            scorecard={scorecard}
            loading={loading || (refreshing && !scorecard)}
            error={scorecardError}
            onRetry={() => void loadRealMatch(activeMatchId, true)}
          />

          {scorecard?.unavailableNotes && scorecard.unavailableNotes.length > 0 && (
            <div className="real-notes">
              {scorecard.unavailableNotes.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
