/**
 * name : profileSnapshot.js
 * description : Builds the userExtension.metaInformation snapshot from a user-service user object.
 * Standalone (no globals) so the migration script can reuse it.
 */

/**
 * Build the metaInformation snapshot from a user object. Accepts the three shapes we see:
 *  - user-service accountSearch result (`user_organizations[].roles[].role.title`)
 *  - user-service Kafka event values (`organizations[].roles[].title`)
 *  - flat profile sent by the portal (`roles: ['org_admin']`, province/site/work_* at top level)
 * Unknown scalar keys are kept so the snapshot stays generic. Sensitive/internal keys are dropped.
 * @method
 * @name buildMetaInformation
 * @param {Object} user - user data in any of the shapes above
 * @returns {Object} metaInformation fields (only keys present in `user` are returned)
 */
const crypto = require('crypto')

// Same cipher user-service uses for email and phone (AES, fixed IV, hex). Same env variable names, same values.
let warned = false
function decryptIfEncrypted(value) {
	if (typeof value !== 'string' || value.trim() === '') return value
	const {
		EMAIL_ID_ENCRYPTION_KEY: key,
		EMAIL_ID_ENCRYPTION_IV: iv,
		EMAIL_ID_ENCRYPTION_ALGORITHM: algorithm,
	} = process.env
	if (!key || !iv || !algorithm) {
		if (!warned) {
			warned = true
			console.warn('[profileSnapshot] EMAIL_ID_ENCRYPTION_KEY/IV/ALGORITHM not set: email/phone kept as received')
		}
		return value
	}
	// ciphertext is hex in whole 16-byte blocks; anything else is already plain text
	if (!/^[0-9a-f]+$/i.test(value) || value.length % 32 !== 0) return value
	try {
		const decipher = crypto.createDecipheriv(algorithm, Buffer.from(key, 'hex'), Buffer.from(iv, 'hex'))
		return decipher.update(value, 'hex', 'utf-8') + decipher.final('utf-8')
	} catch (e) {
		return value
	}
}

const META_KEYS = ['dob', 'national_id', 'gender', 'province', 'site', 'work_provinces', 'work_sites']
const PII_KEYS = ['email', 'phone', 'alternative_phone']

const looksEncrypted = (value) => /^[0-9a-f]+$/i.test(value) && value.length % 32 === 0

function cipherParams() {
	const {
		EMAIL_ID_ENCRYPTION_KEY: key,
		EMAIL_ID_ENCRYPTION_IV: iv,
		EMAIL_ID_ENCRYPTION_ALGORITHM: algorithm,
	} = process.env
	if (!key || !iv || !algorithm) return null
	return { key: Buffer.from(key, 'hex'), iv: Buffer.from(iv, 'hex'), algorithm }
}

/**
 * Value as user-service stores it: already encrypted values are kept, plain text is encrypted
 * (same cipher, lower-cased + trimmed like user-service does for email/phone).
 */
function encryptIfPlain(value) {
	if (typeof value !== 'string' || value.trim() === '') return value
	if (looksEncrypted(value.trim())) return value.trim()
	const params = cipherParams()
	if (!params) {
		if (!warned) {
			warned = true
			console.warn('[profileSnapshot] EMAIL_ID_ENCRYPTION_KEY/IV/ALGORITHM not set: email/phone kept as received')
		}
		return value
	}
	const cipher = crypto.createCipheriv(params.algorithm, params.key, params.iv)
	return cipher.update(value.trim().toLowerCase(), 'utf-8', 'hex') + cipher.final('hex')
}

/** Copy of a stored snapshot with email/phone readable (for API responses only; never persisted). */
function decryptProfile(info) {
	if (!info || typeof info !== 'object') return info
	const out = { ...info }
	PII_KEYS.forEach((k) => {
		if (out[k]) out[k] = decryptIfEncrypted(out[k])
	})
	return out
}

function buildMetaInformation(user = {}) {
	const DROP = new Set([
		'password',
		'organizations',
		'user_organizations',
		'meta',
		'custom_entity_text',
		'roles',
		'access_token',
		'refresh_token',
		'token',
		'deleted_at',
		'created_at',
		'updated_at',
	])
	const info = {}
	Object.keys(user).forEach((key) => {
		if (!DROP.has(key) && user[key] !== undefined) info[key] = user[key]
	})
	if (info.id !== undefined) info.userId = String(info.id)

	// Roles
	let roles
	if (typeof user.roles === 'string') {
		roles = user.roles
			.split(',')
			.map((r) => r.trim())
			.filter(Boolean)
	} else if (Array.isArray(user.roles)) {
		roles = user.roles.map((r) => (typeof r === 'string' ? r : r?.title || r?.role?.title)).filter(Boolean)
	} else {
		const orgs = user.user_organizations || user.organizations
		if (Array.isArray(orgs)) {
			roles = orgs.flatMap((o) => (o.roles || []).map((r) => r?.role?.title || r?.title)).filter(Boolean)
		}
	}
	if (roles) info.roles = Array.from(new Set(roles))

	const orgs = user.user_organizations || user.organizations
	if (Array.isArray(orgs) && orgs[0]) {
		info.organizationCode = orgs[0].organization_code || orgs[0].code
	}

	// Only these custom profile fields are captured from user-service `meta`
	if (user.meta && typeof user.meta === 'object') {
		let custom = user.custom_entity_text
		if (typeof custom === 'string') {
			try {
				custom = JSON.parse(custom)
			} catch (e) {
				custom = null
			}
		}
		META_KEYS.forEach((key) => {
			let value = user.meta[key]
			if (value === undefined || value === null || value === '') return
			// "other" in meta: the real value is the label kept in custom_entity_text, e.g.
			// {"dob":{"value":"other","label":"1979_10_16"}}
			if (typeof value === 'string' && value.toLowerCase() === 'other') {
				const entry = custom && custom[key]
				const label = entry && typeof entry === 'object' ? entry.label : entry
				if (label === undefined || label === null || label === '') return
				value = String(label)
			}
			info[key] = value
		})
	}

	// email / phone stay encrypted at rest (same format as user-service); decrypted only when a list is returned
	PII_KEYS.forEach((k) => {
		if (info[k]) info[k] = encryptIfPlain(info[k])
	})

	if (typeof info.name === 'string') info.name_lower = info.name.toLowerCase()
	return info
}

/**
 * A stored snapshot as the user object the portal already understands (user-service account/search shape):
 * decrypted email/phone, `meta`, and `user_organizations[].roles[].role` so role badges, status badges
 * and the profile modal keep working.
 */
function toUserDetails(snapshot, userId) {
	const info = decryptProfile(snapshot)
	if (!info || Object.keys(info).length === 0) return null
	const roles = Array.isArray(info.roles) ? info.roles : []
	return {
		...info,
		id: userId !== undefined && userId !== null ? userId : info.id,
		meta: info,
		user_organizations: [
			{
				organization_code: info.organizationCode,
				roles: roles.map((title) => ({ role: { title, label: title } })),
			},
		],
	}
}

module.exports = { buildMetaInformation, decryptIfEncrypted, encryptIfPlain, decryptProfile, toUserDetails }
