/**
 * name : survey.js
 * author : Aman Jung Karki
 * Date : 21-Nov-2020
 * Description : Assessment service related information.
 */

//dependencies
const request = require('request')

const SURVEY_SERVICE_URL = process.env.SURVEY_SERVICE_URL
const SURVEY_SERVICE_URL_INTERNAL = process.env.SURVEY_SERVICE_URL_INTERNAL

/**
 * Create Child solutions for survey and observation
 * @function
 * @name importTemplateToSolution
 * @param {String} token - logged in user token.
 * @param {String} solutionId - parent solution id.
 * @param {String} programId- 	programId
 * @param {Object} payload - Body data
 * @param {Object} userDetails - user info
 * @param {String} solutionType -type of solution
 * @returns {JSON} - Create child solution from parent  solution.
 */
const importTemplateToSolution = function (token, solutionId, programId = '', payload = {}, userDetails, solutionType) {
	return new Promise(async (resolve, reject) => {
		try {
			//Build the endpoint and query
			let endpoint
			let url
			switch (solutionType) {
				case CONSTANTS.common.SURVEY:
					endpoint = CONSTANTS.endpoints.IMPORT_SURVEY_TEMPLATE
					url = `${SURVEY_SERVICE_URL}${endpoint}/${solutionId}` + `?appName=elevate&programId=${programId}`
					// Survey service expects payload inside `{ data: … }`
					break

				case CONSTANTS.common.OBSERVATION:
					endpoint = CONSTANTS.endpoints.CREATE_CHILD_OBSERVATION_SOLUTION
					url = `${SURVEY_SERVICE_URL}${endpoint}` + `?solutionId=${solutionId}`
					// Observation already wants the raw body
					break

				default:
					throw new Error('Invalid solutionType: use "survey" or "observation".')
			}
			const options = {
				headers: {
					'content-type': 'application/json',
					'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN,
				},
				json: payload,
			}
			//pass the user Token only for admin and orgAdmin
			let roles = userDetails?.userInformation?.roles ?? []
			if (roles && (roles.includes(CONSTANTS.common.ORG_ADMIN) || roles.includes(CONSTANTS.common.ADMIN_ROLE))) {
				_.assign(options.headers, {
					'x-auth-token': token,
				})
			}

			// Admin need extra headers
			if (roles && roles.includes(CONSTANTS.common.ADMIN_ROLE)) {
				_.assign(options.headers, {
					'admin-auth-token': process.env.ADMIN_AUTH_TOKEN,
					tenantId: userDetails.tenantAndOrgInfo.tenantId,
					orgId: userDetails.tenantAndOrgInfo.orgId.join(','),
				})
			}
			request.post(url, options, assessmentCallback)

			function assessmentCallback(err, data) {
				let result = {
					success: true,
				}
				if (err) {
					result.success = false
				} else {
					let response = data.body
					if (typeof response === CONSTANTS.common.OBJECT) {
						result = response
					} else {
						result = JSON.parse(response)
					}
					if (result.status === HTTP_STATUS_CODE['ok'].status) {
						result['data'] = response.result
					} else {
						result.success = false
					}
				}
				return resolve(result)
			}
		} catch (error) {
			return reject(error)
		}
	})
}
/**
 * Create get or create surveyDetails
 * @function
 * @name surveyDetails
 * @param {String} token - logged in user token.
 * @param {String} solutionId - child solution id.
 * @param {Object} bodyData - Body data
 * @returns {JSON} - survey create or details
 */
const surveyDetails = function (token, solutionId, bodyData, programId) {
	return new Promise(async (resolve, reject) => {
		try {
			let observationCreateUrl =
				SURVEY_SERVICE_URL + CONSTANTS.endpoints.SURVEY_DETAILS + '?solutionId=' + solutionId
			const options = {
				headers: {
					'content-type': 'application/json',
					'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN,
					'x-auth-token': token,
				},
				json: bodyData,
			}

			request.post(observationCreateUrl, options, assessmentCallback)

			function assessmentCallback(err, data) {
				let result = {
					success: true,
				}
				if (err) {
					result.success = false
				} else {
					let response = data.body
					if (response.status === HTTP_STATUS_CODE['ok'].status) {
						result['data'] = response.result
					} else {
						result.success = false
					}
				}
				return resolve(result)
			}
		} catch (error) {
			return reject(error)
		}
	})
}

/**
 * Fetches solution details based on a list of external solution IDs.
 * This is typically called after creating solutions, to populate the `solutionDetails`
 * key in task objects.
 * List of solutions
 * @function
 * @name listSolutions
 * @param {Array} solutionIds - solution external ids.
 * @param {String} token -userToken
 * @returns {JSON} - List of solutions
 */

const listSolutions = function (solutionIds, token, userDetails) {
	return new Promise(async (resolve, reject) => {
		try {
			const url = SURVEY_SERVICE_URL + CONSTANTS.endpoints.LIST_SOLUTIONS
			let options = {
				headers: {
					'content-type': 'application/json',
					'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN,
					'x-auth-token': token,
				},
				json: solutionIds,
			}
			let roles = userDetails?.userInformation?.roles ?? []
			// pass admin and tenant info in header  if user superAdmin
			if (roles && roles.includes(CONSTANTS.common.ADMIN_ROLE)) {
				_.assign(options.headers, {
					'admin-auth-token': process.env.ADMIN_AUTH_TOKEN,
					tenantId: userDetails.tenantAndOrgInfo.tenantId,
					orgId: userDetails.tenantAndOrgInfo.orgId.join(','),
				})
			}
			request.post(url, options, assessmentCallback)
			function assessmentCallback(err, data) {
				let result = {
					success: true,
				}

				if (err) {
					result.success = false
				} else {
					let response = data.body
					if (response.status === HTTP_STATUS_CODE['ok'].status) {
						result['data'] = response.result.data
					} else {
						result.success = false
					}
				}

				return resolve(result)
			}
		} catch (error) {
			return reject(error)
		}
	})
}

/**
 * Update solution
 * @function
 * @name updateSolution
 * @param {String} token - Logged in user token.
 * @param {Object} updateData - Data to update.
 * @param {Object} solutionExternalId -  ExternalId of solution.
 * @returns {JSON} - Update solutions.
 */

const updateSolution = function (token, updateData, solutionExternalId, userDetails) {
	return new Promise(async (resolve, reject) => {
		try {
			const url = SURVEY_SERVICE_URL + CONSTANTS.endpoints.UPDATE_SOLUTIONS + '/' + solutionExternalId

			const options = {
				headers: {
					'content-type': 'application/json',
					'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN,
					'x-auth-token': token,
				},
				json: updateData,
			}

			// pass admin and tenant info in header  if user superAdmin
			let roles = userDetails?.userInformation?.roles ?? []
			if (roles && roles.includes(CONSTANTS.common.ADMIN_ROLE)) {
				_.assign(options.headers, {
					'admin-auth-token': process.env.ADMIN_AUTH_TOKEN,
					tenantId: userDetails.tenantAndOrgInfo.tenantId,
					orgId: userDetails.tenantAndOrgInfo.orgId.join(','),
				})
			}
			request.post(url, options, assessmentCallback)

			function assessmentCallback(err, data) {
				let result = {
					success: true,
				}

				if (err) {
					result.success = false
				} else {
					let response = data.body
					if (response.status === HTTP_STATUS_CODE['ok'].status) {
						result['data'] = response.result
					} else {
						result.success = false
					}

					result['data'] = data.body
				}

				return resolve(result)
			}
		} catch (error) {
			return reject(error)
		}
	})
}

/**
 * Create observation
 * @function
 * @name createObservation
 * @param {String} token - logged in user token.
 * @param {String} solutionId - solution id.
 * @param {Object} data - body data
 * @param {Object} userRoleAndProfileInformation -userRoleInformation
 * @param {String} programId-programId
 * @returns {JSON} - Create observation.
 */

const createObservation = function (token, solutionId, data, userRoleAndProfileInformation = {}, programId) {
	return new Promise(async (resolve, reject) => {
		try {
			let createdObservationUrl =
				SURVEY_SERVICE_URL +
				CONSTANTS.endpoints.CREATE_OBSERVATIONS +
				'?solutionId=' +
				solutionId +
				'&programId=' +
				programId
			let options = {
				headers: {
					'content-type': 'application/json',
					'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN,
					'x-auth-token': token,
				},
				json: {
					data: data,
				},
			}

			if (userRoleAndProfileInformation && Object.keys(userRoleAndProfileInformation).length > 0) {
				options.json.userRoleAndProfileInformation = userRoleAndProfileInformation
			}

			request.post(createdObservationUrl, options, assessmentCallback)

			function assessmentCallback(err, data) {
				let result = {
					success: true,
				}

				if (err) {
					result.success = false
				} else {
					let response = data.body
					if (response.status === HTTP_STATUS_CODE['ok'].status) {
						result['data'] = response.result
					} else {
						result.success = false
						result.message = response.message
					}
				}

				return resolve(result)
			}
		} catch (error) {
			return reject(error)
		}
	})
}

/**
 * Calls the Survey Service to delete a survey or observation resource linked to a solution.
 *
 * @param {String} token - The user authentication token.
 * @param {String} solutionId - The ID of the solution (survey/observation) to be deleted.
 * @param {String} resourceType - Type of the resource being deleted ('solution', 'program', etc.).
 * @param {String} tenantId - Tenant identifier (used for multi-tenancy).
 * @param {String} orgId - Organization ID from where the deletion is triggered.
 *
 * @returns {Promise<Object>} - Result indicating success/failure and optional response data.
 */
const deleteSolutionResource = function (solutionIds, resourceType, tenantId, orgId, userId) {
	return new Promise(async (resolve, reject) => {
		try {
			// Construct the API URL to call the delete endpoint on the Survey Service
			let deleteSolutionResourceUrl =
				SURVEY_SERVICE_URL + CONSTANTS.endpoints.DELETE_SOLUTION_RESOURCE + '?type=' + resourceType
			// Prepare request headers with tokens and tenant info
			let options = {
				headers: {
					'content-type': 'application/json',
					'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN,
				},
				json: {
					solutionIds: solutionIds,
					tenantId: tenantId,
					orgId: orgId,
					deletedBy: userId,
				},
			}
			// Send a POST request to the Survey Service to delete the resource
			request.post(deleteSolutionResourceUrl, options, assessmentCallback)
			// Callback function to handle the response from the Survey Service
			function assessmentCallback(err, data) {
				let result = {
					success: true,
				}

				if (err) {
					result.success = false
				} else {
					let response = data.body
					// Check if the result status is HTTP 200 OK
					if (response.status === HTTP_STATUS_CODE['ok'].status) {
						result['data'] = response
					} else {
						result.success = false
					}
				}

				return resolve(result)
			}
		} catch (error) {
			return reject(error)
		}
	})
}

/**
 * @function programsDocument
 * @description Fetches program documents from the Survey Service API based on filter criteria.
 *              Makes a POST request with filter query and fields array, then returns the response.
 *
 * @param {Object} filterQuery - MongoDB-style filter query object used to filter program documents.
 * @param {Array<string>} fieldsArray - List of field names to include in the result.
 * @returns {Promise<Object>} Result indicating success/failure and optional response data.
 */
const programsDocument = function (filterQuery, fieldsArray) {
	return new Promise(async (resolve, reject) => {
		try {
			// Construct the URL for Survey Service API
			let programsDocumentUrl = SURVEY_SERVICE_URL + CONSTANTS.endpoints.FETCH_PROGRAM_DOCUMENT
			// Prepare request headers with authentication and body payload
			let options = {
				headers: {
					'content-type': 'application/json',
					'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN,
				},
				json: {
					filterQuery: filterQuery,
					fieldsArray: fieldsArray,
				},
			}
			// Send a POST request to the Survey Service
			request.post(programsDocumentUrl, options, programsDocumentCallback)
			// Callback function to handle the response from the Survey Service
			function programsDocumentCallback(err, data) {
				let result = {}

				if (err) {
					result.success = false
				} else {
					let response = data.body
					// Check if the result status is HTTP 200 OK
					if (response.status === HTTP_STATUS_CODE['ok'].status) {
						result = response.result
					} else {
						result.success = false
					}
				}

				return resolve(result)
			}
		} catch (error) {
			return reject(error)
		}
	})
}

/**
 * Hand the observation submissions created for the given entities over to another user (createdBy).
 * @function
 * @name reassignObservationCreator
 * @param {Object} data - { tenantId, entityIds, fromUserId, toUserId, submissionIds? }
 * @returns {Promise<Object>} { success, data: { matched, modified, submissionIds }, message }
 */
const reassignObservationCreator = function (data) {
	return new Promise((resolve) => {
		if (!SURVEY_SERVICE_URL_INTERNAL)
			return resolve({ success: false, message: 'SURVEY_SERVICE_URL_INTERNAL is not set' })
		request.post(
			SURVEY_SERVICE_URL_INTERNAL + CONSTANTS.endpoints.REASSIGN_OBSERVATION_CREATOR,
			{
				headers: {
					'content-type': 'application/json',
					'internal-access-token': process.env.INTERNAL_ACCESS_TOKEN,
				},
				json: data,
			},
			(err, res) => {
				if (err) return resolve({ success: false, message: err.message })
				const body = res?.body
				if (res.statusCode === 200 && body?.result) return resolve({ success: true, data: body.result })
				return resolve({ success: false, message: body?.message || `HTTP ${res?.statusCode}` })
			}
		)
	})
}

module.exports = {
	listSolutions: listSolutions,
	updateSolution: updateSolution,
	createObservation: createObservation,
	surveyDetails: surveyDetails,
	importTemplateToSolution: importTemplateToSolution,
	deleteSolutionResource: deleteSolutionResource,
	programsDocument: programsDocument,
	reassignObservationCreator: reassignObservationCreator,
}
