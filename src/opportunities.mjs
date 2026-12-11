import { randomUUID } from 'node:crypto'
import { db, transaction } from './store.mjs'
import { manages, PlannerError } from './planner.mjs'

const oppById = db.prepare('SELECT * FROM opportunities WHERE id = ?')
const roundById = db.prepare('SELECT * FROM selection_rounds WHERE id = ?')
const appById = db.prepare('SELECT * FROM opportunity_applications WHERE id = ?')
const teamById = db.prepare('SELECT * FROM recruitment_teams WHERE id = ?')

function requireOrganizer(actor) {
  if (!manages(actor)) throw new PlannerError(403, 'This action requires an authorized organizer (Secretary or Event lead).')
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

function optionalUrl(value, label) {
  const text = optionalText(value, label, 500)
  if (!text) return ''
  try {
    const parsed = new URL(text)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error()
    return parsed.toString()
  } catch {
    throw new PlannerError(400, label + ' must start with http:// or https://.')
  }
}

function dayValue(day, label = 'Date') {
  const date = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(day)
  if (!date || Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== day) {
    throw new PlannerError(400, 'Enter a valid ' + label.toLowerCase() + '.')
  }
  return day
}

function optionalDay(day, label = 'Date') {
  if (day === undefined || day === null || String(day).trim() === '') return ''
  return dayValue(String(day).trim(), label)
}

function logOpp(opportunityId, actor, action, detail) {
  db.prepare(
    'INSERT INTO opportunity_activity (opportunity_id, actor_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(opportunityId || null, actor.id, action, detail || '', new Date().toISOString())
}

export function listPublicOpportunities() {
  return db.prepare(`
    SELECT o.id, o.title, o.description, o.category, o.opportunity_type, o.organization,
           o.required_skills, o.eligibility, o.deadline, o.positions, o.selection_process, o.status,
           (SELECT count(*) FROM selection_rounds r WHERE r.opportunity_id = o.id) AS round_count
    FROM opportunities o
    WHERE o.status = 'open'
    ORDER BY o.deadline, o.created_at DESC
  `).all()
}

export function getProfile(actor) {
  const profile = db.prepare('SELECT * FROM student_profiles WHERE person_id = ?').get(actor.id)
  return {
    personId: actor.id,
    name: actor.name,
    email: actor.email,
    role: actor.role,
    college: profile?.college || '',
    department: profile?.department || '',
    yearSemester: profile?.year_semester || '',
    skills: profile?.skills || '',
    experience: profile?.experience || '',
    portfolioUrl: profile?.portfolio_url || '',
    resumeUrl: profile?.resume_url || '',
    bio: profile?.bio || '',
    updatedAt: profile?.updated_at || null
  }
}

export function saveProfile(actor, body = {}) {
  const college = optionalText(body.college, 'College', 120)
  const department = optionalText(body.department, 'Department', 120)
  const yearSemester = optionalText(body.yearSemester, 'Year / Semester', 60)
  const skills = optionalText(body.skills, 'Skills', 400)
  const experience = optionalText(body.experience, 'Experience', 1500)
  const portfolioUrl = optionalUrl(body.portfolioUrl, 'Portfolio / GitHub URL')
  const resumeUrl = optionalUrl(body.resumeUrl, 'Resume link')
  const bio = optionalText(body.bio, 'Short introduction', 1000)
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO student_profiles (person_id, college, department, year_semester, skills, experience, portfolio_url, resume_url, bio, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(person_id) DO UPDATE SET
      college = excluded.college, department = excluded.department, year_semester = excluded.year_semester,
      skills = excluded.skills, experience = excluded.experience, portfolio_url = excluded.portfolio_url,
      resume_url = excluded.resume_url, bio = excluded.bio, updated_at = excluded.updated_at
  `).run(actor.id, college, department, yearSemester, skills, experience, portfolioUrl, resumeUrl, bio, now)
  return getProfile(actor)
}

export function listOpportunities(actor) {
  const isOrg = manages(actor)
  const rows = isOrg
    ? db.prepare(`
        SELECT o.*, p.name AS creator_name,
               (SELECT count(*) FROM selection_rounds r WHERE r.opportunity_id = o.id) AS round_count,
               (SELECT count(*) FROM opportunity_applications a WHERE a.opportunity_id = o.id) AS applicant_count
        FROM opportunities o
        JOIN people p ON p.id = o.created_by
        ORDER BY o.created_at DESC
      `).all()
    : db.prepare(`
        SELECT o.id, o.title, o.description, o.category, o.opportunity_type, o.organization,
               o.required_skills, o.eligibility, o.deadline, o.positions, o.selection_process,
               o.status, o.created_at, o.updated_at, p.name AS creator_name,
               (SELECT count(*) FROM selection_rounds r WHERE r.opportunity_id = o.id) AS round_count,
               (SELECT id FROM opportunity_applications a WHERE a.opportunity_id = o.id AND a.applicant_id = ?) AS my_application_id
        FROM opportunities o
        JOIN people p ON p.id = o.created_by
        WHERE o.status = 'open'
           OR EXISTS (SELECT 1 FROM opportunity_applications a WHERE a.opportunity_id = o.id AND a.applicant_id = ?)
        ORDER BY o.deadline, o.created_at DESC
      `).all(actor.id, actor.id)
  return rows
}

export function getOpportunity(id, actor) {
  const opp = oppById.get(id)
  if (!opp) throw new PlannerError(404, 'Opportunity not found.')
  const isOrg = manages(actor)
  const myApp = db.prepare('SELECT id FROM opportunity_applications WHERE opportunity_id = ? AND applicant_id = ?').get(id, actor.id)
  if (!isOrg && opp.status === 'draft') throw new PlannerError(404, 'Opportunity not found.')
  if (!isOrg && opp.status !== 'open' && !myApp) throw new PlannerError(403, 'This opportunity is not open.')
  const rounds = db.prepare('SELECT * FROM selection_rounds WHERE opportunity_id = ? ORDER BY round_order ASC').all(id)
  const creator = db.prepare('SELECT id, name, role FROM people WHERE id = ?').get(opp.created_by)
  const result = { opportunity: { ...opp, creator_name: creator?.name || '' }, rounds, myApplicationId: myApp?.id || null }
  if (isOrg) {
    result.applicantCount = db.prepare('SELECT count(*) AS count FROM opportunity_applications WHERE opportunity_id = ?').get(id).count
  }
  return result
}

export function createOpportunity(actor, body = {}) {
  requireOrganizer(actor)
  const title = requiredText(body.title, 'Title', 120)
  const description = requiredText(body.description, 'Description', 2000)
  const category = requiredText(body.category, 'Category', 60)
  const opportunityType = requiredText(body.opportunityType || category, 'Opportunity type', 60)
  const organization = requiredText(body.organization, 'Organization or club', 100)
  const requiredSkills = optionalText(body.requiredSkills, 'Required skills', 400)
  const eligibility = optionalText(body.eligibility, 'Eligibility criteria', 400)
  const deadline = dayValue(body.deadline, 'Application deadline')
  let positions = null
  if (body.positions !== undefined && body.positions !== null && body.positions !== '') {
    const num = Number(body.positions)
    if (!Number.isInteger(num) || num < 1 || num > 1000) throw new PlannerError(400, 'Positions must be 1–1000.')
    positions = num
  }
  const selectionProcess = optionalText(body.selectionProcess, 'Selection process', 500)
  const status = body.status === 'open' ? 'open' : 'draft'
  const id = randomUUID()
  const now = new Date().toISOString()

  return transaction(() => {
    db.prepare(`
      INSERT INTO opportunities (
        id, title, description, category, opportunity_type, organization,
        required_skills, eligibility, deadline, positions, selection_process,
        status, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, title, description, category, opportunityType, organization,
      requiredSkills, eligibility, deadline, positions, selectionProcess,
      status, actor.id, now, now
    )
    if (Array.isArray(body.rounds)) {
      let order = 1
      for (const r of body.rounds) {
        if (!r || typeof r.title !== 'string' || !r.title.trim()) continue
        db.prepare(`
          INSERT INTO selection_rounds (id, opportunity_id, round_order, title, description, criteria, min_score, deadline, results_published, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        `).run(
          randomUUID(), id, order++,
          requiredText(r.title, 'Round title', 100),
          optionalText(r.description, 'Round description', 500),
          optionalText(r.criteria, 'Qualification criteria', 400),
          r.minScore !== undefined && r.minScore !== '' && r.minScore !== null ? Number(r.minScore) : null,
          optionalDay(r.deadline, 'Round deadline'),
          now
        )
      }
    }
    logOpp(id, actor, status === 'open' ? 'published_opportunity' : 'created_opportunity', title)
    return getOpportunity(id, actor)
  })
}

export function editOpportunity(id, actor, body = {}) {
  requireOrganizer(actor)
  const opp = oppById.get(id)
  if (!opp) throw new PlannerError(404, 'Opportunity not found.')
  const title = requiredText(body.title, 'Title', 120)
  const description = requiredText(body.description, 'Description', 2000)
  const category = requiredText(body.category, 'Category', 60)
  const opportunityType = requiredText(body.opportunityType || category, 'Opportunity type', 60)
  const organization = requiredText(body.organization, 'Organization or club', 100)
  const requiredSkills = optionalText(body.requiredSkills, 'Required skills', 400)
  const eligibility = optionalText(body.eligibility, 'Eligibility criteria', 400)
  const deadline = dayValue(body.deadline, 'Application deadline')
  let positions = null
  if (body.positions !== undefined && body.positions !== null && body.positions !== '') {
    const num = Number(body.positions)
    if (!Number.isInteger(num) || num < 1 || num > 1000) throw new PlannerError(400, 'Positions must be 1–1000.')
    positions = num
  }
  const selectionProcess = optionalText(body.selectionProcess, 'Selection process', 500)
  const now = new Date().toISOString()
  transaction(() => {
    db.prepare(`
      UPDATE opportunities SET
        title = ?, description = ?, category = ?, opportunity_type = ?, organization = ?,
        required_skills = ?, eligibility = ?, deadline = ?, positions = ?, selection_process = ?, updated_at = ?
      WHERE id = ?
    `).run(
      title, description, category, opportunityType, organization,
      requiredSkills, eligibility, deadline, positions, selectionProcess, now, id
    )
    logOpp(id, actor, 'edited_opportunity', title)
  })
  return getOpportunity(id, actor)
}

export function setOpportunityStatus(id, actor, { status } = {}) {
  requireOrganizer(actor)
  if (!['draft', 'open', 'closed', 'completed'].includes(status)) {
    throw new PlannerError(400, 'Choose a valid opportunity status.')
  }
  return transaction(() => {
    const opp = oppById.get(id)
    if (!opp) throw new PlannerError(404, 'Opportunity not found.')
    db.prepare('UPDATE opportunities SET status = ?, updated_at = ? WHERE id = ?').run(status, new Date().toISOString(), id)
    logOpp(id, actor, 'opportunity_' + status, opp.title + ' set to ' + status)
    return getOpportunity(id, actor)
  })
}

export function addRound(opportunityId, actor, body = {}) {
  requireOrganizer(actor)
  const opp = oppById.get(opportunityId)
  if (!opp) throw new PlannerError(404, 'Opportunity not found.')
  const title = requiredText(body.title, 'Round title', 100)
  const description = optionalText(body.description, 'Round description', 500)
  const criteria = optionalText(body.criteria, 'Qualification criteria', 400)
  let minScore = null
  if (body.minScore !== undefined && body.minScore !== null && body.minScore !== '') {
    minScore = Number(body.minScore)
    if (!Number.isInteger(minScore) || minScore < 0 || minScore > 100) {
      throw new PlannerError(400, 'Minimum score must be 0–100.')
    }
  }
  const deadline = optionalDay(body.deadline, 'Round deadline')
  const roundId = randomUUID()
  const now = new Date().toISOString()
  return transaction(() => {
    const maxOrder = db.prepare('SELECT coalesce(max(round_order), 0) AS m FROM selection_rounds WHERE opportunity_id = ?').get(opportunityId).m
    db.prepare(`
      INSERT INTO selection_rounds (id, opportunity_id, round_order, title, description, criteria, min_score, deadline, results_published, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(roundId, opportunityId, maxOrder + 1, title, description, criteria, minScore, deadline, now)
    // Assign first round automatically to applications with no current_round_id yet
    if (maxOrder === 0) {
      const pendingApps = db.prepare('SELECT id FROM opportunity_applications WHERE opportunity_id = ? AND current_round_id IS NULL').all(opportunityId)
      const ins = db.prepare("INSERT OR IGNORE INTO candidate_round_results (application_id, round_id, status) VALUES (?, ?, 'pending')")
      for (const app of pendingApps) {
        db.prepare('UPDATE opportunity_applications SET current_round_id = ? WHERE id = ?').run(roundId, app.id)
        ins.run(app.id, roundId)
      }
    }
    logOpp(opportunityId, actor, 'added_round', opp.title + ' · Round ' + (maxOrder + 1) + ': ' + title)
    return getSelectionCenter(opportunityId, actor)
  })
}

export function editRound(roundId, actor, body = {}) {
  requireOrganizer(actor)
  const round = roundById.get(roundId)
  if (!round) throw new PlannerError(404, 'Round not found.')
  const title = requiredText(body.title, 'Round title', 100)
  const description = optionalText(body.description, 'Round description', 500)
  const criteria = optionalText(body.criteria, 'Qualification criteria', 400)
  let minScore = null
  if (body.minScore !== undefined && body.minScore !== null && body.minScore !== '') {
    minScore = Number(body.minScore)
    if (!Number.isInteger(minScore) || minScore < 0 || minScore > 100) {
      throw new PlannerError(400, 'Minimum score must be 0–100.')
    }
  }
  const deadline = optionalDay(body.deadline, 'Round deadline')
  transaction(() => {
    db.prepare('UPDATE selection_rounds SET title = ?, description = ?, criteria = ?, min_score = ?, deadline = ? WHERE id = ?').run(
      title, description, criteria, minScore, deadline, roundId
    )
    logOpp(round.opportunity_id, actor, 'edited_round', title)
  })
  return getSelectionCenter(round.opportunity_id, actor)
}

export function publishRoundResults(roundId, actor) {
  requireOrganizer(actor)
  const round = roundById.get(roundId)
  if (!round) throw new PlannerError(404, 'Round not found.')
  return transaction(() => {
    db.prepare('UPDATE selection_rounds SET results_published = 1 WHERE id = ?').run(roundId)
    const results = db.prepare('SELECT * FROM candidate_round_results WHERE round_id = ?').all(roundId)
    const now = new Date().toISOString()
    for (const r of results) {
      if (r.status === 'pending') continue
      const app = appById.get(r.application_id)
      if (!app) continue
      const pubStatus = r.status
      const isFinal = ['selected', 'waitlisted', 'not_qualified'].includes(r.status) ? 1 : app.final_published
      db.prepare(`
        UPDATE opportunity_applications
        SET published_status = ?, published_feedback = ?, final_published = ?, updated_at = ?
        WHERE id = ?
      `).run(pubStatus, r.public_feedback || '', isFinal, now, app.id)
    }
    logOpp(round.opportunity_id, actor, 'published_round', 'Published results for ' + round.title)
    return getSelectionCenter(round.opportunity_id, actor)
  })
}

export function applyToOpportunity(opportunityId, actor, body = {}) {
  const opp = oppById.get(opportunityId)
  if (!opp) throw new PlannerError(404, 'Opportunity not found.')
  if (opp.status !== 'open') throw new PlannerError(409, 'Applications are closed for this opportunity.')
  const existing = db.prepare('SELECT id FROM opportunity_applications WHERE opportunity_id = ? AND applicant_id = ?').get(opportunityId, actor.id)
  if (existing) throw new PlannerError(409, 'You have already applied to this opportunity.')

  const college = optionalText(body.college, 'College', 120)
  const department = optionalText(body.department, 'Department', 120)
  const yearSemester = optionalText(body.yearSemester, 'Year / Semester', 60)
  const skills = requiredText(body.skills, 'Skills', 400)
  const experience = optionalText(body.experience, 'Experience', 1500)
  const portfolioUrl = optionalUrl(body.portfolioUrl, 'Portfolio / GitHub URL')
  const resumeUrl = optionalUrl(body.resumeUrl, 'Resume link')
  const intro = requiredText(body.intro, 'Short introduction', 1000)

  const appId = randomUUID()
  const now = new Date().toISOString()
  const firstRound = db.prepare('SELECT id FROM selection_rounds WHERE opportunity_id = ? ORDER BY round_order ASC LIMIT 1').get(opportunityId)

  return transaction(() => {
    db.prepare(`
      INSERT INTO student_profiles (person_id, college, department, year_semester, skills, experience, portfolio_url, resume_url, bio, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(person_id) DO UPDATE SET
        college = excluded.college, department = excluded.department, year_semester = excluded.year_semester,
        skills = excluded.skills, experience = excluded.experience, portfolio_url = excluded.portfolio_url,
        resume_url = excluded.resume_url, bio = excluded.bio, updated_at = excluded.updated_at
    `).run(actor.id, college, department, yearSemester, skills, experience, portfolioUrl, resumeUrl, intro, now)

    db.prepare(`
      INSERT INTO opportunity_applications (
        id, opportunity_id, applicant_id, snapshot_name, snapshot_email,
        college, department, year_semester, skills, experience, portfolio_url, resume_url, intro,
        current_round_id, status, published_status, published_feedback, final_published, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'applied', 'applied', '', 0, ?, ?)
    `).run(
      appId, opportunityId, actor.id, actor.name, actor.email,
      college, department, yearSemester, skills, experience, portfolioUrl, resumeUrl, intro,
      firstRound?.id || null, now, now
    )

    if (firstRound) {
      db.prepare("INSERT INTO candidate_round_results (application_id, round_id, status) VALUES (?, ?, 'pending')").run(appId, firstRound.id)
    }
    logOpp(opportunityId, actor, 'applied', opp.title)
    return { applicationId: appId, opportunityId, status: 'applied', createdAt: now }
  })
}

export function getMyApplications(actor) {
  const apps = db.prepare(`
    SELECT a.id, a.opportunity_id, a.current_round_id, a.published_status, a.published_feedback, a.final_published,
           a.created_at, a.updated_at, a.skills, a.portfolio_url, a.resume_url,
           o.title AS opportunity_title, o.category, o.organization, o.deadline, o.status AS opportunity_status
    FROM opportunity_applications a
    JOIN opportunities o ON o.id = a.opportunity_id
    WHERE a.applicant_id = ?
    ORDER BY a.created_at DESC
  `).all(actor.id)

  const roundStmt = db.prepare('SELECT * FROM selection_rounds WHERE opportunity_id = ? ORDER BY round_order ASC')
  const resultStmt = db.prepare('SELECT * FROM candidate_round_results WHERE application_id = ?')
  const interviewStmt = db.prepare('SELECT id, round_id, scheduled_for, location_or_link, notes, created_at FROM interviews WHERE application_id = ? ORDER BY created_at DESC')

  return apps.map(app => {
    const rounds = roundStmt.all(app.opportunity_id)
    const results = resultStmt.all(app.id)
    const resMap = new Map(results.map(r => [r.round_id, r]))
    const interviews = interviewStmt.all(app.id)
    const currentRound = rounds.find(r => r.id === app.current_round_id) || null
    const currentOrder = currentRound?.round_order || 0

    const timeline = rounds.map(r => {
      const rr = resMap.get(r.id)
      const iv = interviews.find(i => i.round_id === r.id) || null
      let visibleStatus = 'upcoming'
      let visibleFeedback = ''
      let score = null
      const canSubmitAssessment = !!(r.id === app.current_round_id && rr && rr.status === 'assessment_pending')

      if (r.results_published) {
        visibleStatus = rr ? rr.status : (r.round_order < currentOrder ? 'qualified' : 'upcoming')
        visibleFeedback = rr?.public_feedback || ''
        score = rr?.score ?? null
      } else if (rr) {
        if (rr.status === 'assessment_submitted') visibleStatus = 'assessment_submitted'
        else if (rr.status === 'assessment_pending') visibleStatus = 'assessment_pending'
        else if (rr.status === 'interview_scheduled') visibleStatus = 'interview_scheduled'
        else if (r.id === app.current_round_id && ['qualified', 'not_qualified', 'selected', 'waitlisted', 'under_review'].includes(rr.status)) {
          visibleStatus = 'under_review'
        } else if (r.round_order <= currentOrder) {
          visibleStatus = 'under_review'
        }
      }
      return {
        roundId: r.id,
        roundOrder: r.round_order,
        title: r.title,
        description: r.description,
        deadline: r.deadline,
        resultsPublished: Boolean(r.results_published),
        status: visibleStatus,
        feedback: visibleFeedback,
        score,
        canSubmitAssessment,
        candidateSubmission: rr?.candidate_submission || '',
        submittedAt: rr?.submitted_at || null,
        interview: iv
      }
    })

    const nextRound = rounds.find(r => r.round_order === currentOrder + 1) || null
    return {
      ...app,
      currentRoundTitle: currentRound?.title || (rounds.length ? 'Completed' : 'Application Review'),
      nextRound: nextRound ? { title: nextRound.title, deadline: nextRound.deadline, description: nextRound.description } : null,
      interviews,
      timeline
    }
  })
}

export function submitAssessment(applicationId, actor, { submission } = {}) {
  const app = appById.get(applicationId)
  if (!app) throw new PlannerError(404, 'Application not found.')
  if (app.applicant_id !== actor.id) throw new PlannerError(403, 'You can only submit work for your own application.')
  if (!app.current_round_id) throw new PlannerError(409, 'No active selection round is configured for this application.')
  if (['not_qualified', 'selected'].includes(app.status)) {
    throw new PlannerError(409, 'Submissions are closed for this application.')
  }
  const clean = requiredText(submission, 'Assessment submission', 2000)
  const now = new Date().toISOString()
  transaction(() => {
    db.prepare(`
      INSERT INTO candidate_round_results (application_id, round_id, status, candidate_submission, submitted_at)
      VALUES (?, ?, 'assessment_submitted', ?, ?)
      ON CONFLICT(application_id, round_id) DO UPDATE SET
        status = 'assessment_submitted', candidate_submission = excluded.candidate_submission, submitted_at = excluded.submitted_at
    `).run(applicationId, app.current_round_id, clean, now)
    db.prepare("UPDATE opportunity_applications SET status = 'assessment_submitted', published_status = 'assessment_submitted', updated_at = ? WHERE id = ?")
      .run(now, applicationId)
    logOpp(app.opportunity_id, actor, 'assessment_submitted', 'Submitted round assessment')
  })
  return getMyApplications(actor)
}

export function getSelectionCenter(opportunityId, actor) {
  requireOrganizer(actor)
  const opp = oppById.get(opportunityId)
  if (!opp) throw new PlannerError(404, 'Opportunity not found.')
  const rounds = db.prepare('SELECT * FROM selection_rounds WHERE opportunity_id = ? ORDER BY round_order ASC').all(opportunityId)
  const apps = db.prepare('SELECT * FROM opportunity_applications WHERE opportunity_id = ? ORDER BY created_at DESC').all(opportunityId)
  const results = db.prepare(`
    SELECT r.*, p.name AS evaluator_name
    FROM candidate_round_results r
    JOIN opportunity_applications a ON a.id = r.application_id
    LEFT JOIN people p ON p.id = r.evaluated_by
    WHERE a.opportunity_id = ?
  `).all(opportunityId)
  const interviews = db.prepare(`
    SELECT i.*, p.name AS scheduled_by_name
    FROM interviews i
    JOIN opportunity_applications a ON a.id = i.application_id
    JOIN people p ON p.id = i.scheduled_by
    WHERE a.opportunity_id = ?
    ORDER BY i.created_at DESC
  `).all(opportunityId)

  const resByApp = new Map()
  for (const r of results) {
    if (!resByApp.has(r.application_id)) resByApp.set(r.application_id, [])
    resByApp.get(r.application_id).push(r)
  }
  const ivByApp = new Map()
  for (const iv of interviews) {
    if (!ivByApp.has(iv.application_id)) ivByApp.set(iv.application_id, [])
    ivByApp.get(iv.application_id).push(iv)
  }

  const enrichedApps = apps.map(app => ({
    ...app,
    roundResults: resByApp.get(app.id) || [],
    interviews: ivByApp.get(app.id) || []
  }))

  const roundCounts = rounds.map(r => ({
    roundId: r.id,
    roundOrder: r.round_order,
    title: r.title,
    resultsPublished: Boolean(r.results_published),
    count: apps.filter(a => a.current_round_id === r.id).length,
    qualifiedCount: results.filter(res => res.round_id === r.id && ['qualified', 'selected'].includes(res.status)).length
  }))

  const stats = {
    totalApplicants: apps.length,
    underReview: apps.filter(a => ['applied', 'under_review', 'assessment_pending', 'assessment_submitted', 'interview_scheduled'].includes(a.status)).length,
    qualified: apps.filter(a => a.status === 'qualified').length,
    selected: apps.filter(a => a.status === 'selected').length,
    waitlisted: apps.filter(a => a.status === 'waitlisted').length,
    notQualified: apps.filter(a => a.status === 'not_qualified').length,
    roundCounts
  }

  return { opportunity: opp, rounds, applicants: enrichedApps, stats }
}

const allowedEvalStatuses = [
  'under_review', 'qualified', 'not_qualified', 'assessment_pending',
  'interview_scheduled', 'selected', 'waitlisted'
]

export function evaluateCandidate(applicationId, actor, body = {}) {
  requireOrganizer(actor)
  const app = appById.get(applicationId)
  if (!app) throw new PlannerError(404, 'Application not found.')
  if (!allowedEvalStatuses.includes(body.status)) {
    throw new PlannerError(400, 'Choose a valid candidate evaluation status.')
  }
  let score = null
  if (body.score !== undefined && body.score !== null && body.score !== '') {
    score = Number(body.score)
    if (!Number.isInteger(score) || score < 0 || score > 100) {
      throw new PlannerError(400, 'Score must be a whole number between 0 and 100.')
    }
  }
  const internalNotes = optionalText(body.internalNotes, 'Internal notes', 1500)
  const publicFeedback = optionalText(body.publicFeedback, 'Candidate feedback', 1000)
  const advance = Boolean(body.advanceToNextRound)
  const publishResult = Boolean(body.publishResult)
  const rounds = db.prepare('SELECT * FROM selection_rounds WHERE opportunity_id = ? ORDER BY round_order ASC').all(app.opportunity_id)
  const targetRoundId = body.roundId || app.current_round_id || rounds[0]?.id || null
  const targetRound = rounds.find(r => r.id === targetRoundId) || null
  if (body.roundId && !targetRound) throw new PlannerError(404, 'Selection round not found.')

  const now = new Date().toISOString()
  return transaction(() => {
    let criteriaNote = ''
    if (targetRound) {
      if (targetRound.min_score !== null && score !== null) {
        criteriaNote = score >= targetRound.min_score
          ? 'Meets minimum score (' + score + ' >= ' + targetRound.min_score + ')'
          : 'Below minimum score (' + score + ' < ' + targetRound.min_score + ')'
      }
      db.prepare(`
        INSERT INTO candidate_round_results (
          application_id, round_id, status, score, internal_notes, public_feedback, evaluated_by, evaluated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(application_id, round_id) DO UPDATE SET
          status = excluded.status, score = excluded.score, internal_notes = excluded.internal_notes,
          public_feedback = excluded.public_feedback, evaluated_by = excluded.evaluated_by, evaluated_at = excluded.evaluated_at
      `).run(applicationId, targetRound.id, body.status, score, internalNotes, publicFeedback, actor.id, now)
      if (publishResult) {
        db.prepare('UPDATE selection_rounds SET results_published = 1 WHERE id = ?').run(targetRound.id)
      }
    }

    let nextRoundId = app.current_round_id
    let appStatus = body.status
    if (advance && body.status === 'qualified' && targetRound) {
      const nextRound = rounds.find(r => r.round_order > targetRound.round_order)
      if (nextRound) {
        nextRoundId = nextRound.id
        db.prepare("INSERT OR IGNORE INTO candidate_round_results (application_id, round_id, status) VALUES (?, ?, 'pending')")
          .run(applicationId, nextRound.id)
      }
    }

    const isPublishedNow = publishResult || (targetRound ? Boolean(targetRound.results_published) : false)
    const isFinal = ['selected', 'waitlisted', 'not_qualified'].includes(body.status) && isPublishedNow ? 1 : app.final_published
    const publishedStatus = isPublishedNow ? body.status : (['assessment_pending', 'interview_scheduled'].includes(body.status) ? body.status : app.published_status)
    const publishedFeedback = isPublishedNow ? publicFeedback : app.published_feedback

    db.prepare(`
      UPDATE opportunity_applications
      SET current_round_id = ?, status = ?, published_status = ?, published_feedback = ?, final_published = ?, updated_at = ?
      WHERE id = ?
    `).run(nextRoundId, appStatus, publishedStatus, publishedFeedback, isFinal, now, applicationId)

    logOpp(
      app.opportunity_id,
      actor,
      'evaluated_candidate',
      app.snapshot_name + ' -> ' + body.status + (criteriaNote ? ' (' + criteriaNote + ')' : '')
    )
    return { ...getSelectionCenter(app.opportunity_id, actor), criteriaNote }
  })
}

export function scheduleInterview(applicationId, actor, body = {}) {
  requireOrganizer(actor)
  const app = appById.get(applicationId)
  if (!app) throw new PlannerError(404, 'Application not found.')
  const scheduledFor = requiredText(body.scheduledFor, 'Interview date and time', 80)
  const locationOrLink = requiredText(body.locationOrLink, 'Location or meeting link', 300)
  const notes = optionalText(body.notes, 'Interview notes', 600)
  const roundId = body.roundId || app.current_round_id || null
  if (roundId && !roundById.get(roundId)) throw new PlannerError(404, 'Selection round not found.')
  const id = randomUUID()
  const now = new Date().toISOString()

  return transaction(() => {
    db.prepare(`
      INSERT INTO interviews (id, application_id, round_id, scheduled_for, location_or_link, notes, scheduled_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, applicationId, roundId, scheduledFor, locationOrLink, notes, actor.id, now)
    if (roundId) {
      db.prepare(`
        INSERT INTO candidate_round_results (application_id, round_id, status, evaluated_by, evaluated_at)
        VALUES (?, ?, 'interview_scheduled', ?, ?)
        ON CONFLICT(application_id, round_id) DO UPDATE SET status = 'interview_scheduled', evaluated_by = excluded.evaluated_by, evaluated_at = excluded.evaluated_at
      `).run(applicationId, roundId, actor.id, now)
    }
    db.prepare("UPDATE opportunity_applications SET status = 'interview_scheduled', published_status = 'interview_scheduled', updated_at = ? WHERE id = ?")
      .run(now, applicationId)
    logOpp(app.opportunity_id, actor, 'scheduled_interview', app.snapshot_name + ' · ' + scheduledFor)
    return getSelectionCenter(app.opportunity_id, actor)
  })
}

export function listTeams(actor) {
  const isOrg = manages(actor)
  const teams = isOrg
    ? db.prepare(`
        SELECT t.*, o.title AS opportunity_title, p.name AS creator_name
        FROM recruitment_teams t
        LEFT JOIN opportunities o ON o.id = t.opportunity_id
        JOIN people p ON p.id = t.created_by
        ORDER BY t.created_at DESC
      `).all()
    : db.prepare(`
        SELECT t.*, o.title AS opportunity_title, p.name AS creator_name
        FROM recruitment_teams t
        LEFT JOIN opportunities o ON o.id = t.opportunity_id
        JOIN people p ON p.id = t.created_by
        WHERE t.finalized = 1
          AND EXISTS (SELECT 1 FROM recruitment_team_members m WHERE m.team_id = t.id AND m.person_id = ?)
        ORDER BY t.created_at DESC
      `).all(actor.id)

  const memberStmt = db.prepare(`
    SELECT m.*, p.name, p.role AS account_role, a.skills
    FROM recruitment_team_members m
    JOIN people p ON p.id = m.person_id
    LEFT JOIN opportunity_applications a ON a.id = m.application_id
    WHERE m.team_id = ?
    ORDER BY m.created_at ASC
  `)

  const enrichedTeams = teams.map(t => ({ ...t, members: memberStmt.all(t.id) }))
  const result = { teams: enrichedTeams }
  if (isOrg) {
    result.qualifiedCandidates = db.prepare(`
      SELECT a.id AS application_id, a.opportunity_id, a.applicant_id, a.snapshot_name, a.snapshot_email,
             a.skills, a.status, o.title AS opportunity_title
      FROM opportunity_applications a
      JOIN opportunities o ON o.id = a.opportunity_id
      WHERE a.status IN ('selected', 'qualified')
      ORDER BY a.status DESC, a.updated_at DESC
    `).all()
  }
  return result
}

export function createTeam(actor, body = {}) {
  requireOrganizer(actor)
  const name = requiredText(body.name, 'Team name', 100)
  const description = optionalText(body.description, 'Team description', 600)
  const opportunityId = body.opportunityId ? String(body.opportunityId).trim() : null
  if (opportunityId && !oppById.get(opportunityId)) throw new PlannerError(404, 'Opportunity not found.')
  const id = randomUUID()
  const now = new Date().toISOString()
  transaction(() => {
    db.prepare('INSERT INTO recruitment_teams (id, opportunity_id, name, description, finalized, created_by, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)')
      .run(id, opportunityId, name, description, actor.id, now)
    logOpp(opportunityId, actor, 'created_team', name)
  })
  return listTeams(actor)
}

export function addTeamMember(teamId, actor, body = {}) {
  requireOrganizer(actor)
  const team = teamById.get(teamId)
  if (!team) throw new PlannerError(404, 'Team not found.')
  if (team.finalized) throw new PlannerError(409, 'This team has already been finalized.')
  const teamRole = requiredText(body.teamRole, 'Team role', 80)
  const appId = body.applicationId ? String(body.applicationId).trim() : null
  if (!appId) throw new PlannerError(400, 'Select a qualified or selected candidate.')
  const app = appById.get(appId)
  if (!app) throw new PlannerError(404, 'Application not found.')
  if (!['selected', 'qualified'].includes(app.status)) {
    throw new PlannerError(409, 'Only qualified or selected candidates can be added to a team.')
  }
  const existing = db.prepare('SELECT 1 FROM recruitment_team_members WHERE team_id = ? AND person_id = ?').get(teamId, app.applicant_id)
  if (existing) throw new PlannerError(409, 'This candidate is already on the team.')
  const now = new Date().toISOString()
  transaction(() => {
    db.prepare('INSERT INTO recruitment_team_members (team_id, application_id, person_id, team_role, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(teamId, app.id, app.applicant_id, teamRole, actor.id, now)
    logOpp(team.opportunity_id, actor, 'added_team_member', app.snapshot_name + ' -> ' + team.name + ' (' + teamRole + ')')
  })
  return listTeams(actor)
}

export function finalizeTeam(teamId, actor) {
  requireOrganizer(actor)
  const team = teamById.get(teamId)
  if (!team) throw new PlannerError(404, 'Team not found.')
  if (team.finalized) throw new PlannerError(409, 'Team is already finalized.')
  const memberCount = db.prepare('SELECT count(*) AS count FROM recruitment_team_members WHERE team_id = ?').get(teamId).count
  if (!memberCount) throw new PlannerError(400, 'Add at least one member before finalizing the team.')
  transaction(() => {
    db.prepare('UPDATE recruitment_teams SET finalized = 1 WHERE id = ?').run(teamId)
    logOpp(team.opportunity_id, actor, 'finalized_team', team.name + ' (' + memberCount + ' members)')
  })
  return listTeams(actor)
}

export function getOpportunityDashboardSummary(actor) {
  const isOrg = manages(actor)
  const openOpportunities = db.prepare("SELECT id, title, category, organization, deadline, opportunity_type FROM opportunities WHERE status = 'open' ORDER BY deadline LIMIT 6").all()
  const myApplications = db.prepare(`
    SELECT a.id, a.published_status, o.title AS opportunity_title, o.deadline
    FROM opportunity_applications a
    JOIN opportunities o ON o.id = a.opportunity_id
    WHERE a.applicant_id = ?
    ORDER BY a.updated_at DESC
  `).all(actor.id)
  const recentOpportunityActivity = db.prepare(`
    SELECT oa.*, p.name AS actor_name, o.title AS opportunity_title
    FROM opportunity_activity oa
    JOIN people p ON p.id = oa.actor_id
    LEFT JOIN opportunities o ON o.id = oa.opportunity_id
    ORDER BY oa.id DESC
    LIMIT 10
  `).all()

  const summary = {
    openOpportunitiesCount: db.prepare("SELECT count(*) AS c FROM opportunities WHERE status = 'open'").get().c,
    myApplicationsCount: myApplications.length,
    openOpportunities,
    myApplications: myApplications.slice(0, 5),
    recentOpportunityActivity: isOrg ? recentOpportunityActivity : recentOpportunityActivity.filter(a => a.actor_id === actor.id || a.action === 'published_opportunity')
  }

  if (isOrg) {
    summary.organizer = {
      activeOpportunities: db.prepare("SELECT count(*) AS c FROM opportunities WHERE status IN ('open', 'draft')").get().c,
      totalApplicants: db.prepare('SELECT count(*) AS c FROM opportunity_applications').get().c,
      pendingEvaluations: db.prepare("SELECT count(*) AS c FROM opportunity_applications WHERE status IN ('applied', 'under_review', 'assessment_submitted')").get().c,
      upcomingRounds: db.prepare(`
        SELECT r.id, r.title, r.deadline, r.round_order, o.id AS opportunity_id, o.title AS opportunity_title
        FROM selection_rounds r
        JOIN opportunities o ON o.id = r.opportunity_id
        WHERE o.status IN ('open', 'closed') AND r.results_published = 0
        ORDER BY CASE WHEN r.deadline = '' THEN 1 ELSE 0 END, r.deadline, r.round_order
        LIMIT 5
      `).all()
    }
  }
  return summary
}
