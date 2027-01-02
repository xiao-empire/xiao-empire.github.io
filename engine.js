/* 車羊 Game 規則核心（第 2 版）。瀏覽器單機模式與 Node 多人伺服器共用同一份檔案。
   城鎮：村民採集、施工，建築自由擺放，時代與科技。
   地圖：偵察、掠奪，打領主時是強攻，把常搶的村莊放進肥羊名單一鍵出車。
   世界是純 JSON；所有變化都經由 tick()（時間推進）與 act()（玩家指令）。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./talk.js'));
  else root.Engine = factory(root.Talk);
})(typeof self !== 'undefined' ? self : this, function (Talk) {
  'use strict';
  const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const N = 48, POPMAX = 100, QMAX = 8;
  // 規則裡的時間都寫「遊戲小時」，一局約 26 個遊戲日。BASE 是遊戲時間等於真實時間的速度，正式速度 PACE 是它的 FAST 倍；實際毫秒數用 hours 換算
  const BASE = 2 / 5, FAST = 2, PACE = BASE * FAST, HOUR = 3600 * BASE, DAY = 864e5, hours = (w, h) => h * HOUR * 1000 / w.speed;

  const RES = ['wood', 'stone', 'wool', 'grain'];
  const RES_NAME = { wood: '木材', stone: '石料', wool: '羊毛', grain: '糧草' };
  const AGES = ['', '拓荒時代', '村鎮時代', '封邑時代', '王國時代', '現代時代', '核武時代'];
  // tech 是升級前要完成的研究數
  const AGE = {
    2: { cost: [80, 20, 50, 110], time: 2 * HOUR, need: 'barracks', tech: 5, gift: [100, 100, 100, 100] },
    3: { cost: [250, 180, 160, 300], time: 12 * HOUR, need: 'smith', tech: 18, gift: [270, 210, 210, 210] },
    4: { cost: [600, 500, 450, 750], time: 20 * HOUR, need: 'workshop', tech: 36, gift: [425, 425, 425, 425] },
    5: { cost: [1100, 1050, 850, 1350], time: 30 * HOUR, need: 'market', tech: 52, gift: [675, 675, 675, 675] },
    6: { cost: [1500, 1500, 1100, 1700], time: 30 * HOUR, need: 'lab', tech: 62, gift: [875, 875, 875, 875] },
  };

  // s 佔地邊長、cost 順序同 RES、time 為一名村民施工秒數、drop 可交付的資源、work 可容納的工人與產物
  const BUILD = {
    center: { name: '領主廳', desc: '培育村民、升級時代，也能交付所有資源。', s: 3, cost: [0, 0, 0, 0], time: 0, age: 9, drop: RES },
    house: { name: '農舍', desc: '人口上限增加 5。每個時代多開放 5 棟，最多 20 棟。', max: 20, s: 2, cost: [6, 0, 0, 0], time: 16, age: 1 },
    lumber: { name: '伐木場', desc: '木材交付點。蓋在樹林旁，村民少走路就採得快。', s: 2, cost: [14, 0, 0, 0], time: 20, age: 1, drop: ['wood'] },
    quarry: { name: '採石場', desc: '石料交付點。蓋在礦石旁邊。', s: 2, cost: [14, 0, 0, 0], time: 20, age: 1, drop: ['stone'] },
    mill: { name: '磨坊', desc: '糧草交付點。蓋在莓果叢旁，或讓農田圍著它。', s: 2, cost: [14, 0, 0, 0], time: 20, age: 1, drop: ['grain'] },
    farm: { name: '農田', desc: '一名村民耕作，糧草永不枯竭。靠近磨坊或領主廳。', s: 2, cost: [10, 0, 0, 0], time: 12, age: 1, work: 1, res: 'grain' },
    pasture: { name: '牧羊場', desc: '三名村民剪羊毛，永不枯竭，就地交付，也帶回一些糧草。', s: 3, cost: [18, 0, 0, 8], time: 25, age: 1, work: 3, res: 'wool', drop: ['wool'] },
    store: { name: '倉庫', desc: '每種資源的容量增加 300，最多 4 座。', max: 4, s: 3, cost: [24, 8, 0, 0], time: 56, age: 1 },
    cellar: { name: '地窖', desc: '每種資源多藏 60，別人搶不走。', s: 2, cost: [8, 12, 0, 0], time: 40, age: 1 },
    barracks: { name: '兵營', desc: '訓練步兵，研究操典與步兵裝備。多蓋幾座可以同時訓練。', s: 3, cost: [30, 0, 0, 0], time: 35, age: 1 },
    tower: { name: '箭塔', desc: '每座 20 點防禦，之後每個時代多 10 點。最多 5 座。', max: 5, s: 1, cost: [18, 60, 0, 0], time: 240, age: 2 },
    market: { name: '市集', desc: '交換資源，研究載貨與匯率。', s: 3, cost: [32, 0, 8, 0], time: 175, age: 2 },
    smith: { name: '鐵匠鋪', desc: '研究武器與護甲。', s: 3, cost: [28, 12, 0, 0], time: 175, age: 2 },
    pen: { name: '馬廄', desc: '訓練獵犬與騎兵，研究馬具。', s: 3, cost: [34, 0, 12, 0], time: 190, age: 2 },
    workshop: { name: '車坊', desc: '打造戰車與攻城槌，研究車輪與攻城器械。', s: 3, cost: [44, 20, 0, 0], time: 360, age: 3 },
    lab: { name: '核能研究所', desc: '研究核能與飛彈，升級核武時代要先蓋好它。之後可以製造核彈，一次只能存 1 顆。', max: 1, s: 3, cost: [300, 450, 80, 0], time: 900, age: 5 },
    sam: { name: '防空飛彈', desc: '每座有 20% 機率攔下核彈，並打下來襲轟炸機的 15%。最多 3 座。', max: 3, s: 2, cost: [220, 360, 0, 0], time: 700, age: 6 },
    shelter: { name: '避難所', desc: '每座讓核彈造成的士兵與村民傷亡減少兩成。最多 3 座。', max: 3, s: 2, cost: [160, 320, 0, 0], time: 600, age: 6 },
  };
  // 進入現代時代後建築換的稱呼（只有名稱與外觀，功能不變）
  const MODERN = { center: '市政大樓', house: '公寓', lumber: '鋸木廠', quarry: '採礦場', mill: '風力電廠', farm: '機耕農田', pasture: '牧場', store: '物流倉庫', cellar: '地下掩體', barracks: '軍營', tower: '機槍碉堡', market: '商場', smith: '兵工廠', pen: '機車廠', workshop: '重機廠' };
  const ATOMIC = { center: '聯合指揮部', house: '防爆公寓', lumber: '自動鋸木廠', quarry: '無人採礦場', mill: '核能發電廠', farm: '溫室農場', pasture: '生技牧場', store: '自動倉儲', cellar: '深層地庫', barracks: '特戰基地', tower: '自動砲塔', market: '貿易中心', smith: '軍工廠', pen: '機動車廠', workshop: '戰車工廠' }, nameOf = (k, age) => age > 5 && ATOMIC[k] || age > 4 && MODERN[k] || BUILD[k].name;
  // a 資源量、w 同時可容納的村民、grow 採完後多久長回（分鐘）
  const NODE = {
    tree: { name: '樹木', res: 'wood', a: 24, w: 2, grow: 20 },
    rock: { name: '礦石', res: 'stone', a: 70, w: 3, grow: 25 },
    berry: { name: '莓果叢', res: 'grain', a: 36, w: 2, grow: 25 },
    flock: { name: '野羊群', res: 'wool', a: 36, w: 2, grow: 15 },
  };
  const NODE_OF = { wood: 'tree', stone: 'rock', grain: 'berry', wool: 'flock' };
  const VILLAGER = { cost: [0, 0, 0, 10], time: 14 };

  // atk 攻擊、df 對步兵防禦、dm 對坐騎防禦、sp 每分鐘格數、cap 載運量、up 佔用人口
  const UNIT = {
    sword: { name: '劍士', first: '民兵劍士', at: 'barracks', age: 1, atk: 10, df: 9, dm: 5, sp: 6, cap: 20, up: 1, cost: [3, 0, 4, 9], time: 11, role: '便宜，前期搶資源的主力' },
    spear: { name: '長矛兵', first: '民兵矛兵', at: 'barracks', age: 1, atk: 3, df: 8, dm: 15, sp: 6, cap: 12, up: 1, cost: [6, 0, 2, 6], time: 9, role: '守村，專剋騎兵與戰車' },
    archer: { name: '弓箭手', at: 'barracks', age: 2, atk: 6, df: 16, dm: 9, sp: 6, cap: 10, up: 1, cost: [8, 0, 6, 4], time: 14, role: '守村剋步兵' },
    dog: { name: '獵犬', at: 'pen', age: 2, atk: 0, df: 2, dm: 2, sp: 18, cap: 0, up: 1, cost: [0, 0, 5, 7], time: 9, scout: 1, role: '出車前先探肥瘦，也能攔下敵犬' },
    ram: { name: '騎兵', first: '輕騎兵', at: 'pen', age: 2, atk: 26, df: 13, dm: 11, sp: 14, cap: 46, up: 2, cost: [0, 0, 16, 14], time: 18, mount: 1, role: '來回最快，出車效率最高' },
    chariot: { name: '戰車', at: 'workshop', age: 3, atk: 41, df: 21, dm: 15, sp: 9, cap: 96, up: 3, cost: [24, 8, 12, 18], time: 28, mount: 1, role: '載貨最多，打得動有守軍的村莊' },
    siege: { name: '攻城槌', at: 'workshop', age: 3, atk: 13, df: 8, dm: 8, sp: 4, cap: 0, up: 4, cost: [40, 20, 0, 0], time: 40, role: '打領主時拆箭塔與建築' },
  };  /* 現代與核武時代的換裝：數值直接取代 UNIT 的基礎值，不再按百分比疊加。car 表示車輛或飛機，挨打時算「防車」。
     同人口互打的強弱固定是 轟炸機 > 坦克 > 汽車 > 摩托車 > 步兵；騎馬的單兵勝過步行的單兵。改數值後要跑 test/engine.test.js 的「強弱順序」 */
  const GEAR = {
    sword5: { atk: 14, df: 13, dm: 8, sp: 6, cap: 20, role: '攻守平均，能打也能守的步兵' },
    spear5: { atk: 8, df: 16, dm: 20, sp: 6, cap: 12, role: '守村，步兵裡最會擋車輛' },
    archer5: { atk: 9, df: 21, dm: 13, sp: 6, cap: 10, role: '守村剋步兵' },
    ram5: { atk: 38, df: 22, dm: 19, sp: 18, cap: 46, car: 1, role: '來回最快，火力猛但護甲薄' },
    chariot5: { atk: 66, df: 36, dm: 30, sp: 12, cap: 110, car: 1, role: '火力最強、載貨最多' },
    siege5: { atk: 76, df: 60, dm: 50, sp: 9, cap: 0, car: 1, role: '護甲厚，打領主時拆碉堡與建築' },
    sword6: { atk: 19, df: 14, dm: 11, sp: 20, cap: 20, car: 1, role: '便宜又快，護甲薄，適合搶資源' },
    spear6: { atk: 16, df: 20, dm: 22, sp: 15, cap: 20, car: 1, role: '守村擋摩托車與汽車，擋不住坦克' },
    archer6: { atk: 18, df: 23, dm: 20, sp: 16, cap: 16, car: 1, role: '守村剋步兵，也打得穿車輛' },
    ram6: { atk: 48, df: 30, dm: 27, sp: 18, cap: 64, car: 1, role: '攻守都勝過摩托車，載貨最多' },
    chariot6: { atk: 96, df: 78, dm: 75, sp: 12, cap: 60, car: 1, role: '陸地最強，攻守兼備，載貨普通' },
    siege6: { atk: 176, df: 64, dm: 136, sp: 32, cap: 0, car: 1, role: '攻擊最強、飛得最快，打領主時炸毀建築；怕防空飛彈與步兵' },
  };

  /* 核彈：在核能研究所製造，不佔人口。flight 飛行小時、kill 守軍死亡比例、folk 村民死亡比例、hit 扣主堡耐久（至少留 floor，不會飛走）、rad 輻射小時、dim 輻射期間採集與被搶的比例、sam 每座防空飛彈的攔截率、flak 每座打下轟炸機的比例 */
  const NUKE = { name: '核彈', cost: [500, 700, 0, 0], ore: 3, time: 20 * HOUR, flight: 1, kill: .7, folk: .25, hit: 60, floor: 10, rad: 24, dim: .5, sam: .2, most: .8, flak: .15, cover: .2, rage: 3, rest: 96 };
  // 鈾只能從中圈的鈾礦營地搶。top 存量上限、gap 每幾小時長回 1 單位、men 守衛人數
  const MINE = { n: 4, top: 3, gap: 10, men: 34, lv: 4 };
  const WOLF = { name: '野狼', atk: 0, df: 7, dm: 6, sp: 0, cap: 0, up: 0 };
  const UIDS = Object.keys(UNIT);
  const KIND = { raid: '掠奪', assault: '圍攻', scout: '偵察', aid: '支援', muster: '集結' };

  // fx 是效果與幅度，同一種效果相加；at 研究地點、need 前置技術
  const TECH = {
    axe1: { name: '雙刃斧', desc: '伐木快 2%', at: 'lumber', age: 1, cost: [12, 0, 0, 16], fx: { wood: 0.02 } },
    axe2: { name: '大鋸', desc: '伐木再快 2%', at: 'lumber', age: 2, need: 'axe1', cost: [54, 36, 0, 68], fx: { wood: 0.02 } },
    axe3: { name: '水力鋸木', desc: '伐木再快 2%', at: 'lumber', age: 2, slow: 3, need: 'axe2', cost: [240, 200, 0, 280], fx: { wood: 0.02 } },
    pick1: { name: '鐵鎬', desc: '採石快 2%', at: 'quarry', age: 1, cost: [16, 0, 0, 12], fx: { stone: 0.02 } },
    pick2: { name: '楔石法', desc: '採石再快 2%', at: 'quarry', age: 2, need: 'pick1', cost: [81, 0, 0, 54], fx: { stone: 0.02 } },
    pick3: { name: '起重吊架', desc: '採石再快 2%', at: 'quarry', age: 2, slow: 3, need: 'pick2', cost: [320, 80, 0, 240], fx: { stone: 0.02 } },
    mason1: { name: '石匠工法', desc: '施工快 10%', at: 'quarry', age: 1, slow: 2, cost: [54, 68, 0, 45], fx: { build: 0.1 } },
    mason2: { name: '拱券工法', desc: '施工再快 10%', at: 'quarry', age: 3, need: 'mason1', cost: [200, 320, 0, 200], fx: { build: 0.1 } },
    plow1: { name: '馬軛犁', desc: '糧草採集快 2%', at: 'mill', age: 1, cost: [18, 0, 0, 8], fx: { grain: 0.02 } },
    plow2: { name: '重犁', desc: '糧草採集再快 2%', at: 'mill', age: 2, need: 'plow1', cost: [72, 27, 0, 45], fx: { grain: 0.02 } },
    plow3: { name: '三圃輪作', desc: '糧草採集再快 2%', at: 'mill', age: 2, slow: 3, need: 'plow2', cost: [280, 120, 0, 240], fx: { grain: 0.02 } },
    ditch: { name: '灌溉渠', desc: '農田產量 +2%', at: 'mill', age: 1, slow: 2, cost: [68, 54, 0, 27], fx: { farm: 0.02 } },
    shear1: { name: '彈簧剪', desc: '剪羊毛快 2%', at: 'pasture', age: 1, cost: [12, 0, 0, 16], fx: { wool: 0.02 } },
    shear2: { name: '選育羊種', desc: '剪羊毛再快 2%', at: 'pasture', age: 2, need: 'shear1', cost: [54, 0, 45, 68], fx: { wool: 0.02 } },
    shear3: { name: '冬季乾草', desc: '剪羊毛再快 2%', at: 'pasture', age: 2, slow: 3, need: 'shear2', cost: [200, 0, 200, 320], fx: { wool: 0.02 } },
    pack1: { name: '藤編背簍', desc: '村民每趟多搬 3%', at: 'center', age: 1, cost: [16, 0, 8, 12], fx: { pack: 0.03 } },
    pack2: { name: '雙肩背架', desc: '村民每趟再多搬 3%', at: 'center', age: 2, slow: 3, need: 'pack1', cost: [200, 0, 200, 200], fx: { pack: 0.03 } },
    barrow: { name: '手推車', desc: '村民走路快 3%', at: 'center', age: 1, slow: 2, cost: [54, 0, 22, 81], fx: { walk: 0.03 } },
    barrow2: { name: '雙輪推車', desc: '村民走路再快 3%', at: 'center', age: 2, slow: 3, need: 'barrow', cost: [280, 80, 80, 280], fx: { walk: 0.03 } },
    tutor: { name: '師徒制', desc: '培育村民快 10%', at: 'center', age: 1, slow: 2, cost: [36, 0, 36, 90], fx: { born: 0.1 } },
    study: { name: '文書抄寫', desc: '所有研究快 10%', at: 'center', age: 2, cost: [45, 0, 90, 68], fx: { study: 0.1 } },
    loft1: { name: '閣樓', desc: '每座農舍多住 1 人，人口上限可超過 100', at: 'house', age: 4, cost: [450, 450, 250, 450], fx: { pop: 1 } },
    shelf1: { name: '木製貨架', desc: '所有容量 +5%', at: 'store', age: 1, slow: 2, cost: [90, 22, 0, 27], fx: { cap: 0.05 } },
    shelf2: { name: '防潮地板', desc: '所有容量再 +5%', at: 'store', age: 2, slow: 3, need: 'shelf1', cost: [320, 240, 0, 120], fx: { cap: 0.05 } },
    hide1: { name: '暗門', desc: '能藏的資源 +10%', at: 'cellar', age: 1, slow: 2, cost: [54, 54, 0, 18], fx: { hide: 0.1 } },
    hide2: { name: '密道', desc: '能藏的資源再 +10%', at: 'cellar', age: 2, slow: 3, need: 'hide1', cost: [160, 320, 0, 120], fx: { hide: 0.1 } },
    drill1: { name: '操典', desc: '兵營訓練快 10%', at: 'barracks', age: 1, cost: [12, 0, 12, 24], fx: { foot: 0.1 } },
    drill2: { name: '常備軍制', desc: '兵營訓練再快 10%', at: 'barracks', age: 2, slow: 3, need: 'drill1', cost: [160, 120, 160, 320], fx: { foot: 0.1 } },
    sack: { name: '麻布背袋', desc: '步兵載貨多 5%', at: 'barracks', age: 1, cost: [12, 0, 24, 8], fx: { fHaul: 0.05 } },
    boots: { name: '行軍靴', desc: '步兵行軍快 5%', at: 'barracks', age: 1, slow: 2, cost: [27, 0, 81, 54], fx: { fSpd: 0.05 } },
    shield: { name: '盾牆', desc: '步兵防禦 +5%', at: 'barracks', age: 1, slow: 2, cost: [81, 36, 27, 45], fx: { fDef: 0.05 } },
    medic: { name: '戰地醫護', desc: '部隊傷亡減少 5%', at: 'barracks', age: 2, slow: 3, cost: [120, 80, 280, 280], fx: { heal: 0.05 } },
    arrow1: { name: '強弩', desc: '箭塔防禦 +10%', at: 'tower', age: 2, cost: [68, 45, 0, 27], fx: { tower: 0.1 } },
    arrow2: { name: '穿甲箭', desc: '箭塔防禦再 +10%', at: 'tower', age: 3, need: 'arrow1', cost: [240, 200, 0, 120], fx: { tower: 0.1 } },
    watch: { name: '守夜人', desc: '全村基本防禦 +5', at: 'tower', age: 2, cost: [27, 27, 18, 68], fx: { flat: 5 } },
    haul1: { name: '大車廂', desc: '部隊載貨多 5%', at: 'market', age: 2, cost: [81, 0, 54, 0], fx: { haul: 0.05 } },
    haul2: { name: '雙層貨架', desc: '部隊載貨再多 5%', at: 'market', age: 3, need: 'haul1', cost: [280, 80, 200, 0], fx: { haul: 0.05 } },
    haul3: { name: '商隊編組', desc: '部隊載貨再多 5%', at: 'market', age: 4, need: 'haul2', cost: [560, 240, 400, 240], fx: { haul: 0.05 } },
    coin1: { name: '統一量衡', desc: '換資源匯率 +2%', at: 'market', age: 2, cost: [45, 27, 27, 27], fx: { rate: 0.02 } },
    coin2: { name: '商人公會', desc: '換資源匯率再 +2%', at: 'market', age: 3, need: 'coin1', cost: [200, 160, 160, 160], fx: { rate: 0.02 } },
    blade1: { name: '淬火', desc: '全軍攻擊 +4%', at: 'smith', age: 2, cost: [36, 45, 0, 54], fx: { atk: 0.04 } },
    blade2: { name: '鋼刃長劍', desc: '全軍攻擊再 +4%', at: 'smith', age: 3, need: 'blade1', cost: [160, 240, 0, 240], fx: { atk: 0.04 } },
    blade3: { name: '大馬士革鋼', desc: '全軍攻擊再 +4%', at: 'smith', age: 4, need: 'blade2', cost: [320, 560, 0, 560], fx: { atk: 0.04 } },
    mail1: { name: '羊毛襯甲', desc: '全軍防禦 +4%', at: 'smith', age: 2, cost: [27, 22, 68, 27], fx: { def: 0.04 } },
    mail2: { name: '鎖子甲', desc: '全軍防禦再 +4%', at: 'smith', age: 3, need: 'mail1', cost: [80, 200, 280, 120], fx: { def: 0.04 } },
    mail3: { name: '板甲', desc: '全軍防禦再 +4%', at: 'smith', age: 4, need: 'mail2', cost: [160, 480, 560, 320], fx: { def: 0.04 } },
    nose: { name: '嗅覺訓練', desc: '獵犬速度 +10%', at: 'pen', age: 2, cost: [18, 0, 27, 54], fx: { dSpd: 0.1 } },
    breed: { name: '戰馬選育', desc: '馬廄訓練快 10%', at: 'pen', age: 2, cost: [45, 0, 54, 99], fx: { stable: 0.1 } },
    spur: { name: '馬刺', desc: '騎兵與戰車攻擊 +5%', at: 'pen', age: 3, cost: [64, 200, 80, 240], fx: { mAtk: 0.05 } },
    bard: { name: '馬鎧', desc: '騎兵與戰車防禦 +5%', at: 'pen', age: 3, cost: [64, 240, 200, 160], fx: { mDef: 0.05 } },
    wheel: { name: '輻條車輪', desc: '部隊行軍快 5%', at: 'workshop', age: 3, cost: [240, 80, 0, 160], fx: { spd: 0.05 } },
    crane: { name: '滑輪組', desc: '車坊打造快 10%', at: 'workshop', age: 3, cost: [240, 160, 0, 120], fx: { works: 0.1 } },
    axle: { name: '鐵製車軸', desc: '騎兵與戰車載貨多 5%', at: 'workshop', age: 4, need: 'wheel', cost: [400, 400, 160, 240], fx: { mHaul: 0.05 } },
    beam: { name: '包鐵撞頭', desc: '攻城槌拆毀力 +10%', at: 'workshop', age: 4, cost: [480, 480, 0, 240], fx: { siege: 0.1 } },
    // 兵種升階：各時代解鎖，現有與之後訓練的部隊一起變強並換上新名稱
    sword2: { name: '劍士', desc: '全部劍士升階，攻擊與防禦 +5%', at: 'barracks', age: 2, cost: [54, 27, 27, 90], unit: 'sword', fx: { sword: 0.05 } },
    sword3: { name: '重裝劍士', desc: '全部劍士升階，攻擊與防禦 +5%', at: 'barracks', age: 3, need: 'sword2', cost: [200, 200, 120, 360], unit: 'sword', fx: { sword: 0.05 } },
    sword4: { name: '王家劍士', desc: '全部劍士升階，攻擊與防禦 +5%', at: 'barracks', age: 4, need: 'sword3', cost: [400, 560, 280, 720], unit: 'sword', fx: { sword: 0.05 } },
    spear2: { name: '長矛兵', desc: '全部長矛兵升階，攻擊與防禦 +5%', at: 'barracks', age: 2, cost: [54, 27, 27, 90], unit: 'spear', fx: { spear: 0.05 } },
    spear3: { name: '戟兵', desc: '全部長矛兵升階，攻擊與防禦 +5%', at: 'barracks', age: 3, need: 'spear2', cost: [200, 200, 120, 360], unit: 'spear', fx: { spear: 0.05 } },
    spear4: { name: '王家戟兵', desc: '全部長矛兵升階，攻擊與防禦 +5%', at: 'barracks', age: 4, need: 'spear3', cost: [400, 560, 280, 720], unit: 'spear', fx: { spear: 0.05 } },
    archer3: { name: '長弓手', desc: '全部弓箭手升階，攻擊與防禦 +5%', at: 'barracks', age: 3, cost: [200, 200, 120, 360], unit: 'archer', fx: { archer: 0.05 } },
    archer4: { name: '王家長弓手', desc: '全部弓箭手升階，攻擊與防禦 +5%', at: 'barracks', age: 4, need: 'archer3', cost: [400, 560, 280, 720], unit: 'archer', fx: { archer: 0.05 } },
    dog3: { name: '尋血獵犬', desc: '全部獵犬升階，攻擊與防禦 +5%', at: 'pen', age: 3, cost: [64, 48, 96, 200], unit: 'dog', fx: { dog: 0.05 } },
    dog4: { name: '王家獵犬', desc: '全部獵犬升階，攻擊與防禦 +5%', at: 'pen', age: 4, need: 'dog3', cost: [128, 96, 192, 400], unit: 'dog', fx: { dog: 0.05 } },
    ram3: { name: '重騎兵', desc: '全部騎兵升階，攻擊與防禦 +5%', at: 'pen', age: 3, cost: [200, 200, 120, 360], unit: 'ram', fx: { ram: 0.05 } },
    ram4: { name: '具裝騎兵', desc: '全部騎兵升階，攻擊與防禦 +5%', at: 'pen', age: 4, need: 'ram3', cost: [400, 560, 280, 720], unit: 'ram', fx: { ram: 0.05 } },
    chariot4: { name: '重型戰車', desc: '全部戰車升階，攻擊與防禦 +5%', at: 'workshop', age: 4, cost: [400, 560, 280, 720], unit: 'chariot', fx: { chariot: 0.05 } },
    siege4: { name: '重型攻城槌', desc: '全部攻城槌升階，攻擊與防禦 +10%', at: 'workshop', age: 4, cost: [400, 560, 280, 720], unit: 'siege', fx: { siege: 0.1 } },
    // 現代時代
    axe4: { name: '鏈鋸', desc: '伐木再快 3%', at: 'lumber', age: 5, need: 'axe3', cost: [620, 560, 0, 700], fx: { wood: 0.03 } },
    pick4: { name: '氣動風鑽', desc: '採石再快 3%', at: 'quarry', age: 5, need: 'pick3', cost: [700, 380, 0, 640], fx: { stone: 0.03 } },
    mason3: { name: '鋼筋混凝土', desc: '施工再快 10%', at: 'quarry', age: 5, need: 'mason2', cost: [520, 900, 0, 560], fx: { build: 0.1 } },
    plow4: { name: '曳引機', desc: '糧草採集再快 3%', at: 'mill', age: 5, need: 'plow3', cost: [640, 520, 0, 560], fx: { grain: 0.03 } },
    ditch2: { name: '化學肥料', desc: '農田產量再 +3%', at: 'mill', age: 5, need: 'ditch', cost: [420, 620, 0, 640], fx: { farm: 0.03 } },
    shear4: { name: '電動剪毛機', desc: '剪羊毛再快 3%', at: 'pasture', age: 5, need: 'shear3', cost: [480, 420, 520, 560], fx: { wool: 0.03 } },
    pack3: { name: '標準貨箱', desc: '村民每趟再多搬 3%', at: 'center', age: 5, need: 'pack2', cost: [640, 0, 560, 600], fx: { pack: 0.03 } },
    barrow3: { name: '柏油路', desc: '村民走路再快 5%', at: 'center', age: 5, need: 'barrow2', cost: [480, 840, 0, 620], fx: { walk: 0.05 } },
    tutor2: { name: '義務教育', desc: '培育村民再快 10%', at: 'center', age: 5, need: 'tutor', cost: [480, 360, 480, 840], fx: { born: 0.1 } },
    study2: { name: '電腦室', desc: '所有研究再快 10%', at: 'center', age: 5, need: 'study', cost: [760, 640, 760, 900], fx: { study: 0.1 } },
    shelf3: { name: '鋼製貨架', desc: '所有容量再 +5%', at: 'store', age: 5, need: 'shelf2', cost: [640, 920, 0, 520], fx: { cap: 0.05 } },
    hide3: { name: '保險庫', desc: '能藏的資源再 +10%', at: 'cellar', age: 5, need: 'hide2', cost: [420, 960, 0, 480], fx: { hide: 0.1 } },
    drill3: { name: '軍官學校', desc: '軍營訓練再快 10%', at: 'barracks', age: 5, need: 'drill2', cost: [480, 480, 560, 900], fx: { foot: 0.1 } },
    sack2: { name: '戰術背包', desc: '步兵載貨再多 5%', at: 'barracks', age: 5, need: 'sack', cost: [360, 0, 840, 480], fx: { fHaul: 0.05 } },
    boots2: { name: '膠底軍靴', desc: '步兵行軍再快 5%', at: 'barracks', age: 5, need: 'boots', cost: [420, 240, 840, 560], fx: { fSpd: 0.05 } },
    shield2: { name: '防彈背心', desc: '步兵防禦再 +5%', at: 'barracks', age: 5, need: 'shield', cost: [360, 720, 900, 560], fx: { fDef: 0.05 } },
    medic2: { name: '野戰醫院', desc: '部隊傷亡再減少 5%', at: 'barracks', age: 5, need: 'medic', cost: [560, 420, 880, 880], fx: { heal: 0.05 } },
    arrow3: { name: '探照燈', desc: '碉堡防禦再 +10%', at: 'tower', age: 5, need: 'arrow2', cost: [640, 840, 0, 520], fx: { tower: 0.1 } },
    watch2: { name: '無線電哨站', desc: '全村基本防禦再 +5', at: 'tower', age: 5, need: 'watch', cost: [480, 560, 320, 640], fx: { flat: 5 } },
    haul4: { name: '貨櫃運輸', desc: '部隊載貨再多 5%', at: 'market', age: 5, need: 'haul3', cost: [880, 560, 640, 480], fx: { haul: 0.05 } },
    coin3: { name: '電報匯兌', desc: '換資源匯率再 +2%', at: 'market', age: 5, need: 'coin2', cost: [560, 560, 560, 560], fx: { rate: 0.02 } },
    // 火藥類
    powder1: { name: '黑火藥', desc: '全軍攻擊再 +3%', at: 'smith', age: 5, need: 'blade3', cost: [640, 800, 0, 700], fx: { atk: 0.03 } },
    powder2: { name: '無煙火藥', desc: '全軍攻擊再 +3%', at: 'smith', age: 5, need: 'powder1', cost: [760, 960, 0, 840], fx: { atk: 0.03 } },
    grenade: { name: '手榴彈', desc: '步兵攻擊 +5%', at: 'smith', age: 5, need: 'powder1', cost: [560, 880, 240, 760], fx: { fAtk: 0.05 } },
    pierce: { name: '穿甲彈', desc: '重型摩托車與卡車攻擊再 +5%', at: 'smith', age: 5, need: 'powder2', cost: [560, 1000, 240, 800], fx: { mAtk: 0.05 } },
    blast: { name: '高爆火藥', desc: '裝甲車拆毀力再 +10%', at: 'smith', age: 5, need: 'powder2', cost: [720, 1000, 0, 880], fx: { siege: 0.1 } },
    mine: { name: '地雷陣', desc: '碉堡防禦再 +10%', at: 'smith', age: 5, need: 'powder1', cost: [520, 960, 0, 720], fx: { tower: 0.1 } },
    smoke: { name: '煙霧彈', desc: '部隊傷亡再減少 5%', at: 'smith', age: 5, need: 'powder1', cost: [480, 720, 480, 720], fx: { heal: 0.05 } },
    barrel1: { name: '膛線槍管', desc: '全軍攻擊再 +3%', at: 'smith', age: 5, need: 'powder2', cost: [640, 1080, 0, 880], fx: { atk: 0.03 } },
    // 護甲、車輛
    mail4: { name: '鋼板插片', desc: '全軍防禦再 +4%', at: 'smith', age: 5, need: 'mail3', cost: [420, 960, 840, 600], fx: { def: 0.04 } },
    mail5: { name: '複合裝甲', desc: '全軍防禦再 +4%', at: 'smith', age: 5, need: 'mail4', cost: [560, 1080, 960, 760], fx: { def: 0.04 } },
    nose2: { name: '車載無線電', desc: '偵察摩托車速度再 +10%', at: 'pen', age: 5, need: 'nose', cost: [360, 360, 480, 720], fx: { dSpd: 0.1 } },
    breed2: { name: '裝配線', desc: '機車廠訓練再快 10%', at: 'pen', age: 5, need: 'breed', cost: [720, 640, 320, 760], fx: { stable: 0.1 } },
    spur2: { name: '高壓縮引擎', desc: '重型摩托車與卡車攻擊再 +5%', at: 'pen', age: 5, need: 'spur', cost: [640, 880, 320, 800], fx: { mAtk: 0.05 } },
    bard2: { name: '防彈護板', desc: '重型摩托車與卡車防禦再 +5%', at: 'pen', age: 5, need: 'bard', cost: [560, 960, 560, 640], fx: { mDef: 0.05 } },
    wheel2: { name: '充氣輪胎', desc: '部隊行軍再快 5%', at: 'workshop', age: 5, need: 'wheel', cost: [840, 480, 320, 640], fx: { spd: 0.05 } },
    crane2: { name: '液壓吊車', desc: '重機廠打造再快 10%', at: 'workshop', age: 5, need: 'crane', cost: [840, 720, 0, 560], fx: { works: 0.1 } },
    axle2: { name: '強化懸吊', desc: '重型摩托車與卡車載貨再多 5%', at: 'workshop', age: 5, need: 'axle', cost: [800, 800, 320, 560], fx: { mHaul: 0.05 } },
    sword5: { name: '步槍兵', desc: '全部劍士換上步槍，攻守平均的步兵', at: 'barracks', age: 5, need: 'sword4', cost: [640, 960, 480, 1000], unit: 'sword', fx: { sword: 0.1 } },
    spear5: { name: '機槍兵', desc: '全部長矛兵換上機槍，步兵裡最會擋車輛', at: 'barracks', age: 5, need: 'spear4', cost: [640, 960, 480, 1000], unit: 'spear', fx: { spear: 0.1 } },
    archer5: { name: '狙擊手', desc: '全部弓箭手換上狙擊槍，步兵裡最會擋步兵', at: 'barracks', age: 5, need: 'archer4', cost: [640, 960, 480, 1000], unit: 'archer', fx: { archer: 0.1 } },
    dog5: { name: '偵察摩托車', desc: '全部獵犬換成輕型摩托車與手槍，攻擊與防禦 +10%', at: 'pen', age: 5, need: 'dog4', cost: [640, 960, 480, 1000], unit: 'dog', fx: { dog: 0.1 } },
    ram5: { name: '重型摩托車槍手', desc: '全部騎兵改騎雙人重型摩托車、後座開槍，又快又猛，但護甲薄', at: 'pen', age: 5, need: 'ram4', cost: [640, 960, 480, 1000], unit: 'ram', fx: { ram: 0.1 } },
    chariot5: { name: '武裝卡車', desc: '全部戰車改成貨斗架重機槍的卡車，現代火力最強，載貨也最多', at: 'workshop', age: 5, need: 'chariot4', cost: [640, 960, 480, 1000], unit: 'chariot', fx: { chariot: 0.1 } },
    siege5: { name: '攻堅裝甲車', desc: '全部攻城槌換成裝甲車、車頂加裝重機槍，現代護甲最厚，還能拆建築', at: 'workshop', age: 5, need: 'siege4', cost: [640, 960, 480, 1000], unit: 'siege', fx: { siege: 0.1 } },
    // 核武時代：核能與飛彈
    atom1: { name: '核分裂', desc: '所有研究再快 5%', at: 'lab', age: 5, cost: [560, 760, 320, 760], fx: { study: 0.05 } },
    atom2: { name: '連鎖反應', desc: '製造核彈快 10%', at: 'lab', age: 5, need: 'atom1', cost: [640, 960, 320, 840], fx: { nuke: 0.1 } },
    reactor: { name: '核子反應爐', desc: '村民走路再快 5%', at: 'lab', age: 6, need: 'atom2', cost: [900, 1300, 0, 1000], fx: { walk: 0.05 } },
    atom3: { name: '濃縮鈾', desc: '每顆核彈少用 1 單位鈾', at: 'lab', age: 6, need: 'atom2', cost: [1000, 1400, 400, 1000], fx: { thrift: 1 } },
    atom4: { name: '氫彈', desc: '核彈多炸掉 10% 守軍', at: 'lab', age: 6, need: 'atom3', cost: [1200, 1700, 500, 1300], fx: { yield: 0.1 } },
    centri: { name: '離心機', desc: '製造核彈再快 15%', at: 'lab', age: 6, need: 'atom2', cost: [900, 1400, 300, 900], fx: { nuke: 0.15 } },
    dig: { name: '鈾礦探勘', desc: '每次搶鈾礦多拿 1 單位', at: 'lab', age: 6, cost: [1000, 900, 500, 1100], fx: { ore: 1 } },
    rocket1: { name: '液態燃料', desc: '核彈飛行快 20%', at: 'lab', age: 6, cost: [1000, 1200, 0, 1000], fx: { flight: 0.2 } },
    rocket2: { name: '慣性導航', desc: '核彈被攔截的機率減少 10%', at: 'lab', age: 6, need: 'rocket1', cost: [1100, 1500, 300, 1100], fx: { dodge: 0.1 } },
    tact: { name: '戰術核彈', desc: '可以用核彈轟炸正在路上的領主大軍，包括王座圍攻', at: 'lab', age: 6, need: 'rocket1', cost: [1200, 1600, 500, 1300], fx: { tact: 1 } },
    // 防空與避難
    radar1: { name: '早期預警雷達', desc: '每座防空飛彈的攔截率 +5%', at: 'sam', age: 6, cost: [900, 1200, 0, 900], fx: { sam: 0.05 } },
    radar2: { name: '相位陣列雷達', desc: '每座防空飛彈的攔截率再 +5%', at: 'sam', age: 6, need: 'radar1', cost: [1100, 1500, 300, 1100], fx: { sam: 0.05 } },
    flak: { name: '追熱飛彈', desc: '每座防空飛彈多打下 5% 轟炸機', at: 'sam', age: 6, cost: [900, 1300, 0, 900], fx: { flak: 0.05 } },
    lead1: { name: '鉛板隔間', desc: '核彈造成的傷亡再減少 10%', at: 'shelter', age: 6, cost: [800, 1300, 300, 800], fx: { lead: 0.1 } },
    lead2: { name: '空氣過濾', desc: '輻射時間縮短 25%', at: 'shelter', age: 6, need: 'lead1', cost: [900, 1200, 600, 900], fx: { clean: 0.25 } },
    lead3: { name: '除汙小組', desc: '輻射時間再縮短 25%', at: 'shelter', age: 6, need: 'lead2', cost: [1000, 1300, 800, 1100], fx: { clean: 0.25 } },
    // 其他建築的新研究
    uran: { name: '貧鈾彈頭', desc: '全軍攻擊再 +3%', at: 'smith', age: 6, need: 'barrel1', cost: [1000, 1500, 300, 1200], fx: { atk: 0.03 } },
    mail6: { name: '陶瓷裝甲', desc: '全軍防禦再 +3%', at: 'smith', age: 6, need: 'mail5', cost: [900, 1500, 900, 1000], fx: { def: 0.03 } },
    ditch3: { name: '核能電網', desc: '農田產量再 +3%', at: 'mill', age: 6, need: 'ditch2', cost: [900, 1200, 0, 900], fx: { farm: 0.03 } },
    study3: { name: '超級電腦', desc: '所有研究再快 10%', at: 'center', age: 6, need: 'study2', cost: [1200, 1300, 900, 1300], fx: { study: 0.1 } },
    // 兵種第六階
    sword6: { name: '摩托車衝鋒槍手', desc: '全部步槍兵騎上摩托車、改用衝鋒槍，速度很快，但護甲薄', at: 'barracks', age: 6, need: 'sword5', cost: [900, 1200, 640, 1300], unit: 'sword', fx: { sword: 0.1 } },
    spear6: { name: '機槍吉普車', desc: '全部機槍兵換成架機槍的吉普車，守村擋車輛', at: 'barracks', age: 6, need: 'spear5', cost: [900, 1200, 640, 1300], unit: 'spear', fx: { spear: 0.1 } },
    archer6: { name: '狙擊越野車', desc: '全部狙擊手換成越野車與反器材狙擊槍，守村擋步兵，也打得穿車輛', at: 'barracks', age: 6, need: 'archer5', cost: [900, 1200, 640, 1300], unit: 'archer', fx: { archer: 0.1 } },
    dog6: { name: '偵察無人機', desc: '全部偵察摩托車換成無人機，速度快 25%，攻擊與防禦 +10%', at: 'pen', age: 6, need: 'dog5', cost: [900, 1200, 640, 1300], unit: 'dog', fx: { dog: 0.1, dogSpd: 0.25 } },
    ram6: { name: '武裝皮卡', desc: '全部重型摩托車換成輕型武裝皮卡，攻守都勝過摩托車，載貨也多', at: 'pen', age: 6, need: 'ram5', cost: [900, 1200, 640, 1300], unit: 'ram', fx: { ram: 0.1 } },
    chariot6: { name: '主戰坦克', desc: '全部武裝卡車換成坦克，陸地上攻擊最強、護甲最厚，但載貨變少', at: 'workshop', age: 6, need: 'chariot5', cost: [900, 1200, 640, 1300], unit: 'chariot', fx: { chariot: 0.1 } },
    siege6: { name: '轟炸機', desc: '全部攻堅裝甲車換成轟炸機，攻擊最強、速度最快，車輛也打不到；怕防空飛彈和步兵摸進機場', at: 'workshop', age: 6, need: 'siege5', cost: [900, 1200, 640, 1300], unit: 'siege', fx: { siege: 0.1 } },
  };
  // 現代與核武時代的研究打六折，後期才研究得完大半（表格寫的是原價）
  const LATE = .6; for (const k in TECH) if (TECH[k].age > 4) TECH[k].cost = TECH[k].cost.map(n => Math.round(n * LATE / 10) * 10);
  // 研究時間看時代，單位為小時。實際都快 QUICK 倍，玩家、電腦、領主一樣
  const STUDY = [0, .5, 4, 11, 16, 16, 16]; for (const k in TECH) TECH[k].time = STUDY[TECH[k].slow || TECH[k].age] * HOUR; // slow：提早一個時代開放的研究，時間仍照原本的時代
  const RISE = 30, ageTime = n => AGE[n].time / RISE; // 真人玩家升級時代快 RISE 倍，最長一次剛好一小時；AGE.time 是電腦村莊的時間
  const DRILL = 2; // 練兵快 DRILL 倍；村民不受影響
  const QUICK = 8, EARLY = 2, quickOf = t => QUICK * (TECH[t].age < 3 ? EARLY : 1), studyTime = (v, t) => TECH[t].time / quickOf(t) / (1 + fx(v, 'study')); // 前兩個時代開放的研究再快 EARLY 倍

  const own = (v, k) => v.b.filter(b => b.k === k && !b.w).length;
  /* 新手任務：做完就不再出現，之後只有升級時代會發獎勵（AGE 的 gift）。
     有 gift 的才算任務；沒有 gift 的是帶玩步驟，只有新開局的玩家會看到（p.guide），一步一步帶到按下升級時代。
     war 是戰鬥任務，介面只在玩家點了「攻擊」以後才顯示；see 是介面講解，內容在 ui.js 的 TOUR。
     age 是要到哪個時代才出現；go 是介面要指給玩家看的地方，tip 是教學時的說明 */
  const YOUNG = 2, begun = (v, k, n = 1) => v.b.filter(b => b.k === k).length >= n, asked = (v, t) => tech(v, t) || inQueue(v, t) || waiting(v).includes(t), born = v => v.p.length + v.b.reduce((n, b) => n + (b.q || []).filter(q => q.t === 'villager').length, 0);
  const QUESTS = [
    { text: '認識上方的資訊', go: 'see:top', ok: () => false },
    { text: '點樹木，派 2 名村民伐木', go: 'node:tree', tip: '木材用來蓋房子。', ok: v => crew(v).wood >= 2, gift: [55, 0, 0, 45] },
    { text: '在空地蓋一座農舍', go: 'place:house', tip: '一座農舍多 5 個人口。', wait: 'house', ok: v => own(v, 'house') >= 1, gift: [45, 0, 0, 90] },
    { text: '讓新村民出生後去伐木', go: 'rally:wood', tip: '先選好，之後培育的人一出生就自己去工作，不會站著等。', ok: v => v.rally !== '' },
    { text: '在領主廳培育到 8 名村民', go: 'make:villager', tip: '人越多，資源來得越快。培育村民要花糧草。', ok: v => born(v) >= 8, gift: [135, 0, 55, 55] },
    { text: '研究藤編背簍', go: 'tech:pack1', tip: '研究會讓城鎮變強。做完 5 項研究才能升級時代。', ok: v => asked(v, 'pack1') },
    { text: '領新手獎勵，直接完成研究', go: 'tech:pack1', rush: 1, tip: '研究平常要等時間到。教學中的研究都送你直接完成，不用等。', ok: v => tech(v, 'pack1') },
    { text: '幫兵營動工', go: 'place:barracks', tip: '兵營是升級時代的必要建築，也能訓練士兵。', ok: v => begun(v, 'barracks') },
    { text: '派 2 名村民剪羊毛', go: 'node:flock', tip: '研究和升級時代都要羊毛。', ok: v => crew(v).wool >= 2 },
    { text: '在樹林旁蓋伐木場', go: 'place:lumber', tip: '村民就近交木材，少走路就採得快。', ok: v => begun(v, 'lumber') },
    { text: '在莓果旁蓋磨坊', go: 'place:mill', tip: '磨坊是糧草的交付點，蓋在莓果叢旁最省路。', ok: v => begun(v, 'mill') },
    { text: '蓋兵營', go: 'place:barracks', tip: '村民正在蓋兵營，完工就能用。', wait: 'barracks', ok: v => own(v, 'barracks') >= 1, gift: [70, 0, 110, 200] },
    { text: '在兵營研究操典', go: 'tech:drill1', tip: '每座建築都有自己的研究。', ok: v => asked(v, 'drill1') },
    { text: '領新手獎勵，直接完成操典', go: 'tech:drill1', rush: 1, tip: '按一下就完成，不用等。', ok: v => tech(v, 'drill1') },
    { text: '再研究麻布背袋', go: 'tech:sack', tip: '同時能做 2 項研究，再多的會自動排隊。', ok: v => asked(v, 'sack') },
    { text: '領新手獎勵，直接完成麻布背袋', go: 'tech:sack', rush: 1, tip: '按一下就完成，不用等。', ok: v => tech(v, 'sack') },
    { text: '在伐木場研究雙刃斧', go: 'tech:axe1', tip: '伐木會變快。', wait: 'lumber', ok: v => asked(v, 'axe1') },
    { text: '領新手獎勵，直接完成雙刃斧', go: 'tech:axe1', rush: 1, tip: '按一下就完成，不用等。', ok: v => tech(v, 'axe1') },
    { text: '在磨坊研究馬軛犁', go: 'tech:plow1', tip: '這是第 5 項，夠升級時代了。', wait: 'mill', ok: v => asked(v, 'plow1') },
    { text: '領新手獎勵，直接完成馬軛犁', go: 'tech:plow1', rush: 1, tip: '最後一次。教學結束後，研究就要等時間到。', ok: v => tech(v, 'plow1') },
    { text: '派 2 名村民採石', go: 'node:rock', tip: '升級時代和之後的鐵匠鋪、箭塔都要用石料。', ok: v => crew(v).stone >= 2 },
    { text: '認識下方的選單', go: 'see:nav', ok: () => false },
    { text: '升級到村鎮時代', go: 'make:age', tip: '兵營和 5 項研究都有了，到領主廳升級。按下去教學就結束。', ok: v => v.age > 1 || inQueue(v, 'age') },
    { text: '訓練 5 名民兵劍士', go: 'make:sword', war: 1, ok: (v, p) => p.stat.trained >= 5, gift: [90, 45, 45, 90] },
    { text: '到地圖搶一次附近的肥羊', go: 'map', war: 1, age: YOUNG, ok: (v, p) => p.stat.raids >= 1, gift: [120, 120, 120, 120] },
    { text: '再搶 2 次，近的搶光就打遠的', go: 'cars', war: 1, age: YOUNG, ok: (v, p) => p.stat.raids >= 3, gift: [180, 120, 180, 180] },
    { text: '累計搶到 300 資源', go: 'cars', war: 1, age: YOUNG, ok: (v, p) => p.stat.loot >= 300, gift: [240, 120, 240, 360] },
  ];
  const PAID = QUESTS.filter(q => q.gift), LESSON = QUESTS.filter(q => !q.war);
  /** 12-29 教學改版前的任務編號，換到現在的位置 */
  const MOVED = [1, 2, 3, 5, 7, 8, 9, 10, 11, 12, 14, 15, 16, 18, 20, 20, 21, 21, 22, 23, 23, 24, 24, 25, 26];
  /** 現在這一項任務。帶玩步驟只給教學中的玩家，按下升級時代教學就結束 */
  function task(v, p) { if (p.guide && (v.age >= YOUNG || inQueue(v, 'age'))) p.guide = 0; while (QUESTS[p.quest] && !p.guide && !QUESTS[p.quest].gift) p.quest++; return QUESTS[p.quest]; }
  function questOf(v, p) {
    const q = task(v, p); if (!q) return null; if (q.age > v.age) return { war: q.war, n: PAID.indexOf(q) + 1, of: PAID.length, text: `升級到${AGES[q.age]}，就能出兵搶肥羊`, go: 'make:age', done: false };
    const l = p.guide ? LESSON : PAID; return { n: l.indexOf(q) + 1, of: l.length, text: q.text, go: q.go, gift: q.gift, war: q.war, done: !!q.ok(v, p), ...(p.guide ? { guide: 1, tip: q.tip, wait: q.wait, rush: q.rush } : {}) };
  }
  /** 拓荒時代的真人玩家不能打架，也不會被打；升到村鎮時代才開始算保護時間。w.young 可改成別的時代，測試戰鬥規則時設 1 */
  const green = (w, p) => !p.npc && w.v[p.v].age < (w.young || YOUNG), safe = (w, p, t) => p.prot > t || green(w, p);
  /* 霸業：打敗九位領主取得王旗，遷村到地圖正中央的王座之丘，守滿三天獲勝 */
  const LORDS = [['鐵棘堡男爵', 28], ['灰狼堡男爵', 33], ['斷河堡子爵', 37], ['紅崖堡子爵', 39], ['荒塔堡伯爵', 46], ['寒鐵堡侯爵', 54], ['獅門堡公爵', 57], ['黑冠堡攝政', 61], ['暮星堡大公', 65]];
  const THRONE = { cost: [300, 300, 200, 400], trek: 2, hold: 72, gap: 3, waves: 23, retry: 24, known: 40 };
  const HOST = { gap: 80 / 3, rest: 16 }, hostOf = day => 60 + 36 * day; // 約每 27 小時一次的領主征討，攻擊力隨天數增加
  const FORAY = { gap: 12, more: 12, near: 8, min: .15, max: .35, rest: 5 }; // 一般電腦村莊來襲：至少隔 12 小時（平均約 22 小時）一次，攻擊力是同一天領主征討的一成半到三成半，並與領主錯開至少 rest 小時
  const surge = k => (170 + k * 18) * (k === THRONE.waves - 1 ? 1.15 : k % 4 === 3 ? 1.2 : 1); // 第 k 波的攻擊力
  const NPC_NAMES = ['霧石村', '橡木鎮', '灰橋村', '雪嶺堡', '磨坊谷', '鹿角村', '赤岩堡', '風車丘', '三井村', '雲崖堡', '柳溪村', '黑松鎮', '銀月灣', '銅鐘村', '巨石坡', '寒泉村', '北望堡', '楓林鎮', '荊棘村', '金麥村', '薊花村', '落鷹灘', '甜井村', '蘆葦村', '半山村', '磨劍村', '燕巢岩', '五里橋', '睡蓮塘', '榆樹村', '麻雀丘', '南瓜田', '舊修道院', '梅溪村', '薄霧莊園', '長尾村', '卵石灘', '紅瓦鎮', '草靴村', '落日丘', '白樺村', '鐵匠谷', '青苔堡', '野兔坡', '雙子橋', '老船渡', '蜂蜜村', '石楠丘', '獵人小屋', '銀杏鎮', '霜葉村', '狐狸洞', '藍莓村', '古井鎮', '松果村', '暴風岬', '鹽湖村', '夜鶯林', '燧石堡', '牧笛村'];

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const count = u => Object.values(u).reduce((a, b) => a + b, 0);
  const total = a => a.reduce((x, y) => x + y, 0);
  const tech = (v, k) => !!(v.tech && v.tech[k]);
  /** 已研究技術對某種效果的總加成 */
  /* 種族：從頭到尾的差別，練兵造價各自偏重一種資源（res）。fx 跟研究加成相加；cost 是各兵種造價（順序同 RES，沒列的照 UNIT）；
     foot 是步兵、mount 是騎兵、戰車與攻城槌以外的坐騎線，倍數：atk 攻、def 防、haul 載貨、time 練兵時間、sp 速度、eat 吃糧。獵犬不受影響。
     特色：spoil 攻打搶到的糧食再乘幾倍、home 回程時間的倍數、take 主動攻打並打贏時收編對方損失士兵的比例（零頭累積到下一場）、over 收編可以超過人口上限到幾倍（練兵仍照原上限）、shell 守城時自己士兵傷亡的倍數。
     改數值後要重跑三族同場模擬（/mnt/project-files/race-test） */
  const RACES = {
    viking: { name: '維京人', way: '搶奪', res: 'wood', tale: '長船擱淺在草原上，他們決定：船開不動，就用搶的。', fx: {}, spoil: 1.5,
      cost: { sword: [7, 0, 2, 6], spear: [7, 0, 1, 5], archer: [10, 0, 3, 4], ram: [8, 0, 8, 12], chariot: [31, 4, 7, 17], siege: [44, 13, 0, 0] },
      foot: { atk: .99, def: .96, haul: 1.1, time: .9, eat: 1.05 }, mount: { atk: .99, def: .96, haul: 1.1, time: .9, eat: 1.05 } },
    rome: { name: '羅馬人', way: '攻守', res: 'stone', tale: '軍團找不到回羅馬的路，就把這裡變成羅馬。', fx: { study: -.0476 },
      cost: { sword: [2, 4, 2, 7], spear: [3, 3, 1, 6], archer: [4, 5, 3, 5], ram: [0, 5, 11, 12], chariot: [13, 19, 9, 17], siege: [27, 29, 0, 0] },
      foot: { atk: 1.1, def: 1.1 }, mount: { atk: 1.1, def: 1.1 } },
    mongol: { name: '蒙古人', way: '騎兵', res: 'wool', tale: '騎兵追著獵物，追進了陌生的山谷，再也沒有回頭。', fx: {}, home: .5, take: .1, over: 1.2, hunt: 2, spree: .02,
      cost: { sword: [2, 0, 6, 7], spear: [3, 0, 5, 5], archer: [4, 0, 8, 4], ram: [0, 0, 17, 10], chariot: [14, 4, 23, 16], siege: [33, 15, 7, 0] },
      foot: { atk: .97, def: .98 }, mount: { sp: 1.1, eat: .9 } },
  }, TRIBES = Object.keys(RACES);
  /** 村莊的種族代號：玩家開局時選；電腦村莊照編號輪流；領主、狼穴與沒選過的舊存檔沒有種族 */
  const drawn = new WeakMap(), raceOf = v => { if (!v) return ''; if (v.race || !v.npc || v.lord || v.camp || !v.id) return v.race || ''; let q = drawn.get(v); if (!q) drawn.set(v, q = TRIBES[+v.id.slice(1) % 3]); return q; }, tribe = v => { const q = raceOf(v); return q ? RACES[q] : null; };
  /** 種族對某兵種某項數值的倍數 */
  const gift = (v, u, k) => { const q = tribe(v); return q && !UNIT[u].scout && q[UNIT[u].mount ? 'mount' : 'foot'][k] || 1; };
  const costOf = (v, u) => { const q = tribe(v); return q && q.cost[u] || UNIT[u].cost; };
  const sums = new WeakMap(); // 電腦村莊的加總先記著，研究完成時清掉（見 research）
  const fx = (v, k) => {
    if (v && v.npc && v.tech) { let s = sums.get(v); if (!s) { s = {}; for (const t in v.tech) for (const f in TECH[t]?.fx) s[f] = (s[f] || 0) + TECH[t].fx[f]; const q = tribe(v); if (q) for (const f in q.fx) s[f] = (s[f] || 0) + q.fx[f]; sums.set(v, s); } return s[k] || 0; }
    let n = 0; if (v && v.tech) for (const t in v.tech) n += TECH[t]?.fx[k] || 0; const q = tribe(v); return q && q.fx[k] ? n + q.fx[k] : n;
  };

  /* ---------- 隨機與地形 ---------- */
  function rnd(w) {
    w.rng = (w.rng + 0x6D2B79F5) | 0;
    let t = Math.imul(w.rng ^ (w.rng >>> 15), 1 | w.rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function hash(seed, x, y) {
    let h = Math.imul(x + 374761, 668265263) ^ Math.imul(y + 1274126, 2147483647 - 58) ^ Math.imul(seed + 99, 1597334677);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function smooth(seed, x, y, s) {
    const X = x / s, Y = y / s, i = Math.floor(X), j = Math.floor(Y);
    const e = t => t * t * (3 - 2 * t), a = e(X - i), b = e(Y - j);
    const h = (p, q) => hash(seed, p, q);
    return (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b;
  }
  function terrain(seed, x, y) {
    if (smooth(seed + 7, x, y, 4.2) < 0.24) return 'lake';
    if (smooth(seed + 31, x, y, 3.4) > 0.72) return 'hill';
    if (smooth(seed + 53, x, y, 2.8) > 0.62) return 'forest';
    return 'grass';
  }

  /* ---------- 城鎮地形 ---------- */
  const MID = N / 2, CORE = 32, OFF = (N - CORE) / 2; // 城鎮從 32 格擴大成 48 格；原本的 32 格在正中央，地形不變
  const outer = (x, y) => x < OFF || y < OFF || x >= OFF + CORE || y >= OFF + CORE;
  function water(ts, x, y) {
    const a = hash(ts, 5, 5) * 6.283, cx = MID + Math.cos(a) * 11.5, cy = MID + Math.sin(a) * 11.5;
    return Math.hypot(x + .5 - cx, y + .5 - cy) < 2.6 + smooth(ts + 9, x - OFF, y - OFF, 2) * 1.5;
  }
  /** ring：只長外圈，給舊城鎮擴地用 */
  function genTown(v, ring) {
    const ts = v.ts, used = new Set();
    const put = (k, x, y) => {
      const key = x + ',' + y;
      if (x < 0 || y < 0 || x >= N || y >= N || used.has(key) || ring && !outer(x, y) || water(ts, x, y) || Math.max(Math.abs(x + .5 - MID), Math.abs(y + .5 - MID)) < 3.6) return;
      used.add(key); v.n.push({ i: 'n' + v.id2++, k, x, y, a: NODE[k].a });
    };
    const clump = (k, n, d, a, r) => { const cx = MID + Math.cos(a) * d, cy = MID + Math.sin(a) * d; for (let i = 0; i < n; i++) { const t = hash(ts + n, i, 3) * 6.283, q = Math.sqrt(i / n) * r; put(k, Math.round(cx + Math.cos(t) * q - .5), Math.round(cy + Math.sin(t) * q - .5)); } };
    const a = hash(ts, 1, 1) * 6.283;
    clump('berry', 7, 5.6, a, 1.6); clump('flock', 6, 6.2, a + 1.7, 1.7); clump('rock', 6, 7, a + 3.3, 1.5); clump('tree', 22, 7.2, a + 4.8, 2.7);
    clump('rock', 7, 12.5, a + 1.1, 1.7); clump('flock', 7, 12, a + 2.6, 1.9); clump('berry', 6, 11.5, a + 5.4, 1.6);
    const far = (k, n, b, r) => { const t = a + b; clump(k, n, 19.5 / Math.max(Math.abs(Math.cos(t)), Math.abs(Math.sin(t))), t, r); }; // 外圈的資源
    far('rock', 9, .5, 1.9); far('berry', 9, 1.7, 1.8); far('flock', 8, 3, 2); far('rock', 8, 4, 1.8); far('berry', 8, 4.9, 1.8); far('flock', 9, 5.7, 2);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const e = Math.min(x, y, N - 1 - x, N - 1 - y), d = Math.hypot(x + .5 - MID, y + .5 - MID);
      if (d > 7.5 && smooth(ts + 3, x - OFF, y - OFF, 3.6) + (e < 3 ? .16 : 0) > .72 && hash(ts, x - OFF, y - OFF) > .16) put('tree', x, y);
    }
  }

  /* ---------- 城鎮查詢 ---------- */
  const sizeOf = k => BUILD[k].s;
  const mid = o => o.k in BUILD ? { x: o.x + sizeOf(o.k) / 2, y: o.y + sizeOf(o.k) / 2 } : { x: o.x + .5, y: o.y + .5 };
  const soft = k => k === 'farm' || k === 'pasture';
  function grid(v) {
    const g = new Array(N * N).fill(null);
    for (const n of v.n) g[n.y * N + n.x] = n;
    for (const b of v.b) { const s = sizeOf(b.k); for (let y = b.y; y < b.y + s; y++) for (let x = b.x; x < b.x + s; x++) g[y * N + x] = b; }
    return g;
  }
  /** 搬移建築時，自己原本佔的格子算空地 */
  const gridFor = (v, i) => grid(i ? { n: v.n, b: v.b.filter(b => b.i !== i) } : v);
  function canPlace(v, k, x, y, g = grid(v)) {
    const s = sizeOf(k);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 1 || y < 1 || x + s > N - 1 || y + s > N - 1) return false;
    for (let j = y; j < y + s; j++) for (let i = x; i < x + s; i++) if (g[j * N + i] || water(v.ts, i, j)) return false;
    return true;
  }
  /** 離 (cx,cy) 最近的可建位置；gap 為四周保留的空格 */
  function findSpot(v, k, cx, cy, gap = 0) {
    const g = grid(v), s = sizeOf(k); let best = null, bd = 1e9;
    for (let y = 1; y < N - s; y++) for (let x = 1; x < N - s; x++) {
      const d = Math.hypot(x + s / 2 - cx, y + s / 2 - cy);
      if (d >= bd || !canPlace(v, k, x, y, g)) continue;
      if (gap) { let ok = true; for (let j = y - gap; ok && j < y + s + gap; j++) for (let i = x - gap; i < x + s + gap; i++) { const o = g[j * N + i]; if (o && o.k in BUILD) { ok = false; break; } } if (!ok) continue; }
      bd = d; best = { x, y };
    }
    return best;
  }
  /** n 棟農舍時的人口上限：一般最多 POPMAX，研究閣樓後每棟再多 1 人 */
  const popWith = (v, n) => Math.min(POPMAX + fx(v, 'pop') * n, 5 + (5 + fx(v, 'pop')) * n);
  const popCap = v => popWith(v, Math.min(BUILD.house.max, own(v, 'house')));
  const popFull = v => popCap(v) >= popWith(v, maxOf(v, 'house'));
  const maxOf = (v, k) => k === 'house' ? Math.min(BUILD.house.max, 5 * v.age) : BUILD[k].max || Infinity;
  const atMax = (v, k) => v.b.filter(b => b.k === k).length >= maxOf(v, k);
  // 電腦村莊的上限跟玩家同一條算式，規模 1 到 5 視同蓋了 0 到 4 座倉庫。領主的資源會免費補滿，上限維持原本的小倉，免得被反覆搶
  const chest = v => Math.round(110 * Math.pow(1.45, v.tier - 1));
  const cap = v => v.lord ? chest(v) : Math.round((2000 + 300 * Math.min(BUILD.store.max, v.npc ? v.tier - 1 : own(v, 'store'))) * (1 + fx(v, 'cap')));
  const hidden = v => v.npc ? 6 * v.tier : Math.round((20 + 60 * own(v, 'cellar')) * (1 + fx(v, 'hide')));
  const rate = v => clamp(0.55 + 0.1 * own(v, 'market'), 0, 0.85) + fx(v, 'rate');
  /** 每種資源目前有幾名村民 */
  function crew(v) {
    const o = { wood: 0, stone: 0, wool: 0, grain: 0, build: 0, idle: 0 }, at = index(v);
    for (const p of v.p) { const t = at.get(p.j); if (!t) o.idle++; else if (t.w) o.build++; else o[resOf(t)]++; }
    return o;
  }
  const resOf = t => t.k in NODE ? NODE[t.k].res : BUILD[t.k].res;
  const index = v => { const m = new Map(); for (const n of v.n) m.set(n.i, n); for (const b of v.b) m.set(b.i, b); return m; };
  /** 駐守在別的村莊的部隊 */
  const posted = (w, v) => { const l = []; for (const id in w.v) for (const g of w.v[id].aid || []) if (g.from === v.id) l.push(g); return l; };
  function soldiers(w, v) {
    let n = 0;
    for (const u of UIDS) n += (v.u[u] || 0) * UNIT[u].up;
    for (const m of w.m) { if (m.from === v.id) for (const u in m.u) n += m.u[u] * UNIT[u].up; for (const g of m.with || []) if (g.from === v.id) n += popOf(g.u); }
    for (const g of posted(w, v)) for (const u in g.u) n += g.u[u] * UNIT[u].up; // 駐守在盟友那裡的，一樣佔人口、吃自己的糧
    return n;
  }
  /** 部隊吃糧的人口數：跟 soldiers 同一批人，再乘上種族的吃糧倍數 */
  function eaters(w, v) {
    if (!tribe(v)) return soldiers(w, v); let n = 0; const add = l => { for (const u in l) n += l[u] * UNIT[u].up * gift(v, u, 'eat'); };
    add(v.u); for (const m of w.m) { if (m.from === v.id) add(m.u); for (const g of m.with || []) if (g.from === v.id) add(g.u); } for (const g of posted(w, v)) add(g.u); return n;
  }
  function popUsed(w, v) {
    let n = v.p.length + soldiers(w, v);
    for (const b of v.b) for (const q of b.q || []) n += q.t === 'villager' ? 1 : has(UNIT, q.t) ? UNIT[q.t].up : 0;
    return n;
  }
  /** 最近的交付點與距離（以建築邊緣計） */
  function dropFor(v, t) {
    const r = resOf(t), c = mid(t); let best = null, bd = 1e9;
    for (const b of v.b) { const d = BUILD[b.k].drop; if (b.w || !d || !d.includes(r)) continue; if (b === t) return { b, d: 0 }; const m = mid(b), q = Math.max(.6, Math.hypot(m.x - c.x, m.y - c.y) - sizeOf(b.k) / 2); if (q < bd) { bd = q; best = b; } }
    return { b: best, d: bd };
  }
  const CARRY = 2, UPKEEP = 1 / 40, GATHER = .12, /* 採集慢、村民越多每人採得越少，主要靠掠奪 */ DIG = 21, WALK = 1.3, GRAIN = 1.2, bonus = r => r === 'grain' ? GRAIN : 1; // GRAIN：糧食採集另外加快的倍數，電腦村莊也一樣
  const FOOD = RES.indexOf('grain'), MILK = .4, SPOIL = 2; // MILK：剪羊毛時附帶的糧食，是羊毛產量的幾倍；SPOIL：打贏搶到的糧食變幾倍，對方不會多損失。糧食不佔載重：只要有能載貨的兵，露在外面的糧全部搬走
  /** 一名村民在 t 工作的每分鐘產量（速度 1） */
  const yieldAt = (v, t, d = dropFor(v, t).d) => gather(v, resOf(t), d, v.p.length) * bonus(resOf(t)) * (t.k === 'farm' ? 1 + fx(v, 'farm') : 1);
  const milkOf = (v, t) => resOf(t) === 'wool' ? yieldAt(v, t) * MILK : 0;
  /** 一名村民採 r、離交貨點 d 格、全村有 n 名村民時的每分鐘產量；電腦村莊也用這一條 */
  function gather(v, r, d, n) {
    const load = 1 + fx(v, 'pack'), dig = DIG * load / (1 + fx(v, r)) / (1 + .08 * (ageOf(v) - 1));
    return CARRY * load * 60 / (dig + 2 * d / (WALK * (1 + fx(v, 'walk')))) * GATHER / (1 + n / 20);
  }

  /* ---------- 城鎮時間推進：兩次事件之間產量固定，逐段積分 ---------- */
  /** n 人施工時每秒完成的工作秒數（速度 1） */
  const buildRate = (v, n) => (n + 2) / 3 * (1 + fx(v, 'build'));
  const glowing = (v, t) => v.rad > t ? NUKE.dim : 1; // 輻射期間採集與被搶的資源都打折
  const memo = new WeakMap(), dirty = v => memo.delete(v);
  function plan(w, v) {
    let m = memo.get(v); if (m) return m;
    m = { r: { wood: 0, stone: 0, wool: 0, grain: 0 }, node: new Map(), site: new Map() };
    const at = index(v), per = new Map(), full = cap(v);
    for (const p of v.p) {
      const t = at.get(p.j); if (!t) continue;
      if (t.w) { m.site.set(t, (m.site.get(t) || 0) + 1); continue; }
      const r = resOf(t); if (r === 'wool' && v.r.grain < full - 1e-6) m.r.grain += milkOf(v, t) * w.speed * glowing(v, v.at);
      if (v.r[r] >= full - 1e-6) continue;
      if (!per.has(t)) per.set(t, yieldAt(v, t) * w.speed * glowing(v, v.at));
      m.r[r] += per.get(t); if (t.k in NODE) m.node.set(t, (m.node.get(t) || 0) + per.get(t));
    }
    for (const [b, n] of m.site) m.site.set(b, buildRate(v, n) * w.speed / 1000); // 每毫秒完成的工作秒數
    m.r.grain -= eaters(w, v) * UPKEEP * w.speed; // 部隊每天吃糧
    memo.set(v, m); return m;
  }
  /** 閒著的村民自己接最近的工作；剛出生（n）的等玩家指派 */
  function autoWork(v) {
    let ch = false, at = null;
    for (const p of v.p) {
      if (p.n) continue; at = at || index(v); if (at.get(p.j)) continue;
      const t = nearestWork(v, p); if (!t) continue; p.j = t.i; p.was = ''; if (!t.w) p.res = resOf(t); delete p.no; ch = true;
    }
    if (ch) dirty(v); return ch;
  }
  /** 離村民最近的空位：工地或資源都算；倉庫已滿的資源排在後面，剛被調離的資源（no）不選 */
  function nearestWork(v, p) {
    const from = p.at || mid(v.b[0]), full = cap(v), load = new Map(); for (const q of v.p) load.set(q.j, (load.get(q.j) || 0) + 1);
    let best = null, bd = 1e9;
    for (const t of [...v.n, ...v.b]) {
      const n = load.get(t.i) || 0, site = !!t.w; if (!site && !(t.k in NODE) && !BUILD[t.k].work || n >= (site ? 3 : slots(t))) continue;
      const res = site ? null : resOf(t); if (res && res === p.no) continue;
      const d = dist(mid(t), from) + (res && v.r[res] >= full - 1e-6 ? 1000 : 0); if (d < bd) { bd = d; best = t; }
    }
    return best;
  }
  /* 每座建築有三條線同時進行、互不等待：1 練兵與培育村民、0 研究、2 升級時代。同一條線才依序 */
  const line = t => t === 'villager' || t === 'nuke' || has(UNIT, t) ? 1 : t === 'age' ? 2 : 0, lane = (b, n) => (b.q || []).filter(q => line(q.t) === n), heads = b => b.w || !b.q || !b.q.length ? [] : [...lane(b, 0), lane(b, 1)[0], lane(b, 2)[0]].filter(Boolean); // 同一棟的兩項研究各自計時，練兵與升級時代才要輪流
  const release = (p, t) => { p.j = ''; p.at = mid(t); };
  function advance(w, v, t) {
    autoWork(v);
    for (let guard = 0; guard < 60000 && v.at < t; guard++) {
      const m = plan(w, v), full = cap(v); let e = t;
      for (const [n, r] of m.node) e = Math.min(e, v.at + n.a / r * 60000);
      for (const [b, r] of m.site) e = Math.min(e, v.at + b.w / r);
      for (const r of RES) if (m.r[r] > 0 && v.r[r] < full) e = Math.min(e, v.at + (full - v.r[r]) / m.r[r] * 60000);
      for (const b of v.b) for (const q of heads(b)) e = Math.min(e, q.s + q.ms);
      for (const g of v.g) e = Math.min(e, g.t);
      if (v.rad > v.at) e = Math.min(e, v.rad);
      e = Math.max(e, v.at); const dt = e - v.at; v.at = e;
      for (const r of RES) if (m.r[r]) v.r[r] = Math.max(0, Math.min(Math.max(full, v.r[r]), v.r[r] + m.r[r] * dt / 60000 + 1e-7));
      for (const [n, r] of m.node) n.a -= r * dt / 60000;
      for (const [b, r] of m.site) b.w -= r * dt;
      let ch = RES.some(r => m.r[r] > 0 && v.r[r] >= full - 1e-6); if (v.rad && e >= v.rad) { delete v.rad; ch = true; } // 輻射散去，產量恢復
      for (const [n] of m.node) if (n.a <= 1e-4) { ch = true; exhaust(w, v, n); }
      for (const [b] of m.site) if (b.w <= 1e-4) { ch = true; b.w = 0; built(v, b); }
      for (const b of v.b) for (const q of heads(b)) if (q.s + q.ms <= e + 1e-3) { ch = true; b.q.splice(b.q.indexOf(q), 1); made(w, v, b, q); const next = line(q.t) && lane(b, line(q.t))[0]; if (next) next.s = e; }
      for (const g of [...v.g]) if (g.t <= e) { v.g.splice(v.g.indexOf(g), 1); const c = grid(v)[g.y * N + g.x]; if (c) v.g.push({ ...g, t: e + 600000 / w.speed }); else v.n.push({ i: 'n' + v.id2++, k: g.k, x: g.x, y: g.y, a: NODE[g.k].a }); ch = true; }
      if (ch) { dirty(v); autoWork(v); }
    }
  }
  function exhaust(w, v, n) {
    v.n.splice(v.n.indexOf(n), 1); v.g.push({ k: n.k, x: n.x, y: n.y, t: v.at + NODE[n.k].grow * 60000 / w.speed });
    for (const p of v.p) if (p.j === n.i) { const t = findWork(v, NODE[n.k].res, n); if (t) p.j = t.i; else release(p, n); }
  }
  const slots = t => t.w ? 8 : t.k in NODE ? NODE[t.k].w : BUILD[t.k].work || 0;
  const busy = (v, t) => v.p.reduce((n, p) => n + (p.j === t.i), 0);
  /** 替村民找這種資源最划算的空位；near 有值時優先就近 */
  function findWork(v, r, near) {
    const load = new Map(); for (const p of v.p) load.set(p.j, (load.get(p.j) || 0) + 1);
    let best = null, bs = -1;
    for (const t of [...v.n, ...v.b]) {
      if (t.w || !(t.k in NODE) && !BUILD[t.k].work || resOf(t) !== r || (load.get(t.i) || 0) >= slots(t)) continue;
      const s = yieldAt(v, t) - (near ? dist(mid(t), mid(near)) * .16 : 0) + 8 - (load.get(t.i) || 0) * .06;
      if (s > bs) { bs = s; best = t; }
    }
    return best;
  }
  function built(v, b) {
    const d = BUILD[b.k];
    for (const p of v.p) if (p.j === b.i) {
      const site = v.b.filter(o => o.w && busy(v, o) < 3).sort((a, c) => dist(mid(a), mid(b)) - dist(mid(c), mid(b)))[0], at = index(v), old = at.get(p.was);
      let t = null;
      if (d.work && busy(v, b) <= d.work) t = b; // 農田、牧羊場蓋好後直接開工
      else if (site) { p.j = site.i; continue; }
      else if (d.drop && d.drop.length === 1) t = findWork(v, d.drop[0], b);
      else if (old && busy(v, old) < slots(old)) t = old;
      if (!t && p.res) t = findWork(v, p.res, b);
      if (t) p.j = t.i; else release(p, b); p.was = '';
    }
  }
  /** 發放還沒領過的時代獎勵；可以超過倉庫容量。paid 是已領到第幾個時代 */
  function ageGift(w, v) {
    const p = w.p[v.owner]; let n = 0;
    while (p.paid < v.age) { const a = ++p.paid; RES.forEach((r, i) => { v.r[r] += AGE[a].gift[i]; }); report(w, p.id, { type: 'note', from: v.name || p.name, fromId: v.id, to: v.name || p.name, toId: v.id, text: `進入${AGES[a]}，獲得獎勵：${RES.map((r, i) => `${RES_NAME[r]} ${AGE[a].gift[i]}`).join('、')}。` }); n = a; }
    if (n) dirty(v); return n;
  }
  function made(w, v, b, q) {
    if (q.t === 'villager') { const t = v.rally ? findWork(v, v.rally, b) : null; v.p.push({ i: v.id2++, j: t ? t.i : '', was: '', res: v.rally || '', ...(v.rally ? {} : { n: 1 }) }); }
    else if (q.t === 'age') { v.age++; ageGift(w, v); first(w, v); if (v.age === YOUNG && w.prot) { const p = w.p[v.owner]; p.prot = Math.max(p.prot, q.s + q.ms + w.prot); } }
    else if (q.t === 'nuke') { v.nuke = 1; report(w, v.owner, note(v, '核彈製造完成，可以發射了。在地圖上點選目標村莊。')); }
    else if (has(UNIT, q.t)) { v.u[q.t] = (v.u[q.t] || 0) + 1; w.p[v.owner].stat.trained++; }
    else { v.tech[q.t] = 1; dirty(v); follow(w, v); }
  }

  /* ---------- 地圖分區 ----------
     地圖切成 5×5 共 25 區（由左到右、由上到下編號）：外圈 16 區一開始就開放，中圈 7、8、9、12、14、17、18、19 第 5 天開放，正中央 13 第 10 天開放。
     晉級制：同一時間只有一圈是活的。中圈開放時外圈搶奪前 30 名晉級、第 10 天中圈前 10 名進正中央，領主一律跟著進去；舊的那圈關閉，沒晉級的淘汰（climb）。
     王座之丘是正中央裡的一格（w.hub），集滿王旗、宣布獨立的人才能進去。ring：2 外圈、1 中圈、0 中央 */
  const SIZE = 40, OPEN = [10, 5, 1]; // 每一圈在第幾天開放
  const ringOf = (w, o) => Math.max(Math.abs(Math.floor(o.x * 5 / w.size) - 2), Math.abs(Math.floor(o.y * 5 / w.size) - 2));
  const dawn = w => w.p.me ? w.p.me.born : w.epic; // 天數從玩家建村那天起算；多人世界從開服起算
  const stage = (w, t = w.now) => { if (w.rush && t >= w.rush.t) return 0; const d = (t - dawn(w)) / hours(w, 24) + 1; return d >= OPEN[0] ? 0 : d >= OPEN[1] ? 1 : 2; };
  const PASS = [10, 30]; // 進正中央、進中圈各取幾名
  const shut = (w, o, t) => ringOf(w, o) !== stage(w, t); // 還沒開放或已經關閉
  /** 某一圈開放的時刻，與還要多久的文字（給指令被拒絕時的說明用） */
  const opensAt = (w, ring) => { const t = dawn(w) + hours(w, 24) * (OPEN[ring] - 1); return !ring && w.rush ? Math.min(t, w.rush.t) : t; };
  /** 有人（真人或電腦）集滿九面王旗，正中央就不等開放日，當場開放（w.rush），由 tick 接著 climb。中圈開放後才算；集滿的人不論名次都能進去 */
  const nine = p => !!p.flags && Object.keys(p.flags).length >= LORDS.length;
  const hasten9 = (w, t) => { if (w.league !== 1 || w.rush) return; const p = Object.values(w.p).find(q => !q.out && w.v[q.v] && nine(q)); if (p && opensAt(w, 0) > t) w.rush = { t, name: w.v[p.v].name, v: p.v }; };
  const until = (w, ring) => { const h = Math.max(1, Math.ceil((opensAt(w, ring) - w.now) / 36e5)); return h >= 24 ? `${Math.floor(h / 24)} 天${h % 24 ? ` ${h % 24} 小時` : ''}` : `${h} 小時`; };
  /** 最強的第 7 到 9 位領主：先打贏第 1 到 6 位才能攻打。還差的領主編號；沒有資格時他們也不會來征討，只能先偵察 */
  const gate = (w, ring) => ring > stage(w) ? '那一區已經關閉' : `那一區還要 ${until(w, ring)}才開放`;
  const GUARDS = 6, lacks = (p, o) => p.npc || !(o.lord > GUARDS) ? [] : LORDS.slice(0, GUARDS).map((_, i) => i + 1).filter(i => !p.flags[i]);
  /** a 能不能打 b：兩邊都要在開放區；還沒開放的區域裡，同一圈的電腦可以互打 */
  const reach = (w, a, b, t) => { const x = !!a.npc && shut(w, a, t), y = !!(b.npc || b.camp) && shut(w, b, t); return !x && !y || x && y && ringOf(w, a) === ringOf(w, b); };
  /** 依強弱安排所有電腦、領主與狼穴的位置；舊存檔的玩家先搬到外圈，再由 enroll 補晉級 */
  function zone(w) {
    w.zoned = 2; const all = Object.values(w.v), c = w.size >> 1, stay = v => v.owner && w.p[v.owner].hold; for (const v of all) v.x = v.y = -999;
    const near = (x, y, ring) => { let b = null, d = 1e9; for (let j = 1; j < w.size - 1; j++) for (let i = 1; i < w.size - 1; i++) { const q = Math.hypot(i - x, j - y); if (q < d && terrain(w.seed, i, j) !== 'lake' && ringOf(w, { x: i, y: j }) === ring && !all.some(v => Math.hypot(v.x - i, v.y - j) < 1.5) && !(w.hub && ring === 0 && Math.hypot(w.hub.x - i, w.hub.y - j) < 1.5)) { d = q; b = { x: i, y: j }; } } return b; };
    const put = (v, s) => { if (s) { v.x = s.x; v.y = s.y; } }, spot = ring => { const on = q => ringOf(w, q) === ring; return freeSpot(w, 2.3, null, 0, on) || freeSpot(w, 1.4, null, 0, on) || freeSpot(w, 1, null, 0, on) || freeSpot(w, 1, null, 0, q => ringOf(w, q) > 0); };
    const lords = all.filter(v => v.lord); if (lords.length) { w.hub = null; w.hub = near(c, c, 0); } for (const v of all) if (stay(v)) put(v, w.hub);
    for (const v of lords) { const i = v.lord - 1, ring = i < 3 ? 2 : 1, a = (i < 3 ? i * 2.1 : i * Math.PI / 3) + w.seed % 6, r = w.size * [0, .22, .42][ring]; put(v, near(Math.round(c + Math.cos(a) * r), Math.round(c + Math.sin(a) * r), ring)); }
    const share = (list, mid) => { const n = Math.round(list.length * mid); list.forEach((v, i) => put(v, spot(i < n ? 1 : 2))); };
    for (const v of all) if (v.mine) put(v, spot(1));
    share(all.filter(v => v.camp && !v.mine).sort((a, b) => b.camp - a.camp), .3); share(all.filter(v => v.npc && !v.lord).sort((a, b) => b.top * 4 + b.tier - a.top * 4 - a.tier), .34);
    for (const v of all) if (!v.npc && !v.camp && !stay(v)) put(v, spot(2));
  }
  /** 分區以前、或村莊還沒增加的舊存檔：地圖放大、重新安排位置；路上的部隊照原來的時間走完 */
  function rezone(w) {
    if (w.zoned === 2) return; w.size = Math.max(SIZE, Math.ceil(w.size * 1.1 / 5) * 5); zone(w); w.stage = stage(w); w.redrawn = 1;
    for (const m of w.m.slice()) { delete m.at; if (!m.back && !w.v[m.from].npc && !reach(w, w.v[m.from], w.v[m.to], w.now) && !m.wave) turnBack(w, m, w.now); }
    for (const id in w.p) if (!w.p[id].npc && !w.p[id].hold) w.p[id].old = null;
  }
  /* ---------- 晉級與淘汰 ---------- */
  const RING = ['正中央', '中圈', '外圈'];
  /** 這一圈的晉級名次：照搶奪總數，同分比規模。領主不列入，盟友關係不影響 */
  const order = (w, ring) => Object.values(w.v).filter(v => v.owner && !v.lord && !w.p[v.owner].out && !w.p[v.owner].hold && ringOf(w, v) === ring).sort((a, b) => w.p[b.owner].stat.loot - w.p[a.owner].stat.loot || fame(w, b) - fame(w, a));
  /** 兩座村莊畫在地圖上會互相蓋住多少，0 是完全沒有 */
  const crush = (a, b) => { const dx = a.x - b.x, dy = a.y - b.y; return Math.max(0, 1 - Math.abs(dx - dy) / 2.05) * Math.max(0, 1 - Math.abs(dx + dy) / 3.2); };
  /** 空地不夠寬時，從最不會跟別人蓋在一起的格子裡隨機挑一格 */
  function roomy(w, on) {
    const all = Object.values(w.v), c = []; let low = 1e9;
    for (let y = 1; y < w.size - 1; y++) for (let x = 1; x < w.size - 1; x++) { if (!on({ x, y }) || terrain(w.seed, x, y) === 'lake' || w.hub && Math.hypot(w.hub.x - x, w.hub.y - y) < 1.5 || all.some(v => v.x === x && v.y === y)) continue; const n = all.reduce((s, v) => s + crush(v, { x, y }) * (v.npc || v.camp ? 1 : 3), w.hub ? crush(w.hub, { x, y }) : 0); c.push([n, x, y]); low = Math.min(low, n); }
    const l = c.filter(q => q[0] <= low + .01), s = l[Math.floor(rnd(w) * l.length)]; return s ? { x: s[1], y: s[2] } : null;
  }
  /** 一圈裡隨機找空位，擠的時候挑最寬的，最後逐格找 */
  function seat(w, ring) {
    const on = q => ringOf(w, q) === ring, s = ring && freeSpot(w, 2.3, null, 0, on) || roomy(w, on); if (s) return s;
    for (let y = 1; y < w.size - 1; y++) for (let x = 1; x < w.size - 1; x++) if (on({ x, y }) && terrain(w.seed, x, y) !== 'lake' && !(w.hub && w.hub.x === x && w.hub.y === y) && !Object.values(w.v).some(v => v.x === x && v.y === y)) return { x, y };
    return null;
  }
  /** 淘汰一個電腦村莊、狼穴或礦坑：連同所有還指著它的東西一起清掉 */
  function expel(w, v) {
    if (v.owner) { if (v.clan) part(w, v, w.now); delete w.p[v.owner]; } delete w.v[v.id]; const gone = id => id === v.id;
    for (const o of Object.values(w.v)) if (o.intel) delete o.intel[v.id]; for (const id in w.mail || {}) delete w.mail[id][v.id]; if (w.due) w.due = w.due.filter(d => !gone(d.from)); if (w.war) w.war = w.war.filter(r => !gone(r.fromId) && !gone(r.toId));
    for (const id in w.p) { const p = w.p[id]; if (p.offer && gone(p.offer.from)) p.offer = null; if (p.plea && (gone(p.plea.to) || gone(p.plea.from))) p.plea = null; }
  }
  /** 晉級一次就更強：電腦升一級規模，領主守軍往第 9 位領主靠近但永遠少一點。上限在 fit 與 lordMen */
  function rise(w, v) {
    v.rise = (v.rise || 0) + 1; v.hp = KEEP; if (v.lord) { const top = Object.values(w.v).find(o => o.lord === LORDS.length); if (top && top !== v) v.lid = lordMen(top) - 1; const n = lordMen(v) - count(v.u); if (n > 0) recruit(v, n); return dirty(v); }
    v.tier = Math.min(5, v.tier + 1); delete v.brim; const n = menMax(v) - soldiers(w, v); if (n > 0) recruit(v, n); for (const r of RES) v.r[r] = Math.max(v.r[r], chest(v) * .6); fit(w, v); dirty(v);
  }
  /** 下一圈開放。mercy：更新前的舊進度，真人不淘汰 */
  function climb(w, t, mercy) {
    const from = w.league, to = w.league = w.stage = from - 1, list = order(w, from), rush = !to && w.rush, pass = list.filter((v, i) => i < PASS[to] || mercy && !v.npc || !to && nine(w.p[v.owner])), all = Object.values(w.v);
    // 路上的部隊立刻回村，村莊都要搬了；王座圍攻照常
    for (const m of w.m) { const h = w.v[m.from]; if (m.wave || !h) continue; if (!m.host) for (const u in m.u) h.u[u] = (h.u[u] || 0) + Math.max(0, m.u[u] - (m.lent && m.lent[u] || 0)); for (const g of m.with || []) { const o = w.v[g.from]; if (o) { for (const u in g.u) o.u[u] = (o.u[u] || 0) + g.u[u]; dirty(o); } } if (m.back && m.loot) RES.forEach((r, i) => { h.r[r] = Math.max(h.r[r], Math.min(cap(h), h.r[r] + m.loot[i])); }); if (m.back && m.ore) h.ore = (h.ore || 0) + m.ore; dirty(h); }
    w.m = w.m.filter(m => m.wave); for (const v of all) if (v.aid) { for (const g of v.aid) { const h = w.v[g.from]; if (h) { for (const u in g.u) h.u[u] = (h.u[u] || 0) + g.u[u]; dirty(h); } } delete v.aid; }
    for (const n of w.nk || []) { const h = w.v[n.from]; if (h && !h.npc) h.nuke = 1; } w.nk = [];
    // 領主、晉級的村莊、少數狼穴與礦坑跟著搬，其餘淘汰
    const lords = all.filter(v => v.lord), camps = all.filter(v => v.camp && !v.mine && ringOf(w, v) === from).sort((a, b) => b.camp - a.camp), mines = all.filter(v => v.mine), go = new Set([...lords, ...pass, ...(to ? camps.slice(0, 4) : mines.slice(0, 2))]);
    const lost = []; for (const v of all) { if (go.has(v) || v.owner && !w.p[v.owner].npc && w.p[v.owner].hold || ringOf(w, v) <= to) continue; if (v.owner && !w.p[v.owner].npc) { if (!w.p[v.owner].out) lost.push(v); } else expel(w, v); }
    const deck = [...go].map(v => [rnd(w), v]).sort((a, b) => a[0] - b[0]).map(q => q[1]); for (const v of deck) v.x = v.y = -999; for (const v of deck) { const s = seat(w, to); if (s) { v.x = s.x; v.y = s.y; } }
    if (!to) for (let i = 0; i < 4; i++) for (const v of deck) { const x = v.x, y = v.y, on = q => ringOf(w, q) === to, sum = () => all.reduce((n, o) => n + (o !== v && w.v[o.id] ? crush(o, v) * (o.npc || o.camp ? 1 : 3) : 0), w.hub ? crush(w.hub, v) : 0), was = sum(); v.x = v.y = -999; const s = roomy(w, on); if (s) { v.x = s.x; v.y = s.y; } if (!s || sum() >= was) { v.x = x; v.y = y; } } // 正中央很擠，全部放好後再逐一挪到比較寬的地方
    for (const v of lords) rise(w, v); for (const v of pass) if (v.npc) rise(w, v);
    if (rush) news(w, t, 'flag', `${rush.name}集滿九面王旗，正中央提前開放`, w.v[rush.v]);
    news(w, t, 'flag', `${RING[to]}開放，${pass.length} 個村莊晉級，${RING[from]}關閉`, ...pass.slice(0, 1));
    const seatOf = v => list.indexOf(v) + 1, day = p => Math.floor((t - p.born) / DAY) + 1; // 給玩家看的天數都是真實時間
   
    for (const v of pass) if (!v.npc) { const p = w.p[v.owner]; p.old = null; p.hit = t; dirty(v); report(w, p.id, { ...note(v, `${rush ? rush.v === v.id ? '你集滿九面王旗，正中央立刻開放。' : `${rush.name}集滿九面王旗，正中央提前開放。` : ''}晉級成功！你以第 ${seatOf(v)} 名進入${RING[to]}，城鎮已經搬過去。${RING[from]}關閉，沒晉級的村莊都被淘汰。${to ? '' : missing(w, p)}`), zone: 1, up: 1 }); }
    for (const v of lost) { const p = w.p[v.owner]; p.out = { ring: from, to, rank: seatOf(v), of: list.length, n: PASS[to], t, day: day(p), by: rush ? rush.name : undefined }; p.trek = null; news(w, t, 'fall', `${v.name}止步${RING[from]}`, v); }
    hasten9(w, t);
    if (w.p.me && w.p.me.out) w.over = 1; // 單機：玩家淘汰，這一局結束
  }
  /** 還差哪幾面王旗的提醒 */
  const missing = (w, p) => { const l = LORDS.map((q, i) => p.flags[i + 1] ? '' : q[0]).filter(Boolean); return l.length ? `你還差 ${l.length} 面王旗：${l.join('、')}。集滿九面才能進入王座之丘。` : '九面王旗都到手了，可以宣布獨立，前往王座之丘。'; };
  /** 開放前一天半提醒名次；正要進正中央的，一起提醒還差哪些王旗 */
  function herald(w) {
    if (!w.league || w.told === w.league || opensAt(w, w.league - 1) - w.now > hours(w, 36)) return; w.told = w.league; const to = w.league - 1, list = order(w, w.league);
    for (const id in w.p) { const p = w.p[id], i = list.indexOf(w.v[p.v]) + 1; if (p.npc || p.out || !i) continue; report(w, id, { ...note(w.v[p.v], `再 ${Math.max(1, Math.round((opensAt(w, to) - w.now) / 36e5))} 小時${RING[to]}就會開放，${RING[to + 1]}關閉。你的搶奪排第 ${i} 名，前 ${PASS[to]} 名才能晉級${opensAt(w, to) < (w.grace || 0) ? '，這次是更新前的進度，不會淘汰' : i > PASS[to] ? '，快去搶資源，不然會被淘汰' : ''}。${to || i > PASS[0] ? '' : missing(w, p)}`), warn: 1 }); }
  }
  /** 有人只差一面王旗：提醒其他真人，正中央隨時會提前開放。每個人只提醒一次 */
  function omen(w, me, home) {
    if (me.omen) return; me.omen = 1; const list = order(w, 1);
    for (const id in w.p) { const p = w.p[id], i = list.indexOf(w.v[p.v]) + 1; if (p.npc || p.out || p === me || !i) continue; report(w, id, { ...note(w.v[p.v], `${home.name}已經有 ${LORDS.length - 1} 面王旗。再拿一面，正中央會立刻開放，中圈關閉。你的搶奪排第 ${i} 名，前 ${PASS[0]} 名才能晉級${i > PASS[0] ? '，快去搶資源，不然會被淘汰' : ''}。`), warn: 1 }); }
  }
  /** 晉級制以前的存檔：已經過了開放日的，直接搬到對的那一圈，真人不淘汰；更新後兩天內的開放日也不淘汰 */
  function enroll(w) {
    if (w.league != null) { hasten9(w, w.now); if (w.dates !== OPEN.join()) { w.dates = OPEN.join(); w.grace = 0; w.sooner = 1; } return; } // 開放日改過：舊進度重新給 48 小時，照新日子搬圈時不淘汰真人
    const s = stage(w); w.league = 2; w.grace = 0; w.dates = OPEN.join(); while (w.league > s) climb(w, w.now, true); }
  /* ---------- 建立世界 ---------- */
  function freeSpot(w, gap, near, far, on) {
    for (let i = 0; i < 400; i++) {
      let x, y;
      if (near) { const a = rnd(w) * 6.283, d = 1.5 + rnd(w) * (far - 1.5); x = Math.round(near.x + Math.cos(a) * d); y = Math.round(near.y + Math.sin(a) * d); }
      else { x = 1 + Math.floor(rnd(w) * (w.size - 2)); y = 1 + Math.floor(rnd(w) * (w.size - 2)); }
      if (x < 1 || y < 1 || x > w.size - 2 || y > w.size - 2 || terrain(w.seed, x, y) === 'lake' || w.hub && Math.hypot(w.hub.x - x, w.hub.y - y) < 1.5 || on && !on({ x, y })) continue;
      if (Object.values(w.v).every(v => Math.hypot(v.x - x, v.y - y) >= gap)) return { x, y };
    }
    return null;
  }
  /* 狼群：前五天打狼比打村莊划算，第 5 到 10 天漸增到 4 倍，之後換打村莊划算；存貨不變 */
  const packOf = (w, lv, t) => [0, 3, 9, 24, 40, 70][lv] * (1 + 3 * Math.max(0, Math.min(1, ((t - (w.epic || t)) / hours(w, 24) - 5) / 5)));
  const campStock = lv => [0, 60, 110, 200, 330, 560][lv];
  const stock = n => ({ wood: n, stone: n, wool: n, grain: n });
  function addCamp(w, s, lv) { const id = 'c' + w.id++; return w.v[id] = { id, x: s.x, y: s.y, camp: lv, name: `${lv} 級狼穴`, wolf: packOf(w, lv, w.now), at: w.now, r: stock(campStock(lv)) }; }
  /* 鈾礦營地：狼穴的另一種，由守衛看守，資源不多但有鈾。只有搶過來才拿得到鈾 */
  const oreOf = (w, v, t) => Math.min(MINE.top, Math.floor((t - v.dug) / hours(w, MINE.gap)));
  function addMine(w, s) { const v = addCamp(w, s, MINE.lv); v.mine = 1; v.name = '鈾礦營地'; v.wolf = MINE.men; v.dug = w.now - hours(w, MINE.gap * MINE.top); for (const r of RES) v.r[r] = 90; return v; }
  const oreNeed = v => NUKE.ore - fx(v, 'thrift');
  /* 電腦的個性。不顯示給玩家看，只能從信件語氣與行為猜（使用者要求保留神祕感）。act 每次考慮時出兵的機率、nerve 敢打多硬的對手（守備除以自己的攻擊力）、spite 被玩家打之後回來報復的機率、foray 來搶玩家的意願、
     men 與 folk 是兵力與農民上限的倍率、arms 與 farm 是研究時偏好軍事或採集的機率、wit 是資質加成 */
  const MOOD = {
    rash: { act: .9, nerve: 1.25, spite: .95, foray: 2, men: 1, folk: 1, arms: .5, farm: 0, wit: -1, team: 2 }, // 衝動：不估對方實力就出兵，被打馬上報復
    wise: { act: .55, nerve: .65, spite: .4, foray: 1, men: 1, folk: 1.1, arms: .4, farm: .2, wit: 2, team: 1 }, // 聰明：研究快，有把握才出兵，挑最肥的
    sly: { act: .7, nerve: .75, spite: .5, foray: 1, men: 1, folk: 1, arms: .4, farm: 0, wit: 0, team: 1 }, // 奸詐：挑守軍少的，趁玩家部隊出門時來
    farm: { act: .12, nerve: .6, spite: .15, foray: .2, men: .7, folk: 1.3, arms: .1, farm: .6, wit: 0, team: 1 }, // 愛種田：農民多、守軍少、很少出兵
    fight: { act: 1, nerve: .95, spite: .7, foray: 2, men: 1.25, folk: .8, arms: .75, farm: 0, wit: 0, team: 2 }, // 愛打架：守軍多、到處打人
  };
  /** 像發牌一樣輪流發個性，五種數量差不多 */
  const mood = w => { if (!w.deck || !w.deck.length) { w.deck = Object.keys(MOOD); for (let i = 4; i; i--) { const j = Math.floor(rnd(w) * (i + 1)); [w.deck[i], w.deck[j]] = [w.deck[j], w.deck[i]]; } } return w.deck.pop(); };
  /* 電腦村莊的人口跟玩家一樣受時代限制：ROOM 是各時代的人口上限，SHARE 是不同規模住到幾成，ARMY 是其中部隊占的比例，其餘是農民。每村再差幾個百分點 */
  const ROOM = [0, 30, 55, 80, 100, 110, 120], SHARE = [0, .55, .65, .78, .9, .97], ARMY = [0, .25, .5, .62, .7, .74];
  /* 外圈階段（w.league 為 2）被真人玩家打過的電腦與領主會備戰 last 小時。之後的階段不備戰，否則少上線的人打不完整局：多出 men 成的人口改當兵（農民變少，總人口不變），補兵快 pace 倍，並改練剋制對方的兵。兵種價錢與能力跟玩家一樣 */
  const WARY = { last: 48, men: .3, pace: 3 };
  const headsOf = v => Math.round(ROOM[v.age || 1] * SHARE[v.tier] * (.9 + parseInt(v.id.slice(1)) * 7 % 13 / 100)), alert = v => v.wary > v.at, menMax = v => Math.round(headsOf(v) * Math.min(.8, ARMY[v.tier] * MOOD[v.mood].men + (alert(v) ? WARY.men : 0)));
  const lordMen = v => { const top = LORDS[LORDS.length - 1][1], n = LORDS[v.lord - 1][1]; return Math.min(v.lid || 1e9, Math.round((top - (top - n) * Math.pow(.65, v.rise || 0)) * (1 + (MOOD[v.mood].men - 1) / 3))); }; // 領主的守軍人數固定，每次晉級往第 9 位靠近
  const npcName = i => NPC_NAMES[i % NPC_NAMES.length] + (i < NPC_NAMES.length ? '' : Math.floor(i / NPC_NAMES.length) + 1);
  /** 城牆已取消：舊存檔裡蓋好的拆掉，資源全數退回 */
  /** 箭塔上限改成 5 座：多的拆掉，照原本的造價全數退回 */
  function untower(w, v) { const l = v.b.filter(b => b.k === 'tower').sort((a, b) => a.w - b.w).slice(BUILD.tower.max); for (const b of l) { v.r.wood += 6; v.r.stone += 22; ruin(v, b); } if (l.length) w.untowered = l.length; }
  function unwall(w, v) { const n = v.b.filter(b => b.k === 'wall').length; if (!n) return; v.b = v.b.filter(b => b.k !== 'wall'); v.r.wood += n * 2; v.r.stone += n * 5; w.unwalled = n; }
  /** 舊存檔：電腦村莊換成目前的名稱，新村民改成等玩家指派 */
  const SHRINK = 5; // 2026-12 數值縮小的倍率：舊存檔的資源除以 5，戰力另計
  /** 舊數值的存檔換算成現在的數值；只做一次 */
  function shrink(w) {
    if (w.lite) return; w.lite = 1; w.shrunk = 1; const cut = (o, ...k) => { for (const q of k) if (o[q] > 0) o[q] = Math.round(o[q] / SHRINK); };
    for (const id in w.v) {
      const v = w.v[id]; for (const r of RES) v.r[r] /= SHRINK; for (const n of v.n || []) n.a /= SHRINK;
      for (const k in v.intel || {}) { const i = v.intel[k]; cut(i, 'left', 'gain', 'top', 'took', 'room'); i.flat = Math.round(i.flat / 4); }
      if (v.camp || v.npc) continue; const back = k => { [50, 45, 0, 35].forEach((c, i) => { if (k) v.r[RES[i]] += c; }); }; // 閣樓改成王國時代才有，提早研究的退費
      for (const k of ['loft1', 'loft2']) if (v.age < 4 || k === 'loft2') { back(v.tech[k]); delete v.tech[k]; for (const b of v.b) if (b.q) b.q = b.q.filter(q => { if (q.t === k) back(1); return q.t !== k; }); }
      dirty(v);
    }
    for (const m of w.m) if (m.loot) m.loot = m.loot.map(n => Math.floor(n / SHRINK));
    for (const id in w.p) cut(w.p[id].stat, 'loot', 'lost');
    for (const id in w.rep) for (const r of w.rep[id]) { cut(r, 'room'); if (r.loot) r.loot = r.loot.map(n => Math.floor(n / SHRINK)); if (r.see) { r.see.r = r.see.r.map(n => Math.floor(n / SHRINK)); cut(r.see, 'hide'); } }
  }
  /** 地圖正中央的王座之丘與九位領主；正式的位置由 zone 決定 */
  function crown(w) {
    const c = w.size >> 1, taken = (x, y) => Object.values(w.v).some(v => v.x === x && v.y === y), ok = (x, y) => x > 0 && y > 0 && x < w.size - 1 && y < w.size - 1 && terrain(w.seed, x, y) !== 'lake' && !taken(x, y) && !(w.hub && x === w.hub.x && y === w.hub.y);
    const near = (x, y) => { let b = null, d = 1e9; for (let j = 0; j < w.size; j++) for (let i = 0; i < w.size; i++) if (ok(i, j) && Math.hypot(i - x, j - y) < d) { d = Math.hypot(i - x, j - y); b = { x: i, y: j }; } return b; };
    w.hub = near(c, c);
    LORDS.forEach((_, i) => {
      const a = i * 2.4 + w.seed % 6, r = w.size * (.42 - .035 * i), s = near(Math.round(c + Math.cos(a) * r), Math.round(c + Math.sin(a) * r)); addLord(w, i, s);
    });
  }
  function addLord(w, i, s) {
    const name = LORDS[i][0], id = 'v' + w.id++, pid = 'L' + (i + 1);
    const v = w.v[id] = { id, x: s.x, y: s.y, owner: pid, name, npc: 1, tier: 5, lord: i + 1, at: w.now, r: stock(0), u: {}, grow: 0, mood: mood(w), folk: 0 }; for (const k of RES) v.r[k] = cap(v) * .6; recruit(v, lordMen(v)); v.folk = folkMax(v);
    w.p[pid] = { id: pid, name, npc: true, v: id, prot: 0, next: w.now + hours(w, 4), stat: newStat() };
  }
  /** 半年長局之前的存檔：放慢節奏、加入領主與王座，並給一天保護緩衝 */
  function epic(w) {
    if (w.epic) return; w.epic = w.now; if (w.speed === 1) { w.speed = PACE; w.swift = 1; w.fast = FAST; } w.slowed = 1; crown(w);
    for (const id in w.p) { const p = w.p[id]; if (p.npc) p.next = w.now + hours(w, .2 + rnd(w) * .5); else { p.flags = {}; p.born = w.now; p.host = w.now + hours(w, HOST.gap); p.hit = 0; p.prot = Math.max(p.prot, w.now + hours(w, 24)); dirty(w.v[p.v]); } }
  }
  /** 半年節奏的存檔換成 30 天節奏：所有計時以現在為準等比例縮短，進度百分比不變；守王座的三天不縮 */
  function swift(w) {
    if (w.swift) return; w.swift = 1; if (Math.abs(w.speed - 1 / 15) > 1e-9) return;
    const k = PACE / w.speed, z = t => t ? w.now + (t - w.now) / k : t; w.speed = PACE; w.fast = FAST; w.hurried = 1; w.epic = z(w.epic); w.born = z(w.born); w.prot = 24 * HOUR * 1000 / PACE;
    for (const id in w.p) {
      const p = w.p[id]; for (const f of ['prot', 'next', 'host', 'foray', 'hit', 'born', 'wait', 'won']) if (p[f]) p[f] = z(p[f]);
      if (p.trek) { p.trek.s = z(p.trek.s); p.trek.end = z(p.trek.end); }
    }
    for (const id in w.v) {
      const v = w.v[id]; v.at = z(v.at); for (const g of v.g || []) g.t = z(g.t);
      for (const b of v.b || []) for (const q of b.q || []) { q.s = z(q.s); q.ms /= k; }
      for (const i of Object.values(v.intel || {})) { i.t = z(i.t); if (i.gain != null) i.gain *= k; }
      if (!v.camp && !v.npc) dirty(v);
    }
    for (const m of w.m) if (!m.wave) { m.s = z(m.s); m.end = z(m.end); }
  }
  /** 加速以前的存檔：所有時刻以現在為準拉近，進度百分比不變。時刻都是毫秒時間戳，跟其他數字差很多，整個世界走一遍就能換；戰報、信件、消息留著真實的發生時間 */
  function brisk(w) {
    const k = FAST / (w.fast || 1); if (k === 1) return; w.fast = FAST; if (Math.abs(w.speed * k - PACE) > 1e-9) return;
    const z = n => typeof n === 'number' && Math.abs(n - w.now) < 4e10 && n > 1e11 ? w.now + (n - w.now) / k : n;
    const walk = o => { for (const f in o) if (f === 'ms') o[f] /= k; else if (o[f] && typeof o[f] === 'object') walk(o[f]); else o[f] = z(o[f]); };
    for (const f in w) if (!['rep', 'mail', 'news', 'now'].includes(f)) { if (w[f] && typeof w[f] === 'object') walk(w[f]); else w[f] = z(w[f]); }
    for (const v of Object.values(w.v)) for (const i of Object.values(v.intel || {})) if (i.gain != null) i.gain *= k;
    w.speed = PACE; w.prot /= k; w.grace = 0; w.brisk = 1; for (const v of Object.values(w.v)) if (v.b) dirty(v);
  }
  const RIVALS = 56, RANKS = [1, 2, 1, 3, 2, 1, 4, 2, 3, 5]; // 單機地圖的電腦村莊數（不含領主）與規模分布
  /** 舊的單機存檔補足電腦村莊；多人世界的數量由伺服器設定，不在這裡動 */
  function crowd(w) {
    if (w.rivals === 3) return; const had = Object.values(w.v).filter(v => v.npc && !v.lord).length, more = w.rivals === 2 ? 10 : w.rivals ? 20 : RIVALS - had; w.rivals = 3; if (!w.p.me) return;
    for (let i = 0; i < more; i++) { const tier = RANKS[(had + i) % 10], on = q => ringOf(w, q) === (tier > 2 ? 1 : 2), v = addNpc(w, w.nn++, tier, w.zoned === 2 ? freeSpot(w, 2.3, null, 0, on) || freeSpot(w, 1.4, null, 0, on) || freeSpot(w, 1, null, 0, on) || freeSpot(w, 1, null, 0, q => ringOf(w, q) > 0) : null); if (v) { delete v.tech; w.joined = (w.joined || 0) + 1; } } // 沒有 tech 的會由 school 從開局補算研究
  }
  /** 32 格的舊城鎮擴大成 48 格：建築與資源整體移到中央，外圈補上樹石羊群 */
  function widen(w) {
    for (const id in w.v) {
      const v = w.v[id]; if (v.camp || v.npc || v.wide) continue; v.wide = 1; w.widened = 1;
      for (const l of [v.b, v.n, v.g]) for (const o of l) { o.x += OFF; o.y += OFF; }
      genTown(v, true); dirty(v);
    }
  }
  /** 玩家研究時間減半前的存檔：進行中的研究，剩下的時間也減半 */
  /** 前兩個時代的研究再調快時，舊存檔進行中的一起縮短。w.early 是已套用的倍數 */
  function hurry(w) { const was = w.early || 1; if (was >= EARLY) return; w.early = EARLY; for (const v of Object.values(w.v)) if (!v.npc && v.b) for (const { q } of running(v)) { const rest = q.s + q.ms - w.now; if (TECH[q.t]?.age < 3 && rest > 0) q.ms -= rest * (1 - was / EARLY); } }
  /** 研究時間調快時，舊存檔進行中的研究把剩餘時間一起縮短。w.quick 是存檔已套用的倍數（1 是早期寫法，代表 2 倍） */
  function hasten(w) { const was = w.quick === 1 ? 2 : w.quick || 1; if (was >= QUICK) return; w.quick = QUICK; for (const v of Object.values(w.v)) if (!v.npc && v.b) for (const { q } of running(v)) { const rest = q.s + q.ms - w.now; if (rest > 0) q.ms -= rest * (1 - was / QUICK); } }
  /** 升級時代調快時，舊存檔進行中的升級把剩餘時間一起縮短 */
  function uplift(w) { const was = w.rise || 1; if (was >= RISE) return; w.rise = RISE; for (const v of Object.values(w.v)) if (!v.npc && v.b) for (const b of v.b) for (const q of b.q || []) if (q.t === 'age') { const rest = q.s + q.ms - w.now; if (rest > 0) q.ms -= rest * (1 - was / RISE); } }
  /** 核武時代以前的存檔：中圈加入鈾礦營地，原本最強的電腦可以走到核武時代，再挑幾村能到現代 */
  function atomic(w) {
    if (w.atomic) return; w.atomic = 1; w.nuked = 1; const ring = q => ringOf(w, q) === 1; for (let i = 0; i < MINE.n; i++) { const s = freeSpot(w, 1.4, null, 0, ring) || freeSpot(w, 1, null, 0, ring); if (s) addMine(w, s); }
    const all = Object.values(w.v).filter(v => v.npc && !v.lord && v.top), raise = (v, n) => { v.top = n; v.zeal = PACES[n][0] + rnd(w) * PACES[n][1]; }, most = Math.max(1, Math.round(all.length * TALENT[0][1]));
    if (all.some(v => v.top === 6)) return; // 剛由 school 補上資質的，已經照新的分級
    const best = all.filter(v => v.top === 5); best.slice(0, most).forEach(v => raise(v, 6)); all.filter(v => v.top === 4).sort((a, b) => known(b) - known(a)).slice(0, Math.round(all.length * (TALENT[1][1] - TALENT[0][1]))).forEach(v => raise(v, 5));
  }
  /** 帶「鴉」的舊名字讓給維京人：同盟、領主、世界消息、戰報、信件一次換好（一般電腦村莊的名字每次讀檔都會照名單重設）。玩家自己取的名字與自己寫的信不動 */
  const CROW = { 渡鴉旗: '巨熊盟', 鴉巢堡伯爵: '荒塔堡伯爵', 渡鴉堡: '雪嶺堡', 烏鴉渡: '老船渡' };
  function uncrow(w) {
    if (w.uncrow) return; w.uncrow = 1; const mine = Object.values(w.p).filter(p => !p.npc).flatMap(p => [p.name, (w.v[p.v] || {}).name]).filter(Boolean), keys = Object.keys(CROW).filter(k => !mine.some(n => n.includes(k)));
    const fix = s => keys.reduce((x, k) => x.split(k).join(CROW[k]), s), deep = o => { if (typeof o === 'string') return fix(o); if (!o || typeof o !== 'object' || o.me === 1) return o; if (Array.isArray(o)) { o.forEach((q, i) => { o[i] = deep(q); }); return o; } for (const k of Object.keys(o)) { const q = deep(o[k]), n = fix(k); if (n !== k) delete o[k]; o[n] = q; } return o; };
    for (const c of Object.values(w.clans || {})) c.name = CROW[c.name] || c.name; for (const v of Object.values(w.v)) if (v.lord) v.name = w.p[v.owner].name = CROW[v.name] || v.name;
    for (const k of ['news', 'rep', 'mail', 'due']) deep(w[k]);
  }
  function rename(w) { uncrow(w); for (const v of Object.values(w.v)) if (v.tech && !v.tech.dog4 && (v.tech.dog5 || (v.tq || []).includes('dog5') || (v.b || []).some(b => (b.q || []).some(q => q.t === 'dog5')))) v.tech.dog4 = 1; // 獵犬多了一階，先前跳過的補上
    for (const m of w.m) if (m.kind === 'assault' && !m.wave) m.kind = 'raid'; // 強攻已取消，舊存檔還在路上的改成掠奪
    shrink(w); epic(w); swift(w); brisk(w); hasten(w); hurry(w); uplift(w); crowd(w); widen(w); if (w.p.L1 && !w.p.L9) { addLord(w, 8, { x: 0, y: 0 }); w.ninth = 1; } for (const v of Object.values(w.v)) if (v.npc && v.mood) fit(w, v); for (const id in w.p) { const p = w.p[id]; if (p.npc) { if (!w.v[p.v].lord) p.name = w.v[p.v].name = npcName(+id.slice(1)); } else { const v = w.v[p.v]; if (!v.auto) { v.auto = 1; v.rally = ''; } delete v.list; if (v.tq && v.tq.length) follow(w, v); if (!v.lanes) { v.lanes = 1; for (const b of v.b) for (const q of heads(b)) if (q !== b.q[0]) q.s = v.at; } unwall(w, v); untower(w, v); if (!p.paid) { p.paid = p.quest > 11 ? 3 : p.quest > 8 ? 2 : 1; w.gifted = ageGift(w, v); } if (!p.learn) { p.learn = 1; p.quest = [0, 1, 2, 8, 20, 22, 23, 24][p.quest] ?? 25; } if (p.learn < 2) { p.learn = 2; p.quest = MOVED[p.quest] ?? QUESTS.length; } } } for (const id in w.p) if (w.p[id].won && !Object.values(w.v).some(v => v.liege)) homage(w, w.p[id], w.now); for (const v of Object.values(w.v)) if (v.lord) w.p[v.owner].prot = 0; school(w); rezone(w); atomic(w); enroll(w); for (const v of Object.values(w.v)) if (v.npc && v.mood) fit(w, v); return w; }
  function addNpc(w, i, tier, spot) {
    const s = spot || freeSpot(w, 1.5); if (!s) return null;
    const id = 'v' + w.id++, pid = 'n' + i, name = npcName(i);
    const v = w.v[id] = { id, x: s.x, y: s.y, owner: pid, name, npc: 1, tier, at: w.now, r: stock(0), u: {}, grow: 0, mood: mood(w), folk: 0, age: 1, tech: {}, lab: [], seen: w.now };
    for (const r of RES) v.r[r] = chest(v) * (.35 + rnd(w) * .5);
    v.folk = Math.ceil(folkMax(v) * .6); fill(v, menMax(v) * (.6 + rnd(w) * .4));
    w.p[pid] = { id: pid, name, npc: true, v: id, prot: 0, next: w.now + (2 + rnd(w) * 5) * 60000 / w.speed, stat: newStat() };
    return v;
  }
  /** 補兵；paid 為真時照兵種價錢從村裡的資源扣，付不出來就先等 */
  /** 補到部隊人口 most 為止 */
  const popIn = u => Object.keys(u).reduce((n, k) => n + (UNIT[k] ? u[k] * UNIT[k].up : 0), 0), fill = (v, most) => { for (let i = 0; i < 200 && popIn(v.u) + 1 <= most; i++) recruit(v, 1); };
  function recruit(v, n, paid) { for (; n >= 1; n--) { const l = alert(v) ? v.anti > .5 ? ['spear', 'spear', 'sword'] : v.age > 1 ? ['archer', 'archer', 'sword'] : ['sword'] : ['spear', 'sword', 'sword', 'archer', 'sword', 'ram'].slice(0, v.tier > 2 ? 6 : 4), u = l[(count(v.u) + v.tier) % l.length]; if (paid) { if (!canPay(v, costOf(v, u))) return Math.min(n, 1); pay(v, costOf(v, u), -1); } v.u[u] = (v.u[u] || 0) + 1; } return n; }
  const newStat = () => ({ trained: 0, raids: 0, camps: 0, scouts: 0, loot: 0, lost: 0, off: 0, def: 0 });
  function create(o) {
    const w = { ver: 2, young: o.young, league: 2, stage: 2, dates: OPEN.join(), lite: 1, swift: 1, fast: FAST, quick: QUICK, early: EARLY, rise: RISE, atomic: 1, epic: o.now, seed: o.seed | 0, rng: o.seed | 0, now: o.now, born: o.now, speed: o.speed || 1, size: o.size || SIZE, prot: o.prot == null ? 24 * HOUR * 1000 / (o.speed || 1) : o.prot, id: 1, nn: 0, v: {}, p: {}, m: [], rep: {} };
    const n = o.npcs == null ? RIVALS : o.npcs, camps = o.camps == null ? 10 : o.camps;
    if (o.lords !== 0) crown(w);
    w.rivals = 3; for (let i = 0; i < n; i++) addNpc(w, w.nn++, RANKS[i % 10]);
    for (let i = 0; i < camps; i++) { const s = freeSpot(w, 1.4); if (s) addCamp(w, s, 1 + Math.floor(rnd(w) * 5)); }
    if (camps) for (let i = 0; i < Math.max(MINE.n, Math.round(camps * .4)); i++) { const s = freeSpot(w, 1.4); if (s) addMine(w, s); }
    talent(w); zone(w); w.stage = 2; return w;
  }
  /** 真人玩家加入，並保證附近有幾隻好搶的肥羊 */
  function join(w, pid, name, race) {
    if (has(w.p, pid)) return w.p[pid];
    const rim = q => ringOf(w, q) === stage(w), s = freeSpot(w, 2.3, null, 0, rim) || freeSpot(w, 1.4, null, 0, rim); if (!s) return null;
    const id = 'v' + w.id++;
    const v = w.v[id] = { id, x: s.x, y: s.y, owner: pid, name, at: w.now, ts: Math.floor(rnd(w) * 1e6), id2: 1, age: 1, tech: {}, r: { wood: 80, stone: 40, wool: 40, grain: 100 }, n: [], g: [], b: [], p: [], u: {}, wide: 1, intel: {}, rally: '', auto: 1, lanes: 1, ...(has(RACES, race) ? { race } : {}) };
    genTown(v); v.b.push({ i: 'b' + v.id2++, k: 'center', x: MID - 1.5 | 0, y: MID - 1.5 | 0, w: 0, q: [] });
    for (let i = 0; i < 4; i++) { const t = i < 2 ? findWork(v, 'grain') : null; v.p.push({ i: v.id2++, j: t ? t.i : '', was: '', res: t ? 'grain' : '', ...(t ? {} : { n: 1 }) }); }
    w.p[pid] = { id: pid, name, npc: false, v: id, prot: w.now + w.prot, quest: 0, guide: 1, learn: 2, paid: 1, hit: 0, flags: {}, born: w.now, host: w.now + hours(w, HOST.gap), stat: newStat() }; w.rep[pid] = [];
    const near = Object.values(w.v).filter(o => o.npc && o.tier === 1 && dist(o, v) <= 4.2).length;
    for (let i = near; i < 3; i++) { const q = freeSpot(w, 1, v, 4, rim); if (q) addNpc(w, w.nn++, 1, q); }
    talent(w);
    return w.p[pid];
  }
  const cleanName = s => String(s == null ? '' : s).replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 12);
  /** 第 1 版單機存檔 → 新世界：保留村名、資源、部隊、戰功，建築自動排進新城鎮 */
  function migrate(old, now) {
    const w = create({ seed: old.seed + 1, now, speed: PACE }), op = old.p.me, ov = old.v[op.v]; join(w, 'me', op.name);
    const v = w.v[w.p.me.v], add = k => { const s = findSpot(v, k, MID, MID, 1); if (s) v.b.push({ i: 'b' + v.id2++, k, x: s.x, y: s.y, w: 0, q: [] }); };
    v.age = ov.b.main >= 7 ? 3 : ov.b.main >= 3 ? 2 : 1; w.p.me.paid = v.age;
    const vill = clamp(4 + Math.floor(total(ov.f) / 3), 4, 24);
    for (let i = 0; i < Math.ceil((vill - 3) / 5); i++) add('house');
    for (const k of ['barracks', 'pen', 'workshop', 'smith', 'market', 'cellar']) if (ov.b[k] > 0) add(k);
    for (let i = 0; i < Math.min(4, Math.ceil(ov.b.store / 2)); i++) add('store');
    while (v.p.length < vill) { const t = findWork(v, RES[v.p.length % 4]); v.p.push({ i: v.id2++, j: t ? t.i : '', was: '', res: '' }); }
    for (const u of UIDS) { let n = ov.u[u] || 0; for (const m of old.m) if (m.from === ov.id) n += m.u[u] || 0; if (n) v.u[u] = n; }
    for (const r of RES) v.r[r] = clamp(ov.r[r] / SHRINK, 30, cap(v));
    for (const k of ['trained', 'loot', 'off', 'def', 'camps', 'scouts']) w.p.me.stat[k] = Math.round((op.stat[k] || 0) / (k === 'loot' ? SHRINK : 1));
    return w;
  }

  /* ---------- 世界時間推進 ---------- */
  /* 電腦村莊與領主的農民：上限看規模，用糧草培育（費用跟玩家一樣），缺什麼就多派人採什麼，越見底的越先補（倉庫大了，光看離滿倉多遠會餓肚子），滿倉就停；部隊也要吃糧 */
  const RAISE = 30, NEAR = 3; // RAISE：每幾分鐘養大一名；NEAR：平均離交貨點幾格
  const folkMax = v => v.lord ? Math.max(20, Math.min(38, ROOM[6] - popIn(v.u))) : headsOf(v) - menMax(v);
  const crop = v => v.folk * RES.reduce((n, r) => n + gather(v, r, NEAR, v.folk) * (r === 'wool' ? 1 + MILK : 1), 0) / 4;
  function farm(w, v, dt) {
    const top = cap(v), most = folkMax(v); v.folk = Math.min(v.folk, most);
    v.r.grain = Math.max(0, v.r.grain - eaters(w, v) * UPKEEP * dt); const lack = RES.map(r => Math.max(0, top - v.r[r])), want = v.lord ? lack.map(n => n * n) : lack.map((n, i) => (n / (v.r[RES[i]] + chest(v) * .3)) ** 2), all = total(want), got = crop(v) * dt * glowing(v, v.at - 1);
    if (all > 0) RES.forEach((r, i) => { v.r[r] += Math.min(lack[i], got * want[i] / all * bonus(r)); });
    v.kid = Math.min(most - v.folk, (v.kid || 0) + dt / w.speed / RAISE); while (v.kid >= 1 && canPay(v, VILLAGER.cost)) { pay(v, VILLAGER.cost, -1); v.folk++; v.kid--; }
  }
  /** 超過時代人口上限的部隊解散，農民也不超過（舊存檔或升降規模時） */
  /** 第 9 位領主滿編時的守備，乘 .97 當其他電腦的上限；每 6 小時重算，跟著領主的研究走 */
  function peak(w) { if (w.peak && w.now < w.peak.t) return w.peak.n; const l = Object.values(w.v).find(v => v.lord === LORDS.length); if (!l) return 0; const o = { ...l, u: {} }; recruit(o, lordMen(l)); w.peak = { t: w.now + hours(w, 6), n: defence(o, power({ sword: 10, ram: 5 }, null)) * .97 }; return w.peak.n; }
  function fit(w, v) {
    if (!v.lord) for (let n = soldiers(w, v) - Math.floor(menMax(v) * perk(v, 'over')); n > 0 && count(v.u);) { const u = UIDS.filter(u => v.u[u]).sort((a, b) => v.u[b] - v.u[a])[0]; if (UNIT[u].up > n + 1) break; v.u[u]--; n -= UNIT[u].up; }
    // 再強的電腦也不能超過第 9 位領主，只能接近
    const lim = v.lord === LORDS.length || !v.tier && !v.lord ? 0 : peak(w); if (lim && count(v.u)) { const a = power({ sword: 10, ram: 5 }, null); let cut = 0; dirty(v); if (v.brim && defence(v, a) < lim * .97) delete v.brim; while (count(v.u) > 1 && defence(v, a) > lim) { const u = UIDS.filter(u => v.u[u]).sort((a, b) => v.u[b] - v.u[a])[0]; v.u[u]--; cut = 1; } if (cut) { if (v.lord) v.lid = count(v.u); else v.brim = soldiers(w, v); dirty(v); } }
    v.folk = Math.min(v.folk, folkMax(v));
  }
  /** 領主的恢復能力：從零補滿守軍、資源、主堡各要幾小時，不花資源，讓玩家一直有得打 */
  const REVIVE = { men: 3, loot: 4, hp: 6, rest: 12 }; // rest：主堡被打掉耐久後，隔這麼久沒人再打才開始修，讓人能分幾次打到歸零
  function revive(w, v, ms) {
    const h = ms / hours(w, 1), top = cap(v), most = lordMen(v), room = most - count(v.u); for (const r of RES) v.r[r] = Math.min(top, v.r[r] + top * h / REVIVE.loot);
    v.grow = room > 0 ? recruit(v, Math.min(room, (v.grow || 0) + most * h / REVIVE.men)) : 0;
    if (v.sore && v.at < v.sore + hours(w, REVIVE.rest)) return;
    if (hpOf(v) < KEEP) { v.sew = (v.sew || 0) + KEEP * h / REVIVE.hp; const n = Math.floor(v.sew); v.sew -= n; v.hp = Math.min(KEEP, hpOf(v) + n); } else v.sew = 0;
  }
  function settle(w, v, t) {
    if (!v.camp && !v.npc) return advance(w, v, t);
    const ms = t - v.at, dt = ms / 60000 * w.speed; if (dt <= 0) return; v.at = t;
    if (v.mine) { for (const r of RES) v.r[r] = Math.min(90, v.r[r] + 7.5 * dt); v.wolf = Math.min(MINE.men, v.wolf + MINE.men * dt / 40); return; }
    if (v.camp) { const top = campStock(v.camp); for (const r of RES) v.r[r] = Math.min(top, v.r[r] + top / 12 * dt); const pack = packOf(w, v.camp, t); v.wolf = Math.min(pack, v.wolf + pack * dt / 12); return; }
    farm(w, v, dt); fit(w, v); if (v.lord) return revive(w, v, ms); const room = Math.min(menMax(v), v.brim || 1e9) - soldiers(w, v);
    if (room <= 0) { v.grow = 0; return; } const had = count(v.u); v.grow = recruit(v, Math.min(room, v.grow + dt * v.tier * .25 * (alert(v) ? WARY.pace : 1)), 1); if (count(v.u) > had) fit(w, v); // 補完兵再檢查一次，才不會超過第 9 位領主
  }
  /** 分段補算離線期間：最多算 ms 毫秒就先回來，讓畫面能更新；全部算完回傳 true。結果跟一直開著遊戲一樣 */
  function chase(w, to, ms) {
    if (w.grace === 0) w.grace = Math.max(w.now, to) + hours(w, 48); const stop = Date.now() + ms; // 緩衝要從現在算起，不是從離線那一刻
    do tick(w, w.over ? to : Math.min(to, w.now + hours(w, .5))); while (w.now < to && Date.now() < stop); return w.now >= to;
  }
  function tick(w, now) {
    if (w.grace === 0) w.grace = Math.max(w.now, now) + hours(w, 48); // 從更新後第一次打開算起，離線再久也不會一打開就淘汰
    if (w.over) { w.now = Math.max(w.now, now); return; }
    for (let guard = 0; guard < 1000000; guard++) {
      let t = now, ev = null;
      for (const m of w.m) if (m.end <= t) { t = m.end; ev = { m }; }
      for (const id in w.p) { const p = w.p[id], n = p.out ? Infinity : p.npc ? p.next : p.trek ? p.trek.end : Math.min(p.hold ? p.hold.next : p.host || Infinity, p.won ? Infinity : p.foray || (p.foray = w.now + hours(w, FORAY.gap))); if (n <= t) { t = n; ev = { p }; } }
      for (const id in w.p) { const p = w.p[id]; if (p.muster && !p.out && !coming(w, p).length && w.now <= t) { t = w.now; ev = { g: p }; } }
      for (const n of w.nk || []) if (n.end <= t) { t = n.end; ev = { n }; }
      if (w.social == null) w.social = Math.max(w.now, (w.epic || w.now) + hours(w, CLAN.first)); if (w.social <= t) { t = w.social; ev = { s: 1 }; }
      if (w.league && opensAt(w, w.league - 1) <= t) { t = opensAt(w, w.league - 1); ev = { c: 1 }; } // 同時發生時先晉級
      if (!ev) break;
      w.now = Math.max(w.now, t);
      if (ev.c) { climb(w, t, t < (w.grace || 0)); if (w.over) break; } else if (ev.g) depart(w, ev.g, t); else if (ev.s) society(w, t); else if (ev.n) burst(w, ev.n, t); else if (ev.m) arrive(w, ev.m, t); else if (ev.p.npc) think(w, ev.p, t); else reign(w, ev.p, t);
    }
    w.now = Math.max(w.now, now); post(w);
  }

  /* ---------- 信件：內容會改變電腦對玩家的態度，態度影響要不要出兵；不影響戰力 ---------- */
  const LETTERS = 40, GAB = { gap: 6, more: 6 }, FUSS = { odds: .25, gap: 12, heavy: 4, same: 24 }; // 來信以真實時間計，遊戲變快也不會變吵。 // FUSS：打完仗才寄的信，平常只有四分之一機率，全部村莊合計隔 gap 小時才一封；情節嚴重隔 heavy 小時；同一村隔 same 小時。 // 每個對象最多留幾封；電腦隔幾小時主動找玩家聊一次
  const box = (w, pid, vid) => { const m = w.mail ||= {}, b = m[pid] ||= {}; return b[vid] ||= []; };
  function letter(w, pid, vid, x, me, t, pl) { const l = box(w, pid, vid); l.push({ id: w.id++, t, x, ...(me ? { me: 1 } : { fresh: true }), ...(pl ? { pl } : {}) }); if (l.length > LETTERS) l.splice(0, l.length - LETTERS); }
  /** 電腦 v 準備寄一封 kind 類的信給玩家 p，wait 毫秒後送達 */
  const pen = (w, v, p, kind, t, wait, k, more) => (w.due ||= []).push({ t: t + wait, to: p.id, from: v.id, kind, k, more: { c: (clanOf(w, v) || {}).name, ...more } });
  /** 打完仗的反應：同一村不會連續洗版；短時間被打三次以上或被打飛算情節嚴重 */
  function react(w, v, p, kind, t, k, more) {
    const heavy = Talk.HEAVY.includes(kind) || kind === 'broke', said = v.said ||= {}; if (t - (said[p.id] || -1e15) < FUSS.same * 36e5 || t - (p.fuss || -1e15) < (heavy ? FUSS.heavy : FUSS.gap) * 36e5 || !heavy && rnd(w) > FUSS.odds) return; p.fuss = t;
    said[p.id] = t; pen(w, v, p, kind, t, (1 + rnd(w) * 6) * 60000, k, more);
  }
  function grief(w, v, p, t, flew, took) { const lie = wrong(w, v, p, t, flew, took); nudge(w, v, p, t, -1.2); if (v.calm) delete v.calm[p.id]; v.hurt = (v.hurt || []).filter(q => t - q < hours(w, 48)).concat(t).slice(-5); react(w, v, p, lie ? 'broke' : flew || v.hurt.length > 2 ? 'hurt2' : 'hurt1', t, took, lie ? { d: lie } : null); }
  /* 態度：正的是友好、負的是記恨，一天減半。介面不顯示，玩家從回信與行為判斷 */
  const COOL = 24, STUBBORN = .25; // 約四分之一的電腦（含領主）很固執，信件對他們沒用
  const stubborn = (w, v) => hash(w.seed, +v.id.slice(1), 77) < STUBBORN;
  const mind = (w, v, p, t) => { const m = v.mind && v.mind[p.id]; return m ? m.n * Math.pow(.5, (t - m.t) / hours(w, COOL)) : 0; };
  /* 長期記憶 v.memo[玩家]：交情 b 十天才減半，另外記住搶過幾次（raid、took、last）、幫過忙（help、who）、答應不打（vow、kept）、食言（broke）。介面不顯示，只從信件內容與行為看得出來 */
  const BOND = 10, VOW = { keep: 3, last: 5 }; // 答應不打：滿 keep 天沒犯就算守信；last 天內動手算食言
  const past = (v, p) => (v.memo ||= {})[p.id] ||= { b: 0, t: 0, raid: 0, took: 0 };
  const bond = (w, v, p, t) => { const m = v.memo && v.memo[p.id]; return m ? m.b * Math.pow(.5, (t - m.t) / hours(w, 24 * BOND)) : 0; };
  const tie = (w, v, p, t, d) => { const m = past(v, p); m.b = clamp(bond(w, v, p, t) + d, -2, 2); m.t = t; return m; };
  /** 現在的態度：短期情緒加上長期交情 */
  const feel = (w, v, p, t) => clamp(mind(w, v, p, t) + bond(w, v, p, t), -3, 3);
  const since = (w, t, a) => { const h = (t - a) / 36e5; return h < 20 ? '今天' : h < 44 ? '昨天' : `${Math.round(h / 24)} 天前`; };
  /** 被玩家搶了：記進長期記憶；如果玩家答應過不打，回傳那是多久以前的事 */
  function wrong(w, v, p, t, flew, took) {
    const m = tie(w, v, p, t, flew ? -.8 : -.35), lie = m.vow && t - m.vow < hours(w, 24 * VOW.last) ? since(w, t, m.vow) : ''; m.raid++; m.took += took || 0; m.last = t; m.vow = 0; m.kept = 0;
    if (lie) { m.broke = t; tie(w, v, p, t, -.8); } return lie;
  }
  /** 閒聊時想起往事，回傳 [台詞種類, 代入的字]；沒有就聊平常的 */
  function recall(w, v, p, t) {
    const m = v.memo && v.memo[p.id], day = hours(w, 24), all = []; if (!m || rnd(w) < .4) return ['idle'];
    if (m.help && t - m.help < day * 12) all.push(['memHelp', { k: m.who, c: m.club }]); if (m.kept && t - m.kept < day * 4) all.push(['memVow']);
    if (m.raid && t - m.last < day * 12 && t - m.last > day / 2) all.push(['memRaid', { d: since(w, t, m.last), m: m.raid, k: m.took || '' }]);
    const x = all[Math.floor(rnd(w) * all.length)]; if (x && x[0] === 'memVow') m.kept = 0; return x || ['idle'];
  }
  const nudge = (w, v, p, t, d) => { (v.mind ||= {})[p.id] = { n: clamp(mind(w, v, p, t) + d, -3, 3), t }; };
  // 各種信對各種個性的效果；threat 是 [對方兵力明顯比較多時, 其他時候]。奸詐的嘴上答應，心裡反而更想下手
  const MOVES = {
    beg: { rash: .8, wise: .8, sly: -.6, farm: 1.5, fight: -.4 }, nice: { rash: 1, wise: .7, sly: .4, farm: 1.2, fight: .8 }, insult: { rash: -2, wise: -.8, sly: -1.2, farm: -.7, fight: -1.3 },
    threat: { rash: [-1.6, -1.6], wise: [.8, -.6], sly: [.7, -.8], farm: [1, -.5], fight: [-1, -1.3] }, ask: {}, chat: {},
  };
  /** 電腦 v 讀了玩家 p 的信：改變態度，回傳要用哪一類台詞回覆。自己寫的比現成句子有用，短時間寫越多越沒感覺，重複的內容無效 */
  function sway(w, v, p, x, t) {
    const kind = Talk.read(x), old = (v.mind && v.mind[p.id] && v.mind[p.id].got || []).filter(g => t - g.t < hours(w, 12)), was = feel(w, v, p, t); let d = MOVES[kind][v.mood] || 0;
    if (Array.isArray(d)) d = d[soldiers(w, w.v[p.v]) > soldiers(w, v) * 1.2 ? 0 : 1];
    const m = v.memo && v.memo[p.id], lied = m && m.broke && t - m.broke < hours(w, 240); if (vassal(v, p)) return 'oath'; if (Talk.vow(x)) past(v, p).vow ||= t; // 答應過的時間不會因為再寫一次就重算
    if (lied && ['nice', 'beg'].includes(kind)) return 'distrust'; if (Talk.ally(x) && clanOf(w, v) && !kin(w, v, w.v[p.v])) return courted(w, v, p, t);
    if (stubborn(w, v)) return d && rnd(w) < .7 ? 'firm' : kind;
    d *= old.some(g => g.x === x) ? 0 : (Talk.canned(x) ? .6 : x.length > 14 ? 1.3 : 1) / (1 + old.length / 2);
    nudge(w, v, p, t, d); v.mind[p.id].got = old.concat({ t, x }).slice(-6); const now = feel(w, v, p, t);
    if (d < 0 && now <= -1) { if (v.calm) delete v.calm[p.id]; if (['rash', 'fight'].includes(v.mood) && !v.lord && v.tier > 1 && rnd(w) < .4) w.p[v.owner].grudge = p.id; if (v.mood !== 'sly' || kind !== 'beg') return 'mad'; }
    if (v.mood === 'sly' && kind === 'beg' && rnd(w) < .6) return 'soft';
    if (d > 0 && now >= 1) { const m = w.m.find(m => m.from === v.id && m.to === p.v && !m.back && !m.host && !m.wave && !m.asked); if (m) { m.asked = 1; if (rnd(w) < .4) { const me = w.v[p.v], k = (t - m.s) / (m.end - m.s); turnBack(w, m, t, { x: v.x + (me.x - v.x) * k, y: v.y + (me.y - v.y) * k }); return 'spare'; } } if (was < 1 || rnd(w) < .5) return 'soft'; }
    return kind;
  }
  const truce = (v, p, t) => !!(v.calm && v.calm[p.id] > t);
  /** 態度友好的電腦臨時決定不打，之後 18 小時也不來；領主比較不講情面 */
  const relent = (w, v, p, t) => { if (truce(v, p, t)) return true; const n = feel(w, v, p, t); if (n < .8 || rnd(w) > Math.min(v.lord ? .4 : .9, n * (v.lord ? .2 : .4))) return false; (v.calm ||= {})[p.id] = t + hours(w, 18); pen(w, v, p, 'spare', t, 6e4); return true; };
  /** 誰想來打這名玩家；盟友不算 */
  const itch = (w, o, p, t) => MOOD[o.mood].foray * Math.exp(-.6 * feel(w, o, p, t)); // 想來打這名玩家的程度
  function post(w) {
    herald(w);
    for (const id in w.p) {
      const p = w.p[id]; if (p.npc) continue; if (!p.gab) p.gab = w.now + hours(w, .5);
      while (p.gab <= w.now) { const me = w.v[p.v], all = Object.values(w.v).filter(v => v.npc && !shut(w, v)).sort((a, b) => dist(a, me) - dist(b, me)).slice(0, 15), lords = all.filter(v => v.lord), v = rnd(w) < .25 && lords.length ? lords[Math.floor(rnd(w) * lords.length)] : all[Math.floor(rnd(w) * all.length)]; if (v) { const [k, a] = vassal(v, p) ? ['oath'] : recall(w, v, p, p.gab); pen(w, v, p, k, p.gab, 0, a && a.k, a); } p.gab += (GAB.gap + rnd(w) * GAB.more) * 36e5; }
    }
    if (!w.due || !w.due.length) return; const come = w.due.filter(d => d.t <= w.now).sort((a, b) => a.t - b.t); if (!come.length) return; w.due = w.due.filter(d => d.t > w.now);
    for (const d of come) {
      const p = w.p[d.to], v = w.v[d.from]; if (!p || !v) continue; const x = Talk.say(d.kind, v.mood, v.lord, () => rnd(w), { n: w.v[p.v].name, k: d.k, ...d.more }, p.heard); if (!x) continue;
      p.heard = (p.heard || []).concat(x).slice(-30); letter(w, p.id, v.id, x, 0, d.t, spots(x, Object.values(w.v).filter(o => [d.k, (d.more || {}).k, (d.more || {}).o].includes(o.name))));
    }
  }

  /* ---------- 同盟：電腦村莊自己組隊、打仗、背叛，也會拉玩家入盟。領主不參加 ----------
     w.clans[id] = { id, name, head, at, foe, until }；電腦記在 v.clan，玩家記在 p.clan。每 CLAN.step 小時由 tick 叫一次 society */
  const CLAN = { step: 6, first: 36, max: 7, size: 6, near: 9, war: 48, invite: 48, plea: 36, vex: 20, stab: 120, aid: .35, stay: 6, team: 3, few: 3, far: 1, rest: 6 };
  // 盟友參加集結與支援的意願，照個性：go 是願意的機率、share 是集結時派出幾成攻擊部隊、mad 是對玩家反感到多少就不來
  const JOIN = { rash: { go: .95, share: .65, mad: -1.2 }, fight: { go: .95, share: .6, mad: -1.2 }, wise: { go: .85, share: .5, mad: -.9 }, farm: { go: .7, share: .4, mad: -.9 }, sly: { go: .65, share: .35, mad: -.6 } };
  const CLAN_NAMES = ['鐵砧盟', '麥穗會', '狼煙盟', '巨熊盟', '灰塔盟', '金橡盟', '赤潮會', '北風盟', '鹿角會', '白鹽盟', '銅鐘會', '夜火盟', '石橋盟', '銀葉會', '雷鼓盟', '長河會'];
  const clanOf = (w, o) => { const id = o && o.owner && (o.npc ? o.clan : w.p[o.owner].clan); return id && w.clans && w.clans[id] || null; };
  const kin = (w, a, b) => { const c = clanOf(w, a); return !!c && c === clanOf(w, b); };
  const crowdOf = (w, c) => Object.values(w.v).filter(v => clanOf(w, v) === c), might = v => known(v) + (v.npc ? v.tier : v.age) * 6;
  /** 世界消息：全地圖共用，未開放區的事不報；不算未讀 */
  const NEWS = 60;
  function news(w, t, k, x, ...who) { if (who.some(v => v && v.npc && shut(w, v, t))) return; (w.news ||= []).unshift({ id: w.id++, t, k, x, v: who[0] && who[0].id, pl: spots(x, who) }); w.news.length = Math.min(w.news.length, NEWS); }
  /** 全地圖第一個進入某時代的村莊；領主本來就比較強，不算 */
  function first(w, v) { if (v.lord) return; const f = w.firsts ||= {}; if (f[v.age]) return; if (Object.values(w.v).some(o => o !== v && !o.lord && o.age >= v.age)) { f[v.age] = 1; return; } f[v.age] = v.id; news(w, w.now, 'age', `${v.name}率先進入${AGES[v.age]}`, v); }
  /** 離開同盟；盟主走了由最強的接手，剩不到兩村就解散 */
  function part(w, v, t) {
    const c = clanOf(w, v); if (!c) return null; if (v.npc) { delete v.clan; v.since = t; } else delete w.p[v.owner].clan;
    const gone = () => { for (const o of Object.values(w.v)) if (o.aid) home(w, o, t, g => !kin(w, w.v[g.from], o)); }; // 不再是盟友，援軍各自回家
    const left = crowdOf(w, c), npcs = left.filter(q => q.npc).sort((a, b) => might(b) - might(a)); if (c.head === v.id && npcs.length) c.head = npcs[0].id;
    if (npcs.length < 2) { for (const q of left) if (q.npc) { delete q.clan; q.since = t; } else delete w.p[q.owner].clan; for (const o of Object.values(w.clans)) if (o.foe === c.id) o.foe = 0; delete w.clans[c.id]; news(w, t, 'clan', `${c.name}解散了`, left[0] || v); }
    gone(); return c;
  }
  /** 玩家對盟友動手或自己退出。動手算背叛，全盟都會記得 */
  function leave(w, p, t, hit) {
    const me = w.v[p.v], c = clanOf(w, me); if (!c) return; const all = crowdOf(w, c).filter(q => q !== me && q.npc); part(w, me, t); p.offer = p.plea = null; home(w, me, t);
    for (const q of all) { if (hit) { nudge(w, q, p, t, -.8); past(q, p).broke = t; } tie(w, q, p, t, hit ? -.8 : -.2); }
    const say = hit || w.v[c.head]; if (hit && say && say.npc) pen(w, say, p, 'gone', t, 6e4, null, { c: c.name }); news(w, t, hit ? 'stab' : 'clan', hit ? `${me.name}攻擊盟友${hit.name}，被${c.name}除名` : `${me.name}退出${c.name}`, me, hit);
  }
  /** 成為盟友時，玩家正要去打新盟友的部隊從半路折返；新盟友正要來打玩家的也一樣 */
  function standDown(w, p, t) {
    const me = w.v[p.v], names = []; for (const m of w.m.filter(m => !m.back && !m.host && !m.wave && m.kind !== 'aid' && m.kind !== 'scout' && (m.to === me.id && kin(w, w.v[m.from], me) || m.from === me.id && kin(w, w.v[m.to], me)))) {
      const a = w.v[m.from], b = w.v[m.to], k = clamp((t - m.s) / Math.max(1, m.end - m.s), 0, 1); if (a === me && !names.includes(b.name)) names.push(b.name); turnBack(w, m, t, { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    }
    if (names.length) report(w, p.id, note(me, `${names.join('、')}成了你的盟友，正要去攻打的部隊已經折返。`));
  }
  function enlist(w, p, c, t) {
    const me = w.v[p.v]; p.clan = c.id; p.offer = null; p.joined = t; standDown(w, p, t);
    news(w, t, 'clan', `${me.name}加入${c.name}`, me); const h = w.v[c.head]; if (h && h.npc) pen(w, h, p, 'welcome', t, 2e4);
  }
  /** 玩家寫信說想入盟：看交情與空位 */
  function courted(w, v, p, t) {
    const c = clanOf(w, v), all = crowdOf(w, c).filter(q => q.npc), mean = all.reduce((n, q) => n + feel(w, q, p, t), 0) / all.length;
    if (p.clan || all.length >= CLAN.size + 1 || mean < -.25 || feel(w, v, p, t) < -.4) return 'refuse'; p.offer = { c: c.id, from: v.id, until: t + hours(w, CLAN.invite) }; return 'invite';
  }
  /** 援軍到期或同盟關係結束，走回自己的村莊；end 為 0 是玩家派的，留到玩家召回或不再是盟友 */
  function home(w, v, t, pick = () => true) {
    const go = (v.aid || []).filter(pick); if (!go.length) return; v.aid = v.aid.filter(g => !go.includes(g)); if (!v.aid.length) delete v.aid;
    for (const g of go) { const h = w.v[g.from]; if (h && count(g.u)) w.m.push({ id: 'm' + w.id++, from: h.id, to: v.id, u: g.u, kind: 'aid', s: t, end: t + travelMs(w, v, h, g.u, h), back: true, at: { x: v.x, y: v.y }, loot: null }); }
  }
  /** 幫 v 防守的隊伍：駐守的加上路上的，不含 v 自己；連 v 最多 CLAN.team 隊 */
  const guests = (w, v) => new Set([...(v.aid || []).filter(g => !g.join).map(g => g.from), ...w.m.filter(m => m.kind === 'aid' && m.to === v.id && !m.back && !m.join).map(m => m.from)]);
  /** 有人朝玩家或玩家的盟友出兵：附近的盟友照個性派一部分守軍趕來，趕不上就不派。盟友被打時留一個位置給玩家。王座之丘外人進不去 */
  function succor(w, p, t) {
    const v = w.v[p.v], m = w.m[w.m.length - 1], c = clanOf(w, v); if (!c || p.hold || p.trek || !m || m.to !== v.id) return; const got = guests(w, v), room = CLAN.team - 1 - (v.npc ? 1 : 0);
    for (const q of crowdOf(w, c).filter(q => q.npc && q !== v && q.id !== m.from && q.tier > 1 && (v.npc || feel(w, q, p, t) > JOIN[q.mood].mad)).sort((a, b) => dist(a, v) - dist(b, v))) {
      if (got.size >= room) return; if (got.has(q.id) || rnd(w) > JOIN[q.mood].go) continue;
      const u = {}; for (const k of ['spear', 'archer', 'sword']) { const n = Math.floor((q.u[k] || 0) * CLAN.aid); if (n) u[k] = n; } if (count(u) < 3) continue; const end = t + travelMs(w, q, v, u, q); if (end >= m.end) continue;
      for (const k in u) q.u[k] -= u[k]; dirty(q); w.m.push({ id: 'm' + w.id++, from: q.id, to: v.id, u, kind: 'aid', s: t, end, back: false, loot: null }); got.add(q.id); if (!v.npc) react(w, q, p, 'aid', t);
    }
  }
  /* 集結：玩家挑目標和自己的兵，願意來的盟友挑最多 CLAN.team - 1 隊，照個性派出攻擊部隊，先走到發起的玩家那裡，到齊後合成一隊出發。
     p.muster = { id, to, u, s }。路上的盟友是 kind 'aid' 帶 join，到了放在 v.aid 也帶 join，只等出發、不參加防守（防守另有三隊上限）；出發後放在行軍的 with */
  const coming = (w, p) => w.m.filter(m => m.join && p.muster && m.join === p.muster.id && !m.back), joined = (w, p) => (w.v[p.v].aid || []).filter(g => p.muster && g.join === p.muster.id);
  /** 每位盟友這次能不能來：u 會派的兵、ms 走到這裡多久；不能來時 why 是原因 */
  function levy(w, p, t) {
    const me = w.v[p.v], c = clanOf(w, me); if (!c) return [];
    return crowdOf(w, c).filter(q => q.npc).map(q => {
      const J = JOIN[q.mood], u = {}; for (const k of ['sword', 'ram']) { const n = Math.floor((q.u[k] || 0) * J.share); if (n) u[k] = n; } const n = count(u), ms = n ? travelMs(w, q, me, u, q) : 0;
      const why = (q.rest || 0) > t ? 'rest' : safe(w, w.p[q.owner], t) ? 'safe' : feel(w, q, p, t) < J.mad || hash(w.seed + Math.floor(t / hours(w, CLAN.rest)), +q.id.slice(1), 91) > J.go ? 'no' : n < CLAN.few ? 'few' : ms > hours(w, CLAN.far) || !reach(w, q, me, t) ? 'far' : '';
      return { id: q.id, u, ms, why, until: why === 'rest' ? q.rest : 0, atk: Math.round(power(u, q).all) };
    });
  }
  /** 取消集結，到了的和路上的盟友都回家 */
  function disband(w, p, t, text) {
    const me = w.v[p.v], l = coming(w, p), id = p.muster.id; for (const m of l) { const a = w.v[m.from], k = Math.max(0, Math.min(1, (t - m.s) / (m.end - m.s || 1))); turnBack(w, m, t, { x: a.x + (me.x - a.x) * k, y: a.y + (me.y - a.y) * k }); }
    home(w, me, t, g => g.join === id); p.muster = null; dirty(me); if (text) report(w, p.id, note(me, text));
  }
  /** 沒有盟友還在路上，或玩家按了現在出發：到了的合成一隊；沒趕到的折返 */
  function depart(w, p, t) {
    const me = w.v[p.v], g = p.muster, to = w.v[g.to]; settle(w, me, t); const u = {}; for (const k in g.u) { const n = Math.min(g.u[k], me.u[k] || 0); if (n > 0) u[k] = n; }
    const men = joined(w, p).filter(q => w.v[q.from] && count(q.u)), bad = !men.length ? '盟友沒有到' : !to ? '目標已經不在了' : checkSend(w, p, me, { to: g.to, kind: 'raid', units: u }, 1) || (kin(w, me, to) ? '對方成了你的盟友' : p.hold || p.trek ? '你正在守王座' : '');
    if (bad) { disband(w, p, t, `集結取消：${bad}。盟友的部隊各自回家。`); return bad; }
    me.aid = me.aid.filter(q => !men.includes(q)); if (!me.aid.length) delete me.aid; launch(w, p, me, { to: g.to, kind: 'raid', units: u }); const m = w.m[w.m.length - 1];
    m.with = men.map(q => ({ from: q.from, u: q.u })); m.s = t; m.end = t + Math.max(travelMs(w, me, to, u, me), ...men.map(q => travelMs(w, me, to, q.u, w.v[q.from]))); // 走得最慢的決定全隊速度
    for (const q of men) w.p[w.v[q.from].owner].prot = 0; news(w, t, 'war', `${me.name}集結${clanOf(w, me).name}，出兵攻打${to.name}`, me, to); disband(w, p, t); return '';
  }
  /** 盟友替被玩家打的村莊出頭：全盟合計隔 vex 小時才一次 */
  function avenge(w, v, by, t) {
    const c = clanOf(w, v), me = w.v[by.v]; if (!c || by.vex > t || rnd(w) > .4) return; const q = crowdOf(w, c).filter(q => q.npc && q !== v && q.tier > 1 && q.mood !== 'farm' && reach(w, q, me, t)).sort((a, b) => dist(a, me) - dist(b, me))[0]; if (!q) return;
    by.vex = t + hours(w, CLAN.vex); const p = w.p[q.owner]; p.grudge = by.id; p.next = Math.min(p.next, t + hours(w, .5 + rnd(w) * 2)); if (!by.npc) { react(w, q, by, 'avenge', t, null, { o: v.name }); news(w, t, 'war', `${c.name}要替${v.name}向${me.name}討公道`, q, v, me); }
  }
  /** 電腦退盟並攻打一名盟友；victim 不給就自己挑 */
  function stab(w, v, t, victim) {
    const c = clanOf(w, v), prey = victim || crowdOf(w, c).filter(q => q.npc && q !== v && reach(w, v, q, t)).sort((a, b) => count(a.u) - count(b.u))[0], p = w.p[v.owner]; if (!c || !prey) return; const foe = w.p[prey.owner], name = c.name; part(w, v, t);
    p.grudge = foe.id; p.next = Math.min(p.next, t + hours(w, .2 + rnd(w))); if (v.calm) delete v.calm[foe.id]; if (!foe.npc) { foe.stabbed = t; pen(w, v, foe, 'betray', t, 3e4, null, { c: name }); } news(w, t, 'stab', `${v.name}背叛${name}，準備攻打${prey.name}`, v, prey);
  }
  function society(w, t) {
    w.social = t + hours(w, CLAN.step); const clans = w.clans ||= {}, npc = Object.values(w.v).filter(v => v.npc && !v.lord), ringed = (a, b) => ringOf(w, a) === ringOf(w, b), free = v => !v.clan && !(v.since && t - v.since < hours(w, 48));
    // 舊存檔第一次進來時一次組好，不必等好幾天
    for (let round = !w.met && t - w.epic > hours(w, 72) ? 6 : 1; round; round--) {
      if (Object.keys(clans).length < CLAN.max) { const pool = npc.filter(v => free(v) && v.tier > 1 && v.mood !== 'farm'), h = pool[Math.floor(rnd(w) * pool.length)], pals = h ? npc.filter(q => q !== h && free(q) && ringed(q, h) && dist(q, h) < CLAN.near).sort((a, b) => dist(a, h) - dist(b, h)).slice(0, 2) : [];
        if (pals.length === 2) { const used = Object.values(clans).map(c => c.name), names = CLAN_NAMES.filter(n => !used.includes(n)), c = clans['g' + w.id] = { id: 'g' + w.id++, name: names[Math.floor(rnd(w) * names.length)], head: h.id, at: t }; for (const q of [h, ...pals]) { q.clan = c.id; q.since = t; } news(w, t, 'clan', `${h.name}、${pals.map(q => q.name).join('、')}組成${c.name}`, h, ...pals); } }
      for (const c of Object.values(clans)) { const all = crowdOf(w, c).filter(q => q.npc); if (all.length >= CLAN.size || rnd(w) > .35) continue; const h = w.v[c.head], q = npc.filter(q => free(q) && ringed(q, h) && dist(q, h) < CLAN.near * 1.3)[0]; if (q) { q.clan = c.id; q.since = t; news(w, t, 'clan', `${q.name}加入${c.name}`, q); for (const id in w.p) if (!w.p[id].npc && w.p[id].clan === c.id) standDown(w, w.p[id], t); } }
    }
    w.met = 1;
    for (const v of npc) { const c = clanOf(w, v); if (c && t - v.since > hours(w, 48) && rnd(w) < { sly: .035, rash: .012, wise: v.id !== c.head && might(v) > might(w.v[c.head]) * 1.15 ? .02 : .004, fight: .01, farm: 0 }[v.mood]) stab(w, v, t); }
    // 同盟之間開戰與停戰
    for (const c of Object.values(clans)) {
      if (c.foe && (c.until <= t || !clans[c.foe])) { const o = clans[c.foe]; c.foe = 0; if (o && o.foe === c.id) { o.foe = 0; news(w, t, 'war', `${c.name}和${o.name}停戰了`, w.v[c.head], w.v[o.head]); } }
      if (c.foe || rnd(w) > .06) continue; const h = w.v[c.head], o = Object.values(clans).filter(o => o !== c && !o.foe && ringed(w.v[o.head], h)).sort((a, b) => dist(w.v[a.head], h) - dist(w.v[b.head], h))[0]; if (o) { c.foe = o.id; o.foe = c.id; c.until = o.until = t + hours(w, CLAN.war); news(w, t, 'war', `${c.name}向${o.name}宣戰`, h, w.v[o.head]); }
    }
    for (const id in w.p) if (!w.p[id].npc) courtship(w, w.p[id], t, npc);
  }
  /** 同盟與單一玩家的往來：守信、邀請、求助、背叛，都有間隔，不會洗版 */
  function courtship(w, p, t, npc) {
    const me = w.v[p.v]; for (const v of Object.values(w.v)) { const m = v.npc && v.memo && v.memo[p.id]; if (m && m.vow && t - m.vow >= hours(w, 24 * VOW.keep)) { m.vow = 0; m.kept = t; m.broke = 0; tie(w, v, p, t, .5); } }
    if (me.aid) { const due = me.aid.filter(g => g.end && g.end <= t); if (due.length || p.hold) home(w, me, t, g => p.hold || due.includes(g)); }
    if (p.offer && p.offer.until <= t) p.offer = null; if (p.plea && p.plea.until <= t) p.plea = null; const c = clanOf(w, me), day = (t - p.born) / hours(w, 24);
    if (!c) {
      if (p.offer || day < 2 || t - (p.asked || -1e15) < hours(w, CLAN.invite) || rnd(w) > .5) return; // 邀請：附近、對玩家沒有壞印象、還有空位的同盟
      const q = npc.filter(q => q.clan && !shut(w, q, t) && feel(w, q, p, t) > -.3).sort((a, b) => dist(a, me) - dist(b, me)).slice(0, 8).find(q => { const all = crowdOf(w, clanOf(w, q)); return all.length <= CLAN.size && all.reduce((n, o) => n + (o.npc ? feel(w, o, p, t) : 0), 0) / all.length > -.25; }); if (!q) return;
      p.asked = t; p.offer = { c: q.clan, from: q.id, until: t + hours(w, CLAN.invite) }; return pen(w, q, p, 'invite', t, 0);
    }
    const pals = crowdOf(w, c).filter(q => q.npc); if (!pals.length) return;
    const snake = pals.find(q => q.mood === 'sly' && rnd(w) < .03 * (1.5 - bond(w, q, p, t))); if (snake && snake.tier > 1 && t - p.joined > hours(w, 72) && t - (p.stabbed || -1e15) > hours(w, CLAN.stab) && !safe(w, p, t) && !p.hold) return stab(w, snake, t, me);
    if (p.plea || p.hold || t - (p.begged || -1e15) < hours(w, CLAN.plea) || rnd(w) > .4) return; // 求助：請玩家打一個附近的非盟友，優先挑交戰中的同盟
    const o = Object.values(w.v).filter(o => o.npc && !o.lord && !kin(w, o, me) && reach(w, me, o, t) && w.p[o.owner].prot <= t && dist(o, me) < 14).sort((a, b) => (c.foe === b.clan) - (c.foe === a.clan) || dist(a, me) - dist(b, me))[0], q = pals[Math.floor(rnd(w) * pals.length)]; if (!o) return;
    p.begged = t; p.plea = { to: o.id, from: q.id, until: t + hours(w, 24) }; pen(w, q, p, 'plea', t, 0, o.name);
  }
  /** 玩家的援軍幫盟友守住了：被救的盟友會記得 */
  function saved(w, p, v, by, t) {
    if (!v.npc) return; const c = clanOf(w, v); nudge(w, v, p, t, .5); const m = tie(w, v, p, t, .3); if (by.name) { m.help = t; m.who = by.name; m.club = c ? c.name : ''; } react(w, v, p, 'saved', t, by.name);
  }
  /** 玩家打贏盟友拜託的目標 */
  function favor(w, p, v, t) {
    const me = w.v[p.v], c = clanOf(w, me); if (!c || !p.plea || p.plea.to !== v.id || p.plea.until < t) return; const q = w.v[p.plea.from]; p.plea = null;
    for (const o of crowdOf(w, c)) if (o.npc) { nudge(w, o, p, t, .6); const m = tie(w, o, p, t, .5); m.help = t; m.who = v.name; m.club = c.name; } if (q) pen(w, q, p, 'thanks', t, 9e4, v.name); news(w, t, 'war', `${me.name}替${c.name}教訓了${v.name}`, me, v);
  }

  /* ---------- 戰鬥 ---------- */
  // 一般電腦村莊跟玩家用同一套研究加成；領主沒有研究，攻擊隨天數增加
  const atkMul = v => !v ? 1 : v.lord ? (1 + (v.war || 0)) * (1 + fx(v, 'atk')) : (1 + fx(v, 'atk')) * (1 + .06 * (v.age - 1));
  const defMul = v => v.lord ? 1 + fx(v, 'def') : (1 + fx(v, 'def') + (v.grit || 0)) * (1 + .06 * (v.age - 1));
  /** 兵種專屬加成：步兵 f 開頭、騎兵與戰車 m 開頭 */
  const arm = (v, u, k) => 1 + (UNIT[u].scout ? 0 : fx(v, (UNIT[u].mount ? 'm' : 'f') + k));
  /** 兵種第幾階（外觀用）：每完成一項該兵種的升階研究加一階 */
  const UPS = Object.fromEntries(UIDS.map(u => [u, Object.keys(TECH).filter(t => TECH[t].unit === u)])), upsOf = u => UPS[u], STEPS = Object.fromEntries(UIDS.map(u => [u, 1 + upsOf(u).length]));
  const rank = (v, u) => 1 + upsOf(u).filter(t => v.tech[t]).length, rankTo = t => 2 + upsOf(TECH[t].unit).indexOf(t);
  /** 這個兵種現在的基礎值：換上現代裝備後用 GEAR，之前用 UNIT 乘上升階加成 */
  const gearAt = (u, r) => { const t = r > 1 && upsOf(u)[r - 2]; return t && GEAR[t]; };
  const gearOf = (v, u) => { if (!v || !v.tech) return null; if (v.npc) { const s = sums.get(v) || (fx(v, u), sums.get(v)), g = s.gear ||= {}; return u in g ? g[u] : g[u] = gearIn(v, u); } return gearIn(v, u); };
  const gearIn = (v, u) => { const l = upsOf(u); for (let i = l.length; i--;) if (v.tech[l[i]]) return GEAR[l[i]] || null; return null; };
  const baseOf = (v, u) => gearOf(v, u) || UNIT[u], rankOf = (v, u) => gearOf(v, u) ? 1 : 1 + fx(v, u);
  /** 挨打時算不算車輛（騎兵與戰車本來就算） */
  const isCar = (v, u) => !!(UNIT[u].mount || baseOf(v, u).car);
  /** 兵種目前的稱呼，升階後換名 */
  /* 名稱跟著階級走；領主沒有研究，固定用王國時代的部隊 */
  const nameAt = (u, r) => r > 1 ? TECH[upsOf(u)[r - 2]].name : UNIT[u].first || UNIT[u].name, npcRank = u => 1 + upsOf(u).filter(t => TECH[t].age < 5).length;
  const ranksIn = (v, l) => Object.fromEntries(Object.keys(l || {}).filter(u => UNIT[u]).map(u => [u, v.lord ? npcRank(u) : rank(v, u)])); // 戰報記下當時的階級
  const titleOf = (v, u) => { let n = UNIT[u].first || UNIT[u].name; if (v && v.tech) for (const t in TECH) if (TECH[t].unit === u && v.tech[t]) n = TECH[t].name; return n; };
  const SPREE = 5, spur = v => { const q = tribe(v); return q && q.spree ? 1 + q.spree * Math.min(SPREE, v.spree || 0) : 1; };
  const atkOf = (v, u) => baseOf(v, u).atk * atkMul(v) * arm(v, u, 'Atk') * rankOf(v, u) * gift(v, u, 'atk') * (UNIT[u].scout ? 1 : spur(v));
  const haulOf = (v, u) => baseOf(v, u).cap * (1 + fx(v, 'haul')) * arm(v, u, 'Haul') * gift(v, u, 'haul');
  const paceOf = (v, u) => baseOf(v, u).sp * (1 + fx(v, 'spd')) * (UNIT[u].scout ? 1 + fx(v, 'dSpd') : arm(v, u, 'Spd')) * (1 + fx(v, u + 'Spd')) * gift(v, u, 'sp');
  /** 電腦村莊的守備加成（百分比），規模越大越難打 */
  const guard = v => v.npc ? 3 * v.tier + 2 * (v.lord || 0) + 3 * (v.rise || 0) : 0;
  const flat = v => v.npc ? 1 + 2 * v.tier + 5 * (v.lord || 0) : v.camp ? 2 : Math.round(6 + fx(v, 'flat') + 10 * v.age * own(v, 'tower') * (1 + fx(v, 'tower')));
  /** 含所有加成的單兵數值，給介面顯示 */
  const statOf = (v, u) => { const k = defMul(v) * arm(v, u, 'Def') * rankOf(v, u) * gift(v, u, 'def'), x = baseOf(v, u); return { atk: atkOf(v, u), df: x.df * k, dm: x.dm * k, sp: paceOf(v, u), cap: haulOf(v, u) }; };
  function power(units, v) {
    let foot = 0, mount = 0;
    for (const u in units) { const a = units[u] * atkOf(v, u); if (isCar(v, u)) mount += a; else foot += a; }
    return { foot, mount, all: foot + mount };
  }
  function defence(v, a) {
    const share = a.all > 0 ? a.mount / a.all : 0, one = x => x.df * (1 - share) + x.dm * share;
    if (v.camp) return v.wolf * one(WOLF) + flat(v);
    let d = 0; for (const u in v.u) d += v.u[u] * one(baseOf(v, u)) * arm(v, u, 'Def') * rankOf(v, u) * gift(v, u, 'def');
    d *= defMul(v) * (1 + guard(v) / 100); for (const g of v.aid || []) if (!g.join) for (const u in g.u) d += g.u[u] * one(g.q[u]); return d + flat(v); // 盟友援軍照他們自己的數值
  }
  /** 行軍時間：距離除以最慢兵種的速度。玩家出兵與打玩家的敵軍（含領主征討、王座圍攻）、電腦互打都用這一個，不可另設 */
  function travelMs(w, a, b, units, v) {
    const sp = Math.min(...Object.keys(units).filter(u => units[u] > 0).map(u => paceOf(v, u)));
    return dist(a, b) * 60000 / sp / w.speed;
  }
  const capacity = (v, units) => Math.floor(Object.keys(units).reduce((s, u) => s + units[u] * haulOf(v, u), 0) + 1e-6);
  /** 電腦打贏真人玩家時多搶的倍數：第 1 天約 1.2 倍，每天多兩成，第 15 天起 4 倍。只影響搬走的量，不影響次數與攻擊力；王座圍攻不算 */
  const plunder = (w, home, v, m, t) => home.npc && !v.npc && !v.camp && !m.wave ? 1 + Math.min(3, Math.max(0, t - w.p[v.owner].born) / hours(w, 24) / 5) : 1;
  /** 守方守住時，損失的人口不會超過進攻方（most）；先照比例算，超過才縮小 */
  /** 一隊兵的總造價：每種兵的數量乘上訓練要花的四種資源合計 */
  const worthOf = (l, v) => Object.keys(l).reduce((s, u) => s + l[u] * total(costOf(v, u)), 0);
  const popOf = l => Object.keys(l).reduce((s, u) => s + l[u] * UNIT[u].up, 0);
  function holdLoss(w, units, f, most) {
    const n = popOf(units), lost = lose(w, units, Math.min(f, n ? most / n : 0));
    for (const u of Object.keys(lost).sort((a, b) => UNIT[b].up - UNIT[a].up)) while (lost[u] && popOf(lost) > most) { units[u]++; if (!--lost[u]) delete lost[u]; } // 零頭進位多算的還回去
    return lost;
  }
  function lose(w, units, f) {
    const lost = {};
    for (const u in units) { const x = units[u] * f, n = Math.min(units[u], Math.floor(x) + (rnd(w) < x % 1 ? 1 : 0)); if (n) { lost[u] = n; units[u] -= n; } }
    return lost;
  }
  const spot = v => v ? [v.x, v.y] : undefined;
  /** 文字裡提到的村莊當時在哪裡：{ 名字: [x, y] }，沒有就回傳 undefined */
  const spots = (x, list) => { const o = {}; for (const v of list) if (v && v.name && !v.camp && x.includes(v.name)) o[v.name] = spot(v); return Object.keys(o).length ? o : undefined; };
  function report(w, pid, r) {
    const p = w.p[pid]; if (!p || p.npc) return; r = { ...r }; // 座標記事發當時的，村莊之後飛走也查得到
    if (r.type === 'note') r.pl = spots(r.text, Object.values(w.v).filter(v => v.npc)); else { r.fa ||= spot(w.v[r.fromId]); r.ta ||= spot(w.v[r.toId]); }
    r.id = w.id++; r.t = w.now; r.fresh = true; w.rep[pid].unshift(r); w.rep[pid].length = Math.min(w.rep[pid].length, 40);
  }
  /** 記下對目標的最新了解；連續兩次看到的差額用來估計對方的產量 */
  function learn(w, home, v, x) {
    if (home.npc) return;
    const o = has(home.intel, v.id) ? home.intel[v.id] : null, left = RES.reduce((s, r) => s + Math.max(0, Math.floor(v.r[r] - (v.camp ? 0 : hidden(v)))), 0), min = (w.now - (o ? o.t : 0)) / 60000;
    const before = left + (x.took || 0), gain = o && min > .2 ? Math.max(0, (before - o.left) / min) : o ? o.gain : null;
    home.intel[v.id] = { t: w.now, left, food: left ? Math.max(0, Math.floor(v.r.grain - (v.camp ? 0 : hidden(v)))) / left : 0, gain, top: Math.max(before, o ? o.top : 0), u: v.camp ? { wolf: Math.round(v.wolf) } : { ...v.u }, guard: guard(v), flat: flat(v), def: Math.round(defence(v, power({ sword: 1 }, null))), took: x.took == null ? (o ? o.took : null) : x.took, room: x.took == null ? (o ? o.room : null) : x.room, bad: x.bad ? 1 : 0 };
    const ids = Object.keys(home.intel); if (ids.length > 80) delete home.intel[ids.sort((a, b) => home.intel[a].t - home.intel[b].t)[0]];
  }
  /** 估計目標現在有多少可搶（只用玩家自己的情報） */
  const guess = (i, now, speed) => Math.min(Math.max(i.top, i.left) * 1.15, i.left + (i.gain == null ? 4 * speed : i.gain) * (now - i.t) / 60000);
  /** 折返；at 是交戰的地點，對方之後飛走，回程仍從原地出發 */
  function turnBack(w, m, t, at = { x: w.v[m.to].x, y: w.v[m.to].y }) {
    for (const g of m.with || []) { const h = w.v[g.from]; if (h && count(g.u)) w.m.push({ id: 'm' + w.id++, from: h.id, to: m.to, u: g.u, kind: 'raid', s: t, end: t + travelMs(w, at, h, g.u, h), back: true, at, loot: g.loot || null }); } delete m.with; // 集結的盟友從戰場直接回自己家
    if (!count(m.u)) { w.m.splice(w.m.indexOf(m), 1); return; }
    const h = w.v[m.from]; m.back = true; m.at = at; m.s = t; m.end = t + travelMs(w, at, h, m.u, h) * perk(h, 'home');
  }
  /** 部隊進村：兵歸隊，搶到的資源與鈾礦入庫；臨時徵召的解散 */
  function unload(home, m) {
    for (const u in m.u) home.u[u] = (home.u[u] || 0) + Math.max(0, m.u[u] - (m.lent && m.lent[u] || 0));
    if (m.loot) RES.forEach((r, i) => { home.r[r] = Math.max(home.r[r], Math.min(cap(home), home.r[r] + m.loot[i])); }); if (m.ore) home.ore = (home.ore || 0) + m.ore; dirty(home);
  }
  /** 城鎮要搬走：v 在外的兵立刻回到村裡，出征、回程、支援盟友、跟著盟友集結的都算；已到手的戰利品一起帶回。同行盟友從半路各自回家。要在改變位置之前呼叫。回傳有沒有兵回來 */
  function regroup(w, v, t) {
    settle(w, v, t); const p = w.p[v.owner]; let n = 0; if (p && p.muster) disband(w, p, t);
    const tell = (id, what) => { const h = w.v[id], q = h && w.p[h.owner]; if (q && !q.npc) report(w, q.id, note(h, `${v.name}搬走了，${what}的部隊已經回去。`)); };
    for (const m of w.m.slice()) {
      if (m.wave) continue;
      if (m.from !== v.id) { const g = (m.with || []).find(g => g.from === v.id); if (g) { m.with = m.with.filter(q => q !== g); unload(v, { u: g.u }); n += count(g.u); tell(m.from, '一起出征'); } continue; }
      if ((m.with || []).length) { const o = w.v[m.to], k = clamp((t - m.s) / Math.max(1, m.end - m.s), 0, 1); turnBack(w, m, t, { x: v.x + (o.x - v.x) * k, y: v.y + (o.y - v.y) * k }); }
      const i = w.m.indexOf(m); if (i < 0) continue; w.m.splice(i, 1); if (!m.host) { unload(v, m); n += count(m.u); } // 領主征討的大軍不是守軍，直接散去
    }
    for (const id in w.v) { const o = w.v[id], l = (o.aid || []).filter(g => g.from === v.id); if (!l.length) continue; o.aid = o.aid.filter(g => !l.includes(g)); if (!o.aid.length) delete o.aid; for (const g of l) { unload(v, { u: g.u }); n += count(g.u); } dirty(o); tell(id, l.some(g => g.join) ? '來集結' : '來支援'); }
    return n > 0;
  }
  /** 種族特色的倍數，沒有就是 1 */
  const perk = (v, k) => { const q = tribe(v); return q && q[k] || 1; };
  /** 收編降兵：對方損失的兵乘比例，照對方的兵種；零頭記在 v.spare 累積，人口滿了就不收。對方不會多損失 */
  function capture(w, v, lost) {
    const q = tribe(v); if (!q || !q.take) return null; const o = {}, bag = v.spare ||= {}; let room = v.npc ? Math.floor(menMax(v) * perk(v, 'over')) - soldiers(w, v) : Math.floor(popCap(v) * perk(v, 'over')) - popUsed(w, v);
    for (const u in lost) { if (!UNIT[u] || UNIT[u].scout) continue; const x = (bag[u] || 0) + lost[u] * q.take, n = Math.floor(x + 1e-9), k = Math.max(0, Math.min(n, Math.floor(room / UNIT[u].up))); bag[u] = x - n; if (k) { o[u] = k; room -= k * UNIT[u].up; } }
    return count(o) ? o : null;
  }
  /** 越戰越勇：主動攻打村莊，每連贏一場攻擊多 spree，最多 SPREE 場；打輸歸零。打狼不算 */
  const streak = (v, win) => { const q = tribe(v); if (q && q.spree) { v.spree = win ? Math.min(SPREE, (v.spree || 0) + 1) : 0; dirty(v); } };
  /** 敗走：打輸時，騎兵與車隊損失的一部分逃回來 */
  function rout(v, units, lost) { const k = tribe(v) && tribe(v).rout; if (k) for (const u in lost) if (UNIT[u].mount) { const n = Math.floor(lost[u] * k); units[u] = (units[u] || 0) + n; lost[u] -= n; if (!lost[u]) delete lost[u]; } }
  function arrive(w, m, t) {
    const home = w.v[m.from], v = w.v[m.to]; settle(w, home, t);
    if (m.back) {
      unload(home, m); w.m.splice(w.m.indexOf(m), 1); return;
    }
    if (m.kind === 'aid') {
      settle(w, v, t); dirty(v); const p = w.p[home.owner], ours = p && !p.npc, host = w.p[v.owner];
      if (m.join && (!host.muster || host.muster.id !== m.join || !kin(w, home, v))) return turnBack(w, m, t);
      if (ours && (!kin(w, home, v) || w.p[v.owner].hold)) { report(w, p.id, note(home, `${v.name}${kin(w, home, v) ? '正在守王座，外人進不去' : '已經不是你的盟友'}，援軍折返。`)); return turnBack(w, m, t); }
      w.m.splice(w.m.indexOf(m), 1); const q = Object.fromEntries(Object.keys(m.u).map(u => { const x = statOf(home, u); return [u, { df: x.df, dm: x.dm }]; })), g = ours && (v.aid || []).find(g => g.from === home.id);
      if (g) { for (const u in m.u) g.u[u] = (g.u[u] || 0) + m.u[u]; Object.assign(g.q, q); } else (v.aid ||= []).push({ from: home.id, u: m.u, q, end: ours || m.join ? 0 : t + hours(w, CLAN.stay), ...(m.join ? { join: m.join } : {}) }); return;
    }
    if (m.wave && !(w.p[v.owner].hold)) { w.m.splice(w.m.indexOf(m), 1); return; }
    settle(w, v, t); dirty(home); dirty(v);
    const me = w.p[home.owner], foe = v.owner ? w.p[v.owner] : null, base = { from: home.name, to: v.name, fromId: home.id, toId: v.id, kind: m.kind, ta: spot(v) };
    if (m.kind === 'scout') return scout(w, m, home, v, me, foe, base, t);
    if (foe && safe(w, foe, t)) { report(w, me.id, { ...base, type: 'note', text: '對方仍在保護期，部隊折返。' }); return turnBack(w, m, t); }
    const team = (m.with || []).filter(g => w.v[g.from]).map(g => ({ g, h: w.v[g.from], u: { ...g.u } })), carry = () => capacity(home, m.u) + team.reduce((n, q) => n + capacity(q.h, q.g.u), 0); for (const q of team) settle(w, q.h, t);
    const road = m.end - m.s, sent = { ...m.u }, shot = m.u.siege && flying(home) ? flak(w, v, m.u) : 0, a = power(m.u, home); for (const q of team) { const b = power(q.g.u, q.h); for (const k in a) a[k] += b[k]; }
    const A = a.all * (.93 + rnd(w) * .14), D = defence(v, a);
    const win = A > D, x = Math.pow(Math.min(A, D) / Math.max(A, D, 1), 1.5), raid = m.kind === 'raid', lf = raid ? 1 / (1 + x) : 1, wf = raid ? x / (1 + x) : x;
    const guard = v.camp ? { wolf: Math.round(v.wolf) } : { ...v.u }, sent0 = capacity(home, m.u), room = carry(), lostA = lose(w, m.u, (win ? wf : lf) * (1 - fx(home, 'heal'))); if (shot) lostA.siege = (lostA.siege || 0) + shot;
    if (!win) rout(home, m.u, lostA); if (!v.camp) { streak(home, win); for (const q of team) streak(q.h, win); }
    for (const q of team) { q.lost = lose(w, q.g.u, (win ? wf : lf) * (1 - fx(q.h, 'heal'))); dirty(q.h); } const fell = popOf(lostA) + team.reduce((n, q) => n + popOf(q.lost), 0);
    let lostD;
    if (v.camp) { const f = win ? 1 : wf, n = Math.round(v.wolf * f); v.wolf -= v.wolf * f; lostD = n ? { wolf: n } : {}; } else lostD = win ? lose(w, v.u, lf * (1 - fx(v, 'heal')) * perk(v, 'shell')) : holdLoss(w, v.u, wf * (1 - fx(v, 'heal')) * perk(v, 'shell'), fell);
    const take = win && !v.camp && count(m.u) ? capture(w, home, lostD) : null;
    const aid = (v.aid || []).filter(g => !g.join).map(g => ({ id: g.from, u: { ...g.u }, lost: win ? lose(w, g.u, lf) : holdLoss(w, g.u, wf, fell) })); for (const g of v.aid || []) dirty(w.v[g.from]); if (v.aid) { v.aid = v.aid.filter(g => count(g.u)); if (!v.aid.length) delete v.aid; }
    const pals = aid.map(g => w.v[g.id]).filter(h => h && !h.npc && h !== home);
    const worth = l => Object.keys(l).reduce((s, u) => s + l[u] * (u === 'wolf' ? 1 : UNIT[u].up), 0);
    me.stat.off += worth(lostD); if (foe) foe.stat.def += fell;
    let loot = null, broke = null, took = 0, left = 0, more = 0, bulk = 0; const alive = count(m.u) > 0 || team.some(q => count(q.g.u));
    if (win) {
      left = Math.floor(carry() * plunder(w, home, v, m, t)); const safe = v.camp ? 0 : hidden(v), avail = RES.map(r => Math.max(0, Math.floor((v.r[r] - safe) * glowing(v, t)))), sum = total(avail) - avail[FOOD], f = sum ? Math.min(1, left / sum) : 0;
      loot = avail.map((n, i) => i === FOOD ? left > 0 ? n : 0 : Math.floor(n * f)); bulk = total(loot) - loot[FOOD]; RES.forEach((r, i) => { v.r[r] -= loot[i]; }); took = total(loot); more = Math.round(loot[FOOD] * (SPOIL * perk(home, 'spoil') - 1)); const game = v.camp ? perk(home, 'hunt') - 1 : 0; m.loot = loot.map((n, i) => n + (i === FOOD ? more : 0)).map(n => Math.round(n * (1 + game)));
      if (team.length) { const paid = q => count(q.g.u) ? worthOf(q.u, q.h) : 0, all = Math.max(1, (count(m.u) ? worthOf(sent, home) : 0) + team.reduce((n, q) => n + paid(q), 0)); for (const q of team) { const k = paid(q) / all; q.g.loot = m.loot.map(n => Math.floor(n * k)); w.p[q.h.owner].stat.loot += total(q.g.loot); } m.loot = m.loot.map((n, i) => n - team.reduce((s, q) => s + q.g.loot[i], 0)); } // 戰利品照各隊出兵的總造價分，不管折損多少；全軍覆沒的搬不走，不分
      const mine = total(m.loot); me.stat.raids++; me.stat.loot += mine; if (foe) foe.stat.lost += took; if (v.camp) me.stat.camps++;
      if (!raid && !v.camp && m.u.siege) broke = smash(w, v, m.u.siege, 1 + fx(home, 'siege'));
      if (!v.npc && !v.camp) dirty(v);
      if (v.mine && !home.npc) { m.ore = Math.min(oreOf(w, v, t), 1 + fx(home, 'ore')); v.dug = Math.max(v.dug, t - hours(w, MINE.gap * MINE.top)) + hours(w, MINE.gap * m.ore); }
    }
    if (alive) learn(w, home, v, { took, room: left, bad: !win }); else if (!home.npc && has(home.intel, v.id)) home.intel[v.id].bad = 1;
    const r = { ...base, mine: v.mine, ore: m.ore, shot, rk: { a: ranksIn(home, sent), d: ranksIn(v, guard) }, win, sent, lostA, guard, lostD, loot, bulk, room: left || room, broke, aid: aid.length ? aid : undefined, with: team.length ? team.map(q => ({ id: q.h.id, name: q.h.name, u: q.u, lost: q.lost, loot: q.g.loot })) : undefined };
    const at = { x: v.x, y: v.y }, dent = win && foe && !foe.hold && !foe.trek ? Math.min(hpOf(v), HIT[raid ? 'raid' : 'assault']) : 0; if (dent) { v.hp = hpOf(v) - dent; if (v.lord) v.sore = t; }
    r.hp = foe ? hpOf(v) : null; r.dent = dent; const down = dent > 0 && v.hp <= 0, flew = down && flee(w, foe, v, m, t); if (down && v.lord) { v.hp = KEEP; v.sore = 0; } // 領主就算沒空地可飛，主堡也修好重來
    report(w, me.id, { ...r, loot: m.loot || loot, more, ...(team.length ? { room: sent0, bulk: m.loot ? total(m.loot) - m.loot[FOOD] : 0, more: 0 } : {}), ...(take ? { take } : {}), ...(!v.camp && tribe(home)?.spree ? { spree: home.spree } : {}), flew, type: 'atk', guard: alive ? guard : null, lostD: alive ? lostD : null });
    if (foe) report(w, foe.id, { ...r, type: 'def', win: !win });
    for (const h of pals) { report(w, h.owner, { ...r, loot: null, type: 'aid', win: !win }); if (!win) saved(w, w.p[h.owner], v, home, t); } // 派了援軍的玩家也看得到戰報
    if (foe && foe.npc && !me.npc && w.league === 2) { v.wary = t + hours(w, WARY.last); v.anti = a.mount / (a.all || 1); if (v.lord && me.host) me.host = Math.min(me.host, Math.max(t + hours(w, 3), (me.hosted || 0) + hours(w, HOST.rest))); if (!v.lord) { me.heat = { n: heatOf(w, me, t) + 1, t }; me.foray = Math.min(me.foray || 1e15, Math.max(t + hours(w, 1), (me.hit || 0) + hours(w, lull(w, me, t)))); } }
    if (foe && foe.npc && !me.npc) { if (win) grief(w, v, me, t, flew, took); else react(w, v, me, 'mock', t); } else if (foe && !foe.npc && home.npc && (!m.wave || rnd(w) < .2)) react(w, home, foe, win ? 'gloat' : 'sore', t, took);
    if (home.npc && v.npc) { w.war = (w.war || []).concat({ id: w.id++, t, fromId: home.id, toId: v.id, win, sent, guard, took }).slice(-8); } // 電腦互打的最近幾場，給地圖演出用
    if (down && v.lord && me.flags && !me.flags[v.lord]) { me.flags[v.lord] = 1; news(w, t, 'flag', `${home.name}奪下${v.name}的王旗`, v, home); pen(w, v, me, 'flag', t, 9e4); report(w, me.id, { ...base, type: 'note', text: `奪得${v.name}的王旗，目前 ${Object.keys(me.flags).length}/${LORDS.length} 面。${Object.keys(me.flags).length === LORDS.length ? '可以宣布獨立了。' : ''}` }); }
    if (down && v.lord && me.npc && !home.lord && !(me.flags && me.flags[v.lord])) { (me.flags ||= {})[v.lord] = 1; news(w, t, 'flag', `${home.name}奪下${v.name}的王旗`, v, home); }
    if (down && v.lord && me.flags) { if (w.league === 1 && Object.keys(me.flags).length === LORDS.length - 1) omen(w, me, home); hasten9(w, t); }
    if (win && !me.npc) favor(w, me, v, t); if (foe && foe.npc) avenge(w, v, me, t);
    if (flew && (v.lord || v.tier > 2 || !foe.npc || !me.npc || v.clan)) news(w, t, 'fall', `${v.name}被${home.name}打飛了`, { ...v, ...at }, home); // 小村莊互打太常見，不報
    if (win && foe && foe.hold) topple(w, foe, v, t);
    if (foe && foe.npc && !me.npc && v.tier > 1 && rnd(w) < (v.lord ? .8 : MOOD[v.mood].spite)) { foe.grudge = me.id; foe.next = Math.min(foe.next, t + hours(w, (.25 + rnd(w) * .75) * (v.mood === 'rash' ? .3 : 1))); } // 被打的村莊會來報復
    if (m.wave || m.host) w.m.splice(w.m.indexOf(m), 1); else { turnBack(w, m, t, at); if (flew) m.end = t + road * perk(home, 'home'); if (take) for (const u in take) m.u[u] = (m.u[u] || 0) + take[u]; } // 對方飛走了，回程仍照原來的距離
  }
  /* ---------- 核彈 ----------
     飛行中的核彈放在 w.nk，記下發射當時的目標位置；對方在命中前飛走就落空。at 是目標行軍的編號（戰術核彈）。 */
  const flying = v => !v.lord && v.tech && tech(v, 'siege6');
  /** 防空飛彈先打轟炸機，直接從 u 扣掉，回傳打下幾架 */
  function flak(w, v, u) { const n = v.npc || v.camp ? 0 : own(v, 'sam'); if (!n) return 0; const x = u.siege * Math.min(.9, n * (NUKE.flak + fx(v, 'flak'))), k = Math.min(u.siege, Math.floor(x) + (rnd(w) < x % 1 ? 1 : 0)); u.siege -= k; if (!u.siege) delete u.siege; return k; }
  /** 攔截率：每座各自有機會；核武時代的電腦村莊當作有兩座 */
  const shieldOf = (v, by) => { const n = v.npc ? v.age > 5 ? 2 : 0 : own(v, 'sam'), one = NUKE.sam + fx(v, 'sam'); return n ? Math.max(0, Math.min(NUKE.most, 1 - Math.pow(1 - one, n)) - fx(by, 'dodge')) : 0; };
  /** 核彈會炸死多少守軍（比例） */
  const coverOf = v => 1 - Math.min(.75, (v.npc ? v.age > 5 ? 1 : 0 : own(v, 'shelter')) * NUKE.cover + fx(v, 'lead'));
  function nukeWhy(w, p, v, o) {
    if (v.age < 6) return `需要${AGES[6]}`; if (!v.nuke) return '還沒有核彈'; if (!o || o.id === v.id) return '請選擇目標'; if (o.camp) return '核彈只能打村莊'; if (o.lord) return '領主有自己的防空網，核彈打不到，要靠部隊打贏';
    if (!reach(w, v, o, w.now)) return gate(w, ringOf(w, o)); if (safe(w, w.p[o.owner], w.now)) return '對方還在保護期'; return '';
  }
  function fire(w, v, o, t, m) {
    (w.nk ||= []).push({ id: w.id++, from: v.id, to: o.id, a: { x: v.x, y: v.y }, b: { x: o.x, y: o.y }, s: t, end: t + hours(w, NUKE.flight / (1 + fx(v, 'flight'))), at: m ? m.id : undefined }); w.p[v.owner].prot = 0;
  }
  /** 公憤：目標自己與附近的電腦村莊聯手報復，好感也會下降 */
  function outrage(w, p, v, o, t) {
    if (p.npc) return; const near = Object.values(w.v).filter(q => q.npc && !q.lord && q.tier > 1 && q !== o && reach(w, q, v, t)).sort((a, b) => dist(a, v) - dist(b, v)); for (const q of near.slice(0, 10)) nudge(w, q, p, t, -1);
    for (const q of [o, ...near.slice(0, NUKE.rage)]) { const k = q.owner && w.p[q.owner]; if (!k || !k.npc || q.lord) continue; if (q.calm) delete q.calm[p.id]; k.grudge = p.id; k.next = Math.min(k.next, t + hours(w, .5 + rnd(w) * 3)); }
  }
  function burst(w, n, t) {
    w.nk.splice(w.nk.indexOf(n), 1); const v = w.v[n.from], o = w.v[n.to], me = w.p[v.owner], foe = w.p[o.owner], base = { type: 'nuke', from: v.name, to: o.name, fromId: v.id, toId: o.id, boom: { x: n.b.x, y: n.b.y }, fa: [n.a.x, n.a.y], ta: [n.b.x, n.b.y] };
    const tell = x => { report(w, me.id, { ...base, ...x }); if (foe !== me) report(w, foe.id, { ...base, ...x, foe: 1 }); w.booms = (w.booms || []).filter(q => t - q.t < hours(w, 1)).concat({ id: w.id++, t, ...n.b, miss: x.miss === 'shot' ? 1 : 0, to: o.id }).slice(-6); };
    if (o.x !== n.b.x || o.y !== n.b.y) return tell({ win: false, miss: 'gone' });
    if (rnd(w) < shieldOf(o, v)) return tell({ win: false, miss: 'shot' });
    settle(w, o, t); const kill = Math.min(.95, NUKE.kill + fx(v, 'yield')) * coverOf(o), guard = { ...o.u }, lostD = lose(w, o.u, kill), hp = hpOf(o); let folk = 0;
    if (o.npc) { folk = Math.floor(o.folk * NUKE.folk * coverOf(o)); o.folk -= folk; }
    else { folk = Math.min(Math.max(0, o.p.length - 4), Math.round(o.p.length * NUKE.folk * coverOf(o))); for (let i = 0; i < folk; i++) o.p.splice(Math.floor(rnd(w) * o.p.length), 1); }
    o.hp = Math.min(hp, Math.max(NUKE.floor, hp - NUKE.hit)); o.rad = t + hours(w, NUKE.rad * (1 - fx(o, 'clean'))); o.scar = t; dirty(o); const down = Object.keys(lostD).reduce((s, u) => s + lostD[u] * UNIT[u].up, 0); me.stat.off += down; me.stat.nukes = (me.stat.nukes || 0) + 1;
    tell({ win: true, guard, lostD, folk, dent: hp - o.hp, hp: o.hp, rad: o.rad, rk: { d: ranksIn(o, guard) } });
    if (o.npc && !me.npc) grief(w, o, me, t, true, 0);
  }
  /** 戰術核彈：直接炸掉路上的一支領主大軍，不用等飛行 */
  function strike(w, p, v, m) {
    const from = w.v[m.from], sent = { ...m.u }, lostD = lose(w, m.u, Math.min(.95, NUKE.kill + fx(v, 'yield'))), k = (w.now - m.s) / Math.max(1, m.end - m.s), at = { x: from.x + (v.x - from.x) * k, y: from.y + (v.y - from.y) * k };
    if (!count(m.u)) w.m.splice(w.m.indexOf(m), 1); w.booms = (w.booms || []).concat({ id: w.id++, t: w.now, ...at }).slice(-6);
    report(w, p.id, { type: 'nuke', from: v.name, to: `${from.name}的大軍`, fromId: v.id, toId: from.id, boom: at, win: true, army: 1, guard: sent, lostD, rk: { d: ranksIn(from, sent) } }); p.stat.off += Object.keys(lostD).reduce((s, u) => s + lostD[u] * UNIT[u].up, 0);
  }
  /** 核武時代的電腦每隔幾天有一顆核彈：有仇先報仇，沒有就炸同樣強的電腦。玩家到了現代時代才會成為目標，而且全地圖幾天內最多挨一次 */
  function rogue(w, p, v, t, foe) {
    if (v.age < 6 || v.lord) return; if (!v.arm) { v.arm = t + hours(w, NUKE.rest * (.3 + rnd(w) * .7)); return; } if (v.arm > t) return;
    const ok = o => o.id !== v.id && !o.camp && !o.lord && !kin(w, v, o) && reach(w, v, o, t) && w.p[o.owner].prot <= t && !(w.nk || []).some(n => n.to === o.id), me = foe && !foe.npc ? w.v[foe.v] : null, calm = q => q.nuked && t - q.nuked < hours(w, NUKE.rest) || truce(v, q, t);
    const rich = Object.values(w.v).filter(o => ok(o) && (o.npc ? o.age > 3 : o.age > 4 && !calm(w.p[o.owner]))); const o = me && ok(me) && me.age > 4 && !calm(foe) ? me : rich.length ? rich[Math.floor(rnd(w) * rich.length)] : null; if (!o) return;
    v.arm = t + hours(w, NUKE.rest * (.8 + rnd(w) * .5)); const q = w.p[o.owner]; if (!q.npc) { q.nuked = t; report(w, q.id, { ...note(o, `警報！${v.name}朝你發射了核彈，約 ${Math.round(NUKE.flight / (1 + fx(v, 'flight')) * 60)} 分鐘後命中。`), siren: 1 }); } fire(w, v, o, t); news(w, t, 'nuke', `${v.name}朝${o.name}發射核彈`, o, v);
  }
  /* ---------- 王座：遷村、守城、獲勝 ---------- */
  /** 遷村抵達、下一波圍攻、守滿時間，三種時點都由 tick 叫進來 */
  /** 稱霸天下：九位領主向玩家稱臣（v.liege），路上的敵意部隊全部收兵，之後互不攻打 */
  const vassal = (v, p) => !!v.lord && v.liege === p.id;
  function homage(w, p, t) {
    const me = w.v[p.v], lords = Object.values(w.v).filter(v => v.lord); for (const v of lords) { v.liege = p.id; const q = w.p[v.owner]; if (q.grudge === p.id) q.grudge = null; } p.host = 0;
    w.m = w.m.filter(m => !(m.to === me.id && !m.back && w.v[m.from].lord)); for (const m of w.m) if (m.from === me.id && !m.back && w.v[m.to].lord) turnBack(w, m, t);
    if (lords.length) news(w, t, 'flag', `九位領主向${me.name}稱臣`, me);
  }
  function reign(w, p, t) {
    const v = w.v[p.v]; settle(w, v, t);
    if (p.trek) {
      const rival = Object.values(w.p).find(q => q !== p && (q.hold || q.won)); p.trek = null;
      if (rival) { RES.forEach((r, i) => { v.r[r] += THRONE.cost[i]; }); dirty(v); return report(w, p.id, note(v, '王座之丘已被別人佔領，遷村折返，費用退回。')); }
      regroup(w, v, t); p.old = { x: v.x, y: v.y }; v.x = w.hub.x; v.y = w.hub.y; p.hold = { s: t, end: t + hours(w, THRONE.hold), n: 0, next: t + hours(w, THRONE.gap) };
      return report(w, p.id, note(v, '村莊抵達王座之丘。各方勢力正在集結，守滿一天半就獲勝。'));
    }
    if (p.foray <= t && (!p.hold || p.foray < p.hold.next)) return foray(w, p, t);
    if (!p.hold) { // 領主征討
      if (safe(w, p, t)) { p.host = Math.max(p.prot, green(w, p) ? t + hours(w, 6) : 0); return; } // 保護期內不征討，順延
      const day = (t - p.born) / hours(w, 24), left = Object.values(w.v).filter(o => o.lord && !p.flags[o.lord]), foes = left.filter(o => reach(w, o, v, t) && !lacks(p, o).length), home = raider(w, v, foes); p.host = t + hours(w, HOST.gap); p.hosted = t; if (!left.length || p.won) { p.host = 0; return; } if (!home) return; if (relent(w, home, p, t)) return;
      const a = hostOf(pressure(v, day)) / atkMul(home), g = { sword: Math.ceil(a * .55 / 10), ram: Math.ceil(a * .45 / UNIT.ram.atk) }, trip = travelMs(w, home, v, g, home); // 來打玩家的部隊跟玩家出兵用同一個行軍公式
      w.m.push({ id: 'm' + w.id++, from: home.id, to: v.id, u: g, kind: 'raid', s: t, end: t + trip, back: false, loot: null, host: 1 }); succor(w, p, t); if (rnd(w) < .3) pen(w, home, p, 'host', t, 2e4);
      return report(w, p.id, note(v, `${home.name}發動征討，大軍約 ${Math.max(1, Math.round(trip / 60000))} 分鐘後抵達，攻擊力約 ${Math.round(hostOf(pressure(v, day)))}。`));
    }
    const h = p.hold; if (t >= h.end) { p.hold = null; p.won = t; news(w, t, 'flag', `${v.name}守住王座之丘，稱霸天下`, v); homage(w, p, t); return report(w, p.id, note(v, `守住王座之丘，${v.name}稱霸天下！九位領主全部稱臣，歷時 ${Math.max(1, Math.round((t - p.born) / DAY))} 天。`)); }
    const from = Object.values(w.v).filter(o => o.lord), home = from[h.n * 3 % from.length], a = surge(h.n) / atkMul(home), u = [{ sword: a / 10 }, { ram: a / UNIT.ram.atk }, { sword: a / 20, chariot: a / 82 }][h.n % 3], g = {}; for (const k in u) g[k] = Math.ceil(u[k]);
    w.m.push({ id: 'm' + w.id++, from: home.id, to: v.id, u: g, kind: 'assault', s: t, end: t + travelMs(w, home, v, g, home), back: false, loot: null, wave: h.n + 1 });
    h.n++; h.next = h.n < THRONE.waves ? t + hours(w, THRONE.gap) : h.end;
  }
  /** 誰會來打 v：衝動與愛打架的最常來，愛種田的少來；v 的部隊大半不在家時，奸詐的優先出手 */
  function raider(w, v, list) {
    const away = count(v.u) < soldiers(w, v) / 2, sly = list.filter(o => o.mood === 'sly'); if (away && sly.length) return sly[Math.floor(rnd(w) * sly.length)];
    const p = w.p[v.owner]; let x = rnd(w) * list.reduce((n, o) => n + itch(w, o, p, w.now), 0); return list.find(o => (x -= itch(w, o, p, w.now)) <= 0) || list[0];
  }
  /** 連續搶村莊的熱度（只在外圈階段累積）：每打一次加 1，每 cool 小時減半；越熱，附近村莊隔越短就來，最短 least 小時，兵力也越多，最多再加 most 倍 */
  const HEAT = { cool: 12, least: 1.5, most: 3 }, heatOf = (w, p, t) => p.heat ? p.heat.n * Math.pow(.5, (t - p.heat.t) / hours(w, HEAT.cool)) : 0, lull = (w, p, t) => Math.max(HEAT.least, FORAY.gap - heatOf(w, p, t) * 1.5), fury = (w, p, t) => 1 + Math.min(HEAT.most, heatOf(w, p, t) / 6);
  /** 來襲強度用的天數：玩得快的人照研究進度算（每 9 項研究算一天），不會打下一片還只來幾個民兵 */
  const pressure = (v, day) => Math.max(day, Math.min(day + 6, known(v) / 9));
  /** 附近的一般電腦村莊像玩家一樣來搶一次。人手不足時臨時徵召，回村就解散，不會讓肥羊越養越強 */
  function foray(w, p, t) {
    p.foray = t + hours(w, lull(w, p, t) + rnd(w) * lull(w, p, t)); if (safe(w, p, t)) { p.foray = Math.max(p.prot, t) + hours(w, rnd(w) * 8 + (green(w, p) ? 4 : 0)); return; }
    const gap = Math.min(hours(w, FORAY.rest), hours(w, lull(w, p, t))), wait = Math.max(p.hit ? p.hit + hours(w, lull(w, p, t)) : 0, p.host && p.host - t < gap ? p.host + gap : 0, p.host ? p.host - hours(w, HOST.gap) + gap : 0); if (wait > t) { p.foray = wait; return; } // 剛被打過，或領主快到、剛走，就晚點再來
    const v = w.v[p.v], near = Object.values(w.v).filter(o => o.npc && !o.lord && !kin(w, o, v) && reach(w, o, v, t)).sort((x, y) => dist(x, v) - dist(y, v)).slice(0, FORAY.near); if (!near.length) return;
    const o = raider(w, v, near); if (relent(w, o, p, t)) return; const day = (t - p.born) / hours(w, 24), all = Object.values(w.v).filter(q => q.npc && !q.lord), rich = known(o), might = all.length > 1 ? all.filter(q => q !== o && known(q) < rich).length / (all.length - 1) : .5; settle(w, o, t); // 研究越多的村莊帶來的部隊越強
    const a = hostOf(pressure(v, day)) * (FORAY.min + (rnd(w) + might) / 2 * (FORAY.max - FORAY.min)) * fury(w, p, t), g = { sword: Math.ceil(a * .6 / atkOf(o, 'sword')) }, n = Math.floor(a * .4 / atkOf(o, 'ram')); if (n) g.ram = n;
    const lent = {}; for (const u in g) { lent[u] = Math.max(0, g[u] - (o.u[u] || 0)); o.u[u] = (o.u[u] || 0) + lent[u]; }
    launch(w, w.p[o.owner], o, { to: v.id, kind: 'raid', units: g }); w.m[w.m.length - 1].lent = lent; succor(w, p, t);
    p.hit = t;
  }
  const SHIELD = 24; // 被打飛後保護幾小時
  /* 主堡耐久：滿 100，每被攻破一次就扣，歸零就飛走；花資源修復，修好前會著火。所有村莊一致，領主與電腦也一樣 */
  const KEEP = 100, HIT = { raid: 25, assault: 50 }, hpOf = v => v.hp == null ? KEEP : v.hp, MEND = 6; // MEND：電腦每幾小時修一次
  const fixCost = (v, n) => { const k = n / 25 * (v.npc ? v.tier : v.age); return [Math.ceil(20 * k), Math.ceil(30 * k), 0, 0]; };
  /** 主動飛隨時可用，付得起就能飛。價錢：全村村民都去採集時至少 3 小時的產量，四種資源平分。讓村民閒著不會變便宜 */
  const FLY = 3;
  function flyCost(w, v) {
    const all = v.p.length * yieldAt(v, { k: 'farm' }, 2) * w.speed * 60 * FLY, now = total(RES.map(r => Math.max(0, plan(w, v).r[r]))) * 60 * FLY;
    const n = Math.min(cap(v), Math.max(50, Math.ceil(Math.max(all, now) / RES.length / 5) * 5)); return RES.map(() => n);
  }
  /** 城鎮隨機飛到地圖別處：城內一切照舊，正在路上的敵軍撲空折返，自己在外的兵立刻回村 */
  function flee(w, p, v, hit, t) {
    const on = q => v.npc ? ringOf(w, q) === ringOf(w, v) : ringOf(w, q) === stage(w, t), s = freeSpot(w, 2.3, null, 0, on) || roomy(w, on) || freeSpot(w, 1, null, 0, on); if (!s) return false; // 電腦留在自己那一圈，玩家飛到已開放的地方
    for (const m of w.m.filter(m => m !== hit && m.to === v.id && !m.back)) { if (m.host) w.m.splice(w.m.indexOf(m), 1); else { turnBack(w, m, t); report(w, w.v[m.from].owner, note(w.v[m.from], `${v.name}已經遷走，部隊撲空折返。`)); } }
    regroup(w, v, t); v.x = s.x; v.y = s.y; if (hit) { v.hp = KEEP; if (!v.lord) p.prot = Math.max(p.prot, t + hours(w, SHIELD)); if (!p.npc) report(w, p.id, { ...note(v, '主堡耐久歸零，城鎮飛到新位置，保護半天。主堡已經修好，建築、村民與部隊都還在，在外的部隊也都回到村裡了。'), fly: 1 }); } return true;
  }
  const note = (v, text) => ({ type: 'note', from: v.name, fromId: v.id, to: v.name, toId: v.id, text });
  /** 守城失敗：退回原本的位置，王旗保留，過一段時間才能再遷 */
  function topple(w, p, v, t) {
    const s = p.old && !shut(w, p.old, t) && !Object.values(w.v).some(o => o !== v && o.x === p.old.x && o.y === p.old.y) ? p.old : seat(w, stage(w, t)); regroup(w, v, t); if (s) { v.x = s.x; v.y = s.y; }
    v.grit = Math.min(.32, (v.grit || 0) + .08); news(w, t, 'fall', `${v.name}失守王座，退回原地`, v); p.hold = null; p.old = null; p.wait = t + hours(w, THRONE.retry); w.m = w.m.filter(m => !(m.wave && m.to === v.id && !m.back)); report(w, p.id, note(v, `王座失守，村莊退回原地。王旗都還在，半天後可以再挑戰。守軍累積了經驗，防禦提高到 +${Math.round(v.grit * 100)}%。`));
  }
  const throneWhy = (w, p, v) => p.won ? '已經稱霸天下' : p.hold ? '正在守護王座' : p.trek ? '正在遷村' : stage(w) ? `還要 ${until(w, 0)}才開放` : v.age < 4 ? `需要${AGES[4]}` : Object.keys(p.flags).length < LORDS.length ? `還差 ${LORDS.length - Object.keys(p.flags).length} 面王旗` : known(v) < THRONE.known ? `需要完成 ${THRONE.known} 項研究` : p.wait > w.now ? '元氣還沒恢復' : Object.values(w.p).some(q => q.hold || q.won) ? '王座已有人佔領' : '';
  function smash(w, v, n, k) {
    if (v.lord) return null;
    if (v.npc) { if (n < 4 || v.tier < 2) return null; v.tier--; for (const r of RES) v.r[r] = Math.min(v.r[r], cap(v)); return [{ k: '村莊規模', n: 1 }]; }
    const out = {}; let f = n * 3 * k;
    while (f > 0) {
      const tow = v.b.filter(b => b.k === 'tower'), rest = v.b.filter(b => !['tower', 'center'].includes(b.k)), c = tow.length ? tow : rest;
      if (!c.length) break; const b = c[Math.floor(rnd(w) * c.length)], need = 6; if (f < need) break; f -= need; ruin(v, b); out[BUILD[b.k].name] = (out[BUILD[b.k].name] || 0) + 1;
    }
    follow(w, v); const l = Object.keys(out).map(k => ({ k, n: out[k] })); return l.length ? l : null;
  }
  function ruin(v, b) { v.b.splice(v.b.indexOf(b), 1); for (const p of v.p) if (p.j === b.i) { const t = b.w ? index(v).get(p.was) : null; if (t) p.j = t.i; else release(p, b); p.was = ''; } dirty(v); }
  function scout(w, m, home, v, me, foe, base, t) {
    const dogs = v.camp ? 0 : v.u.dog || 0, n = m.u.dog || 0, lost = Math.min(n, Math.round(n * Math.min(1, Math.pow(dogs / Math.max(1, n), 1.5) * .7)));
    m.u.dog = n - lost; me.stat.scouts++; const ok = m.u.dog > 0;
    if (ok) learn(w, home, v, {});
    report(w, me.id, { ...base, mine: v.mine, rk: { d: ranksIn(v, v.u) }, type: 'scout', win: ok, sent: { dog: n }, lostA: lost ? { dog: lost } : {}, see: ok ? { r: RES.map(r => Math.floor(v.r[r])), u: v.camp ? { wolf: Math.round(v.wolf) } : { ...v.u }, guard: guard(v), flat: flat(v), ore: v.mine ? oreOf(w, v, t) : null, hide: v.camp ? 0 : hidden(v), age: ageOf(v), known: v.tech ? known(v) : 0, folk: v.folk } : null });
    if (foe && lost) report(w, foe.id, { ...base, type: 'note', text: `你的${titleOf(v, 'dog')}發現了來自 ${home.name} 的偵察，趕走 ${lost} 名。` });
    turnBack(w, m, t);
  }

  /* ---------- 玩家指令 ---------- */
  const no = msg => ({ ok: false, msg }), yes = (msg, x) => ({ ok: true, msg, ...x });
  const int = n => Number.isSafeInteger(n) && n > 0 ? n : 0;
  const canPay = (v, c) => RES.every((r, i) => v.r[r] >= c[i]), pay = (v, c, s) => { RES.forEach((r, i) => { v.r[r] += c[i] * s; }); dirty(v); };
  const lack = (v, c) => '還缺 ' + RES.map((r, i) => c[i] > v.r[r] ? `${RES_NAME[r]} ${Math.ceil(c[i] - v.r[r])}` : '').filter(Boolean).join('、');
  /** 村民可以做的項目：費用、時間、是否解鎖。UI 與伺服器共用 */
  function item(v, b, t) {
    if (t === 'villager') return b.k === 'center' ? { name: '村民', cost: VILLAGER.cost, time: VILLAGER.time / (1 + fx(v, 'born')), pop: 1 } : null;
    if (t === 'age') { const a = AGE[v.age + 1]; return b.k === 'center' && a ? { name: '升級到' + AGES[v.age + 1], cost: a.cost, gift: a.gift, time: ageTime(v.age + 1), why: !own(v, a.need) ? `需要先蓋${BUILD[a.need].name}` : known(v) < a.tech ? `需要完成 ${a.tech} 項研究，目前 ${known(v)} 項` : '' } : null; }
    if (has(UNIT, t)) { const u = UNIT[t]; return u.at === b.k ? { name: titleOf(v, t), cost: costOf(v, t), time: u.time * gift(v, t, 'time') / DRILL / (1 + fx(v, { barracks: 'foot', pen: 'stable', workshop: 'works' }[u.at])), pop: u.up, why: v.age >= u.age ? '' : `需要${AGES[u.age]}` } : null; }
    if (t === 'nuke') return b.k === 'lab' ? { name: NUKE.name, cost: NUKE.cost, ore: oreNeed(v), time: NUKE.time / (1 + fx(v, 'nuke')), why: v.age < 6 ? `需要${AGES[6]}` : v.nuke ? '一次只能存 1 顆' : (v.ore || 0) < oreNeed(v) && !inQueue(v, t) ? `鈾不夠，還差 ${oreNeed(v) - (v.ore || 0)} 單位` : '' } : null;
    if (has(TECH, t)) { const x = TECH[t]; return x.at === b.k ? { name: x.name, cost: x.cost, time: studyTime(v, t), why: tech(v, t) ? '已研究' : v.age < x.age ? `需要${AGES[x.age]}` : x.need && !tech(v, x.need) && !inQueue(v, x.need) && !waiting(v).includes(x.need) ? `需要先研究${TECH[x.need].name}` : '' } : null; }
    return null;
  }
  const known = v => Object.keys(v.tech).filter(k => TECH[k]).length;
  /* 研究排程：同時進行 LABS 項，其餘在 v.tq 依序等候，前置還沒完成的先等著。排入時已付清，取消或做不了就全額退回 */
  const LABS = 2, PLAN = 2, running = v => v.b.flatMap(b => (b.q || []).filter(q => has(TECH, q.t)).map(q => ({ b, q }))), studying = v => running(v)[0]?.q || null, ready = (v, t) => !TECH[t].need || tech(v, TECH[t].need), waiting = v => v.tq || [];
  /** 前置研究已不在名單上的排程，退費移除 */
  function prune(v) {
    const ok = new Set(running(v).map(r => r.q.t)), keep = [];
    for (const t of waiting(v)) { const n = TECH[t].need; if (!tech(v, t) && (!n || tech(v, n) || ok.has(n))) { ok.add(t); keep.push(t); } else pay(v, TECH[t].cost, 1); } v.tq = keep;
  }
  /** 研究有空位時，接著開始排程裡前置已完成的下一項；沒有建築可用就退費換下一項 */
  function follow(w, v) {
    if (!waiting(v).length) return; prune(v);
    while (running(v).length < LABS) {
      const t = v.tq.find(t => ready(v, t)); if (!t) break; v.tq = v.tq.filter(k => k !== t); const b = v.b.filter(b => b.k === TECH[t].at && !b.w).sort((x, y) => x.q.length - y.q.length)[0];
      if (!b) { pay(v, TECH[t].cost, 1); prune(v); continue; } b.q.push({ t, s: v.at, ms: item(v, b, t).time * 1000 / w.speed });
    }
  }
  const inQueue = (v, t) => v.b.some(b => (b.q || []).some(q => q.t === t));
  /** 挑出 n 名適合調動的村民：先閒人，再從人最多的工作抽 */
  function pick(v, n, avoid, near) {
    const at = index(v), got = [], c = near ? mid(near) : null, d = p => { const t = at.get(p.j); return c && t ? dist(mid(t), c) : 0; };
    const idle = v.p.filter(p => !at.get(p.j)); got.push(...idle.slice(0, n));
    while (got.length < n) {
      const cr = {}; for (const p of v.p) { const t = at.get(p.j); if (got.includes(p) || !t || t.w || resOf(t) === avoid) continue; (cr[resOf(t)] = cr[resOf(t)] || []).push(p); }
      const g = Object.values(cr).sort((a, b) => b.length - a.length)[0]; if (!g) break; got.push(g.sort((a, b) => d(a) - d(b))[0]);
    }
    return got;
  }
  const hired = p => { delete p.n; delete p.no; };
  const chosen = (v, ids) => Array.isArray(ids) ? v.p.filter(p => ids.includes(p.i)) : [];
  /** 村裡還能調動的兵：已編入集結的要留著等出發 */
  const freeOf = (p, v, u) => Math.max(0, (v.u[u] || 0) - (p.muster && p.muster.u[u] || 0)), held = (p, v, u) => `${titleOf(v, u)}有 ${Math.min(v.u[u] || 0, p.muster.u[u])} 名編入集結，不能另外調動`;
  /** go 為真是集結本身出發，可以動用編入的兵 */
  function checkSend(w, p, v, a, go) {
    if (!has(KIND, a.kind)) return '請選擇任務'; if (green(w, p)) return `${AGES[1]}還不能出兵，升到${AGES[YOUNG]}就開放`; const to = has(w.v, a.to) ? w.v[a.to] : null;
    if (!to || to.id === v.id) return '請選擇目標'; if (!reach(w, v, to, w.now)) return gate(w, ringOf(w, to)); if (a.kind !== 'scout' && a.kind !== 'aid' && lacks(p, to).length) return `先打贏領主 1 到 ${GUARDS}，還差${lacks(p, to).map(i => LORDS[i - 1][0]).join('、')}`;
    if (w.m.filter(m => m.from === v.id).length >= 40) return '在外的車隊太多了';
    const g = cleanUnits(a.units); if (!count(g)) return '請選擇部隊';
    for (const u in g) { if (g[u] > (v.u[u] || 0)) return `${titleOf(v, u)}不夠`; if (!go && g[u] > freeOf(p, v, u)) return held(p, v, u); if ((a.kind === 'scout') !== !!UNIT[u].scout) return a.kind === 'scout' ? `偵察只能派${titleOf(v, 'dog')}` : `${titleOf(v, 'dog')}只能偵察`; }
    if (a.kind === 'aid') return !kin(w, v, to) ? '只能支援同盟的盟友' : w.p[to.owner].hold || w.p[to.owner].trek ? '對方正在守王座，外人進不去' : p.hold || p.trek ? '守王座時不能派援軍' : (q => q.size >= CLAN.team - 1 && !q.has(v.id))(guests(w, to)) ? `已經有 ${CLAN.team - 1} 隊援軍，連${to.name}最多 ${CLAN.team} 隊` : '';
    if (to.owner && a.kind !== 'scout' && safe(w, w.p[to.owner], w.now)) return '對方還在保護期'; if (vassal(to, p) && a.kind !== 'scout') return `${to.name}已向你稱臣`;
    return '';
  }
  function cleanUnits(s) { const g = {}; if (s && typeof s === 'object') for (const u of UIDS) { const n = has(s, u) ? int(s[u]) : 0; if (n && n < 1e5) g[u] = n; } return g; }
  function launch(w, p, v, a) {
    const to = w.v[a.to], g = cleanUnits(a.units); if (to.owner && a.kind !== 'scout' && a.kind !== 'aid') p.prot = 0; // 出手攻擊任何村莊就放棄保護，玩家與電腦一致
    for (const u in g) v.u[u] -= g[u]; dirty(v);
    w.m.push({ id: 'm' + w.id++, from: v.id, to: to.id, u: g, kind: a.kind, s: w.now, end: w.now + travelMs(w, v, to, g, v), back: false, loot: null });
  }
  /* 新年獎勵：看真實時間（扣掉快轉的 off），每個存檔領一次；教學中先不出現。獎勵是每種資源 each × 目前的時代，跟升級時代的獎勵一樣可以超過倉庫上限 */
  const FETE = { id: 2027, from: Date.parse('2027-01-01T00:00+08:00'), to: Date.parse('2027-01-08T00:00+08:00'), each: 100 };
  const gala = w => { const t = w.now - (w.off || 0); return t >= FETE.from && t < FETE.to; };
  const feteOf = (w, p, v) => { return p.npc || p.out || p.guide || p.fete === FETE.id || !gala(w) ? null : RES.map(() => FETE.each * v.age); };
  const ACT = {
    fete(w, p, v) { const g = feteOf(w, p, v); if (!g) return no('新年獎勵已經領過或已結束'); p.fete = FETE.id; RES.forEach((r, i) => { v.r[r] += g[i]; }); dirty(v); return yes('新年獎勵已入庫'); },
    place(w, p, v, a) {
      if (!has(BUILD, a.k) || a.k === 'center') return no('沒有這種建築');
      const d = BUILD[a.k]; if (v.age < d.age) return no(`需要${AGES[d.age]}`);
      if (atMax(v, a.k)) return no(a.k === 'house' && v.age < 4 ? `這個時代最多 ${maxOf(v, a.k)} 棟農舍` : `${d.name}最多 ${d.max} 座`);
      if (v.b.filter(b => b.w).length > 60) return no('工地太多了，先等一些完工');
      if (!canPlace(v, a.k, a.x, a.y)) return no('這裡不能蓋');
      if (!canPay(v, d.cost)) return no(lack(v, d.cost));
      pay(v, d.cost, -1); const b = { i: 'b' + v.id2++, k: a.k, x: a.x, y: a.y, w: d.time, q: [] }; v.b.push(b);
      let who = chosen(v, a.ids); if (!who.length) { const on = v.p.filter(q => { const o = v.b.find(e => e.i === q.j); return o && o.w; }); who = on.length >= 2 ? [] : pick(v, 2, null, b); }
      for (const q of who) { if (index(v).get(q.j) && !v.b.some(o => o.i === q.j && o.w)) q.was = q.j; q.j = b.i; hired(q); }
      dirty(v); return yes(`${d.name}開工`);
    },
    /** 幫自己的城鎮改名，不能跟別的村莊同名；帳號不受影響 */
    name(w, p, v, a) {
      const n = typeof a.name === 'string' ? cleanName(a.name) : ''; if (!n) return no('請輸入城鎮名稱'); if (n === v.name) return no('跟現在的名稱一樣');
      if (Object.values(w.v).some(o => o !== v && o.name.toLowerCase() === n.toLowerCase())) return no('已經有村莊叫這個名字');
      v.name = p.name = n; return yes(`城鎮改名為${n}`);
    },
    /** 舊存檔免費選一次種族，進度照舊；選過就不能再換 */
    race(w, p, v, a) { if (v.race) return no('你已經選過種族'); if (!has(RACES, a.r)) return no('沒有這個種族'); v.race = a.r; dirty(v); return yes(`你的城鎮成為${RACES[a.r].name}`); },
    /** 免費搬移建築，領主廳除外；施工、排程、研究與裡面的村民都照舊 */
    move(w, p, v, a) {
      const b = v.b.find(o => o.i === a.b); if (!b) return no('找不到這座建築'); if (b.k === 'center') return no('領主廳不能搬移');
      if (!canPlace(v, b.k, a.x, a.y, gridFor(v, b.i))) return no('這裡放不下');
      b.x = a.x; b.y = a.y; dirty(v); return yes(`${nameOf(b.k, v.age)}搬好了`);
    },
    raze(w, p, v, a) {
      const b = v.b.find(o => o.i === a.b); if (!b || b.k === 'center') return no('這座不能拆');
      if (b.q && b.q.length) return no('先取消裡面的排程'); if (!b.w && own(v, b.k) < 2 && waiting(v).some(t => TECH[t].at === b.k)) return no('先取消排程中的研究');
      const f = b.w ? 1 : .5; pay(v, BUILD[b.k].cost.map(c => Math.floor(c * f)), 1); ruin(v, b); return yes(b.w ? '已取消，資源全數退回' : '已拆除，退回一半資源');
    },
    make(w, p, v, a) {
      const b = v.b.find(o => o.i === a.b); if (!b || b.w) return no('建築還沒完工');
      const it = typeof a.t === 'string' ? item(v, b, a.t) : null; if (!it) return no('這裡不能做這件事'); if (it.why) return no(it.why);
      const once = !it.pop, plan = has(TECH, a.t) && (running(v).length >= LABS || !ready(v, a.t)); if (once && inQueue(v, a.t)) return no('已經在進行中'); if (waiting(v).includes(a.t)) return no('已經排入研究'); if (plan && waiting(v).length >= PLAN) return no(`研究最多排 ${PLAN} 項`);
      const n = once ? 1 : int(a.n) || 1; if (once && !plan && lane(b, line(a.t)).length >= QMAX) return no('排程已滿'); // 練兵與培育村民不限排隊，只看人口與資源
      if (it.pop && popUsed(w, v) + it.pop * n > popCap(v)) return no(popFull(v) ? v.age < 4 ? '人口已達這個時代的上限' : '人口已達上限' : '人口已滿，先蓋農舍');
      const c = it.cost.map(x => x * n); if (!canPay(v, c)) return no(lack(v, c)); pay(v, c, -1); if (it.ore) v.ore -= it.ore;
      if (plan) { v.tq = [...waiting(v), a.t]; return yes(`${it.name}已排入研究，資源先扣除`); }
      for (let i = 0; i < n; i++) b.q.push({ t: a.t, s: w.now, ms: it.time * 1000 / w.speed, ...(it.ore ? { ore: it.ore } : {}) });
      return yes(it.pop ? `開始培訓 ${n} 名${it.name}` : `${it.name}開始進行`);
    },
    unmake(w, p, v, a) {
      const b = v.b.find(o => o.i === a.b), l = b ? lane(b, +a.line || 0) : [], q = a.t ? l.find(q => q.t === a.t) : l.pop(); if (!q) return no('沒有排程');
      const it = item(v, b, q.t); b.q.splice(b.q.indexOf(q), 1); if (it) pay(v, it.cost, 1); if (q.ore) v.ore = (v.ore || 0) + q.ore; follow(w, v); return yes('已取消，資源全數退回');
    },
    /** 取消排程中的研究；靠它當前置的也一起退 */
    unplan(w, p, v, a) {
      if (!waiting(v).includes(a.t)) return no('沒有這項排程'); v.tq = v.tq.filter(t => t !== a.t); pay(v, TECH[a.t].cost, 1); prune(v); return yes('已取消，資源全數退回');
    },
    /** 指派村民到樹、礦、農田或工地。ids 指定人選，否則由 n 名就近的人去；坐滿時自動排到旁邊 */
    job(w, p, v, a) {
      const t = typeof a.to === 'string' ? index(v).get(a.to) : null; if (!t) return no('找不到目標');
      const site = !!t.w, r = site ? null : resOf(t); if (!site && !r) return no('這裡沒有工作');
      let who = chosen(v, a.ids); if (!who.length) who = pick(v, clamp(int(a.n) || 1, 1, 50), r, t); if (!who.length) return no('沒有可調動的村民');
      let n = 0; for (const q of who) q.j = q.j === t.i ? '' : q.j;
      for (const q of who) { let o = busy(v, t) < slots(t) ? t : site ? null : findWork(v, r, t); if (!o) continue; if (site) q.was = q.j || q.was; else { q.was = ''; q.res = r; } q.j = o.i; hired(q); n++; }
      dirty(v); return n ? yes(site ? `${n} 名村民前往施工` : `${n} 名村民去採${RES_NAME[r]}`) : no('位置都滿了');
    },
    /** 資源人力加減：d 為 1 或 -1 */
    shift(w, p, v, a) {
      if (!RES.includes(a.r)) return no('沒有這種資源'); const at = index(v);
      if (a.d === -1) { const q = v.p.filter(o => { const t = at.get(o.j); return t && !t.w && resOf(t) === a.r; }).pop(); if (!q) return no('沒有人在做這件事'); release(q, at.get(q.j)); q.res = ''; q.no = a.r; dirty(v); return yes(); }
      const t0 = findWork(v, a.r); if (!t0) return no(a.r === 'grain' ? '沒有空位，先蓋農田' : a.r === 'wool' ? '沒有空位，先蓋牧羊場' : '附近採完了，等它長回來');
      const q = pick(v, 1, a.r)[0]; if (!q) return no('沒有可調動的村民'); q.j = t0.i; q.res = a.r; q.was = ''; hired(q); dirty(v); return yes();
    },
    rally(w, p, v, a) { if (a.r !== '' && !RES.includes(a.r)) return no('沒有這種資源'); v.rally = a.r; return yes(a.r ? `新村民會去採${RES_NAME[a.r]}` : '新村民會等你指派'); },
    trade(w, p, v, a) {
      const n = int(a.n); if (!own(v, 'market')) return no('需要先蓋市集');
      if (!RES.includes(a.a) || !RES.includes(a.b) || a.a === a.b) return no('請選兩種不同的資源'); if (!n || v.r[a.a] < n) return no('資源不足');
      const got = Math.min(Math.floor(n * rate(v)), Math.floor(cap(v) - v.r[a.b])); if (n * rate(v) < 1) return no(`數量太少，至少要付出 ${Math.ceil(1 / rate(v))}`); if (got <= 0) return no('倉庫放不下了');
      v.r[a.a] -= Math.min(n, Math.ceil(got / rate(v))); v.r[a.b] += got; dirty(v); return yes(`換到 ${got} ${RES_NAME[a.b]}`);
    },
    /** 出兵只有掠奪和偵察，打領主也一樣 */
    /** 把駐守在盟友那裡的援軍叫回來 */
    recall(w, p, v, a) { const o = has(w.v, a.to) ? w.v[a.to] : null; if (!o || !(o.aid || []).some(g => g.from === v.id)) return no('那裡沒有你的援軍'); home(w, o, w.now, g => g.from === v.id); dirty(o); return yes('援軍開始返回'); },
    /** 請駐守在自己村裡的盟友援軍先回去；集結中的盟友不算，那要用取消集結 */
    sendHome(w, p, v, a) { const at = g => g.from === a.from && !g.join; if (!(v.aid || []).some(at)) return no('這支援軍已經不在村裡'); home(w, v, w.now, at); return yes('盟友的援軍開始返回'); },
    send(w, p, v, a) { if (a.kind === 'aid') { const e = checkSend(w, p, v, a); if (e) return no(e); launch(w, p, v, a); return yes('援軍出發'); } if (a.kind !== 'scout') a = { ...a, kind: 'raid' }; const e = checkSend(w, p, v, a); if (e) return no(e); const o = w.v[a.to]; if (kin(w, v, o) && a.kind !== 'scout') { if (!a.sure) return no('對方是你的盟友，攻擊會被同盟除名'); leave(w, p, w.now, o); } launch(w, p, v, a); return yes(`${KIND[a.kind]}部隊出發`); },
    /** 集結：to 與 units 發起；now 現在出發；off 取消 */
    muster(w, p, v, a) {
      if (a.off || a.now) { if (!p.muster) return no('目前沒有集結'); if (a.off) { disband(w, p, w.now); return yes('集結取消，盟友回家了'); } if (!joined(w, p).length) return no('盟友還沒有到'); const e = depart(w, p, w.now); return e ? no(e) : yes('集結部隊出發'); }
      if (!p.clan) return no('先加入同盟才能集結'); if (p.muster) return no('一次只能發起一場集結'); if (p.hold || p.trek) return no('守王座時不能集結');
      const s = { to: a.to, kind: 'raid', units: a.units }, e = checkSend(w, p, v, s); if (e) return no(e); const to = w.v[a.to]; if (to.camp) return no('集結只能攻打玩家或領主'); if (kin(w, v, to)) return no('不能集結攻打盟友');
      const can = levy(w, p, w.now).filter(q => !q.why).sort((a, b) => b.atk - a.atk), men = (Array.isArray(a.men) ? can.filter(q => a.men.includes(q.id)) : can).slice(0, CLAN.team - 1); if (!can.length) return no('目前沒有盟友能來'); if (!men.length) return no('至少選一位盟友'); const id = 'g' + w.id++; p.muster = { id, to: to.id, u: cleanUnits(a.units), s: w.now };
      for (const q of men) { const o = w.v[q.id]; for (const k in q.u) o.u[k] -= q.u[k]; dirty(o); o.rest = w.now + hours(w, CLAN.rest); w.m.push({ id: 'm' + w.id++, from: o.id, to: v.id, u: q.u, kind: 'aid', join: id, s: w.now, end: w.now + q.ms, back: false, loot: null }); }
      return yes(`${men.length} 位盟友正趕來集結`);
    },
    /** 發射核彈：to 是村莊；有戰術核彈時，at 可以是正朝自己來的領主大軍 */
    nuke(w, p, v, a) {
      if (a.at != null) { if (!v.nuke) return no('還沒有核彈'); if (!tech(v, 'tact')) return no('需要先研究戰術核彈'); const m = w.m.find(m => m.id === a.at && m.to === v.id && !m.back && (m.wave || m.host)); if (!m) return no('找不到這支大軍'); v.nuke = 0; strike(w, p, v, m); return yes('戰術核彈命中大軍'); }
      const o = has(w.v, a.to) ? w.v[a.to] : null, e = nukeWhy(w, p, v, o); if (e) return no(e); if (kin(w, v, o)) { if (!a.sure) return no('對方是你的盟友，發射會被同盟除名'); leave(w, p, w.now, o); } v.nuke = 0; fire(w, v, o, w.now); news(w, w.now, 'nuke', `${v.name}朝${o.name}發射核彈`, o, v); outrage(w, p, v, o, w.now); if (!w.p[o.owner].npc) report(w, o.owner, { ...note(o, `警報！${v.name}朝你發射了核彈。`), siren: 1 }); return yes('核彈升空');
    },
    /** 解散部隊或村民，騰出人口 */
    dismiss(w, p, v, a) {
      const n = int(a.n); if (!n) return no('請填數量');
      if (a.u === 'villager') { if (v.p.length - n < 4) return no('至少要留 4 名村民'); const at = index(v); v.p.sort((x, y) => !!at.get(x.j) - !!at.get(y.j)); v.p.splice(0, n); dirty(v); return yes(`${n} 名村民離開村莊`); }
      if (!has(UNIT, a.u) || (v.u[a.u] || 0) < n) return no('村裡沒有這麼多'); if (n > freeOf(p, v, a.u)) return no(held(p, v, a.u)); v.u[a.u] -= n; dirty(v); return yes(`解散 ${n} 名${titleOf(v, a.u)}`);
    },
    /** 花資源修主堡；一次修一格（25），all 是全部修好 */
    repair(w, p, v, a) {
      const lost = KEEP - hpOf(v), n = a.all ? lost : Math.min(25, lost); if (n <= 0) return no('主堡沒有受損');
      const c = fixCost(v, n); if (!canPay(v, c)) return no(lack(v, c)); pay(v, c, -1); v.hp = hpOf(v) + n; dirty(v); return yes(v.hp >= KEEP ? '主堡修好了' : `主堡修到 ${v.hp}`);
    },
    /** 付資源，隨機飛到地圖別處 */
    fly(w, p, v) {
      const c = flyCost(w, v); if (!canPay(v, c)) return no(lack(v, c));
      const hold = p.hold, n0 = count(v.u); if (hold) w.m = w.m.filter(m => !(m.wave && m.to === v.id && !m.back)); // 守王座時飛走等於放棄王座，圍攻散去，王旗保留
      if (!flee(w, p, v, null, w.now)) return no('地圖上沒有空地了'); if (hold) { p.hold = null; p.old = null; } pay(v, c, -1); dirty(v); return yes((hold ? '放棄王座，城鎮飛到新的位置了' : '城鎮飛到新的位置了') + (count(v.u) > n0 ? '，在外的部隊都回來了' : ''));
    },
    /** 遷村到王座之丘 */
    throne(w, p, v) {
      const e = throneWhy(w, p, v); if (e) return no(e); if (!canPay(v, THRONE.cost)) return no(lack(v, THRONE.cost)); pay(v, THRONE.cost, -1);
      regroup(w, v, w.now); p.prot = 0; p.trek = { s: w.now, end: w.now + hours(w, THRONE.trek) }; home(w, v, w.now); news(w, w.now, 'flag', `${v.name}宣布獨立，前往王座之丘`, v); return yes('宣布獨立！全村啟程前往王座之丘');
    },
    quest(w, p, v) {
      const q = task(v, p); if (!q || q.age > v.age || !q.ok(v, p)) return no('任務還沒完成'); p.quest++; if (!q.gift) return yes();
      RES.forEach((r, i) => { v.r[r] = Math.max(v.r[r], Math.min(cap(v), v.r[r] + q.gift[i])); }); dirty(v); return yes(p.guide ? `獲得${RES.map((r, i) => q.gift[i] ? ` ${RES_NAME[r]} ${q.gift[i]}` : '').join('')}` : '獎勵已入庫');
    },
    /** 看完介面講解，換下一步 */
    told(w, p, v) { const q = task(v, p); if (!q || !p.guide || !q.go.startsWith('see:')) return no('現在沒有講解'); p.quest++; return yes(); },
    /** 新手獎勵：教學裡的每一項研究開始後，都可以免費直接完成 */
    rush(w, p, v) {
      const q = task(v, p), t = q && p.guide && q.rush ? q.go.split(':')[1] : ''; if (!t || tech(v, t) || !asked(v, t)) return no('現在不能直接完成');
      for (const b of v.b) if (b.q) b.q = b.q.filter(o => o.t !== t); v.tq = waiting(v).filter(k => k !== t); v.tech[t] = 1; dirty(v); follow(w, v); return yes(`${TECH[t].name}研究完成`);
    },
    /** 跳過新手教學：所有按鈕打開，任務照樣可以領 */
    skip(w, p) { p.guide = 0; return yes('教學已關閉'); },
    /** 寄信給任何村莊；電腦看完內容，過一會兒照個性回信 */
    mail(w, p, v, a) {
      const o = has(w.v, a.to) ? w.v[a.to] : null, x = Talk.clean(a.x); if (!o || o.camp || o === v) return no('找不到收信的村莊'); if (o.npc && shut(w, o)) return no(gate(w, ringOf(w, o))); if (!x) return no('信裡還沒寫字');
      p.sent = (p.sent || []).filter(t => w.now - t < 6e5); if (p.sent.length >= 30) return no('信使跑不動了，過幾分鐘再寄'); p.sent.push(w.now); letter(w, p.id, o.id, x, 1, w.now);
      if (!o.npc) letter(w, o.owner, v.id, x, 0, w.now); else { const d = (w.due || []).find(d => d.from === o.id && d.to === p.id && d.re), re = sway(w, o, p, x, w.now); if (d) d.kind = re; else pen(w, o, p, re, w.now, 6000 + rnd(w) * 14000); if (!d) w.due[w.due.length - 1].re = 1; }
      return yes('信已寄出');
    },
    /** 接受或婉拒邀請、退出同盟 */
    join(w, p, v, a) {
      const f = p.offer, c = f && w.clans && w.clans[f.c]; if (!c || f.until <= w.now) { p.offer = null; return no('這個邀請已經過期'); } if (a.no) { p.offer = null; p.asked = w.now; return yes('已婉拒邀請'); }
      if (p.clan) return no('先退出目前的同盟'); if ((w.nk || []).some(n => n.from === v.id && (w.v[n.to] || {}).clan === c.id)) return no('你的核彈正飛向這個同盟，落地後才能加入'); enlist(w, p, c, w.now); return yes(`已加入${c.name}`);
    },
    quit(w, p, v) { const c = clanOf(w, v); if (!c) return no('你沒有加入同盟'); leave(w, p, w.now); return yes(`已退出${c.name}`); },
    open(w, p, v, a) { const all = w.mail && w.mail[p.id] || {}, l = a.to === undefined ? Object.values(all).flat() : has(all, a.to) ? all[a.to] : []; for (const q of l) delete q.fresh; return yes(); },
    /** 看過獲勝畫面，下次進遊戲不再自動打開 */
    hail(w, p) { if (p.won) p.hailed = 1; return yes(); },
    read(w, p, v, a) { for (const r of w.rep[p.id]) if (a.id === undefined || r.id === a.id) r.fresh = false; return yes(); },
  };
  function act(w, pid, a) {
    const p = has(w.p, pid) ? w.p[pid] : null; if (!p || p.npc || !a || !has(ACT, a.type)) return no('無效的指令'); if (p.out) return no('你已經被淘汰');
    const v = w.v[p.v]; settle(w, v, w.now); const out = ACT[a.type](w, p, v, a); autoWork(v); return out;
  }

  /* ---------- 電腦村莊的研究：時代門檻、費用與同時兩項都跟玩家一樣，研究時間也一樣，只差在勤快程度 ---------- */
  // TALENT 每列是 [最後走到的時代, 占全體的累計比例]；PACES 是該類村莊花在研究上的時間比例（下限與上下幅度）
  const TALENT = [[6, .06], [5, .14], [4, .38], [3, .8], [2, 1]], PACES = [0, 0, [.3, .2], [.45, .2], [.6, .2], [.75, .1], [.95, .05]];
  const SPARE = .3; // 研究不動用的存糧，占小倉的比例：剛被搶過的村莊會先停下研究；至少留得起一名農民的錢，窮村才長得大
  const ageOf = v => v.lord ? 4 : v.age;
  /** 決定每個電腦村莊的資質：規模大的、聰明的較有機會是強者，能到最高的核武時代只有 6%（至少一村）。整批補進舊存檔的照同樣比例，零星加入的都是弱小的新村 */
  function talent(w) {
    const all = Object.values(w.v).filter(v => v.npc && !v.lord), fresh = all.filter(v => !v.top); if (!fresh.length) return;
    const first = fresh.length === all.length || fresh.length > 5, best = Math.max(1, Math.round(all.length * TALENT[0][1])) - all.filter(v => v.top === 6).length, luck = new Map(fresh.map(v => [v, v.tier + MOOD[v.mood].wit + rnd(w) * 4])); fresh.sort((a, b) => luck.get(b) - luck.get(a));
    fresh.forEach((v, i) => { v.top = !first ? 2 + (rnd(w) < .5) : i < best ? 6 : TALENT.slice(1).find(q => (i + 1) / fresh.length <= q[1])[0]; const p = PACES[v.top]; v.zeal = p[0] + rnd(w) * p[1]; });
  }
  const WAR = ['atk', 'def', 'fAtk', 'fDef', 'mAtk', 'mDef', ...UIDS], CROP = [...RES, 'farm', 'pack', 'walk'];
  /** 電腦也領新手任務獎勵：總額跟玩家的任務一樣，分批領，手上低於小倉容量才領 */
  const PURSE = RES.map((_, i) => PAID.reduce((n, q) => n + q.gift[i], 0));
  function allowance(v) { if (v.lord) return; const b = v.purse ||= PURSE.slice(); RES.forEach((r, i) => { const n = Math.min(b[i], Math.max(0, chest(v) - v.r[r])); b[i] -= n; v.r[r] += n; }); }
  /** 推進研究，費用照進度從村裡的資源扣，付不出來就慢下來。gift 為真時不收費，用來讓舊存檔的電腦村莊補上進度 */
  function research(w, v, t, gift) {
    const dt = (t - v.seen) / 1000 * w.speed * v.zeal; if (!(dt > 0)) return; v.seen = t;
    const up = AGE[v.age + 1]; if (up && v.age < v.top && known(v) >= up.tech && !v.lab.some(q => q.t === 'age')) v.lab.push({ t: 'age', left: ageTime(v.age + 1) });
    while (v.lab.filter(q => q.t !== 'age').length < LABS) {
      let open = Object.keys(TECH).filter(k => TECH[k].age <= v.age && !v.tech[k] && ready(v, k) && !v.lab.some(q => q.t === k)); if (!open.length) break;
      const m = MOOD[v.mood], x = rnd(w), like = x < m.arms ? WAR : x < m.arms + m.farm ? CROP : null, some = like ? open.filter(k => Object.keys(TECH[k].fx).some(f => like.includes(f))) : []; if (some.length) open = some;
      const k = open[Math.floor(rnd(w) * open.length)]; v.lab.push({ t: k, left: TECH[k].time });
    }
    for (const q of v.lab.slice().sort((a, b) => (b.t === 'age') - (a.t === 'age'))) { // 先付升時代的費用，研究變快後才不會把資源吃光、卡在原地
      const x = q.t === 'age' ? up : TECH[q.t]; let go = Math.min(q.left, dt * (q.t === 'age' ? 1 : quickOf(q.t) * (1 + fx(v, 'study'))));
      if (!gift) { const c = x.cost.map(n => n * go / (q.t === 'age' ? ageTime(v.age + 1) : x.time)), keep = Math.max(chest(v) * SPARE, ...VILLAGER.cost.map(n => n * 1.3)), k = RES.reduce((m, r, i) => c[i] > 0 ? Math.min(m, Math.max(0, v.r[r] - keep) / c[i]) : m, 1); go *= k; RES.forEach((r, i) => { v.r[r] = Math.max(0, v.r[r] - c[i] * k); }); }
      q.left -= go; if (q.left > 1e-6) continue; v.lab.splice(v.lab.indexOf(q), 1); if (q.t === 'age') { v.age++; RES.forEach((r, i) => { v.r[r] = Math.min(cap(v), v.r[r] + AGE[v.age].gift[i]); }); first(w, v); } else { v.tech[q.t] = 1; sums.delete(v); }
    }
  }
  /** 電腦村莊還不會研究的舊存檔：從開局補算到現在 */
  function school(w) {
    for (const v of Object.values(w.v)) if (v.npc && !v.mood) { v.mood = mood(w); v.folk = folkMax(v); }
    const old = Object.values(w.v).filter(v => v.npc && !v.lord && !v.tech); for (const v of old) { v.age = 1; v.tech = {}; v.lab = []; v.seen = w.epic; delete v.war; }
    talent(w); for (const v of old) for (let t = w.epic; t < w.now;) { t = Math.min(w.now, t + 36e5); research(w, v, t, 1); }
  }

  /* ---------- 電腦村莊：2 級以上會出來車別人，3 級以上會打玩家 ---------- */
  function think(w, p, t) {
    const v = w.v[p.v]; p.next = t + (4 + rnd(w) * 5) * 60000 / w.speed; settle(w, v, t); if (v.aid) home(w, v, t, g => g.end && g.end <= t); allowance(v);
    if (v.lord) { v.war = Math.min(1, (t - w.epic) / hours(w, 24 * 33)); if (!v.lab) Object.assign(v, { age: 4, top: 4, tech: {}, lab: [], zeal: PACES[6][0], seen: t }); } research(w, v, t); // 領主停在王國時代，跟玩家一樣從第一項開始研究，舊存檔從更新後開始；另外武備逐日精良，33 天後攻擊加倍
    if (!v.lord && v.tier < 5 && (v.ups || 0) < 2 && t > w.epic + hours(w, 180 * ((v.ups || 0) + 1))) { v.tier++; v.ups = (v.ups || 0) + 1; } // 電腦村莊每 7 天半壯大一級，最多兩級
    if (!v.lord && hpOf(v) < KEEP && t >= (p.mend || 0)) { const c = fixCost(v, 25); if (canPay(v, c)) { pay(v, c, -1); v.hp = Math.min(KEEP, hpOf(v) + 25); p.mend = t + hours(w, MEND); } } // 電腦也要花自己的資源修主堡
    const grudge = p.grudge && w.p[p.grudge] ? w.p[p.grudge] : null; p.grudge = null; rogue(w, p, v, t, grudge);
    const M = MOOD[v.mood]; if (v.tier < 2 || w.m.filter(m => m.from === v.id && !m.wave && !m.host).length >= M.team || !grudge && rnd(w) > M.act) return;
    // 守王座時圍攻大軍由領主派出，其他村莊照平常的頻率出手，不受影響
    const open = o => { const q = w.p[o.owner]; return o.id !== v.id && !o.camp && !kin(w, v, o) && reach(w, v, o, t) && !(o.lord && v.npc && count(o.u) < lordMen(o) * .7) && !(v.lord && q.hold) && !(v.liege && (o.id === w.p[v.liege].v || kin(w, o, w.v[w.p[v.liege].v]))) && !safe(w, q, t) && !(q.flags && q.flags[v.lord]); };
    const force = share => { const g = {}; for (const u of ['sword', 'ram']) { const n = Math.floor((v.u[u] || 0) * share); if (n) g[u] = n; } return g; };
    let o = grudge && open(w.v[grudge.v]) ? w.v[grudge.v] : null;
    if (!o) {
      const g = force(.5), a = power(g, v), near = Object.values(w.v).filter(c => open(c) && dist(c, v) <= w.size * .4 && !w.m.some(m => m.to === c.id && !m.back && m.kind !== 'aid'));
      const rich = v.tier < 3 || v.lord ? [] : near.filter(c => !w.p[c.owner].npc && !truce(v, w.p[c.owner], t) && w.p[c.owner].hit < t - hours(w, [0, 16, 14, 12, 12, 12, 12][c.age])), club = clanOf(w, v), soft = near.filter(c => w.p[c.owner].npc && defence(c, a) < a.all * M.nerve), foes = club && club.foe ? soft.filter(c => c.clan === club.foe) : [], weak = (foes.length ? foes : soft).sort(v.mood === 'sly' ? (x, y) => count(x.u) - count(y.u) : (x, y) => total(RES.map(r => y.r[r])) - total(RES.map(r => x.r[r]))).slice(0, v.mood === 'wise' ? 1 : v.mood === 'rash' ? 99 : 3), c = rich.length && rnd(w) < .7 ? rich : weak; if (!c.length) return; o = c[Math.floor(rnd(w) * c.length)]; // 電腦也挑最肥的三村下手
    }
    const foe = w.p[o.owner]; if (v.lord && !foe.npc) return; // 領主只發動征討，不另外來搶
    if (foe.npc) { const s = { to: o.id, kind: 'raid', units: force(.5) }; if (!checkSend(w, p, v, s)) { launch(w, p, v, s); const c = clanOf(w, o); if (c && Object.values(w.p).some(q => !q.npc && q.clan === c.id)) succor(w, foe, t); } return; }
    // 打玩家：先估對方現在的守備，派剛好打得贏的兵力；打不贏就不送死
    settle(w, o, t); const most = [0, 5, 10, 18, 30, 30, 30][o.age], all = force(.8), n = count(all), a = power(all, v), need = defence(o, a) * 1.1, k = Math.min(1, most * (grudge ? 2 : 1) / Math.max(1, n), Math.max(.25, need / Math.max(1, a.all)));
    if (v.mood === 'sly' && count(o.u) > soldiers(w, o) * .5 && rnd(w) > .2) return; // 等對方部隊出門
    if (n < 3 || v.mood !== 'rash' && a.all * Math.min(1, most * (grudge ? 2 : 1) / n) < need * (grudge ? .85 : .6) && rnd(w) > .3) return;
    const g = {}; for (const u in all) g[u] = Math.min(v.u[u], Math.ceil(all[u] * k)); const s = { to: o.id, kind: 'raid', units: g }; if (checkSend(w, p, v, s)) return; if (!grudge && relent(w, v, foe, t)) return; foe.hit = t; launch(w, p, v, s); succor(w, foe, t);
  }

  /* ---------- 玩家看得到的資訊 ---------- */
  const fame = (w, v) => (v.npc ? v.folk : v.p.length) + soldiers(w, v);
  /** 晉級名次與倒數；進了正中央就沒有了 */
  function heat(w, p, v) { if (!w.league || p.out) return null; const l = order(w, w.league), to = w.league - 1, end = opensAt(w, to); return { ring: w.league, to: RING[to], from: RING[to + 1], n: PASS[to], end, rank: l.indexOf(v) + 1, of: l.length, list: l.map(o => ({ vid: o.id, name: o.name, me: o === v, n: Math.round(w.p[o.owner].stat.loot) })), safe: end < (w.grace || 0), top: to ? null : Object.values(w.p).filter(q => q.flags && !q.out && w.v[q.v]).map(q => ({ name: w.v[q.v].name, me: q === p, n: Object.keys(q.flags).length })).sort((a, b) => b.n - a.n)[0] }; }
  /** 同盟畫面：全部同盟、我的同盟、邀請、盟友的請求與援軍 */
  function clubs(w, p, v, seen) {
    const all = Object.values(w.clans || {}).map(c => { const men = crowdOf(w, c); return { id: c.id, name: c.name, head: c.head, mine: p.clan === c.id, foe: c.foe && w.clans[c.foe] ? w.clans[c.foe].name : '', until: c.foe ? c.until : 0, men: men.map(o => o.id), pop: men.reduce((n, o) => n + fame(w, o), 0) }; }).filter(c => c.mine || c.men.some(id => seen(id)));
    const o = p.offer && w.clans[p.offer.c] ? { ...p.offer, name: w.clans[p.offer.c].name } : null, q = p.plea && w.v[p.plea.to] ? { ...p.plea, name: w.v[p.plea.to].name } : null;
    return { all: all.sort((a, b) => b.mine - a.mine || b.pop - a.pop), offer: o, plea: q, aid: (v.aid || []).filter(g => !g.join).map(g => ({ from: g.from, u: g.u, end: g.end })), levy: levy(w, p, w.now),
      muster: p.muster ? { to: p.muster.to, u: p.muster.u, men: [...joined(w, p).map(g => ({ from: g.from, u: g.u, end: 0 })), ...coming(w, p).map(m => ({ from: m.from, u: m.u, end: m.end }))].map(g => ({ ...g, atk: Math.round(power(g.u, w.v[g.from]).all) })) } : null,
      post: Object.values(w.v).flatMap(o => (o.aid || []).filter(g => g.from === v.id).map(g => ({ to: o.id, u: g.u }))),
      team: CLAN.team, guests: p.clan ? Object.fromEntries(crowdOf(w, clanOf(w, v)).map(o => [o.id, [...guests(w, o)]])) : {},
      sos: p.clan ? w.m.filter(m => !m.back && m.kind !== 'scout' && m.kind !== 'aid' && m.from !== v.id && m.to !== v.id && w.v[m.to] && kin(w, w.v[m.to], v)).sort((a, b) => a.end - b.end).map(m => ({ id: m.id, from: m.from, to: m.to, end: m.end, n: count(m.u) })) : [] };
  }
  function view(w, pid) {
    const p = w.p[pid], v = w.v[p.v]; settle(w, v, w.now);
    const lock = o => shut(w, o) ? opensAt(w, ringOf(w, o)) : undefined, seen = m => w.v[m] && !lock(w.v[m]);
    const map = Object.values(w.v).map(o => o.camp ? { id: o.id, x: o.x, y: o.y, name: o.name, camp: o.camp, mine: o.mine, shut: lock(o) } : { shut: o.owner === pid ? undefined : lock(o), id: o.id, x: o.x, y: o.y, name: o.name, race: raceOf(o) || undefined, hp: hpOf(o), rad: o.rad > w.now ? o.rad : 0, npc: !!o.npc, lord: o.lord, age: ageOf(o), rk: ranksIn(o, UNIT), men: o.lord ? lordMen(o) : undefined, flag: o.lord ? !!p.flags[o.lord] : false, liege: vassal(o, p) || undefined, clan: (clanOf(w, o) || {}).name, kin: o.owner !== pid && kin(w, o, v), need: o.lord > GUARDS ? lacks(p, o).map(i => LORDS[i - 1][0]) : undefined, me: o.owner === pid, pop: fame(w, o), prot: w.p[o.owner].prot > w.now ? w.p[o.owner].prot : 0, green: green(w, w.p[o.owner]) || undefined });
    const rank = Object.values(w.p).map(q => ({ name: q.name, vid: q.v, npc: q.npc, me: q.id === pid, age: ageOf(w.v[q.v]), pop: fame(w, w.v[q.v]), loot: q.stat.loot, off: q.stat.off, def: q.stat.def }));
    const inc = w.m.filter(m => m.to === v.id && !m.back && m.kind !== 'scout' && m.kind !== 'aid').map(m => ({ id: m.id, from: m.from, to: m.to, s: m.s, end: m.end, foe: true, kind: m.kind, wave: m.wave, host: m.host, u: m.wave || m.host ? m.u : undefined }));
    return {
      now: w.now, seed: w.seed, size: w.size, speed: w.speed, name: p.name, v, rate: { ...plan(w, v).r }, cap: cap(v), power: Math.round(defence(v, power({ sword: 1 }, null))), hide: hidden(v), pop: popUsed(w, v), popCap: popCap(v), crew: crew(v), flat: flat(v), prot: p.prot > w.now ? p.prot : 0,
      fly: { cost: flyCost(w, v) }, hp: hpOf(v), fix: hpOf(v) < KEEP ? { one: fixCost(v, Math.min(25, KEEP - hpOf(v))), all: fixCost(v, KEEP - hpOf(v)) } : null,
      goal: { flags: Object.keys(p.flags).length, of: LORDS.length, opens: stage(w) ? opensAt(w, 0) : 0, hub: w.hub, trek: p.trek, hold: p.hold && { s: p.hold.s, end: p.hold.end, n: p.hold.n, of: THRONE.waves }, hail: !!p.won && !p.hailed, won: p.won ? Math.max(1, Math.round((p.won - p.born) / DAY)) : 0, wait: p.wait > w.now ? p.wait : 0, why: throneWhy(w, p, v), cost: THRONE.cost, day: Math.floor((w.now - p.born) / DAY) + 1 },
      stat: p.stat, quest: questOf(v, p), fete: feteOf(w, p, v), gala: gala(w), map, rank, m: w.m.filter(m => m.from === v.id), inc, far: w.m.filter(m => w.v[m.from].npc && w.v[m.to].npc && seen(m.from) && seen(m.to) && m.kind !== 'scout').map(m => ({ id: m.id, from: m.from, to: m.to, s: m.s, end: m.end, back: m.back, at: m.at, far: true, u: m.u })), war: (w.war || []).filter(r => seen(r.fromId) && seen(r.toId)), nukes: (w.nk || []).filter(n => n.from === v.id || n.to === v.id || seen(n.from) && seen(n.to)).map(n => ({ ...n, foe: n.to === v.id })), booms: w.booms || [], arsenal: v.age > 4 ? { ore: v.ore || 0, need: oreNeed(v), ready: !!v.nuke, tact: tech(v, 'tact'), shield: shieldOf(v, null), cover: coverOf(v), flight: hours(w, NUKE.flight / (1 + fx(v, 'flight'))), kill: Math.min(.95, NUKE.kill + fx(v, 'yield')) } : null, stage: stage(w), rep: w.rep[pid], club: clubs(w, p, v, seen), out: p.out, league: heat(w, p, v), news: w.news || [], aid: w.m.filter(m => m.kind === 'aid' && m.to === v.id).map(m => ({ id: m.id, from: m.from, to: m.to, s: m.s, end: m.end, back: m.back, at: m.at, u: m.u, aid: true, join: m.join })), mail: w.mail && w.mail[pid] || {},
    };
  }
  /** 某一圈在真實的第幾天開放 */
  const openDay = ring => Math.floor((OPEN[ring] - 1) / FAST) + 1;
  return { SPREE, spur, RACES, TRIBES, raceOf, costOf, worthOf, FETE, BASE, FAST, REVIVE, openDay, milkOf, SPOIL, PASS, NUKE, MINE, shieldOf, coverOf, SIZE, OPEN, ringOf, shut, MOOD, HOST, FORAY, N, RES, RES_NAME, AGES, AGE, BUILD, NODE, NODE_OF, VILLAGER, UNIT, UIDS, WOLF, KIND, TECH, QUESTS, PAID, YOUNG, lane, has, dist, count, total, tech, cap, terrain, hash, smooth, water, sizeOf, mid, soft, grid, gridFor, canPlace, findSpot, own, defOf: (v, units, by = null) => defence(v, power(units, by)), PACE, STUDY, QUICK, EARLY, quickOf, studyTime, RISE, ageTime, THRONE, surge, SHIELD, KEEP, HIT, FLY, STEPS, rank, rankTo, gearAt, baseOf, GEAR, nameAt, npcRank, nameOf, studying, running, ready, waiting, LABS, PLAN, known, fx, popFull, atMax, maxOf, touch: dirty, buildRate, atkOf, statOf, titleOf, index, resOf, slots, busy, dropFor, yieldAt, item, inQueue, canPay, atkMul, defMul, travelMs, capacity, guess, rate, create, join, migrate, rename, tick, chase, act, view, cleanName };
});
