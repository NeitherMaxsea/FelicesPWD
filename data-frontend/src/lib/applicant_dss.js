const text = (value) => String(value || '').trim()

const normalizeList = (value, splitPattern = /[\n,]/) => {
  if (Array.isArray(value)) {
    return [...new Set(value.map((item) => text(item)).filter(Boolean))]
  }

  const raw = text(value)
  if (!raw) return []

  return [...new Set(
    raw
      .split(splitPattern)
      .map((item) => text(item))
      .filter(Boolean),
  )]
}

const STOP_WORDS = new Set([
  'able',
  'about',
  'after',
  'again',
  'along',
  'also',
  'always',
  'among',
  'and',
  'any',
  'applicant',
  'apply',
  'are',
  'around',
  'because',
  'before',
  'being',
  'both',
  'building',
  'business',
  'candidate',
  'can',
  'care',
  'client',
  'company',
  'complete',
  'coordination',
  'could',
  'customer',
  'daily',
  'detail',
  'details',
  'during',
  'each',
  'employer',
  'employment',
  'ensure',
  'every',
  'experience',
  'from',
  'good',
  'have',
  'help',
  'high',
  'including',
  'individual',
  'information',
  'into',
  'job',
  'jobs',
  'knowledge',
  'like',
  'looking',
  'maintain',
  'must',
  'needed',
  'office',
  'onsite',
  'open',
  'operation',
  'or',
  'our',
  'out',
  'perform',
  'preferred',
  'process',
  'processes',
  'professional',
  'provide',
  'role',
  'setting',
  'skills',
  'some',
  'strong',
  'support',
  'team',
  'their',
  'them',
  'they',
  'this',
  'through',
  'training',
  'using',
  'various',
  'well',
  'will',
  'with',
  'work',
  'working',
  'workplace',
  'your',
])

const tokenize = (...values) => {
  const tokens = values
    .flatMap((value) => normalizeList(value, /[\n,;/|]/))
    .flatMap((value) =>
      text(value)
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, ' ')
        .split(/\s+/)
        .map((token) => token.trim())
        .filter((token) => token.length >= 3 && !STOP_WORDS.has(token)))

  return [...new Set(tokens)]
}

const normalizeDisabilityCategory = (value) => {
  const normalized = text(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  if (!normalized) return ''
  if (/(autism)/.test(normalized)) return 'autism'
  if (/(cancer|rare|disease|chronic|illness)/.test(normalized)) return 'cancer survivors and rare disease individuals'
  if (/(deaf|hearing)/.test(normalized)) return 'deaf and hard of hearing individuals'
  if (/(dwarfism)/.test(normalized)) return 'dwarfism'
  if (/(intellectual|developmental|cognitive)/.test(normalized)) return 'intellectual disability'
  if (/(dyslex)/.test(normalized)) return 'learning disability dyslexic'
  if (/(learning)/.test(normalized)) return 'learning disability'
  if (/(lower limb|wheelchair|mobility)/.test(normalized)) return 'lower limb amputation deformity and wheelchair users'
  if (/(mental|psychosocial)/.test(normalized)) return 'mental and psychosocial disability individuals'
  if (/(physical|orthopedic)/.test(normalized)) return 'physical disability'
  if (/(speech|language)/.test(normalized)) return 'speech impairment'
  if (/(upper limb)/.test(normalized)) return 'upper limb amputation deformity'
  if (/(visual|visually|vision|blind)/.test(normalized)) return 'visually impaired'
  if (/(pwd|persons with disability|person with disability)/.test(normalized)) return 'pwd-friendly'
  return normalized
}

const titleCase = (value) =>
  text(value)
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')

const parseSalaryRange = (value) => {
  const matches = text(value).replace(/,/g, '').match(/\d+(?:\.\d+)?/g)
  const numbers = Array.isArray(matches)
    ? matches.map((entry) => Number.parseFloat(entry)).filter((entry) => Number.isFinite(entry))
    : []

  if (!numbers.length) {
    return {
      hasNumericValue: false,
      min: 0,
      max: 0,
    }
  }

  return {
    hasNumericValue: true,
    min: Math.min(...numbers),
    max: Math.max(...numbers),
  }
}

const normalizeSetupPreference = (value) => text(value).toLowerCase()

const setupMatchesPreference = (jobSetup, preference) => {
  const normalizedJobSetup = normalizeSetupPreference(jobSetup)
  const normalizedPreference = normalizeSetupPreference(preference)

  if (!normalizedPreference || normalizedPreference.includes('open to')) return true
  if (!normalizedJobSetup) return false

  if (normalizedPreference.includes('remote')) {
    return normalizedJobSetup.includes('remote')
  }

  if (normalizedPreference.includes('hybrid')) {
    return normalizedJobSetup.includes('hybrid') || normalizedJobSetup.includes('remote')
  }

  if (normalizedPreference.includes('onsite') || normalizedPreference.includes('on-site')) {
    return normalizedJobSetup.includes('site') || normalizedJobSetup.includes('office') || normalizedJobSetup.includes('onsite')
  }

  return normalizedJobSetup.includes(normalizedPreference)
}

const getReadinessSections = (profile = {}) => {
  const registration = profile || {}
  const targetRoles = normalizeList(registration.target_roles)
  const skillsSummary = text(registration.skills_summary)
  const assistiveNeeds = text(registration.assistive_needs)

  return [
    {
      id: 'identity',
      label: 'Identity details',
      done: Boolean(text(registration.first_name) && text(registration.last_name) && text(registration.contact_number)),
      weight: 14,
      hint: 'Add your name and contact number so employers can review your account faster.',
    },
    {
      id: 'location',
      label: 'Location',
      done: Boolean(text(registration.address_city) || text(registration.address_province)),
      weight: 10,
      hint: 'Add your city or province so nearby job posts rank better.',
    },
    {
      id: 'language',
      label: 'Preferred language',
      done: Boolean(text(registration.preferred_language)),
      weight: 8,
      hint: 'Set your preferred language to improve communication-related matches.',
    },
    {
      id: 'work_setup',
      label: 'Work setup preference',
      done: Boolean(text(registration.preferred_work_setup)),
      weight: 12,
      hint: 'Choose onsite, hybrid, remote, or open setup to improve fit scoring.',
    },
    {
      id: 'assistive_needs',
      label: 'Assistive needs',
      done: Boolean(assistiveNeeds),
      weight: 8,
      hint: 'List any support needs so accessibility-fit recommendations become more accurate.',
    },
    {
      id: 'target_roles',
      label: 'Target roles',
      done: targetRoles.length > 0,
      weight: 14,
      hint: 'Add target roles such as Data Encoder, Admin Assistant, or Customer Support.',
    },
    {
      id: 'skills',
      label: 'Skills summary',
      done: Boolean(skillsSummary),
      weight: 14,
      hint: 'Summarize your strongest tools, software, and work skills.',
    },
    {
      id: 'salary',
      label: 'Salary expectation',
      done: Boolean(text(registration.salary_expectation)),
      weight: 8,
      hint: 'Add your expected salary so low-fit salary offers can rank lower.',
    },
    {
      id: 'resume',
      label: 'Resume uploaded',
      done: Boolean(text(registration.resume_file_path)),
      weight: 12,
      hint: 'Upload a resume so employers can verify your experience and the DSS can rate readiness higher.',
    },
  ]
}

export const computeApplicantProfileReadiness = (profile = {}) => {
  const sections = getReadinessSections(profile)
  const totalWeight = sections.reduce((sum, section) => sum + section.weight, 0)
  const earnedWeight = sections.reduce((sum, section) => sum + (section.done ? section.weight : 0), 0)
  const score = totalWeight ? Math.round((earnedWeight / totalWeight) * 100) : 0
  const missingSections = sections.filter((section) => !section.done)

  let label = 'Strong'
  if (score < 45) label = 'Needs attention'
  else if (score < 70) label = 'In progress'

  const summary = score >= 80
    ? 'Your profile is detailed enough for stronger job recommendations and clearer next-step guidance.'
    : score >= 55
      ? 'A few more saved details will noticeably improve your recommendations.'
      : 'Complete more profile details so the DSS can recommend better opportunities and next actions.'

  return {
    score,
    label,
    summary,
    sections,
    missingSections,
  }
}

const normalizeApplicationStatus = (record = {}) =>
  text(record.status || record.application_status || record.interview_status).toLowerCase()

const hasPendingAssessment = (assessments = [], jobId) =>
  assessments.some((record) => {
    const recordJobId = text(record.jobId || record.job_id)
    const assessmentStatus = text(record.assessmentStatus || record.assessment_status).toLowerCase()
    const assignmentStatus = text(record.assignmentStatus || record.assignment_status).toLowerCase()
    return recordJobId === jobId && !['submitted', 'completed'].includes(assessmentStatus) && assignmentStatus !== 'cancelled'
  })

const hasCompletedTraining = (trainings = [], jobId) =>
  trainings.some((record) => {
    const recordJobId = text(record.jobId || record.job_id)
    const progressStatus = text(record.progressStatus || record.progress_status).toLowerCase()
    return recordJobId === jobId && (progressStatus === 'completed' || Boolean(record.trainingCompletedAt || record.training_completed_at))
  })

const hasActiveTraining = (trainings = [], jobId) =>
  trainings.some((record) => {
    const recordJobId = text(record.jobId || record.job_id)
    const progressStatus = text(record.progressStatus || record.progress_status).toLowerCase()
    return recordJobId === jobId && ['not started', 'in progress', 'assigned'].includes(progressStatus)
  })

const hasUpcomingInterview = (interviews = [], jobId) =>
  interviews.some((record) => {
    const recordJobId = text(record.jobId || record.job_id)
    const scheduleStatus = text(record.scheduleStatus || record.schedule_status).toLowerCase()
    return recordJobId === jobId && !['cancelled', 'completed'].includes(scheduleStatus)
  })

const getPassedAssessmentKeywords = (assessments = []) =>
  assessments
    .filter((record) => {
      const result = text(record.assessmentResult || record.assessment_result).toLowerCase()
      return result === 'passed' || result === 'completed'
    })
    .flatMap((record) =>
      tokenize(
        record.jobTitle,
        record.templateTitle,
        record.templateDescription,
        record.templateQuestions?.map((question) => question?.question || question?.prompt || '').join(' '),
      ))

const getTrainingKeywords = (trainings = []) =>
  trainings.flatMap((record) =>
    tokenize(
      record.jobTitle,
      record.templateTitle,
      record.templateDescription,
      Array.isArray(record.templateCategories)
        ? record.templateCategories.map((category) => `${category?.title || ''} ${category?.description || ''}`).join(' ')
        : '',
    ))

const formatSalaryExpectationHint = (jobSalary, salaryExpectation) => {
  const jobRange = parseSalaryRange(jobSalary)
  const expectedRange = parseSalaryRange(salaryExpectation)
  if (!jobRange.hasNumericValue || !expectedRange.hasNumericValue) return ''
  if (jobRange.max < expectedRange.min) {
    return 'Salary is below your saved expectation.'
  }
  return ''
}

const buildCandidateSignals = (profile = {}, assessments = [], trainings = []) => {
  const targetRoles = normalizeList(profile.target_roles)
  const skillsSummary = text(profile.skills_summary)
  const passedAssessmentKeywords = getPassedAssessmentKeywords(assessments)
  const trainingKeywords = getTrainingKeywords(trainings)
  const profileKeywords = tokenize(
    targetRoles,
    skillsSummary,
    profile.preferred_language,
    profile.preferred_work_setup,
    profile.assistive_needs,
  )

  return {
    targetRoles,
    targetRoleKeywords: tokenize(targetRoles),
    skillsSummary,
    skillKeywords: tokenize(skillsSummary),
    profileKeywords,
    passedAssessmentKeywords,
    trainingKeywords,
  }
}

const getJobKeywords = (job = {}) =>
  tokenize(
    job.title,
    job.category,
    job.setup,
    job.location,
    job.qualifications || [],
    job.responsibilities || [],
    job.languages || [],
  )

export const scoreApplicantJobFit = ({
  job = {},
  profile = {},
  readiness = computeApplicantProfileReadiness(profile),
  applications = [],
  assessments = [],
  trainings = [],
  interviews = [],
  nowMs = Date.now(),
}) => {
  const signals = buildCandidateSignals(profile, assessments, trainings)
  const jobKeywords = getJobKeywords(job)
  const applicantDisability = normalizeDisabilityCategory(profile.disability_type)
  const jobDisability = normalizeDisabilityCategory(job.disabilityFit || job.disabilityType)
  const locationText = text(job.location).toLowerCase()
  const preferredLanguage = text(profile.preferred_language).toLowerCase()
  const preferredWorkSetup = text(profile.preferred_work_setup)
  const salaryExpectation = text(profile.salary_expectation)
  const jobText = `${text(job.title)} ${text(job.category)} ${text(job.description)} ${text(job.setup)}`.toLowerCase()

  const skillOverlap = signals.skillKeywords.filter((keyword) => jobKeywords.includes(keyword))
  const targetRoleOverlap = signals.targetRoleKeywords.filter((keyword) => jobText.includes(keyword))
  const trainingOverlap = signals.trainingKeywords.filter((keyword) => jobKeywords.includes(keyword))
  const assessmentOverlap = signals.passedAssessmentKeywords.filter((keyword) => jobKeywords.includes(keyword))
  const missingKeywords = jobKeywords.filter((keyword) => !signals.profileKeywords.includes(keyword))

  const city = text(profile.address_city).toLowerCase()
  const province = text(profile.address_province).toLowerCase()
  const barangay = text(profile.address_barangay).toLowerCase()
  const hasApplied = applications.some((record) => text(record.jobId || record.job_id) === text(job.id))
  const existingApplication = applications.find((record) => text(record.jobId || record.job_id) === text(job.id))
  const applicationStatus = normalizeApplicationStatus(existingApplication)
  const recentPost = Number.isFinite(Number(job.createdAtMs)) && Number(job.createdAtMs) > 0
    ? nowMs - Number(job.createdAtMs) <= 3 * 24 * 60 * 60 * 1000
    : false

  let score = 38
  const reasons = []
  const blockers = []

  if (applicantDisability && jobDisability && applicantDisability === jobDisability) {
    score += 18
    reasons.push('Accessibility fit is aligned with your disability profile.')
  } else if (!jobDisability || jobDisability === 'pwd-friendly') {
    score += 7
    reasons.push('The role is broadly PWD-friendly and not tightly restricted.')
  }

  if (preferredLanguage && jobText.includes(preferredLanguage)) {
    score += 8
    reasons.push(`Matches your preferred language: ${titleCase(preferredLanguage)}.`)
  }

  if (barangay && locationText.includes(barangay)) {
    score += 10
    reasons.push('The job is close to your saved barangay.')
  } else if (city && locationText.includes(city)) {
    score += 8
    reasons.push('The job location matches your saved city.')
  } else if (province && locationText.includes(province)) {
    score += 5
    reasons.push('The job is in your saved province.')
  }

  if (preferredWorkSetup) {
    if (setupMatchesPreference(job.setup || job.type, preferredWorkSetup)) {
      score += 10
      reasons.push(`Work setup lines up with your preference: ${preferredWorkSetup}.`)
    } else {
      score -= 4
      blockers.push(`Work setup may not match your preference for ${preferredWorkSetup.toLowerCase()}.`)
    }
  } else {
    blockers.push('Add your preferred work setup to improve setup-based matching.')
  }

  if (targetRoleOverlap.length) {
    score += Math.min(14, targetRoleOverlap.length * 5)
    reasons.push('The title or category matches your target roles.')
  } else if (!signals.targetRoles.length) {
    blockers.push('Add target roles so the DSS can rank jobs around your goal.')
  }

  if (skillOverlap.length) {
    score += Math.min(18, skillOverlap.length * 4)
    reasons.push(`Profile skills overlap with ${skillOverlap.slice(0, 2).map(titleCase).join(' and ')}.`)
  } else if (!signals.skillsSummary) {
    blockers.push('Add a skills summary so employers can see what tools and tasks you already know.')
  }

  if (trainingOverlap.length || hasCompletedTraining(trainings, text(job.id))) {
    score += Math.min(10, Math.max(trainingOverlap.length, 1) * 4)
    reasons.push('Your training activity supports this role.')
  }

  if (assessmentOverlap.length || assessments.some((record) => text(record.jobId || record.job_id) === text(job.id) && ['passed', 'completed'].includes(text(record.assessmentResult || record.assessment_result).toLowerCase()))) {
    score += 8
    reasons.push('Your assessment history supports this kind of work.')
  }

  if (hasUpcomingInterview(interviews, text(job.id))) {
    score += 5
    reasons.push('You already have an active interview flow for this role.')
  }

  if (hasPendingAssessment(assessments, text(job.id))) {
    blockers.push('A technical assessment is already assigned for this role.')
  }

  if (hasActiveTraining(trainings, text(job.id))) {
    reasons.push('You already have active training tied to this role.')
  }

  if (Number(job.vacancies || 0) >= 3) {
    score += 2
  }

  if (recentPost) {
    score += 2
  }

  const salaryHint = formatSalaryExpectationHint(job.salary, salaryExpectation)
  if (salaryHint) {
    score -= 5
    blockers.push(salaryHint)
  }

  if (hasApplied) {
    score -= 6
  }

  if (readiness.score < 55) {
    score -= 4
  }

  score = Math.max(24, Math.min(98, Math.round(score)))

  let recommendation = 'Low Priority'
  let badgeTone = 'low'
  if (score >= 82) {
    recommendation = 'Ready Now'
    badgeTone = 'high'
  } else if (score >= 68) {
    recommendation = 'Good Fit'
    badgeTone = 'good'
  } else if (score >= 55) {
    recommendation = 'Good After Upskilling'
    badgeTone = 'prepare'
  }

  let nextActionLabel = 'Review fit'
  if (hasUpcomingInterview(interviews, text(job.id))) {
    nextActionLabel = 'Prepare interview'
  } else if (hasPendingAssessment(assessments, text(job.id))) {
    nextActionLabel = 'Start assessment'
  } else if (hasActiveTraining(trainings, text(job.id))) {
    nextActionLabel = 'Continue training'
  } else if (hasApplied) {
    nextActionLabel = applicationStatus.includes('interview') ? 'Track interview' : 'Track application'
  } else if (readiness.score < 55) {
    nextActionLabel = 'Update profile'
  } else if (recommendation === 'Good After Upskilling') {
    nextActionLabel = 'Upskill first'
  } else {
    nextActionLabel = 'Apply now'
  }

  const explanation = reasons[0]
    || blockers[0]
    || 'This role stays visible, but it needs more profile or skill support before it becomes a priority.'

  const footer = hasApplied
    ? `Already applied${applicationStatus ? ` • ${titleCase(applicationStatus)}` : ''}`
    : recentPost
      ? 'Fresh public job post'
      : 'Live public job post'

  return {
    jobId: text(job.id),
    score,
    recommendation,
    badgeTone,
    explanation,
    reasons: reasons.slice(0, 3),
    blockers: blockers.slice(0, 3),
    nextActionLabel,
    missingKeywords: missingKeywords.slice(0, 6),
    skillOverlap,
    hasApplied,
    footer,
  }
}

const getTopMissingKeywords = (jobInsights = []) => {
  const counts = new Map()

  jobInsights
    .filter((insight) => insight.score >= 55)
    .forEach((insight) => {
      insight.missingKeywords.forEach((keyword) => {
        counts.set(keyword, (counts.get(keyword) || 0) + 1)
      })
    })

  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 5)
    .map(([keyword]) => titleCase(keyword))
}

export const buildApplicantDecisionSupport = ({
  profile = {},
  jobs = [],
  applications = [],
  assessments = [],
  trainingAssignments = [],
  interviews = [],
  nowMs = Date.now(),
}) => {
  const readiness = computeApplicantProfileReadiness(profile)
  const signals = buildCandidateSignals(profile, assessments, trainingAssignments)
  const jobInsights = (Array.isArray(jobs) ? jobs : [])
    .map((job) => {
      const fit = scoreApplicantJobFit({
        job,
        profile,
        readiness,
        applications,
        assessments,
        trainings: trainingAssignments,
        interviews,
        nowMs,
      })

      return {
        ...fit,
        id: text(job.id),
        title: text(job.title) || 'Untitled role',
        company: text(job.companyName) || 'Company',
        location: text(job.location) || 'Location not specified',
        setup: text(job.setup || job.type) || 'Setup not specified',
      }
    })
    .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title))

  const topRecommendations = jobInsights.slice(0, 3)
  const strengths = [
    text(profile.disability_type) ? `${text(profile.disability_type)} profile saved` : '',
    text(profile.preferred_language) ? `${text(profile.preferred_language)} language preference set` : '',
    text(profile.preferred_work_setup) ? `${text(profile.preferred_work_setup)} setup preference saved` : '',
    signals.targetRoles.length ? `Targeting ${signals.targetRoles.slice(0, 2).join(' / ')}` : '',
    signals.skillsSummary ? 'Skills summary added to your profile' : '',
    assessments.some((record) => ['passed', 'completed'].includes(text(record.assessmentResult || record.assessment_result).toLowerCase()))
      ? 'Passed at least one technical assessment'
      : '',
    trainingAssignments.some((record) => ['in progress', 'completed'].includes(text(record.progressStatus || record.progress_status).toLowerCase()))
      ? 'Training activity already started'
      : '',
  ].filter(Boolean).slice(0, 5)

  const nextSteps = []
  const openInterview = interviews.find((record) => !['cancelled', 'completed'].includes(text(record.scheduleStatus || record.schedule_status).toLowerCase()))
  const pendingAssessment = assessments.find((record) => {
    const assessmentStatus = text(record.assessmentStatus || record.assessment_status).toLowerCase()
    const assignmentStatus = text(record.assignmentStatus || record.assignment_status).toLowerCase()
    return !['submitted', 'completed'].includes(assessmentStatus) && assignmentStatus !== 'cancelled'
  })
  const activeTraining = trainingAssignments.find((record) => {
    const progressStatus = text(record.progressStatus || record.progress_status).toLowerCase()
    return ['not started', 'in progress', 'assigned'].includes(progressStatus)
  })

  if (openInterview) {
    nextSteps.push({
      id: 'interview',
      title: 'Prepare for your interview',
      copy: `${text(openInterview.jobTitle || openInterview.job_title || 'Your role')} already has an active interview schedule.`,
    })
  }

  if (pendingAssessment) {
    nextSteps.push({
      id: 'assessment',
      title: 'Finish your technical assessment',
      copy: `${text(pendingAssessment.companyName || pendingAssessment.businessName || 'An employer')} already assigned an assessment for ${text(pendingAssessment.jobTitle) || 'your application'}.`,
    })
  }

  if (activeTraining) {
    nextSteps.push({
      id: 'training',
      title: 'Continue your training',
      copy: `${text(activeTraining.templateTitle) || 'Your training assignment'} is already active for ${text(activeTraining.jobTitle) || 'your role'}.`,
    })
  }

  if (readiness.missingSections.length) {
    nextSteps.push({
      id: 'profile',
      title: 'Complete more profile details',
      copy: readiness.missingSections.slice(0, 2).map((section) => section.label).join(' and '),
    })
  }

  const bestFreshRecommendation = topRecommendations.find((item) => !item.hasApplied) || topRecommendations[0]
  if (bestFreshRecommendation) {
    nextSteps.push({
      id: `job-${bestFreshRecommendation.id}`,
      title: `${bestFreshRecommendation.nextActionLabel} for ${bestFreshRecommendation.title}`,
      copy: `${bestFreshRecommendation.company} • ${bestFreshRecommendation.recommendation} (${bestFreshRecommendation.score}/100)`,
    })
  }

  const missingSkills = getTopMissingKeywords(jobInsights)
  const headline = nextSteps[0]?.title || 'Review your next best move'
  const summary = topRecommendations.length
    ? `${topRecommendations[0].title} currently has the strongest fit score at ${topRecommendations[0].score}/100.`
    : 'More live job posts are needed before the DSS can rank new opportunities.'

  return {
    readiness,
    headline,
    summary,
    strengths: strengths.length ? strengths : ['Complete more profile details to unlock stronger recommendations.'],
    missingSkills: missingSkills.length ? missingSkills : ['More qualification data will appear here as employers publish openings.'],
    nextSteps: nextSteps.slice(0, 4),
    topRecommendations,
    jobInsights,
  }
}
