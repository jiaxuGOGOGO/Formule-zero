/* Q12 pre-race route selector. Load after config.js and before app.js. */
(function (root) {
  'use strict';
  const M2 = root.M2 = root.M2 || {}, Q = M2.Q12_STRATEGY;
  const order = ['SH', 'HS', 'MM'];
  const requested = root.location ? new URLSearchParams(root.location.search).get('route') : null;
  let selected = order.includes((requested || '').toUpperCase()) ? requested.toUpperCase() : Q.default_route;
  const select = id => { if (!order.includes(id)) throw new Error('bad q12 route ' + id); selected = id; return selected; };
  const apply = (spec, id) => {
    id = id == null ? selected : id;
    if (!order.includes(id)) throw new Error('bad q12 route ' + id);
    const route = Q.routes[id];
    return Object.assign({}, spec, { parts: Object.assign({}, spec.parts, { tyre: route.start }),
      q12_route: id, soft5_q10: true, tyre_age14: true, pit_guard15: true });
  };
  const cycle = d => select(order[(order.indexOf(selected) + d + order.length) % order.length]);
  M2.q12Strategy = {
    select, apply, current: () => selected,
    item: () => ({ id: 'q12-route', label: '赛前轮胎路线',
      val: () => '◀ ' + Q.routes[selected].name + ' ▶', left: () => cycle(-1), right: () => cycle(1), act: () => cycle(1) }),
    guide: () => '<div id="q12-route-guide" class="note"><b>自主路线：' + Q.routes[selected].name + '</b><br>' +
      '在左侧“赛前轮胎路线”用 ← / → 或点击切换，再选首项开跑。软胎法定5圈、中胎6圈、硬胎7圈；默认中6→中6。' +
      '<br>车手驾驶按真实最后合法入口进站换所选第二胎；请求、入站都不清胎龄，停车服务完成才换胎清龄。' +
      '1软 / 2中 / 3硬可自行改令，0取消；G可豁免胎龄保底（超龄仍罚时）。自己接管后需手动安排进站。' +
      '<br>5→7 / 7→5 指服务前后实际过线的胎段，不是进站圈标签；失误、错过入口或手动改胎会改变实际路线，不保证成绩。' +
      '<br>地址参数 ?route=SH / HS / MM，可与 seed、driver 合用。冲线后最多等待35秒；未冲线车按实际距离列为未完赛，Enter提前收车也不会补完赛。</div>'
  };
})(typeof window !== 'undefined' ? window : globalThis);
