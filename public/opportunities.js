const oppStatusLabels = {
  draft: 'Draft',
  open: 'Open',
  closed: 'Closed',
  completed: 'Completed'
}

const candidateStatusLabels = {
  applied: 'Applied',
  under_review: 'Under review',
  qualified: 'Qualified',
  not_qualified: 'Not qualified',
  assessment_pending: 'Assessment pending',
  assessment_submitted: 'Assessment submitted',
  interview_scheduled: 'Interview scheduled',
  selected: 'Selected',
  waitlisted: 'Waitlisted',
  pending: 'Pending',
  upcoming: 'Upcoming'
}

const categories = [
  'Internship',
  'Hackathon',
  'Project Collaboration',
  'Research',
  'Club Recruitment',
  'Volunteer',
  'Technical / Cultural Team'
]

const teamRoles = [
  'Frontend Developer',
  'Backend Developer',
  'AI/ML Developer',
  'UI/UX Designer',
  'Researcher',
  'Team Lead',
  'Operations Lead'
]

function selectInput(label, name, choices, value = '') {
  const wrapper = document.createElement('label')
  wrapper.textContent = label
  const select = document.createElement('select')
  select.name = name
  for (const item of choices) {
    const [val, text] = Array.isArray(item) ? item : [item, item]
    const opt = document.createElement('option')
    opt.value = val
    opt.textContent = text
    select.append(opt)
  }
  if (value !== undefined && value !== null) select.value = String(value)
  wrapper.append(select)
  return wrapper
}

export function createOpportunityModule(ctx) {
  const { byId, node, button, field, api, canManage, getActor, displayDay, setupEditor, editor, report, closeEditor } = ctx

  let allOpps = []
  let selectionOppId = null
  let selectionTab = 'applicants'
  let selectionData = null
  let teamData = null

  async function renderPublicOpportunitiesPreview() {
    const container = byId('public-opps-list')
    if (!container) return
    try {
      const list = await api('public/opportunities')
      if (!list.length) {
        container.replaceChildren(node('div', 'No open opportunities are published yet. Organizers can publish opportunities after signing in.', 'public-opp-chip'))
        return
      }
      container.replaceChildren(...list.slice(0, 3).map(opp => {
        const chip = node('div', undefined, 'public-opp-chip')
        const left = node('div')
        left.append(
          node('strong', opp.title),
          node('small', [opp.category, opp.organization, 'Due ' + displayDay(opp.deadline)].join(' · '))
        )
        chip.append(left, node('span', opp.round_count ? opp.round_count + ' rounds' : 'Open', 'pill lavender'))
        return chip
      }))
    } catch {
      container.replaceChildren()
    }
  }

  async function openStudentProfileEditor(onDone) {
    const profile = await api('profile')
    setupEditor('Application Profile', [
      node('p', profile.name + ' · ' + (profile.email || ''), 'muted-note'),
      field('College', 'college', { max: 120, required: false, value: profile.college }),
      field('Department', 'department', { max: 120, required: false, value: profile.department }),
      field('Year / Semester', 'yearSemester', { max: 60, required: false, value: profile.yearSemester }),
      field('Skills (comma-separated)', 'skills', { max: 400, required: false, value: profile.skills }),
      field('Experience', 'experience', { type: 'textarea', max: 1500, required: false, value: profile.experience }),
      field('Portfolio or GitHub URL', 'portfolioUrl', { type: 'url', max: 500, required: false, value: profile.portfolioUrl }),
      field('Resume link (https://...)', 'resumeUrl', { type: 'url', max: 500, required: false, value: profile.resumeUrl }),
      field('Short introduction', 'bio', { type: 'textarea', max: 1000, required: false, value: profile.bio })
    ], 'Save profile', async values => {
      await api('profile', values)
      byId('notice').classList.add('success')
      byId('notice').textContent = 'Application profile saved.'
      closeEditor()
      if (onDone) await onDone()
    })
  }

  function opportunityFormFields(opp = {}) {
    return [
      field('Title', 'title', { max: 120, value: opp.title || '' }),
      selectInput('Category', 'category', categories, opp.category || 'Club Recruitment'),
      field('Opportunity type', 'opportunityType', { max: 60, value: opp.opportunity_type || 'Team Opening' }),
      field('Organization or club', 'organization', { max: 100, value: opp.organization || 'Campus Circle' }),
      field('Description', 'description', { type: 'textarea', max: 2000, value: opp.description || '' }),
      field('Required skills', 'requiredSkills', { max: 400, required: false, value: opp.required_skills || '' }),
      field('Eligibility criteria', 'eligibility', { max: 400, required: false, value: opp.eligibility || '' }),
      field('Application deadline', 'deadline', { type: 'date', value: opp.deadline || '' }),
      field('Positions (optional)', 'positions', { type: 'number', required: false, value: opp.positions ?? '' }),
      field('Selection process summary', 'selectionProcess', { type: 'textarea', max: 500, required: false, value: opp.selection_process || '' }),
      ...(opp.id ? [] : [selectInput('Initial status', 'status', [['open', 'Publish immediately (Open)'], ['draft', 'Save as Draft']], 'open')])
    ]
  }

  function openCreateOpportunityModal() {
    setupEditor('Create Opportunity', opportunityFormFields(), 'Create opportunity', async values => {
      await api('opportunities', values)
      byId('notice').classList.add('success')
      byId('notice').textContent = 'Opportunity created.'
      closeEditor()
      await refreshOpportunityHub()
    })
  }

  async function openApplyModal(opp) {
    const profile = await api('profile')
    setupEditor('Apply — ' + opp.title, [
      node('p', opp.organization + ' · Deadline ' + displayDay(opp.deadline), 'muted-note'),
      field('College', 'college', { max: 120, required: false, value: profile.college }),
      field('Department', 'department', { max: 120, required: false, value: profile.department }),
      field('Year / Semester', 'yearSemester', { max: 60, required: false, value: profile.yearSemester }),
      field('Skills (comma-separated)', 'skills', { max: 400, value: profile.skills }),
      field('Experience', 'experience', { type: 'textarea', max: 1500, required: false, value: profile.experience }),
      field('Portfolio or GitHub URL', 'portfolioUrl', { type: 'url', max: 500, required: false, value: profile.portfolioUrl }),
      field('Resume link (https://...)', 'resumeUrl', { type: 'url', max: 500, required: false, value: profile.resumeUrl }),
      field('Short introduction', 'intro', { type: 'textarea', max: 1000, value: profile.bio })
    ], 'Submit application', async values => {
      await api('opportunities/' + opp.id + '/apply', values)
      byId('notice').classList.add('success')
      byId('notice').textContent = 'Application submitted for ' + opp.title + '.'
      closeEditor()
      await refreshOpportunityHub()
    })
  }

  async function openOpportunityDetails(oppId) {
    const detail = await api('opportunities/' + oppId)
    const { opportunity: opp, rounds, myApplicationId } = detail
    const blocks = [
      node('p', [oppStatusLabels[opp.status], opp.category, opp.opportunity_type, opp.organization].join(' · '), 'task-meta'),
      node('p', opp.description, 'task-description'),
      node('p', 'Deadline: ' + displayDay(opp.deadline) + (opp.positions ? ' · Positions: ' + opp.positions : ''), 'muted-note')
    ]
    if (opp.required_skills) blocks.push(node('p', 'Skills: ' + opp.required_skills, 'muted-note'))
    if (opp.eligibility) blocks.push(node('p', 'Eligibility: ' + opp.eligibility, 'muted-note'))
    if (opp.selection_process) blocks.push(node('p', 'Selection process: ' + opp.selection_process, 'muted-note'))
    if (rounds.length) {
      const box = node('div', undefined, 'task-history')
      box.append(node('small', 'Configured selection rounds'))
      const ul = node('ul')
      for (const r of rounds) {
        const li = node('li')
        li.append(node('strong', 'Round ' + r.round_order + ': ' + r.title + (r.deadline ? ' · Due ' + displayDay(r.deadline) : '')))
        if (r.criteria || r.description) li.append(node('p', [r.description, r.criteria].filter(Boolean).join(' — ')))
        ul.append(li)
      }
      box.append(ul)
      blocks.push(box)
    }

    setupEditor(opp.title, blocks)
    const row = node('div', undefined, 'task-action-row')
    if (opp.status === 'open' && !myApplicationId) {
      row.append(button('Apply Now', () => openApplyModal(opp).catch(report), 'primary'))
    } else if (myApplicationId) {
      row.append(button('View My Application', () => {
        closeEditor()
        ctx.openMyApplications().catch(report)
      }, 'lavender'))
    }
    if (canManage()) {
      row.append(button('Edit', () => {
        setupEditor('Edit Opportunity', opportunityFormFields(opp), 'Save changes', async values => {
          await api('opportunities/' + opp.id + '/edit', values)
          byId('notice').classList.add('success')
          byId('notice').textContent = 'Opportunity updated.'
          closeEditor()
          await refreshOpportunityHub()
        })
      }))
      if (opp.status === 'draft') {
        row.append(button('Publish (Open)', async () => {
          await api('opportunities/' + opp.id + '/status', { status: 'open' })
          closeEditor()
          await refreshOpportunityHub()
        }, 'primary'))
      }
      if (opp.status === 'open') {
        row.append(button('Close Applications', async () => {
          await api('opportunities/' + opp.id + '/status', { status: 'closed' })
          closeEditor()
          await refreshOpportunityHub()
        }, 'danger'))
      }
      if (opp.status === 'closed') {
        row.append(button('Mark Completed', async () => {
          await api('opportunities/' + opp.id + '/status', { status: 'completed' })
          closeEditor()
          await refreshOpportunityHub()
        }))
      }
      row.append(button('Manage Selection', () => {
        closeEditor()
        ctx.openSelectionCenter(opp.id).catch(report)
      }))
    }
    if (row.childElementCount) byId('editor-fields').append(row)
  }

  function renderOpportunityCards() {
    const query = byId('opp-search').value.trim().toLowerCase()
    const cat = byId('opp-category-filter').value
    const st = byId('opp-status-filter').value
    const filtered = allOpps.filter(opp => {
      if (cat && opp.category !== cat) return false
      if (st && opp.status !== st) return false
      const hay = [opp.title, opp.description, opp.organization, opp.required_skills, opp.category].join(' ').toLowerCase()
      return !query || hay.includes(query)
    })
    const container = byId('opp-cards')
    if (!filtered.length) {
      container.replaceChildren(node('div', 'No opportunities match the current filters.', 'panel empty'))
      return
    }
    container.replaceChildren(...filtered.map(opp => {
      const card = node('article', undefined, 'opp-card')
      const top = node('div', undefined, 'opp-card-top')
      top.append(
        node('span', opp.category, 'pill lavender'),
        node('span', oppStatusLabels[opp.status] || opp.status, 'pill ' + opp.status)
      )
      const meta = node('p', [opp.organization, opp.opportunity_type, 'Due ' + displayDay(opp.deadline)].join(' · '), 'opp-meta')
      const desc = node('p', opp.description, 'opp-desc')
      const tags = node('div', undefined, 'opp-tags')
      if (opp.required_skills) {
        for (const sk of opp.required_skills.split(',').map(s => s.trim()).filter(Boolean).slice(0, 4)) {
          tags.append(node('span', sk, 'pill open'))
        }
      }
      if (opp.round_count) tags.append(node('span', opp.round_count + ' selection rounds', 'pill lavender'))
      if (opp.positions) tags.append(node('span', opp.positions + ' positions', 'pill open'))
      if (canManage() && opp.applicant_count !== undefined) {
        tags.append(node('span', opp.applicant_count + ' applicants', 'pill applied'))
      }

      const actionsRow = node('div', undefined, 'opp-actions')
      actionsRow.append(button('View Details', () => openOpportunityDetails(opp.id).catch(report)))
      if (opp.status === 'open' && !opp.my_application_id) {
        actionsRow.append(button('Apply', () => openApplyModal(opp).catch(report), 'primary'))
      } else if (opp.my_application_id) {
        actionsRow.append(node('span', 'Applied', 'pill applied'))
      }
      if (canManage()) {
        actionsRow.append(button('Selection Center', () => ctx.openSelectionCenter(opp.id).catch(report), 'quiet'))
      }
      card.append(top, node('h3', opp.title), meta, desc, tags, actionsRow)
      return card
    }))
  }

  async function refreshOpportunityHub() {
    allOpps = await api('opportunities')
    byId('opp-create-btn').hidden = !canManage()
    renderOpportunityCards()
  }

  async function renderMyApplications() {
    const apps = await api('my-applications')
    const container = byId('my-apps-container')
    if (!apps.length) {
      container.replaceChildren(node('div', 'You have not applied to any opportunities yet. Visit the Opportunity Hub to apply.', 'panel empty'))
      return
    }
    container.replaceChildren(...apps.map(app => {
      const card = node('article', undefined, 'app-card')
      const head = node('div', undefined, 'app-card-head')
      const left = node('div')
      left.append(
        node('h3', app.opportunity_title),
        node('p', [app.organization, app.category, 'Applied ' + displayDay(app.created_at), 'Current: ' + app.currentRoundTitle].join(' · '), 'opp-meta')
      )
      const statusText = candidateStatusLabels[app.published_status] || app.published_status
      head.append(left, node('span', statusText, 'pill ' + app.published_status))

      card.append(head)
      if (app.published_feedback) {
        const fb = node('div', undefined, 'task-review submitted')
        fb.append(node('strong', 'Published feedback'), node('p', app.published_feedback))
        card.append(fb)
      }
      if (app.nextRound) {
        card.append(node('p', 'Next round: ' + app.nextRound.title + (app.nextRound.deadline ? ' (Deadline ' + displayDay(app.nextRound.deadline) + ')' : ''), 'muted-note'))
      }

      if (app.timeline.length) {
        const track = node('div', undefined, 'timeline-track')
        for (const step of app.timeline) {
          const box = node('div', undefined, 'timeline-step step-' + step.status)
          box.append(
            node('strong', 'Round ' + step.roundOrder + ' — ' + step.title),
            node('span', candidateStatusLabels[step.status] || step.status, 'pill ' + step.status)
          )
          if (step.deadline) box.append(node('small', 'Deadline: ' + displayDay(step.deadline)))
          if (step.feedback) box.append(node('small', 'Feedback: ' + step.feedback))
          if (step.interview) {
            box.append(node('small', 'Interview: ' + step.interview.scheduled_for + ' @ ' + step.interview.location_or_link))
          }
          if (step.candidateSubmission) {
            box.append(node('small', 'Your submission: ' + step.candidateSubmission))
          }
          if (step.canSubmitAssessment) {
            box.append(button('Submit Assessment', () => {
              setupEditor('Submit Assessment — ' + step.title, [
                node('p', step.description || 'Submit your assessment link or response below.', 'muted-note'),
                field('Submission link or response', 'submission', { type: 'textarea', max: 2000 })
              ], 'Submit assessment', async values => {
                await api('applications/' + app.id + '/assessment', values)
                byId('notice').classList.add('success')
                byId('notice').textContent = 'Assessment submitted.'
                closeEditor()
                await renderMyApplications()
              })
            }, 'primary quiet'))
          }
          track.append(box)
        }
        card.append(track)
      }
      return card
    }))
  }

  function openEvaluateModal(app) {
    const rounds = selectionData.rounds
    const currentRound = rounds.find(r => r.id === app.current_round_id) || rounds[0]
    const existingRes = currentRound ? app.roundResults.find(r => r.round_id === currentRound.id) : null
    const roundChoices = rounds.map(r => [r.id, 'Round ' + r.round_order + ': ' + r.title])
    const statusChoices = [
      ['under_review', 'Under review'],
      ['assessment_pending', 'Request Assessment (Assessment Pending)'],
      ['qualified', 'Qualified'],
      ['not_qualified', 'Not Qualified'],
      ['interview_scheduled', 'Interview Scheduled'],
      ['waitlisted', 'Waitlisted'],
      ['selected', 'Selected (Final)']
    ]
    const info = node('div', undefined, 'task-description')
    info.append(
      node('strong', app.snapshot_name + ' (' + app.snapshot_email + ')'),
      node('p', [app.college, app.department, app.year_semester].filter(Boolean).join(' · ') || 'Profile details'),
      node('p', 'Skills: ' + (app.skills || 'None listed')),
      node('p', 'Intro: ' + (app.intro || '')),
      ...(app.portfolio_url ? [node('p', 'Portfolio: ' + app.portfolio_url)] : []),
      ...(app.resume_url ? [node('p', 'Resume: ' + app.resume_url)] : []),
      ...(existingRes?.candidate_submission ? [node('p', 'Assessment submission: ' + existingRes.candidate_submission)] : [])
    )

    setupEditor('Evaluate Candidate — ' + app.snapshot_name, [
      info,
      ...(roundChoices.length ? [selectInput('Selection round', 'roundId', roundChoices, currentRound?.id || '')] : []),
      selectInput('Decision / Status', 'status', statusChoices, existingRes?.status && existingRes.status !== 'pending' ? existingRes.status : 'under_review'),
      field('Score (0–100, optional)', 'score', { type: 'number', required: false, value: existingRes?.score ?? '' }),
      field('Internal evaluator notes (private, never shown to candidate)', 'internalNotes', { type: 'textarea', max: 1500, required: false, value: existingRes?.internal_notes || '' }),
      field('Candidate feedback (visible only when published)', 'publicFeedback', { type: 'textarea', max: 1000, required: false, value: existingRes?.public_feedback || '' }),
      field('Advance qualified candidate to next round', 'advanceToNextRound', { type: 'checkbox', required: false }),
      field('Publish result to candidate immediately', 'publishResult', { type: 'checkbox', required: false })
    ], 'Save evaluation', async values => {
      const payload = {
        roundId: values.roundId || undefined,
        status: values.status,
        score: values.score === '' ? null : Number(values.score),
        internalNotes: values.internalNotes,
        publicFeedback: values.publicFeedback,
        advanceToNextRound: Boolean(values.advanceToNextRound),
        publishResult: Boolean(values.publishResult)
      }
      selectionData = await api('applications/' + app.id + '/evaluate', payload)
      byId('notice').classList.add('success')
      byId('notice').textContent = 'Evaluation saved for ' + app.snapshot_name + (selectionData.criteriaNote ? ' · ' + selectionData.criteriaNote : '')
      closeEditor()
      renderSelectionCenterBody()
    })
  }

  function openInterviewModal(app) {
    setupEditor('Schedule Interview — ' + app.snapshot_name, [
      field('Date and time', 'scheduledFor', { max: 80, placeholder: '2026-12-20 4:00 PM' }),
      field('Location or meeting link', 'locationOrLink', { max: 300 }),
      field('Notes for candidate', 'notes', { type: 'textarea', max: 600, required: false })
    ], 'Schedule interview', async values => {
      selectionData = await api('applications/' + app.id + '/interview', values)
      byId('notice').classList.add('success')
      byId('notice').textContent = 'Interview scheduled for ' + app.snapshot_name + '.'
      closeEditor()
      renderSelectionCenterBody()
    })
  }

  function exportApplicantsCsv(applicants) {
    const headers = ['Name', 'Email', 'College', 'Department', 'Year', 'Skills', 'Status', 'Portfolio', 'Resume']
    const esc = v => '"' + String(v || '').replace(/"/g, '""') + '"'
    const rows = [headers.join(','), ...applicants.map(a => [
      a.snapshot_name, a.snapshot_email, a.college, a.department, a.year_semester,
      a.skills, a.status, a.portfolio_url, a.resume_url
    ].map(esc).join(','))]
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'applicants-' + selectionOppId + '.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function renderSelectionCenterBody() {
    const container = byId('sel-content')
    if (!selectionData) {
      container.replaceChildren(node('div', 'Create an opportunity first to manage selection rounds and applicants.', 'panel empty'))
      return
    }
    const { opportunity, rounds, applicants, stats } = selectionData

    const statsRow = node('div', undefined, 'metrics metrics-6')
    for (const [label, val, sub] of [
      ['Total applicants', stats.totalApplicants, opportunity.title],
      ['Under review', stats.underReview, 'Active pipeline'],
      ['Qualified', stats.qualified, 'Passed current round'],
      ['Selected', stats.selected, 'Final offers'],
      ['Waitlisted', stats.waitlisted, 'Reserve pool'],
      ['Not qualified', stats.notQualified, 'Closed out']
    ]) {
      const m = node('div', undefined, 'metric')
      m.append(node('h2', label), node('strong', String(val)), node('span', sub))
      statsRow.append(m)
    }

    const tabs = node('div', undefined, 'sel-tabs')
    for (const [key, lbl] of [['applicants', 'Applicants & Evaluations'], ['rounds', 'Selection Rounds (' + rounds.length + ')'], ['teams', 'Team Formation']]) {
      const btn = button(lbl, () => {
        selectionTab = key
        renderSelectionCenterBody()
      })
      btn.setAttribute('aria-pressed', String(selectionTab === key))
      tabs.append(btn)
    }

    const pipePanel = node('section', undefined, 'panel dash-section')
    pipePanel.append(Object.assign(node('div', undefined, 'panel-top'), {}))
    pipePanel.firstChild.append(node('h2', 'Selection pipeline'), node('span', oppStatusLabels[opportunity.status], 'pill ' + opportunity.status))
    const pipe = node('div', undefined, 'sel-pipeline')
    if (!stats.roundCounts.length) {
      pipe.append(node('span', 'No rounds configured yet. Add rounds in the Selection Rounds tab.', 'muted-note'))
    } else {
      for (const rc of stats.roundCounts) {
        const pill = node('div', undefined, 'pipe-pill')
        pill.append(
          node('small', 'Round ' + rc.roundOrder + ' · ' + (rc.resultsPublished ? 'Published' : 'Unpublished')),
          node('strong', rc.title + ' (' + rc.count + ')')
        )
        pipe.append(pill)
      }
    }
    pipePanel.append(pipe)

    const bodyNodes = [statsRow, pipePanel, tabs]

    if (selectionTab === 'applicants') {
      const panel = node('section', undefined, 'panel')
      const top = node('div', undefined, 'panel-top')
      top.append(node('h2', 'Applicants (' + applicants.length + ')'))
      const filters = node('div', undefined, 'filters')
      const searchIn = document.createElement('input')
      searchIn.type = 'search'
      searchIn.placeholder = 'Search name, skill, or college'
      searchIn.setAttribute('aria-label', 'Search applicants')
      const statusSel = document.createElement('select')
      statusSel.setAttribute('aria-label', 'Filter applicants by status')
      for (const [val, txt] of [['', 'All statuses'], ['applied', 'Applied'], ['under_review', 'Under review'], ['assessment_submitted', 'Assessment submitted'], ['qualified', 'Qualified'], ['interview_scheduled', 'Interview scheduled'], ['selected', 'Selected'], ['waitlisted', 'Waitlisted'], ['not_qualified', 'Not qualified']]) {
        statusSel.append(Object.assign(node('option', txt), { value: val }))
      }
      const roundSel = document.createElement('select')
      roundSel.setAttribute('aria-label', 'Filter by round')
      roundSel.append(Object.assign(node('option', 'All rounds'), { value: '' }))
      for (const r of rounds) roundSel.append(Object.assign(node('option', 'Round ' + r.round_order + ': ' + r.title), { value: r.id }))
      const exportBtn = button('Export CSV', () => exportApplicantsCsv(applicants), 'quiet')
      filters.append(searchIn, statusSel, roundSel, exportBtn)
      top.append(filters)
      panel.append(top)

      const listWrap = node('div', undefined, 'table-scroll')
      const tbl = node('table')
      const thead = node('thead')
      thead.innerHTML = '<tr><th>Candidate</th><th>Skills &amp; College</th><th>Round</th><th>Status</th><th>Actions</th></tr>'
      const tbody = node('tbody')
      tbl.append(thead, tbody)
      listWrap.append(tbl)
      panel.append(listWrap)

      const drawRows = () => {
        const q = searchIn.value.trim().toLowerCase()
        const st = statusSel.value
        const rd = roundSel.value
        const visible = applicants.filter(a => {
          if (st && a.status !== st) return false
          if (rd && a.current_round_id !== rd) return false
          const hay = [a.snapshot_name, a.snapshot_email, a.skills, a.college, a.department].join(' ').toLowerCase()
          return !q || hay.includes(q)
        })
        if (!visible.length) {
          tbody.replaceChildren()
          const tr = node('tr')
          const td = node('td', 'No applicants match these filters.')
          td.colSpan = 5
          tr.append(td)
          tbody.append(tr)
          return
        }
        tbody.replaceChildren(...visible.map(app => {
          const tr = node('tr')
          const c1 = node('td')
          c1.append(node('strong', app.snapshot_name), node('small', app.snapshot_email))
          const c2 = node('td')
          c2.append(node('span', app.skills || '—'), node('small', [app.college, app.department].filter(Boolean).join(' · ')))
          const rdObj = rounds.find(r => r.id === app.current_round_id)
          const c3 = node('td', rdObj ? 'R' + rdObj.round_order + ': ' + rdObj.title : '—')
          const c4 = node('td')
          c4.append(node('span', candidateStatusLabels[app.status] || app.status, 'pill ' + app.status))
          const c5 = node('td')
          const rowBtns = node('div', undefined, 'opp-actions')
          rowBtns.append(
            button('Evaluate', () => openEvaluateModal(app), 'quiet primary'),
            button('Interview', () => openInterviewModal(app), 'quiet')
          )
          c5.append(rowBtns)
          tr.append(c1, c2, c3, c4, c5)
          return tr
        }))
      }
      searchIn.addEventListener('input', drawRows)
      statusSel.addEventListener('change', drawRows)
      roundSel.addEventListener('change', drawRows)
      drawRows()
      bodyNodes.push(panel)
    } else if (selectionTab === 'rounds') {
      const panel = node('section', undefined, 'panel')
      const top = node('div', undefined, 'panel-top')
      top.append(node('h2', 'Selection Rounds'), button('+ Add Round', () => {
        setupEditor('Add Selection Round', [
          field('Round title', 'title', { max: 100 }),
          field('Description', 'description', { type: 'textarea', max: 500, required: false }),
          field('Qualification criteria', 'criteria', { max: 400, required: false }),
          field('Minimum score (0–100, optional)', 'minScore', { type: 'number', required: false }),
          field('Round deadline (optional)', 'deadline', { type: 'date', required: false })
        ], 'Add round', async values => {
          selectionData = await api('opportunities/' + opportunity.id + '/rounds', values)
          byId('notice').classList.add('success')
          byId('notice').textContent = 'Selection round added.'
          closeEditor()
          renderSelectionCenterBody()
        })
      }, 'primary quiet'))
      panel.append(top)
      const list = node('ul', undefined, 'records')
      if (!rounds.length) {
        list.append(node('li', 'No selection rounds yet. Click "+ Add Round" to define your pipeline.'))
      } else {
        for (const r of rounds) {
          const li = node('li', undefined, 'dash-item')
          const info = node('div')
          info.append(
            node('strong', 'Round ' + r.round_order + ': ' + r.title),
            node('p', [r.description, r.criteria ? 'Criteria: ' + r.criteria : '', r.min_score !== null ? 'Min score: ' + r.min_score : '', r.deadline ? 'Due ' + displayDay(r.deadline) : ''].filter(Boolean).join(' · ') || 'No extra criteria set')
          )
          const right = node('div', undefined, 'opp-actions')
          right.append(node('span', r.results_published ? 'Published' : 'Unpublished', 'pill ' + (r.results_published ? 'approved' : 'draft')))
          right.append(button('Edit', () => {
            setupEditor('Edit Round', [
              field('Round title', 'title', { max: 100, value: r.title }),
              field('Description', 'description', { type: 'textarea', max: 500, required: false, value: r.description }),
              field('Qualification criteria', 'criteria', { max: 400, required: false, value: r.criteria }),
              field('Minimum score (0–100, optional)', 'minScore', { type: 'number', required: false, value: r.min_score ?? '' }),
              field('Round deadline (optional)', 'deadline', { type: 'date', required: false, value: r.deadline })
            ], 'Save round', async values => {
              selectionData = await api('rounds/' + r.id + '/edit', values)
              closeEditor()
              renderSelectionCenterBody()
            })
          }, 'quiet'))
          if (!r.results_published) {
            right.append(button('Publish Results', async () => {
              selectionData = await api('rounds/' + r.id + '/publish', {})
              byId('notice').classList.add('success')
              byId('notice').textContent = 'Published results for ' + r.title + '.'
              renderSelectionCenterBody()
            }, 'primary quiet'))
          }
          li.append(info, right)
          list.append(li)
        }
      }
      panel.append(list)
      bodyNodes.push(panel)
    } else if (selectionTab === 'teams') {
      const panel = node('section', undefined, 'panel')
      const top = node('div', undefined, 'panel-top')
      top.append(node('h2', 'Skill-Based Team Formation'), button('+ Create Team', () => {
        setupEditor('Create Project Team', [
          field('Team name', 'name', { max: 100 }),
          field('Team description', 'description', { type: 'textarea', max: 600, required: false })
        ], 'Create team', async values => {
          teamData = await api('teams', { ...values, opportunityId: opportunity.id })
          byId('notice').classList.add('success')
          byId('notice').textContent = 'Team created.'
          closeEditor()
          renderSelectionCenterBody()
        })
      }, 'primary quiet'))
      panel.append(top)

      const candidates = teamData?.qualifiedCandidates || []
      const teams = teamData?.teams || []

      const recBox = node('div', undefined, 'panel-top')
      recBox.append(node('span', 'Qualified / selected candidates available for teams: ' + candidates.length, 'muted-note'))
      panel.append(recBox)

      const list = node('ul', undefined, 'records')
      if (!teams.length) {
        list.append(node('li', 'No recruitment teams created yet.'))
      } else {
        for (const team of teams) {
          const li = node('li')
          const head = node('div', undefined, 'dash-item')
          const info = node('div')
          info.append(
            node('strong', team.name + (team.opportunity_title ? ' · ' + team.opportunity_title : '')),
            node('p', team.description || 'No description')
          )
          const act = node('div', undefined, 'opp-actions')
          act.append(node('span', team.finalized ? 'Finalized' : 'Forming', 'pill ' + (team.finalized ? 'approved' : 'open')))
          if (!team.finalized) {
            act.append(button('+ Add Member', () => {
              if (!candidates.length) {
                report(new Error('No qualified or selected candidates available yet.'))
                return
              }
              const candChoices = candidates.map(c => [c.application_id, c.snapshot_name + ' · ' + c.status + (c.skills ? ' (' + c.skills + ')' : '')])
              setupEditor('Add Candidate to ' + team.name, [
                selectInput('Qualified / selected candidate', 'applicationId', candChoices),
                selectInput('Team role', 'teamRole', teamRoles)
              ], 'Add to team', async values => {
                teamData = await api('teams/' + team.id + '/members', values)
                byId('notice').classList.add('success')
                byId('notice').textContent = 'Added member to ' + team.name + '.'
                closeEditor()
                renderSelectionCenterBody()
              })
            }, 'quiet'))
            act.append(button('Finalize Team', async () => {
              try {
                teamData = await api('teams/' + team.id + '/finalize', {})
                byId('notice').classList.add('success')
                byId('notice').textContent = 'Team "' + team.name + '" finalized.'
                renderSelectionCenterBody()
              } catch (err) {
                report(err)
              }
            }, 'primary quiet'))
          }
          head.append(info, act)
          li.append(head)
          if (team.members?.length) {
            const mList = node('div', undefined, 'opp-tags')
            for (const m of team.members) {
              mList.append(node('span', m.name + ' · ' + m.team_role + (m.skills ? ' [' + m.skills + ']' : ''), 'pill lavender'))
            }
            li.append(mList)
          }
          list.append(li)
        }
      }
      panel.append(list)
      bodyNodes.push(panel)
    }

    container.replaceChildren(...bodyNodes)
  }

  async function openSelectionCenter(preferredOppId = null) {
    allOpps = await api('opportunities')
    const select = byId('sel-opp-select')
    if (!allOpps.length) {
      select.replaceChildren(Object.assign(node('option', 'No opportunities'), { value: '' }))
      selectionOppId = null
      selectionData = null
      renderSelectionCenterBody()
      return
    }
    select.replaceChildren(...allOpps.map(o => Object.assign(node('option', o.title + ' (' + oppStatusLabels[o.status] + ')'), { value: o.id })))
    selectionOppId = preferredOppId && allOpps.some(o => o.id === preferredOppId) ? preferredOppId : (selectionOppId && allOpps.some(o => o.id === selectionOppId) ? selectionOppId : allOpps[0].id)
    select.value = selectionOppId
    const [sel, teams] = await Promise.all([
      api('opportunities/' + selectionOppId + '/applicants'),
      api('teams')
    ])
    selectionData = sel
    teamData = teams
    renderSelectionCenterBody()
  }

  // Wire up Opportunity Hub & Selection Center listeners once
  byId('opp-search').addEventListener('input', renderOpportunityCards)
  byId('opp-category-filter').addEventListener('change', renderOpportunityCards)
  byId('opp-status-filter').addEventListener('change', renderOpportunityCards)
  byId('opp-create-btn').addEventListener('click', openCreateOpportunityModal)
  byId('opp-edit-profile-btn').addEventListener('click', () => openStudentProfileEditor().catch(report))
  byId('apps-edit-profile-btn').addEventListener('click', () => openStudentProfileEditor().catch(report))
  byId('sel-opp-select').addEventListener('change', async event => {
    if (!event.target.value) return
    selectionOppId = event.target.value
    const [sel, teams] = await Promise.all([api('opportunities/' + selectionOppId + '/applicants'), api('teams')])
    selectionData = sel
    teamData = teams
    renderSelectionCenterBody()
  })

  return {
    renderPublicOpportunitiesPreview,
    refreshOpportunityHub,
    renderMyApplications,
    openSelectionCenter,
    openStudentProfileEditor
  }
}
