const BASE_URL = `http://${window.location.hostname}:8000`;

async function request(path, options) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `Request to ${path} failed (${res.status})`);
  }
  return res.json();
}

export const api = {
  heartbeat: (player) => request("/heartbeat", { method: "POST", body: JSON.stringify({ player }) }),
  getPresence: () => request("/presence"),

  sudoku: {
    getState: () => request("/sudoku/state"),
    move: (row, col, value, player) =>
      request("/sudoku/move", { method: "POST", body: JSON.stringify({ row, col, value, player }) }),
  },

  tictactoe: {
    getState: () => request("/tictactoe/state"),
    join: (player) => request("/tictactoe/join", { method: "POST", body: JSON.stringify({ player }) }),
    move: (cell, player) =>
      request("/tictactoe/move", { method: "POST", body: JSON.stringify({ cell, player }) }),
    reset: () => request("/tictactoe/reset", { method: "POST" }),
  },

  scribble: {
    getState: (player) => request(`/scribble/state?player=${encodeURIComponent(player)}`),
    stroke: (points, player, color, size, erase = false) =>
        request("/scribble/stroke", { method: "POST", body: JSON.stringify({ points, player, color, size, erase }) }),
    clear: (player) => request("/scribble/clear", { method: "POST", body: JSON.stringify({ player }) }),
    guess: (guess, player) =>
      request("/scribble/guess", { method: "POST", body: JSON.stringify({ guess, player }) }),
    reset: () => request("/scribble/reset", { method: "POST" }),
    leave: (player) => request("/scribble/leave", { method: "POST", body: JSON.stringify({ player }) }),
  },

  liars: {
    getState: (player) => request(`/liars/state?player=${encodeURIComponent(player)}`),
    join: (player) => request("/liars/join", { method: "POST", body: JSON.stringify({ player }) }),
    leave: (player) => request("/liars/leave", { method: "POST", body: JSON.stringify({ player }) }),
    start: (player) => request("/liars/start", { method: "POST", body: JSON.stringify({ player }) }),
    play: (player, indices) =>
      request("/liars/play", { method: "POST", body: JSON.stringify({ player, indices }) }),
    callLiar: (player) => request("/liars/call_liar", { method: "POST", body: JSON.stringify({ player }) }),
    reset: () => request("/liars/reset", { method: "POST" }),
  },

  battleship: {
    getState: (player) => request(`/battleship/state?player=${encodeURIComponent(player)}`),
    join: (player) => request("/battleship/join", { method: "POST", body: JSON.stringify({ player }) }),
    leave: (player) => request("/battleship/leave", { method: "POST", body: JSON.stringify({ player }) }),
    place: (player, ships) =>
      request("/battleship/place", { method: "POST", body: JSON.stringify({ player, ships }) }),
    randomize: (player) => request("/battleship/randomize", { method: "POST", body: JSON.stringify({ player }) }),
    fire: (player, row, col) =>
      request("/battleship/fire", { method: "POST", body: JSON.stringify({ player, row, col }) }),
    reset: () => request("/battleship/reset", { method: "POST" }),
  },
};


