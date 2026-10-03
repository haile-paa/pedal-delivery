import { createContext, useContext, useEffect, useMemo, useState } from 'react'

const dict = {
  en: {
    'nav.how': 'How it works',
    'nav.features': 'Features',
    'nav.screens': 'Screens',
    'nav.drivers': 'Drivers',
    'nav.blog': 'Blog',
    'nav.download': 'Download',
    'hero.title': "From Bahir Dar's kitchens to your door.",
    'hero.sub': 'Order from local restaurants, pay with Telebirr, CBE or cash, and follow your delivery on the map.',
    'cta.apk': 'Download APK',
    'cta.play': 'Get it on Google Play',
    'cta.seeScreens': 'See the app',
    'how.title': 'Four taps from hungry to fed',
    'how.1.t': 'Pick a restaurant',
    'how.1.d': 'Search or filter by cuisine and open the menu.',
    'how.2.t': 'Pay your way',
    'how.2.d': 'Telebirr, CBE or cash on delivery.',
    'how.3.t': 'Watch it arrive',
    'how.3.d': 'Live status from preparing to on the way.',
    'how.4.t': 'Enjoy',
    'how.4.d': 'Your order is at your door.',
    'feat.title': 'Everything you need to order and deliver in Bahir Dar',
    'feat.1.t': 'Live order tracking',
    'feat.1.d': 'See every stage of your order and follow the courier on the map with an estimated arrival time.',
    'feat.2.t': 'Local payments',
    'feat.2.d': 'Pay with Telebirr, CBE, or cash on delivery. The full price is shown before you place the order.',
    'feat.3.t': 'Search and filter',
    'feat.3.d': 'Find restaurants by name or cuisine: Ethiopian, Italian, American, pizza and more.',
    'feat.4.t': 'English, አማርኛ and dark mode',
    'feat.4.d': 'Switch language and theme from the top of any screen.',
    'feat.5.t': 'Sign in with your phone',
    'feat.5.d': 'Use your +251 number and password. A 6-digit code verifies your email.',
    'feat.6.t': 'Built-in driver mode',
    'feat.6.d': 'Couriers use the same app to go online, take orders and track earnings.',
    'shots.title': 'A look inside the app',
    'drivers.title': 'Deliver with Pedal and see what you earn',
    'bd.title': 'Made for the way Bahir Dar orders',
    'blog.title': 'From the Pedal blog',
    'blog.all': 'All posts',
    'dl.title': 'Get Pedal Delivery on your phone',
    'dl.sub': 'Download the Android app straight from this page. No account needed to start browsing.',
    'dl.scan': 'Scan with your phone to download',
    'faq.title': 'Questions, answered',
    'footer.built': 'Built in Ethiopia by',
  },
  am: {
    'nav.how': 'እንዴት ይሰራል',
    'nav.features': 'ባህሪያት',
    'nav.screens': 'ስክሪኖች',
    'nav.drivers': 'ለአሽከርካሪዎች',
    'nav.blog': 'ብሎግ',
    'nav.download': 'አውርድ',
    'hero.title': 'ከባህር ዳር ምግብ ቤቶች እስከ በርዎ።',
    'hero.sub': 'ከአካባቢዎ ምግብ ቤቶች ይዘዙ፣ በቴሌብር፣ በሲቢኢ ወይም በእጅ ገንዘብ ይክፈሉ፣ ትዕዛዝዎን በካርታ ይከታተሉ።',
    'cta.apk': 'APK አውርድ',
    'cta.play': 'በ Google Play ያግኙ',
    'cta.seeScreens': 'መተግበሪያውን ይመልከቱ',
    'how.title': 'ከረሃብ እስከ እርካታ በአራት ደረጃ',
    'how.1.t': 'ምግብ ቤት ይምረጡ',
    'how.2.t': 'ይክፈሉ',
    'how.3.t': 'ይከታተሉ',
    'how.4.t': 'ይቀበሉ',
    'feat.title': 'በባህር ዳር ለማዘዝና ለማድረስ የሚያስፈልግዎ ሁሉ',
    'feat.1.t': 'የትዕዛዝ ቀጥታ ክትትል',
    'feat.2.t': 'የአገር ውስጥ ክፍያ',
    'feat.3.t': 'ፍለጋና ማጣሪያ',
    'feat.4.t': 'አማርኛ፣ እንግሊዝኛ እና ጨለማ ገጽታ',
    'feat.5.t': 'በስልክ ቁጥር መግባት',
    'feat.6.t': 'ለአሽከርካሪዎች የተዘጋጀ',
    'shots.title': 'የመተግበሪያው ውስጠኛ እይታ',
    'drivers.title': 'ከፔዳል ጋር ያድርሱ፣ ገቢዎንም ይከታተሉ',
    'bd.title': 'ለባህር ዳር ሰው የተሰራ',
    'blog.title': 'ከፔዳል ብሎግ',
    'blog.all': 'ሁሉም ጽሑፎች',
    'dl.title': 'ፔዳል ዴሊቨሪን ስልክዎ ላይ ያግኙ',
    'dl.sub': 'የአንድሮይድ መተግበሪያውን ከዚህ ገጽ በቀጥታ ያውርዱ።',
    'dl.scan': 'ለማውረድ በስልክዎ ይቃኙ',
    'faq.title': 'ጥያቄዎች እና መልሶች',
    'footer.built': 'በኢትዮጵያ የተሰራው በ',
  },
}

const LangContext = createContext({ lang: 'en', setLang: () => {}, t: (k) => k })

export function LangProvider({ children }) {
  const [lang, setLang] = useState(() => {
    try { return localStorage.getItem('pedal-lang') || 'en' } catch { return 'en' }
  })
  useEffect(() => {
    document.documentElement.lang = lang
    try { localStorage.setItem('pedal-lang', lang) } catch { /* storage unavailable */ }
  }, [lang])
  const value = useMemo(() => ({
    lang,
    setLang,
    // Falls back to English when a key has no Amharic text yet.
    t: (key) => dict[lang][key] ?? dict.en[key] ?? key,
  }), [lang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}

export const useLang = () => useContext(LangContext)
