'use strict';
/** Original, stylized inventory art. No game textures, image URLs or user HTML. */
const ItemThumbnails = (() => {
  const ns = 'http://www.w3.org/2000/svg';
  const art = {
    blade: '<path class="fill" d="M12 30 26 9c4-1 8-2 13-1-2 9-9 18-20 26z"/><path class="light" d="M16 31 34 12l-7 11-8 9z"/><path class="trim" d="m8 31 4-5 13 10-4 5z"/><path class="deep" d="m12 34 5 4-6 7-5-4z"/>',
    sword: '<path class="fill" d="m13 29 19-21 8-1-1 8-20 21z"/><path class="light" d="m18 30 17-18-13 19-3 3z"/><path class="trim" d="m9 31 4-4 11 10-4 5z"/><path class="deep" d="m11 35 5 4-6 6-5-4z"/>',
    axe: '<path class="deep" d="m9 42 24-32 4 3-24 32z"/><path class="fill" d="M31 10c-1 5-1 7 0 11-5 4-12 7-19 6l-3-12c8 1 15-2 18-8z"/><path class="light" d="M12 17c7 0 11-1 16-5-4 6-10 9-15 9z"/><path class="trim" d="m34 15 7 1-3 7-6 1z"/>',
    scythe: '<path class="deep" d="m12 42 20-31 5 3-20 30z"/><path class="fill" d="M33 9C21 2 11 9 6 24c11-10 16-11 24-9l5 3 4-7z"/><path class="light" d="M10 18c6-8 12-10 19-9l2 2c-8-1-13 2-21 7z"/><path class="trim" d="m27 19 5 3-3 5-5-3z"/>',
    pole: '<path class="deep" d="m8 40 24-29 3 4-22 29z"/><path class="fill" d="m30 11 10-5-1 10-7 9-6-6z"/><path class="light" d="m32 17 5-6-1 6-4 5z"/><path class="trim" d="m23 22 8 5-6 7-1-5-4-2z"/>',
    bow: '<path class="fill" d="M10 35C9 16 23 7 40 8c-7 2-8 8-14 12-7 4-11 5-16 15Z"/><path class="light" d="M13 26c5-9 12-13 20-15-5 4-12 7-20 15z"/><path class="line" d="M10 35 40 8M8 40l26-12"/><path class="trim" d="m27 25 11 1-7 8z"/>',
    fan: '<path class="fill" d="M23 38 5 18C12 7 32 4 43 14Z"/><path class="line" d="M23 38 14 13m9 25 1-28m-1 28 11-28"/><path class="trim" d="m21 37 5-2 2 7-5 2z"/><path class="light" d="M9 18c8-8 21-9 30-5l-2 2c-9-2-17 0-25 6z"/>',
    hammer: '<path class="deep" d="m9 42 18-22 5 4-18 21z"/><path class="fill" d="m18 14 7-8 17 15-7 9z"/><path class="light" d="m19 14 6-6 8 7-6 6z"/><path class="trim" d="m30 12 4 4-7 8-4-3z"/>',
    orb: '<path class="trim" d="M11 32h26l-6 10H17z"/><circle class="fill" cx="24" cy="21" r="14"/><path class="light" d="M15 21a9 9 0 0 1 14-8c-6-1-11 3-14 8Z"/><circle class="trim" cx="27" cy="24" r="4"/>',
    helmet: '<path class="fill" d="M8 32v-7a16 16 0 0 1 32 0v7l-8 8-4-12h-8l-4 12z"/><path class="light" d="M11 24c1-9 10-15 18-13-7 4-10 8-11 14z"/><path class="trim" d="m19 11 5-6 5 6-5 14z"/><path class="deep" d="M8 28h9v7l-5 2zm23 0h9l-4 9-5-2z"/>',
    armor: '<path class="fill" d="m17 8 7 5 7-5 11 7-4 13-7-4v16H17V24l-7 4-4-13z"/><path class="trim" d="m12 12 8 5 4 7 4-7 8-5-2 7-10 11-10-11z"/><path class="light" d="M20 30h8v7h-8z"/>',
    boots: '<path class="fill" d="M13 8h15l-1 15 10 6c5 3 6 7 4 11H16l-7-5 4-12z"/><path class="trim" d="M12 10h16v7H12zm-2 25 7 2h24l-1 4H16l-7-4z"/><path class="light" d="m15 21 10-1v4l-10 2z"/>',
    belt: '<path class="fill" d="M6 18 42 15l1 14-37 4Z"/><path class="light" d="m7 21 35-3v2L7 24z"/><path class="trim" d="m16 16 16-2 2 17-16 2z"/><path class="deep" d="m21 20 7-1 1 7-7 1z"/>',
    necklace: '<path class="line" d="M9 12c0 15 7 22 15 22s15-7 15-22"/><path class="trim" d="m16 28 8-6 8 6-8 14z"/><path class="fill" d="m20 29 4-3 5 3-5 8z"/><circle class="light" cx="24" cy="29" r="1.5"/>',
    bottle: '<path class="fill" d="M18 10h12v9l7 10v8c-4 7-22 7-26 0v-8l7-10z"/><path class="trim" d="M17 7h14v7H17zm-5 24 24-3v7l-24 3z"/><path class="light" d="m18 23 4 1-5 6v4h-3v-6z"/>',
    herb: '<path class="line" d="M16 41c11-7 13-13 16-27"/><path class="fill" d="M28 28C14 31 8 24 8 16c11 0 19 3 20 12Zm3-6c-1-12 6-15 12-14 0 8-3 13-12 14Z"/><path class="trim" d="M23 32c1-8 10-11 17-7-1 7-11 10-17 7z"/><circle class="light" cx="15" cy="22" r="2"/>',
    meal: '<path class="trim" d="M9 24c-2-6 4-11 8-10 3-5 11-5 14 0 6 0 10 4 8 10z"/><path class="fill" d="M6 24h36c-2 12-8 16-18 16S8 36 6 24z"/><path class="light" d="M10 27h28l-2 4H12z"/><path class="line" d="m13 17 24-10m-16 10 19-6"/>',
    bun: '<ellipse class="fill" cx="24" cy="35" rx="19" ry="6"/><path class="light" d="M8 31c0-7 9-12 16-21 7 8 16 12 16 21-2 8-30 8-32 0Z"/><path class="line" d="M16 28c1-5 5-8 8-12m8 12c-1-5-5-8-8-12m0 1v10"/>',
    flower: '<path class="line" d="M24 23v18m0-4c-4-5-8-7-13-6m13 7c5-5 8-7 13-7"/><path class="fill" d="M24 13c1-9 12-7 11 2 9 1 9 12 0 13-3 8-11 6-13 1-9 5-16-4-9-9-5-7 4-13 11-7Z"/><circle class="trim" cx="24" cy="21" r="5"/><circle class="light" cx="23" cy="20" r="2"/>',
    furniture: '<path class="deep" d="M12 27h5l-2 14h-4zm19 0h5l1 14h-4z"/><path class="fill" d="M11 9h26l2 16-4 6H13l-4-6z"/><path class="light" d="M14 12h20l1 8H13z"/><path class="trim" d="M8 23h32v6H8z"/>',
    textile: '<path class="deep" d="M6 9h36v4H6zm3 26h30v5H9z"/><path class="fill" d="M11 12h26v24H11z"/><path class="trim" d="m24 16 8 8-8 8-8-8z"/><path class="light" d="m24 20 4 4-4 4-4-4z"/>',
    music: '<path class="fill" d="M14 22c8-1 10-5 17-13l5 4c-8 10-10 12-9 18 0 9-10 13-17 8-8-6-3-15 4-17Z"/><path class="trim" d="m29 10 5-5 6 4-5 6zm-18 20 5-6 6 5-5 6z"/><path class="line" d="m13 35 20-23"/>',
    gem: '<path class="fill" d="m6 19 9-9h18l9 9-18 22z"/><path class="light" d="m6 19 9-9 5 9zm14 0 5-9 6 9z"/><path class="trim" d="m20 19 4 22 7-22z"/><path class="line" d="M7 19h34"/>',
    book: '<path class="deep" d="m10 11 22-4 8 7v26l-24 3-6-5z"/><path class="fill" d="m10 10 22-4 6 7v23l-24 4-4-5z"/><path class="trim" d="m17 13 15-2v15l-15 3z"/><path class="line" d="m21 18 7-1m-7 5 6-1"/>',
    chest: '<path class="fill" d="M8 17 14 9h20l6 8v21H8z"/><path class="light" d="m10 17 6-6h16l6 6z"/><path class="trim" d="M8 20h32v5H8zm12 1h8v13h-8z"/><path class="deep" d="M22 26h4v4h-4z"/>',
    creature: '<path class="fill" d="m9 25 1-15 12 8h4l12-8 1 15c3 8-5 15-15 15S6 33 9 25z"/><path class="light" d="m13 15 6 6h-6zm22 0v6h-6z"/><circle class="deep" cx="17" cy="28" r="2"/><circle class="deep" cx="31" cy="28" r="2"/><path class="trim" d="m21 32 3-2 3 2-3 3z"/>',
  };
  const detailStyles = {
    枪矛: 'pole', 斧钺: 'axe', 剑: 'sword', 双短剑: 'sword', 巨剑: 'sword',
    双巨斧: 'axe', 刀: 'blade', 扇: 'fan', 锤: 'hammer', 魔棒: 'pole',
    法杖: 'pole', 宝珠: 'orb', 弓弩: 'bow', 伞: 'fan', 灯笼: 'orb',
    飘带: 'textile', 环圈: 'necklace', 鞭: 'pole', 爪刺: 'blade',
    头盔: 'helmet', 铠甲: 'armor', 靴子: 'boots', 腰带: 'belt', 项链: 'necklace',
  };
  const palettes = [43, 20, 170, 195, 224, 272, 322, 8];
  function spec({ name, type, detail }) {
    if (!name || type === 'NPC') return null;
    let shape = Object.hasOwn(detailStyles, detail) ? detailStyles[detail] : '';
    if (type === '武器' && name.endsWith('镰')) shape = 'scythe';
    if (!shape) {
      if (type === '武器' || type === '暗器') shape = 'blade';
      else if (type === '防具') shape = 'armor';
      else if (type === '烹饪') {
        shape = /[酒酿]$|^(女儿红|醉生梦死)$/.test(name) ? 'bottle'
          : name.endsWith('包子') ? 'bun' : 'meal';
      }
      else if (type === '三级药' || type === '金柳露') shape = 'bottle';
      else if (type.endsWith('级药')) shape = /[水露涎]$/.test(name) ? 'bottle' : 'herb';
      else if (type.endsWith('家具')) {
        shape = /[帘屏毯帐图画]/.test(name) ? 'textile'
          : /[瓶灯烛]/.test(name) ? 'bottle'
            : /[兰竹仙掌]/.test(name) ? 'flower' : 'furniture';
      } else if (type === '花卉') shape = 'flower';
      else if (type === '乐器') shape = 'music';
      else if (/^(宝石|符石|灵石|打造原料)$/.test(type)) shape = 'gem';
      else if (/^(兽诀|装备图鉴)$/.test(type)) shape = 'book';
      else if (type.endsWith('召唤兽')) shape = 'creature';
      else shape = 'chest';
    }
    let seed = 2166136261;
    for (const character of name) seed = Math.imul(seed ^ character.codePointAt(0), 16777619);
    seed >>>= 0;
    const hue = /(?:乌金|赤金|鎏金|黄金)/.test(name) ? 43
      : /^(?:红|赤|火|朱)/.test(name) ? 8
        : /^(?:绿|青|翠|碧)/.test(name) ? 168
          : palettes[seed % palettes.length];
    return { shape, hue, seed };
  }

  function render(row) {
    const descriptor = spec(row);
    if (!descriptor) return null;
    const { shape, hue, seed } = descriptor;
    const tile = document.createElementNS(ns, 'svg');
    tile.setAttribute('viewBox', '0 0 48 48');
    tile.setAttribute('class', 'item-thumbnail');
    tile.setAttribute('aria-hidden', 'true');
    tile.setAttribute('focusable', 'false');
    tile.style.setProperty('--item-hue', hue);
    tile.style.setProperty('--item-accent', (hue + 34 + (seed % 4) * 13) % 360);
    const x = 6 + ((seed >>> 3) % 5) * 8;
    const y = 7 + ((seed >>> 10) % 3) * 4;
    // Markup contains only bundled drawing paths and bounded numbers.
    tile.innerHTML = `<rect width="48" height="48" class="ground"/><path class="frame" d="M3 14V6l3-3h8m20 0h8l3 3v8m0 20v8l-3 3h-8m-20 0H6l-3-3v-8"/><ellipse class="shadow" cx="24" cy="41" rx="16" ry="4"/><path class="glint" d="M${x} ${y - 3}v6m-3-3h6"/>${art[shape]}`;
    return tile;
  }
  return { render, spec };
})();
if (typeof module !== 'undefined') module.exports = ItemThumbnails;
