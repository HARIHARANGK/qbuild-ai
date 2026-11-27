/* Boot: load the local database, seed challenges + five synthetic candidates on first run, then start the router. */
(function () {
  const QB = window.QB, ui = QB.ui;

  QB.bootData = async function () {
    QB.seed.seedChallenges();
    if (!QB.db.data.sessions.some((s) => s.synthetic)) {
      const b = ui.busy('Preparing demo data: replaying 5 synthetic candidates through the real engines...');
      try { await QB.seed.seedSynthetic((i, n, name) => b.set(`Preparing demo data (${i + 1}/${n}): ${name}...`)); } finally { b.close(); }
    }
  };

  async function start() {
    try { QB.db.load(); } catch (e) { console.error(e); }
    await QB.bootData();
    window.addEventListener('hashchange', () => ui.route());
    await ui.route();
  }
  start();
})();
