/**
 * name : repairProgramUsersAssignedDocs.js
 * description : Makes every assigned user's OWN programUsers document consistent with the manager's entities[]
 *               (the old list source), so lists can be served from the assigned users' docs
 *               (PROGRAM_USERS_LIST_SOURCE=extension).
 *
 * For every manager (programUsers doc with entities[]) and every entity in it:
 *   1. assigned user's doc missing            -> create it (hierarchy = manager at level 0 + manager's hierarchy shifted by one)
 *   2. doc exists, hierarchy empty            -> set the hierarchy as above
 *   3. doc exists, other manager at level 0   -> REPORT only (never reassigned automatically)
 *   4. doc metaInformation lacks entity fields (entityId, name, onBoardedProjectId, ...) -> add the missing keys
 *      (existing keys are never overwritten)
 *   5. doc status differs from entity status  -> REPORT only
 * Duplicate userIds inside one entities[] are reported; with --dedupe-entities the copy with the most fields is kept.
 *
 * Usage: node migrations/repairProgramUsersAssignedDocs/repairProgramUsersAssignedDocs.js <tenantId> [--dry-run] [--manager=<userId>] [--dedupe-entities]
 * Idempotent. Needs MONGODB_URL in .env.
 */

const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '../../.env') })
const MongoClient = require('mongodb').MongoClient

const args = process.argv.slice(2)
const tenantId = args.find((a) => !a.startsWith('--'))
const dryRun = args.includes('--dry-run')
const dedupe = args.includes('--dedupe-entities')
const onlyManager = (args.find((a) => a.startsWith('--manager=')) || '').split('=')[1]
if (!tenantId) {
	console.error('Usage: node repairProgramUsersAssignedDocs.js <tenantId> [--dry-run] [--manager=<userId>]')
	process.exit(1)
}

const mongoUrl = process.env.MONGODB_URL
const dbName = mongoUrl.split('/').pop()
const url = mongoUrl.split(dbName)[0]

// entity fields that live at the top level of the assigned user's doc instead of metaInformation
const NOT_META = new Set(['userId', 'status'])

;(async () => {
	const connection = await MongoClient.connect(url, { useNewUrlParser: true, useUnifiedTopology: true })
	const programUsers = connection.db(dbName).collection('programUsers')
	const stats = {
		managers: 0,
		entities: 0,
		created: 0,
		hierarchyFixed: 0,
		metaFilled: 0,
		conflicts: 0,
		statusDiffs: 0,
		duplicates: 0,
	}

	try {
		const query = { tenantId, 'entities.0': { $exists: true } }
		if (onlyManager) query.userId = String(onlyManager)
		for await (const manager of programUsers.find(query)) {
			stats.managers++
			const managerId = String(manager.userId)
			const hierarchy = [
				{ level: 0, id: managerId },
				...(manager.hierarchy || []).map((h) => ({ level: h.level + 1, id: String(h.id) })),
			]

			const seen = new Set()
			let hasDuplicates = false
			for (const entity of manager.entities) {
				const userId = String(entity.userId)
				if (seen.has(userId)) {
					stats.duplicates++
					console.warn(`DUPLICATE manager ${managerId}: user ${userId} appears more than once in entities[]`)
					hasDuplicates = true
					continue
				}
				seen.add(userId)
				stats.entities++

				const meta = {}
				Object.keys(entity).forEach((k) => {
					if (!NOT_META.has(k) && entity[k] !== undefined) meta[k] = entity[k]
				})

				const filter = { userId, programId: manager.programId, tenantId }
				const doc = await programUsers.findOne(filter)

				if (!doc) {
					console.log(`CREATE   user ${userId} under manager ${managerId}`)
					stats.created++
					if (!dryRun) {
						await programUsers.insertOne({
							userId,
							programId: manager.programId,
							programExternalId: manager.programExternalId,
							tenantId,
							orgId: manager.orgId,
							hierarchy,
							entities: [],
							overview: {},
							status: entity.status || 'ACTIVE',
							metaInformation: meta,
							createdBy: 'SYSTEM',
							updatedBy: 'SYSTEM',
							createdAt: new Date(),
							updatedAt: new Date(),
						})
					}
					continue
				}

				const set = {}
				const level0 = (doc.hierarchy || []).find((h) => h.level === 0)
				if (!doc.hierarchy || doc.hierarchy.length === 0) {
					console.log(`HIERARCHY user ${userId} had none -> manager ${managerId}`)
					set.hierarchy = hierarchy
					stats.hierarchyFixed++
				} else if (!level0 || String(level0.id) !== managerId) {
					console.warn(
						`CONFLICT user ${userId}: listed under manager ${managerId} but own doc says level-0 manager is ${
							level0 ? level0.id : 'none'
						} (left untouched)`
					)
					stats.conflicts++
				}

				const existingMeta = doc.metaInformation || {}
				const missing = Object.keys(meta).filter((k) => existingMeta[k] === undefined)
				if (missing.length > 0) {
					missing.forEach((k) => (set[`metaInformation.${k}`] = meta[k]))
					stats.metaFilled++
				}

				if (entity.status && doc.status !== entity.status) {
					console.warn(
						`STATUS   user ${userId}: entity=${entity.status} own doc=${doc.status} (left untouched)`
					)
					stats.statusDiffs++
				}

				if (Object.keys(set).length > 0 && !dryRun) {
					set.updatedAt = new Date()
					await programUsers.updateOne({ _id: doc._id }, { $set: set })
				}
			}

			if (hasDuplicates && dedupe) {
				const best = new Map()
				manager.entities.forEach((e) => {
					const key = String(e.userId)
					const cur = best.get(key)
					if (!cur || Object.keys(e).length > Object.keys(cur).length) best.set(key, e)
				})
				const deduped = manager.entities.filter((e) => best.get(String(e.userId)) === e)
				console.log(`DEDUPE   manager ${managerId}: entities[] ${manager.entities.length} -> ${deduped.length}`)
				if (!dryRun)
					await programUsers.updateOne(
						{ _id: manager._id },
						{ $set: { entities: deduped, updatedAt: new Date() } }
					)
			}
		}
		console.log(`\nDone${dryRun ? ' (dry run)' : ''}`, stats)
	} finally {
		await connection.close()
	}
})().catch((e) => {
	console.error(e)
	process.exit(1)
})
