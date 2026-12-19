export const policies = {
  AccountPolicy: () => import('#policies/account_policy'),
  AdminPolicy: () => import('#policies/admin_policy'),
  SpacePolicy: () => import('#policies/space_policy'),
}

