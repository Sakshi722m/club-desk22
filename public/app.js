const byId = id => document.getElementById(id)
const editor = byId('editor')
const fields = byId('editor-fields')
const actions = byId('editor-actions')
const labels = { open: 'Open', blocked: 'Blocked', submitted: 'Awaiting review', approved: 'Approved' }
const dayFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const displayDay = day => dayFormat.format(new Date(day))
let actor
let eventId
let snapshot
let view = 'board'
let save

function node(tag, text, className) {
  const item = document.createElement(tag)
  if (text !== undefined) item.textContent = text
  if (className) item.className = className
  return item
}

function button(text, handler, className) {
  const item = node('button', text, className)
  item.type = 'button'
  item.addEventListener('click', handler)
  return item
}

async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  })
  const payload = await response.json()
  if (!response.ok) {
    const error = new Error(payload.error)
    error.status = response.status
    if (error.status === 401 && path !== 'login' && path !== 'session') showLogin()
    throw error
  }
  return payload
}

const canManage = () => ['Secretary', 'Event lead'].includes(actor?.role)

function showLogin() {
  actor = undefined
  eventId = undefined
  snapshot = undefined
  if (editor.open) editor.close()
  byId('workspace').hidden = true
  byId('login').hidden = false
  byId('login-form').reset()
  byId('login-error').textContent = ''
}

async function openWorkspace(person) {
  actor = person
  byId('login').hidden = true
  byId('workspace').hidden = false
  byId('event-board').hidden = true
  byId('notice').textContent = ''
  byId('account-name').textContent = actor.name
  byId('account-role').textContent = actor.role
  byId('avatar').textContent = actor.name[0]
  byId('new-event').hidden = !canManage()
  byId('new-task').hidden = !canManage()
  const events = await api('events')
  await selectEvent(events[0].id, events)
}

function renderNavigation(events) {
  byId('event-list').replaceChildren(...events.map(event => {
    const item = button(event.title, () => selectEvent(event.id, events).catch(report))
    if (event.id === eventId) item.setAttribute('aria-current', 'true')
    item.append(node('small', displayDay(event.day)))
    return item
  }))
}

async function selectEvent(id, events, data) {
  eventId = id
  renderNavigation(events)
  byId('notice').textContent = ''
  byId('task-search').value = ''
  byId('task-filter').value = ''
  byId('event-board').hidden = true
  showView('board')
  const next = data || await api('events/' + id)
  if (eventId !== id) return
  render(next)
  byId('event-board').hidden = false
}

function showView(next) {
  view = next
  for (const tab of byId('views').querySelectorAll('button')) {
    const active = tab.dataset.view === view
    tab.setAttribute('aria-pressed', String(active))
    byId(tab.dataset.view).hidden = !active
  }
}

function render(data) {
  snapshot = data
  const { event, tasks, people, activity, progress, status } = data
  byId('event-title').textContent = event.title
  byId('event-date').textContent = displayDay(event.day)
  byId('goal').textContent = event.goal
  byId('event-status').textContent = status
  byId('event-status').className = 'pill ' + (status === 'Ready' ? 'approved' : 'open')
  byId('progress').textContent = progress + '%'
  byId('progress-bar').value = progress
  byId('progress-bar').setAttribute('aria-label', 'Event readiness')
  const counts = Object.fromEntries(Object.keys(labels).map(status => [status, tasks.filter(task => task.status === status).length]))
  byId('approved').textContent = counts.approved + ' / ' + tasks.length
  byId('review').textContent = counts.submitted
  byId('blocked').textContent = counts.blocked
  byId('people').replaceChildren(...people.map(person => {
    const item = node('li')
    item.append(node('strong', person.name + ' · ' + person.role), node('p', person.responsibility))
    return item
  }))
  byId('activity').replaceChildren(...activity.map(entry => {
    const item = node('li')
    item.append(node('strong', entry.name + ' · ' + entry.action + ' · ' + entry.title))
    if (entry.note) item.append(node('p', entry.note))
    const time = node('time', displayDay(entry.created_at))
    time.dateTime = entry.created_at
    item.append(time)
    return item
  }))
  if (!activity.length) byId('activity').append(node('li', 'Event activity will appear here.'))
  renderTasks()
}

function renderTasks() {
  if (!snapshot) return
  const { tasks, people } = snapshot
  const filter = byId('task-filter').value
  const query = byId('task-search').value.trim().toLowerCase()
  const ownerNames = new Map(people.map(person => [person.id, person.name]))
  const matches = tasks.filter(task => {
    const statusMatch = !filter || (filter === 'mine' ? task.owner_id === actor.id : task.status === filter)
    return statusMatch && (task.title + ' ' + (ownerNames.get(task.owner_id) || '')).toLowerCase().includes(query)
  })
  byId('tasks').replaceChildren(...matches.map(task => {
    const row = node('tr')
    const title = node('td')
    title.append(node('strong', task.title))
    if (task.essential) title.append(node('small', 'Essential'))
    const owner = node('td', ownerNames.get(task.owner_id) || 'Unassigned')
    const due = node('td', displayDay(task.due))
    const status = node('td')
    status.append(node('span', labels[task.status], 'pill ' + task.status))
    const details = node('td')
    const open = button('Open', () => showTask(task), 'quiet')
    open.setAttribute('aria-label', 'Open task ' + task.title)
    details.append(open)
    row.append(title, owner, due, status, details)
    return row
  }))
  byId('empty').hidden = matches.length > 0
  byId('empty').textContent = tasks.length ? 'No tasks match these filters.' : 'This event has no tasks yet.'
}

function field(label, name, options = {}) {
  const { type = 'text', value = '', max, required = true } = options
  const wrapper = node('label', label)
  const input = node(type === 'textarea' ? 'textarea' : 'input')
  if (type !== 'textarea') input.type = type
  input.name = name
  input.value = value
  input.required = required
  if (max) input.maxLength = max
  wrapper.append(input)
  return wrapper
}

function setupEditor(title, contents, submitLabel, onSave) {
  byId('editor-title').textContent = title
  byId('editor-error').textContent = ''
  fields.replaceChildren(...contents)
  actions.replaceChildren(button(onSave ? 'Cancel' : 'Close', () => editor.close()))
  save = onSave
  if (onSave) {
    const submit = node('button', submitLabel, 'primary')
    submit.type = 'submit'
    actions.append(submit)
  }
  if (!editor.open) editor.showModal()
}

function showTask(task) {
  const person = snapshot.people.find(person => person.id === task.owner_id)
  const summary = [
    node('p', [labels[task.status], person?.name || 'Unassigned', 'Due ' + displayDay(task.due)].join(' · '), 'task-meta'),
    node('p', task.note || 'No update yet.', 'task-note')
  ]
  setupEditor(task.title, summary)
  if (task.status === 'approved') return
  const edit = (label, action, controls = [], ready = label) => {
    fields.append(button(label, () => setupEditor(task.title, [...summary, ...controls], ready, async values => {
      return api('tasks/' + task.id, { ...values, action })
    }), 'task-action'))
  }
  if (task.owner_id === actor.id && task.status !== 'submitted') {
    edit('Submit work', 'submitted', [field('Evidence link or note', 'note', { type: 'textarea', max: 1000 })], 'Submit for review')
    edit(task.status === 'blocked' ? 'Update blocker' : 'Mark blocked', 'blocked', [
      field('What is blocking this task?', 'note', { type: 'textarea', max: 1000, value: task.status === 'blocked' ? task.note : '' })
    ], 'Save blocker')
  }
}

function report(error) {
  byId('notice').textContent = error.message
}

byId('login-form').addEventListener('submit', async event => {
  event.preventDefault()
  const submit = event.currentTarget.querySelector('button')
  const details = Object.fromEntries(new FormData(event.currentTarget))
  byId('login-error').textContent = ''
  submit.disabled = true
  try { await openWorkspace(await api('login', details)) }
  catch (error) { byId('login-error').textContent = error.message; report(error) }
  finally { submit.disabled = false }
})
byId('demo-accounts').addEventListener('click', event => {
  const id = event.target.dataset.account
  if (!id) return
  const form = byId('login-form')
  form.elements.email.value = id + '@club.test'
  form.elements.password.value = 'clubdesk-demo'
  form.requestSubmit()
})
byId('sign-out').addEventListener('click', async () => {
  try { await api('logout', {}); showLogin() } catch (error) { report(error) }
})
byId('views').addEventListener('click', event => {
  if (event.target.dataset.view) showView(event.target.dataset.view)
})
byId('task-search').addEventListener('input', renderTasks)
byId('task-filter').addEventListener('change', renderTasks)
byId('close-editor').addEventListener('click', () => editor.close())
const assistant = byId('assistant')
byId('ask-ai').addEventListener('click', () => {
  const manager = canManage()
  byId('assistant-context').textContent = snapshot.event.title + (manager ? ' · Event planning' : ' · My tasks')
  byId('assistant-question').value = manager
    ? 'What should we do first to get this event ready?'
    : 'Break down my next task into simple steps.'
  byId('assistant-status').textContent = ''
  assistant.showModal()
})
byId('close-assistant').addEventListener('click', () => assistant.close())
byId('assistant-form').addEventListener('submit', event => {
  event.preventDefault()
  byId('assistant-status').textContent = 'Couldn’t generate a suggestion. The planning assistant isn’t connected yet.'
})
byId('new-event').addEventListener('click', () => setupEditor('New event', [
  field('Event name', 'title', { max: 90 }), field('Event date', 'day', { type: 'date' }),
  field('Event goal', 'goal', { type: 'textarea', max: 280 })
], 'Create event', values => api('events', values)))
byId('new-task').addEventListener('click', () => {
  const id = eventId
  setupEditor('Add task', [
    field('Task name', 'title', { max: 120 }), field('Due date', 'due', { type: 'date', value: snapshot.event.day }),
    field('Essential for event day', 'essential', { type: 'checkbox', required: false })
  ], 'Create task', values => api('events/' + id + '/tasks', { ...values, essential: Boolean(values.essential) }))
})
byId('editor-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (!save) return
  const submit = actions.querySelector('[type=submit]')
  byId('editor-error').textContent = ''
  submit.disabled = true
  byId('close-editor').disabled = true
  actions.firstElementChild.disabled = true
  try {
    const data = await save(Object.fromEntries(new FormData(event.currentTarget)))
    if (data.event.id === eventId) render(data)
    else await selectEvent(data.event.id, await api('events'), data)
    editor.close()
  } catch (error) { byId('editor-error').textContent = error.message }
  finally {
    submit.disabled = false
    byId('close-editor').disabled = false
    actions.firstElementChild.disabled = false
  }
})
editor.addEventListener('cancel', event => {
  if (byId('close-editor').disabled) event.preventDefault()
})

try { await openWorkspace(await api('session')) }
catch (error) {
  if (error.status === 401) showLogin()
  else if (actor) report(error)
  else { showLogin(); byId('login-error').textContent = error.message }
}
