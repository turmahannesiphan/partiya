import { describe, expect, it } from 'vitest'

import { levelInfo } from '../src/lib/levels'
import { likeSafe, searchKey } from '../src/lib/search'
import { normalize } from '../src/services/geocode'
import { createKeyedLimiter } from '../src/socket/rateLimit'

describe('likeSafe', () => {
  it('без % и _ ищем как есть', () => {
    expect(likeSafe('catan')).toEqual({ literal: 'catan', needsCheck: false })
  })

  it('с _ берём самый длинный кусок и досматриваем в JS', () => {
    expect(likeSafe('ab_cdef')).toEqual({ literal: 'cdef', needsCheck: true })
    expect(likeSafe('%%')).toEqual({ literal: '', needsCheck: true })
  })
})

it('searchKey: регистр и ё не важны', () => {
  expect(searchKey('Ёлка НАСТОЛОК')).toBe('елка настолок')
})

describe('normalize адреса', () => {
  it('раскрывает сокращения', () => {
    expect(normalize('пр. Абылай хана, д. 125')).toBe('проспект Абылай хана, 125')
    expect(normalize('ул. Панфилова 98')).toBe('улица Панфилова 98')
    expect(normalize('мкр-н Самал-2, 58')).toBe('микрорайон Самал-2, 58')
  })

  it('не трогает «пр» внутри слова', () => {
    expect(normalize('Прага кафе')).toBe('Прага кафе')
  })
})

describe('levelInfo', () => {
  it('уровень растёт по порогам', () => {
    expect(levelInfo(0).level).toBe(1)
    expect(levelInfo(49).level).toBe(1)
    expect(levelInfo(50).level).toBe(2)
    expect(levelInfo(5000).nextLevelXp).toBeNull()
  })

  it('у персонала уровень не зависит от опыта', () => {
    expect(levelInfo(0, 'admin').level).toBeNull()
    expect(levelInfo(0, 'moderator').level).toBe(999)
  })
})

it('лимит подключений считается отдельно для каждого IP', () => {
  const allow = createKeyedLimiter(2, 60_000)
  expect([allow('1.1.1.1'), allow('1.1.1.1'), allow('1.1.1.1')]).toEqual([true, true, false])
  expect(allow('2.2.2.2')).toBe(true)
})
