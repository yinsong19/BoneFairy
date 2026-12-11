'use strict';
// A lookup catalog, NOT a list of eligible deliveries. The request sentence must identify a target.
const Dictionary = (() => {
  const lex =
    typeof Lexicon !== 'undefined' ? Lexicon : require('./lexicon.js');
  const equipment =
    typeof EQUIPMENT !== 'undefined' ? EQUIPMENT : require('./equipment.json');
  const types = [
    '武器',
    '防具',
    '一级家具',
    '二级家具',
    '烹饪',
    '三级药',
    '二级药',
    '花卉',
    '乐器',
    '暗器',
    '宝石',
    '兽诀',
    '金柳露',
    '召唤兽',
    '变异召唤兽',
    '寻人',
    '战斗',
    '其他',
  ];
  const rows = [],
    map = new Map();
  function put(name, type, detail, level, url) {
    if (map.has(name)) throw Error('重复词条：' + name);
    let r = { name, type, detail, level, url };
    map.set(name, r);
    rows.push(r);
  }
  for (const f of equipment) {
    const armor = ['头盔', '铠甲', '靴子', '腰带', '饰品'].includes(f.type);
    for (const [name, level] of f.items)
      put(
        name,
        armor ? '防具' : '武器',
        f.type === '饰品' ? '项链' : f.type,
        level,
        f.url,
      );
  }
  function group(type, names, url) {
    for (const name of names.split(' ')) put(name, type, '', null, url);
  }
  group(
    '烹饪',
    '包子 臭豆腐 烤鸭 烤肉 佛跳墙 翡翠豆腐 桂花丸 豆斋果 长寿面 珍露酒 女儿红 梅花酒 蛇胆酒 虎骨酒 百味酒 醉生梦死',
    'https://xyq.17173.com/introduce/dj003.html',
  );
  group(
    '三级药',
    '金创药 金香玉 小还丹 千年保心丹 风水混元丹 定神香 蛇蝎美人 九转回魂丹 佛光舍利子 十香返生丸 红雪散 五龙丹',
    'https://xyq.17173.com/introduce/dj002_3.html',
  );
  group(
    '二级药',
    '天不老 紫石英 鹿茸 血色茶花 六道轮回 熊胆 凤凰尾 硫磺草 龙之心屑 火凤之睛 丁香水 月星子 仙狐涎 地狱灵芝 麝香 血珊瑚 餐风饮露 白露为霜 天龙水 孔雀红',
    'https://games.sina.com.cn/z/xyq/2005-01-25/201348.shtml',
  );
  group(
    '花卉',
    '牡丹 玫瑰 兰花 桃花 康乃馨 百合',
    'https://ol.3dmgame.com/gl/223429.html',
  );
  group(
    '乐器',
    '箫 钹 竖琴 编钟 笛子 琵琶 唢呐 木鱼',
    'https://ol.3dmgame.com/gl/223429.html',
  );
  group(
    '一级家具',
    '黑麻垂曼帘 桦木圆桌 桦木立柜 草编地毯 漆花竹凳 榛木床 印花屏风 文竹 君子兰 蝴蝶兰 水仙 仙人掌 银烛台 玉瓷画瓶 踏春图 漆花地板',
    'https://xyq.17173.com/introduce/dj019.html',
  );
  group(
    '二级家具',
    '白鹤展翅帘 蓝绸绣花帘 红木八仙桌 嵌玉虎纹桌 双鱼吉庆柜 彩绘立柜 兽皮地毯 麻布地毯 桦木靠背椅 月牙凳 八卦镇邪榻 神仙帐 狮子图屏风 花鸟图屏风 天山云雪 龟鹤延年灯 长信宫灯 雕花马桶 彩绘花瓶',
    'https://xyq.17173.com/introduce/dj019.html',
  );
  group(
    '召唤兽',
    '大海龟 巨蛙 树怪 野猪 骷髅怪 羊头怪 蛤蟆精 狐狸精 花妖 老虎 牛妖 兔子怪 黑熊精 牛头 马面 雷鸟人 蝴蝶仙子 地狱战神 凤凰 雨师 巡游天神 星灵仙子 野猪精',
    'https://xyq.17173.com/introduce/zhs003.html',
  );
  group(
    '宝石',
    '太阳石 月亮石 红玛瑙 光芒石 黑宝石 舍利子 神秘石',
    'https://xyq.17173.com/introduce/jn008.html',
  );
  group('兽诀', '魔兽要诀', 'https://ol.3dmgame.com/gl/14603.html');
  group('金柳露', '金柳露', '原账本物品类型');
  const other = [
    [
      '弓弩',
      '连珠神弓 游鱼戏珠 灵犀望月',
      'https://xyq.17173.com/content/2013-05-20/20130520163234487_all.shtml',
    ],
    [
      '法杖',
      '腾云杖 引魂杖 碧玺杖',
      'https://xyq.17173.com/content/2013-05-20/20130520172444520_1.shtml',
    ],
    [
      '宝珠',
      '如意宝珠 沧海明珠 无量玉璧',
      'https://xyq.17173.com/content/2013-05-20/20130520171103224_1.shtml',
    ],
  ];
  for (const [detail, names, url] of other)
    names
      .split(' ')
      .forEach((n, i) => put(n, '武器', detail, 60 + 10 * i, url));
  group(
    '暗器',
    '飞刀 飞蝗石 铁蒺藜 无影神针 孔雀翎 含沙射影 回龙摄魂标 寸阴若梦 魔睛子 顺逆神针',
    'https://xyq.17173.com/introduce/dj010.html',
  );
  const official =
    typeof OFFICIAL_ITEMS !== 'undefined'
      ? OFFICIAL_ITEMS
      : require('./official-items.json');
  const combined = new Map(
    rows.map((r) => [r.name, { ...r, sourceKind: 'supplement' }]),
  );
  for (const row of official) {
    combined.set(row.name, row);
    if (!types.includes(row.type)) types.push(row.type);
  }
  const baseRows = [...combined.values()];
  return {
    types,
    baseRows,
    get rows() {
      return lex.entries('item', baseRows);
    },
    lookup: (n) => lex.entries('item', baseRows).find((r) => r.name === n),
  };
})();
if (typeof module !== 'undefined') module.exports = Dictionary;
