/**
 * name : helper.js
 * author : prajwal
 * created-date : 10-Jun-2024
 * Description : Programs users related helper functionality.
 */

// Dependencies
const programUsersQueries = require(DB_QUERY_BASE_PATH + '/programUsers')
const programUsersService = require(SERVICES_BASE_PATH + '/programUsers')
const programQueries = require(DB_QUERY_BASE_PATH + '/programs')
const userService = require(SERVICES_BASE_PATH + '/users')
const entityManagementService = require(SERVICES_BASE_PATH + '/entity-management')
const userExtensionHelper = require(MODULES_BASE_PATH + '/userExtension/helper')
const userExtensionQueries = require(DB_QUERY_BASE_PATH + '/userExtension')
const changeRequestsHelper = require(MODULES_BASE_PATH + '/changeRequests/helper')
const kafkaProducersHelper = require(GENERICS_FILES_PATH + '/kafka/producers')
const crypto = require('crypto')

/**
 * Push an event for brac-utility-service (notification emails). A failure is only logged: it must not fail the change.
 * @param {String} eventType - event type.
 * @param {String} tenantId - tenant code.
 * @param {Object} data - event data.
 */
async function pushUtilityEvent(eventType, tenantId, data) {
	try {
		await kafkaProducersHelper.pushUtilityEvent({
			eventId: crypto.randomUUID(),
			eventType,
			tenantCode: tenantId,
			...data,
			occurredAt: new Date().toISOString(),
		})
	} catch (error) {
		console.error(`Failed to push ${eventType} to kafka:`, error)
	}
}

/**
 * ProgramUsersHelper
 * @class
 */
module.exports = class ProgramUsersHelper {
	/**
	 * check if user joined a program or not and consentShared
	 * @methodcreateRecord
	 * @name checkForUserJoinedProgramAndConsentShared
	 * @param {String} programId - Program Id.
	 * @param {String} userId - User Id
	 * @returns {Object} result.
	 */
	static checkForUserJoinedProgramAndConsentShared(programId, userId) {
		return new Promise(async (resolve, reject) => {
			try {
				let result = {}
				const query = {
					userId: userId,
					programId: programId,
				}

				//Check data present in programUsers collection.
				let programUsers = await programUsersQueries.programUsersDocument(query, ['_id', 'consentShared'])
				result.joinProgram = programUsers.length > 0 ? true : false
				result.consentShared = programUsers.length > 0 ? programUsers[0].consentShared : false
				return resolve(result)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Create or update program user
	 * Handles all operations: create user, add entity, create record, update status
	 * @method
	 * @name createOrUpdate
	 * @param {Object} data - request body data containing all parameters
	 * @param {Object} userDetails - logged in user details
	 * @returns {Object} result with status and data
	 */
	static async createOrUpdate(data, userDetails) {
		try {
			const {
				userId,
				programId,
				programExternalId,
				entities,
				hierarchy,
				status,
				metaInformation,
				referenceFrom,
			} = data
			const loggedInUserId = userDetails.userInformation?.userId
			const tenantId = userDetails.userInformation?.tenantId
			const orgId = userDetails.userInformation?.organizationId

			// Validate required fields
			if (!userId || (!programId && !programExternalId)) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.bad_request.status,
					message: 'userId and either programId or programExternalId are required',
				}
			}

			// Check if program exists for given programId or programExternalId
			const programExists = await this.checkProgramExists(tenantId, programId, programExternalId)
			if (!programExists) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.not_found.status,
					message: 'Program not found',
				}
			}

			// Validate referenceFrom if provided
			if (referenceFrom) {
				const referenceProgramExists = await this.checkProgramExists(tenantId, referenceFrom, null)
				if (!referenceProgramExists || referenceProgramExists?.isAPrivateProgram) {
					return {
						success: false,
						status: HTTP_STATUS_CODE.not_found.status,
						message: 'Reference program not found OR is a private program',
					}
				}

				servicePayload.referenceFrom = referenceFrom
			}

			// Prepare service payload with all parameters
			const servicePayload = {
				tenantId,
				orgId,
				userId,
				programId,
				programExternalId,
				status,
				metaInformation,
				createdBy: loggedInUserId,
				updatedBy: loggedInUserId,
			}

			// Add entities if provided
			if (entities && entities.length > 0) {
				servicePayload.entities = entities
			}

			// Add hierarchy if provided
			if (hierarchy && Array.isArray(hierarchy) && hierarchy.length > 0) {
				servicePayload.hierarchy = hierarchy
			}

			// Call service with all parameters in single operation
			const result = await programUsersService.createOrUpdate(servicePayload)

			// // Determine activity type for logging
			// let activityType = 'STATUS_CHANGED';
			// if (entity) {
			// 	activityType = 'ENTITY_ADDED';
			// } else if (referenceFrom) {
			// 	activityType = 'RECORD_CREATED';
			// } else if (hierarchy && hierarchy.length > 0) {
			// 	activityType = 'USER_CREATED';
			// }

			// // Log activity asynchronously (non-blocking)
			// this.logActivity(activityType, result.result._id, {
			// 	userId,
			// 	programId,
			// 	...(entity && { entityId: entity.entityId, parentUserId: userId }),
			// 	...(referenceFrom && { parentProgramUsersId: referenceFrom }),
			// 	...(hierarchy && { hierarchyAdded: hierarchy.length }),
			// 	...(status && { newStatus: status })
			// }, loggedInUserId).catch(err => console.error('Activity logging error:', err));

			// // Publish event asynchronously (non-blocking)
			// this.publishEvent(activityType, {
			// 	userId,
			// 	programId,
			// 	...(entity && { entityUserId: entity.userId, entityId: entity.entityId }),
			// 	...(referenceFrom && { parentProgramUsersId: referenceFrom }),
			// 	...(status && { newStatus: status }),
			// 	timestamp: new Date()
			// }).catch(err => console.error('Event publishing error:', err));

			// Update overview asynchronously (non-blocking)

			return {
				success: true,
				status: result.status,
				message: result.message,
				data: result.result,
				result: result.result,
			}
		} catch (error) {
			return {
				success: false,
				status: HTTP_STATUS_CODE.internal_server_error.status,
				message: error.message || 'Internal server error',
			}
		}
	}

	/**
	 * Get entities with pagination
	 * @method
	 * @name getEntitiesWithPagination
	 * @param {String} userId - user id
	 * @param {String} programId - program id
	 * @param {String} programExternalId - program external id
	 * @param {Number} page - page number
	 * @param {Number} limit - items per page
	 * @param {String} status - status filter
	 * @param {String} search - search query
	 * @param {String} entityId - entity id
	 * @param {Object} userDetails - user details
	 * @param {Object} meta - meta information for filtering
	 * @param {String} sortBy - field to sort by
	 * @param {String} sortOrder - sort order (asc/desc)
	 * @returns {Object} result
	 */
	static async getEntitiesWithPagination(
		userId,
		programId,
		programExternalId,
		page = 1,
		limit = 20,
		status,
		search = '',
		entityId,
		userDetails,
		meta = {},
		sortBy = 'name',
		sortOrder = 'asc'
	) {
		try {
			// Call service
			const result = await programUsersService.getEntitiesWithPagination(
				userId,
				programId,
				programExternalId,
				page,
				limit,
				status,
				search,
				entityId,
				userDetails,
				meta,
				sortBy,
				sortOrder
			)

			return {
				success: true,
				status: result.status,
				message: result.message,
				data: result.data,
				result: result.data,
				count: result.count,
				total: result.total,
				overview: result.overview,
			}
		} catch (error) {
			return {
				success: false,
				status: HTTP_STATUS_CODE.internal_server_error.status,
				message: error.message || 'Internal server error',
			}
		}
	}

	/**
	 * Find program user
	 * @method
	 * @name findByUserAndProgram
	 * @param {String} userId - user id
	 * @param {String} programId - program id
	 * @param {String} programExternalId - program external id
	 * @returns {Object} program user document
	 */
	static async findByUserAndProgram(userId, programId, programExternalId) {
		try {
			return await programUsersService.findByUserAndProgram(userId, programId, programExternalId)
		} catch (error) {
			throw error
		}
	}

	/**
	 * Log activity to activity collection
	 * @method
	 * @name logActivity
	 * @param {String} activityType - type of activity (CREATE, UPDATE, ADD_ENTITY, etc)
	 * @param {String} programUsersRef - reference to programUsers document ID
	 * @param {Object} activityDetails - details of activity
	 * @param {String} createdBy - user who triggered activity
	 * @returns {Promise} void
	 */
	static async logActivity(activityType, programUsersRef, activityDetails, createdBy) {
		try {
			// Check if activity logging is enabled in config
			const activityConfig = global.config?.activityConfig?.[activityType]

			if (!activityConfig?.enabled) {
				return // Activity logging disabled for this type
			}

			// Create activity log entry
			const activity = {
				programUsersRef,
				activityType,
				activityDetails,
				createdBy,
				createdAt: new Date(),
			}

			// Insert into activity collection
			// Uncomment when programUsersActivities model is available
			// await database.models.programUsersActivities.create(activity);

			console.log('[ProgramUsers Activity]', activityType, activity)
		} catch (error) {
			// Don't throw - activity logging should not block main flow
			console.error('[ProgramUsers Activity Error]', error.message)
		}
	}

	/**
	 * Publish event to Kafka message queue
	 * @method
	 * @name publishEvent
	 * @param {String} eventType - type of event
	 * @param {Object} eventData - event data payload
	 * @returns {Promise} void
	 */
	static async publishEvent(eventType, eventData) {
		try {
			// Get kafka producer from global or environment
			const kafkaProducer = global.kafkaProducer || global.kafkaClient?.producer

			if (!kafkaProducer) {
				console.log('[ProgramUsers Event] Kafka producer not available, skipping event:', eventType)
				return
			}

			// Determine topic from environment or event type
			const topicName = process.env[`PROGRAMUSERS_${eventType}_TOPIC`] || 'program-users-events'

			const kafkaMessage = {
				key: eventData.userId || eventData.programId,
				value: JSON.stringify({
					eventType,
					eventData,
					timestamp: new Date().toISOString(),
					service: 'project-service',
				}),
			}

			// Send to Kafka (implementation depends on kafka client version)
			await kafkaProducer.send({
				topic: topicName,
				messages: [kafkaMessage],
			})

			console.log('[ProgramUsers Event Published]', eventType, 'to', topicName)
		} catch (error) {
			// Don't throw - event publishing should not block main flow
			console.error('[ProgramUsers Event Error]', eventType, error.message)
		}
	}

	/**
	 * Update specific entity fields within a program user
	 * @method
	 * @name updateEntity
	 * @param {Object} data - request body data
	 * @param {String} data.userId - program user's userId
	 * @param {String} data.programId - program ID (optional)
	 * @param {String} data.programExternalId - program external ID (optional)
	 * @param {String} data.entityId - entity's userId to identify which entity to update
	 * @param {Object} data.entityUpdates - fields to update on the entity
	 * @param {Object} userDetails - logged in user details
	 * @returns {Object} result with status and updated entity data
	 */
	static async updateEntity(data, userDetails) {
		try {
			const { userId, programId, programExternalId, entityId, entityUpdates } = data
			const tenantId = userDetails.userInformation?.tenantId

			// Validate required fields
			if (!userId || (!programId && !programExternalId)) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.bad_request.status,
					message: 'userId and either programId or programExternalId are required',
				}
			}

			if (!entityId) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.bad_request.status,
					message: 'entityId is required',
				}
			}

			// Validate entityUpdates - only regular objects are supported (e.g., {status: "ONBOARDED", myList: [{1:1}]})
			if (!entityUpdates) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.bad_request.status,
					message: 'entityUpdates is required',
				}
			}

			// Only accept regular objects with named properties
			const isValidObject =
				typeof entityUpdates === 'object' && entityUpdates !== null && Object.keys(entityUpdates).length > 0

			if (!isValidObject) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.bad_request.status,
					message: 'entityUpdates must be a non-empty object with named properties',
				}
			}

			// Supervisor approval gate: LC-initiated changes to an entity that already
			// has a pending change request are blocked. A dropout request raised by an
			// LC is diverted to the assigned supervisor for approval instead of being
			// applied directly.
			const roles = userDetails.userInformation?.roles || []
			const isLC = roles.includes(CONSTANTS.common.ORG_ADMIN)

			if (isLC) {
				const pendingRequest = await changeRequestsHelper.hasPendingRequest(
					'PROGRAM_USER_ENTITY',
					entityId,
					null
				)

				if (pendingRequest) {
					return {
						success: false,
						status: HTTP_STATUS_CODE.conflict.status,
						message: 'A change is already pending approval for this item',
					}
				}

				if (entityUpdates.status === 'DROPPED_OUT') {
					const orgId = userDetails.userInformation?.organizationId

					return await changeRequestsHelper.requestChange({
						requestedBy: userId,
						programId,
						programExternalId,
						targetType: 'PROGRAM_USER_ENTITY',
						entityId,
						changePayload: entityUpdates,
						tenantId,
						orgId,
					})
				}
			}

			// Call service to update entity
			const result = await programUsersService.updateEntity(
				userId,
				programId,
				programExternalId,
				entityId,
				entityUpdates,
				tenantId
			)

			// Participant status changes brac-utility-service sends emails for or schedules reminders from:
			// ONBOARDED (enrolled), IN_PROGRESS with a new IDP, COMPLETED (graduated)
			const statusEvent = {
				ONBOARDED: 'PARTICIPANT_ONBOARDED',
				IN_PROGRESS: entityUpdates.idpProjectCreatedAt ? 'PARTICIPANT_IDP_CREATED' : null,
				COMPLETED: 'PARTICIPANT_STATUS_COMPLETED',
			}[entityUpdates.status]
			if (statusEvent) {
				const entity = (result?.entities || []).find((item) => String(item.entityId) === String(entityId))
				await pushUtilityEvent(statusEvent, tenantId, {
					programId: result?.programId ? String(result.programId) : programId,
					coachId: String(userId),
					participantId: entity?.userId ? String(entity.userId) : null,
					participantName: entity?.name,
					entityId: String(entityId),
					idpProjectCreatedAt: entityUpdates.idpProjectCreatedAt || null,
				})
			}

			return {
				success: true,
				status: 200,
				message: 'Entity updated successfully',
				result,
			}
		} catch (error) {
			throw error
		}
	}

	/**
	 * Programme users the daily nudges in brac-utility-service look at
	 * @method
	 * @name nudgeCandidates
	 * @param {String} programId - program id
	 * @param {String} tenantId - tenant code
	 * @param {Array} [userIds] - only these users
	 * @returns {Object} result with every programUsers document of the program in that tenant
	 */
	static async nudgeCandidates(programId, tenantId, userIds = []) {
		if (!programId || !tenantId) {
			throw {
				status: HTTP_STATUS_CODE.bad_request.status,
				message: 'programId and tenantId are required',
			}
		}
		const filter = { programId, tenantId }
		// Only these users, when the caller asks for a few (e.g. one coach for an event)
		if (userIds.length) filter.userId = { $in: userIds }
		const programUsers = await programUsersQueries.programUsersDocument(filter, [
			'userId',
			'status',
			'createdAt',
			'updatedAt',
			'hierarchy',
			'entities.userId',
			'entities.name',
			'entities.status',
			'entities.entityId',
			'entities.idpProjectCreatedAt',
			'overview',
			'metaInformation.onBoardingProjectCompletedAt',
			'metaInformation.idpProjectId',
		])
		return {
			success: true,
			status: HTTP_STATUS_CODE.ok.status,
			message: 'Program users fetched successfully',
			result: programUsers,
		}
	}

	static checkProgramExists(tenantId, programId, programExternalId) {
		return new Promise(async (resolve, reject) => {
			try {
				let programMatchQuery = {}
				programMatchQuery['tenantId'] = tenantId

				if (programId) {
					programMatchQuery['_id'] = programId
				} else {
					programMatchQuery['externalId'] = programExternalId
				}

				let programData = await programQueries.programsDocument(programMatchQuery, [
					'name',
					'externalId',
					'isAPrivateProgram',
				])
				if (programData && programData.length > 0) {
					return resolve(programData[0])
				} else {
					return resolve(false)
				}
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Assign users with role-based hierarchy
	 * Handles creation of programUsers entries based on role hierarchy
	 * @method
	 * @name assignUsers
	 * @param {Object} bodyData - request body data
	 * @param {Object} userDetails - logged in user details
	 * @returns {Object} result with status and data
	 */
	static async assignUsers(bodyData, userDetails) {
		try {
			const {
				userId,
				programId,
				programExternalId,
				assignedUserIds,
				userRolesToEntityTypeMap,
				assignedUsersStatus = 'ACTIVE',
				managerLevel = 0,
				addProgramUsersForAssignedUsers = false,
			} = bodyData
			const loggedInUserId = userDetails.userInformation?.userId
			const tenantId = userDetails.userInformation?.tenantId
			const orgId = userDetails.userInformation?.organizationId
			const managerUserId = userId

			// Validate program exists
			const programExists = await this.checkProgramExists(tenantId, programId, programExternalId)
			if (!programExists) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.not_found.status,
					message: 'Program not found',
				}
			}

			// Use the programId from the found program if programExternalId was provided
			const resolvedProgramId = programId || programExists._id.toString()

			// Fetch manager and assigned users details to get their roles and entity information
			const allUserIds = [managerUserId, ...assignedUserIds]
			const usersResponse = await userService.accountSearch(
				allUserIds,
				tenantId,
				'all',
				[],
				null,
				1,
				allUserIds.length
			)

			if (!usersResponse.success || !usersResponse.data || usersResponse.data.count === 0) {
				throw new Error('User details not found in the user service')
			}

			const usersData = usersResponse.data.data

			// check if the number of users in the usersData is equal to the number of assigned users
			if (usersData.length !== assignedUserIds.length + 1) {
				throw new Error('Either Manager or Some assigned users not found in the user service')
			}

			const results = {
				managerUpdated: null,
				assignedUsersCreated: [],
			}

			// Fetch entity information for assigned users and manager
			assignedUserIds.push(managerUserId)

			const assignedUsersWithEntities = []
			// entityId is stored on the userExtension doc (set when the user is created); only fall back to
			// the entity service for users that do not have it yet.
			const extensionDocs = await userExtensionQueries.userExtensionDocument(
				{
					tenantId,
					userId: { $in: assignedUserIds.map(String) },
					'metaInformation.entityId': { $exists: true, $ne: null },
				},
				['userId', 'metaInformation.entityId', 'metaInformation.name']
			)
			const entityMap = new Map(
				extensionDocs.map((doc) => [
					parseInt(doc.userId),
					{
						_id: doc.metaInformation.entityId,
						metaInformation: { externalId: doc.userId, name: doc.metaInformation?.name },
					},
				])
			)
			const missingIds = assignedUserIds.filter((id) => !entityMap.has(parseInt(id)))
			let assignedUsersEntities = { success: true, data: [] }
			if (missingIds.length > 0) {
				assignedUsersEntities = await entityManagementService.findEntities(
					tenantId,
					missingIds,
					'metaInformation.externalId'
				)
			}
			if (assignedUsersEntities.success) {
				assignedUsersEntities.data.forEach((entity) => {
					entityMap.set(parseInt(entity.metaInformation.externalId), entity)
					// remember it so the next assignment skips the entity service
					userExtensionHelper
						.saveEntityReference(entity.metaInformation.externalId, tenantId, entity._id, entity.entityType)
						.catch(() => {})
				})

				// Process each user: use existing entity or create new one
				for (const user of usersData) {
					const userId = parseInt(user.id)

					const entity = entityMap.get(userId)

					if (entity && userId !== parseInt(managerUserId)) {
						// User has existing entity
						assignedUsersWithEntities.push({
							userId: entity.metaInformation.externalId,
							name: entity.metaInformation.name,
							entityId: entity._id,
							status: assignedUsersStatus,
						})
					} else if (!entity) {
						// Create entity for user
						let userRoles = user.user_organizations[0].roles.map((role) => role.role.title) || []
						// remove admin role
						// admin and mentor (support provider) never get an entity
						userRoles = userRoles.filter((role) => role !== 'admin' && role !== 'mentor')
						const entityType = userRolesToEntityTypeMap[userRoles[0]]
						if (entityType) {
							const entityResult = await entityManagementService.addEntity(
								{
									externalId: user.id,
									name: user.name,
								},
								entityType,
								userDetails.userToken,
								tenantId,
								orgId
							)

							if (entityResult.success) {
								userExtensionHelper
									.saveEntityReference(user.id, tenantId, entityResult.data[0]._id, entityType)
									.catch(() => {})
								if (userId !== parseInt(managerUserId)) {
									assignedUsersWithEntities.push({
										userId: entityResult.data[0].metaInformation.externalId,
										name: entityResult.data[0].metaInformation.name,
										entityId: entityResult.data[0]._id,
										status: assignedUsersStatus,
									})
								}
							} else {
								throw new Error(`Failed to create entity for user: ${user.name}`)
							}
						}
					}
				}
			} else {
				throw new Error('Failed to fetch entity information for  users')
			}

			// Update manager's programUsers entry with assigned users as entities
			const managerPayload = {
				userId: managerUserId,
				programId: resolvedProgramId,
				programExternalId: programExternalId,
				entities: assignedUsersWithEntities,
				status: 'ACTIVE',
				overview: {
					assigned: assignedUsersWithEntities.length,
				},
			}

			const managerResult = await this.createOrUpdate(managerPayload, userDetails)
			if (managerResult.success) {
				results.managerUpdated = managerResult.result
			} else {
				throw new Error('Failed to update manager programUsers entry')
			}

			if (managerResult.success && assignedUsersWithEntities.length > 0) {
				// Create programUsers entry for each assigned user with hierarchy
				for (const assignedUser of assignedUsersWithEntities) {
					const assignedUserPayload = {
						userId: assignedUser.userId,
						programId: resolvedProgramId,
						programExternalId: programExternalId,
						hierarchy: [
							{
								level: managerLevel,
								id: managerUserId,
							},
						],
						status: assignedUsersStatus,
						// The assigned user's own doc is the source for list queries: keep what the
						// lists need (entityId, name) here instead of reading the manager's entities[]
						metaInformation: {
							entityId: assignedUser.entityId,
							name: assignedUser.name,
						},
					}
					if (managerResult.result.hierarchy && managerResult.result.hierarchy.length > 0) {
						for (const hierarchy of managerResult.result.hierarchy) {
							assignedUserPayload.hierarchy.push({
								level: hierarchy.level + 1,
								id: hierarchy.id,
							})
						}
					}

					const assignedUserResult = await this.createOrUpdate(assignedUserPayload, userDetails)
					if (assignedUserResult.success) {
						results.assignedUsersCreated.push(assignedUserResult.result)
					} else {
						throw new Error('Failed to create programUsers entry for assigned user')
					}
				}
			}

			// Participants assigned to a coach (NOT_ONBOARDED) or coaches assigned to a supervisor
			if (assignedUsersWithEntities.length > 0) {
				await pushUtilityEvent('PROGRAM_USERS_ASSIGNED', tenantId, {
					programId: resolvedProgramId,
					managerId: String(managerUserId),
					assignedBy: loggedInUserId ? String(loggedInUserId) : null,
					assignedUsersStatus,
					assignedUsers: assignedUsersWithEntities.map((user) => ({
						userId: String(user.userId),
						name: user.name,
					})),
				})
			}

			return {
				success: true,
				status: HTTP_STATUS_CODE.ok.status,
				message: 'Users assigned successfully',
				data: results,
				result: results,
			}
		} catch (error) {
			console.error('ProgramUsers assignUsers error:', error)
			return {
				success: false,
				status: HTTP_STATUS_CODE.internal_server_error.status,
				message: error.message || 'Internal server error',
			}
		}
	}

	/**
	 * Check if logged-in user has the participant assigned in programUsers
	 * @method
	 * @name checkParticipantAssigned
	 * @param {String} loggedInUserId - logged in user's userId
	 * @param {String} participantUserId - participant's userId to check
	 * @param {String} participantEntityId - participant's entityId to check
	 * @param {String} tenantId - tenant ID
	 * @returns {Promise<Object>} result with success status and programUsers document if found
	 */
	static async checkifEntityAssigned(loggedInUserId, entityId, programId, tenantId) {
		try {
			const myDoc = await programUsersService.findByUserAndProgram(loggedInUserId, programId, null, tenantId)

			if (!myDoc) {
				return {
					success: false,
					message: 'Logged in User is not assigned to program',
				}
			}
			const myEntities = await programUsersService.getMyEntities(loggedInUserId, programId, tenantId)
			if (myEntities.length > 0) {
				const myEntity = myEntities.find((entity) => entity.userId === entityId || entity.entityId === entityId)
				if (myEntity) {
					return {
						success: true,
						programUserDoc: myDoc,
						entity: myEntity,
					}
				}
			}
			return {
				success: false,
				message: 'Entity is not mapped to the logged in user in the program',
			}
		} catch (error) {
			console.error('Error checking participant assignment:', error)
			return {
				success: false,
				message: error.message || 'Error checking participant assignment',
			}
		}
	}

	/**
	 * Update entity location/profile information
	 * Similar to user/update but validates that logged-in user has participant assigned
	 * @method
	 * @name updateEntityProfile
	 * @param {Object} data - request body data
	 * @param {String} data.userId - participant's userId to update
	 * @param {String} data.entityId - participant's entityId (optional, can use userId)
	 * @param {Object} data.updateData - profile data to update (province, site, address, etc.)
	 * @param {Object} userDetails - logged in user details
	 * @returns {Object} result with status and updated user data
	 */
	static async updateEntityProfile(data, userDetails) {
		try {
			const { entityId, programId, updateData } = data
			const loggedInUserId = userDetails.userInformation?.userId
			const tenantId = userDetails.userInformation?.tenantId
			const orgId = userDetails.userInformation?.organizationId
			const userToken = userDetails.userToken

			// Validate required fields
			if (!loggedInUserId || !programId || !entityId) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.bad_request.status,
					message: 'userId and programId and entityId are required',
				}
			}

			if (!updateData || typeof updateData !== 'object' || Object.keys(updateData).length === 0) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.bad_request.status,
					message: 'updateData is required and must be a non-empty object',
				}
			}

			const isAdmin = UTILS.validateRoles(userDetails.userInformation.roles, [CONSTANTS.common.ADMIN_ROLE])

			const isTenantAdmin = UTILS.validateRoles(userDetails.userInformation.roles, [
				CONSTANTS.common.TENANT_ADMIN,
			])

			// if (isTenantAdmin && entityProgramDoc.hierarchy[1].id !== loggedInUserId) {
			// 	return {
			// 		success: false,
			// 		status: HTTP_STATUS_CODE.forbidden.status,
			// 		message: 'You do not have permission to update this participant',
			// 	}
			// }
			//} else
			//if (!isAdmin && !isTenantAdmin)

			const entityProgramDoc = await programUsersService.findByUserAndProgram(entityId, programId, null, tenantId)
			let coachUserId = null
			let supervisorId = null
			if (entityProgramDoc && entityProgramDoc?.hierarchy && entityProgramDoc?.hierarchy.length > 0) {
				if (entityProgramDoc?.hierarchy[0]?.id) coachUserId = entityProgramDoc.hierarchy[0].id
				if (entityProgramDoc?.hierarchy[1]?.id) supervisorId = entityProgramDoc.hierarchy[1].id

				if (!isAdmin && !isTenantAdmin) {
					if (coachUserId != loggedInUserId && supervisorId != loggedInUserId) {
						return {
							success: false,
							status: HTTP_STATUS_CODE.forbidden.status,
							message: 'You do not have permission to update this participant',
						}
					}
				}
			}

			// Call user service to update the participant's profile using org-admin endpoint
			const updateResult = await userService.updateProfile(entityId, updateData, userToken, tenantId, orgId)

			if (!updateResult.success) {
				return {
					success: false,
					status: HTTP_STATUS_CODE.bad_request.status,
					message: updateResult.message || 'Failed to update participant profile',
					error: updateResult.error,
				}
			}

			// Write-through: user-service is updated, now refresh the userExtension profile snapshot.
			// Best effort - the Kafka user-update consumer and the backfill reconcile any miss.
			try {
				await userExtensionHelper.syncProfile(entityId, tenantId, updateData, {
					orgId,
					actor: loggedInUserId,
				})
			} catch (syncError) {
				console.error(
					'[updateEntityProfile] userExtension profile sync failed:',
					syncError.message || syncError
				)
			}

			if (coachUserId && updateData?.name) {
				const entityUpdates = {
					name: updateData.name,
				}
				const entityUpdate = programUsersService.updateEntity(
					coachUserId,
					programId,
					null,
					entityId,
					entityUpdates,
					tenantId
				)
			}

			return {
				success: true,
				status: HTTP_STATUS_CODE.ok.status,
				message: 'Participant profile updated successfully',
				result: updateResult.data,
			}
		} catch (error) {
			console.error('Error updating participant location:', error)
			return {
				success: false,
				status: HTTP_STATUS_CODE.internal_server_error.status,
				message: error.message || 'Internal server error',
			}
		}
	}
}
