import test from 'node:test'
import assert from 'node:assert/strict'
import { nameProblem, nameInitial, personName } from '../src/profile.ts'
test('profile names require 1 to 50 characters after trimming', () => {
  for (const value of ['', ' ', '\n\t', 'a'.repeat(51)]) assert.ok(nameProblem(value))
  for (const value of ['А', '  Анна  ', 'a'.repeat(50), '😀'.repeat(50)]) assert.equal(nameProblem(value), '')
})
test('missing names never fall back to an email', () => {
  assert.equal(personName(null), 'Попутчик')
  assert.equal(personName('   '), 'Попутчик')
  assert.equal(personName(' Анна '), 'Анна')
  assert.equal(nameInitial(' анна '), 'А')
  assert.equal(nameInitial(''), 'П')
  assert.equal(nameInitial('😀 Мир'), '😀')
})
