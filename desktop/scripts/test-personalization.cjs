'use strict';
const assert = require('node:assert/strict');

// Both installed-app tests open Settings with a disposable profile.
// Exercise the real lazy-loaded page, including the two independent name inputs.
module.exports = async function checkNames(page) {
  const tab = page.locator('.hk-settings-rail nav button').filter({hasText:/个性化|Personalization/i}).first();
  await tab.click();
  const brand = page.locator('#hk-sidebar-brand');
  const name = page.locator('.hk-identity input[type=text]');
  const rewards = page.locator('#bankRewardsName');
  await name.waitFor({state:'visible'});
  await rewards.waitFor({state:'visible'});
  const before = await brand.textContent();
  const initial = await rewards.inputValue();
  assert.equal(before,'Housekeeper');
  assert(initial.trim().length>0);
  await rewards.fill('QA Rewards');
  await name.fill('QA House');
  await page.locator('.hk-identity-apply').click();
  await page.waitForFunction(() => document.getElementById('hk-sidebar-brand')?.textContent==='QA House');
  assert.equal(await rewards.inputValue(),'QA Rewards');
  await page.locator('.hk-identity header button').click();
  await page.waitForFunction(value => document.getElementById('hk-sidebar-brand')?.textContent===value,before);
  assert.equal(await rewards.inputValue(),'QA Rewards');
  await rewards.fill(initial);
  console.log('PASS independent rewards name, application name change and reset');
};
