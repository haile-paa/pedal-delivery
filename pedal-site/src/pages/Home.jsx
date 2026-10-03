import Hero from '../sections/Hero'
import HowItWorks from '../sections/HowItWorks'
import Features from '../sections/Features'
import Showcase from '../sections/Showcase'
import Drivers from '../sections/Drivers'
import BahirDar from '../sections/BahirDar'
import BlogPreview from '../sections/BlogPreview'
import DownloadCta from '../sections/DownloadCta'
import Faq from '../sections/Faq'
import { usePageTitle } from '../hooks'

export default function Home() {
  usePageTitle('')
  return (
    <>
      <Hero />
      <HowItWorks />
      <Features />
      <Showcase />
      <Drivers />
      <BahirDar />
      <BlogPreview />
      <DownloadCta />
      <Faq />
    </>
  )
}
