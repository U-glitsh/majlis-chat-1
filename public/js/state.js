export const state = {
  user: null,
  settings: {},
  defaultTheme: null,
  activeView: 'chat', // chat | friends | store | themes | wallet | profile | coin_requests | admin
  rooms: [],
  dmThreads: [],
  users: [],
  onlineIds: new Set(),
  currentChat: null, // { kind: 'room' | 'dm', id: number, data: obj }
  messages: [],
  pinned: [],
  typingUsers: new Map(), // userId -> displayName
  replyTo: null,
  drawerOpen: typeof window !== 'undefined' ? window.innerWidth > 1120 : true,
  mobileSidebarOpen: false,
  announcementDismissed: false,
  storeCategory: 'all',
  storeItems: [],
  ownedIds: new Set(),
  canClaimDaily: false,
  pendingCoinRequests: 0,
  friendsTab: 'friends', // friends | incoming | outgoing | discover
  pendingFriendRequests: 0,
  friendsCount: 0,
  friendsOutgoingCount: 0,
  profileTab: 'profile', // profile | inventory | security
  adminTab: 'overview',
  settingsSubTab: 'general', // general | devices
  deviceKey: null,
  socket: null,
  realtimeConfig: null,
  demoLoginEnabled: false,
  dbConfigured: true,
  previewTheme: null,
  onRender: null
};

export function triggerRender(scope = 'all', payload = null) {
  if (typeof state.onRender === 'function') state.onRender(scope, payload);
}

export function isStaff(user = state.user) {
  return user && ['moderator', 'admin', 'owner'].includes(user.role);
}

export function isAdmin(user = state.user) {
  return user && ['admin', 'owner'].includes(user.role);
}
