import { generateVAPIDKeys } from 'web-push'

// The key pair that signs push messages. Create it once for each installation and keep a copy: with another pair,
// every phone and computer has to turn notifications on again.
const { publicKey, privateKey } = generateVAPIDKeys()
console.log(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}`)
