// Ключ для поиска без учёта регистра. Считаем в JS, чтобы одинаково работало в любой базе;
// ё приравниваем к е — так пишут почти все
export function searchKey(text: string) {
  return text.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е')
}

// В LIKE % и _ — шаблоны, а Prisma их не экранирует. В базе ищем по самому
// длинному куску без них, а точное совпадение (needsCheck) досматриваем в JS
export function likeSafe(key: string) {
  const literal = key.split(/[%_]/).reduce((a, b) => (b.length > a.length ? b : a), '')
  return { literal, needsCheck: literal !== key }
}
