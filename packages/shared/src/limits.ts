export const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._]{1,20})[a-z0-9]$/;
export const LIMITS = {
  username: { min: 3, max: 22 },
  displayName: 32,
  password: { min: 10, max: 128 },
  bio: 300,
  customStatus: 100,
  message: 4000,
  serverName: 60,
  channelName: 40,
  topic: 512,
  attachmentsPerMessage: 10,
  groupMembers: 10,
  pinsPerChannel: 50,
  scheduledPerUser: 50,
  savedPerUser: 500,
  reactionsPerMessage: 20,
  serversPerUser: 100,
  rolesPerServer: 100,
  channelsPerServer: 200,
  emojisPerServer: 200,
  soundsPerServer: 48,
} as const;

export const PROFILE_EFFECTS = ['none', 'aurora', 'embers', 'scanline', 'starfield', 'pulse'] as const;
export type ProfileEffect = (typeof PROFILE_EFFECTS)[number];

/** Self-assigned profile badges. None of them implies staff status. */
export const PROFILE_BADGES = ['fps', 'rpg', 'racer', 'strategist', 'builder', 'speedrunner', 'nightowl', 'streamer', 'tinkerer', 'artist', 'musician', 'explorer'] as const;
export type ProfileBadge = (typeof PROFILE_BADGES)[number];
