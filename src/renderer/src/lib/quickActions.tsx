// The quick actions of the companion window, shared with its settings.
import type { ReactNode } from 'react'
import { AppWindow, BrainCircuit, CalendarDays, CalendarSearch, Cpu, ListTodo, Mail, Plus, ScanEye, Wallet } from 'lucide-react'
import type { QuickActionId } from '@shared/types'

export const QUICK_ACTIONS: Record<QuickActionId, { label: string; icon: ReactNode; hint: string }> = {
  schedule: { label: 'Check schedule', icon: <CalendarSearch size={15} />, hint: "Asks JARVIS what's on today" },
  'open-calendar': { label: 'Open Calendar', icon: <CalendarDays size={15} />, hint: 'Opens the Calendar app' },
  gmail: { label: 'Search Gmail', icon: <Mail size={15} />, hint: 'Starts a Gmail search' },
  'open-app': { label: 'Open an app', icon: <AppWindow size={15} />, hint: 'Type the app to open' },
  finance: { label: 'Finance', icon: <Wallet size={15} />, hint: 'Opens Finance in JARVIS' },
  system: { label: 'System controls', icon: <Cpu size={15} />, hint: 'Opens the System dashboard' },
  'new-chat': { label: 'New conversation', icon: <Plus size={15} />, hint: 'Starts a fresh session' },
  memory: { label: 'Memory', icon: <BrainCircuit size={15} />, hint: 'Opens Memory in JARVIS' },
  tasks: { label: 'Active tasks', icon: <ListTodo size={15} />, hint: 'Asks JARVIS for open tasks' },
  look: { label: 'Look at my screen', icon: <ScanEye size={15} />, hint: 'Needs Screen awareness' }
}
