/**
 * name : entityLabels.js
 * description : Resolves entity ids (province / site ...) to their names at read time, so the lists can return
 *               the `{ value, label }` objects the portal expects while the snapshot only stores ids.
 *               Names are cached in memory (they rarely change); a failed lookup is never cached and the
 *               caller keeps the raw id.
 */

const entityManagementService = require(GENERICS_FILES_PATH + '/services/entity-management')

const TTL_MS = Number(process.env.ENTITY_LABEL_CACHE_TTL_MS) || 60 * 60 * 1000
const CHUNK = 100
const MAX_CACHE_ENTRIES = 20000
const cache = new Map() // `${tenantId}:${id}` -> { label, expires }

// snapshot keys that hold entity ids: single value or array
const SINGLE_KEYS = ['province', 'site']
const ARRAY_KEYS = ['work_provinces', 'work_sites']

const isId = (v) => typeof v === 'string' && v.trim() !== ''
const toArray = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v])

/**
 * @param {String} tenantId
 * @param {Array<String>} ids
 * @returns {Promise<Map<String,String>>} id -> label (only the ones that could be resolved)
 */
async function resolveLabels(tenantId, ids) {
	const labels = new Map()
	const now = Date.now()
	const missing = []
	for (const id of new Set(ids.filter(isId))) {
		const hit = cache.get(`${tenantId}:${id}`)
		if (hit && hit.expires > now) labels.set(id, hit.label)
		else missing.push(id)
	}

	for (let i = 0; i < missing.length; i += CHUNK) {
		const chunk = missing.slice(i, i + CHUNK)
		try {
			const res = await entityManagementService.findEntities(tenantId, chunk, '_id', [
				'_id',
				'metaInformation.name',
			])
			if (!res || !res.success) continue
			const list = Array.isArray(res.data)
				? res.data
				: res.data && Array.isArray(res.data.data)
				? res.data.data
				: []
			list.forEach((entity) => {
				const label = entity && entity.metaInformation && entity.metaInformation.name
				if (!label) return
				const id = String(entity._id)
				labels.set(id, label)
				if (cache.size >= MAX_CACHE_ENTRIES) cache.clear()
				cache.set(`${tenantId}:${id}`, { label, expires: now + TTL_MS })
			})
		} catch (error) {
			console.error('[entityLabels] lookup failed:', error.message || error)
		}
	}
	return labels
}

/**
 * Replaces province / site / work_provinces / work_sites ids with `{ value, label }` objects (arrays for
 * work_*), in place, on every user details object, and mirrors them into `meta`. Ids that cannot be resolved
 * stay as they are.
 * @param {String} tenantId
 * @param {Array<Object>} detailsList - objects made by toUserDetails (nulls are skipped)
 */
async function labelUserDetails(tenantId, detailsList) {
	const list = (detailsList || []).filter(Boolean)
	if (list.length === 0) return
	const ids = []
	list.forEach((d) => {
		SINGLE_KEYS.forEach((k) => isId(d[k]) && ids.push(d[k]))
		ARRAY_KEYS.forEach((k) => toArray(d[k]).forEach((v) => isId(v) && ids.push(v)))
	})
	if (ids.length === 0) return
	const labels = await resolveLabels(tenantId, ids)
	const toObj = (v) => (isId(v) && labels.has(v) ? { value: v, label: labels.get(v) } : v)
	list.forEach((d) => {
		SINGLE_KEYS.forEach((k) => {
			if (isId(d[k])) d[k] = toObj(d[k])
		})
		ARRAY_KEYS.forEach((k) => {
			if (Array.isArray(d[k])) d[k] = d[k].map(toObj)
		})
		// meta mirrors the labelled values
		d.meta = { ...(d.meta || {}) }
		;[...SINGLE_KEYS, ...ARRAY_KEYS].forEach((k) => {
			if (d[k] !== undefined) d.meta[k] = d[k]
		})
	})
}

module.exports = { resolveLabels, labelUserDetails }
