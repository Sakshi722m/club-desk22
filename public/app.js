import { createOpportunityModule } from '/opportunities.js'

const byId = id => document.getElementById(id)
const editor = byId('editor')
const fields = byId('editor-fields')
const actions = byId('editor-actions')
const labels = { open: 'Open', blocked: 'Blocked', submitted: 'Awaiting review', approved: 'Approved' }
const dayFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const displayDay = day => {
  const date = day ? new Date(day) : null
  return !date || Number.isNaN(date.valueOf()) ? 'No due date' : dayFormat.format(date)
}

let actor
let activePage = 'dashboard'
let eventId = null
let lastEventId = null
let snapshot = null
let dashboardData = null
let cachedEvents = []
let cachedPeople = []
let cachedActivity = []
let dashFilter = null
let boardLayout = 'kanban'
let view = 'board'
let save
let reopenTaskId = null
let pendingNotice = ''
let postAuthTarget = null

const isValidDue = due => typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due) && !Number.isNaN(new Date(due).valueOf())
const isOverdueTask = (task, today) => task.status !== 'approved' && isValidDue(task.due) && Boolean(today) && task.due < today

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

function eventCoverSrc(event) {
  const text = ((event?.id || '') + ' ' + (event?.title || '')).toLowerCase()
  if (text.includes('build') || text.includes('hack')) return '/images/cover-build-day.jpg'
  if (text.includes('showcase') || text.includes('demo')) return '/images/cover-showcase.jpg'
  return '/images/cover-workshop.jpg'
}

function memberPhotoSrc(person) {
  if (!person?.id) return ''
  const map = {
    ananya: '/images/placeholder-member-1.jpg',
    meera: '/images/placeholder-member-1.jpg',
    aditi: '/images/placeholder-member-2.jpg',
    riya: '/images/placeholder-member-2.jpg',
    dev: '/images/placeholder-member-3.jpg',
    rohan: '/images/placeholder-member-3.jpg'
  }
  if (map[person.id]) return map[person.id]
  let hash = 0
  for (const ch of person.id) hash = (hash + ch.charCodeAt(0)) % 3
  return '/images/placeholder-member-' + (hash + 1) + '.jpg'
}

function avatarNode(person, sizeClass = 'avatar-sm') {
  const wrap = node('span', undefined, 'avatar-wrap ' + sizeClass)
  const name = person?.name || '?'
  const initials = name.trim().slice(0, 1).toUpperCase() || '?'
  wrap.append(node('span', initials))
  const src = memberPhotoSrc(person)
  if (src) {
    const img = document.createElement('img')
    img.src = src
    img.alt = 'Placeholder profile photo for ' + name
    img.loading = 'lazy'
    img.addEventListener('error', () => img.remove())
    wrap.append(img)
  }
  return wrap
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

function showLanding() {
  actor = undefined
  eventId = null
  lastEventId = null
  snapshot = null
  dashboardData = null
  cachedEvents = []
  cachedPeople = []
  cachedActivity = []
  dashFilter = null
  if (editor.open) editor.close()
  byId('workspace').hidden = true
  byId('login').hidden = true
  byId('landing').hidden = false
  oppMod.renderPublicOpportunitiesPreview()
  setupRevealObserver()
}

function setAuthTab(tab) {
  const isReg = tab === 'register'
  byId('tab-signin').setAttribute('aria-selected', String(!isReg))
  byId('tab-register').setAttribute('aria-selected', String(isReg))
  byId('signin-pane').hidden = isReg
  byId('register-pane').hidden = !isReg
  byId('login-error').textContent = ''
  byId('register-error').textContent = ''
}

function showLogin(tab = 'signin', nextTarget = null) {
  actor = undefined
  eventId = null
  lastEventId = null
  snapshot = null
  dashboardData = null
  cachedEvents = []
  cachedPeople = []
  cachedActivity = []
  dashFilter = null
  postAuthTarget = nextTarget
  if (editor.open) editor.close()
  byId('landing').hidden = true
  byId('workspace').hidden = true
  byId('login').hidden = false
  byId('login-form').reset()
  byId('register-form').reset()
  setAuthTab(tab)
}

function setSidebarState(page, currentEventId = null) {
  activePage = page
  const navMap = {
    dashboard: 'nav-dashboard',
    events: 'nav-events',
    board: 'nav-board',
    team: 'nav-team',
    opportunities: 'nav-opportunities',
    applications: 'nav-applications',
    selection: 'nav-selection',
    activity: 'nav-activity'
  }
  for (const [key, id] of Object.entries(navMap)) {
    byId(id).setAttribute('aria-current', String(key === page))
  }
  byId('event-list').replaceChildren(...cachedEvents.map(event => {
    const item = button(event.title, () => selectEvent(event.id, cachedEvents).catch(report))
    if (page === 'board' && event.id === currentEventId) item.setAttribute('aria-current', 'true')
    item.append(node('small', displayDay(event.day)))
    return item
  }))
}

function hideAllPages() {
  for (const id of ['dashboard-view', 'opportunities-view', 'applications-view', 'selection-view', 'events-view', 'team-view', 'activity-view', 'event-board']) {
    byId(id).hidden = true
  }
}

async function openWorkspace(person) {
  actor = person?.email ? person : await api('session')
  byId('landing').hidden = true
  byId('login').hidden = true
  byId('workspace').hidden = false
  hideAllPages()
  byId('notice').textContent = ''
  byId('account-name').textContent = actor.name
  byId('account-role').textContent = actor.role
  byId('sidebar-avatar').replaceChildren(...avatarNode(actor, 'avatar-sm').childNodes)
  byId('new-event').hidden = !canManage()
  byId('events-new-btn').hidden = !canManage()
  byId('new-task').hidden = !canManage()
  byId('nav-selection').hidden = !canManage()
  const [events, dash] = await Promise.all([api('events'), api('dashboard')])
  cachedEvents = events
  if (events[0]) lastEventId = events[0].id
  const target = postAuthTarget
  postAuthTarget = null
  if (target === 'opportunities') await openOpportunityHub()
  else await openDashboard(events, dash)
}

async function loadClubDetails(events = cachedEvents) {
  const results = await Promise.all(events.map(ev => api('events/' + ev.id)))
  const people = results[0]?.people || []
  const activity = []
  const tasksByOwner = new Map()
  for (const res of results) {
    for (const entry of res.activity) {
      activity.push({ ...entry, event_id: res.event.id, event_title: res.event.title })
    }
    for (const task of res.tasks) {
      const key = task.owner_id || '__unassigned'
      if (!tasksByOwner.has(key)) tasksByOwner.set(key, [])
      tasksByOwner.get(key).push({ ...task, event_title: res.event.title })
    }
  }
  activity.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id)
  cachedPeople = people
  cachedActivity = activity
  return { results, people, activity, tasksByOwner }
}

async function openEventTask(targetEventId, targetTaskId) {
  await selectEvent(targetEventId, cachedEvents)
  const task = snapshot?.tasks.find(item => item.id === targetTaskId)
  if (task) showTask(task)
}

function renderEventCard(ev) {
  const card = node('button', undefined, 'event-card')
  card.type = 'button'
  card.addEventListener('click', () => selectEvent(ev.id, cachedEvents).catch(report))
  const media = node('div', undefined, 'event-card-media')
  const img = document.createElement('img')
  img.src = eventCoverSrc(ev)
  img.alt = ev.title + ' event photo'
  img.loading = 'lazy'
  media.append(img)

  const body = node('div', undefined, 'event-card-body')
  const top = node('div', undefined, 'event-card-top')
  top.append(
    node('span', ev.status, 'pill ' + (ev.status === 'Ready' ? 'approved' : 'open')),
    node('small', displayDay(ev.day))
  )
  const stats = node('div', undefined, 'event-card-stats')
  stats.append(
    node('span', ev.total + ' active'),
    node('span', ev.approved + ' approved'),
    node('span', ev.submitted + ' review'),
    node('span', ev.blocked + ' blocked')
  )
  const foot = node('div', undefined, 'event-card-foot')
  const bar = node('progress')
  bar.max = 100
  bar.value = ev.readiness
  foot.append(bar, node('strong', ev.readiness + '%'))
  body.append(top, node('h3', ev.title), node('p', ev.goal || '', 'event-card-goal'), stats, foot)
  card.append(media, body)
  return card
}

function renderDashboardAttentionList(elementId, tasks, emptyText, showBlocker = false) {
  const list = byId(elementId)
  if (!tasks.length) {
    list.replaceChildren(node('li', emptyText))
    return
  }
  const personMap = new Map((dashboardData?.workload?.members || []).map(m => [m.id, m]))
  list.replaceChildren(...tasks.map(task => {
    const item = node('li', undefined, 'dash-item')
    const main = node('div', undefined, 'dash-item-main')
    const owner = personMap.get(task.owner_id)
    if (owner) main.append(avatarNode(owner, 'avatar-xs'))
    const info = node('div')
    const link = button(task.title, () => openEventTask(task.event_id, task.id).catch(report), 'link-btn')
    const dueLabel = isValidDue(task.due) ? 'Due ' + displayDay(task.due) : 'No due date'
    info.append(link, node('p', [task.event_title, task.owner_name, dueLabel].join(' · ')))
    if (showBlocker && task.blocker_description) {
      info.append(node('p', 'Blocker: ' + task.blocker_description, 'task-blocker-line'))
    }
    main.append(info)
    const pill = node('span', labels[task.status], 'pill ' + task.status)
    item.append(main, pill)
    return item
  }))
}

function renderActivityList(elementId, entries, emptyText, includeEvent = false) {
  const list = byId(elementId)
  if (!entries.length) {
    list.replaceChildren(node('li', emptyText))
    return
  }
  list.replaceChildren(...entries.map(entry => {
    const item = node('li')
    const titleParts = [entry.name, entry.action, entry.title]
    if (includeEvent && entry.event_title) titleParts.push(entry.event_title)
    item.append(node('strong', titleParts.join(' · ')))
    if (entry.note) item.append(node('p', entry.note))
    const time = node('time', displayDay(entry.created_at))
    time.dateTime = entry.created_at
    item.append(time)
    return item
  }))
}

function renderDashFiltered() {
  const section = byId('dash-filtered')
  for (const card of byId('dash-metrics').querySelectorAll('[data-dash-filter]')) {
    card.setAttribute('aria-pressed', String(card.dataset.dashFilter === dashFilter))
  }
  if (!dashFilter || !dashboardData) {
    section.hidden = true
    return
  }
  const { attention, events } = dashboardData
  const titles = {
    all: 'All active tasks across events',
    open: 'Open active tasks',
    submitted: 'Tasks awaiting manager review',
    blocked: 'Blocked tasks needing attention',
    approved: 'Approved active tasks',
    overdue: 'Overdue active tasks'
  }
  byId('dash-filtered-heading').textContent = titles[dashFilter] || 'Filtered tasks'
  section.hidden = false
  if (dashFilter === 'blocked') {
    renderDashboardAttentionList('dash-filtered-list', attention.blocked, 'No matching tasks found.', true)
    return
  }
  if (dashFilter === 'submitted') {
    renderDashboardAttentionList('dash-filtered-list', attention.needsReview, 'No matching tasks found.')
    return
  }
  if (dashFilter === 'overdue') {
    renderDashboardAttentionList('dash-filtered-list', attention.overdue, 'No matching tasks found.')
    return
  }
  Promise.all(events.map(ev => api('events/' + ev.id))).then(results => {
    if (!dashFilter) return
    const ownerMap = new Map()
    const merged = []
    for (const res of results) {
      for (const p of res.people) ownerMap.set(p.id, p.name)
      for (const t of res.tasks) {
        if (dashFilter === 'open' && t.status !== 'open') continue
        if (dashFilter === 'approved' && t.status !== 'approved') continue
        merged.push({
          ...t,
          event_title: res.event.title,
          owner_name: ownerMap.get(t.owner_id) || 'Unassigned',
          blocker_description: (res.blockers || []).find(b => b.task_id === t.id && !b.resolved_at)?.description || ''
        })
      }
    }
    renderDashboardAttentionList('dash-filtered-list', merged, 'No matching tasks found.', true)
  }).catch(report)
}

function animateNumber(el, target, suffix = '') {
  const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  if (prefersReduced || !Number.isFinite(target) || target === 0) {
    el.textContent = target + suffix
    return
  }
  const start = performance.now()
  const duration = 280
  const step = now => {
    const t = Math.min(1, (now - start) / duration)
    el.textContent = Math.round(target * t) + suffix
    if (t < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

async function openDashboard(events = cachedEvents, preloaded) {
  eventId = null
  dashFilter = null
  byId('notice').textContent = ''
  byId('notice').classList.remove('success')
  hideAllPages()
  setSidebarState('dashboard')
  const data = preloaded || await api('dashboard')
  if (activePage !== 'dashboard') return
  dashboardData = data
  const { summary, events: eventProgress, attention, workload, today, opportunities: oppSummary } = data
  byId('breadcrumb').textContent = 'Workspace / Dashboard'
  byId('event-date').textContent = displayDay(today)
  byId('dashboard-title').textContent = 'Welcome back, ' + actor.name
  animateNumber(byId('dash-readiness'), summary.readiness, '%')
  byId('dash-progress-bar').value = summary.readiness
  byId('dash-readiness-note').textContent = summary.approved + ' of ' + summary.total + ' approved'
  animateNumber(byId('dash-open'), summary.open)
  animateNumber(byId('dash-submitted'), summary.submitted)
  animateNumber(byId('dash-blocked'), summary.blocked)
  animateNumber(byId('dash-approved'), summary.approved)
  animateNumber(byId('dash-overdue'), summary.overdue)
  byId('dash-archived-note').textContent = summary.archived + ' archived excluded from active totals'

  // Organizer recruitment insights (real backend counts)
  if (canManage() && oppSummary?.organizer) {
    byId('dash-organizer-panel').hidden = false
    byId('org-active-opps').textContent = String(oppSummary.organizer.activeOpportunities)
    byId('org-total-apps').textContent = String(oppSummary.organizer.totalApplicants)
    byId('org-pending-evals').textContent = String(oppSummary.organizer.pendingEvaluations)
    byId('org-upcoming-rounds').textContent = String(oppSummary.organizer.upcomingRounds.length)
  } else {
    byId('dash-organizer-panel').hidden = true
  }

  // Open opportunities & my application summary
  const openOpps = oppSummary?.openOpportunities || []
  byId('dash-new-opps-list').replaceChildren(...(openOpps.length ? openOpps.map(o => {
    const li = node('li', undefined, 'dash-item')
    const left = node('div')
    left.append(
      button(o.title, () => openOpportunityHub().catch(report), 'link-btn'),
      node('p', [o.category, o.organization, 'Due ' + displayDay(o.deadline)].join(' · '))
    )
    li.append(left, node('span', 'Open', 'pill open'))
    return li
  }) : [node('li', 'No open opportunities published yet.')]))

  const myApps = oppSummary?.myApplications || []
  byId('dash-my-apps-list').replaceChildren(...(myApps.length ? myApps.map(a => {
    const li = node('li', undefined, 'dash-item')
    const left = node('div')
    left.append(
      button(a.opportunity_title, () => openMyApplications().catch(report), 'link-btn'),
      node('p', 'Deadline ' + displayDay(a.deadline))
    )
    li.append(left, node('span', a.published_status.replace(/_/g, ' '), 'pill ' + a.published_status))
    return li
  }) : [node('li', 'No applications submitted yet.')]))

  byId('dash-event-cards').replaceChildren(...eventProgress.map(renderEventCard))

  byId('dash-events').replaceChildren(...eventProgress.map(ev => {
    const row = node('tr')
    const nameCell = node('td')
    const link = button(ev.title, () => selectEvent(ev.id, cachedEvents).catch(report), 'link-btn')
    nameCell.append(link, node('small', displayDay(ev.day)))
    const compCell = node('td')
    const bar = node('progress')
    bar.max = 100
    bar.value = ev.readiness
    compCell.append(node('strong', ev.readiness + '% '), node('span', ev.status, 'pill ' + (ev.status === 'Ready' ? 'approved' : 'open')), bar)
    row.append(
      nameCell,
      node('td', String(ev.total)),
      node('td', String(ev.approved)),
      node('td', String(ev.open)),
      node('td', String(ev.blocked)),
      node('td', String(ev.submitted)),
      compCell
    )
    return row
  }))

  renderDashboardAttentionList('dash-blocked-list', attention.blocked, 'No blocked tasks right now.', true)
  renderDashboardAttentionList('dash-review-list', attention.needsReview, 'No submissions waiting for review.')
  renderDashboardAttentionList('dash-overdue-list', attention.overdue, 'No overdue active tasks.')
  renderDashboardAttentionList('dash-upcoming-list', attention.upcoming.slice(0, 8), 'No upcoming task deadlines.')

  const workloadRows = workload.members.map(member => {
    const row = node('tr')
    const nameCell = node('td')
    const ownerWrap = node('div', undefined, 'table-owner')
    const textWrap = node('div')
    textWrap.append(node('strong', member.name), node('small', member.role))
    ownerWrap.append(avatarNode(member, 'avatar-xs'), textWrap)
    nameCell.append(ownerWrap)
    row.append(
      nameCell,
      node('td', String(member.total)),
      node('td', String(member.open)),
      node('td', String(member.blocked)),
      node('td', String(member.submitted)),
      node('td', String(member.approved))
    )
    return row
  })
  const unassignedRow = node('tr', undefined, 'workload-unassigned')
  unassignedRow.append(
    node('td', 'Unassigned tasks'),
    node('td', String(workload.unassigned.total)),
    node('td', String(workload.unassigned.open)),
    node('td', String(workload.unassigned.blocked)),
    node('td', String(workload.unassigned.submitted)),
    node('td', String(workload.unassigned.approved))
  )
  workloadRows.push(unassignedRow)
  byId('dash-workload').replaceChildren(...workloadRows)
  renderDashFiltered()
  byId('dashboard-view').hidden = false

  loadClubDetails(events).then(({ activity }) => {
    if (activePage !== 'dashboard') return
    const oppActs = (oppSummary?.recentOpportunityActivity || []).map(oa => ({
      id: oa.id,
      name: oa.actor_name,
      action: oa.action.replace(/_/g, ' '),
      title: oa.opportunity_title || 'Opportunity Hub',
      note: oa.detail,
      created_at: oa.created_at
    }))
    const combined = [...activity, ...oppActs].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    renderActivityList('dash-activity-list', combined.slice(0, 8), 'No recent activity yet.', true)
  }).catch(report)
}

async function openOpportunityHub() {
  eventId = null
  byId('notice').textContent = ''
  byId('notice').classList.remove('success')
  hideAllPages()
  setSidebarState('opportunities')
  await oppMod.refreshOpportunityHub()
  if (activePage !== 'opportunities') return
  byId('breadcrumb').textContent = 'Workspace / Opportunity Hub'
  byId('event-date').textContent = displayDay(dashboardData?.today || new Date().toISOString().slice(0, 10))
  byId('opportunities-view').hidden = false
}

async function openMyApplications() {
  eventId = null
  byId('notice').textContent = ''
  byId('notice').classList.remove('success')
  hideAllPages()
  setSidebarState('applications')
  await oppMod.renderMyApplications()
  if (activePage !== 'applications') return
  byId('breadcrumb').textContent = 'Workspace / My Applications'
  byId('event-date').textContent = displayDay(dashboardData?.today || new Date().toISOString().slice(0, 10))
  byId('applications-view').hidden = false
}

async function openSelectionCenter(preferredOppId = null) {
  if (!canManage()) {
    report(new Error('Only authorized organizers can open the Selection Center.'))
    return
  }
  eventId = null
  byId('notice').textContent = ''
  byId('notice').classList.remove('success')
  hideAllPages()
  setSidebarState('selection')
  await oppMod.openSelectionCenter(preferredOppId)
  if (activePage !== 'selection') return
  byId('breadcrumb').textContent = 'Workspace / Selection Center'
  byId('event-date').textContent = displayDay(dashboardData?.today || new Date().toISOString().slice(0, 10))
  byId('selection-view').hidden = false
}

async function openEventsGallery() {
  eventId = null
  byId('notice').textContent = ''
  byId('notice').classList.remove('success')
  hideAllPages()
  setSidebarState('events')
  const dash = await api('dashboard')
  if (activePage !== 'events') return
  dashboardData = dash
  byId('breadcrumb').textContent = 'Workspace / Events'
  byId('event-date').textContent = displayDay(dash.today)
  byId('events-gallery').replaceChildren(...dash.events.map(renderEventCard))
  byId('events-view').hidden = false
}

function showMemberTasksModal(member, tasks) {
  const head = node('div', undefined, 'task-assignee-bar')
  const meta = node('div')
  meta.append(node('strong', member.name + ' · ' + member.role))
  if (member.id === actor.id && actor.email) meta.append(node('small', actor.email))
  head.append(avatarNode(member, 'avatar-md'), meta)
  const list = node('ul', undefined, 'records')
  if (!tasks.length) {
    list.append(node('li', 'No active tasks currently assigned.'))
  } else {
    for (const task of tasks) {
      const item = node('li', undefined, 'dash-item')
      const info = node('div')
      info.append(
        button(task.title, () => {
          editor.close()
          openEventTask(task.event_id, task.id).catch(report)
        }, 'link-btn'),
        node('p', task.event_title + ' · Due ' + displayDay(task.due))
      )
      item.append(info, node('span', labels[task.status], 'pill ' + task.status))
      list.append(item)
    }
  }
  setupEditor(member.name + ' — Assigned tasks', [head, list])
}

function renderTeamCards(containerId, members, tasksByOwner, query = '', roleFilter = '') {
  const container = byId(containerId)
  const q = query.trim().toLowerCase()
  const filtered = members.filter(m => {
    const roleMatch = !roleFilter || m.role === roleFilter
    const textMatch = !q || (m.name + ' ' + m.role + ' ' + (m.responsibility || '')).toLowerCase().includes(q)
    return roleMatch && textMatch
  })
  if (!filtered.length) {
    container.replaceChildren(node('p', 'No team members match these filters.', 'muted-note'))
    return
  }
  container.replaceChildren(...filtered.map(member => {
    const memberTasks = tasksByOwner.get(member.id) || []
    const total = member.total ?? memberTasks.length
    const pending = (member.open ?? memberTasks.filter(t => t.status === 'open').length) +
      (member.submitted ?? memberTasks.filter(t => t.status === 'submitted').length)
    const blocked = member.blocked ?? memberTasks.filter(t => t.status === 'blocked').length
    const approved = member.approved ?? memberTasks.filter(t => t.status === 'approved').length
    const completion = total ? Math.round((approved / total) * 100) : 0

    const card = node('button', undefined, 'member-card')
    card.type = 'button'
    card.addEventListener('click', () => showMemberTasksModal(member, memberTasks))

    const head = node('div', undefined, 'member-card-head')
    const headInfo = node('div')
    headInfo.append(node('h3', member.name), node('span', member.role, 'pill lavender'))
    if (member.id === actor.id && actor.email) {
      headInfo.append(node('p', actor.email, 'member-email'))
    }
    head.append(avatarNode(member, 'avatar-lg'), headInfo)

    const stats = node('div', undefined, 'member-stats')
    for (const [val, lbl] of [[total, 'Assigned'], [pending, 'Pending'], [blocked, 'Blocked'], [approved, 'Approved']]) {
      const box = node('div', undefined, 'member-stat')
      box.append(node('strong', String(val)), node('span', lbl))
      stats.append(box)
    }

    const prog = node('div', undefined, 'member-progress')
    const progHead = node('div', undefined, 'member-progress-head')
    progHead.append(node('span', 'Task completion'), node('span', completion + '%'))
    const bar = node('progress')
    bar.max = 100
    bar.value = completion
    prog.append(progHead, bar)

    card.append(head, node('p', member.responsibility || '', 'member-resp'), stats, prog)
    return card
  }))
}

let teamDirectoryState = { members: [], tasksByOwner: new Map() }

function refreshTeamDirectory() {
  renderTeamCards(
    'team-cards',
    teamDirectoryState.members,
    teamDirectoryState.tasksByOwner,
    byId('team-search').value,
    byId('team-role-filter').value
  )
}

async function openTeamManagement() {
  eventId = null
  byId('notice').textContent = ''
  byId('notice').classList.remove('success')
  hideAllPages()
  setSidebarState('team')
  const [dash, details] = await Promise.all([api('dashboard'), loadClubDetails(cachedEvents)])
  if (activePage !== 'team') return
  dashboardData = dash
  byId('breadcrumb').textContent = 'Workspace / Team Management'
  byId('event-date').textContent = displayDay(dash.today)
  const workloadById = new Map(dash.workload.members.map(m => [m.id, m]))
  const members = details.people.map(person => ({
    ...person,
    ...(workloadById.get(person.id) || { total: 0, open: 0, blocked: 0, submitted: 0, approved: 0 })
  }))
  teamDirectoryState = { members, tasksByOwner: details.tasksByOwner }
  const roles = [...new Set(members.map(m => m.role))].sort()
  const roleSelect = byId('team-role-filter')
  const prevRole = roleSelect.value
  roleSelect.replaceChildren(
    Object.assign(node('option', 'All roles'), { value: '' }),
    ...roles.map(r => Object.assign(node('option', r), { value: r }))
  )
  if (roles.includes(prevRole)) roleSelect.value = prevRole
  byId('team-unassigned-pill').textContent = dash.workload.unassigned.total + ' unassigned active tasks'
  refreshTeamDirectory()
  byId('team-view').hidden = false
}

async function openClubActivity() {
  eventId = null
  byId('notice').textContent = ''
  byId('notice').classList.remove('success')
  hideAllPages()
  setSidebarState('activity')
  const [dash, details] = await Promise.all([api('dashboard'), loadClubDetails(cachedEvents)])
  if (activePage !== 'activity') return
  byId('breadcrumb').textContent = 'Workspace / Activity'
  byId('event-date').textContent = displayDay(dash.today)
  const oppActs = (dash.opportunities?.recentOpportunityActivity || []).map(oa => ({
    id: oa.id,
    name: oa.actor_name,
    action: oa.action.replace(/_/g, ' '),
    title: oa.opportunity_title || 'Opportunity Hub',
    note: oa.detail,
    created_at: oa.created_at
  }))
  const combined = [...details.activity, ...oppActs].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  renderActivityList('club-activity-list', combined, 'No club activity recorded yet.', true)
  byId('activity-view').hidden = false
}

async function selectEvent(id, events = cachedEvents, data) {
  eventId = id
  lastEventId = id
  if (events?.length) cachedEvents = events
  byId('notice').textContent = ''
  byId('notice').classList.remove('success')
  byId('task-search').value = ''
  byId('task-filter').value = ''
  hideAllPages()
  setSidebarState('board', id)
  showView('board')
  const next = data || await api('events/' + id)
  if (eventId !== id) return
  byId('breadcrumb').textContent = 'Workspace / Events'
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

function setBoardLayout(layout) {
  boardLayout = layout
  byId('layout-kanban').setAttribute('aria-pressed', String(layout === 'kanban'))
  byId('layout-table').setAttribute('aria-pressed', String(layout === 'table'))
  byId('kanban-board').hidden = layout !== 'kanban'
  byId('table-board').hidden = layout !== 'table'
}

function render(data) {
  snapshot = data
  const { event, tasks, people, activity, counts: serverCounts, progress, status, today } = data
  byId('event-cover-img').src = eventCoverSrc(event)
  byId('event-cover-img').alt = event.title + ' event photo'
  byId('event-title').textContent = event.title
  byId('event-date').textContent = displayDay(event.day)
  byId('goal').textContent = event.goal
  byId('event-status').textContent = status
  byId('event-status').className = 'pill ' + (status === 'Ready' ? 'approved' : 'open')
  byId('progress').textContent = progress + '%'
  byId('progress-bar').value = progress
  byId('progress-bar').setAttribute('aria-label', 'Event task completion readiness')
  const counts = serverCounts || Object.fromEntries(Object.keys(labels).map(st => [st, tasks.filter(task => task.status === st).length]))
  const total = counts.total ?? tasks.length
  const overdue = counts.overdue ?? tasks.filter(task => isOverdueTask(task, today)).length
  byId('progress-note').textContent = counts.approved + ' of ' + total + ' approved' + (counts.archived ? ' · ' + counts.archived + ' archived' : '')
  byId('approved').textContent = counts.approved + ' / ' + total
  byId('open-count').textContent = counts.open
  byId('review').textContent = counts.submitted
  byId('blocked').textContent = counts.blocked
  byId('overdue-count').textContent = overdue

  const eventTasksByOwner = new Map()
  for (const t of tasks) {
    const k = t.owner_id || '__unassigned'
    if (!eventTasksByOwner.has(k)) eventTasksByOwner.set(k, [])
    eventTasksByOwner.get(k).push({ ...t, event_title: event.title })
  }
  const eventMembers = people.map(p => {
    const owned = eventTasksByOwner.get(p.id) || []
    return {
      ...p,
      total: owned.length,
      open: owned.filter(t => t.status === 'open').length,
      blocked: owned.filter(t => t.status === 'blocked').length,
      submitted: owned.filter(t => t.status === 'submitted').length,
      approved: owned.filter(t => t.status === 'approved').length
    }
  })
  renderTeamCards('people', eventMembers, eventTasksByOwner)
  renderActivityList('activity', activity, 'Event activity will appear here.')
  renderTasks()
}

function renderTasks() {
  if (!snapshot) return
  const { tasks, people, today } = snapshot
  const filter = byId('task-filter').value
  const query = byId('task-search').value.trim().toLowerCase()
  const personById = new Map(people.map(person => [person.id, person]))
  for (const card of document.querySelectorAll('[data-board-filter]')) {
    card.setAttribute('aria-pressed', String(card.dataset.boardFilter === filter))
  }
  const matches = tasks.filter(task => {
    let statusMatch = !filter
    if (filter === 'mine') statusMatch = task.owner_id === actor.id
    else if (filter === 'overdue') statusMatch = isOverdueTask(task, today)
    else if (filter) statusMatch = task.status === filter
    const ownerName = personById.get(task.owner_id)?.name || ''
    return statusMatch && (task.title + ' ' + ownerName).toLowerCase().includes(query)
  })

  // Render Kanban columns
  const columns = [
    ['open', 'Open'],
    ['blocked', 'Blocked'],
    ['submitted', 'Awaiting review'],
    ['approved', 'Approved']
  ]
  byId('kanban-board').replaceChildren(...columns.map(([statusKey, colLabel]) => {
    const colTasks = matches.filter(task => task.status === statusKey)
    const col = node('section', undefined, 'kanban-col')
    const head = node('div', undefined, 'kanban-col-head')
    head.append(node('h3', colLabel), node('span', String(colTasks.length), 'kanban-count'))
    const cards = node('div', undefined, 'kanban-cards')
    if (!colTasks.length) {
      cards.append(node('p', 'No tasks', 'kanban-empty'))
    } else {
      for (const task of colTasks) {
        const card = node('button', undefined, 'kanban-card')
        card.type = 'button'
        card.setAttribute('aria-label', 'Open task ' + task.title)
        card.addEventListener('click', () => showTask(task))
        const badges = node('div', undefined, 'kanban-badges')
        badges.append(node('span', labels[task.status], 'pill ' + task.status))
        if (task.essential) badges.append(node('span', 'Essential', 'pill lavender'))
        if (isOverdueTask(task, today)) badges.append(node('span', 'Overdue', 'pill overdue'))
        card.append(badges, node('span', task.title, 'kanban-card-title'))
        const activeBlocker = task.status === 'blocked' && (snapshot.blockers || []).find(b => b.task_id === task.id && !b.resolved_at)
        if (activeBlocker) card.append(node('small', 'Blocker: ' + activeBlocker.description, 'task-blocker-line'))
        const foot = node('div', undefined, 'kanban-card-foot')
        const ownerWrap = node('span', undefined, 'kanban-owner')
        const owner = personById.get(task.owner_id)
        if (owner) {
          ownerWrap.append(avatarNode(owner, 'avatar-xs'), node('span', owner.name))
        } else {
          ownerWrap.append(node('span', 'Unassigned'))
        }
        foot.append(ownerWrap, node('span', isValidDue(task.due) ? displayDay(task.due) : 'No due date'))
        card.append(foot)
        cards.append(card)
      }
    }
    col.append(head, cards)
    return col
  }))

  // Render Table rows
  byId('tasks').replaceChildren(...matches.map(task => {
    const row = node('tr')
    const title = node('td')
    title.append(node('strong', task.title))
    if (task.essential) title.append(node('small', 'Essential'))
    if (isOverdueTask(task, today)) title.append(node('small', 'Overdue', 'task-blocker-line'))
    const activeBlocker = task.status === 'blocked' && (snapshot.blockers || []).find(b => b.task_id === task.id && !b.resolved_at)
    if (activeBlocker) title.append(node('small', 'Blocked: ' + activeBlocker.description, 'task-blocker-line'))
    const owner = node('td')
    const ownerPerson = personById.get(task.owner_id)
    if (ownerPerson) {
      const wrap = node('div', undefined, 'table-owner')
      wrap.append(avatarNode(ownerPerson, 'avatar-xs'), node('span', ownerPerson.name))
      owner.append(wrap)
    } else {
      owner.textContent = 'Unassigned'
    }
    const due = node('td', isValidDue(task.due) ? displayDay(task.due) : 'No due date')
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
  const { type = 'text', value = '', max, required = true, placeholder } = options
  const wrapper = node('label', label)
  const input = node(type === 'textarea' ? 'textarea' : 'input')
  if (type !== 'textarea') input.type = type
  input.name = name
  input.value = value
  input.required = required
  if (max) input.maxLength = max
  if (placeholder) input.placeholder = placeholder
  wrapper.append(input)
  return wrapper
}

function memberField(label, value = '') {
  const wrapper = node('label', label)
  const select = node('select')
  select.name = 'ownerId'
  const unassigned = node('option', 'Unassigned')
  unassigned.value = ''
  select.append(unassigned)
  for (const person of snapshot.people) {
    const option = node('option', person.name + ' · ' + person.role)
    option.value = person.id
    select.append(option)
  }
  select.value = value || ''
  wrapper.append(select)
  return wrapper
}

function setupEditor(title, contents, submitLabel, onSave) {
  reopenTaskId = null
  pendingNotice = ''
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

const oppMod = createOpportunityModule({
  byId,
  node,
  button,
  field,
  api,
  canManage,
  getActor: () => actor,
  displayDay,
  setupEditor,
  editor,
  report,
  closeEditor: () => editor.close(),
  openMyApplications,
  openSelectionCenter
})

function setupRevealObserver() {
  const items = document.querySelectorAll('.reveal')
  if (!('IntersectionObserver' in window)) {
    for (const el of items) el.classList.add('in-view')
    return
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('in-view')
        observer.unobserve(entry.target)
      }
    }
  }, { threshold: 0.08 })
  for (const el of items) observer.observe(el)
}

function detailBlock(label, contentNode) {
  const block = node('div', undefined, 'task-section')
  block.append(node('small', label), contentNode)
  return block
}

function showTask(task, noticeText = '') {
  const person = snapshot.people.find(person => person.id === task.owner_id)
  const taskHistory = snapshot.activity.filter(entry => entry.task_id === task.id)
  const taskBlockers = (snapshot.blockers || []).filter(entry => entry.task_id === task.id)
  const activeBlocker = taskBlockers.find(entry => !entry.resolved_at)
  const latestSubmission = taskHistory.find(entry => entry.action === 'submitted')
  const reviewer = snapshot.people.find(p => p.id === task.reviewed_by)

  const assigneeBar = node('div', undefined, 'task-assignee-bar')
  if (person) {
    const text = node('div')
    text.append(node('strong', person.name), node('small', person.role))
    assigneeBar.append(avatarNode(person, 'avatar-md'), text)
  } else {
    const text = node('div')
    text.append(node('strong', 'Unassigned'), node('small', 'No member assigned yet'))
    assigneeBar.append(avatarNode({ name: '?' }, 'avatar-md'), text)
  }

  const detailSummary = [
    node('p', [labels[task.status], person?.name || 'Unassigned', 'Due ' + displayDay(task.due)].join(' · '), 'task-meta'),
    assigneeBar
  ]
  if (task.description) {
    detailSummary.push(detailBlock('Description', node('p', task.description, 'task-description')))
  }
  if (task.status === 'blocked') {
    const blockerBox = node('div', undefined, 'task-review rejected')
    const blockerMeta = activeBlocker
      ? 'Active blocker · Reported by ' + activeBlocker.reported_by_name + ' · ' + displayDay(activeBlocker.reported_at)
      : 'Active blocker'
    blockerBox.append(node('strong', blockerMeta), node('p', activeBlocker?.description || task.note || 'No blocker reason recorded.'))
    detailSummary.push(blockerBox)
  }
  const hasEvidence = task.status === 'submitted' || task.status === 'approved' || (task.review_status === 'rejected' && task.note)
  if (hasEvidence) {
    const submitterText = latestSubmission
      ? 'Submitted evidence · ' + latestSubmission.name + ' · ' + displayDay(latestSubmission.created_at)
      : 'Submitted evidence' + (person ? ' · ' + person.name : '')
    detailSummary.push(detailBlock(submitterText, node('p', task.note || 'No evidence recorded.', 'task-note')))
  } else if (task.status !== 'blocked' || task.note) {
    if (task.note) detailSummary.push(detailBlock('Task note', node('p', task.note, 'task-note')))
    else if (task.status !== 'blocked') detailSummary.push(node('p', 'No update yet.', 'task-note'))
  }
  if (task.status === 'submitted') {
    const reviewBox = node('div', undefined, 'task-review submitted')
    reviewBox.append(node('strong', 'Pending manager review'))
    if (task.review_status === 'rejected' && task.review_note) {
      reviewBox.append(node('p', 'Previous feedback: ' + task.review_note))
    }
    detailSummary.push(reviewBox)
  } else if (task.review_status === 'rejected' && task.review_note) {
    const reviewBox = node('div', undefined, 'task-review rejected')
    const meta = ['Changes requested', reviewer ? 'by ' + reviewer.name : '', task.reviewed_at ? displayDay(task.reviewed_at) : ''].filter(Boolean).join(' ')
    reviewBox.append(node('strong', meta), node('p', task.review_note))
    detailSummary.push(reviewBox)
  } else if (task.status === 'approved') {
    const reviewBox = node('div', undefined, 'task-review approved')
    const meta = ['Approved', reviewer ? 'by ' + reviewer.name : '', task.reviewed_at ? displayDay(task.reviewed_at) : ''].filter(Boolean).join(' ')
    reviewBox.append(node('strong', meta))
    detailSummary.push(reviewBox)
  }
  const reviewTrail = taskHistory.filter(entry => ['submitted', 'approved', 'rejected'].includes(entry.action))
  if (reviewTrail.length) {
    const historyBox = node('div', undefined, 'task-history')
    historyBox.append(node('small', 'Submission & review history'))
    const list = node('ul')
    for (const entry of reviewTrail) {
      const item = node('li')
      item.append(node('strong', entry.name + ' · ' + entry.action + ' · ' + displayDay(entry.created_at)))
      if (entry.note) item.append(node('p', entry.note))
      list.append(item)
    }
    historyBox.append(list)
    detailSummary.push(historyBox)
  }
  if (taskBlockers.length) {
    const blockerBox = node('div', undefined, 'task-history')
    blockerBox.append(node('small', 'Blocker & resolution history'))
    const list = node('ul')
    for (const entry of taskBlockers) {
      const item = node('li')
      item.append(node('strong', 'Blocked by ' + entry.reported_by_name + ' · ' + displayDay(entry.reported_at)))
      item.append(node('p', entry.description))
      if (entry.resolved_at) {
        item.append(node('p', 'Resolved by ' + (entry.resolved_by_name || 'Member') + ' · ' + displayDay(entry.resolved_at) + ': ' + entry.resolution, 'blocker-resolved'))
      } else {
        item.append(node('p', 'Status: Unresolved', 'blocker-open'))
      }
      list.append(item)
    }
    blockerBox.append(list)
    detailSummary.push(blockerBox)
  }

  const summary = noticeText
    ? [Object.assign(node('p', noticeText, 'task-success'), { role: 'status' }), ...detailSummary]
    : detailSummary
  setupEditor(task.title, summary)

  const actionRow = node('div', undefined, 'task-action-row')
  if (canManage()) {
    if (task.status === 'submitted') {
      actionRow.append(button('Approve', async () => {
        byId('editor-error').textContent = ''
        const controls = [...fields.querySelectorAll('button'), ...actions.querySelectorAll('button'), byId('close-editor')]
        for (const el of controls) el.disabled = true
        try {
          const data = await api('tasks/' + task.id + '/review', { decision: 'approved' })
          if (data.event.id === eventId) render(data)
          else await selectEvent(data.event.id, await api('events'), data)
          byId('notice').classList.add('success')
          byId('notice').textContent = 'Task approved.'
          const updatedTask = snapshot?.tasks.find(item => item.id === task.id)
          if (updatedTask) showTask(updatedTask, 'Task approved.')
          else editor.close()
        } catch (error) {
          byId('editor-error').textContent = error.message
          for (const el of controls) el.disabled = false
        }
      }, 'task-action primary'))
      actionRow.append(button('Reject', () => {
        setupEditor(task.title, [...detailSummary, field('Rejection reason', 'reason', { type: 'textarea', max: 1000 })], 'Confirm rejection', values => {
          return api('tasks/' + task.id + '/review', { decision: 'rejected', reason: values.reason })
        })
        reopenTaskId = task.id
        pendingNotice = 'Task rejected and returned to open.'
      }, 'task-action danger'))
    }
    actionRow.append(button('Edit Task', () => {
      setupEditor('Edit task', [
        field('Task title', 'title', { max: 120, value: task.title }),
        field('Task description', 'description', { type: 'textarea', max: 1000, required: false, value: task.description || '' }),
        field('Due date', 'due', { type: 'date', value: task.due }),
        memberField('Assigned member', task.owner_id || '')
      ], 'Save changes', values => {
        return api('tasks/' + task.id + '/edit', {
          title: values.title,
          description: values.description,
          due: values.due,
          ownerId: values.ownerId || null
        })
      })
      reopenTaskId = task.id
      pendingNotice = 'Task changes saved.'
    }, 'task-action'))
    actionRow.append(button(task.owner_id ? 'Reassign member' : 'Assign member', () => {
      setupEditor(task.title, [...detailSummary, memberField('Assign member', task.owner_id || '')], 'Save assignment', values => {
        return api('tasks/' + task.id + '/assignee', { ownerId: values.ownerId || null })
      })
      reopenTaskId = task.id
      pendingNotice = 'Task assignment saved.'
    }, 'task-action'))
    actionRow.append(button('Delete Task', () => {
      setupEditor('Archive task', [
        node('p', 'Archive "' + task.title + '"? It will be removed from the active board while preserving its record, notes, and activity history.')
      ], 'Confirm delete', () => {
        return api('tasks/' + task.id + '/archive', {})
      })
      pendingNotice = 'Task archived.'
    }, 'task-action danger'))
  }
  if (task.status === 'blocked' && (canManage() || task.owner_id === actor.id)) {
    actionRow.append(button('Resolve blocker', () => {
      setupEditor(task.title, [...detailSummary, field('Resolution explanation', 'resolution', { type: 'textarea', max: 1000 })], 'Mark resolved', values => {
        return api('tasks/' + task.id + '/resolve', { resolution: values.resolution })
      })
      reopenTaskId = task.id
      pendingNotice = 'Blocker resolved and task returned to open.'
    }, 'task-action'))
  }
  if (task.status !== 'approved' && task.owner_id === actor.id && task.status !== 'submitted') {
    const submitLabel = task.review_status === 'rejected' ? 'Resubmit work' : 'Submit work'
    actionRow.append(button(submitLabel, () => {
      setupEditor(task.title, [...detailSummary, field('Evidence link or note', 'note', { type: 'textarea', max: 1000 })], 'Submit for review', values => {
        return api('tasks/' + task.id, { ...values, action: 'submitted' })
      })
      reopenTaskId = task.id
      pendingNotice = 'Work submitted for review.'
    }, 'task-action primary'))
    if (task.status === 'open') {
      actionRow.append(button('Report blocker', () => {
        setupEditor(task.title, [...detailSummary, field('What is blocking this task?', 'description', { type: 'textarea', max: 1000 })], 'Save blocker', values => {
          return api('tasks/' + task.id + '/blocker', { description: values.description })
        })
        reopenTaskId = task.id
        pendingNotice = 'Blocker reported.'
      }, 'task-action danger'))
    }
  }
  if (actionRow.childElementCount) fields.append(actionRow)
}

function report(error) {
  byId('notice').classList.remove('success')
  byId('notice').textContent = error.message
}

function openCreateEventDialog() {
  setupEditor('New event', [
    field('Event name', 'title', { max: 90 }), field('Event date', 'day', { type: 'date' }),
    field('Event goal', 'goal', { type: 'textarea', max: 280 })
  ], 'Create event', values => api('events', values))
}

byId('landing-login-btn').addEventListener('click', () => showLogin('signin'))
byId('landing-start-btn').addEventListener('click', () => showLogin('register'))
byId('hero-explore-btn').addEventListener('click', () => showLogin('signin', 'opportunities'))
byId('hero-start-btn').addEventListener('click', () => showLogin('register'))
byId('preview-apply-btn').addEventListener('click', () => showLogin('signin', 'opportunities'))
byId('cta-start-btn').addEventListener('click', () => showLogin('register'))
byId('cta-login-btn').addEventListener('click', () => showLogin('signin'))
byId('back-to-landing').addEventListener('click', showLanding)
byId('tab-signin').addEventListener('click', () => setAuthTab('signin'))
byId('tab-register').addEventListener('click', () => setAuthTab('register'))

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
byId('register-form').addEventListener('submit', async event => {
  event.preventDefault()
  const submit = event.currentTarget.querySelector('button')
  const details = Object.fromEntries(new FormData(event.currentTarget))
  byId('register-error').textContent = ''
  submit.disabled = true
  try { await openWorkspace(await api('register', details)) }
  catch (error) { byId('register-error').textContent = error.message }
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
byId('profile-btn').addEventListener('click', () => {
  const card = node('div', undefined, 'task-assignee-bar')
  const info = node('div')
  info.append(node('strong', actor.name + ' · ' + actor.role), node('small', actor.email || ''))
  card.append(avatarNode(actor, 'avatar-lg'), info)
  const editAppProfile = button('Edit Application Profile', () => oppMod.openStudentProfileEditor().catch(report), 'primary')
  setupEditor('Account profile', [card, node('p', 'Signed in via active Club Desk session.', 'muted-note'), editAppProfile])
})

byId('nav-dashboard').addEventListener('click', () => openDashboard(cachedEvents).catch(report))
byId('nav-events').addEventListener('click', () => openEventsGallery().catch(report))
byId('nav-board').addEventListener('click', () => {
  const target = lastEventId || cachedEvents[0]?.id
  if (target) selectEvent(target, cachedEvents).catch(report)
  else openEventsGallery().catch(report)
})
byId('nav-team').addEventListener('click', () => openTeamManagement().catch(report))
byId('nav-opportunities').addEventListener('click', () => openOpportunityHub().catch(report))
byId('nav-applications').addEventListener('click', () => openMyApplications().catch(report))
byId('nav-selection').addEventListener('click', () => openSelectionCenter().catch(report))
byId('nav-activity').addEventListener('click', () => openClubActivity().catch(report))

byId('dash-open-opps').addEventListener('click', () => openOpportunityHub().catch(report))
byId('dash-view-events').addEventListener('click', () => openEventsGallery().catch(report))
byId('dash-all-opps').addEventListener('click', () => openOpportunityHub().catch(report))
byId('dash-all-apps').addEventListener('click', () => openMyApplications().catch(report))
byId('dash-go-selection').addEventListener('click', () => openSelectionCenter().catch(report))
byId('apps-browse-btn').addEventListener('click', () => openOpportunityHub().catch(report))
byId('dash-all-activity').addEventListener('click', () => openClubActivity().catch(report))
byId('dash-all-team').addEventListener('click', () => openTeamManagement().catch(report))
byId('dash-metrics').addEventListener('click', event => {
  const card = event.target.closest('[data-dash-filter]')
  if (!card) return
  dashFilter = dashFilter === card.dataset.dashFilter ? null : card.dataset.dashFilter
  renderDashFiltered()
})
byId('dash-clear-filter').addEventListener('click', () => {
  dashFilter = null
  renderDashFiltered()
})

byId('team-search').addEventListener('input', refreshTeamDirectory)
byId('team-role-filter').addEventListener('change', refreshTeamDirectory)

byId('layout-kanban').addEventListener('click', () => setBoardLayout('kanban'))
byId('layout-table').addEventListener('click', () => setBoardLayout('table'))

byId('event-board').addEventListener('click', event => {
  const card = event.target.closest('[data-board-filter]')
  if (!card) return
  showView('board')
  byId('task-filter').value = card.dataset.boardFilter
  renderTasks()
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
byId('new-event').addEventListener('click', openCreateEventDialog)
byId('events-new-btn').addEventListener('click', openCreateEventDialog)
byId('new-task').addEventListener('click', () => {
  const id = eventId
  setupEditor('Add task', [
    field('Task name', 'title', { max: 120 }), field('Due date', 'due', { type: 'date', value: snapshot.event.day }),
    memberField('Assign member'),
    field('Essential for event day', 'essential', { type: 'checkbox', required: false })
  ], 'Create task', values => api('events/' + id + '/tasks', {
    ...values,
    ownerId: values.ownerId || null,
    essential: Boolean(values.essential)
  }))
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
    const formValues = Object.fromEntries(new FormData(event.currentTarget))
    const targetTaskId = reopenTaskId
    const successText = pendingNotice
    const data = await save(formValues)
    if (!data?.event) return
    cachedEvents = await api('events')
    if (data.event.id === eventId) render(data)
    else await selectEvent(data.event.id, cachedEvents, data)
    setSidebarState('board', eventId)
    if (successText) {
      byId('notice').classList.add('success')
      byId('notice').textContent = successText
    }
    const updatedTask = targetTaskId && snapshot?.tasks.find(task => task.id === targetTaskId)
    if (updatedTask) showTask(updatedTask, successText)
    else editor.close()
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
  if (error.status === 401) showLanding()
  else if (actor) report(error)
  else { showLanding() }
}
