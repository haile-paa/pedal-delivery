// Screenshot files live in /public/shots. Swap files or edit captions here.
export const shots = [
  { id: 's01', group: 'customer', title: 'Browse nearby restaurants', text: 'Search by name or cuisine and filter by Italian, American, Ethiopian, pizza and more.' },
  { id: 's02', group: 'customer', title: 'Menus with delivery details', text: 'See opening status, delivery time, delivery fee and address, then pick from the menu categories.' },
  { id: 's03', group: 'customer', title: 'Pay with Telebirr, CBE or cash', text: 'The subtotal, delivery fee and total are shown before you place the order.' },
  { id: 's04', group: 'customer', title: 'Live order tracking', text: 'Follow your order from placed to preparing, on the way and delivered, with an estimated time.' },
  { id: 's10', group: 'customer', title: 'Dark mode', text: 'Switch the theme from the top of any screen. Easy on the eyes at night.' },
  { id: 's05', group: 'driver', title: 'Driver dashboard', text: 'Go online to start earning. Today and this week at a glance, with quick actions.' },
  { id: 's06', group: 'driver', title: 'Available orders', text: 'Filter by nearby, high value or quick, and keep an eye on your rating and acceptance rate.' },
  { id: 's07', group: 'driver', title: 'Earnings', text: 'See your total, a weekly chart, and every recent transaction. Switch between week, month and year.' },
  { id: 's08', group: 'account', title: 'Get started', text: 'One app for customers and drivers.' },
  { id: 's09', group: 'account', title: 'Sign in with your phone', text: 'Use your +251 number and password, or create a new account.' },
  { id: 's13', group: 'account', title: 'Verify your email', text: 'A 6-digit code confirms your email the first time you sign up.' },
  { id: 's11', group: 'account', title: 'Your profile', text: 'Orders, saved addresses, favorite restaurants, settings and help in one place.' },
]
export const groups = [
  { id: 'customer', label: 'Order food' },
  { id: 'driver', label: 'Deliver' },
  { id: 'account', label: 'Account' },
]
export const shotSrc = (id) => `/shots/${id}.webp`
