// Dependencies

/**
 * userExtension
 * @class
 */

module.exports = class UserExtension {
	/**
	 * userExtensionDocument details.
	 * @method
	 * @name userExtensionDocument
	 * @param {Array} [filterData = "all"] - userExtension filter query.
	 * @param {Array} [fieldsArray = "all"] - projected fields.
	 * @param {Array} [skipFields = "none"] - field not to include
	 * @returns {Array} userExtension details.
	 */

	static userExtensionDocument(filterData = 'all', fieldsArray = 'all', skipFields = 'none') {
		return new Promise(async (resolve, reject) => {
			try {
				let queryObject = filterData != 'all' ? filterData : {}
				let projection = {}
				if (fieldsArray != 'all') {
					fieldsArray.forEach((field) => {
						projection[field] = 1
					})
				}

				if (skipFields !== 'none') {
					skipFields.forEach((field) => {
						projection[field] = 0
					})
				}
				let projectAttributesDocument = await database.models.userExtension.find(queryObject, projection).lean()

				return resolve(projectAttributesDocument)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * find userExtension
	 * @method
	 * @name getAggregate
	 * @param {Array} query - aggregation query.
	 * @returns {Array} List of userExtension.
	 */

	static getAggregate(query = []) {
		return new Promise(async (resolve, reject) => {
			try {
				let projectAttributesDocument = await database.models.userExtension.aggregate(query)

				return resolve(projectAttributesDocument)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * create createUserExtension
	 * @method
	 * @name createUserExtension
	 * @param {Object} data - Attributes data.
	 * @returns {Object} .
	 */
	static createUserExtension(data) {
		return new Promise(async (resolve, reject) => {
			try {
				let projectAttributesDocument = await database.models.userExtension.create(data)
				return resolve(projectAttributesDocument)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * find and update.
	 * @method
	 * @name findAndUpdate
	 * @param {Array} [filterData = "all"] -  filter query.
	 * @param {Array} [setData = {}] - set fields.
	 * @param {Array} [returnData = true/false] - returnData
	 * @returns {Array} userExtension details.
	 */

	static findAndUpdate(filterData = 'all', setData, returnData = { new: false, rawResult: false }) {
		return new Promise(async (resolve, reject) => {
			try {
				let queryObject = filterData != 'all' ? filterData : {}

				let updatedData = await database.models.userExtension
					.findOneAndUpdate(queryObject, setData, returnData)
					.lean()

				return resolve(updatedData)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * find a user extension document.
	 * @method
	 * @name findOneForm
	 * @param {Object} [filterData = "all"] - user extension filter query.
	 * @param {Array} [fieldsArray = "all"] - projected fields.
	 * @param {Array} [skipFields = "none"] - field not to include.
	 * @returns {Object} form details.
	 */
	static findOne(filterData = 'all', fieldsArray = 'all', skipFields = 'none') {
		return new Promise(async (resolve, reject) => {
			try {
				let queryObject = filterData != 'all' ? filterData : {}

				let projection = {}
				if (fieldsArray != 'all') {
					fieldsArray.map((key) => {
						projection[key] = 1
					})
				}
				if (skipFields != 'none') {
					skipFields.map((key) => {
						projection[key] = 0
					})
				}
				const userExtensionData = await database.models.userExtension.findOne(queryObject, projection)
				return resolve(userExtensionData)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Delete userExtension documents based on the provided MongoDB filter.
	 *
	 * @param {Object} filter - MongoDB query filter to match documents for deletion.
	 * @returns {Promise<Object>} - MongoDB deleteMany result containing deleted count.
	 */
	static delete(filter) {
		return new Promise(async (resolve, reject) => {
			try {
				let deleteDocuments = await database.models.userExtension.deleteMany(filter)

				return resolve(deleteDocuments)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Remove entries from `programRoleMapping` array where programId matches the given ID,
	 * across all userExtension documents.
	 *
	 * @param {String} programId - The programId to be removed from programRoleMapping array.
	 * @returns {Promise<Object>} - MongoDB update result object.
	 */
	static pullProgramIdFromProgramRoleMapping(programId, tenantId) {
		return new Promise(async (resolve, reject) => {
			try {
				const result = await database.models.userExtension.updateMany(
					{
						programRoleMapping: {
							$elemMatch: {
								programId: programId,
							},
						},
						tenantId: tenantId,
					},
					{ $pull: { programRoleMapping: { programId: programId } } }
				)

				return resolve(result)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Users (from the profile snapshot) NOT yet assigned in a program: LEFT anti-join userExtension -> programUsers.
	 * A user is "unassigned" when there is no programUsers document for the program, or - when roles are given
	 * (coach / participant lists) - the document exists but its hierarchy is empty (e.g. a coach that has
	 * participants but no supervisor yet).
	 * @method
	 * @name listUnassignedWithProfile
	 * @param {Object} params
	 * @param {String} params.tenantId
	 * @param {String} [params.programId]
	 * @param {String} [params.programExternalId]
	 * @param {Array<String>} [params.roles] - role titles to include; empty = any role
	 * @param {String} [params.search]
	 * @param {Object} [params.meta] - profile filters; `province` / `site` also match a staff member's work_* arrays
	 * @returns {Promise<{data: Array, total: Number}>}
	 */
	static listUnassignedWithProfile({
		tenantId,
		programId,
		programExternalId,
		roles = [],
		search = '',
		meta = {},
		sortOrder = 'asc',
		skip = 0,
		limit = 20,
	}) {
		return new Promise(async (resolve, reject) => {
			try {
				const match = { tenantId, 'metaInformation.status': { $ne: 'INACTIVE' } }
				if (roles.length > 0) match['metaInformation.roles'] = { $in: roles }
				const and = []
				if (search && String(search).trim()) {
					const escaped = String(search)
						.trim()
						.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
					const rx = new RegExp(escaped, 'i')
					and.push({ $or: [{ 'metaInformation.name_lower': rx }, { 'metaInformation.username': rx }] })
				}
				Object.keys(meta || {}).forEach((key) => {
					const value = meta[key]
					if (value === undefined || value === null || value === '') return
					const values = (Array.isArray(value) ? value : [value]).map(String)
					const clauses = [{ [`metaInformation.${key}`]: { $in: values } }]
					if (key === 'province' || key === 'site') {
						clauses.push({ [`metaInformation.work_${key}s`]: { $in: values } })
					}
					and.push({ $or: clauses })
				})
				if (and.length > 0) match.$and = and

				const programMatch = {}
				if (programId) programMatch.programId = String(programId)
				else if (programExternalId) programMatch.programExternalId = programExternalId

				const assignedCondition =
					roles.length > 0 ? { $gt: [{ $size: { $ifNull: ['$mapped.hierarchy', []] } }, 0] } : true
				const pipeline = [
					{ $match: match },
					{
						$lookup: {
							from: database.models.programUsers.collection.name,
							let: { uid: '$userId' },
							pipeline: [
								{
									$match: {
										...programMatch,
										tenantId,
										$expr: { $eq: ['$userId', '$$uid'] },
									},
								},
								{ $project: { _id: 0, hierarchy: 1 } },
								{ $limit: 1 },
							],
							as: 'mapped',
						},
					},
					{ $addFields: { mapped: { $arrayElemAt: ['$mapped', 0] } } },
					// keep when there is no programUsers doc, or (role lists) the doc has no manager yet
					{
						$match: {
							$expr: {
								$or: [{ $eq: [{ $type: '$mapped' }, 'missing'] }, { $not: [assignedCondition] }],
							},
						},
					},
					{
						$sort: {
							'metaInformation.name_lower': String(sortOrder).toLowerCase() === 'desc' ? -1 : 1,
							_id: 1,
						},
					},
					{
						$facet: {
							data: [{ $skip: skip }, { $limit: limit }, { $project: { userId: 1, metaInformation: 1 } }],
							total: [{ $count: 'count' }],
						},
					},
				]
				const [res] = await database.models.userExtension.aggregate(pipeline)
				return resolve({ data: res?.data || [], total: res?.total?.[0]?.count || 0 })
			} catch (error) {
				return reject(error)
			}
		})
	}
}
