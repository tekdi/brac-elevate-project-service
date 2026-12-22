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
const surveyService = require(SERVICES_BASE_PATH + '/survey')
const { toUserDetails } = require(MODULES_BASE_PATH + '/userExtension/profileSnapshot')
const userExtensionQueries = require(DB_QUERY_BASE_PATH + '/userExtension')
const changeRequestsHelper = require(MODULES_BASE_PATH + '/changeRequests/helper')
const kafkaProducersHelper = require(GENERICS_FILES_PATH + '/kafka/producers')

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
	 * userProfile stored on projects owned by a Linkage Champion, built for the target LC. The person-specific part
	 * comes from the user service; the generic filler keys are kept from the previous profile.
	 */
	static _buildLcProfile(user, previousProfile = {}) {
		const keep = [
			'permissions',
			'block',
			'state',
			'school',
			'cluster',
			'district',
			'professional_role',
			'professional_subroles',
		]
		const base = {}
		keep.forEach((k) => previousProfile && previousProfile[k] !== undefined && (base[k] = previousProfile[k]))
		const { meta, user_organizations, password, ...rest } = user || {}
		const organizations = (user_organizations || []).map((o) => ({
			code: o.organization_code || o.code,
			name: o.organization_name || o.name,
			roles: (o.roles || []).map((r) => r.role || r),
		}))
		return {
			...base,
			...rest,
			id: String(user.id),
			organizations: organizations.length ? organizations : previousProfile?.organizations || [],
		}
	}

	/**
	 * Move a participant's projects to the target Linkage Champion (before the participant itself is moved).
	 *  - onboarding project (userId = source LC, entityId = participant's entity): userId, createdBy (when it was the
	 *    source LC), userProfile and acl.users move to the target LC
	 *  - IDP project (userId = participant, acl.users has the source LC): only acl.users changes
	 * Returns the previous values so the change can be undone.
	 */
	static async _moveProjects({ tenantId, entityId, participantId, sourceLcId, targetLcId, targetUser }) {
		const Projects = database.models.projects
		const fields = { userId: 1, createdBy: 1, userProfile: 1, 'acl.users': 1 }
		const swap = (users = []) => [...new Set(users.map((u) => (String(u) === sourceLcId ? targetLcId : String(u))))]
		const onboarding = await Projects.find({ tenantId, entityId, userId: sourceLcId }, fields).lean()
		const idp = await Projects.find(
			{ tenantId, entityId, userId: participantId, 'acl.users': sourceLcId },
			fields
		).lean()

		const backups = []
		try {
			for (const project of onboarding) {
				backups.push(project)
				const set = {
					userId: targetLcId,
					userProfile: this._buildLcProfile(targetUser, project.userProfile),
					'acl.users': swap(project.acl?.users),
					updatedAt: new Date(),
				}
				if (String(project.createdBy) === sourceLcId) set.createdBy = targetLcId
				await Projects.updateOne({ _id: project._id }, { $set: set })
			}
			for (const project of idp) {
				backups.push(project)
				await Projects.updateOne(
					{ _id: project._id },
					{ $set: { 'acl.users': swap(project.acl?.users), updatedAt: new Date() } }
				)
			}
		} catch (error) {
			await this._revertProjects(backups)
			throw error
		}
		return backups
	}

	static async _revertProjects(backups = []) {
		for (const project of backups) {
			try {
				const set = {
					userId: project.userId,
					createdBy: project.createdBy,
					'acl.users': project.acl?.users || [],
				}
				if (project.userProfile !== undefined) set.userProfile = project.userProfile
				await database.models.projects.updateOne({ _id: project._id }, { $set: set })
			} catch (e) {
				console.error('reassign: could not restore project', String(project._id), e.message)
			}
		}
	}

	/**
	 * Reassign participants from one Linkage Champion (coach) to another.
	 *  - the participant's entity entry is pushed to the target LC (status and progress preserved)
	 *  - the source LC's entry is kept as history with status REASSIGNED
	 *  - the participant's own document gets a new hierarchy [target LC, ...target LC's chain]
	 *  - overview counters of both LC documents are recomputed
	 * Each participant succeeds or fails on its own; a failed one is rolled back.
	 * @method
	 * @name reassignParticipants
	 * @param {Object} bodyData - { tenantId, programId, programExternalId, sourceLcId, targetLcId, participantIds, supervisorId }
	 * @returns {Object} { success, status, message, result: { moved, failed } }
	 */
	static async reassignParticipants(bodyData) {
		const fail = (status, message) => ({ success: false, status, message })
		try {
			const { tenantId, programId, programExternalId, supervisorId } = bodyData
			const batchId = bodyData.batchId || `adhoc-${Date.now()}`
			const sourceLcId = String(bodyData.sourceLcId)
			const targetLcId = String(bodyData.targetLcId)
			const participantIds = [...new Set((bodyData.participantIds || []).map(String))]
			const Model = database.models.programUsers

			if (sourceLcId === targetLcId) {
				return fail(HTTP_STATUS_CODE.bad_request.status, 'Source and target Linkage Champion must differ')
			}

			const program = await this.checkProgramExists(tenantId, programId, programExternalId)
			if (!program) return fail(HTTP_STATUS_CODE.not_found.status, 'Program not found')
			const resolvedProgramId = programId || program._id.toString()
			const docQuery = (userId) => ({ userId: String(userId), tenantId, programId: resolvedProgramId })
			const findDoc = (userId) => Model.findOne(docQuery(userId)).lean()

			const sourceDoc = await findDoc(sourceLcId)
			if (!sourceDoc) {
				return fail(HTTP_STATUS_CODE.not_found.status, 'Source Linkage Champion not found in the programme')
			}

			// The target must be a Linkage Champion (org_admin): use the userExtension snapshot, else the user service
			let targetIsLc = false
			let targetUser = null
			const ext = await userExtensionQueries.findOne({ userId: targetLcId, tenantId }, ['metaInformation'])
			if (!ext) return fail(HTTP_STATUS_CODE.not_found.status, 'Target Linkage Champion profile not found')

			if (ext?.metaInformation) targetUser = toUserDetails(ext.metaInformation, targetLcId)

			const extRoles = ext?.metaInformation?.roles
			if (Array.isArray(extRoles) && extRoles.length) {
				targetIsLc = extRoles.includes('org_admin')
			}
			if (!targetIsLc) {
				return fail(HTTP_STATUS_CODE.not_found.status, 'Target is not a Linkage Champion of the tenant')
			}

			// A target LC without a document yet gets an empty one that inherits the source LC's chain
			let targetDoc = await findDoc(targetLcId)
			if (!targetDoc) {
				await Model.updateOne(
					docQuery(targetLcId),
					{
						$setOnInsert: {
							entities: [],
							overview: { assigned: 0 },
							status: 'ACTIVE',
							hierarchy: sourceDoc.hierarchy || [],
							orgId: sourceDoc.orgId,
							programExternalId: sourceDoc.programExternalId,
							createdAt: new Date(),
						},
					},
					{ upsert: true }
				)
				targetDoc = await findDoc(targetLcId)
			}

			// Supervisor callers may only move between LCs mapped to them
			if (supervisorId) {
				const lvl0 = (doc) => (doc.hierarchy || []).find((h) => h.level === 0)?.id
				if (
					String(lvl0(sourceDoc)) !== String(supervisorId) ||
					String(lvl0(targetDoc)) !== String(supervisorId)
				) {
					return fail(
						HTTP_STATUS_CODE.forbidden.status,
						'Both Linkage Champions must be mapped to the supervisor'
					)
				}
			}

			const newHierarchy = [
				{ level: 0, id: targetLcId },
				...(targetDoc.hierarchy || []).map((h) => ({ ...h, level: h.level + 1 })),
			]
			const moved = []
			const failed = []
			// mongoose 5 reports nModified, newer versions modifiedCount
			const changed = (r) => (r?.modifiedCount ?? r?.nModified ?? 0) > 0

			for (const participantId of participantIds) {
				let entity = null
				let oldHierarchy = null
				let pushedToTarget = false
				let revivedOnTarget = false
				let projectBackup = null
				let observationBackupIds = []
				const backupExternalId = `${batchId}-${sourceLcId}-${targetLcId}-${participantId}`
				try {
					const participantDoc = await findDoc(participantId)
					const current = await Model.findOne(
						{
							...docQuery(sourceLcId),
							entities: { $elemMatch: { userId: participantId, status: { $ne: 'REASSIGNED' } } },
						},
						{ 'entities.$': 1 }
					).lean()
					entity = current?.entities?.[0]
					if (!participantDoc || !entity) {
						failed.push({
							participantId,
							reason: 'Participant is not assigned to the source Linkage Champion',
						})
						continue
					}
					const alreadyInTarget = await Model.exists({
						...docQuery(targetLcId),
						entities: { $elemMatch: { userId: participantId, status: { $ne: 'REASSIGNED' } } },
					})
					if (alreadyInTarget) {
						failed.push({
							participantId,
							reason: 'Participant is already assigned to the target Linkage Champion',
						})
						continue
					}
					oldHierarchy = participantDoc.hierarchy || []

					if (!entity.entityId) throw new Error('Participant has no entityId')

					// 0a. observations and submissions first: if this fails nothing else has moved yet, so no project rollback
					const observations = await surveyService.reassignObservationCreator({
						tenantId,
						entityIds: [String(entity.entityId)],
						entityType: 'participant',
						externalId: backupExternalId,
						fromUserId: sourceLcId,
						toUserId: targetLcId,
					})
					if (!observations.success) {
						throw new Error(`Could not update observation submissions: ${observations.message}`)
					}
					observationBackupIds = observations.data?.backupIds || []

					// 0b. projects (reverts itself on failure; the catch below then hands the submissions back)
					projectBackup = await this._moveProjects({
						tenantId,
						entityId: String(entity.entityId),
						participantId,
						sourceLcId,
						targetLcId,
						targetUser,
					})

					// 1. target: push the entry; when an old REASSIGNED entry exists (participant came back) overwrite it
					const pushed = await Model.updateOne(
						{ ...docQuery(targetLcId), 'entities.userId': { $ne: participantId } },
						{ $push: { entities: entity }, $set: { updatedAt: new Date() } }
					)
					if (changed(pushed)) {
						pushedToTarget = true
					} else {
						const revived = await Model.updateOne(
							docQuery(targetLcId),
							{ $set: { 'entities.$[e]': entity, updatedAt: new Date() } },
							{ arrayFilters: [{ 'e.userId': participantId, 'e.status': 'REASSIGNED' }] }
						)
						if (!changed(revived))
							throw new Error('Could not add participant to the target Linkage Champion')
						revivedOnTarget = true
					}

					// 2. source: keep the entry as history
					await Model.updateOne(
						docQuery(sourceLcId),
						{ $set: { 'entities.$[e].status': 'REASSIGNED', updatedAt: new Date() } },
						{ arrayFilters: [{ 'e.userId': participantId, 'e.status': { $ne: 'REASSIGNED' } }] }
					)

					// 3. participant's own document
					await Model.updateOne(docQuery(participantId), {
						$set: { hierarchy: newHierarchy, updatedAt: new Date() },
					})
					// everything succeeded: the saved originals are no longer needed (a leftover one is harmless, see samiksha)
					if (observationBackupIds.length) {
						const committed = await surveyService.reassignObservationCreator({
							tenantId,
							commit: observationBackupIds,
						})
						if (!committed.success)
							console.error(
								'reassign: could not drop observation backup',
								backupExternalId,
								committed.message
							)
					}
					moved.push(participantId)
				} catch (err) {
					// compensating rollback for this participant only
					try {
						if (entity) {
							await Model.updateOne(
								docQuery(sourceLcId),
								{ $set: { 'entities.$[e].status': entity.status } },
								{ arrayFilters: [{ 'e.userId': participantId, 'e.status': 'REASSIGNED' }] }
							)
							if (pushedToTarget) {
								await Model.updateOne(docQuery(targetLcId), {
									$pull: { entities: { userId: participantId } },
								})
							} else if (revivedOnTarget) {
								await Model.updateOne(
									docQuery(targetLcId),
									{ $set: { 'entities.$[e].status': 'REASSIGNED' } },
									{ arrayFilters: [{ 'e.userId': participantId }] }
								)
							}
						}
						if (oldHierarchy)
							await Model.updateOne(docQuery(participantId), { $set: { hierarchy: oldHierarchy } })
						if (projectBackup) await this._revertProjects(projectBackup)
						// also covers a failed observation call: samiksha restored itself, a leftover backup is restored here
						const restored = await surveyService.reassignObservationCreator({
							tenantId,
							restore: [backupExternalId],
						})
						if (!restored.success) throw new Error(`observation restore failed: ${restored.message}`)
					} catch (rollbackError) {
						console.error('reassignParticipants rollback failed:', participantId, rollbackError.message)
					}
					failed.push({ participantId, reason: err.message || 'Reassignment failed' })
				}
			}

			if (moved.length) {
				for (const lcId of [sourceLcId, targetLcId]) {
					const doc = await findDoc(lcId)
					if (doc) await programUsersService._updateOverviewAsync(doc._id)
				}
			}

			return {
				success: true,
				status: HTTP_STATUS_CODE.ok.status,
				message: failed.length ? 'Participants reassigned partially' : 'Participants reassigned successfully',
				result: { moved, failed },
			}
		} catch (error) {
			console.error('reassignParticipants error:', error)
			return fail(HTTP_STATUS_CODE.internal_server_error.status, error.message || 'Internal server error')
		}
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
	/**
	 * Notify the manager about NEW assignments. A supervisor (tenant_admin) receiving coaches gets
	 * COACH_ASSIGNED_TO_SUPERVISOR; a coach (org_admin / Linkage Champion) receiving participants gets
	 * PARTICIPANTS_ASSIGNED. Other manager roles are not notified.
	 */
	static async notifyAssignment({ tenantId, orgId, manager, newlyAssigned }) {
		if (!manager || !newlyAssigned.length) return
		const roles = (manager.user_organizations?.[0]?.roles || []).map((r) => r.role.title)
		const base = { tenantCode: tenantId, orgCode: orgId, userIds: [manager.id] }
		if (roles.includes('tenant_admin')) {
			// One message per coach: the template names a single coach
			for (const coach of newlyAssigned) {
				await kafkaProducersHelper.pushNotificationRequest({
					...base,
					context: 'SUPERVISOR_NOTIFICATION',
					key: 'COACH_ASSIGNED_TO_SUPERVISOR',
					replacements: { coachName: coach.name },
				})
			}
		} else if (roles.includes('org_admin')) {
			await kafkaProducersHelper.pushNotificationRequest({
				...base,
				context: 'COACH_NOTIFICATION',
				key: 'PARTICIPANTS_ASSIGNED',
				replacements: { count: newlyAssigned.length },
			})
		}
	}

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

			// Who was already assigned to this manager, so only NEW assignments are notified
			const previouslyAssigned = new Set(
				(await programUsersService.getMyEntities(managerUserId, resolvedProgramId, tenantId)).map((d) =>
					String(d.userId)
				)
			)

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

			// Fire-and-forget: a notification problem must never fail the assignment
			this.notifyAssignment({
				tenantId,
				orgId,
				manager: usersData.find((u) => String(u.id) === String(managerUserId)),
				newlyAssigned: assignedUsersWithEntities.filter((u) => !previouslyAssigned.has(String(u.userId))),
			}).catch((err) => console.error('assignUsers notification failed:', err.message))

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
