export const policies = {
  AccountPolicy: () => import('#policies/account_policy'),
  AdminPolicy: () => import('#policies/admin_policy'),
  LiveChannelPolicy: () => import('#policies/live_channel_policy'),
  SpacePolicy: () => import('#policies/space_policy'),
}

