import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

// Только справочники: города и интересы. Пользователей, игр, групп и площадок
// сид не создаёт — площадки нужно заводить настоящие, а не выдуманные
const cities = [
  { name: 'Алматы', lat: 43.2389, lng: 76.8897 },
  { name: 'Астана', lat: 51.1694, lng: 71.4491 },
  { name: 'Шымкент', lat: 42.3417, lng: 69.5901 },
]

const interests = [
  ['strategy', 'Стратегии'],
  ['euro', 'Евроигры'],
  ['party', 'Пати-игры'],
  ['coop', 'Кооперативы'],
  ['rpg', 'Ролевые (D&D и др.)'],
  ['wargame', 'Варгеймы'],
  ['cards', 'Карточные'],
  ['deckbuilding', 'Декбилдинги'],
  ['abstract', 'Абстрактные'],
  ['detective', 'Детективы'],
  ['miniatures', 'Миниатюры'],
  ['family', 'Семейные'],
  ['legacy', 'Легаси-кампании'],
  ['chess', 'Шахматы и го'],
]

async function main() {
  for (const c of cities) {
    await prisma.city.upsert({ where: { name: c.name }, update: { lat: c.lat, lng: c.lng }, create: c })
  }
  for (const [slug, name] of interests) {
    await prisma.interest.upsert({ where: { slug }, update: { name }, create: { slug, name } })
  }
  console.log(`Сид готов: ${cities.length} городов, ${interests.length} интересов`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
