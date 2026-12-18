// Runs before first paint: decides whether the cinematic BSS logo intro plays (once per tab session, never with reduced motion or a deep link).
try {
  if (!sessionStorage.bssSeen && !matchMedia('(prefers-reduced-motion:reduce)').matches && !location.hash) {
    document.documentElement.className = 'intro';
    sessionStorage.bssSeen = '1';
  }
} catch { /* storage blocked: skip the intro */ }
