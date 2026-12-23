/**
 * name : UserExtension.js
 * author : PraveenDass
 * created-date : 26-Nov-2024
 * Description :  UserExtension Controller.
 */

const csv = require('csvtojson')
const userExtensionHelper = require(MODULES_BASE_PATH + '/userExtension/helper')

module.exports = class UserExtension extends Abstract {
	constructor() {
		super('user-extension')
	}

	static get name() {
		return 'userExtension'
	}

	/**
	 * Bulk upload user.
	 * @method
	 * @name bulkUpload
	 * @param {Object} req - request data.
	 * @param {Array} req.files.userRoles - userRoles data.
	 * @returns {CSV} user uploaded data.
	 */

	bulkUpload(req) {
		return new Promise(async (resolve, reject) => {
			try {
				let userRolesCSVData = await csv().fromString(req.files.userRoles.data.toString())

				if (!userRolesCSVData || userRolesCSVData.length < 1) {
					throw {
						status: HTTP_STATUS_CODE.bad_request.status,
						message: CONSTANTS.apiResponses.FILE_DATA_MISSING,
					}
				}

				const { tenantAndOrgInfo, userInformation } = req.userDetails

				let newUserRoleData = await userExtensionHelper.bulkCreateOrUpdate(
					userRolesCSVData,
					userInformation,
					tenantAndOrgInfo
				)

				if (!newUserRoleData?.length) {
					throw {
						status: HTTP_STATUS_CODE.bad_request.status,
						message: CONSTANTS.apiResponses.USER_ROLES_PROCESSING_FAILED,
					}
				}

				const fileName = `UserRole-Upload`
				let fileStream = new CSV_FILE_STREAM(fileName)
				let input = fileStream.initStream()

				;(async function () {
					await fileStream.getProcessorPromise()
					return resolve({
						isResponseAStream: true,
						fileNameWithPath: fileStream.fileNameWithPath(),
					})
				})()

				await Promise.all(
					newUserRoleData.map(async (userRole) => {
						input.push(userRole)
					})
				)

				input.push(null)
			} catch (error) {
				return reject({
					status: error.status || HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || HTTP_STATUS_CODE.internal_server_error.message,
					errorObject: error,
				})
			}
		})
	}

	/**
	 * update user extensions.
	 * @method
	 * @name update
	 * @param {Object} req - request data.
	 * @returns {Object} user extension data.
	 */

	/**
	* @api {post} /project/v1/userExtension/update?tenantId=shikshalokam&orgId=mys&userId=1
	* @apiVersion 1.0.0
	* @apiName update
	* @apiGroup User Extension
	* @apiParamExample {json} Request-Body:
	* {
		"data": [
			{
				"userId": 1,
				"programId": "686e16212cb81c0014a49111",
				"operation": "append",
				"roles": [
					"program_manager"
				]
			},
			{
				"userId": 456,
				"programId": "6825a30dc407a50014b6a73f",
				"operation": "append",
				"roles": [
					"program_manager",
					"mentee",
					"org_admin"
				]
			}
		]
	  }
	* @apiHeader {String} internal-access-token internal access token  
	* @apiHeader {String} X-auth-token Authenticity token
	* @apiHeader {String} admin-auth-token admin authentication token
	* @apiHeader {String} tenantId tenant Id
	* @apiHeader {String} orgId organization id
	* @apiSampleRequest /project/v1/userExtension/update
	* @apiUse successBody
	* @apiParamExample {json} Response:
	* {
		"message": "User extension updated successfully",
		"status": 200,
		"result": [
			{
			"success": true,
			"message": "User extension updated successfully",
			"userId": 456,
			"_id": "68d624bcb29ba75de094634e",
			"programId": "6825a30dc407a50014b6a73f",
			"roles": [
				"org_admin",
				"mentee"
			]
			}
		]
	  }
	*/

	update(req) {
		return new Promise(async (resolve, reject) => {
			try {
				const updateUserExtension = await userExtensionHelper.update(req.body.data, req.query)
				return resolve(updateUserExtension)
			} catch (error) {
				return reject({
					status: error.status || HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || HTTP_STATUS_CODE.internal_server_error.message,
					errorObject: error,
				})
			}
		})
	}

	/**
	 * Write-through of a user's profile into userExtension.metaInformation.
	 * Called by the portal AFTER user-service has been updated successfully.
	 * @method
	 * @name updateProfile
	 * @param {Object} req - request data.
	 * @param {Object} req.body - { userId, profile: { name, phone, province, site, work_provinces, work_sites, roles, ... } }
	 * @returns {Object} updated metaInformation
	 */
	updateProfile(req) {
		return new Promise(async (resolve, reject) => {
			try {
				const { userId, tenantId, entityId, entityType, profile } = req.body || {}
				if (!userId || !tenantId || !entityId || !profile || typeof profile !== 'object') {
					throw {
						status: HTTP_STATUS_CODE.bad_request.status,
						message: 'userId, tenantId, entityId and profile are required',
					}
				}
				const userInformation = req.body.userInformation || {}
				const doc = await userExtensionHelper.syncProfile(userId, tenantId, profile, {
					orgId: userInformation.organizationCode || userInformation.orgId,
					actor: userInformation.userId,
				})
				// the entity is already known here: store the link instead of looking it up
				await userExtensionHelper.saveEntityReference(userId, tenantId, entityId, entityType)
				return resolve({
					message: 'User profile synced successfully',
					result: { userId: doc?.userId, synced: true },
				})
			} catch (error) {
				return reject({
					status: error.status || HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || HTTP_STATUS_CODE.internal_server_error.message,
					errorObject: error,
				})
			}
		})
	}

	/**
	 * Link a user's entity (created in entity-management) to the user's userExtension document.
	 * Internal call from entity-management right after it creates the entity.
	 * @method
	 * @name linkEntity
	 * @param {Object} req - request data.
	 * @param {Object} req.body - { userId, tenantId, entityId, entityType }
	 * @returns {Object} link result
	 */
	linkEntity(req) {
		return new Promise(async (resolve, reject) => {
			try {
				const { userId, tenantId, entityId, entityType } = req.body || {}
				if (!userId || !tenantId || !entityId) {
					throw {
						status: HTTP_STATUS_CODE.bad_request.status,
						message: 'userId, tenantId and entityId are required',
					}
				}
				// make sure the doc exists (the user may have no userExtension yet), then store the link
				await userExtensionHelper.ensureExtension(userId, tenantId)
				await userExtensionHelper.saveEntityReference(userId, tenantId, entityId, entityType)
				return resolve({
					message: 'Entity linked to user successfully',
					result: { userId: String(userId), entityId: String(entityId), entityType },
				})
			} catch (error) {
				return reject({
					status: error.status || HTTP_STATUS_CODE.internal_server_error.status,
					message: error.message || HTTP_STATUS_CODE.internal_server_error.message,
					errorObject: error,
				})
			}
		})
	}
}
