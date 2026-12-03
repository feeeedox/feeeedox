const { Octokit } = require('@octokit/rest');
const fs = require('fs');

const octokit = new Octokit({
  auth: process.env.GITHUB_TOKEN
});

const username = process.env.GITHUB_USERNAME || 'feeeedox';

const languageColors = {
  'JavaScript': '#f1e05a',
  'TypeScript': '#3178c6',
  'HTML': '#e34c26',
  'CSS': '#563d7c',
  'Java': '#b07219',
  'Kotlin': '#A97BFF',
  'Dart': '#00B4AB',
  'Vue': '#41b883',
  'Lua': '#000080',
  'Python': '#3572A5',
  'PHP': '#4F5D95',
  'C++': '#f34b7d',
  'C#': '#178600',
  'Go': '#00ADD8',
  'Default': '#B6FF05'
};

async function getGitHubStats() {
  const repos = await octokit.paginate(octokit.repos.listForAuthenticatedUser, {
    visibility: 'all',
    affiliation: 'owner',
    per_page: 100
  });

  const publicRepos = repos.filter(repo => !repo.private);
  const privateRepos = repos.filter(repo => repo.private);

  console.log(`Found ${repos.length} repositories.`);
  console.log(`Public: ${publicRepos.length}`);
  console.log(`Private: ${privateRepos.length}`);

  let totalStars = 0;
  let totalForks = 0;

  const languageStats = {};

  for (const repo of repos) {
    if (repo.fork) continue;

    totalStars += repo.stargazers_count;
    totalForks += repo.forks_count;

    try {
      const { data: languages } = await octokit.repos.listLanguages({
        owner: repo.owner.login,
        repo: repo.name
      });

      for (const [language, bytes] of Object.entries(languages)) {
        languageStats[language] = (languageStats[language] || 0) + bytes;
      }
    } catch (error) {
      console.warn(`Could not fetch languages for ${repo.full_name}: ${error.message}`);
    }
  }

  const [commits, pullRequests, issues] = await Promise.all([
    octokit.search.commits({
      q: `author:${username}`,
      per_page: 1
    }),

    octokit.search.issuesAndPullRequests({
      q: `author:${username} type:pr`,
      per_page: 1
    }),

    octokit.search.issuesAndPullRequests({
      q: `author:${username} type:issue`,
      per_page: 1
    })
  ]);

  const sortedLanguages = Object.entries(languageStats)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const totalBytes = sortedLanguages.reduce(
    (sum, [, bytes]) => sum + bytes, 0
  );

  const languages = sortedLanguages.map(([name, bytes]) => ({
    name,
    percentage: ((bytes / totalBytes) * 100).toFixed(1),
    color: languageColors[name] || languageColors.Default
  }));

  return {
    totalStars,
    totalForks,
    totalCommits: commits.data.total_count,
    totalPRs: pullRequests.data.total_count,
    totalIssues: issues.data.total_count,
    totalRepos: repos.length,
    publicRepos: publicRepos.length,
    privateRepos: privateRepos.length,
    languages
  };
}

function formatNumber(num) {
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'k';
  return num.toString();
}

function generateSVG(stats) {
  const svgTemplate = fs.readFileSync('stats-template.svg', 'utf8');

  let svg = svgTemplate
    .replace(/TOTAL_STARS_VALUE/g, formatNumber(stats.totalStars))
    .replace(/TOTAL_COMMITS_VALUE/g, formatNumber(stats.totalCommits))
    .replace(/PULL_REQUESTS_VALUE/g, formatNumber(stats.totalPRs))
    .replace(/ISSUES_VALUE/g, formatNumber(stats.totalIssues))
    .replace(/TOTAL_REPOS_VALUE/g, formatNumber(stats.totalRepos))
    .replace(/TOTAL_FORKS_VALUE/g, formatNumber(stats.totalForks));

  stats.languages.forEach((lang, index) => {
    const i = index + 1;
    svg = svg.replace(`LANGUAGE_${i}_NAME`, lang.name)
             .replace(`LANGUAGE_${i}_PERCENT`, lang.percentage);

    svg = svg.replace('#D2712C', lang.color);

    const barWidth = Math.round((parseFloat(lang.percentage) / 100) * 125);
    const barRegex = new RegExp(`width="\\d+" height="9" rx="3" fill="#D2712C"`, 'i');
    svg = svg.replace(barRegex, `width="${barWidth}" height="9" rx="3" fill="${lang.color}"`);
  });

  return svg;
}

async function main() {
  console.log('Fetching PUBLIC GitHub stats...');
  const stats = await getGitHubStats();
  console.log('Public Stats:', stats);
  const svg = generateSVG(stats);
  fs.writeFileSync('stats.svg', svg);
  console.log('SVG generated successfully!');
}

main().catch(console.error);
