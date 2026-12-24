import { type FormEvent, useEffect, useMemo, useState } from 'react'

type Ball = {
  seq: number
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
  totalRuns: number
  wickets: number
  legalBalls: number
  lastSeq: number
  status: string
}

type LeaderboardRow = { rank: number; name: string; points: number }
type ChatMessage = { id: string; text: string; user: { name: string } }

const API = import.meta.env.VITE_API_URL || ''

export default function App() {
  const [match, setMatch] = useState<Match | null>(null)
  const [balls, setBalls] = useState<Ball[]>([])
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([])
  const [chat, setChat] = useState<ChatMessage[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [token, setToken] = useState(localStorage.getItem('krikbuzz_token') || '')
  const [userName, setUserName] = useState(localStorage.getItem('krikbuzz_name') || '')
  const [authOpen, setAuthOpen] = useState(false)
  const [chatText, setChatText] = useState('')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [status, setStatus] = useState<'connecting' | 'live' | 'offline'>('connecting')

  async function api(path: string, options: RequestInit = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...options.headers },
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`)
    return body
  }

  async function refresh(matchId = 'demo') {
    try {
      const matches = await api('/api/matches')
      const selected = matches.find((item: Match) => item.id === matchId) as Match | undefined
      if (!selected) throw new Error('Demo match unavailable')
      setMatch(selected)
      const latestBalls = await api(`/api/matches/${matchId}/balls?since=0`)
      setBalls(latestBalls.slice(-30).reverse())
      setLeaderboard(await api(`/api/matches/${matchId}/leaderboard`))
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to load match')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void refresh() }, [])

  useEffect(() => {
    if (!match) return
    const since = balls[0]?.seq || 0
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const configured = import.meta.env.VITE_WS_URL
    const socketUrl = configured
      ? `${configured}/ws?matchId=${match.id}&since=${since}`
      : `${protocol}//${location.host}/ws?matchId=${match.id}&since=${since}`
    setStatus('connecting')
    const socket = new WebSocket(socketUrl)
    socket.onopen = () => setStatus('live')
    socket.onclose = () => setStatus('offline')
    socket.onmessage = (event) => {
      const delivery = JSON.parse(event.data) as { type: string; seq: number; ball: Ball; message?: ChatMessage }
      if (delivery.type === 'ball') {
        setBalls((current) => current.some((item) => item.seq === delivery.seq) ? current : [delivery.ball, ...current].slice(0, 30))
        void refresh(match.id)
      } else if (delivery.type === 'chat' && delivery.message) {
        setChat((current) => current.some((item) => item.id === delivery.message?.id) ? current : [delivery.message!, ...current].slice(0, 100))
      }
    }
    return () => socket.close()
  }, [match?.id])

  const overs = useMemo(() => `${Math.floor((match?.legalBalls || 0) / 6)}.${(match?.legalBalls || 0) % 6}`, [match?.legalBalls])
  const runRate = useMemo(() => match && match.legalBalls > 0 ? ((match.totalRuns * 6) / match.legalBalls).toFixed(2) : '0.00', [match])

  async function authenticate(mode: 'signup' | 'login', event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      const body = await api(`/api/auth/${mode}`, {
        method: 'POST',
        body: JSON.stringify({ name: String(form.get('name') || ''), email: String(form.get('email') || ''), password: String(form.get('password') || '') }),
      })
      setToken(body.token)
      setUserName(body.user.name)
      localStorage.setItem('krikbuzz_token', body.token)
      localStorage.setItem('krikbuzz_name', body.user.name)
      setAuthOpen(false)
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Authentication failed')
    }
  }

  async function predict(bucket: string) {
    if (!token) { setAuthOpen(true); return }
    try {
      await api(`/api/matches/${match?.id}/predictions`, { method: 'POST', body: JSON.stringify({ bucket }) })
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Prediction failed')
    }
  }

  async function sendChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token) { setAuthOpen(true); return }
    try {
      const message = await api(`/api/matches/${match?.id}/chat`, { method: 'POST', body: JSON.stringify({ text: chatText }) })
      setChat((current) => [message, ...current])
      setChatText('')
      setError('')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Chat message failed')
    }
  }

  async function askMatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      const result = await api(`/api/matches/${match?.id}/ask`, { method: 'POST', body: JSON.stringify({ question }) })
      setAnswer(result.answer)
    } catch (caught) {
      setAnswer(caught instanceof Error ? caught.message : 'Unable to answer')
    }
  }

  if (loading) return <main className="app-shell"><div className="loading">Loading live match...</div></main>

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">KB</span><div><strong>KRIKBUZZ</strong><small>LIVE</small></div></div>
        <div className={`live-status ${status}`}><span />{status === 'live' ? 'LIVE' : status}</div>
        <button className="auth-button" onClick={() => setAuthOpen(true)}>{userName || 'Sign in'}</button>
      </header>

      {error && <div role="alert" className="error-banner">{error}</div>}

      <section className="match-header">
        <div>
          <p className="eyebrow">INTERNATIONAL T20 · LIVE</p>
          <h1>{match?.title || 'Match unavailable'}</h1>
        </div>
        <div className="weather">27°C · Clear</div>
      </section>

      <section className="score-grid">
        <article className="score-card">
          <div className="team-line"><span className="team-badge ind">IND</span><strong>{match?.battingTeam}</strong><b>{match?.totalRuns}/{match?.wickets}</b></div>
          <div className="score-meta"><span>{overs} OVERS</span><span>RR {runRate}</span><span>{Math.max(0, 180 - (match?.totalRuns || 0))} target behind</span></div>
        </article>
      </section>

      <section className="content-grid">
        <div className="main-column">
          <article className="panel">
            <div className="panel-heading"><div><p className="eyebrow">BALL BY BALL</p><h2>Live commentary</h2></div><span className="pulse" /></div>
            <div className="delivery-list">
              {balls.length === 0 && <p className="empty">Waiting for the first delivery.</p>}
              {balls.map((ball) => (
                <div className="delivery" key={ball.seq}>
                  <div className={`run-badge ${ball.isWicket ? 'wicket' : ball.totalRuns >= 4 ? 'boundary' : ''}`}>{ball.isWicket ? 'W' : ball.extraType !== 'NONE' ? ball.extraType : ball.totalRuns}</div>
                  <div className="delivery-copy"><strong>{ball.overNumber}.{ball.ballNumber} · {ball.bowlerName} to {ball.batterName}</strong><p>{ball.commentary || 'Commentary is being prepared.'}</p></div>
                  <time>{ball.createdAt ? new Date(ball.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</time>
                </div>
              ))}
            </div>
          </article>

          <article className="panel">
            <div className="panel-heading"><div><p className="eyebrow">FAN PREDICTOR</p><h2>Runs in the next over</h2></div></div>
            <div className="prediction-grid">
              {['0-5', '6-10', '11+'].map((bucket) => <button key={bucket} onClick={() => void predict(bucket)}><strong>{bucket}</strong><span>runs</span></button>)}
            </div>
          </article>
        </div>

        <aside className="side-column">
          <article className="panel">
            <div className="panel-heading"><div><p className="eyebrow">RANKINGS</p><h2>Leaderboard</h2></div></div>
            {leaderboard.length === 0 ? <p className="empty">No points scored yet.</p> : <ol className="leaderboard">{leaderboard.slice(0, 8).map((row) => <li key={row.rank}><span>{row.rank}</span><strong>{row.name}</strong><b>{row.points} pts</b></li>)}</ol>}
          </article>

          <article className="panel chat-panel">
            <div className="panel-heading"><div><p className="eyebrow">COMMUNITY</p><h2>Fan chat</h2></div></div>
            <div className="chat-list">{chat.length === 0 ? <p className="empty">Be the first fan to join the conversation.</p> : chat.map((message) => <div className="chat-message" key={message.id}><strong>{message.user?.name || 'Fan'}</strong><p>{message.text}</p></div>)}</div>
            <form onSubmit={sendChat} className="chat-form"><label className="sr-only" htmlFor="chat">Fan message</label><input id="chat" value={chatText} onChange={(event) => setChatText(event.target.value)} maxLength={500} placeholder="Say something..." /><button type="submit" aria-label="Send message">Send</button></form>
          </article>

          <article className="panel ai-panel">
            <div className="panel-heading"><div><p className="eyebrow">MATCH INTELLIGENCE</p><h2>Ask the Match</h2></div></div>
            <form onSubmit={askMatch}><label className="sr-only" htmlFor="question">Match question</label><input id="question" value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={500} placeholder="How many runs have been scored?" /><button type="submit">Ask</button></form>
            {answer && <div className="answer" aria-live="polite">{answer}</div>}
          </article>
        </aside>
      </section>

      {authOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setAuthOpen(false)}>
          <section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <button className="modal-close" onClick={() => setAuthOpen(false)} aria-label="Close">×</button>
            <p className="eyebrow">KRiKBUZZ LIVE</p><h2 id="auth-title">Join the match</h2>
            <form onSubmit={(event) => void authenticate('signup', event)}>
              <label>Name<input name="name" required minLength={2} /></label>
              <label>Email<input name="email" type="email" required /></label>
              <label>Password<input name="password" type="password" required minLength={8} /></label>
              <button type="submit">Create account</button>
            </form>
            <form onSubmit={(event) => void authenticate('login', event)}>
              <label>Email<input name="email" type="email" required /></label>
              <label>Password<input name="password" type="password" required /></label>
              <button className="secondary" type="submit">Sign in</button>
            </form>
          </section>
        </div>
      )}
    </main>
  )
}
