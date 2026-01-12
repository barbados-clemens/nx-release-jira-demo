#!/usr/bin/env npx tsx
/**
 * Nx Release script with Jira integration
 *
 * This script orchestrates the release process:
 * 1. Version - bump versions based on conventional commits
 * 2. Changelog - generate changelogs (custom renderer extracts Jira keys)
 * 3. Publish - publish packages to npm
 * 4. Jira - update Jira with release information (only after successful publish)
 *
 * Usage:
 *   npx tsx tools/scripts/release/release.ts [options]
 *
 * Options:
 *   --dry-run         Preview changes without making them
 *   --verbose         Enable verbose logging
 *   --first-release   First release (no previous tags)
 *   --skip-publish    Skip the publish phase
 *   --specifier       Version specifier (patch, minor, major, or explicit version)
 *
 * Environment variables:
 *   JIRA_BASE_URL     Jira Cloud base URL (e.g., https://yourcompany.atlassian.net)
 *   JIRA_EMAIL        Email for Jira API authentication
 *   JIRA_API_TOKEN    API token for Jira authentication
 */

import { releaseChangelog, releasePublish, releaseVersion } from 'nx/release';
import {
  clearJiraReleaseData,
  getJiraReleaseData,
  JiraReleaseData,
} from './changelog-renderer';
import { JiraClient, groupKeysByProject } from './jira-client';

interface ReleaseOptions {
  dryRun?: boolean;
  verbose?: boolean;
  firstRelease?: boolean;
  skipPublish?: boolean;
  specifier?: string;
}

// Parse command line arguments
function parseArgs(): ReleaseOptions {
  const args = process.argv.slice(2);
  const options: ReleaseOptions = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case '--dry-run':
        options.dryRun = true;
        break;
      case '--verbose':
        options.verbose = true;
        break;
      case '--first-release':
        options.firstRelease = true;
        break;
      case '--skip-publish':
        options.skipPublish = true;
        break;
      case '--specifier':
        options.specifier = args[++i];
        break;
    }
  }

  return options;
}

// Get Jira client from environment variables
function getJiraClient(): JiraClient | null {
  const baseUrl = process.env.JIRA_BASE_URL;
  const email = process.env.JIRA_EMAIL;
  const apiToken = process.env.JIRA_API_TOKEN;

  if (!baseUrl || !email || !apiToken) {
    console.warn(
      '⚠️  Jira integration disabled: Missing JIRA_BASE_URL, JIRA_EMAIL, or JIRA_API_TOKEN'
    );
    return null;
  }

  return new JiraClient({ baseUrl, email, apiToken });
}

// Update Jira with release information
async function updateJira(
  jiraClient: JiraClient,
  releaseData: JiraReleaseData[],
  dryRun: boolean,
  verbose: boolean
): Promise<{
  versionsCreated: string[];
  issuesUpdated: string[];
  errors: string[];
}> {
  const result = {
    versionsCreated: [] as string[],
    issuesUpdated: [] as string[],
    errors: [] as string[],
  };

  for (const { projectName, version, jiraKeys } of releaseData) {
    if (jiraKeys.length === 0) {
      if (verbose) {
        console.log(`  ⏭️  ${projectName}: No Jira issues found in commits`);
      }
      continue;
    }

    // Group Jira keys by project
    const keysByJiraProject = groupKeysByProject(jiraKeys);

    for (const [jiraProjectKey, issueKeys] of Object.entries(
      keysByJiraProject
    )) {
      // Create version name: {npm-package-name}@{version}
      const versionName = `${projectName}@${version}`;

      console.log(
        `\n  📋 Jira Project ${jiraProjectKey}: ${issueKeys.length} issues`
      );

      if (dryRun) {
        console.log(`     [DRY RUN] Would create version: ${versionName}`);
        console.log(
          `     [DRY RUN] Would update issues: ${issueKeys.join(', ')}`
        );
        continue;
      }

      try {
        // Get or create the version in Jira
        const { version: jiraVersion, created } =
          await jiraClient.getOrCreateVersion(jiraProjectKey, versionName, {
            description: `Release of ${projectName}`,
          });

        if (created) {
          console.log(`     ✅ Created version: ${versionName}`);
          result.versionsCreated.push(versionName);
        } else {
          console.log(`     ℹ️  Version already exists: ${versionName}`);
        }

        // Update each issue's fixVersion
        for (const issueKey of issueKeys) {
          try {
            await jiraClient.addFixVersionToIssue(issueKey, jiraVersion.id);
            console.log(`     ✅ Updated ${issueKey} with fixVersion`);
            result.issuesUpdated.push(issueKey);
          } catch (error) {
            const message = `Failed to update ${issueKey}: ${error}`;
            console.error(`     ❌ ${message}`);
            result.errors.push(message);
          }
        }

        // Mark the version as released
        await jiraClient.releaseVersion(jiraVersion.id);
        console.log(`     ✅ Marked version ${versionName} as released`);
      } catch (error) {
        const message = `Failed to process ${jiraProjectKey}: ${error}`;
        console.error(`     ❌ ${message}`);
        result.errors.push(message);
      }
    }
  }

  return result;
}

// Main release function
async function release(options: ReleaseOptions): Promise<void> {
  const { dryRun = false, verbose = false, firstRelease = false } = options;

  console.log('\n🚀 Starting Nx Release with Jira Integration\n');

  if (dryRun) {
    console.log('📋 Running in DRY RUN mode - no changes will be made\n');
  }

  // Clear any previous Jira data from the store
  clearJiraReleaseData();

  // Initialize Jira client
  const jiraClient = getJiraClient();

  // ============================================
  // Version
  // ============================================
  console.log('📦 Versioning Projects\n');

  const { workspaceVersion, projectsVersionData } = await releaseVersion({
    dryRun,
    verbose,
    firstRelease,
    specifier: options.specifier,
  });

  // Check if there are any projects to release
  const hasNewVersion =
    workspaceVersion !== null ||
    Object.values(projectsVersionData).some((data) => data.newVersion !== null);

  if (!hasNewVersion) {
    console.log('\n⚠️  No projects have changes to release.\n');
    return;
  }

  // ============================================
  // Changelog
  // ============================================
  console.log('\n📝 Writing Changelog\n');

  // The custom changelog renderer will extract Jira keys during this phase
  await releaseChangelog({
    dryRun,
    verbose,
    versionData: projectsVersionData,
    version: workspaceVersion,
    firstRelease,
  });

  // Get the Jira data that was extracted during changelog generation
  const jiraReleaseData = getJiraReleaseData();

  if (verbose && jiraReleaseData.length > 0) {
    console.log('\nJira keys extracted from commits:');
    for (const { projectName, version, jiraKeys } of jiraReleaseData) {
      console.log(`  ${projectName}@${version}: ${jiraKeys.join(', ')}`);
    }
  }

  // ============================================
  // Publish
  // ============================================
  let publishSuccess = true;

  if (!options.skipPublish) {
    console.log('\n📤 Publishing Projects\n');

    const publishResults = await releasePublish({
      dryRun,
      verbose,
    });

    // Check if all publishes succeeded
    publishSuccess = Object.values(publishResults).every(
      (result) => result.code === 0
    );

    if (!publishSuccess) {
      console.error('\n❌ Publish failed for one or more projects.');
      console.error(
        '   Skipping Jira updates to avoid incorrect release state.\n'
      );
      process.exit(1);
    }
  } else {
    console.log('\n⏭️  Publishing (skipped)\n');
  }

  console.log('\n🔗 Linking Version(s) to Jira\n');

  let jiraUpdates = {
    versionsCreated: [] as string[],
    issuesUpdated: [] as string[],
    errors: [] as string[],
  };

  if (jiraClient && jiraReleaseData.length > 0) {
    if (!publishSuccess && !options.skipPublish) {
      console.log('  ⏭️  Skipping Jira updates due to publish failure');
    } else {
      jiraUpdates = await updateJira(
        jiraClient,
        jiraReleaseData,
        dryRun,
        verbose
      );
    }
  } else if (!jiraClient) {
    console.log(
      '  ⏭️  Jira integration disabled. Make sure Jira env vars are set, skipping'
    );
  } else {
    console.log('  ⏭️  No Jira issues found in commits, skipping');
  }

  console.log('\n✅ Release Complete!\n');
  console.log('Summary:');

  const releasedProjects = Object.entries(projectsVersionData).filter(
    ([, data]) => data.newVersion !== null
  );
  console.log(`  - Projects released: ${releasedProjects.length}`);

  for (const [name, data] of releasedProjects) {
    console.log(`    • ${name}: ${data.currentVersion} → ${data.newVersion}`);
  }

  // TODO: render out jira result to preference
  if (
    jiraUpdates.versionsCreated.length > 0 ||
    jiraUpdates.issuesUpdated.length > 0
  ) {
    console.log(
      `  - Jira versions created: ${jiraUpdates.versionsCreated.length}`
    );
    console.log(`  - Jira issues updated: ${jiraUpdates.issuesUpdated.length}`);
  }

  if (jiraUpdates.errors.length > 0) {
    console.log(`  - Jira errors: ${jiraUpdates.errors.length}`);
    process.exit(1);
  }
}

// Run the release
const options = parseArgs();
release(options)
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('Release failed:', error);
    process.exit(1);
  });
