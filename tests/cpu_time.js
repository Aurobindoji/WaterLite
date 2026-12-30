/* How long this program itself was computing, in ms: const ms = cpuTime(); work(); ms().
 * The clock also counts the wait for the other suites that run beside it, so a busy build machine made good code look slow. */
module.exports = () => { const from = process.cpuUsage(); return () => { const d = process.cpuUsage(from); return Math.round((d.user + d.system) / 1000); }; };
