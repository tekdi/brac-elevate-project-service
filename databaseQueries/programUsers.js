/**
 * name : programUsers.js
 * author : Ankit Shahu
 * created-date : 07-04-2023
 * Description : program users helper for DB interactions.
 */
module.exports = class programUsers {
	/**
	 * program users details.
	 * @method
	 * @name programUsersDocument
	 * @param {Array} [filterData = "all"] - program users filter query.
	 * @param {Array} [fieldsArray = "all"] - projected fields.
	 * @param {Array} [skipFields = "none"] - field not to include
	 * @returns {Array} program users details.
	 */

	static programUsersDocument(filterData = 'all', fieldsArray = 'all', skipFields = 'none') {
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

				let programJoinedData = await database.models.programUsers.find(queryObject, projection).lean()
				return resolve(programJoinedData)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Create or update program user record
	 * @method
	 * @name createOrUpdate
	 * @param {Object} filterData - filter criteria
	 * @param {Object} updateData - data to update/insert
	 * @param {Object} options - update options (upsert, new, etc)
	 * @returns {Object} program user document
	 */
	static createOrUpdate(filterData, updateData, options = {}) {
		return new Promise(async (resolve, reject) => {
			try {
				const defaultOptions = {
					upsert: true,
					new: true,
					setDefaultsOnInsert: true,
					lean: true,
				}

				const finalOptions = { ...defaultOptions, ...options }

				// Check if we need to handle hierarchy replacement (for existing documents)
				const hierarchyReplacement = updateData._hierarchyReplacement
				delete updateData._hierarchyReplacement

				// Check if we need to push entities (for existing documents)
				const entitiesToPush = updateData._entitiesToPush
				delete updateData._entitiesToPush

				// Check if we need to set metaInformation
				const metaInformationToSet = updateData._metaInformationToSet
				delete updateData._metaInformationToSet

				let result = await database.models.programUsers.findOneAndUpdate(filterData, updateData, finalOptions)

				// If metaInformation needs to be set, merge with existing (API payload must not replace whole object)
				if (metaInformationToSet && result && result._id && Object.keys(metaInformationToSet).length > 0) {
					const existingMeta =
						result.metaInformation &&
						typeof result.metaInformation === 'object' &&
						!Array.isArray(result.metaInformation)
							? result.metaInformation
							: {}
					const mergedMeta = { ...existingMeta, ...metaInformationToSet }
					result = await database.models.programUsers.findOneAndUpdate(
						{ _id: result._id },
						{
							$set: { metaInformation: mergedMeta, updatedAt: new Date() },
						},
						{ new: true, lean: true }
					)
				}

				// If entities need to be pushed and document exists, do push separately
				if (entitiesToPush && result && result._id) {
					// Fetch existing entities to check for duplicates
					const existingDoc = await database.models.programUsers.findById(result._id, { entities: 1 }).lean()
					const existingEntities = existingDoc?.entities || []
					const existingUserIds = new Set(existingEntities.map((e) => e.userId))

					// Separate new entities from updates
					const newEntities = []
					const entitiesToUpdate = []

					entitiesToPush.forEach((entity) => {
						if (existingUserIds.has(entity.userId)) {
							entitiesToUpdate.push(entity)
						} else {
							newEntities.push(entity)
						}
					})

					// Update existing entities
					for (const entity of entitiesToUpdate) {
						await database.models.programUsers.findOneAndUpdate(
							{ _id: result._id, 'entities.userId': entity.userId },
							{
								$set: {
									'entities.$': entity,
									updatedAt: new Date(),
								},
							},
							{ new: true, lean: true }
						)
					}

					// Push only new entities
					if (newEntities.length > 0) {
						result = await database.models.programUsers.findOneAndUpdate(
							{ _id: result._id },
							{
								$push: { entities: { $each: newEntities } },
								$set: { updatedAt: new Date() },
							},
							{ new: true, lean: true }
						)
					}
				}

				// If hierarchy replacement is needed and document exists, do two separate updates
				if (hierarchyReplacement && result && result._id) {
					// First: Remove old entries at matching levels
					const pullCondition = {
						$or: hierarchyReplacement.map((item) => ({ level: item.level })),
					}

					await database.models.programUsers.findOneAndUpdate(
						{ _id: result._id },
						{
							$pull: { hierarchy: pullCondition },
							$set: { updatedAt: new Date() },
						},
						{ new: true, lean: true }
					)

					// Second: Add new hierarchy items
					result = await database.models.programUsers.findOneAndUpdate(
						{ _id: result._id },
						{
							$push: { hierarchy: { $each: hierarchyReplacement } },
							$set: { updatedAt: new Date() },
						},
						{ new: true, lean: true }
					)
				}

				return resolve(result)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Add entity to entities array
	 * @method
	 * @name addEntity
	 * @param {String} docId - document _id
	 * @param {Object} entity - entity object to add
	 * @returns {Object} updated document
	 */
	static addEntity(docId, entity) {
		return new Promise(async (resolve, reject) => {
			try {
				let result = await database.models.programUsers.findByIdAndUpdate(
					docId,
					{
						$push: { entities: entity },
						$set: {
							updatedAt: new Date(),
							'overview.assigned': {
								$cond: [
									{ $eq: ['$overview.assigned', undefined] },
									1,
									{ $add: ['$overview.assigned', 1] },
								],
							},
						},
					},
					{ new: true, lean: true }
				)

				return resolve(result)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Update overview statistics
	 * @method
	 * @name updateOverview
	 * @param {String} docId - document _id
	 * @param {Object} updateOperations - increment/decrement operations
	 * @returns {Object} updated document
	 */
	static updateOverview(docId, updateOperations) {
		return new Promise(async (resolve, reject) => {
			try {
				const updateObj = { $set: { 'overview.lastRecalculated': new Date() } }

				if (updateOperations.$inc) {
					updateObj.$inc = updateOperations.$inc
				}
				if (updateOperations.$set) {
					updateObj.$set = { ...updateObj.$set, ...updateOperations.$set }
				}

				let result = await database.models.programUsers.findByIdAndUpdate(docId, updateObj, {
					new: true,
					lean: true,
				})

				return resolve(result)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Get document with entities and pagination
	 * @method
	 * @name getDocumentWithEntities
	 * @param {String} docId - document _id
	 * @param {Number} skip - skip count for pagination
	 * @param {Number} limit - limit for pagination
	 * @param {String} searchQuery - search text
	 * @returns {Object} document with entities
	 */
	static getDocumentWithEntities(docId, skip = 0, limit = 20, searchQuery = '') {
		return new Promise(async (resolve, reject) => {
			try {
				let result = await database.models.programUsers
					.findById(docId, {
						entities: 1,
						overview: 1,
						userId: 1,
						programId: 1,
					})
					.lean()

				return resolve(result)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Find program user by userId and either programId or programExternalId
	 * @method
	 * @name findByUserAndProgram
	 * @param {String} userId - user ID
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @returns {Object} program user document
	 */
	static findByUserAndProgram(userId, programId, programExternalId, tenantId) {
		return new Promise(async (resolve, reject) => {
			try {
				// Build query: use programId if available, otherwise programExternalId
				const query = { userId, tenantId }
				if (programId) {
					query.programId = programId
				} else if (programExternalId) {
					query.programExternalId = programExternalId
				}

				let result = await database.models.programUsers.findOne(query).lean()

				return resolve(result)
			} catch (error) {
				return reject(error)
			}
		})
	}
	/**
	 * Find program user by userId and either programId or programExternalId
	 * @method
	 * @name findById
	 * @param {String} userId - user ID
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @returns {Object} program user document
	 */
	static findById(docId) {
		return new Promise(async (resolve, reject) => {
			try {
				// Build query: use programId if available, otherwise programExternalId
				const query = { _id: docId }

				let result = await database.models.programUsers.findOne(query).lean()

				return resolve(result)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 *
	 * Update specific fields of an entity within a program user
	 * @method
	 * @name updateEntity
	 * @param {String} userId - program user's userId
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @param {String} entityId - entity's userId to identify which entity to update
	 * @param {Object|Array} entityUpdates - fields to update on the entity (object or array of objects)
	 * @param {String} tenantId - tenant ID
	 * @returns {Object} updated program user document
	 */
	static updateEntity(userId, programId, programExternalId, entityId, entityUpdates, tenantId) {
		return new Promise(async (resolve, reject) => {
			try {
				// Build query: use programId if available, otherwise programExternalId
				const query = { userId: userId.toString(), tenantId: tenantId }
				if (programId) {
					query.programId = programId
				} else if (programExternalId) {
					query.programExternalId = programExternalId
				}

				// Only support regular objects like {status: "ONBOARDED", myList: [{1:1}]}
				// Handle edge case: if array was converted to object with numeric keys (e.g., {0: {...}})
				let updates = entityUpdates

				if (typeof entityUpdates !== 'object' || entityUpdates === null) {
					return reject({
						message: 'entityUpdates must be an object',
						status: 400,
					})
				}

				// Build the $set operations with dot notation for nested fields
				const setOperations = { updatedAt: new Date() }
				Object.keys(updates).forEach((key) => {
					// if key name is having Id as suffix then and values is not mongoObjectId if then add object id to the value
					if ((key.endsWith('Id') || key.endsWith('id')) && updates[key]) {
						updates[key] = UTILS.convertStringToObjectId(updates[key])
					}

					// Only process non-numeric keys (regular object properties)
					if (!/^\d+$/.test(key)) {
						setOperations[`entities.$.${key}`] = updates[key]
					}
				})

				// First, find the document to verify it exists and find which field matches the entity
				const docData = await database.models.programUsers.findOne(query).lean()

				if (!docData) {
					return reject({
						message: 'Program user not found',
						status: 404,
					})
				}

				// Find the entity and determine which field matches
				const entity = docData.entities?.find(
					(e) =>
						e.status !== 'REASSIGNED' &&
						(e.userId == entityId || e.externalId == entityId || e.entityId == entityId)
				)

				if (!entity) {
					return reject({
						message: 'Entity not found in program user',
						status: 404,
					})
				}

				// Determine which field to use for matching (priority: userId > entityId > externalId)
				let matchField = 'entities.userId'
				if (entity.userId == entityId) {
					matchField = 'entities.userId'
				} else if (entity.entityId == entityId) {
					matchField = 'entities.entityId'
				} else if (entity.externalId == entityId) {
					matchField = 'entities.externalId'
				}

				// Build the query with the specific matching field
				// The positional operator requires the array matching condition to be directly in the query
				const updateQuery = { ...query }
				updateQuery.entities = {
					$elemMatch: {
						[matchField.replace('entities.', '')]: entityId.toString(),
						status: { $ne: 'REASSIGNED' },
					},
				}

				// Perform the update
				const result = await database.models.programUsers.findOneAndUpdate(
					updateQuery,
					{
						$set: setOperations,
					},
					{ new: true, lean: true }
				)

				if (!result) {
					return reject({
						message: 'Failed to update entity',
						status: 500,
						details: {
							updateQuery,
							setOperations,
							entityId,
							matchField,
						},
					})
				}

				// Mirror the entity updates onto the entity's own programUsers document
				// (userId = entityId, same programId and tenantId). Merge via dot-notation so
				// existing metaInformation is preserved; status is set at the top level.
				try {
					const entityUserId = entity.userId
					if (entityUserId) {
						const entitySetOps = {}
						Object.keys(updates).forEach((key) => {
							if (!/^\d+$/.test(key)) {
								entitySetOps[`metaInformation.${key}`] = updates[key]
							}
						})
						if (updates.status) {
							entitySetOps.status = updates.status
						}
						if (Object.keys(entitySetOps).length > 0) {
							entitySetOps.updatedAt = new Date()
							await database.models.programUsers.updateOne(
								{
									userId: entityUserId.toString(),
									programId: result.programId,
									tenantId: result.tenantId,
								},
								{ $set: entitySetOps }
							)
						}
					}
				} catch (syncError) {
					console.error('updateEntity - failed to sync entity document:', syncError.message || syncError)
				}

				return resolve(result)
			} catch (error) {
				console.error('updateEntity - Exception caught:', {
					error: error.message || error,
					stack: error.stack,
					userId,
					programId,
					programExternalId,
					entityId,
					entityUpdates: JSON.stringify(entityUpdates),
				})
				return reject(error)
			}
		})
	}

	/**
	 * Users assigned to a manager (coach / supervisor) joined with their userExtension profile snapshot.
	 * Source: the assigned users' OWN programUsers documents (hierarchy[level].id = manager), so search,
	 * meta filters, sorting and pagination all happen in Mongo.
	 * Join with userExtension is INNER when search/meta filters are used (they need the snapshot) and
	 * LEFT otherwise (users without a snapshot yet still show up, with an empty profile).
	 * @method
	 * @name listAssignedWithProfile
	 * @param {Object} params
	 * @param {String} params.tenantId
	 * @param {String} [params.programId]
	 * @param {String} [params.programExternalId]
	 * @param {String} [params.managerId] - id found in the assigned user's hierarchy (omit for every user of the program)
	 * @param {Array} [params.userIds] - restrict to these user ids (numbers are fine, matched as strings)
	 * @param {Boolean} [params.fullDoc] - return the whole programUsers doc (minus entities[]) instead of the list subset
	 * @param {Number|Array<Number>} [params.level] - hierarchy level(s) the manager must sit at (0 = direct manager)
	 * @param {String|Array} [params.status] - comma separated or array
	 * @param {String} [params.search] - matched against name/username (case-insensitive)
	 * @param {Object} [params.meta] - profile filters e.g. { province: id, site: id|[ids] }
	 * @returns {Promise<{data: Array, total: Number}>}
	 */
	static listAssignedWithProfile({
		tenantId,
		programId,
		programExternalId,
		managerId,
		userIds,
		fullDoc = false,
		level,
		status,
		search = '',
		meta = {},
		sortBy = 'name',
		sortOrder = 'asc',
		skip = 0,
		limit = 20,
	}) {
		return new Promise(async (resolve, reject) => {
			try {
				const match = { tenantId }
				if (programId) match.programId = String(programId)
				else if (programExternalId) match.programExternalId = programExternalId
				if (managerId !== undefined && managerId !== null) {
					const elem = { id: String(managerId) }
					if (level !== undefined && level !== null)
						elem.level = Array.isArray(level) ? { $in: level } : level
					match.hierarchy = { $elemMatch: elem }
				}
				if (Array.isArray(userIds) && userIds.length > 0) match.userId = { $in: userIds.map(String) }

				const statusArray =
					typeof status === 'string'
						? status
								.split(',')
								.map((s) => s.trim())
								.filter(Boolean)
						: Array.isArray(status)
						? status
						: []
				if (statusArray.length > 0) match.status = { $in: statusArray }

				const profileMatch = {}
				const escapeRegex = (v) => String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
				if (search && String(search).trim()) {
					const rx = new RegExp(escapeRegex(String(search).trim()), 'i')
					profileMatch.$or = [{ 'profile.name_lower': rx }, { 'profile.username': rx }, { userId: rx }]
				}
				Object.keys(meta || {}).forEach((key) => {
					const value = meta[key]
					if (value === undefined || value === null || value === '') return
					const values = Array.isArray(value) ? value : [value]
					profileMatch[`profile.${key}`] = { $in: values.map(String) }
				})
				const needsProfile = Object.keys(profileMatch).length > 0

				const sortDir = String(sortOrder).toLowerCase() === 'desc' ? -1 : 1
				// fields that belong to the programUsers doc itself; everything else sorts on the profile
				const DOC_SORT_FIELDS = ['status', 'userId', 'createdAt', 'updatedAt']
				const sortField =
					sortBy === 'name' || !sortBy
						? 'profile.name_lower'
						: DOC_SORT_FIELDS.includes(sortBy) || sortBy.includes('.')
						? sortBy
						: `profile.${sortBy}`

				const pipeline = [
					{ $match: match },
					{
						$lookup: {
							from: database.models.userExtension.collection.name,
							let: { uid: '$userId' },
							pipeline: [
								{
									$match: {
										$expr: {
											$and: [{ $eq: ['$userId', '$$uid'] }, { $eq: ['$tenantId', tenantId] }],
										},
									},
								},
								{ $project: { _id: 0, metaInformation: 1 } },
							],
							as: 'profile',
						},
					},
					{ $unwind: { path: '$profile', preserveNullAndEmptyArrays: !needsProfile } },
					{ $addFields: { profile: '$profile.metaInformation' } },
					// name sort key: profile name, else the name kept on the program record; users with neither go last
					{
						$addFields: {
							_sortName: {
								$toLower: {
									$ifNull: ['$profile.name_lower', { $ifNull: ['$metaInformation.name', ''] }],
								},
							},
						},
					},
					{ $addFields: { _sortNameMissing: { $cond: [{ $eq: ['$_sortName', ''] }, 1, 0] } } },
				]
				if (needsProfile) pipeline.push({ $match: profileMatch })
				pipeline.push(
					{
						$sort:
							sortField === 'profile.name_lower'
								? { _sortNameMissing: 1, _sortName: sortDir, _id: 1 }
								: { [sortField]: sortDir, _id: 1 },
					},
					{
						$facet: {
							data: [
								{ $skip: skip },
								{ $limit: limit },
								{
									$project: fullDoc
										? { entities: 0, _sortName: 0, _sortNameMissing: 0 }
										: {
												userId: 1,
												status: 1,
												hierarchy: 1,
												overview: 1,
												metaInformation: 1,
												profile: 1,
										  },
								},
							],
							total: [{ $count: 'count' }],
						},
					}
				)

				const [res] = await database.models.programUsers.aggregate(pipeline)
				return resolve({ data: res?.data || [], total: res?.total?.[0]?.count || 0 })
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Users of a program with NO manager yet, with their userExtension profile.
	 * Source: userExtension (a document exists as soon as the user is created), LEFT-joined to the program's
	 * programUsers document (which only exists once the user is assigned / has assignees). A user is unassigned
	 * when that document is missing or its hierarchy is empty. Roles / search / meta are applied on the profile,
	 * so filtering, sorting and paging all happen in Mongo.
	 * @method
	 * @name listUnassignedWithProfile
	 * @param {Object} params
	 * @param {String} params.tenantId
	 * @param {String} [params.programId]
	 * @param {String} [params.programExternalId]
	 * @param {Array<String>} [params.roles] - role titles of the profile to include; empty = any role
	 * @param {String} [params.search] - matched against name/username (case-insensitive)
	 * @param {Object} [params.meta] - profile filters, each key matched as metaInformation.<key>
	 * @returns {Promise<{data: Array, total: Number}>} rows: { userId, profile, status, hierarchy }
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
					const rx = new RegExp(
						String(search)
							.trim()
							.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
						'i'
					)
					and.push({ $or: [{ 'metaInformation.name_lower': rx }, { 'metaInformation.username': rx }] })
				}
				Object.keys(meta || {}).forEach((key) => {
					const value = meta[key]
					if (value === undefined || value === null || value === '') return
					and.push({
						[`metaInformation.${key}`]: { $in: (Array.isArray(value) ? value : [value]).map(String) },
					})
				})
				if (and.length > 0) match.$and = and

				const programMatch = {}
				if (programId) programMatch.programId = String(programId)
				else if (programExternalId) programMatch.programExternalId = programExternalId

				const pipeline = [
					{ $match: match },
					{
						$lookup: {
							from: database.models.programUsers.collection.name,
							let: { uid: '$userId' },
							pipeline: [
								{ $match: { ...programMatch, tenantId, $expr: { $eq: ['$userId', '$$uid'] } } },
								{ $project: { _id: 0, status: 1, hierarchy: 1 } },
								{ $limit: 1 },
							],
							as: 'mapped',
						},
					},
					{ $addFields: { mapped: { $arrayElemAt: ['$mapped', 0] } } },
					// unassigned: no programUsers doc for the program, or one with an empty hierarchy
					{
						$match: {
							$expr: {
								$or: [
									{ $eq: [{ $type: '$mapped' }, 'missing'] },
									{ $eq: [{ $size: { $ifNull: ['$mapped.hierarchy', []] } }, 0] },
								],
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
							data: [
								{ $skip: skip },
								{ $limit: limit },
								{
									$project: {
										_id: 0,
										userId: 1,
										profile: '$metaInformation',
										status: '$mapped.status',
										hierarchy: { $ifNull: ['$mapped.hierarchy', []] },
									},
								},
							],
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
