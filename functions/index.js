const crypto = require('crypto')

const { setGlobalOptions } = require('firebase-functions/v2')
const { HttpsError, onCall, onRequest } = require('firebase-functions/v2/https')
const admin = require('firebase-admin')
const sgMail = require('@sendgrid/mail')

if (!admin.apps.length) {
  admin.initializeApp()
}

if (process.env.SENDGRID_API_KEY) {
  sgMail.setApiKey(process.env.SENDGRID_API_KEY)
}

setGlobalOptions({
  region: 'us-central1',
  maxInstances: 10,
})

const publicCallableOptions = {
  invoker: 'public',
  cors: true,
}

const publicHttpOptions = {
  invoker: 'public',
  cors: true,
}

const PAYMONGO_API_BASE_URL = 'https://api.paymongo.com/v1'

const db = admin.firestore()

const USERS_COLLECTION = 'users'
const EMPLOYERS_COLLECTION = 'employers'
const APPLICANT_REGISTRATION_COLLECTION = 'applicant_registration'
const DELETED_USER_HISTORY_COLLECTION = 'deleted_user_history'
const REGISTRATION_OTP_COLLECTION = 'employer_registration'
const JOBS_COLLECTION = 'jobs'
const APPLY_JOBS_COLLECTION = 'apply_jobs'
const CONTRACT_SIGNING_COLLECTION = 'contract_signing'
const ACTIVITY_LOGS_COLLECTION = 'activity_logs'
const BUSINESS_INTERVIEW_SCHEDULES_COLLECTION = 'business_interview_schedules'
const BUSINESS_APPLICANT_SCORE_COLLECTION = 'applicant_score_assessment'
const BUSINESS_ASSESSMENT_TEMPLATE_COLLECTION = 'business_assessment_templates'
const BUSINESS_TRAINING_TEMPLATE_COLLECTION = 'business_training_templates'
const BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION = 'business_assessment_assignments'
const BUSINESS_TRAINING_ASSIGNMENT_COLLECTION = 'business_training_assignments'
const BUSINESS_PAYMENT_HISTORY_COLLECTION = 'business_payment_history'
const WORKSPACE_USERS_SUBCOLLECTION = 'workspace_users'
const MEMBER_EMPLOYER_SUBCOLLECTION = 'member_employer'
const OTP_LENGTH = 6
const OTP_EXPIRY_MINUTES = 10
const VERIFIED_REGISTRATION_TTL_MINUTES = 30
const OTP_COOLDOWN_SECONDS = 60
const OTP_MAX_ATTEMPTS = 5
const OTP_MAX_RESENDS = 5
const ADMIN_ROLES = new Set(['admin', 'system_admin'])
const EMPLOYER_PUBLIC_ID_CONFIG = { prefix: 'BUS', start: 101, width: 3 }

const text = (value) => String(value || '').trim()
const normalizeEmail = (value) => text(value).toLowerCase()
const normalizeRole = (value) => text(value).toLowerCase()
const cloneJson = (value) => JSON.parse(JSON.stringify(value))
const stripUndefined = (value) => {
  if (Array.isArray(value)) return value.map((entry) => stripUndefined(entry))
  if (!value || typeof value !== 'object') return value

  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, stripUndefined(entry)]),
  )
}
const compactRecord = (value = {}) =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined))
const normalizeRegistrationRole = (value) => {
  const normalized = normalizeRole(value)
  if (normalized === 'applicant') return 'applicant'
  if (normalized === 'employer') return 'employer'
  return ''
}
const normalizeOrganizationType = (value) => {
  const normalized = text(value).toLowerCase()
  if (normalized === 'business') return 'business'
  if (normalized === 'company') return 'company'
  return ''
}
const uniqueTextValues = (values = []) => [...new Set(values.map((value) => text(value)).filter(Boolean))]
const uniqueEmailValues = (values = []) => [...new Set(values.map((value) => normalizeEmail(value)).filter(Boolean))]
const uniqueDocRefs = (refs = []) => [...new Map(
  refs
    .filter((ref) => ref?.path)
    .map((ref) => [ref.path, ref]),
).values()]
const chunkValues = (values = [], size = 10) => {
  const chunks = []

  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size))
  }

  return chunks
}

const getRoleFromValue = (value) => normalizeRole(value)

const assertAdminRequest = async (request) => {
  const requesterUid = text(request?.auth?.uid)
  const requesterToken = request?.auth?.token || {}
  const requesterEmail = normalizeEmail(requesterToken.email)
  const tokenRole = getRoleFromValue(
    requesterToken.role || requesterToken.user_role || requesterToken.accountType,
  )

  if (!requesterUid) {
    throw new HttpsError('unauthenticated', 'Sign in as an admin before deleting accounts.')
  }

  const requesterSnapshot = await db.collection(USERS_COLLECTION).doc(requesterUid).get()
  let requesterRole = getRoleFromValue(
    requesterSnapshot.data()?.role
    || requesterSnapshot.data()?.user_role
    || requesterSnapshot.data()?.accountType,
  )

  if (!requesterRole && requesterEmail) {
    const requesterEmailSnapshot = await db
      .collection(USERS_COLLECTION)
      .where('email', '==', requesterEmail)
      .limit(1)
      .get()

    if (!requesterEmailSnapshot.empty) {
      const requesterEmailProfile = requesterEmailSnapshot.docs[0].data() || {}
      requesterRole = getRoleFromValue(
        requesterEmailProfile.role
        || requesterEmailProfile.user_role
        || requesterEmailProfile.accountType,
      )
    }
  }

  const hasAdminTokenClaim =
    requesterToken.admin === true
    || requesterToken.is_admin === true
    || requesterToken.system_admin === true
    || ADMIN_ROLES.has(tokenRole)

  if (!ADMIN_ROLES.has(requesterRole) && !hasAdminTokenClaim) {
    throw new HttpsError('permission-denied', 'Only admins can delete managed accounts.')
  }

  return {
    requesterUid,
    requesterRole: requesterRole || tokenRole || 'admin',
  }
}

const isValidEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
const isValidHttpUrl = (value) => /^https?:\/\//i.test(text(value))
const isPemPrivateKey = (value) => {
  const normalizedValue = String(value || '').replace(/\\n/g, '\n').trim()
  return /-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+-----END (?:RSA )?PRIVATE KEY-----/i.test(normalizedValue)
}
const otpTtlMs = OTP_EXPIRY_MINUTES * 60 * 1000
const verifiedRegistrationTtlMs = VERIFIED_REGISTRATION_TTL_MINUTES * 60 * 1000
const nowIso = () => new Date().toISOString()
const timestampText = (value) => {
  if (!value) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value?.toDate === 'function') return value.toDate().toISOString()
  if (value instanceof Date) return value.toISOString()
  if (typeof value?.seconds === 'number') return new Date(value.seconds * 1000).toISOString()
  return text(value)
}
const escapeHtml = (value) =>
  text(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const toEmployerRegistrationDocId = (email) => normalizeEmail(email)

const hashOtp = (email, code) =>
  crypto.createHash('sha256').update(`${normalizeEmail(email)}:${text(code)}`).digest('hex')

const createOtpCode = () => crypto.randomInt(0, 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, '0')

const timestampToMillis = (value) => {
  if (!value) return 0
  if (typeof value.toMillis === 'function') return value.toMillis()
  if (value instanceof Date) return value.getTime()
  return Number(value) || 0
}

const collectDocsFromReadRefs = async (readRefs = []) => {
  if (!readRefs.length) return []

  const snapshots = await Promise.all(readRefs.map((ref) => ref.get()))
  const docsByPath = new Map()

  snapshots.forEach((snapshot) => {
    if (Array.isArray(snapshot?.docs)) {
      snapshot.docs.forEach((docSnapshot) => {
        docsByPath.set(docSnapshot.ref.path, docSnapshot)
      })
      return
    }

    if (snapshot?.exists) {
      docsByPath.set(snapshot.ref.path, snapshot)
    }
  })

  return [...docsByPath.values()]
}

const deleteDocumentRefs = async (refs = []) => {
  const uniqueRefs = uniqueDocRefs(refs)
  if (!uniqueRefs.length) return 0

  for (let index = 0; index < uniqueRefs.length; index += 450) {
    const batch = db.batch()
    uniqueRefs.slice(index, index + 450).forEach((ref) => batch.delete(ref))
    await batch.commit()
  }

  return uniqueRefs.length
}

const buildCollectionEqualityReadRefs = (collectionName, fieldName, values = [], normalizer = uniqueTextValues) =>
  normalizer(values).map((value) => db.collection(collectionName).where(fieldName, '==', value))

const buildCollectionInReadRefs = (collectionName, fieldName, values = [], normalizer = uniqueTextValues) =>
  chunkValues(normalizer(values), 10).map((chunk) => db.collection(collectionName).where(fieldName, 'in', chunk))

const assertSignedInRequest = (request, fallbackMessage = 'Sign in before continuing.') => {
  const requesterUid = text(request?.auth?.uid)

  if (!requesterUid) {
    throw new HttpsError('unauthenticated', fallbackMessage)
  }

  return requesterUid
}

const parsePublicIdSequence = (value, prefix) => {
  const normalized = text(value).toUpperCase()
  const match = normalized.match(new RegExp(`^${prefix}-(\\d+)$`))
  return match ? Number(match[1]) : null
}

const formatEmployerPublicId = (sequence) =>
  `${EMPLOYER_PUBLIC_ID_CONFIG.prefix}-${String(sequence).padStart(EMPLOYER_PUBLIC_ID_CONFIG.width, '0')}`
const JOB_POSTING_MODULE_ID = 'job-posting'
const JOB_POST_APPROVAL_MODULE_ID = 'job-post-approval'

const doesPermissionModuleExposeViewAccess = (module = {}) => {
  const full = module?.permissions?.full === true
  const edit = module?.permissions?.edit === true || full
  return module?.permissions?.view === true || edit || full
}

const buildFallbackEmployerPublicId = (seed) => {
  const normalizedSeed = text(seed || `employer-${Date.now()}`)
  let hash = 0

  for (let index = 0; index < normalizedSeed.length; index += 1) {
    hash = ((hash * 31) + normalizedSeed.charCodeAt(index)) % 900000
  }

  return formatEmployerPublicId(EMPLOYER_PUBLIC_ID_CONFIG.start + hash)
}

const generateNextEmployerPublicId = async () => {
  const snapshot = await db.collection(EMPLOYERS_COLLECTION).get()
  let maxSequence = EMPLOYER_PUBLIC_ID_CONFIG.start - 1 + snapshot.size

  snapshot.docs.forEach((docSnapshot) => {
    const sequence = parsePublicIdSequence(docSnapshot.data()?.public_id, EMPLOYER_PUBLIC_ID_CONFIG.prefix)
    if (Number.isFinite(sequence)) {
      maxSequence = Math.max(maxSequence, sequence)
    }
  })

  return formatEmployerPublicId(maxSequence + 1)
}

const normalizeWorkflowSafeRoleModules = (modules = []) => {
  const normalizedModules = (Array.isArray(modules) ? modules : []).map((module) => ({
    ...module,
    permissions: stripUndefined({
      view: module?.permissions?.view === true,
      edit: module?.permissions?.edit === true,
      full: module?.permissions?.full === true,
    }),
  }))

  const jobPostingModule = normalizedModules.find((module) => text(module?.id) === JOB_POSTING_MODULE_ID) || null
  const jobPostApprovalModule =
    normalizedModules.find((module) => text(module?.id) === JOB_POST_APPROVAL_MODULE_ID) || null

  if (
    doesPermissionModuleExposeViewAccess(jobPostingModule)
    && doesPermissionModuleExposeViewAccess(jobPostApprovalModule)
    && jobPostApprovalModule
  ) {
    jobPostApprovalModule.permissions = {
      view: false,
      edit: false,
      full: false,
    }
  }

  return normalizedModules
}

const normalizeWorkspacePermissionRoleSnapshot = (role = {}, fallbackIndex = 0) => {
  const roleId = text(role?.id || role?.roleId || role?.permissionRoleId || `role-${fallbackIndex + 1}`)
  if (!roleId) return null

  const normalizedModules = normalizeWorkflowSafeRoleModules(
    Array.isArray(role?.modules)
      ? role.modules
        .map((module) => {
          const moduleId = text(module?.id)
          if (!moduleId) return null

          return stripUndefined({
            id: moduleId,
            label: text(module?.label),
            description: text(module?.description),
            sectionId: text(module?.sectionId),
            sectionLabel: text(module?.sectionLabel),
            permissions: stripUndefined({
              view: module?.permissions?.view === true,
              edit: module?.permissions?.edit === true,
              full: module?.permissions?.full === true,
            }),
          })
        })
        .filter(Boolean)
      : [],
  )

  return stripUndefined({
    id: roleId,
    name: text(role?.name || role?.permissionRoleName || `Role ${fallbackIndex + 1}`),
    color: text(role?.color),
    modules: normalizedModules,
  })
}

const normalizeWorkspacePermissionRoles = (roles = []) => {
  const seenRoleIds = new Set()

  return (Array.isArray(roles) ? roles : [])
    .map((role, index) => normalizeWorkspacePermissionRoleSnapshot(role, index))
    .filter((role) => {
      const roleId = text(role?.id)
      if (!roleId || seenRoleIds.has(roleId)) return false
      seenRoleIds.add(roleId)
      return true
    })
}

const resolveProfileWorkspacePermissionRoles = (profile = {}) =>
  normalizeWorkspacePermissionRoles(
    Array.isArray(profile?.workspace_permission_roles)
      ? profile.workspace_permission_roles
      : Array.isArray(profile?.workspacePermissionRoles)
        ? profile.workspacePermissionRoles
        : [],
  )

const resolveAssignedWorkspacePermissionRole = (profile = {}, availableRoles = []) => {
  const roleId = text(
    profile?.roleId
    || profile?.permissionRoleId
    || profile?.role_id
    || profile?.permission_role_id
    || profile?.permissionRoleSnapshot?.id
    || profile?.workspace_permission_role?.id,
  )
  const rawRoleSnapshot =
    profile?.permissionRoleSnapshot || profile?.workspace_permission_role || profile?.permission_role_snapshot
  const roleSnapshot =
    rawRoleSnapshot && typeof rawRoleSnapshot === 'object' && !Array.isArray(rawRoleSnapshot)
      ? normalizeWorkspacePermissionRoleSnapshot(rawRoleSnapshot)
      : null
  const resolvedRoles = availableRoles.length ? availableRoles : resolveProfileWorkspacePermissionRoles(profile)

  if (roleId) {
    const matchedRole = resolvedRoles.find((role) => role.id === roleId)
    if (matchedRole) return matchedRole
  }

  return roleSnapshot
}

const mergeWorkspaceMemberProfileWithOwnerRoles = (profile = {}, workspaceOwnerProfile = null) => {
  const workspaceOwnerId = text(profile?.workspace_owner_id || profile?.workspaceOwnerId)
  const isWorkspaceMember =
    profile?.workspace_member === true
    || Boolean(workspaceOwnerId && workspaceOwnerId !== text(profile?.id || profile?.uid))

  if (!isWorkspaceMember) {
    return profile
  }

  const ownerRoles = resolveProfileWorkspacePermissionRoles(workspaceOwnerProfile || {})
  if (!ownerRoles.length) {
    return profile
  }

  const assignedRoleId = text(
    profile?.roleId
    || profile?.permissionRoleId
    || profile?.role_id
    || profile?.permission_role_id
    || profile?.permissionRoleSnapshot?.id
    || profile?.workspace_permission_role?.id,
  )
  const matchedRole = ownerRoles.find((role) => role.id === assignedRoleId) || null
  const nextRoleSnapshot = matchedRole || profile?.permissionRoleSnapshot || profile?.workspace_permission_role || profile?.permission_role_snapshot || null
  const nextRoleName =
    matchedRole?.name
    || text(profile?.permissionRoleName || profile?.permission_role_name || profile?.role_name)

  return stripUndefined({
    ...profile,
    workspace_permission_roles: cloneJson(ownerRoles),
    workspacePermissionRoles: cloneJson(ownerRoles),
    permissionRoleName: nextRoleName,
    permission_role_name: nextRoleName,
    role_name: nextRoleName || text(profile?.role_name),
    permissionRoleSnapshot: nextRoleSnapshot,
    permission_role_snapshot: nextRoleSnapshot,
    workspace_permission_role: nextRoleSnapshot,
  })
}

const mergeWorkspacePermissionRoles = (...roleSets) =>
  normalizeWorkspacePermissionRoles(roleSets.flatMap((roleSet) => (Array.isArray(roleSet) ? roleSet : [])))

const getWorkspaceModuleAccess = (role, moduleId) => {
  const normalizedModuleId = text(moduleId)
  if (!normalizedModuleId) return { view: true, edit: true, full: true }

  const roleModule = Array.isArray(role?.modules)
    ? role.modules.find((module) => text(module?.id) === normalizedModuleId)
    : null
  const full = roleModule?.permissions?.full === true
  const edit = roleModule?.permissions?.edit === true || full
  const view = roleModule?.permissions?.view === true || edit
  return { view, edit, full }
}

const hasBusinessWorkspaceModuleAccess = (profile = {}, moduleId = '', requireEdit = false) => {
  const assignedRole = resolveAssignedWorkspacePermissionRole(profile)
  const moduleAccess = getWorkspaceModuleAccess(assignedRole, moduleId)
  return requireEdit ? moduleAccess.edit : moduleAccess.view
}

const canManageBusinessWorkspaceModule = (workspaceAccess = {}, moduleId = '', requireEdit = false) => {
  if (workspaceAccess?.isAdmin || workspaceAccess?.isWorkspaceOwner) return true
  return hasBusinessWorkspaceModuleAccess(workspaceAccess?.requesterProfile, moduleId, requireEdit)
}

const resolveProfileDisplayName = (profile = {}) =>
  text(profile?.name)
  || text(profile?.company_name || profile?.companyName)
  || text(profile?.first_name ? `${profile.first_name} ${profile.last_name || ''}` : '')
  || normalizeEmail(profile?.email)

const loadProfileByUid = async (uid) => {
  const normalizedUid = text(uid)
  if (!normalizedUid) return null

  const [userSnapshot, employerSnapshot] = await Promise.all([
    db.collection(USERS_COLLECTION).doc(normalizedUid).get(),
    db.collection(EMPLOYERS_COLLECTION).doc(normalizedUid).get(),
  ])

  if (!userSnapshot.exists && !employerSnapshot.exists) return null

  return stripUndefined({
    id: normalizedUid,
    uid: normalizedUid,
    ...(userSnapshot.exists ? userSnapshot.data() || {} : {}),
    ...(employerSnapshot.exists ? employerSnapshot.data() || {} : {}),
  })
}

const isWorkspaceMemberProfile = (profile = {}, requesterUid = '') => {
  const workspaceOwnerId = text(profile?.workspace_owner_id || profile?.workspaceOwnerId)
  return profile?.workspace_member === true || Boolean(workspaceOwnerId && workspaceOwnerId !== text(requesterUid))
}

const assertBusinessWorkspaceAccess = async (request, rawData = {}, moduleId = '', requireEdit = false) => {
  const requesterUid = assertSignedInRequest(request, 'Sign in before continuing.')
  let requesterProfile = await loadProfileByUid(requesterUid)

  if (!requesterProfile) {
    throw new HttpsError('permission-denied', 'Your account profile could not be loaded.')
  }

  const requesterRole = normalizeRole(requesterProfile.role)
  if (ADMIN_ROLES.has(requesterRole)) {
    return {
      requesterUid,
      requesterRole,
      requesterProfile,
      workspaceOwnerId: text(rawData?.workspaceOwnerId || rawData?.workspace_owner_id || requesterUid),
      isWorkspaceOwner: true,
      isAdmin: true,
    }
  }

  if (requesterRole !== 'employer') {
    throw new HttpsError('permission-denied', 'Only business employer accounts can access this business workspace.')
  }

  const requesterOrganizationType = normalizeOrganizationType(
    requesterProfile.company_organization_type || requesterProfile.companyOrganizationType,
  )
  if (requesterOrganizationType !== 'business') {
    throw new HttpsError('permission-denied', 'Only business workspace accounts can access this business workspace.')
  }

  const profileWorkspaceOwnerId = text(requesterProfile.workspace_owner_id || requesterProfile.workspaceOwnerId || requesterUid)
  const requestedWorkspaceOwnerId = text(rawData?.workspaceOwnerId || rawData?.workspace_owner_id || profileWorkspaceOwnerId)

  if (requestedWorkspaceOwnerId && requestedWorkspaceOwnerId !== profileWorkspaceOwnerId) {
    throw new HttpsError('permission-denied', 'You do not have access to this business workspace.')
  }

  const isWorkspaceMember = isWorkspaceMemberProfile(requesterProfile, requesterUid)
  if (isWorkspaceMember && profileWorkspaceOwnerId && profileWorkspaceOwnerId !== requesterUid) {
    const workspaceOwnerProfile = await loadProfileByUid(profileWorkspaceOwnerId)
    requesterProfile = mergeWorkspaceMemberProfileWithOwnerRoles(requesterProfile, workspaceOwnerProfile)
  }

  const isWorkspaceOwner = !isWorkspaceMemberProfile(requesterProfile, requesterUid)
  if (!isWorkspaceOwner && moduleId) {
    const isAllowed = hasBusinessWorkspaceModuleAccess(requesterProfile, moduleId, requireEdit)

    if (!isAllowed) {
      throw new HttpsError('permission-denied', 'Your account is not allowed to manage this workspace module.')
    }
  }

  return {
    requesterUid,
    requesterRole,
    requesterProfile,
    workspaceOwnerId: profileWorkspaceOwnerId,
    isWorkspaceOwner,
    isAdmin: false,
  }
}

const collectWorkspaceUserSnapshotsForOwner = async (workspaceOwnerId) => {
  const normalizedWorkspaceOwnerId = text(workspaceOwnerId)
  if (!normalizedWorkspaceOwnerId) return []

  const [snakeSnapshot, camelSnapshot] = await Promise.all([
    db.collection(USERS_COLLECTION).where('workspace_owner_id', '==', normalizedWorkspaceOwnerId).get(),
    db.collection(USERS_COLLECTION).where('workspaceOwnerId', '==', normalizedWorkspaceOwnerId).get(),
  ])

  const docMap = new Map()

  for (const snapshot of [snakeSnapshot, camelSnapshot]) {
    snapshot.docs.forEach((docSnapshot) => {
      docMap.set(docSnapshot.id, docSnapshot)
    })
  }

  return [...docMap.values()]
}

const buildActivityLogEntry = ({
  requesterUid,
  requesterProfile = {},
  action = '',
  actionLabel = '',
  description = '',
  targetType = '',
  targetId = '',
  targetName = '',
  targetEmail = '',
  metadata = {},
}) =>
  compactRecord({
    action: text(action),
    action_label: text(actionLabel),
    description: text(description),
    target_type: text(targetType),
    target_id: text(targetId),
    target_name: text(targetName),
    target_email: normalizeEmail(targetEmail),
    status: 'success',
    source: 'functions',
    actor: compactRecord({
      uid: text(requesterUid),
      email: normalizeEmail(requesterProfile?.email),
      role: normalizeRole(requesterProfile?.role),
      name: text(requesterProfile?.name || requesterProfile?.company_name),
    }),
    created_at: nowIso(),
    created_at_server: admin.firestore.FieldValue.serverTimestamp(),
    metadata: stripUndefined(metadata),
  })

const recordSystemActivity = async (entry = {}) => {
  try {
    const activityLogEntry = buildActivityLogEntry(entry)
    if (!activityLogEntry.action || !activityLogEntry.actor?.uid) return
    await db.collection(ACTIVITY_LOGS_COLLECTION).add(activityLogEntry)
  } catch (error) {
    console.error('Workspace activity log write failed', error)
  }
}

const buildWorkspaceDirectoryRecord = ({
  userProfile = {},
  workspaceOwnerId = '',
  workspaceOwnerProfile = {},
  role = null,
  createdAt = '',
  includeCreatedServerTimestamp = false,
}) =>
  compactRecord({
    id: text(userProfile.id || userProfile.uid),
    uid: text(userProfile.id || userProfile.uid),
    name: text(userProfile.name),
    email: normalizeEmail(userProfile.email),
    gmail: normalizeEmail(userProfile.email),
    role_id: text(userProfile.roleId || userProfile.permissionRoleId || role?.id),
    role_name: text(userProfile.permissionRoleName || role?.name),
    roleId: text(userProfile.roleId || userProfile.permissionRoleId || role?.id),
    permissionRoleId: text(userProfile.permissionRoleId || userProfile.roleId || role?.id),
    permissionRoleName: text(userProfile.permissionRoleName || role?.name),
    roleSnapshot: role ? cloneJson(role) : null,
    permissionRoleSnapshot: role ? cloneJson(role) : null,
    workspace_permission_role: role ? cloneJson(role) : null,
    workspace_owner_id: text(workspaceOwnerId),
    workspace_owner_email: normalizeEmail(
      userProfile.workspace_owner_email
      || userProfile.workspaceOwnerEmail
      || workspaceOwnerProfile?.email,
    ),
    workspace_owner_role: normalizeRole(
      userProfile.workspace_owner_role
      || userProfile.workspaceOwnerRole
      || 'employer',
    ) || 'employer',
    workspace_owner_name: text(
      userProfile.workspace_owner_name
      || userProfile.workspaceOwnerName
      || workspaceOwnerProfile?.company_name
      || workspaceOwnerProfile?.name,
    ),
    status: text(userProfile.status) || 'Active',
    last_active: text(userProfile.last_active || userProfile.lastActive) || 'Account ready to log in',
    created_at: text(userProfile.created_at) || text(createdAt) || nowIso(),
    created_at_server: includeCreatedServerTimestamp ? admin.firestore.FieldValue.serverTimestamp() : undefined,
    updated_at: nowIso(),
    updated_at_server: admin.firestore.FieldValue.serverTimestamp(),
  })

const buildWorkspaceMemberPermissionRealtimeUpdate = ({
  userProfile = {},
  availableRoles = [],
} = {}) => {
  const matchedRole = resolveAssignedWorkspacePermissionRole(userProfile, availableRoles)
  const assignedRoleId = text(
    userProfile.roleId
    || userProfile.permissionRoleId
    || userProfile.role_id
    || userProfile.permission_role_id
    || matchedRole?.id,
  )
  const assignedRoleName = text(
    matchedRole?.name
    || userProfile.permissionRoleName
    || userProfile.permission_role_name
    || userProfile.role_name,
  )
  const profilePayload = stripUndefined({
    roleId: assignedRoleId,
    permissionRoleId: assignedRoleId,
    role_id: assignedRoleId,
    permission_role_id: assignedRoleId,
    permissionRoleName: assignedRoleName,
    permission_role_name: assignedRoleName,
    role_name: assignedRoleName,
    permissionRoleSnapshot: matchedRole ? cloneJson(matchedRole) : undefined,
    permission_role_snapshot: matchedRole ? cloneJson(matchedRole) : undefined,
    roleSnapshot: matchedRole ? cloneJson(matchedRole) : undefined,
    workspace_permission_role: matchedRole ? cloneJson(matchedRole) : undefined,
    workspace_permission_roles: cloneJson(availableRoles),
    workspacePermissionRoles: cloneJson(availableRoles),
    updated_at: nowIso(),
  })
  const directoryPayload = stripUndefined({
    roleId: assignedRoleId,
    permissionRoleId: assignedRoleId,
    role_id: assignedRoleId,
    permission_role_id: assignedRoleId,
    permissionRoleName: assignedRoleName,
    permission_role_name: assignedRoleName,
    role_name: assignedRoleName,
    roleSnapshot: matchedRole ? cloneJson(matchedRole) : undefined,
    permissionRoleSnapshot: matchedRole ? cloneJson(matchedRole) : undefined,
    workspace_permission_role: matchedRole ? cloneJson(matchedRole) : undefined,
    updated_at: nowIso(),
    updated_at_server: admin.firestore.FieldValue.serverTimestamp(),
  })

  return {
    matchedRole,
    profilePayload,
    directoryPayload,
  }
}

const normalizeCallableJobRecord = (jobId, rawData = {}, requesterUid = '') => {
  const title = text(rawData?.title)
  const companyName = text(rawData?.companyName || rawData?.company_name)
  const description = text(rawData?.description)
  const category = text(rawData?.category)
  const type = text(rawData?.type)
  const setup = text(rawData?.setup || type)
  const city = text(rawData?.city || rawData?.location)
  const barangay = text(rawData?.barangay)
  const location = text(rawData?.location || [city, barangay].filter(Boolean).join(', '))
  const salary = text(rawData?.salary || rawData?.salaryRange)
  const salaryRange = text(rawData?.salaryRange || salary)
  const disabilityType = text(rawData?.disabilityType)
  const preferredAgeRange = text(rawData?.preferredAgeRange)
  const workspaceOwnerId = text(rawData?.workspaceOwnerId || rawData?.workspace_owner_id || requesterUid)
  const workspaceOwnerEmail = normalizeEmail(rawData?.workspaceOwnerEmail || rawData?.workspace_owner_email)
  const employerId = text(rawData?.employerId || rawData?.employer_id || requesterUid)
  const createdBy = text(rawData?.createdBy || rawData?.created_by || requesterUid)
  const vacancies = Math.max(1, Number(rawData?.vacancies || 1) || 1)
  const qualifications = Array.isArray(rawData?.qualifications)
    ? rawData.qualifications.map((entry) => text(entry)).filter(Boolean)
    : []
  const responsibilities = Array.isArray(rawData?.responsibilities)
    ? rawData.responsibilities.map((entry) => text(entry)).filter(Boolean)
    : []
  const languages = Array.isArray(rawData?.languages)
    ? rawData.languages.map((entry) => text(entry)).filter(Boolean)
    : uniqueTextValues(text(rawData?.language).split(','))
  const status = ['open', 'closed', 'draft', 'pending'].includes(text(rawData?.status).toLowerCase())
    ? text(rawData?.status).toLowerCase()
    : 'open'

  if (
    !title
    || !companyName
    || !description
    || !category
    || !type
    || !location
    || !barangay
    || !salaryRange
    || !disabilityType
    || !preferredAgeRange
    || !workspaceOwnerId
  ) {
    throw new HttpsError('invalid-argument', 'Please complete all required job post details before saving.')
  }

  const timestamp = nowIso()
  const createdAt = text(rawData?.createdAt || rawData?.created_at || timestamp)

  return {
    id: text(jobId),
    title,
    companyName,
    company_name: companyName,
    logoUrl: text(rawData?.logoUrl || rawData?.companyLogoUrl),
    companyLogoUrl: text(rawData?.logoUrl || rawData?.companyLogoUrl),
    description,
    category,
    type,
    setup,
    city,
    barangay,
    location,
    vacancies,
    salary,
    salaryRange,
    disabilityType,
    impairmentSpecification: text(rawData?.impairmentSpecification),
    preferredAgeRange,
    language: text(rawData?.language),
    languages,
    qualifications,
    responsibilities,
    status,
    workspace_owner_id: workspaceOwnerId,
    workspace_owner_email: workspaceOwnerEmail,
    employer_id: employerId,
    created_by: createdBy,
    createdAt,
    created_at: createdAt,
    updatedAt: timestamp,
    updated_at: timestamp,
  }
}

const normalizeManagedJobStatus = (value) => {
  const normalizedStatus = text(value).toLowerCase()
  if (['open', 'closed', 'draft', 'pending'].includes(normalizedStatus)) return normalizedStatus
  return 'open'
}

const normalizeJobApprovalAction = (value) => {
  const normalizedAction = text(value).toLowerCase()
  return normalizedAction === 'approve' ? 'approve' : ''
}

const canRequesterApprovePendingJob = ({ workspaceAccess = {}, existingJob = {} } = {}) => {
  if (workspaceAccess?.isAdmin) return true
  if (workspaceAccess?.isWorkspaceOwner) return false
  if (!canManageBusinessWorkspaceModule(workspaceAccess, 'job-post-approval', true)) return false
  return text(existingJob?.created_by) !== text(workspaceAccess?.requesterUid)
}

const publishBusinessJobPostHandler = async (rawData, request) => {
  const workspaceAccess = await assertBusinessWorkspaceAccess(request, rawData, 'job-posting', true)
  const jobDocRef = db.collection(JOBS_COLLECTION).doc()
  const jobRecord = normalizeCallableJobRecord(jobDocRef.id, {
    ...rawData,
    workspaceOwnerId: workspaceAccess.workspaceOwnerId,
    employerId: workspaceAccess.requesterUid,
    createdBy: workspaceAccess.requesterUid,
    status: workspaceAccess.isAdmin || workspaceAccess.isWorkspaceOwner
      ? normalizeManagedJobStatus(rawData?.status)
      : 'pending',
  }, workspaceAccess.requesterUid)

  await jobDocRef.set(jobRecord)

  return {
    job: jobRecord,
  }
}

const updateBusinessJobPostHandler = async (rawData, request) => {
  const requesterUid = assertSignedInRequest(request, 'Sign in again before updating the job post.')
  const jobId = text(rawData?.jobId)

  if (!jobId) {
    throw new HttpsError('invalid-argument', 'Select a job post before saving changes.')
  }

  const jobDocRef = db.collection(JOBS_COLLECTION).doc(jobId)
  const snapshot = await jobDocRef.get()

  if (!snapshot.exists) {
    throw new HttpsError('not-found', 'That job post no longer exists.')
  }

  const existingJob = snapshot.data() || {}
  const workspaceAccess = await assertBusinessWorkspaceAccess(request, {
    ...rawData,
    workspaceOwnerId: text(existingJob.workspace_owner_id || rawData?.workspaceOwnerId || rawData?.workspace_owner_id),
  })
  const requestedStatus = normalizeManagedJobStatus(rawData?.status || existingJob.status)
  const existingStatus = normalizeManagedJobStatus(existingJob.status)
  const approvalAction = normalizeJobApprovalAction(rawData?.approvalAction || rawData?.approval_action)
  const isApprovalRequest = approvalAction === 'approve' || (existingStatus === 'pending' && requestedStatus === 'open')
  const canEditJobPosting = canManageBusinessWorkspaceModule(workspaceAccess, 'job-posting', true)

  if (isApprovalRequest) {
    if (!canRequesterApprovePendingJob({ workspaceAccess, existingJob })) {
      throw new HttpsError(
        'permission-denied',
        text(existingJob.created_by) === text(workspaceAccess.requesterUid)
          ? 'Your account cannot approve job posts that you submitted.'
          : 'Your account is not allowed to approve this job post.',
      )
    }
  } else if (!canEditJobPosting) {
    throw new HttpsError('permission-denied', 'Your account is not allowed to update this job post.')
  }

  const jobRecord = normalizeCallableJobRecord(jobId, {
    ...existingJob,
    ...rawData,
    workspaceOwnerId: text(existingJob.workspace_owner_id || workspaceAccess.workspaceOwnerId),
    workspaceOwnerEmail: normalizeEmail(existingJob.workspace_owner_email || rawData?.workspaceOwnerEmail || rawData?.workspace_owner_email),
    employerId: text(existingJob.employer_id || requesterUid),
    createdBy: text(existingJob.created_by || requesterUid),
    status: isApprovalRequest
      ? 'open'
      : !workspaceAccess.isAdmin
        && !workspaceAccess.isWorkspaceOwner
        && existingStatus === 'pending'
        && requestedStatus !== 'pending'
        ? 'pending'
        : requestedStatus,
  }, requesterUid)
  if (isApprovalRequest) {
    jobRecord.approved_by = requesterUid
    jobRecord.approved_at = nowIso()
    jobRecord.approved_by_name = resolveProfileDisplayName(workspaceAccess.requesterProfile)
  }
  await jobDocRef.set(jobRecord, { merge: true })

  return {
    job: jobRecord,
  }
}

const deleteBusinessJobPostHandler = async (rawData, request) => {
  assertSignedInRequest(request, 'Sign in again before deleting the job post.')
  const jobId = text(rawData?.jobId)

  if (!jobId) {
    throw new HttpsError('invalid-argument', 'Select a job post before deleting it.')
  }

  const jobDocRef = db.collection(JOBS_COLLECTION).doc(jobId)
  const snapshot = await jobDocRef.get()

  if (!snapshot.exists) {
    return {
      deleted: true,
      jobId,
    }
  }

  const existingJob = snapshot.data() || {}
  await assertBusinessWorkspaceAccess(request, {
    ...rawData,
    workspaceOwnerId: text(existingJob.workspace_owner_id || rawData?.workspaceOwnerId || rawData?.workspace_owner_id),
  }, 'job-posting', true)

  await jobDocRef.delete()

  return {
    deleted: true,
    jobId,
  }
}

const loadManagedAccountState = async (uid, requestedRole = '') => {
  const targetUid = text(uid)
  const userDocRef = db.collection(USERS_COLLECTION).doc(targetUid)
  const applicantDocRef = db.collection(APPLICANT_REGISTRATION_COLLECTION).doc(targetUid)
  const employerDocRef = db.collection(EMPLOYERS_COLLECTION).doc(targetUid)
  const deletedHistoryDocRef = db.collection(DELETED_USER_HISTORY_COLLECTION).doc(targetUid)
  const [userSnapshot, applicantSnapshot, employerSnapshot] = await Promise.all([
    userDocRef.get(),
    applicantDocRef.get(),
    employerDocRef.get(),
  ])
  const profile = userSnapshot.exists
    ? userSnapshot.data() || {}
    : applicantSnapshot.exists
      ? applicantSnapshot.data() || {}
      : employerSnapshot.exists
        ? employerSnapshot.data() || {}
        : {}

  return {
    targetUid,
    targetRole: normalizeRole(profile.role || profile.user_role || profile.accountType || requestedRole),
    targetEmail: normalizeEmail(profile.email),
    targetName:
      text(profile.name)
      || text(profile.first_name ? `${profile.first_name} ${profile.last_name || ''}` : '')
      || text(profile.company_name),
    userDocRef,
    applicantDocRef,
    employerDocRef,
    deletedHistoryDocRef,
    userSnapshot,
    applicantSnapshot,
    employerSnapshot,
  }
}

const buildDeletedHistoryPayload = ({
  accountState,
  requesterUid,
  requesterRole,
  extra = {},
}) => ({
  uid: accountState.targetUid,
  role: accountState.targetRole || 'user',
  email: accountState.targetEmail,
  name: accountState.targetName,
  archived: false,
  status: 'deleted',
  deleted_at: admin.firestore.FieldValue.serverTimestamp(),
  deleted_by: requesterUid,
  deleted_by_role: requesterRole,
  user_profile: accountState.userSnapshot.exists ? accountState.userSnapshot.data() || null : null,
  applicant_profile: accountState.applicantSnapshot.exists ? accountState.applicantSnapshot.data() || null : null,
  employer_profile: accountState.employerSnapshot.exists ? accountState.employerSnapshot.data() || null : null,
  ...extra,
})

const disableAuthUserRecord = async (uid) => {
  let authState = 'missing'

  await admin.auth().updateUser(uid, { disabled: true }).then(() => {
    authState = 'disabled'
  }).catch((error) => {
    if (text(error?.code) === 'auth/user-not-found') return
    throw error
  })

  return authState
}

const archiveAndDeleteManagedAccountState = async ({
  accountState,
  requesterUid,
  requesterRole,
  extraHistory = {},
}) => {
  const batch = db.batch()

  batch.set(
    accountState.deletedHistoryDocRef,
    buildDeletedHistoryPayload({
      accountState,
      requesterUid,
      requesterRole,
      extra: extraHistory,
    }),
    { merge: true },
  )

  if (accountState.userSnapshot.exists) batch.delete(accountState.userDocRef)
  if (accountState.applicantSnapshot.exists) batch.delete(accountState.applicantDocRef)
  if (accountState.employerSnapshot.exists) batch.delete(accountState.employerDocRef)

  if (accountState.targetEmail) {
    batch.delete(db.collection(REGISTRATION_OTP_COLLECTION).doc(toEmployerRegistrationDocId(accountState.targetEmail)))
  }

  await batch.commit()

  const authState = await disableAuthUserRecord(accountState.targetUid)
  await accountState.deletedHistoryDocRef.set({ auth_state: authState }, { merge: true })

  return authState
}

const collectWorkspaceMemberAccountDocs = async (workspaceOwnerId) =>
  collectDocsFromReadRefs([
    ...buildCollectionEqualityReadRefs(USERS_COLLECTION, 'workspace_owner_id', [workspaceOwnerId]),
    ...buildCollectionEqualityReadRefs(USERS_COLLECTION, 'workspaceOwnerId', [workspaceOwnerId]),
  ])

const deleteWorkspaceMemberAccounts = async ({
  workspaceOwnerId,
  requesterUid,
  requesterRole,
}) => {
  const workspaceMemberDocs = (await collectWorkspaceMemberAccountDocs(workspaceOwnerId))
    .filter((docSnapshot) => docSnapshot.id !== workspaceOwnerId)

  let deletedWorkspaceMemberAccountsCount = 0

  for (const docSnapshot of workspaceMemberDocs) {
    const memberRole = normalizeRole(docSnapshot.data()?.role || 'employer')
    const memberAccountState = await loadManagedAccountState(docSnapshot.id, memberRole)

    await archiveAndDeleteManagedAccountState({
      accountState: memberAccountState,
      requesterUid,
      requesterRole,
      extraHistory: {
        cascade_deleted_from_uid: workspaceOwnerId,
        cascade_deleted_from_role: 'employer',
      },
    })

    deletedWorkspaceMemberAccountsCount += 1
  }

  return deletedWorkspaceMemberAccountsCount
}

const collectWorkspaceSubcollectionDocs = async (workspaceOwnerId, subcollectionName) => {
  const normalizedWorkspaceOwnerId = text(workspaceOwnerId)
  const normalizedSubcollectionName = text(subcollectionName)

  if (!normalizedWorkspaceOwnerId || !normalizedSubcollectionName) return []

  return collectDocsFromReadRefs([
    db.collection(EMPLOYERS_COLLECTION).doc(normalizedWorkspaceOwnerId).collection(normalizedSubcollectionName),
  ])
}

const collectWorkspaceMembershipDirectoryDocs = async ({
  workspaceOwnerId,
  memberUid,
}) => {
  const normalizedWorkspaceOwnerId = text(workspaceOwnerId)
  const normalizedMemberUid = text(memberUid)

  if (!normalizedWorkspaceOwnerId || !normalizedMemberUid) return []

  return collectDocsFromReadRefs([
    db.collection(EMPLOYERS_COLLECTION)
      .doc(normalizedWorkspaceOwnerId)
      .collection(WORKSPACE_USERS_SUBCOLLECTION)
      .doc(normalizedMemberUid),
    db.collection(EMPLOYERS_COLLECTION)
      .doc(normalizedWorkspaceOwnerId)
      .collection(MEMBER_EMPLOYER_SUBCOLLECTION)
      .doc(normalizedMemberUid),
  ])
}

const buildBusinessAccountIdentityCandidates = ({
  accountState,
  profile = {},
  workspaceOwnerId = '',
  workspaceOwnerEmail = '',
  workspaceOwnerRole = '',
}) => uniqueTextValues([
  [
    accountState.targetUid,
    accountState.targetEmail,
    accountState.targetRole || 'employer',
  ]
    .map((value) => text(value).toLowerCase())
    .filter(Boolean)
    .join('|'),
  [
    workspaceOwnerId || profile.workspace_owner_id || profile.workspaceOwnerId || accountState.targetUid,
    workspaceOwnerEmail || profile.workspace_owner_email || profile.workspaceOwnerEmail || accountState.targetEmail,
    workspaceOwnerRole || profile.workspace_owner_role || profile.workspaceOwnerRole || accountState.targetRole || 'employer',
  ]
    .map((value) => text(value).toLowerCase())
    .filter(Boolean)
    .join('|'),
])

const maskEmail = (email) => {
  const normalized = normalizeEmail(email)
  const [localPart, domainPart] = normalized.split('@')
  if (!localPart || !domainPart) return normalized

  const visiblePrefix = localPart.slice(0, 2)
  const hiddenPart = Math.max(localPart.length - visiblePrefix.length, 1)
  return `${visiblePrefix}${'*'.repeat(hiddenPart)}@${domainPart}`
}

const requireSendGridConfig = () => {
  if (!text(process.env.SENDGRID_API_KEY) || !text(process.env.SENDGRID_FROM_EMAIL)) {
    throw new HttpsError(
      'failed-precondition',
      'OTP email delivery is not configured yet. Add the SendGrid environment variables first.',
    )
  }
}

const getPayMongoSecretKey = () => text(process.env.PAYMONGO_SECRET_KEY)

const requirePayMongoConfig = () => {
  if (!getPayMongoSecretKey()) {
    throw new HttpsError(
      'failed-precondition',
      'PayMongo is not configured yet. Add PAYMONGO_SECRET_KEY to Cloud Functions first.',
    )
  }
}

const buildPayMongoAuthHeader = () =>
  `Basic ${Buffer.from(`${getPayMongoSecretKey()}:`).toString('base64')}`

const extractPayMongoErrorMessage = (payload) => {
  const entries = Array.isArray(payload?.errors) ? payload.errors : []
  const messages = entries
    .map((entry) => text(entry?.detail || entry?.title || entry?.code))
    .filter(Boolean)

  return messages.join(' ')
}

const callPayMongoApi = async (path, options = {}) => {
  requirePayMongoConfig()

  const response = await fetch(`${PAYMONGO_API_BASE_URL}${path}`, {
    method: options.method || 'GET',
    headers: {
      accept: 'application/json',
      authorization: buildPayMongoAuthHeader(),
      ...(options.body ? { 'content-type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })

  const payload = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new HttpsError(
      response.status >= 500 ? 'internal' : 'invalid-argument',
      extractPayMongoErrorMessage(payload) || 'PayMongo request failed.',
    )
  }

  return payload
}

const extractSendGridErrorMessage = (error) => {
  const responseErrors = Array.isArray(error?.response?.body?.errors)
    ? error.response.body.errors
    : []
  const messages = responseErrors
    .map((entry) => text(entry?.message))
    .filter(Boolean)

  return messages.join(' ')
}

const toSendGridHttpsError = (error) => {
  const statusCode = Number(
    error?.code || error?.statusCode || error?.response?.statusCode || error?.response?.status,
  )
  const providerMessage = extractSendGridErrorMessage(error).toLowerCase()

  if (statusCode === 401) {
    return new HttpsError(
      'permission-denied',
      'SendGrid rejected the API key. Check the deployed SENDGRID_API_KEY value.',
    )
  }

  if (
    statusCode === 403
    && (
      providerMessage.includes('sender')
      || providerMessage.includes('verified')
      || providerMessage.includes('from address')
      || providerMessage.includes('from email')
    )
  ) {
    return new HttpsError(
      'failed-precondition',
      'SendGrid rejected the sender email. Verify SENDGRID_FROM_EMAIL or your SendGrid sender identity first.',
    )
  }

  if (statusCode === 403) {
    return new HttpsError(
      'permission-denied',
      'SendGrid denied the OTP email request. Check your SendGrid account permissions and sender verification.',
    )
  }

  if (statusCode === 400 && providerMessage) {
    return new HttpsError('invalid-argument', `SendGrid rejected the OTP email request: ${providerMessage}`)
  }

  return new HttpsError('internal', 'Unable to send the OTP email right now. Please try again.')
}

const buildOtpEmail = ({ email, code, companyName, organizationType, role, fullName }) => {
  const normalizedRole = normalizeRegistrationRole(role) || 'employer'
  const accountLabel = normalizedRole === 'employer'
    ? organizationType === 'business' ? 'business account' : 'company account'
    : 'applicant account'
  const subject = 'Your PWD Platform verification code'
  const registrationSubjectName = normalizedRole === 'employer'
    ? text(companyName) || 'your organization'
    : text(fullName)
  const registrationSuffix = registrationSubjectName ? ` for ${registrationSubjectName}` : ''
  const safeRegistrationNameHtml = escapeHtml(registrationSubjectName)
  const registrationSuffixHtml = registrationSubjectName ? ` for <strong>${safeRegistrationNameHtml}</strong>` : ''
  const maskedEmailHtml = escapeHtml(maskEmail(email))
  const textBody = [
    `Hello from the PWD Employment Platform.`,
    '',
    `Use this one-time verification code to finish your ${accountLabel} registration${registrationSuffix}:`,
    '',
    code,
    '',
    `This code expires in ${OTP_EXPIRY_MINUTES} minutes.`,
    `If you did not request this code, you can ignore this email.`,
  ].join('\n')

  const htmlBody = `
    <div style="margin:0; padding:0; background-color:#f3f7f4;">
      <div style="display:none; max-height:0; overflow:hidden; opacity:0;">
        Your PWD verification code is ${code}. Finish your ${accountLabel} registration${registrationSubjectName ? ` for ${safeRegistrationNameHtml}` : ''}.
      </div>

      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background-color:#f3f7f4; margin:0; padding:0;">
        <tr>
          <td align="center" style="padding:32px 12px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px; width:100%; background-color:#ffffff; border:1px solid #dbe7df; border-radius:28px;">
              <tr>
                <td align="center" style="padding:34px 28px 20px; background:linear-gradient(180deg, #f9fcfa 0%, #f2f7f4 100%); border-bottom:1px solid #e6eeea;">
                  <div style="width:84px; height:84px; margin:0 auto 14px; border-radius:999px; background:linear-gradient(180deg, #eef8f1 0%, #deefe5 100%); color:#1f7a4e; font-size:28px; font-weight:800; line-height:84px; text-align:center;">
                    PWD
                  </div>
                  <div style="margin:0; color:#2f7a52; font-family:Arial, sans-serif; font-size:11px; font-weight:800; letter-spacing:0.18em; text-transform:uppercase;">
                    PWD Employment Assistant
                  </div>
                  <h1 style="margin:14px 0 8px; color:#17324d; font-family:Arial, sans-serif; font-size:28px; font-weight:800; line-height:1.2;">
                    OTP Verification
                  </h1>
                  <p style="margin:0 auto; max-width:420px; color:#5f6f67; font-family:Arial, sans-serif; font-size:15px; line-height:24px;">
                    Use the one-time code below to finish your <strong>${accountLabel}</strong> registration${registrationSuffixHtml}.
                  </p>
                </td>
              </tr>

              <tr>
                <td style="padding:24px 28px 18px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background-color:#fbfdfc; border:1px solid #dce7df; border-radius:20px;">
                    <tr>
                      <td style="padding:18px 20px;">
                        <div style="margin:0; color:#7b8d84; font-family:Arial, sans-serif; font-size:11px; font-weight:800; letter-spacing:0.08em; text-transform:uppercase;">
                          Verification Email
                        </div>
                        <div style="margin:8px 0 0; color:#17324d; font-family:Arial, sans-serif; font-size:16px; font-weight:800; line-height:1.4;">
                          ${maskedEmailHtml}
                        </div>
                        <div style="margin:8px 0 0; color:#6f7f78; font-family:Arial, sans-serif; font-size:14px; line-height:22px;">
                          Enter or paste this 6-digit code on the verification page to continue.
                        </div>
                      </td>
                    </tr>
                  </table>

                  <div style="padding:22px 0 8px; text-align:center;">
                    <div style="display:inline-block; padding:18px 24px; background-color:#f7faf8; border:1px solid #d9e4dc; border-radius:20px;">
                      <span style="display:inline-block; color:#0f5d8c; font-family:Arial, sans-serif; font-size:34px; font-weight:800; letter-spacing:12px;">
                        ${code}
                      </span>
                    </div>
                  </div>

                  <p style="margin:12px 0 0; color:#5f6f67; font-family:Arial, sans-serif; font-size:14px; line-height:22px; text-align:center;">
                    This code expires in <strong style="color:#17324d;">${OTP_EXPIRY_MINUTES} minutes</strong>.
                  </p>
                </td>
              </tr>

              <tr>
                <td style="padding:0 28px 28px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-top:1px solid #e6eeea;">
                    <tr>
                      <td style="padding-top:18px; color:#73837b; font-family:Arial, sans-serif; font-size:13px; line-height:22px; text-align:center;">
                        If you did not request this code, you can safely ignore this email.
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </div>
  `

  return {
    subject,
    text: textBody,
    html: htmlBody,
    attachments: [],
  }
}

const assertEmployerOtpPayload = (data, { requireCode = false, requireOrganizationType = true } = {}) => {
  const email = normalizeEmail(data?.email)
  const role = normalizeRegistrationRole(data?.role || 'employer')
  const companyName = text(data?.companyName)
  const fullName = text(data?.fullName)
  const organizationType = normalizeOrganizationType(data?.organizationType)
  const code = text(data?.code).replace(/\D/g, '')

  if (!email || !isValidEmail(email)) {
    throw new HttpsError('invalid-argument', 'A valid email address is required.')
  }

  if (!role) {
    throw new HttpsError('invalid-argument', 'OTP verification is only available for applicant or employer registrations.')
  }

  if (role === 'employer' && requireOrganizationType && !organizationType) {
    throw new HttpsError('invalid-argument', 'A valid employer organization type is required.')
  }

  if (requireCode && code.length !== OTP_LENGTH) {
    throw new HttpsError('invalid-argument', 'Enter the 6-digit OTP code that was sent to your email.')
  }

  return {
    email,
    role,
    companyName,
    fullName,
    organizationType,
    code,
  }
}

const loadOtpRecord = async (email) => {
  const otpDocRef = db.collection(REGISTRATION_OTP_COLLECTION).doc(toEmployerRegistrationDocId(email))
  const otpSnapshot = await otpDocRef.get()
  return {
    otpDocRef,
    otpSnapshot,
    otpData: otpSnapshot.exists ? otpSnapshot.data() : null,
  }
}

const sendOtpEmail = async ({ email, code, companyName, organizationType, role, fullName }) => {
  requireSendGridConfig()

  const message = buildOtpEmail({
    email,
    code,
    companyName,
    organizationType,
    role,
    fullName,
  })

  await sgMail.send({
    to: email,
    from: process.env.SENDGRID_FROM_EMAIL,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attachments: message.attachments,
  })
}

const assertOtpRecordMatchesPayload = (payload, otpData) => {
  if (!otpData) return

  const storedRole = normalizeRegistrationRole(otpData.role || 'employer')
  if (storedRole && payload.role !== storedRole) {
    throw new HttpsError(
      'invalid-argument',
      `This OTP request belongs to a ${storedRole} registration. Please request a new code.`,
    )
  }

  if (storedRole === 'employer') {
    const storedOrganizationType = normalizeOrganizationType(otpData.organizationType)
    if (payload.organizationType && storedOrganizationType && payload.organizationType !== storedOrganizationType) {
      throw new HttpsError(
        'invalid-argument',
        'This OTP request belongs to a different employer organization type. Please request a new code.',
      )
    }
  }
}

const HTTPS_ERROR_STATUS_MAP = {
  'cancelled': 499,
  'unknown': 500,
  'invalid-argument': 400,
  'deadline-exceeded': 408,
  'not-found': 404,
  'already-exists': 409,
  'permission-denied': 403,
  'resource-exhausted': 429,
  'failed-precondition': 400,
  'aborted': 409,
  'out-of-range': 400,
  'unimplemented': 501,
  'internal': 500,
  'unavailable': 503,
  'data-loss': 500,
  'unauthenticated': 401,
}

const readHttpPayload = (request) => {
  if (request.body && typeof request.body === 'object') {
    if (request.body.data && typeof request.body.data === 'object') {
      return request.body.data
    }

    return request.body
  }

  return {}
}

const sendHttpError = (response, error) => {
  const errorCode = text(error?.code).toLowerCase() || 'internal'
  const status = HTTPS_ERROR_STATUS_MAP[errorCode] || 500
  const message = text(error?.message) || 'Unable to process the OTP request right now.'

  response.status(status).json({
    error: {
      status: errorCode,
      message,
    },
  })
}

const persistOtpRequest = async ({
  otpDocRef,
  existingOtp,
  email,
  role,
  companyName,
  fullName,
  organizationType,
}) => {
  const now = Date.now()
  const lastSentAt = timestampToMillis(existingOtp?.lastSentAt)

  if (existingOtp?.verifiedAt) {
    throw new HttpsError('already-exists', 'This email address has already been verified.')
  }

  if (lastSentAt && now - lastSentAt < OTP_COOLDOWN_SECONDS * 1000) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((OTP_COOLDOWN_SECONDS * 1000 - (now - lastSentAt)) / 1000),
    )

    throw new HttpsError(
      'failed-precondition',
      `Please wait ${retryAfterSeconds} seconds before requesting another OTP code.`,
    )
  }

  const resendCount = Number(existingOtp?.resendCount || 0)
  if (existingOtp && resendCount >= OTP_MAX_RESENDS) {
    throw new HttpsError(
      'resource-exhausted',
      'Too many OTP requests were made for this email. Please wait a few minutes and try again.',
    )
  }

  const nextCompanyName = companyName || text(existingOtp?.companyName)
  const nextFullName = fullName || text(existingOtp?.fullName)
  const nextOrganizationType = organizationType || normalizeOrganizationType(existingOtp?.organizationType)
  const code = createOtpCode()

  await otpDocRef.set({
    email,
    role,
    companyName: nextCompanyName,
    fullName: nextFullName,
    organizationType: role === 'employer' ? nextOrganizationType : '',
    hashedCode: hashOtp(email, code),
    attemptsRemaining: OTP_MAX_ATTEMPTS,
    resendCount: existingOtp ? resendCount + 1 : 0,
    createdAt: existingOtp?.createdAt || admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    lastSentAt: admin.firestore.FieldValue.serverTimestamp(),
    expiresAt: admin.firestore.Timestamp.fromMillis(now + otpTtlMs),
    verifiedAt: null,
  })

  try {
    await sendOtpEmail({
      email,
      code,
      companyName: nextCompanyName,
      organizationType: nextOrganizationType,
      role,
      fullName: nextFullName,
    })
  } catch (error) {
    await otpDocRef.delete().catch(() => {})
    console.error('Failed to send OTP email', error)
    throw toSendGridHttpsError(error)
  }

  return {
    sent: true,
    email: maskEmail(email),
    expiresInSeconds: otpTtlMs / 1000,
    cooldownSeconds: OTP_COOLDOWN_SECONDS,
  }
}

const sendEmployerRegistrationOtpHandler = async (rawData) => {
  const payload = assertEmployerOtpPayload(rawData, { requireOrganizationType: true })
  const { otpDocRef, otpData } = await loadOtpRecord(payload.email)

  return persistOtpRequest({
    otpDocRef,
    existingOtp: otpData,
    email: payload.email,
    role: payload.role,
    companyName: payload.companyName,
    fullName: payload.fullName,
    organizationType: payload.organizationType,
  })
}

const resendEmployerRegistrationOtpHandler = async (rawData) => {
  const payload = assertEmployerOtpPayload(rawData, { requireOrganizationType: false })
  const { otpDocRef, otpData } = await loadOtpRecord(payload.email)
  assertOtpRecordMatchesPayload(payload, otpData)

  return persistOtpRequest({
    otpDocRef,
    existingOtp: otpData,
    email: payload.email,
    role: payload.role,
    companyName: payload.companyName,
    fullName: payload.fullName,
    organizationType: payload.organizationType,
  })
}

const verifyEmployerRegistrationOtpHandler = async (rawData) => {
  const payload = assertEmployerOtpPayload(rawData, {
    requireCode: true,
    requireOrganizationType: false,
  })
  const { otpDocRef, otpData } = await loadOtpRecord(payload.email)
  const now = Date.now()

  if (!otpData) {
    throw new HttpsError('not-found', 'No OTP request was found for this email. Please request a new code.')
  }

  assertOtpRecordMatchesPayload(payload, otpData)

  if (otpData.verifiedAt) {
    await otpDocRef.set(
      {
        email: payload.email,
        role: payload.role,
        organizationType:
          payload.role === 'employer'
            ? payload.organizationType || normalizeOrganizationType(otpData.organizationType)
            : '',
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: admin.firestore.Timestamp.fromMillis(now + verifiedRegistrationTtlMs),
      },
      { merge: true },
    )

    return {
      verified: true,
      email: maskEmail(payload.email),
    }
  }

  const expiresAt = timestampToMillis(otpData.expiresAt)
  if (!expiresAt || expiresAt < now) {
    await otpDocRef.delete().catch(() => {})
    throw new HttpsError('deadline-exceeded', 'This OTP code has expired. Please request a new code.')
  }

  const attemptsRemaining = Number(otpData.attemptsRemaining || OTP_MAX_ATTEMPTS)
  if (attemptsRemaining <= 0) {
    await otpDocRef.delete().catch(() => {})
    throw new HttpsError(
      'permission-denied',
      'Too many incorrect OTP attempts were made. Please request a new code.',
    )
  }

  const expectedHash = hashOtp(payload.email, payload.code)
  if (expectedHash !== otpData.hashedCode) {
    const nextAttemptsRemaining = attemptsRemaining - 1

    if (nextAttemptsRemaining <= 0) {
      await otpDocRef.delete().catch(() => {})
      throw new HttpsError(
        'permission-denied',
        'Too many incorrect OTP attempts were made. Please request a new code.',
      )
    }

    await otpDocRef.set(
      {
        attemptsRemaining: nextAttemptsRemaining,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    )

    throw new HttpsError(
      'invalid-argument',
      `Incorrect OTP code. ${nextAttemptsRemaining} attempt${nextAttemptsRemaining === 1 ? '' : 's'} remaining.`,
    )
  }

  const verifiedAt = admin.firestore.FieldValue.serverTimestamp()
  const otpVerificationPatch = {
    email: payload.email,
    role: payload.role,
    organizationType:
      payload.role === 'employer'
        ? payload.organizationType || normalizeOrganizationType(otpData.organizationType)
        : '',
    verifiedAt,
    updatedAt: verifiedAt,
    attemptsRemaining: OTP_MAX_ATTEMPTS,
    expiresAt: admin.firestore.Timestamp.fromMillis(now + verifiedRegistrationTtlMs),
    uid: admin.firestore.FieldValue.delete(),
  }

  await otpDocRef.set(otpVerificationPatch, { merge: true })

  return {
    verified: true,
    email: maskEmail(payload.email),
  }
}

const deleteManagedAccountHandler = async (rawData, request) => {
  const { requesterUid, requesterRole } = await assertAdminRequest(request)
  const targetUid = text(rawData?.uid)
  const requestedRole = normalizeRole(rawData?.role)

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'A valid user id is required.')
  }

  if (targetUid === requesterUid) {
    throw new HttpsError('failed-precondition', 'Admins cannot delete their own account from the dashboard.')
  }

  const accountState = await loadManagedAccountState(targetUid, requestedRole)
  const userProfile = accountState.userSnapshot.exists ? accountState.userSnapshot.data() || {} : {}
  const applicantProfile = accountState.applicantSnapshot.exists ? accountState.applicantSnapshot.data() || {} : {}
  const employerProfile = accountState.employerSnapshot.exists ? accountState.employerSnapshot.data() || {} : {}
  const primaryProfile = accountState.userSnapshot.exists
    ? userProfile
    : accountState.applicantSnapshot.exists
      ? applicantProfile
      : accountState.employerSnapshot.exists
        ? employerProfile
        : {}
  const targetRole = normalizeRole(
    accountState.targetRole
    || requestedRole
    || primaryProfile.role
    || primaryProfile.user_role
    || primaryProfile.accountType,
  ) || requestedRole || 'user'
  const targetEmail = normalizeEmail(accountState.targetEmail || primaryProfile.email)
  const isApplicantTarget = targetRole === 'applicant'
  const isEmployerTarget = targetRole === 'employer'
  const workspaceOwnerId = text(
    userProfile.workspace_owner_id
    || userProfile.workspaceOwnerId
    || employerProfile.workspace_owner_id
    || employerProfile.workspaceOwnerId,
  )
  const workspaceOwnerEmail = normalizeEmail(
    userProfile.workspace_owner_email
    || userProfile.workspaceOwnerEmail
    || employerProfile.workspace_owner_email
    || employerProfile.workspaceOwnerEmail,
  )
  const workspaceOwnerRole = normalizeRole(
    userProfile.workspace_owner_role
    || userProfile.workspaceOwnerRole
    || employerProfile.workspace_owner_role
    || employerProfile.workspaceOwnerRole
    || targetRole,
  ) || 'employer'
  const isWorkspaceMember =
    userProfile.workspace_member === true
    || employerProfile.workspace_member === true
    || Boolean(workspaceOwnerId && workspaceOwnerId !== targetUid)
  const ownsWorkspace =
    isEmployerTarget
    && (
      !isWorkspaceMember
      || accountState.employerSnapshot.exists
      || workspaceOwnerId === targetUid
      || !workspaceOwnerId
    )
  const workspaceScopeId = text(ownsWorkspace ? targetUid : workspaceOwnerId)
  const workspaceScopeEmail = normalizeEmail(ownsWorkspace ? (targetEmail || workspaceOwnerEmail) : workspaceOwnerEmail)
  const businessAccountIdentityCandidates = buildBusinessAccountIdentityCandidates({
    accountState: {
      ...accountState,
      targetRole,
      targetEmail,
    },
    profile: primaryProfile,
    workspaceOwnerId: workspaceScopeId || targetUid,
    workspaceOwnerEmail: workspaceScopeEmail || targetEmail,
    workspaceOwnerRole,
  })

  const jobDocs = await collectDocsFromReadRefs([
    ...(isEmployerTarget
      ? buildCollectionEqualityReadRefs(JOBS_COLLECTION, 'employer_id', [targetUid])
      : []),
    ...(isEmployerTarget
      ? buildCollectionEqualityReadRefs(JOBS_COLLECTION, 'created_by', [targetUid])
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(JOBS_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(ownsWorkspace && targetEmail
      ? buildCollectionEqualityReadRefs(JOBS_COLLECTION, 'workspace_owner_email', [targetEmail], uniqueEmailValues)
      : []),
  ])
  const jobIds = uniqueTextValues(jobDocs.map((docSnapshot) => docSnapshot.id))

  const applicationDocs = await collectDocsFromReadRefs([
    ...buildCollectionInReadRefs(APPLY_JOBS_COLLECTION, 'job_id', jobIds),
    ...(isApplicantTarget
      ? buildCollectionEqualityReadRefs(APPLY_JOBS_COLLECTION, 'applicant_id', [targetUid])
      : []),
    ...(isApplicantTarget && targetEmail
      ? buildCollectionEqualityReadRefs(APPLY_JOBS_COLLECTION, 'applicant_email', [targetEmail], uniqueEmailValues)
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(APPLY_JOBS_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(ownsWorkspace && targetEmail
      ? buildCollectionEqualityReadRefs(APPLY_JOBS_COLLECTION, 'workspace_owner_email', [targetEmail], uniqueEmailValues)
      : []),
  ])
  const applicationIds = uniqueTextValues([
    ...applicationDocs.map((docSnapshot) => docSnapshot.id),
    ...applicationDocs.map((docSnapshot) => docSnapshot.data()?.application_id),
  ])

  const interviewDocs = await collectDocsFromReadRefs([
    ...buildCollectionInReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'application_id', applicationIds),
    ...buildCollectionInReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'job_id', jobIds),
    ...(isApplicantTarget
      ? buildCollectionEqualityReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'applicant_id', [targetUid])
      : []),
    ...(isApplicantTarget && targetEmail
      ? buildCollectionEqualityReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'applicant_email', [targetEmail], uniqueEmailValues)
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(ownsWorkspace && targetEmail
      ? buildCollectionEqualityReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'workspace_owner_email', [targetEmail], uniqueEmailValues)
      : []),
  ])

  const applicantScoreDocs = await collectDocsFromReadRefs([
    ...(isApplicantTarget
      ? buildCollectionEqualityReadRefs(BUSINESS_APPLICANT_SCORE_COLLECTION, 'applicant_id', [targetUid])
      : []),
    ...(isApplicantTarget && targetEmail
      ? buildCollectionEqualityReadRefs(BUSINESS_APPLICANT_SCORE_COLLECTION, 'applicant_email', [targetEmail], uniqueEmailValues)
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_APPLICANT_SCORE_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_APPLICANT_SCORE_COLLECTION, 'account_identity', businessAccountIdentityCandidates)
      : []),
  ])

  const assessmentTemplateDocs = ownsWorkspace
    ? await collectDocsFromReadRefs([
      ...buildCollectionEqualityReadRefs(BUSINESS_ASSESSMENT_TEMPLATE_COLLECTION, 'workspace_owner_id', [targetUid]),
    ])
    : []
  const trainingTemplateDocs = ownsWorkspace
    ? await collectDocsFromReadRefs([
      ...buildCollectionEqualityReadRefs(BUSINESS_TRAINING_TEMPLATE_COLLECTION, 'workspace_owner_id', [targetUid]),
    ])
    : []

  const assessmentAssignmentDocs = await collectDocsFromReadRefs([
    ...buildCollectionInReadRefs(BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION, 'application_id', applicationIds),
    ...(isApplicantTarget
      ? buildCollectionEqualityReadRefs(BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION, 'applicant_id', [targetUid])
      : []),
    ...(isApplicantTarget && targetEmail
      ? buildCollectionEqualityReadRefs(BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION, 'applicant_email', [targetEmail], uniqueEmailValues)
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
  ])

  const trainingAssignmentDocs = await collectDocsFromReadRefs([
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_TRAINING_ASSIGNMENT_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(isWorkspaceMember
      ? buildCollectionEqualityReadRefs(BUSINESS_TRAINING_ASSIGNMENT_COLLECTION, 'member_id', [targetUid])
      : []),
  ])
  const filteredTrainingAssignmentDocs =
    isWorkspaceMember && workspaceScopeId && !ownsWorkspace
      ? trainingAssignmentDocs.filter((docSnapshot) =>
        text(docSnapshot.data()?.workspace_owner_id) === workspaceScopeId)
      : trainingAssignmentDocs

  const paymentHistoryDocs = ownsWorkspace
    ? await collectDocsFromReadRefs([
      ...buildCollectionEqualityReadRefs(BUSINESS_PAYMENT_HISTORY_COLLECTION, 'workspace_owner_id', [targetUid]),
      ...(targetEmail
        ? buildCollectionEqualityReadRefs(BUSINESS_PAYMENT_HISTORY_COLLECTION, 'owner_email', [targetEmail], uniqueEmailValues)
        : []),
      ...buildCollectionEqualityReadRefs(BUSINESS_PAYMENT_HISTORY_COLLECTION, 'account_identity', businessAccountIdentityCandidates),
    ])
    : []

  const workspaceDirectoryDocs = ownsWorkspace
    ? [
      ...await collectWorkspaceSubcollectionDocs(targetUid, WORKSPACE_USERS_SUBCOLLECTION),
      ...await collectWorkspaceSubcollectionDocs(targetUid, MEMBER_EMPLOYER_SUBCOLLECTION),
    ]
    : await collectWorkspaceMembershipDirectoryDocs({
      workspaceOwnerId: workspaceScopeId,
      memberUid: targetUid,
    })

  let deletedWorkspaceMemberAccountsCount = 0
  if (ownsWorkspace) {
    deletedWorkspaceMemberAccountsCount = await deleteWorkspaceMemberAccounts({
      workspaceOwnerId: targetUid,
      requesterUid,
      requesterRole,
    })
  }

  const deletedJobsCount = await deleteDocumentRefs(jobDocs.map((docSnapshot) => docSnapshot.ref))
  const deletedApplicationsCount = await deleteDocumentRefs(applicationDocs.map((docSnapshot) => docSnapshot.ref))
  const deletedInterviewsCount = await deleteDocumentRefs(interviewDocs.map((docSnapshot) => docSnapshot.ref))
  const deletedApplicantScoresCount = await deleteDocumentRefs(applicantScoreDocs.map((docSnapshot) => docSnapshot.ref))
  const deletedAssessmentTemplatesCount = await deleteDocumentRefs(
    assessmentTemplateDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedTrainingTemplatesCount = await deleteDocumentRefs(
    trainingTemplateDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedAssessmentAssignmentsCount = await deleteDocumentRefs(
    assessmentAssignmentDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedTrainingAssignmentsCount = await deleteDocumentRefs(
    filteredTrainingAssignmentDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedPaymentHistoryCount = await deleteDocumentRefs(
    paymentHistoryDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedWorkspaceDirectoryCount = await deleteDocumentRefs(
    workspaceDirectoryDocs.map((docSnapshot) => docSnapshot.ref),
  )

  const deletedRelatedCounts = {
    applications: deletedApplicationsCount,
    interviews: deletedInterviewsCount,
    applicant_scores: deletedApplicantScoresCount,
    assessment_templates: deletedAssessmentTemplatesCount,
    training_templates: deletedTrainingTemplatesCount,
    assessment_assignments: deletedAssessmentAssignmentsCount,
    training_assignments: deletedTrainingAssignmentsCount,
    payment_history: deletedPaymentHistoryCount,
    workspace_directory_links: deletedWorkspaceDirectoryCount,
    workspace_member_accounts: deletedWorkspaceMemberAccountsCount,
  }

  const authState = await archiveAndDeleteManagedAccountState({
    accountState: {
      ...accountState,
      targetRole,
      targetEmail,
    },
    requesterUid,
    requesterRole,
    extraHistory: {
      deleted_jobs_count: deletedJobsCount,
      deleted_related_counts: deletedRelatedCounts,
      deleted_workspace_owner_id: workspaceScopeId,
      deleted_workspace_scope: ownsWorkspace ? 'workspace_owner' : isWorkspaceMember ? 'workspace_member' : '',
    },
  })

  return {
    deleted: true,
    uid: targetUid,
    role: targetRole,
    email: targetEmail,
    authState,
    deletedJobsCount,
    deletedRelatedCounts,
  }
}

const restoreDeletedManagedAccountHandler = async (rawData, request) => {
  const { requesterUid, requesterRole } = await assertAdminRequest(request)
  const targetUid = text(rawData?.uid)

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'A valid deleted user id is required.')
  }

  const deletedHistoryDocRef = db.collection(DELETED_USER_HISTORY_COLLECTION).doc(targetUid)
  const deletedHistorySnapshot = await deletedHistoryDocRef.get()

  if (!deletedHistorySnapshot.exists) {
    throw new HttpsError('not-found', 'Deleted user history was not found.')
  }

  const deletedHistory = deletedHistorySnapshot.data() || {}
  const userProfile = deletedHistory.user_profile && typeof deletedHistory.user_profile === 'object'
    ? deletedHistory.user_profile
    : null
  const applicantProfile = deletedHistory.applicant_profile && typeof deletedHistory.applicant_profile === 'object'
    ? deletedHistory.applicant_profile
    : null
  const employerProfile = deletedHistory.employer_profile && typeof deletedHistory.employer_profile === 'object'
    ? deletedHistory.employer_profile
    : null

  if (!userProfile && !applicantProfile && !employerProfile) {
    throw new HttpsError('failed-precondition', 'No stored profile snapshot is available to restore.')
  }

  const batch = db.batch()

  if (userProfile) {
    batch.set(db.collection(USERS_COLLECTION).doc(targetUid), userProfile, { merge: false })
  }

  if (applicantProfile) {
    batch.set(db.collection(APPLICANT_REGISTRATION_COLLECTION).doc(targetUid), applicantProfile, { merge: false })
  }

  if (employerProfile) {
    batch.set(db.collection(EMPLOYERS_COLLECTION).doc(targetUid), employerProfile, { merge: false })
  }

  batch.set(deletedHistoryDocRef, {
    status: 'restored',
    archived: false,
    restored_at: admin.firestore.FieldValue.serverTimestamp(),
    restored_by: requesterUid,
    restored_by_role: requesterRole,
  }, { merge: true })

  await batch.commit()

  let authState = 'missing'
  await admin.auth().updateUser(targetUid, { disabled: false }).then(() => {
    authState = 'active'
  }).catch((error) => {
    if (text(error?.code) === 'auth/user-not-found') return
    throw error
  })

  await deletedHistoryDocRef.set({
    auth_state: authState,
  }, { merge: true })

  return {
    restored: true,
    uid: targetUid,
    authState,
  }
}

const updateDeletedUserHistoryArchiveStateHandler = async (rawData, request) => {
  const { requesterUid, requesterRole } = await assertAdminRequest(request)
  const targetUid = text(rawData?.uid)

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'A valid deleted history id is required.')
  }

  const deletedHistoryDocRef = db.collection(DELETED_USER_HISTORY_COLLECTION).doc(targetUid)
  const deletedHistorySnapshot = await deletedHistoryDocRef.get()

  if (!deletedHistorySnapshot.exists) {
    throw new HttpsError('not-found', 'Deleted user history was not found.')
  }

  await deletedHistoryDocRef.set({
    archived: rawData?.archived === true,
    archive_updated_at: admin.firestore.FieldValue.serverTimestamp(),
    archive_updated_by: requesterUid,
    archive_updated_by_role: requesterRole,
  }, { merge: true })

  return {
    updated: true,
    uid: targetUid,
    archived: rawData?.archived === true,
  }
}

const deleteDeletedUserHistoryRecordHandler = async (rawData, request) => {
  await assertAdminRequest(request)
  const targetUid = text(rawData?.uid)

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'A valid deleted history id is required.')
  }

  const deletedHistoryDocRef = db.collection(DELETED_USER_HISTORY_COLLECTION).doc(targetUid)
  const deletedHistorySnapshot = await deletedHistoryDocRef.get()

  if (!deletedHistorySnapshot.exists) {
    throw new HttpsError('not-found', 'Deleted user history was not found.')
  }

  await deletedHistoryDocRef.delete()

  return {
    deleted: true,
    uid: targetUid,
  }
}

const createBusinessPayMongoCheckoutSessionHandler = async (rawData, request) => {
  const requesterUid = text(request?.auth?.uid)
  const requesterEmail = normalizeEmail(request?.auth?.token?.email)

  if (!requesterUid) {
    throw new HttpsError('unauthenticated', 'Sign in before starting a PayMongo checkout.')
  }

  const paymentMethodType = text(rawData?.paymentMethodType).toLowerCase()
  const amountInCentavos = Number(rawData?.amountInCentavos)
  const successUrl = text(rawData?.successUrl)
  const cancelUrl = text(rawData?.cancelUrl)
  const billingName = text(rawData?.billingName)
  const billingEmail = normalizeEmail(rawData?.billingEmail || requesterEmail)
  const billingPhone = text(rawData?.billingPhone)
  const lineItemName = text(rawData?.lineItemName) || 'Business Subscription'
  const description = text(rawData?.description) || 'Business subscription payment'

  if (paymentMethodType !== 'gcash') {
    throw new HttpsError('invalid-argument', 'Only GCash checkout is supported in this flow.')
  }

  if (!Number.isFinite(amountInCentavos) || amountInCentavos <= 0) {
    throw new HttpsError('invalid-argument', 'A valid payment amount is required.')
  }

  if (!billingName) {
    throw new HttpsError('invalid-argument', 'Billing name is required.')
  }

  if (!isValidEmail(billingEmail)) {
    throw new HttpsError('invalid-argument', 'A valid billing email is required.')
  }

  if (!isValidHttpUrl(successUrl) || !isValidHttpUrl(cancelUrl)) {
    throw new HttpsError('invalid-argument', 'Valid success and cancel URLs are required.')
  }

  const payload = await callPayMongoApi('/checkout_sessions', {
    method: 'POST',
    body: {
      data: {
        attributes: {
          billing: {
            name: billingName,
            email: billingEmail,
            phone: billingPhone || undefined,
          },
          send_email_receipt: true,
          show_description: true,
          show_line_items: true,
          description,
          line_items: [
            {
              currency: 'PHP',
              amount: amountInCentavos,
              name: lineItemName,
              quantity: 1,
            },
          ],
          payment_method_types: ['gcash'],
          success_url: successUrl,
          cancel_url: cancelUrl,
          metadata: {
            workspace_owner_uid: requesterUid,
            workspace_owner_email: billingEmail,
            subscription_plan_id: text(rawData?.subscriptionPlanId),
            receipt_code: text(rawData?.receiptCode),
            account_identity: text(rawData?.accountIdentity),
          },
        },
      },
    },
  })

  return {
    checkoutSessionId: text(payload?.data?.id),
    checkoutUrl: text(payload?.data?.attributes?.checkout_url),
    status: text(payload?.data?.attributes?.status || 'pending'),
  }
}

const verifyBusinessPayMongoCheckoutSessionHandler = async (rawData, request) => {
  const requesterUid = text(request?.auth?.uid)
  const checkoutSessionId = text(rawData?.checkoutSessionId)

  if (!requesterUid) {
    throw new HttpsError('unauthenticated', 'Sign in before verifying a PayMongo checkout.')
  }

  if (!checkoutSessionId) {
    throw new HttpsError('invalid-argument', 'A valid checkout session id is required.')
  }

  const payload = await callPayMongoApi(`/checkout_sessions/${encodeURIComponent(checkoutSessionId)}`)
  const attributes = payload?.data?.attributes || {}
  const paymentIntentStatus = text(
    attributes?.payment_intent?.attributes?.status
    || attributes?.payment_intent?.status,
  ).toLowerCase()
  const paymentStatuses = (Array.isArray(attributes?.payments) ? attributes.payments : [])
    .map((entry) => text(entry?.attributes?.status || entry?.status).toLowerCase())
    .filter(Boolean)
  const checkoutStatus = text(attributes?.status).toLowerCase()
  const isPaid =
    paymentIntentStatus === 'succeeded'
    || paymentStatuses.includes('paid')
    || paymentStatuses.includes('succeeded')

  return {
    checkoutSessionId,
    checkoutStatus,
    paymentIntentStatus,
    paymentStatuses,
    isPaid,
  }
}

const createBusinessWorkspaceUserHandler = async (rawData, request) => {
  const { requesterUid, requesterProfile, workspaceOwnerId } = await assertBusinessWorkspaceAccess(
    request,
    rawData,
    'create-user',
    true,
  )
  const fullName = text(rawData?.fullName)
  const email = normalizeEmail(rawData?.email)
  const password = String(rawData?.password || '')
  const roleId = text(rawData?.roleId || rawData?.permissionRoleId)

  if (!fullName || !email || !password.trim() || !roleId) {
    throw new HttpsError('invalid-argument', 'Please complete the full name, email, password, and assigned role fields.')
  }

  if (!isValidEmail(email)) {
    throw new HttpsError('invalid-argument', 'Use a valid email address for the workspace user.')
  }

  if (password.trim().length < 8) {
    throw new HttpsError('invalid-argument', 'Temporary password must be at least 8 characters long.')
  }

  const workspaceOwnerProfile = await loadProfileByUid(workspaceOwnerId)
  if (!workspaceOwnerProfile || normalizeOrganizationType(
    workspaceOwnerProfile.company_organization_type || workspaceOwnerProfile.companyOrganizationType,
  ) !== 'business') {
    throw new HttpsError('failed-precondition', 'The selected business workspace could not be loaded.')
  }

  const workspaceOwnerEmail = normalizeEmail(
    rawData?.workspaceOwnerEmail
    || rawData?.workspace_owner_email
    || workspaceOwnerProfile.email,
  )
  const workspaceOwnerRole = normalizeRole(
    rawData?.workspaceOwnerRole
    || rawData?.workspace_owner_role
    || workspaceOwnerProfile.role
    || 'employer',
  ) || 'employer'
  const workspaceOwnerName = text(
    rawData?.workspaceOwnerName
    || rawData?.workspace_owner_name
    || workspaceOwnerProfile.company_name
    || workspaceOwnerProfile.name,
  )
  const selectedRoleFromPayload = normalizeWorkspacePermissionRoleSnapshot({
    id: roleId,
    name: rawData?.permissionRoleName,
    color: rawData?.permissionRoleSnapshot?.color,
    modules: rawData?.permissionRoleSnapshot?.modules,
  })
  const availableRoles = mergeWorkspacePermissionRoles(
    resolveProfileWorkspacePermissionRoles(workspaceOwnerProfile),
    selectedRoleFromPayload ? [selectedRoleFromPayload] : [],
  )
  const selectedRole = availableRoles.find((role) => role.id === roleId) || selectedRoleFromPayload

  if (!selectedRole) {
    throw new HttpsError('failed-precondition', 'Choose an existing role before creating this workspace user.')
  }

  let authUserRecord = null
  let publicId = ''
  try {
    authUserRecord = await admin.auth().createUser({
      email,
      password: password.trim(),
      displayName: fullName,
      emailVerified: true,
      disabled: false,
    })
  } catch (error) {
    const errorCode = text(error?.code)
    if (errorCode === 'auth/email-already-exists') {
      throw new HttpsError('already-exists', 'This email address already has an account.')
    }
    if (errorCode === 'auth/invalid-password' || errorCode === 'auth/weak-password') {
      throw new HttpsError('invalid-argument', 'Temporary password must be at least 8 characters long.')
    }
    if (errorCode === 'auth/invalid-email') {
      throw new HttpsError('invalid-argument', 'Use a valid email address for the workspace user.')
    }
    if (errorCode === 'auth/operation-not-allowed') {
      throw new HttpsError('failed-precondition', 'Email and password sign-in is not enabled for this Firebase project.')
    }
    if (errorCode === 'auth/insufficient-permission') {
      throw new HttpsError('permission-denied', 'The deployed function does not have permission to create Auth users.')
    }
    if (errorCode === 'auth/quota-exceeded' || errorCode === 'auth/too-many-requests') {
      throw new HttpsError('resource-exhausted', 'Firebase Auth rate limits were reached. Please wait and try again.')
    }
    console.error('Workspace auth user creation failed', {
      workspaceOwnerId,
      requesterUid,
      email,
      roleId,
      error,
    })
    throw new HttpsError('internal', 'The workspace user could not be created right now because the backend Auth account creation failed.')
  }

  const createdAt = nowIso()
  try {
    try {
      publicId = await generateNextEmployerPublicId()
    } catch (error) {
      publicId = buildFallbackEmployerPublicId(authUserRecord.uid || email)
    }

    const userProfile = stripUndefined({
      id: authUserRecord.uid,
      uid: authUserRecord.uid,
      public_id: publicId,
      email,
      role: 'employer',
      name: fullName,
      approval_status: 'approved',
      email_verified: true,
      email_verified_at: createdAt,
      created_at: createdAt,
      reviewed_at: createdAt,
      rejection_reason: '',
      ban_reason: '',
      ban_duration: '',
      banned_until: '',
      company_name: text(rawData?.companyName || workspaceOwnerProfile.company_name || workspaceOwnerProfile.name || 'Business Workspace'),
      company_category: text(rawData?.companyCategory || workspaceOwnerProfile.company_category),
      company_location: text(rawData?.companyLocation || workspaceOwnerProfile.company_location),
      company_contact_number: text(rawData?.companyContactNumber || workspaceOwnerProfile.company_contact_number),
      company_organization_type: normalizeOrganizationType(
        rawData?.companyOrganizationType
        || rawData?.company_organization_type
        || workspaceOwnerProfile.company_organization_type
        || workspaceOwnerProfile.companyOrganizationType
        || 'business',
      ) || 'business',
      company_verification_document_1_path: '',
      company_verification_document_2_path: '',
      company_verification_document_3_path: '',
      active_subscription_plan: text(
        workspaceOwnerProfile.active_subscription_plan || workspaceOwnerProfile.activeSubscriptionPlan,
      ),
      active_subscription_mode: text(
        workspaceOwnerProfile.active_subscription_mode || workspaceOwnerProfile.activeSubscriptionMode,
      ),
      premium_trial_started_at: text(
        workspaceOwnerProfile.premium_trial_started_at || workspaceOwnerProfile.premiumTrialStartedAt,
      ),
      premium_trial_consumed_at: text(
        workspaceOwnerProfile.premium_trial_consumed_at
        || workspaceOwnerProfile.premiumTrialConsumedAt
        || workspaceOwnerProfile.premium_trial_started_at
        || workspaceOwnerProfile.premiumTrialStartedAt,
      ),
      premium_paid_started_at: text(
        workspaceOwnerProfile.premium_paid_started_at || workspaceOwnerProfile.premiumPaidStartedAt,
      ),
      workspace_member: true,
      workspace_owner_id: workspaceOwnerId,
      workspace_owner_email: workspaceOwnerEmail,
      workspace_owner_role: workspaceOwnerRole,
      workspace_owner_name: workspaceOwnerName,
      roleId: selectedRole.id,
      permissionRoleId: selectedRole.id,
      permissionRoleName: selectedRole.name,
      permissionRoleSnapshot: selectedRole,
      workspace_permission_role: selectedRole,
      workspace_permission_roles: availableRoles,
      status: 'Active',
      last_active: 'Account ready to log in',
    })

    const employerProfile = stripUndefined({
      id: authUserRecord.uid,
      uid: authUserRecord.uid,
      public_id: publicId,
      approval_status: 'approved',
      email_verified: true,
      email_verified_at: createdAt,
      created_at: createdAt,
      reviewed_at: createdAt,
      rejection_reason: '',
      ban_reason: '',
      ban_duration: '',
      banned_until: '',
      name: fullName,
      email,
      company_name: userProfile.company_name,
      company_category: userProfile.company_category,
      company_location: userProfile.company_location,
      company_contact_number: userProfile.company_contact_number,
      active_subscription_plan: userProfile.active_subscription_plan,
      active_subscription_mode: userProfile.active_subscription_mode,
      premium_trial_started_at: userProfile.premium_trial_started_at,
      premium_trial_consumed_at: userProfile.premium_trial_consumed_at,
      premium_paid_started_at: userProfile.premium_paid_started_at,
      company_organization_type: userProfile.company_organization_type,
      company_verification_document_1_path: '',
      company_verification_document_2_path: '',
      company_verification_document_3_path: '',
      role: 'employer',
      account_type: 'business',
      workspace_member: true,
      workspace_owner_id: workspaceOwnerId,
      workspace_owner_email: workspaceOwnerEmail,
      workspace_owner_role: workspaceOwnerRole,
      workspace_owner_name: workspaceOwnerName,
      role_id: selectedRole.id,
      permission_role_id: selectedRole.id,
      permission_role_name: selectedRole.name,
      permission_role_snapshot: selectedRole,
      workspace_permission_role: selectedRole,
      workspace_permission_roles: availableRoles,
      user: {
        id: authUserRecord.uid,
        email,
        name: fullName,
        role: 'employer',
      },
    })
    const workspaceDirectoryRecord = buildWorkspaceDirectoryRecord({
      userProfile,
      workspaceOwnerId,
      workspaceOwnerProfile,
      role: selectedRole,
      createdAt,
      includeCreatedServerTimestamp: true,
    })
    const batch = db.batch()

    batch.set(db.collection(USERS_COLLECTION).doc(authUserRecord.uid), userProfile, { merge: false })
    batch.set(db.collection(EMPLOYERS_COLLECTION).doc(authUserRecord.uid), employerProfile, { merge: false })
    batch.set(
      db.collection(EMPLOYERS_COLLECTION).doc(workspaceOwnerId).collection(WORKSPACE_USERS_SUBCOLLECTION).doc(authUserRecord.uid),
      workspaceDirectoryRecord,
      { merge: true },
    )
    batch.set(db.collection(USERS_COLLECTION).doc(workspaceOwnerId), {
      workspace_permission_roles: availableRoles,
      updated_at: nowIso(),
    }, { merge: true })
    batch.set(db.collection(EMPLOYERS_COLLECTION).doc(workspaceOwnerId), {
      workspace_permission_roles: availableRoles,
      updated_at: nowIso(),
    }, { merge: true })

    await batch.commit()

    await recordSystemActivity({
      requesterUid,
      requesterProfile,
      action: 'account.workspace.create',
      actionLabel: 'Workspace user created',
      description: `${fullName} was added to business workspace ${workspaceOwnerId}.`,
      targetType: 'workspace_user',
      targetId: authUserRecord.uid,
      targetName: fullName,
      targetEmail: email,
      metadata: {
        workspace_owner_id: workspaceOwnerId,
        permission_role_id: selectedRole.id,
      },
    })

    return {
      created: true,
      user: userProfile,
    }
  } catch (error) {
    if (authUserRecord?.uid) {
      await admin.auth().deleteUser(authUserRecord.uid).catch(() => {})
    }

    if (error instanceof HttpsError) throw error

    console.error('Workspace user profile creation failed', {
      workspaceOwnerId,
      requesterUid,
      email,
      roleId,
      error,
    })
    throw new HttpsError('internal', 'The workspace user could not be created right now because the backend profile save failed.')
  }
}

const saveBusinessWorkspacePermissionsHandler = async (rawData, request) => {
  const { requesterUid, requesterProfile, workspaceOwnerId } = await assertBusinessWorkspaceAccess(
    request,
    rawData,
    'permissions',
    true,
  )
  const normalizedRoles = normalizeWorkspacePermissionRoles(rawData?.roles)

  if (!normalizedRoles.length) {
    throw new HttpsError('invalid-argument', 'Create at least one workspace permission role before saving.')
  }

  const selectedRoleId = text(rawData?.selectedRoleId || normalizedRoles[0]?.id)
  const selectedRole = normalizedRoles.find((role) => role.id === selectedRoleId) || normalizedRoles[0] || null
  const workspaceUsers = await collectWorkspaceUserSnapshotsForOwner(workspaceOwnerId)
  const workspaceUserCount = workspaceUsers.length || Math.max(0, Number(rawData?.workspaceUserCount) || 0)
  const ownerBatch = db.batch()

  ownerBatch.set(db.collection(USERS_COLLECTION).doc(workspaceOwnerId), {
    workspace_permission_roles: normalizedRoles,
    workspacePermissionRoles: normalizedRoles,
    updated_at: nowIso(),
  }, { merge: true })
  ownerBatch.set(db.collection(EMPLOYERS_COLLECTION).doc(workspaceOwnerId), {
    workspace_permission_roles: normalizedRoles,
    workspacePermissionRoles: normalizedRoles,
    updated_at: nowIso(),
  }, { merge: true })
  await ownerBatch.commit()

  const workspaceDirectoryCollection = db.collection(EMPLOYERS_COLLECTION)
    .doc(workspaceOwnerId)
    .collection(WORKSPACE_USERS_SUBCOLLECTION)

  for (let index = 0; index < workspaceUsers.length; index += 120) {
    const batch = db.batch()

    workspaceUsers.slice(index, index + 120).forEach((docSnapshot) => {
      const workspaceUser = {
        id: docSnapshot.id,
        ...docSnapshot.data(),
      }
      const { profilePayload, directoryPayload } = buildWorkspaceMemberPermissionRealtimeUpdate({
        userProfile: workspaceUser,
        availableRoles: normalizedRoles,
      })

      batch.set(db.collection(USERS_COLLECTION).doc(docSnapshot.id), profilePayload, { merge: true })
      batch.set(db.collection(EMPLOYERS_COLLECTION).doc(docSnapshot.id), profilePayload, { merge: true })
      batch.set(workspaceDirectoryCollection.doc(docSnapshot.id), directoryPayload, { merge: true })
    })

    await batch.commit()
  }

  void recordSystemActivity({
    requesterUid,
    requesterProfile,
    action: 'account.workspace.permissions',
    actionLabel: 'Workspace roles saved',
    description: `Workspace permission roles were updated for ${workspaceOwnerId}.`,
    targetType: 'employer',
    targetId: workspaceOwnerId,
    metadata: {
      role_ids: normalizedRoles.map((role) => role.id),
      selected_role_id: selectedRole?.id || '',
      updated_workspace_user_count: workspaceUserCount,
    },
  })

  return {
    saved: true,
    roles: normalizedRoles,
    selectedRoleId: selectedRole?.id || '',
    updatedWorkspaceUserCount: workspaceUserCount,
  }
}

const syncBusinessWorkspaceUserDirectoryHandler = async (rawData, request) => {
  const { requesterUid, requesterProfile, workspaceOwnerId } = await assertBusinessWorkspaceAccess(
    request,
    rawData,
    'user-overview',
    false,
  )
  const workspaceOwnerProfile = await loadProfileByUid(workspaceOwnerId)

  if (!workspaceOwnerProfile) {
    throw new HttpsError('failed-precondition', 'The selected business workspace could not be loaded.')
  }

  const workspaceRoles = resolveProfileWorkspacePermissionRoles(workspaceOwnerProfile)
  const workspaceUsers = await collectWorkspaceUserSnapshotsForOwner(workspaceOwnerId)
  const workspaceDirectoryCollection = db.collection(EMPLOYERS_COLLECTION)
    .doc(workspaceOwnerId)
    .collection(WORKSPACE_USERS_SUBCOLLECTION)
  const existingDirectorySnapshot = await workspaceDirectoryCollection.get()
  const activeUserIds = new Set()

  for (let index = 0; index < workspaceUsers.length; index += 125) {
    const batch = db.batch()
    workspaceUsers.slice(index, index + 125).forEach((docSnapshot) => {
      const workspaceUser = {
        id: docSnapshot.id,
        ...docSnapshot.data(),
      }
      const matchedRole = resolveAssignedWorkspacePermissionRole(workspaceUser, workspaceRoles)
      const directoryRecord = buildWorkspaceDirectoryRecord({
        userProfile: workspaceUser,
        workspaceOwnerId,
        workspaceOwnerProfile,
        role: matchedRole,
      })

      activeUserIds.add(docSnapshot.id)
      batch.set(workspaceDirectoryCollection.doc(docSnapshot.id), directoryRecord, { merge: true })
    })
    await batch.commit()
  }

  const staleDirectoryDocs = existingDirectorySnapshot.docs.filter((docSnapshot) => !activeUserIds.has(docSnapshot.id))
  for (let index = 0; index < staleDirectoryDocs.length; index += 400) {
    const batch = db.batch()
    staleDirectoryDocs.slice(index, index + 400).forEach((docSnapshot) => batch.delete(docSnapshot.ref))
    await batch.commit()
  }

  await recordSystemActivity({
    requesterUid,
    requesterProfile,
    action: 'account.workspace.sync',
    actionLabel: 'Workspace directory synchronized',
    description: `Workspace directory synchronized for ${workspaceOwnerId}.`,
    targetType: 'employer',
    targetId: workspaceOwnerId,
    metadata: {
      synced_workspace_user_count: workspaceUsers.length,
      deleted_directory_record_count: staleDirectoryDocs.length,
    },
  })

  return {
    synced: true,
    workspaceOwnerId,
    syncedWorkspaceUserCount: workspaceUsers.length,
  }
}

exports.sendEmployerRegistrationOtp = onCall(publicCallableOptions, async (request) =>
  sendEmployerRegistrationOtpHandler(request.data))

exports.resendEmployerRegistrationOtp = onCall(publicCallableOptions, async (request) =>
  resendEmployerRegistrationOtpHandler(request.data))

exports.verifyEmployerRegistrationOtp = onCall(publicCallableOptions, async (request) =>
  verifyEmployerRegistrationOtpHandler(request.data))

exports.deleteManagedAccount = onCall(async (request) =>
  deleteManagedAccountHandler(request.data, request))

exports.restoreDeletedManagedAccount = onCall(async (request) =>
  restoreDeletedManagedAccountHandler(request.data, request))

exports.updateDeletedUserHistoryArchiveState = onCall(async (request) =>
  updateDeletedUserHistoryArchiveStateHandler(request.data, request))

exports.deleteDeletedUserHistoryRecord = onCall(async (request) =>
  deleteDeletedUserHistoryRecordHandler(request.data, request))

exports.publishBusinessJobPost = onCall(async (request) =>
  publishBusinessJobPostHandler(request.data, request))

exports.updateBusinessJobPost = onCall(async (request) =>
  updateBusinessJobPostHandler(request.data, request))

exports.deleteBusinessJobPost = onCall(async (request) =>
  deleteBusinessJobPostHandler(request.data, request))

exports.createBusinessWorkspaceUser = onCall(async (request) =>
  createBusinessWorkspaceUserHandler(request.data, request))

exports.saveBusinessWorkspacePermissions = onCall(async (request) =>
  saveBusinessWorkspacePermissionsHandler(request.data, request))

exports.syncBusinessWorkspaceUserDirectory = onCall(async (request) =>
  syncBusinessWorkspaceUserDirectoryHandler(request.data, request))

exports.createBusinessPayMongoCheckoutSession = onCall(async (request) =>
  createBusinessPayMongoCheckoutSessionHandler(request.data, request))

exports.verifyBusinessPayMongoCheckoutSession = onCall(async (request) =>
  verifyBusinessPayMongoCheckoutSessionHandler(request.data, request))

const getDocuSignConfig = () => {
  const provider = text(process.env.DOCUSIGN_PROVIDER || 'docusign').toLowerCase()
  const integrationKey = text(process.env.DOCUSIGN_INTEGRATION_KEY)
  const userId = text(process.env.DOCUSIGN_USER_ID)
  const accountId = text(process.env.DOCUSIGN_ACCOUNT_ID)
  const oauthBaseUrl = text(process.env.DOCUSIGN_OAUTH_BASE_URL || 'account-d.docusign.com')
  const restBaseUrl = text(process.env.DOCUSIGN_REST_BASE_URL || 'https://demo.docusign.net/restapi').replace(/\/+$/, '')
  const privateKey = text(process.env.DOCUSIGN_PRIVATE_KEY).replace(/\\n/g, '\n')
  const defaultReturnUrl = text(process.env.DOCUSIGN_RETURN_URL)

  if (!integrationKey || !userId || !accountId || !privateKey) {
    throw new HttpsError(
      'failed-precondition',
      'DocuSign is not configured yet. Add DOCUSIGN_INTEGRATION_KEY, DOCUSIGN_USER_ID, DOCUSIGN_ACCOUNT_ID, and DOCUSIGN_PRIVATE_KEY to Firebase Functions.',
    )
  }

  if (!isPemPrivateKey(privateKey)) {
    throw new HttpsError(
      'failed-precondition',
      'DOCUSIGN_PRIVATE_KEY must be the full RSA private key PEM in functions/.env, including the BEGIN and END PRIVATE KEY lines.',
    )
  }

  return {
    provider,
    integrationKey,
    userId,
    accountId,
    oauthBaseUrl,
    restBaseUrl,
    privateKey,
    defaultReturnUrl,
  }
}

const base64UrlEncode = (value) =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')

const createDocuSignJwtAssertion = (config) => {
  const issuedAt = Math.floor(Date.now() / 1000)
  const expiresAt = issuedAt + 3600
  const encodedHeader = base64UrlEncode({
    alg: 'RS256',
    typ: 'JWT',
  })
  const encodedPayload = base64UrlEncode({
    iss: config.integrationKey,
    sub: config.userId,
    aud: config.oauthBaseUrl,
    iat: issuedAt,
    exp: expiresAt,
    scope: 'signature impersonation',
  })
  const signingInput = `${encodedHeader}.${encodedPayload}`
  const signature = crypto
    .sign('RSA-SHA256', Buffer.from(signingInput), config.privateKey)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')

  return `${signingInput}.${signature}`
}

const requestDocuSignAccessToken = async (config) => {
  const response = await fetch(`https://${config.oauthBaseUrl}/oauth/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: createDocuSignJwtAssertion(config),
    }).toString(),
  })

  const payload = await response.json().catch(() => ({}))

  if (!response.ok || !text(payload?.access_token)) {
    throw new HttpsError(
      response.status === 401 ? 'permission-denied' : 'internal',
      text(payload?.error_description || payload?.error || 'Unable to authenticate with DocuSign.'),
    )
  }

  return text(payload.access_token)
}

const callDocuSignApi = async (config, path, options = {}) => {
  const accessToken = await requestDocuSignAccessToken(config)
  const response = await fetch(`${config.restBaseUrl}${path}`, {
    method: options.method || 'GET',
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json',
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await response.json().catch(() => ({}))

  if (!response.ok) {
    const errorMessage = text(
      payload?.message
      || payload?.error_description
      || payload?.error
      || payload?.details
      || 'DocuSign request failed.',
    )

    throw new HttpsError(
      response.status === 401 || response.status === 403 ? 'permission-denied' : 'internal',
      errorMessage,
    )
  }

  return payload
}

const buildDocuSignContractHtml = (contract = {}) => {
  const contractTitle = escapeHtml(contract.contract_title || contract.contractTitle || 'Employment Contract')
  const applicantName = escapeHtml(contract.applicant_name || contract.applicantName || 'Applicant')
  const applicantEmail = escapeHtml(contract.applicant_email || contract.applicantEmail || '')
  const businessName = escapeHtml(contract.business_name || contract.businessName || contract.workspace_owner_name || 'Business')
  const businessEmail = escapeHtml(contract.workspace_owner_email || contract.workspaceOwnerEmail || '')
  const jobTitle = escapeHtml(contract.job_title || contract.jobTitle || 'Applied Role')
  const salaryOffer = escapeHtml(contract.salary_offer || contract.salaryOffer || 'To be finalized by the business')
  const employmentType = escapeHtml(contract.employment_type || contract.employmentType || 'Full-time')
  const startDate = escapeHtml(contract.start_date || contract.startDate || 'To be finalized')
  const notes = escapeHtml(contract.notes || '')
  const contractBody = escapeHtml(contract.contract_body || contract.contractBody || '')
    .replace(/\r?\n/g, '<br />')

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${contractTitle}</title>
    <style>
      body { font-family: Arial, sans-serif; color: #223126; padding: 28px; line-height: 1.55; }
      h1, h2, h3 { margin: 0 0 12px; }
      .meta { margin: 18px 0; padding: 16px; border: 1px solid #d8e6dc; border-radius: 12px; background: #f8fcf9; }
      .meta p { margin: 4px 0; }
      .copy { margin-top: 22px; white-space: normal; }
      .signatures { margin-top: 34px; display: grid; gap: 18px; }
      .signature-box { border-top: 1px solid #99b7a3; padding-top: 12px; min-height: 84px; }
      .signature-anchor { color: transparent; user-select: none; }
    </style>
  </head>
  <body>
    <h1>${contractTitle}</h1>
    <p>This contract is prepared between <strong>${businessName}</strong> and <strong>${applicantName}</strong>.</p>

    <section class="meta">
      <p><strong>Applicant:</strong> ${applicantName}${applicantEmail ? ` (${applicantEmail})` : ''}</p>
      <p><strong>Business:</strong> ${businessName}${businessEmail ? ` (${businessEmail})` : ''}</p>
      <p><strong>Role:</strong> ${jobTitle}</p>
      <p><strong>Salary Offer:</strong> ${salaryOffer}</p>
      <p><strong>Employment Type:</strong> ${employmentType}</p>
      <p><strong>Start Date:</strong> ${startDate}</p>
    </section>

    <section class="copy">
      <h3>Agreement</h3>
      <p>${contractBody || 'The business and applicant agree to the employment terms stated in this contract.'}</p>
    </section>

    ${notes ? `<section class="copy"><h3>Notes</h3><p>${notes.replace(/\r?\n/g, '<br />')}</p></section>` : ''}

    <section class="signatures">
      <div class="signature-box">
        <strong>Applicant Signature</strong>
        <p>${applicantName}</p>
        <span class="signature-anchor">/sig-applicant/</span>
      </div>
      <div class="signature-box">
        <strong>Business Signature</strong>
        <p>${businessName}</p>
        <span class="signature-anchor">/sig-business/</span>
      </div>
    </section>
  </body>
</html>`
}

const getContractSigningDocRef = (contractId) =>
  db.collection(CONTRACT_SIGNING_COLLECTION).doc(contractId)

const loadContractSigningRecord = async (contractId) => {
  const normalizedContractId = text(contractId)
  if (!normalizedContractId) {
    throw new HttpsError('invalid-argument', 'A valid contract ID is required.')
  }

  const docRef = getContractSigningDocRef(normalizedContractId)
  const snapshot = await docRef.get()
  if (!snapshot.exists) {
    throw new HttpsError('not-found', 'Contract signing record was not found.')
  }

  return {
    id: snapshot.id,
    ref: docRef,
    data: snapshot.data() || {},
  }
}

const assertContractParticipantAccess = (request, contractRecord, actorRole) => {
  const requesterUid = assertSignedInRequest(request, 'Sign in before opening the contract signing session.')
  const requesterEmail = normalizeEmail(request?.auth?.token?.email)
  const normalizedActorRole = text(actorRole).toLowerCase()
  const contractData = contractRecord?.data || {}

  const applicantId = text(contractData.applicant_id || contractData.applicantId)
  const applicantEmail = normalizeEmail(contractData.applicant_email || contractData.applicantEmail)
  const workspaceOwnerId = text(contractData.workspace_owner_id || contractData.workspaceOwnerId)
  const workspaceOwnerEmail = normalizeEmail(contractData.workspace_owner_email || contractData.workspaceOwnerEmail)

  const isApplicant =
    (applicantId && requesterUid === applicantId)
    || (applicantEmail && requesterEmail === applicantEmail)
  const isBusiness =
    (workspaceOwnerId && requesterUid === workspaceOwnerId)
    || (workspaceOwnerEmail && requesterEmail === workspaceOwnerEmail)

  if (normalizedActorRole === 'applicant' && !isApplicant) {
    throw new HttpsError('permission-denied', 'Only the applicant can open this signing session.')
  }

  if (normalizedActorRole === 'business' && !isBusiness) {
    throw new HttpsError('permission-denied', 'Only the business can open this signing session.')
  }

  if (!isApplicant && !isBusiness) {
    throw new HttpsError('permission-denied', 'You do not have access to this contract signing record.')
  }

  return {
    requesterUid,
    requesterEmail,
    actorRole: normalizedActorRole || (isBusiness ? 'business' : 'applicant'),
  }
}

const buildDocuSignEnvelopePayload = (contractData = {}) => {
  const applicantEmail = normalizeEmail(contractData.applicant_email || contractData.applicantEmail)
  const applicantName = text(contractData.applicant_name || contractData.applicantName)
  const businessEmail = normalizeEmail(contractData.workspace_owner_email || contractData.workspaceOwnerEmail)
  const businessName = text(contractData.workspace_owner_name || contractData.workspaceOwnerName || contractData.business_name || contractData.businessName)

  if (!isValidEmail(applicantEmail) || !isValidEmail(businessEmail)) {
    throw new HttpsError('invalid-argument', 'Both the applicant and business must have valid email addresses for DocuSign.')
  }

  const applicantClientUserId = `applicant:${text(contractData.applicant_id || contractData.applicantId || applicantEmail)}`
  const businessClientUserId = `business:${text(contractData.workspace_owner_id || contractData.workspaceOwnerId || businessEmail)}`
  const htmlDocument = buildDocuSignContractHtml(contractData)

  return {
    applicantClientUserId,
    businessClientUserId,
    body: {
      emailSubject: `Contract for ${text(contractData.job_title || contractData.jobTitle || 'your application') || 'your application'}`,
      documents: [
        {
          documentBase64: Buffer.from(htmlDocument).toString('base64'),
          name: `${text(contractData.contract_title || contractData.contractTitle || 'employment-contract') || 'employment-contract'}.html`,
          fileExtension: 'html',
          documentId: '1',
        },
      ],
      recipients: {
        signers: [
          {
            email: applicantEmail,
            name: applicantName || 'Applicant',
            recipientId: '1',
            routingOrder: '1',
            clientUserId: applicantClientUserId,
            embeddedRecipientStartURL: 'SIGN_AT_DOCUSIGN',
            tabs: {
              signHereTabs: [
                {
                  anchorString: '/sig-applicant/',
                  anchorUnits: 'pixels',
                  anchorXOffset: '0',
                  anchorYOffset: '0',
                },
              ],
            },
          },
          {
            email: businessEmail,
            name: businessName || 'Business',
            recipientId: '2',
            routingOrder: '2',
            clientUserId: businessClientUserId,
            embeddedRecipientStartURL: 'SIGN_AT_DOCUSIGN',
            tabs: {
              signHereTabs: [
                {
                  anchorString: '/sig-business/',
                  anchorUnits: 'pixels',
                  anchorXOffset: '0',
                  anchorYOffset: '0',
                },
              ],
            },
          },
        ],
      },
      status: 'sent',
    },
  }
}

const createDocuSignEnvelope = async (config, contractData = {}) => {
  const payload = buildDocuSignEnvelopePayload(contractData)
  const response = await callDocuSignApi(
    config,
    `/v2.1/accounts/${encodeURIComponent(config.accountId)}/envelopes`,
    {
      method: 'POST',
      body: payload.body,
    },
  )

  return {
    envelopeId: text(response?.envelopeId || response?.envelope_id),
    applicantClientUserId: payload.applicantClientUserId,
    businessClientUserId: payload.businessClientUserId,
  }
}

const createDocuSignRecipientView = async (config, { contractData, envelopeId, actorRole, returnUrl }) => {
  const normalizedActorRole = text(actorRole).toLowerCase() === 'business' ? 'business' : 'applicant'
  const recipientId = normalizedActorRole === 'business' ? '2' : '1'
  const clientUserId = normalizedActorRole === 'business'
    ? `business:${text(contractData.workspace_owner_id || contractData.workspaceOwnerId || contractData.workspace_owner_email || contractData.workspaceOwnerEmail)}`
    : `applicant:${text(contractData.applicant_id || contractData.applicantId || contractData.applicant_email || contractData.applicantEmail)}`
  const signerEmail = normalizeEmail(
    normalizedActorRole === 'business'
      ? (contractData.workspace_owner_email || contractData.workspaceOwnerEmail)
      : (contractData.applicant_email || contractData.applicantEmail),
  )
  const signerName = text(
    normalizedActorRole === 'business'
      ? (contractData.workspace_owner_name || contractData.workspaceOwnerName || contractData.business_name || contractData.businessName)
      : (contractData.applicant_name || contractData.applicantName),
  )
  const resolvedReturnUrl = text(returnUrl || config.defaultReturnUrl)

  if (!isValidHttpUrl(resolvedReturnUrl)) {
    throw new HttpsError('invalid-argument', 'A valid return URL is required to open the embedded signing page.')
  }

  const response = await callDocuSignApi(
    config,
    `/v2.1/accounts/${encodeURIComponent(config.accountId)}/envelopes/${encodeURIComponent(envelopeId)}/views/recipient`,
    {
      method: 'POST',
      body: {
        authenticationMethod: 'none',
        clientUserId,
        recipientId,
        returnUrl: resolvedReturnUrl,
        userName: signerName || (normalizedActorRole === 'business' ? 'Business' : 'Applicant'),
        email: signerEmail,
      },
    },
  )

  return text(response?.url)
}

const syncDocuSignEnvelopeBackToContract = async (config, contractRecord) => {
  const contractData = contractRecord?.data || {}
  const envelopeId = text(contractData.provider_envelope_id || contractData.providerEnvelopeId)

  if (!envelopeId) {
    return {
      contractStatus: text(contractData.status || 'sent') || 'sent',
      providerEnvelopeId: '',
    }
  }

  const [envelopeDetails, recipientsPayload] = await Promise.all([
    callDocuSignApi(
      config,
      `/v2.1/accounts/${encodeURIComponent(config.accountId)}/envelopes/${encodeURIComponent(envelopeId)}`,
    ),
    callDocuSignApi(
      config,
      `/v2.1/accounts/${encodeURIComponent(config.accountId)}/envelopes/${encodeURIComponent(envelopeId)}/recipients`,
    ),
  ])

  const recipients = Array.isArray(recipientsPayload?.signers) ? recipientsPayload.signers : []
  const applicantEmail = normalizeEmail(contractData.applicant_email || contractData.applicantEmail)
  const businessEmail = normalizeEmail(contractData.workspace_owner_email || contractData.workspaceOwnerEmail)
  const applicantRecipient = recipients.find((entry) => normalizeEmail(entry?.email) === applicantEmail) || null
  const businessRecipient = recipients.find((entry) => normalizeEmail(entry?.email) === businessEmail) || null
  const applicantCompletedAt = text(applicantRecipient?.completedDateTime || applicantRecipient?.completedDateTimeUTC)
  const businessCompletedAt = text(businessRecipient?.completedDateTime || businessRecipient?.completedDateTimeUTC)
  const providerStatus = text(envelopeDetails?.status).toLowerCase()
  const providerApplicantStatus = text(applicantRecipient?.status).toLowerCase()
  const providerBusinessStatus = text(businessRecipient?.status).toLowerCase()
  const contractStatus = providerBusinessStatus === 'completed' || providerStatus === 'completed'
    ? 'completed'
    : providerApplicantStatus === 'completed'
      ? 'applicant_signed'
      : text(contractData.status || 'sent') || 'sent'
  const syncTime = nowIso()

  await contractRecord.ref.set(stripUndefined({
    signature_provider: config.provider,
    signature_mode: 'embedded',
    provider_envelope_id: envelopeId,
    provider_status: providerStatus,
    provider_applicant_status: providerApplicantStatus,
    provider_business_status: providerBusinessStatus,
    provider_last_synced_at: syncTime,
    status: contractStatus,
    applicant_signed_at: contractStatus === 'applicant_signed' || contractStatus === 'completed'
      ? (text(contractData.applicant_signed_at || contractData.applicantSignedAt) || applicantCompletedAt || nowIso())
      : (text(contractData.applicant_signed_at || contractData.applicantSignedAt) || undefined),
    business_signed_at: contractStatus === 'completed'
      ? (text(contractData.business_signed_at || contractData.businessSignedAt) || businessCompletedAt || nowIso())
      : (text(contractData.business_signed_at || contractData.businessSignedAt) || undefined),
    completed_at: contractStatus === 'completed'
      ? (text(contractData.completed_at || contractData.completedAt) || businessCompletedAt || nowIso())
      : undefined,
    updated_at: syncTime,
    updated_at_server: admin.firestore.FieldValue.serverTimestamp(),
  }), { merge: true })

  return {
    contractStatus,
    providerEnvelopeId: envelopeId,
    providerStatus,
    providerApplicantStatus,
    providerBusinessStatus,
    applicantSignedAt: applicantCompletedAt,
    businessSignedAt: businessCompletedAt,
    completedAt: contractStatus === 'completed' ? (businessCompletedAt || applicantCompletedAt || nowIso()) : '',
  }
}

const createContractSigningProviderSessionHandler = async (rawData, request) => {
  const contractRecord = await loadContractSigningRecord(rawData?.contractId)
  const access = assertContractParticipantAccess(request, contractRecord, rawData?.actorRole)
  const config = getDocuSignConfig()
  const contractData = contractRecord.data || {}
  let envelopeId = text(contractData.provider_envelope_id || contractData.providerEnvelopeId)

  if (!envelopeId) {
    const createdEnvelope = await createDocuSignEnvelope(config, contractData)
    envelopeId = createdEnvelope.envelopeId

    await contractRecord.ref.set({
      signature_provider: config.provider,
      signature_mode: 'embedded',
      provider_envelope_id: envelopeId,
      provider_status: 'sent',
      updated_at: nowIso(),
      updated_at_server: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true })
  }

  const signingUrl = await createDocuSignRecipientView(config, {
    contractData: {
      ...contractData,
      provider_envelope_id: envelopeId,
    },
    envelopeId,
    actorRole: access.actorRole,
    returnUrl: rawData?.returnUrl,
  })

  await contractRecord.ref.set({
    provider_last_synced_at: nowIso(),
    updated_at: nowIso(),
    updated_at_server: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true })

  return {
    provider: config.provider,
    mode: 'embedded',
    actorRole: access.actorRole,
    contractId: contractRecord.id,
    envelopeId,
    signingUrl,
  }
}

const syncContractSigningProviderStatusHandler = async (rawData, request) => {
  const contractRecord = await loadContractSigningRecord(rawData?.contractId)
  assertContractParticipantAccess(request, contractRecord)
  const config = getDocuSignConfig()
  return syncDocuSignEnvelopeBackToContract(config, contractRecord)
}

const extractSendGridErrorMessage = (error) => {
  const responseErrors = Array.isArray(error?.response?.body?.errors)
    ? error.response.body.errors
    : []
  const messages = responseErrors
    .map((entry) => text(entry?.message))
    .filter(Boolean)

  return messages.join(' ')
}

const toSendGridHttpsError = (error) => {
  const statusCode = Number(
    error?.code || error?.statusCode || error?.response?.statusCode || error?.response?.status,
  )
  const providerMessage = extractSendGridErrorMessage(error).toLowerCase()

  if (statusCode === 401) {
    return new HttpsError(
      'permission-denied',
      'SendGrid rejected the API key. Check the deployed SENDGRID_API_KEY value.',
    )
  }

  if (
    statusCode === 403
    && (
      providerMessage.includes('sender')
      || providerMessage.includes('verified')
      || providerMessage.includes('from address')
      || providerMessage.includes('from email')
    )
  ) {
    return new HttpsError(
      'failed-precondition',
      'SendGrid rejected the sender email. Verify SENDGRID_FROM_EMAIL or your SendGrid sender identity first.',
    )
  }

  if (statusCode === 403) {
    return new HttpsError(
      'permission-denied',
      'SendGrid denied the OTP email request. Check your SendGrid account permissions and sender verification.',
    )
  }

  if (statusCode === 400 && providerMessage) {
    return new HttpsError('invalid-argument', `SendGrid rejected the OTP email request: ${providerMessage}`)
  }

  return new HttpsError('internal', 'Unable to send the OTP email right now. Please try again.')
}

const buildOtpEmail = ({ email, code, companyName, organizationType, role, fullName }) => {
  const normalizedRole = normalizeRegistrationRole(role) || 'employer'
  const accountLabel = normalizedRole === 'employer'
    ? organizationType === 'business' ? 'business account' : 'company account'
    : 'applicant account'
  const subject = 'Your PWD Platform verification code'
  const registrationSubjectName = normalizedRole === 'employer'
    ? text(companyName) || 'your organization'
    : text(fullName)
  const registrationSuffix = registrationSubjectName ? ` for ${registrationSubjectName}` : ''
  const safeRegistrationNameHtml = escapeHtml(registrationSubjectName)
  const registrationSuffixHtml = registrationSubjectName ? ` for <strong>${safeRegistrationNameHtml}</strong>` : ''
  const maskedEmailHtml = escapeHtml(maskEmail(email))
  const textBody = [
    `Hello from the PWD Employment Platform.`,
    '',
    `Use this one-time verification code to finish your ${accountLabel} registration${registrationSuffix}:`,
    '',
    code,
    '',
    `This code expires in ${OTP_EXPIRY_MINUTES} minutes.`,
    `If you did not request this code, you can ignore this email.`,
  ].join('\n')

  const htmlBody = `
    <div style="margin:0; padding:0; background-color:#f3f7f4;">
      <div style="display:none; max-height:0; overflow:hidden; opacity:0;">
        Your PWD verification code is ${code}. Finish your ${accountLabel} registration${registrationSubjectName ? ` for ${safeRegistrationNameHtml}` : ''}.
      </div>

      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background-color:#f3f7f4; margin:0; padding:0;">
        <tr>
          <td align="center" style="padding:32px 12px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px; width:100%; background-color:#ffffff; border:1px solid #dbe7df; border-radius:28px;">
              <tr>
                <td align="center" style="padding:34px 28px 20px; background:linear-gradient(180deg, #f9fcfa 0%, #f2f7f4 100%); border-bottom:1px solid #e6eeea;">
                  <div style="width:84px; height:84px; margin:0 auto 14px; border-radius:999px; background:linear-gradient(180deg, #eef8f1 0%, #deefe5 100%); color:#1f7a4e; font-size:28px; font-weight:800; line-height:84px; text-align:center;">
                    PWD
                  </div>
                  <div style="margin:0; color:#2f7a52; font-family:Arial, sans-serif; font-size:11px; font-weight:800; letter-spacing:0.18em; text-transform:uppercase;">
                    PWD Employment Assistant
                  </div>
                  <h1 style="margin:14px 0 8px; color:#17324d; font-family:Arial, sans-serif; font-size:28px; font-weight:800; line-height:1.2;">
                    OTP Verification
                  </h1>
                  <p style="margin:0 auto; max-width:420px; color:#5f6f67; font-family:Arial, sans-serif; font-size:15px; line-height:24px;">
                    Use the one-time code below to finish your <strong>${accountLabel}</strong> registration${registrationSuffixHtml}.
                  </p>
                </td>
              </tr>

              <tr>
                <td style="padding:24px 28px 18px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background-color:#fbfdfc; border:1px solid #dce7df; border-radius:20px;">
                    <tr>
                      <td style="padding:18px 20px;">
                        <div style="margin:0; color:#7b8d84; font-family:Arial, sans-serif; font-size:11px; font-weight:800; letter-spacing:0.08em; text-transform:uppercase;">
                          Verification Email
                        </div>
                        <div style="margin:8px 0 0; color:#17324d; font-family:Arial, sans-serif; font-size:16px; font-weight:800; line-height:1.4;">
                          ${maskedEmailHtml}
                        </div>
                        <div style="margin:8px 0 0; color:#6f7f78; font-family:Arial, sans-serif; font-size:14px; line-height:22px;">
                          Enter or paste this 6-digit code on the verification page to continue.
                        </div>
                      </td>
                    </tr>
                  </table>

                  <div style="padding:22px 0 8px; text-align:center;">
                    <div style="display:inline-block; padding:18px 24px; background-color:#f7faf8; border:1px solid #d9e4dc; border-radius:20px;">
                      <span style="display:inline-block; color:#0f5d8c; font-family:Arial, sans-serif; font-size:34px; font-weight:800; letter-spacing:12px;">
                        ${code}
                      </span>
                    </div>
                  </div>

                  <p style="margin:12px 0 0; color:#5f6f67; font-family:Arial, sans-serif; font-size:14px; line-height:22px; text-align:center;">
                    This code expires in <strong style="color:#17324d;">${OTP_EXPIRY_MINUTES} minutes</strong>.
                  </p>
                </td>
              </tr>

              <tr>
                <td style="padding:0 28px 28px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-top:1px solid #e6eeea;">
                    <tr>
                      <td style="padding-top:18px; color:#73837b; font-family:Arial, sans-serif; font-size:13px; line-height:22px; text-align:center;">
                        If you did not request this code, you can safely ignore this email.
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </div>
  `

  return {
    subject,
    text: textBody,
    html: htmlBody,
    attachments: [],
  }
}

const assertEmployerOtpPayload = (data, { requireCode = false, requireOrganizationType = true } = {}) => {
  const email = normalizeEmail(data?.email)
  const role = normalizeRegistrationRole(data?.role || 'employer')
  const companyName = text(data?.companyName)
  const fullName = text(data?.fullName)
  const organizationType = normalizeOrganizationType(data?.organizationType)
  const code = text(data?.code).replace(/\D/g, '')

  if (!email || !isValidEmail(email)) {
    throw new HttpsError('invalid-argument', 'A valid email address is required.')
  }

  if (!role) {
    throw new HttpsError('invalid-argument', 'OTP verification is only available for applicant or employer registrations.')
  }

  if (role === 'employer' && requireOrganizationType && !organizationType) {
    throw new HttpsError('invalid-argument', 'A valid employer organization type is required.')
  }

  if (requireCode && code.length !== OTP_LENGTH) {
    throw new HttpsError('invalid-argument', 'Enter the 6-digit OTP code that was sent to your email.')
  }

  return {
    email,
    role,
    companyName,
    fullName,
    organizationType,
    code,
  }
}

const loadOtpRecord = async (email) => {
  const otpDocRef = db.collection(REGISTRATION_OTP_COLLECTION).doc(toEmployerRegistrationDocId(email))
  const otpSnapshot = await otpDocRef.get()
  return {
    otpDocRef,
    otpSnapshot,
    otpData: otpSnapshot.exists ? otpSnapshot.data() : null,
  }
}

const sendOtpEmail = async ({ email, code, companyName, organizationType, role, fullName }) => {
  requireSendGridConfig()

  const message = buildOtpEmail({
    email,
    code,
    companyName,
    organizationType,
    role,
    fullName,
  })

  await sgMail.send({
    to: email,
    from: process.env.SENDGRID_FROM_EMAIL,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attachments: message.attachments,
  })
}

const assertOtpRecordMatchesPayload = (payload, otpData) => {
  if (!otpData) return

  const storedRole = normalizeRegistrationRole(otpData.role || 'employer')
  if (storedRole && payload.role !== storedRole) {
    throw new HttpsError(
      'invalid-argument',
      `This OTP request belongs to a ${storedRole} registration. Please request a new code.`,
    )
  }

  if (storedRole === 'employer') {
    const storedOrganizationType = normalizeOrganizationType(otpData.organizationType)
    if (payload.organizationType && storedOrganizationType && payload.organizationType !== storedOrganizationType) {
      throw new HttpsError(
        'invalid-argument',
        'This OTP request belongs to a different employer organization type. Please request a new code.',
      )
    }
  }
}

const HTTPS_ERROR_STATUS_MAP = {
  'cancelled': 499,
  'unknown': 500,
  'invalid-argument': 400,
  'deadline-exceeded': 408,
  'not-found': 404,
  'already-exists': 409,
  'permission-denied': 403,
  'resource-exhausted': 429,
  'failed-precondition': 400,
  'aborted': 409,
  'out-of-range': 400,
  'unimplemented': 501,
  'internal': 500,
  'unavailable': 503,
  'data-loss': 500,
  'unauthenticated': 401,
}

const readHttpPayload = (request) => {
  if (request.body && typeof request.body === 'object') {
    if (request.body.data && typeof request.body.data === 'object') {
      return request.body.data
    }

    return request.body
  }

  return {}
}

const sendHttpError = (response, error) => {
  const errorCode = text(error?.code).toLowerCase() || 'internal'
  const status = HTTPS_ERROR_STATUS_MAP[errorCode] || 500
  const message = text(error?.message) || 'Unable to process the OTP request right now.'

  response.status(status).json({
    error: {
      status: errorCode,
      message,
    },
  })
}

const persistOtpRequest = async ({
  otpDocRef,
  existingOtp,
  email,
  role,
  companyName,
  fullName,
  organizationType,
}) => {
  const now = Date.now()
  const lastSentAt = timestampToMillis(existingOtp?.lastSentAt)

  if (existingOtp?.verifiedAt) {
    throw new HttpsError('already-exists', 'This email address has already been verified.')
  }

  if (lastSentAt && now - lastSentAt < OTP_COOLDOWN_SECONDS * 1000) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((OTP_COOLDOWN_SECONDS * 1000 - (now - lastSentAt)) / 1000),
    )

    throw new HttpsError(
      'failed-precondition',
      `Please wait ${retryAfterSeconds} seconds before requesting another OTP code.`,
    )
  }

  const resendCount = Number(existingOtp?.resendCount || 0)
  if (existingOtp && resendCount >= OTP_MAX_RESENDS) {
    throw new HttpsError(
      'resource-exhausted',
      'Too many OTP requests were made for this email. Please wait a few minutes and try again.',
    )
  }

  const nextCompanyName = companyName || text(existingOtp?.companyName)
  const nextFullName = fullName || text(existingOtp?.fullName)
  const nextOrganizationType = organizationType || normalizeOrganizationType(existingOtp?.organizationType)
  const code = createOtpCode()

  await otpDocRef.set({
    email,
    role,
    companyName: nextCompanyName,
    fullName: nextFullName,
    organizationType: role === 'employer' ? nextOrganizationType : '',
    hashedCode: hashOtp(email, code),
    attemptsRemaining: OTP_MAX_ATTEMPTS,
    resendCount: existingOtp ? resendCount + 1 : 0,
    createdAt: existingOtp?.createdAt || admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    lastSentAt: admin.firestore.FieldValue.serverTimestamp(),
    expiresAt: admin.firestore.Timestamp.fromMillis(now + otpTtlMs),
    verifiedAt: null,
  })

  try {
    await sendOtpEmail({
      email,
      code,
      companyName: nextCompanyName,
      organizationType: nextOrganizationType,
      role,
      fullName: nextFullName,
    })
  } catch (error) {
    await otpDocRef.delete().catch(() => {})
    console.error('Failed to send OTP email', error)
    throw toSendGridHttpsError(error)
  }

  return {
    sent: true,
    email: maskEmail(email),
    expiresInSeconds: otpTtlMs / 1000,
    cooldownSeconds: OTP_COOLDOWN_SECONDS,
  }
}

const sendEmployerRegistrationOtpHandler = async (rawData) => {
  const payload = assertEmployerOtpPayload(rawData, { requireOrganizationType: true })
  const { otpDocRef, otpData } = await loadOtpRecord(payload.email)

  return persistOtpRequest({
    otpDocRef,
    existingOtp: otpData,
    email: payload.email,
    role: payload.role,
    companyName: payload.companyName,
    fullName: payload.fullName,
    organizationType: payload.organizationType,
  })
}

const resendEmployerRegistrationOtpHandler = async (rawData) => {
  const payload = assertEmployerOtpPayload(rawData, { requireOrganizationType: false })
  const { otpDocRef, otpData } = await loadOtpRecord(payload.email)
  assertOtpRecordMatchesPayload(payload, otpData)

  return persistOtpRequest({
    otpDocRef,
    existingOtp: otpData,
    email: payload.email,
    role: payload.role,
    companyName: payload.companyName,
    fullName: payload.fullName,
    organizationType: payload.organizationType,
  })
}

const verifyEmployerRegistrationOtpHandler = async (rawData) => {
  const payload = assertEmployerOtpPayload(rawData, {
    requireCode: true,
    requireOrganizationType: false,
  })
  const { otpDocRef, otpData } = await loadOtpRecord(payload.email)
  const now = Date.now()

  if (!otpData) {
    throw new HttpsError('not-found', 'No OTP request was found for this email. Please request a new code.')
  }

  assertOtpRecordMatchesPayload(payload, otpData)

  if (otpData.verifiedAt) {
    await otpDocRef.set(
      {
        email: payload.email,
        role: payload.role,
        organizationType:
          payload.role === 'employer'
            ? payload.organizationType || normalizeOrganizationType(otpData.organizationType)
            : '',
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: admin.firestore.Timestamp.fromMillis(now + verifiedRegistrationTtlMs),
      },
      { merge: true },
    )

    return {
      verified: true,
      email: maskEmail(payload.email),
    }
  }

  const expiresAt = timestampToMillis(otpData.expiresAt)
  if (!expiresAt || expiresAt < now) {
    await otpDocRef.delete().catch(() => {})
    throw new HttpsError('deadline-exceeded', 'This OTP code has expired. Please request a new code.')
  }

  const attemptsRemaining = Number(otpData.attemptsRemaining || OTP_MAX_ATTEMPTS)
  if (attemptsRemaining <= 0) {
    await otpDocRef.delete().catch(() => {})
    throw new HttpsError(
      'permission-denied',
      'Too many incorrect OTP attempts were made. Please request a new code.',
    )
  }

  const expectedHash = hashOtp(payload.email, payload.code)
  if (expectedHash !== otpData.hashedCode) {
    const nextAttemptsRemaining = attemptsRemaining - 1

    if (nextAttemptsRemaining <= 0) {
      await otpDocRef.delete().catch(() => {})
      throw new HttpsError(
        'permission-denied',
        'Too many incorrect OTP attempts were made. Please request a new code.',
      )
    }

    await otpDocRef.set(
      {
        attemptsRemaining: nextAttemptsRemaining,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    )

    throw new HttpsError(
      'invalid-argument',
      `Incorrect OTP code. ${nextAttemptsRemaining} attempt${nextAttemptsRemaining === 1 ? '' : 's'} remaining.`,
    )
  }

  const verifiedAt = admin.firestore.FieldValue.serverTimestamp()
  const otpVerificationPatch = {
    email: payload.email,
    role: payload.role,
    organizationType:
      payload.role === 'employer'
        ? payload.organizationType || normalizeOrganizationType(otpData.organizationType)
        : '',
    verifiedAt,
    updatedAt: verifiedAt,
    attemptsRemaining: OTP_MAX_ATTEMPTS,
    expiresAt: admin.firestore.Timestamp.fromMillis(now + verifiedRegistrationTtlMs),
    uid: admin.firestore.FieldValue.delete(),
  }

  await otpDocRef.set(otpVerificationPatch, { merge: true })

  return {
    verified: true,
    email: maskEmail(payload.email),
  }
}

const deleteManagedAccountHandler = async (rawData, request) => {
  const { requesterUid, requesterRole } = await assertAdminRequest(request)
  const targetUid = text(rawData?.uid)
  const requestedRole = normalizeRole(rawData?.role)

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'A valid user id is required.')
  }

  if (targetUid === requesterUid) {
    throw new HttpsError('failed-precondition', 'Admins cannot delete their own account from the dashboard.')
  }

  const accountState = await loadManagedAccountState(targetUid, requestedRole)
  const userProfile = accountState.userSnapshot.exists ? accountState.userSnapshot.data() || {} : {}
  const applicantProfile = accountState.applicantSnapshot.exists ? accountState.applicantSnapshot.data() || {} : {}
  const employerProfile = accountState.employerSnapshot.exists ? accountState.employerSnapshot.data() || {} : {}
  const primaryProfile = accountState.userSnapshot.exists
    ? userProfile
    : accountState.applicantSnapshot.exists
      ? applicantProfile
      : accountState.employerSnapshot.exists
        ? employerProfile
        : {}
  const targetRole = normalizeRole(
    accountState.targetRole
    || requestedRole
    || primaryProfile.role
    || primaryProfile.user_role
    || primaryProfile.accountType,
  ) || requestedRole || 'user'
  const targetEmail = normalizeEmail(accountState.targetEmail || primaryProfile.email)
  const isApplicantTarget = targetRole === 'applicant'
  const isEmployerTarget = targetRole === 'employer'
  const workspaceOwnerId = text(
    userProfile.workspace_owner_id
    || userProfile.workspaceOwnerId
    || employerProfile.workspace_owner_id
    || employerProfile.workspaceOwnerId,
  )
  const workspaceOwnerEmail = normalizeEmail(
    userProfile.workspace_owner_email
    || userProfile.workspaceOwnerEmail
    || employerProfile.workspace_owner_email
    || employerProfile.workspaceOwnerEmail,
  )
  const workspaceOwnerRole = normalizeRole(
    userProfile.workspace_owner_role
    || userProfile.workspaceOwnerRole
    || employerProfile.workspace_owner_role
    || employerProfile.workspaceOwnerRole
    || targetRole,
  ) || 'employer'
  const isWorkspaceMember =
    userProfile.workspace_member === true
    || employerProfile.workspace_member === true
    || Boolean(workspaceOwnerId && workspaceOwnerId !== targetUid)
  const ownsWorkspace =
    isEmployerTarget
    && (
      !isWorkspaceMember
      || accountState.employerSnapshot.exists
      || workspaceOwnerId === targetUid
      || !workspaceOwnerId
    )
  const workspaceScopeId = text(ownsWorkspace ? targetUid : workspaceOwnerId)
  const workspaceScopeEmail = normalizeEmail(ownsWorkspace ? (targetEmail || workspaceOwnerEmail) : workspaceOwnerEmail)
  const businessAccountIdentityCandidates = buildBusinessAccountIdentityCandidates({
    accountState: {
      ...accountState,
      targetRole,
      targetEmail,
    },
    profile: primaryProfile,
    workspaceOwnerId: workspaceScopeId || targetUid,
    workspaceOwnerEmail: workspaceScopeEmail || targetEmail,
    workspaceOwnerRole,
  })

  const jobDocs = await collectDocsFromReadRefs([
    ...(isEmployerTarget
      ? buildCollectionEqualityReadRefs(JOBS_COLLECTION, 'employer_id', [targetUid])
      : []),
    ...(isEmployerTarget
      ? buildCollectionEqualityReadRefs(JOBS_COLLECTION, 'created_by', [targetUid])
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(JOBS_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(ownsWorkspace && targetEmail
      ? buildCollectionEqualityReadRefs(JOBS_COLLECTION, 'workspace_owner_email', [targetEmail], uniqueEmailValues)
      : []),
  ])
  const jobIds = uniqueTextValues(jobDocs.map((docSnapshot) => docSnapshot.id))

  const applicationDocs = await collectDocsFromReadRefs([
    ...buildCollectionInReadRefs(APPLY_JOBS_COLLECTION, 'job_id', jobIds),
    ...(isApplicantTarget
      ? buildCollectionEqualityReadRefs(APPLY_JOBS_COLLECTION, 'applicant_id', [targetUid])
      : []),
    ...(isApplicantTarget && targetEmail
      ? buildCollectionEqualityReadRefs(APPLY_JOBS_COLLECTION, 'applicant_email', [targetEmail], uniqueEmailValues)
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(APPLY_JOBS_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(ownsWorkspace && targetEmail
      ? buildCollectionEqualityReadRefs(APPLY_JOBS_COLLECTION, 'workspace_owner_email', [targetEmail], uniqueEmailValues)
      : []),
  ])
  const applicationIds = uniqueTextValues([
    ...applicationDocs.map((docSnapshot) => docSnapshot.id),
    ...applicationDocs.map((docSnapshot) => docSnapshot.data()?.application_id),
  ])

  const interviewDocs = await collectDocsFromReadRefs([
    ...buildCollectionInReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'application_id', applicationIds),
    ...buildCollectionInReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'job_id', jobIds),
    ...(isApplicantTarget
      ? buildCollectionEqualityReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'applicant_id', [targetUid])
      : []),
    ...(isApplicantTarget && targetEmail
      ? buildCollectionEqualityReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'applicant_email', [targetEmail], uniqueEmailValues)
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(ownsWorkspace && targetEmail
      ? buildCollectionEqualityReadRefs(BUSINESS_INTERVIEW_SCHEDULES_COLLECTION, 'workspace_owner_email', [targetEmail], uniqueEmailValues)
      : []),
  ])

  const applicantScoreDocs = await collectDocsFromReadRefs([
    ...(isApplicantTarget
      ? buildCollectionEqualityReadRefs(BUSINESS_APPLICANT_SCORE_COLLECTION, 'applicant_id', [targetUid])
      : []),
    ...(isApplicantTarget && targetEmail
      ? buildCollectionEqualityReadRefs(BUSINESS_APPLICANT_SCORE_COLLECTION, 'applicant_email', [targetEmail], uniqueEmailValues)
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_APPLICANT_SCORE_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_APPLICANT_SCORE_COLLECTION, 'account_identity', businessAccountIdentityCandidates)
      : []),
  ])

  const assessmentTemplateDocs = ownsWorkspace
    ? await collectDocsFromReadRefs([
      ...buildCollectionEqualityReadRefs(BUSINESS_ASSESSMENT_TEMPLATE_COLLECTION, 'workspace_owner_id', [targetUid]),
    ])
    : []
  const trainingTemplateDocs = ownsWorkspace
    ? await collectDocsFromReadRefs([
      ...buildCollectionEqualityReadRefs(BUSINESS_TRAINING_TEMPLATE_COLLECTION, 'workspace_owner_id', [targetUid]),
    ])
    : []

  const assessmentAssignmentDocs = await collectDocsFromReadRefs([
    ...buildCollectionInReadRefs(BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION, 'application_id', applicationIds),
    ...(isApplicantTarget
      ? buildCollectionEqualityReadRefs(BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION, 'applicant_id', [targetUid])
      : []),
    ...(isApplicantTarget && targetEmail
      ? buildCollectionEqualityReadRefs(BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION, 'applicant_email', [targetEmail], uniqueEmailValues)
      : []),
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_ASSESSMENT_ASSIGNMENT_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
  ])

  const trainingAssignmentDocs = await collectDocsFromReadRefs([
    ...(ownsWorkspace
      ? buildCollectionEqualityReadRefs(BUSINESS_TRAINING_ASSIGNMENT_COLLECTION, 'workspace_owner_id', [targetUid])
      : []),
    ...(isWorkspaceMember
      ? buildCollectionEqualityReadRefs(BUSINESS_TRAINING_ASSIGNMENT_COLLECTION, 'member_id', [targetUid])
      : []),
  ])
  const filteredTrainingAssignmentDocs =
    isWorkspaceMember && workspaceScopeId && !ownsWorkspace
      ? trainingAssignmentDocs.filter((docSnapshot) =>
        text(docSnapshot.data()?.workspace_owner_id) === workspaceScopeId)
      : trainingAssignmentDocs

  const paymentHistoryDocs = ownsWorkspace
    ? await collectDocsFromReadRefs([
      ...buildCollectionEqualityReadRefs(BUSINESS_PAYMENT_HISTORY_COLLECTION, 'workspace_owner_id', [targetUid]),
      ...(targetEmail
        ? buildCollectionEqualityReadRefs(BUSINESS_PAYMENT_HISTORY_COLLECTION, 'owner_email', [targetEmail], uniqueEmailValues)
        : []),
      ...buildCollectionEqualityReadRefs(BUSINESS_PAYMENT_HISTORY_COLLECTION, 'account_identity', businessAccountIdentityCandidates),
    ])
    : []

  const workspaceDirectoryDocs = ownsWorkspace
    ? [
      ...await collectWorkspaceSubcollectionDocs(targetUid, WORKSPACE_USERS_SUBCOLLECTION),
      ...await collectWorkspaceSubcollectionDocs(targetUid, MEMBER_EMPLOYER_SUBCOLLECTION),
    ]
    : await collectWorkspaceMembershipDirectoryDocs({
      workspaceOwnerId: workspaceScopeId,
      memberUid: targetUid,
    })

  let deletedWorkspaceMemberAccountsCount = 0
  if (ownsWorkspace) {
    deletedWorkspaceMemberAccountsCount = await deleteWorkspaceMemberAccounts({
      workspaceOwnerId: targetUid,
      requesterUid,
      requesterRole,
    })
  }

  const deletedJobsCount = await deleteDocumentRefs(jobDocs.map((docSnapshot) => docSnapshot.ref))
  const deletedApplicationsCount = await deleteDocumentRefs(applicationDocs.map((docSnapshot) => docSnapshot.ref))
  const deletedInterviewsCount = await deleteDocumentRefs(interviewDocs.map((docSnapshot) => docSnapshot.ref))
  const deletedApplicantScoresCount = await deleteDocumentRefs(applicantScoreDocs.map((docSnapshot) => docSnapshot.ref))
  const deletedAssessmentTemplatesCount = await deleteDocumentRefs(
    assessmentTemplateDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedTrainingTemplatesCount = await deleteDocumentRefs(
    trainingTemplateDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedAssessmentAssignmentsCount = await deleteDocumentRefs(
    assessmentAssignmentDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedTrainingAssignmentsCount = await deleteDocumentRefs(
    filteredTrainingAssignmentDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedPaymentHistoryCount = await deleteDocumentRefs(
    paymentHistoryDocs.map((docSnapshot) => docSnapshot.ref),
  )
  const deletedWorkspaceDirectoryCount = await deleteDocumentRefs(
    workspaceDirectoryDocs.map((docSnapshot) => docSnapshot.ref),
  )

  const deletedRelatedCounts = {
    applications: deletedApplicationsCount,
    interviews: deletedInterviewsCount,
    applicant_scores: deletedApplicantScoresCount,
    assessment_templates: deletedAssessmentTemplatesCount,
    training_templates: deletedTrainingTemplatesCount,
    assessment_assignments: deletedAssessmentAssignmentsCount,
    training_assignments: deletedTrainingAssignmentsCount,
    payment_history: deletedPaymentHistoryCount,
    workspace_directory_links: deletedWorkspaceDirectoryCount,
    workspace_member_accounts: deletedWorkspaceMemberAccountsCount,
  }

  const authState = await archiveAndDeleteManagedAccountState({
    accountState: {
      ...accountState,
      targetRole,
      targetEmail,
    },
    requesterUid,
    requesterRole,
    extraHistory: {
      deleted_jobs_count: deletedJobsCount,
      deleted_related_counts: deletedRelatedCounts,
      deleted_workspace_owner_id: workspaceScopeId,
      deleted_workspace_scope: ownsWorkspace ? 'workspace_owner' : isWorkspaceMember ? 'workspace_member' : '',
    },
  })

  return {
    deleted: true,
    uid: targetUid,
    role: targetRole,
    email: targetEmail,
    authState,
    deletedJobsCount,
    deletedRelatedCounts,
  }
}

const restoreDeletedManagedAccountHandler = async (rawData, request) => {
  const { requesterUid, requesterRole } = await assertAdminRequest(request)
  const targetUid = text(rawData?.uid)

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'A valid deleted user id is required.')
  }

  const deletedHistoryDocRef = db.collection(DELETED_USER_HISTORY_COLLECTION).doc(targetUid)
  const deletedHistorySnapshot = await deletedHistoryDocRef.get()

  if (!deletedHistorySnapshot.exists) {
    throw new HttpsError('not-found', 'Deleted user history was not found.')
  }

  const deletedHistory = deletedHistorySnapshot.data() || {}
  const userProfile = deletedHistory.user_profile && typeof deletedHistory.user_profile === 'object'
    ? deletedHistory.user_profile
    : null
  const applicantProfile = deletedHistory.applicant_profile && typeof deletedHistory.applicant_profile === 'object'
    ? deletedHistory.applicant_profile
    : null
  const employerProfile = deletedHistory.employer_profile && typeof deletedHistory.employer_profile === 'object'
    ? deletedHistory.employer_profile
    : null

  if (!userProfile && !applicantProfile && !employerProfile) {
    throw new HttpsError('failed-precondition', 'No stored profile snapshot is available to restore.')
  }

  const batch = db.batch()

  if (userProfile) {
    batch.set(db.collection(USERS_COLLECTION).doc(targetUid), userProfile, { merge: false })
  }

  if (applicantProfile) {
    batch.set(db.collection(APPLICANT_REGISTRATION_COLLECTION).doc(targetUid), applicantProfile, { merge: false })
  }

  if (employerProfile) {
    batch.set(db.collection(EMPLOYERS_COLLECTION).doc(targetUid), employerProfile, { merge: false })
  }

  batch.set(deletedHistoryDocRef, {
    status: 'restored',
    archived: false,
    restored_at: admin.firestore.FieldValue.serverTimestamp(),
    restored_by: requesterUid,
    restored_by_role: requesterRole,
  }, { merge: true })

  await batch.commit()

  let authState = 'missing'
  await admin.auth().updateUser(targetUid, { disabled: false }).then(() => {
    authState = 'active'
  }).catch((error) => {
    if (text(error?.code) === 'auth/user-not-found') return
    throw error
  })

  await deletedHistoryDocRef.set({
    auth_state: authState,
  }, { merge: true })

  return {
    restored: true,
    uid: targetUid,
    authState,
  }
}

const updateDeletedUserHistoryArchiveStateHandler = async (rawData, request) => {
  const { requesterUid, requesterRole } = await assertAdminRequest(request)
  const targetUid = text(rawData?.uid)

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'A valid deleted history id is required.')
  }

  const deletedHistoryDocRef = db.collection(DELETED_USER_HISTORY_COLLECTION).doc(targetUid)
  const deletedHistorySnapshot = await deletedHistoryDocRef.get()

  if (!deletedHistorySnapshot.exists) {
    throw new HttpsError('not-found', 'Deleted user history was not found.')
  }

  await deletedHistoryDocRef.set({
    archived: rawData?.archived === true,
    archive_updated_at: admin.firestore.FieldValue.serverTimestamp(),
    archive_updated_by: requesterUid,
    archive_updated_by_role: requesterRole,
  }, { merge: true })

  return {
    updated: true,
    uid: targetUid,
    archived: rawData?.archived === true,
  }
}

const deleteDeletedUserHistoryRecordHandler = async (rawData, request) => {
  await assertAdminRequest(request)
  const targetUid = text(rawData?.uid)

  if (!targetUid) {
    throw new HttpsError('invalid-argument', 'A valid deleted history id is required.')
  }

  const deletedHistoryDocRef = db.collection(DELETED_USER_HISTORY_COLLECTION).doc(targetUid)
  const deletedHistorySnapshot = await deletedHistoryDocRef.get()

  if (!deletedHistorySnapshot.exists) {
    throw new HttpsError('not-found', 'Deleted user history was not found.')
  }

  await deletedHistoryDocRef.delete()

  return {
    deleted: true,
    uid: targetUid,
  }
}

const createBusinessPayMongoCheckoutSessionHandler = async (rawData, request) => {
  const requesterUid = text(request?.auth?.uid)
  const requesterEmail = normalizeEmail(request?.auth?.token?.email)

  if (!requesterUid) {
    throw new HttpsError('unauthenticated', 'Sign in before starting a PayMongo checkout.')
  }

  const paymentMethodType = text(rawData?.paymentMethodType).toLowerCase()
  const amountInCentavos = Number(rawData?.amountInCentavos)
  const successUrl = text(rawData?.successUrl)
  const cancelUrl = text(rawData?.cancelUrl)
  const billingName = text(rawData?.billingName)
  const billingEmail = normalizeEmail(rawData?.billingEmail || requesterEmail)
  const billingPhone = text(rawData?.billingPhone)
  const lineItemName = text(rawData?.lineItemName) || 'Business Subscription'
  const description = text(rawData?.description) || 'Business subscription payment'

  if (paymentMethodType !== 'gcash') {
    throw new HttpsError('invalid-argument', 'Only GCash checkout is supported in this flow.')
  }

  if (!Number.isFinite(amountInCentavos) || amountInCentavos <= 0) {
    throw new HttpsError('invalid-argument', 'A valid payment amount is required.')
  }

  if (!billingName) {
    throw new HttpsError('invalid-argument', 'Billing name is required.')
  }

  if (!isValidEmail(billingEmail)) {
    throw new HttpsError('invalid-argument', 'A valid billing email is required.')
  }

  if (!isValidHttpUrl(successUrl) || !isValidHttpUrl(cancelUrl)) {
    throw new HttpsError('invalid-argument', 'Valid success and cancel URLs are required.')
  }

  const payload = await callPayMongoApi('/checkout_sessions', {
    method: 'POST',
    body: {
      data: {
        attributes: {
          billing: {
            name: billingName,
            email: billingEmail,
            phone: billingPhone || undefined,
          },
          send_email_receipt: true,
          show_description: true,
          show_line_items: true,
          description,
          line_items: [
            {
              currency: 'PHP',
              amount: amountInCentavos,
              name: lineItemName,
              quantity: 1,
            },
          ],
          payment_method_types: ['gcash'],
          success_url: successUrl,
          cancel_url: cancelUrl,
          metadata: {
            workspace_owner_uid: requesterUid,
            workspace_owner_email: billingEmail,
            subscription_plan_id: text(rawData?.subscriptionPlanId),
            receipt_code: text(rawData?.receiptCode),
            account_identity: text(rawData?.accountIdentity),
          },
        },
      },
    },
  })

  return {
    checkoutSessionId: text(payload?.data?.id),
    checkoutUrl: text(payload?.data?.attributes?.checkout_url),
    status: text(payload?.data?.attributes?.status || 'pending'),
  }
}

const verifyBusinessPayMongoCheckoutSessionHandler = async (rawData, request) => {
  const requesterUid = text(request?.auth?.uid)
  const checkoutSessionId = text(rawData?.checkoutSessionId)

  if (!requesterUid) {
    throw new HttpsError('unauthenticated', 'Sign in before verifying a PayMongo checkout.')
  }

  if (!checkoutSessionId) {
    throw new HttpsError('invalid-argument', 'A valid checkout session id is required.')
  }

  const payload = await callPayMongoApi(`/checkout_sessions/${encodeURIComponent(checkoutSessionId)}`)
  const attributes = payload?.data?.attributes || {}
  const paymentIntentStatus = text(
    attributes?.payment_intent?.attributes?.status
    || attributes?.payment_intent?.status,
  ).toLowerCase()
  const paymentStatuses = (Array.isArray(attributes?.payments) ? attributes.payments : [])
    .map((entry) => text(entry?.attributes?.status || entry?.status).toLowerCase())
    .filter(Boolean)
  const checkoutStatus = text(attributes?.status).toLowerCase()
  const isPaid =
    paymentIntentStatus === 'succeeded'
    || paymentStatuses.includes('paid')
    || paymentStatuses.includes('succeeded')

  return {
    checkoutSessionId,
    checkoutStatus,
    paymentIntentStatus,
    paymentStatuses,
    isPaid,
  }
}

exports.sendEmployerRegistrationOtp = onCall(publicCallableOptions, async (request) =>
  sendEmployerRegistrationOtpHandler(request.data))

exports.resendEmployerRegistrationOtp = onCall(publicCallableOptions, async (request) =>
  resendEmployerRegistrationOtpHandler(request.data))

exports.verifyEmployerRegistrationOtp = onCall(publicCallableOptions, async (request) =>
  verifyEmployerRegistrationOtpHandler(request.data))

exports.deleteManagedAccount = onCall(async (request) =>
  deleteManagedAccountHandler(request.data, request))

exports.restoreDeletedManagedAccount = onCall(async (request) =>
  restoreDeletedManagedAccountHandler(request.data, request))

exports.updateDeletedUserHistoryArchiveState = onCall(async (request) =>
  updateDeletedUserHistoryArchiveStateHandler(request.data, request))

exports.deleteDeletedUserHistoryRecord = onCall(async (request) =>
  deleteDeletedUserHistoryRecordHandler(request.data, request))

exports.publishBusinessJobPost = onCall(async (request) =>
  publishBusinessJobPostHandler(request.data, request))

exports.updateBusinessJobPost = onCall(async (request) =>
  updateBusinessJobPostHandler(request.data, request))

exports.deleteBusinessJobPost = onCall(async (request) =>
  deleteBusinessJobPostHandler(request.data, request))

exports.createBusinessPayMongoCheckoutSession = onCall(async (request) =>
  createBusinessPayMongoCheckoutSessionHandler(request.data, request))

exports.verifyBusinessPayMongoCheckoutSession = onCall(async (request) =>
  verifyBusinessPayMongoCheckoutSessionHandler(request.data, request))

exports.createContractSigningProviderSession = onCall(async (request) =>
  createContractSigningProviderSessionHandler(request.data, request))

exports.syncContractSigningProviderStatus = onCall(async (request) =>
  syncContractSigningProviderStatusHandler(request.data, request))



exports.createContractSigningProviderSession = onCall(async (request) =>
  createContractSigningProviderSessionHandler(request.data, request))

exports.syncContractSigningProviderStatus = onCall(async (request) =>
  syncContractSigningProviderStatusHandler(request.data, request))

exports.sendEmployerRegistrationOtpHttp = onRequest(publicHttpOptions, async (request, response) => {
  if (request.method !== 'POST') {
    response.status(405).json({ error: { status: 'method-not-allowed', message: 'Use POST for this endpoint.' } })
    return
  }

  try {
    const result = await sendEmployerRegistrationOtpHandler(readHttpPayload(request))
    response.status(200).json(result)
  } catch (error) {
    console.error('HTTP send employer OTP failed', error)
    sendHttpError(response, error)
  }
})

exports.resendEmployerRegistrationOtpHttp = onRequest(publicHttpOptions, async (request, response) => {
  if (request.method !== 'POST') {
    response.status(405).json({ error: { status: 'method-not-allowed', message: 'Use POST for this endpoint.' } })
    return
  }

  try {
    const result = await resendEmployerRegistrationOtpHandler(readHttpPayload(request))
    response.status(200).json(result)
  } catch (error) {
    console.error('HTTP resend employer OTP failed', error)
    sendHttpError(response, error)
  }
})

exports.verifyEmployerRegistrationOtpHttp = onRequest(publicHttpOptions, async (request, response) => {
  if (request.method !== 'POST') {
    response.status(405).json({ error: { status: 'method-not-allowed', message: 'Use POST for this endpoint.' } })
    return
  }

  try {
    const result = await verifyEmployerRegistrationOtpHandler(readHttpPayload(request))
    response.status(200).json(result)
  } catch (error) {
    console.error('HTTP verify employer OTP failed', error)
    sendHttpError(response, error)
  }
})
