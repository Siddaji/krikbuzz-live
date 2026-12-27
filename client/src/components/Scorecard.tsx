import { useMemo, useState } from 'react'
import type { ScorecardResponse } from './scorecardTypes'

type ScorecardProps = {
  scorecard: ScorecardResponse | null
  loading: boolean
  error: string
  onRetry: () => void
}

function inningsLabel(num: number) {
  if (num === 1) return '1st innings'
  if (num === 2) return '2nd innings'
  if (num === 3) return '3rd innings'
  return `${num}th innings`
}

const DEFAULT_VISIBLE_HISTORY = 6

export function Scorecard({ scorecard, loading, error, onRetry }: ScorecardProps) {
  const [selectedInnings, setSelectedInnings] = useState<number | null>(null)
  const [showAllFow, setShowAllFow] = useState(false)
  const [showAllPartnerships, setShowAllPartnerships] = useState(false)

  const activeInnings = useMemo(() => {
    if (!scorecard || scorecard.innings.length === 0) return null
    if (selectedInnings !== null) {
      const match = scorecard.innings.find((item) => item.inningsNumber === selectedInnings)
      if (match) return match
    }
    return scorecard.innings.find((item) => item.inningsNumber === scorecard.currentInnings)
      ?? scorecard.innings[scorecard.innings.length - 1]
      ?? null
  }, [scorecard, selectedInnings])

  if (loading && !scorecard) {
    return (
      <article id="scorecard" className="surface scorecard-card" aria-busy="true">
        <div className="section-head">
          <div>
            <p className="section-kicker">DETAILED SCORECARD</p>
            <h2>Full scorecard</h2>
          </div>
        </div>
        <div className="scorecard-skeleton">
          <div className="skeleton skeleton-line" />
          <div className="skeleton scorecard-skel-row" />
          <div className="skeleton scorecard-skel-row" />
          <div className="skeleton scorecard-skel-row" />
        </div>
      </article>
    )
  }

  if (error && !scorecard) {
    return (
      <article id="scorecard" className="surface scorecard-card">
        <div className="section-head">
          <div>
            <p className="section-kicker">DETAILED SCORECARD</p>
            <h2>Full scorecard</h2>
          </div>
        </div>
        <div className="empty-state">
          <strong>Unable to load scorecard</strong>
          <span>{error}</span>
          <button type="button" className="scorecard-retry" onClick={onRetry}>
            Retry
          </button>
        </div>
      </article>
    )
  }

  if (!scorecard || !activeInnings) {
    return (
      <article id="scorecard" className="surface scorecard-card">
        <div className="section-head">
          <div>
            <p className="section-kicker">DETAILED SCORECARD</p>
            <h2>Full scorecard</h2>
          </div>
        </div>
        <div className="empty-state">
          <strong>No scorecard data yet</strong>
          <span>Deliveries will populate batting, bowling and partnership stats automatically.</span>
        </div>
      </article>
    )
  }

  const maxPartnershipRuns = Math.max(
    1,
    ...activeInnings.partnerships.map((p) => p.runs),
  )
  const hasLongFow = activeInnings.fallOfWickets.length > DEFAULT_VISIBLE_HISTORY
  const visibleFow = hasLongFow && !showAllFow
    ? activeInnings.fallOfWickets.slice(-DEFAULT_VISIBLE_HISTORY)
    : activeInnings.fallOfWickets
  const hasLongPartnerships = activeInnings.partnerships.length > DEFAULT_VISIBLE_HISTORY
  const visiblePartnerships = hasLongPartnerships && !showAllPartnerships
    ? activeInnings.partnerships.slice(-DEFAULT_VISIBLE_HISTORY)
    : activeInnings.partnerships

  return (
    <article id="scorecard" className="surface scorecard-card">
      <div className="section-head scorecard-head">
        <div>
          <p className="section-kicker">DETAILED SCORECARD</p>
          <h2>{activeInnings.battingTeam} Innings</h2>
        </div>
        <div className="scorecard-head-meta">
          {activeInnings.isLive && (
            <span className="live-badge">
              <i /> LIVE
            </span>
          )}
          <span className="scorecard-summary-pill">
            <strong>{activeInnings.totalRuns}/{activeInnings.wickets}</strong>
            <small>({activeInnings.overs} ov, RR {activeInnings.runRate.toFixed(2)})</small>
          </span>
        </div>
      </div>

      {scorecard.innings.length > 1 && (
        <div className="scorecard-tabs" role="tablist" aria-label="Innings selector">
          {scorecard.innings.map((inn) => {
            const selected = inn.inningsNumber === activeInnings.inningsNumber
            return (
              <button
                key={inn.inningsNumber}
                type="button"
                role="tab"
                aria-selected={selected}
                className={selected ? 'active' : ''}
                onClick={() => setSelectedInnings(inn.inningsNumber)}
              >
                <span>{inn.battingTeam}</span>
                <small>{inningsLabel(inn.inningsNumber)} · {inn.totalRuns}/{inn.wickets}</small>
              </button>
            )
          })}
        </div>
      )}

      {activeInnings.batting.length === 0 && activeInnings.bowling.length === 0 ? (
        <div className="empty-state">
          <strong>Waiting for the first ball</strong>
          <span>Batting, bowling, extras and partnerships will appear once play starts.</span>
        </div>
      ) : (
        <div className="scorecard-body">
          {/* Batting Table */}
          <div className="scorecard-section">
            <h3 className="scorecard-subhead">Batting</h3>
            <div className="scorecard-table-wrap">
              <table className="scorecard-table" aria-label="Batting scorecard">
                <thead>
                  <tr>
                    <th className="col-name">Batter</th>
                    <th className="col-dismissal">Dismissal</th>
                    <th className="num">R</th>
                    <th className="num">B</th>
                    <th className="num">4s</th>
                    <th className="num">6s</th>
                    <th className="num">SR</th>
                  </tr>
                </thead>
                <tbody>
                  {activeInnings.batting.map((batter) => (
                    <tr key={batter.batterName} className={!batter.isOut ? 'row-not-out' : ''}>
                      <td className="col-name">
                        <strong>{batter.batterName}</strong>
                        {!batter.isOut && <span className="not-out-dot" title="Not out">*</span>}
                      </td>
                      <td className="col-dismissal">{batter.dismissal}</td>
                      <td className="num runs-cell">{batter.runs}</td>
                      <td className="num">{batter.balls}</td>
                      <td className="num">{batter.fours}</td>
                      <td className="num">{batter.sixes}</td>
                      <td className="num">{batter.strikeRate.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="extras-row">
                    <td colSpan={2}>
                      <strong>Extras</strong>
                      <span className="extras-detail">
                        (b {activeInnings.extras.byes}, lb {activeInnings.extras.legByes}, wd {activeInnings.extras.wides}, nb {activeInnings.extras.noBalls}
                        {activeInnings.extras.penalty > 0 ? `, p ${activeInnings.extras.penalty}` : ''})
                      </span>
                    </td>
                    <td className="num"><strong>{activeInnings.extras.total}</strong></td>
                    <td colSpan={4} />
                  </tr>
                  <tr className="total-row">
                    <td colSpan={2}>
                      <strong>Total</strong>
                      <span className="extras-detail">
                        ({activeInnings.wickets} wkts, {activeInnings.overs} ov, {activeInnings.legalBalls} legal balls)
                      </span>
                    </td>
                    <td className="num total-runs">{activeInnings.totalRuns}</td>
                    <td colSpan={4} className="num rr-cell">RR: {activeInnings.runRate.toFixed(2)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Bowling Table */}
          <div className="scorecard-section">
            <h3 className="scorecard-subhead">Bowling</h3>
            <div className="scorecard-table-wrap">
              <table className="scorecard-table" aria-label="Bowling scorecard">
                <thead>
                  <tr>
                    <th className="col-name">Bowler</th>
                    <th className="num">O</th>
                    <th className="num">M</th>
                    <th className="num">R</th>
                    <th className="num">W</th>
                    <th className="num">Econ</th>
                    <th className="num">WD</th>
                    <th className="num">NB</th>
                  </tr>
                </thead>
                <tbody>
                  {activeInnings.bowling.map((bowler) => (
                    <tr key={bowler.bowlerName}>
                      <td className="col-name"><strong>{bowler.bowlerName}</strong></td>
                      <td className="num">{bowler.overs}</td>
                      <td className="num">{bowler.maidens}</td>
                      <td className="num">{bowler.runs}</td>
                      <td className="num wickets-cell">{bowler.wickets}</td>
                      <td className="num">{bowler.economy.toFixed(2)}</td>
                      <td className="num">{bowler.wides}</td>
                      <td className="num">{bowler.noBalls}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Fall of Wickets */}
          <div className="scorecard-section">
            <div className="scorecard-subhead-row">
              <h3 className="scorecard-subhead">
                Fall of wickets
                {hasLongFow && (
                  <span className="scorecard-count"> ({activeInnings.fallOfWickets.length})</span>
                )}
              </h3>
              {hasLongFow && (
                <button
                  type="button"
                  className="scorecard-toggle"
                  onClick={() => setShowAllFow((prev) => !prev)}
                  aria-expanded={showAllFow}
                >
                  {showAllFow
                    ? `Show latest ${DEFAULT_VISIBLE_HISTORY}`
                    : `Show all ${activeInnings.fallOfWickets.length} wickets`}
                </button>
              )}
            </div>
            {activeInnings.fallOfWickets.length === 0 ? (
              <p className="scorecard-empty-inline">No wickets have fallen yet.</p>
            ) : (
              <div className="fow-list">
                {visibleFow.map((fow) => (
                  <span className="fow-chip" key={fow.wicketNumber}>
                    <strong>{fow.wicketNumber}-{fow.score}</strong>
                    <span>{fow.batterName}, {fow.overDisplay} ov</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Partnerships */}
          <div className="scorecard-section">
            <div className="scorecard-subhead-row">
              <h3 className="scorecard-subhead">
                Partnerships
                {hasLongPartnerships && (
                  <span className="scorecard-count"> ({activeInnings.partnerships.length})</span>
                )}
              </h3>
              {hasLongPartnerships && (
                <button
                  type="button"
                  className="scorecard-toggle"
                  onClick={() => setShowAllPartnerships((prev) => !prev)}
                  aria-expanded={showAllPartnerships}
                >
                  {showAllPartnerships
                    ? `Show latest ${DEFAULT_VISIBLE_HISTORY}`
                    : `Show all ${activeInnings.partnerships.length} partnerships`}
                </button>
              )}
            </div>
            {activeInnings.partnerships.length === 0 ? (
              <p className="scorecard-empty-inline">No partnership data yet.</p>
            ) : (
              <div className="partnership-list">
                {visiblePartnerships.map((p, idx) => {
                  const widthPct = Math.max(8, Math.round((p.runs / maxPartnershipRuns) * 100))
                  return (
                    <div className="partnership-row" key={`${p.wicketNumber}-${idx}`}>
                      <div className="partnership-top">
                        <span className="partnership-batters">
                          <strong>{p.batters.join(' & ') || 'Batting pair'}</strong>
                          {p.isCurrent && <em className="partnership-live">not out</em>}
                        </span>
                        <span className="partnership-stat">
                          <strong>{p.runs}</strong> ({p.balls}b)
                          {(p.fours > 0 || p.sixes > 0) && (
                            <small> · {p.fours}×4, {p.sixes}×6</small>
                          )}
                        </span>
                      </div>
                      <div className="partnership-track" aria-hidden="true">
                        <div className={`partnership-fill${p.isCurrent ? ' current' : ''}`} style={{ width: `${widthPct}%` }} />
                      </div>
                      {p.contributions.length > 0 && (
                        <div className="partnership-contribs">
                          {p.contributions.map((c) => (
                            <span key={c.batterName}>
                              {c.batterName}: {c.runs} ({c.balls})
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  )
}
