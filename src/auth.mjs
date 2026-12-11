import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { db, transaction } from './store.mjs'
import { PlannerError } from './planner.mjs'

const sessionAge = 12 * 60 * 60
const cookieName = 'club_desk_session'
const hashToken = token => createHash('sha256').update(token).digest('hex')
const passwordHash = (password, salt) => scryptSync(password, salt, 64)

db.exec(`
  CREATE TABLE IF NOT EXISTS accounts (
    person_id TEXT PRIMARY KEY REFERENCES people(id), email TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL, password_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES accounts(person_id),
    expires_at INTEGER NOT NULL
  );
`)

const accounts = db.prepare('INSERT OR IGNORE INTO accounts VALUES (?, ?, ?, ?)')
transaction(() => {
  const people = db.prepare('SELECT id FROM people WHERE id NOT IN (SELECT person_id FROM accounts)').all()
  for (const { id } of people) {
    const salt = randomBytes(16).toString('hex')
    accounts.run(id, id + '@club.test', salt, passwordHash('clubdesk-demo', salt).toString('hex'))
  }
})

function cookieToken(request) {
  return request.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1) || ''
}

function sessionCookie(token, age) {
  return cookieName + '=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + age
}

export function actorFor(request) {
  const actor = db.prepare(`
    SELECT people.id, people.name, people.role, accounts.email FROM sessions
    JOIN accounts ON sessions.person_id = accounts.person_id
    JOIN people ON accounts.person_id = people.id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(hashToken(cookieToken(request)), Date.now())
  if (!actor) throw new PlannerError(401, 'Sign in to open Club Desk.')
  return actor
}

export function signIn(request, response, { email, password } = {}) {
  const account = typeof email === 'string' && db.prepare('SELECT * FROM accounts WHERE email = ?')
    .get(email.trim().toLowerCase())
  const validPassword = typeof password === 'string' && password.length <= 128
  const attempted = passwordHash(validPassword ? password : '', account?.salt || 'demo-unrecognized')
  if (!account || !validPassword || !timingSafeEqual(attempted, Buffer.from(account.password_hash, 'hex'))) {
    throw new PlannerError(401, 'Email or password is incorrect.')
  }
  const token = randomBytes(32).toString('hex')
  transaction(() => {
    db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?').run(Date.now(), hashToken(cookieToken(request)))
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hashToken(token), account.person_id, Date.now() + sessionAge * 1000)
  })
  response.setHeader('Set-Cookie', sessionCookie(token, sessionAge))
  return db.prepare(`
    SELECT people.id, people.name, people.role, accounts.email FROM people
    JOIN accounts ON accounts.person_id = people.id WHERE people.id = ?
  `).get(account.person_id)
}

export function registerStudent(request, response, { name, email, password, college, department, yearSemester } = {}) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) {
    throw new PlannerError(400, 'Full name must be 1–80 characters.')
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw new PlannerError(400, 'Enter a valid email address.')
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    throw new PlannerError(400, 'Password must be 6–128 characters.')
  }
  const cleanName = name.trim()
  const cleanEmail = email.trim().toLowerCase()
  const cleanCollege = typeof college === 'string' ? college.trim().slice(0, 120) : ''
  const cleanDept = typeof department === 'string' ? department.trim().slice(0, 120) : ''
  const cleanYear = typeof yearSemester === 'string' ? yearSemester.trim().slice(0, 60) : ''
  if (db.prepare('SELECT 1 FROM accounts WHERE email = ?').get(cleanEmail)) {
    throw new PlannerError(409, 'An account with this email already exists.')
  }
  const personId = 'stu-' + randomUUID().slice(0, 8)
  const salt = randomBytes(16).toString('hex')
  const hash = passwordHash(password, salt).toString('hex')
  const token = randomBytes(32).toString('hex')
  const now = new Date().toISOString()
  const respText = [cleanCollege, cleanDept, cleanYear].filter(Boolean).join(' · ') || 'Student applicant'
  transaction(() => {
    db.prepare('INSERT INTO people (id, name, role, responsibility) VALUES (?, ?, ?, ?)').run(
      personId, cleanName, 'Student', respText
    )
    db.prepare('INSERT INTO accounts (person_id, email, salt, password_hash) VALUES (?, ?, ?, ?)').run(
      personId, cleanEmail, salt, hash
    )
    db.prepare(`
      INSERT INTO student_profiles (person_id, college, department, year_semester, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(personId, cleanCollege, cleanDept, cleanYear, now)
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hashToken(token), personId, Date.now() + sessionAge * 1000)
  })
  response.setHeader('Set-Cookie', sessionCookie(token, sessionAge))
  return { id: personId, name: cleanName, role: 'Student', email: cleanEmail }
}

export function signOut(request, response) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(cookieToken(request)))
  response.setHeader('Set-Cookie', sessionCookie('', 0))
}
