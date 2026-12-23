// Moves tickets from `blocked` to `ready` when everything they wait for is done.
// A blocked ticket lists its blockers on one line of its text: "Blocked by: #12, #34".

const LINE = /^\W*blocked by\W*:(.*)$/im;

/** Issue numbers on the "Blocked by:" line, or null when there is no such line. */
function parseBlockers(body) {
  const match = LINE.exec(body || '');
  if (!match) return null;
  return [...new Set([...match[1].matchAll(/#(\d+)/g)].map((m) => Number(m[1])))];
}

/** Done means closed as completed. "Closed as not planned" does not count. */
function isDone(issue) {
  return issue.state === 'closed' && issue.state_reason !== 'not_planned' && issue.state_reason !== 'duplicate';
}

async function run({ github, context, core }) {
  const repo = context.repo;
  const blocked = await github.paginate(github.rest.issues.listForRepo, {
    ...repo,
    state: 'open',
    labels: 'blocked',
    per_page: 100,
  });
  const cache = new Map();
  const load = async (number) => {
    if (!cache.has(number)) {
      cache.set(number, (await github.rest.issues.get({ ...repo, issue_number: number })).data);
    }
    return cache.get(number);
  };

  for (const issue of blocked) {
    if (issue.pull_request) continue;
    try {
      const numbers = parseBlockers(issue.body);
      if (!numbers || numbers.length === 0) {
        core.warning(`#${issue.number} is blocked but has no "Blocked by: #..." line`);
        continue;
      }
      const waiting = [];
      for (const n of numbers) if (!isDone(await load(n))) waiting.push(n);
      if (waiting.length > 0) {
        core.info(`#${issue.number} still waits for ${waiting.map((n) => '#' + n).join(', ')}`);
        continue;
      }
      // Add first: if the second call fails, the ticket is still picked up on the next run.
      await github.rest.issues.addLabels({ ...repo, issue_number: issue.number, labels: ['ready'] });
      await github.rest.issues.removeLabel({ ...repo, issue_number: issue.number, name: 'blocked' });
      core.info(`#${issue.number} is now ready`);
    } catch (error) {
      core.warning(`#${issue.number}: ${error.message}`);
    }
  }
}

module.exports = { run, parseBlockers, isDone };
