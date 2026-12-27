export type BatterScorecard = {
  batterName: string
  runs: number
  balls: number
  fours: number
  sixes: number
  strikeRate: number
  isOut: boolean
  dismissal: string
}

export type BowlerScorecard = {
  bowlerName: string
  legalBalls: number
  overs: string
  maidens: number
  runs: number
  wickets: number
  economy: number
  wides: number
  noBalls: number
}

export type ExtrasBreakdown = {
  byes: number
  legByes: number
  wides: number
  noBalls: number
  penalty: number
  total: number
}

export type FallOfWicket = {
  wicketNumber: number
  score: number
  batterName: string
  overNumber: number
  ballNumber: number
  overDisplay: string
  dismissal: string
}

export type PartnershipContribution = {
  batterName: string
  runs: number
  balls: number
  fours: number
  sixes: number
}

export type Partnership = {
  wicketNumber: number
  batters: string[]
  runs: number
  balls: number
  fours: number
  sixes: number
  isCurrent: boolean
  contributions: PartnershipContribution[]
}

export type InningsScorecard = {
  inningsNumber: number
  battingTeam: string
  bowlingTeam: string
  totalRuns: number
  wickets: number
  legalBalls: number
  overs: string
  runRate: number
  isLive: boolean
  extras: ExtrasBreakdown
  batting: BatterScorecard[]
  bowling: BowlerScorecard[]
  fallOfWickets: FallOfWicket[]
  partnerships: Partnership[]
}

export type ScorecardResponse = {
  matchId: string
  title: string
  teamA: string
  teamB: string
  status: string
  currentInnings: number
  innings: InningsScorecard[]
}

export type LiveBallLike = {
  seq: number
  innings: number
  overNumber: number
  ballNumber: number
  batterName: string
  bowlerName: string
  batterRuns: number
  extraRuns: number
  totalRuns: number
  isLegal: boolean
  isWicket: boolean
  extraType: string
  dismissalType?: string | null
}

const NON_BOWLER_DISMISSALS = [
  'run out',
  'run_out',
  'retired hurt',
  'retired out',
  'obstructing the field',
  'timed out',
  'handled the ball',
  'hit the ball twice',
]

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
}

function isNonBowlerDismissal(dismissalType?: string | null): boolean {
  if (!dismissalType) return false
  const lower = dismissalType.toLowerCase()
  return NON_BOWLER_DISMISSALS.some((token) => lower.includes(token))
}

function formatDismissal(dismissalType: string | null | undefined, bowlerName: string): string {
  if (!dismissalType) return `b ${bowlerName}`
  const trimmed = dismissalType.trim()
  const lower = trimmed.toLowerCase()
  if (lower.includes(' b ') || lower.startsWith('c ') || lower.startsWith('lbw ') || lower.startsWith('st ')) {
    return trimmed
  }
  if (lower === 'bowled') return `b ${bowlerName}`
  if (lower === 'caught') return `c & b ${bowlerName}`
  if (lower === 'lbw') return `lbw b ${bowlerName}`
  if (lower === 'stumped') return `st b ${bowlerName}`
  if (lower.includes('run out') || lower.includes('run_out')) return 'run out'
  if (lower.includes('retired hurt')) return 'retired hurt'
  if (lower.includes('retired out')) return 'retired out'
  if (isNonBowlerDismissal(trimmed)) return trimmed
  return `${trimmed} b ${bowlerName}`
}

export function applyBallToScorecard(
  scorecard: ScorecardResponse,
  ball: LiveBallLike,
): ScorecardResponse {
  const inningsNumber = ball.innings || scorecard.currentInnings || 1
  const existingIdx = scorecard.innings.findIndex((item) => item.inningsNumber === inningsNumber)

  const baseInnings: InningsScorecard = existingIdx >= 0
    ? scorecard.innings[existingIdx]!
    : {
      inningsNumber,
      battingTeam: scorecard.teamA,
      bowlingTeam: scorecard.teamB,
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      isLive: scorecard.status === 'LIVE',
      extras: { byes: 0, legByes: 0, wides: 0, noBalls: 0, penalty: 0, total: 0 },
      batting: [],
      bowling: [],
      fallOfWickets: [],
      partnerships: [],
    }

  const totalRuns = baseInnings.totalRuns + ball.totalRuns
  const legalBalls = baseInnings.legalBalls + (ball.isLegal ? 1 : 0)
  const countsAsBallFaced = ball.extraType !== 'WIDE'
  const batterRunDelta = (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') ? 0 : ball.batterRuns
  const bowlerConceded = (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') ? 0 : ball.totalRuns
  const isRetiredHurt = Boolean(ball.dismissalType?.toLowerCase().includes('retired hurt'))
  const isActualWicket = ball.isWicket && !isRetiredHurt
  const wickets = baseInnings.wickets + (isActualWicket ? 1 : 0)

  const extras: ExtrasBreakdown = {
    ...baseInnings.extras,
    wides: baseInnings.extras.wides + (ball.extraType === 'WIDE' ? ball.extraRuns : 0),
    noBalls: baseInnings.extras.noBalls + (ball.extraType === 'NO_BALL' ? ball.extraRuns : 0),
    byes: baseInnings.extras.byes + (ball.extraType === 'BYE' ? ball.extraRuns : 0),
    legByes: baseInnings.extras.legByes + (ball.extraType === 'LEG_BYE' ? ball.extraRuns : 0),
    total: baseInnings.extras.total + ball.extraRuns,
  }

  // Update batting
  const batting = baseInnings.batting.map((b) => ({ ...b }))
  let batter = batting.find((b) => b.batterName === ball.batterName)
  if (!batter) {
    batter = {
      batterName: ball.batterName,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      isOut: false,
      dismissal: 'not out',
    }
    batting.push(batter)
  }
  if (countsAsBallFaced) batter.balls += 1
  batter.runs += batterRunDelta
  if (batterRunDelta === 4) batter.fours += 1
  if (batterRunDelta === 6) batter.sixes += 1
  batter.strikeRate = batter.balls === 0 ? 0 : Number(((batter.runs * 100) / batter.balls).toFixed(2))
  if (ball.isWicket) {
    const dismissalText = formatDismissal(ball.dismissalType, ball.bowlerName)
    batter.dismissal = dismissalText
    if (!isRetiredHurt) batter.isOut = true
  }

  // Update bowling
  const bowling = baseInnings.bowling.map((b) => ({ ...b }))
  let bowler = bowling.find((b) => b.bowlerName === ball.bowlerName)
  if (!bowler) {
    bowler = {
      bowlerName: ball.bowlerName,
      legalBalls: 0,
      overs: '0.0',
      maidens: 0,
      runs: 0,
      wickets: 0,
      economy: 0,
      wides: 0,
      noBalls: 0,
    }
    bowling.push(bowler)
  }
  if (ball.isLegal) bowler.legalBalls += 1
  if (ball.extraType === 'WIDE') bowler.wides += 1
  if (ball.extraType === 'NO_BALL') bowler.noBalls += 1
  bowler.runs += bowlerConceded
  if (isActualWicket && !isNonBowlerDismissal(ball.dismissalType)) bowler.wickets += 1
  bowler.overs = formatOvers(bowler.legalBalls)
  bowler.economy = bowler.legalBalls === 0 ? 0 : Number(((bowler.runs * 6) / bowler.legalBalls).toFixed(2))

  // Fall of wickets
  const fallOfWickets = [...baseInnings.fallOfWickets]
  if (isActualWicket) {
    const completedOvers = Math.max(0, ball.overNumber - 1)
    const ballInOver = ball.isLegal ? ball.ballNumber : Math.max(0, ball.ballNumber - 1)
    fallOfWickets.push({
      wicketNumber: wickets,
      score: totalRuns,
      batterName: ball.batterName,
      overNumber: ball.overNumber,
      ballNumber: ball.ballNumber,
      overDisplay: `${completedOvers}.${ballInOver}`,
      dismissal: formatDismissal(ball.dismissalType, ball.bowlerName),
    })
  }

  // Partnerships
  const partnerships = baseInnings.partnerships.map((p) => ({
    ...p,
    batters: [...p.batters],
    contributions: p.contributions.map((c) => ({ ...c })),
  }))
  let current = partnerships.length > 0 && partnerships[partnerships.length - 1]!.isCurrent
    ? partnerships[partnerships.length - 1]!
    : null
  if (!current) {
    current = {
      wicketNumber: baseInnings.wickets + 1,
      batters: [],
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      isCurrent: true,
      contributions: [],
    }
    partnerships.push(current)
  }
  current.runs += ball.totalRuns
  if (countsAsBallFaced) current.balls += 1
  if (batterRunDelta === 4) current.fours += 1
  if (batterRunDelta === 6) current.sixes += 1
  let contrib = current.contributions.find((c) => c.batterName === ball.batterName)
  if (!contrib) {
    contrib = { batterName: ball.batterName, runs: 0, balls: 0, fours: 0, sixes: 0 }
    current.contributions.push(contrib)
  }
  contrib.runs += batterRunDelta
  if (countsAsBallFaced) contrib.balls += 1
  if (batterRunDelta === 4) contrib.fours += 1
  if (batterRunDelta === 6) contrib.sixes += 1
  current.batters = [...current.contributions]
    .sort((a, b) => b.runs - a.runs || b.balls - a.balls)
    .slice(0, 2)
    .map((c) => c.batterName)
  if (isActualWicket) {
    current.isCurrent = false
  }

  const nextInnings: InningsScorecard = {
    ...baseInnings,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: legalBalls === 0 ? 0 : Number(((totalRuns * 6) / legalBalls).toFixed(2)),
    extras,
    batting,
    bowling,
    fallOfWickets,
    partnerships,
  }

  const innings = existingIdx >= 0
    ? scorecard.innings.map((item, idx) => (idx === existingIdx ? nextInnings : item))
    : [...scorecard.innings, nextInnings].sort((a, b) => a.inningsNumber - b.inningsNumber)

  return {
    ...scorecard,
    currentInnings: Math.max(scorecard.currentInnings, inningsNumber),
    innings,
  }
}
