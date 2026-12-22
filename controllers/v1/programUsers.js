/**
 * name : programUsers.js
 * author : Ankit Shahu
 * created-date : 9-Jan-2023
 * Description : Program Users related controller.
 */

const programUsersHelper = require(MODULES_BASE_PATH + '/programUsers/helper')
const programUsersService = require(SERVICES_BASE_PATH + '/programUsers')
/**
 * programUsers
 * @class
 */
module.exports = class ProgramUsers extends Abstract {
	constructor() {
		super('programUsers')
	}

	static get name() {
		return 'programUsers'
	}

	/**
	 * Create or update program user
	 * Supports: create, update, add entity, update status
	 * Routes to updateEntity if entityId and entityUpdates are provided
	 * @method
	 * @name createOrUpdate
	 * @param {Object} req - request object
	 * @returns {Object} response with status and result
	 */
	async createOrUpdate(req) {
		return new Promise(async (resolve, reject) => {
			try {
				if (
					!req.body.userId &&
					req.userDetails &&
					req.userDetails.userInformation &&
					req.userDetails.userInformation.userId
				) {
					req.body.userId = req.userDetails.userInformation.userId
				}
				// Check if this is an entity-specific update
				if (req.body.entityId && req.body.entityUpdates) {
					const result = await programUsersHelper.updateEntity(req.body, req.userDetails)
					return resolve(result)
				}

				if (req.body.userId && req.body.assignedUserIds) {
					const result = await programUsersHelper.assignUsers(req.body, req.userDetails)
					return resolve(result)
				}

				// Regular createOrUpdate flow
				const result = await programUsersHelper.createOrUpdate(req.body, req.userDetails)

				return resolve(result)
			} catch (error) {
				return reject({
					status: HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || 'Internal server error',
				})
			}
		})
	}

	/**
	 * Move participants from one Linkage Champion (coach) to another. Internal endpoint, called by the
	 * brac-utility-service consumer with the internal access token.
	 * @method
	 * @name reassign
	 * @param {Object} req.body - { tenantId, programId|programExternalId, sourceLcId, targetLcId, participantIds[], supervisorId?, requestedBy? }
	 * @returns {Object} { moved: [], failed: [{participantId, reason}] }
	 */
	async reassign(req) {
		return new Promise(async (resolve, reject) => {
			try {
				const result = await programUsersHelper.reassignParticipants(req.body)
				if (!result.success) {
					return reject({ status: result.status, message: result.message })
				}
				return resolve(result)
			} catch (error) {
				return reject({
					status: error.status || HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || 'Internal server error',
				})
			}
		})
	}

	/**
	 * Get entities from a program user with pagination and search
	 * @method
	 * @name getEntities
	 * @param {Object} req - request object
	 * @returns {Object} paginated list of entities
	 */
	async entities(req) {
		return new Promise(async (resolve, reject) => {
			try {
				let {
					userId,
					programId,
					programExternalId,
					status,
					search = '',
					sortBy = req.query.sort_by || req.query.sortBy || 'name',
					sortOrder = req.query.order,
					level,
					province,
					site,
				} = req.query
				const { pageNo = 1, pageSize = 20 } = req
				// level=0 | level=1 | level=0,1 (default): hierarchy level(s) the manager sits at
				const levels = [
					...new Set(
						String(level === undefined || level === '' ? '0,1' : level)
							.split(',')
							.map((l) => parseInt(l.trim()))
					),
				]
				if (levels.some((l) => !Number.isInteger(l) || l < 0)) {
					return reject({
						status: HTTP_STATUS_CODE.bad_request.status,
						message: 'level must be a comma separated list of non-negative integers, e.g. 0 or 0,1',
					})
				}
				// profile filters: request body (filters | meta), plus ?province= / ?site= (a GET cannot carry a body)
				const filters = { ...((req.body && req.body.filters) || {}) }
				if (province)
					filters.province = String(province)
						.split(',')
						.map((v) => v.trim())
						.filter(Boolean)
				if (site)
					filters.site = String(site)
						.split(',')
						.map((v) => v.trim())
						.filter(Boolean)

				const validSortOrder = ['asc', 'desc']
				const finalSortOrder = validSortOrder.includes((sortOrder || '').toLowerCase())
					? sortOrder.toUpperCase()
					: 'ASC'

				// entities/{id}: the manager (tenant_admin / org_admin) whose reports are listed; defaults to the caller
				const loggedInUserId = req.userDetails && req.userDetails.userInformation.userId
				userId = req.params._id || userId || loggedInUserId

				const callerRoles = (req.userDetails && req.userDetails.userInformation.roles) || []
				if (
					userId &&
					String(userId) !== String(loggedInUserId) &&
					!callerRoles.includes(CONSTANTS.common.ADMIN_ROLE) &&
					!callerRoles.includes(CONSTANTS.common.TENANT_ADMIN)
				) {
					return reject({
						status: HTTP_STATUS_CODE.forbidden.status,
						message: 'You are not authorized to list the entities of this user',
					})
				}

				if (!userId || (!programId && !programExternalId)) {
					return reject({
						status: HTTP_STATUS_CODE.bad_request.status,
						message: 'userId and either programId or programExternalId are required',
					})
				}
				// Call helper
				const result = await programUsersHelper.getEntitiesWithPagination(
					userId,
					programId,
					programExternalId,
					parseInt(pageNo),
					parseInt(pageSize),
					status,
					search,
					req.userDetails,
					filters,
					sortBy,
					finalSortOrder,
					levels
				)
				return resolve(result)
			} catch (error) {
				return reject({
					status: HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || 'Internal server error',
				})
			}
		})
	}

	/**
	 * Get entities from a program user with pagination and search
	 * @method
	 * @name search
	 * @param {Object} req - request object
	 * @returns {Object} paginated list of entities
	 */
	async search(req) {
		return new Promise(async (resolve, reject) => {
			try {
				const {
					programId,
					programExternalId,
					status,
					type = 'all',
					search = '',
					excludeMapped = false,
					sortBy: querySortBy,
					sortOrder,
				} = req.query
				const { pageNo = 1, pageSize = 20 } = req
				const meta = req.body && req.body.meta ? req.body.meta : {}
				const userIds = req.body && req.body.userIds ? req.body.userIds : []

				// Set default sorting: name asc
				const sortBy = querySortBy || 'name'
				const validSortOrder = ['asc', 'desc']
				const finalSortOrder = validSortOrder.includes((sortOrder || '').toLowerCase())
					? sortOrder.toUpperCase()
					: 'ASC'

				if (!programId && !programExternalId) {
					return reject({
						status: HTTP_STATUS_CODE.bad_request.status,
						message: 'Either programId or programExternalId is required',
					})
				}

				// If excludeMapped is true, get unmapped users
				if (excludeMapped === 'true' || excludeMapped === true) {
					const result = await programUsersService.getUnmappedUsers(
						programId,
						programExternalId,
						parseInt(pageNo),
						parseInt(pageSize),
						search,
						type,
						req.userDetails,
						meta,
						sortBy,
						finalSortOrder
					)
					return resolve(result)
				}

				// Original behavior: get mapped users
				const result = await programUsersService.searhProgramUsers(
					programId,
					programExternalId,
					userIds,
					parseInt(pageNo),
					parseInt(pageSize),
					status,
					search,
					req.userDetails,
					meta,
					sortBy,
					finalSortOrder
				)
				return resolve(result)
			} catch (error) {
				return reject({
					status: HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || 'Internal server error',
				})
			}
		})
	}

	/**
	 * Users with no manager yet in a program.
	 * type=org_admin -> org_admins not mapped to a supervisor (admin assigns them)
	 * type=user -> users not assigned to a coach (supervisor/admin assigns them)
	 * @method
	 * @name unassigned
	 * @param {String} req.query.type - 'org_admin' | 'user'
	 * @param {String} req.query.programId | programExternalId
	 * @param {Object} req.body.meta - optional profile filters (province, site, ...)
	 * @param {Array} req.body.roles - optional role titles overriding PROGRAM_COACH_ROLES / PROGRAM_PARTICIPANT_ROLES
	 * @returns {Object} paginated list { data, count, total }
	 */
	async unassigned(req) {
		return new Promise(async (resolve, reject) => {
			try {
				const { pageNo = 1, pageSize = 20, searchText } = req
				const { programId, programExternalId, sortOrder } = req.body || {}
				// filters.type = role titles to list (e.g. ['org_admin'] or ['user']); the rest are profile filters
				const { type: rawType, ...filters } = (req.body && req.body.filters) || {}
				const type = (Array.isArray(rawType) ? rawType : rawType ? [rawType] : [])
					.map((r) => String(r).trim().toLowerCase())
					.filter(Boolean)

				if (!programId && !programExternalId) {
					return reject({
						status: HTTP_STATUS_CODE.bad_request.status,
						message: 'Either programId or programExternalId is required',
					})
				}
				if (type.length === 0) {
					return reject({
						status: HTTP_STATUS_CODE.bad_request.status,
						message: 'filters.type (array of role titles) is required',
					})
				}

				const result = await programUsersService.getUnassignedUsers(
					programId,
					programExternalId,
					req.userDetails,
					type,
					parseInt(pageNo),
					parseInt(pageSize),
					searchText,
					filters,
					(sortOrder || '').toLowerCase() === 'desc' ? 'desc' : 'asc'
				)
				return resolve(result)
			} catch (error) {
				return reject({
					status: error.status || HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || 'Internal server error',
				})
			}
		})
	}

	/**
	 * Details of one entity (participant / coach) of a program.
	 * GET /programUsers/entity/{userId}?programId=<id> (or programExternalId)
	 * @method
	 * @name entity
	 * @param {String} req.params._id - userId of the entity
	 * @param {String} req.query.programId | programExternalId
	 * @returns {Object} { name, userId, entityId, status, ...programUsers.metaInformation, hierarchy, userDetails }
	 */
	async entity(req) {
		return new Promise(async (resolve, reject) => {
			try {
				const entityId = req.params._id
				const { programId, programExternalId } = req.query
				if (!entityId) {
					return reject({ status: HTTP_STATUS_CODE.bad_request.status, message: 'Entity id is required' })
				}
				if (!programId && !programExternalId) {
					return reject({
						status: HTTP_STATUS_CODE.bad_request.status,
						message: 'Either programId or programExternalId is required',
					})
				}
				const result = await programUsersService.entityDetails(
					programId,
					programExternalId,
					entityId,
					req.userDetails
				)
				// the service reports 404 / 403 as a status without throwing
				if (result.status !== 200) {
					return reject({ status: result.status, message: result.message })
				}
				return resolve(result)
			} catch (error) {
				return reject({
					status: error.status || HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || 'Internal server error',
				})
			}
		})
	}

	/**
	 * Update entity location/profile information
	 * Validates that logged-in user has participant assigned before updating
	 * @method
	 * @name updateEntityProfile
	 * @param {Object} req - request object
	 * @param {String} req.body.userId - participant's userId to update
	 * @param {String} req.body.entityId - participant's entityId (optional)
	 * @param {Object} req.body.updateData - profile data to update (province, site, address, etc.)
	 * @returns {Object} response with status and updated user data
	 */
	async updateEntityProfile(req) {
		return new Promise(async (resolve, reject) => {
			try {
				const { userId, entityId, programId, updateData } = req.body

				const result = await programUsersHelper.updateEntityProfile(req.body, req.userDetails)

				return resolve(result)
			} catch (error) {
				return reject({
					status: HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || 'Internal server error',
				})
			}
		})
	}
}
