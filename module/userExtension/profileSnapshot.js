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
const META_KEYS = ['dob', 'national_id', 'gender', 'province', 'site', 'work_provinces', 'work_sites']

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

	if (typeof info.name === 'string') info.name_lower = info.name.toLowerCase()
	return info
}

/**
 * A stored snapshot as the user object the portal already understands (user-service account/search shape):
 * `meta`, and `user_organizations[].roles[].role` so role badges, status badges
 * and the profile modal keep working.
 */
function toUserDetails(snapshot, userId) {
	const info = snapshot
	if (!info || Object.keys(info).length === 0) return null
	const roles = Array.isArray(info.roles) ? info.roles : []
	return {
		...info,
		id: userId !== undefined && userId !== null ? userId : info.id,
	}
}

module.exports = { buildMetaInformation, toUserDetails }
