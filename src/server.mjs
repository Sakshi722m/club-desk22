import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { archiveTask, assignTask, buildDashboard, createEvent, createTask, editTask, getEvent, listEvents, PlannerError, reviewTask, updateTask, reportBlocker, resolveBlocker } from './planner.mjs'
import { actorFor, registerStudent, signIn, signOut } from './auth.mjs'
import {
  addRound, addTeamMember, applyToOpportunity, createOpportunity, createTeam,
  editOpportunity, editRound, evaluateCandidate, finalizeTeam, getMyApplications,
  getOpportunity, getOpportunityDashboardSummary, getProfile, getSelectionCenter,
  listOpportunities, listPublicOpportunities, listTeams, publishRoundResults,
  saveProfile, scheduleInterview, setOpportunityStatus, submitAssessment
} from './opportunities.mjs'

const types = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/opportunities.js': ['opportunities.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/images/cover-build-day.jpg': ['images/cover-build-day.jpg', 'image/jpeg'],
  '/images/cover-showcase.jpg': ['images/cover-showcase.jpg', 'image/jpeg'],
  '/images/cover-workshop.jpg': ['images/cover-workshop.jpg', 'image/jpeg'],
  '/images/placeholder-member-1.jpg': ['images/placeholder-member-1.jpg', 'image/jpeg'],
  '/images/placeholder-member-2.jpg': ['images/placeholder-member-2.jpg', 'image/jpeg'],
  '/images/placeholder-member-3.jpg': ['images/placeholder-member-3.jpg', 'image/jpeg']
}
const staticFiles = new Map(Object.entries(types).map(([path, [file, type]]) => [
  path, [readFileSync(new URL('../public/' + file, import.meta.url)), type]
]))

function send(response, status, body, type = 'application/json') {
  const contentType = type.startsWith('text/') || type === 'application/json' ? type + '; charset=utf-8' : type
  response.writeHead(status, {
    'Content-Type': contentType, 'Cache-Control': type.startsWith('image/') ? 'public, max-age=3600' : 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
  })
  response.end(type === 'application/json' ? JSON.stringify(body) : body)
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new PlannerError(415, 'Use application/json.')
  }
  let body = ''
  for await (const chunk of request.setEncoding('utf8')) {
    body += chunk
    if (body.length > 8192) {
      request.resume()
      throw new PlannerError(413, 'Request too large.')
    }
  }
  try {
    const value = JSON.parse(body)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value
  } catch {
    throw new PlannerError(400, 'A valid JSON object is required.')
  }
}

createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://localhost')
    const { method } = request
    const file = staticFiles.get(pathname)
    if (method === 'GET' && file) return send(response, 200, ...file)
    if (method === 'POST' && request.headers.origin && request.headers.origin !== 'http://' + request.headers.host) {
      throw new PlannerError(403, 'Open the app directly to make changes.')
    }
    if (method === 'POST' && pathname === '/api/login') {
      return send(response, 200, signIn(request, response, await readJson(request)))
    }
    if (method === 'POST' && pathname === '/api/register') {
      return send(response, 201, registerStudent(request, response, await readJson(request)))
    }
    if (method === 'GET' && pathname === '/api/public/opportunities') {
      return send(response, 200, listPublicOpportunities())
    }
    if (!pathname.startsWith('/api/')) return send(response, 404, { error: 'Route not found.' })
    const actor = actorFor(request)
    if (method === 'GET' && pathname === '/api/session') return send(response, 200, actor)
    if (method === 'POST' && pathname === '/api/logout') {
      await readJson(request)
      signOut(request, response)
      return send(response, 200, { signedOut: true })
    }
    if (method === 'GET' && pathname === '/api/dashboard') {
      return send(response, 200, { ...buildDashboard(), opportunities: getOpportunityDashboardSummary(actor) })
    }
    if (method === 'GET' && pathname === '/api/profile') return send(response, 200, getProfile(actor))
    if (method === 'POST' && pathname === '/api/profile') return send(response, 200, saveProfile(actor, await readJson(request)))
    if (method === 'GET' && pathname === '/api/opportunities') return send(response, 200, listOpportunities(actor))
    if (method === 'POST' && pathname === '/api/opportunities') return send(response, 201, createOpportunity(actor, await readJson(request)))
    const oppPath = pathname.match(/^\/api\/opportunities\/([\w-]+)(\/edit|\/status|\/apply|\/rounds|\/applicants)?$/)
    if (oppPath && method === 'GET' && !oppPath[2]) return send(response, 200, getOpportunity(oppPath[1], actor))
    if (oppPath && method === 'GET' && oppPath[2] === '/applicants') return send(response, 200, getSelectionCenter(oppPath[1], actor))
    if (oppPath && method === 'POST') {
      const payload = await readJson(request)
      if (oppPath[2] === '/edit') return send(response, 200, editOpportunity(oppPath[1], actor, payload))
      if (oppPath[2] === '/status') return send(response, 200, setOpportunityStatus(oppPath[1], actor, payload))
      if (oppPath[2] === '/apply') return send(response, 201, applyToOpportunity(oppPath[1], actor, payload))
      if (oppPath[2] === '/rounds') return send(response, 201, addRound(oppPath[1], actor, payload))
    }
    const roundPath = pathname.match(/^\/api\/rounds\/([\w-]+)(\/edit|\/publish)$/)
    if (roundPath && method === 'POST') {
      const payload = await readJson(request)
      if (roundPath[2] === '/edit') return send(response, 200, editRound(roundPath[1], actor, payload))
      if (roundPath[2] === '/publish') return send(response, 200, publishRoundResults(roundPath[1], actor))
    }
    if (method === 'GET' && pathname === '/api/my-applications') return send(response, 200, getMyApplications(actor))
    const appPath = pathname.match(/^\/api\/applications\/([\w-]+)(\/assessment|\/evaluate|\/interview)$/)
    if (appPath && method === 'POST') {
      const payload = await readJson(request)
      if (appPath[2] === '/assessment') return send(response, 200, submitAssessment(appPath[1], actor, payload))
      if (appPath[2] === '/evaluate') return send(response, 200, evaluateCandidate(appPath[1], actor, payload))
      if (appPath[2] === '/interview') return send(response, 200, scheduleInterview(appPath[1], actor, payload))
    }
    if (method === 'GET' && pathname === '/api/teams') return send(response, 200, listTeams(actor))
    if (method === 'POST' && pathname === '/api/teams') return send(response, 201, createTeam(actor, await readJson(request)))
    const teamPath = pathname.match(/^\/api\/teams\/([\w-]+)(\/members|\/finalize)$/)
    if (teamPath && method === 'POST') {
      const payload = await readJson(request)
      if (teamPath[2] === '/members') return send(response, 200, addTeamMember(teamPath[1], actor, payload))
      if (teamPath[2] === '/finalize') return send(response, 200, finalizeTeam(teamPath[1], actor))
    }
    if (method === 'GET' && pathname === '/api/events') return send(response, 200, listEvents())
    if (method === 'POST' && pathname === '/api/events') {
      return send(response, 201, createEvent(actor, await readJson(request)))
    }
    const eventPath = pathname.match(/^\/api\/events\/([\w-]+)(\/tasks)?$/)
    if (eventPath && method === 'GET' && !eventPath[2]) return send(response, 200, getEvent(eventPath[1]))
    if (eventPath && method === 'POST' && eventPath[2]) {
      return send(response, 201, createTask(eventPath[1], actor, await readJson(request)))
    }
    const taskPath = pathname.match(/^\/api\/tasks\/([\w-]+)(\/submission|\/assignee|\/edit|\/archive|\/review|\/blocker|\/resolve)?$/)
    if (taskPath && method === 'POST') {
      const payload = await readJson(request)
      if (taskPath[2] === '/archive') return send(response, 200, archiveTask(taskPath[1], actor))
      if (taskPath[2] === '/review') return send(response, 200, reviewTask(taskPath[1], actor, payload))
      if (taskPath[2] === '/blocker') return send(response, 200, reportBlocker(taskPath[1], actor, { description: payload.description ?? payload.note }))
      if (taskPath[2] === '/resolve') return send(response, 200, resolveBlocker(taskPath[1], actor, { resolution: payload.resolution ?? payload.note }))
      if (taskPath[2] === '/edit') return send(response, 200, editTask(taskPath[1], actor, payload))
      if (taskPath[2] === '/assignee') return send(response, 200, assignTask(taskPath[1], actor, payload))
      if (taskPath[2] === '/submission') payload.action = 'submitted'
      return send(response, 200, updateTask(taskPath[1], actor, payload))
    }
    return send(response, 404, { error: 'Route not found.' })
  } catch (error) {
    if (error instanceof PlannerError) return send(response, error.status, { error: error.message })
    console.error(error)
    return send(response, 500, { error: 'Something went wrong.' })
  }
}).listen(Number(process.env.PORT || 3000), '127.0.0.1', function () {
  console.log('Club Event Planner at http://127.0.0.1:' + this.address().port)
})
