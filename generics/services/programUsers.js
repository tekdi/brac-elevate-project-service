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
		entityId,
		userDetails,
		meta = {},
		sortBy = 'name',
		sortOrder = 'asc'
	) {
		try {
			const skip = (page - 1) * limit
			let immediateCoachId
			if (entityId) {
				let checkEntityHierarchy = true
				if (userDetails.userInformation.roles.includes('admin') || userId == entityId) {
					checkEntityHierarchy = false
				}

				const entityDocData = await this.findByUserAndProgram(
					entityId,
					programId,
					programExternalId,
					userDetails.userInformation.tenantId
				)

				if (!entityDocData) {
					return {
						status: 404,
						message: 'Program user not found for given entity id',
						data: [],
					}
				}

				if (
					checkEntityHierarchy &&
					userId != entityDocData.hierarchy[0].id &&
					userId != entityDocData.hierarchy[1].id
				) {
					return {
						status: 403,
						message: 'You are not authorized to access this entity',
					}
				}

				immediateCoachId = String(entityDocData.hierarchy[0].id)
			} else {
				immediateCoachId = userId
			}
			// Find document by userId and either programId or programExternalId
			const docData = await this.findByUserAndProgram(
				immediateCoachId,
				programId,
				programExternalId,
				userDetails.userInformation.tenantId
			)

			if (!docData) {
				return {
					status: 404,
					message: 'Program user not found',
					data: [],
				}
			}

			let paginatedEntities
			let totalCount
			let usersById = new Map()

			if (useExtensionListSource() && !entityId) {
				// Participants' own programUsers docs (hierarchy level 0 = this coach) joined with the
				// userExtension profile snapshot: filter, search, sort and paginate in one Mongo query.
				const page_ = await programUsersQueries.listAssignedWithProfile({
					tenantId: userDetails.userInformation.tenantId,
					programId,
					programExternalId,
					managerId: immediateCoachId,
					level: 0,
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
						...rowMeta,
						userId: row.userId,
						name: rowMeta.name || info.name,
						entityId: rowMeta.entityId || info.entityId,
						status: row.status,
					}
				})
				await labelUserDetails(userDetails.userInformation.tenantId, [...usersById.values()])
			} else {
				// Get entities from the found document
				let filteredEntities = docData.entities || []

				// Filter by specific entityId if provided
				if (entityId) {
					filteredEntities = filteredEntities.filter(
						(entity) => entity.userId === entityId || entity.entityId === entityId
					)
					if (filteredEntities.length === 0) {
						return {
							status: 200,
							message: 'Entity not found',
							data: { data: [], overview: docData.overview || {} },
							result: { data: [], overview: docData.overview || {} },
						}
					}
				}

				// Reassigned entries are history on the former LC: hide them unless a status filter asks for them
				if (
					!(
						typeof status === 'string' &&
						status
							.split(',')
							.map((x) => x.trim())
							.includes('REASSIGNED')
					)
				) {
					filteredEntities = filteredEntities.filter((entity) => entity.status !== 'REASSIGNED')
				}

				// Filter by status if provided (supports comma-separated values)
				if (status) {
					// Parse comma-separated status values into an array
					const statusArray =
						typeof status === 'string'
							? status
									.split(',')
									.map((s) => s.trim())
									.filter((s) => s.length > 0)
							: [status]

					filteredEntities = filteredEntities.filter((entity) => statusArray.includes(entity.status))
				}

				// Filter by search query if provided
				if (searchQuery) {
					const lowerSearch = searchQuery.toLowerCase()
					filteredEntities = filteredEntities.filter((entity) => {
						// Assuming entity has a 'name' field to search against
						return entity.name && entity.name.toLowerCase().includes(lowerSearch)
					})
				}

				// Apply pagination
				totalCount = filteredEntities.length
				paginatedEntities = filteredEntities.slice(skip, skip + limit)

				const userIds = paginatedEntities.map((entity) => entity.userId).filter(Boolean)
				// Fetch user details from user service
				// Use page=1 and limit=userIds.length because entities are already paginated above;
				// passing the original page/limit would cause the user service to paginate again and
				// skip results (e.g. page=2 with 5 IDs would skip all 5 and return nothing).
				const { success, data } =
					(await userService.accountSearch(
						userIds,
						userDetails.userInformation.tenantId,
						'all',
						[],
						searchQuery,
						1,
						Math.max(userIds.length, 1),
						meta,
						sortBy,
						sortOrder
					)) || {}

				// Throw error if no valid users returned from service
				if (!success || !data || data.count === 0) {
					return {
						success: true,
						status: 200,
						message: 'No valid users found for the provided entity user IDs.',
						data: { data: [], overview: docData.overview || {} },
						result: { data: [], overview: docData.overview || {} },
					}
				}
				data.data.forEach((user) => usersById.set(String(user.id), user))
			}

			const entityHierarchy = {
				0: immediateCoachId,
				1: docData.hierarchy?.[0]?.id,
			}

			// Get list of pending Requests for the participants
			const entityIds = paginatedEntities.map((entity) => entity.entityId).filter(Boolean)

			let pendingByEntityId = new Map()
			try {
				const changeRequestFilters = {
					status: 'PENDING',
					tenantId: userDetails.userInformation.tenantId,
				}
				if (programId) {
					changeRequestFilters.programId = programId
				} else if (programExternalId) {
					changeRequestFilters.programExternalId = programExternalId
				}

				const changesPendingForApproval = await changeRequestsService.findByEntityIds(
					entityIds,
					changeRequestFilters
				)
				for (const cr of changesPendingForApproval) {
					const existing = pendingByEntityId.get(cr.entityId) || []
					existing.push(cr)
					pendingByEntityId.set(cr.entityId, existing)
				}
			} catch (error) {
				// Best-effort: a changeRequests lookup failure shouldn't block the entities list.
				console.error('[Pending ChangeRequest Lookup Error]', error.message || error)
			}

			// Map accountSearch data with entity data from docData and filter by searchQuery
			const filteredData = paginatedEntities.map((entity) => {
				const userData = usersById.get(String(entity.userId))
				return {
					...entity,
					hierarchy: entityHierarchy,
					userDetails: userData || null,
					pendingChangeRequest: pendingByEntityId.get(entity.entityId) || [],
				}
			})

			return {
				status: 200,
				message: 'Entities retrieved successfully',
				data: { data: filteredData, overview: docData.overview || {} },
				result: { data: filteredData, overview: docData.overview || {} },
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
