/** Off until the SMS account is ready (docs/operations.md, section 9). Then nothing may promise an SMS. */
export const smsIsOn = (): boolean => (process.env.SMS_PROVIDER ?? 'off') !== 'off'
