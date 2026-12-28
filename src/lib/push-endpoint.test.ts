import { expect, test } from 'vitest'
import { isPushEndpoint } from './push-endpoint'

test.each([
  ['https://fcm.googleapis.com/fcm/send/x', true],
  ['https://web.push.apple.com/Q', true],
  ['https://updates.push.services.mozilla.com/wpush/v2/x', true],
  ['https://wns2-par02p.notify.windows.com/w/?token=x', true],
  ['http://fcm.googleapis.com/x', false],
  ['https://fcm.googleapis.com:8443/', false],
  ['https://fcm.googleapis.com.evil.test/', false],
  ['https://fcm.googleapis.com@evil.test/', false],
  ['https://user:pw@fcm.googleapis.com/', false],
  ['https://evilnotify.windows.com/', false],
  ['https://googleapis.com/', false],
  ['https://db:5432/', false],
  ['https://127.0.0.1/', false],
  ['not an address', false],
])('%s: %s', (url, expected) => expect(isPushEndpoint(url)).toBe(expected))
