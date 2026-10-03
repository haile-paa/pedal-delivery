import { motion } from 'framer-motion'
import { Gauge, Power, Wallet, Zap } from 'lucide-react'
import PhoneFrame from '../components/PhoneFrame'
import { site } from '../config'
import { useLang } from '../i18n'

const points = [
  { Icon: Power, t: 'Go online when you are ready', d: 'Switch your status on to start receiving delivery requests, and off when you are done.' },
  { Icon: Zap, t: 'Choose the orders that suit you', d: 'Filter available orders by nearby, high value or quick.' },
  { Icon: Gauge, t: 'See how you are doing', d: 'Deliveries, rating, average per order and acceptance rate on your dashboard.' },
  { Icon: Wallet, t: 'Track every Birr', d: 'Weekly, monthly and yearly earnings with a full transaction list.' },
]

export default function Drivers() {
  const { t } = useLang()
  return (
    <section id="drivers" className="relative scroll-mt-16 overflow-hidden bg-gradient-to-br from-violet-deep via-[#6d3fe0] to-violet py-24 text-white md:py-32">
      <div className="mx-auto grid max-w-7xl items-center gap-16 px-5 md:px-8 lg:grid-cols-2">
        <div>
          <h2 className="text-4xl font-extrabold leading-tight md:text-5xl">{t('drivers.title')}</h2>
          <ul className="mt-10 space-y-6">
            {points.map(({ Icon, t: title, d }) => (
              <li key={title} className="flex gap-4">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/15"><Icon className="h-5 w-5" /></span>
                <div>
                  <h3 className="text-lg font-bold">{title}</h3>
                  <p className="mt-1 leading-7 text-white/80">{d}</p>
                </div>
              </li>
            ))}
          </ul>
          <a href={site.apk.url} download className="mt-10 inline-block rounded-full bg-white px-6 py-3.5 font-semibold text-violet-deep transition hover:-translate-y-0.5">
            Download the app and register as a driver
          </a>
        </div>
        <div className="relative mx-auto flex h-[34rem] w-full max-w-md items-center justify-center">
          <motion.div initial={{ opacity: 0, y: 50, rotate: -12 }} whileInView={{ opacity: 1, y: 0, rotate: -7 }} viewport={{ once: true }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }} className="absolute left-0 w-[52%]">
            <PhoneFrame id="s06" alt="Driver: available orders" tilt />
          </motion.div>
          <motion.div initial={{ opacity: 0, y: 70, rotate: 12 }} whileInView={{ opacity: 1, y: 0, rotate: 6 }} viewport={{ once: true }} transition={{ duration: 0.9, delay: 0.12, ease: [0.2, 0.8, 0.2, 1] }} className="absolute right-0 top-10 w-[52%]">
            <PhoneFrame id="s07" alt="Driver: earnings" tilt />
          </motion.div>
        </div>
      </div>
    </section>
  )
}
