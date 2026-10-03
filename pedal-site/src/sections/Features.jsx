import { motion } from 'framer-motion'
import { Bike, Languages, MapPin, Search, ShieldCheck, Wallet } from 'lucide-react'
import { useLang } from '../i18n'

const items = [
  { k: 1, Icon: MapPin, tile: 'bg-violet text-white' },
  { k: 2, Icon: Wallet, tile: 'bg-orange text-ink' },
  { k: 3, Icon: Search, tile: 'bg-leaf text-white' },
  { k: 4, Icon: Languages, tile: 'bg-ink text-white' },
  { k: 5, Icon: ShieldCheck, tile: 'bg-violet-deep text-white' },
  { k: 6, Icon: Bike, tile: 'bg-orange text-ink' },
]

function Row({ k, Icon, tile }) {
  const { t } = useLang()
  return (
    <motion.li
      whileHover={{ x: 6 }}
      className="group grid grid-cols-[auto_1fr] gap-5 rounded-3xl p-4 transition-colors hover:bg-white md:gap-7 md:p-6"
    >
      <span
        className={`grid h-16 w-16 place-items-center rounded-[1.4rem] shadow-lg transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-110 ${tile}`}
      >
        <Icon className="h-7 w-7" />
      </span>
      <div>
        <h3 className="text-2xl font-bold">{t(`feat.${k}.t`)}</h3>
        <p className="mt-2 max-w-xl leading-7 text-ink/70">{t(`feat.${k}.d`)}</p>
      </div>
    </motion.li>
  )
}

export default function Features() {
  const { t } = useLang()
  return (
    <section id="features" className="scroll-mt-16 bg-[#e9e2ff] py-24 md:py-32">
      <div className="mx-auto grid max-w-7xl gap-12 px-5 md:px-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
        <div>
          <h2 className="text-4xl font-extrabold leading-tight md:text-5xl lg:sticky lg:top-28">{t('feat.title')}</h2>
        </div>
        <ul className="-mx-4 space-y-2 md:mx-0">{items.map((it) => <Row key={it.k} {...it} />)}</ul>
      </div>
    </section>
  )
}
