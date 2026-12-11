// "2026-11" -> { start: 2026-11-01T00:00Z, end: 2026-12-01T00:00Z } (end is exclusive), or null if invalid
function monthRange(month) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  return {
    start: new Date(Date.UTC(+m[1], +m[2] - 1, 1)),
    end: new Date(Date.UTC(+m[1], +m[2], 1)),
  };
}

module.exports = { monthRange };
