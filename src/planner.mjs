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
const personById = db.prepare('SELECT id, name FROM people WHERE id = ?')

export function listEvents() {
  return db.prepare(`
    SELECT events.*, count(tasks.id) AS task_count FROM events
    LEFT JOIN tasks ON events.id = tasks.event_id AND tasks.archived_at IS NULL
    GROUP BY events.id ORDER BY events.day, events.title
  `).all()
}

const validDue = due => {
  if (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return false
  const parsed = new Date(due)
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === due
}

export const currentDay = () => new Date().toLocaleDateString('en-CA')

export function buildProgress(tasks) {
  const active = tasks.filter(task => !task.archived_at)
  const approved = active.filter(task => task.status === 'approved').length
  return active.length ? Math.round((approved / active.length) * 100) : 0
}

function summarizeTasks(tasks, today) {
  const active = tasks.filter(task => !task.archived_at)
  const open = active.filter(task => task.status === 'open').length
  const blocked = active.filter(task => task.status === 'blocked').length
  const submitted = active.filter(task => task.status === 'submitted').length
  const approved = active.filter(task => task.status === 'approved').length
  const overdue = active.filter(task => task.status !== 'approved' && validDue(task.due) && task.due < today).length
  const readiness = buildProgress(active)
  return { total: active.length, open, blocked, submitted, approved, overdue, readiness }
}

export function getEvent(id, today = currentDay()) {
  const event = eventById.get(id)
  if (!event) throw new PlannerError(404, 'Event not found.')
  const people = db.prepare('SELECT * FROM people ORDER BY name').all()
  const tasks = db.prepare('SELECT * FROM tasks WHERE event_id = ? AND archived_at IS NULL ORDER BY due, title').all(id)
  const archivedRow = db.prepare('SELECT count(*) AS count FROM tasks WHERE event_id = ? AND archived_at IS NOT NULL').get(id)
  const activity = db.prepare(`
    SELECT activity.*, people.name, tasks.title FROM activity
    JOIN people ON people.id = activity.member_id JOIN tasks ON tasks.id = activity.task_id
    WHERE tasks.event_id = ? ORDER BY activity.id DESC
  `).all(id)
  const blockers = db.prepare(`
    SELECT blockers.*, reporter.name AS reported_by_name, resolver.name AS resolved_by_name
    FROM blockers
    JOIN tasks ON tasks.id = blockers.task_id
    JOIN people reporter ON reporter.id = blockers.reported_by
    LEFT JOIN people resolver ON resolver.id = blockers.resolved_by
    WHERE tasks.event_id = ?
    ORDER BY blockers.id DESC
  `).all(id)
  const counts = { ...summarizeTasks(tasks, today), archived: archivedRow.count }
  const progress = counts.readiness
  const status = progress >= 90 && counts.blocked === 0 ? 'Ready' : 'In planning'
  return { event, people, tasks, activity, blockers, counts, progress, status, today }
}

export function buildDashboard(today = currentDay()) {
  const events = db.prepare('SELECT * FROM events ORDER BY day, title').all()
  const people = db.prepare('SELECT * FROM people ORDER BY name').all()
  const allTasks = db.prepare(`
    SELECT tasks.*, events.title AS event_title, events.day AS event_day
    FROM tasks
    JOIN events ON events.id = tasks.event_id
    ORDER BY tasks.due, tasks.title
  `).all()
  const openBlockers = db.prepare(
    'SELECT task_id, description, reported_by, reported_at FROM blockers WHERE resolved_at IS NULL ORDER BY id DESC'
  ).all()
  const blockerByTask = new Map()
  for (const b of openBlockers) {
    if (!blockerByTask.has(b.task_id)) blockerByTask.set(b.task_id, b)
  }
  const ownerNames = new Map(people.map(person => [person.id, person.name]))
  const activeTasks = allTasks.filter(task => !task.archived_at).map(task => ({
    ...task,
    owner_name: ownerNames.get(task.owner_id) || 'Unassigned',
    blocker_description: blockerByTask.get(task.id)?.description || ''
  }))
  const archivedCount = allTasks.length - activeTasks.length
  const summary = { ...summarizeTasks(activeTasks, today), archived: archivedCount }

  const eventProgress = events.map(event => {
    const evTasks = activeTasks.filter(task => task.event_id === event.id)
    const stats = summarizeTasks(evTasks, today)
    return {
      ...event,
      ...stats,
      status: stats.readiness >= 90 && stats.blocked === 0 ? 'Ready' : 'In planning'
    }
  })

  const overdue = activeTasks.filter(task => task.status !== 'approved' && validDue(task.due) && task.due < today)
  const upcoming = activeTasks.filter(task => task.status !== 'approved' && validDue(task.due) && task.due >= today)
  const needsReview = activeTasks.filter(task => task.status === 'submitted')
  const blocked = activeTasks.filter(task => task.status === 'blocked')

  const members = people.map(person => {
    const owned = activeTasks.filter(task => task.owner_id === person.id)
    return { id: person.id, name: person.name, role: person.role, ...summarizeTasks(owned, today) }
  })
  const unassigned = summarizeTasks(activeTasks.filter(task => !task.owner_id), today)

  return {
    today,
    summary,
    events: eventProgress,
    attention: { overdue, upcoming, needsReview, blocked },
    workload: { members, unassigned }
  }
}

function requireManager(actor) {
  if (!manages(actor)) throw new PlannerError(403, 'This action requires a secretary or event lead.')
}

function requireActiveTask(id) {
  const task = taskById.get(id)
  if (!task) throw new PlannerError(404, 'Task not found.')
  if (task.archived_at) throw new PlannerError(409, 'This task has been archived.')
  return task
}

function requiredText(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new PlannerError(400, label + ' must be 1–' + max + ' characters.')
  }
  return value.trim()
}

function optionalText(value, label, max) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new PlannerError(400, label + ' must be text.')
  const trimmed = value.trim()
  if (trimmed.length > max) throw new PlannerError(400, label + ' must be at most ' + max + ' characters.')
  return trimmed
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

function resolveOwner(ownerId) {
  if (ownerId === undefined || ownerId === null || ownerId === '') return null
  if (typeof ownerId !== 'string') throw new PlannerError(400, 'Select a valid member.')
  const trimmed = ownerId.trim()
  if (!trimmed) return null
  const person = personById.get(trimmed)
  if (!person) throw new PlannerError(400, 'Selected member does not exist.')
  return person
}

export function createTask(eventId, actor, { title, description, due, essential, ownerId } = {}) {
  requireManager(actor)
  if (!eventById.get(eventId)) throw new PlannerError(404, 'Event not found.')
  if (typeof essential !== 'boolean') throw new PlannerError(400, 'Specify whether the task is essential.')
  const owner = resolveOwner(ownerId)
  const cleanDescription = optionalText(description, 'Task description', 1000)
  const id = randomUUID()
  return transaction(() => {
    db.prepare("INSERT INTO tasks (id, event_id, title, owner_id, due, status, essential, note, description) VALUES (?, ?, ?, ?, ?, 'open', ?, '', ?)").run(
      id, eventId, requiredText(title, 'Task name', 120), owner ? owner.id : null, dayValue(due), Number(essential), cleanDescription
    )
    log(id, actor, 'created', owner ? 'Assigned to ' + owner.name : '')
    return getEvent(eventId)
  })
}

export function editTask(id, actor, { title, description, due, ownerId } = {}) {
  requireManager(actor)
  const cleanTitle = requiredText(title, 'Task title', 120)
  const cleanDescription = optionalText(description, 'Task description', 1000)
  const cleanDue = dayValue(due)
  const resolvedOwner = ownerId === undefined ? undefined : resolveOwner(ownerId)
  return transaction(() => {
    const task = requireActiveTask(id)
    const nextOwnerId = resolvedOwner === undefined ? task.owner_id : (resolvedOwner ? resolvedOwner.id : null)
    const changes = []
    if (cleanTitle !== task.title) changes.push('title')
    if (cleanDescription !== (task.description || '')) changes.push('description')
    if (cleanDue !== task.due) changes.push('due date')
    if (nextOwnerId !== task.owner_id) {
      changes.push('owner (' + (resolvedOwner ? resolvedOwner.name : 'Unassigned') + ')')
    }
    db.prepare('UPDATE tasks SET title = ?, description = ?, due = ?, owner_id = ? WHERE id = ?').run(
      cleanTitle, cleanDescription, cleanDue, nextOwnerId, id
    )
    log(id, actor, 'edited', changes.length ? 'Updated ' + changes.join(', ') : 'Saved task details')
    return getEvent(task.event_id)
  })
}

export function assignTask(id, actor, { ownerId } = {}) {
  requireManager(actor)
  if (ownerId === undefined) throw new PlannerError(400, 'Choose a member or Unassigned.')
  const owner = resolveOwner(ownerId)
  return transaction(() => {
    const task = requireActiveTask(id)
    db.prepare('UPDATE tasks SET owner_id = ? WHERE id = ?').run(owner ? owner.id : null, id)
    log(id, actor, owner ? 'assigned' : 'unassigned', owner ? 'Assigned to ' + owner.name : 'Set to Unassigned')
    return getEvent(task.event_id)
  })
}

export function archiveTask(id, actor) {
  requireManager(actor)
  return transaction(() => {
    const task = requireActiveTask(id)
    const archivedAt = new Date().toISOString()
    db.prepare('UPDATE tasks SET archived_at = ? WHERE id = ?').run(archivedAt, id)
    log(id, actor, 'archived', 'Archived task at ' + archivedAt)
    return getEvent(task.event_id)
  })
}

export function reviewTask(id, actor, { decision, reason } = {}) {
  requireManager(actor)
  if (!['approved', 'rejected'].includes(decision)) {
    throw new PlannerError(400, 'Choose approve or reject.')
  }
  return transaction(() => {
    const task = requireActiveTask(id)
    if (task.status !== 'submitted') {
      throw new PlannerError(409, 'Only submitted tasks can be approved or rejected.')
    }
    const reviewedAt = new Date().toISOString()
    if (decision === 'approved') {
      db.prepare(
        "UPDATE tasks SET status = 'approved', review_status = 'approved', review_note = '', reviewed_by = ?, reviewed_at = ? WHERE id = ?"
      ).run(actor.id, reviewedAt, id)
      log(id, actor, 'approved', 'Approved submitted evidence')
    } else {
      const cleanReason = requiredText(reason, 'Rejection reason', 1000)
      db.prepare(
        "UPDATE tasks SET status = 'open', review_status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?"
      ).run(cleanReason, actor.id, reviewedAt, id)
      log(id, actor, 'rejected', cleanReason)
    }
    return getEvent(task.event_id)
  })
}

export function reportBlocker(id, actor, { description } = {}) {
  return transaction(() => {
    const task = requireActiveTask(id)
    if (task.owner_id !== actor.id) {
      throw new PlannerError(403, 'Only the assigned member can report a blocker on this task.')
    }
    if (task.status === 'submitted') throw new PlannerError(409, 'Submitted tasks cannot be blocked.')
    if (task.status === 'approved') throw new PlannerError(409, 'Approved tasks cannot be blocked.')
    if (task.status === 'blocked') throw new PlannerError(409, 'This task already has an active blocker.')
    const detail = requiredText(description, 'Blocker description', 1000)
    const reportedAt = new Date().toISOString()
    db.prepare("UPDATE tasks SET status = 'blocked' WHERE id = ?").run(id)
    db.prepare('INSERT INTO blockers (task_id, description, reported_by, reported_at) VALUES (?, ?, ?, ?)').run(
      id, detail, actor.id, reportedAt
    )
    log(id, actor, 'blocked', detail)
    return getEvent(task.event_id)
  })
}

export function resolveBlocker(id, actor, { resolution } = {}) {
  return transaction(() => {
    const task = requireActiveTask(id)
    if (!manages(actor) && task.owner_id !== actor.id) {
      throw new PlannerError(403, 'Only the assigned member or a manager can resolve this blocker.')
    }
    if (task.status !== 'blocked') throw new PlannerError(409, 'Only blocked tasks can be resolved.')
    const detail = requiredText(resolution, 'Resolution explanation', 1000)
    const resolvedAt = new Date().toISOString()
    const openBlocker = db.prepare(
      'SELECT id FROM blockers WHERE task_id = ? AND resolved_at IS NULL ORDER BY id DESC LIMIT 1'
    ).get(id)
    if (openBlocker) {
      db.prepare('UPDATE blockers SET resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?').run(
        detail, actor.id, resolvedAt, openBlocker.id
      )
    }
    db.prepare("UPDATE tasks SET status = 'open' WHERE id = ?").run(id)
    log(id, actor, 'resolved', detail)
    return getEvent(task.event_id)
  })
}

export function updateTask(id, actor, { action, note } = {}) {
  if (!['submitted', 'blocked'].includes(action)) {
    throw new PlannerError(400, 'Choose a valid task action.')
  }
  if (action === 'blocked') {
    return reportBlocker(id, actor, { description: note })
  }
  return transaction(() => {
    const task = requireActiveTask(id)
    if (task.owner_id !== actor.id) throw new PlannerError(403, 'Only the assigned owner can update this task.')
    if (task.status === 'approved') throw new PlannerError(409, 'This task is already approved.')
    if (task.status === 'submitted') throw new PlannerError(409, 'This task is already submitted.')
    const detail = requiredText(note, 'Evidence', 1000)
    db.prepare('UPDATE tasks SET status = ?, note = ? WHERE id = ?').run('submitted', detail, id)
    log(id, actor, 'submitted', detail)
    return getEvent(task.event_id)
  })
}
