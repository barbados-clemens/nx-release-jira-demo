/**
 * Custom Changelog Renderer with Jira Key Extraction
 *
 * This renderer extends Nx's DefaultChangelogRenderer to:
 * 1. Extract Jira issue keys (PROJ-123) from commit messages
 * 2. Store them for later use by the release script
 * 3. Render the changelog as normal
 */

import DefaultChangelogRenderer, {
  type ChangelogRenderOptions,
  type DependencyBump,
} from 'nx/release/changelog-renderer';
import type { ChangelogChange } from 'nx/src/command-line/release/changelog';
import type { NxReleaseConfig } from 'nx/src/command-line/release/config/config';
import type { RemoteReleaseClient } from 'nx/src/command-line/release/utils/remote-release-clients/remote-release-client';

/**
 * Shared store for Jira release data collected during changelog rendering.
 * This allows the release script to access the extracted Jira keys after
 * changelog generation is complete.
 */
export interface JiraReleaseData {
  projectName: string;
  version: string;
  jiraKeys: string[];
}

// TODO: pobs need a better way to do this, but an idea 🤷

// Module-level store that persists across renderer instances
const jiraReleaseDataStore: JiraReleaseData[] = [];

/**
 * Call this after releaseChangelog() completes.
 */
export function getJiraReleaseData(): JiraReleaseData[] {
  return [...jiraReleaseDataStore];
}

/**
 * Call this at the start of a release to ensure clean state.
 */
export function clearJiraReleaseData(): void {
  jiraReleaseDataStore.length = 0;
}

/**
 * Matches patterns like PROJ-123, ABC-1, TEAM-9999, etc.
 */
export function extractJiraKeys(text: string): string[] {
  if (!text) return [];
  const pattern = /\b([A-Z][A-Z0-9]+-\d+)\b/g;
  const matches = text.match(pattern) ?? [];
  return Array.from(new Set(matches));
}

/**
 * Custom changelog renderer that extracts Jira keys from commits.
 * since nx release will resolve all the commits to projects,
 * so we don't to do the manual git parsing in a custom function.
 */
export default class JiraChangelogRenderer extends DefaultChangelogRenderer {
  constructor(config: {
    changes: ChangelogChange[];
    changelogEntryVersion: string;
    project: string | null;
    entryWhenNoChanges: string | false;
    isVersionPlans: boolean;
    changelogRenderOptions: ChangelogRenderOptions;
    dependencyBumps?: DependencyBump[];
    conventionalCommitsConfig: NxReleaseConfig['conventionalCommits'];
    remoteReleaseClient: RemoteReleaseClient<any>;
  }) {
    super(config);

    // Only extract Jira keys for project changelogs (not workspace changelog)
    if (config.project) {
      this.extractAndStoreJiraKeys(
        config.project,
        config.changelogEntryVersion,
        config.changes
      );
    }
  }

  private extractAndStoreJiraKeys(
    projectName: string,
    version: string,
    changes: ChangelogChange[]
  ): void {
    const allJiraKeys = new Set<string>();

    for (const change of changes) {
      // Check if this change affects this project
      if (
        // * is special match for "all projects" for Nx Release
        change.affectedProjects !== '*' &&
        !change.affectedProjects.includes(projectName)
      ) {
        continue;
      }

      // Extract from commit subject and body
      const descriptionKeys = extractJiraKeys(change.description);
      descriptionKeys.forEach((key) => allJiraKeys.add(key));

      if (change.body) {
        const bodyKeys = extractJiraKeys(change.body);
        bodyKeys.forEach((key) => allJiraKeys.add(key));
      }
    }

    if (allJiraKeys.size > 0) {
      jiraReleaseDataStore.push({
        projectName,
        version,
        jiraKeys: Array.from(allJiraKeys),
      });
    }
  }
}
