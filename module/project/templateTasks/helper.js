/**
 * name : helper.js
 * author : Aman
 * created-date : 22-July-2020
 * Description : Project templates tasks helper functionality.
 */

/**
 * ProjectTemplateTasksHelper
 * @class
 */

// Dependencies
const learningResourcesHelper = require(MODULES_BASE_PATH + '/learningResources/helper')
const projectTemplateTaskQueries = require(DB_QUERY_BASE_PATH + '/projectTemplateTask')
const projectTemplateQueries = require(DB_QUERY_BASE_PATH + '/projectTemplates')
const solutionsQueries = require(DB_QUERY_BASE_PATH + '/solutions')
const surveyService = require(SERVICES_BASE_PATH + '/survey')

module.exports = class ProjectTemplateTasksHelper {
	/**
	 * Extract csv information.
	 * @method
	 * @name extractCsvInformation
	 * @param {Array} csvData - csv data.
	 * @param {String} projectTemplateId - project template id.
	 * @returns {Array} Lists of tasks.
	 */

	static extractCsvInformation(csvData, projectTemplateId, userToken, userDetails) {
		return new Promise(async (resolve, reject) => {
			try {
				let taskIds = []
				let solutionIds = []
				let systemId = false
				let solutionExists = false
				let projectSolutionIds = []
				csvData.forEach((data) => {
					let parsedData = UTILS.valueParser(data)
					if (parsedData._SYSTEM_ID) {
						taskIds.push(parsedData._SYSTEM_ID)
						systemId = true
					} else {
						taskIds.push(parsedData.externalId)
					}
					// Imporovemnt-project needs to query projectService db and other solutions like obs/survey needs to query samiksha DB so we are pusing solutionIds to two diff array
					if (parsedData.solutionId && parsedData.solutionId !== '') {
						solutionExists = true
						if (
							parsedData.solutionType &&
							parsedData.solutionType === CONSTANTS.common.IMPROVEMENT_PROJECT
						) {
							projectSolutionIds.push(parsedData.solutionId)
						} else {
							solutionIds.push(parsedData.solutionId)
						}
					}
				})

				let tasks = {}

				if (taskIds.length > 0) {
					let filterData = {}

					if (systemId) {
						filterData = {
							_id: { $in: taskIds },
						}
					} else {
						filterData = {
							externalId: { $in: taskIds },
						}
					}

					let tasksData = await projectTemplateTaskQueries.taskDocuments(filterData, [
						'_id',
						'children',
						'externalId',
						'projectTemplateId',
						'parentId',
						'taskSequence',
						'hasSubTasks',
					])
					if (tasksData.length > 0) {
						tasksData.forEach((task) => {
							if (systemId) {
								tasks[task._id.toString()] = task
							} else {
								tasks[task.externalId] = task
							}
						})
					}
				}

				let projectTemplate = await projectTemplateQueries.templateDocument(
					{
						status: CONSTANTS.common.PUBLISHED,
						_id: projectTemplateId,
					},
					['_id', 'entityType', 'externalId', 'taskSequence']
				)

				if (!projectTemplate.length > 0) {
					throw {
						message: CONSTANTS.apiResponses.PROJECT_TEMPLATE_NOT_FOUND,
						status: HTTP_STATUS_CODE.bad_request.status,
					}
				}

				// if( solutionExists && !projectTemplate[0].entityType ) {
				//     throw {
				//         message : CONSTANTS.apiResponses.ENTITY_TYPE_NOT_FOUND_IN_TEMPLATE,
				//         status : HTTP_STATUS_CODE.bad_request.status
				//     }
				// }

				let solutionData = {}
				if (solutionIds.length > 0 || projectSolutionIds.length > 0) {
					let solutions = []

					if (projectSolutionIds && projectSolutionIds.length > 0) {
						solutions = await projectTemplateQueries.templateDocument({
							externalId: { $in: projectSolutionIds },
						})
					}

					if (solutionIds && solutionIds.length > 0) {
						let fetchedSolutions = await surveyService.listSolutions(
							{ externalId: { $in: solutionIds } },
							userToken,
							userDetails
						)
						if (!fetchedSolutions?.success || !fetchedSolutions?.data?.length > 0) {
							throw {
								message: CONSTANTS.apiResponses.SOLUTION_NOT_FOUND,
								status: HTTP_STATUS_CODE.bad_request.status,
							}
						}
						solutions = [...solutions, ...fetchedSolutions.data] // Merge both
					}

					if (!solutions.length > 0) {
						throw {
							message: CONSTANTS.apiResponses.SOLUTION_NOT_FOUND,
							status: HTTP_STATUS_CODE.bad_request.status,
						}
					}

					if (solutions && Object.keys(solutions).length > 0) {
						solutions.forEach((solution) => {
							if (!solutionData[solution.externalId]) {
								solutionData[solution.externalId] = solution
							}
						})
					}
				}
				return resolve({
					success: true,
					data: {
						tasks: tasks,
						template: projectTemplate[0],
						solutionData: solutionData,
					},
				})
			} catch (error) {
				return resolve({
					message: error.message,
					success: false,
					status: error.status ? error.status : HTTP_STATUS_CODE.internal_server_error.status,
				})
			}
		})
	}

	/**
	 * Create a task.
	 * @method
	 * @name createOrUpdateTask
	 * @param {Object} data - task data.
	 * @param {String} templateId - template task id
	 * @param {Object} solutionData - solution data
	 * @param {String} [update = false]
	 * @param {Object} translationData - translation data object
	 * @param {Number} taskNo - task number
	 * @returns {Array} Create or update a task.
	 */

	static createOrUpdateTask(
		data,
		template,
		solutionData,
		update = false,
		translationData = {},
		taskNo,
		userToken,
		userDetails
	) {
		return new Promise(async (resolve, reject) => {
			try {
				let parsedData = data

				let allValues = {
					type: parsedData.type,
				}
				let solutionTypes = [
					CONSTANTS.common.ASSESSMENT,
					CONSTANTS.common.OBSERVATION,
					CONSTANTS.common.IMPROVEMENT_PROJECT,
					CONSTANTS.common.SURVEY,
				]

				if (allValues.type === CONSTANTS.common.CONTENT) {
					let learningResources = await learningResourcesHelper.extractLearningResourcesFromCsv(parsedData)

					allValues.learningResources = learningResources.data
				} else if (
					solutionTypes.includes(allValues.type) &&
					!UTILS.convertStringToBoolean(parsedData.isAnExternalTask)
				) {
					allValues.solutionDetails = {}
					if (parsedData.solutionType && parsedData.solutionType !== '') {
						allValues.solutionDetails.type = parsedData.solutionType
					} else {
						parsedData.STATUS = CONSTANTS.apiResponses.REQUIRED_SOLUTION_TYPE
					}

					if (solutionData[parsedData.solutionId].type === CONSTANTS.common.OBSERVATION) {
						if (parsedData.solutionSubType && parsedData.solutionSubType !== '') {
							allValues.solutionDetails.subType = parsedData.solutionSubType
						} else {
							parsedData.STATUS = CONSTANTS.apiResponses.REQUIRED_SOLUTION_SUB_TYPE
						}
					}

					if (parsedData.solutionId && parsedData.solutionId !== '') {
						if (!solutionData[parsedData.solutionId]) {
							parsedData.STATUS = CONSTANTS.apiResponses.SOLUTION_NOT_FOUND
						} else {
							//Match type of solutionData and csv data
							if (
								solutionData[parsedData.solutionId].type !== allValues.solutionDetails.type &&
								!parsedData.solutionType
							) {
								parsedData.STATUS = CONSTANTS.apiResponses.SOLUTION_TYPE_MIS_MATCH
							}
							if (
								parsedData.solutionType === CONSTANTS.common.OBSERVATION &&
								solutionData[parsedData.solutionId].entityType !== allValues.solutionDetails.subType
							) {
								parsedData.STATUS = CONSTANTS.apiResponses.SOLUTION_SUB_TYPE_MIS_MATCH
							}
							if (
								template.entityType &&
								parsedData.solutionType === CONSTANTS.common.OBSERVATION &&
								template.entityType !== solutionData[parsedData.solutionId].entityType
							) {
								parsedData.STATUS = CONSTANTS.apiResponses.MIS_MATCHED_PROJECT_AND_TASK_ENTITY_TYPE
							} else {
								let projectionFields = _solutionDocumentProjectionFieldsForTask()
								allValues.solutionDetails['minNoOfSubmissionsRequired'] =
									CONSTANTS.common.DEFAULT_SUBMISSION_REQUIRED

								if (
									parsedData.minNoOfSubmissionsRequired &&
									parsedData.minNoOfSubmissionsRequired != ''
								) {
									// minNoOfSubmissionsRequired present in csv
									if (
										parsedData.minNoOfSubmissionsRequired >
											CONSTANTS.common.DEFAULT_SUBMISSION_REQUIRED &&
										solutionData[parsedData.solutionId].type === CONSTANTS.common.OBSERVATION
									) {
										if (solutionData[parsedData.solutionId].allowMultipleAssessemts) {
											allValues.solutionDetails['minNoOfSubmissionsRequired'] =
												parsedData.minNoOfSubmissionsRequired
										}
									}
								} else {
									// minNoOfSubmissionsRequired not present in csv
									if (solutionData[parsedData.solutionId].minNoOfSubmissionsRequired) {
										projectionFields.push('minNoOfSubmissionsRequired')
									}
								}

								Object.assign(
									allValues.solutionDetails,
									_.pick(solutionData[parsedData.solutionId], projectionFields)
								)
							}
						}
					} else {
						parsedData.STATUS = CONSTANTS.apiResponses.REQUIRED_SOLUTION_ID
					}
					if (parsedData.solutionType === CONSTANTS.common.IMPROVEMENT_PROJECT) {
						// adding projectTemplateDetails for task
						let projectTemplateDetails = {
							subType: parsedData.solutionSubType,
							type: parsedData.solutionType,
							_id: solutionData[parsedData.solutionId]._id,
							externalId: parsedData.solutionId,
							name: solutionData[parsedData.solutionId].name,
							isReusable: solutionData[parsedData.solutionId].isReusable,
						}
						allValues.projectTemplateDetails = projectTemplateDetails
						delete allValues.solutionDetails
					} else {
						// adding solutionDetails for task
						let solutionDetails = {
							subType: parsedData.solutionSubType,
							type: parsedData.solutionType,
							_id: solutionData[parsedData.solutionId]._id,
							externalId: parsedData.solutionId,
							name: solutionData[parsedData.solutionId].name,
							isReusable: solutionData[parsedData.solutionId].isReusable,
						}
						//Adding minNumberOfSubmission only for observation
						if (parsedData.solutionType === CONSTANTS.common.OBSERVATION) {
							solutionDetails.minNoOfSubmissionsRequired = parsedData.minNoOfSubmissionsRequired
						}
						allValues.solutionDetails = solutionDetails
					}
				}

				allValues.projectTemplateId = template._id
				allValues.projectTemplateExternalId = template.externalId

				let templateTaskSchema = schemas['project-template-tasks'].schema

				let templateTasksData = Object.keys(templateTaskSchema)
				let booleanData = UTILS.getAllBooleanDataFromModels(templateTaskSchema)
				let metaInformation = {}

				Object.keys(parsedData).forEach((eachParsedData) => {
					if (templateTasksData.includes(eachParsedData) && !allValues[eachParsedData]) {
						if (booleanData.includes(eachParsedData)) {
							if (parsedData[eachParsedData] !== '') {
								allValues[eachParsedData] = UTILS.convertStringToBoolean(parsedData[eachParsedData])
							}
						} else {
							allValues[eachParsedData] = parsedData[eachParsedData]
						}
					} else if (
						!templateTasksData.includes(eachParsedData) &&
						!eachParsedData.startsWith('learningResources') &&
						!eachParsedData.startsWith('solution')
					) {
						// If the key is not in the model, add it to metaInformation
						metaInformation[eachParsedData] = parsedData[eachParsedData]
					}
				})

				// Add metaInformation to allValues if it's not empty
				if (Object.keys(metaInformation).length > 0) {
					allValues.metaInformation = metaInformation
				}

				// add tranlsation data
				let translations = {}

				// iterate over each language
				Object.keys(translationData).forEach((key) => {
					if (!(key == 'en')) {
						const data = translationData[key]

						// iterate over the fields in each language
						Object.keys(data).forEach((item) => {
							const fieldSegments = item.split('.')
							// add the translated data to translations
							if (fieldSegments[0].includes(`projectTemplateTask${taskNo}`)) {
								const requiredModelField = fieldSegments[fieldSegments.length - 1]
								translations[key] = translations[key] || {}
								if (['name', 'description'].includes(requiredModelField)) {
									translations[key][requiredModelField] =
										translations[key][requiredModelField] || data[item]
								} else if (fieldSegments.some((segement) => segement.includes('learningResources'))) {
									if (fieldSegments[1].includes(`T${taskNo}R`)) {
										translations[key]['learningResources'] =
											translations[key]['learningResources'] || {}
										translations[key]['learningResources'][requiredModelField] =
											translations[key]['learningResources'][requiredModelField] || []
										translations[key]['learningResources'][requiredModelField].push(data[item])
									}
								}
							}
						})
					}
				})

				allValues.translations = translations

				if (!parsedData.STATUS) {
					let taskData = {}

					if (!update) {
						taskData = await projectTemplateTaskQueries.createTemplateTask(allValues)
						if (!taskData._id) {
							parsedData.STATUS = CONSTANTS.apiResponses.PROJECT_TEMPLATE_TASKS_NOT_CREATED
						} else {
							parsedData._SYSTEM_ID = taskData._id
							parsedData.STATUS = CONSTANTS.apiResponses.SUCCESS
						}
					} else {
						taskData = await projectTemplateTaskQueries.findOneAndUpdate(
							{
								_id: parsedData._SYSTEM_ID,
							},
							{
								$set: allValues,
							}
						)

						parsedData.STATUS = CONSTANTS.apiResponses.SUCCESS
					}

					if (taskData._id) {
						if (parsedData.hasAParentTask === 'YES') {
							let parentTask = await projectTemplateTaskQueries.findOneAndUpdate(
								{
									externalId: parsedData.parentTaskId,
								},
								{
									$addToSet: {
										children: taskData._id,
									},
									$set: {
										hasSubTasks: true,
									},
								},
								{
									returnOriginal: true,
								}
							)

							if (parentTask._id) {
								let visibleIf = []

								let operator =
									parsedData['parentTaskOperator'] === 'EQUALS'
										? '==='
										: parsedData['parentQuestionOperator']

								visibleIf.push({
									operator: operator,
									_id: parentTask._id,
									value: parsedData.parentTaskValue,
								})

								await projectTemplateTaskQueries.findOneAndUpdate(
									{
										_id: taskData._id,
									},
									{
										$set: {
											parentId: parentTask._id,
											visibleIf: visibleIf,
										},
									}
								)

								if (update) {
									parsedData._parentTaskId = parentTask._id
								}
							}
						}

						//update solution project key
						if (
							[
								CONSTANTS.common.OBSERVATION,
								CONSTANTS.common.SURVEY,
								CONSTANTS.common.IMPROVEMENT_PROJECT,
							].includes(taskData.type) &&
							taskData.solutionDetails &&
							taskData.solutionDetails._id
						) {
							let updateSolutionObj = {}

							updateSolutionObj['referenceFrom'] = CONSTANTS.common.PROJECT
							updateSolutionObj['project'] = {
								_id: template._id.toString(),
								taskId: taskData._id.toString(),
							}
							updateSolutionObj['isExternalProgram'] = parsedData?.isExternalProgram
								? parsedData.isExternalProgram
								: true

							if (taskData.type === CONSTANTS.common.IMPROVEMENT_PROJECT) {
								await solutionsQueries.updateSolutionDocument(
									{
										_id: new ObjectId(taskData.solutionDetails._id),
									},
									updateSolutionObj,
									{ new: true }
								)
							} else {
								let solutionUpdated = await surveyService.updateSolution(
									userToken,
									updateSolutionObj,
									taskData.solutionDetails.externalId,
									userDetails
								)
								if (!solutionUpdated.success) {
									throw {
										status: HTTP_STATUS_CODE.bad_request.status,
										message: CONSTANTS.apiResponses.SOLUTION_NOT_UPDATED,
									}
								}
							}
						}

						//update project template
						await projectTemplateQueries.updateProjectTemplateDocument(
							{ _id: template._id },
							{ $addToSet: { tasks: ObjectId(taskData._id) } }
						)
					}
				}
				return resolve(_.omit(parsedData, ['createdBy', 'updatedBy']))
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Bulk create project template tasks.
	 * @method
	 * @name bulkCreate
	 * @param {Array} tasks - csv tasks data.
	 * @param {String} projectTemplateId - project template id.
	 * @param {String} userId - user logged in id.
	 * @param {Object} translationFile - translation files
	 * @returns {Object} Bulk create project template tasks.
	 */

	static bulkCreate(tasks, projectTemplateId, userDetails, translationFiles = {}) {
		return new Promise(async (resolve, reject) => {
			try {
				const fileName = `create-project-template-tasks`
				let fileStream = new CSV_FILE_STREAM(fileName)
				let input = fileStream.initStream()
				;(async function () {
					await fileStream.getProcessorPromise()
					return resolve({
						isResponseAStream: true,
						fileNameWithPath: fileStream.fileNameWithPath(),
					})
				})()

				let csvData = await this.extractCsvInformation(
					tasks,
					projectTemplateId,
					userDetails.userToken,
					userDetails
				)
				if (!csvData.success) {
					return resolve(csvData)
				}
				// convert the translation files
				let translationDataObject = {}
				if (Object.keys(translationFiles).length > 0) {
					translationDataObject = JSON.parse(translationFiles.data.toString())
				}

				let pendingItems = []
				let taskSequence =
					csvData.data.template.taskSequence && csvData.data.template.taskSequence.length > 0
						? csvData.data.template.taskSequence
						: []

				let checkMandatoryTask = []
				let subTaskIds = []

				let tenantId = userDetails.tenantAndOrgInfo.tenantId
				for (let task = 0; task < tasks.length; task++) {
					let isTaskValid = await projectTemplateQueries.templateDocument({
						_id: projectTemplateId,
						tenantId,
					})

					if (!isTaskValid || !(isTaskValid.length > 0)) {
						throw {
							status: HTTP_STATUS_CODE.bad_request.status,
							message: CONSTANTS.apiResponses.INVALID_TASK_DATA,
						}
					}

					let currentData = UTILS.valueParser(tasks[task])
					currentData['tenantId'] = userDetails.tenantAndOrgInfo.tenantId
					currentData['orgId'] = userDetails.tenantAndOrgInfo.orgId[0]

					currentData.createdBy = currentData.updatedBy = userDetails.userInformation.userId

					if (currentData.isDeletable != '' && currentData.isDeletable === 'TRUE') {
						checkMandatoryTask.push(currentData.externalId)
					}

					if (currentData['hasAParentTask'] === 'YES' && !csvData.data.tasks[currentData.parentTaskId]) {
						pendingItems.push(currentData)
						subTaskIds.push(task + 1)
					} else {
						if (csvData.data.tasks[currentData.externalId]) {
							currentData._SYSTEM_ID = CONSTANTS.apiResponses.PROJECT_TEMPLATE_TASK_EXISTS
							input.push(currentData)
						} else {
							delete currentData._arrayFields
							let createdTask = await this.createOrUpdateTask(
								currentData,
								csvData.data.template,
								csvData.data.solutionData,
								false,
								translationDataObject,
								task + 1,
								userDetails.userToken,
								userDetails
							)

							if (createdTask._SYSTEM_ID != '') {
								taskSequence.push(createdTask.externalId)
							}

							input.push(createdTask)
						}
					}
				}

				let childTaskSequence = {}
				if (pendingItems && pendingItems.length > 0) {
					for (let item = 0; item < pendingItems.length; item++) {
						let currentData = pendingItems[item]

						currentData.createdBy = currentData.updatedBy = userDetails.userInformation.userId

						if (csvData.data.tasks[currentData.externalId]) {
							currentData._SYSTEM_ID = CONSTANTS.apiResponses.PROJECT_TEMPLATE_TASK_EXISTS
							input.push(currentData)
						} else {
							let createdTask = await this.createOrUpdateTask(
								currentData,
								csvData.data.template,
								csvData.data.solutionData,
								false,
								translationDataObject,
								subTaskIds[item],
								userDetails.userToken,
								userDetails
							)

							if (createdTask._SYSTEM_ID != '') {
								if (!childTaskSequence.hasOwnProperty(currentData.parentTaskId)) {
									childTaskSequence[currentData.parentTaskId] = new Array()
								}
								childTaskSequence[currentData.parentTaskId].push(currentData.externalId)
							}

							input.push(createdTask)
						}
					}
				}

				if (taskSequence && taskSequence.length > 0) {
					await projectTemplateQueries.updateProjectTemplateDocument(
						{ _id: ObjectId(projectTemplateId) },
						{ $set: { taskSequence: taskSequence } }
					)
				}

				if (childTaskSequence && Object.keys(childTaskSequence).length > 0) {
					for (let pointerToTask in childTaskSequence) {
						await projectTemplateTaskQueries.updateTaskDocument(
							{ externalId: pointerToTask },
							{ $set: { taskSequence: childTaskSequence[pointerToTask] } }
						)
					}
				}

				if (checkMandatoryTask && checkMandatoryTask.length > 0) {
					await this.checkAndUpdateParentTaskmandatory(checkMandatoryTask)
				}

				input.push(null)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Bulk update project template tasks.
	 * @method
	 * @name bulkUpdate
	 * @param {Array} tasks - csv tasks data.
	 * @param {String} projectTemplateId - project template id.
	 * @param {String} userId - user logged in id.
	 * @returns {Object} Bulk update project template tasks.
	 */

	static bulkUpdate(tasks, projectTemplateId, userId) {
		return new Promise(async (resolve, reject) => {
			try {
				const fileName = `update-project-template-tasks`
				let fileStream = new CSV_FILE_STREAM(fileName)
				let input = fileStream.initStream()

				;(async function () {
					await fileStream.getProcessorPromise()
					return resolve({
						isResponseAStream: true,
						fileNameWithPath: fileStream.fileNameWithPath(),
					})
				})()

				let csvData = await this.extractCsvInformation(tasks, projectTemplateId)

				if (!csvData.success) {
					return resolve(csvData)
				}

				let tasksData = Object.values(csvData.data.tasks)

				if (csvData.data.tasks && tasksData.length > 0) {
					tasksData.forEach((task) => {
						if (task.children && task.children.length > 0) {
							task.children.forEach((children) => {
								if (csvData.data.tasks[children.toString()]) {
									csvData.data.tasks[children.toString()].parentTaskId = task._id.toString()
								}
							})
						}
					})
				}

				let updateChildTaskSequence = {}
				let updateTemplateTaskSequence = new Array()
				let checkMandatoryTask = []
				for (let task = 0; task < tasks.length; task++) {
					let currentData = UTILS.valueParser(tasks[task])

					if (
						!currentData._SYSTEM_ID ||
						!currentData._SYSTEM_ID === '' ||
						!csvData.data.tasks[currentData['_SYSTEM_ID']]
					) {
						currentData.STATUS = CONSTANTS.apiResponses.INVALID_TASK_ID
						input.push(currentData)
						continue
					}

					currentData.updatedBy = userId

					if (currentData.isDeletable != '' && currentData.isDeletable === 'TRUE') {
						checkMandatoryTask.push(currentData.externalId)
					}

					let createdTask = await this.createOrUpdateTask(
						_.omit(currentData, ['STATUS']),
						csvData.data.template,
						csvData.data.solutionData,
						true
					)

					if (createdTask._SYSTEM_ID != '') {
						if (currentData.parentTaskId != '') {
							if (!updateChildTaskSequence.hasOwnProperty(currentData.parentTaskId)) {
								updateChildTaskSequence[currentData.parentTaskId] = new Array()
							}

							updateChildTaskSequence[currentData.parentTaskId].push(currentData.externalId)
						} else {
							updateTemplateTaskSequence.push(currentData.externalId)
						}
					}

					if (
						csvData.data.tasks[currentData._SYSTEM_ID].parentId &&
						csvData.data.tasks[currentData._SYSTEM_ID].parentId.toString() !==
							createdTask._parentTaskId.toString()
					) {
						await projectTemplateTaskQueries.findOneAndUpdate(
							{
								_id: csvData.data.tasks[currentData._SYSTEM_ID].parentId,
							},
							{
								$pull: { children: ObjectId(currentData._SYSTEM_ID) },
							}
						)
					}

					input.push(createdTask)
				}

				let checkTemplateTaskSequence = true
				let templateTaskSequence = csvData.data.template.taskSequence

				if (templateTaskSequence) {
					checkTemplateTaskSequence = _.isEqual(templateTaskSequence, updateTemplateTaskSequence)
				}

				if (
					updateTemplateTaskSequence &&
					updateTemplateTaskSequence.length > 0 &&
					checkTemplateTaskSequence == false
				) {
					await projectTemplateQueries.updateProjectTemplateDocument(
						{ _id: ObjectId(projectTemplateId) },
						{ $set: { taskSequence: updateTemplateTaskSequence } }
					)
				}

				if (updateChildTaskSequence && Object.keys(updateChildTaskSequence).length > 0) {
					for (let pointerToTask in updateChildTaskSequence) {
						await projectTemplateTaskQueries.updateTaskDocument(
							{ externalId: pointerToTask },
							{ $set: { taskSequence: updateChildTaskSequence[pointerToTask] } }
						)
					}
				}

				if (checkMandatoryTask && checkMandatoryTask.length > 0) {
					await this.checkAndUpdateParentTaskmandatory(checkMandatoryTask)
				}

				input.push(null)
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * check parent task is mandatory.
	 * @method
	 * @name checkAndUpdateParentTaskmandatory
	 * @param {Array} mandatoryTask - task external Ids.
	 * @returns {Object} tasks.
	 */

	static checkAndUpdateParentTaskmandatory(taskIds = []) {
		return new Promise(async (resolve, reject) => {
			try {
				let updateParentTask = []

				let taskData = await projectTemplateTaskQueries.taskDocuments(
					{ externalId: { $in: taskIds }, hasSubTasks: true },
					['children']
				)

				if (taskData && taskData.length > 0) {
					for (let eachTask = 0; eachTask < taskData.length; eachTask++) {
						let currentTask = taskData[eachTask]
						if (currentTask.children && currentTask.children.length > 0) {
							let childTasks = await projectTemplateTaskQueries.taskDocuments(
								{ _id: { $in: currentTask.children } },
								['isDeletable', 'parentId']
							)

							if (childTasks && childTasks.length > 0) {
								childTasks.forEach((eachChildTask) => {
									if (eachChildTask.isDeletable === false && eachChildTask.parentId != '') {
										updateParentTask.push(eachChildTask.parentId)
									}
								})
							}
						}
					}

					if (updateParentTask && updateParentTask.length > 0) {
						let updatedTasks = await projectTemplateTaskQueries.updateTaskDocument(
							{ _id: { $in: updateParentTask } },
							{ $set: { isDeletable: false } }
						)
					}
				}

				return resolve({
					success: true,
					message: CONSTANTS.apiResponses.TASKS_MARKED_AS_ISDELETABLE_FALSE,
					data: updateParentTask,
				})
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Task update.
	 * @method
	 * @name update
	 * @param {String} taskId - Task id.
	 * @param {Object} taskData - template task updation data
	 * @param {Object} userDetails - logged in user id.
	 * @returns {Array} Project templates task data.
	 */

	static update(taskId, taskData, userDetails) {
		return new Promise(async (resolve, reject) => {
			try {
				let findQuery = {}
				const userId = userDetails.userInformation.userId
				const tenantId = userDetails.tenantAndOrgInfo.tenantId

				findQuery['tenantId'] = tenantId

				let validateTaskId = UTILS.isValidMongoId(taskId)

				if (validateTaskId) {
					findQuery['_id'] = taskId
				} else {
					findQuery['externalId'] = taskId
				}

				let taskDocument = await projectTemplateTaskQueries.taskDocuments(findQuery, ['_id'])

				if (!taskDocument.length > 0) {
					throw {
						status: HTTP_STATUS_CODE.bad_request.status,
						message: CONSTANTS.apiResponses.PROJECT_TEMPLATE_TASKS_NOT_FOUND,
					}
				}

				let updateObject = {
					$set: {},
				}

				delete taskData['tenantId']
				delete taskData['orgId']

				let taskUpdateData = taskData

				Object.keys(taskUpdateData).forEach((updationData) => {
					updateObject['$set'][updationData] = taskUpdateData[updationData]
				})

				updateObject['$set']['updatedBy'] = userId

				let taskUpdatedData = await projectTemplateTaskQueries.findOneAndUpdate(
					{
						_id: taskDocument[0]._id,
						tenantId,
					},
					updateObject,
					{ new: true }
				)

				if (!taskUpdatedData._id) {
					throw {
						message: CONSTANTS.apiResponses.TEMPLATE_TASK_NOT_UPDATED,
					}
				}

				return resolve({
					success: true,
					data: taskUpdatedData,
					message: CONSTANTS.apiResponses.PROJECT_TEMPLATE_TASK_UPDATED,
				})
			} catch (error) {
				return reject(error)
			}
		})
	}

	/**
	 * Add one simple task at the end of a project template (same as one CSV row of bulkCreate).
	 * Only projects created after this get it; existing projects keep their copied tasks.
	 * @method
	 * @name create
	 * @param {String} templateId - project template _id
	 * @param {Object} body - name, description and any extra task data (saved in metaInformation)
	 * @param {Object} userDetails - logged in user details
	 * @returns {Object} created task
	 */
	static async create(templateId, body = {}, userDetails) {
		const badRequest = (message) => ({ status: HTTP_STATUS_CODE.bad_request.status, message })
		if (!UTILS.isValidMongoId(templateId)) {
			throw badRequest(CONSTANTS.apiResponses.PROJECT_TEMPLATE_INVALID_ID)
		}

		const name = typeof body.name === 'string' ? body.name.trim() : ''
		const description = typeof body.description === 'string' ? body.description.trim() : ''
		if (!name) {
			throw badRequest(CONSTANTS.apiResponses.PROJECT_TEMPLATE_TASK_NAME_REQUIRED)
		}

		// Internal-token call: the authenticator puts the validated tenant in tenantAndOrgInfo
		const tenantId = userDetails.tenantAndOrgInfo.tenantId
		const userId = userDetails.userInformation.userId
		const [template] = await projectTemplateQueries.templateDocument(
			{ _id: templateId, tenantId, isDeleted: false },
			['_id', 'externalId', 'entityType', 'orgId', 'tasks']
		)
		if (!template) {
			throw badRequest(CONSTANTS.apiResponses.PROJECT_TEMPLATE_NOT_FOUND)
		}

		const externalId = await _nextTaskExternalId(template, tenantId)
		// Same columns as a CSV row; extra body keys go to metaInformation, system fields below always win
		const row = {
			...body,
			type: CONSTANTS.common.SIMPLE_TASK_TYPE,
			name,
			description: description || name,
			externalId,
			sequenceNumber: String((template.tasks || []).length + 1),
			isDeletable: 'FALSE',
			hasAParentTask: 'NO',
			parentTaskOperator: '',
			parentTaskValue: '',
			parentTaskId: '',
			isAnExternalTask: '',
			minNoOfSubmissionsRequired: '',
			redirectLink: '',
			tenantId,
			orgId: template.orgId,
			createdBy: userId,
			updatedBy: userId,
		}

		// Existing CSV task creation; it also adds the task to the template's tasks
		const created = await this.createOrUpdateTask(
			row,
			template,
			{},
			false,
			{},
			1,
			userDetails.userToken,
			userDetails
		)
		if (created.STATUS !== CONSTANTS.apiResponses.SUCCESS) {
			throw badRequest(created.STATUS || CONSTANTS.apiResponses.PROJECT_TEMPLATE_TASKS_NOT_CREATED)
		}

		// createOrUpdateTask does not touch taskSequence, which new projects follow
		await projectTemplateQueries.findOneAndUpdate(
			{ _id: template._id, tenantId },
			{ $push: { taskSequence: externalId }, $set: { updatedBy: userId } }
		)

		return {
			success: true,
			message: CONSTANTS.apiResponses.PROJECT_TEMPLATE_TASK_CREATED,
			data: { _id: created._SYSTEM_ID, externalId, name, description: row.description },
		}
	}
}

/**
 * Next task externalId following the template's own pattern: FI_TASK_1..3 -> FI_TASK_4.
 * Uses the most common prefix of the template's numbered tasks and the highest number + 1, skipping ids
 * already used in the tenant. Falls back to <TEMPLATE_EXTERNAL_ID>_TASK_<n> for a template without them.
 * @method
 * @name _nextTaskExternalId
 * @param {Object} template - project template with externalId and tasks
 * @param {String} tenantId - tenant id
 * @returns {String} next task externalId
 */
async function _nextTaskExternalId(template, tenantId) {
	const tasks = (template.tasks || []).length
		? await projectTemplateTaskQueries.taskDocuments({ _id: { $in: template.tasks }, tenantId }, ['externalId'])
		: []

	const numbered = tasks
		.map((task) => /^(.*?)(\d+)$/.exec(task.externalId || ''))
		.filter(Boolean)
		.map(([, prefix, number]) => ({ prefix, number: Number(number) }))

	const prefixCounts = numbered.reduce(
		(counts, { prefix }) => ({ ...counts, [prefix]: (counts[prefix] || 0) + 1 }),
		{}
	)
	const prefix =
		Object.keys(prefixCounts).sort((a, b) => prefixCounts[b] - prefixCounts[a])[0] || `${template.externalId}_TASK_`
	let next = Math.max(0, ...numbered.filter((item) => item.prefix === prefix).map((item) => item.number)) + 1

	// externalId is unique per tenant, so skip any number already taken
	while (
		(await projectTemplateTaskQueries.taskDocuments({ externalId: `${prefix}${next}`, tenantId }, ['_id'])).length
	) {
		next++
	}
	return `${prefix}${next}`
}

/**
 *  Helper function for list of solution fields to be sent in response.
 * @method
 * @name solutionDocumentProjectionFieldsForTask
 * @returns {Promise} Returns a Promise.
 */

function _solutionDocumentProjectionFieldsForTask() {
	let projectionFields = [
		'_id',
		'isReusable',
		'externalId',
		'name',
		'programId',
		'type',
		'subType',
		'allowMultipleAssessemts',
		'isRubricDriven',
		'criteriaLevelReport',
		'scoringSystem',
	]

	return projectionFields
}
