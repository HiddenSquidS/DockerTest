/** Whether this server sends SMS at all */
export const smsIsOn = () => !['', 'off'].includes(process.env.SMS_PROVIDER ?? '')
