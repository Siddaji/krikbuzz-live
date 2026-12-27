import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNotifications } from './components/toastContext'
import { Scorecard } from './components/Scorecard'
import { applyBallToScorecard, type ScorecardResponse } from './components/scorecardTypes'
import { RealMatchPanel } from './components/RealMatchPanel'

type Ball = {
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
  commentary: string | null
  createdAt: string
}

type Match = {
  id: string
  title: string
  teamA: string
  teamB: string
  battingTeam: string
  bowlingTeam: string
  cycleNumber?: number
  currentInnings?: number
  totalRuns: number
  wickets: number
  legalBalls: number
  lastSeq: number
  status: string
}

type PredictionRecord = {
  id: string
  overNumber: number
  bucket: 'ZERO_TO_FIVE' | 'SIX_TO_TEN' | 'ELEVEN_PLUS'
  status: 'PENDING' | 'SCORED'
  points: number
}

function formatBucket(bucket: PredictionRecord['bucket']) {
  if (bucket === 'ZERO_TO_FIVE') return '0-5'
  if (bucket === 'SIX_TO_TEN') return '6-10'
  return '11+'
}

function formatInnings(innings?: number) {
  const value = innings && innings > 0 ? innings : 1
  if (value === 1) return '1st innings'
  if (value === 2) return '2nd innings'
  if (value === 3) return '3rd innings'
  return `${value}th innings`
}

type LeaderboardRow = {
  rank: number
  userId: string
  name: string
  points: number
}

type ChatMessage = {
  id: string
  text: string
  createdAt?: string
  user: { name: string }
}

type IconName =
  | 'grid'
  | 'live'
  | 'target'
  | 'trophy'
  | 'spark'
  | 'bell'
  | 'send'
  | 'chevron'
  | 'search'

const API = import.meta.env.VITE_API_URL || ''
const suggestedQuestions = [
  'Who is the top scorer?',
  'How many total runs?',
  'What is the run rate?',
  'How many boundaries?',
]

class ApiRequestError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function userMessageForStatus(status: number, backendMessage?: string) {
  if (status === 400) return backendMessage || 'Invalid request. Please check your input.'
  if (status === 401) return backendMessage || 'Session expired. Please sign in again.'
  if (status === 403) return 'You do not have permission to perform this action.'
  if (status === 404) return 'The requested match or resource was not found.'
  if (status === 409) return backendMessage || 'This action conflicts with an existing record.'
  if (status === 422) return backendMessage || 'Your request was rejected by validation or moderation.'
  if (status === 429) return 'You are sending requests too quickly. Please wait and try again.'
  if (status === 502 || status === 503) return 'The service is temporarily unavailable. Please try again shortly.'
  if (status >= 500) return 'Something went wrong on our side. Please try again.'
  return backendMessage || 'Unable to complete the request.'
}

function isJwtExpired(value: string) {
  try {
    const payloadPart = value.split('.')[1]
    if (!payloadPart) return false
    const payload = JSON.parse(atob(payloadPart.replace(/-/g, '+').replace(/_/g, '/')))
    return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()
  } catch {
    return false
  }
}

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    live: <><circle cx="12" cy="12" r="3" /><path d="M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7" /></>,
    target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>,
    trophy: <><path d="M8 21h8M12 17v4M7 4h10v4a5 5 0 0 1-10 0V4Z" /><path d="M7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4" /></>,
    spark: <><path d="m12 3-1.7 5.3L5 10l5.3 1.7L12 17l1.7-5.3L19 10l-5.3-1.7L12 3Z" /><path d="M5 17l-.7 2.3L2 20l2.3.7L5 23l.7-2.3L8 20l-2.3-.7L5 17Z" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" /></>,
    send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

function teamCode(team: string) {
  const words = team.split(/\s+/).filter(Boolean)
  if (words.length === 1) return team.slice(0, 3).toUpperCase()
  return words.map((word) => word[0]).join('').slice(0, 3).toUpperCase()
}

export default function App() {
  const { notify } = useNotifications()
  const [match, setMatch] = useState<Match | null>(null)
  const [balls, setBalls] = useState<Ball[]>([])
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([])
  const [chat, setChat] = useState<ChatMessage[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [token, setToken] = useState(localStorage.getItem('krikbuzz_token') || '')
  const [userName, setUserName] = useState(localStorage.getItem('krikbuzz_name') || '')
  const [authOpen, setAuthOpen] = useState(false)
  const [authMode, setAuthMode] = useState<'signup' | 'login'>('login')
  const [authLoading, setAuthLoading] = useState(false)
  const [authErrors, setAuthErrors] = useState<{ name?: string; email?: string; password?: string }>({})
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' })
  const [chatText, setChatText] = useState('')
  const [chatSending, setChatSending] = useState(false)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [asking, setAsking] = useState(false)
  const [connection, setConnection] = useState<'connecting' | 'live' | 'offline'>('connecting')
  const [selectedPrediction, setSelectedPrediction] = useState<string | null>(null)
  const [predictionSubmitted, setPredictionSubmitted] = useState(false)
  const [predictionLoading, setPredictionLoading] = useState(false)
  const [predictionMessage, setPredictionMessage] = useState('')
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([])
  const [nextUnlockedOver, setNextUnlockedOver] = useState<number | null>(null)
  const [activeNav, setActiveNav] = useState('Overview')
  const [searchQuery, setSearchQuery] = useState('')
  const [matchSource, setMatchSource] = useState<'SIMULATOR' | 'REAL'>('SIMULATOR')
  const [scorecard, setScorecard] = useState<ScorecardResponse | null>(null)
  const [scorecardLoading, setScorecardLoading] = useState(true)
  const [scorecardError, setScorecardError] = useState('')

  const socketRef = useRef<WebSocket | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const lastSeqRef = useRef(0)
  const connectionWasLiveRef = useRef(false)
  const refreshErrorRef = useRef('')
  const tokenRef = useRef(token)
  useEffect(() => { tokenRef.current = token }, [token])

  const clearSession = useCallback(() => {
    setToken('')
    setUserName('')
    setMyPredictions([])
    setSelectedPrediction(null)
    setPredictionSubmitted(false)
    setPredictionMessage('')
    localStorage.removeItem('krikbuzz_token')
    localStorage.removeItem('krikbuzz_name')
  }, [])

  const api = useCallback(async (path: string, options: RequestInit = {}) => {
    const activeToken = tokenRef.current
    try {
      if (activeToken && isJwtExpired(activeToken) && !path.startsWith('/api/auth/')) {
        clearSession()
        notify('warning', 'Session expired', 'Session expired. Please sign in again.')
        throw new ApiRequestError(401, 'Session expired. Please sign in again.')
      }
      const response = await fetch(`${API}${path}`, {
        ...options,
        headers: {
          'content-type': 'application/json',
          ...(activeToken ? { authorization: `Bearer ${activeToken}` } : {}),
          ...options.headers,
        },
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (response.status === 401 && !path.startsWith('/api/auth/')) {
          if (activeToken) {
            clearSession()
            notify('warning', 'Session expired', 'Session expired. Please sign in again.')
          }
          throw new ApiRequestError(401, 'Session expired. Please sign in again.')
        }
        throw new ApiRequestError(response.status, userMessageForStatus(response.status, body.error))
      }
      return body
    } catch (caught) {
      if (caught instanceof ApiRequestError) throw caught
      throw new ApiRequestError(0, 'Unable to connect to the server. Check your network connection.')
    }
  }, [clearSession, notify])

  const fetchMyPredictions = useCallback(async (matchId: string) => {
    if (!tokenRef.current) {
      setMyPredictions([])
      return
    }
    try {
      const data = await api(`/api/matches/${matchId}/predictions/me`) as {
        nextUnlockedOver?: number
        predictions?: PredictionRecord[]
      }
      if (typeof data.nextUnlockedOver === 'number') setNextUnlockedOver(data.nextUnlockedOver)
      if (Array.isArray(data.predictions)) setMyPredictions(data.predictions)
    } catch {
      // Non-fatal: predictions panel will still handle submission errors directly.
    }
  }, [api])

  const fetchLeaderboard = useCallback(async (matchId: string) => {
    try {
      const rows = await api(`/api/matches/${matchId}/leaderboard`)
      setLeaderboard(rows)
    } catch {
      // Keep existing leaderboard on transient background errors.
    }
  }, [api])

  const fetchScorecard = useCallback(async (matchId: string, showLoading = false) => {
    if (showLoading) setScorecardLoading(true)
    try {
      const data = await api(`/api/matches/${matchId}/scorecard`) as ScorecardResponse
      setScorecard(data)
      setScorecardError('')
    } catch (caught) {
      const message = caught instanceof Error && caught.message
        ? caught.message
        : 'Could not load scorecard.'
      setScorecardError(message)
    } finally {
      setScorecardLoading(false)
    }
  }, [api])

  const refresh = useCallback(async (matchId = 'demo') => {
    try {
      const matches = await api('/api/matches')
      const selected = matches.find((item: Match) => item.id === matchId) as Match | undefined
      if (!selected) throw new ApiRequestError(404, 'Could not load match data. Please try again.')
      setMatch(selected)
      const [latestBalls, history, board] = await Promise.all([
        api(`/api/matches/${matchId}/balls?since=0`) as Promise<Ball[]>,
        api(`/api/matches/${matchId}/chat`) as Promise<ChatMessage[]>,
        api(`/api/matches/${matchId}/leaderboard`) as Promise<LeaderboardRow[]>,
      ])
      if (latestBalls.length > 0) {
        const maxSeq = latestBalls.reduce((max, item) => Math.max(max, item.seq), 0)
        lastSeqRef.current = Math.max(lastSeqRef.current, maxSeq)
      }
      setBalls(latestBalls.slice(-24).reverse())
      setChat(history.slice(-80))
      setLeaderboard(board)
      void fetchScorecard(matchId)
      if (tokenRef.current) await fetchMyPredictions(matchId)
      setError('')
      refreshErrorRef.current = ''
    } catch (caught) {
      const message = caught instanceof Error && caught.message
        ? caught.message
        : 'Could not load match data. Please try again.'
      setError(message)
      if (refreshErrorRef.current !== message) {
        refreshErrorRef.current = message
        notify('error', 'Could not load match data', message)
      }
    } finally {
      setLoading(false)
    }
  }, [api, fetchMyPredictions, fetchScorecard, notify])

  const matchId = match?.id

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh() }, 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  useEffect(() => {
    if (!matchId) return
    const interval = window.setInterval(() => {
      void fetchLeaderboard(matchId)
      if (tokenRef.current) void fetchMyPredictions(matchId)
    }, 15000)
    return () => window.clearInterval(interval)
  }, [matchId, fetchLeaderboard, fetchMyPredictions])

  useEffect(() => {
    if (!matchId || !token) return
    const timer = window.setTimeout(() => { void fetchMyPredictions(matchId) }, 0)
    return () => window.clearTimeout(timer)
  }, [matchId, token, fetchMyPredictions])

  useEffect(() => {
    if (!matchId) return
    let stopped = false

    const connect = () => {
      if (stopped) return
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const configured = import.meta.env.VITE_WS_URL
      const socketUrl = configured
        ? `${configured}/ws?matchId=${matchId}&since=${lastSeqRef.current}`
        : `${protocol}//${location.host}/ws?matchId=${matchId}&since=${lastSeqRef.current}`
      setConnection('connecting')
      const socket = new WebSocket(socketUrl)
      socketRef.current = socket
      socket.onopen = () => {
        if (stopped) return
        setConnection('live')
        if (connectionWasLiveRef.current) {
          notify('success', 'Live connection restored', 'Missed match updates are replaying automatically.')
          void fetchScorecard(matchId)
        }
        connectionWasLiveRef.current = true
      }
      socket.onclose = () => {
        if (stopped) return
        setConnection('offline')
        if (connectionWasLiveRef.current) {
          notify('warning', 'Live connection lost', 'Reconnecting and replaying missed updates...')
        }
        reconnectTimerRef.current = window.setTimeout(connect, 1500)
      }
      socket.onmessage = (event) => {
        let delivery: {
          type?: string
          seq?: number
          ball?: Ball
          message?: ChatMessage
        }
        try {
          delivery = JSON.parse(event.data)
        } catch {
          return
        }
        if (delivery.type === 'ball' && delivery.ball && typeof delivery.seq === 'number') {
          const seq = delivery.seq
          const ball = delivery.ball
          if (seq <= lastSeqRef.current) return
          lastSeqRef.current = seq
          if (ball.isWicket) notify('error', 'Wicket!', `${ball.batterName} is dismissed on ball ${ball.overNumber}.${ball.ballNumber}.`, 3500)
          else if (ball.batterRuns === 6) notify('success', 'Six!', `${ball.batterName} hits a six.`, 3500)
          else if (ball.batterRuns === 4) notify('info', 'Boundary!', `${ball.batterName} finds the boundary.`, 3500)
          setBalls((current) => {
            if (current.some((item) => item.seq === seq)) return current
            return [ball, ...current].slice(0, 24)
          })
          setMatch((current) => {
            if (!current || seq <= current.lastSeq) return current
            return {
              ...current,
              totalRuns: current.totalRuns + ball.totalRuns,
              wickets: current.wickets + (ball.isWicket ? 1 : 0),
              legalBalls: current.legalBalls + (ball.isLegal ? 1 : 0),
              lastSeq: seq,
            }
          })
          setScorecard((current) => (current ? applyBallToScorecard(current, ball) : current))
          setNextUnlockedOver((current) => {
            const unlocked = ball.overNumber + 1
            return current === null ? unlocked : Math.max(current, unlocked)
          })
          if (ball.isLegal && ball.ballNumber === 6) {
            void fetchLeaderboard(matchId)
            if (tokenRef.current) void fetchMyPredictions(matchId)
          }
        } else if (delivery.type === 'chat' && delivery.message) {
          const incoming = delivery.message
          setChat((current) =>
            current.some((item) => item.id === incoming.id)
              ? current
              : [...current, incoming].slice(-80),
          )
        }
      }
    }

    connect()
    return () => {
      stopped = true
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current)
      socketRef.current?.close()
    }
  }, [matchId, fetchLeaderboard, fetchMyPredictions, fetchScorecard, notify])

  useEffect(() => {
    if (!authOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAuthOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [authOpen])

  const overs = useMemo(
    () => `${Math.floor((match?.legalBalls || 0) / 6)}.${(match?.legalBalls || 0) % 6}`,
    [match?.legalBalls],
  )
  const runRate = useMemo(
    () => match && match.legalBalls > 0
      ? ((match.totalRuns * 6) / match.legalBalls).toFixed(2)
      : '0.00',
    [match],
  )
  const activeOver = useMemo(
    () => Math.floor((match?.legalBalls || 0) / 6) + 1,
    [match?.legalBalls],
  )
  const nextOver = useMemo(() => {
    if (nextUnlockedOver !== null) return Math.max(activeOver, nextUnlockedOver)
    const activeOverStarted = balls.some((ball) => ball.overNumber === activeOver)
    return activeOver + (activeOverStarted ? 1 : 0)
  }, [activeOver, balls, nextUnlockedOver])

  const currentOverPrediction = useMemo(
    () => myPredictions.find((item) => item.overNumber === nextOver) ?? null,
    [myPredictions, nextOver],
  )
  const latestScoredPrediction = useMemo(
    () => myPredictions.find((item) => item.status === 'SCORED') ?? null,
    [myPredictions],
  )
  const effectiveSelectedPrediction = currentOverPrediction
    ? formatBucket(currentOverPrediction.bucket)
    : selectedPrediction
  const isPredictionLocked = Boolean(currentOverPrediction) || predictionSubmitted

  const prevNextOverRef = useRef<number | null>(null)
  useEffect(() => {
    if (prevNextOverRef.current !== null && prevNextOverRef.current !== nextOver) {
      setSelectedPrediction(null)
      setPredictionSubmitted(false)
      setPredictionMessage('')
    }
    prevNextOverRef.current = nextOver
  }, [nextOver])
  const topBatters = useMemo(() => {
    const totals = new Map<string, number>()
    balls.forEach((ball) => {
      totals.set(ball.batterName, (totals.get(ball.batterName) || 0) + ball.batterRuns)
    })
    return Array.from(totals.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
  }, [balls])

  async function authenticate(mode: 'signup' | 'login', event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (authLoading) return
    const name = authForm.name.trim()
    const email = authForm.email.trim()
    const password = authForm.password
    const errors: { name?: string; email?: string; password?: string } = {}
    if (mode === 'signup' && name.length < 2) errors.name = 'Enter at least 2 characters.'
    if (!email) errors.email = 'Email is required.'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address.'
    if (!password) errors.password = 'Password is required.'
    else if (password.length < 8) errors.password = 'Password must be at least 8 characters.'
    setAuthErrors(errors)
    if (Object.keys(errors).length) {
      notify('warning', 'Check your details', 'Complete the highlighted fields before continuing.')
      return
    }
    setAuthLoading(true)
    try {
      const body = await api(`/api/auth/${mode}`, {
        method: 'POST',
        body: JSON.stringify({
          ...(mode === 'signup' ? { name } : {}),
          email,
          password,
        }),
      })
      setToken(body.token)
      setUserName(body.user.name)
      tokenRef.current = body.token
      localStorage.setItem('krikbuzz_token', body.token)
      localStorage.setItem('krikbuzz_name', body.user.name)
      setAuthOpen(false)
      setAuthErrors({})
      setAuthForm({ name: '', email: '', password: '' })
      setError('')
      notify(
        'success',
        mode === 'signup' ? 'Account created successfully.' : "Welcome back! You're signed in.",
        mode === 'signup' ? 'Welcome to Krikbuzz Live.' : 'You can now submit predictions and join fan chat.',
      )
      if (match?.id) void fetchMyPredictions(match.id)
    } catch (caught) {
      const status = caught instanceof ApiRequestError ? caught.status : 0
      const message = caught instanceof Error ? caught.message : 'Authentication failed'
      if (status === 409) setAuthErrors({ email: 'An account with this email already exists.' })
      if (status === 401) setAuthErrors({ email: 'Check your email.', password: 'Incorrect email or password.' })
      if (status === 400) setAuthErrors({ email: 'Invalid email address or credentials.' })
      notify(status === 429 ? 'warning' : 'error', mode === 'signup' ? 'Account not created' : 'Sign in failed', message)
    } finally {
      setAuthLoading(false)
    }
  }

  async function predict(bucket: string) {
    if (!token) {
      setAuthMode('login')
      setAuthOpen(true)
      notify('warning', 'Sign in required', 'Please sign in to submit a prediction.')
      return
    }
    if (isPredictionLocked || predictionLoading || !match) return
    setPredictionLoading(true)
    try {
      const prediction = await api(`/api/matches/${match.id}/predictions`, {
        method: 'POST',
        body: JSON.stringify({ bucket }),
      }) as PredictionRecord
      setSelectedPrediction(bucket)
      setPredictionSubmitted(true)
      setNextUnlockedOver(prediction.overNumber)
      setMyPredictions((current) => [
        prediction,
        ...current.filter((item) => item.overNumber !== prediction.overNumber),
      ])
      setPredictionMessage(`Locked for over ${prediction.overNumber}`)
      setError('')
      notify(
        'success',
        'Prediction submitted successfully.',
        `Your prediction has been locked for over ${prediction.overNumber}.`,
      )
    } catch (caught) {
      const status = caught instanceof ApiRequestError ? caught.status : 0
      const message = caught instanceof Error ? caught.message : 'Prediction failed'
      setPredictionMessage(message)
      if (status === 409) {
        notify('warning', 'Prediction locked', message)
        void fetchMyPredictions(match.id)
      } else {
        notify(status === 429 ? 'warning' : 'error', 'Unable to submit prediction', message)
      }
    } finally {
      setPredictionLoading(false)
    }
  }

  async function sendChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (chatSending) return
    if (!chatText.trim()) {
      notify('warning', 'Message cannot be empty', 'Write a message before sending.')
      return
    }
    if (chatText.length > 500) {
      notify('warning', 'Message is too long', 'Keep your message within 500 characters.')
      return
    }
    if (!token) {
      setAuthMode('login')
      setAuthOpen(true)
      notify('warning', 'Sign in required', 'Please sign in to send messages.')
      return
    }
    setChatSending(true)
    try {
      const message = await api(`/api/matches/${match?.id}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text: chatText }),
      }) as ChatMessage
      setChat((current) =>
        current.some((item) => item.id === message.id)
          ? current
          : [...current, message].slice(-80),
      )
      setChatText('')
      setError('')
      notify('success', 'Message sent successfully.', 'Your message is visible in the match room.')
    } catch (caught) {
      const status = caught instanceof ApiRequestError ? caught.status : 0
      const message = caught instanceof Error ? caught.message : 'Chat message failed'
      if (status === 422) notify('error', 'Your message was blocked by moderation.', 'Please keep fan chat respectful and on-topic.')
      else if (status === 429) notify('warning', 'Sending too quickly', 'Wait a few seconds before sending another message.')
      else notify('error', 'Unable to send message', message)
    } finally {
      setChatSending(false)
    }
  }

  async function askMatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (asking) return
    if (!question.trim()) {
      notify('warning', 'Please enter a question', 'Ask about scores, runs, wickets or recent deliveries.')
      return
    }
    setAsking(true)
    setAnswer('')
    try {
      const result = await api(`/api/matches/${match?.id}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question }),
      })
      setAnswer(result.answer)
      if (result.answer === 'I cannot answer that from the available match data.') {
        notify('warning', 'Information unavailable', 'That question cannot be answered from this match data.')
      } else {
        notify('success', 'Answer generated successfully', 'The response uses the current match data.')
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Unable to answer'
      setAnswer('')
      notify('error', 'Unable to answer that question', message)
    } finally {
      setAsking(false)
    }
  }

  function navigate(label: string, selector?: string) {
    setActiveNav(label)
    if (selector) document.querySelector(selector)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const query = searchQuery.trim().toLowerCase()
    if (!query) {
      notify('warning', 'Enter a search term', 'Search for a team, player or match.')
      return
    }
    if (query.includes('leader')) navigate('Leaderboard', '#leaderboard')
    else if (query.includes('predict')) navigate('Predictions', '#predictions')
    else if (query.includes('chat')) navigate('Match Assistant', '#chat')
    else if (query.includes('assistant') || query.includes('ask')) navigate('Match Assistant', '#assistant')
    else navigate('Live matches', '#live-match')
  }

  function logout() {
    clearSession()
    setError('')
    notify('info', 'Signed out successfully.', 'You can continue viewing the live match.')
  }

  if (loading) {
    return (
      <main className="app-loading">
        <aside className="sidebar skeleton-sidebar" />
        <section className="loading-main">
          <div className="skeleton skeleton-line short" />
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-score" />
          <div className="loading-grid">
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        </section>
      </main>
    )
  }

  if (!match) {
    return (
      <main className="app-empty">
        <div className="empty-match-card">
          <span className="empty-match-icon">K</span>
          <p className="eyebrow">MATCH CENTRE</p>
          <h1>No live matches</h1>
          <p>There is no match available right now. Try refreshing or check again shortly.</p>
          <button type="button" onClick={() => { setLoading(true); void refresh() }}>Refresh match centre</button>
        </div>
      </main>
    )
  }

  const battingTeam = match?.battingTeam || match?.teamA || 'Team'
  const bowlingTeam = match?.bowlingTeam || match?.teamB || 'Team'

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <button className="brand" type="button" onClick={() => navigate('Overview', '#overview')} aria-label="Krikbuzz Live overview">
          <span className="brand-symbol"><span>K</span></span>
          <span className="brand-name">KRiKBUZZ<small>LIVE</small></span>
        </button>

        <nav className="side-nav" aria-label="Primary navigation">
          {[
            ['Overview', 'grid', '#overview'],
            ['Live matches', 'live', '#live-match'],
            ['Scorecard', 'grid', '#scorecard'],
            ['Predictions', 'target', '#predictions'],
            ['Leaderboard', 'trophy', '#leaderboard'],
            ['Match Assistant', 'spark', '#assistant'],
          ].map(([label, icon, selector]) => (
            <button
              type="button"
              className={`nav-item ${activeNav === label ? 'active' : ''}`}
              key={label}
              onClick={() => navigate(label, selector)}
            >
              <Icon name={icon as IconName} size={19} />
              <span>{label}</span>
              {label === 'Live matches' && match.status === 'LIVE' && <i className="nav-live" />}
            </button>
          ))}
        </nav>

        <div className="sidebar-match">
          <div className={`sidebar-live ${match.status !== 'LIVE' ? 'not-live' : ''}`}><i /> {match.status === 'LIVE' ? 'LIVE' : 'MATCH'}</div>
          <strong>{match?.title}</strong>
          <div className="sidebar-score"><span>{match?.totalRuns || 0}/{match?.wickets || 0}</span><small>{overs} ov</small></div>
        </div>

        {token ? (
          <button className="profile-card" type="button" onClick={logout} title="Sign out">
            <span className="avatar">{initials(userName || 'Fan')}</span>
            <span><strong>{userName || 'Fan'}</strong><small>Signed in</small></span>
            <Icon name="chevron" size={16} />
          </button>
        ) : (
          <button className="profile-card sign-in-card" type="button" onClick={() => { setAuthMode('login'); setAuthOpen(true) }}>
            <span className="avatar">KP</span>
            <span><strong>Join Krikbuzz</strong><small>Sign in or create account</small></span>
            <Icon name="chevron" size={16} />
          </button>
        )}
      </aside>

      <div className="workspace">
        <header className="topbar">
          <form className="search-box" onSubmit={submitSearch}>
            <Icon name="search" size={18} />
            <input aria-label="Search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search matches, teams or players" />
            <kbd>⌘ K</kbd>
          </form>
          <div className="topbar-actions">
            <div className={`connection-pill ${connection}`}><i /> {connection === 'live' ? 'Live' : connection === 'offline' ? 'Reconnecting' : 'Connecting'}</div>
            <button className="icon-button" type="button" aria-label="Notifications" onClick={() => notify('info', 'No new notifications', 'Match updates will appear here.')}><Icon name="bell" size={19} /><span /></button>
            {token ? (
              <button className="top-avatar" type="button" onClick={logout} title="Sign out">{initials(userName || 'Fan')}</button>
            ) : (
              <button className="top-signin" type="button" onClick={() => { setAuthMode('login'); setAuthOpen(true) }}>Sign in</button>
            )}
          </div>
        </header>

        <main className="content">
          {error && (
            <div className="alert" role="alert">
              <strong>Update unavailable</strong>
              <span>{error}</span>
              <button type="button" onClick={() => setError('')} aria-label="Dismiss">×</button>
            </div>
          )}

          <section id="overview" className="welcome-row">
            <div>
              <p className="eyebrow">MATCH CENTRE <span>•</span> TODAY</p>
              <h1>Good evening, {userName ? userName.split(' ')[0] : 'cricket fan'}.</h1>
            </div>
            <div className="source-switcher" role="tablist" aria-label="Match data source">
              <button
                type="button"
                role="tab"
                aria-selected={matchSource === 'SIMULATOR'}
                className={matchSource === 'SIMULATOR' ? 'active' : ''}
                onClick={() => setMatchSource('SIMULATOR')}
              >
                Demo Simulator
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={matchSource === 'REAL'}
                className={matchSource === 'REAL' ? 'active' : ''}
                onClick={() => setMatchSource('REAL')}
              >
                Real Match
              </button>
            </div>
          </section>

          {matchSource === 'REAL' ? (
            <RealMatchPanel />
          ) : (
          <>
          <section id="live-match" className="match-hero">
            <div className="match-hero-head">
              <div>
                {match.status === 'LIVE' ? <span className="live-badge"><i /> LIVE</span> : <span className="live-badge completed"><i /> {match.status}</span>}
                <span className="source-badge simulator">SIMULATOR</span>
                <p>{match?.title}</p>
              </div>
              <div className="innings-label">{formatInnings(match.currentInnings)}</div>
            </div>

            <div className="scoreboard">
              <div className="team-block batting">
                <div className="team-monogram batting-monogram">{teamCode(battingTeam)}</div>
                <div className="team-copy">
                  <span>Batting</span>
                  <strong>{battingTeam}</strong>
                </div>
              </div>

              <div className="score-lockup" key={`${match?.totalRuns}-${match?.wickets}`}>
                <strong>{match?.totalRuns || 0}</strong>
                <span>/</span>
                <b>{match?.wickets || 0}</b>
              </div>

              <div className="team-block bowling">
                <div className="team-copy">
                  <span>Bowling</span>
                  <strong>{bowlingTeam}</strong>
                </div>
                <div className="team-monogram bowling-monogram">{teamCode(bowlingTeam)}</div>
              </div>
            </div>

            <div className="score-stats">
              <div><span>Overs</span><strong>{overs}</strong></div>
              <div><span>Run rate</span><strong>{runRate}</strong></div>
              <div><span>Last ball</span><strong>{balls[0] ? `${balls[0].totalRuns}${balls[0].isWicket ? 'W' : ''}` : '—'}</strong></div>
              <div><span>Match status</span><strong className={match.status === 'LIVE' ? 'status-green' : ''}>{match.status}</strong></div>
            </div>
          </section>

          <div className="dashboard-grid">
            <section className="main-stack">
              <article id="commentary" className="surface commentary-card">
                <div className="section-head">
                  <div>
                    <p className="section-kicker">LIVE COVERAGE</p>
                    <h2>Ball by ball</h2>
                  </div>
                  <button type="button" className="text-action" onClick={() => navigate('Live matches', '#live-match')}>View match <Icon name="chevron" size={15} /></button>
                </div>
                <div className="delivery-list" aria-live="polite">
                  {balls.length === 0 ? (
                    <div className="empty-state"><strong>Waiting for the first delivery</strong><span>The live feed will update automatically.</span></div>
                  ) : balls.slice(0, 8).map((ball, index) => {
                    const isSix = ball.batterRuns === 6
                    const isFour = ball.batterRuns === 4
                    const isExtra = ball.extraType !== 'NONE'
                    return (
                      <div
                        className={`delivery-row ${ball.isWicket ? 'wicket' : ''} ${isSix ? 'six' : ''} ${isFour ? 'four' : ''}`}
                        key={ball.seq}
                        style={{ animationDelay: `${Math.min(index * 35, 210)}ms` }}
                      >
                        <div className="over-chip">
                          <strong>{ball.overNumber}.{ball.ballNumber}</strong>
                          <span>{ball.isLegal ? 'LEGAL' : 'EXTRA'}</span>
                        </div>
                        <div className={`delivery-result ${ball.isWicket ? 'wicket' : isSix ? 'six' : isFour ? 'four' : isExtra ? 'extra' : ''}`}>
                          {ball.isWicket ? 'W' : isExtra ? ball.extraType.replace('_', ' ') : ball.totalRuns}
                        </div>
                        <div className="delivery-copy">
                          <p><strong>{ball.bowlerName}</strong> <span>to</span> <strong>{ball.batterName}</strong></p>
                          <div>{ball.commentary || 'Commentary is being prepared.'}</div>
                        </div>
                        <time>{ball.createdAt ? new Date(ball.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</time>
                      </div>
                    )
                  })}
                </div>
              </article>

              <article className="surface performers-card">
                <div className="section-head">
                  <div><p className="section-kicker">FROM THE LATEST FEED</p><h2>Top performers</h2></div>
                </div>
                {topBatters.length === 0 ? (
                  <div className="empty-state compact">No batting data available yet.</div>
                ) : (
                  <div className="performer-grid">
                    {topBatters.map(([name, runs], index) => (
                      <div className="performer" key={name}>
                        <span className="performer-avatar">{initials(name)}</span>
                        <div><strong>{name}</strong><span>{index === 0 ? 'Highest in feed' : 'Batter'}</span></div>
                        <b>{runs}<small> RUNS</small></b>
                      </div>
                    ))}
                  </div>
                )}
              </article>
            </section>

            <aside className="side-stack">
              <article id="predictions" className="surface prediction-card-large">
                <div className="section-head">
                  <div><p className="section-kicker">NEXT OVER</p><h2>Predict runs</h2></div>
                  <span className={`prediction-status ${isPredictionLocked ? 'submitted' : ''}`}>
                    {isPredictionLocked ? 'Locked' : 'Open'}
                  </span>
                </div>
                <div className="prediction-options">
                  {['0-5', '6-10', '11+'].map((bucket) => (
                    <button
                      type="button"
                      key={bucket}
                      className={effectiveSelectedPrediction === bucket ? 'selected' : ''}
                      onClick={() => void predict(bucket)}
                      disabled={isPredictionLocked || predictionLoading}
                      aria-pressed={effectiveSelectedPrediction === bucket}
                    >
                      <strong>{bucket}</strong>
                      <span>runs</span>
                      {effectiveSelectedPrediction === bucket && <i>{currentOverPrediction?.status === 'SCORED' ? `+${currentOverPrediction.points} pts` : 'Selected'}</i>}
                    </button>
                  ))}
                </div>
                <div className="prediction-note">
                  <span>
                    {predictionLoading
                      ? 'Submitting prediction...'
                      : isPredictionLocked
                        ? `Over ${nextOver} locked (${effectiveSelectedPrediction ?? ''})`
                        : `Over ${nextOver} is open`}
                  </span>
                  {latestScoredPrediction ? (
                    <strong>Over {latestScoredPrediction.overNumber}: {latestScoredPrediction.points} pts</strong>
                  ) : predictionMessage ? (
                    <strong>{predictionMessage}</strong>
                  ) : null}
                </div>
              </article>

              <article id="leaderboard" className="surface leaderboard-card">
                <div className="section-head">
                  <div><p className="section-kicker">FAN TABLE</p><h2>Leaderboard</h2></div>
                  <button type="button" className="text-action" onClick={() => notify('info', 'Leaderboard is live', 'Rankings update after every completed over.')}>View info <Icon name="chevron" size={15} /></button>
                </div>
                {leaderboard.length === 0 ? (
                  <div className="empty-state compact">No points scored yet.</div>
                ) : (
                  <div className="leaderboard">
                    {leaderboard.slice(0, 5).map((row) => (
                      <div className="leader-row" key={row.userId}>
                        <span className={`rank rank-${row.rank}`}>{row.rank}</span>
                        <span className="leader-avatar">{initials(row.name)}</span>
                        <strong>{row.name}</strong>
                        <b>{row.points}<small> pts</small></b>
                      </div>
                    ))}
                  </div>
                )}
              </article>

              <article id="assistant" className="surface assistant-card">
                <div className="assistant-head">
                  <span className="assistant-icon"><Icon name="spark" size={22} /></span>
                  <div><p>MATCH ASSISTANT</p><h2>Ask the match</h2></div>
                </div>
                <form className="assistant-form" onSubmit={askMatch}>
                  <input
                    aria-label="Ask the match"
                    value={question}
                    onChange={(event) => setQuestion(event.target.value)}
                    placeholder="Ask about the match..."
                    maxLength={500}
                  />
                  <button type="submit" disabled={asking || !question.trim()} aria-label="Ask question">
                    {asking ? <span className="spinner" /> : <Icon name="send" size={17} />}
                  </button>
                </form>
                <div className="suggested">
                  {suggestedQuestions.map((item) => (
                    <button type="button" key={item} onClick={() => setQuestion(item)}>{item}</button>
                  ))}
                </div>
                {asking && (
                  <div className="thinking" aria-live="polite">
                    <span /><span /><span /><b>Reading match data</b>
                  </div>
                )}
                {answer && !asking && <div className="answer" aria-live="polite"><span>Match insight</span><p>{answer}</p></div>}
              </article>
            </aside>
          </div>

          <Scorecard
            scorecard={scorecard}
            loading={scorecardLoading}
            error={scorecardError}
            onRetry={() => void fetchScorecard(match.id, true)}
          />

          <article id="chat" className="surface chat-card">
            <div className="section-head">
              <div><p className="section-kicker">MATCH ROOM</p><h2>Fan chat</h2></div>
              <span className="recent-count">{chat.length} recent</span>
            </div>
            <div className="chat-layout">
              <div className="chat-messages" aria-live="polite">
                {chat.length === 0 ? (
                  <div className="empty-state"><strong>Start the conversation</strong><span>Share the moment with other fans.</span></div>
                ) : chat.map((message) => (
                  <div className="chat-message" key={message.id}>
                    <span className="chat-avatar">{initials(message.user?.name || 'Fan')}</span>
                    <div>
                      <p><strong>{message.user?.name || 'Fan'}</strong><time>{message.createdAt ? new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</time></p>
                      <span>{message.text}</span>
                    </div>
                  </div>
                ))}
              </div>
              <form className="chat-compose" onSubmit={sendChat}>
                <input
                  aria-label="Fan chat message"
                  value={chatText}
                  onChange={(event) => setChatText(event.target.value)}
                  maxLength={500}
                  placeholder={token ? 'Message the match room...' : 'Sign in to join the conversation'}
                />
                <div className="chat-character-count">{chatText.length}/500</div>
                <button type="submit" disabled={chatSending || !chatText.trim()} aria-label="Send chat message">
                  {chatSending ? <span className="spinner" /> : <Icon name="send" size={18} />}
                </button>
              </form>
            </div>
          </article>
          </>
          )}
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {[
          ['Overview', 'grid', '#overview'],
          ['Live', 'live', '#live-match'],
          ['Predict', 'target', '#predictions'],
          ['Ranks', 'trophy', '#leaderboard'],
          ['Ask', 'spark', '#assistant'],
        ].map(([label, icon, selector]) => (
          <button type="button" key={label} className={activeNav === label || (label === 'Live' && activeNav === 'Live matches') ? 'active' : ''} onClick={() => navigate(label === 'Live' ? 'Live matches' : label, selector)}>
            <Icon name={icon as IconName} size={18} /><span>{label}</span>
          </button>
        ))}
      </nav>

      {authOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setAuthOpen(false)}>
          <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <button className="modal-close" type="button" onClick={() => setAuthOpen(false)} aria-label="Close">×</button>
            <div className="auth-brand"><span>K</span><strong>KRiKBUZZ LIVE</strong></div>
            <h2 id="auth-title">{authMode === 'signup' ? 'Create your account' : 'Welcome back'}</h2>
            <p>{authMode === 'signup' ? 'Join predictions and live fan chat.' : 'Sign in to continue with the match.'}</p>
            <div className="auth-tabs">
              <button type="button" className={authMode === 'login' ? 'active' : ''} onClick={() => { setAuthMode('login'); setAuthErrors({}) }}>Sign in</button>
              <button type="button" className={authMode === 'signup' ? 'active' : ''} onClick={() => { setAuthMode('signup'); setAuthErrors({}) }}>Create account</button>
            </div>
            <form noValidate onSubmit={(event) => void authenticate(authMode, event)}>
              {authMode === 'signup' && (
                <label>Name
                  <input name="name" required minLength={2} autoComplete="name" value={authForm.name} aria-invalid={Boolean(authErrors.name)} onChange={(event) => setAuthForm((current) => ({ ...current, name: event.target.value }))} />
                  {authErrors.name && <span className="field-error">{authErrors.name}</span>}
                </label>
              )}
              <label>Email
                <input name="email" type="email" required autoComplete="email" value={authForm.email} aria-invalid={Boolean(authErrors.email)} onChange={(event) => setAuthForm((current) => ({ ...current, email: event.target.value }))} />
                {authErrors.email && <span className="field-error">{authErrors.email}</span>}
              </label>
              <label>Password
                <input name="password" type="password" required minLength={8} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} value={authForm.password} aria-invalid={Boolean(authErrors.password)} onChange={(event) => setAuthForm((current) => ({ ...current, password: event.target.value }))} />
                {authErrors.password && <span className="field-error">{authErrors.password}</span>}
              </label>
              <button type="submit" disabled={authLoading}>
                {authLoading
                  ? <><span className="spinner" /> {authMode === 'signup' ? 'Creating account...' : 'Signing in...'}</>
                  : authMode === 'signup' ? 'Create account' : 'Sign in'}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}
