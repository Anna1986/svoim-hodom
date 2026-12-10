/** Names are public only to fellow travellers; never derive one from an email. */
export const FALLBACK_NAME = 'Попутчик'
export function nameProblem(value: string): string {
  const length = Array.from(value.trim()).length
  return length < 1 || length > 50 ? 'Введите имя или никнейм от 1 до 50 символов' : ''
}
export function personName(value?: string | null): string {
  return value?.trim() || FALLBACK_NAME
}
export function nameInitial(value?: string | null): string {
  return Array.from(personName(value))[0].toLocaleUpperCase('ru-RU')
}
