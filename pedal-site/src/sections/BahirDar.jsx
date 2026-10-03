import { motion } from 'framer-motion'
import { useLang } from '../i18n'

const facts = [
  ['Prices in Birr', 'Menu prices, delivery fee and total are all in Birr.'],
  ['Your +251 number', 'Sign in with an Ethiopian phone number.'],
  ['Amharic and English', 'Switch language any time. Menus can carry both.'],
  ['Fee by distance', 'The delivery fee is worked out per km and shown at checkout, so there are no surprises.'],
]

export default function BahirDar() {
  const { t } = useLang()
  return (
    <section className="bg-mist py-24 md:py-32">
      <div className="mx-auto grid max-w-7xl items-center gap-14 px-5 md:px-8 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="relative overflow-hidden rounded-[2.5rem] bg-ink p-4 shadow-2xl">
          <svg viewBox="0 0 640 420" className="h-auto w-full" role="img" aria-label="A delivery route from a restaurant to a customer across Bahir Dar">
            <defs>
              <linearGradient id="lake" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0" stopColor="#3b2a9a" /><stop offset="1" stopColor="#25207a" />
              </linearGradient>
            </defs>
            <rect width="640" height="420" fill="#17114a" rx="26" />
            {/* city grid */}
            {Array.from({ length: 9 }, (_, i) => <line key={'v' + i} x1={70 * i + 30} y1="0" x2={70 * i + 30} y2="420" stroke="#ffffff" strokeOpacity="0.05" />)}
            {Array.from({ length: 6 }, (_, i) => <line key={'h' + i} x1="0" y1={70 * i + 20} x2="640" y2={70 * i + 20} stroke="#ffffff" strokeOpacity="0.05" />)}
            {/* lake */}
            <path d="M-10 -10 H330 C300 60 250 110 190 120 C120 130 70 90 -10 140 Z" fill="url(#lake)" />
            <path d="M350 -10 H650 V70 C560 60 470 40 350 -10 Z" fill="url(#lake)" opacity="0.7" />
            {/* route */}
            <path id="route" d="M110 330 C200 330 180 220 280 220 S400 280 470 190 S560 110 540 90" fill="none" stroke="#ffffff" strokeOpacity="0.12" strokeWidth="10" strokeLinecap="round" />
            <motion.path
              d="M110 330 C200 330 180 220 280 220 S400 280 470 190 S560 110 540 90"
              fill="none" stroke="#ff9d1c" strokeWidth="6" strokeLinecap="round" strokeDasharray="1 14"
              initial={{ pathLength: 0 }} whileInView={{ pathLength: 1 }} viewport={{ once: true }} transition={{ duration: 2.4, ease: 'easeInOut' }}
            />
            <circle r="9" fill="#8b5cf6" stroke="white" strokeWidth="3">
              <animateMotion dur="5s" repeatCount="indefinite" rotate="auto"><mpath href="#route" /></animateMotion>
            </circle>
            {/* pins */}
            <g transform="translate(110 330)">
              <circle r="22" fill="#ff9d1c" opacity="0.25"><animate attributeName="r" values="14;28;14" dur="2.4s" repeatCount="indefinite" /></circle>
              <circle r="11" fill="#ff9d1c" stroke="white" strokeWidth="3" />
            </g>
            <g transform="translate(540 90)">
              <circle r="22" fill="#34d399" opacity="0.25"><animate attributeName="r" values="14;28;14" dur="2.4s" begin="1.2s" repeatCount="indefinite" /></circle>
              <circle r="11" fill="#34d399" stroke="white" strokeWidth="3" />
            </g>
            <text x="110" y="372" textAnchor="middle" fill="white" fontSize="16" fontWeight="600">Restaurant</text>
            <text x="540" y="132" textAnchor="middle" fill="white" fontSize="16" fontWeight="600">You</text>
            <text x="120" y="70" fill="white" fillOpacity="0.55" fontSize="15">Lake Tana</text>
          </svg>
        </div>
        <div>
          <h2 className="text-4xl font-extrabold leading-tight md:text-5xl">{t('bd.title')}</h2>
          <dl className="mt-10 space-y-6">
            {facts.map(([k, v]) => (
              <div key={k} className="border-l-4 border-orange pl-5">
                <dt className="text-lg font-bold">{k}</dt>
                <dd className="mt-1 leading-7 text-ink/70">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  )
}
