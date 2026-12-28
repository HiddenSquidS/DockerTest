import { expect, test } from 'vitest'
import { isPushEndpoint } from './push-endpoint'

test.each([
  'https://fcm.googleapis.com/fcm/send/x',
  'https://web.push.apple.com/Q',
  'https://updates.push.services.mozilla.com/wpush/v2/x',
  'https://wns2-par02p.notify.windows.com/w/?token=x',
])('accepts %s', (address) => expect(isPushEndpoint(address)).toBe(true))

test.each([
  'http://fcm.googleapis.com/x',
  'https://db:5432/',
  'https://127.0.0.1/',
  'https://fcm.googleapis.com.evil.test/',
  'https://fcm.googleapis.com@evil.test/',
  'https://user:pass@fcm.googleapis.com/x',
  'https://fcm.googleapis.com:8443/',
  'https://evilnotify.windows.com/',
  'https://evil.test/#.notify.windows.com',
  'not an address',
  '',
])('refuses %s', (address) => expect(isPushEndpoint(address)).toBe(false))
