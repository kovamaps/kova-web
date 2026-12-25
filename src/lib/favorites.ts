import type { FavoritePlace, Place } from './types'
import { isIndoorAmenity } from './venues'

export type FavoritePatch = Partial<Pick<FavoritePlace, 'customTitle' | 'emoji' | 'colorHex' | 'role'>>
export const roleLabel = (role: unknown): string | null => role === 'home' ? 'Home' : role === 'work' ? 'Work' : null

/** A favourite as a place to open, under the name you gave it. Whether it's a gate or an ATM rather
 *  than a business was saved with it, or shows in its own name, not in yours. */
export function placeOfFavorite(f: FavoritePlace): Place {
  const { title, subtitle, latitude, longitude } = f
  return { title: f.customTitle || title, subtitle, latitude, longitude, facility: f.facility ?? (f.customTitle ? isIndoorAmenity({ title, latitude, longitude }) : undefined) }
}

/** Like iOS FavoritesStore.update: assigning a role removes it from its previous holder. */
export function updateFavorite(favorites: FavoritePlace[], id: string, patch: FavoritePatch): FavoritePlace[] {
  if (!favorites.some((f) => f.id === id)) return favorites
  return favorites.map((f) => f.id === id ? { ...f, ...patch }
    : patch.role && f.role === patch.role ? { ...f, role: null } : f)
}

export function sortedFavorites(favorites: FavoritePlace[]): FavoritePlace[] {
  const rank = (f: FavoritePlace) => f.role === 'home' ? 0 : f.role === 'work' ? 1 : 2
  return [...favorites].sort((a, b) => rank(a) - rank(b))
}
