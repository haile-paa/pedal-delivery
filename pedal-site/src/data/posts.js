// Add new posts to the top of this array. Block types: h2, p, ul, steps, callout, shots.
export const posts = [
  {
    slug: 'meet-pedal-delivery',
    title: 'Meet Pedal Delivery: restaurant food to your door in Bahir Dar',
    excerpt: 'What the app does, who it is for, and what makes it different from calling a restaurant yourself.',
    date: '2026-10-03',
    tag: 'Announcement',
    cover: { shot: 's01', from: '#5b2fd0', to: '#8b5cf6' },
    blocks: [
      { t: 'p', text: 'Pedal Delivery is a food delivery app built for Bahir Dar. You open it, pick a restaurant, pay, and follow your order until it reaches you. Drivers use the same app to pick up deliveries and see what they earn.' },
      { t: 'h2', text: 'What you can do as a customer' },
      { t: 'ul', items: ['Browse restaurants near you and filter by cuisine: Ethiopian, Italian, American, pizza and more.', 'Open a restaurant to see whether it is open now, how long delivery takes, the delivery fee and the address.', 'Pay with Telebirr, CBE, or cash on delivery.', 'Follow your order on a live map with an estimated arrival time.'] },
      { t: 'shots', ids: ['s01', 's02', 's03'], caption: 'Home, restaurant page and checkout.' },
      { t: 'h2', text: 'In your language, in your theme' },
      { t: 'p', text: 'The app works in English and Amharic, and has a dark mode for evening ordering. Both switches sit at the top of every screen, so you never have to dig through settings.' },
      { t: 'h2', text: 'What about drivers?' },
      { t: 'p', text: 'There is no separate driver app. When you create an account you register as a customer or a driver, and the app shows the right screens for each. Read the driver guide to see how it works.' },
      { t: 'callout', text: 'Ready to try it? Download the Android app from the button at the bottom of this page.' },
    ],
  },
  {
    slug: 'how-to-order',
    title: 'How to place your first order, step by step',
    excerpt: 'From creating an account to watching your food arrive. A five-minute walkthrough.',
    date: '2026-10-03',
    tag: 'Guide',
    cover: { shot: 's03', from: '#ff9d1c', to: '#ff6a3d' },
    blocks: [
      { t: 'p', text: 'Ordering takes a few taps. Here is the whole journey, with the screens you will see.' },
      { t: 'steps', items: [
        ['Create your account', 'Open the app and tap Get Started, then Create New Account. Enter your phone number with the +251 prefix, your name, your email and a password of at least six characters.'],
        ['Verify your email', 'The app sends a 6-digit code to your email. Type it in to finish registering. If it does not arrive, use Resend OTP.'],
        ['Choose a restaurant', 'Search by name or cuisine, or tap a cuisine chip to filter the list. Open a restaurant to read its menu.'],
        ['Add items and check out', 'Tap Add on the dishes you want, open your cart and choose a payment method: Telebirr, CBE or cash on delivery.'],
        ['Check the total', 'Checkout shows the subtotal, the delivery fee and the total before you tap Place Order.'],
        ['Track your order', 'The Orders tab shows each stage: order placed, preparing, on the way and delivered.'],
      ] },
      { t: 'shots', ids: ['s09', 's13', 's04'], caption: 'Sign in, verify your email, and track the order.' },
      { t: 'callout', text: 'Paying with Telebirr or CBE? Transfer first, then verify with your receipt code or reference, as the app explains on the payment screen.' },
    ],
  },
  {
    slug: 'driving-with-pedal',
    title: 'Driving with Pedal: orders, online status and earnings',
    excerpt: 'How couriers go online, pick orders and keep track of what they have earned.',
    date: '2026-10-03',
    tag: 'For drivers',
    cover: { shot: 's07', from: '#1e4a2e', to: '#34a06b' },
    blocks: [
      { t: 'p', text: 'Drivers and customers share one app. If you sign in as a driver, the bottom tabs change to Dashboard, Orders and Earnings.' },
      { t: 'h2', text: 'Go online' },
      { t: 'p', text: 'The dashboard has an Online/Offline switch. While you are offline, no new delivery requests are shown. Switch it on when you are ready to work.' },
      { t: 'h2', text: 'Pick your orders' },
      { t: 'p', text: 'The Orders tab lists available orders. Use the filters to narrow them down.' },
      { t: 'ul', items: ['Nearby: orders closest to where you are.', 'High value: orders that pay more.', 'Quick: orders that should be fast to complete.'] },
      { t: 'p', text: 'At the top you also see your number of deliveries, your rating, your average earnings per order and your acceptance rate.' },
      { t: 'shots', ids: ['s05', 's06', 's07'], caption: 'Dashboard, available orders and earnings.' },
      { t: 'h2', text: 'Know what you earned' },
      { t: 'p', text: 'The Earnings tab shows your total, a chart for the week, and a list of recent transactions. Switch between Week, Month and Year to see longer trends.' },
    ],
  },
  {
    slug: 'install-the-apk',
    title: 'How to install the Pedal Delivery APK on Android',
    excerpt: 'Downloading straight from the website? Here is how to install it safely.',
    date: '2026-10-03',
    tag: 'Guide',
    cover: { shot: 's08', from: '#15103a', to: '#5b2fd0' },
    blocks: [
      { t: 'p', text: 'You can download Pedal Delivery directly from this website as an APK file. Android treats files from outside the Play Store with extra care, so you may see a couple of prompts. That is normal.' },
      { t: 'steps', items: [
        ['Download the file', 'Tap Download APK on this site. Your browser may warn that this type of file can be harmful. Choose to keep it if you downloaded it from this website.'],
        ['Open the file', 'Tap the finished download in your notification bar, or find pedal-delivery.apk in your Downloads folder.'],
        ['Allow the install', 'If Android asks, allow your browser (or files app) to install apps from this source. This is a one-time permission for that app, and you can switch it off again afterwards.'],
        ['Install and open', 'Tap Install, then Open. You will land on the Get Started screen.'],
      ] },
      { t: 'callout', text: 'Only install the app from this website or from the official store listing. Do not install copies sent by strangers.' },
    ],
  },
]
export const getPost = (slug) => posts.find((p) => p.slug === slug)
export const readingTime = (p) => {
  const words = p.blocks.map((b) => (b.text ?? (b.items ?? []).flat().join(' '))).join(' ').split(/\s+/).length
  return Math.max(1, Math.round(words / 200))
}
export const formatDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
