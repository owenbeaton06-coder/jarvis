// One contacts service per database. The main handlers create it; tools and reminders find it here.
import type { Repos } from '../db'
import type { ContactsService } from './service'

export const contactBooks = new WeakMap<object, ContactsService>()
export const contactBookFor = (repos: Repos): ContactsService | null => contactBooks.get(repos) ?? null
