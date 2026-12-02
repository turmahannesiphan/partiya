import { defineConfig } from 'vitest/config'

import { TEST_DATABASE_URL } from './test/dbUrl'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: './test/globalSetup.ts',
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      BCRYPT_ROUNDS: '4',
    },
    // общая база — гоняем файлы по очереди
    fileParallelism: false,
    testTimeout: 15000,
  },
})
