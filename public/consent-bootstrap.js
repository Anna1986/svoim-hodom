// Hide the static consent placeholder before first paint when a choice already exists.
// This does not grant consent or load analytics; the app remains the source of truth.
try {
  const consent = localStorage.getItem('analytics:consent:v1');
  if (consent === 'granted' || consent === 'denied') document.documentElement.dataset.analyticsConsent = 'remembered';
} catch { /* Without storage the app asks for consent and never assumes permission. */ }
