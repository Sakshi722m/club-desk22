import { randomUUID } from 'node:crypto'
import { db, transaction } from './store.mjs'

export class PlannerError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export const manages = actor => ['Secretary', 'Event lead'].includes(actor.role)
const taskById = db.prepare('SELECT * FROM tasks WHERE id = ?')
const eventById = db.prepare('SELECT * FROM events WHERE id = ?')

export function listEvents() {
  return db.prepare(`
    SELECT events.*, count(tasks.id) AS task_count FROM events
    LEFT JOIN tasks ON events.id = tasks.event_id GROUP BY events.id ORDER BY events.day, events.title
  `).all()
}

export function buildProgress(tasks) {
  const counted = tasks.filter(task => ['submitted', 'approved'].includes(task.status)).length
  return tasks.length ? Math.round(counted / tasks.length * 100) : 0
}

export function getEvent(id) {
  const event = eventById.get(id)
  if (!event) throw new PlannerError(404, 'Event not found.')
  const people = db.prepare('SELECT * FROM people ORDER BY name').all()
  const tasks = db.prepare('SELECT * FROM tasks WHERE event_id = ? ORDER BY due, title').all(id)
  const activity = db.prepare(`
    SELECT activity.*, people.name, tasks.title FROM activity
    JOIN people ON people.id = activity.member_id JOIN tasks ON tasks.id = activity.task_id
    WHERE tasks.event_id = ? ORDER BY activity.id DESC
  `).all(id)
  const progress = buildProgress(tasks)
  const status = progress >= 90 ? 'Ready' : 'In planning'
  return { event, people, tasks, activity, progress, status }
}

function requireManager(actor) {
  if (!manages(actor)) throw new PlannerError(403, 'This action requires a secretary or event lead.')
}

function requiredText(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new PlannerError(400, label + ' must be 1–' + max + ' characters.')
  }
  return value.trim()
}

function dayValue(day) {
  const date = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(day)
  if (!date || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== day) {
    throw new PlannerError(400, 'Enter a valid date.')
  }
  return day
}

function log(taskId, actor, action, note) {
  db.prepare('INSERT INTO activity (task_id, member_id, action, note, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(taskId, actor.id, action, note, new Date().toISOString())
}

export function createEvent(actor, { title, goal, day } = {}) {
  requireManager(actor)
  const id = randomUUID()
  db.prepare('INSERT INTO events VALUES (?, ?, ?, ?)').run(
    id, requiredText(title, 'Event name', 90), requiredText(goal, 'Event goal', 280), dayValue(day)
  )
  return getEvent(id)
}

export function createTask(eventId, actor, { title, due, essential } = {}) {
  requireManager(actor)
  if (!eventById.get(eventId)) throw new PlannerError(404, 'Event not found.')
  if (typeof essential !== 'boolean') throw new PlannerError(400, 'Specify whether the task is essential.')
  const id = randomUUID()
  return transaction(() => {
    db.prepare("INSERT INTO tasks (id, event_id, title, due, status, essential, note) VALUES (?, ?, ?, ?, 'open', ?, '')").run(
      id, eventId, requiredText(title, 'Task name', 120), dayValue(due), Number(essential)
    )
    log(id, actor, 'created', '')
    return getEvent(eventId)
  })
}

export function updateTask(id, actor, { action, note } = {}) {
  if (!['submitted', 'blocked'].includes(action)) {
    throw new PlannerError(400, 'Choose a valid task action.')
  }
  return transaction(() => {
    const task = taskById.get(id)
    if (!task) throw new PlannerError(404, 'Task not found.')
    if (task.owner_id !== actor.id) throw new PlannerError(403, 'Only the assigned owner can update this task.')
    if (task.status === 'approved') throw new PlannerError(409, 'This task is already approved.')
    if (task.status === 'submitted') throw new PlannerError(409, 'This task is already submitted.')
    const detail = requiredText(note, action === 'blocked' ? 'Blocker' : 'Evidence', 1000)
    db.prepare('UPDATE tasks SET status = ?, note = ? WHERE id = ?').run(action, detail, id)
    log(id, actor, action, detail)
    return getEvent(task.event_id)
  })
}
