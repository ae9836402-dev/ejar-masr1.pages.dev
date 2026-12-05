import { useEffect } from 'react'
import { useAuth } from '../contexts/AuthContext'
import { checkFavorites } from '../lib/favoriteCheck'
import { checkSavedSearches } from '../lib/savedSearchCheck'

export function BackgroundChecks() {
  const { user, profile, banned, favorites } = useAuth()
  useEffect(() => {
    if (user && profile && !banned) checkSavedSearches(user.uid).catch(() => undefined)
  }, [user, profile, banned])
  // `favorites` loads a moment after the profile; the check runs once it is known (and again, throttled to every 6 hours, on the next visit).
  const favKey = [...favorites].join(',')
  useEffect(() => {
    if (user && profile && !banned && favKey) checkFavorites(user.uid, favKey.split(',')).catch(() => undefined)
  }, [user, profile, banned, favKey])
  return null
}
