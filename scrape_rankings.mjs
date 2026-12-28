import { runRankingPhases, STORAGE_PATHS } from './ranking_workflow.mjs';
import { runForStorage as daily } from './scrape_daily_rank.mjs';
import { runForStorage as event } from './scrape_event_rank.mjs';

const sessions = STORAGE_PATHS.map(storagePath => [storagePath, null]);
try {
  await runRankingPhases(sessions, daily, event);
} catch (error) {
  console.error('Ranking scrape stopped:', error);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(sessions.filter(([, session]) => session).map(([, session]) => session.browser.close()));
}
