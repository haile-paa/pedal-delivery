import { lazy, Suspense } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Link } from 'react-router-dom'
import DownloadButtons from '../components/DownloadButtons'
import { useLang } from '../i18n'
import { hasWebGL, useInView, useWindowWidth } from '../hooks'

const BikeScene = lazy(() => import('../components/three/BikeScene'))

const word = {
  hidden: { y: '110%', rotate: 4 },
  show: (i) => ({ y: 0, rotate: 0, transition: { delay: 0.15 + i * 0.07, duration: 0.8, ease: [0.2, 0.8, 0.2, 1] } }),
}

export default function Hero() {
  const { t, lang } = useLang()
  const calm = useReducedMotion()
  const w = useWindowWidth()
  const [ref, inView] = useInView()
  const words = t('hero.title').split(' ')

  return (
    <section ref={ref} className="relative isolate flex min-h-[100svh] items-center overflow-hidden bg-ink">
      <div className="absolute inset-0 -z-20 bg-[radial-gradient(60%_60%_at_75%_45%,#3b2a9a_0%,#15103a_70%)]" />
      <div className="absolute inset-0 -z-10">
        {hasWebGL() ? (
          <Suspense fallback={null}>
            <BikeScene calm={!!calm} narrow={w < 900} active={inView} />
          </Suspense>
        ) : (
          <img src="/logo.png" alt="" className="absolute right-[12%] top-1/2 h-72 w-72 -translate-y-1/2 rounded-[3rem] opacity-90" />
        )}
      </div>
      <div className="pointer-events-none absolute inset-0 -z-[5] bg-gradient-to-r from-ink via-ink/60 to-transparent max-md:bg-gradient-to-b max-md:from-ink max-md:via-ink/40 max-md:to-transparent" />

      <div className="mx-auto w-full max-w-7xl px-5 pb-16 pt-28 md:px-8">
        <div className="max-w-2xl">
          <h1
            className={`font-display font-extrabold leading-[0.98] text-white ${
              lang === 'am' ? 'text-5xl md:text-6xl' : 'text-[2.9rem] sm:text-6xl md:text-7xl'
            }`}
          >
            {words.map((wd, i) => (
              <span key={wd + i} className="mr-[0.25em] inline-block overflow-hidden align-bottom">
                <motion.span custom={i} variants={word} initial="hidden" animate="show" className="inline-block">
                  {wd}
                </motion.span>
              </span>
            ))}
          </h1>
          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.9, duration: 0.6 }}
            className="mt-6 max-w-xl text-lg leading-8 text-white/80"
          >
            {t('hero.sub')}
          </motion.p>
          <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.05, duration: 0.6 }}>
            <DownloadButtons className="mt-8" />
            <Link to="/#screens" className="mt-5 inline-block text-sm font-semibold text-white/80 underline decoration-orange decoration-2 underline-offset-4 hover:text-white">
              {t('cta.seeScreens')}
            </Link>
          </motion.div>
        </div>
      </div>
    </section>
  )
}
