/* The project of the built-in sample as the DPR writer takes it, on stdout; for check-sidecar.py and the tests. */
const State = require('../src/core/state.js'), Samples = require('../src/core/samples.js'), Zoning = require('../src/engine/water/zoning.js'), Design = require('../src/engine/water/design.js');
const Pop = require('../src/engine/common/population.js'), Full = require('../src/engine/water/dpr_full.js'), RateList = require('../src/engine/water/rate_list.js');

function sampleJob() {
  const st = State.store;
  st.module = 'water'; st.projectName = 'Mock Town'; st.network = State.ensureNetworkArrays(Samples.getSample('water_gravity')); State.resetPopulation('sample'); State.resetCriteria();
  const pf = Pop.forecastForState(st), cr = st.waterCriteria;
  State.setZoning(Zoning.runWaterZoning(st.network, Object.assign({}, cr, { totalPop: pf.ultPop || pf.popUlt })));
  Zoning.applyZoningToNetwork(st.network, st.zoning, true);
  State.setDesign((Design.runWaterDesign || Design.designWaterNetwork)(st.network, cr, pf));
  return Full.build(st, 'current');
}
module.exports = { sampleJob };
if (require.main === module) { const job = sampleJob(); process.stdout.write(JSON.stringify(Object.assign({}, job, { rows: RateList.rows(State.defaultSor(), [110]), project: job }))); }
