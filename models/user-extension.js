/**
 * name : user-extension.js.
 * author : PraveenDass
 * created-date : 26-Nov-2024.
 * Description : Schema for userExtension.
 */

module.exports = {
	name: 'userExtension',
	schema: {
		externalId: {
			type: String,
			required: true,
		},
		wishlist: [
			{
				_id: {
					type: String,
				},
				title: String,
				description: String,
				referenceFrom: String,
				metaInformation: Object,
				createdAt: {
					type: Date,
				},
			},
		],
		userId: {
			type: String,
			required: true,
			index: true,
		},
		createdBy: {
			type: String,
			required: true,
		},
		updatedBy: {
			type: String,
			required: true,
		},
		status: {
			type: String,
			default: 'active',
		},
		isDeleted: {
			type: Boolean,
			default: false,
		},
		programRoleMapping: Array,
		// Snapshot of the user's profile (name, email, phone, gender, dob, status, roles, entityId/entityType (the user's
		// entity-management entity: Participant / linkageChampion / Supervisor - coaches need it to submit projects and
		// observations for participants),
		// province, site, work_provinces, work_sites ...). Source of truth stays in user-service;
		// kept in sync by profile write-through + the user Kafka consumer. Used for list/search/filter.
		metaInformation: {
			type: Object,
			default: () => ({}),
		},
		metaSyncedAt: Date,
		orgIds: {
			type: Array,
			require: true,
			index: true,
		},
		tenantId: {
			type: String,
			require: true,
			index: true,
		},
	},
	compoundIndex: [
		{
			name: { userId: 1, tenantId: 1 },
			indexType: { unique: true },
		},
		{ name: { tenantId: 1, 'metaInformation.roles': 1 } },
		{ name: { tenantId: 1, 'metaInformation.entityId': 1 } },
		{ name: { tenantId: 1, 'metaInformation.province': 1 } },
		{ name: { tenantId: 1, 'metaInformation.work_provinces': 1 } },
		{ name: { tenantId: 1, 'metaInformation.name_lower': 1 } },
	],
}
