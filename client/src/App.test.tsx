import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { ToastProvider } from './components/ToastProvider'

class MockWebSocket {
  static instances: MockWebSocket[] = []
  static OPEN = 1
  static CLOSED = 3

  url: string
  readyState = 0
  onopen: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  close = vi.fn(() => {
    this.readyState = MockWebSocket.CLOSED
  })

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }

  emitOpen() {
    this.readyState = MockWebSocket.OPEN
    this.onopen?.(new Event('open'))
  }

  emitMessage(data: unknown) {
    this.onmessage?.(new MessageEvent('message', { data: typeof data === 'string' ? data : JSON.stringify(data) }))
  }

  emitClose() {
    this.readyState = MockWebSocket.CLOSED
    this.onclose?.(new CloseEvent('close'))
  }
}

const baseMatch = {
  id: 'demo',
  title: 'India vs Australia - Live Showcase',
  teamA: 'India',
  teamB: 'Australia',
  battingTeam: 'India',
  bowlingTeam: 'Australia',
  cycleNumber: 1,
  currentInnings: 2,
  totalRuns: 18,
  wickets: 1,
  legalBalls: 6,
  lastSeq: 6,
  status: 'LIVE',
}

const baseBalls = [
  {
    seq: 6,
    innings: 2,
    overNumber: 1,
    ballNumber: 6,
    batterName: 'Kohli',
    bowlerName: 'Starc',
    batterRuns: 4,
    extraRuns: 0,
    totalRuns: 4,
    isLegal: true,
    isWicket: false,
    extraType: 'NONE',
    commentary: 'Crisp cover drive for four.',
    createdAt: '2026-12-27T12:00:00.000Z',
  },
]

const baseChat = [
  { id: 'c1', text: 'Great match!', createdAt: '2026-12-27T12:00:00.000Z', user: { name: 'Asha' } },
]

const baseLeaderboard = [
  { rank: 1, userId: 'u1', name: 'Asha', points: 10 },
]

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  )
}

function makeFakeJwt(expOffsetSeconds = 3600) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = btoa(JSON.stringify({ id: 'u-test', role: 'FAN', exp: Math.floor(Date.now() / 1000) + expOffsetSeconds }))
  return `${header}.${payload}.signature`
}

async function waitForMatchLoaded() {
  return screen.findByText('India vs Australia - Live Showcase', { selector: '.match-hero-head p' })
}

function renderApp() {
  return render(
    <ToastProvider>
      <App />
    </ToastProvider>,
  )
}

function setupDefaultFetch(overrides?: (url: string, init?: RequestInit) => Promise<Response> | null) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = String(input)
    if (overrides) {
      const custom = overrides(url, init)
      if (custom) return custom
    }
    if (url.endsWith('/api/matches')) return jsonResponse([baseMatch])
    if (url.includes('/balls?since=')) return jsonResponse(baseBalls)
    if (url.includes('/chat') && (!init?.method || init.method === 'GET')) return jsonResponse(baseChat)
    if (url.includes('/leaderboard')) return jsonResponse(baseLeaderboard)
    if (url.includes('/scorecard')) return jsonResponse({
      matchId: 'demo',
      title: baseMatch.title,
      teamA: 'India',
      teamB: 'Australia',
      status: 'LIVE',
      currentInnings: 2,
      innings: [{
        inningsNumber: 2,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        totalRuns: 18,
        wickets: 1,
        legalBalls: 6,
        overs: '1.0',
        runRate: 18,
        isLive: true,
        extras: { byes: 0, legByes: 0, wides: 0, noBalls: 0, penalty: 0, total: 0 },
        batting: [{ batterName: 'Kohli', runs: 18, balls: 6, fours: 2, sixes: 1, strikeRate: 300, isOut: false, dismissal: 'not out' }],
        bowling: [{ bowlerName: 'Starc', legalBalls: 6, overs: '1.0', maidens: 0, runs: 18, wickets: 1, economy: 18, wides: 0, noBalls: 0 }],
        fallOfWickets: [],
        partnerships: [],
      }],
    })
    if (url.includes('/predictions/me')) return jsonResponse({ nextUnlockedOver: 2, predictions: [] })
    return jsonResponse({ error: 'Not mocked' }, 404)
  })
}

describe('App', () => {
  beforeEach(() => {
    localStorage.clear()
    MockWebSocket.instances = []
    vi.stubGlobal('WebSocket', MockWebSocket)
    Element.prototype.scrollIntoView = vi.fn()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('renders live match details with dynamic innings badge and initializes WebSocket from last seq', async () => {
    setupDefaultFetch()
    renderApp()

    expect(await waitForMatchLoaded()).toBeInTheDocument()
    expect(screen.getByText('2nd innings')).toBeInTheDocument()
    expect(screen.getAllByText('1.0').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Crisp cover drive for four.')).toBeInTheDocument()

    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThan(0))
    const ws = MockWebSocket.instances[0]!
    expect(ws.url).toContain('since=6')

    act(() => {
      ws.emitOpen()
    })
    expect(screen.getByText('Live', { selector: '.connection-pill' })).toBeInTheDocument()
  })

  it('does not show LIVE badge when match status is COMPLETED', async () => {
    setupDefaultFetch((url) => {
      if (url.endsWith('/api/matches')) return jsonResponse([{ ...baseMatch, status: 'COMPLETED' }])
      if (url.includes('/scorecard')) return jsonResponse({
        matchId: 'demo',
        title: baseMatch.title,
        teamA: 'India',
        teamB: 'Australia',
        status: 'COMPLETED',
        currentInnings: 2,
        innings: [{
          inningsNumber: 2,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
          totalRuns: 18,
          wickets: 1,
          legalBalls: 6,
          overs: '1.0',
          runRate: 18,
          isLive: false,
          extras: { byes: 0, legByes: 0, wides: 0, noBalls: 0, penalty: 0, total: 0 },
          batting: [],
          bowling: [],
          fallOfWickets: [],
          partnerships: [],
        }],
      })
      return null
    })
    renderApp()

    expect(await waitForMatchLoaded()).toBeInTheDocument()
    expect(screen.queryByText('LIVE', { selector: '.live-badge' })).not.toBeInTheDocument()
    expect(screen.getAllByText('COMPLETED').length).toBeGreaterThanOrEqual(1)
  })

  it('shows empty match error state when backend fails and retries cleanly', async () => {
    let shouldFail = true
    setupDefaultFetch((url) => {
      if (url.endsWith('/api/matches') && shouldFail) return Promise.reject(new TypeError('Failed to fetch'))
      return null
    })
    renderApp()

    expect(await screen.findByText('No live matches')).toBeInTheDocument()
    expect(await screen.findByText('Could not load match data')).toBeInTheDocument()

    shouldFail = false
    fireEvent.click(screen.getByRole('button', { name: 'Refresh match centre' }))
    expect(await waitForMatchLoaded()).toBeInTheDocument()
  })

  it('validates auth modal fields, clears errors on tab switch, closes on Escape, and signs up/logs in', async () => {
    const token = makeFakeJwt()
    setupDefaultFetch((url, init) => {
      if (url.endsWith('/api/auth/signup') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        if (body.email === 'dup@example.com') return jsonResponse({ error: 'Email already registered' }, 409)
        return jsonResponse({ token, user: { id: 'u-new', name: body.name, email: body.email, role: 'FAN' } }, 201)
      }
      if (url.endsWith('/api/auth/login') && init?.method === 'POST') {
        return jsonResponse({ error: 'Invalid email or password' }, 401)
      }
      return null
    })
    renderApp()

    await waitForMatchLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    const dialog = screen.getByRole('dialog')

    // Invalid empty submit triggers field errors
    const form = dialog.querySelector('form')!
    fireEvent.submit(form)
    expect(await within(dialog).findByText('Email is required.')).toBeInTheDocument()
    expect(within(dialog).getByText('Password is required.')).toBeInTheDocument()

    // Switching tabs clears errors
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create account' }))
    expect(within(dialog).queryByText('Email is required.')).not.toBeInTheDocument()

    // Duplicate email -> 409
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Rohan' } })
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'dup@example.com' } })
    fireEvent.change(within(dialog).getByLabelText('Password'), { target: { value: 'Password123' } })
    fireEvent.submit(form)
    expect(await within(dialog).findByText('An account with this email already exists.')).toBeInTheDocument()

    // Successful signup
    fireEvent.change(within(dialog).getByLabelText(/^Email/), { target: { value: 'rohan@example.com' } })
    fireEvent.submit(form)
    expect(await screen.findByText('Account created successfully.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Logout
    fireEvent.click(screen.getAllByTitle('Sign out')[0]!)
    expect(await screen.findByText('Signed out successfully.')).toBeInTheDocument()

    // Escape closes modal
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('submits predictions, handles 409 conflict, and displays scored points', async () => {
    localStorage.setItem('krikbuzz_token', makeFakeJwt())
    localStorage.setItem('krikbuzz_name', 'Rohan')
    setupDefaultFetch((url, init) => {
      if (url.includes('/predictions/me')) {
        return jsonResponse({
          nextUnlockedOver: 2,
          predictions: [{ id: 'p0', overNumber: 1, bucket: 'ZERO_TO_FIVE', status: 'SCORED', points: 10 }],
        })
      }
      if (url.endsWith('/api/matches/demo/predictions') && init?.method === 'POST') {
        return jsonResponse({ id: 'p1', overNumber: 2, bucket: 'SIX_TO_TEN', status: 'PENDING', points: 0 }, 201)
      }
      return null
    })
    renderApp()

    await waitForMatchLoaded()
    expect(await screen.findByText('Over 1: 10 pts')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /6-10/ }))
    expect(await screen.findByText('Prediction submitted successfully.')).toBeInTheDocument()
    expect(screen.getByText('Over 2 locked (6-10)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /0-5/ })).toBeDisabled()
  })

  it('deduplicates chat messages with WebSocket broadcast and preserves input on moderation rejection', async () => {
    localStorage.setItem('krikbuzz_token', makeFakeJwt())
    localStorage.setItem('krikbuzz_name', 'Rohan')
    setupDefaultFetch((url, init) => {
      if (url.endsWith('/api/matches/demo/chat') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        if (body.text.includes('bad')) return jsonResponse({ error: 'Abusive content' }, 422)
        if (body.text.includes('spam')) return jsonResponse({ error: 'Too fast' }, 429)
        return jsonResponse({ id: 'c-new', text: body.text, user: { name: 'Rohan' } }, 201)
      }
      return null
    })
    renderApp()

    await waitForMatchLoaded()
    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThan(0))
    const ws = MockWebSocket.instances[0]!
    const input = screen.getByLabelText('Fan chat message')

    // Rejected by moderation (422) -> keeps input and does not show global match error alert
    fireEvent.change(input, { target: { value: 'bad message' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send chat message' }))
    expect(await screen.findByText('Your message was blocked by moderation.')).toBeInTheDocument()
    expect(screen.queryByText('Update unavailable')).not.toBeInTheDocument()
    expect(input).toHaveValue('bad message')

    // Rate limited (429) -> keeps input
    fireEvent.change(input, { target: { value: 'spam message' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send chat message' }))
    expect(await screen.findByText('Sending too quickly')).toBeInTheDocument()
    expect(input).toHaveValue('spam message')

    // Allowed message arrives via WS and HTTP -> deduplicated, input cleared
    act(() => {
      ws.emitMessage({ type: 'chat', message: { id: 'c-new', text: 'What a shot!', user: { name: 'Rohan' } } })
    })
    fireEvent.change(input, { target: { value: 'What a shot!' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send chat message' }))
    expect(await screen.findByText('Message sent successfully.')).toBeInTheDocument()
    expect(input).toHaveValue('')
    expect(screen.getAllByText('What a shot!')).toHaveLength(1)
  })

  it('handles Ask the Match supported, unsupported, and error responses', async () => {
    setupDefaultFetch((url, init) => {
      if (url.endsWith('/api/matches/demo/ask') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body))
        if (body.question.includes('weather')) {
          return jsonResponse({ answer: 'I cannot answer that from the available match data.' })
        }
        return jsonResponse({ answer: 'Kohli is the top scorer with 4 runs.' })
      }
      return null
    })
    renderApp()

    await waitForMatchLoaded()
    const input = screen.getByLabelText('Ask the match')

    fireEvent.change(input, { target: { value: 'Who is the top scorer?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask question' }))
    expect(await screen.findByText('Kohli is the top scorer with 4 runs.')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'What is the weather?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask question' }))
    expect(await screen.findByText('I cannot answer that from the available match data.')).toBeInTheDocument()
    expect(await screen.findByText('Information unavailable')).toBeInTheDocument()
  })

  it('handles live WebSocket deliveries, malformed frames, disconnect, and reconnect', async () => {
    setupDefaultFetch()
    renderApp()

    await waitForMatchLoaded()
    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThan(0))
    const ws = MockWebSocket.instances[0]!

    act(() => {
      ws.emitOpen()
      ws.emitMessage('{malformed-json')
      ws.emitMessage({
        type: 'ball',
        seq: 7,
        ball: {
          seq: 7,
          innings: 2,
          overNumber: 2,
          ballNumber: 1,
          batterName: 'Gill',
          bowlerName: 'Cummins',
          batterRuns: 6,
          extraRuns: 0,
          totalRuns: 6,
          isLegal: true,
          isWicket: false,
          extraType: 'NONE',
          commentary: 'Massive six over long-on!',
          createdAt: '2026-12-27T12:01:00.000Z',
        },
      })
      // Duplicate seq should be ignored
      ws.emitMessage({
        type: 'ball',
        seq: 7,
        ball: {
          seq: 7,
          innings: 2,
          overNumber: 2,
          ballNumber: 1,
          batterName: 'Gill',
          bowlerName: 'Cummins',
          batterRuns: 6,
          extraRuns: 0,
          totalRuns: 6,
          isLegal: true,
          isWicket: false,
          extraType: 'NONE',
          commentary: 'Massive six over long-on!',
          createdAt: '2026-12-27T12:01:00.000Z',
        },
      })
    })

    expect(await screen.findByText('Massive six over long-on!')).toBeInTheDocument()
    expect(screen.getAllByText('Massive six over long-on!')).toHaveLength(1)
    expect(screen.getByText('24', { selector: '.score-lockup strong' })).toBeInTheDocument()

    act(() => {
      ws.emitClose()
    })
    expect(screen.getByText('Reconnecting', { selector: '.connection-pill' })).toBeInTheDocument()
    expect(await screen.findByText('Live connection lost')).toBeInTheDocument()
  })
})
