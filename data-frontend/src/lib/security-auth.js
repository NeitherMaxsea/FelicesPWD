import {
  clearAuthSession,
  doesStoredSessionMatchFirebaseUser,
  getAccountApprovalStatus,
  getEmployerDashboardRoute,
  getStoredAuthToken,
  getStoredAuthUser,
  normalizeEmployerOrganizationType,
  refreshStoredAuthUserProfile,
} from '@/lib/auth'

const SESSION_STORAGE_PROFILE_REFRESH_KEY = 'authProfileRefreshAt'
const SESSION_STORAGE_APPROVAL_CHECK_KEY = 'authApprovalCheckAt'
const SESSION_STORAGE_LOGIN_KEY = 'authRecentLoginAt'
const SESSION_STORAGE_USER_KEY = 'authRecentLoginUserId'
const PROFILE_REFRESH_TTL_MS = 2 * 60 * 1000
const APPROVAL_CHECK_TTL_MS = 2 * 60 * 1000
const RECENT_LOGIN_TTL_MS = 30 * 1000

const readSessionMetaNumber = (key) => {
  if (typeof window === 'undefined') return 0
  const rawValue = window.sessionStorage?.getItem(key) || ''
  const parsedValue = Number(rawValue)
  return Number.isFinite(parsedValue) ? parsedValue : 0
}

const writeSessionMeta = (key, value) => {
  if (typeof window === 'undefined' || !window.sessionStorage) return
  if (value === null || value === undefined || value === '') {
    window.sessionStorage.removeItem(key)
    return
  }

  window.sessionStorage.setItem(key, String(value))
}

const isSessionMetaFresh = (timestamp, ttlMs) =>
  Number.isFinite(timestamp) && timestamp > 0 && Date.now() - timestamp <= ttlMs

const matchesRequiredRole = (user, requiredRole) => {
  const userRole = String(user?.role || '').trim().toLowerCase()

  if (Array.isArray(requiredRole)) {
    return requiredRole
      .map((role) => String(role || '').trim().toLowerCase())
      .includes(userRole)
  }

  return userRole === String(requiredRole || '').trim().toLowerCase()
}

export const getDashboardRouteForUser = (user) => {
  const userRole = String(user?.role || '').trim().toLowerCase()

  if (userRole === 'applicant') return '/applicant'
  if (userRole === 'employer') return getEmployerDashboardRoute(user)
  if (userRole === 'admin' || userRole === 'system_admin') return '/admin'
  return '/login'
}

export const validateAuthenticatedRouteAccess = async (routeMeta = {}) => {
  const token = getStoredAuthToken()
  const storedUser = getStoredAuthUser()
  const storedUserId = String(storedUser?.id || storedUser?.uid || '').trim()

  if (!token || !storedUser) {
    clearAuthSession()
    return {
      allowed: false,
      redirect: '/login',
      user: null,
    }
  }

  const isMatchingFirebaseSession = await doesStoredSessionMatchFirebaseUser(storedUser)
  if (!isMatchingFirebaseSession) {
    clearAuthSession()
    return {
      allowed: false,
      redirect: '/login',
      user: null,
    }
  }

  let resolvedUser = storedUser
  const recentLoginUserId =
    typeof window !== 'undefined' ? window.sessionStorage?.getItem(SESSION_STORAGE_USER_KEY) || '' : ''
  const shouldTrustRecentLogin =
    recentLoginUserId === storedUserId
    && isSessionMetaFresh(readSessionMetaNumber(SESSION_STORAGE_LOGIN_KEY), RECENT_LOGIN_TTL_MS)
  const hasFreshProfile =
    shouldTrustRecentLogin
    || isSessionMetaFresh(readSessionMetaNumber(SESSION_STORAGE_PROFILE_REFRESH_KEY), PROFILE_REFRESH_TTL_MS)
  const hasFreshApprovalStatus =
    shouldTrustRecentLogin
    || isSessionMetaFresh(readSessionMetaNumber(SESSION_STORAGE_APPROVAL_CHECK_KEY), APPROVAL_CHECK_TTL_MS)

  if ((routeMeta.role === 'applicant' || routeMeta.role === 'employer') && !hasFreshProfile) {
    try {
      const refreshedUser = await refreshStoredAuthUserProfile(storedUser.id)
      if (refreshedUser?.role) {
        resolvedUser = refreshedUser
        writeSessionMeta(SESSION_STORAGE_PROFILE_REFRESH_KEY, Date.now())
      }
    } catch {
      // Keep the active session moving even if the profile refresh is unavailable.
    }
  }

  if (routeMeta.role && !matchesRequiredRole(resolvedUser, routeMeta.role)) {
    return {
      allowed: false,
      redirect: getDashboardRouteForUser(resolvedUser),
      user: resolvedUser,
    }
  }

  if (routeMeta.role === 'employer' && routeMeta.employerType) {
    const storedEmployerType = normalizeEmployerOrganizationType(
      resolvedUser?.company_organization_type || resolvedUser?.companyOrganizationType,
    )

    if (!storedEmployerType) {
      return {
        allowed: false,
        redirect: getDashboardRouteForUser(resolvedUser),
        user: resolvedUser,
      }
    }

    if (storedEmployerType !== routeMeta.employerType) {
      return {
        allowed: false,
        redirect: getEmployerDashboardRoute(resolvedUser),
        user: resolvedUser,
      }
    }
  }

  if (routeMeta.role === 'applicant' || routeMeta.role === 'employer') {
    const normalizedApprovalStatus = String(resolvedUser?.approval_status || '').trim().toLowerCase()

    if (normalizedApprovalStatus && normalizedApprovalStatus !== 'approved') {
      clearAuthSession()
      return {
        allowed: false,
        redirect: '/login',
        user: null,
      }
    }

    if (!normalizedApprovalStatus || !hasFreshApprovalStatus) {
      try {
        const status = await getAccountApprovalStatus(resolvedUser?.email)
        if (!status || status.status !== 'approved') {
          clearAuthSession()
          return {
            allowed: false,
            redirect: '/login',
            user: null,
          }
        }

        writeSessionMeta(SESSION_STORAGE_APPROVAL_CHECK_KEY, Date.now())
      } catch {
        clearAuthSession()
        return {
          allowed: false,
          redirect: '/login',
          user: null,
        }
      }
    }
  }

  return {
    allowed: true,
    redirect: '',
    user: resolvedUser,
  }
}

export const resolveApprovedEmployerSession = async (employerType = '') =>
  validateAuthenticatedRouteAccess({
    requiresAuth: true,
    role: 'employer',
    employerType,
  })
