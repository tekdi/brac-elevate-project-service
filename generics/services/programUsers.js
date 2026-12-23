/**
 * name : programUsers.js
 * description : Program Users service
 * created-date : 19-Jan-2026
 */

const { result } = require('lodash')
const changeRequests = require('../../models/changeRequests')

const programUsersQueries = require(DB_QUERY_BASE_PATH + '/programUsers')
const { labelUserDetails } = require(GENERICS_FILES_PATH + '/services/entityLabels')
const { toUserDetails } = require(MODULES_BASE_PATH + '/userExtension/profileSnapshot')
const userExtensionQueries = require(DB_QUERY_BASE_PATH + '/userExtension')
const userService = require(GENERICS_FILES_PATH + '/services/users')
const changeRequestsService = require(GENERICS_FILES_PATH + '/services/changeRequests')

// PROGRAM_USERS_LIST_SOURCE=extension (any letter case) reads lists from userExtension/programUsers instead of accountSearch
const useExtensionListSource = () =>
	String(process.env.PROGRAM_USERS_LIST_SOURCE || '')
		.trim()
		.toLowerCase() === 'extension'

module.exports = class ProgramUsersService {
	/**
	 * Create or update program user - handles all operations in a single update
	 * @method
	 * @name createOrUpdate
	 * @param {Object} data - request data with all parameters
	 * @returns {Object} result with status and data
	 */
	static async createOrUpdate(data) {
		try {
			const {
				tenantId,
				orgId,
				userId,
				programId,
				programExternalId,
				hierarchy = [],
				entities = [],
				status,
				metaInformation = {},
			} = data

			// Build filter based on available identifiers
			let filterData = {}
			if (userId) {
				filterData.userId = userId
			}
			if (programId) {
				filterData.programId = programId
			} else if (programExternalId) {
				filterData.programExternalId = programExternalId
			}

			// Build update data with all provided parameters
			const updateData = {
				$set: {
					updatedAt: new Date(),
					tenantId,
					orgId,
				},
				$setOnInsert: {
					createdAt: new Date(),
					overview: {},
				},
			}

			// Set base fields if provided
			if (userId) {
				updateData.$set.userId = userId
			}
			if (status) {
				updateData.$set.status = status
			}
			if (programId) {
				updateData.$set.programId = programId
			}
			if (programExternalId) {
				updateData.$set.programExternalId = programExternalId
			}

			// Handle hierarchy: replace if same level exists, else add
			if (hierarchy && hierarchy.length > 0) {
				// For new documents: just set the hierarchy
				updateData.$setOnInsert.hierarchy = hierarchy

				// For existing documents: remove old levels and push new ones
				// Split into two operations if document exists
				if (hierarchy.length > 0) {
					// Store hierarchy for special handling
					updateData._hierarchyReplacement = hierarchy
				}
			} else {
				updateData.$setOnInsert.hierarchy = []
			}

			// Handle entities: set on insert, push on update
			if (entities && entities.length > 0) {
				updateData.$setOnInsert.entities = entities
				// Store entities for special handling in query layer
				updateData._entitiesToPush = entities
			} else {
				updateData.$setOnInsert.entities = []
			}

			// Handle metaInformation: store for query layer to handle separately
			// This includes both user-provided keys and entityDetails to avoid MongoDB conflicts
			const metaInformationToSet = { ...metaInformation }
			updateData._metaInformationToSet = metaInformationToSet

			const result = await programUsersQueries.createOrUpdate(filterData, updateData, {
				upsert: true,
				new: true,
				lean: true,
			})

			// Update overview asynchronously (non-blocking)
			if (result && result._id) {
				setImmediate(async () => {
					this._updateOverviewAsync(result._id)
				})
			}

			delete result.overview // Remove overview from result
			return {
				status: result.createdAt === result.updatedAt ? 201 : 200,
				message: 'Program user created or updated successfully',
				result,
			}
		} catch (error) {
			throw error
		}
	}

	/**
	 * Pending change requests for the given entities, grouped by entityId.
	 * Best-effort: a lookup failure returns an empty map instead of blocking the caller.
	 * @param {Array<String>} entityIds - entityId values (as stored on changeRequests.entityId)
	 * @param {String} tenantId
	 * @param {String} programId - optional
	 * @param {String} programExternalId - optional (used when programId is absent)
	 * @returns {Promise<Map<String, Array>>}
	 */
	static async _pendingChangeRequestsByEntityId(entityIds, tenantId, programId, programExternalId) {
		const pendingByEntityId = new Map()
		try {
			const filters = { status: 'PENDING', tenantId }
			if (programId) {
				filters.programId = programId
			} else if (programExternalId) {
				filters.programExternalId = programExternalId
			}
			const pending = await changeRequestsService.findByEntityIds(entityIds.filter(Boolean), filters)
			for (const cr of pending) {
				const existing = pendingByEntityId.get(cr.entityId) || []
				existing.push(cr)
				pendingByEntityId.set(cr.entityId, existing)
			}
		} catch (error) {
			console.error('[Pending ChangeRequest Lookup Error]', error.message || error)
		}
		return pendingByEntityId
	}

	/**
	 * Details of ONE entity (participant / coach) of a program: its programUsers record joined with the
	 * userExtension profile. Access: admin, the entity itself, or a user in the entity's hierarchy (level 0 or 1).
	 * @method
	 * @name entityDetails
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @param {String} entityId - userId of the entity
	 * @param {Object} userDetails - logged-in user details
	 * @returns {Object} { status, message, result } - result = { name, userId, entityId, status, hierarchy, overview, userDetails, pendingChangeRequest, ...programUsers.metaInformation }
	 */
	static async entityDetails(programId, programExternalId, entityId, userDetails) {
		const tenantId = userDetails.userInformation.tenantId
		const userId = String(userDetails.userInformation.userId)
		const entityDocData = await this.findByUserAndProgram(entityId, programId, programExternalId, tenantId)
		if (!entityDocData) {
			return { status: 404, message: 'Program user not found for given entity id', data: [] }
		}

		const isAdmin = (userDetails.userInformation.roles || []).includes('admin')
		const hierarchy = entityDocData.hierarchy || []
		const isManager = hierarchy.some((h) => h.level <= 1 && String(h.id) === userId)
		if (!isAdmin && userId !== String(entityId) && !isManager) {
			return { status: 403, message: 'You are not authorized to access this entity' }
		}

		const ext = await userExtensionQueries.findOne({ userId: String(entityId), tenantId }, ['metaInformation'])
		const userProfile = toUserDetails(ext && ext.metaInformation, entityId) || { id: entityId }
		await labelUserDetails(tenantId, [userProfile])
		const profileEntityId = userProfile.entityId || (entityDocData.metaInformation || {}).entityId
		const pendingByEntityId = await this._pendingChangeRequestsByEntityId(
			[profileEntityId],
			tenantId,
			programId,
			programExternalId
		)
		const details = {
			...(entityDocData.metaInformation || {}), // programUsers.metaInformation (keys below take precedence)
			name: userProfile.name || (entityDocData.metaInformation || {}).name, // userExtension, else program record
			userId: String(entityId), // userExtension.userId (same key the programUsers document is joined on)
			entityId: userProfile.entityId || (entityDocData.metaInformation || {}).entityId, // userExtension, else program record
			status: entityDocData.status, // programUsers.status
			hierarchy,
			overview: entityDocData.overview || {}, // programUsers.overview (e.g. counts by status)
			userDetails: userProfile, // userExtension.metaInformation (decrypted, labelled)
			pendingChangeRequest: pendingByEntityId.get(profileEntityId) || [], // PENDING changeRequests for this entity
		}
		return { status: 200, message: 'Entity details retrieved successfully', result: details }
	}

	/**
	 * Get program user entities with pagination
	 * @method
	 * @name getEntitiesWithPagination
	 * @param {String} userId - user ID
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @param {Number} page - page number
	 * @param {Number} limit - items per page
	 * @param {String} status - status filter
	 * @param {String} searchQuery - search text
	 * @param {String} entityId - specific entity ID to fetch (optional)
	 * @param {Object} userDetails - user details
	 * @param {Object} meta - meta information for filtering
	 * @param {String} sortBy - field to sort by
	 * @param {String} sortOrder - sort order (asc/desc)
	 * @param {Array<Number>} levels - hierarchy levels the manager must sit at (default [0, 1])
	 * @returns {Object} entities with pagination info
	 */
	static async getEntitiesWithPagination(
		userId,
		programId,
		programExternalId,
		page = 1,
		limit = 20,
		status,
		searchQuery = '',
		userDetails,
		meta = {},
		sortBy = 'name',
		sortOrder = 'asc',
		levels = [0, 1]
	) {
		try {
			const skip = (page - 1) * limit
			// Find document by userId and either programId or programExternalId
			const docData = await this.findByUserAndProgram(
				userId,
				programId,
				programExternalId,
				userDetails.userInformation.tenantId
			)

			// a manager with no programUsers document has nobody assigned yet: empty list, not an error
			if (!docData) {
				const empty = { data: [], overview: {} }
				return {
					status: 200,
					message: 'Entities retrieved successfully',
					data: empty,
					result: empty,
					count: 0,
					total: 0,
				}
			}

			let paginatedEntities
			let totalCount
			let usersById = new Map()

			// Participants' own programUsers docs (hierarchy level 0 = this coach) joined with the
			// userExtension profile snapshot: filter, search, sort and paginate in one Mongo query.
			const page_ = await programUsersQueries.listAssignedWithProfile({
				tenantId: userDetails.userInformation.tenantId,
				programId,
				programExternalId,
				managerId: userId,
				level: levels, // hierarchy level(s) the manager sits at: 0 = direct reports, 1 = their reports
				status,
				search: searchQuery,
				meta,
				sortBy,
				sortOrder,
				skip,
				limit,
			})
			totalCount = page_.total
			paginatedEntities = page_.data.map((row) => {
				const { metaInformation: rowMeta = {}, profile = {} } = row
				usersById.set(String(row.userId), toUserDetails(profile, row.userId))
				return {
					...rowMeta, // programUsers.metaInformation (keys below take precedence)
					name: profile.name || rowMeta.name, // userExtension, else program record
					userId: row.userId, // userExtension.userId
					entityId: profile.entityId || rowMeta.entityId, // userExtension, else program record
					status: row.status, // programUsers.status
					hierarchy: row.hierarchy || [],
					overview: row.overview || {}, // programUsers.overview (e.g. counts by status)
				}
			})
			await labelUserDetails(userDetails.userInformation.tenantId, [...usersById.values()].filter(Boolean))

			// const entityHierarchy = {
			// 	0: userId,
			// 	1: docData.hierarchy?.[0]?.id,
			// }

			// Get list of pending Requests for the participants
			const entityIds = paginatedEntities.map((entity) => entity.entityId).filter(Boolean)

			const pendingByEntityId = await this._pendingChangeRequestsByEntityId(
				entityIds,
				userDetails.userInformation.tenantId,
				programId,
				programExternalId
			)

			// Map accountSearch data with entity data from docData and filter by searchQuery
			const filteredData = paginatedEntities.map((entity) => {
				const userData = usersById.get(String(entity.userId))
				return {
					...entity,
					userDetails: userData || null,
					pendingChangeRequest: pendingByEntityId.get(entity.entityId) || [],
				}
			})

			const ret = {
				data: filteredData,
				overview: docData.overview || {},
			}

			return {
				status: 200,
				message: 'Entities retrieved successfully',
				data: ret,
				result: ret,
				count: filteredData.length,
				total: totalCount,
			}
		} catch (error) {
			throw error
		}
	}

	/**
	 * Get program users by program and userIds (with status, paging, sorting)
	 * @method
	 * @name searhProgramUsers
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @param {Array} userIds - array of user IDs
	 * @param {Number} page - page number
	 * @param {Number} limit - items per page
	 * @param {String|Array} status - status filter
	 * @param {String} searchQuery - search text
	 * @param {Object} userDetails - user details
	 * @param {Object} meta - meta information for filtering
	 * @param {String} sortBy - field to sort by
	 * @param {String} sortOrder - sort order (asc/desc)
	 * @returns {Object} entities with pagination info
	 */
	static async searhProgramUsers(
		programId,
		programExternalId,
		userIds = [],
		page = 1,
		limit = 20,
		status,
		searchQuery = '',
		userDetails,
		meta = {},
		sortBy = 'name',
		sortOrder = 'asc'
	) {
		try {
			if (!programId && !programExternalId) {
				return {
					status: 400,
					message: 'Either programId or programExternalId is required',
					data: { data: [], count: 0, total: 0 },
					result: { data: [], count: 0, total: 0 },
				}
			}

			if (useExtensionListSource()) {
				// Program users joined with the userExtension profile snapshot: search (name/username/id),
				// profile filters, sorting and paging all happen in Mongo.
				const page_ = await programUsersQueries.listAssignedWithProfile({
					tenantId: userDetails.userInformation.tenantId,
					programId,
					programExternalId,
					userIds,
					fullDoc: true,
					status,
					search: searchQuery,
					meta,
					sortBy,
					sortOrder,
					skip: (page - 1) * limit,
					limit,
				})
				const rows = page_.data.map(({ profile, ...doc }) => {
					const details = toUserDetails(profile, doc.userId)
					return details ? { ...doc, userDetails: details } : doc
				})
				await labelUserDetails(
					userDetails.userInformation.tenantId,
					rows.map((r) => r.userDetails)
				)
				return {
					status: 200,
					message: 'Program users fetched successfully',
					data: { data: rows, count: rows.length, total: page_.total },
					result: { data: rows, count: rows.length, total: page_.total },
					count: rows.length,
				}
			}

			const skip = (page - 1) * limit
			const filterQuery = {}

			if (programId) {
				filterQuery.programId = programId
			} else if (programExternalId) {
				filterQuery.programExternalId = programExternalId
			}

			if (Array.isArray(userIds) && userIds.length > 0) {
				filterQuery.userId = { $in: userIds }
			}

			if (status) {
				const statusArray =
					typeof status === 'string'
						? status
								.split(',')
								.map((s) => s.trim())
								.filter((s) => s.length > 0)
						: Array.isArray(status)
						? status
						: [status]

				if (statusArray.length > 0) {
					filterQuery.status = { $in: statusArray }
				}
			}

			let programUsers = await programUsersQueries.programUsersDocument(filterQuery, 'all', 'none')

			if (searchQuery && searchQuery.trim() !== '') {
				const q = searchQuery.trim().toLowerCase()
				programUsers = programUsers.filter((doc) => {
					return (
						(doc.userId && doc.userId.toLowerCase().includes(q)) ||
						(doc.programId && doc.programId.toLowerCase().includes(q)) ||
						(doc.programExternalId && doc.programExternalId.toLowerCase().includes(q))
					)
				})
			}

			if (sortBy) {
				programUsers = programUsers.sort((a, b) => {
					const aVal = (a[sortBy] || '').toString().toLowerCase()
					const bVal = (b[sortBy] || '').toString().toLowerCase()
					if (aVal < bVal) return sortOrder.toLowerCase() === 'desc' ? 1 : -1
					if (aVal > bVal) return sortOrder.toLowerCase() === 'desc' ? -1 : 1
					return 0
				})
			}

			const totalCount = programUsers.length
			const pagedData = programUsers.slice(skip, skip + limit)

			return {
				status: 200,
				message: 'Program users fetched successfully',
				data: { data: pagedData, count: pagedData.length, total: totalCount },
				result: { data: pagedData, count: pagedData.length, total: totalCount },
				count: pagedData.length,
			}
		} catch (error) {
			throw error
		}
	}

	static async getMyEntities(loggedInUserId, programId, tenantId) {
		try {
			// Step 1: Find all programUsers for this program where user has hierarchy level 0 or 1
			const filterQuery = {
				tenantId: tenantId,
				programId: programId,
			}
			filterQuery['hierarchy.id'] = { $eq: loggedInUserId }
			filterQuery['hierarchy.level'] = { $in: [0, 1] }

			const allProgramUsers = await programUsersQueries.programUsersDocument(filterQuery, 'all', 'none')
			return allProgramUsers
		} catch (error) {
			throw error
		}
	}
	/**
	 * Get users NOT mapped to a program
	 * @method
	 * @name getUnmappedUsers
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @param {Array} candidateUserIds - array of user IDs to check
	 * @param {Number} page - page number
	 * @param {Number} limit - items per page
	 * @param {String} searchQuery - search text
	 * @param {Object} userDetails - user details
	 * @param {Object} meta - meta information for filtering
	 * @param {String} sortBy - field to sort by
	 * @param {String} sortOrder - sort order (asc/desc)
	 * @returns {Object} unmapped users with pagination info
	 */
	static async getUnmappedUsers(
		programId,
		programExternalId,
		page = 1,
		limit = 20,
		search = '',
		type = 'all',
		userDetails,
		meta = {},
		sortBy = 'name',
		sortOrder = 'asc'
	) {
		try {
			if (useExtensionListSource()) {
				// userExtension (profile snapshot) LEFT anti-join programUsers: no HTTP call, filters/sort/paging in Mongo
				const roles = type && type.toLowerCase() !== 'all' ? type.toLowerCase().split(',') : []
				const page_ = await userExtensionQueries.listUnassignedWithProfile({
					tenantId: userDetails.userInformation.tenantId,
					programId,
					programExternalId,
					roles,
					search,
					meta,
					sortOrder,
					skip: (page - 1) * limit,
					limit,
				})
				const users = page_.data.map(
					(row) => toUserDetails(row.metaInformation, row.userId) || { id: row.userId }
				)
				await labelUserDetails(userDetails.userInformation.tenantId, users)
				return {
					success: true,
					status: 200,
					message: 'Unmapped users retrieved successfully',
					result: { data: users, count: page_.total, total: page_.total },
				}
			}

			// Step 1: Find all programUsers for this program
			const filterQuery = {}
			if (programId) {
				filterQuery.programId = programId
			} else if (programExternalId) {
				filterQuery.programExternalId = programExternalId
			}

			const allProgramUsers = await programUsersQueries.programUsersDocument(filterQuery, 'all', 'none')

			// Step 2: Extract all mapped user IDs (both managers and entities)
			const mappedUserIds = []

			allProgramUsers.forEach((doc) => {
				// Add the userId (manager/user)
				if (doc.userId) {
					mappedUserIds.push(doc.userId)
				}
				// // Add all entity userIds
				// if (doc.entities && Array.isArray(doc.entities)) {
				// 	doc.entities.forEach(entity => {
				// 		if (entity.userId) {
				// 			mappedUserIds.add(parseInt(entity.userId))
				// 		}
				// 	})
				// }
			})

			// Step 4: Fetch user details from user service
			const { success, data } =
				(await userService.accountSearch(
					[],
					userDetails.userInformation.tenantId,
					type,
					mappedUserIds,
					search,
					page,
					limit,
					meta,
					sortBy,
					sortOrder
				)) || {}

			if (!success || !data || data.count === 0) {
				return {
					success: true,
					status: 200,
					message: 'No valid users found',
					data: { data: [], count: 0 },
					result: { data: [], count: 0 },
				}
			}

			return {
				success: true,
				status: 200,
				message: 'Unmapped users retrieved successfully',
				result: data,
			}
		} catch (error) {
			throw error
		}
	}
	/**
	 * Users of a program who still have no manager above them, for the given role titles
	 * (e.g. ['org_admin'] = coaches not yet mapped to a supervisor, ['user'] = participants not yet assigned to a coach).
	 * "Unassigned" = no programUsers doc for the program, or a doc whose hierarchy is empty
	 * (assignUsers writes the manager into the assignee's hierarchy). Always read from userExtension.
	 * @method
	 * @name getUnassignedUsers
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @param {Object} userDetails - logged-in user details
	 * @param {Array<String>} type - role titles to list
	 * @param {Object} filters - profile filters (province, site, ...)
	 * @returns {Object} unassigned users with pagination info
	 */
	static async getUnassignedUsers(
		programId,
		programExternalId,
		userDetails,
		type = [],
		page = 1,
		limit = 20,
		search = '',
		filters = {},
		sortOrder = 'asc'
	) {
		const tenantId = userDetails.userInformation.tenantId
		const page_ = await programUsersQueries.listUnassignedWithProfile({
			tenantId,
			programId,
			programExternalId,
			roles: type,
			search,
			meta: filters,
			sortOrder,
			skip: (page - 1) * limit,
			limit,
		})
		// one entry per user: profile details + the program record's status / hierarchy
		const users = page_.data.map((row) => ({
			...(toUserDetails(row.profile, row.userId) || { id: row.userId }),
			status: row.status,
			hierarchy: row.hierarchy || [],
		}))
		await labelUserDetails(tenantId, users)
		return {
			success: true,
			status: 200,
			message: 'Unassigned users retrieved successfully',
			result: { data: users, count: page_.total, total: page_.total },
		}
	}

	/**
	 * Find program user by userId and either programId or programExternalId
	 * @method
	 * @name findByUserAndProgram
	 * @param {String} userId - user ID
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @param {String} tenantId - tenant ID
	 * @returns {Object} program user document
	 */
	static async findByUserAndProgram(userId, programId, programExternalId, tenantId) {
		try {
			const result = await programUsersQueries.findByUserAndProgram(
				userId,
				programId,
				programExternalId,
				tenantId
			)
			return result
		} catch (error) {
			throw error
		}
	}

	/**
	 * Update specific fields of an entity within a program user
	 * @method
	 * @name updateEntity
	 * @param {String} userId - program user's userId
	 * @param {String} programId - program ID (optional)
	 * @param {String} programExternalId - program external ID (optional)
	 * @param {String} entityId - entity's userId to identify which entity to update
	 * @param {Object} entityUpdates - fields to update on the entity
	 * @param {String} tenantId - tenant ID
	 * @returns {Object} updated program user document
	 */
	static async updateEntity(userId, programId, programExternalId, entityId, entityUpdates, tenantId) {
		try {
			const result = await programUsersQueries.updateEntity(
				userId,
				programId,
				programExternalId,
				entityId,
				entityUpdates,
				tenantId
			)

			// Update overview asynchronously (non-blocking)
			if (result && result._id) {
				setImmediate(async () => {
					this._updateOverviewAsync(result._id)
				})
			}

			return result
		} catch (error) {
			throw error
		}
	}

	/**
	 * Update overview
	 * @method
	 * @name _updateOverviewAsync
	 * @param {Object} programUsersId - Id of userProgram
	 * @returns {Object} result with status and data
	 */
	static async _updateOverviewAsync(programUsersId) {
		// Placeholder for asynchronous overview update logic
		// This could involve recalculating summary statistics or other data
		console.log(`[ProgramUsers] Updating overview for programUsersId: ${programUsersId}`)

		try {
			// Fetch program user document
			const docData = await programUsersQueries.findById(programUsersId)
			if (!docData) {
				console.error('Program user document not found for overview update:', programUsersId)
				return
			}

			const entities = docData.entities || []
			// Count entities by status
			const statusCounts = {
				notonboarded: 0,
				onboarded: 0,
				inprogress: 0,
				completed: 0,
				graduated: 0,
				droppedout: 0,
				not_eligible: 0,
				reassigned: 0,
				total: entities.filter((entity) => entity.status !== 'REASSIGNED').length,
			}

			entities.forEach((entity) => {
				switch (entity.status) {
					case 'ONBOARDED':
						statusCounts.onboarded++
						break
					case 'NOT_ONBOARDED':
						statusCounts.notonboarded++
						break
					case 'IN_PROGRESS':
						statusCounts.inprogress++
						break
					case 'COMPLETED':
						statusCounts.completed++
						break
					case 'GRADUATED':
						statusCounts.graduated++
						break
					case 'DROPPED_OUT':
						statusCounts.droppedout++
						break
					case 'NOT_ELIGIBLE':
						statusCounts.not_eligible++
						break
					case 'REASSIGNED':
						statusCounts.reassigned++
						break
				}
			})

			// Update overview with status counts
			const result = await programUsersQueries
				.updateOverview(programUsersId, {
					$set: {
						'overview.assigned': statusCounts.total,
						'overview.notonboarded': statusCounts.notonboarded,
						'overview.onboarded': statusCounts.onboarded,
						'overview.inprogress': statusCounts.inprogress,
						'overview.completed': statusCounts.completed,
						'overview.graduated': statusCounts.graduated,
						'overview.droppedout': statusCounts.droppedout,
						'overview.not_eligible': statusCounts.not_eligible,
						'overview.reassigned': statusCounts.reassigned,
						'overview.lastModified': new Date(),
					},
				})
				.catch((err) => console.error('Overview update error:', err))
		} catch (err) {
			console.error('Error calculating entity counts:', err)
		}
	}
}
