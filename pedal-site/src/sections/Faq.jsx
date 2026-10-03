import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Plus } from 'lucide-react'
import { useLang } from '../i18n'

const faqs = [
  ['How do I install the APK?', 'Tap Download APK, open the downloaded file and allow installs from your browser if Android asks. Our blog has a step-by-step install guide.'],
  ['Which payment methods can I use?', 'Telebirr, CBE and cash on delivery. For Telebirr and CBE you transfer first, then verify with your receipt code or reference.'],
  ['How is the delivery fee calculated?', 'By distance. At the moment the app shows 15 Birr per km, and you see the exact fee and the total before you place the order.'],
  ['How do I become a driver?', 'Download the app, create an account and register as a driver. When you go online, available orders appear in the Orders tab.'],
  ['Does the app work in Amharic?', 'Yes. Use the EN / አማ switch at the top of the app to change language. The theme switch beside it turns dark mode on and off.'],
  ['Is it safe to install an APK?', 'Install it only from this website or from the official store listing. Android will ask for a one-time permission, which you can turn off again afterwards.'],
]

export default function Faq() {
  const { t } = useLang()
  const [open, setOpen] = useState(0)
  return (
    <section className="bg-mist py-24 md:py-32">
      <div className="mx-auto grid max-w-5xl gap-12 px-5 md:px-8 lg:grid-cols-[0.7fr_1.3fr]">
        <h2 className="text-4xl font-extrabold leading-tight md:text-5xl">{t('faq.title')}</h2>
        <div className="divide-y divide-ink/10">
          {faqs.map(([q, a], i) => (
            <div key={q}>
              <button
                onClick={() => setOpen(open === i ? -1 : i)}
                aria-expanded={open === i}
                className="flex w-full items-center justify-between gap-6 py-5 text-left text-lg font-semibold"
              >
                {q}
                <motion.span animate={{ rotate: open === i ? 45 : 0 }} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-violet/15 text-violet-deep">
                  <Plus className="h-4 w-4" />
                </motion.span>
              </button>
              <AnimatePresence initial={false}>
                {open === i && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                    <p className="max-w-xl pb-6 leading-7 text-ink/70">{a}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
