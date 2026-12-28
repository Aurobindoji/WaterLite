/* The project of the built-in sample as the DPR writer takes it, on stdout; for check-sidecar.py and the tests. */
const APP = process.env.WL_APP === 'sewer' ? 'sewer' : 'water';
const State = require(`../src/${APP}/core/state.js`), Samples = require(`../src/${APP}/core/samples.js`), Zoning = require(`../src/${APP}/engine/water/zoning.js`), Design = require(`../src/${APP}/engine/water/design.js`);
const Pop = require(`../src/${APP}/engine/common/population.js`), Full = require(`../src/${APP}/engine/water/dpr_full.js`), RateList = require(`../src/${APP}/engine/water/rate_list.js`);

/** builtKl: the sample's tank is a built one of that size. */
function sampleJob({ builtKl = 0 } = {}) {
  const st = State.store;
  st.module = 'water'; st.projectName = 'Mock Town'; st.network = State.ensureNetworkArrays(Samples.getSample('water_gravity')); State.resetPopulation('sample'); State.resetCriteria();
  const pf = Pop.forecastForState(st), cr = st.waterCriteria;
  Pop.applyNodalDemands(st.network, Pop.loadsFor(st.network, st.population, pf, pf.ultMld).make());
  if (builtKl) {
    const t = st.network.nodes.find((n) => n.type !== 'junction');
    Object.assign(t, { type: 'tank', isExisting: true, stagingM: 18, elevation: 118 });
    Zoning.setTankCapacity(t, builtKl);
  }
  State.setZoning(Zoning.runWaterZoning(st.network, Object.assign({}, cr, { totalPop: pf.designPopUlt, totalDemandMld: pf.ultMld })));
  Zoning.applyZoningToNetwork(st.network, st.zoning, true);
  State.setDesign((Design.runWaterDesign || Design.designWaterNetwork)(st.network, cr, pf));
  return Full.build(st, 'current');
}
module.exports = { sampleJob };
if (require.main === module) { const job = sampleJob({ builtKl: Number(process.argv[2]) || 0 }); process.stdout.write(JSON.stringify(Object.assign({}, job, { rows: RateList.rows(State.defaultSor(), [110]), project: job }))); }
