// Merges one open pull request from Dependabot when its checks have passed. Run by GitHub: see merge-updates.yml.
// After a merge the next one is behind main, so it is updated and checked again before its turn.
const repo = process.env.GITHUB_REPOSITORY;
const REQUIRED = ['Lint', 'Tests (Node 22)', 'Tests (Node 24)', 'Browser', 'Production start'];
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

async function api(path, method = 'GET', body = undefined) {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    method,
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' },
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${data?.message}`);
  return data;
}

const startChecks = (ref) => api('actions/workflows/ci.yml/dispatches', 'POST', { ref });

/** 'passed', 'failed', or 'waiting' when a check is missing or still running. */
async function stateOfChecks(sha) {
  const { check_runs: runs } = await api(`commits/${sha}/check-runs?per_page=100&filter=latest`);
  const results = REQUIRED.map((name) => runs.find((run) => run.name === name && run.app.slug === 'github-actions'));
  if (results.some((run) => run?.status === 'completed' && run.conclusion !== 'success')) return 'failed';
  return results.every((run) => run?.conclusion === 'success') ? 'passed' : 'waiting';
}

const pulls = (await api('pulls?state=open&base=main&sort=created&direction=asc&per_page=50')).filter(
  ({ user, head }) => user.login === 'dependabot[bot]' && user.type === 'Bot' && head.repo?.full_name === repo && head.ref.startsWith('dependabot/'),
);
if (!pulls.length) console.log('There are no updates to merge.');

let problems = 0;
for (const { number, title, head } of pulls) {
  const name = `#${number} ${title}`;
  try {
    const { behind_by: behind } = await api(`compare/main...${head.sha}`);
    const checks = await stateOfChecks(head.sha);
    if (checks !== 'passed') {
      console.log(`${name}: the checks have ${checks === 'failed' ? 'failed, so it stays open' : 'not finished'}.`);
      continue;
    }
    if (behind) {
      await api(`pulls/${number}/update-branch`, 'PUT', { expected_head_sha: head.sha });
      for (let i = 0; i < 20 && (await api(`pulls/${number}`)).head.sha === head.sha; i++) await wait(2000);
      await startChecks(head.ref);
      console.log(`${name}: brought up to date with main. It is merged when its checks pass again.`);
      break;
    }
    // The commit is named, so nothing that was pushed after the checks can slip in.
    await api(`pulls/${number}/merge`, 'PUT', { merge_method: 'squash', sha: head.sha });
    await startChecks('main');
    console.log(`${name}: merged.`);
    break;
  } catch (error) {
    problems++;
    console.log(`::warning::${name}: ${error.message}`);
  }
}
if (problems) process.exitCode = 1;
