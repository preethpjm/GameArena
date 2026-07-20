const PLAYER_COLORS = ['#c97c3d', '#3e7c7c', '#8a4fbf', '#b3413d', '#4a7a3d', '#3d5fb3'];

export function colorForPlayer(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return PLAYER_COLORS[Math.abs(hash) % PLAYER_COLORS.length];
}

