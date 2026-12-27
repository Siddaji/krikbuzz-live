import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Scorecard } from './Scorecard'
import { applyBallToScorecard, type ScorecardResponse } from './scorecardTypes'

const sampleScorecard: ScorecardResponse = {
  matchId: 'demo',
  title: 'India vs Australia',
  teamA: 'India',
  teamB: 'Australia',
  status: 'LIVE',
  currentInnings: 2,
  innings: [
    {
      inningsNumber: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      totalRuns: 145,
      wickets: 2,
      legalBalls: 108,
      overs: '18.0',
      runRate: 8.06,
      isLive: false,
      extras: { byes: 2, legByes: 1, wides: 3, noBalls: 1, penalty: 0, total: 7 },
      batting: [
        { batterName: 'Rohit', runs: 45, balls: 32, fours: 5, sixes: 2, strikeRate: 140.63, isOut: true, dismissal: 'c Carey b Starc' },
        { batterName: 'Kohli', runs: 68, balls: 42, fours: 6, sixes: 3, strikeRate: 161.9, isOut: false, dismissal: 'not out' },
      ],
      bowling: [
        { bowlerName: 'Starc', legalBalls: 24, overs: '4.0', maidens: 0, runs: 28, wickets: 2, economy: 7.0, wides: 2, noBalls: 0 },
      ],
      fallOfWickets: [
        { wicketNumber: 1, score: 24, batterName: 'Rohit', overNumber: 4, ballNumber: 2, overDisplay: '3.2', dismissal: 'c Carey b Starc' },
      ],
      partnerships: [
        {
          wicketNumber: 1,
          batters: ['Rohit', 'Kohli'],
          runs: 24,
          balls: 20,
          fours: 3,
          sixes: 1,
          isCurrent: false,
          contributions: [
            { batterName: 'Rohit', runs: 14, balls: 10, fours: 2, sixes: 0 },
            { batterName: 'Kohli', runs: 10, balls: 10, fours: 1, sixes: 1 },
          ],
        },
      ],
    },
    {
      inningsNumber: 2,
      battingTeam: 'Australia',
      bowlingTeam: 'India',
      totalRuns: 18,
      wickets: 0,
      legalBalls: 12,
      overs: '2.0',
      runRate: 9.0,
      isLive: true,
      extras: { byes: 0, legByes: 0, wides: 0, noBalls: 0, penalty: 0, total: 0 },
      batting: [
        { batterName: 'Head', runs: 18, balls: 12, fours: 2, sixes: 1, strikeRate: 150.0, isOut: false, dismissal: 'not out' },
      ],
      bowling: [
        { bowlerName: 'Bumrah', legalBalls: 12, overs: '2.0', maidens: 0, runs: 18, wickets: 0, economy: 9.0, wides: 0, noBalls: 0 },
      ],
      fallOfWickets: [],
      partnerships: [
        {
          wicketNumber: 1,
          batters: ['Head'],
          runs: 18,
          balls: 12,
          fours: 2,
          sixes: 1,
          isCurrent: true,
          contributions: [{ batterName: 'Head', runs: 18, balls: 12, fours: 2, sixes: 1 }],
        },
      ],
    },
  ],
}

describe('Scorecard', () => {
  it('renders loading skeleton while loading', () => {
    render(<Scorecard scorecard={null} loading error="" onRetry={vi.fn()} />)
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument()
  })

  it('renders error state with retry action', () => {
    const onRetry = vi.fn()
    render(<Scorecard scorecard={null} loading={false} error="Network failed" onRetry={onRetry} />)
    expect(screen.getByText('Unable to load scorecard')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('renders full scorecard details and switches between innings', () => {
    render(<Scorecard scorecard={sampleScorecard} loading={false} error="" onRetry={vi.fn()} />)

    // Defaults to current innings (2nd - Australia)
    expect(screen.getByText('Australia Innings')).toBeInTheDocument()
    expect(screen.getByText('LIVE')).toBeInTheDocument()
    expect(screen.getAllByText('Head').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Bumrah')).toBeInTheDocument()
    expect(screen.getByText('No wickets have fallen yet.')).toBeInTheDocument()

    // Switch to 1st innings (India)
    fireEvent.click(screen.getByRole('tab', { name: /India/ }))
    expect(screen.getByText('India Innings')).toBeInTheDocument()
    expect(screen.queryByText('LIVE')).not.toBeInTheDocument()
    expect(screen.getByText('c Carey b Starc')).toBeInTheDocument()
    expect(screen.getByText('140.63')).toBeInTheDocument()
    expect(screen.getByText('1-24')).toBeInTheDocument()
    expect(screen.getByText('(b 2, lb 1, wd 3, nb 1)')).toBeInTheDocument()
  })

  it('updates batting, bowling, extras, fall of wickets and partnerships incrementally on live balls', () => {
    const afterWide = applyBallToScorecard(sampleScorecard, {
      seq: 13,
      innings: 2,
      overNumber: 3,
      ballNumber: 1,
      batterName: 'Head',
      bowlerName: 'Bumrah',
      batterRuns: 0,
      extraRuns: 1,
      totalRuns: 1,
      isLegal: false,
      isWicket: false,
      extraType: 'WIDE',
    })
    const innAfterWide = afterWide.innings.find((i) => i.inningsNumber === 2)!
    expect(innAfterWide.totalRuns).toBe(19)
    expect(innAfterWide.legalBalls).toBe(12)
    expect(innAfterWide.extras.wides).toBe(1)
    expect(innAfterWide.batting[0]?.balls).toBe(12) // wide not counted as ball faced
    expect(innAfterWide.bowling[0]?.wides).toBe(1)

    const afterWicket = applyBallToScorecard(afterWide, {
      seq: 14,
      innings: 2,
      overNumber: 3,
      ballNumber: 1,
      batterName: 'Head',
      bowlerName: 'Bumrah',
      batterRuns: 0,
      extraRuns: 0,
      totalRuns: 0,
      isLegal: true,
      isWicket: true,
      extraType: 'NONE',
      dismissalType: 'bowled',
    })
    const innAfterWicket = afterWicket.innings.find((i) => i.inningsNumber === 2)!
    expect(innAfterWicket.wickets).toBe(1)
    expect(innAfterWicket.batting[0]).toMatchObject({ isOut: true, dismissal: 'b Bumrah', balls: 13 })
    expect(innAfterWicket.bowling[0]).toMatchObject({ wickets: 1, legalBalls: 13, overs: '2.1' })
    expect(innAfterWicket.fallOfWickets).toHaveLength(1)
    expect(innAfterWicket.fallOfWickets[0]).toMatchObject({ wicketNumber: 1, score: 19, overDisplay: '2.1' })
    expect(innAfterWicket.partnerships[0]?.isCurrent).toBe(false)
  })

  it('collapses long Fall of Wickets and Partnerships lists to latest 6 with expand/collapse toggle', () => {
    const longInnings = {
      ...sampleScorecard.innings[0]!,
      fallOfWickets: Array.from({ length: 8 }, (_, idx) => ({
        wicketNumber: idx + 1,
        score: (idx + 1) * 15,
        batterName: `Batter ${idx + 1}`,
        overNumber: idx + 1,
        ballNumber: 2,
        overDisplay: `${idx}.2`,
        dismissal: 'bowled',
      })),
      partnerships: Array.from({ length: 8 }, (_, idx) => ({
        wicketNumber: idx + 1,
        batters: [`A${idx + 1}`, `B${idx + 1}`],
        runs: 15,
        balls: 12,
        fours: 1,
        sixes: 0,
        isCurrent: idx === 7,
        contributions: [
          { batterName: `A${idx + 1}`, runs: 8, balls: 6, fours: 1, sixes: 0 },
          { batterName: `B${idx + 1}`, runs: 7, balls: 6, fours: 0, sixes: 0 },
        ],
      })),
    }
    const longScorecard: ScorecardResponse = {
      ...sampleScorecard,
      currentInnings: 1,
      innings: [longInnings],
    }

    render(<Scorecard scorecard={longScorecard} loading={false} error="" onRetry={vi.fn()} />)

    // Collapsed by default: latest 6 shown, oldest 2 hidden
    expect(screen.queryByText('1-15')).not.toBeInTheDocument()
    expect(screen.getByText('8-120')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show all 8 wickets' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show all 8 partnerships' })).toBeInTheDocument()

    // Expand wickets
    fireEvent.click(screen.getByRole('button', { name: 'Show all 8 wickets' }))
    expect(screen.getByText('1-15')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show latest 6' })).toBeInTheDocument()

    // Expand partnerships
    fireEvent.click(screen.getByRole('button', { name: 'Show all 8 partnerships' }))
    expect(screen.getByText('A1 & B1')).toBeInTheDocument()
  })
})
