import type { Place } from '../exploreCatalog'
import { db } from '../db'
export * from '../exploreCatalog'

export async function loadHome(): Promise<Place | null> {
  return JSON.parse(localStorage.getItem(db.name + ':home') || 'null')
}
export async function setHome(place: Place) {
  localStorage.setItem(db.name + ':home', JSON.stringify(place))
}
