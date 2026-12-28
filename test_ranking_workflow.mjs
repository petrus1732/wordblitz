import test from 'node:test';
import assert from 'node:assert/strict';
import { cardPhase, nextCard, enterLeaderboard, runRankingPhases, optionalText } from './ranking_workflow.mjs';

test('missing optional calendar returns immediately without waiting for text', async () => {
  assert.equal(await optionalText({ count: async () => 0,
    first: () => { throw new Error('Must not wait on absent element'); } }), '');
});

test('second account is opened after first account completes both closed scrapes', async () => {
  const calls = [];
  const sessions = [['first', null], ['second', null]];
  const scrape = kind => async (account, { phase }) => calls.push(`${phase}:${account}:${kind}`);
  await runRankingPhases(sessions, scrape('daily'), scrape('event'), async account => {
    calls.push(`open:${account}`);
    return {};
  });
  assert.deepEqual(calls.slice(0, 4), [
    'open:first', 'closed:first:daily', 'closed:first:event', 'open:second',
  ]);
  assert.equal(calls.filter(call => call.startsWith('open:')).length, 2);
});

test('Results is separate from closed and ongoing games', () => {
  assert.equal(cardPhase({ relativeTime: ' Results ' }), 'results');
  assert.equal(cardPhase({ relativeTime: '2 days ago' }), 'closed');
  assert.equal(cardPhase({ relativeTime: 'Dec 23' }), 'closed');
  assert.equal(cardPhase({ relativeTime: '3 hours left' }), 'open');
  assert.equal(cardPhase({ relativeTime: '' }), 'open');
});

test('both kinds and all accounts finish closed phase before rewards', async () => {
  const calls = [];
  const sessions = [['first', {}], ['second', {}]];
  const worker = kind => async (account, { phase }) => calls.push(`${phase}:${account}:${kind}`);
  await runRankingPhases(sessions, worker('daily'), worker('event'));
  assert.deepEqual(calls, [
    'closed:first:daily', 'closed:first:event', 'closed:second:daily', 'closed:second:event',
    'results:first:daily', 'results:first:event', 'results:second:daily', 'results:second:event',
  ]);
});

test('a closed-phase failure prevents any reward collection', async () => {
  const phases = [];
  await assert.rejects(runRankingPhases([['first', {}]],
    async (_, { phase }) => phases.push(phase),
    async () => { throw new Error('capture failed'); }), /capture failed/);
  assert.deepEqual(phases, ['closed']);
});

test('two continuation taps precede All Players selection and capture', async () => {
  let taps = 0;
  let selectedAll = false;
  const frame = {
    locator: selector => ({ first: () => ({
      isVisible: async () => selector === '.component-continue-label' ? taps < 2 : taps >= 2,
      click: async () => { taps++; },
      waitFor: async () => assert.equal(selectedAll, true),
    }) }),
    getByText: () => ({ first: () => ({
      isVisible: async () => true,
      click: async () => { assert.equal(taps, 2); selectedAll = true; },
    }) }),
    waitForTimeout: async () => {},
  };
  await enterLeaderboard(frame);
  assert.equal(taps, 2);
  assert.equal(selectedAll, true);
});

test('continuation that never disappears fails instead of scraping behind it', async () => {
  const frame = {
    locator: () => ({ first: () => ({ isVisible: async () => true, click: async () => {} }) }),
    waitForTimeout: async () => {},
  };
  await assert.rejects(enterLeaderboard(frame), /20 taps/);
});

test('event league summary switches to All Players before leaderboard rows exist', async () => {
  let selectedAll = false;
  let tabClicks = 0;
  const frame = {
    locator: selector => ({ first: () => ({
      isVisible: async () => selector === '.rank-list-item' && selectedAll,
      waitFor: async () => assert.equal(selectedAll, true),
    }) }),
    getByText: () => ({ first: () => ({
      isVisible: async () => true,
      click: async () => { selectedAll = true; tabClicks++; },
    }) }),
    waitForTimeout: async () => {},
  };
  await enterLeaderboard(frame, { timeout: 1000 });
  assert.equal(selectedAll, true);
  assert.equal(tabClicks, 1);
});

test('cards are reacquired after lobby reorder; Results never enters closed pass', async () => {
  const card = (date, relativeTime) => ({
    metadata: { title: 'Daily Game', relativeTime },
    locator: () => ({ count: async () => 1, first: () => ({ innerText: async () => date }) }),
  });
  const old = card('Dec 22', '2 days ago');
  const reward = card('Dec 23', 'Results');
  const older = card('Dec 21', '3 days ago');
  let cards = [reward, old, older];
  const frame = { locator: () => ({ count: async () => cards.length, nth: index => cards[index] }) };
  const seen = new Set();
  const read = async card => card.metadata;
  assert.equal((await nextCard(frame, '.cell-daily', 'closed', seen, read)).card, old);
  cards = [older, reward, old];
  assert.equal((await nextCard(frame, '.cell-daily', 'closed', seen, read)).card, older);
  assert.equal(await nextCard(frame, '.cell-daily', 'closed', seen, read), null);
  assert.equal((await nextCard(frame, '.cell-daily', 'results', new Set(), read)).card, reward);
});
