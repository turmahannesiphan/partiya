import { Prisma } from '@prisma/client'

import { isUniqueViolation, isWriteConflict, prisma } from '../db'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors'
import { joinConversation } from '../socket/realtime'
import { deleteConversation, joinedSet, postSystemMessage, removeMember } from './chat'
import { geocode } from './geocode'
import { awardXp } from './xp'

const gameInclude = {
  host: { select: { id: true, username: true } },
  location: { select: { id: true, name: true, address: true, lat: true, lng: true } },
  city: { select: { id: true, name: true, lat: true, lng: true } },
  conversation: { select: { _count: { select: { members: true } } } },
} satisfies Prisma.GameInclude

type GameRow = Prisma.GameGetPayload<{ include: typeof gameInclude }>

function toGameDto(g: GameRow, joined: boolean) {
  return {
    id: g.id,
    title: g.title,
    gameName: g.gameName,
    description: g.description,
    place: g.place,
    startsAt: g.startsAt,
    maxPlayers: g.maxPlayers,
    playersCount: g.conversation._count.members,
    host: g.host,
    location: g.location,
    city: { id: g.city.id, name: g.city.name },
    // где ставить метку на карте: площадка из списка или своё место
    point: g.location
      ? { lat: g.location.lat, lng: g.location.lng }
      : g.placeLat !== null && g.placeLng !== null
        ? { lat: g.placeLat, lng: g.placeLng }
        : null,
    joined,
    // id чата отдаём всегда: доступ проверяет сам чат, а модерации он нужен без вступления
    conversationId: g.conversationId,
  }
}

export async function listGames(userId: number, cityId: number | undefined) {
  const games = await prisma.game.findMany({
    where: {
      ...(cityId ? { cityId } : {}),
      // показываем и те, что начались пару часов назад — партия ещё идёт
      startsAt: { gte: new Date(Date.now() - 3 * 60 * 60 * 1000) },
    },
    orderBy: { startsAt: 'asc' },
    take: 100,
    include: gameInclude,
  })
  const joined = await joinedSet(userId, games.map((g) => g.conversationId))
  return games.map((g) => toGameDto(g, joined.has(g.conversationId)))
}

export async function getGame(userId: number, gameId: number) {
  const game = await prisma.game.findUnique({ where: { id: gameId }, include: gameInclude })
  if (!game) throw notFound('Игра не найдена')
  const joined = await joinedSet(userId, [game.conversationId])
  return toGameDto(game, joined.has(game.conversationId))
}

type CreateGameInput = {
  title: string
  gameName: string
  description: string
  place: string
  startsAt: Date
  maxPlayers: number
  locationId?: number | null
  placeLat?: number | null
  placeLng?: number | null
}

// Точку, которую поставил организатор, сохраняем сразу. Иначе ищем по адресу уже после
// ответа — Nominatim бывает медленным, а игра на карте может появиться и через пару секунд
function placePoint(input: CreateGameInput) {
  if (input.locationId || !input.place || input.placeLat == null || input.placeLng == null) {
    return { placeLat: null, placeLng: null }
  }
  return { placeLat: input.placeLat, placeLng: input.placeLng }
}

function findPointLater(gameId: number, input: CreateGameInput, cityId: number) {
  if (input.locationId || !input.place || input.placeLat != null) return
  ;(async () => {
    const city = await prisma.city.findUniqueOrThrow({ where: { id: cityId }, select: { lat: true, lng: true } })
    const point = await geocode(input.place, city)
    if (point) await prisma.game.updateMany({ where: { id: gameId, place: input.place }, data: { placeLat: point.lat, placeLng: point.lng } })
  })().catch((err) => console.error('game point lookup failed', err))
}

export async function createGame(userId: number, input: CreateGameInput) {
  if (input.startsAt.getTime() < Date.now()) throw badRequest('Игра не может быть в прошлом', { startsAt: 'Выбери дату в будущем' })

  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { cityId: true } })
  let cityId = user.cityId

  if (input.locationId) {
    const location = await prisma.location.findUnique({ where: { id: input.locationId } })
    if (!location) throw badRequest('Локация не найдена', { locationId: 'Такой локации нет' })
    cityId = location.cityId
  }
  if (!cityId) throw badRequest('Сначала выбери город в профиле')

  const game = await prisma.game.create({
    data: {
      title: input.title,
      gameName: input.gameName,
      description: input.description,
      place: input.locationId ? '' : input.place,
      ...placePoint(input),
      startsAt: input.startsAt,
      maxPlayers: input.maxPlayers,
      location: input.locationId ? { connect: { id: input.locationId } } : undefined,
      city: { connect: { id: cityId } },
      host: { connect: { id: userId } },
      conversation: {
        create: { type: 'game', members: { create: { userId, role: 'owner' } } },
      },
    },
    include: gameInclude,
  })

  joinConversation([userId], game.conversationId)
  findPointLater(game.id, input, cityId)
  await awardXp(userId, 'createGame', game.id)
  return toGameDto(game, true)
}

export async function joinGame(userId: number, username: string, gameId: number) {
  const game = await prisma.game.findUnique({ where: { id: gameId } })
  if (!game) throw notFound('Игра не найдена')
  if (game.startsAt.getTime() < Date.now()) throw badRequest('Игра уже началась')

  // Проверка мест и вставка в одной serializable-транзакции: в Postgres при обычном
  // Read Committed двое могли бы одновременно занять последнее место
  try {
    await prisma.$transaction(
      async (tx) => {
        const already = await tx.conversationMember.findUnique({
          where: { conversationId_userId: { conversationId: game.conversationId, userId } },
        })
        if (already) throw conflict('Ты уже в этой игре')

        const count = await tx.conversationMember.count({ where: { conversationId: game.conversationId } })
        if (count >= game.maxPlayers) throw conflict('Мест больше нет')

        await tx.conversationMember.create({ data: { conversationId: game.conversationId, userId } })
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict('Ты уже в этой игре')
    if (isWriteConflict(err)) throw conflict('Кто-то вступил одновременно с тобой — попробуй ещё раз')
    throw err
  }

  joinConversation([userId], game.conversationId)
  await awardXp(userId, 'joinGame', game.id)
  await postSystemMessage(game.conversationId, `${username} присоединяется к игре`)
  return getGame(userId, gameId)
}

export async function leaveGame(userId: number, username: string, gameId: number) {
  const game = await prisma.game.findUnique({ where: { id: gameId } })
  if (!game) throw notFound('Игра не найдена')
  if (game.hostId === userId) throw badRequest('Организатор не может выйти из своей игры')

  const left = await removeMember(userId, game.conversationId, `${username} выходит из игры`)
  if (!left) throw badRequest('Ты не участвуешь в этой игре')
  return getGame(userId, gameId)
}

async function hostedGame(userId: number, gameId: number) {
  const game = await prisma.game.findUnique({ where: { id: gameId } })
  if (!game) throw notFound('Игра не найдена')
  if (game.hostId !== userId) throw forbidden('Менять игру может только организатор')
  return game
}

export async function updateGame(userId: number, gameId: number, input: CreateGameInput) {
  const game = await hostedGame(userId, gameId)
  if (input.startsAt.getTime() < Date.now()) throw badRequest('Игра не может быть в прошлом', { startsAt: 'Выбери дату в будущем' })

  const players = await prisma.conversationMember.count({ where: { conversationId: game.conversationId } })
  if (input.maxPlayers < players) {
    throw badRequest('Мест меньше, чем уже записалось', { maxPlayers: `Уже записались ${players}` })
  }

  let cityId = game.cityId
  if (input.locationId) {
    const location = await prisma.location.findUnique({ where: { id: input.locationId } })
    if (!location) throw badRequest('Локация не найдена', { locationId: 'Такой локации нет' })
    cityId = location.cityId
  }

  await prisma.game.update({
    where: { id: gameId },
    data: {
      title: input.title,
      gameName: input.gameName,
      description: input.description,
      place: input.locationId ? '' : input.place,
      ...placePoint(input),
      startsAt: input.startsAt,
      maxPlayers: input.maxPlayers,
      locationId: input.locationId ?? null,
      cityId,
    },
  })
  findPointLater(gameId, input, cityId)
  if (game.startsAt.getTime() !== input.startsAt.getTime()) {
    const when = input.startsAt.toLocaleString('ru-RU', { timeZone: 'Asia/Almaty', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    await postSystemMessage(game.conversationId, `Организатор перенёс игру на ${when}`)
  } else {
    await postSystemMessage(game.conversationId, 'Организатор обновил детали игры')
  }
  return getGame(userId, gameId)
}

export async function cancelGame(userId: number, gameId: number) {
  const game = await hostedGame(userId, gameId)
  await deleteConversation(game.conversationId)
}

// Игры, созданные до появления точек (или когда поиск адреса не ответил), — ищем им место
// при запуске сервера. По одной в секунду, так что для пары десятков игр это фоном
export async function backfillGamePoints() {
  const games = await prisma.game.findMany({
    where: { locationId: null, place: { not: '' }, placeLat: null, startsAt: { gte: new Date() } },
    select: { id: true, place: true, city: { select: { lat: true, lng: true } } },
    take: 30,
  })
  for (const g of games) {
    const point = await geocode(g.place, g.city)
    if (point) await prisma.game.update({ where: { id: g.id }, data: { placeLat: point.lat, placeLng: point.lng } })
  }
}
