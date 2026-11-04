// Is a page (RBAC SubModule) actually ticked for the logged-in user's role?
//
// `permissions` is state.auth.permissions from login: [{ modules: [{ moduleName,
// moduleStatus, subModules: [{ subModuleName, subModuleStatus }] }] }].
//
// Unlike the route guard (RoutePermissionGuard -> CheckPageAccess), this has NO
// Master / SuperAdmin / IT Superadmin bypass -- use it for pages that must follow
// the RBAC Panel exactly (e.g. Salary Slips V2). The API enforces the same rule.
const norm = (s) => String(s || '').trim().toLowerCase()

export function hasRbacPage(permissions, subModuleName) {
  const want = norm(subModuleName)
  return (Array.isArray(permissions) ? permissions : []).some((role) =>
    (role?.modules || []).some(
      (m) =>
        m?.moduleStatus &&
        (m?.subModules || []).some((sm) => sm?.subModuleStatus && norm(sm?.subModuleName) === want),
    ),
  )
}
