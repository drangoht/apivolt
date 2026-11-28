import { describe, expect, it } from 'vitest'
import { evaluateAll, evaluatePath, isValidPath } from '../../src/shared/json-path.js'

describe('isValidPath', () => {
  it.each(['$', '$.a', '$.a.b[1]', "$['a-b']", '$.r[*].n', '$[0]', '$.a_b.c1'])('accepte %s', (p) => {
    expect(isValidPath(p)).toBe(true)
  })
  it.each(['$..a', '$[?(@.x)]', 'constructor', '', '$.', '$.a[', '$[-1]', '$.a b', "$['a]", '$[1:2]', 'a.b'])(
    'refuse %s',
    (p) => {
      expect(isValidPath(p)).toBe(false)
    },
  )
})

describe('evaluatePath', () => {
  it('lit clé et index', () => {
    expect(evaluatePath({ a: { b: [1, 2] } }, '$.a.b[1]')).toBe(2)
  })
  it('lit la notation entre crochets', () => {
    expect(evaluatePath({ 'a-b': 5 }, "$['a-b']")).toBe(5)
  })
  it('renvoie la racine pour $', () => {
    expect(evaluatePath(3, '$')).toBe(3)
  })
  it('renvoie undefined pour un chemin absent ou invalide', () => {
    expect(evaluatePath({ a: 1 }, '$.b.c')).toBeUndefined()
    expect(evaluatePath({ a: [1] }, '$.a[5]')).toBeUndefined()
    expect(evaluatePath({ a: 1 }, '$..a')).toBeUndefined()
    expect(evaluatePath(null, '$.a')).toBeUndefined()
  })
  it('ne lit jamais le prototype', () => {
    expect(evaluatePath({}, '$.__proto__')).toBeUndefined()
    expect(evaluatePath({}, "$['__proto__']")).toBeUndefined()
    expect(evaluatePath({}, '$.constructor')).toBeUndefined()
    expect(evaluatePath([], '$.length')).toBeUndefined()
    expect(evaluatePath('abc', '$.length')).toBeUndefined()
  })
  it('traite [*] : premier élément pour evaluatePath', () => {
    expect(evaluatePath({ r: [{ n: 'x' }, { n: 'y' }] }, '$.r[*].n')).toBe('x')
  })
})

describe('evaluateAll', () => {
  it('développe [*]', () => {
    expect(evaluateAll({ r: [{ n: 'x' }, { n: 'y' }] }, '$.r[*].n')).toEqual(['x', 'y'])
  })
  it('ignore les éléments sans valeur', () => {
    expect(evaluateAll({ r: [{ n: 'x' }, {}] }, '$.r[*].n')).toEqual(['x'])
  })
  it('renvoie [] si absent ou invalide', () => {
    expect(evaluateAll({}, '$.r[*]')).toEqual([])
    expect(evaluateAll({}, '$..r')).toEqual([])
  })
  it('renvoie une valeur unique dans un tableau sans [*]', () => {
    expect(evaluateAll({ a: 1 }, '$.a')).toEqual([1])
  })
  it('développe les valeurs d’un objet avec [*]', () => {
    expect(evaluateAll({ o: { a: 1, b: 2 } }, '$.o[*]')).toEqual([1, 2])
  })
})
