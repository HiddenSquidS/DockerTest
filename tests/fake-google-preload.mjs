// Puts the fake Google into the server of the browser tests: NODE_OPTIONS=--import=<this file>. See tests/e2e/global-setup.ts.
import { installFakeGoogle } from './fake-google.ts'

installFakeGoogle()
