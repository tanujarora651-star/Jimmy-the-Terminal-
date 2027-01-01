const KEY = 'jimmy.prime.alerts'

export type AlertState = 'on' | 'off' | 'blocked' | 'missing'

export function alertState(): AlertState {
  if (!('Notification' in window)) return 'missing'
  if (Notification.permission === 'denied') return 'blocked'
  try {
    return Notification.permission === 'granted' && localStorage.getItem(KEY) === '1' ? 'on' : 'off'
  } catch {
    return 'off'
  }
}

/** The browser asks the person only when they press the button. */
export async function switchAlerts(on: boolean): Promise<AlertState> {
  if (!('Notification' in window)) return 'missing'
  if (on && Notification.permission === 'default') await Notification.requestPermission()
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    /* storage is optional */
  }
  return alertState()
}

export async function notify(title: string, body: string, tag: string): Promise<void> {
  if (alertState() !== 'on') return
  const options = { body, tag, icon: './icon-192.png' }
  try {
    // Phones only allow it through the service worker.
    const worker = await navigator.serviceWorker?.getRegistration()
    if (worker) await worker.showNotification(title, options)
    else new Notification(title, options)
  } catch {
    /* the message on the page is still shown */
  }
}
