// The Apps Script web app /exec URL (the same one the CRM uses). Empty = demo mode (sample times, nothing is booked).
// turnstileSiteKey: only if TURNSTILE_SECRET is filled in the sheet settings (see docs/BOOKING-CAPTCHA.md). Empty = no CAPTCHA.
window.BOOKING_CONFIG = {
  apiUrl: 'https://script.google.com/macros/s/AKfycbx4FMcwUULL0fWflTWxuKs-wgGWzAn74yXg7FzBtcPbtqQu1tbVIai6Ct-jsjZ19xlF/exec',
  turnstileSiteKey: ''
};
