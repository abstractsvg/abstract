const form = document.querySelector('form')
const status = document.querySelector('[role="status"]')
const key = 'abstract.privacy.v1'
try {
  const value = localStorage.getItem(key)
  form.ads.checked = value === 'ads' || value === 'both'
  form.analytics.checked = value === 'analytics' || value === 'both'
} catch { status.textContent = 'Your browser is blocking preference storage.' }
if (navigator.globalPrivacyControl) {
  form.querySelector('fieldset').disabled = true
  form.ads.checked = form.analytics.checked = false
  status.textContent = 'Global Privacy Control is on. Optional ads and analytics are off.'
}
form.addEventListener('submit', event => {
  event.preventDefault()
  const choices = ['ads', 'analytics'].filter(name => form.elements[name].checked)
  try {
    localStorage.setItem(key, choices.length === 2 ? 'both' : choices[0] || 'none')
    status.textContent = 'Your choices have been saved for this browser.'
  } catch { status.textContent = 'Your browser could not save these choices.' }
})
