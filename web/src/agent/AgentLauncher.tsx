import {useEffect, useState} from 'react'
import {useLocation, useNavigate} from 'react-router-dom'
import {fetchEnabled} from './api'

/** Floating "Seite bearbeiten" button. Only rendered while the agent is switched on (AGENT_ENABLED=true). */
export default function AgentLauncher() {
  const [enabled, setEnabled] = useState(false)
  const navigate = useNavigate()
  const {pathname} = useLocation()

  useEffect(() => {
    fetchEnabled().then(setEnabled)
  }, [])

  if (!enabled || pathname === '/bearbeiten') return null
  return (
    <button
      className="btn-primary"
      onClick={() => navigate('/bearbeiten')}
      style={{position: 'fixed', right: '1.25rem', bottom: '1.25rem', zIndex: 200, padding: '0.7rem 1.2rem', fontSize: '0.75rem'}}
    >
      Seite bearbeiten
    </button>
  )
}
