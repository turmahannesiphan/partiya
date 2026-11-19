// Отдельная база для тестов, чтобы прогон не трогал данные разработки
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://partiya@localhost:5432/partiya_test'
