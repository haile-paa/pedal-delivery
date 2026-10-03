# Pedal Delivery website

Landing page + blog for the Pedal Delivery app (Bahir Dar, Ethiopia).
React 19, Vite, Tailwind CSS 4, Three.js (react-three-fiber + drei), Framer Motion, React Router.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in /dist
```

## Before you launch (5 minutes)

1. **Add your APK**: copy it to `public/downloads/pedal-delivery.apk`
   (or host it elsewhere, e.g. a GitHub Release, and paste the URL into `src/config.js`).
2. **Edit `src/config.js`**: site URL, app version/size, Google Play link (the Play button appears only when set), support email.
3. **Replace the logo** with your original: `public/logo.png` and `public/favicon.png`.
4. **Retake 3 screenshots** that show untranslated text keys (see below) and overwrite them in `public/shots/`.

## Where things are

| Want to change | Edit |
| --- | --- |
| Screenshots, captions, tabs | `src/data/shots.js` and `public/shots/` |
| Blog posts | `src/data/posts.js` (add an object at the top of the array) |
| English / Amharic text | `src/i18n.jsx` |
| Colors and fonts | `@theme` block in `src/index.css` |
| The 3D bicycle | `src/components/three/BikeScene.jsx` |
| The 3D phone | `src/components/three/PhoneScene.jsx` |
| Phone frame | `src/components/PhoneFrame.jsx` |

## Deploy

Vercel: import the repo, framework "Vite". `vercel.json` already handles page refreshes on `/blog/...`.
Netlify: `public/_redirects` is included.
Note: Vercel limits a single static file to 100 MB; if your APK is bigger, host it on a GitHub Release.

## Screenshots that show raw translation keys

`s02` (menuLabel), `s04` (autoCancelIn, orderPlacedLabel, waitingForDriver) and `s12` (completeYourProfile, phoneNumberRequired ...)
are missing translations in the app. Fix them in the app, retake the screenshots, and drop the new files in `public/shots/`
with the same names. `s12` is not used on the site; the profile (`s11`) and verify-email (`s13`) screenshots have the email and phone blurred.
