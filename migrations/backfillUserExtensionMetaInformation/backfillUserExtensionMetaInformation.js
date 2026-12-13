/**
 * name : backfillUserExtensionMetaInformation.js
 * description : One-off, idempotent backfill of userExtension.metaInformation (profile snapshot) and
 *               userExtension.entityId/entityType, plus a reconcile report for the programUsers list-source switch.
 *
 * Two sources:
 *   API (default)   - pages through user-service account/search + entity-management entities/find
 *   CSV (fast)      - --users-csv=users.csv --entities-csv=entities.csv   (no service calls)
 *
 * Usage:
 *   node migrations/backfillUserExtensionMetaInformation/backfillUserExtensionMetaInformation.js <tenantId> [--dry-run]
 *   node ... <tenantId> --users-csv=/path/users.csv --entities-csv=/path/entities.csv [--dry-run]
 *
 * users.csv = a user-service `users` table export. Columns used:
 *   id, name, username, email, phone, phone_code, status, roles, location, preferred_language, custom_entity_text,
 *   meta (JSON; only dob, national_id, gender, province, site, work_provinces, work_sites are captured -
 *   a value of "other" is replaced by the label stored in custom_entity_text),
 *   tenant_code, deleted_at (deleted users are skipped). Other columns (password, image, configs ...) are ignored.
 *   `roles` may be role TITLES ("org_admin;mentor") or Postgres role-id arrays ("{214,215}"); for ids pass
 *   --roles-map=212:admin,214:org_admin,... (user_roles.id:title) - without it roles stay empty.
 *   The literal text NULL is treated as empty.
 *   email / phone may be encrypted as stored in user-service: they are decrypted with
 *   EMAIL_ID_ENCRYPTION_KEY / EMAIL_ID_ENCRYPTION_IV / EMAIL_ID_ENCRYPTION_ALGORITHM (same values as user-service).
 * entities.csv columns: _id, metaInformation.externalId (or externalId), entityType, tenantId (optional)
 *
 * Needs in .env: MONGODB_URL (+ INTERNAL_ACCESS_TOKEN, INTERFACE_SERVICE_URL, USER_SERVICE_BASE_URL,
 * ENTITY_BASE_URL, ENTITY_MANAGEMENT_SERVICE_BASE_URL for API mode; the EMAIL_ID_* variables if any value is encrypted).
 * Run BEFORE setting PROGRAM_USERS_LIST_SOURCE=extension.
 */

const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '../../.env') })

const MongoClient = require('mongodb').MongoClient
const csv = require('csvtojson')
const { buildMetaInformation } = require('../../module/userExtension/profileSnapshot')

const args = process.argv.slice(2)
const tenantId = args.find((a) => !a.startsWith('--'))
const dryRun = args.includes('--dry-run')
const argValue = (name) => (args.find((a) => a.startsWith(`--${name}=`)) || '').split('=').slice(1).join('=') || null
const usersCsv = argValue('users-csv')
const entitiesCsv = argValue('entities-csv')
// --roles-map=212:admin,214:org_admin  (user_roles.id -> title) for users.csv exports that hold role ids
const rolesMap = new Map(
	(argValue('roles-map') || '')
		.split(',')
		.map((p) => p.split(':').map((x) => x.trim()))
		.filter(([id, title]) => id && title)
)
if (!tenantId) {
	console.error(
		'Usage: node backfillUserExtensionMetaInformation.js <tenantId> [--users-csv=f --entities-csv=f] [--dry-run]'
	)
	process.exit(1)
}
if (usersCsv && (!process.env.EMAIL_ID_ENCRYPTION_KEY || !process.env.EMAIL_ID_ENCRYPTION_IV)) {
	console.warn(
		'WARNING: EMAIL_ID_ENCRYPTION_KEY/IV not set - encrypted email/phone will be stored as they are in the CSV'
	)
}

const mongoUrl = process.env.MONGODB_URL
const dbName = mongoUrl.split('/').pop()
const url = mongoUrl.split(dbName)[0]
const PAGE_SIZE = 100
const BATCH = 500

// ---------- API source ----------
async function fetchEntities(userIds) {
	const endpoint = `${process.env.ENTITY_BASE_URL}${process.env.ENTITY_MANAGEMENT_SERVICE_BASE_URL}/v1/entities/find`
	const ids = userIds.flatMap((id) => [String(id), Number(id)].filter((v) => !Number.isNaN(v)))
	const res = await fetch(endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/json', 'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN },
		body: JSON.stringify({
			query: { tenantId, 'metaInformation.externalId': { $in: ids } },
			projection: ['_id', 'entityType', 'metaInformation.externalId'],
		}),
	})
	const body = await res.json()
	return body.status === 200 && Array.isArray(body.result) ? body.result : []
}

async function fetchUsersPage(page) {
	const endpoint =
		`${process.env.INTERFACE_SERVICE_URL}${process.env.USER_SERVICE_BASE_URL}/v1/account/search` +
		`?tenant_code=${encodeURIComponent(tenantId)}&type=all&page=${page}&limit=${PAGE_SIZE}`
	const res = await fetch(endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/json', internal_access_token: process.env.INTERNAL_ACCESS_TOKEN },
		body: JSON.stringify({}),
	})
	const body = await res.json()
	if (body.responseCode !== 'OK') throw new Error(`account/search failed on page ${page}: ${JSON.stringify(body)}`)
	return body.result || { data: [], count: 0 }
}

// ---------- CSV source ----------
const parseJson = (v) => {
	if (!v || typeof v !== 'string') return v
	try {
		return JSON.parse(v)
	} catch (e) {
		return undefined
	}
}

const KEEP = [
	'id',
	'name',
	'username',
	'email',
	'phone',
	'phone_code',
	'status',
	'location',
	'preferred_language',
	'custom_entity_text',
]
const isNullish = (v) => v === undefined || v === null || v === '' || String(v).trim().toUpperCase() === 'NULL'

let unmappedRoleIds = new Set()
function parseRoles(raw) {
	if (isNullish(raw)) return []
	const parts = String(raw)
		.replace(/[{}"]/g, '')
		.split(/[;,|]/)
		.map((r) => r.trim())
		.filter(Boolean)
	return parts
		.map((part) => {
			if (!/^\d+$/.test(part)) return part // already a title
			if (rolesMap.has(part)) return rolesMap.get(part)
			unmappedRoleIds.add(part)
			return null
		})
		.filter(Boolean)
}

function csvRowToUser(row) {
	if (!isNullish(row.deleted_at)) return null // soft-deleted user
	if (!isNullish(row.tenant_code) && row.tenant_code !== tenantId) return null // other tenant
	const user = {}
	KEEP.forEach((k) => {
		if (!isNullish(row[k])) user[k] = String(row[k]).trim()
	})
	user.meta = isNullish(row.meta) ? undefined : parseJson(row.meta)
	user.roles = parseRoles(row.roles)
	return user
}

async function* usersFromSource() {
	if (usersCsv) {
		const rows = await csv().fromFile(usersCsv)
		for (let i = 0; i < rows.length; i += BATCH) {
			yield rows
				.slice(i, i + BATCH)
				.map(csvRowToUser)
				.filter((u) => u && u.id)
		}
		return
	}
	for (let page = 1; ; page++) {
		const { data = [], count = 0 } = await fetchUsersPage(page)
		if (data.length === 0) return
		yield data
		if (page * PAGE_SIZE >= count) return
	}
}

;(async () => {
	const connection = await MongoClient.connect(url, { useNewUrlParser: true, useUnifiedTopology: true })
	const db = connection.db(dbName)
	const extensions = db.collection('userExtension')
	const programUsers = db.collection('programUsers')
	const stats = { fetched: 0, created: 0, updated: 0, failed: 0, entityLinked: 0, entityMissing: 0 }

	// entities.csv -> Map(externalId -> { _id, entityType })
	let csvEntities = null
	if (entitiesCsv) {
		csvEntities = new Map()
		for (const row of await csv({ flatKeys: true }).fromFile(entitiesCsv)) {
			const ext = (row.externalId || row['metaInformation.externalId'] || '').toString().trim()
			if (!ext || (row.tenantId && row.tenantId !== tenantId)) continue
			csvEntities.set(ext, { _id: row._id, entityType: row.entityType })
		}
		console.log(`entities.csv: ${csvEntities.size} entities`)
	}

	try {
		let processed = 0
		for await (const batch of usersFromSource()) {
			const ops = []
			const entityByUser = new Map()
			if (!csvEntities && !dryRun && !usersCsv) {
				;(await fetchEntities(batch.map((u) => u.id))).forEach((e) =>
					entityByUser.set(String(e.metaInformation.externalId), e)
				)
			}
			// entity links set earlier by the live flow (linkEntity) survive a snapshot replace
			const existingRefs = new Map()
			if (!dryRun) {
				const docs = await extensions
					.find({ tenantId, userId: { $in: batch.map((u) => String(u.id)) } })
					.project({ userId: 1, 'metaInformation.entityId': 1, 'metaInformation.entityType': 1 })
					.toArray()
				docs.forEach((d) => existingRefs.set(d.userId, d.metaInformation || {}))
			}
			for (const user of batch) {
				try {
					const info = buildMetaInformation(user)
					const prev = existingRefs.get(String(user.id)) || {}
					if (prev.entityId) info.entityId = prev.entityId
					if (prev.entityType) info.entityType = prev.entityType
					const orgCode = info.organizationCode || 'NA'
					// replace the whole snapshot so keys from earlier runs that are no longer captured disappear
					const set = { metaInformation: info, metaSyncedAt: new Date(), updatedBy: 'SYSTEM' }
					const entity =
						(csvEntities && csvEntities.get(String(user.id))) || entityByUser.get(String(user.id))
					if (entity) {
						info.entityId = String(entity._id)
						if (entity.entityType) info.entityType = String(entity.entityType)
						stats.entityLinked++
					} else if (info.entityId) {
						stats.entityLinked++
					} else {
						stats.entityMissing++
					}
					stats.fetched++
					ops.push({
						updateOne: {
							filter: { userId: String(user.id), tenantId },
							update: {
								$set: set,
								// entityId/entityType now live inside metaInformation only
								$unset: { entityId: '', entityType: '' },
								$setOnInsert: {
									userId: String(user.id),
									tenantId,
									externalId: `${tenantId}-${orgCode}-${user.id}`,
									orgIds: info.organizationCode ? [info.organizationCode] : [],
									createdBy: 'SYSTEM',
									status: 'active',
									isDeleted: false,
									wishlist: [],
									programRoleMapping: [],
								},
							},
							upsert: true,
						},
					})
				} catch (e) {
					stats.failed++
					console.error(`user ${user.id} failed:`, e.message)
				}
			}
			if (!dryRun && ops.length > 0) {
				const res = await extensions.bulkWrite(ops, { ordered: false })
				stats.created += res.upsertedCount
				stats.updated += res.matchedCount
			}
			processed += batch.length
			console.log(`processed ${processed}`, stats)
		}

		// Reconcile report: assigned users' own docs vs the manager's entities[] (the old list source)
		let drift = 0
		const managers = programUsers.find({ tenantId, 'entities.0': { $exists: true } })
		for await (const manager of managers) {
			const assignedDocs = await programUsers.countDocuments({
				tenantId,
				programId: manager.programId,
				hierarchy: { $elemMatch: { id: String(manager.userId), level: 0 } },
			})
			if (assignedDocs !== manager.entities.length) {
				drift++
				console.warn(
					`DRIFT manager ${manager.userId} program ${manager.programId}: entities[]=${manager.entities.length} assigned docs=${assignedDocs}`
				)
			}
		}
		if (unmappedRoleIds.size)
			console.warn(`Role ids without a --roles-map entry (roles left empty): ${[...unmappedRoleIds].join(',')}`)
		console.log(`\nDone${dryRun ? ' (dry run)' : ''}`, stats, `managers with drift: ${drift}`)
	} finally {
		await connection.close()
	}
})().catch((e) => {
	console.error(e)
	process.exit(1)
})
