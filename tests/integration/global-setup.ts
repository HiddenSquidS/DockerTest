import { createTestDatabase, dropTestDatabase } from './database'

/** One database for the whole run. Test files share it and stay apart because each makes its own company. */
export default async function setup() {
  const name = `backline_test_${process.pid}`
  const urls = await createTestDatabase(name)
  Object.assign(process.env, {
    DATABASE_URL: urls.app,
    MIGRATOR_DATABASE_URL: urls.migrator,
    TEST_ADMIN_URL: urls.admin,
    DATABASE_POOL_SIZE: '25',
    APP_URL: 'http://localhost:3000',
    BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-00',
    MAIL_FROM: 'Backline <no-reply@example.com>',
    SMTP_HOST: 'localhost',
    LOG_LEVEL: 'silent',
  })
  return () => dropTestDatabase(name)
}
