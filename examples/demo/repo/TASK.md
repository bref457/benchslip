`parseDuration` in `src/duration.js` ignores everything after the first unit: "1h30m" returns 3600 instead of 5400.

Make it add up all units. Text that is not completely a duration must throw an error. Do not change the tests.
