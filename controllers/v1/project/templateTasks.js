/**
 * name : templateTasks.js
 * author : Aman
 * created-date : 22-July-2020
 * Description : Projects template tasks related information.
 */

// Dependencies
const csv = require('csvtojson')
const projectTemplateTasksHelper = require(MODULES_BASE_PATH + '/project/templateTasks/helper')

/**
 * ProjectTemplateTasks
 * @class
 */

module.exports = class ProjectTemplateTasks extends Abstract {
	/**
	 * @apiDefine errorBody
	 * @apiError {String} status 4XX,5XX
	 * @apiError {String} message Error
	 */

	/**
	 * @apiDefine successBody
	 *  @apiSuccess {String} status 200
	 * @apiSuccess {String} result Data
	 */

	constructor() {
		super('project-template-tasks')
	}

	/**
	 * @api {post} /project/v1/project/templateTasks/bulkCreate/:projectTemplateId
	 * Bulk create project template tasks.
	 * @apiVersion 1.0.0
	 * @apiGroup Project Template Tasks
	 * @apiParam {File} projectTemplateTasks Mandatory project template tasks file of type CSV.
	 * @apiSampleRequest /project/v1/project/templateTasks/bulkCreate/5f2adc57eb351a5a9c68f403
	 * @apiUse successBody
	 * @apiUse errorBody
	 */

	/**
	 * Upload project template tasks
	 * @method
	 * @name bulkCreate
	 * @returns {JSON} returns uploaded project templates.
	 */

	async bulkCreate(req) {
		return new Promise(async (resolve, reject) => {
			try {
				if (!req.files || !req.files.projectTemplateTasks) {
					return resolve({
						message: CONSTANTS.apiResponses.PROJECT_TEMPLATES_TASKS_CSV,
					})
				}

				const templateTasks = await csv().fromString(req.files.projectTemplateTasks.data.toString())

				const projectTemplateTasks = await projectTemplateTasksHelper.bulkCreate(
					templateTasks,
					req.params._id,
					req.userDetails,
					req.files.translationFiles
				)

				return resolve(projectTemplateTasks)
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
	 * @api {post} /project/v1/project/templateTasks/bulkUpdate/:projectTemplateId
	 * Bulk update project template tasks.
	 * @apiVersion 1.0.0
	 * @apiGroup Project Template Tasks
	 * @apiParam {File} projectTemplateTasks Mandatory project template tasks file of type CSV.
	 * @apiSampleRequest /project/v1/project/templateTasks/bulkUpdate/5f2adc57eb351a5a9c68f403
	 * @apiUse successBody
	 * @apiUse errorBody
	 */

	/**
	 * Upload project template tasks
	 * @method
	 * @name bulkUpdate
	 * @returns {JSON} returns uploaded project templates.
	 */

	async bulkUpdate(req) {
		return new Promise(async (resolve, reject) => {
			try {
				if (!req.files || !req.files.projectTemplateTasks) {
					return resolve({
						message: CONSTANTS.apiResponses.PROJECT_TEMPLATES_TASKS_CSV,
					})
				}

				const templateTasks = await csv().fromString(req.files.projectTemplateTasks.data.toString())

				const projectTemplateTasks = await projectTemplateTasksHelper.bulkUpdate(
					templateTasks,
					req.params._id,
					req.userDetails.userInformation.userId
				)

				return resolve(projectTemplateTasks)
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
    * @api {post} /project/v1/project/templateTasks/update/:taskId 
    * Update projects template.
    * @apiVersion 1.0.0
    * @apiGroup Project Template Tasks
    * @apiSampleRequest /project/v1/project/templateTasks/update/6006b5cca1a95727dbcdf648
    * @apiHeader {String} internal-access-token internal access token 
    * @apiHeader {String} X-authenticated-user-token Authenticity token  
    * @apiUse successBody
    * @apiUse errorBody
    * @apiParamExample {json} Response:
    * {
        "status": 200,
        "message": "template task updated successfully"
      }
    */

	/**
	 * Update project templates task
	 * @method
	 * @name update
	 * @returns {JSON} returns uploaded project template task.
	 */

	async update(req) {
		return new Promise(async (resolve, reject) => {
			try {
				let projectTemplateTask = await projectTemplateTasksHelper.update(
					req.params._id,
					req.body,
					req.userDetails
				)

				projectTemplateTask.result = projectTemplateTask.data

				return resolve(projectTemplateTask)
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
	 * @api {post} /project/v1/project/templateTasks/create/:projectTemplateId
	 * Add one simple task at the end of a project template. Only projects created after this get it.
	 * Extra body keys are saved in the task's metaInformation.
	 * @apiVersion 1.0.0
	 * @apiGroup Project Template Tasks
	 * @apiHeader {String} internal-access-token internal access token
	 * @apiHeader {String} X-auth-token Authenticity token
	 * @apiSampleRequest /project/v1/project/templateTasks/create/5f2adc57eb351a5a9c68f403
	 * @apiParamExample {json} Request:
	 * { "name": "Organize the Digital Skills Training", "description": "...", "buttonLabel": "Schedule" }
	 * @apiUse successBody
	 * @apiUse errorBody
	 */

	/**
	 * Create a project template task
	 * @method
	 * @name create
	 * @returns {JSON} returns created project template task.
	 */

	async create(req) {
		return new Promise(async (resolve, reject) => {
			try {
				let projectTemplateTask = await projectTemplateTasksHelper.create(
					req.params._id,
					req.body,
					req.userDetails
				)

				projectTemplateTask.result = projectTemplateTask.data

				return resolve(projectTemplateTask)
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
