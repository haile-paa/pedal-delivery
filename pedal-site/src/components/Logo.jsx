import { Link } from 'react-router-dom'

export default function Logo({ light = true }) {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="Pedal Delivery home">
      <img src="/logo.png" alt="" width="40" height="40" className="h-9 w-9 rounded-xl" />
      <span className={`font-display text-lg font-bold ${light ? 'text-white' : 'text-ink'}`}>Pedal Delivery</span>
    </Link>
  )
}
