// pedal-beu-front/app.config.js
// Extends app.json without breaking builds when optional files/secrets are absent.
const fs = require("fs");
const path = require("path");

module.exports = ({ config }) => {
  // Android push notifications need Firebase's google-services.json in this folder.
  // Download it from Firebase Console → Project settings → Your apps (package com.pedaldelivery.app).
  const hasGoogleServices = fs.existsSync(path.join(__dirname, "google-services.json"));

  // Prefer an EAS secret for the Maps key so it does not have to live in git:
  //   eas secret:create --name GOOGLE_MAPS_API_KEY --value <key>
  const mapsKey =
    process.env.GOOGLE_MAPS_API_KEY ||
    config.android?.config?.googleMaps?.apiKey;

  return {
    ...config,
    android: {
      ...config.android,
      ...(hasGoogleServices ? { googleServicesFile: "./google-services.json" } : {}),
      config: {
        ...config.android?.config,
        googleMaps: { apiKey: mapsKey },
      },
    },
  };
};
